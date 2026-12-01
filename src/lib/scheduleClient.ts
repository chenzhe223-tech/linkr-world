// Link-R World — 班次查询客户端
//
// 只做三件事：向同源 /api/schedule 要真实班次、把结果归一化成 LegService、
// 把失败说清楚。它绝不"补"任何时刻 —— 拿不到就是拿不到，上层据此显示待选。

import { airportsOfCity } from '../data/airportCodes';
import type { LegMode, LegService, ScheduleSource } from './types';

export interface ScheduleOption extends LegService {
  /** 经停信息，如「经成都」 */
  via?: string;
  /** 行程时长文案，如「3小时10分」 */
  durationText?: string;
}

export interface ScheduleResult {
  ok: boolean;
  /** 失败原因：no-service / unknown-city / offline / bad-request */
  reason: string;
  message: string;
  options: ScheduleOption[];
  source: ScheduleSource | 'none';
  /** 数据抓取时间（ISO） */
  fetchedAt: string;
  /** 是否来自服务端缓存 */
  cached?: boolean;
}

/** 分享码：发布环境靠 ?sharecode= 授权，接口调用一并带上更稳（后端会忽略它） */
function attachSharecode(qs: URLSearchParams) {
  try {
    const sc = new URLSearchParams(window.location.search).get('sharecode');
    if (sc) qs.set('sharecode', sc);
  } catch {
    /* 忽略：非浏览器环境 */
  }
}

const EMPTY = (reason: string, message: string): ScheduleResult => ({
  ok: false,
  reason,
  message,
  options: [],
  source: 'none',
  fetchedAt: '',
});

function durationTextOf(depISO: string, arrISO: string): string {
  const a = new Date(depISO).getTime();
  const b = new Date(arrISO).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return '';
  const min = Math.round((b - a) / 60000);
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h}小时${m ? `${m}分` : ''}` : `${m}分`;
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

function validTimestamp(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(value)
    && isCalendarDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}

function normalize(
  raw: unknown, mode: LegMode, from: string, to: string, dateISO: string, responseSource: unknown
): ScheduleOption[] {
  const rows = Array.isArray(raw) ? raw : [];
  const out: ScheduleOption[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const number = r.no ?? r.flightNo;
    const no = typeof number === 'string' ? number.trim() : '';
    const depISO = String(r.depISO || '').trim();
    const arrISO = String(r.arrISO || '').trim();
    if (!no || depISO.slice(0, 10) !== dateISO || !validTimestamp(depISO) || !validTimestamp(arrISO)) continue;
    const durationText = durationTextOf(depISO, arrISO);
    if (!durationText) continue;
    const fromCode = String(r.fromCode || '').trim().toUpperCase();
    const toCode = String(r.toCode || '').trim().toUpperCase();
    if (mode === 'flight' && (!airportsOfCity(from).includes(fromCode) || !airportsOfCity(to).includes(toCode))) continue;
    const source = r.source ?? responseSource;
    if (mode === 'flight' ? source !== 'skiplagged' && source !== 'variflight' : source !== '12306') continue;
    out.push({
      no,
      carrier: String(r.carrier || ''),
      fromCode,
      toCode,
      depISO,
      arrISO,
      source,
      fetchedAt: String(r.fetchedAt || ''),
      verified: r.verified === true,
      priceCNY: typeof r.priceCNY === 'number' ? r.priceCNY : null,
      stops: typeof r.stops === 'number' ? r.stops : 0,
      via: typeof r.via === 'string' ? r.via : '',
      durationText,
    });
  }
  return out;
}

/** 查询真实班次（航班 / 火车）。任何异常都收敛成可展示的结果，不抛给调用方。 */
export async function querySchedule(
  mode: LegMode,
  from: string,
  to: string,
  dateISO: string,
  opts: { maxStops?: number; signal?: AbortSignal } = {}
): Promise<ScheduleResult> {
  if (!from || !to || !isCalendarDate(dateISO)) {
    return EMPTY('bad-request', '缺少出发城市 / 抵达城市 / 日期，无法查询班次');
  }
  if (mode === 'drive' || mode === 'bus') {
    return EMPTY('unsupported-mode', '自驾 / 大巴没有班次表，按你的路线时间安排即可');
  }
  const kind = mode === 'train' ? 'train' : 'flight';
  const qs = new URLSearchParams({ from, to, date: dateISO });
  if (kind === 'flight' && opts.maxStops != null) qs.set('maxStops', String(opts.maxStops));
  attachSharecode(qs);

  const url = `/api/schedule/${kind}?${qs.toString()}`;
  let res: Response;
  try {
    res = await fetch(url, { signal: opts.signal, headers: { Accept: 'application/json' } });
  } catch {
    return EMPTY('offline', '班次服务连不上（可能离线或未部署后端），已按「待选班次」处理');
  }
  if (!res.ok) {
    const message = res.status === 404 || res.status === 405
      ? '当前站点没有班次服务，已按「待选班次」处理'
      : `班次服务暂不可用（HTTP ${res.status}），请稍后重试`;
    return EMPTY('offline', message);
  }
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    return EMPTY('offline', '班次服务返回了非预期内容，已按「待选班次」处理');
  }
  if (json?.ok !== true) return EMPTY(String(json?.reason || 'no-service'), String(json?.message || '没有查到当天可用的班次'));
  const options = normalize(json.options, mode, from, to, dateISO, json.source);
  if (!options.length) return EMPTY('no-service', '没有查到符合本段行程的有效班次');
  return {
    ok: true,
    reason: '',
    message: String(json.message || ''),
    options,
    source: options[0].source,
    fetchedAt: String(json?.fetchedAt || ''),
    cached: !!json?.cached,
  };
}

/** 当前班次服务是否可用（用于入口态提示，不阻塞主流程） */
export async function scheduleServiceAvailable(): Promise<boolean> {
  try {
    const qs = new URLSearchParams();
    attachSharecode(qs);
    const res = await fetch(`/api/health${qs.toString() ? `?${qs.toString()}` : ''}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return false;
    const json = await res.json();
    return !!json?.ok;
  } catch {
    return false;
  }
}
