"""Read a small FTW, Copernicus DEM and ERA5-Land sample for one B01 region."""

import argparse
import json
import math
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import aiohttp
import fsspec
import numpy as np
import pyarrow.parquet as pq
import rasterio
from jsonschema import Draft202012Validator
from pyproj import Transformer
from rasterio.windows import Window, from_bounds
from shapely import box, from_wkb, transform
from shapely.geometry import mapping


FTW_CATALOG = "https://data.source.coop/ftw/global-data-2e/vector/2024"
FTW_STORAGE = "https://s3.us-west-2.amazonaws.com/us-west-2.opendata.source.coop/ftw/global-data-2e/vector/2024"
DEM_STORAGE = "https://s3.eu-central-1.amazonaws.com/copernicus-dem-30m"
WEATHER_API = "https://archive-api.open-meteo.com/v1/archive"
WEATHER_DAY = "2024-01-22"
REGIONS = {"yudong": (114.49, 34.65, 50), "chuanzhong": (104.92, 30.23, 48)}
SCHEMAS = Path(__file__).resolve().parents[2] / "contracts" / "v0.1" / "schemas"


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def read_json(url: str) -> dict:
    with urlopen(url, timeout=20) as response:
        return json.load(response)


def validate(name: str, instance: dict) -> None:
    schema = json.loads((SCHEMAS / f"{name}.schema.json").read_text(encoding="utf-8"))
    Draft202012Validator(schema).validate(instance)


def overlaps(bounds: tuple, aoi: tuple) -> bool:
    left, bottom, right, top = bounds
    west, south, east, north = aoi
    return right >= west and top >= south and left <= east and bottom <= north


def row_groups(parquet: pq.ParquetFile, aoi: tuple) -> list[int]:
    meta = parquet.metadata
    paths = {parquet.schema.column(i).path: i for i in range(meta.num_columns)}
    indices = [paths[f"bbox.{axis}"] for axis in ("xmin", "ymin", "xmax", "ymax")]
    matches = []
    for index in range(meta.num_row_groups):
        group = meta.row_group(index)
        stats = [group.column(column).statistics for column in indices]
        if not all(stat is not None and stat.has_min_max for stat in stats):
            matches.append(index)
            continue
        bounds = (stats[0].min, stats[1].min, stats[2].max, stats[3].max)
        if overlaps(bounds, aoi):
            matches.append(index)
    return matches


def field_probe(zone: int, bounds: tuple) -> dict:
    item_url = f"{FTW_CATALOG}/utm{zone}/utm{zone}.json"
    item = read_json(item_url)
    asset = item["assets"]["data"]
    if not asset["file:checksum"].startswith("1220"):
        raise ValueError("Expected STAC SHA-256 multihash.")
    sha256 = asset["file:checksum"][4:]
    size = asset["file:size"]
    data_url = f"{FTW_STORAGE}/zone={zone}/utm{zone}.parquet"
    with urlopen(Request(data_url, headers={"Range": "bytes=0-7"}), timeout=20) as response:
        if response.status != 206 or response.headers.get("Content-Range") != f"bytes 0-7/{size}":
            raise ValueError("FTW host did not return the expected byte range.")
        if response.headers.get("x-amz-meta-sha256") != sha256:
            raise ValueError("FTW published checksum differs from object metadata.")
        etag = response.headers["ETag"]
        object_version = response.headers.get("x-amz-version-id")
        if response.read(8)[:4] != b"PAR1":
            raise ValueError("FTW range did not contain the Parquet signature.")

    filesystem = fsspec.filesystem(
        "http",
        client_kwargs={"timeout": aiohttp.ClientTimeout(total=25)},
        headers={"If-Match": etag},
    )
    with filesystem.open(data_url, "rb", size=size, cache_type="none", block_size=65536) as stream:
        parquet = pq.ParquetFile(stream)
        groups = row_groups(parquet, bounds)
        metadata = parquet.metadata
        group_rows = sum(metadata.row_group(group).num_rows for group in groups)
        data_bytes = sum(metadata.row_group(group).total_byte_size for group in groups)
        if data_bytes > 64 * 1024 * 1024:
            raise ValueError("FTW row groups exceed the small-sample read budget.")
        rows = parquet.read_row_groups(groups, columns=["id", "bbox", "geometry", "metrics:area", "score"])
        partition_rows = metadata.num_rows
        partition_groups = metadata.num_row_groups

    retrieved = utc_now()
    aoi = box(*bounds)
    intersecting = []
    bbox_matches = 0
    invalid_geometry = 0
    missing_bounds = 0
    for row in rows.to_pylist():
        row_bbox = row["bbox"]
        ordinates = [row_bbox.get(key) for key in ("xmin", "ymin", "xmax", "ymax")] if row_bbox else []
        if ordinates and all(value is not None and math.isfinite(value) for value in ordinates):
            if not overlaps(ordinates, bounds):
                continue
        else:
            missing_bounds += 1
        bbox_matches += 1
        geometry = from_wkb(row["geometry"], on_invalid="ignore")
        if geometry is None or geometry.is_empty or not geometry.is_valid:
            invalid_geometry += 1
        elif geometry.intersects(aoi):
            intersecting.append((row, geometry))

    fully_inside = [(row, geom) for row, geom in intersecting if aoi.covers(geom)]
    polygons = [(row, geom) for row, geom in fully_inside if geom.geom_type == "Polygon"]
    source = {
        "source_id": f"ftw-2e-2024-utm{zone}",
        "data_kind": "remote_sensing_inference",
        "processing_type": "subset_of_predicted_field_boundaries",
        "version": f"ftw-2e-2024-utm{zone}:{sha256}",
        "retrieved_at": retrieved,
    }
    epsg = 32600 + zone
    transformer = Transformer.from_crs(4326, epsg, always_xy=True)
    fields = []
    for row, geom in sorted(polygons, key=lambda item: item[0]["id"])[:3]:
        area = transform(geom, transformer.transform, interleaved=False).area
        field = {
            "field_id": f"ftw-s2-2024:{row['id']}",
            "geometry": mapping(geom),
            "geometry_source": source["source_id"],
            "area_m2": area,
            "area_method": "Planar area of the full inferred polygon in local WGS84 UTM",
            "area_crs": f"EPSG:{epsg}",
            "sources": [source],
            "quality": {
                "quality_note": "遥感推断图斑，完整原始几何。作物、阶段和耕作经营边界待核实。",
            },
            "crop": "unknown",
            "stage": "unknown",
            "missing_reasons": {},
            "data_kind": "remote_sensing_inference",
        }
        validate("field", json.loads(json.dumps(field)))
        fields.append({"field": field, "ftw_score": row["score"], "ftw_area_m2": row["metrics:area"]})

    ids = [row["id"] for row, _ in intersecting]
    return {
        "data_kind": "remote_sensing_inference",
        "collection": "ftw-s2-2024",
        "version": "2nd Edition, 2024",
        "item_url": item_url,
        "data_url": data_url,
        "license": "CC-BY-4.0",
        "retrieved_at": retrieved,
        "published_sha256": sha256,
        "object_version": object_version,
        "etag": etag,
        "partition_bytes": size,
        "partition_row_groups": partition_groups,
        "partition_rows": partition_rows,
        "read_row_groups": groups,
        "read_row_group_rows": group_rows,
        "read_row_group_metadata_bytes": data_bytes,
        "bbox_candidates": bbox_matches,
        "bbox_missing_in_read_groups": missing_bounds,
        "invalid_geometry_among_candidates": invalid_geometry,
        "intersecting_features": len(intersecting),
        "excess_rows_with_duplicate_id": len(ids) - len(set(ids)),
        "geometry_types": dict(Counter(geom.geom_type for _, geom in intersecting)),
        "fully_within_aoi": len(fully_inside),
        "fully_within_aoi_polygon": len(polygons),
        "null_score_intersections": sum(row["score"] is None for row, _ in intersecting),
        "out_of_range_score_intersections": sum(
            row["score"] is not None and not 0 <= row["score"] <= 100 for row, _ in intersecting
        ),
        "field_samples": fields,
    }


def terrain_probe(lon: float, lat: float, bounds: tuple) -> dict:
    tile = f"Copernicus_DSM_COG_10_N{int(lat):02d}_00_E{int(lon):03d}_00_DEM"
    url = f"{DEM_STORAGE}/{tile}/{tile}.tif"
    with rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        GDAL_HTTP_CONNECTTIMEOUT="10",
        GDAL_HTTP_TIMEOUT="20",
        GDAL_HTTP_MAX_RETRY="1",
    ):
        with rasterio.open(url) as source:
            if source.crs is None or source.crs.to_epsg() != 4326:
                raise ValueError("Expected WGS84 latitude/longitude in the source DSM.")
            fractional = from_bounds(*bounds, transform=source.transform)
            x = math.floor(fractional.col_off)
            y = math.floor(fractional.row_off)
            width = math.ceil(fractional.col_off + fractional.width) - x
            height = math.ceil(fractional.row_off + fractional.height) - y
            window = Window(x, y, width, height)
            cells = source.read(1, window=window, masked=True, boundless=True)
            valid = cells.compressed()
            valid = valid[np.isfinite(valid)]
            if not valid.size:
                raise ValueError("No finite DSM cells in the requested window.")
            p05, median, p95 = np.percentile(valid, [5, 50, 95])
            return {
                "tile": tile,
                "url": url,
                "version": "GLO-30 Public, Copernicus DEM 2021 release",
                "retrieved_at": utc_now(),
                "horizontal_crs": str(source.crs),
                "vertical_datum": "EGM2008",
                "spacing_degrees": list(source.res),
                "nodata": source.nodata,
                "window_columns_rows": [width, height],
                "valid_cells": int(valid.size),
                "missing_cells": int(cells.size - valid.size),
                "min_m": float(valid.min()),
                "p05_m": float(p05),
                "median_m": float(median),
                "p95_m": float(p95),
                "max_m": float(valid.max()),
                "p95_minus_p05_m": float(p95 - p05),
            }


def weather_probe(region: str, lon: float, lat: float) -> dict:
    params = {
        "latitude": lat,
        "longitude": lon,
        "start_date": WEATHER_DAY,
        "end_date": WEATHER_DAY,
        "hourly": "temperature_2m",
        "models": "era5_land",
        "elevation": "nan",
        "timezone": "GMT",
        "cell_selection": "nearest",
    }
    url = f"{WEATHER_API}?{urlencode(params)}"
    response = read_json(url)
    retrieved = utc_now()
    hour = response["hourly"]
    start = datetime.fromisoformat(WEATHER_DAY).replace(tzinfo=timezone.utc)
    expected = [(start + timedelta(hours=index)).strftime("%Y-%m-%dT%H:%M") for index in range(24)]
    if response["utc_offset_seconds"] != 0 or hour["time"] != expected:
        raise ValueError("Weather response does not match the expected 24 unique UTC hours.")
    if response["hourly_units"]["temperature_2m"] != "°C":
        raise ValueError("Expected weather temperature in Celsius.")

    times = [stamp + ":00Z" for stamp in hour["time"]]
    points = []
    values = []
    for stamp, value in zip(times, hour["temperature_2m"], strict=True):
        point = {"valid_at": stamp, "temperature_c": value}
        if value is None:
            point["missing_reason"] = "Open-Meteo returned no temperature for this UTC hour."
        elif type(value) not in (float, int) or not math.isfinite(value):
            raise ValueError("Invalid hourly temperature.")
        else:
            values.append(value)
        points.append(point)

    version = "Open-Meteo archive API v1, era5_land"
    method = "b01-era5-land-hourly-utc-1.0.0"
    missing_reasons = {
        "native_grid_id": "接口返回中心坐标，未公开稳定的格点 ID。",
        "dataset_version": "请求锁定 ERA5-Land，接口未公开上游具体修订号。",
        "issued_at": "历史再分析接口未公开有效时刻的首次发布时间。",
        "available_at": "接口未公开各小时的首次可用时间。",
        "target_elevation_m": "请求禁用降尺度，未指定地块目标高程。",
    }
    if response.get("elevation") is None:
        missing_reasons["native_grid_elevation_m"] = "接口未返回平均格点高程。"
    series = {
        "series_id": f"b01-era5-land-{region}-20240122",
        "native_grid_id": None,
        "native_grid_location": {
            "type": "Point",
            "coordinates": [response["longitude"], response["latitude"]],
        },
        "native_grid_resolution_m": 11000,
        "provider": "Open-Meteo / Copernicus Climate Change Service / ECMWF",
        "dataset": "ERA5-Land",
        "dataset_version": None,
        "source_url": url,
        "license_ref": "https://creativecommons.org/licenses/by/4.0/",
        "retrieved_at": retrieved,
        "issued_at": None,
        "available_at": None,
        "valid_times": times,
        "native_grid_elevation_m": response.get("elevation"),
        "target_elevation_m": None,
        "elevation_processing": "elevation=nan disables Open-Meteo statistical downscaling.",
        "missing_fraction": (len(times) - len(values)) / len(times),
        "method_version": method,
        "temperature_variable": "temperature_2m",
        "temperatures": points,
        "processing_history": [{
            "processing_type": "map_archive_hours_to_iso_utc",
            "version": method,
            "performed_at": retrieved,
            "description": "UTC hourly timestamps made explicit; Celsius values preserved.",
        }],
        "sources": [{
            "data_kind": "reanalysis",
            "processing_type": "fetch_historical_grid_series",
            "version": version,
            "retrieved_at": retrieved,
        }],
        "missing_reasons": missing_reasons,
        "data_kind": "reanalysis",
    }
    validate("weather-series", series)
    return {
        "requested_lon_lat": [lon, lat],
        "native_grid_spacing_deg": 0.1,
        "expected_hour_count": len(expected),
        "valid_hour_count": len(values),
        "min_c": min(values, default=None),
        "max_c": max(values, default=None),
        "weather_series": series,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("region", choices=REGIONS)
    region = parser.parse_args().region
    lon, lat, zone = REGIONS[region]
    bounds = tuple(round(value, 6) for value in (lon - 0.02, lat - 0.015, lon + 0.02, lat + 0.015))
    snapshot = {
        "region": region,
        "bounds_wgs84": bounds,
        "fields": field_probe(zone, bounds),
        "terrain": terrain_probe(lon, lat, bounds),
        "weather": weather_probe(region, lon, lat),
    }
    sys.stdout.buffer.write((json.dumps(snapshot, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8"))


if __name__ == "__main__":
    main()
