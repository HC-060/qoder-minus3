# B01｜两处公开数据探测

两处样区均已实际读取 FTW 田块推断、Copernicus DSM 和 ERA5-Land 逐时气温。核验日期为 2026 年 11 月 29 日。每处保留 3 个完整的 FTW 多边形和完整的 24 小时温度序列，供 A/C 核对契约及预览。

## 取数结果

| 样区 | WGS84 范围 `[西, 南, 东, 北]` | FTW 有效相交图斑 | DSM 有效像元 | DSM 第 95 与第 5 百分位高差 | 逐时气温 |
| --- | --- | ---: | ---: | ---: | --- |
| 豫东平原 | `[114.47, 34.635, 114.51, 34.665]` | 151，完整落在区内 147 | 15,805 / 15,805 | 9.44 m | 24 / 24，−8.1 至 −1.8°C |
| 川中丘陵 | `[104.90, 30.215, 104.94, 30.245]` | 9，完整落在区内 6 | 15,805 / 15,805 | 52.47 m | 24 / 24，1.7 至 4.8°C |

两处图斑候选中无无效几何。相交图斑内未发现重复 ID、缺失分数或越界分数。图斑数量反映所读分区的推断结果，与当地经营田块数量和模型漏检率无法直接换算。高差来自数字表面模型的窗口统计。两处地形和气温分别核验，样区差异不足以归因到地形。

温度窗口为 UTC 2024-01-22 00:00 至 2024-01-23 00:00，右端不含，对应北京时间 1 月 22 日 08:00 至 23 日 08:00。两地采样日期一致。FTW 的 2024 年图层使用了整年的季度拼接影像，因此按历史回放解释。

## 来源清单

| 数据 | 发布方与版本 | 尺度、坐标与覆盖 | 许可、质量与缺失 |
| --- | --- | --- | --- |
| 遥感图斑 | Taylor Geospatial / Fields of the World，第二版 2024 年 `ftw-s2-2024`，实读 UTM 50 和 48 分区 | 2024 年 Sentinel-2 季度拼接。概率栅格名义 2.5 m，矢量生产包含 5 m 简化。GeoParquet 为 EPSG:4326，经度在前。 | CC BY 4.0。图斑和 `score` 来自模型推断，分数未校准为正确概率，作物和阶段未提供。快照内保留 STAC 项、对象版本和 SHA-256。 [FTW 2024 STAC](https://data.source.coop/ftw/global-data-2e/vector/2024/collection.json) |
| 地表高程 | Copernicus DEM GLO-30 Public，AWS 开放镜像的 2021 发布 | 两个 1° COG 瓦片，实读间隔 1 弧秒。平面 EPSG:4326，高程基准 EGM2008，单位 m。公开 30 m 镜像存在未发布瓦片。 | Copernicus GLO-30 Public 许可。写入窗口统计与瓦片链接。发布时按产品页标注来源。DSM 高度包含植被和人工构筑物。 [AWS 镜像说明](https://registry.opendata.aws/copernicus-dem/) · [产品与署名](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM) |
| 逐时气温 | ECMWF/Copernicus ERA5-Land，经由 Open-Meteo Historical Weather API v1，指定 `era5_land` | 2 m 气温，逐小时，网格 0.1°，接口文档名义约 11 km。请求与返回点均为 WGS84。 | Open-Meteo 提供的数据采用 CC BY 4.0，API 使用条件见服务条款。上游修订号、格点 ID、首次发布和首次可用时刻未公开，按契约保留未知。 [历史接口](https://open-meteo.com/en/docs/historical-weather-api) · [数据授权](https://github.com/open-meteo/open-meteo/blob/main/openapi/historical-weather.yml) · [服务条款](https://open-meteo.com/en/terms) · [原始再分析产品](https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land?tab=overview) |

天气调用使用 `elevation=nan` 关闭统计降尺度，采用 `cell_selection=nearest`。豫东返回格点中心为 `[114.5, 34.700005]`，川中为 `[104.899994, 30.200005]`。这是按样区中心查询的格点序列，田块到格点的正式匹配需另做。DEM 用于地形背景。

## 数据署名

- 田块图斑由 Taylor Geospatial 与 Fields of the World 发布，使用 2024 年第二版。小样保留完整多边形，并以本地 UTM 坐标重新计算面积。 [FTW 数据与 CC BY 4.0 许可](https://source.coop/ftw/global-data-2e)
- 气温数据由 Open-Meteo 提供，来自 Copernicus Climate Change Service 和 ECMWF 的 ERA5-Land。小样将接口时间戳明确写成 UTC。 [Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api) · [原始再分析](https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land?tab=overview) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- 高程统计基于 Copernicus WorldDEM-30。© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. 依法或受托负责 Copernicus 计划的机构不承担因使用 Copernicus WorldDEM-30 产生的责任。 [GLO-30 许可第 6 条](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf)

## 复算

从源码仓库根目录执行。已在 Windows / Python 3.12.10 实测，GIS 依赖仅供此探测。

```powershell
python -m pip install -r services/compute/b01-requirements.txt
python -B services/compute/b01_probe.py yudong
python -B services/compute/b01_probe.py chuanzhong
python -B contracts/v0.1/checks/validate.py
```

两地分别发起新读请求，使用不同的 GeoParquet 对象、DEM 瓦片和气象点。GeoParquet 通过列块统计选择与样区可能相交的行组，再执行精确几何相交。豫东读取 1 个行组，川中 3 个。分区约 4.03 GB 和 7.21 GB，探测只读取必要范围。输出中的 SHA-256 为 STAC 与对象元数据的相互核对值，完整对象没有重算散列。

## 交接样本

- [豫东平原快照](yudong.json)和[川中丘陵快照](chuanzhong.json)中分别保存来源、核验统计和各自的获取时间，时间戳使用 UTC。
- `fields.field_samples[*].field` 是 v0.1 Field，按来源 ID 排序选取完整落在样区内的 3 个 Polygon。面积取完整多边形在对应 UTM 50N 或 48N 的平面面积，单位 m²。源 FTW 分数和源面积另存。
- `weather.weather_series` 为 v0.1 WeatherSeries，温度值来自上述再分析请求。两个样区的研究视图可分别载入，同一田块的实际作物和阶段仍为 `unknown`。
- `terrain` 保存原始瓦片地址、行列窗口统计和地形分布。正式地图接入、道路通行与现场作业参数仍需对应数据。
