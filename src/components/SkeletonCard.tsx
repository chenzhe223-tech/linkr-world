import { useRef, useState } from 'react';
import type { IntentSlot, LegMode, SkeletonLeg } from '../lib/types';
import {
  INTENT_SLOT_LABEL,
  LEG_MODE_LABEL,
  SCHEDULE_SOURCE_LABEL,
  isLegConfirmed,
  legTimeLabel,
  withService,
} from '../lib/skeleton';
import { querySchedule, type ScheduleOption } from '../lib/scheduleClient';

const SLOTS: IntentSlot[] = ['morning', 'noon', 'afternoon', 'evening', 'any'];
const MODES: LegMode[] = ['flight', 'train', 'drive', 'bus'];

interface Props {
  legs: SkeletonLeg[];
  onChange: (legs: SkeletonLeg[]) => void;
  /** 从愿望文本重新识别 */
  onReparse?: () => void;
  /** 是否识别到了骨架（用于空态文案） */
  detected?: boolean;
}

export default function SkeletonCard({ legs, onChange, onReparse, detected }: Props) {
  const requestId = useRef(0);
  const [query, setQuery] = useState<{
    key: string;
    busy: boolean;
    options: ScheduleOption[];
    note: string;
  } | null>(null);
  const queryKey = (leg: SkeletonLeg) =>
    JSON.stringify([leg.id, leg.mode, leg.from, leg.to, leg.dateISO]);

  const closeQuery = () => {
    requestId.current += 1;
    setQuery(null);
  };

  if (legs.length === 0) {
    return (
      <div className="sk-card" data-testid="skeleton-card">
        <div className="sk-head">
          <span className="sk-title">行程骨架</span>
          <span className="sk-hint">
            多段交通（比如"晚上飞昆明落脚、第二天再飞腾冲"）写在上面的描述里，这里会自动拆成行程段，再逐段挑真实班次
          </span>
        </div>
        {onReparse && (
          <button type="button" className="sk-reparse" onClick={onReparse} data-testid="skeleton-parse">
            从描述识别行程段
          </button>
        )}
        {detected === false && (
          <p className="sk-empty">
            还没识别到多段交通。若只是单城往返，可以不用管这里，直接生成即可。
          </p>
        )}
      </div>
    );
  }

  const patch = (id: string, next: Partial<SkeletonLeg>) => {
    onChange(legs.map((l) => (l.id === id ? { ...l, ...next } : l)));
  };

  const runQuery = async (leg: SkeletonLeg) => {
    const id = ++requestId.current;
    const key = queryKey(leg);
    setQuery({ key, busy: true, options: [], note: '' });
    const res = await querySchedule(leg.mode, leg.from, leg.to, leg.dateISO);
    if (id !== requestId.current) return;
    if (!res.ok) {
      setQuery({ key, busy: false, options: [], note: res.message });
      return;
    }
    // 意向时段优先：把符合时段的排前面，但不隐藏其它班次
    const ranked = res.options.slice().sort((a, b) => {
      const score = (o: ScheduleOption) => {
        if (leg.intentMin != null) {
          const m = Number(o.depISO.slice(11, 13)) * 60 + Number(o.depISO.slice(14, 16));
          return Math.abs(m - leg.intentMin);
        }
        const h = Number(o.depISO.slice(11, 13));
        if (leg.intentSlot === 'evening') return h >= 17 ? 0 : 100;
        if (leg.intentSlot === 'afternoon') return h >= 12 && h < 18 ? 0 : 100;
        if (leg.intentSlot === 'morning') return h < 12 ? 0 : 100;
        if (leg.intentSlot === 'noon') return Math.abs(h - 12);
        return 0;
      };
      return score(a) - score(b);
    });
    const sources = [...new Set(ranked.map(option => SCHEDULE_SOURCE_LABEL[option.source]))];
    setQuery({
      key,
      busy: false,
      options: ranked,
      note: `查到 ${ranked.length} 趟，数据来源：${sources.join('、')}${res.cached ? '（缓存）' : ''}`,
    });
  };

  return (
    <div className="sk-card" data-testid="skeleton-card">
      <div className="sk-head">
        <span className="sk-title">行程骨架</span>
        <span className="sk-hint">
          时刻只来自真实班次：选定后沿用该来源的出发和抵达时刻，没选的段标「待选班次」，不会替你编时间
        </span>
        {onReparse && (
          <button type="button" className="sk-reparse" onClick={onReparse} data-testid="skeleton-parse">
            重新识别
          </button>
        )}
      </div>

      <ul className="sk-list">
        {legs.map((leg, i) => {
          const confirmed = isLegConfirmed(leg);
          const currentQuery = query?.key === queryKey(leg) ? query : null;
          const list = currentQuery?.options ?? [];
          const open = !!currentQuery && !currentQuery.busy;
          return (
            <li key={leg.id} className={`sk-leg${confirmed ? ' is-locked' : ''}`} data-testid={`skeleton-leg-${i}`}>
              <div className="sk-leg-main">
                <span className="sk-route">
                  {leg.from} <span className="sk-arrow">→</span> {leg.to}
                </span>
                <span className="sk-date num">{leg.dateISO.slice(5).replace('-', '/')}</span>
                <span className={`sk-status${confirmed ? ' is-locked' : ' is-pending'}`}>
                  {legTimeLabel(leg)}
                </span>
                {confirmed && leg.service && (
                  <span className="sk-source">
                    {leg.service.carrier} · {SCHEDULE_SOURCE_LABEL[leg.service.source]}
                    {leg.service.verified ? '' : '（待复核）'}
                  </span>
                )}
                <button
                  type="button"
                  className="sk-btn"
                  data-testid={`skeleton-query-${i}`}
                  disabled={currentQuery?.busy}
                  onClick={() => (open ? closeQuery() : runQuery(leg))}
                >
                  {currentQuery?.busy ? '查询中…' : confirmed ? '换班次' : `查真实${LEG_MODE_LABEL[leg.mode]}`}
                </button>
                {confirmed && (
                  <button
                    type="button"
                    className="sk-btn sk-btn-quiet"
                    data-testid={`skeleton-clear-${i}`}
                    onClick={() => patch(leg.id, { service: null })}
                  >
                    清除
                  </button>
                )}
              </div>

              {/* 段内可编辑：方式 / 日期 / 时段 / 角色 */}
              <div className="sk-leg-edit">
                <select
                  className="sk-select"
                  aria-label="交通方式"
                  value={leg.mode}
                  onChange={(e) => patch(leg.id, { mode: e.target.value as LegMode, service: null })}
                >
                  {MODES.map((m) => (
                    <option key={m} value={m}>
                      {LEG_MODE_LABEL[m]}
                    </option>
                  ))}
                </select>
                <input
                  className="sk-date-input"
                  type="date"
                  aria-label="出发日期"
                  value={leg.dateISO}
                  onChange={(e) => patch(leg.id, { dateISO: e.target.value, service: null })}
                />
                <div className="sk-slots" role="group" aria-label="意向时段">
                  {SLOTS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="sk-slot"
                      aria-pressed={(leg.intentSlot ?? 'any') === s}
                      onClick={() => patch(leg.id, { intentSlot: s })}
                    >
                      {INTENT_SLOT_LABEL[s]}
                    </button>
                  ))}
                </div>
                <label className="sk-role">
                  <input
                    type="checkbox"
                    checked={leg.role === 'transit'}
                    onChange={(e) =>
                      patch(leg.id, { role: e.target.checked ? 'transit' : 'destination' })
                    }
                  />
                  只落脚（不排景点）
                </label>
                <button
                  type="button"
                  className="sk-btn sk-btn-quiet"
                  aria-label="删除这段"
                  onClick={() => onChange(legs.filter((l) => l.id !== leg.id))}
                >
                  删除
                </button>
              </div>

              {currentQuery?.note && list.length > 0 && <p className="sk-note">{currentQuery.note}</p>}

              {open && (
                <div className="sk-options" data-testid={`skeleton-options-${i}`}>
                  {list.length === 0 ? (
                    <p className="sk-option-empty">
                      {currentQuery?.note || '没有查到班次'}。你可以改日期 / 时段后再查，或保留「待选班次」——
                      规划会按意向时段排，但不会写死具体时间。
                    </p>
                  ) : (
                    <ul>
                      {list.slice(0, 16).map((o, j) => (
                        <li key={`${o.no}-${j}`}>
                          <button
                            type="button"
                            className="sk-option"
                            data-testid={`skeleton-option-${i}-${j}`}
                            onClick={() => {
                              onChange(legs.map((l) => (l.id === leg.id ? withService(l, o) : l)));
                              closeQuery();
                            }}
                          >
                            <span className="so-no">{o.no}</span>
                            <span className="so-time num">
                              {o.depISO.slice(11, 16)} → {o.arrISO.slice(11, 16)}
                              {o.depISO.slice(0, 10) !== o.arrISO.slice(0, 10) ? ' (+1)' : ''}
                            </span>
                            <span className="so-carrier">{o.carrier}</span>
                            <span className="so-dur">{o.durationText}</span>
                            <span className="so-stops">{o.stops ? o.via || `经停${o.stops}次` : leg.mode === 'flight' ? '直飞' : '直达'}</span>
                            <span className="so-ports num">
                              {o.fromCode}–{o.toCode}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
