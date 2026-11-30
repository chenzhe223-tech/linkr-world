// Link-R World × Paper Roadbook 3D — 协议校验与场景饱满度质检
//
// 移植 Paper Roadbook 质检思路：数据校验（validate）+ 构图饱满度检测（fullness）。
// 只报告、不修改；缺省兜底由 roadbookAdapter 负责。

import type {
  RoadbookQualityIssue,
  RoadbookQualityReport,
  RoadbookSceneSchema,
  RoadbookTripSchema,
} from './roadbookTypes';

const NODE_CATEGORIES = new Set(['scenic', 'food', 'stay', 'transit', 'experience']);
const PREFABS = new Set([
  'old-town',
  'volcano',
  'hot-spring',
  'peak',
  'tree-cluster',
  'train',
  'car',
  'pin',
]);
const RELIEFS = new Set(['mountain', 'basin', 'coastal', 'plateau', 'urban']);
const THEMES = new Set(['morandi-paper', 'warm-journal', 'night-starlight']);
const TRANSPORT = new Set(['walk', 'car', 'train', 'flight']);

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isLat = (v: unknown): boolean => finite(v) && (v as number) >= -90 && (v as number) <= 90;
const isLng = (v: unknown): boolean => finite(v) && (v as number) >= -180 && (v as number) <= 180;
const isPoint3 = (v: unknown): boolean =>
  Array.isArray(v) && v.length === 3 && v.every((n) => finite(n));

function collect(report: RoadbookQualityReport, issue: RoadbookQualityIssue): void {
  if (issue.level === 'error') report.errors.push(issue);
  else report.warnings.push(issue);
  report.ok = report.errors.length === 0;
}

export function emptyReport(): RoadbookQualityReport {
  return { ok: true, errors: [], warnings: [] };
}

/** trip.json 字段校验 */
export function validateRoadbookTrip(trip: RoadbookTripSchema): RoadbookQualityReport {
  const report = emptyReport();
  const err = (code: string, message: string, path?: string) =>
    collect(report, { level: 'error', code, message, path });
  const warn = (code: string, message: string, path?: string) =>
    collect(report, { level: 'warn', code, message, path });

  if (trip.version !== '1.0') err('trip.version', `version 必须是 "1.0"，收到 ${String(trip.version)}`, 'version');
  if (!trip.tripId || typeof trip.tripId !== 'string') err('trip.tripId', 'tripId 不能为空', 'tripId');
  if (!trip.title || typeof trip.title !== 'string') err('trip.title', 'title 不能为空', 'title');
  if (!Array.isArray(trip.cities) || trip.cities.length === 0) {
    err('trip.cities', 'cities 至少要有一座城市', 'cities');
  } else {
    trip.cities.forEach((c, i) => {
      if (!c.id) err('city.id', `cities[${i}].id 不能为空`, `cities[${i}].id`);
      if (!c.name) warn('city.name', `cities[${i}].name 为空`, `cities[${i}].name`);
      if (!isLat(c.lat)) err('city.lat', `cities[${i}].lat 越界或非数：${String(c.lat)}`, `cities[${i}].lat`);
      if (!isLng(c.lng)) err('city.lng', `cities[${i}].lng 越界或非数：${String(c.lng)}`, `cities[${i}].lng`);
    });
  }

  const cityIds = new Set((trip.cities ?? []).map((c) => c.id));
  if (!Array.isArray(trip.days) || trip.days.length === 0) {
    err('trip.days', 'days 至少要有一天', 'days');
  } else {
    trip.days.forEach((d, i) => {
      if (d.dayIndex !== i) warn('day.index', `days[${i}].dayIndex=${d.dayIndex} 与下标不一致`, `days[${i}]`);
      if (!cityIds.has(d.cityId)) {
        err('day.cityId', `days[${i}].cityId=${String(d.cityId)} 不在 cities 中`, `days[${i}].cityId`);
      }
      if (!Array.isArray(d.nodes)) {
        err('day.nodes', `days[${i}].nodes 必须是数组`, `days[${i}].nodes`);
        return;
      }
      d.nodes.forEach((n, j) => {
        const p = `days[${i}].nodes[${j}]`;
        if (!n.id) err('node.id', `${p}.id 不能为空`, `${p}.id`);
        if (!NODE_CATEGORIES.has(n.category)) {
          err('node.category', `${p}.category 非法：${String(n.category)}`, `${p}.category`);
        }
        if (!isLat(n.lat)) err('node.lat', `${p}.lat 越界或非数`, `${p}.lat`);
        if (!isLng(n.lng)) err('node.lng', `${p}.lng 越界或非数`, `${p}.lng`);
        if (n.cost !== undefined && (!finite(n.cost) || n.cost < 0)) {
          err('node.cost', `${p}.cost 必须是 ≥0 的数字`, `${p}.cost`);
        }
        (n.media ?? []).forEach((m, k) => {
          if (m.type !== 'image') err('media.type', `${p}.media[${k}].type 仅支持 image`, `${p}.media[${k}]`);
          if (!m.dataUrlOrPath) err('media.src', `${p}.media[${k}].dataUrlOrPath 不能为空`, `${p}.media[${k}]`);
        });
      });
    });
  }

  if (!trip.ledger || trip.ledger.currency !== 'CNY') {
    err('ledger.currency', 'ledger.currency 必须是 CNY', 'ledger.currency');
  } else {
    if (!finite(trip.ledger.totalEstimated) || trip.ledger.totalEstimated < 0) {
      err('ledger.totalEstimated', 'totalEstimated 必须是 ≥0 的数字', 'ledger.totalEstimated');
    }
    if (!finite(trip.ledger.totalConfirmed) || trip.ledger.totalConfirmed < 0) {
      err('ledger.totalConfirmed', 'totalConfirmed 必须是 ≥0 的数字', 'ledger.totalConfirmed');
    }
    if (trip.ledger.totalConfirmed > trip.ledger.totalEstimated + 1e-6) {
      warn('ledger.confirmed-gt-estimated', '已确认总额大于估算总额，口径可疑', 'ledger');
    }
  }

  if (trip.dateRange) {
    if (trip.dateRange.start && trip.dateRange.end && trip.dateRange.start > trip.dateRange.end) {
      err('dateRange', 'dateRange.start 晚于 end', 'dateRange');
    }
  }
  return report;
}

/** scene.json 字段校验（trip 传入时连带校验 linkedNodeId 连通性） */
export function validateRoadbookScene(
  scene: RoadbookSceneSchema,
  trip?: RoadbookTripSchema,
): RoadbookQualityReport {
  const report = emptyReport();
  const err = (code: string, message: string, path?: string) =>
    collect(report, { level: 'error', code, message, path });
  const warn = (code: string, message: string, path?: string) =>
    collect(report, { level: 'warn', code, message, path });

  if (scene.version !== '1.0') err('scene.version', `version 必须是 "1.0"，收到 ${String(scene.version)}`, 'version');
  if (!THEMES.has(scene.theme)) err('scene.theme', `theme 非法：${String(scene.theme)}`, 'theme');
  if (!scene.bounds || !finite(scene.bounds.scale) || scene.bounds.scale <= 0) {
    err('scene.bounds', 'bounds.scale 必须是 >0 的数字', 'bounds.scale');
  } else {
    if (!isLat(scene.bounds.centerLat)) err('scene.bounds', 'bounds.centerLat 越界', 'bounds.centerLat');
    if (!isLng(scene.bounds.centerLng)) err('scene.bounds', 'bounds.centerLng 越界', 'bounds.centerLng');
  }

  const terrain = scene.terrain;
  if (!terrain) {
    err('scene.terrain', 'terrain 缺失', 'terrain');
  } else {
    if (!RELIEFS.has(terrain.baseRelief)) {
      err('terrain.baseRelief', `baseRelief 非法：${String(terrain.baseRelief)}`, 'terrain.baseRelief');
    }
    if (!finite(terrain.elevationSeed)) err('terrain.seed', 'elevationSeed 必须是数字', 'terrain.elevationSeed');
    (terrain.waterBodies ?? []).forEach((w, i) => {
      if (!['river', 'lake', 'sea'].includes(w.type)) {
        err('water.type', `waterBodies[${i}].type 非法：${String(w.type)}`, `terrain.waterBodies[${i}]`);
      }
      if (!Array.isArray(w.points) || w.points.length < 2) {
        err('water.points', `waterBodies[${i}].points 至少 2 个点`, `terrain.waterBodies[${i}]`);
      } else {
        w.points.forEach((pt, j) => {
          if (!Array.isArray(pt) || pt.length !== 2 || !pt.every((n) => finite(n))) {
            err('water.point', `waterBodies[${i}].points[${j}] 必须是 [number, number]`, `terrain.waterBodies[${i}].points[${j}]`);
          }
        });
      }
    });
  }

  const nodeIds = new Set(
    (trip?.days ?? []).flatMap((d) => d.nodes.map((n) => n.id)),
  );
  (scene.props ?? []).forEach((p, i) => {
    const path = `props[${i}]`;
    if (!PREFABS.has(p.prefab)) err('prop.prefab', `${path}.prefab 非法：${String(p.prefab)}`, path);
    if (!isPoint3(p.position)) err('prop.position', `${path}.position 必须是 [x,y,z]`, path);
    if (!finite(p.scale) || p.scale <= 0) err('prop.scale', `${path}.scale 必须是 >0 的数字`, path);
    if (!finite(p.rotationY)) err('prop.rotationY', `${path}.rotationY 必须是数字`, path);
    if (p.linkedNodeId && trip && !nodeIds.has(p.linkedNodeId)) {
      warn('prop.link-missing', `${path}.linkedNodeId=${p.linkedNodeId} 在 trip 中不存在`, path);
    }
  });

  (scene.routes ?? []).forEach((r, i) => {
    const path = `routes[${i}]`;
    if (!finite(r.dayIndex) || r.dayIndex < 0) err('route.dayIndex', `${path}.dayIndex 非法`, path);
    if (typeof r.color !== 'string' || !r.color) warn('route.color', `${path}.color 为空`, path);
    if (!TRANSPORT.has(r.transportMode)) {
      err('route.mode', `${path}.transportMode 非法：${String(r.transportMode)}`, path);
    }
    if (!Array.isArray(r.points) || r.points.length < 2) {
      err('route.points', `${path}.points 至少 2 个点`, path);
    } else {
      r.points.forEach((pt, j) => {
        if (!isPoint3(pt)) err('route.point', `${path}.points[${j}] 必须是 [x,y,z]`, `${path}.points[${j}]`);
      });
    }
  });

  const cam = scene.cameraPresets;
  if (!cam || !cam.overview || !isPoint3(cam.overview.pos) || !isPoint3(cam.overview.target)) {
    err('camera.overview', 'cameraPresets.overview 缺失或非法', 'cameraPresets.overview');
  }
  if (trip) {
    trip.days.forEach((d) => {
      const preset = cam?.dayFocus?.[d.dayIndex];
      if (!preset || !isPoint3(preset.pos) || !isPoint3(preset.target)) {
        warn('camera.dayFocus', `dayFocus 缺第 ${d.dayIndex} 天机位`, `cameraPresets.dayFocus.${d.dayIndex}`);
      }
    });
  }
  return report;
}

/**
 * 场景饱满度检测（构图密度）：
 *   1) 每天至少 1 个节点，否则画面塌一角；
 *   2) 每条日轨迹至少 2 个点，否则画不出路线；
 *   3) 道具总量 ≥ max(3, 城市数×2)，纸雕景观不能太空；
 *   4) 每天都有日焦点机位。
 * 只出 warning 不阻断（空行程的兜底节点由 Adapter 负责补）。
 */
export function checkSceneFullness(
  trip: RoadbookTripSchema,
  scene: RoadbookSceneSchema,
): RoadbookQualityReport {
  const report = emptyReport();
  const warn = (code: string, message: string, path?: string) =>
    collect(report, { level: 'warn', code, message, path });

  trip.days.forEach((d, i) => {
    if (d.nodes.length === 0) warn('fullness.day-empty', `第 ${i + 1} 天没有节点，画面会塌一角`, `days[${i}].nodes`);
    if (d.nodes.length === 1) warn('fullness.day-thin', `第 ${i + 1} 天只有 1 个节点，轨迹画不出来`, `days[${i}].nodes`);
  });

  const routeByDay = new Map(scene.routes.map((r) => [r.dayIndex, r]));
  trip.days.forEach((d, i) => {
    const r = routeByDay.get(d.dayIndex);
    if (!r) warn('fullness.route-missing', `第 ${i + 1} 天没有轨迹`, `routes`);
    else if (r.points.length < 2) warn('fullness.route-thin', `第 ${i + 1} 天轨迹点 < 2`, `routes[${i}]`);
  });

  const minProps = Math.max(3, (trip.cities?.length ?? 1) * 2);
  if ((scene.props?.length ?? 0) < minProps) {
    warn('fullness.props-sparse', `道具只有 ${scene.props?.length ?? 0} 个（建议 ≥ ${minProps}），纸雕景观偏空`, 'props');
  }

  trip.days.forEach((d, i) => {
    if (!scene.cameraPresets?.dayFocus?.[d.dayIndex]) {
      warn('fullness.camera-missing', `第 ${i + 1} 天没有日焦点机位`, `cameraPresets.dayFocus`);
    }
  });

  return report;
}

/** 合并多份报告（字段校验 + 饱满度） */
export function mergeReports(...reports: RoadbookQualityReport[]): RoadbookQualityReport {
  const out = emptyReport();
  for (const r of reports) {
    out.errors.push(...r.errors);
    out.warnings.push(...r.warnings);
  }
  out.ok = out.errors.length === 0;
  return out;
}
