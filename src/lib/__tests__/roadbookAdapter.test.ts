// roadbookAdapter 单测 —— Trip → trip.json / scene.json 无损映射
// 覆盖：多城连线、单城行程、空节点兜底、地貌推断、预算映射、投影与种子稳定性。

import { describe, expect, it } from 'vitest';
import {
  categoryOfItem,
  makeProjector,
  prefabOfPlace,
  roadbookBundleJson,
  seedOfTrip,
  terrainHeight,
  transportModeOf,
  tripToRoadbook,
} from '../roadbookAdapter';
import { fixtureTrip as createTrip } from '../../lib/testPlan';
import type { ItineraryItem, Trip } from '../types';
import type { RoadbookNodeCategory, RoadbookPrefab, RoadbookTransportMode } from '../roadbookTypes';

function manualTrip(over: Partial<Trip> = {}): Trip {
  const item = (id: string, dayIndex: number, placeId: string, cost = 100): ItineraryItem => ({
    id,
    dayIndex,
    slot: 'morning',
    time: '09:00–11:00',
    placeId,
    note: '慢慢走',
    transit: { mode: '步行', minutes: 10 },
    cost,
    costCategory: 'ticket',
  });
  return {
    id: 'trip-test-001',
    title: '测试行程',
    titleEn: 'Test Trip',
    destination: '大理',
    origin: '成都',
    startDate: '2026-11-25',
    endDate: '2026-11-27',
    days: [
      { index: 0, date: '11 月 25 日 周三', dateISO: '2026-11-25', theme: '古城慢走', themeEn: 'Old Town', pace: '轻松' },
      { index: 1, date: '11 月 26 日 周四', dateISO: '2026-11-26', theme: '环湖', themeEn: 'Lake', pace: '适中' },
      { index: 2, date: '11 月 27 日 周五', dateISO: '2026-11-27', theme: '返程', themeEn: 'Back', pace: '轻松' },
    ],
    items: [item('it1', 0, 'fake-a'), item('it2', 0, 'fake-b', 200), item('it3', 1, 'fake-c', 50)],
    preference: '慢慢走',
    companions: '朋友',
    travelers: 2,
    currency: 'CNY',
    ...over,
  };
}

describe('tripToRoadbook · 结构映射', () => {
  it('单城行程产出完整 trip.json 结构', () => {
    const { trip, report } = tripToRoadbook(manualTrip());
    expect(trip.version).toBe('1.0');
    expect(trip.tripId).toBe('trip-test-001');
    expect(trip.title).toBe('测试行程');
    expect(trip.cities.length).toBeGreaterThanOrEqual(1);
    expect(trip.days.length).toBe(3);
    expect(trip.days[0].nodes.length).toBe(2);
    expect(trip.ledger.currency).toBe('CNY');
    expect(report.errors).toEqual([]);
  });

  it('多城连线（dali → c530100）cities 不重复且每天 cityId 正确', () => {
    const trip = createTrip('dali', {
      days: 4,
      route: ['dali', 'c530100'],
      origin: '成都',
      startDate: '2026-11-25',
    });
    const { trip: rb } = tripToRoadbook(trip);
    const ids = rb.cities.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('dali');
    expect(ids).toContain('c530100');
    for (const d of rb.days) {
      expect(ids).toContain(d.cityId);
    }
  });

  it('dateRange 从 startDate/endDate 映射', () => {
    const { trip } = tripToRoadbook(manualTrip());
    expect(trip.dateRange).toEqual({ start: '2026-11-25', end: '2026-11-27' });
  });

  it('shareCode 透传（缺省为 undefined）', () => {
    const a = tripToRoadbook(manualTrip());
    expect(a.trip.shareCode).toBeUndefined();
    const b = tripToRoadbook(manualTrip(), { shareCode: 'DBSVLUQQGB' });
    expect(b.trip.shareCode).toBe('DBSVLUQQGB');
  });

  it('节点坐标都在合法经纬度范围', () => {
    const { trip: rb } = tripToRoadbook(createTrip('shanghai', { days: 3 }));
    for (const d of rb.days) {
      for (const n of d.nodes) {
        expect(n.lat).toBeGreaterThanOrEqual(-90);
        expect(n.lat).toBeLessThanOrEqual(90);
        expect(n.lng).toBeGreaterThanOrEqual(-180);
        expect(n.lng).toBeLessThanOrEqual(180);
      }
    }
  });
});

describe('tripToRoadbook · 空节点兜底与预算', () => {
  it('整天没有行程块时补「自由探索」兜底节点，画面不塌', () => {
    const { trip: rb } = tripToRoadbook(manualTrip({ items: [] }));
    for (const d of rb.days) {
      expect(d.nodes.length).toBeGreaterThanOrEqual(1);
      expect(d.nodes[0].name).toContain('自由探索');
    }
  });

  it('ledger 口径：已确认 ≤ 估算，且为非负整数', () => {
    const { trip: rb } = tripToRoadbook(manualTrip());
    expect(rb.ledger.totalConfirmed).toBeLessThanOrEqual(rb.ledger.totalEstimated);
    expect(rb.ledger.totalEstimated).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(rb.ledger.totalEstimated)).toBe(true);
    // 350 = 100 + 200 + 50
    expect(rb.ledger.totalEstimated).toBe(350);
  });

  it('mediaByNodeId 与 memories 回流到节点', () => {
    const { trip: rb } = tripToRoadbook(manualTrip(), {
      mediaByNodeId: { 'n0-it1': [{ id: 'm1', type: 'image', dataUrlOrPath: 'data:image/webp;base64,x', caption: '热海' }] },
      memories: [{ id: 'me1', dateLabel: '11.25', placeId: 'fake-a', title: '泡汤', body: '热海太舒服', tag: 'remember', createdAt: 1 }],
    });
    const node = rb.days[0].nodes[0];
    expect(node.media?.length).toBe(1);
    expect(node.note).toContain('热海太舒服');
  });
});

describe('地貌与 prefab 推断', () => {
  it('prefabOfPlace 关键词表驱动且确定性', () => {
    const cases: Array<[string, string, RoadbookPrefab]> = [
      ['腾冲热海', '自然', 'hot-spring'],
      ['火山地热', '自然', 'volcano'],
      ['丽江古城', '街区', 'old-town'],
      ['苍山', '山', 'peak'],
      ['银杏村', '公园', 'tree-cluster'],
      ['高铁站', '交通', 'train'],
      ['机场', '交通', 'car'],
      ['某某书店', '书店', 'pin'],
    ];
    for (const [name, kind, want] of cases) {
      expect(prefabOfPlace(name, kind)).toBe(want);
    }
  });

  it('腾冲行程 → mountain 地貌，道具含温泉/火山类纸雕', () => {
    const trip = createTrip('tengchong', { days: 3 });
    const { scene } = tripToRoadbook(trip);
    expect(scene.terrain.baseRelief).toBe('mountain');
    const prefabs = new Set(scene.props.map((p) => p.prefab));
    expect(prefabs.has('hot-spring') || prefabs.has('volcano')).toBe(true);
  });

  it('丽江/大理 → plateau，带 old-town / peak 组件', () => {
    const trip = createTrip('lijiang', { days: 3 });
    const { scene } = tripToRoadbook(trip);
    expect(scene.terrain.baseRelief).toBe('plateau');
    const prefabs = new Set(scene.props.map((p) => p.prefab));
    expect(prefabs.has('old-town') || prefabs.has('peak')).toBe(true);
  });

  it('上海 → urban 地貌', () => {
    const trip = createTrip('shanghai', { days: 2 });
    const { scene } = tripToRoadbook(trip);
    expect(scene.terrain.baseRelief).toBe('urban');
  });
});

describe('scene.json 场景结构', () => {
  it('每天一条轨迹，点数 ≥ 2，颜色取自主题主色板', () => {
    const trip = createTrip('dali', { days: 3 });
    const { scene } = tripToRoadbook(trip);
    expect(scene.routes.length).toBe(trip.days.length);
    for (const r of scene.routes) {
      expect(r.points.length).toBeGreaterThanOrEqual(2);
      expect(r.color).toMatch(/^#/);
    }
  });

  it('cameraPresets：overview + 每天都有 dayFocus 机位', () => {
    const trip = createTrip('shanghai', { days: 3 });
    const { scene } = tripToRoadbook(trip);
    expect(scene.cameraPresets.overview.pos.length).toBe(3);
    for (let i = 0; i < trip.days.length; i++) {
      expect(scene.cameraPresets.dayFocus[i]).toBeTruthy();
    }
  });

  it('props 都有 linkedNodeId（城市 pin 除外）且 position 为三元组', () => {
    const trip = createTrip('dali', { days: 3 });
    const { scene, trip: rb } = tripToRoadbook(trip);
    const nodeIds = new Set(rb.days.flatMap((d) => d.nodes.map((n) => n.id)));
    for (const p of scene.props) {
      expect(p.position.length).toBe(3);
      if (p.linkedNodeId) expect(nodeIds.has(p.linkedNodeId)).toBe(true);
    }
    expect(scene.props.some((p) => p.id.startsWith('p-city-'))).toBe(true);
  });

  it('同行程两次生成的 scene 完全一致（种子确定性）', () => {
    const trip = createTrip('lijiang', { days: 4 });
    const a = tripToRoadbook(trip);
    const b = tripToRoadbook(trip);
    expect(a.scene.terrain.elevationSeed).toBe(b.scene.terrain.elevationSeed);
    expect(JSON.stringify(a.scene)).toBe(JSON.stringify(b.scene));
  });
});

describe('投影 / 地形 / 类别工具', () => {
  it('投影：北边城市 z 更小（屏幕上方），且可复现', () => {
    const proj = makeProjector([
      { lat: 25.6, lng: 100.2 }, // 大理
      { lat: 26.9, lng: 100.2 }, // 丽江（北）
    ]);
    const dali = proj.project(25.6, 100.2);
    const lijiang = proj.project(26.9, 100.2);
    expect(lijiang[1]).toBeLessThan(dali[1]);
    expect(proj.project(25.6, 100.2)).toEqual(dali);
  });

  it('terrainHeight：同 seed 复现一致、不同 seed 有差异（多点采样）', () => {
    const pts: Array<[number, number]> = [[3, -4], [7, 2], [-6, 5], [0, 0], [12, -9]];
    const a = pts.map(([x, z]) => terrainHeight(x, z, 42, 'mountain'));
    expect(pts.map(([x, z]) => terrainHeight(x, z, 42, 'mountain'))).toEqual(a);
    const b = pts.map(([x, z]) => terrainHeight(x, z, 43, 'mountain'));
    expect(b).not.toEqual(a);
  });

  it('seedOfTrip 稳定且不同 id 不同种子', () => {
    expect(seedOfTrip('abc')).toBe(seedOfTrip('abc'));
    expect(seedOfTrip('abc')).not.toBe(seedOfTrip('abd'));
  });

  it('categoryOfItem：餐饮/住宿/交通/体验/景点各归其位', () => {
    const base = manualTrip().items[0];
    const mk = (over: Partial<ItineraryItem>) => ({ ...base, ...over });
    expect(categoryOfItem(mk({ costCategory: 'food' }), undefined)).toBe('food');
    expect(categoryOfItem(mk({ costCategory: 'other' }), undefined)).toBe('scenic');
    expect(
      categoryOfItem(mk({ costCategory: 'other' }), {
        id: 'x', cityId: 'dali', name: '既下山酒店', nameEn: '', district: '', lat: 0, lng: 0,
        status: 'stable', kind: 'stay', ticket: 0, hours: '', tip: '', source: '',
      }),
    ).toBe('stay');
    expect(
      categoryOfItem(mk({ costCategory: 'transit' }), undefined),
    ).toBe('transit');
  });

  it('transportModeOf：飞机 > 火车 > 车 > 步行', () => {
    const cases: Array<[string[], RoadbookTransportMode]> = [
      [['飞机'], 'flight'],
      [['高铁'], 'train'],
      [['自驾'], 'car'],
      [['步行'], 'walk'],
      [[], 'walk'],
      [['步行', '飞机'], 'flight'],
    ];
    for (const [modes, want] of cases) expect(transportModeOf(modes)).toBe(want);
  });

  it('roadbookBundleJson 可解析且含 trip+scene+report', () => {
    const bundle = tripToRoadbook(manualTrip());
    const parsed = JSON.parse(roadbookBundleJson(bundle));
    expect(parsed.trip.tripId).toBe('trip-test-001');
    expect(parsed.scene.version).toBe('1.0');
    expect(parsed.report).toHaveProperty('ok');
  });

  it('manualTrip 节点类别默认 scenic，isConfirmed 按地点状态', () => {
    const { trip: rb } = tripToRoadbook(manualTrip());
    for (const n of rb.days[0].nodes) {
      expect(n.category).toBe('scenic' as RoadbookNodeCategory);
      expect(typeof n.isConfirmed).toBe('boolean');
    }
  });
});
