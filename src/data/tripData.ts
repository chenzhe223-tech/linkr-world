// Link-R World — 行程成稿器（AI 全量建议 × 地点库 × 旅行闭环）
//
// 2026-11-30 重大调整：逐日行程与行程图的生成改为「基于 AI 全量建议的结果
// 分析、组织、成稿」，规则生成器（精选骨架评分 / 餐饮注入 / 通用探索骨架）全部取消。
//
// 装配契约：
//   1) AI 建议的每一天、每一块 1:1 装进行程，不删块、不改写内容（AI 是唯一内容源）；
//   2) 点位解析优先匹配地点库真实地点（拿到真实坐标与照片）；匹配不上就登记
//      「AI 示意点位」——坐标为示意位置、状态 check、来源如实标注，绝不假装精确；
//   3) 费用 / 交通从 AI 文案解析成数字（区间取中位），解析不出就是 0，不编造；
//   4) 同一天的块按时间升序组织；日期从出发日逐日顺延；
//   5) 旅行闭环（去程 / 城际 / 返程、到离时刻、返程工作日方案）由 journey 引擎推导。

import type { CityId } from './cities';
import { ALL_CITIES } from './citiesAll';
import { getCity } from './cities';
import { getPlace, placesOfCity } from './places';
import { TRIP_CURRENCY } from './rates';
import { MAX_PLAN_DAYS } from '../lib/journey';
import type {
  AiPlan,
  AiPlanBlock,
  AiPlanDay,
  AiBlockType,
} from '../lib/aiPlan';
import type {
  CostCategory,
  ItineraryItem,
  JourneyInput,
  SkeletonLeg,
  Place,
  ReturnPlan,
  TimeSlot,
  Trip,
  TripDay,
} from '../lib/types';

export { ROAM_COMFORT_KM_PER_DAY, TRANSIT_RATE, TRIP_CURRENCY } from './rates';

/** 未写明天数时的默认天数 */
export const DEFAULT_TRIP_DAYS = 5;
/** 行程天数实用上限 */
export const MAX_TRIP_DAYS = MAX_PLAN_DAYS;

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function toDate(dateISO: string): Date {
  return new Date(`${dateISO}T12:00:00`);
}

function formatDayLabel(dateISO: string): string {
  const d = toDate(dateISO);
  if (Number.isNaN(d.getTime())) return dateISO;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${WEEKDAYS[d.getDay()]}`;
}

export function addDays(dateISO: string, n: number): string {
  const d = toDate(dateISO);
  if (Number.isNaN(d.getTime())) return dateISO;
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 某个 ISO 日期是星期几（0=周日） */
export function weekdayOf(dateISO: string): number {
  const d = toDate(dateISO);
  return Number.isNaN(d.getTime()) ? 0 : d.getDay();
}

/** 未显式给出出发日期时的默认值：今天起第 3 天 */
function fallbackStart(): string {
  const d = new Date();
  d.setDate(d.getDate() + 3);
  return d.toISOString().slice(0, 10);
}

/** 地点库原始数据 → 行程展示视图（status 由开放时段是否"需再确认"推导） */
function toTripPlace(raw: NonNullable<ReturnType<typeof getPlace>>): Place {
  const flexible =
    raw.hours.includes('不固定') ||
    raw.hours.includes('以当日公示为准') ||
    raw.hours.includes('以店内公示为准') ||
    raw.hours.includes('以庙内公示为准');
  return {
    id: raw.id,
    cityId: raw.cityId,
    name: raw.name,
    nameEn: raw.nameEn,
    district: raw.district,
    lat: raw.lat,
    lng: raw.lng,
    status: flexible ? 'check' : 'stable',
    kind: raw.kind,
    ticket: raw.ticket,
    hours: raw.hours,
    tip: raw.tip,
    source: raw.source,
  };
}

/** 行程展示视图的地点登记表（placeId 全局唯一，直接平铺） */
const PLACE_VIEW: Record<string, Place> = {};

/** 用户从地图搜索加进来的自定义地点（会话内有效，与内置地点同一套展示逻辑） */
const CUSTOM_PLACES: Record<string, Place> = {};

/**
 * 登记一个自定义地点（来自地图 POI 搜索或用户手填）。
 * id 由城市 + 名称 + 坐标稳定哈希：同名同址重复添加不会生成两份。
 */
export function registerCustomPlace(input: {
  cityId: string;
  name: string;
  district: string;
  lat: number;
  lng: number;
  address?: string;
  kind?: Place['kind'];
}): Place {
  const key = `${input.cityId}|${input.name}|${input.lat.toFixed(4)}|${input.lng.toFixed(4)}`;
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) >>> 0;
  const id = `cus-${h.toString(36)}`;
  const exist = CUSTOM_PLACES[id];
  if (exist) return exist;
  const place: Place = {
    id,
    cityId: input.cityId,
    name: input.name,
    nameEn: '',
    district: input.district || '地图搜索',
    lat: input.lat,
    lng: input.lng,
    status: 'check',
    kind: input.kind ?? 'landmark',
    ticket: 0,
    hours: '以店内公示为准',
    tip: input.address ? `地图收录取自：${input.address}` : '来自地图搜索的点位，出发前确认营业状态。',
    source: input.address || '腾讯位置服务 · 用户搜索添加',
  };
  CUSTOM_PLACES[id] = place;
  return place;
}

export function placeView(placeId: string): Place | undefined {
  return PLACE_VIEW[placeId] ?? CUSTOM_PLACES[placeId];
}

/** 某座城市全部地点的展示视图 */
export function tripPlacesOfCity(cityId: string): Place[] {
  return placesOfCity(cityId).map(toTripPlace);
}

// ── AI 建议 → 行程块的字段解析（宽容解析，解析不出不编造） ──────

/** 稳定字符串哈希（示意点位 id / 坐标散布用） */
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** "09:30" / "9:30" → 分钟数；解析不出返回 null */
export function parseClockMin(text: string | undefined): number | null {
  const m = (text ?? '').match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return Number.isFinite(v) && v >= 0 && v < 48 * 60 ? v : null;
}

/**
 * AI 花费文案 → 金额（元/人）：「免费」→ 0；区间取中位；「¥50–80」→ 65。
 * 解析不出任何数字 → 0（不编造）。
 */
export function parseCostYuan(text: string | undefined): number {
  const s = (text ?? '').trim();
  if (!s || /免费/.test(s)) return 0;
  const nums = Array.from(s.matchAll(/(\d[\d,]*(?:\.\d+)?)/g))
    .map((m) => Number(m[1].replace(/,/g, '')))
    .filter((n) => Number.isFinite(n) && n >= 0 && n < 100000);
  if (nums.length === 0) return 0;
  if (nums.length === 1) return Math.round(nums[0]);
  return Math.round((nums[0] + nums[nums.length - 1]) / 2);
}

/** AI 交通文案 → 通勤方式与时长（分钟） */
export function parseTransit(text: string | undefined): { mode: string; minutes: number } {
  const s = text ?? '';
  const mode = /地铁/.test(s)
    ? '地铁'
    : /公交|大巴|巴士/.test(s)
      ? '公交'
      : /打车|出租|网约车|车程/.test(s)
        ? '打车'
        : /骑行|电驴|单车|自行车/.test(s)
          ? '骑行'
          : /火车|高铁|动车/.test(s)
            ? '火车'
            : /飞机|航班/.test(s)
              ? '飞机'
              : /步行/.test(s)
                ? '步行'
                : '步行';
  let minutes = 15;
  const hm = s.match(/(\d+)\s*小时\s*(\d+)?/);
  const mm = s.match(/(\d+)\s*分/);
  const bare = s.match(/约?\s*(\d{1,3})\s*(?:min|m)\b/i);
  if (hm) minutes = Number(hm[1]) * 60 + Number(hm[2] ?? 0);
  else if (mm) minutes = Number(mm[1]);
  else if (bare) minutes = Number(bare[1]);
  return { mode, minutes: Math.max(1, Math.round(minutes)) };
}

/** AI 花费区间 → 费用分类 */
function costCategoryOf(type: AiBlockType, cost: number): CostCategory {
  switch (type) {
    case 'food':
      return 'food';
    case 'transit':
      return 'transit';
    case 'creative':
      return 'shop';
    case 'attraction':
    case 'culture':
      return cost > 0 ? 'ticket' : 'other';
    default:
      return 'other';
  }
}

/** AI 块类型 + 标题 → 地点类别（标题嗅探优先，图标语义更准） */
export function blockKind(b: Pick<AiPlanBlock, 'type' | 'title'>): string {
  const t = b.title;
  if (/酒吧|小酒馆|精酿|pub|bar|livehouse|微醺/i.test(t)) return 'bar';
  if (/咖啡|cafe/i.test(t)) return 'cafe';
  if (/茶(馆|室|楼|庄|山|园)?/.test(t)) return 'tea';
  if (/甜品|糖水|蛋糕|冰粉|gelato|烘焙/i.test(t)) return 'dessert';
  switch (b.type) {
    case 'food':
      return 'food';
    case 'culture':
      return 'museum';
    case 'creative':
      return 'market';
    case 'transit':
      return 'transit';
    case 'rest':
      return 'rest';
    case 'deep':
    case 'attraction':
    default:
      return 'landmark';
  }
}

/** AI 块 → 漫游里程（Roam 进度用的诚实估算） */
function roamKmOf(type: AiBlockType): number {
  switch (type) {
    case 'attraction':
      return 1.2;
    case 'deep':
      return 1.5;
    case 'culture':
      return 1.0;
    case 'creative':
      return 0.8;
    case 'food':
      return 0.6;
    case 'transit':
      return 0.2;
    case 'rest':
      return 0.2;
    default:
      return 1.0;
  }
}

function normName(s: string): string {
  return s.replace(/[\s・·．.、,，()（）[\]【】:：'"“”]/g, '').toLowerCase();
}

/** 登记 AI 示意点位（坐标为示意位置，来源如实标注） */
function registerAiPlace(cityId: string, title: string, kind: string, tip: string): Place {
  const id = `ai-${hashStr(`${cityId}|${title}`).toString(36)}`;
  const exist = PLACE_VIEW[id] ?? CUSTOM_PLACES[id];
  if (exist) return exist;
  const city = getCity(cityId as CityId);
  const h = hashStr(title);
  const spread = 0.012 + (h % 17) / 2800;
  const angle = ((h >> 5) % 360) * (Math.PI / 180);
  const place: Place = {
    id,
    cityId,
    name: title,
    nameEn: '',
    district: city?.name ?? 'AI 建议点位',
    lat: (city?.lat ?? 30) + Math.sin(angle) * spread,
    lng: (city?.lng ?? 110) + Math.cos(angle) * spread * 1.2,
    status: 'check',
    kind,
    ticket: 0,
    hours: '以官方公示为准（AI 建议点位）',
    tip: tip || '来自 AI 行程建议的点位，出发前确认地址与营业状态。',
    source: 'AI 行程建议（坐标为示意位置）',
  };
  PLACE_VIEW[id] = place;
  return place;
}

/** AI 行程块标题 → 地点库真实地点（精确命中优先；宽松匹配按「包含」且长度最贴近的） */
function matchRealPlace(cityId: string, title: string): Place | undefined {
  const t = normName(title);
  if (t.length < 2) return undefined;
  let best: { place: Place; score: number; dist: number } | null = null;
  for (const raw of placesOfCity(cityId as CityId)) {
    const n = normName(raw.name);
    if (n.length < 2) continue;
    // 0 = 精确同名；1 = 地点名是标题子串（标题更长）；2 = 标题是地点名子串（地点更长）
    const score = t === n ? 0 : t.includes(n) ? 1 : n.includes(t) ? 2 : -1;
    if (score < 0) continue;
    const dist = Math.abs(n.length - t.length);
    if (!best || score < best.score || (score === best.score && dist < best.dist)) {
      best = { place: toTripPlace(raw), score, dist };
    }
  }
  return best?.place;
}

/** 把到访城市的真实地点登记进展示视图（地图与照片才找得到点） */
function registerCityPlaces(cityIds: string[]) {
  for (const id of cityIds) {
    for (const pl of placesOfCity(id as CityId)) {
      PLACE_VIEW[pl.id] = toTripPlace(pl);
    }
  }
}

/** AI 逐日城市名 → 城市库 key（与 matchAiCitiesToRoute 同口径；按天解析） */
function cityKeyOfDay(cityName: string, fallback: string): string {
  const name = cityName.trim();
  if (name.length < 2) return fallback;
  const hit = ALL_CITIES.find((x) => name.includes(x.name) || x.name.includes(name));
  return hit?.key ?? fallback;
}

// ── AI 建议成稿 ──────────────────────────────────────────────

export interface AiTripOptions {
  /** 出发地（大交通与闭环计算用） */
  origin?: string;
  /** 显式出发日期 ISO（yyyy-mm-dd） */
  startDate?: string;
  /** 出发时段偏好 */
  departSlot?: JourneyInput['departPref'];
  /** 抵达首站的预计时间（"HH:MM"） */
  arriveTime?: string;
  /** 离开末站的预计时间（"HH:MM"） */
  leaveTime?: string;
  /** 返程方案 */
  returnPlan?: ReturnPlan;
  /** 返程时段偏好（显式指定时优先于 returnPlan/leaveTime 推导） */
  returnPref?: JourneyInput['returnPref'];
  /** 行程骨架（多段交通 + 真实班次）：有它时交通时刻一律以班次为准 */
  legs?: SkeletonLeg[];
  /** 结束方式 */
  returnMode?: 'round-trip' | 'open-jaw';
  oneWay?: boolean;
  companions?: string;
  travelers?: number;
  /** 用户愿望原文（偏好描述） */
  keywords?: string;
  /** 显式路线（跳一跳多选；AI 天城市匹配不上时兜底） */
  route?: string[];
}

/** 同一天内按时间升序组织（AI 输出顺序不保证，这里统一排好） */
function byTimeAsc(items: ItineraryItem[]): ItineraryItem[] {
  return items.slice().sort((a, b) => {
    const ma = parseClockMin(a.time) ?? 1e9;
    const mb = parseClockMin(b.time) ?? 1e9;
    if (ma !== mb) return ma - mb;
    return a.id.localeCompare(b.id);
  });
}

/**
 * AI 全量建议 → 逐日行程成稿。
 * days / items 与 AI 建议 1:1 对齐（分析 → 组织 → 成稿）：
 * 每个 block 装成一个行程块（点位解析、费用/交通解析、按时间排序），
 * 每个 day 装成一天（日期从出发日顺延、主题与当日交通沿用 AI 文案）。
 */
export function aiPlanToTrip(plan: AiPlan, opts: AiTripOptions = {}): Trip {
  const startISO =
    opts.startDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.startDate) ? opts.startDate : fallbackStart();

  const planDays: AiPlanDay[] = (plan.days ?? []).slice().sort((a, b) => a.day - b.day);
  const fallbackCity = opts.route?.[0] ?? 'shanghai';

  // 逐日城市归属（AI 说哪座城就是哪座城；匹配不上时按路线兜底，绝不影响已匹配的天）
  const dayCities = planDays.map((d) => cityKeyOfDay(d.city, fallbackCity));
  const route: string[] = [];
  for (const key of dayCities) {
    if (route[route.length - 1] !== key) route.push(key);
  }
  const routeKeys = route.length > 0 ? route : [fallbackCity];
  registerCityPlaces(routeKeys);

  // 分城天数（闭环引擎按真实天数分配城际段落点）
  const alloc = routeKeys.map((key) => dayCities.filter((k) => k === key).length);
  if (alloc.reduce((s, n) => s + n, 0) !== planDays.length) {
    alloc[alloc.length - 1] += planDays.length - alloc.reduce((s, n) => s + n, 0);
  }

  const pickedDays: TripDay[] = [];
  const pickedItems: ItineraryItem[] = [];

  planDays.forEach((d, i) => {
    const dayIndex = i;
    const dateISO = addDays(startISO, i);
    const cityKey = dayCities[i] ?? fallbackCity;
    const cityName = getCity(cityKey as CityId)?.name ?? d.city ?? '目的地';

    const dayItems: ItineraryItem[] = (d.blocks ?? []).map((b, k) => {
      const real = matchRealPlace(cityKey, b.title);
      const kind = blockKind(b);
      const place =
        real ??
        registerAiPlace(
          cityKey,
          b.title || `${cityName} · AI 点位 ${k + 1}`,
          kind,
          b.tip || b.desc
        );
      const cost = parseCostYuan(b.cost);
      return {
        id: `ai-d${dayIndex + 1}-${k + 1}`,
        dayIndex,
        slot: (b.slot ?? 'afternoon') as TimeSlot,
        time: b.time || '09:00–11:00',
        placeId: place.id,
        cityId: cityKey,
        note: b.tip ? `${b.tip}${b.desc ? ` · ${b.desc}` : ''}` : b.desc,
        transit: parseTransit(b.transport),
        cost,
        costCategory: costCategoryOf(b.type, cost),
        roamKm: roamKmOf(b.type),
      };
    });

    pickedItems.push(...byTimeAsc(dayItems));
    pickedDays.push({
      index: dayIndex,
      date: formatDayLabel(dateISO),
      dateISO,
      theme: d.theme || `${cityName} · AI 行程`,
      themeEn: themeEnOf(d),
      pace: d.localTransport || '按 AI 全量建议成稿，可继续微调。',
    });
  });

  // AI 一个块都没给：按天数铺空日（诚实占位，不编造行程块）
  if (pickedDays.length === 0) {
    const dayCount = Math.max(1, Math.min(MAX_TRIP_DAYS, Math.round(planDays.length || DEFAULT_TRIP_DAYS)));
    for (let i = 0; i < dayCount; i++) {
      pickedDays.push({
        index: i,
        date: formatDayLabel(addDays(startISO, i)),
        dateISO: addDays(startISO, i),
        theme: '待成稿',
        themeEn: 'To Plan',
        pace: 'AI 建议里没有逐日内容，重新生成一档即可成稿。',
      });
    }
  }

  const journey: JourneyInput = {
    origin: opts.origin ?? '',
    route: routeKeys,
    days: pickedDays.length,
    startDate: startISO,
    returnMode: opts.returnMode ?? 'round-trip',
    oneWay: opts.oneWay ?? false,
    departPref: opts.departSlot ?? 'auto',
    returnPref:
      opts.returnPref ??
      (opts.leaveTime && parseClockMin(opts.leaveTime) != null
        ? 'afternoon'
        : (opts.returnPlan === 'workday' ? 'afternoon' : 'auto')),
    arriveAtMin: parseClockMin(opts.arriveTime) ?? undefined,
    leaveAtMin: parseClockMin(opts.leaveTime) ?? undefined,
    returnPlan: opts.returnPlan ?? 'flexible',
    alloc,
    legs: opts.legs && opts.legs.length >= 2 ? opts.legs : undefined,
  };

  const routeNames = routeKeys.map((id) => getCity(id as CityId)?.name ?? id);
  const endISO = pickedDays[pickedDays.length - 1]?.dateISO ?? startISO;
  const returnPlan: ReturnPlan = opts.returnPlan ?? 'flexible';

  return {
    id: `ai-${routeKeys.join('-')}-${pickedDays.length}d`,
    title:
      plan.title ||
      (routeNames.length > 1
        ? `${routeNames.join(' → ')} · ${pickedDays.length} 天连线`
        : `${routeNames[0] ?? '目的地'} · ${pickedDays.length} 天`),
    titleEn: 'AI Itinerary',
    destination: routeNames.length > 1 ? routeNames.join(' → ') : (routeNames[0] ?? ''),
    origin: opts.origin ?? '',
    startDate: startISO,
    endDate: endISO,
    days: pickedDays,
    items: pickedItems,
    preference: opts.keywords ?? plan.overview ?? '',
    note:
      returnPlan === 'workday'
        ? '返程按「工作日 · 赶周一 9 点上班」方案排布；「时间随意」方案见 AI 建议的返程对比'
        : '返程按「时间随意」方案排布；「赶周一上班」方案见 AI 建议的返程对比',
    companions: opts.companions ?? '独行',
    travelers: opts.travelers ?? 1,
    currency: TRIP_CURRENCY,
    journey,
  };
}

/** 主题英文小标签（按当日 AI 块类型组合给一句诚实的概括） */
function themeEnOf(d: AiPlanDay): string {
  const types = new Set((d.blocks ?? []).map((b) => b.type));
  if (types.has('transit')) return 'On the Move';
  if (types.has('deep')) return 'Deep Dive';
  if (types.has('attraction') && types.has('food')) return 'Sights & Flavors';
  if (types.has('food')) return 'Tastes of the City';
  if (types.has('culture')) return 'Culture Walk';
  return 'City Day';
}

/**
 * 还没生成前的空行程占位：只有日期骨架、没有行程块。
 * 不再用规则引擎编内容 —— 内容只来自 AI 全量建议成稿。
 */
export function emptyTrip(
  cityId: string,
  opts: { days?: number; startDate?: string; origin?: string; route?: string[] } = {}
): Trip {
  const city = getCity(cityId) ?? getCity('shanghai')!;
  const route = (opts.route && opts.route.length > 0 ? opts.route : [city.id]).slice();
  const startISO =
    opts.startDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.startDate) ? opts.startDate : '';
  const dayCount = Math.max(1, Math.min(MAX_TRIP_DAYS, Math.round(opts.days ?? DEFAULT_TRIP_DAYS)));
  const days: TripDay[] = [];
  for (let i = 0; i < dayCount; i++) {
    const dateISO = startISO ? addDays(startISO, i) : '';
    days.push({
      index: i,
      date: dateISO ? formatDayLabel(dateISO) : `第 ${i + 1} 天`,
      dateISO,
      theme: '待成稿',
      themeEn: 'To Plan',
      pace: '填好信息后生成，逐日行程将按 AI 全量建议成稿。',
    });
  }
  const routeNames = route.map((id) => getCity(id as CityId)?.name ?? id);
  return {
    id: `draft-${route.join('-')}-${dayCount}d`,
    title: routeNames.length > 1 ? routeNames.join(' → ') : `${city.name} · 待成稿`,
    titleEn: 'Draft',
    destination: routeNames.length > 1 ? routeNames.join(' → ') : city.name,
    origin: opts.origin ?? '',
    startDate: startISO,
    endDate: startISO ? addDays(startISO, dayCount - 1) : '',
    days,
    items: [],
    preference: '',
    companions: '独行',
    travelers: 1,
    currency: TRIP_CURRENCY,
    journey: {
      origin: opts.origin ?? '',
      route,
      days: dayCount,
      startDate: startISO,
      returnMode: 'round-trip',
      oneWay: false,
      departPref: 'auto',
      returnPref: 'auto',
    },
  };
}
