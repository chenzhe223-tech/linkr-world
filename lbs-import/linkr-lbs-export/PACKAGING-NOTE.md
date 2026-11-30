# PACKAGING-NOTE — linkr-lbs-export.zip 打包说明

## 文件清单与口径

### 01-itinerary/
| 文件 | 内容 | 数据口径 |
|---|---|---|
| itinerary-tengchong-lijiang.json | 腾冲→丽江 6天5晚行程（destination/days/items/legs），字段结构与要求一致 | 地点取自 Link-R World 权威地点库（309 处精选库），坐标一律 GCJ-02；时间窗口 2026-12-08 ~ 12-13；status 仅 verified/check |
| itinerary-detail.xlsx | 同一行程的 Excel 明细（逐日明细 + 跨城交通 + 说明 3 个 sheet） | 人均费用为淡季估算；营业时间带官方公示来源的标「已核实」 |

### 02-footprint-map/
| 文件 | 内容 | 数据口径 |
|---|---|---|
| footprint-map.html | 可交互足迹地图看板（源码内联，双击可直接打开） | 基于腾讯地图 JSAPI GL + 可视化弧线图层；GCJ-02 |
| footprint-map-src/ | 未内联的生成器源码（gen_footprint_map.py，重跑可再生成 HTML 与节点 JSON） | — |
| footprint-nodes.json | 26 个足迹节点 [{order,date,theme,name,city,lat,lng}] | GCJ-02，源自行程数据（剔除交通项） |

⚠️ HTML 内含明文 JSAPI Key，仅限本地/内网预览；公网发布须改服务器代理转发。

### 03-map-component/
| 文件 | 内容 | 数据口径 |
|---|---|---|
| RouteMapGL.tsx | React 腾讯地图 GL 路线组件完整源码（虚线路线、编号针点、标签碰撞避让、10% 边距取景、双击聚焦、重置全景） | 文件按 .jsx 语法编写（PropTypes 校验），改名为 .tsx 时需替换为 TS 类型注解 |
| README-key-config.md | 依赖 API、Key 配置说明、配额消耗点、实现要点 | — |
| package-deps.txt | npm 依赖清单（react / react-dom / prop-types） | 无需 npm 地图 SDK，JSAPI GL 运行时加载 |

### 04-customer-flow/（可选，已生成）
| 文件 | 内容 | 数据口径 |
|---|---|---|
| lijiang-hechun-flow.xlsx | 丽江古城 + 腾冲和顺古镇 周边1km 客流概览/分时段/画像（4 个 sheet） | **Mock 模拟数据**，时间窗口 2026-10-25 ~ 11-23（30 天）；接口结构对齐腾讯位置大数据真实接口 |
| flow-summary.json | 分时段分布 [{poi, hourRange, flowIndex}]，48 条 | 同上，**模拟数据** |

## 未核实项清单
1. 行程 JSON 中所有 `status: "check"` 项（30 项）：餐饮营业时间（口碑/门店公开信息来源）、民宿与酒店房态房价、全部航班班次/票价（含腾冲→丽江 D3 航班与 D0/D5 往返航班，出发地未指定）。
2. 行程交通时刻：`legs` 中 3 段 leg 的 depart/arrive 均为待核实（note 字段已标注；腾冲→丽江有替代大巴方案 5.5-6.5h）。
3. 玉龙雪山冰川大索道票价（约 120 元，门票 240 元为数据库官方票务口径，需官方渠道预约）。
4. 04-customer-flow 全部数据为 Mock 模拟数据（region_id 为演示 ID），真实数据需开通腾讯位置大数据企业权限后替换。
5. 坐标系说明：所有数据源坐标均为 GCJ-02（腾讯地图坐标系），打包前已核对，无 WGS-84 数据混入。

## 未生成项
无——清单所列文件均已生成（04 目录虽为可选，但已按 Mock 模拟数据完成）。
