// Link-R World — AI 全量建议成稿测试（2026-11-30 新架构）
//
// 逐日行程与行程图的生成 = AI 建议「分析 → 组织 → 成稿」，规则生成器已取消。
// 这里验证成稿引擎的装配契约：
//  · 1:1 装配：AI 的每一天、每一块不删不改（AI 是唯一内容源）；
//  · 同一天按时间升序组织（乱序输入也排对）；
//  · 费用 / 交通文案解析成数字（区间取中位、免费 = 0、解析不出不编造）；
//  · 点位优先匹配地点库真实地点；匹配不上登记「AI 待核验点位」（无坐标、状态 check、来源如实）；
//  · 餐饮 / 酒馆角标按标题嗅探（咖啡 / 茶 / 甜品 / 酒吧）；
//  · 到离预计时间与返程方案进入旅程闭环（journey）。
import { describe, expect, it } from 'vitest';
import {
  aiPlanToTrip,
  emptyTrip,
  parseClockMin,
  parseCostYuan,
  parseTransit,
  placeView,
} from './tripData';
import {
  fixtureBlock,
  fixtureTrip,
  makePlanFromDays,
} from '../lib/testPlan';
import type { AiPlanBlock } from '../lib/aiPlan';

describe('成稿 · 1:1 装配（AI 是唯一内容源）', () => {
  it('AI 建议的每一块都装进行程，不删不改', () => {
    const blocks: AiPlanBlock[] = [
      fixtureBlock('morning', '09:00–11:00', 'attraction', '大理古城', '免费'),
      fixtureBlock('afternoon', '12:30–13:30', 'food', '再回首鸡肉米线（人民路一店）', '¥15–30'),
      fixtureBlock('afternoon', '15:00–16:00', 'food', '大青树咖啡（大理古城店）', '¥35'),
      fixtureBlock('evening', '19:00–21:00', 'culture', '白族三道茶体验', '¥80–120'),
    ];
    const plan = makePlanFromDays([{ city: '大理', blocks }]);
    const trip = aiPlanToTrip(plan, { startDate: '2026-12-11', route: ['dali'] });
    expect(trip.items).toHaveLength(4);
    expect(trip.days).toHaveLength(1);
    // 标题 / 提示原文照搬
    const names = trip.items.map((i) => placeView(i.placeId)?.name ?? '');
    expect(names).toContain('大理古城');
    expect(names).toContain('白族三道茶体验');
  });

  it('同一天按时间升序组织（AI 输出乱序也排对）', () => {
    const plan = makePlanFromDays([
      {
        city: '大理',
        blocks: [
          fixtureBlock('evening', '19:00–21:00', 'attraction', '夜景台'),
          fixtureBlock('morning', '09:00–11:00', 'attraction', '早场'),
          fixtureBlock('afternoon', '14:00–16:00', 'attraction', '午场'),
        ],
      },
    ]);
    const trip = aiPlanToTrip(plan, { startDate: '2026-12-11', route: ['dali'] });
    const times = trip.items.map((i) => i.time);
    expect(times).toEqual(['09:00–11:00', '14:00–16:00', '19:00–21:00']);
  });

  it('天数与日期按 AI 逐日顺延（起点 = 出发日）', () => {
    const trip = fixtureTrip('dali', { days: 3, startDate: '2026-12-11', route: ['dali'] });
    expect(trip.days).toHaveLength(3);
    expect(trip.days.map((d) => d.dateISO)).toEqual(['2026-12-11', '2026-12-12', '2026-12-13']);
    expect(trip.items.every((i) => i.dayIndex >= 0 && i.dayIndex < 3)).toBe(true);
  });

  it('AI 一个块都没给 → 只铺日期骨架，不编造行程块', () => {
    const plan = makePlanFromDays([{ city: '大理', blocks: [] }, { city: '大理', blocks: [] }]);
    const trip = aiPlanToTrip(plan, { startDate: '2026-12-11', route: ['dali'] });
    expect(trip.days).toHaveLength(2);
    expect(trip.items).toHaveLength(0);
    expect(trip.days[0].theme).toBeTruthy();
  });
});

describe('成稿 · 字段解析（不编造）', () => {
  it('费用解析：免费 = 0；区间取中位；解析不出 = 0', () => {
    expect(parseCostYuan('免费')).toBe(0);
    expect(parseCostYuan('¥50–80')).toBe(65);
    expect(parseCostYuan('¥2,500–3,800')).toBe(3150);
    expect(parseCostYuan('约 80 元')).toBe(80);
    expect(parseCostYuan('看情况')).toBe(0);
    expect(parseCostYuan('')).toBe(0);
  });

  it('交通解析：方式与时长分开存，不混进游览时段', () => {
    const t1 = parseTransit('步行 12 分钟');
    expect(t1.mode).toBe('步行');
    expect(t1.minutes).toBe(12);
    const t2 = parseTransit('地铁 3 站约 25 分钟');
    expect(t2.mode).toBe('地铁');
    expect(t2.minutes).toBe(25);
    const t3 = parseTransit('车程 1 小时 30 分');
    expect(t3.mode).toBe('打车');
    expect(t3.minutes).toBe(90);
  });

  it('时刻解析：HH:MM → 分钟数；脏输入返回 null', () => {
    expect(parseClockMin('09:30')).toBe(570);
    expect(parseClockMin('9:05')).toBe(545);
    expect(parseClockMin('上午')).toBeNull();
  });

  it('费用分类跟随块类型（美食 = food、门票 = ticket）', () => {
    const plan = makePlanFromDays([
      {
        city: '大理',
        blocks: [
          fixtureBlock('morning', '09:00–11:00', 'attraction', '大理古城', '¥60'),
          fixtureBlock('afternoon', '12:00–13:00', 'food', '本地小馆', '¥40'),
          fixtureBlock('afternoon', '15:00–16:00', 'creative', '甲马版画手作', '¥120'),
        ],
      },
    ]);
    const trip = aiPlanToTrip(plan, { startDate: '2026-12-11', route: ['dali'] });
    const byName = Object.fromEntries(
      trip.items.map((i) => [placeView(i.placeId)?.name ?? '', i])
    );
    expect(byName['大理古城']?.costCategory).toBe('ticket');
    expect(byName['大理古城']?.cost).toBe(60);
    expect(byName['本地小馆']?.costCategory).toBe('food');
    expect(byName['甲马版画手作']?.costCategory).toBe('shop');
  });
});

describe('成稿 · 点位解析（真实地点优先，待核验点位如实标注）', () => {
  it('命中地点库的块用真实点位（坐标 / 照片可用）', () => {
    const plan = makePlanFromDays([
      {
        city: '大理',
        blocks: [fixtureBlock('morning', '09:00–11:00', 'attraction', '大理古城', '免费')],
      },
    ]);
    const trip = aiPlanToTrip(plan, { startDate: '2026-12-11', route: ['dali'] });
    const p = placeView(trip.items[0].placeId)!;
    expect(p.name).toBe('大理古城');
    expect(p.status).toBe('stable');
    expect(p.source).not.toContain('AI 行程建议');
  });

  it('匹配不上的块登记待核验点位：状态 check、来源如实、无坐标', () => {
    const plan = makePlanFromDays([
      {
        city: '大理',
        blocks: [fixtureBlock('morning', '09:00–11:00', 'attraction', '苍山深处某无名小庙', '免费')],
      },
    ]);
    const trip = aiPlanToTrip(plan, { startDate: '2026-12-11', route: ['dali'] });
    const p = placeView(trip.items[0].placeId)!;
    expect(p.status).toBe('check');
    expect(p.source).toContain('AI 行程建议');
    expect(p.source).toContain('待核验');
    expect(Number.isFinite(p.lat)).toBe(false);
    expect(Number.isFinite(p.lng)).toBe(false);
  });

  it('包含景点名称的其他商户不能继承景点坐标', () => {
    const plan = makePlanFromDays([{ city: '大理', blocks: [
      fixtureBlock('morning', '09:00–11:00', 'food', '大理古城某咖啡店'),
      fixtureBlock('afternoon', '14:00–15:00', 'attraction', '大理古城'),
    ] }]);
    const trip = aiPlanToTrip(plan, { startDate: '2026-12-11', route: ['dali'] });
    const unknown = placeView(trip.items[0].placeId)!;
    expect(unknown.status).toBe('check');
    expect(Number.isFinite(unknown.lat)).toBe(false);
    expect(placeView(trip.items[1].placeId)?.name).toBe('大理古城');
    expect(Number.isFinite(placeView(trip.items[1].placeId)?.lat)).toBe(true);
  });

  it('餐饮角标按标题嗅探：咖啡 / 茶 / 甜品 / 酒吧各归各类', () => {
    const plan = makePlanFromDays([
      {
        city: '大理',
        blocks: [
          fixtureBlock('afternoon', '14:00–15:00', 'food', '巷子口咖啡实验室', '¥30'),
          fixtureBlock('afternoon', '15:30–16:30', 'food', '古城老茶馆', '¥50'),
          fixtureBlock('afternoon', '17:00–18:00', 'food', '玫瑰甜品铺', '¥25'),
          fixtureBlock('evening', '20:30–22:00', 'food', '人民路小酒馆', '¥90'),
        ],
      },
    ]);
    const trip = aiPlanToTrip(plan, { startDate: '2026-12-11', route: ['dali'] });
    const kindOf = (name: string) =>
      placeView(trip.items.find((i) => placeView(i.placeId)?.name === name)!.placeId)!.kind;
    expect(kindOf('巷子口咖啡实验室')).toBe('cafe');
    expect(kindOf('古城老茶馆')).toBe('tea');
    expect(kindOf('玫瑰甜品铺')).toBe('dessert');
    expect(kindOf('人民路小酒馆')).toBe('bar');
  });
});

describe('成稿 · 旅程闭环（到离时间 / 出发时段 / 返程双方案）', () => {
  it('到离预计时间进入 journey（闭环按此排布）', () => {
    const trip = aiPlanToTrip(
      makePlanFromDays([
        { city: '大理', blocks: [fixtureBlock('morning', '10:00–11:00', 'attraction', '大理古城')] },
      ]),
      {
        origin: '上海',
        startDate: '2026-12-11',
        arriveTime: '18:00',
        leaveTime: '19:30',
        departSlot: 'evening',
        returnPlan: 'workday',
        route: ['dali'],
      }
    );
    expect(trip.journey?.arriveAtMin).toBe(18 * 60);
    expect(trip.journey?.leaveAtMin).toBe(19 * 60 + 30);
    expect(trip.journey?.departPref).toBe('evening');
    expect(trip.journey?.returnPlan).toBe('workday');
  });

  it('返程双方案口径写进 note（工作日 / 时间随意都说清）', () => {
    const workday = fixtureTrip('dali', { days: 3, startDate: '2026-12-11', returnPlan: 'workday' });
    expect(workday.note).toContain('工作日');
    const flex = fixtureTrip('dali', { days: 3, startDate: '2026-12-11', returnPlan: 'flexible' });
    expect(flex.note).toContain('时间随意');
  });

  it('多城：逐日城市归属来自 AI 建议，路线按天序去重', () => {
    const plan = makePlanFromDays([
      { city: '大理', blocks: [fixtureBlock('morning', '09:00–11:00', 'attraction', '大理古城')] },
      { city: '大理', blocks: [fixtureBlock('morning', '09:00–11:00', 'attraction', '洱海生态廊道')] },
      { city: '丽江', blocks: [fixtureBlock('morning', '09:00–11:00', 'attraction', '丽江古城')] },
    ]);
    const trip = aiPlanToTrip(plan, { startDate: '2026-12-11', origin: '上海' });
    expect(trip.journey?.route).toEqual(['dali', 'lijiang']);
    expect(trip.journey?.alloc).toEqual([2, 1]);
    expect(trip.destination).toBe('大理 → 丽江');
    const cityIds = trip.items.map((i) => placeView(i.placeId)?.cityId);
    expect(new Set(cityIds)).toEqual(new Set(['dali', 'lijiang']));
  });
});

describe('空行程占位（未生成前）', () => {
  it('只有日期骨架，没有行程块', () => {
    const t = emptyTrip('shanghai', { days: 3, startDate: '2026-12-11' });
    expect(t.days).toHaveLength(3);
    expect(t.items).toHaveLength(0);
    expect(t.journey?.route).toEqual(['shanghai']);
  });
});

describe('测试夹具自检（fixture 必须像一份守规矩的 AI 建议）', () => {
  it('夹具产出的行程时间不倒流、块数 > 0', () => {
    for (const id of ['shanghai', 'dali', 'tengchong']) {
      const trip = fixtureTrip(id, { days: 3, startDate: '2026-12-11' });
      expect(trip.items.length, id).toBeGreaterThan(0);
      for (const d of trip.days) {
        const list = trip.items.filter((i) => i.dayIndex === d.index);
        let last = -1;
        for (const it of list) {
          const m = it.time.match(/(\d{1,2}):(\d{2})/);
          if (!m) continue;
          const start = Number(m[1]) * 60 + Number(m[2]);
          expect(start, `${id} D${d.index + 1} 时间倒退`).toBeGreaterThanOrEqual(last);
          last = start;
        }
      }
    }
  });
});
