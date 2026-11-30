import { useState, type ChangeEvent } from 'react';
import type { CityInfo } from '../data/cities';
import type { DateIssue } from '../lib/consistency';
import type { ReturnPlan, SkeletonLeg } from '../lib/types';
import SkeletonCard from './SkeletonCard';

export interface QuickChip {
  key: string;
  label: string;
}

export const QUICK_CHIPS: QuickChip[] = [
  { key: '独行', label: '独行' },
  { key: '慢节奏', label: '慢节奏' },
  { key: '亲子游', label: '亲子游' },
  { key: '带父母旅行', label: '带父母旅行' },
  { key: '书店与咖啡', label: '书店与咖啡' },
  { key: '美术馆与展览', label: '美术馆与展览' },
  { key: '夜市', label: '夜市' },
  { key: '茶山与徒步', label: '茶山与徒步' },
];

/** 出发时段选项（去程班次按此排） */
export const DEPART_SLOTS: Array<{ key: 'auto' | 'morning' | 'afternoon' | 'evening'; label: string }> = [
  { key: 'auto', label: '推荐' },
  { key: 'morning', label: '上午' },
  { key: 'afternoon', label: '下午' },
  { key: 'evening', label: '傍晚' },
];

/** 返程方案双选（两种方案都会在 AI 建议里对比给出） */
export const RETURN_PLANS: Array<{ key: ReturnPlan; label: string; sub: string }> = [
  { key: 'workday', label: '工作日返程', sub: '赶周一 9 点上班' },
  { key: 'flexible', label: '时间随意', sub: '不赶上班' },
];

/** 自定义标签的本地存储键（跨会话保留用户自己加的标签） */
const CUSTOM_CHIPS_KEY = 'lrw-custom-chips';
const MAX_CUSTOM_CHIPS = 12;

function loadCustomChips(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_CHIPS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.trim()).slice(0, MAX_CUSTOM_CHIPS) : [];
  } catch {
    return [];
  }
}

export const EXAMPLE_PROMPT =
  '4 月一个人去玩 5 天，想逛书店、吃当地小馆，不赶路。';

export const GEN_STEPS_BASE = [
  '读取你的旅行愿望',
  '对齐出发时段与到离时间',
  'AI 全量建议生成中（三档并行）',
  '分析、组织逐日行程稿',
  '行程图与时间账成稿',
];

interface TripPromptProps {
  value: string;
  onChange: (v: string) => void;
  chips: string[];
  onToggleChip: (key: string) => void;
  onGenerate: () => void;
  onUseExample: () => void;
  generating: boolean;
  genStep: number;
  error: string | null;
  city: CityInfo;
  /** 出发地 / 出发日期（显式字段） */
  origin: string;
  onOriginChange: (v: string) => void;
  startDate: string;
  onStartDateChange: (v: string) => void;
  /** 出发时段（去程班次按此排） */
  departSlot: 'auto' | 'morning' | 'afternoon' | 'evening';
  onDepartSlotChange: (v: 'auto' | 'morning' | 'afternoon' | 'evening') => void;
  /** 抵达首站 / 离开末站的预计时间（"HH:MM"，可空） */
  arriveTime: string;
  onArriveTimeChange: (v: string) => void;
  leaveTime: string;
  onLeaveTimeChange: (v: string) => void;
  /** 返程方案：工作日（赶周一上班）/ 时间随意 */
  returnPlan: ReturnPlan;
  onReturnPlanChange: (v: ReturnPlan) => void;
  /** 年龄（选填）：节奏与体验按年纪微调 */
  age: string;
  onAgeChange: (v: string) => void;
  /** 从愿望文字里实时识别出的天数 / 日期 */
  daysHint: number | null;
  dateHint: string | null;
  /** 口径一致性：愿望与日期/天数矛盾时的提示卡（可一键修正或否决） */
  dateIssue?: DateIssue | null;
  onApplyDateFix?: () => void;
  onIgnoreDateFix?: () => void;
  /** 行程骨架：多段交通（意向 + 真实班次），是 AI 生成前的唯一交通依据 */
  legs: SkeletonLeg[];
  onLegsChange: (legs: SkeletonLeg[]) => void;
  onReparseLegs: () => void;
  /** 是否已从描述识别出多段交通 */
  skeletonDetected: boolean;
}

export function TripPrompt({
  value,
  onChange,
  chips,
  onToggleChip,
  onGenerate,
  onUseExample,
  generating,
  genStep,
  error,
  city,
  origin,
  onOriginChange,
  startDate,
  onStartDateChange,
  departSlot,
  onDepartSlotChange,
  arriveTime,
  onArriveTimeChange,
  leaveTime,
  onLeaveTimeChange,
  returnPlan,
  onReturnPlanChange,
  age,
  onAgeChange,
  daysHint,
  dateHint,
  dateIssue,
  onApplyDateFix,
  onIgnoreDateFix,
  legs,
  onLegsChange,
  onReparseLegs,
  skeletonDetected,
}: TripPromptProps) {
  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value);
  const canSubmit = !generating && (value.trim().length > 0 || chips.length > 0);
  const genSteps = [`读取你的旅行愿望`, `对齐${city.name}的时段与到离时间`, ...GEN_STEPS_BASE.slice(2)];

  // 自定义标签：用户自己加，本地保留，点了即刻生效（和内置标签同一套逻辑）
  const [customChips, setCustomChips] = useState<string[]>(loadCustomChips);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');

  const addCustomChip = () => {
    const label = draft.trim().replace(/\s+/g, ' ').slice(0, 12);
    if (!label) {
      setAdding(false);
      setDraft('');
      return;
    }
    const next = customChips.includes(label) ? customChips : [...customChips, label].slice(-MAX_CUSTOM_CHIPS);
    setCustomChips(next);
    try {
      localStorage.setItem(CUSTOM_CHIPS_KEY, JSON.stringify(next));
    } catch {
      /* 存不进就不存，不影响本次使用 */
    }
    if (!chips.includes(label)) onToggleChip(label);
    setDraft('');
    setAdding(false);
  };

  return (
    <section className="departure" aria-labelledby="departure-label">
      <div className="departure-label">
        <p className="eyebrow on-blue" id="departure-label">
          出发台 · {city.name}
        </p>
        <button
          type="button"
          className="btn-link on-dark"
          onClick={onUseExample}
        >
          用示例句
        </button>
      </div>

      {/* 出发地 / 出发日期 / 天数：写几天就排几天，写哪天出发就从哪天开始排 */}
      <div className="trip-fields">
        <div className="field">
          <label htmlFor="tp-origin">出发地</label>
          <input
            id="tp-origin"
            value={origin}
            onChange={(e) => onOriginChange(e.target.value)}
            placeholder="例如：杭州"
          />
        </div>
        <div className="field">
          <label htmlFor="tp-date">出发日期</label>
          <input
            id="tp-date"
            type="date"
            value={startDate || dateHint || ''}
            onChange={(e) => onStartDateChange(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="tp-days">天数</label>
          <input id="tp-days" value={daysHint ? `${daysHint} 天` : '按文字识别'} readOnly />
        </div>
        <div className="field">
          <label htmlFor="tp-age">年龄（选填）</label>
          <input
            id="tp-age"
            type="number"
            min={1}
            max={99}
            value={age}
            onChange={(e) => onAgeChange(e.target.value)}
            placeholder="个性化节奏用"
          />
        </div>
      </div>

      {/* 出发时段 + 抵达 / 离开预计时间：AI 据此把第一天与末日排准 */}
      <div className="trip-fields trip-fields-bound">
        <div className="field">
          <label id="tp-slot-label">出发时段</label>
          <div className="slot-chips" role="group" aria-labelledby="tp-slot-label">
            {DEPART_SLOTS.map((s) => (
              <button
                key={s.key}
                type="button"
                className="quick-chip"
                aria-pressed={departSlot === s.key}
                data-testid={`depart-slot-${s.key}`}
                onClick={() => onDepartSlotChange(s.key)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="tp-arrive">抵达时间 · 首站</label>
          <input
            id="tp-arrive"
            type="time"
            value={arriveTime}
            onChange={(e) => onArriveTimeChange(e.target.value)}
            data-testid="arrive-time"
          />
        </div>
        <div className="field">
          <label htmlFor="tp-leave">离开时间 · 末站</label>
          <input
            id="tp-leave"
            type="time"
            value={leaveTime}
            onChange={(e) => onLeaveTimeChange(e.target.value)}
            data-testid="leave-time"
          />
        </div>
      </div>

      {/* 返程方案：两种方案都会在 AI 建议里对比给出，这里选按哪种排布 */}
      <div className="return-plan-row" role="group" aria-label="返程方案">
        <span className="rp-label">返程方案</span>
        {RETURN_PLANS.map((p) => (
          <button
            key={p.key}
            type="button"
            className="quick-chip"
            aria-pressed={returnPlan === p.key}
            data-testid={`return-plan-${p.key}`}
            onClick={() => onReturnPlanChange(p.key)}
            title={`${p.label} · ${p.sub}`}
          >
            {p.label} · {p.sub}
          </button>
        ))}
        <span className="rp-note">两种方案 AI 都会给，可对比选择</span>
      </div>

      <label htmlFor="wish" className="sr-only">
        写下你的旅行愿望
      </label>
      <textarea
        id="wish"
        value={value}
        onChange={handleChange}
        placeholder={`用一句自然语言写下：几月几号去${city.name}、玩几天、和谁、什么节奏、想做什么。写几天就排几天。`}
        aria-describedby={error ? 'wish-error' : undefined}
        aria-invalid={error ? true : undefined}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canSubmit) {
            e.preventDefault();
            onGenerate();
          }
        }}
      />

      <div className="quick-row" role="group" aria-label="快捷偏好">
        {QUICK_CHIPS.map((c) => (
          <button
            key={c.key}
            type="button"
            className="quick-chip"
            aria-pressed={chips.includes(c.key)}
            onClick={() => onToggleChip(c.key)}
          >
            {c.label}
          </button>
        ))}
        {customChips.map((label) => (
          <button
            key={`custom-${label}`}
            type="button"
            className="quick-chip is-custom"
            aria-pressed={chips.includes(label)}
            onClick={() => onToggleChip(label)}
            title="自定义标签，点击选用 / 取消"
          >
            {label}
          </button>
        ))}
        {adding ? (
          <input
            type="text"
            className="quick-add-input"
            value={draft}
            autoFocus
            maxLength={12}
            placeholder="输入标签，回车确认"
            aria-label="自定义标签"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={addCustomChip}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addCustomChip();
              }
              if (e.key === 'Escape') {
                setDraft('');
                setAdding(false);
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="quick-chip quick-add"
            onClick={() => setAdding(true)}
            title="加一个你自己的标签"
          >
            ＋ 自定义
          </button>
        )}
      </div>

      {/* 行程骨架：多段交通先定段、再挑真实班次；没挑的段只标「待选班次」 */}
      <SkeletonCard
        legs={legs}
        onChange={onLegsChange}
        onReparse={onReparseLegs}
        detected={skeletonDetected}
      />

      <div className="actions">
        <button
          type="button"
          className="btn btn-primary"
          data-testid="ai-plan-btn"
          onClick={onGenerate}
          disabled={generating}
          aria-disabled={generating}
          title="AI 全量建议成稿：往返交通 · 当地交通 · 景点 · 美食 · 文化 · 深度体验 · 文创，逐日行程与行程图按建议组织成稿"
        >
          {generating ? 'AI 生成中…' : `AI 生成${city.name}行程`}
        </button>
        <span className="actions-note">
          {generating
            ? '请稍候，生成中按钮不可重复点击'
            : '逐日行程与行程图按 AI 全量建议分析、组织、成稿；返程给工作日 / 随意双方案。'}
        </span>
      </div>

      {error ? (
        <p className="field-error" id="wish-error" role="alert">
          {error}
        </p>
      ) : null}

      {/* 口径矛盾提示：先讲清矛盾，再给一键修正；用户也可以坚持原口径 */}
      {dateIssue && !generating ? (
        <div className="date-issue" role="alert" data-testid="date-issue">
          <p className="date-issue-title">前后矛盾了，先对一下口径</p>
          <p className="date-issue-msg">{dateIssue.message}</p>
          <div className="date-issue-actions">
            <button type="button" className="btn-primary" onClick={onApplyDateFix}>
              {dateIssue.fixLabel}
            </button>
            <button type="button" className="btn-link" onClick={onIgnoreDateFix}>
              仍按当前日期生成
            </button>
          </div>
        </div>
      ) : null}

      {generating ? (
        <div className="gen-status" role="status" aria-live="polite">
          <p className="eyebrow on-blue">AI 工作状态</p>
          <ul className="gen-steps">
            {genSteps.map((s, i) => (
              <li
                key={s}
                className={i < genStep ? 'is-done' : i === genStep ? 'is-active' : ''}
              >
                <span className="marker">{i < genStep ? '✓' : i === genStep ? '›' : '·'}</span>
                <span>{s}</span>
              </li>
            ))}
          </ul>
          <div className="gen-bar" aria-hidden="true">
            <i style={{ width: `${Math.round((genStep / genSteps.length) * 100)}%` }} />
          </div>
        </div>
      ) : null}
    </section>
  );
}
