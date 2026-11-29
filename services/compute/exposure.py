from datetime import datetime, timedelta
from math import isfinite

from .time_values import parse_timestamp


METHOD_VERSION = "hourly-step-1.0.0"
HOUR_S = 3600


def _hourly_points(series: dict) -> list[tuple[datetime, float | None]]:
    declared = [parse_timestamp(value) for value in series["valid_times"]]
    known_times = set(declared)
    times = sorted(known_times)
    if len(times) != len(declared):
        raise ValueError("WeatherSeries.valid_times 存在重复时刻。")
    hour = timedelta(seconds=HOUR_S)
    if any((end - start) % hour for start, end in zip(times, times[1:])):
        raise ValueError("WeatherSeries.valid_times 必须位于同一逐小时时间轴。")

    temperatures = {}
    for point in series["temperatures"]:
        instant = parse_timestamp(point["valid_at"])
        if instant in temperatures:
            raise ValueError("WeatherSeries.temperatures 存在重复时刻。")
        value = point["temperature_c"]
        if value is not None and (type(value) not in (float, int) or not isfinite(value)):
            raise ValueError("temperature_c 须为有限摄氏度数值或 null。")
        temperatures[instant] = value
    if not temperatures.keys() <= known_times:
        raise ValueError("每个气温点的 valid_at 必须出现在 valid_times 中。")
    return [(instant, temperatures.get(instant)) for instant in times]


def exposure_metrics(
    time_window: dict,
    series: dict | None = None,
    threshold_c: float | None = None,
    threshold_source: str | None = None,
) -> tuple[dict, dict]:
    """Return contract metrics and missing reasons for one hourly weather series."""
    start = parse_timestamp(time_window["start_at"])
    end = parse_timestamp(time_window["end_at"])
    window_s = int((end - start).total_seconds())
    if window_s <= 0:
        raise ValueError("分析窗结束时刻须晚于开始时刻。")
    if threshold_c is None and threshold_source is not None:
        raise ValueError("阈值来源须随阈值一起提供。")
    if threshold_c is not None:
        if type(threshold_c) not in (float, int) or not isfinite(threshold_c):
            raise ValueError("阈值须为有限摄氏度数值。")
        if not isinstance(threshold_source, str) or not threshold_source.strip():
            raise ValueError("须为阈值提供来源或明确的情景假设。")

    metrics = {
        "temperature_variable": None,
        "elevation_m": None,
        "t_min_c": None,
        "threshold_c": threshold_c,
        "threshold_source": threshold_source,
        "below_threshold_duration_s": None,
        "intervals": [],
        "missing_fraction": None,
        "spatial_representativeness": None,
    }
    missing = {"elevation_m": "输入未提供气温变量的测量高度，格点海拔单列于原气象数据。"}
    if threshold_c is None:
        missing["threshold_c"] = missing["threshold_source"] = "未提供有依据的分析阈值。"
    if series is None:
        for key in ("temperature_variable", "t_min_c", "below_threshold_duration_s",
                    "missing_fraction", "spatial_representativeness"):
            missing[key] = "未提供气温序列。"
        return metrics, missing

    known_s = 0
    minimum = None
    intervals = []
    for instant, temperature in _hourly_points(series):
        offset = int((instant - start).total_seconds())
        left = max(offset, 0)
        right = min(offset + HOUR_S, window_s)
        if temperature is None or left >= right:
            continue
        known_s += right - left
        minimum = temperature if minimum is None else min(minimum, temperature)
        if threshold_c is not None and temperature < threshold_c:
            if intervals and intervals[-1][1] == left:
                intervals[-1] = (intervals[-1][0], right)
            else:
                intervals.append((left, right))

    grid_id = series["native_grid_id"] or "编号未知"
    resolution = series["native_grid_resolution_m"]
    resolution_text = f"{resolution} 米" if resolution is not None else "未知"
    metrics["temperature_variable"] = series["temperature_variable"]
    metrics["spatial_representativeness"] = (
        f"单个原始气象格点 {grid_id}，原始分辨率为{resolution_text}。"
    )
    metrics["missing_fraction"] = (window_s - known_s) / window_s
    metrics["intervals"] = [
        {
            "start_at": (start + timedelta(seconds=left)).isoformat(timespec="seconds"),
            "end_at": (start + timedelta(seconds=right)).isoformat(timespec="seconds"),
        }
        for left, right in intervals
    ]
    if known_s == window_s:
        metrics["t_min_c"] = minimum
    else:
        missing["t_min_c"] = "窗口含未覆盖或缺测时段，全窗最低温未知。"
    if threshold_c is None:
        missing["below_threshold_duration_s"] = "未提供有依据的分析阈值。"
    elif known_s < window_s:
        missing["below_threshold_duration_s"] = "窗口含未覆盖或缺测时段，已知区间单列，全窗时长未知。"
    else:
        metrics["below_threshold_duration_s"] = sum(right - left for left, right in intervals)
    return metrics, missing
