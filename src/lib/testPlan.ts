// Link-R World — 测试夹具：合成 AiPlan → 成稿（仅测试使用）
//
// 新架构下逐日行程只来自 AI 全量建议（aiPlanToTrip 装配）。
// 单测需要一份「说得通的 AI 建议」当输入：这里按城市 / 天数 / 关键词
// 合成确定性的 AiPlan（模拟一个守规矩的规划师），再交给成稿引擎。
// 生产代码不 import 本文件。

import { getCity } from '../data/cities';
import { placesOfCity } from '../data/places';
import { aiPlanToTrip, addDays } from '../data/tripData';
import type { AiPlan, AiPlanBlock, AiPlanDay, AiBlockType } from './aiPlan';
import type { JourneyInput, ReturnPlan, Trip } from './types';

export interface FixturePlanOptions {
  days?: number;
  startDate?: string;
  keywords?: string;
  age?: number;
  origin?: string;
  route?: string[];
  returnMode?: 'round-trip' | 'open-jaw';
  oneWay?: boolean;
  /** 旧口径别名（journey 测试沿用） */
  departPref?: JourneyInput['departPref'];
  returnPref?: JourneyInput['returnPref'];
  departSlot?: JourneyInput['departPref'];
  arriveTime?: string;
  leaveTime?: string;
  returnPlan?: ReturnPlan;
  companions?: string;
  travelers?: number;
  /** 打乱块顺序（验证成稿时按时间重排） */
  shuffleTimes?: boolean;
}

const ATTR_KINDS = ['landmark', 'museum', 'park', 'temple', 'garden', 'street'];

function block(
  slot: AiPlanBlock['slot'],
  time: string,
  type: AiBlockType,
  title: string,
  cost: string,
  transport = '步行 12 分钟'
): AiPlanBlock {
  return {
    slot,
    time,
    type,
    title,
    desc: `${title}的安排说明。`,
    tip: '出发前确认开放信息',
    transport,
    cost,
  };
}

/**
 * 合成一份守规矩的 AI 建议：
 *  · 抵达日（D1）只排下午与傍晚；返程日只排上午与下午；中间日排满 4-5 块；
 *  · 每天 1 个正餐（真实餐馆名）+ 一处咖啡/茶咖（关键词点名时按类取真实门店，跨天不重复）；
 *  · 关键词点名咖啡 / 茶 / 甜品 / 酒吧 / 书店时，当天加对应点位（书店并入下午主景点位）；
 *  · 抵达日主题带「抵达」、返程日带「返程」（如实留痕）；
 *  · 时间严格递进（shuffleTimes 时打乱，验证成稿会重排）。
 */
export function makeFixturePlan(cityId: string, opts: FixturePlanOptions = {}): AiPlan {
  const cities = (opts.route && opts.route.length > 0 ? opts.route : [cityId]).slice();
  const dayCount = Math.max(1, Math.min(30, Math.round(opts.days ?? 5)));
  const names = cities.map((id) => getCity(id as never)?.name ?? id);

  // 均分各城天数（与 journey.allocateDays 同口径：余数给靠前的城市）
  const base = Math.floor(dayCount / cities.length);
  let rest = dayCount - base * cities.length;
  const alloc = cities.map(() => base + (rest-- > 0 ? 1 : 0));

  const text = opts.keywords ?? '';
  const wantCoffee = /咖啡|咖啡馆/.test(text);
  const wantTea = /茶/.test(text);
  const wantDessert = /甜品|糖水|甜点/.test(text);
  const wantBar = /酒吧|精酿|微醺|酒馆|livehouse|夜生活/.test(text);
  const wantBook = /书店|书屋|书吧|逛书|阅读/.test(text);

  const drinkKinds = [
    ...(wantCoffee ? ['cafe'] : []),
    ...(wantDessert ? ['dessert'] : []),
    ...(wantTea ? ['tea'] : []),
  ];
  const neutralDrink = drinkKinds.length === 0;
  if (neutralDrink) drinkKinds.push('cafe', 'tea', 'dessert');
  const drinkStem = wantCoffee
    ? '咖啡小站'
    : wantDessert
      ? '甜品小站'
      : wantTea
        ? '茶饮小站'
        : '茶咖小站';

  const days: AiPlanDay[] = [];
  const usedNames = new Set<string>();
  let synth = 0;
  let cursor = 0;
  for (let c = 0; c < cities.length; c++) {
    for (let k = 0; k < alloc[c]; k++) {
      const dayNum = cursor + 1;
      const isFirst = cursor === 0;
      const isLast = cursor === dayCount - 1;
      const cityId2 = cities[c];
      const cityName = names[c];

      // 取一个未用过的真实门店名；池子见底时给带嗅探词的唯一合成名（模拟 AI 兜底点位）
      const take = (kinds: string[], stem: string): string => {
        const pool = placesOfCity(cityId2 as never)
          .filter((p) => kinds.includes(p.kind) && !usedNames.has(p.name))
          .sort((a, b) => a.id.localeCompare(b.id));
        const name = pool.length > 0 ? pool[0].name : `${stem} · AI ${++synth}`;
        usedNames.add(name);
        return name;
      };

      const attrMorning = take(ATTR_KINDS, '城市漫步');
      const attrMain = wantBook ? take(['bookstore'], '巷口书店') : take(ATTR_KINDS, '城市漫步');
      const foodName = take(['food'], '本地风味');
      const drinkName = take(drinkKinds, drinkStem);
      const barName = take(['bar'], '微醺小馆');
      const attrEvening = take(ATTR_KINDS, '城市漫步');

      const blocks: AiPlanBlock[] = [];
      if (!isFirst) {
        blocks.push(block('morning', '09:00–11:30', 'attraction', attrMorning, '免费', '步行 12 分钟'));
      }
      blocks.push(
        block(
          'afternoon',
          isFirst ? '14:00–16:00' : '14:00–15:45',
          wantBook ? 'culture' : 'attraction',
          attrMain,
          '¥30',
          '地铁 3 站约 25 分钟'
        )
      );
      blocks.push(
        block('afternoon', isFirst ? '16:30–17:30' : '12:00–13:30', 'food', foodName, '¥40', '步行 8 分钟')
      );
      if (!neutralDrink || (!isLast && !isFirst)) {
        blocks.push(
          block('afternoon', isFirst ? '17:45–18:30' : '16:00–17:00', 'food', drinkName, '¥35', '步行 10 分钟')
        );
      }
      if (wantBar && !isLast) {
        blocks.push(block('evening', '20:30–22:00', 'food', barName, '¥90', '打车 约 15 分钟'));
      } else if (!isLast || dayCount === 1) {
        blocks.push(
          block('evening', isFirst ? '19:00–21:00' : '18:30–20:30', 'attraction', attrEvening, '免费', '打车 约 15 分钟')
        );
      }

      if (opts.shuffleTimes) blocks.reverse();

      days.push({
        day: dayNum,
        city: cityName,
        theme: isFirst
          ? `${cityName} · 抵达日`
          : isLast && dayCount > 1
            ? `${cityName} · 返程日`
            : `${cityName} · 第 ${dayNum} 天`,
        localTransport: '步行 + 地铁',
        blocks,
      });
      cursor += 1;
    }
  }

  return {
    tier: 'comfort',
    budgetHint: `人均 ¥800–1,500（${dayCount} 天 ${Math.max(0, dayCount - 1)} 晚，不含大交通）`,
    title: names.length > 1 ? `${names.join(' → ')} · ${dayCount} 天连线` : `${names[0]} · ${dayCount} 天`,
    overview: `围绕「${text || '慢节奏自由行'}」组织的 ${dayCount} 天行程。`,
    transport: {
      outbound: '高铁二等座，上午出发，参考 ¥200–400',
      return: '高铁二等座，午后返程，参考 ¥200–400',
      returns: [
        {
          mode: 'workday',
          label: '方案 A · 赶周一上班',
          desc: '周日 18:00 前后返程，21:00 前到家，周一 9 点上班不误。',
        },
        {
          mode: 'flexible',
          label: '方案 B · 时间随意',
          desc: '可次日上午从容返程，末日多玩半天。',
        },
      ],
      intercity: [],
      local: '地铁 + 步行',
    },
    days,
    food: [{ name: '本地风味', desc: '当季代表味道', where: '老城内' }],
    culture: [{ name: '在地文化', desc: '历史与非遗', where: '' }],
    deep: [{ name: '深度体验', desc: '上手参与', where: '' }],
    creative: [{ name: '文创手作', desc: '纪念品', where: '' }],
    tips: ['出发前确认班次', '提前订房'],
    model: 'fixture',
  };
}

/** 合成建议 → 成稿（签名与旧 createTrip 对齐，测试里逐文件替换 import 即可） */
export function fixtureTrip(cityId: string, opts: FixturePlanOptions = {}): Trip {
  const plan = makeFixturePlan(cityId, opts);
  return aiPlanToTrip(plan, {
    origin: opts.origin,
    startDate: opts.startDate,
    departSlot: opts.departSlot ?? opts.departPref,
    arriveTime: opts.arriveTime,
    leaveTime: opts.leaveTime,
    returnPlan: opts.returnPlan ?? 'flexible',
    returnPref: opts.returnPref,
    returnMode: opts.returnMode,
    oneWay: opts.oneWay,
    companions: opts.companions,
    travelers: opts.travelers,
    keywords: opts.keywords,
    route: opts.route ?? [cityId],
  });
}

/** 自定义逐日块 → AiPlan（引擎保真测试用：精确控制每个块） */
export function makePlanFromDays(
  days: Array<{ city: string; theme?: string; blocks: AiPlanBlock[] }>,
  extra: Partial<AiPlan> = {}
): AiPlan {
  return {
    tier: 'comfort',
    budgetHint: '人均 ¥1,000–2,000（不含大交通）',
    title: '自定义行程',
    overview: '测试夹具',
    transport: {
      outbound: '',
      return: '',
      returns: [
        { mode: 'workday', label: '方案 A · 赶周一上班', desc: '周日返程' },
        { mode: 'flexible', label: '方案 B · 时间随意', desc: '次日返程' },
      ],
      intercity: [],
      local: '',
    },
    days: days.map((d, i) => ({
      day: i + 1,
      city: d.city,
      theme: d.theme ?? `${d.city} · D${i + 1}`,
      localTransport: '',
      blocks: d.blocks,
    })),
    food: [],
    culture: [],
    deep: [],
    creative: [],
    tips: [],
    model: 'fixture',
    ...extra,
  };
}

/** 便捷：一个标准块 */
export function fixtureBlock(
  slot: AiPlanBlock['slot'],
  time: string,
  type: AiBlockType,
  title: string,
  cost = '¥0'
): AiPlanBlock {
  return block(slot, time, type, title, cost);
}

/** 便捷：某天的 ISO 日期（给测试算闭馆/星期用） */
export function fixtureDate(startDate: string, dayIndex: number): string {
  return addDays(startDate, dayIndex);
}
