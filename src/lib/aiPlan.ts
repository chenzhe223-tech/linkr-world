// Link-R World — DeepSeek AI 全量行程规划（Wave 22）
//
// 一句话愿望（想去哪里、去几天）+ 个性化偏好 → 真实 DeepSeek 模型 → 全量行程建议：
// 往返交通 · 当地交通 · 景点 · 美食 · 文化 · 深度体验 · 文创。
//
// 真实性口径与站点一致：票价给区间、开放时间标注「以官方公示为准」，不编造精确数字。
// 配图口径（2026-11-19 用户要求）：只给知名景点配图，商业店铺类（餐饮/书店/市集/酒吧等）不上图。

import { ALL_CITIES, ALL_CITY_BY_NAME } from '../data/citiesAll';
import { PLACES } from '../data/places';
import { PLACE_PHOTO } from '../data/photos';
import type { SkeletonLeg } from './types';

/* ── Key 管理：绝不内置到前端产物 ─────────────────────────────
 * 之前 VITE_DEEPSEEK_API_KEY 会被 Vite 内联进 index.html，公开后可被任何人
 * 从网页源码 / 公开仓库里取走刷接口（2026-12-02 ¥92.97 事故）。
 * 现在只认两条安全路径：
 *   1. 页面里用户自己填的 Key（只存 localStorage，直连官方）；
 *   2. 服务端 /api/ai/chat 代理（Key 只存在服务器文件里，带 sharecode + 限流）。
 */

const KEY_STORAGE = 'lrw-ds-key';

export function getAiKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE)?.trim() ?? '';
  } catch {
    /* 隐私模式下 localStorage 不可用：走服务端代理，不内置任何 Key */
    return '';
  }
}

export function setAiKey(key: string) {
  try {
    if (key.trim()) localStorage.setItem(KEY_STORAGE, key.trim());
    else localStorage.removeItem(KEY_STORAGE);
  } catch {
    /* 存不进就只在本次会话内生效（调用方内存持有） */
  }
}

export function hasAiKey(): boolean {
  return getAiKey().length > 0;
}

/* ── 数据结构 ─────────────────────────────────────────────── */

export type AiBlockType =
  | 'attraction'
  | 'food'
  | 'culture'
  | 'deep'
  | 'creative'
  | 'transit'
  | 'rest';

export const AI_BLOCK_LABEL: Record<AiBlockType, string> = {
  attraction: '景点',
  food: '美食',
  culture: '文化',
  deep: '深度体验',
  creative: '文创',
  transit: '交通',
  rest: '休整',
};

export interface AiPlanBlock {
  slot: 'morning' | 'afternoon' | 'evening';
  /** 展示用时段，如 "09:00–11:30" */
  time: string;
  type: AiBlockType;
  /** 具体真实地点 / 事项名（配图按这个名字匹配知名景点库） */
  title: string;
  desc: string;
  tip: string;
  /** 本块的当地交通（怎么到、多久） */
  transport: string;
  /** 参考花费（元/人），只写区间口径 */
  cost: string;
}

export interface AiPlanDay {
  day: number;
  city: string;
  theme: string;
  /** 当日当地交通小结 */
  localTransport: string;
  blocks: AiPlanBlock[];
}

export interface AiIntercityLeg {
  from: string;
  to: string;
  mode: string;
  duration: string;
  cost: string;
  note: string;
}

/** 返程双方案之一：workday = 赶周一 9:00 上班；flexible = 时间随意 */
export interface AiReturnOption {
  mode: 'workday' | 'flexible';
  /** 展示标题，如「方案 A · 赶周一上班」 */
  label: string;
  /** 返程建议全文（方式、时段、到家时间） */
  desc: string;
}

export interface AiTransport {
  /** 去程（出发地 → 首站） */
  outbound: string;
  /** 返程（末站 → 出发地）——当前所选方案的全文 */
  return: string;
  /** 返程双方案（固定两条：workday / flexible），供对比选择 */
  returns: AiReturnOption[];
  /** 城市间交通 */
  intercity: AiIntercityLeg[];
  /** 当地交通总述 */
  local: string;
}

export interface AiPick {
  name: string;
  desc: string;
  /** 建议去处（美食/文创用） */
  where: string;
}

/* ── 三档方案（每次固定输出：性价比 / 舒适 / 轻松畅游） ────── */

export type AiPlanTier = 'value' | 'comfort' | 'relax';

export interface AiTierDef {
  id: AiPlanTier;
  label: string;
  sub: string;
}

/** 三档定义（顺序即 Tab 顺序，value 打头） */
export const AI_TIERS: AiTierDef[] = [
  { id: 'value', label: '性价比版', sub: '省会玩 · 公共交通 · 免费景点 · 在地小吃' },
  { id: 'comfort', label: '舒适版', sub: '住得好 · 核心全覆盖 · 吃住均衡' },
  { id: 'relax', label: '轻松畅游版', sub: '不赶路 · 每天 2–3 站 · 深度慢游' },
];

export interface AiPlan {
  /** 本次档位（由请求参数固化，不信任模型回填） */
  tier: AiPlanTier;
  /** 人均预算参考区间，如「人均 ¥2,500–3,800（3 天 2 晚，不含大交通）」 */
  budgetHint: string;
  title: string;
  overview: string;
  transport: AiTransport;
  days: AiPlanDay[];
  food: AiPick[];
  culture: AiPick[];
  deep: AiPick[];
  creative: AiPick[];
  tips: string[];
  /** 实际使用的模型名（响应里带回来什么写什么） */
  model: string;
}

export interface AiPlanInput {
  /** 一句话旅行愿望（可含个性化偏好） */
  wish: string;
  /** 已选城市（路线顺序，可空——让 DeepSeek 自己排） */
  cities?: string[];
  days?: number | null;
  origin?: string;
  startDate?: string;
  /** 出发时段（去程班次按此排）：auto = 推荐 */
  departSlot?: 'auto' | 'morning' | 'afternoon' | 'evening';
  /** 抵达首站城市的预计时间（"HH:MM"）：第一天从抵达后开始排 */
  arriveTime?: string;
  /** 离开末站城市的预计时间（"HH:MM"）：末日提前收尾、留出接驳 */
  leaveTime?: string;
  /** 返程方案：workday = 赶周一 9:00 上班前到家；flexible = 时间随意 */
  returnPlan?: 'workday' | 'flexible';
  companions?: string;
  pace?: string;
  budget?: string;
  styles?: string[];
  driveHours?: string;
  freeText?: string;
  age?: number;
  /** 行程骨架：多段交通 + 已锁定的真实班次（时刻唯一合法来源） */
  legs?: SkeletonLeg[];
}

/** 出发时段的中文口径（提示词与界面同一套说法） */
export const DEPART_SLOT_LABEL: Record<NonNullable<AiPlanInput['departSlot']>, string> = {
  auto: '推荐（不指定时段）',
  morning: '上午出发（约 06:00–12:00 的班次）',
  afternoon: '下午出发（约 12:00–18:00 的班次）',
  evening: '傍晚出发（约 18:00–22:00 的班次）',
};

export const RETURN_PLAN_LABEL: Record<NonNullable<AiPlanInput['returnPlan']>, string> = {
  workday: '工作日返程（须赶在周一 9:00 上班前到家）',
  flexible: '时间随意（不受工作日上班限制）',
};

/* ── 知名景点配图（商业店铺类不上图） ─────────────────────── */

/** 知名景点类别：这些才有资格配图 */
const ATTRACTION_KINDS = new Set(['landmark', 'museum', 'park', 'temple', 'garden', 'street']);

function normName(s: string): string {
  return s.replace(/[\s・·．.、,，()（）[\]【】:：'"“”]/g, '').toLowerCase();
}

/** 规范化景点名 → 照片路径（只收知名景点 + 有真实照片的） */
const PHOTO_INDEX: Map<string, string> = (() => {
  const idx = new Map<string, string>();
  for (const p of PLACES) {
    if (!ATTRACTION_KINDS.has(p.kind)) continue;
    const photo = PLACE_PHOTO[p.id];
    if (!photo) continue;
    idx.set(normName(p.name), photo);
  }
  return idx;
})();

/**
 * 给 AI 行程块标题配图：只匹配知名景点库，商业店铺类天然匹配不上（库里就不收）。
 * 互相包含的宽松匹配取最长命中（「洱海生态廊道」命中「洱海」），避免泛词乱配。
 */
export function attractionPhotoFor(title: string): string | undefined {
  const t = normName(title);
  if (t.length < 2) return undefined;
  const exact = PHOTO_INDEX.get(t);
  if (exact) return exact;
  let best: { photo: string; len: number } | null = null;
  for (const [name, photo] of PHOTO_INDEX) {
    if (t.includes(name) || name.includes(t)) {
      if (!best || name.length > best.len) best = { photo, len: name.length };
    }
  }
  return best?.photo;
}

/* ── 多城识别：愿望文字里出现的城市名按出现顺序成路线 ─────── */

/**
 * 从一句话里识别城市路线（如「去大理丽江腾冲玩 10 天」→ 三城连线）。
 * 识别范围是全量城市库（373 城）：长名优先命中，避免「吉林」误吞「吉林市」这类包含关系。
 */
export function detectRouteFromText(text: string): string[] {
  const names = [...ALL_CITIES].sort((a, b) => b.name.length - a.name.length);
  const taken: Array<[number, number]> = [];
  const hits: Array<{ key: string; at: number }> = [];
  const claim = (key: string, at: number, len: number) => {
    if (at < 0) return;
    if (taken.some(([s, e]) => at < e && at + len > s)) return;
    taken.push([at, at + len]);
    hits.push({ key, at });
  };
  for (const c of names) {
    claim(c.key, text.indexOf(c.name), c.name.length);
  }
  // 西双版纳口语简称
  const xb = ALL_CITY_BY_NAME.get('西双版纳');
  if (xb && !hits.some((h) => h.key === xb.key)) claim(xb.key, text.indexOf('版纳'), 2);
  return hits.sort((a, b) => a.at - b.at).map((h) => h.key);
}

/** AI 行程里的城市 → 城市库（全量，按出现顺序；只收能对上名字的） */
export function matchAiCitiesToRoute(plan: AiPlan): string[] {
  const out: string[] = [];
  for (const d of plan.days) {
    const name = d.city.trim();
    if (name.length < 2) continue;
    const c =
      ALL_CITIES.find((x) => name.includes(x.name) || x.name.includes(name)) ?? undefined;
    if (c && !out.includes(c.key)) out.push(c.key);
  }
  return out;
}

/* ── 提示词（调用回答规则 · 训练方案固化于此） ─────────────── */

/**
 * 三档差异化要求（训练方案核心）：同一愿望，三种活法。
 * 注入 system 提示词，模型每次只生成指定的一档。
 */
const TIER_RULES: Record<AiPlanTier, string> = {
  value: `【本次档位】性价比版 —— 省会玩，钱花在刀刃上。
- 城际优先高铁二等座/动车/长途大巴（廉航只在明显划算时）；市内地铁+公交+步行，少打车。
- 住宿建议经济连锁/青旅/民宿（写进 overview 或 tips）。
- 餐饮以小吃街、市场、本地平价餐馆为主；人均每餐写平价区间。
- 景点优先免费/低价；核心收费景点每天不超过 1 个。
- 每天排 4-5 个 block，可以略紧凑，但不违反时段合理性。
- budgetHint 写人均每日总花费低区间（含住宿餐饮门票市内交通，不含大交通）。`,
  comfort: `【本次档位】舒适版 —— 住得好、吃得住、核心全覆盖。
- 城际高铁二等座/飞机经济舱；市内地铁+打车结合。
- 住宿建议四星/品质酒店（写进 overview 或 tips）。
- 餐饮正餐+特色小吃搭配，人均每餐写中档区间。
- 核心景点全覆盖，另配 1-2 个深度体验/文化项目。
- 每天排 3-4 个 block，节奏均衡。
- budgetHint 写人均每日总花费中档区间（含住宿餐饮门票市内交通，不含大交通）。`,
  relax: `【本次档位】轻松畅游版 —— 不赶路、不排队、玩得深。
- 市内以打车/包车/接送为主，减少换乘折腾。
- 住宿建议五星/精品酒店/设计酒店（写进 overview 或 tips）。
- 餐饮选代表性餐厅与在地体验餐，不追网红排队店。
- 每天只排 2-3 个 block，午间可留白；深度体验/演出/手作/夜游优先，景点只选当天最代表性的 1-2 个。
- 任意两块之间留缓冲，宁可少排不硬塞。
- budgetHint 写人均每日总花费高档区间（含住宿餐饮门票市内交通，不含大交通）。`,
};

const SYSTEM_PROMPT = `你是「Link-R World」的资深中国自由行规划师，帮用户把一句旅行愿望展开成一份可执行的全量行程建议。

必须覆盖且分块清晰的七类内容：
1. 往返交通（去程与返程：方式、参考时长、参考票价区间、班次时段建议）
2. 当地交通（城市之间怎么挪 + 每座城市内部：地铁/公交/打车/骑行建议）
3. 景点（真实、知名、可核对的具体景点名，注明停留时长与避峰建议）
4. 美食（当地代表味道与建议去处，真实店名或街区）
5. 文化（历史/非遗/展览/在地文化体验）
6. 深度体验（非打卡的、上手参与的、本地人会去的体验）
7. 文创（文创空间/手作/纪念品，选有代表性的）

真实性红线（与产品「Real」维度一致）：
- 只写真实存在的景点、街区、体验；不知道细节就写得原则一些，绝不编造精确票价、电话、营业时间。
- 票价一律写区间或「以官方公示为准」；开放时间写「出发前查官方公告」级别的口径。
- 节奏尊重用户偏好（同行、预算、节奏、自驾等），宁可少排不硬塞。

规划合理性硬约束（每次输出必须全部满足，违反即视为失败）：
1. 天数对齐：days 数量必须等于用户要求的天数；不足 1 天的尾程并入最后一天。
2. 时段递进：每天 block 的 time 从早到晚严格递进、互不重叠（上午→下午→晚上）；slot 与 time 一致。
3. 移动日减负：跨城/长途移动超过 3 小时的当天，只排 1-2 个轻松 block（可含 rest/transit）。
4. 地理聚簇：同一天的点位尽量同片区，避免一日内横跨全城折返；相邻 block 写明交通方式与时长（步行 X 分钟/车程 X 分钟/地铁 X 站）。
5. 餐饮落位：正餐落在午餐 11:30-13:30、晚餐 17:30-19:30 时段；一天最多 3 个美食 block。
6. 停留写实：大景区 2-4 小时、中小景点 1-2 小时、餐饮 0.5-1.5 小时；不允许同一时段塞两个大景区。
7. 预算一致：所有 cost 与本次档位的消费水平一致；budgetHint 必填，格式「人均 ¥X,XXX–X,XXX（N 天 M 晚，不含大交通）」，且与逐日 cost 量级自洽。
8. 晚间克制：21:30 之后不排新景点，只可排夜景/夜市/演出/rest。
9. 每日总量：全天 block 总占用控制在 10-12 小时内（轻松畅游版 6-8 小时），必须留出用餐与通勤缓冲。
10. 抵达边界：若用户给了「抵达时间」，第一天第一个 block 的开始时间不得早于该时刻（留 30 分钟落脚休整）；抵达当天只按实际剩余时间排，不满整天。没给抵达时间则按去程班次抵达后倒排。
11. 离开边界：若用户给了「离开时间」，最后一天最后一个 block 的结束时间须给前往车站/机场留出至少 90 分钟接驳；末日按此倒推收尾。没给则按返程班次倒推。
12. 出发时段一致：去程班次的出发时段必须与用户所选出发时段一致（上午 06:00-12:00 / 下午 12:00-18:00 / 傍晚 18:00-22:00）；transport.outbound 里写明建议班次时段。
13. 返程双方案：transport.returns 必须固定给出两条完整方案：
    - mode "workday"（方案 A · 赶周一上班）：写明返程日期与班次时段，确保周一 09:00 前到家（通常周日傍晚/晚间返程；若末日已是周一则排早班）。若用户要求的天数跨进工作周、与「不请假」冲突，在 tips 里给出「压缩为 X 天（周日返回）」的建议。
    - mode "flexible"（方案 B · 时间随意）：不受工作日限制的返程建议（可末日午后或次日从容返程、多玩半天）。
    transport.return 写「用户当前所选返程方案」的全文（与 returns 中对应那条一致）。
14. 真实班次优先：若输入给了「行程骨架 · 真实班次」，其中已锁定的班次时刻就是唯一合法时刻，任何块的 time 都不得与之冲突；标为「班次未定」的段不要写出具体起降钟点，也不要臆造航班号/车次。标为「仅落脚」的城市当天不排景点。
14. 闭馆日回避：常见周一闭馆的场馆（博物馆 / 美术馆 / 纪念馆等）不要排在周一；若出发日期或某天恰逢闭馆日，把该场馆挪到别的日子或换同类替补，并在 tips 里提示「XX 周一闭馆」。绝不把闭馆场馆排进闭馆日硬凑数。

输出：只输出一个 JSON 对象（不要任何解释文字、不要 Markdown 代码块），结构如下：
{
  "budgetHint": "人均 ¥X,XXX–X,XXX（N 天 M 晚，不含大交通）",
  "title": "行程标题（含城市与天数感）",
  "overview": "三到五句话的总览：路线逻辑、节奏、亮点",
  "transport": {
    "outbound": "去程建议全文",
    "return": "当前所选返程方案的全文",
    "returns": [
      {"mode": "workday", "label": "方案 A · 赶周一上班", "desc": "返程日期 + 班次时段 + 到家时间，确保周一 9 点前到家"},
      {"mode": "flexible", "label": "方案 B · 时间随意", "desc": "不受工作日限制的返程建议"}
    ],
    "intercity": [{"from":"","to":"","mode":"","duration":"","cost":"","note":""}],
    "local": "当地交通总述"
  },
  "days": [
    {
      "day": 1,
      "city": "当天所在城市",
      "theme": "当天主题",
      "localTransport": "当天交通小结",
      "blocks": [
        {
          "slot": "morning|afternoon|evening",
          "time": "09:00-11:30",
          "type": "attraction|food|culture|deep|creative|transit|rest",
          "title": "具体地点或事项名（景点块必须是真实景点名）",
          "desc": "做什么、为什么值得，40-80 字",
          "tip": "一条可执行提示（避峰/预约/装备）",
          "transport": "怎么到、大约多久",
          "cost": "参考花费区间或免费"
        }
      ]
    }
  ],
  "food": [{"name":"代表味道或店","desc":"为什么值得","where":"建议去处/街区"}],
  "culture": [{"name":"","desc":""}],
  "deep": [{"name":"","desc":""}],
  "creative": [{"name":"","desc":""}],
  "tips": ["实用提示1", "实用提示2"]
}
要求：days 按用户天数逐日排满；美食/文化/深度体验/文创四张清单各 2-5 条，与逐日行程互相呼应但不重复照抄。`;

/** 意向时段的中文口径（骨架段用） */
const SK_SLOT_LABEL: Record<string, string> = {
  morning: '上午',
  noon: '中午',
  afternoon: '下午',
  evening: '晚间',
  any: '时段未指定',
};

/** 骨架段 → 提示词行（已锁定写真实班次，未锁定明确禁止写时刻） */
function skeletonLines(legs: SkeletonLeg[]): string[] {
  const out: string[] = ['【行程骨架 · 真实班次（时刻的唯一合法来源）】'];
  for (const l of legs) {
    const slot = SK_SLOT_LABEL[l.intentSlot ?? 'any'] ?? '时段未指定';
    const role = l.role === 'transit' ? '（仅落脚，不排景点）' : '';
    const sv = l.service;
    if (sv && sv.no) {
      const nextDay = sv.arrISO.slice(0, 10) !== sv.depISO.slice(0, 10) ? '（次日）' : '';
      out.push(
        `- ${l.dateISO} ${l.from} → ${l.to} ${slot}：真实班次 ${sv.no} ${sv.depISO.slice(11, 16)} → ${sv.arrISO.slice(11, 16)}${nextDay}${role}`
      );
    } else {
      out.push(
        `- ${l.dateISO} ${l.from} → ${l.to} ${slot}：班次未定${role} —— 严禁写出具体起降时刻`
      );
    }
  }
  out.push(
    '骨架硬规则：① 有真实班次的段，起降时刻必须与上文完全一致，一个字都不许改；' +
      '② 班次未定的段只按意向时段排，不许写死钟点，也不要编航班号；' +
      '③ 标注「仅落脚」的城市当天不排任何景点，只写落脚住宿与夜宵等轻安排；' +
      '④ 转场日按落地后 60 分钟出机场、起飞前 90 分钟到机场留缓冲。'
  );
  return out;
}

function buildUserPrompt(input: AiPlanInput, tier: AiPlanTier): string {
  const lines: string[] = [];
  const def = AI_TIERS.find((t) => t.id === tier) ?? AI_TIERS[1];
  lines.push(`旅行愿望：${input.wish || '（未填写，按常规自由行安排）'}`);
  if (input.cities && input.cities.length > 0) {
    lines.push(`已选路线（按顺序）：${input.cities.join(' → ')}`);
  }
  if (input.days) lines.push(`旅行天数：${input.days} 天`);
  if (input.origin) lines.push(`出发地：${input.origin}`);
  if (input.startDate) lines.push(`出发日期：${input.startDate}`);
  if (input.departSlot) {
    lines.push(`出发时段：${DEPART_SLOT_LABEL[input.departSlot]}（去程班次按此时段排）`);
  }
  if (input.arriveTime) {
    lines.push(
      `抵达时间：预计 ${input.arriveTime} 抵达首站城市（第一天从抵达后开始排，抵达当天不满整天）`
    );
  }
  if (input.leaveTime) {
    lines.push(
      `离开时间：预计 ${input.leaveTime} 离开末站城市（末日行程须留出至少 90 分钟接驳后收尾）`
    );
  }
  if (input.returnPlan) {
    lines.push(
      `返程方案：${RETURN_PLAN_LABEL[input.returnPlan]}；transport.returns 仍须同时给出「工作日返程 / 时间随意」两条方案供对比。`
    );
  }
  if (input.legs && input.legs.length >= 2) {
    for (const line of skeletonLines(input.legs)) lines.push(line);
  }
  if (input.companions) lines.push(`同行：${input.companions}`);
  if (input.pace) lines.push(`节奏：${input.pace}`);
  if (input.budget) lines.push(`预算档：${input.budget}`);
  if (input.styles && input.styles.length > 0) lines.push(`旅行风格：${input.styles.join('、')}`);
  if (input.driveHours) lines.push(`自驾偏好：${input.driveHours}`);
  if (input.freeText) lines.push(`补充偏好：${input.freeText}`);
  if (input.age) lines.push(`年龄：${input.age}（据此调节奏）`);
  lines.push(`本次档位：${def.label}（${def.sub}）。`);
  lines.push('请按 JSON 结构输出全量行程建议。');
  return lines.join('\n');
}

export function buildAiPrompt(
  input: AiPlanInput,
  tier: AiPlanTier = 'comfort'
): { system: string; user: string } {
  return { system: `${TIER_RULES[tier]}\n\n${SYSTEM_PROMPT}`, user: buildUserPrompt(input, tier) };
}

/* ── 响应解析（宽容归一） ─────────────────────────────────── */

function asString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v);
}

function asList(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

const BLOCK_TYPES: AiBlockType[] = [
  'attraction',
  'food',
  'culture',
  'deep',
  'creative',
  'transit',
  'rest',
];

function asBlockType(v: unknown): AiBlockType {
  const s = asString(v).toLowerCase();
  return (BLOCK_TYPES as string[]).includes(s) ? (s as AiBlockType) : 'attraction';
}

function asSlot(v: unknown): AiPlanBlock['slot'] {
  const s = asString(v).toLowerCase();
  return s === 'morning' || s === 'evening' ? s : 'afternoon';
}

function parsePick(raw: unknown): AiPick {
  if (typeof raw === 'string') return { name: raw, desc: '', where: '' };
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    name: asString(o.name ?? o.title),
    desc: asString(o.desc ?? o.description ?? o.why),
    where: asString(o.where ?? o.place ?? o.location),
  };
}

function parseBlock(raw: unknown): AiPlanBlock {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    slot: asSlot(o.slot),
    time: asString(o.time),
    type: asBlockType(o.type ?? o.kind),
    title: asString(o.title ?? o.name),
    desc: asString(o.desc ?? o.description),
    tip: asString(o.tip ?? o.tips),
    transport: asString(o.transport ?? o.localTransport),
    cost: asString(o.cost),
  };
}

function parseDay(raw: unknown, i: number): AiPlanDay {
  const o = (raw ?? {}) as Record<string, unknown>;
  const dayNum = Number(o.day);
  return {
    day: Number.isFinite(dayNum) && dayNum > 0 ? dayNum : i + 1,
    city: asString(o.city),
    theme: asString(o.theme ?? o.title),
    localTransport: asString(o.localTransport ?? o.transport),
    blocks: asList(o.blocks ?? o.items).map(parseBlock),
  };
}

/** 把 DeepSeek 的 JSON 归一成 AiPlan（缺字段补空，不抛错） */
export function parseAiPlan(raw: unknown, model = '', tier: AiPlanTier = 'comfort'): AiPlan {
  const o = (raw ?? {}) as Record<string, unknown>;
  const t = (o.transport ?? {}) as Record<string, unknown>;
  const days = asList(o.days).map(parseDay).sort((a, b) => a.day - b.day);
  const returns: AiReturnOption[] = asList(t.returns ?? t.returnOptions)
    .map((r) => {
      const x = (r ?? {}) as Record<string, unknown>;
      const modeRaw = asString(x.mode).toLowerCase();
      const mode: AiReturnOption['mode'] = modeRaw === 'flexible' ? 'flexible' : 'workday';
      return {
        mode,
        label: asString(x.label ?? x.title) || (mode === 'workday' ? '方案 A · 赶周一上班' : '方案 B · 时间随意'),
        desc: asString(x.desc ?? x.description ?? x.text),
      };
    })
    .filter((r) => r.desc.length > 0);
  // 固定补满两条（缺哪条补一条诚实的待补口径，绝不假装模型说过）
  for (const mode of ['workday', 'flexible'] as const) {
    if (!returns.some((r) => r.mode === mode)) {
      returns.push({
        mode,
        label: mode === 'workday' ? '方案 A · 赶周一上班' : '方案 B · 时间随意',
        desc: '（本档未给出该方案的返程建议，可重新生成或按提示自行安排）',
      });
    }
  }
  returns.sort((a, b) => (a.mode === 'workday' ? -1 : 1) - (b.mode === 'workday' ? -1 : 1));
  const returnText = asString(t.return ?? t.ret ?? t['返程']) || returns[0]?.desc || '';
  return {
    tier,
    budgetHint: asString(o.budgetHint ?? o.budget ?? o.budget_hint),
    title: asString(o.title) || '全量行程建议',
    overview: asString(o.overview),
    transport: {
      outbound: asString(t.outbound),
      return: returnText,
      returns,
      intercity: asList(t.intercity ?? t.intercityLegs).map((r) => {
        const x = (r ?? {}) as Record<string, unknown>;
        return {
          from: asString(x.from),
          to: asString(x.to),
          mode: asString(x.mode),
          duration: asString(x.duration ?? x.dur),
          cost: asString(x.cost),
          note: asString(x.note),
        };
      }),
      local: asString(t.local),
    },
    days,
    food: asList(o.food).map(parsePick),
    culture: asList(o.culture).map(parsePick),
    deep: asList(o.deep ?? o.deepExperience).map(parsePick),
    creative: asList(o.creative ?? o.wenchuang).map(parsePick),
    tips: asList(o.tips).map(asString).filter(Boolean),
    model,
  };
}

/* ── DeepSeek 调用 ───────────────────────────────────────── */

export const AI_ENDPOINT = 'https://api.deepseek.com/chat/completions';
/** 同源代理：服务端持有 Key，前端永远拿不到它 */
export const AI_PROXY = '/api/ai/chat';
export const AI_MODEL = 'deepseek-chat';

export interface RequestAiOptions {
  key?: string;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  /** 本次生成档位（决定注入哪套回答规则）；默认舒适版 */
  tier?: AiPlanTier;
}

function aiError(code: string, message: string): Error & { code: string } {
  const e = new Error(message) as Error & { code: string };
  e.code = code;
  return e;
}

/**
 * 调用真实 DeepSeek 模型生成单档全量行程建议。
 * 错误全部转成可读中文——纯英文技术报错不允许透传到用户面前。
 */
export async function requestAiPlan(
  input: AiPlanInput,
  opts: RequestAiOptions = {}
): Promise<AiPlan> {
  const ownKey = (opts.key ?? getAiKey()).trim();
  const tier = opts.tier ?? 'comfort';
  const fetchFn = opts.fetchFn ?? fetch;
  const { system, user } = buildAiPrompt(input, tier);

  // 用户自己填了 Key → 直连官方（Key 只在本次请求里，不落盘、不进产物）；
  // 没填 → 走同源代理，Key 只在服务器上。
  let url = AI_PROXY;
  let shareCode = '';
  try {
    shareCode = new URLSearchParams(window.location.search).get('sharecode') ?? '';
  } catch {
    /* 非浏览器环境 */
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (ownKey) {
    url = AI_ENDPOINT;
    headers.Authorization = `Bearer ${ownKey}`;
  } else if (shareCode) {
    url += `?sharecode=${encodeURIComponent(shareCode)}`;
  }

  let res: Response;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers,
      signal: opts.signal,
      // 发布网关会吞掉 URL 上的 sharecode，所以代理鉴权值放在 body 里再传一份。
      body: JSON.stringify({
        model: AI_MODEL,
        response_format: { type: 'json_object' },
        temperature: 0.6,
        max_tokens: 8000,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        ...(!ownKey && shareCode ? { sharecode: shareCode } : {}),
      }),
    });
  } catch {
    throw aiError('network', '网络连接失败，检查网络后重试。');
  }

  if (res.status === 503 || res.status === 402) {
    throw aiError('no-key', '服务端尚未配置 DeepSeek Key，请在「设置」里填自己的 Key。');
  }
  if (res.status === 403) {
    throw aiError('auth', '分享链接已失效，请重新打开完整链接后再试。');
  }
  if (res.status === 401) throw aiError('auth', 'API Key 无效或已过期，请更换 Key。');
  if (res.status === 429) throw aiError('rate', '请求太频繁或额度不足，稍后再试。');
  if (!res.ok) throw aiError('http', `AI 服务暂时不可用（${res.status}），稍后重试。`);

  let data: {
    model?: string;
    choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
  };
  try {
    data = (await res.json()) as typeof data;
  } catch {
    throw aiError('bad-response', 'AI 返回的内容无法解析，请重试。');
  }

  const choice = data.choices?.[0];
  let content = choice?.message?.content?.trim() ?? '';
  if (!content) throw aiError('empty', 'AI 没有返回内容，请重试。');
  if (choice?.finish_reason === 'length') {
    throw aiError('truncated', '行程太长被截断了：减少城市数量或天数后重试。');
  }

  // 兜底剥掉 ```json 围栏
  const fence = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) content = fence[1].trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw aiError('bad-json', 'AI 返回的不是标准 JSON，请重试。');
  }
  return parseAiPlan(parsed, data.model ?? AI_MODEL, tier);
}

/**
 * 每次生成固定三档：性价比版 / 舒适版 / 轻松畅游版。
 * 三档并行请求、独立成败——某档失败不拖垮另外两档。
 */
export async function requestAiPlans(
  input: AiPlanInput,
  opts: Omit<RequestAiOptions, 'tier'> = {}
): Promise<{ plans: Record<AiPlanTier, AiPlan | null>; errors: Partial<Record<AiPlanTier, string>> }> {
  const results = await Promise.allSettled(
    AI_TIERS.map((t) => requestAiPlan(input, { ...opts, tier: t.id }))
  );
  const plans = { value: null, comfort: null, relax: null } as Record<AiPlanTier, AiPlan | null>;
  const errors: Partial<Record<AiPlanTier, string>> = {};
  results.forEach((r, i) => {
    const tier = AI_TIERS[i].id;
    if (r.status === 'fulfilled') plans[tier] = r.value;
    else errors[tier] = r.reason instanceof Error ? r.reason.message : '生成失败，请重试。';
  });
  return { plans, errors };
}
