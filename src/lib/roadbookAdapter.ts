// Link-R World × Paper Roadbook 3D — Trip → trip.json + scene.json 适配层
//
// 职责：把工作台内部的 Trip / TripDay / ItineraryItem / Place 无损映射为路书双协议，
// 并附带字段校验与场景饱满度质检报告。纯函数、可单测、不碰 three / DOM。
//
// 映射原则（对齐「不杜撰」口径）：
//   - 坐标全部来自城市库 / 地点库真实经纬度，投影是等距圆柱示意（路书不是导航图）；
//   - 地貌、道具 prefab 由城市关键词 + 地点名称关键词确定性推断，不随机；
//   - elevationSeed 由 trip.id 哈希得到，同行程每次生成的地形完全一致。

import type { ItineraryItem, MemoryEntry, Place, Trip } from './types';
import type {
  RoadbookBundle,
  RoadbookCity,
  RoadbookDay,
  RoadbookMedia,
  RoadbookNode,
  RoadbookNodeCategory,
  RoadbookPrefab,
  RoadbookProp,
  RoadbookRelief,
  RoadbookRoute,
  RoadbookSceneSchema,
  RoadbookTransportMode,
  RoadbookTripSchema,
} from './roadbookTypes';
import { ROADBOOK_THEMES } from './roadbookTypes';
import {
  checkSceneFullness,
  mergeReports,
  validateRoadbookScene,
  validateRoadbookTrip,
} from './roadbookValidator';
import { getCity } from '../data/cities';
import { ALL_CITY_BY_KEY } from '../data/citiesAll';
import { placeView } from '../data/tripData';
import { dayCityId, tripCityIds } from './tripMath';

/* ── 城市坐标解析（精选库 → 全量库）────────────────────────── */

export function citySpotOf(cityId: string): { id: string; name: string; lat: number; lng: number } {
  const curated = getCity(cityId);
  if (curated) return { id: curated.id, name: curated.name, lat: curated.lat, lng: curated.lng };
  const all = ALL_CITY_BY_KEY.get(cityId);
  if (all) return { id: all.key, name: all.name, lat: all.lat, lng: all.lng };
  // 兜底：id 原样返回，坐标给 0（校验器会报 lat/lng 越界警报——0,0 有效但会被 fullness 暴露）
  return { id: cityId, name: cityId, lat: 0, lng: 0 };
}

/* ── 投影：经纬度 → 纸雕世界 XZ（y 为地形高度）──────────────── */

export interface RoadbookProjector {
  /** 经纬度 → [x, z]（y 单独由 terrainHeight 决定） */
  project(lat: number, lng: number): [number, number];
  scale: number;
  centerLat: number;
  centerLng: number;
}

const SCENE_HALF = 50; // 场景半宽（世界单位）

export function makeProjector(
  cities: Array<{ lat: number; lng: number }>,
  clusterIds?: string[],
): RoadbookProjector {
  // 有效点（剔除 (0,0) 兜底残点，一个坏点足以把取景拖爆）
  const valid: Array<{ lat: number; lng: number; cid: string }> = [];
  cities.forEach((c, i) => {
    if (Math.abs(c.lat) > 0.001 || Math.abs(c.lng) > 0.001) {
      valid.push({ lat: c.lat, lng: c.lng, cid: clusterIds?.[i] ?? `p${i}` });
    }
  });
  const use = valid.length > 0 ? valid : [{ lat: 0, lng: 0, cid: 'x' }];
  const cosA = Math.cos(((use.reduce((s2, c) => s2 + c.lat, 0) / use.length) * Math.PI) / 180);

  // ── 第一级：按城市簇质心做全局取景（质心占台座中央 FIT 比例，给簇内散布留边）──
  const acc = new Map<string, { lat: number; lng: number; n: number }>();
  for (const p2 of use) {
    const e = acc.get(p2.cid) ?? { lat: 0, lng: 0, n: 0 };
    e.lat += p2.lat;
    e.lng += p2.lng;
    e.n++;
    acc.set(p2.cid, e);
  }
  const cList = [...acc.entries()].map(([cid, e]) => ({
    cid,
    lat: e.lat / e.n,
    lng: e.lng / e.n,
  }));
  const nC = Math.max(1, cList.length);
  const centerLat = cList.reduce((s2, c) => s2 + c.lat, 0) / nC;
  const centerLng = cList.reduce((s2, c) => s2 + c.lng, 0) / nC;
  let spanDeg = 0;
  for (const c of cList) {
    spanDeg = Math.max(spanDeg, Math.abs(c.lat - centerLat), Math.abs(c.lng - centerLng) * cosA);
  }
  spanDeg = Math.max(spanDeg * 1.12, 0.0025);
  const FIT = 0.68; // 多簇时质心占中央 68%，避免簇内散布出台座
  const globalScale = (SCENE_HALF * FIT) / spanDeg;
  const cWorld = new Map<string, { x: number; z: number; lat: number; lng: number }>();
  for (const c of cList) {
    cWorld.set(c.cid, {
      x: (c.lng - centerLng) * cosA * globalScale,
      z: -(c.lat - centerLat) * globalScale,
      lat: c.lat,
      lng: c.lng,
    });
  }

  // ── 第二级：簇内散布放大（两级取景核心）────────────────────────
  // 单级 bbox 取景在多城时把城市内 POI 压成几单位小团、轨迹被道具埋掉（2026-11-30 实锤）；
  // 这里把最大簇内偏离映射到 LOCAL_HALF，城市间仍按质心定位。
  let interDist = Infinity;
  for (let i = 0; i < cList.length; i++) {
    for (let j = i + 1; j < cList.length; j++) {
      const a = cWorld.get(cList[i].cid)!;
      const b = cWorld.get(cList[j].cid)!;
      interDist = Math.min(interDist, Math.hypot(a.x - b.x, a.z - b.z));
    }
  }
  const LOCAL_HALF = cList.length > 1 && Number.isFinite(interDist)
    ? Math.min(SCENE_HALF * 0.46, interDist * 0.48)
    : SCENE_HALF * 0.84;
  let maxDev = 0;
  for (const p2 of use) {
    const c = cWorld.get(p2.cid)!;
    maxDev = Math.max(maxDev, Math.abs(p2.lat - c.lat), Math.abs(p2.lng - c.lng) * cosA);
  }
  const localScale = maxDev > 1e-9 ? Math.min(LOCAL_HALF / maxDev, globalScale * 60) : globalScale;

  const CLAMP = SCENE_HALF * 0.94;
  return {
    scale: localScale,
    centerLat,
    centerLng,
    project(lat: number, lng: number): [number, number] {
      // 就近簇质心 + 簇内偏移（放大后），再钳回台座
      let best = cWorld.values().next().value as { x: number; z: number; lat: number; lng: number };
      let bestD = Infinity;
      for (const c of cWorld.values()) {
        const d = Math.abs(lat - c.lat) + Math.abs(lng - c.lng) * cosA;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      let x = best.x + (lng - best.lng) * cosA * localScale;
      let z = best.z - (lat - best.lat) * localScale;
      if (!Number.isFinite(x)) x = 0;
      if (!Number.isFinite(z)) z = 0;
      x = Math.max(-CLAMP, Math.min(CLAMP, x));
      z = Math.max(-CLAMP, Math.min(CLAMP, z));
      return [x, z];
    },
  };
}

/* ── 确定性地形起伏（纸雕山体）────────────────────────────── */

function hash2(x: number, z: number, seed: number): number {
  let h = Math.imul(Math.round(x * 100) ^ seed, 374761393) + Math.imul(Math.round(z * 100), 668265263);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/** 值噪波地形高度（0 附近起伏，边缘收敛），同 seed 复现一致 */
export function terrainHeight(x: number, z: number, seed: number, relief: RoadbookRelief): number {
  const amp = relief === 'urban' || relief === 'basin' ? 1.8 : relief === 'coastal' ? 2.8 : 4.4;
  const freq = relief === 'plateau' ? 0.035 : 0.055;
  let h = 0;
  let f = freq;
  let a = amp;
  for (let o = 0; o < 3; o++) {
    const xi = x * f;
    const zi = z * f;
    const x0 = Math.floor(xi);
    const z0 = Math.floor(zi);
    const tx = smooth(xi - x0);
    const tz = smooth(zi - z0);
    const v00 = hash2(x0, z0, seed + o * 7);
    const v10 = hash2(x0 + 1, z0, seed + o * 7);
    const v01 = hash2(x0, z0 + 1, seed + o * 7);
    const v11 = hash2(x0 + 1, z0 + 1, seed + o * 7);
    const v = v00 * (1 - tx) * (1 - tz) + v10 * tx * (1 - tz) + v01 * (1 - tx) * tz + v11 * tx * tz;
    h += (v - 0.5) * 2 * a;
    f *= 2;
    a *= 0.5;
  }
  // 边缘收敛（纸雕台座效果）+ 阶梯量化（层叠卡纸质感）
  // 底部钳制：不允许低于台座顶面（slab 顶 ≈ -2.2），否则纸色台座会从低地透出来「像雪块」
  const r = Math.sqrt(x * x + z * z) / (SCENE_HALF * 1.35);
  const fall = r > 0.82 ? Math.max(0, 1 - (r - 0.82) / 0.35) : 1;
  const q = Math.round((h * fall) / 1.25) * 1.25;
  return Math.max(-1.8, q);
}

/** trip.id → 稳定种子 */
export function seedOfTrip(tripId: string): number {
  let h = 2166136261;
  for (let i = 0; i < tripId.length; i++) {
    h ^= tripId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ── 地貌智能匹配（城市 + 地点关键词，确定性）──────────────── */

export interface LandformHint {
  relief: RoadbookRelief;
  prefabs: RoadbookPrefab[];
  water: Array<{ type: 'river' | 'lake' | 'sea'; points: [number, number][] }>;
}

const CITY_LANDFORM: Record<string, Partial<Omit<LandformHint, 'water'>>> = {
  tengchong: { relief: 'mountain', prefabs: ['volcano', 'hot-spring', 'tree-cluster'] },
  lijiang: { relief: 'plateau', prefabs: ['old-town', 'peak', 'tree-cluster'] },
  dali: { relief: 'plateau', prefabs: ['old-town', 'peak', 'tree-cluster'] },
  kunming: { relief: 'plateau', prefabs: ['tree-cluster', 'pin'] },
  shanghai: { relief: 'urban', prefabs: ['pin'] },
  beijing: { relief: 'urban', prefabs: ['old-town', 'pin'] },
  guangzhou: { relief: 'urban', prefabs: ['pin'] },
  shenzhen: { relief: 'urban', prefabs: ['pin'] },
  chengdu: { relief: 'basin', prefabs: ['old-town', 'pin'] },
  hangzhou: { relief: 'urban', prefabs: ['pin', 'tree-cluster'] },
  suzhou: { relief: 'urban', prefabs: ['old-town', 'pin'] },
  xian: { relief: 'urban', prefabs: ['old-town', 'pin'] },
  sanya: { relief: 'coastal', prefabs: ['tree-cluster', 'pin'] },
  xiamen: { relief: 'coastal', prefabs: ['tree-cluster', 'pin'] },
  haikou: { relief: 'coastal', prefabs: ['tree-cluster', 'pin'] },
  qingdao: { relief: 'coastal', prefabs: ['pin'] },
  dalian: { relief: 'coastal', prefabs: ['pin'] },
  puer: { relief: 'plateau', prefabs: ['tree-cluster', 'pin'] },
  xishuangbanna: { relief: 'plateau', prefabs: ['tree-cluster', 'pin'] },
  quanzhou: { relief: 'coastal', prefabs: ['old-town', 'pin'] },
  wuxi: { relief: 'basin', prefabs: ['pin'] },
};

const COASTAL_CITY_RE = /三亚|厦门|海口|青岛|大连|珠海|汕头|北海|威海|舟山|连云港|日照|泉州|惠州|深圳|香港|澳门|台北|高雄/i;
const MOUNTAIN_RE = /山|峰|雪山|观景台|峡谷|崖|岭/;
const LAKE_RE = /湖|池|潭|海子/;
const SEA_RE = /海|岛|沙滩|海湾|海岸/;

/** 地点 → 纸雕 prefab */
export function prefabOfPlace(name: string, kind: string): RoadbookPrefab {
  const s = `${name} ${kind}`;
  if (/火山/.test(s)) return 'volcano';
  if (/温泉|热海|热泉/.test(s)) return 'hot-spring';
  if (/火车|高铁|铁路|车站|站台/.test(s)) return 'train';
  if (/机场|汽车|自驾|客运|码头/.test(s)) return 'car';
  if (/古城|古镇|老街|老城|古村|土楼/.test(s)) return 'old-town';
  if (/公园|森林|植物|银杏|茶园|梯田|牧场/.test(s)) return 'tree-cluster';
  if (/山|峰|雪山|观景台|峡谷|崖|岭/.test(s)) return 'peak';
  return 'pin';
}

/** 行程块 → 协议节点类别（住宿优先于餐饮：「酒店」不能被「酒」截走） */
export function categoryOfItem(item: ItineraryItem, place?: Place): RoadbookNodeCategory {
  const s = `${place?.name ?? ''} ${place?.kind ?? ''} ${item.costCategory}`;
  if (item.costCategory === 'food') return 'food';
  if (/住宿|酒店|民宿|客栈|青旅/.test(s)) return 'stay';
  if (item.costCategory === 'transit' || /交通|机场|车站|码头/.test(s)) return 'transit';
  if (/餐|食|小吃|菜|咖啡|茶|甜品|酒|面|锅/.test(s)) return 'food';
  if (/体验|活动|演出|手作|市集|旅拍|温泉|露营/.test(s)) return 'experience';
  return 'scenic';
}

const WALK_RE = /步行|徒步|散步/;
const TRAIN_RE = /火车|高铁|动车|地铁|列车/;
const FLIGHT_RE = /飞机|航班|航空/;
const CAR_RE = /自驾|出租|打车|公交|巴士|大巴|包车|车/;

export function transportModeOf(modes: string[]): RoadbookTransportMode {
  const s = modes.join(' ');
  if (FLIGHT_RE.test(s)) return 'flight';
  if (TRAIN_RE.test(s)) return 'train';
  if (CAR_RE.test(s)) return 'car';
  if (WALK_RE.test(s) || s.trim() === '') return 'walk';
  return 'car';
}

function reliefOf(cityIds: string[], places: Place[]): RoadbookRelief {
  for (const id of cityIds) {
    const hit = CITY_LANDFORM[id];
    if (hit?.relief) return hit.relief;
  }
  const names = places.map((p) => `${p.name}${p.kind}`).join(' ');
  if (SEA_RE.test(names) || cityIds.some((id) => COASTAL_CITY_RE.test(citySpotOf(id).name))) return 'coastal';
  if (MOUNTAIN_RE.test(names)) return 'mountain';
  if (LAKE_RE.test(names)) return 'basin';
  return 'urban';
}

function waterOf(
  relief: RoadbookRelief,
  cities: RoadbookCity[],
  proj: RoadbookProjector,
): LandformHint['water'] {
  const out: LandformHint['water'] = [];
  const mk = (type: 'river' | 'lake' | 'sea', cx: number, cz: number, rx: number, rz: number): [number, number][] => {
    const pts: [number, number][] = [];
    const n = type === 'river' ? 10 : 14;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * Math.PI * 2;
      pts.push([cx + Math.cos(t) * rx, cz + Math.sin(t) * rz]);
    }
    return pts;
  };
  const c = cities[0];
  if (!c) return out;
  const [x, z] = proj.project(c.lat, c.lng);
  if (relief === 'coastal') {
    out.push({ type: 'sea', points: mk('sea', x + 26, z + 10, 30, 15) });
  } else if (relief === 'basin' || cities.some((ci) => /大理|杭州|昆明/.test(ci.name))) {
    out.push({ type: 'lake', points: mk('lake', x - 16, z + 8, 7, 4.5) });
  }
  // mountain 不画水面：平面水体在起伏地形上会悬浮穿帮，水感由 hot-spring 纸雕组件承担
  return out;
}

/* ── 主转换 ────────────────────────────────────────────────── */

export interface RoadbookOptions {
  shareCode?: string;
  /** 记忆相册：placeId → 照片（已脱敏） */
  mediaByNodeId?: Record<string, RoadbookMedia[]>;
  /** 旅行记忆文字回流（并入节点 note） */
  memories?: MemoryEntry[];
  /** 主题（默认 morandi-paper） */
  theme?: RoadbookSceneSchema['theme'];
}

function hashNodeId(dayIndex: number, item: ItineraryItem): string {
  return `n${dayIndex}-${item.id}`;
}

export function tripToRoadbook(trip: Trip, opts: RoadbookOptions = {}): RoadbookBundle {
  const memoryByPlace = new Map<string, string[]>();
  for (const m of opts.memories ?? []) {
    const arr = memoryByPlace.get(m.placeId) ?? [];
    arr.push(`${m.title}：${m.body}`);
    memoryByPlace.set(m.placeId, arr);
  }

  const placesUsed: Place[] = [];
  const kindByNodeId = new Map<string, string>();
  const days: RoadbookDay[] = trip.days.map((d, i) => {
    const cityId = dayCityId(trip, i) ?? tripCityIds(trip)[0] ?? 'unknown';
    const dayItems = trip.items.filter((it) => it.dayIndex === i);
    const nodes: RoadbookNode[] = dayItems.map((it) => {
      const place = placeView(it.placeId);
      if (place) {
        placesUsed.push(place);
        kindByNodeId.set(hashNodeId(i, it), place.kind);
      }
      const spot = place ? { lat: place.lat, lng: place.lng } : citySpotOf(cityId);
      const notes = [it.note, ...(memoryByPlace.get(it.placeId) ?? [])].filter(Boolean).join(' · ');
      return {
        id: hashNodeId(i, it),
        name: place?.name ?? it.placeId,
        category: categoryOfItem(it, place),
        lat: spot.lat,
        lng: spot.lng,
        timeSlot: it.time || it.slot,
        note: notes || undefined,
        cost: it.cost,
        isConfirmed: place ? place.status === 'stable' : false,
        media: opts.mediaByNodeId?.[hashNodeId(i, it)],
      };
    });
    return {
      dayIndex: i,
      cityId,
      summary: d.theme || d.pace || `第 ${i + 1} 天`,
      nodes,
    };
  });

  // 空节点兜底：整天没块时补一个城市探索节点，保证画面不塌
  for (const d of days) {
    if (d.nodes.length === 0) {
      const spot = citySpotOf(d.cityId);
      d.nodes.push({
        id: `n${d.dayIndex}-fallback`,
        name: `${spot.name} · 自由探索`,
        category: 'experience',
        lat: spot.lat,
        lng: spot.lng,
        note: '当天暂无排行程块，到店后随走随加',
        isConfirmed: false,
      });
    }
  }

  const cityList: RoadbookCity[] = [];
  const seenCity = new Set<string>();
  for (const d of days) {
    if (seenCity.has(d.cityId)) continue;
    seenCity.add(d.cityId);
    const s = citySpotOf(d.cityId);
    cityList.push({ id: s.id, name: s.name, lat: s.lat, lng: s.lng });
  }

  // 投影按「真实节点坐标 + 城市点」做两级取景（城市簇定位 + 簇内散布放大），
  // 不是只喂城市中心——单城时城市中心跨度退化会让节点/轨迹飞出底座
  const fitPts: Array<{ lat: number; lng: number }> = [];
  const fitCids: string[] = [];
  for (const d of days) {
    for (const n of d.nodes) {
      fitPts.push({ lat: n.lat, lng: n.lng });
      fitCids.push(d.cityId);
    }
  }
  for (const c of cityList) {
    fitPts.push({ lat: c.lat, lng: c.lng });
    fitCids.push(c.id);
  }
  const proj = makeProjector(fitPts, fitCids);
  // 净化 (0,0) 兜底残点：无 place 的未知城市节点拉回取景中心，避免拖出横穿场景的长线
  for (const d of days) {
    for (const n of d.nodes) {
      if (Math.abs(n.lat) < 0.001 && Math.abs(n.lng) < 0.001) {
        n.lat = proj.centerLat;
        n.lng = proj.centerLng;
      }
    }
  }

  const totalAll = days.flatMap((d) => d.nodes).reduce((s, n) => s + (n.cost ?? 0), 0);
  const totalConfirmed = days
    .flatMap((d) => d.nodes)
    .filter((n) => n.isConfirmed)
    .reduce((s, n) => s + (n.cost ?? 0), 0);

  const rbTrip: RoadbookTripSchema = {
    version: '1.0',
    tripId: trip.id,
    shareCode: opts.shareCode,
    title: trip.title,
    dateRange: trip.startDate && trip.endDate ? { start: trip.startDate, end: trip.endDate } : undefined,
    cities: cityList,
    days,
    ledger: {
      currency: 'CNY',
      totalEstimated: Math.round(totalAll),
      totalConfirmed: Math.round(totalConfirmed),
    },
  };

  /* ── scene.json ── */
  const relief = reliefOf([...seenCity], placesUsed);
  const seed = seedOfTrip(trip.id);
  const theme = opts.theme ?? 'morandi-paper';
  const palette = ROADBOOK_THEMES[theme];

  const props: RoadbookProp[] = [];
  for (const d of days) {
    for (const n of d.nodes) {
      const [x, z] = proj.project(n.lat, n.lng);
      const y = terrainHeight(x, z, seed, relief);
      props.push({
        id: `p-${n.id}`,
        prefab: prefabOfPlace(n.name, kindByNodeId.get(n.id) ?? n.category),
        position: [Number(x.toFixed(2)), Number(y.toFixed(2)), Number(z.toFixed(2))],
        scale: 1.25,
        rotationY: Number(((seed % 360) * (Math.PI / 180)).toFixed(3)),
        linkedNodeId: n.id,
      });
    }
  }
  // 城市地标 pin（每城一个，托起城市名）
  for (const c of cityList) {
    const [x, z] = proj.project(c.lat, c.lng);
    const y = terrainHeight(x, z, seed, relief);
    props.push({
      id: `p-city-${c.id}`,
      prefab: 'pin',
      position: [Number(x.toFixed(2)), Number(y.toFixed(2)), Number(z.toFixed(2))],
      scale: 1.4,
      rotationY: 0,
    });
  }
  // 道具密度兜底：不足 minProps 时在城市周边补树丛
  const minProps = Math.max(3, cityList.length * 2);
  let guard = 0;
  while (props.length < minProps && guard < 12) {
    const c = cityList[guard % Math.max(1, cityList.length)];
    if (!c) break;
    const [x0, z0] = proj.project(c.lat, c.lng);
    const ang = (guard / 12) * Math.PI * 2;
    const x = x0 + Math.cos(ang) * 9;
    const z = z0 + Math.sin(ang) * 9;
    props.push({
      id: `p-fallback-${guard}`,
      prefab: 'tree-cluster',
      position: [
        Number(x.toFixed(2)),
        Number(terrainHeight(x, z, seed, relief).toFixed(2)),
        Number(z.toFixed(2)),
      ],
      scale: 1.2,
      rotationY: ang,
    });
    guard++;
  }

  const routes: RoadbookRoute[] = days.map((d, i) => {
    const pts: [number, number, number][] = d.nodes.map((n) => {
      const [x, z] = proj.project(n.lat, n.lng);
      return [Number(x.toFixed(2)), Number((terrainHeight(x, z, seed, relief) + 2.6).toFixed(2)), Number(z.toFixed(2))];
    });
    return {
      dayIndex: d.dayIndex,
      color: palette.routeColors[i % palette.routeColors.length],
      points: pts.length === 1 ? [pts[0], [pts[0][0] + 2.5, pts[0][1], pts[0][2] + 2.5]] : pts,
      transportMode: transportModeOf(
        trip.items.filter((it) => it.dayIndex === d.dayIndex).map((it) => it.transit.mode),
      ),
    };
  });

  const dayFocus: RoadbookSceneSchema['cameraPresets']['dayFocus'] = {};
  for (const r of routes) {
    const cx = r.points.reduce((s, p) => s + p[0], 0) / r.points.length;
    const cz = r.points.reduce((s, p) => s + p[2], 0) / r.points.length;
    dayFocus[r.dayIndex] = {
      pos: [Number((cx + 28).toFixed(1)), 46, Number((cz + 32).toFixed(1))],
      target: [Number(cx.toFixed(1)), 0, Number(cz.toFixed(1))],
    };
  }

  const scene: RoadbookSceneSchema = {
    version: '1.0',
    theme,
    bounds: {
      centerLat: Number(proj.centerLat.toFixed(6)),
      centerLng: Number(proj.centerLng.toFixed(6)),
      scale: Number(proj.scale.toFixed(4)),
    },
    terrain: {
      baseRelief: relief,
      elevationSeed: seed,
      waterBodies: waterOf(relief, cityList, proj),
    },
    props,
    routes,
    cameraPresets: {
      overview: { pos: [0, 112, 96], target: [0, 0, 0] },
      dayFocus,
    },
  };

  const report = mergeReports(
    validateRoadbookTrip(rbTrip),
    validateRoadbookScene(scene, rbTrip),
    checkSceneFullness(rbTrip, scene),
  );

  return { trip: rbTrip, scene, report };
}

/** 导出路书数据包（trip + scene + report 一体） */
export function roadbookBundleJson(bundle: RoadbookBundle): string {
  return JSON.stringify(
    {
      version: '1.0',
      generator: 'linkr-world/roadbookAdapter',
      trip: bundle.trip,
      scene: bundle.scene,
      report: bundle.report,
    },
    null,
    2,
  );
}
