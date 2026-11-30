import { useState } from 'react';
import { climateOfMonth, type CityInfo } from '../data/cities';
import type { TripMood } from '../lib/mood';
import { CityHero } from './Photo';

interface TravelMoodProps {
  city: CityInfo;
  mood: TripMood;
  /** 出发月份（1–12）：气温与穿搭口径统一跟它走 */
  month: number;
}

/**
 * 旅行情绪条：文艺主题 + 城市性格 + 旅行配色 + 穿搭建议。
 * 与首页输入的城市和愿望联动，进入工作台后始终可见。
 *
 * 2026-11-19 手机端排版改造：配色 / 穿搭属「非必要信息」，窄屏默认折叠，
 * 点标题展开；宽屏默认展开（内容一目了然，也保住测试读取的可见文案）。
 */
export function TravelMood({ city, mood, month }: TravelMoodProps) {
  const mc = climateOfMonth(city, month);
  // 窄屏默认收起、宽屏默认展开：只在首次挂载时定，之后跟随用户点击
  const [sideOpen, setSideOpen] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth > 768
  );

  return (
    <section className="mood-strip" aria-label="旅行主题与穿搭建议">
      <div className="mood-strip-inner">
        <div className="mood-main">
          <CityHero cityId={city.id}>
            <div className="hero-copy">
              <p className="hero-title">{city.slogan.title}</p>
              <p className="hero-sub">{city.slogan.sub}</p>
            </div>
          </CityHero>
          <p className="eyebrow">
            旅行主题 · Theme
            <span className="mood-where">
              {city.name} · {city.province} · {mc.month} 月 {mc.lowC}–{mc.highC}°C
            </span>
          </p>
          <p className="mood-headline">「{mood.themeLine}」</p>
          <p className="mood-sub">{city.intro}—— 城市性格：{city.character.join(' / ')}。</p>
        </div>

        <div className={`mood-side${sideOpen ? '' : ' is-folded'}`}>
          <button
            type="button"
            className="mood-side-toggle"
            aria-expanded={sideOpen}
            onClick={() => setSideOpen((v) => !v)}
          >
            <span>配色与穿搭</span>
            <span className="mood-side-arrow" aria-hidden>
              {sideOpen ? '−' : '+'}
            </span>
          </button>

          <div className="mood-side-grid">
            <div className="mood-block">
              <p className="mood-block-title">旅行配色 · Palette</p>
              <ul className="palette-row">
                {mood.palette.map((s) => (
                  <li key={s.hex} title={`${s.name} · ${s.use}`}>
                    <i style={{ background: s.hex }} aria-hidden="true" />
                    <span className="pl-name">{s.name}</span>
                    <span className="pl-use">{s.use}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mood-block">
              <p className="mood-block-title">穿搭建议 · Outfit</p>
              <p className="outfit-summary">{mood.outfit.summary}</p>
              <ul className="outfit-list">
                {mood.outfit.items.map((o) => (
                  <li key={o.piece}>
                    <b>{o.piece}</b>
                    <span>{o.detail}</span>
                  </li>
                ))}
              </ul>
              {mood.outfit.notes.length > 0 ? (
                <ul className="outfit-notes">
                  {mood.outfit.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
