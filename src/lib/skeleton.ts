// Link-R World — 行程骨架（intent / service 两层）
//
// 这是整个产品的地基，解决的问题是「句子里说的几点，到底能不能当时刻用」。
//
// 一趟行程里的时刻只有三种合法来源：
//   1. 官方班次（航班号 / 车次 + 官方起降时刻）
//   2. 用户确认过的真实班次（粘贴航班号，平台校验后锁定）
//   3. 意向时段（「下班后」「傍晚」—— 只能用来筛班次，不能当时刻）
//
// 所以每段交通拆成两层：
//   intent  —— 用户口述的日期与时段（永远是软的，只做筛选）
//   service —— 真实班次（硬时刻，锁定后才允许写进时间线）
//
// 铁律：service 为 null 时，全链路只显示「待选班次（意向 X）」，任何地方都不许
// 凭空写出一个时刻。航班时刻不是用户说了算，也不是模型说了算。

import { ALL_CITIES } from '../data/citiesAll';
import { airportsOfCity } from '../data/airportCodes';
import type {
  IntentSlot,
  LegMode,
  LegService,
  ScheduleSource,
  SkeletonLeg,
} from './types';

export const LEG_MODE_LABEL: Record<LegMode, string> = {
  flight: '航班',
  train: '火车',
  drive: '自驾',
  bus: '大巴',
};

export const INTENT_SLOT_LABEL: Record<IntentSlot, string> = {
  morning: '上午',
  noon: '中午',
  afternoon: '下午',
  evening: '晚间',
  any: '时段不限',
};

export const SCHEDULE_SOURCE_LABEL: Record<ScheduleSource, string> = {
  variflight: '飞常准 · 官方',
  skiplagged: '航班聚合源',
  '12306': '12306 官方',
  user: '你自行确认',
};

const LEG_MODE_ALIAS: Array<[RegExp, LegMode]> = [
  [/飞机|航班|飞|航空|机场/i, 'flight'],
  [/高铁|动车|火车|列车|铁路/i, 'train'],
  [/自驾|开车|租车/i, 'drive'],
  [/大巴|客车|巴士/i, 'bus'],
];

const pad2 = (n: number) => String(n).padStart(2, '0');

/* ── 时间工具 ─────────────────────────────────────────────── */

export function addDaysISO(dateISO: string, n: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return dateISO;
  const d = new Date(`${dateISO}T00:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function datePartOf(iso: string): string {
  return (iso || '').slice(0, 10);
}

export function clockPartOf(iso: string): number {
  const m = /T(\d{2}):(\d{2})/.exec(iso || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/** 分钟（可跨日 > 1440）→ 'HH:MM' */
export function formatClockShort(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
}

/** 到离两端的分钟差（跨日按日期折算，可为负表示同日内的相对位置） */
export function minutesBetween(fromISO: string, toISO: string): number {
  const a = new Date(`${datePartOf(fromISO)}T00:00:00`).getTime();
  const b = new Date(`${datePartOf(toISO)}T00:00:00`).getTime();
  const dayDiff = Math.round((b - a) / 86400000);
  return dayDiff * 1440 + clockPartOf(toISO) - clockPartOf(fromISO);
}

/* ── 城市 / 机场 ──────────────────────────────────────────── */

/** 城市是否有可查询的机场（没有就只能走火车 / 自驾） */
export function hasAirport(city: string): boolean {
  return airportsOfCity(city).length > 0;
}

const CITY_NAME_LIST = ALL_CITIES.map((c) => c.name).sort((a, b) => b.length - a.length);

const DATE_RE = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g;
const SLASH_DATE_RE = /(\d{1,2})\s*[/／]\s*(\d{1,2})/g;

function yearOf(opts: { startDate?: string; now?: string }): number {
  const src = opts.startDate && /^\d{4}/.test(opts.startDate) ? opts.startDate : opts.now || '';
  const y = Number((src || '').slice(0, 4));
  return Number.isFinite(y) && y > 2000 ? y : new Date().getFullYear();
}

interface CityHit {
  name: string;
  idx: number;
}

function cityHits(text: string): CityHit[] {
  const hits: CityHit[] = [];
  let i = 0;
  while (i < text.length) {
    const hit = CITY_NAME_LIST.find((n) => text.startsWith(n, i));
    if (hit) {
      hits.push({ name: hit, idx: i });
      i += hit.length;
    } else i += 1;
  }
  return hits;
}

function clockIn(text: string): number | null {
  const m = /(\d{1,2})\s*[：:点]\s*(\d{1,2})?/.exec(text);
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2] ?? 0);
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}

function slotIn(text: string): IntentSlot {
  if (/下班后|晚上|傍晚|夜里|夜航|红眼|晚饭后/.test(text)) return 'evening';
  if (/下午|午后/.test(text)) return 'afternoon';
  if (/中午|午后一点/.test(text)) return 'noon';
  if (/上午|早上|清晨|一早/.test(text)) return 'morning';
  return 'any';
}

function modeIn(text: string, fallback: LegMode = 'flight'): LegMode {
  for (const [re, mode] of LEG_MODE_ALIAS) if (re.test(text)) return mode;
  return fallback;
}

/* ── 从一句话解析骨架（只产出 intent，不产出任何时刻） ────────── */

/**
 * 把「12月10日下班后从上海飞昆明，当晚在昆明落脚，第二天17:00飞腾冲，玩到13号返程」
 * 拆成若干段。只解析出「哪天、从哪到哪、大概什么时段、这段是目的地还是只落脚」，
 * 具体时刻一律留给真实班次。
 *
 * 返回空数组表示没有识别出多段交通，交给普通单城流程处理。
 */
export function parseLegsFromText(
  text: string,
  opts: { startDate?: string; origin?: string; now?: string } = {}
): SkeletonLeg[] {
  const src = (text || '').replace(/\s+/g, '');
  if (!src) return [];
  const year = yearOf(opts);
  const origin = (opts.origin || '').trim();
  const hits = cityHits(src);

  // 日期锚点
  const dates: Array<{ idx: number; iso: string }> = [];
  for (const m of src.matchAll(DATE_RE)) {
    const mo = Number(m[1]);
    const dd = Number(m[2]);
    if (mo >= 1 && mo <= 12 && dd >= 1 && dd <= 31) {
      dates.push({ idx: m.index ?? 0, iso: `${year}-${pad2(mo)}-${pad2(dd)}` });
    }
  }
  if (dates.length === 0) {
    for (const m of src.matchAll(SLASH_DATE_RE)) {
      const mo = Number(m[1]);
      const dd = Number(m[2]);
      if (mo >= 1 && mo <= 12 && dd >= 1 && dd <= 31) {
        dates.push({ idx: m.index ?? 0, iso: `${year}-${pad2(mo)}-${pad2(dd)}` });
      }
    }
  }
  const firstDate =
    dates.length > 0
      ? dates.slice().sort((a, b) => a.idx - b.idx)[0].iso
      : opts.startDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.startDate)
        ? opts.startDate
        : '';

  const clauses = src.split(/[，。；;！!？?]/).filter(Boolean);
  const legs: SkeletonLeg[] = [];
  let cursor = 0;
  let lastCity = '';
  let lastDate = firstDate;
  let legSeq = 0;

  const pushLeg = (
    from: string,
    to: string,
    dateISO: string,
    clause: string,
    mode: LegMode
  ) => {
    if (!from || !to || from === to) return;
    legSeq += 1;
    const slot = slotIn(clause);
    const explicit = clockIn(clause);
    legs.push({
      id: `leg-${legSeq}`,
      mode,
      from,
      to,
      dateISO: dateISO || firstDate,
      intentSlot: slot,
      intentMin: explicit,
      service: null,
      role: 'destination',
      note: '',
    });
  };

  for (const clause of clauses) {
    const start = src.indexOf(clause, cursor);
    const end = start + clause.length;
    cursor = end;
    const cities = hits.filter((h) => h.idx >= start && h.idx < end);

    // 相对日期：「第二天 / 次日」→ 上一段 +1 天；「当晚」不改日期
    if (/(第二天|次日|隔天)/.test(clause) && lastDate) {
      lastDate = addDaysISO(lastDate, 1);
    }
    const absDate = dates.find((d) => d.idx >= start && d.idx < end);
    if (absDate) lastDate = absDate.iso;

    // 返程句：「13日返程」「玩到13号回来」
    const isReturn = /返程|回程|回来|返回|飞回|回上海|回家/.test(clause);
    if (isReturn) {
      // Same-month shorthand such as "玩到13日返程": never reuse the previous transfer date silently.
      const short = !absDate && lastDate ? clause.match(/(?:^|[^\d])(\d{1,2})[日号](?=返程|回程|回来|返回|飞回)/) : null;
      if (short) {
        const candidate = lastDate.slice(0, 8) + pad2(Number(short[1]));
        const check = new Date(candidate + 'T00:00:00Z');
        if (Number.isFinite(check.getTime()) && check.toISOString().slice(0, 10) === candidate && candidate >= lastDate) {
          lastDate = candidate;
        } else {
          // Ambiguous or impossible date: do not invent a return segment.
          continue;
        }
      }
      const from = cities.length > 0 ? cities[0].name : lastCity;
      const home = origin || (legs.length > 0 ? legs[0].from : '');
      const to = home || (cities.length >= 2 ? cities[cities.length - 1].name : '');
      if (from && to && from !== to) {
        pushLeg(from, to, lastDate, clause, modeIn(clause));
        lastCity = to;
      }
      continue;
    }

    const isTravel = /飞|坐|乘|开往|前往|抵达|到达|转机|中转|搭/.test(clause);
    if (!isTravel) {
      if (cities.length > 0) lastCity = cities[cities.length - 1].name;
      continue;
    }
    const from = cities.length >= 2 ? cities[0].name : lastCity || origin;
    const to = cities.length >= 2 ? cities[cities.length - 1].name : cities[0]?.name || '';
    pushLeg(from, to, lastDate, clause, modeIn(clause));
    if (to) lastCity = to;
  }

  // 只有一段（或没解析出）时不算骨架，交给普通流程
  if (legs.length < 2) return [];

  // 城市角色：同一城市出现两次以上（去 + 回经过）且不是起点 → transit
  const visitCount = new Map<string, number>();
  for (const l of legs) {
    visitCount.set(l.to, (visitCount.get(l.to) ?? 0) + 1);
  }
  for (const l of legs) {
    const text = src;
    const onlyStay = new RegExp(`${l.to}[^，。；]{0,8}(落脚|中转|转机|过夜|睡一晚)`).test(text);
    if (onlyStay) l.role = 'transit';
  }
  return legs;
}

/* ── 骨架派生信息 ─────────────────────────────────────────── */

export interface SkeletonSpan {
  /** 第一段出发日 */
  startISO: string;
  /** 最后一段抵达日（跨日段算抵达日） */
  endISO: string;
  /** 日历天数 */
  days: number;
}

export function skeletonSpan(legs: SkeletonLeg[]): SkeletonSpan {
  if (legs.length === 0) {
    return { startISO: '', endISO: '', days: 0 };
  }
  const sorted = legs.slice().sort((a, b) => (a.dateISO < b.dateISO ? -1 : 1));
  const startISO = sorted[0].dateISO;
  let endISO = startISO;
  for (const l of legs) {
    const arr = l.service ? datePartOf(l.service.arrISO) : l.dateISO;
    if (arr > endISO) endISO = arr;
  }
  const days =
    Math.round(
      (new Date(`${endISO}T00:00:00`).getTime() -
        new Date(`${startISO}T00:00:00`).getTime()) /
        86400000
    ) + 1;
  return { startISO, endISO, days: Math.max(1, days) };
}

/** 仅落脚的城市（不排景点） */
export function transitCityNames(legs: SkeletonLeg[]): string[] {
  return legs.filter((l) => l.role === 'transit').map((l) => l.to);
}

/** 骨架里出现的城市（按首次到达顺序，去重） */
export function citiesOfSkeleton(legs: SkeletonLeg[], origin?: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const l of legs) {
    for (const c of [l.from, l.to]) {
      if (!c || c === origin || seen.has(c)) continue;
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

export interface DayWindow {
  dateISO: string;
  /** 当天主要停留城市 */
  city: string;
  /** 可自由安排的时间起点（分钟）；null = 班次未定，无法确定 */
  freeFrom: number | null;
  /** 可自由安排的时间终点（分钟）；null = 班次未定 */
  freeTo: number | null;
  /** 当天是否有跨城交通 */
  transfer: boolean;
  /** 当天只落脚（抵达即睡 / 次日早走） */
  overnightOnly: boolean;
  /** 说明（用真实班次时刻写，不会出现假时刻） */
  note: string;
}

/** 落地后出机场 / 到站后出站的缓冲（分钟） */
export const ARRIVE_BUFFER_MIN = 60;
/** 起飞前到机场 / 发车前到站的缓冲（分钟） */
export const DEPART_BUFFER_MIN = 90;

/**
 * 逐日窗口：把骨架展开成「哪天几点算自由时间」。
 * 只有锁定班次（service 非空）的段才会给出具体分钟，未锁定的段一律 null，
 * 由上层显示「待选班次，暂按整天估算」而不是编一个时刻。
 */
export function dayWindowsOf(legs: SkeletonLeg[], origin?: string): DayWindow[] {
  const span = skeletonSpan(legs);
  if (!span.days) return [];
  const out: DayWindow[] = [];
  for (let i = 0; i < span.days; i++) {
    const dateISO = addDaysISO(span.startISO, i);
    const todays = legs.filter((l) => l.dateISO === dateISO);
    const dep = todays[0];
    const arr = todays[todays.length - 1];
    const transfer = todays.length > 0;

    let freeFrom: number | null = 8 * 60;
    let freeTo: number | null = 21 * 60;
    const notes: string[] = [];

    if (arr && arr.service) {
      const crosses = datePartOf(arr.service.arrISO) > dateISO;
      const arrMin = clockPartOf(arr.service.arrISO) + (crosses ? 1440 : 0);
      freeFrom = arrMin + ARRIVE_BUFFER_MIN;
      notes.push(
        `${arr.service.no} ${arr.service.arrISO.slice(11, 16)} 抵达${arr.to}${crosses ? '（次日凌晨）' : ''}`
      );
    } else if (arr) {
      freeFrom = null;
      notes.push(`抵达${arr.to}的班次待选`);
    }

    if (dep && dep.service) {
      const depMin = clockPartOf(dep.service.depISO);
      freeTo = depMin - DEPART_BUFFER_MIN;
      notes.push(`${dep.service.no} ${dep.service.depISO.slice(11, 16)} 起飞`);
    } else if (dep) {
      freeTo = null;
      notes.push(`离开${dep.from}的班次待选`);
    }

    // 只落脚：当天抵达且次日才走，且自由时间不足 3 小时
    const overnightOnly =
      !!arr &&
      !!arr.service &&
      freeFrom !== null &&
      freeFrom >= 21 * 60 &&
      !(dep && dep.service && clockPartOf(dep.service.depISO) < freeFrom);

    out.push({
      dateISO,
      city: arr ? arr.to : dep ? dep.from : origin || '',
      freeFrom,
      freeTo,
      transfer,
      overnightOnly,
      note: notes.join(' · '),
    });
  }
  return out;
}

/** 某段是否已锁定真实班次 */
export function isLegConfirmed(leg: SkeletonLeg): boolean {
  return !!leg.service && !!leg.service.no && !!leg.service.depISO && !!leg.service.arrISO;
}

/**
 * 一段交通的展示文案。
 * 已锁定 → 用真实班次时刻；未锁定 → 只写意向，明确「待选班次」。
 */
export function legTimeLabel(leg: SkeletonLeg): string {
  if (isLegConfirmed(leg) && leg.service) {
    const s = leg.service;
    const d = s.depISO.slice(11, 16);
    const a = s.arrISO.slice(11, 16);
    const cross = datePartOf(s.depISO) !== datePartOf(s.arrISO) ? '（次日）' : '';
    return `${s.no} ${d} → ${a}${cross}`;
  }
  const slot = leg.intentSlot && leg.intentSlot !== 'any' ? INTENT_SLOT_LABEL[leg.intentSlot] : '';
  const clock = leg.intentMin != null ? formatClockShort(leg.intentMin) : '';
  const intent = [slot, clock ? `${clock} 前后` : ''].filter(Boolean).join(' · ');
  return intent ? `待选班次（意向 ${intent}）` : '待选班次';
}

/** 用户在页面上新加一段时的默认值 */
export function makeLeg(
  partial: Partial<SkeletonLeg> & { from: string; to: string; dateISO: string }
): SkeletonLeg {
  return {
    id: partial.id || `leg-${Math.random().toString(36).slice(2, 8)}`,
    mode: partial.mode || 'flight',
    from: partial.from,
    to: partial.to,
    dateISO: partial.dateISO,
    intentSlot: partial.intentSlot || 'any',
    intentMin: partial.intentMin ?? null,
    service: partial.service ?? null,
    role: partial.role || 'destination',
    note: partial.note || '',
  };
}

/** 把一段的班次锁定 / 解锁（纯函数，便于测试） */
export function withService(leg: SkeletonLeg, service: LegService | null): SkeletonLeg {
  return { ...leg, service };
}

/** 骨架摘要：'上海→昆明 12/10 晚 · 昆明→腾冲 12/11 下午 · 腾冲→上海 12/13' */
export function skeletonSummary(legs: SkeletonLeg[]): string {
  return legs
    .map((l) => {
      const d = l.dateISO ? l.dateISO.slice(5).replace('-', '/') : '';
      const slot =
        l.intentSlot && l.intentSlot !== 'any' ? INTENT_SLOT_LABEL[l.intentSlot] : '';
      const lock = isLegConfirmed(l) && l.service ? ` ${l.service.no}` : ' 待选';
      return `${l.from}→${l.to} ${d}${slot ? ` ${slot}` : ''}${lock}`;
    })
    .join(' · ');
}
