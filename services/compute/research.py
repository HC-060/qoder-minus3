"""Replay a baseline and single-change sensitivity trials through the B02 CLI."""

import argparse
import csv
import hashlib
import io
import json
import math
import re
import subprocess
import sys
from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryFile
from time import monotonic
from typing import Callable

from .exposure import METHOD_VERSION
from .schedule import SOLVER_VERSION
from .time_values import parse_timestamp


VERSION = "b03-sensitivity-1.0.1"
ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "contracts" / "v0.1" / "samples" / "synthetic"
CASE_KEYS = {"trial_id", "revision", "change"}
SLUG = re.compile(r"[a-z][a-z0-9-]{0,63}")
CancelCheck = Callable[[], bool]


@dataclass(frozen=True)
class Execution:
    status: str
    result: dict | None = None
    reason: str | None = None


def _canonical(data: dict) -> bytes:
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def _slug(value: str, name: str) -> None:
    if not isinstance(value, str) or SLUG.fullmatch(value) is None:
        raise ValueError(f"{name} 须以小写英文字母开头，使用字母、数字或连字符，最多 64 字符。")


def _number(value: object, name: str) -> None:
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError(f"{name} 须为有限数值。")


def _make_trial(baseline: dict, trial: dict, study_id: str, recorded_at: str) -> dict:
    trial_id = trial["trial_id"]
    request = deepcopy(baseline)
    scene = request["scene"]
    scene["parent_revision"] = scene["revision"]
    scene["revision"] = trial["revision"]
    for key in ("request_id", "run_id", "result_id", "schedule_artifact_id"):
        request[key] = f"{baseline[key]}:{study_id}:{trial_id}"

    source = {
        "data_kind": "synthetic",
        "processing_type": "single_change_sensitivity_trial",
        "version": VERSION,
        "retrieved_at": recorded_at,
    }
    source_id = f"b03:{study_id}:{trial_id}"
    if any(item["source_id"] == source_id for item in scene["data_sources"]):
        raise ValueError("试验来源与基线的来源 ID 冲突。")
    scene["data_sources"].append({"source_id": source_id, **source})
    scene["assumptions"].append(f"敏感性试验 {trial_id}，在基线上施加单项合成扰动。")

    change = trial["change"]
    if not isinstance(change, dict) or set(change) != {"kind", "value"}:
        raise ValueError("每个试验须且仅须指定 change.kind 与 change.value。")
    kind, value = change["kind"], change["value"]
    constraints = scene["constraints"]

    if kind == "departure_time":
        parse_timestamp(value)
        constraints[kind] = value
    elif kind == "team_count":
        if type(value) is not int or value < 1:
            raise ValueError("team_count 须为至少 1 的整数。")
        constraints[kind] = value
    elif kind == "task_duration":
        if not isinstance(value, dict) or set(value) != {"field_id", "duration_s"}:
            raise ValueError("task_duration 须给出 field_id 和 duration_s。")
        field = value["field_id"]
        seconds = value["duration_s"]
        if not isinstance(field, str) or field not in constraints["task_durations_s"]:
            raise ValueError("task_duration 须引用基线中有耗时的田块。")
        if field not in {ref["field_id"] for ref in scene["field_refs"]}:
            raise ValueError("task_duration 须引用场景内田块。")
        if type(seconds) is not int or seconds < 0:
            raise ValueError("duration_s 须为非负整数秒。")
        constraints["task_durations_s"][field] = seconds
        constraints["duration_source"] = source_id
        for key in ("task_durations_s", "duration_source"):
            constraints["constraint_provenance"][key] = {"source_id": source_id, "is_demo_assumption": True}
    elif kind == "blocked_edges":
        if not isinstance(value, list) or not value:
            raise ValueError("blocked_edges 须为非空的道路边数组。")
        matrix = constraints["travel_time_matrix_s"]
        edges = {frozenset(edge.values()) for edge in constraints["blocked_edges"]}
        for edge in value:
            if not isinstance(edge, dict) or set(edge) != {"from", "to"}:
                raise ValueError("阻断边须包含 from 与 to。")
            start, end = edge["from"], edge["to"]
            if (
                not isinstance(start, str)
                or not isinstance(end, str)
                or start == end
                or (end not in matrix.get(start, {}) and start not in matrix.get(end, {}))
            ):
                raise ValueError("阻断边须引用同一基线旅行矩阵中的两个不同节点。")
            undirected = frozenset((start, end))
            if undirected not in edges:
                constraints["blocked_edges"].append(dict(edge))
                edges.add(undirected)
    elif kind == "temperature_delta_c":
        _number(value, kind)
        weather = request.get("weather_series")
        if weather is None:
            raise ValueError("温度扰动须有基线 WeatherSeries。")
        weather["series_id"] = f"{weather['series_id']}:{study_id}:{trial_id}"
        weather["data_kind"] = "synthetic"
        weather["sources"].append(source)
        weather["processing_history"].append({
            "processing_type": "sensitivity_temperature_offset",
            "version": VERSION,
            "performed_at": recorded_at,
            "description": f"敏感性试验，已知气温统一偏移 {value} °C，缺测保留。",
        })
        # Preserve equality at thresholds expressed in decimal Celsius.
        delta_c = Decimal(str(value))
        for point in weather["temperatures"]:
            temperature_c = point["temperature_c"]
            if temperature_c is None:
                continue
            _number(temperature_c, "基线气温")
            adjusted_c = float(Decimal(str(temperature_c)) + delta_c)
            _number(adjusted_c, "扰动后气温")
            point["temperature_c"] = adjusted_c
    else:
        raise ValueError("不支持的敏感性条件。")

    if kind in ("departure_time", "team_count", "blocked_edges"):
        constraints["constraint_provenance"][kind] = {"source_id": source_id, "is_demo_assumption": True}
    return request


def _stop(worker: subprocess.Popen, status: str, reason: str) -> Execution:
    if worker.poll() is None:
        worker.kill()
    worker.communicate()
    return Execution(status, reason=reason)


def _execute(request: dict, timeout_s: float, cancel_requested: CancelCheck | None) -> Execution:
    if cancel_requested is not None and cancel_requested():
        return Execution("cancelled", reason="计算开始前收到取消请求。")

    with TemporaryFile() as payload:
        payload.write(_canonical(request))
        payload.seek(0)
        deadline = monotonic() + timeout_s
        with subprocess.Popen(
            [sys.executable, "-B", "-m", "services.compute"],
            cwd=ROOT, stdin=payload, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        ) as worker:
            try:
                while True:
                    if cancel_requested is not None and cancel_requested():
                        return _stop(worker, "cancelled", "本地计算子进程已取消。")
                    remaining = deadline - monotonic()
                    if remaining <= 0:
                        return _stop(worker, "timeout", "本地计算超出单次时限。")
                    try:
                        out, error = worker.communicate(timeout=min(0.1, remaining))
                        break
                    except subprocess.TimeoutExpired:
                        continue
            except KeyboardInterrupt:
                return _stop(worker, "cancelled", "本地计算收到键盘中断，子进程已回收。")
    if worker.returncode != 0:
        reason = error.decode("utf-8", errors="replace").strip()
        return Execution("failed", reason=reason or f"B02 退出码 {worker.returncode}。")
    result = json.loads(out)
    scene = request["scene"]
    expected_ids = (
        scene["scene_id"], scene["revision"], request["request_id"], request["run_id"],
        request["result_id"], request["schedule_artifact_id"],
    )
    summary = result["input_summary"]
    result_ids = (
        summary["scene_id"], summary["revision"], summary["request_id"], result["run_id"],
        result["result_id"], result["schedule"]["artifact_ref"]["artifact_id"],
    )
    if result_ids != expected_ids:
        return Execution("failed", reason="B02 结果的场景版本或任务标识不匹配。")
    status = "infeasible" if result["solver"]["solver_status"] == "infeasible" else "completed"
    return Execution(status, result)


def _metric_deltas(baseline: dict, trial: dict) -> tuple[dict, dict]:
    deltas = {}
    reasons = {}
    for key in ("on_time_task_count", "t_min_c", "below_threshold_duration_s"):
        old, new = baseline["metrics"][key], trial["metrics"][key]
        deltas[key] = new - old if old is not None and new is not None else None
        if deltas[key] is None:
            reasons[key] = "基线或试验的该指标缺失。"
    return deltas, reasons


def _compare(baseline: dict, trial: dict) -> dict:
    bases = {task["field_id"]: task for task in baseline["preparation_tasks"]}
    cases = {task["field_id"]: task for task in trial["preparation_tasks"]}
    if bases.keys() != cases.keys():
        raise ValueError("试验结果的田块与基线不同。")
    deltas, reasons = _metric_deltas(baseline, trial)
    task_changes = []
    for field, before in bases.items():
        after = cases[field]
        base_slack, trial_slack = before["slack_s"], after["slack_s"]
        slack_delta = None
        if base_slack is not None and trial_slack is not None:
            slack_delta = trial_slack - base_slack
        task_changes.append({
            "field_id": field,
            "baseline_status": before["status"],
            "trial_status": after["status"],
            "baseline_planned_end": before["planned_end"],
            "trial_planned_end": after["planned_end"],
            "baseline_slack_s": base_slack,
            "trial_slack_s": trial_slack,
            "slack_delta_s": slack_delta,
            "deadline": after["deadline"],
            "baseline_reason": before["reason"],
            "trial_reason": after["reason"],
            "missing_reasons": (
                {"slack_delta_s": "基线或试验任务的余量缺失。"} if slack_delta is None else {}
            ),
        })

    baseline_on_time = {field for field, task in bases.items() if task["status"] == "scheduled"}
    trial_on_time = {field for field, task in cases.items() if task["status"] == "scheduled"}
    return {
        "metric_deltas": deltas,
        "missing_reasons": reasons,
        "retained_on_time": sorted(baseline_on_time & trial_on_time),
        "new_on_time": sorted(trial_on_time - baseline_on_time),
        "lost_on_time": sorted(baseline_on_time - trial_on_time),
        "unscheduled": sorted(field for field, task in cases.items() if task["status"] == "unscheduled"),
        "tasks": task_changes,
    }


def _outcome(execution: Execution, request: dict) -> dict:
    return {
        "status": execution.status,
        "reason": execution.reason,
        "input_sha256": hashlib.sha256(_canonical(request)).hexdigest(),
        "result": execution.result,
    }


def run_study(experiment: dict, *, cancel_requested: CancelCheck | None = None) -> dict:
    """Return the preserved baseline and outcomes of isolated trial revisions."""
    experiment = deepcopy(experiment)
    study_id = experiment["study_id"]
    _slug(study_id, "study_id")
    recorded_at = experiment["recorded_at"]
    parse_timestamp(recorded_at)
    timeout_s = experiment["timeout_s"]
    _number(timeout_s, "timeout_s")
    if timeout_s <= 0:
        raise ValueError("timeout_s 须大于 0。")
    baseline = experiment["baseline"]
    revision = baseline["scene"]["revision"]
    if type(revision) is not int or revision < 1:
        raise ValueError("基线 revision 须为正整数。")
    trials = experiment["trials"]
    if not isinstance(trials, list) or not trials:
        raise ValueError("至少需要一个试验。")

    prepared = []
    used_ids = set()
    used_revisions = {revision}
    for trial in trials:
        if not isinstance(trial, dict) or set(trial) != CASE_KEYS:
            raise ValueError("试验仅接受 trial_id、revision 和 change。")
        trial_id, trial_rev = trial["trial_id"], trial["revision"]
        _slug(trial_id, "trial_id")
        if trial_id in used_ids:
            raise ValueError("试验 ID 重复。")
        if type(trial_rev) is not int or trial_rev <= revision or trial_rev in used_revisions:
            raise ValueError("每个试验 revision 须大于基线且唯一。")
        used_ids.add(trial_id)
        used_revisions.add(trial_rev)
        prepared.append((trial, _make_trial(baseline, trial, study_id, recorded_at)))

    base_execution = _execute(baseline, timeout_s, cancel_requested)
    outcomes = []
    interrupted = base_execution.status == "cancelled"
    for trial, request in prepared:
        if interrupted:
            execution = Execution("cancelled", reason="研究试验已取消，当前版本未运行。")
        elif base_execution.result is None:
            execution = Execution("not_run", reason="缺少可比较的基线计算结果。")
        else:
            execution = _execute(request, timeout_s, cancel_requested)
        interrupted = interrupted or execution.status == "cancelled"
        comparison = None
        if execution.result is not None and base_execution.result is not None:
            comparison = _compare(base_execution.result, execution.result)
        outcomes.append({**trial, **_outcome(execution, request), "input": request, "comparison": comparison})

    program_files = ("__main__.py", "exposure.py", "schedule.py", "result.py", "time_values.py", "research.py")
    program_dir = Path(__file__).resolve().parent
    return {
        "kind": "sensitivity_study",
        "study_id": study_id,
        "description": "敏感性试验。按各版本的情景条件复算，结果用于比较准备计划和格点暴露。",
        "versions": {
            "research": VERSION, "contract": "v0.1 r4.1",
            "schedule": SOLVER_VERSION, "exposure": METHOD_VERSION,
            "program_sha256": {name: hashlib.sha256((program_dir / name).read_bytes()).hexdigest() for name in program_files},
        },
        "units": {"temperature": "°C", "duration": "s", "length": "m", "area": "m²", "time": "ISO 8601 with offset"},
        "experiment": experiment,
        "baseline": _outcome(base_execution, baseline),
        "trials": outcomes,
    }


def _csv_value(value: object) -> object:
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def render_task_csv(study: dict) -> str:
    if study.get("kind") != "sensitivity_study":
        raise ValueError("CSV 输入须为 B03 研究包。")
    out = io.StringIO(newline="")
    fields = [
        "study_id", "scene_id", "baseline_revision", "trial_id", "trial_revision", "condition",
        "case_status", "case_reason", "on_time_delta_count", "field_id", "baseline_status",
        "trial_status", "baseline_planned_end", "trial_planned_end", "deadline",
        "baseline_slack_s", "trial_slack_s", "slack_delta_s", "baseline_reason", "trial_reason",
        "slack_delta_missing_reason",
    ]
    writer = csv.DictWriter(out, fieldnames=fields, lineterminator="\n")
    writer.writeheader()
    scene = study["experiment"]["baseline"]["scene"]
    for trial in study["trials"]:
        common = {
            "study_id": study["study_id"], "scene_id": scene["scene_id"],
            "baseline_revision": scene["revision"], "trial_id": trial["trial_id"],
            "trial_revision": trial["revision"], "condition": trial["change"]["kind"],
            "case_status": trial["status"], "case_reason": trial["reason"],
        }
        comparison = trial["comparison"]
        if comparison is not None:
            common["on_time_delta_count"] = comparison["metric_deltas"]["on_time_task_count"]
        tasks = [] if comparison is None else comparison["tasks"]
        if not tasks:
            writer.writerow({key: _csv_value(value) for key, value in common.items()})
        for task in tasks:
            row = {key: value for key, value in task.items() if key != "missing_reasons"}
            row["slack_delta_missing_reason"] = task["missing_reasons"].get("slack_delta_s")
            writer.writerow({key: _csv_value(value) for key, value in {**common, **row}.items()})
    return out.getvalue()


def demo_experiment() -> dict:
    scene = json.loads((FIXTURES / "scene.json").read_text(encoding="utf-8"))
    weather = json.loads((FIXTURES / "weather-series.json").read_text(encoding="utf-8"))
    scene["time_window"] = {
        "start_at": "2026-11-25T18:00:00+08:00",
        "end_at": "2026-11-25T20:00:00+08:00",
    }
    params = [
        ("early-departure", "departure_time", "2026-11-25T17:10:00+08:00"),
        ("two-teams", "team_count", 2),
        ("longer-task", "task_duration", {"field_id": "field-a", "duration_s": 2400}),
        ("blocked-road", "blocked_edges", [{"from": "O", "to": "A"}]),
        ("colder-grid", "temperature_delta_c", -1.0),
        ("late-departure", "departure_time", "2026-11-25T20:00:00+08:00"),
    ]
    return {
        "study_id": "b03-three-fields",
        "recorded_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "timeout_s": 8,
        "baseline": {
            "scene": scene,
            "field_nodes": {"field-a": "A", "field-b": "B", "field-c": "C"},
            "request_id": "synthetic-b03-request-baseline",
            "run_id": "synthetic-b03-run-baseline",
            "result_id": "synthetic-b03-result-baseline",
            "schedule_artifact_id": "synthetic-b03-schedule-baseline",
            "weather_series": weather,
            "threshold_c": -2.5,
            "threshold_source": "synthetic：仅用于 B02/B03 手算气温试验。",
        },
        "trials": [
            {"trial_id": name, "revision": revision, "change": {"kind": kind, "value": value}}
            for revision, (name, kind, value) in enumerate(params, start=2)
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("demo", help="Write the synthetic experiment input JSON.")
    commands.add_parser("run", help="Read an experiment or prior study from stdin and write study JSON.")
    commands.add_parser("csv", help="Read a completed study from stdin and write its task comparison CSV.")
    command = parser.parse_args().command
    try:
        if command == "demo":
            output = demo_experiment()
        else:
            data = json.load(sys.stdin.buffer)
            if not isinstance(data, dict):
                raise ValueError("B03 输入须为 JSON 对象。")
            if command == "csv":
                sys.stdout.buffer.write(render_task_csv(data).encode("utf-8"))
                return 0
            output = run_study(data["experiment"] if data.get("kind") == "sensitivity_study" else data)
        sys.stdout.buffer.write((json.dumps(output, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8"))
    except (KeyError, TypeError, ValueError, OverflowError, OSError) as error:
        sys.stderr.buffer.write(f"B03 研究试验失败。{error}\n".encode("utf-8", errors="replace"))
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
