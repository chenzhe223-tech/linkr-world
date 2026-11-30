// Link-R World — 一键生成行程规划图
//
// 版式参照旅行手账海报（2026-11-20 改版）：
//   满幅头图（城市链大标题 + 主题副标 + 日期/天数/点数/预算）
//   城市照片带（沿途每城一张，箭头相连）
//   左列 = 逐日卡片（照片 + Day 徽章 + 日期/交通 + 当日主题 + 地点）
//   右栏 = 行程路线图（城市级编号路线，省域全境取景，轮廓不裁切）+ 游玩建议
//   底部 = 真实照片带 + 品牌页脚
// 生成的是 DOM 海报（缩放适配屏幕）；「保存 PNG」用 html2canvas 导出。
//
// 地图为什么不再用在线静态图：静态图不返回 CORS 头，导出时必然污染画布，
// 只能先换成示意图再导 —— 结果就是「下载的行程图里地图区域是另一张图甚至空白」。
// 换成同源自绘 SVG 后，屏幕上与导出的 PNG 是同一张地图，渲染一致、不空白。
//
// 地图取景（2026-11-20 修复「地图显示不完整」）：
//   多城行程按「城市」打点（1..N 编号 + 顺序虚线），并把沿途各省全境
//   城市作为 framePoints 撑开取景 —— 省域轮廓完整可见、边缘不再被裁；
//   单城行程维持地点级打点（局部放大更实用）。

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CityInfo } from '../data/cities';
import { getCity } from '../data/cities';
import { ALL_CITIES } from '../data/citiesAll';
import { getPlace } from '../data/places';
import type { Trip } from '../lib/types';
import { ChinaMap } from './ChinaMap';
import { heroPhotoOf, photoOf } from './Photo';
import { dayItems, formatCNY, placesInTrip, sumCost } from '../lib/tripMath';
/** 行程内地点的最小视图（lib/types.Place），避免与 data/places.Place 耦合 */
type TPlace = { id: string; name: string; kind: string; lat: number; lng: number; }

interface TripPosterProps {
  trip: Trip;
  city: CityInfo;
  onClose: () => void;
  /** 打开 3D 纸雕路书（Paper Roadbook 3D） */
  onOpen3D?: () => void;
}

interface DayRow {
  label: string;
  dateLabel: string;
  weekday: string;
  moves: string[];
  stops: { name: string; place: TPlace }[];
  theme: string;
  cityId: string;
  photo?: string;
  more: number;
}

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function dateLabel(iso: string): { date: string; weekday: string } {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return { date: iso, weekday: '' };
  return {
    date: `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`,
    weekday: WEEK[d.getDay()] ?? '',
  };
}

/** 头图用完整日期：12月11日 */
function dateFull(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 游玩建议的图标（描边小图，随序号轮换） */
function TipIcon({ i }: { i: number }) {
  const common = {
    width: 22,
    height: 22,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  if (i % 4 === 0) {
    // 山
    return (
      <svg {...common} aria-hidden="true">
        <path d="M3 18 L9 8 L13 14 L16 9 L21 18 Z" />
      </svg>
    );
  }
  if (i % 4 === 1) {
    // 月
    return (
      <svg {...common} aria-hidden="true">
        <path d="M20 14.5A8 8 0 0 1 9.5 4 8.2 8.2 0 1 0 20 14.5Z" />
      </svg>
    );
  }
  if (i % 4 === 2) {
    // 指南针
    return (
      <svg {...common} aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" />
        <path d="M15 9 L13 13 L9 15 L11 11 Z" />
      </svg>
    );
  }
  // 叶
  return (
    <svg {...common} aria-hidden="true">
      <path d="M5 19 C 5 10, 11 5, 20 5 C 20 13, 15 19, 5 19 Z" />
      <path d="M5 19 C 9 15, 12 11, 16 8" />
    </svg>
  );
}

/** 小照片：加载失败/无图时回退首字块 */
function PhotoTile({
  src,
  alt,
  letter,
  className,
}: {
  src?: string;
  alt: string;
  letter: string;
  className: string;
}) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <span className={`${className} po-img-fallback`} aria-label={alt}>
        {letter}
      </span>
    );
  }
  return (
    <img className={className} src={src} alt={alt} onError={() => setFailed(true)} />
  );
}

export function TripPoster({ trip, city, onClose, onOpen3D }: TripPosterProps) {
  const posterRef = useRef<HTMLDivElement | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // ── 城市链（沿途城市，按到访顺序去重）─────────────────────────
  // 优先 journey.route（跳一跳多选 / AI 装入写入的多城链）；
  // 缺失时按行程块地点的城市归属按时序还原；再不行回落当前城市。
  const routeIds: string[] = useMemo(() => {
    const dedupe = (ids: Array<string | undefined>): string[] => {
      const out: string[] = [];
      for (const id of ids) {
        if (id && (out.length === 0 || out[out.length - 1] !== id)) out.push(id);
      }
      return out;
    };
    const fromJourney = dedupe(trip.journey?.route ?? []);
    if (fromJourney.length >= 2) return fromJourney;
    const fromPlaces = dedupe(trip.items.map((it) => getPlace(it.placeId)?.cityId));
    if (fromPlaces.length >= 2) return fromPlaces;
    return dedupe([fromJourney[0], fromPlaces[0], city.id]);
  }, [trip, city]);
  const routeCities = useMemo(
    () => routeIds.map((id) => getCity(id)).filter(Boolean) as CityInfo[],
    [routeIds]
  );
  const chainTitle = routeCities.map((c) => c.name).join(' → ');
  const provinces = Array.from(new Set(routeCities.map((c) => c.province)));
  const provinceLabel = provinces.slice(0, 2).join(' · ') || city.province;

  const rows: DayRow[] = useMemo(() => {
    return trip.days.map((d, i) => {
      // dayIndex 从 0 起：这里必须查 i（此前写成 i+1，海报 Day1 显示了第二天的块、Day2 恒为空）
      const items = dayItems(trip.items, i);
      const moves = items.map((it) => it.transit.mode).filter((m, idx, arr) => idx === 0 || m !== arr[idx - 1]);
      const stops = items
        .map((it) => {
          const place = placesInTrip(trip).find((p) => p.id === it.placeId);
          return place ? { name: place.name, place } : null;
        })
        .filter(Boolean) as { name: string; place: TPlace }[];
      const dl = dateLabel(d.date);
      // 当日所属城市：按第一个地点的归属判（多城行程逐日换城）
      const firstPlace = stops[0] ? getPlace(stops[0].place.id) : undefined;
      const dayCityId = firstPlace?.cityId ?? routeIds[0] ?? city.id;
      const dayCityName = getCity(dayCityId)?.name ?? city.name;
      return {
        label: `Day ${i + 1}`,
        dateLabel: dl.date,
        weekday: dl.weekday,
        moves: moves.slice(0, 2),
        stops,
        theme: `${dayCityName}·${d.theme}`,
        cityId: dayCityId,
        photo: (stops[0] ? photoOf(stops[0].place, dayCityId) : undefined) ?? heroPhotoOf(dayCityId),
        more: Math.max(0, stops.length - 4),
      };
    });
  }, [trip, routeIds, city]);

  const allPlaces = useMemo(() => {
    const seen = new Set<string>();
    const out: TPlace[] = [];
    rows.forEach((r) =>
      r.stops.forEach((s) => {
        if (!seen.has(s.place.id)) {
          seen.add(s.place.id);
          out.push(s.place);
        }
      })
    );
    return out;
  }, [rows]);

  // ── 地图打点：多城 = 城市级路线（1..N）；单城 = 地点级 ──────────
  const multiCity = routeCities.length >= 2;
  const mapPlaces = useMemo(() => {
    if (multiCity) {
      return routeCities.map((c) => ({ id: c.id, name: c.name, lat: c.lat, lng: c.lng }));
    }
    return allPlaces.map((p) => ({ id: p.id, name: p.name, lat: p.lat, lng: p.lng }));
  }, [multiCity, routeCities, allPlaces]);
  const mapStates = useMemo(() => {
    const st: Record<string, 'start' | 'planned' | 'end'> = {};
    mapPlaces.forEach((p, i) => {
      st[p.id] = i === 0 ? 'start' : i === mapPlaces.length - 1 ? 'end' : 'planned';
    });
    return st;
  }, [mapPlaces]);
  // 省域全境参照点：沿途各省全部城市撑开取景，轮廓完整不被裁
  const framePoints = useMemo(() => {
    const ps = new Set(provinces);
    return ALL_CITIES.filter((c) => ps.has(c.province)).map((c) => ({ lat: c.lat, lng: c.lng }));
  }, [provinces]);

  // ── 游玩建议：每城取一条真实可执行提示（地点库 tip 字段）────────
  const tips = useMemo(() => {
    const out: Array<{ city: string; text: string; color: string }> = [];
    for (const rc of routeCities) {
      if (out.length >= 4) break;
      let tipText = '';
      for (const r of rows) {
        for (const s of r.stops) {
          const full = getPlace(s.place.id);
          if (full?.cityId === rc.id && full.tip) {
            tipText = full.tip;
            break;
          }
        }
        if (tipText) break;
      }
      if (!tipText) tipText = rc.transport;
      out.push({ city: rc.name, text: tipText, color: rc.stateColor });
    }
    return out;
  }, [routeCities, rows]);

  // ── 城市带照片 ──────────────────────────────────────────────
  const cityChips = useMemo(() => {
    return routeCities.map((rc) => {
      let photo = heroPhotoOf(rc.id);
      if (!photo) {
        for (const r of rows) {
          for (const s of r.stops) {
            if (getPlace(s.place.id)?.cityId === rc.id) {
              photo = photoOf(s.place, rc.id);
              break;
            }
          }
          if (photo) break;
        }
      }
      return { id: rc.id, name: rc.name, photo, color: rc.stateColor };
    });
  }, [routeCities, rows]);

  const total = sumCost(trip.items);
  const startDate = dateFull(trip.startDate);
  const endDate = dateFull(trip.endDate ?? trip.startDate);
  const hero = heroPhotoOf(routeCities[0]?.id ?? city.id);

  // 打开时锁滚动 + ESC 关闭
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const savePng = async () => {
    if (!posterRef.current || saving) return;
    setSaving(true);
    setNote(null);
    try {
      const node = posterRef.current;
      if (!node) throw new Error('no node');
      const mod = await import('html2canvas');
      const html2canvas = mod.default ?? mod;
      const canvas = await html2canvas(node, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#F7F8FA',
        logging: false,
      });
      // file:// 下本机照片也会污染画布，异常在取数据时才抛出
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `LinkR-${city.name}-行程图.png`;
      a.click();
      setNote('已导出 PNG（地图为自研矢量底图，导出版与屏幕显示一致）');
    } catch {
      setNote('导出未成功：直接截屏这张行程图即可分享');
    } finally {
      setSaving(false);
    }
  };

  const dayPhotoLetters = rows.map((r) => (r.stops[0]?.name ?? r.theme).slice(0, 1));

  return createPortal(
    <>
    <div className="poster-mask" onClick={onClose} role="dialog" aria-label="行程规划图">
      <div className="poster-toolbar" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="poster-btn" onClick={savePng} disabled={saving}>
          {saving ? '生成中…' : '保存 PNG'}
        </button>
        {onOpen3D ? (
          <button
            type="button"
            className="poster-btn"
            data-testid="rb-poster-3d"
            onClick={onOpen3D}
            title="打开 3D 纸雕路书"
          >
            ✦ 3D 纸雕路书
          </button>
        ) : null}
        <button type="button" className="poster-btn ghost" onClick={onClose}>
          关闭
        </button>
        {note ? <span className="poster-note">{note}</span> : null}
      </div>
      <div className="poster-scroll" onClick={(e) => e.stopPropagation()}>
        <div className="poster" ref={posterRef}>
          {/* 满幅头图：城市链大标题 */}
          <div className="po-hero-band">
            {hero ? <img className="po-hero" src={hero} alt={city.name} /> : null}
            <div className="po-hero-scrim" aria-hidden="true" />
            <div className="po-hero-inner">
              <p className="po-eyebrow">
                LINK-R WORLD<span className="po-eyebrow-rule" />
                行程预览 · {trip.title}
              </p>
              <h2 className="po-title">{multiCity ? chainTitle : city.name}</h2>
              <p className="po-sub">
                {provinceLabel} {trip.days.length} 天{multiCity ? '连线' : ''} ·{' '}
                {routeCities
                  .map((c) => c.character?.[0])
                  .filter((w) => w && w !== '待探索')
                  .join(' · ') || trip.title}
              </p>
              <p className="po-meta">
                <span className="po-meta-i">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
                    <path d="M8 3v4M16 3v4M3.5 10h17" />
                  </svg>
                  {startDate} – {endDate}
                </span>
                <span className="po-meta-sep" />
                <span className="po-meta-i">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <circle cx="12" cy="12" r="8.5" />
                    <path d="M12 7.5V12l3 2.5" />
                  </svg>
                  {trip.days.length} 天 {Math.max(1, trip.days.length - 1)} 晚
                </span>
                <span className="po-meta-sep" />
                <span className="po-meta-i">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M12 21s-7-5.1-7-10a7 7 0 1 1 14 0c0 4.9-7 10-7 10Z" />
                    <circle cx="12" cy="11" r="2.6" />
                  </svg>
                  {trip.items.length} 个行程点 · 预算约 {formatCNY(total)}
                </span>
              </p>
            </div>
          </div>

          {/* 城市带：沿途每城一张 */}
          <div className="po-citystrip">
            {cityChips.map((cc, i) => (
              <div className="po-citychip" key={cc.id}>
                <PhotoTile
                  className="po-citychip-img"
                  src={cc.photo}
                  alt={cc.name}
                  letter={cc.name.slice(0, 1)}
                />
                <b>{cc.name}</b>
                {i < cityChips.length - 1 ? (
                  <span className="po-citychip-arrow" aria-hidden="true">›</span>
                ) : null}
              </div>
            ))}
          </div>

          <div className="po-body">
            {/* 左列：逐日卡片 */}
            <div className="po-days">
              {rows.map((r, i) => (
                <div className="po-day" key={r.label}>
                  <PhotoTile
                    className="po-day-photo"
                    src={r.photo}
                    alt={r.theme}
                    letter={dayPhotoLetters[i]}
                  />
                  <div className="po-day-main">
                    <p className="po-day-date">
                      <span className="po-day-chip">{r.label}</span>
                      {r.dateLabel} {r.weekday}
                      {r.moves.length ? <span className="po-day-moves"> · {r.moves.join(' + ')}</span> : null}
                    </p>
                    <h4 className="po-day-theme">{r.theme}</h4>
                    <ul>
                      {r.stops.slice(0, 4).map((s, j) => (
                        <li key={`${r.label}-${j}`}>
                          <i
                            className="po-dot"
                            style={{ background: i % 2 === 0 ? '#0B3A5B' : '#C8862F' }}
                          />
                          {s.name}
                        </li>
                      ))}
                    </ul>
                    {r.more > 0 ? <p className="po-day-more">另有 {r.more} 处</p> : null}
                  </div>
                </div>
              ))}
            </div>

            {/* 右栏：行程路线图 + 游玩建议 */}
            <div className="po-mapcol">
              <div className="po-map">
                <p className="po-map-head">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M12 21s-7-5.1-7-10a7 7 0 1 1 14 0c0 4.9-7 10-7 10Z" />
                    <circle cx="12" cy="11" r="2.6" />
                  </svg>
                  {multiCity ? '行程路线' : '行程地图'} · {provinceLabel}
                </p>
                <ChinaMap
                  places={mapPlaces}
                  states={mapStates as Record<string, import('./ChinaMap').MapPinState>}
                  variant="poster"
                  links
                  legend={false}
                  framePoints={framePoints}
                  caption={`${provinceLabel} · ${multiCity ? `${routeCities.length} 城连线` : `${allPlaces.length} 个地点`}`}
                />
              </div>
              {tips.length > 0 ? (
                <div className="po-tips">
                  <p className="po-tips-head">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M9 18h6M10 21h4M12 3a6.2 6.2 0 0 1 4 11c-.8.7-1 1.3-1 2H9c0-.8-.3-1.4-1-2A6.2 6.2 0 0 1 12 3Z" />
                    </svg>
                    游玩建议
                  </p>
                  <ul>
                    {tips.map((t, i) => (
                      <li className="po-tip" key={t.city}>
                        <span className="po-tip-icon" style={{ color: t.color, background: `${t.color}1a` }}>
                          <TipIcon i={i} />
                        </span>
                        <p>{t.text}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>

          {/* 底部真实照片带 */}
          <div className="po-strip">
            {rows
              .flatMap((r) => r.stops.slice(0, 1).map((s) => ({ ...s, day: r.label })))
              .concat(allPlaces.slice(0, 2).map((p) => ({ name: p.name, place: p, day: '' })))
              .filter((x, i, arr) => arr.findIndex((y) => y.place.id === x.place.id) === i)
              .slice(0, 6)
              .map((s) => {
                const sCityId = getPlace(s.place.id)?.cityId ?? city.id;
                const photo = photoOf(s.place, sCityId) ?? heroPhotoOf(sCityId);
                return (
                  <figure key={s.place.id}>
                    {photo ? (
                      <img src={photo} alt={s.name} />
                    ) : (
                      <span className="po-strip-fallback">{s.name.slice(0, 1)}</span>
                    )}
                    <figcaption>{s.name}</figcaption>
                    <em>{s.day}</em>
                  </figure>
                );
              })}
          </div>

          <p className="po-foot">
            LINK-R WORLD · 连接世界，重见此地 —— {provinceLabel} ·{' '}
            {multiCity ? chainTitle : city.name} · 行程以当日官方公示为准
          </p>
        </div>
      </div>
    </div>
    </>,
    document.body
  );
}
