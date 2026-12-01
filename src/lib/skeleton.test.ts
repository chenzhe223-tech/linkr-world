import { describe, expect, it } from 'vitest';
import {
  dayWindowsOf,
  isLegConfirmed,
  legTimeLabel,
  parseLegsFromText,
  skeletonSpan,
  transitCityNames,
  withService,
} from './skeleton';
import { planFromSkeleton, skeletonCityWindows, spanOfTime, activityIssues } from './journey';
import type { LegService, SkeletonLeg, TripLeg, DayBudget, ItineraryItem } from './types';

/** 用户原话（这次改造的验收基准） */
const USER_TEXT =
  '我计划12月10日下班后，从上海坐晚上的航班飞昆明，当晚在昆明落脚，第二天下午再坐17:00的航班直接飞腾冲驼峰机场，开始腾冲旅行，一直玩到12月13日返程';

const svc = (no: string, dep: string, arr: string, extra: Partial<LegService> = {}): LegService => ({
  no,
  carrier: '中国东方航空',
  fromCode: '',
  toCode: '',
  depISO: dep,
  arrISO: arr,
  source: 'skiplagged',
  fetchedAt: '2026-11-30T10:00:00+08:00',
  verified: false,
  priceCNY: null,
  stops: 0,
  ...extra,
});

describe('行程骨架 · 从一句话拆段（只产出意向，不产出时刻）', () => {
  const legs = parseLegsFromText(USER_TEXT, { startDate: '2026-12-10', origin: '上海' });

  it('拆出三段：上海→昆明 / 昆明→腾冲 / 腾冲→上海', () => {
    expect(legs.length).toBe(3);
    expect(legs.map((l) => `${l.from}→${l.to}`)).toEqual([
      '上海→昆明',
      '昆明→腾冲',
      '腾冲→上海',
    ]);
  });

  it('日期按「当天 / 第二天 / 13日」顺延，不是拍脑袋均分', () => {
    expect(legs.map((l) => l.dateISO)).toEqual(['2026-12-10', '2026-12-11', '2026-12-13']);
  });

  it('意向时段与时点只作筛选条件：晚上 → evening，17:00 记为意向 1020 分钟', () => {
    expect(legs[0].intentSlot).toBe('evening');
    expect(legs[1].intentSlot).toBe('afternoon');
    expect(legs[1].intentMin).toBe(17 * 60);
  });

  it('「当晚在昆明落脚」→ 昆明这段标为仅落脚（transit）', () => {
    expect(transitCityNames(legs)).toContain('昆明');
  });

  it('解析结果一律没有班次（service = null）', () => {
    expect(legs.every((l) => l.service === null)).toBe(true);
    expect(legs.every((l) => !isLegConfirmed(l))).toBe(true);
  });

  it('日历跨度 12/10 → 12/13 共 4 天（不是按天数均分）', () => {
    expect(skeletonSpan(legs).days).toBe(4);
    expect(skeletonSpan(legs).startISO).toBe('2026-12-10');
    expect(skeletonSpan(legs).endISO).toBe('2026-12-13');
  });
});

describe('时刻不可编造：未锁定只写「待选班次」', () => {
  const legs = parseLegsFromText(USER_TEXT, { startDate: '2026-12-10', origin: '上海' });

  it('未锁定时的文案里没有出现任何「HH:MM → HH:MM」', () => {
    for (const l of legs) {
      const label = legTimeLabel(l);
      expect(label).toContain('待选班次');
      expect(label).not.toMatch(/\d{2}:\d{2}\s*→\s*\d{2}:\d{2}/);
    }
  });

  it('未锁定时意向时段会写清楚（晚上 / 17:00 前后）', () => {
    expect(legTimeLabel(legs[0])).toContain('晚间');
    expect(legTimeLabel(legs[1])).toContain('17:00');
  });

  it('锁定真实班次后，文案改为班次号 + 真实起降时刻', () => {
    const locked = withService(legs[0], svc('CZ200', '2026-12-10T20:35', '2026-12-11T00:20'));
    const label = legTimeLabel(locked);
    expect(label).toContain('CZ200');
    expect(label).toContain('20:35');
    expect(label).toContain('00:20');
    expect(label).toContain('次日');
    expect(isLegConfirmed(locked)).toBe(true);
  });
});

describe('闭环按骨架排布：有班次用真时刻，没班次不写时刻', () => {
  const base = parseLegsFromText(USER_TEXT, { startDate: '2026-12-10', origin: '上海' });

  const journeyInput = (legs: SkeletonLeg[]) => ({
    origin: '上海',
    route: ['kunming', 'tengchong'],
    days: 4,
    startDate: '2026-12-10',
    returnMode: 'round-trip' as const,
    oneWay: false,
    departPref: 'auto' as const,
    returnPref: 'auto' as const,
    returnPlan: 'workday' as const,
    legs,
  });

  it('三段都未锁定时：全部标「待选班次」，pending 里如实提示', () => {
    const plan = planFromSkeleton(journeyInput(base));
    expect(plan.legs.length).toBe(3);
    expect(plan.legs.every((l) => l.confirmed === false)).toBe(true);
    expect(plan.legs.every((l) => l.time === '待选班次')).toBe(true);
    expect(plan.pending.join(' ')).toContain('待选班次');
  });

  it('锁定班次后：枢纽时刻 = 真实起降，basis 写明来源', () => {
    const legs = base.map((l, i) =>
      i === 0
        ? withService(l, svc('CZ200', '2026-12-10T20:35', '2026-12-11T00:20'))
        : i === 1
          ? withService(l, svc('MU5947', '2026-12-11T17:00', '2026-12-11T18:15'))
          : withService(l, svc('MU9751', '2026-12-13T14:00', '2026-12-13T17:10'))
    );
    const plan = planFromSkeleton(journeyInput(legs));
    const out = plan.legs[0];
    expect(out.confirmed).toBe(true);
    expect(out.hubTime).toBe('20:35–00:20');
    expect(out.basis).toContain('CZ200');
    // 起飞前 90 分钟到机场：20:35 → 离开住处 19:05
    expect(out.startMin).toBe(20 * 60 + 35 - 90);
    // 跨日航班标 overnight
    expect(out.overnight).toBe(true);
    // 第二段 17:00 起飞，15:30 出发
    expect(plan.legs[1].hubTime).toBe('17:00–18:15');
    expect(plan.legs[1].startMin).toBe(17 * 60 - 90);
  });

  it('逐日城市跟着骨架走：12/11 在腾冲，12/12 仍在腾冲（整天可玩）', () => {
    const plan = planFromSkeleton(journeyInput(base));
    expect(plan.days.map((d) => d.dateISO)).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
    expect(plan.days[1].city).toBe('腾冲');
    expect(plan.days[2].city).toBe('腾冲');
  });
});

describe('逐日窗口：按真实班次算可玩时间', () => {
  it('12/10 只在深夜落地 → 无可玩时间；12/12 整天可玩', () => {
    const legs = parseLegsFromText(USER_TEXT, { startDate: '2026-12-10', origin: '上海' }).map(
      (l, i) => (i === 0 ? withService(l, svc('CZ200', '2026-12-10T20:35', '2026-12-11T00:20')) : l)
    );
    const w = dayWindowsOf(legs, '上海');
    expect(w.length).toBe(4);
    // 12/10：20:35 起飞 → 起飞前 90 分钟收尾（19:05），之后就是转场
    expect(w[0].freeTo).toBe(20 * 60 + 35 - 90);
    // 12/12：无交通 → 默认整天
    expect(w[2].transfer).toBe(false);
    expect(w[2].freeFrom).toBe(8 * 60);
    expect(w[2].freeTo).toBe(21 * 60);
  });
});


describe('P0 abbreviated return date', () => {
  it('recognizes a return on the 13th rather than the prior transfer day', () => {
    const legs = parseLegsFromText('12月10日从上海飞昆明，第二天17:00飞腾冲，玩到13日返程', { startDate: '2026-12-10', origin: '上海' });
    expect(legs.map(l => l.dateISO)).toEqual(['2026-12-10','2026-12-11','2026-12-13']);
    expect(skeletonSpan(legs).days).toBe(4);
  });
  it('does not invent an impossible February return date', () => {
    const legs = parseLegsFromText('2月10日从上海飞昆明，第二天飞腾冲，玩到31日返程', { startDate: '2026-02-10', origin: '上海' });
    expect(legs).toHaveLength(2);
  });
});


describe('P0 city-specific availability windows', () => {
  const leg = (id:string, dayIndex:number, from:string, to:string, startMin:number,endMin:number,confirmed=true):TripLeg => ({
    id,dayIndex,from,to,startMin,endMin,confirmed,kind:'intercity',dateISO:'2026-12-11',mode:'飞机',
    hubStartMin:startMin+90,hubEndMin:endMin-60,minutes:endMin-startMin-150,
    accessBefore:90,accessAfter:60,fare:null,time:'',hubTime:'',basis:'test fixture',overnight:endMin>=1440
  });
  it('preserves Kunming morning and Tengchong evening separately', () => {
    const legs=[leg('a',0,'上海','昆明',1140,1500),leg('b',1,'昆明','腾冲',930,1155)];
    expect(skeletonCityWindows(legs,1,'上海').windows).toEqual([{lo:510,hi:900,city:'昆明'},{lo:1185,hi:1350,city:'腾冲'}]);
  });
  it('does not schedule during an overnight journey', () => {
    const legs=[leg('a',0,'上海','昆明',1140,2100)];
    expect(skeletonCityWindows(legs,1,'上海').windows).toEqual([{lo:690,hi:1350,city:'昆明'}]);
  });
  it('does not claim an available window on an unselected transfer day', () => {
    const legs=[leg('a',0,'上海','昆明',1140,1500),leg('b',1,'昆明','腾冲',930,1155,false)];
    expect(skeletonCityWindows(legs,1,'上海').windows).toEqual([]);
  });
  it('retains a tentative full day after an unselected arrival', () => {
    const legs=[leg('a',0,'上海','昆明',1140,1500,false)];
    expect(skeletonCityWindows(legs,1,'上海').windows).toEqual([{lo:510,hi:1350,city:'昆明',tentative:true}]);
  });
  it('keeps only destination time before returning home', () => {
    const legs=[leg('a',0,'上海','昆明',1140,1500),leg('b',2,'昆明','上海',930,1155)];
    expect(skeletonCityWindows(legs,2,'上海').windows).toEqual([{lo:510,hi:900,city:'昆明'}]);
  });
});

describe('P0 strict activity time validation', () => {
  const day = {dayIndex:1,role:'transit',windows:[{lo:510,hi:900},{lo:1185,hi:1350}]} as DayBudget;
  const item = (time:string) => ({time,dayIndex:1} as ItineraryItem);
  it('rejects invalid or reversed clocks', () => {
    for (const time of ['25:00–26:00','09:75–11:00','11:00–09:00','09:00','09:00–09:00']) {
      expect(spanOfTime(time)).toBeNull();
      expect(activityIssues(day,[item(time)])[0].code).toBe('activity-invalid-time');
    }
  });
  it('blocks an activity inside the intercity travel gap', () => {
    expect(activityIssues(day,[item('16:00–17:00')])[0].severity).toBe('block');
  });
  it('warns when an otherwise valid window is tentative', () => {
    expect(activityIssues({...day,windows:[{lo:510,hi:900,tentative:true}]},[item('09:00–10:00')])[0].code).toBe('activity-unconfirmed-window');
  });
  it('accepts valid ranges wholly inside a confirmed window', () => {
    expect(activityIssues(day,[item('09:00–10:00')])).toEqual([]);
  });
});
