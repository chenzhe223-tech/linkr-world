// Link-R World — AI 全量行程规划（DeepSeek）单元测试
import { describe, expect, it } from 'vitest';
import {
  AI_ENDPOINT,
  AI_PROXY,
  attractionPhotoFor,
  buildAiPrompt,
  detectRouteFromText,
  matchAiCitiesToRoute,
  parseAiPlan,
  requestAiPlan,
  requestAiPlans,
} from './aiPlan';
import type { AiPlan } from './aiPlan';

describe('buildAiPrompt', () => {
  it('系统提示词覆盖七大维度与真实性红线', () => {
    const { system } = buildAiPrompt({ wish: '去云南玩 10 天' });
    for (const kw of ['往返交通', '当地交通', '景点', '美食', '文化', '深度体验', '文创']) {
      expect(system).toContain(kw);
    }
    expect(system).toContain('以官方公示为准');
  });

  it('合理性硬约束进系统提示词（天数对齐/时段递进/移动日减负/预算一致/闭馆回避）', () => {
    const { system } = buildAiPrompt({ wish: '去云南玩 10 天' });
    for (const kw of ['天数对齐', '时段递进', '移动日减负', '预算一致', 'budgetHint']) {
      expect(system).toContain(kw);
    }
    // 闭馆日回避是硬约束 14：周一闭馆场馆不排周一，提示词里必须写清
    expect(system).toContain('闭馆');
    expect(system).toContain('周一');
  });

  it('三档回答规则差异化注入（省钱/均衡/不赶路）', () => {
    const value = buildAiPrompt({ wish: 'x' }, 'value');
    expect(value.system).toContain('性价比版');
    expect(value.system).toContain('地铁+公交+步行');
    expect(value.user).toContain('本次档位：性价比版');

    const comfort = buildAiPrompt({ wish: 'x' }, 'comfort');
    expect(comfort.system).toContain('舒适版');
    expect(comfort.system).toContain('四星');
    expect(comfort.user).toContain('本次档位：舒适版');

    const relax = buildAiPrompt({ wish: 'x' }, 'relax');
    expect(relax.system).toContain('轻松畅游版');
    expect(relax.system).toContain('每天只排 2-3 个 block');
    expect(relax.user).toContain('本次档位：轻松畅游版');
  });

  it('用户提示词带上路线 / 天数 / 出发地与个性化', () => {
    const { user } = buildAiPrompt({
      wish: '一个人去云南 10 天',
      cities: ['大理', '丽江', '腾冲'],
      days: 10,
      origin: '杭州',
      companions: '一个人',
      pace: '不赶路',
      budget: '舒适档',
      styles: ['古城小镇', '自驾'],
    });
    expect(user).toContain('大理 → 丽江 → 腾冲');
    expect(user).toContain('10 天');
    expect(user).toContain('杭州');
    expect(user).toContain('一个人');
    expect(user).toContain('不赶路');
    expect(user).toContain('古城小镇、自驾');
  });

  it('出发时段 / 预计到离时间 / 返程方案进用户提示词（针对性行程建议）', () => {
    const { user } = buildAiPrompt({
      wish: '12 月 11 号从上海出发去苏州 2 天',
      cities: ['苏州'],
      days: 2,
      origin: '上海',
      departSlot: 'afternoon',
      arriveTime: '14:30',
      leaveTime: '20:00',
      returnPlan: 'workday',
    });
    expect(user).toContain('出发时段：');
    expect(user).toContain('下午');
    expect(user).toContain('抵达时间：预计 14:30');
    expect(user).toContain('离开时间：预计 20:00');
    expect(user).toContain('工作日返程');
    expect(user).toContain('周一 9:00');
    // 返程双方案固定给出，即使用户已选一种
    expect(user).toContain('两条方案');
  });
});

describe('parseAiPlan', () => {
  it('缺字段补空不抛错；天数排序；字符串清单归一成对象', () => {
    const plan = parseAiPlan(
      {
        title: '滇西 5 天',
        budgetHint: '人均 ¥1,200–1,800（5 天 4 晚，不含大交通）',
        days: [
          { day: 2, city: '丽江', blocks: [{ title: '束河古镇', type: 'attraction' }] },
          { day: 1, city: '大理', blocks: [] },
        ],
        food: ['饵丝'],
        transport: { outbound: '飞昆明转高铁', intercity: [{ from: '大理', to: '丽江' }] },
      },
      'deepseek-test',
      'value'
    );
    expect(plan.tier).toBe('value');
    expect(plan.budgetHint).toBe('人均 ¥1,200–1,800（5 天 4 晚，不含大交通）');
    expect(plan.days.map((d) => d.day)).toEqual([1, 2]);
    expect(plan.days[1].blocks[0]).toMatchObject({
      title: '束河古镇',
      type: 'attraction',
      slot: 'afternoon',
    });
    expect(plan.food[0]).toMatchObject({ name: '饵丝' });
    expect(plan.transport.outbound).toBe('飞昆明转高铁');
    expect(plan.transport.intercity[0].from).toBe('大理');
    expect(plan.model).toBe('deepseek-test');
    expect(plan.culture).toEqual([]);
  });

  it('未知块类型回落景点、未知时段回落下午；tier 默认舒适版', () => {
    const plan = parseAiPlan({
      days: [{ blocks: [{ type: '购物', slot: '深夜', title: 'x' }] }],
    });
    expect(plan.tier).toBe('comfort');
    expect(plan.days[0].blocks[0].type).toBe('attraction');
    expect(plan.days[0].blocks[0].slot).toBe('afternoon');
  });

  it('返程双方案：固定两条、workday 排前；缺条目补诚实待补口径', () => {
    // 只给 flexible 一条 → workday 被补成「待补」口径（绝不假装模型说过）
    const plan = parseAiPlan({
      transport: {
        returns: [{ mode: 'flexible', label: '方案 B · 时间随意', desc: '次日上午从容返程' }],
      },
    });
    expect(plan.transport.returns).toHaveLength(2);
    expect(plan.transport.returns[0].mode).toBe('workday');
    expect(plan.transport.returns[1].mode).toBe('flexible');
    expect(plan.transport.returns[0].desc).toContain('未给出');
    expect(plan.transport.returns[1].desc).toBe('次日上午从容返程');
    // transport.return 文本缺省时兜底到 workday 那条（当前所选方案口径）
    expect(plan.transport.return).toContain('未给出');

    // 两条都在时按 workday / flexible 固定顺序
    const both = parseAiPlan({
      transport: {
        returns: [
          { mode: 'flexible', desc: 'B 方案描述' },
          { mode: 'workday', desc: 'A 方案描述' },
        ],
        return: 'A 方案描述',
      },
    });
    expect(both.transport.returns.map((r) => r.mode)).toEqual(['workday', 'flexible']);
    expect(both.transport.return).toBe('A 方案描述');
  });
});

describe('attractionPhotoFor（仅知名景点配图）', () => {
  it('知名景点命中真实照片', () => {
    expect(attractionPhotoFor('外滩')).toBe('photos/sh/sh-bund.jpg');
    expect(attractionPhotoFor('玉龙雪山')).toBe('photos/lj/lj-yulongxueshan.jpg');
  });

  it('商业店铺类不上图（书店/餐饮等不进白名单）', () => {
    expect(attractionPhotoFor('思南书局')).toBeUndefined();
    expect(attractionPhotoFor('% Arabica 咖啡')).toBeUndefined();
    expect(attractionPhotoFor('某家米其林餐厅')).toBeUndefined();
  });

  it('宽松互含匹配取最长命中（洱海 → 洱海生态廊道）', () => {
    expect(attractionPhotoFor('洱海')).toBe('photos/dl/dl-erhai.jpg');
  });

  it('太短或空标题不配图', () => {
    expect(attractionPhotoFor('')).toBeUndefined();
    expect(attractionPhotoFor('逛')).toBeUndefined();
  });
});

describe('detectRouteFromText', () => {
  it('按出现顺序识别多城路线', () => {
    expect(detectRouteFromText('我想去大理、丽江、腾冲玩 10 天')).toEqual([
      'dali',
      'lijiang',
      'tengchong',
    ]);
    expect(detectRouteFromText('先到丽江再去大理')).toEqual(['lijiang', 'dali']);
  });

  it('识别西双版纳简称；没写城市返回空', () => {
    expect(detectRouteFromText('版纳看雨林')).toEqual(['xishuangbanna']);
    expect(detectRouteFromText('想去看海')).toEqual([]);
  });
});

describe('matchAiCitiesToRoute', () => {
  it('只收城市库里已上线的城市（按行程顺序去重）', () => {
    const plan = parseAiPlan({
      days: [{ city: '大理' }, { city: '香格里拉' }, { city: '丽江' }, { city: '大理' }],
    });
    expect(matchAiCitiesToRoute(plan)).toEqual(['dali', 'lijiang']);
  });

  it('空城市名不误匹配', () => {
    const plan = parseAiPlan({ days: [{ city: '' }, { city: '在路上' }] });
    expect(matchAiCitiesToRoute(plan)).toEqual([]);
  });
});

describe('requestAiPlan', () => {
  const okBody = {
    model: 'deepseek-test',
    choices: [
      {
        message: {
          content: JSON.stringify({
            title: '滇西 3 天',
            budgetHint: '人均 ¥2,500–3,800（3 天 2 晚，不含大交通）',
            overview: '风花雪月。',
            transport: { outbound: '高铁', return: '高铁', intercity: [], local: '打车' },
            days: [{ day: 1, city: '大理', theme: '古城', blocks: [] }],
            food: [],
            culture: [],
            deep: [],
            creative: [],
            tips: ['防晒'],
          }),
        },
        finish_reason: 'stop',
      },
    ],
  };

  const fetchStub = (body: unknown, status = 200) =>
    (() =>
      Promise.resolve({
        ok: status >= 200 && status < 300,
        status,
        json: () => Promise.resolve(body),
      } as Response)) as unknown as typeof fetch;

  it('服务端未配置 Key 时给出可读中文错误，且不要求前端内置 Key', async () => {
    const noKeyBody = {
      ok: false,
      reason: 'no-key',
      message: '服务端尚未配置 DeepSeek Key',
    };
    await expect(
      requestAiPlan({ wish: 'x' }, { key: '', fetchFn: fetchStub(noKeyBody, 503) })
    ).rejects.toThrow(/Key/);
  });

  it('没填自己的 Key 时改走同源代理，Key 不经过浏览器', async () => {
    let url = '';
    const spy = ((u: string) => {
      url = String(u);
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(okBody),
      } as Response);
    }) as unknown as typeof fetch;
    const plan = await requestAiPlan({ wish: 'x' }, { key: '', fetchFn: spy });
    expect(url).toBe(AI_PROXY);
    expect(plan.title).toBe('滇西 3 天');
  });

  it('成功返回归一后的全量计划；请求体带 response_format=json_object 与档位规则', async () => {
    let captured: Record<string, unknown> | null = null;
    const spy = ((url: string, init?: RequestInit) => {
      expect(url).toBe(AI_ENDPOINT);
      captured = JSON.parse(String(init?.body));
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(okBody),
      } as Response);
    }) as unknown as typeof fetch;

    const plan = await requestAiPlan(
      { wish: '去大理 3 天' },
      { key: 'sk-test', fetchFn: spy, tier: 'value' }
    );
    expect(plan.title).toBe('滇西 3 天');
    expect(plan.tier).toBe('value');
    expect(plan.budgetHint).toContain('人均 ¥2,500');
    expect(plan.days[0].city).toBe('大理');
    expect(plan.model).toBe('deepseek-test');
    expect(captured).not.toBeNull();
    expect((captured as unknown as Record<string, unknown>).model).toBe('deepseek-chat');
    const rf = (captured as unknown as Record<string, unknown>).response_format as { type: string };
    expect(rf.type).toBe('json_object');
    // 档位回答规则注入 system
    const msgs = (captured as unknown as { messages: Array<{ role: string; content: string }> })
      .messages;
    expect(msgs[0].role).toBe('system');
    expect(msgs[0].content).toContain('性价比版');
  });

  it('401 / 截断 / 坏 JSON 都转成可读中文', async () => {
    await expect(
      requestAiPlan({ wish: 'x' }, { key: 'sk-x', fetchFn: fetchStub({}, 401) })
    ).rejects.toThrow(/Key 无效/);
    await expect(
      requestAiPlan(
        { wish: 'x' },
        {
          key: 'sk-x',
          fetchFn: fetchStub(
            { choices: [{ message: { content: '{}' }, finish_reason: 'length' }] },
            200
          ),
        }
      )
    ).rejects.toThrow(/截断/);
    await expect(
      requestAiPlan(
        { wish: 'x' },
        {
          key: 'sk-x',
          fetchFn: fetchStub({ choices: [{ message: { content: '不是 JSON' }, finish_reason: 'stop' }] }, 200),
        }
      )
    ).rejects.toThrow(/JSON/);
  });

  it('剥掉 Markdown 围栏后仍能解析', async () => {
    const fenced = {
      choices: [
        { message: { content: '```json\n{"title":"围栏","days":[]}\n```' }, finish_reason: 'stop' },
      ],
    };
    const plan: AiPlan = await requestAiPlan(
      { wish: 'x' },
      { key: 'sk-x', fetchFn: fetchStub(fenced) }
    );
    expect(plan.title).toBe('围栏');
  });
});

describe('requestAiPlans（每次三档）', () => {
  const bodyFor = (title: string) => ({
    model: 'deepseek-test',
    choices: [
      {
        message: {
          content: JSON.stringify({
            title,
            days: [{ day: 1, city: '大理', blocks: [] }],
            transport: {},
          }),
        },
        finish_reason: 'stop',
      },
    ],
  });

  it('三档并行各发一次请求，tier 固化为 value/comfort/relax', async () => {
    const calls: Array<{ tierKw: string; url: string }> = [];
    const spy = ((url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ role: string; content: string }>;
      };
      const sys = body.messages[0].content;
      // 用 TIER_RULES 独有标记识别档位（共享规则里也会出现档位名）
      const tierKw = sys.includes('【本次档位】性价比版')
        ? 'value'
        : sys.includes('【本次档位】轻松畅游版')
          ? 'relax'
          : 'comfort';
      calls.push({ tierKw, url });
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(bodyFor(`${tierKw}-plan`)),
      } as Response);
    }) as unknown as typeof fetch;

    const { plans, errors } = await requestAiPlans(
      { wish: '去大理 3 天' },
      { key: 'sk-test', fetchFn: spy }
    );
    expect(calls.length).toBe(3);
    expect(calls.map((c) => c.tierKw).sort()).toEqual(['comfort', 'relax', 'value']);
    expect(plans.value?.title).toBe('value-plan');
    expect(plans.value?.tier).toBe('value');
    expect(plans.comfort?.tier).toBe('comfort');
    expect(plans.relax?.tier).toBe('relax');
    expect(errors).toEqual({});
  });

  it('单档失败不拖垮其他档：错误落到对应档位', async () => {
    const spy = ((_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ role: string; content: string }>;
      };
      const sys = body.messages[0].content;
      if (sys.includes('【本次档位】轻松畅游版')) {
        return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) } as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(bodyFor('ok')),
      } as Response);
    }) as unknown as typeof fetch;

    const { plans, errors } = await requestAiPlans(
      { wish: 'x' },
      { key: 'sk-x', fetchFn: spy }
    );
    expect(plans.value).not.toBeNull();
    expect(plans.comfort).not.toBeNull();
    expect(plans.relax).toBeNull();
    expect(errors.relax).toMatch(/Key 无效/);
    expect(errors.value).toBeUndefined();
  });
});

describe('detectRouteFromText · 全量城市', () => {
  it('非精选城市（拉萨/日喀则/呼伦贝尔）也能按出现顺序识别', () => {
    expect(detectRouteFromText('去拉萨和日喀则玩 7 天')).toEqual(['c540100', 'c540200']);
    expect(detectRouteFromText('呼伦贝尔看草原')).toEqual(['c150700']);
  });

  it('长名优先，不互相吞字', () => {
    expect(detectRouteFromText('去海南州看青海湖')).toEqual(['c632500']);
    expect(detectRouteFromText('大理丽江腾冲')).toEqual(['dali', 'lijiang', 'tengchong']);
  });
});
