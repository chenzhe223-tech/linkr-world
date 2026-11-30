# Link-R World · 项目说明

> 自由行 AI 行程工作台（React SPA）｜线上：https://linkr-trip-workbench.app.workbuddy.host/?sharecode=DBSVLUQQGB
> 仓库：https://github.com/chenzhe223-tech/linkr-world

## 一、功能说明（5Rs：Roam·Route·Relate·Real·Remember）

| 模块 | 功能 |
|---|---|
| **行程生成** | 一句话愿望（"腾冲丽江 5 天想看火山温泉古城"）→ AI 生成多城连线行程；支持精选 13 城深度库 + 373 城通用骨架 |
| **行程工作台** | 逐日日卡（时间轴/编辑/删除/插入）、按天城市筛选的推荐（景点/餐饮/住宿）、地图联动、交通费用账本 |
| **AI 调整** | 对话式改行程（装入路线、增删块），DeepSeek 接入 |
| **预算** | 总预算 / 逐日 / 日均三段分离，已确认 vs 估算标识，明细折叠展开 |
| **分享** | 行程海报（中国地图省域取景 + 城市级打点 + 逐日行程卡）、分享码（如 `DBSVLUQQGB`）恢复行程、旅行中速览卡 |
| **P0 体验优化** | 双栏布局、每日 3 个核心体验 + 查看更多折叠、跨城推荐零污染、时间冲突/闭馆提示 |

## 二、技术栈

| 层 | 技术 |
|---|---|
| 前端 | React 18 + TypeScript 5 + Vite 5（SPA） |
| 样式 | 原生 CSS（Morandi 低饱和商务风，内联单文件发布） |
| 测试 | Vitest 221 单测 + Playwright E2E 280 项（`scripts/verify.mjs`） |
| 出图 | html2canvas（海报/分享图） |
| 发布 | `vite build --emptyOutDir false` → `scripts/inline.mjs` 单文件 → WorkBuddy Sites（`linkr-trip-workbench.app.workbuddy.host`） |
| 数据 | 纯前端数据层（places/cities/rates 内置），LBS 导入管线（`scripts/import_lbs.mjs`） |

## 三、目录结构

```
linkr-world/
├── src/
│   ├── App.tsx              # 主应用（工作台/编辑器/速览卡接线）
│   ├── components/          # 24 个组件
│   │   ├── Landing.tsx          # 落地页/愿望输入
│   │   ├── ItineraryBoard.tsx   # 逐日行程板（核心 3 块 + 折叠）
│   │   ├── TripMap / ChinaMap / WorldMap   # 地图
│   │   ├── TripSummary.tsx      # 预算三段
│   │   ├── TripPoster.tsx       # 分享海报
│   │   ├── AiPlanPanel.tsx      # AI 调整
│   │   └── VerifiedPlaceList / StaySection / JourneyClosure …
│   ├── lib/                 # 领域逻辑
│   │   ├── tripMath.ts          # 多城解析/dayCityId（P0-1 核心）
│   │   ├── journey.ts           # 行程引擎
│   │   ├── aiPlan.ts / poiSearch / fares / budget / mood …
│   │   └── types.ts
│   ├── data/                # 数据层
│   │   ├── cities.ts / citiesAll.ts（373 城）/ places.ts / rates.ts
│   │   ├── tripData.ts          # createTrip 多城组装
│   │   └── programsEast/West、stays、photos、chinaGeo …
│   └── styles/global.css    # 全局样式（双栏/折叠/海报）
├── scripts/
│   ├── verify.mjs           # E2E 280 项验收
│   ├── inline.mjs           # 单文件打包
│   ├── import_lbs.mjs       # LBS 数据导入
│   └── p0_shot.mjs / poster_shot.mjs   # 三端截图取证
├── site/                    # 发布产物（单文件 index.html + photos）
├── dist/                    # 构建产物
├── export-for-lbs/          # LBS 导出（citiesAll/places/数据字典）
├── lbs-import/              # LBS 导入包 + 对账报告
├── promo/                   # 宣传九宫格素材
└── qa/                      # 截图取证（前后对比/污染取证）
```

## 四、构建与测试命令

| 命令 | 说明 |
|---|---|
| `npm run dev` | 本地开发（Vite） |
| `npx tsc --noEmit` | 类型检查 |
| `npx vitest run` | 单元测试（221 项） |
| `npx vite build --emptyOutDir false && node scripts/inline.mjs` | 单文件构建（⚠️ 必须带 `--emptyOutDir false`，否则清空 dist 时触碰受保护的 dist/photos） |
| `node scripts/verify.mjs` | Playwright E2E 全量验收（280 项） |
