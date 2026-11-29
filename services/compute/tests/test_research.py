import csv
import hashlib
import io
import json
import subprocess
import sys
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from jsonschema import Draft202012Validator

from services.compute import research
from services.compute.research import demo_experiment, render_task_csv, run_study


ROOT = Path(__file__).resolve().parents[3]
SCHEMAS = ROOT / "contracts" / "v0.1" / "schemas"


class ResearchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.input = demo_experiment()
        cls.input["recorded_at"] = "2026-11-29T12:00:00+08:00"
        cls.original = deepcopy(cls.input)
        cls.study = run_study(cls.input)
        cls.trials = {trial["trial_id"]: trial for trial in cls.study["trials"]}

    def test_baseline_and_sibling_revisions_stay_independent(self):
        self.assertEqual(self.input, self.original)
        baseline = self.study["experiment"]["baseline"]
        self.assertEqual(baseline, self.original["baseline"])
        baseline_bytes = json.dumps(baseline, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        self.assertEqual(self.study["baseline"]["input_sha256"], hashlib.sha256(baseline_bytes).hexdigest())
        self.assertEqual(self.study["baseline"]["status"], "completed")

        directions = {
            "early-departure": {"departure_time"},
            "two-teams": {"team_count"},
            "longer-task": {"duration_source", "task_durations_s"},
            "blocked-road": {"blocked_edges"},
            "colder-grid": set(),
            "late-departure": {"departure_time"},
        }
        before = baseline["scene"]["constraints"]
        revisions = []
        validator = Draft202012Validator(
            json.loads((SCHEMAS / "result.schema.json").read_text(encoding="utf-8"))
        )
        for trial in self.trials.values():
            with self.subTest(trial=trial["trial_id"]):
                scene = trial["input"]["scene"]
                revisions.append(scene["revision"])
                self.assertEqual(scene["parent_revision"], baseline["scene"]["revision"])
                self.assertEqual(scene["field_refs"], baseline["scene"]["field_refs"])
                self.assertEqual(scene["time_window"], baseline["scene"]["time_window"])
                touched = {key for key, value in scene["constraints"].items() if value != before[key]}
                self.assertEqual(touched - {"constraint_provenance"}, directions[trial["trial_id"]])
                if trial["trial_id"] != "colder-grid":
                    self.assertEqual(trial["input"]["weather_series"], baseline["weather_series"])
                validator.validate(trial["result"])
                self.assertEqual(trial["result"]["input_summary"]["revision"], scene["revision"])
        self.assertEqual(revisions, [2, 3, 4, 5, 6, 7])

    def test_scenario_outputs_match_hand_calculated_cases(self):
        expected = {
            "early-departure": (3, {"field-a": "17:40", "field-b": "19:30", "field-c": "18:30"}),
            "two-teams": (3, {"field-a": "18:30", "field-b": "19:20", "field-c": "18:55"}),
            "longer-task": (1, {"field-a": "18:50"}),
            "blocked-road": (1, {"field-b": "18:50"}),
            "colder-grid": (2, {"field-a": "18:30", "field-b": "19:20"}),
            "late-departure": (0, {}),
        }
        self.assertEqual(self.study["baseline"]["result"]["metrics"]["on_time_task_count"], 2)
        for trial_id, (count, finishes) in expected.items():
            with self.subTest(trial=trial_id):
                trial = self.trials[trial_id]
                self.assertEqual(trial["result"]["metrics"]["on_time_task_count"], count)
                scheduled = {
                    task["field_id"]: task["planned_end"][11:16]
                    for task in trial["result"]["preparation_tasks"] if task["status"] == "scheduled"
                }
                self.assertEqual(scheduled, finishes)
                self.assertEqual(trial["comparison"]["metric_deltas"]["on_time_task_count"], count - 2)
        early = self.trials["early-departure"]["comparison"]
        self.assertEqual(early["new_on_time"], ["field-c"])
        field_b = next(task for task in early["tasks"] if task["field_id"] == "field-b")
        self.assertEqual((field_b["baseline_slack_s"], field_b["trial_slack_s"], field_b["slack_delta_s"]), (600, 0, -600))
        self.assertEqual(self.trials["blocked-road"]["comparison"]["lost_on_time"], ["field-a"])
        self.assertEqual(self.trials["late-departure"]["status"], "infeasible")
        self.assertEqual(self.trials["late-departure"]["result"]["solver"]["solver_status"], "infeasible")

    def test_temperature_trial_keeps_threshold_and_has_synthetic_lineage(self):
        colder = self.trials["colder-grid"]
        baseline = self.study["experiment"]["baseline"]
        self.assertEqual(colder["input"]["threshold_c"], baseline["threshold_c"])
        self.assertEqual(colder["input"]["weather_series"]["data_kind"], "synthetic")
        self.assertEqual(
            colder["input"]["weather_series"]["processing_history"][-1]["processing_type"],
            "sensitivity_temperature_offset",
        )
        self.assertEqual([point["temperature_c"] for point in baseline["weather_series"]["temperatures"]], [-2.5, -3])
        self.assertEqual(colder["result"]["metrics"]["t_min_c"], -4)
        self.assertEqual(colder["result"]["metrics"]["below_threshold_duration_s"], 7200)
        self.assertEqual(colder["comparison"]["metric_deltas"]["below_threshold_duration_s"], 3600)
        self.assertEqual(colder["comparison"]["metric_deltas"]["on_time_task_count"], 0)

    def test_decimal_offset_equal_to_threshold_remains_excluded(self):
        request = deepcopy(self.input)
        request["baseline"]["threshold_c"] = -0.3
        points = request["baseline"]["weather_series"]["temperatures"]
        points[0]["temperature_c"] = -0.1
        points[1]["temperature_c"] = 0.0
        request["trials"] = [{
            "trial_id": "decimal-equality",
            "revision": 2,
            "change": {"kind": "temperature_delta_c", "value": -0.2},
        }]
        case = run_study(request)["trials"][0]
        self.assertEqual(case["input"]["weather_series"]["temperatures"][0]["temperature_c"], -0.3)
        self.assertEqual(case["result"]["metrics"]["below_threshold_duration_s"], 0)

    def test_csv_matches_research_report_and_retains_missing_reasons(self):
        rows = list(csv.DictReader(io.StringIO(render_task_csv(self.study))))
        self.assertEqual(len(rows), 18)
        blocked_a = next(row for row in rows if row["trial_id"] == "blocked-road" and row["field_id"] == "field-a")
        self.assertEqual(blocked_a["trial_status"], "unscheduled")
        self.assertEqual(blocked_a["slack_delta_s"], "")
        self.assertTrue(blocked_a["slack_delta_missing_reason"])
        self.assertIn("转场受阻", blocked_a["trial_reason"])
        early_b = next(row for row in rows if row["trial_id"] == "early-departure" and row["field_id"] == "field-b")
        self.assertEqual(early_b["trial_slack_s"], "0")

    def test_duplicate_revisions_are_rejected(self):
        duplicate = deepcopy(self.input)
        duplicate["trials"][1]["revision"] = duplicate["trials"][0]["revision"]
        with self.assertRaisesRegex(ValueError, "revision"):
            run_study(duplicate)

    def test_real_timeout_keeps_outputs_empty_and_skips_trials(self):
        request = deepcopy(self.input)
        request["timeout_s"] = 1e-9
        report = run_study(request)
        self.assertEqual(report["baseline"]["status"], "timeout")
        self.assertIsNone(report["baseline"]["result"])
        self.assertTrue(all(trial["status"] == "not_run" and trial["comparison"] is None for trial in report["trials"]))

    def test_cancel_requested_after_worker_launch_is_distinct(self):
        calls = 0

        def cancel():
            nonlocal calls
            calls += 1
            return calls > 1

        report = run_study(self.input, cancel_requested=cancel)
        self.assertEqual(report["baseline"]["status"], "cancelled")
        self.assertIn("子进程", report["baseline"]["reason"])
        self.assertIsNone(report["baseline"]["result"])
        self.assertTrue(all(trial["status"] == "cancelled" and trial["result"] is None for trial in report["trials"]))

    def test_interrupted_trials_keep_the_completed_baseline_and_sibling_result(self):
        request = deepcopy(self.input)
        request["trials"] = request["trials"][:4]
        execute = research._execute

        def control(case, timeout_s, cancel_requested):
            revision = case["scene"]["revision"]
            if revision == 3:
                return execute(case, 1e-9, cancel_requested)
            if revision == 4:
                signal = iter((False, True))
                return execute(case, timeout_s, lambda: next(signal))
            return execute(case, timeout_s, cancel_requested)

        # Supply real per-case deadlines and cancellation to the B02 subprocess.
        with patch.object(research, "_execute", side_effect=control):
            report = run_study(request)
        self.assertEqual(report["baseline"]["result"], self.study["baseline"]["result"])
        self.assertEqual(report["trials"][0]["result"], self.trials["early-departure"]["result"])
        self.assertEqual([trial["status"] for trial in report["trials"]], [
            "completed", "timeout", "cancelled", "cancelled",
        ])
        self.assertTrue(all(trial["result"] is None for trial in report["trials"][1:]))

    def test_cli_can_replay_the_exported_report(self):
        process = subprocess.run(
            [sys.executable, "-B", "-m", "services.compute.research", "run"],
            input=json.dumps(self.study, ensure_ascii=False).encode("utf-8"),
            capture_output=True,
            cwd=ROOT,
            check=True,
        )
        self.assertEqual(json.loads(process.stdout), self.study)


if __name__ == "__main__":
    unittest.main()
