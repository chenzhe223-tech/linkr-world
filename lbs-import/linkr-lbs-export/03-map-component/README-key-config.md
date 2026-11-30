# TencentRouteMap — 腾讯地图 JSAPI GL React 路线组件

## 文件
- `src/TencentRouteMap.jsx` 组件完整源码
- `src/App.jsx` 使用示例

## Props

| Prop | 类型 | 说明 |
|---|---|---|
| `apiKey` | string（必填） | JSAPI Key |
| `cities` | `{id,name,lat,lng,order}[]`（必填） | 按 `order` 连线并编号 1..N，坐标 **GCJ-02** |
| `activeId` | string | 当前站 id，标签/针点优先级最高 |
| `provinceBounds` | `[[lat,lng],[lat,lng]]` | 省域 bbox（西南角、东北角），传入后与城市点取并集取景，保证省域轮廓完整不裁边 |
| `dashColor / dashWidth` | string / number | 虚线颜色 / 线宽（正整数） |
| `focusZoomStep` | number | 双击针点放大的级数，默认 2 |
| `onPinClick` | fn(city) | 针点单击回调 |

## Key 配置说明（Key 自己填，不要提交进仓库）

1. 前往 [腾讯位置服务控制台](https://lbs.qq.com/dev/console/application/mine) 创建应用 → 添加 Key，产品选 **WebServiceAPI / JavaScript API GL**（域名白名单填你的部署域名或 localhost）。
2. 本组件不把 Key 写进构建产物之外的任何文件。推荐经环境变量注入：
   - Vite：项目根 `.env.local` 写 `VITE_TMAP_KEY=你的Key`，代码里 `import.meta.env.VITE_TMAP_KEY`（`.env.local` 已被 gitignore）。
   - CRA：`REACT_APP_TMAP_KEY=你的Key`。
   - 也可以在 `<script src="https://map.qq.com/api/gljs?v=1.exp&key=你的Key">` 自行预载，组件检测到 `window.TMap` 会直接复用、跳过加载。
3. **Key 安全**：明文 Key 仅限本地开发/内网。公网发布请改为服务器代理转发（Nginx 反代 `map.qq.com/api/gljs`，Key 存服务端），否则任何人可从页面源码提取 Key 盗用刷量，消耗你的配额。

## 依赖的 API 与配额消耗点

| 能力 | 依赖 API | 配额 |
|---|---|---|
| 地图渲染 / 取景 / 虚线 / 标签碰撞 / 针点 | JSAPI GL（`gljs` 加载器 + Map/MultiPolyline/MultiLabel/DOMOverlay） | **每次页面加载地图算 1 次「地图加载次数」**，计入 JSAPI 日配额；纯前端绘制，**不产生 WebService 调用配额消耗** |
| 地图加载器本身 | `https://map.qq.com/api/gljs` | 免费，日调用量受 Key 配额限制（个人版默认 1 万次/日，以控制台为准） |

⚠️ 本组件本身**零 WebService 配额消耗**。若你后续在 `provinceBounds` 自动化或地址纠偏中接入以下服务，才产生对应配额：
- 坐标转换 `https://apis.map.qq.com/ws/coord/v1/translate`（WGS-84/BD-09 → GCJ-02，**服务端接口**，Key 不可放前端）
- 行政区划轮廓/ bbox：`https://apis.map.qq.com/ws/mapservice/...` 或离线缓存

## 实现要点（对应 JSAPI GL 实测约束）

- `fitBounds(bounds, { padding })`：padding 取容器较短边 10%，实现「留 10% 边距」。
- 标签防压叠：`MultiLabel` + `collisionOptions: { sameSource: true }`，`rank` 即优先级（当前站 40 > 终点 30 > 起点 20 > 其他 10），`activeId` 变化时用 `updateGeometries` **带原 id** 更新 rank。
- 针点防压叠：`DOMOverlay` `collisionOptions.sameSource` 按 css `zIndex` 碰撞，与标签同一套优先级。
- 双击聚焦：DOM 层 `dblclick` + `stopPropagation`（避免叠加地图默认双击缩放），居中后 `setZoom(zoom + focusZoomStep)`。
- 容器尺寸为 0 时（`display:none`、flex 高度断链）`new TMap.Map` 会同步抛 `"far <= 0"`，组件已守卫并以错误面板提示。
- 「重置全景」按钮 `z-index: 1001`——SDK 在容器内插入 `z-index: 1000` 的透明拾取层，低于它会被「看得见点不动」。
- 组件卸载调用 `map.destroy()` 释放 WebGL 资源。
