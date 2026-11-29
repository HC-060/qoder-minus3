import json
import subprocess
import sys
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

from services.compute.exposure import exposure_metrics
from services.compute.result import compute_result
from services.compute.time_values import parse_timestamp


ROOT = Path(__file__).resolve().parents[3]
CONTRACT = ROOT / "contracts" / "v0.1"
RESULT_SCHEMA = Draft202012Validator(
    json.loads((CONTRACT / "schemas" / "result.schema.json").read_text(encoding="utf-8"))
)


def fixture(name):
    return json.loads((CONTRACT / "samples" / "synthetic" / f"{name}.json").read_text(encoding="utf-8"))


def request():
    return {
        "scene": fixture("scene"),
        "field_nodes": {"field-a": "A", "field-b": "B", "field-c": "C"},
        "request_id": "synthetic-review-001",
        "run_id": "synthetic-run-001",
        "result_id": "synthetic-b02-result-001",
        "schedule_artifact_id": "synthetic-schedule-001",
    }


def weather(times, temperatures):
    series = fixture("weather-series")
    series["valid_times"] = times
    series["temperatures"] = []
    for instant, value in zip(times, temperatures, strict=True):
        point = {"valid_at": instant, "temperature_c": value}
        if value is None:
            point["missing_reason"] = "synthetic：空样本反例。"
        series["temperatures"].append(point)
    return series


class ExposureTests(unittest.TestCase):
    def test_contract_fixture_below_threshold_and_equal_threshold(self):
        inputs = request()
        inputs["scene"]["time_window"] = {
            "start_at": "2026-11-25T18:00:00+08:00",
            "end_at": "2026-11-25T20:00:00+08:00",
        }
        inputs.update(weather_series=fixture("weather-series"), threshold_source="synthetic：手算阈值。")
        result = compute_result(**inputs, threshold_c=-2.5)
        RESULT_SCHEMA.validate(result)
        metrics = result["metrics"]
        self.assertEqual(metrics["t_min_c"], -3)
        self.assertEqual(metrics["below_threshold_duration_s"], 3600)
        self.assertEqual(metrics["missing_fraction"], 0)
        self.assertEqual(metrics["intervals"], [
            {"start_at": "2026-11-25T19:00:00+08:00", "end_at": "2026-11-25T20:00:00+08:00"}
        ])
        self.assertEqual(result["data_kind"], "synthetic")
        self.assertEqual(len(result["sources"]), 2)
        self.assertEqual(result["sources"][1]["retrieved_at"], inputs["weather_series"]["retrieved_at"])
        exact = compute_result(**inputs, threshold_c=-3)["metrics"]
        self.assertEqual((exact["below_threshold_duration_s"], exact["intervals"]), (0, []))

    def test_cross_midnight_clips_merges_and_excludes_right_endpoint(self):
        times = ["2026-11-25T23:00:00+08:00", "2026-11-26T00:00:00+08:00",
                 "2026-11-26T01:00:00+08:00", "2026-11-26T02:00:00+08:00"]
        window = {"start_at": "2026-11-25T23:30:00+08:00", "end_at": times[-1]}
        metrics, _ = exposure_metrics(window, weather(times, [-2, -2, -2, -100]), -1, "synthetic")
        self.assertEqual(metrics["below_threshold_duration_s"], 9000)
        self.assertEqual(metrics["t_min_c"], -2)
        self.assertEqual(metrics["intervals"], [window])

    def test_missing_hour_and_null_point_separate_known_intervals(self):
        times = ["2026-11-25T00:00:00Z", "2026-11-25T01:00:00Z",
                 "2026-11-25T03:00:00Z", "2026-11-25T04:00:00Z"]
        window = {"start_at": times[0], "end_at": "2026-11-25T05:00:00Z"}
        metrics, missing = exposure_metrics(window, weather(times, [-2, None, -3, 0]), -1, "synthetic")
        self.assertEqual(metrics["missing_fraction"], 0.4)
        self.assertIsNone(metrics["t_min_c"])
        self.assertIsNone(metrics["below_threshold_duration_s"])
        self.assertTrue(missing["t_min_c"])
        self.assertTrue(missing["below_threshold_duration_s"])
        self.assertEqual(metrics["intervals"], [
            {"start_at": "2026-11-25T00:00:00+00:00", "end_at": "2026-11-25T01:00:00+00:00"},
            {"start_at": "2026-11-25T03:00:00+00:00", "end_at": "2026-11-25T04:00:00+00:00"},
        ])

    def test_empty_sequence_unknown_and_zero_temperature_valid(self):
        times = ["2026-11-25T00:00:00Z"]
        window = {"start_at": times[0], "end_at": "2026-11-25T01:00:00Z"}
        for series in (None, weather([], [])):
            with self.subTest(series_available=series is not None):
                metrics, missing = exposure_metrics(window, series, 0, "synthetic")
                self.assertIsNone(metrics["t_min_c"])
                self.assertIsNone(metrics["below_threshold_duration_s"])
                self.assertEqual(metrics["missing_fraction"], None if series is None else 1)
                self.assertTrue(missing["below_threshold_duration_s"])
        zero, _ = exposure_metrics(window, weather(times, [0]), 0, "synthetic")
        self.assertEqual((zero["t_min_c"], zero["missing_fraction"], zero["below_threshold_duration_s"]), (0, 0, 0))

    def test_reject_duplicate_instants_and_threshold_without_basis(self):
        window = fixture("scene")["time_window"]
        duplicate = weather(["2026-11-25T00:00:00Z", "2026-11-25T08:00:00+08:00"], [-2, -2])
        with self.assertRaisesRegex(ValueError, "重复时刻"):
            exposure_metrics(window, duplicate)
        with self.assertRaisesRegex(ValueError, "来源"):
            exposure_metrics(window, None, -3)


class ScheduleTests(unittest.TestCase):
    def test_three_independent_reference_scenarios(self):
        # Hand-checked from the matrix and deadlines in plan 07 §7.
        cases = (
            (1, "18:00", {"field-a": ("team-1", "18:30", 1800), "field-b": ("team-1", "19:20", 600)}),
            (2, "18:00", {"field-a": ("team-1", "18:30", 1800), "field-b": ("team-1", "19:20", 600),
                           "field-c": ("team-2", "18:55", 300)}),
            (1, "17:10", {"field-a": ("team-1", "17:40", 4800), "field-b": ("team-1", "19:30", 0),
                           "field-c": ("team-1", "18:30", 1800)}),
        )
        for team_count, departure, expected in cases:
            with self.subTest(team_count=team_count, departure=departure):
                inputs = request()
                constraints = inputs["scene"]["constraints"]
                constraints.update(team_count=team_count, departure_time=f"2026-11-25T{departure}:00+08:00")
                result = compute_result(**inputs)
                RESULT_SCHEMA.validate(result)
                self.assertEqual(result["solver"]["solver_status"], "feasible")
                self.assertIsNone(result["solver"]["proof_reference"])
                self.assertEqual(result["solver"]["objective_value"], len(expected))
                self.assertEqual(result["metrics"]["on_time_task_count"], len(expected))
                self.assertEqual(result["metrics"]["completed_task_count"], len(expected))
                teams = {}
                for task in result["preparation_tasks"]:
                    field_id = task["field_id"]
                    if field_id not in expected:
                        self.assertEqual(task["status"], "unscheduled")
                        self.assertIsNone(task["slack_s"])
                        self.assertIn(f"{task['task_id']}.slack_s", result["missing_reasons"])
                        continue
                    team, finish, slack = expected[field_id]
                    self.assertEqual(task["status"], "scheduled")
                    self.assertEqual(task["team_id"], team)
                    self.assertEqual(task["planned_end"], f"2026-11-25T{finish}:00+08:00")
                    self.assertEqual(task["slack_s"], slack)
                    start = parse_timestamp(task["planned_start"])
                    end = parse_timestamp(task["planned_end"])
                    self.assertEqual((end - start).total_seconds(), constraints["task_durations_s"][field_id])
                    teams.setdefault(team, []).append((start, end))
                for visits in teams.values():
                    ordered = sorted(visits)
                    self.assertTrue(all(previous[1] <= following[0] for previous, following in zip(ordered, ordered[1:])))

    def test_missing_matrix_entry_is_an_error_and_blocked_depot_is_infeasible(self):
        inputs = request()
        constraints = inputs["scene"]["constraints"]
        del constraints["travel_time_matrix_s"]["O"]["A"]
        with self.assertRaisesRegex(ValueError, "O → A"):
            compute_result(**inputs)
        constraints["blocked_edges"] = [{"from": node, "to": "O"} for node in "ABC"]
        result = compute_result(**inputs)
        RESULT_SCHEMA.validate(result)
        self.assertEqual(result["solver"]["solver_status"], "infeasible")
        self.assertEqual(result["metrics"]["on_time_task_count"], 0)
        self.assertTrue(all("转场受阻" in task["reason"] for task in result["preparation_tasks"]))

    def test_late_departure_and_unsupported_constraints(self):
        inputs = request()
        constraints = inputs["scene"]["constraints"]
        constraints["departure_time"] = "2026-11-25T20:00:00+08:00"
        result = compute_result(**inputs)
        RESULT_SCHEMA.validate(result)
        self.assertEqual(result["solver"]["solver_status"], "infeasible")
        self.assertTrue(all("超过截止" in task["reason"] for task in result["preparation_tasks"]))
        constraints["team_count"] = 0
        with self.assertRaisesRegex(ValueError, "team_count"):
            compute_result(**inputs)
        constraints.update(team_count=1, material_capacity={"units": 10})
        with self.assertRaisesRegex(ValueError, "物资容量"):
            compute_result(**inputs)

    def test_locked_task_is_not_rescheduled_and_missing_times_are_explicit(self):
        inputs = request()
        inputs["scene"]["constraints"]["completed_tasks"] = ["field-a"]
        result = compute_result(**inputs)
        RESULT_SCHEMA.validate(result)
        locked = result["preparation_tasks"][0]
        self.assertEqual(locked["status"], "completed_locked")
        self.assertIsNone(locked["planned_end"])
        self.assertIn(f"{locked['task_id']}.planned_end", result["missing_reasons"])
        self.assertEqual(result["metrics"]["completed_task_count"], 2)
        self.assertEqual(result["metrics"]["on_time_task_count"], 1)

    def test_cli_emits_contract_result_and_rejects_invalid_scene(self):
        inputs = request()
        for revision in (1, 0):
            with self.subTest(revision=revision):
                inputs["scene"]["revision"] = revision
                process = subprocess.run(
                    [sys.executable, "-B", "-m", "services.compute"],
                    input=json.dumps(inputs).encode("utf-8"),
                    capture_output=True,
                    cwd=ROOT,
                    check=False,
                )
                if revision == 0:
                    self.assertEqual(process.returncode, 2)
                    self.assertEqual(process.stdout, b"")
                    self.assertIn("scene/revision", process.stderr.decode("utf-8"))
                else:
                    self.assertEqual(process.returncode, 0, process.stderr.decode("utf-8"))
                    result = json.loads(process.stdout)
                    RESULT_SCHEMA.validate(result)
                    self.assertEqual(result, compute_result(**inputs))


if __name__ == "__main__":
    unittest.main()
