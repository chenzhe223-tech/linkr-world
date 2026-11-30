// roadbookValidator 单测 —— 字段校验 + 场景饱满度 + 报告合并

import { describe, expect, it } from 'vitest';
import {
  checkSceneFullness,
  mergeReports,
  validateRoadbookScene,
  validateRoadbookTrip,
} from '../roadbookValidator';
import { tripToRoadbook } from '../roadbookAdapter';
import { fixtureTrip as createTrip } from '../../lib/testPlan';
import type { RoadbookSceneSchema, RoadbookTripSchema } from '../roadbookTypes';

function goodBundle(): { trip: RoadbookTripSchema; scene: RoadbookSceneSchema } {
  const { trip, scene } = tripToRoadbook(createTrip('dali', { days: 3 }));
  return { trip, scene };
}

describe('validateRoadbookTrip', () => {
  it('合法 trip 无 error', () => {
    const { trip } = goodBundle();
    const r = validateRoadbookTrip(trip);
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it('抓非法纬度 / 非法类别 / 悬空 cityId', () => {
    const { trip } = goodBundle();
    const broken: RoadbookTripSchema = JSON.parse(JSON.stringify(trip));
    broken.days[0].nodes[0].lat = 999;
    broken.days[0].nodes[0].category = 'restaurant' as never;
    broken.days[0].cityId = 'no-such-city';
    const r = validateRoadbookTrip(broken);
    expect(r.ok).toBe(false);
    const codes = r.errors.map((e) => e.code);
    expect(codes).toContain('node.lat');
    expect(codes).toContain('node.category');
    expect(codes).toContain('day.cityId');
  });

  it('空 cities / 空 days 直接判错', () => {
    const { trip } = goodBundle();
    const broken: RoadbookTripSchema = JSON.parse(JSON.stringify(trip));
    broken.cities = [];
    broken.days = [];
    const r = validateRoadbookTrip(broken);
    expect(r.errors.map((e) => e.code)).toContain('trip.cities');
    expect(r.errors.map((e) => e.code)).toContain('trip.days');
  });

  it('已确认总额大于估算总额 → warning 不阻断', () => {
    const { trip } = goodBundle();
    const odd: RoadbookTripSchema = JSON.parse(JSON.stringify(trip));
    odd.ledger = { currency: 'CNY', totalEstimated: 10, totalConfirmed: 100 };
    const r = validateRoadbookTrip(odd);
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.code)).toContain('ledger.confirmed-gt-estimated');
  });
});

describe('validateRoadbookScene', () => {
  it('合法 scene 无 error', () => {
    const { trip, scene } = goodBundle();
    const r = validateRoadbookScene(scene, trip);
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it('抓非法 prefab / 非法地貌 / 轨迹点不足', () => {
    const { trip, scene } = goodBundle();
    const broken: RoadbookSceneSchema = JSON.parse(JSON.stringify(scene));
    (broken.props[0] as { prefab: string }).prefab = 'castle';
    broken.terrain.baseRelief = 'desert' as never;
    broken.routes[0].points = [[0, 0, 0]];
    const r = validateRoadbookScene(broken, trip);
    const codes = r.errors.map((e) => e.code);
    expect(codes).toContain('prop.prefab');
    expect(codes).toContain('terrain.baseRelief');
    expect(codes).toContain('route.points');
  });

  it('悬空 linkedNodeId 只给 warning（不阻断渲染）', () => {
    const { trip, scene } = goodBundle();
    const broken: RoadbookSceneSchema = JSON.parse(JSON.stringify(scene));
    const withLink = broken.props.find((p) => p.linkedNodeId);
    withLink!.linkedNodeId = 'ghost-node';
    const r = validateRoadbookScene(broken, trip);
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.code)).toContain('prop.link-missing');
  });
});

describe('checkSceneFullness（饱满度）', () => {
  it('饱满场景零 warning', () => {
    const { trip, scene } = goodBundle();
    const r = checkSceneFullness(trip, scene);
    expect(r.warnings).toEqual([]);
  });

  it('空天 / 稀疏道具 / 缺机位都会被点名', () => {
    const { trip, scene } = goodBundle();
    const t: RoadbookTripSchema = JSON.parse(JSON.stringify(trip));
    const s: RoadbookSceneSchema = JSON.parse(JSON.stringify(scene));
    t.days[0].nodes = [];
    s.props = s.props.slice(0, 1);
    delete s.cameraPresets.dayFocus['1'];
    const r = checkSceneFullness(t, s);
    const codes = r.warnings.map((w) => w.code);
    expect(codes).toContain('fullness.day-empty');
    expect(codes).toContain('fullness.props-sparse');
    expect(codes).toContain('fullness.camera-missing');
    expect(r.ok).toBe(true); // 饱满度只警告不判错
  });

  it('mergeReports 汇总 error/warning 并以 error 定 ok', () => {
    const { trip, scene } = goodBundle();
    const bad: RoadbookTripSchema = JSON.parse(JSON.stringify(trip));
    bad.tripId = '';
    const merged = mergeReports(validateRoadbookTrip(bad), validateRoadbookScene(scene, bad), checkSceneFullness(trip, scene));
    expect(merged.ok).toBe(false);
    expect(merged.errors.length).toBeGreaterThan(0);
  });
});
