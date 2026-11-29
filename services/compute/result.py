from .exposure import METHOD_VERSION, exposure_metrics
from .schedule import MAX_OPEN_TASKS, SOLVER_VERSION, schedule_preparation


def compute_result(
    *,
    scene: dict,
    field_nodes: dict[str, str],
    request_id: str,
    run_id: str,
    result_id: str,
    schedule_artifact_id: str,
    weather_series: dict | None = None,
    threshold_c: float | None = None,
    threshold_source: str | None = None,
) -> dict:
    """Compute a Result from validated r4.1 inputs and caller-owned identifiers."""
    identifiers = {
        "request_id": request_id,
        "run_id": run_id,
        "result_id": result_id,
        "schedule_artifact_id": schedule_artifact_id,
    }
    for name, value in identifiers.items():
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"{name} 须为非空标识。")

    weather_metrics, missing = exposure_metrics(
        scene["time_window"], weather_series, threshold_c, threshold_source
    )
    schedule = schedule_preparation(scene, field_nodes)
    missing["proof_reference"] = "本次结果未提供最优性证明。"
    for task in schedule.tasks:
        for field in ("planned_start", "planned_end", "slack_s"):
            if task[field] is None:
                missing[f"{task['task_id']}.{field}"] = task["reason"]

    sources = []
    weather_sources = [] if weather_series is None else weather_series["sources"]
    for source in [*scene["data_sources"], *weather_sources]:
        entry = {key: source[key] for key in ("data_kind", "processing_type", "version", "retrieved_at")}
        if entry not in sources:
            sources.append(entry)
    source_kinds = {source["data_kind"] for source in sources}
    marked_synthetic = scene.get("data_kind") == "synthetic" or (
        weather_series is not None and weather_series.get("data_kind") == "synthetic"
    )

    notes = ["已计算准备任务。空间图层及曲线文件尚未生成。"]
    if marked_synthetic or "synthetic" in source_kinds:
        notes.insert(0, "包含合成输入，仅用于演示和软件核验。")
    if weather_metrics["below_threshold_duration_s"] is None:
        notes.append(missing["below_threshold_duration_s"])

    assumptions = [
        *scene["assumptions"],
        "班组从同一集合点出发，任务不可拆分，完成时刻等于截止时刻计入按时。",
        f"温度方法 {METHOD_VERSION}，采用逐小时阶梯值和严格小于阈值。",
    ]
    if weather_series is not None:
        elevation_processing = weather_series["elevation_processing"] or "未知"
        assumptions.append(f"输入气温的高程处理记录为 {elevation_processing}。计算直接使用输入温度。")

    result = {
        "run_id": run_id,
        "result_id": result_id,
        "input_summary": {
            "request_id": request_id,
            "scene_id": scene["scene_id"],
            "revision": scene["revision"],
            "operation": "plan_preparation",
        },
        "spatial_layers": [],
        "curves": [],
        "schedule": {"artifact_ref": {"artifact_id": schedule_artifact_id}},
        "preparation_tasks": schedule.tasks,
        "metrics": {
            "team_count": scene["constraints"]["team_count"],
            "completed_task_count": schedule.completed_count,
            "on_time_task_count": schedule.on_time_count,
            **weather_metrics,
        },
        "quality": {"quality_status": "partial", "quality_note": "".join(notes)},
        "solver": {
            "solver_status": schedule.status,
            "solver_version": SOLVER_VERSION,
            "objective_value": schedule.on_time_count,
            "limitations": [
                f"至多 {MAX_OPEN_TASKS} 项待编排任务，旅行时间取自输入矩阵。",
                "使用给定的双向道路阻断，安排到最后一项作业为止。",
                "已锁定任务的实际完成时刻未知，按时任务数只计本次排程。",
            ],
            "proof_reference": None,
        },
        "assumptions": assumptions,
        "sources": sources,
        "missing_reasons": missing,
    }
    if source_kinds == {"synthetic"} or (not source_kinds and marked_synthetic):
        result["data_kind"] = "synthetic"
    return result
