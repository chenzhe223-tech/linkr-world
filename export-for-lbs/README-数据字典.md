# Link-R World 数据字典（供 LBSwork 生成行程时对齐口径）

本目录两个 JSON 是 Link-R World 旅行规划应用的权威数据源。生成任何行程/地图产物时，
地点与城市必须来自这两个文件，不得编造。

## citiesAll.json — 全量城市库（373 城）

| 字段 | 含义 |
|------|------|
| key | 稳定 ID（精选库城市用拼音 id，其余用 c+adcode） |
| name | 城市中文名 |
| province | 省/直辖市/特别行政区 |
| lat / lng | GCJ-02 坐标（腾讯地图坐标系） |
| hot | 是否高频旅行城市 |

## places.json — 精选地点库（309 处，覆盖 10 城）

| 字段 | 含义 |
|------|------|
| id | 地点 ID |
| cityId | 所属城市（对应 citiesAll 的 key，如 shanghai / dali） |
| name / nameEn | 中文名 / 英文名 |
| district | 行政区/片区 |
| lat / lng | GCJ-02 坐标 |
| kind | 类型：bookstore/museum/street/food/landmark/park/market/temple/garden/tea/cafe/dessert/bar |
| ticket | 门票（元/人，0=免费） |
| hours | 开放时间（官方公示口径） |
| tip | 一条真实可执行的提示 |
| source | 信息来源 |

## 生成行程时的硬性约束

1. 每个地点必须真实存在；营业时间未核实的标 `status: "check"`，核实过的才标 `"verified"`。
2. 跨城交通优先于当天游览：交通占用的半天不排游览。
3. 每天最多 3 个核心体验。
4. 未验证的实时价格、营业时间、交通时刻表一律不得标"已确认"。
5. 坐标一律 GCJ-02。
