#!/usr/bin/env python3
"""Offline contract checks for contracts/v0.1 r4.1. No business logic."""
from __future__ import annotations

import copy
import json
import platform
import re
import sys
from collections import Counter
from datetime import datetime, timedelta
from importlib.metadata import version as package_version
from itertools import permutations
from pathlib import Path

try:
    from jsonschema import Draft202012Validator
    JSONSCHEMA_AVAILABLE = True
    JSONSCHEMA_IMPORT_ERROR = None
except Exception as exc:  # noqa: BLE001
    Draft202012Validator = None
    JSONSCHEMA_AVAILABLE = False
    JSONSCHEMA_IMPORT_ERROR = exc

ROOT = Path(__file__).resolve().parents[1]
SCHEMAS = ROOT / "schemas"
SYNTHETIC = ROOT / "samples" / "synthetic"
INVALID = ROOT / "samples" / "invalid"
README = ROOT / "README.md"
ADOPTION = ROOT / "ADOPTION.md"
REQUIRED_CONTENT = ROOT / "checks" / "required_content.json"
OBJECTS = ["scene", "field", "weather-series", "run", "result", "artifact"]
ALLOWED_KINDS = {
    "observation", "forecast", "reanalysis", "remote_sensing_inference",
    "user_input", "synthetic",
}
EXPECTED_SOURCE_ENTRIES = 16
TIME_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$")
DATE_LIKE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]")
URL_RE = re.compile(r"https?://[^\s\"'<>]+", re.I)
LOCAL_PATH_RE = re.compile(r"(?:[A-Za-z]:\\|/(?:Users|home|var|tmp)/|file://)", re.I)
CREDENTIAL_RE = re.compile(
    r"(?:Bearer\s+[A-Za-z0-9._-]+|(?:api[_-]?key|password|secret|access[_-]?token)\s*[:=]\s*\S+)",
    re.I,
)
FAILURES: list[str] = []


def fail(message: str) -> None:
    FAILURES.append(message)
    print(f"FAIL {message}")


def status(label: str, errors: int) -> None:
    print(f"{label} STATUS {'OK' if errors == 0 else 'FAIL'} errors={errors}")


def real_url_count(value: str) -> int:
    count = 0
    for match in URL_RE.findall(value):
        host = re.match(r"https?://([^/]+)", match, re.I)
        hostname = host.group(1) if host else ""
        if hostname != "example.invalid" and not hostname.endswith(".invalid"):
            count += 1
    return count


def scan_value(value, location="", counters=None, label="sample", emit_fail=True):
    counters = counters if counters is not None else {
        "source_entries": 0, "source_errors": 0, "real_urls": 0,
        "credentials": 0, "local_paths": 0,
    }
    if isinstance(value, list):
        if location.endswith("/sources") or location.endswith("/data_sources"):
            for source in value:
                counters["source_entries"] += 1
                if source.get("data_kind") != "synthetic" or source.get("data_kind") not in ALLOWED_KINDS:
                    counters["source_errors"] += 1
                    if emit_fail:
                        fail(f"A5 source {label} {location}")
        for index, item in enumerate(value):
            scan_value(item, f"{location}/{index}", counters, label, emit_fail)
    elif isinstance(value, dict):
        for key, item in value.items():
            scan_value(item, f"{location}/{key}", counters, label, emit_fail)
    elif isinstance(value, str):
        found_urls = real_url_count(value)
        if found_urls:
            counters["real_urls"] += found_urls
            if emit_fail:
                fail(f"A5 real URL {label} {location}")
        if CREDENTIAL_RE.search(value):
            counters["credentials"] += 1
            if emit_fail:
                fail(f"A5 credential {label} {location}")
        if LOCAL_PATH_RE.search(value):
            counters["local_paths"] += 1
            if emit_fail:
                fail(f"A5 local path {label} {location}")
    return counters


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def schema_for(name: str):
    return load_json(SCHEMAS / f"{name}.schema.json")


def errors_for(name: str, data):
    return list(Draft202012Validator(schema_for(name)).iter_errors(data))


def deref(schema, node):
    while isinstance(node, dict) and "$ref" in node:
        ref = node["$ref"]
        if not ref.startswith("#/"):
            raise ValueError(f"external ref not allowed: {ref}")
        node = schema
        for token in ref[2:].split("/"):
            node = node[token]
    return node


def pointer_for_error(error, schema, data) -> tuple[str, str]:
    base = list(error.absolute_path)
    if error.validator == "required":
        match = re.search(r"'([^']+)' is a required property", error.message)
        if match:
            return "/" + "/".join([*(str(x) for x in base), match.group(1)]), "required"
    if error.validator == "additionalProperties":
        target = data
        target_schema = schema
        for part in base:
            target_schema = deref(schema, target_schema)
            target = target[part]
            target_schema = target_schema["properties"][part]
        target_schema = deref(schema, target_schema)
        properties = set(target_schema.get("properties", {}))
        patterns = list(target_schema.get("patternProperties", {}))
        extras = [
            key for key in target
            if key not in properties and not any(re.search(pattern, key) for pattern in patterns)
        ]
        if extras:
            return "/" + "/".join([*(str(x) for x in base), sorted(extras)[0]]), "additionalProperties"
    return "/" + "/".join(str(x) for x in base), str(error.validator)


def resolve_schema_path(schema, path: str):
    node = schema
    for raw_part in path.strip("/").split("/"):
        while "$ref" in node:
            ref = node["$ref"]
            if not ref.startswith("#/"):
                raise ValueError(f"external ref not allowed: {ref}")
            node = schema
            for token in ref[2:].split("/"):
                node = node[token]
        part = raw_part.replace("~1", "/").replace("~0", "~")
        if part == "*":
            node = node["items"]
        else:
            node = node["properties"][part]
    return node


def resolve_reason_target(root, holder, key: str):
    if key == "checksum_value":
        return holder["checksum"]["value"]
    if "." in key:
        task_id, prop = key.split(".", 1)
        task = next((item for item in holder["preparation_tasks"] if item["task_id"] == task_id), None)
        return None if task is None else task.get(prop)
    if key in holder:
        return holder[key]
    if isinstance(root.get("metrics"), dict) and key in root["metrics"]:
        return root["metrics"][key]
    if isinstance(root.get("solver"), dict) and key in root["solver"]:
        return root["solver"][key]
    return NotImplemented


def walk_strings(value, path=""):
    if isinstance(value, str):
        yield path, value
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from walk_strings(item, f"{path}/{index}")
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from walk_strings(item, f"{path}/{key}")


def injected_violation_probe() -> int:
    if not JSONSCHEMA_AVAILABLE:
        fail(f"jsonschema import failed: {JSONSCHEMA_IMPORT_ERROR}")
        return 1
    probe = load_json(SYNTHETIC / "run.json")
    probe["status"] = "done"
    errors = errors_for("run", probe)
    print(f"INJECTED_VIOLATION status=done errors={len(errors)}")
    if not errors:
        fail("injected violation was unexpectedly accepted")
    fail("injected violation probe reached FAIL path")
    print(f"TOTAL_FAILURES {len(FAILURES)}")
    return 1


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if not JSONSCHEMA_AVAILABLE:
        fail(f"jsonschema import failed: {JSONSCHEMA_IMPORT_ERROR}")
        print("INSTALL_HINT python -m pip install -r contracts/v0.1/checks/requirements.txt")
        print(f"TOTAL_FAILURES {len(FAILURES)}")
        return 1
    print("== TOOLS ==")
    print(f"python={platform.python_version()} jsonschema={package_version('jsonschema')}")
    print("tool_source=locally installed Python + jsonschema; Node not required")
    status("TOOLS", len(FAILURES))

    print("== B2 JSON PARSE ==")
    json_files = sorted(ROOT.rglob("*.json"))
    for path in json_files:
        try:
            load_json(path)
            print(f"OK {path.relative_to(ROOT).as_posix()}")
        except Exception as exc:  # noqa: BLE001
            fail(f"B2 {path}: {exc}")
    print(f"B2 JSON_FILES {len(json_files)} FAIL_COUNT {len(FAILURES)}")
    status("B2", len(FAILURES))

    schemas = {name: schema_for(name) for name in OBJECTS}
    print("== B3 SCHEMA / ORIGINAL FIXTURES ==")
    b3_start = len(FAILURES)
    c3_positive_total = len(OBJECTS)
    c3_positive_ok = True
    c3_invalid_ok = True
    for name, schema in schemas.items():
        try:
            Draft202012Validator.check_schema(schema)
            print(f"B3 SCHEMA_OK {name}")
        except Exception as exc:  # noqa: BLE001
            fail(f"B3 schema {name}: {exc}")
    for name in OBJECTS:
        data = load_json(SYNTHETIC / f"{name}.json")
        errors = errors_for(name, data)
        if errors:
            fail(f"B3 valid {name}: {[e.message for e in errors]}")
            c3_positive_ok = False
        print(f"B3 VALID {name} {'OK' if not errors else 'FAIL'}")
    for name in OBJECTS:
        data = load_json(SYNTHETIC / f"{name}.json")
        data.pop("data_kind", None)
        errors = errors_for(name, data)
        if errors:
            fail(f"I01 data_kind should be optional for {name}")
        print(f"I01 {name} data_kind_optional={'OK' if not errors else 'FAIL'}")

    original_invalid = {
        "scene.missing-revision.json": ("scene", "/revision", "required"),
        "field.bad-geometry.json": ("field", "/geometry/coordinates", "type"),
        "weather-series.bad-time.json": ("weather-series", "/issued_at", "pattern"),
        "run.bad-status.json": ("run", "/status", "enum"),
        "result.missing-id.json": ("result", "/result_id", "required"),
        "artifact.extra-property.json": ("artifact", "/unexpected_field", "additionalProperties"),
    }
    for filename, (name, expected_pointer, expected_validator) in original_invalid.items():
        data = load_json(INVALID / filename)
        errors = errors_for(name, data)
        actual_pointer = actual_validator = "none"
        if len(errors) == 1:
            actual_pointer, actual_validator = pointer_for_error(errors[0], schemas[name], data)
        ok = len(errors) == 1 and actual_pointer == expected_pointer and actual_validator == expected_validator
        if not ok:
            fail(f"B3 invalid {filename}: errors={len(errors)} pointer={actual_pointer} validator={actual_validator}")
            c3_invalid_ok = False
        print(f"B3 INVALID {filename} errors={len(errors)} pointer={actual_pointer} validator={actual_validator} {'OK' if ok else 'FAIL'}")

    additional_invalid = {
        "run.completed-no-end.json": ("run", "/ended_at", "type"),
        "field.crop-no-source.json": ("field", "/crop_source", "required"),
    }
    for filename, (name, expected_pointer, expected_validator) in additional_invalid.items():
        data = load_json(INVALID / filename)
        errors = errors_for(name, data)
        actual_pointer = actual_validator = "none"
        if len(errors) == 1:
            actual_pointer, actual_validator = pointer_for_error(errors[0], schemas[name], data)
        ok = len(errors) == 1 and actual_pointer == expected_pointer and actual_validator == expected_validator
        if not ok:
            fail(f"C3 invalid {filename}: errors={len(errors)} pointer={actual_pointer} validator={actual_validator}")
            c3_invalid_ok = False
        print(f"C3 INVALID {filename} errors={len(errors)} pointer={actual_pointer} validator={actual_validator} {'OK' if ok else 'FAIL'}")
    status("B3", len(FAILURES) - b3_start)

    print("== B4 NEW NEGATIVE FIXTURES ==")
    b4_start = len(FAILURES)
    new_invalid = {
        "field.null-area-no-reason.json": ("field", "/missing_reasons/area_m2", "required"),
        "artifact.null-byte-count-no-reason.json": ("artifact", "/missing_reasons/byte_count", "required"),
        "weather.null-temperature-no-reason.json": ("weather-series", "/temperatures/0/missing_reason", "required"),
        "result.unknown-missing-reason-key.json": ("result", "/missing_reasons/task-c.unknown", "additionalProperties"),
    }
    for filename, (name, expected_pointer, expected_validator) in new_invalid.items():
        data = load_json(INVALID / filename)
        errors = errors_for(name, data)
        actual_pointer = actual_validator = "none"
        if len(errors) == 1:
            actual_pointer, actual_validator = pointer_for_error(errors[0], schemas[name], data)
        ok = len(errors) == 1 and actual_pointer == expected_pointer and actual_validator == expected_validator
        if not ok:
            fail(f"B4 {filename}: errors={len(errors)} pointer={actual_pointer} validator={actual_validator}")
            c3_invalid_ok = False
        print(f"B4 {filename} errors={len(errors)} pointer={actual_pointer} {'OK' if ok else 'FAIL'}")
    invalid_total = len(original_invalid) + len(additional_invalid) + len(new_invalid)
    print(f"C3 INVALID_TOTAL {invalid_total} one_error_each={c3_invalid_ok}")
    status("B4", len(FAILURES) - b4_start)

    print("== B5 NEW POSITIVE FIXTURES ==")
    b5_start = len(FAILURES)
    positives = {
        "result.nonempty-intervals.json": ("result", lambda d: len(d["metrics"]["intervals"]) == 1),
        "result.other-unscheduled-task.json": ("result", lambda d: any(t["task_id"] == "task-d" and t["status"] == "unscheduled" for t in d["preparation_tasks"]) and "task-d.slack_s" in d["missing_reasons"]),
        "run.queued.json": ("run", lambda d: d["status"] == "queued" and d["started_at"] is None and d["ended_at"] is None),
        "run.failed-before-start.json": ("run", lambda d: d["status"] == "failed" and d["started_at"] is None and isinstance(d["ended_at"], str)),
        "field.unknown-crop.json": ("field", lambda d: d["crop"] == "unknown" and d["stage"] == "unknown" and "crop_source" not in d and "stage_source" not in d),
    }
    for filename, (name, predicate) in positives.items():
        c3_positive_total += 1
        data = load_json(SYNTHETIC / filename)
        errors = errors_for(name, data)
        ok = not errors and predicate(data) and data.get("data_kind") == "synthetic"
        if not ok:
            fail(f"B5 {filename}: {[e.message for e in errors]}")
            c3_positive_ok = False
        print(f"B5 {filename} {'OK' if ok else 'FAIL'} errors={len(errors)}")
    print(f"C3 POSITIVE_TOTAL {c3_positive_total} all_valid={c3_positive_ok}")
    status("B5", len(FAILURES) - b5_start)

    print("== B6 CONSTRAINT PROVENANCE ==")
    b6_start = len(FAILURES)
    scene = load_json(SYNTHETIC / "scene.json")
    source_ids = {source["source_id"] for source in scene["data_sources"]}
    minimum = [
        ("team_count", "team_count"),
        ("departure_time", "departure_time"),
        ("depot", "depot"),
        ("travel_time_source", "travel_time_source"),
        ("task_durations_s", "task_durations"),
        ("task_deadlines", "task_deadlines"),
        ("blocked_edges", "blocked_edges"),
        ("completed_tasks", "completed_tasks"),
        ("material_capacity", "material_capacity"),
        ("priority_rule", "priority_rule"),
    ]
    provenance_missing = 0
    provenance_schema = schemas["scene"]["$defs"]["ConstraintProvenance"]
    for schema_key, doc_name in minimum:
        entry = scene["constraints"].get("constraint_provenance", {}).get(schema_key)
        ok = bool(
            entry
            and entry.get("source_id") in source_ids
            and entry.get("is_demo_assumption") is True
            and schema_key in provenance_schema.get("required", [])
        )
        if not ok:
            provenance_missing += 1
            fail(f"B6 provenance {doc_name}")
        print(f"B6 {doc_name} source={entry.get('source_id') if entry else None} demo={entry.get('is_demo_assumption') if entry else None} {'OK' if ok else 'FAIL'}")
    print(f"B6 MINIMUM_ITEMS {len(minimum)} MISSING {provenance_missing}")
    status("B6", len(FAILURES) - b6_start)

    print("== B7 FIELD BINDINGS / AREA METADATA ==")
    b7_start = len(FAILURES)
    field_schema = schemas["field"]
    field = load_json(SYNTHETIC / "field.json")
    field_sources = {source["source_id"] for source in field["sources"]}
    for key in ["area_method", "area_crs"]:
        present = key in field_schema.get("required", []) and key in field_schema.get("properties", {}) and key in field
        if not present:
            fail(f"B7 missing {key}")
        print(f"B7 {key} present={present} value={field.get(key)}")
    geometry_optional = "geometry_source" in field_schema.get("properties", {}) and "geometry_source" not in field_schema.get("required", [])
    geometry_bound = field.get("geometry_source") in field_sources
    if not geometry_optional or not geometry_bound:
        fail("B7 geometry_source optional/bound")
    print(f"B7 geometry_source optional={geometry_optional} bound={geometry_bound} source_id={field.get('geometry_source')}")
    for key in ["crop_source", "stage_source"]:
        ok = field.get(key) in field_sources
        if not ok:
            fail(f"B7 unbound {key}")
        print(f"B7 {key} bound={ok} source_id={field.get(key)}")
    for key in ["area_m2", "area_method", "area_crs"]:
        ok = field[key] is None and bool(field["missing_reasons"].get(key))
        if not ok:
            fail(f"B7 null pairing {key}")
        print(f"B7 {key} null_with_reason={ok}")
    status("B7", len(FAILURES) - b7_start)
    print("== C7 FIELD SOURCE CONDITIONS ==")
    c7_start = len(FAILURES)
    unknown_crop = load_json(SYNTHETIC / "field.unknown-crop.json")
    unknown_errors = errors_for("field", unknown_crop)
    unknown_ok = not unknown_errors and unknown_crop.get("crop") == "unknown" and unknown_crop.get("stage") == "unknown" and "crop_source" not in unknown_crop and "stage_source" not in unknown_crop
    crop_missing = load_json(INVALID / "field.crop-no-source.json")
    crop_missing_errors = errors_for("field", crop_missing)
    crop_missing_rejected = len(crop_missing_errors) == 1
    if not unknown_ok:
        fail(f"C7 unknown crop without source rejected: {[e.message for e in unknown_errors]}")
    if not crop_missing_rejected:
        fail(f"C7 non-unknown crop without source errors={len(crop_missing_errors)}")
    print(f"C7 geometry_source optional={geometry_optional} bound={geometry_bound}")
    print(f"C7 unknown_crop_stage_without_source={'ACCEPTED' if unknown_ok else 'REJECTED'} errors={len(unknown_errors)}")
    print(f"C7 nonunknown_crop_without_source={'REJECTED' if crop_missing_rejected else 'ACCEPTED'} errors={len(crop_missing_errors)}")
    status("C7", len(FAILURES) - c7_start)

    print("== I03 NULL-PAIRING PROBES ==")
    i03_start = len(FAILURES)
    probes = []
    probe = copy.deepcopy(field)
    probe["missing_reasons"].pop("area_method")
    probes.append(("field.area_method", "field", probe))
    probe = load_json(SYNTHETIC / "artifact.json")
    probe["missing_reasons"].pop("checksum_value")
    probes.append(("artifact.checksum.value", "artifact", probe))
    probe = load_json(SYNTHETIC / "artifact.json")
    probe["valid_until"] = None
    probe["missing_reasons"].pop("valid_until", None)
    probes.append(("artifact.valid_until", "artifact", probe))
    probe = load_json(SYNTHETIC / "result.json")
    probe["missing_reasons"].pop("t_min_c")
    probes.append(("result.metrics.t_min_c", "result", probe))
    probe = load_json(SYNTHETIC / "weather-series.json")
    probe["missing_reasons"].pop("available_at")
    probes.append(("weather.available_at", "weather-series", probe))
    for label, name, data in probes:
        errors = errors_for(name, data)
        ok = bool(errors)
        if not ok:
            fail(f"I03 probe accepted {label}")
        print(f"I03 PROBE {label} {'REJECTED' if ok else 'ACCEPTED'} errors={len(errors)}")
    status("I03", len(FAILURES) - i03_start)

    print("== C4 RUN STATUS CONDITION PROBES ==")
    c4_start = len(FAILURES)
    queued = load_json(SYNTHETIC / "run.queued.json")
    queued_errors = errors_for("run", queued)
    queued_ok = not queued_errors
    completed_probe = load_json(SYNTHETIC / "run.json")
    completed_probe["ended_at"] = None
    completed_errors = errors_for("run", completed_probe)
    completed_rejected = len(completed_errors) == 1
    failed_before_start = load_json(SYNTHETIC / "run.failed-before-start.json")
    failed_errors = errors_for("run", failed_before_start)
    failed_ok = not failed_errors and failed_before_start["started_at"] is None
    if not queued_ok:
        fail(f"C4 queued null rejected: {[e.message for e in queued_errors]}")
    if not completed_rejected:
        fail(f"C4 completed null end errors={len(completed_errors)}")
    if not failed_ok:
        fail(f"C4 failed before start rejected: {[e.message for e in failed_errors]}")
    print(f"C4 queued_null={'ACCEPTED' if queued_ok else 'REJECTED'} errors={len(queued_errors)}")
    print(f"C4 completed_null_end={'REJECTED' if completed_rejected else 'ACCEPTED'} errors={len(completed_errors)}")
    print(f"C4 failed_null_start={'ACCEPTED' if failed_ok else 'REJECTED'} errors={len(failed_errors)}")
    status("C4", len(FAILURES) - c4_start)

    print("== B8 OPEN PLACEHOLDERS ==")
    b8_start = len(FAILURES)
    before = {"type": ["object", "null"], "additionalProperties": False, "properties": {}}
    material_after = schemas["scene"]["$defs"]["Constraints"]["properties"]["material_capacity"]
    error_after = schemas["run"]["properties"]["error"]
    print("B8 BEFORE " + json.dumps(before, ensure_ascii=False, sort_keys=True))
    print("B8 MATERIAL_AFTER " + json.dumps(material_after, ensure_ascii=False, sort_keys=True))
    print("B8 ERROR_AFTER " + json.dumps(error_after, ensure_ascii=False, sort_keys=True))
    scene_placeholder = copy.deepcopy(scene)
    scene_placeholder["constraints"]["material_capacity"] = {"demo_placeholder": "accepted"}
    run = load_json(SYNTHETIC / "run.json")
    run_placeholder = copy.deepcopy(run)
    run_placeholder["error"] = {"demo_placeholder": "accepted"}
    material_ok = not errors_for("scene", scene_placeholder)
    error_ok = not errors_for("run", run_placeholder)
    if not material_ok or not error_ok:
        fail("B8 nonempty placeholder rejected")
    print(f"B8 material_capacity_nonempty={'ACCEPTED' if material_ok else 'REJECTED'}")
    print(f"B8 error_nonempty={'ACCEPTED' if error_ok else 'REJECTED'}")
    status("B8", len(FAILURES) - b8_start)

    print("== B9 RUN TIME SEMANTICS ==")
    b9_start = len(FAILURES)
    weather = load_json(SYNTHETIC / "weather-series.json")
    retrieved = datetime.fromisoformat(weather["retrieved_at"])
    started = datetime.fromisoformat(run["started_at"])
    ended = datetime.fromisoformat(run["ended_at"])
    departure = datetime.fromisoformat(scene["constraints"]["departure_time"])
    comparisons = [retrieved < started, started < ended, ended < departure]
    print(f"B9 weather.retrieved_at={weather['retrieved_at']}")
    print(f"B9 run.started_at={run['started_at']}")
    print(f"B9 run.ended_at={run['ended_at']}")
    print(f"B9 scene.departure_time={scene['constraints']['departure_time']}")
    print(f"B9 retrieved<started={comparisons[0]} started<ended={comparisons[1]} ended<departure={comparisons[2]}")
    if not all(comparisons):
        fail("B9 time ordering")
    status("B9", len(FAILURES) - b9_start)

    print("== B10 README / B11 SECTION 1 COVERAGE ==")
    b10_start = len(FAILURES)
    readme = README.read_text(encoding="utf-8")
    adoption = ADOPTION.read_text(encoding="utf-8")
    required_tokens = [
        "`/time_window`", "`/field_refs`", "`/input_summary`", "`/schedule` 包装",
        "`/missing_reasons` 点键约定", "`missing_fraction` 的 0–1 口径",
        "v0.1 r4.1 / 2026-11-27", "A8 实际结论：部分达标",
    ]
    for token in required_tokens:
        ok = token in readme
        if not ok:
            fail(f"B10 README token {token}")
        print(f"B10 README {token} {'OK' if ok else 'FAIL'}")
    adoption_tokens = [
        "六对象用途与必需字段速查", "四条硬口径", "A/B/C 遵守清单", "如何跑检查",
        "已决口径表", "变更通道", "J4", "J5", "J6", "J12",
        "lead 在真人豁免 A/B 评审后做的临时决定",
        "CR-010 CLOSED", "CR-011", "CR-012", "CR-013", "CR-014", "CR-015", "CR-016",
        "rN 修订由 lead 批准", "v0.2 由 lead + 真人批准", "凡触及 Source 结构",
        "Python 最低 3.9", "Node 不是依赖", "给 A/B 的嵌套 AGENTS.md 片段",
        "状态（OPEN/CLOSED）", "CR-012 CLOSED", "CR-016 CLOSED",
    ]
    for token in adoption_tokens:
        ok = token in adoption
        if not ok:
            fail(f"B10 ADOPTION token {token}")
        print(f"B10 ADOPTION {token} {'OK' if ok else 'FAIL'}")
    status("B10", len(FAILURES) - b10_start)

    print("== B11 FIXED BASELINE / README COVERAGE ==")
    b11_start = len(FAILURES)
    baseline = load_json(REQUIRED_CONTENT)
    baseline_items = baseline["items"]
    if baseline.get("count") != len(baseline_items) or len(baseline_items) != 45:
        fail(f"B11 baseline count invalid: declared={baseline.get('count')} actual={len(baseline_items)}")

    def evaluate_coverage(text):
        section_text = text.split("## 2. 六对象必需内容对照（E-01）", 1)[1].split("## 3.", 1)[0]
        parsed_rows = []
        for line in section_text.splitlines():
            if re.match(r"\| (Scene|Field|WeatherSeries|Run|Result|Artifact) \|", line):
                columns = [column.strip() for column in line.strip().strip("|").split("|")]
                parsed_rows.append({
                    "line": line,
                    "object": columns[0],
                    "content": columns[1],
                    "path_cell": columns[2],
                    "paths": re.findall(r"`([^`]+)`", columns[2]),
                    "evidence": columns[3],
                })
        row_map = {(row["object"], row["content"]): row for row in parsed_rows}
        duplicates = sorted(key for key, count in Counter((row["object"], row["content"]) for row in parsed_rows).items() if count > 1)
        missing = []
        extra = sorted(set(row_map) - {(item["object"], item["content"]) for item in baseline_items})
        covered = 0
        root_failures = []
        row_results = {}
        for item in baseline_items:
            key = (item["object"], item["content"])
            row = row_map.get(key)
            if row is None:
                missing.append(item["id"])
                row_results[item["id"]] = False
                continue
            item_failure_start = len(root_failures)
            if row["evidence"] != item["evidence"]:
                root_failures.append(f"{item['id']} evidence {row['evidence']} != {item['evidence']}")
            if set(row["paths"]) != set(item["paths"]):
                root_failures.append(f"{item['id']} paths {row['paths']} != {item['paths']}")
            for note in item.get("readme_notes", []):
                if note not in row["path_cell"]:
                    root_failures.append(f"{item['id']} missing README note {note}")
            schema_key = {"WeatherSeries": "weather-series"}.get(item["object"], item["object"].lower())
            schema = schemas[schema_key]
            for root, mode in item["root_requirements"].items():
                if root not in schema.get("properties", {}):
                    root_failures.append(f"{item['id']} root property absent {root}")
                elif mode == "required" and root not in schema.get("required", []):
                    root_failures.append(f"{item['id']} root not required {root}")
                elif mode != "required" and root in schema.get("required", []):
                    root_failures.append(f"{item['id']} root unexpectedly required {root}")
            for path in item["paths"]:
                try:
                    resolve_schema_path(schema, path)
                except Exception as exc:  # noqa: BLE001
                    root_failures.append(f"{item['id']} path {path}: {exc}")
            row_results[item["id"]] = len(root_failures) == item_failure_start
            if row_results[item["id"]]:
                covered += 1
        return parsed_rows, missing, extra, covered, root_failures, duplicates, row_results

    rows, missing_rows, extra_rows, covered, root_failures, duplicate_rows, row_results = evaluate_coverage(readme)
    for index, item in enumerate(baseline_items, 1):
        rendered = ", ".join(item["paths"])
        row_ok = row_results.get(item["id"], False)
        print(f"B11 {index:02d} {item['object']} {item['content']} -> {rendered} [{item['evidence']}] {'OK' if row_ok else 'FAIL'}")
    for message in missing_rows:
        fail(f"B11 MISSING {message}")
    for key in extra_rows:
        fail(f"B11 EXTRA {key}")
    for key in duplicate_rows:
        fail(f"B11 DUPLICATE {key}")
    for message in root_failures:
        fail(f"B11 ROOT {message}")
    print(f"B11 BASELINE_TOTAL={len(baseline_items)} README_ROWS={len(rows)} COVERED={covered} MISSING={len(missing_rows)} EXTRA={len(extra_rows)} DUPLICATES={len(duplicate_rows)} ROOT_FAILURES={len(root_failures)}")
    first_line = rows[0]["line"]
    mutated_readme = readme.replace(first_line + "\n", "", 1)
    _, mutated_missing, _, _, _, _, _ = evaluate_coverage(mutated_readme)
    if not mutated_missing:
        fail("B11 selftest failed to detect deleted README row")
    print(f"B11 SELFTEST deleted_readme_row_missing={len(mutated_missing)} first={mutated_missing[0] if mutated_missing else 'none'}")
    duplicated_readme = readme.replace(first_line + "\n", first_line + "\n" + first_line + "\n", 1)
    _, _, _, _, _, mutated_duplicates, _ = evaluate_coverage(duplicated_readme)
    if not mutated_duplicates:
        fail("B11 selftest failed to detect duplicate README row")
    print(f"B11 SELFTEST duplicate_readme_rows={len(mutated_duplicates)} first={mutated_duplicates[0] if mutated_duplicates else 'none'}")
    status("B11", len(FAILURES) - b11_start)

    print("== A3 REQUIRED KEYS ==")
    a3_start = len(FAILURES)
    for name in OBJECTS:
        data = load_json(SYNTHETIC / f"{name}.json")
        required = schemas[name].get("required", [])
        missing = [key for key in required if key not in data]
        if missing:
            fail(f"A3 {name} missing {missing}")
        print(f"A3 {name} {'OK' if not missing else 'FAIL'} {len(required)} missing={len(missing)}")
    status("A3", len(FAILURES) - a3_start)

    print("== A4 TIME / MISSING / UNITS ==")
    time_count = 0
    reason_count = 0
    a4_errors = 0
    for path in sorted(SYNTHETIC.glob("*.json")):
        data = load_json(path)
        for location, value in walk_strings(data):
            if DATE_LIKE_RE.match(value):
                time_count += 1
                if not TIME_RE.match(value):
                    a4_errors += 1
                    fail(f"A4 time {path.name} {location}={value}")
        holder = data.get("missing_reasons")
        if isinstance(holder, dict):
            for key, reason in holder.items():
                reason_count += 1
                target = resolve_reason_target(data, data, key)
                if target is NotImplemented or target is not None or not isinstance(reason, str) or not reason.strip():
                    a4_errors += 1
                    fail(f"A4 reason {path.name} {key} target={target!r}")
        if path.name.startswith("weather-series"):
            nullable = [
                "native_grid_id", "native_grid_resolution_m", "provider", "dataset", "dataset_version",
                "source_url", "license_ref", "retrieved_at", "issued_at", "available_at",
                "native_grid_elevation_m", "target_elevation_m", "elevation_processing",
                "missing_fraction", "method_version",
            ]
            for key in nullable:
                if data[key] is None and not data["missing_reasons"].get(key):
                    a4_errors += 1
                    fail(f"A4 weather null without reason {key}")
            for point in data["temperatures"]:
                if point["temperature_c"] is None and not point.get("missing_reason"):
                    a4_errors += 1
                    fail("A4 temperature null without local reason")
        if path.name.startswith("result"):
            metric_keys = [
                "temperature_variable", "elevation_m", "t_min_c", "threshold_c", "threshold_source",
                "below_threshold_duration_s", "missing_fraction", "spatial_representativeness",
            ]
            for key in metric_keys:
                if data["metrics"][key] is None and not data["missing_reasons"].get(key):
                    a4_errors += 1
                    fail(f"A4 metric null without reason {key}")
            for task in data["preparation_tasks"]:
                for key in ["planned_start", "planned_end", "slack_s"]:
                    if task[key] is None and not data["missing_reasons"].get(f"{task['task_id']}.{key}"):
                        a4_errors += 1
                        fail(f"A4 task null without reason {task['task_id']}.{key}")
    for filename, geom in [("scene.json", scene["aoi"]), ("field.json", field["geometry"])]:
        for ring in geom["coordinates"]:
            if len(ring) < 4 or ring[0] != ring[-1]:
                a4_errors += 1
                fail(f"A4 polygon not closed {filename}")
    unit_tokens = ["Field `/area_m2`", "平方米（m²）", "`/temperatures/*/temperature_c`", "摄氏度（°C）", "`/constraints/task_durations_s` 的值", "秒（s）"]
    unit_results = {token: token in readme for token in unit_tokens}
    for token, present in unit_results.items():
        if not present:
            a4_errors += 1
            fail(f"A4 README unit token {token}")
    units_ok = all(unit_results.values())
    print(f"A4 TIME_OK {time_count} MISSING_REASON_OK {reason_count} UNIT_TABLE_OK={units_ok} area=m2 temperature=C duration=s")
    print(f"A4 STATUS {'OK' if a4_errors == 0 else 'FAIL'} errors={a4_errors}")

    print("== A5 SOURCES / LEAKS ==")
    a5_start = len(FAILURES)
    counters = {
        "source_entries": 0, "source_errors": 0, "real_urls": 0,
        "credentials": 0, "local_paths": 0,
    }
    markers = 0
    sample_count = 0
    marker_errors = 0
    for path in sorted((ROOT / "samples").rglob("*.json")):
        sample_count += 1
        data = load_json(path)
        if data.get("data_kind") != "synthetic":
            marker_errors += 1
            fail(f"A5 top marker {path.name}")
        else:
            markers += 1
        scan_value(data, counters=counters, label=path.name, emit_fail=True)
    source_count_ok = counters["source_entries"] == EXPECTED_SOURCE_ENTRIES
    if not source_count_ok:
        fail(f"A5 source entry drift expected={EXPECTED_SOURCE_ENTRIES} actual={counters['source_entries']}")
    added_source = copy.deepcopy(field)
    added_source["sources"].append({**copy.deepcopy(field["sources"][0]), "source_id": "synthetic-selftest-extra"})
    added_counters = scan_value(added_source, label="source-count-add-selftest", emit_fail=False)
    removed_source = copy.deepcopy(field)
    removed_source["sources"].pop()
    removed_counters = scan_value(removed_source, label="source-count-remove-selftest", emit_fail=False)
    add_detected = added_counters["source_entries"] != EXPECTED_SOURCE_ENTRIES
    remove_detected = removed_counters["source_entries"] != EXPECTED_SOURCE_ENTRIES
    if not add_detected or not remove_detected:
        fail(f"A5 source count selftest failed add={added_counters['source_entries']} remove={removed_counters['source_entries']}")
    enum_sets = []
    for name in ["scene", "field", "weather-series", "result"]:
        enum = schemas[name]["$defs"]["Source"]["properties"]["data_kind"].get("enum", [])
        enum_sets.append(set(enum))
        if set(enum) != ALLOWED_KINDS:
            counters["source_errors"] += 1
            fail(f"A5 enum {name}")
    enum_values = len(set.intersection(*enum_sets)) if enum_sets else 0
    all_synthetic = counters["source_errors"] == 0 and marker_errors == 0 and counters["source_entries"] > 0
    selftest = copy.deepcopy(field)
    selftest_url = "https://" + "example" + ".com/selftest"
    selftest_credential = "api_key" + "=" + "selftest"
    selftest_path = "C:" + "\\" + "Users" + "\\selftest"
    selftest["quality_note"] = " | ".join([selftest_url, selftest_credential, selftest_path])
    selftest_counters = scan_value(selftest, label="in-memory-selftest", emit_fail=False)
    if not all(selftest_counters[key] >= 1 for key in ["real_urls", "credentials", "local_paths"]):
        fail(f"A5 selftest missed a leak class: {selftest_counters}")
    leak_total = counters["real_urls"] + counters["credentials"] + counters["local_paths"]
    print(f"A5 SOURCE_ENTRIES_OK {counters['source_entries']} expected={EXPECTED_SOURCE_ENTRIES} count_ok={source_count_ok} all_synthetic={all_synthetic} enum_values={enum_values}")
    print(f"A5 SOURCE_COUNT_SELFTEST expected={EXPECTED_SOURCE_ENTRIES} added={added_counters['source_entries']} add_fail_path={add_detected} removed={removed_counters['source_entries']} remove_fail_path={remove_detected}")
    print(f"A5 SAMPLE_MARKERS_OK {markers}/{sample_count} all_synthetic={markers == sample_count}")
    print(f"A5 LEAK_MATCHES {leak_total} real_url={counters['real_urls']} credential={counters['credentials']} local_path={counters['local_paths']}")
    print(f"A5 SELFTEST real_url={selftest_counters['real_urls']} credential={selftest_counters['credentials']} local_path={selftest_counters['local_paths']}")
    status("A5", len(FAILURES) - a5_start)

    print("== A6 WEATHER METADATA ==")
    a6_start = len(FAILURES)
    metadata = [
        "provider", "dataset", "dataset_version", "source_url", "license_ref", "retrieved_at", "issued_at",
        "available_at", "valid_times", "native_grid_id", "native_grid_resolution_m", "native_grid_elevation_m",
        "target_elevation_m", "elevation_processing", "missing_fraction", "method_version",
    ]
    absent = [key for key in metadata if key not in schemas["weather-series"]["required"] or key not in weather]
    metadata_ok = not absent and "processing_history" in schemas["weather-series"]["required"]
    if not metadata_ok:
        fail(f"A6 weather metadata {absent}")
    print(f"A6 weather-series METADATA_OK={metadata_ok} section3_listed={len(metadata)} extra_processing_records=1 absent={len(absent)}")
    print("A6 COUNT_NOTE task_card_says_17 source_07_L32_lists_16 cr010_closed=true")
    status("A6", len(FAILURES) - a6_start)

    print("== A7 FIXED CASE / INDEPENDENT ENUMERATION ==")
    a7_start = len(FAILURES)
    result = load_json(SYNTHETIC / "result.json")
    tasks = {task["field_id"]: task for task in result["preparation_tasks"]}
    baseline_ok = (
        result["metrics"]["team_count"] == 1
        and scene["constraints"]["departure_time"] == "2026-11-25T18:00:00+08:00"
        and tasks["field-a"]["planned_end"] == "2026-11-25T18:30:00+08:00"
        and tasks["field-b"]["planned_end"] == "2026-11-25T19:20:00+08:00"
        and tasks["field-a"]["slack_s"] == 1800
        and tasks["field-b"]["slack_s"] == 600
        and tasks["field-c"]["status"] == "unscheduled"
        and result["solver"]["solver_status"] == "feasible"
        and result["solver"]["proof_reference"] is None
    )
    if not baseline_ok:
        fail("A7 baseline sample")
    start = datetime.fromisoformat("2026-11-25T18:00:00+08:00")
    travel = {
        ("O", "A"): 10, ("O", "B"): 10, ("O", "C"): 25,
        ("A", "O"): 10, ("A", "B"): 10, ("A", "C"): 20,
        ("B", "O"): 10, ("B", "A"): 10, ("B", "C"): 20,
        ("C", "O"): 25, ("C", "A"): 20, ("C", "B"): 20,
    }
    service = {"A": 20, "B": 40, "C": 30}
    deadline = {
        "A": datetime.fromisoformat("2026-11-25T19:00:00+08:00"),
        "B": datetime.fromisoformat("2026-11-25T19:30:00+08:00"),
        "C": datetime.fromisoformat("2026-11-25T19:00:00+08:00"),
    }
    routes = []
    for order in permutations("ABC"):
        now, previous, ends = start, "O", {}
        for field_name in order:
            now += timedelta(minutes=travel[(previous, field_name)] + service[field_name])
            ends[field_name] = now
            previous = field_name
        routes.append((sum(ends[field_name] <= deadline[field_name] for field_name in order), order, ends))
    best = max(route[0] for route in routes)
    chosen = next(route for route in routes if route[1] == ("A", "B", "C"))
    enumeration_ok = (
        best == 2
        and chosen[2]["A"].isoformat() == "2026-11-25T18:30:00+08:00"
        and chosen[2]["B"].isoformat() == "2026-11-25T19:20:00+08:00"
        and chosen[2]["C"].isoformat() == "2026-11-25T20:10:00+08:00"
        and chosen[2]["C"] > deadline["C"]
        and result["metrics"]["completed_task_count"] == best == result["solver"]["objective_value"]
    )
    if not enumeration_ok:
        fail("A7 enumeration")
    print(f"A7 SAMPLE_OK={baseline_ok} team_count={result['metrics']['team_count']} departure={scene['constraints']['departure_time']} A={tasks['field-a']['planned_end']} B={tasks['field-b']['planned_end']} C={tasks['field-c']['status']}")
    print(f"A7 ENUMERATION_OK={enumeration_ok} permutations={len(routes)} max_on_time={best} route=O-A-B-C C_complete={chosen[2]['C'].isoformat()}")
    optimal_claim_ok = result["solver"]["solver_status"] == "feasible" and result["solver"]["proof_reference"] is None
    print(f"A7 OPTIMAL_CLAIM_OK={optimal_claim_ok} status={result['solver']['solver_status']} proof={result['solver']['proof_reference']}")
    status("A7", len(FAILURES) - a7_start)

    print("== A8 STRICTNESS WITH DECLARED EXCEPTIONS ==")
    a8_start = len(FAILURES)
    allowed_open = {
        "/$defs/Constraints/properties/material_capacity",
        "/properties/error",
    }
    counts = {"closed": 0, "open": 0}
    undeclared = 0

    def inspect(node, pointer=""):
        nonlocal undeclared
        if isinstance(node, dict):
            types = node.get("type", [])
            types = [types] if isinstance(types, str) else types
            if "object" in types:
                if node.get("additionalProperties") is False:
                    counts["closed"] += 1
                elif pointer in allowed_open:
                    counts["open"] += 1
                else:
                    undeclared += 1
                    fail(f"A8 undeclared open object {pointer}")
            for key, value in node.items():
                inspect(value, f"{pointer}/{key}")
        elif isinstance(node, list):
            for index, value in enumerate(node):
                inspect(value, f"{pointer}/{index}")

    for schema in schemas.values():
        inspect(schema)
    solver_schema = schemas["result"]["properties"]["solver"]["properties"]["solver_status"]
    solver_has_enum = "enum" in solver_schema
    solver_description = solver_schema.get("description", "")
    known_match = re.search(r"已知值 ([^，]+)，列举非穷尽", solver_description)
    known_values = known_match.group(1).split("/") if known_match else []
    solver_ok = solver_schema.get("type") == "string" and not solver_has_enum and len(known_values) == 4 and "列举非穷尽" in solver_description
    if not solver_ok or undeclared:
        fail("A8 solver status or undeclared open object")
    print(f"A8 OBJECTS_CLOSED {counts['closed']} DECLARED_OPEN {counts['open']} UNDECLARED_OPEN {undeclared}")
    print(f"A8 OPEN_PLACEHOLDERS material_capacity,error documented={'A8 实际结论：部分达标' in readme}")
    print(f"A8 SOLVER_STATUS_OK={solver_ok} type={solver_schema.get('type')} enum={solver_has_enum} known_values={len(known_values)} non_exhaustive={'列举非穷尽' in solver_description}")
    print("A8 STATUS partial_original_all_closed_not_met lead_exceptions_applied=2")
    status("A8", len(FAILURES) - a8_start)

    print("== A9 ORIGINAL INVALID FIXTURES ==")
    a9_start = len(FAILURES)
    for filename, (name, expected_pointer, expected_validator) in original_invalid.items():
        data = load_json(INVALID / filename)
        errors = errors_for(name, data)
        actual_pointer, actual_validator = pointer_for_error(errors[0], schemas[name], data) if len(errors) == 1 else ("none", "none")
        ok = len(errors) == 1 and actual_pointer == expected_pointer and actual_validator == expected_validator
        if not ok:
            fail(f"A9 {filename}")
        print(f"A9 {filename} errors={len(errors)} pointer={actual_pointer} {'OK' if ok else 'FAIL'}")
    status("A9", len(FAILURES) - a9_start)

    print("== SUMMARY ==")
    print(f"TOTAL_FAILURES {len(FAILURES)}")
    if FAILURES:
        for message in FAILURES:
            print(f"FAILURE {message}")
        return 1
    print("ALL_DECLARED_CHECKS_OK A8_REMAINS_PARTIAL_BY_DECISION")
    return 0


if __name__ == "__main__":
    if "--inject-violation" in sys.argv:
        raise SystemExit(injected_violation_probe())
    raise SystemExit(main())
