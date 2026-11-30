// Link-R World — AI 全量行程建议面板（DeepSeek）
//
// 渲染 requestAiPlans 的产出：每次固定三档方案（性价比版 / 舒适版 / 轻松畅游版），
// 每档完整覆盖往返交通 / 当地交通 / 逐日行程（景点·美食·文化·深度体验·文创）。
// 配图口径：只有知名景点（landmark/museum/park/temple/garden/street）配真实照片，
// 商业店铺类（餐饮/书店/市集/酒吧等）不上图——见 aiPlan.attractionPhotoFor。

import { useState } from 'react';
import type { AiPlan, AiPlanBlock, AiPick, AiPlanTier } from '../lib/aiPlan';
import {
  AI_BLOCK_LABEL,
  AI_TIERS,
  attractionPhotoFor,
  getAiKey,
  setAiKey,
  hasAiKey,
} from '../lib/aiPlan';

interface AiPlanPanelProps {
  /** 三档方案（key = value/comfort/relax，某档失败可为 null） */
  plans: Record<AiPlanTier, AiPlan | null>;
  /** 分档错误（某档失败不影响其他档展示） */
  errors?: Partial<Record<AiPlanTier, string>>;
  loading: boolean;
  error: string | null;
  /** 重新 / 开始生成（一次重跑三档） */
  onRun: () => void;
  /** 按本档 AI 建议成稿（逐日行程 + 行程图按建议分析、组织、成稿） */
  onAdoptPlan?: (plan: AiPlan, tier: AiPlanTier) => void;
  /** 当前返程方案（高亮「返程双方案」里对应的那条） */
  returnPlan?: 'workday' | 'flexible';
}

/** 块类型 → 语义色（与五 R 低饱和度调性一致） */
const TYPE_COLOR: Record<AiPlanBlock['type'], string> = {
  attraction: '#0B3A5B',
  food: '#C8862F',
  culture: '#7C5A82',
  deep: '#4F7F78',
  creative: '#46628A',
  transit: '#5a6672',
  rest: '#8a94a0',
};

function SlotLabel({ slot }: { slot: AiPlanBlock['slot'] }) {
  return (
    <span className="ai-slot">
      {slot === 'morning' ? '上午' : slot === 'afternoon' ? '下午' : '晚上'}
    </span>
  );
}

function BlockRow({ b }: { b: AiPlanBlock }) {
  const photo = b.type === 'attraction' ? attractionPhotoFor(b.title) : undefined;
  return (
    <li className="ai-block" data-type={b.type} data-testid="ai-block">
      {photo ? (
        <img className="ai-block-photo" src={photo} alt={b.title} loading="lazy" />
      ) : null}
      <div className="ai-block-main">
        <p className="ai-block-head">
          <SlotLabel slot={b.slot} />
          <span className="ai-block-time">{b.time}</span>
          <span className="ai-badge" style={{ background: TYPE_COLOR[b.type] }}>
            {AI_BLOCK_LABEL[b.type]}
          </span>
          <b className="ai-block-title">{b.title}</b>
        </p>
        {b.desc ? <p className="ai-block-desc">{b.desc}</p> : null}
        <p className="ai-block-meta">
          {b.transport ? <span>交通 · {b.transport}</span> : null}
          {b.cost ? <span>花费 · {b.cost}</span> : null}
          {b.tip ? <span>提示 · {b.tip}</span> : null}
        </p>
      </div>
    </li>
  );
}

function PickList({ label, testid, picks }: { label: string; testid: string; picks: AiPick[] }) {
  if (picks.length === 0) return null;
  return (
    <section className="ai-lab" data-testid={testid}>
      <h3>{label}</h3>
      <ul>
        {picks.map((p, i) => (
          <li key={`${p.name}-${i}`}>
            <b>{p.name}</b>
            {p.desc ? <p>{p.desc}</p> : null}
            {p.where ? <p className="ai-lab-where">建议去处 · {p.where}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AiPlanPanel({
  plans,
  errors = {},
  loading,
  error,
  onRun,
  onAdoptPlan,
  returnPlan = 'workday',
}: AiPlanPanelProps) {
  const [keyOpen, setKeyOpen] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [keySaved, setKeySaved] = useState(false);
  const [activeTier, setActiveTier] = useState<AiPlanTier>('comfort');

  const saveKey = () => {
    setAiKey(keyDraft);
    setKeySaved(true);
    setKeyOpen(false);
    if (keyDraft.trim()) onRun();
  };

  const plan = plans[activeTier] ?? null;
  const tierDef = AI_TIERS.find((t) => t.id === activeTier) ?? AI_TIERS[0];
  const tierError = errors[activeTier] ?? null;
  const anyPlan = AI_TIERS.some((t) => plans[t.id]);

  return (
    <section className="ai-plan" data-testid="ai-plan" aria-label="AI 全量行程建议">
      <div className="ai-plan-head">
        <div>
          <p className="eyebrow">AI 全量行程建议 · DEEPSEEK</p>
          <h2>
            {anyPlan ? `三档方案 · ${tierDef.label}` : '一句话愿望，展开成三档全量行程'}
          </h2>
          <p className="ai-plan-sub">
            每档覆盖往返与当地交通、景点、美食、文化、体验、文创；逐日行程与行程图按建议成稿；返程给「工作日 / 时间随意」双方案。
          </p>
        </div>
        <div className="ai-plan-actions">
          <button
            type="button"
            className="btn-ai"
            data-testid="ai-run"
            onClick={onRun}
            disabled={loading}
          >
            {loading ? '三档并行规划中…' : anyPlan ? '重新生成三档' : '生成 AI 三档建议'}
          </button>
          <button
            type="button"
            className="btn-link"
            data-testid="ai-key-toggle"
            onClick={() => {
              setKeyDraft(getAiKey());
              setKeySaved(false);
              setKeyOpen((v) => !v);
            }}
          >
            {hasAiKey() ? 'Key 设置' : '配置 API Key'}
          </button>
        </div>
      </div>

      {keyOpen ? (
        <div className="ai-key-setup" data-testid="ai-key-setup">
          <p>
            DeepSeek API Key 只保存在你自己的浏览器（localStorage）；不填则使用内置
            Key。获取：platform.deepseek.com → API keys。
          </p>
          <div className="ai-key-row">
            <input
              type="password"
              className="wm-input"
              data-testid="ai-key-input"
              value={keyDraft}
              placeholder="sk-…"
              onChange={(e) => setKeyDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveKey();
              }}
            />
            <button type="button" className="btn-ai" onClick={saveKey}>
              保存并生成
            </button>
          </div>
        </div>
      ) : null}
      {keySaved && !keyOpen ? (
        <p className="ai-key-saved" role="status">
          API Key 已保存在本机浏览器。
        </p>
      ) : null}

      {loading ? (
        <div className="ai-loading" role="status" aria-live="polite" data-testid="ai-loading">
          <p className="ai-loading-line">
            DeepSeek 正在并行排三档方案（性价比 / 舒适 / 轻松畅游）：往返交通 →
            城际与当地交通 → 逐日景点与体验 → 美食 / 文化 / 深度体验 / 文创清单…
          </p>
          <div className="ai-skeleton" aria-hidden="true">
            <span /><span /><span />
          </div>
        </div>
      ) : null}

      {error && !loading ? (
        <div className="ai-error" role="alert" data-testid="ai-error">
          <p>{error}</p>
          <button type="button" className="btn-ai" onClick={onRun}>
            重试
          </button>
        </div>
      ) : null}

      {anyPlan && !loading ? (
        <div className="ai-body" data-testid="ai-body">
          {/* 三档切换。刻意不用 role="tab"：页面里的 role="tab" 只属于「按天切换」的日期标签 */}
          <div className="ai-tier-tabs" role="group" aria-label="方案档位">
            {AI_TIERS.map((t) => {
              const has = !!plans[t.id];
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={activeTier === t.id}
                  className={`ai-tier-tab${activeTier === t.id ? ' is-active' : ''}${has ? '' : ' is-missing'}`}
                  data-testid={`ai-tier-${t.id}`}
                  onClick={() => setActiveTier(t.id)}
                >
                  <b>{t.label}</b>
                  <span>{has ? t.sub : '本档未生成'}</span>
                </button>
              );
            })}
          </div>

          {tierError ? (
            <div className="ai-error" role="alert" data-testid="ai-tier-error">
              <p>
                {tierDef.label}生成失败：{tierError}
              </p>
              <button type="button" className="btn-ai" onClick={onRun}>
                重试三档
              </button>
            </div>
          ) : null}

          {plan ? (
            <>
              <h3 className="ai-plan-title" data-testid="ai-plan-title">{plan.title}</h3>
              {plan.model ? (
                <p className="ai-model-note">
                  档位 · {tierDef.label} ｜ 模型 · {plan.model}（真实 DeepSeek 生成）
                </p>
              ) : null}
              {plan.budgetHint ? (
                <p className="ai-budget-hint" data-testid="ai-budget-hint">
                  {plan.budgetHint}
                </p>
              ) : null}
              {plan.overview ? <p className="ai-overview">{plan.overview}</p> : null}

              {(plan.transport.outbound || plan.transport.return || plan.transport.local ||
                plan.transport.intercity.length > 0) && (
                <section className="ai-transport" data-testid="ai-transport">
                  <h3>交通</h3>
                  {plan.transport.outbound ? (
                    <p className="ai-t-row">
                      <span className="ai-t-tag">往返 · 去程</span>
                      {plan.transport.outbound}
                    </p>
                  ) : null}
                  {/* 返程双方案：工作日（赶周一 9 点上班）/ 时间随意，两条都给、可对比 */}
                  <div className="ai-returns" data-testid="ai-returns">
                    {plan.transport.returns.map((r) => (
                      <p
                        key={r.mode}
                        className={`ai-t-row ai-return-card${returnPlan === r.mode ? ' is-active' : ''}`}
                        data-testid={`ai-return-${r.mode}`}
                      >
                        <span className="ai-t-tag">
                          返程 · {r.label}
                          {returnPlan === r.mode ? '（当前按此排布）' : ''}
                        </span>
                        {r.desc}
                      </p>
                    ))}
                  </div>
                  {plan.transport.returns.length === 0 && plan.transport.return ? (
                    <p className="ai-t-row">
                      <span className="ai-t-tag">往返 · 返程</span>
                      {plan.transport.return}
                    </p>
                  ) : null}
                  {plan.transport.intercity.map((leg, i) => (
                    <p className="ai-t-row" key={`${leg.from}-${leg.to}-${i}`}>
                      <span className="ai-t-tag">
                        城际 · {leg.from} → {leg.to}
                      </span>
                      {[leg.mode, leg.duration, leg.cost, leg.note].filter(Boolean).join(' · ')}
                    </p>
                  ))}
                  {plan.transport.local ? (
                    <p className="ai-t-row">
                      <span className="ai-t-tag">当地交通</span>
                      {plan.transport.local}
                    </p>
                  ) : null}
                </section>
              )}

              {plan && onAdoptPlan ? (
                <div className="ai-adopt">
                  <button
                    type="button"
                    className="btn-ai"
                    data-testid="ai-adopt"
                    onClick={() => onAdoptPlan(plan, activeTier)}
                  >
                    按本档 AI 建议成稿（逐日行程 · 行程图）
                  </button>
                </div>
              ) : null}

              <section className="ai-days" data-testid="ai-days">
                <h3>逐日行程</h3>
                {plan.days.map((d) => (
                  <article className="ai-day" key={d.day} data-testid="ai-day">
                    <header>
                      <b>
                        D{d.day}
                        {d.city ? ` · ${d.city}` : ''}
                      </b>
                      <span>{d.theme}</span>
                    </header>
                    {d.localTransport ? (
                      <p className="ai-day-transport">当日交通 · {d.localTransport}</p>
                    ) : null}
                    <ul>
                      {d.blocks.map((b, i) => (
                        <BlockRow b={b} key={`${d.day}-${i}`} />
                      ))}
                    </ul>
                  </article>
                ))}
              </section>

              <div className="ai-labs">
                <PickList label="美食" testid="ai-food" picks={plan.food} />
                <PickList label="文化" testid="ai-culture" picks={plan.culture} />
                <PickList label="深度体验" testid="ai-deep" picks={plan.deep} />
                <PickList label="文创" testid="ai-creative" picks={plan.creative} />
              </div>

              {plan.tips.length > 0 ? (
                <section className="ai-tips" data-testid="ai-tips">
                  <h3>实用提示</h3>
                  <ul>
                    {plan.tips.map((t, i) => (
                      <li key={i}>{t}</li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <p className="ai-footnote">
                由 DeepSeek 生成 · 票价与开放时间以官方公示为准 · 配图仅知名景点，商业店铺不上图。
              </p>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
