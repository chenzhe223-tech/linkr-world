// Link-R World — 行程地图：腾讯地图真实底图 + 自研离线示意底图（双模式）
//
// 2026-11-19 按地图合规要求切换到腾讯地图（GL JS · 无密钥代理模式）：
//   · SDK 从官方 CDN 加载（URL 不带 key），请求走 WorkBuddy 运行时代理
//     （_TMapSecurityConfig，占位符原样保留在产物里），前端零密钥；
//   · 不使用 mapStyleId（未激活的样式会把底图刷成灰板）；
//   · 领土要素（国界 / 台湾 / 南海诸岛）由腾讯官方底图保证，附图仍按国家
//     地图惯例保留「南海诸岛」小图；虚线只表示相对位置与顺序，不是导航路线。
//
// 双模式与降级：
//   · SDK 可用 → 腾讯矢量底图；节点/连线/跳跃小旅行家是 DOM 覆盖层，
//     用 map.projectToContainer 把经纬度实时投影成容器像素（pan/zoom/resize 跟随）；
//   · SDK 不可用（离线 / 超时 / 海报导出）→ 回落随包发布的自研 SVG 示意底图，
//     节点用同一套百分比定位 —— 任何一环失败地图区都不会空白。
//
// 硬规矩（两种模式一致）：
//   · 地点一律按经纬度定位；没有可靠坐标的不硬放，改在脚注点名提示；
//   · 连线只画成虚线，明确标注为「相对位置与顺序示意」，绝不伪装成真实道路路线。

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CHINA_BOX,
  CHINA_GEO_READY,
  CN_GEO_SOURCE,
  KX,
  LAND_PATHS,
  NINE_DASH_PATHS,
  PROJECTION_NOTE,
  PROVINCE_PATHS,
  SOUTH_SEA_BOX,
  bboxOfPoints,
  boxToView,
  graticuleFor,
  latLngToPercent,
  pickVisibleLabels,
  type GeoBox,
  type ViewBox,
} from '../lib/chinaMap';

/** 地图上的一个地点（与行程共用同一份地点数据） */
export interface MapPlace {
  id: string;
  name: string;
  /** 缺坐标的地点不硬放，只在脚注提示 */
  lat?: number | null;
  lng?: number | null;
  /** 一句话信息（点击后展示） */
  note?: string;
}

export type MapPinState = 'start' | 'current' | 'planned' | 'visited' | 'end' | 'explore';

export const MAP_STATE_LABEL: Record<MapPinState, string> = {
  start: '起点',
  current: '当前',
  planned: '计划中',
  visited: '已到过',
  end: '终点',
  explore: '待探索',
};

/** 判断「行程是否集中在一处」的阈值（经纬度跨度） */
const LOCAL_SPAN_MAX = 12;
/** 局部图的取景最小跨度（约 10km）：2026-11-19 收紧，密集点不再缩成一小团 */
const LOCAL_MIN_SPAN = 0.09;

interface ChinaMapProps {
  places: MapPlace[];
  /** 每个地点的状态；未给出的按 起点 / 终点 / 计划中 推断 */
  states?: Record<string, MapPinState>;
  activeId?: string | null;
  onSelect?: (id: string) => void;
  /** 顺序连线（虚线，相对位置示意） */
  links?: boolean;
  /** 只给前 N 个节点连线（首页探索用：走过的路才画出来） */
  linkCount?: number;
  /** 显示状态图例 */
  legend?: boolean;
  /** 左上角小标题 */
  caption?: string;
  /** 主图若是局部放大，左上角补一句「某某」 */
  focusLabel?: string;
  /** 强制全国视图（首页探索用） */
  forceWholeCountry?: boolean;
  /** 只参与取景、不打点的参照坐标（海报：把省域全境纳入画面，轮廓不被裁） */
  framePoints?: Array<{ lat: number; lng: number }>;
  /** 跳跃的小旅行家停在哪个地点（首页探索用） */
  hopperId?: string | null;
  /** 小旅行家每次移动时重播弹跳动画用（换值即重播） */
  hopToken?: number;
  variant?: 'workbench' | 'poster' | 'stage';
  className?: string;
}

interface Pin {
  place: MapPlace;
  lat: number;
  lng: number;
  state: MapPinState;
  index: number;
  left: number;
  top: number;
}

/* ── 腾讯地图 SDK：无密钥代理模式（占位符原样保留，前端零密钥） ──────── */

const TMAP_SDK_URL = 'https://map.qq.com/api/gljs?v=1.exp';
/** WorkBuddy 运行时代理地址：__WB_HTTP_PORT__ / __WB_TMAP_SECRET__ 由运行时替换，产物里必须原样保留 */
const TMAP_PROXY_HOST = 'http://127.0.0.1:__WB_HTTP_PORT__/_TMapService/_wbt/__WB_TMAP_SECRET__';
let tmapSdkPromise: Promise<any> | null = null;

function loadTMapSdk(): Promise<any> {
  if (tmapSdkPromise) return tmapSdkPromise;
  tmapSdkPromise = new Promise((resolve, reject) => {
    // 占位符还没被运行时替换 = 不在 WorkBuddy 运行时环境（本地预览 / E2E / 纯静态托管）：
    // 直接走自研示意底图，不加载 SDK —— 非法代理 URL 会让 SDK 内部 XHR 抛错污染控制台。
    if (TMAP_PROXY_HOST.includes('__WB_')) {
      reject(new Error('腾讯地图代理仅在 WorkBuddy 运行时可用'));
      return;
    }
    const w = window as unknown as Record<string, any>;
    if (w.TMap) {
      resolve(w.TMap);
      return;
    }
    // 合规：SDK URL 不带 key；请求经代理转发，密钥在服务端；不使用 mapStyleId。
    w._TMapSecurityConfig = { serviceHost: TMAP_PROXY_HOST };
    const s = document.createElement('script');
    s.src = TMAP_SDK_URL;
    s.async = true;
    s.onload = () => (w.TMap ? resolve(w.TMap) : reject(new Error('TMap 未就绪')));
    s.onerror = () => reject(new Error('腾讯地图 SDK 加载失败'));
    document.head.appendChild(s);
    window.setTimeout(() => reject(new Error('腾讯地图 SDK 超时')), 9000);
  });
  return tmapSdkPromise;
}

interface ProjFn {
  (id: string, lat: number, lng: number, fallback: { left: number; top: number }): {
    left: number;
    top: number;
  };
}

/** 腾讯底图就绪时把经纬度投影成容器百分比坐标；否则原样返回自研投影的兜底坐标 */
function useTencentBasemap(
  hostRef: React.RefObject<HTMLDivElement | null>,
  located: Array<{ id: string; lat: number; lng: number }>,
  enabled: boolean
): { ready: boolean; project: ProjFn } {
  const [ready, setReady] = useState(false);
  const mapRef = useRef<any>(null);
  const [, setTick] = useState(0);

  // 建图 / 拆图
  useEffect(() => {
    if (!enabled || !hostRef.current) return;
    let dead = false;
    let raf = 0;
    const host = hostRef.current;
    const schedule = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        setTick((t) => t + 1);
      });
    };
    loadTMapSdk()
      .then((TMap) => {
        if (dead || !hostRef.current) return;
        const map = new TMap.Map(host, {
          viewMode: '2D',
          zoom: 5,
          center: new TMap.LatLng(35.4, 104.2),
          minZoom: 3,
          maxZoom: 17,
        });
        mapRef.current = map;
        setReady(true);
        for (const ev of ['pan', 'zoom', 'resize', 'center_changed', 'idle']) {
          map.on(ev, schedule);
        }
        schedule();
      })
      .catch(() => {
        /* SDK 不可用：保持自研示意底图，不留空白 */
      });
    return () => {
      dead = true;
      if (raf) window.cancelAnimationFrame(raf);
      const map = mapRef.current;
      mapRef.current = null;
      setReady(false);
      try {
        map?.destroy?.();
      } catch {
        /* 已销毁 */
      }
    };
  }, [enabled, hostRef]);

  // 取景：fitBounds 优先，失败回落中心+缩放启发式
  const fitKey = located.map((p) => `${p.id}:${p.lat.toFixed(3)},${p.lng.toFixed(3)}`).join('|');
  useEffect(() => {
    const map = mapRef.current;
    if (!map || located.length === 0) return;
    const TMap = (window as unknown as Record<string, any>).TMap;
    if (!TMap) return;
    let latMin = Infinity;
    let latMax = -Infinity;
    let lngMin = Infinity;
    let lngMax = -Infinity;
    for (const p of located) {
      latMin = Math.min(latMin, p.lat);
      latMax = Math.max(latMax, p.lat);
      lngMin = Math.min(lngMin, p.lng);
      lngMax = Math.max(lngMax, p.lng);
    }
    try {
      const bounds = new TMap.LatLngBounds(
        new TMap.LatLng(latMin, lngMin),
        new TMap.LatLng(latMax, lngMax)
      );
      map.fitBounds(bounds, { padding: 36 });
    } catch {
      const span = Math.max(lngMax - lngMin, latMax - latMin);
      const zoom =
        span >= 40 ? 4 : span >= 15 ? 5 : span >= 6 ? 6 : span >= 2 ? 8 : span >= 0.5 ? 10 : span >= 0.14 ? 12 : 13;
      map.setCenter(new TMap.LatLng((latMin + latMax) / 2, (lngMin + lngMax) / 2));
      map.setZoom(zoom);
    }
  }, [fitKey, located]);

  const project = useMemo<ProjFn>(() => {
    return (_id, lat, lng, fallback) => {
      const map = mapRef.current;
      if (!map || !ready) return fallback;
      try {
        const TMap = (window as unknown as Record<string, any>).TMap;
        const pt = map.projectToContainer(new TMap.LatLng(lat, lng));
        const x = typeof pt?.x === 'number' ? pt.x : pt?.getX?.();
        const y = typeof pt?.y === 'number' ? pt.y : pt?.getY?.();
        const w = (hostRef.current?.clientWidth ?? 0) || 1;
        const h = (hostRef.current?.clientHeight ?? 0) || 1;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return fallback;
        return { left: (x / w) * 100, top: (y / h) * 100 };
      } catch {
        return fallback;
      }
    };
    // project 闭包读 mapRef/ready；pan/zoom 靠 setTick 触发上层重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, hostRef]);

  return { ready, project };
}

export function ChinaMap({
  places,
  states,
  activeId,
  onSelect,
  links = true,
  linkCount,
  legend = true,
  caption,
  focusLabel,
  forceWholeCountry = false,
  framePoints,
  hopperId,
  hopToken = 0,
  variant = 'workbench',
  className,
}: ChinaMapProps) {
  const geo = useMemo(() => {
    const located = places.filter(
      (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng)
    ) as Array<MapPlace & { lat: number; lng: number }>;
    // framePoints 只扩取景（省域全境进画面），不打点
    const frame = (framePoints ?? []).filter(
      (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng)
    );
    const fitPts = [...located, ...frame];
    const raw = bboxOfPoints(fitPts);
    const spans = raw
      ? { lng: raw.lngMax - raw.lngMin, lat: raw.latMax - raw.latMin }
      : null;
    const focused =
      !forceWholeCountry &&
      !!raw &&
      !!spans &&
      spans.lng <= LOCAL_SPAN_MAX &&
      spans.lat <= LOCAL_SPAN_MAX;
    const localBox = focused ? bboxOfPoints(fitPts, LOCAL_MIN_SPAN) : null;
    const mainBox: GeoBox = localBox ?? CHINA_BOX;
    return {
      located,
      localBox,
      mainBox,
      mainVB: boxToView(mainBox),
      insetBox: localBox ? CHINA_BOX : SOUTH_SEA_BOX,
      insetKind: (localBox ? 'china' : 'south-sea') as 'china' | 'south-sea',
    };
  }, [places, forceWholeCountry, framePoints]);

  const { mainVB } = geo;
  const tmapRef = useRef<HTMLDivElement>(null);
  // 海报导出走自研示意底图（导出确定性）；互动视图优先腾讯真实底图
  const tmapEnabled = variant !== 'poster';
  const tmap = useTencentBasemap(tmapRef, geo.located, tmapEnabled);

  const fallbackPins = useMemo<Pin[]>(() => {
    const locById = new Map(geo.located.map((p) => [p.id, p]));
    return places
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => locById.has(p.id))
      .map(({ p, i }) => {
        const q = locById.get(p.id) as MapPlace & { lat: number; lng: number };
        const { left, top } = latLngToPercent(q.lat, q.lng, mainVB);
        const state: MapPinState =
          states?.[p.id] ??
          (i === 0 ? 'start' : i === places.length - 1 ? 'end' : 'planned');
        return { place: p, lat: q.lat, lng: q.lng, state, index: i + 1, left, top };
      });
  }, [places, states, geo.located, mainVB]);

  // 腾讯底图就绪后：节点改用实时投影坐标（跟随 pan/zoom）
  const pins = useMemo<Pin[]>(
    () =>
      fallbackPins.map((p) => {
        const xy = tmap.project(p.place.id, p.lat, p.lng, { left: p.left, top: p.top });
        return { ...p, left: xy.left, top: xy.top };
      }),
    [fallbackPins, tmap]
  );

  const missing = useMemo(
    () =>
      places.filter((p) => !Number.isFinite(p.lat) || !Number.isFinite(p.lng)).map((p) => p.name),
    [places]
  );

  const active = activeId ? pins.find((p) => p.place.id === activeId) : undefined;
  const hopper = hopperId ? pins.find((p) => p.place.id === hopperId) : undefined;
  const gc = useMemo(() => graticuleFor(geo.mainBox), [geo.mainBox]);
  const colored = useMemo(() => Array.from(new Set(pins.map((p) => p.state))), [pins]);
  const insetVB = useMemo<ViewBox>(() => boxToView(geo.insetBox), [geo.insetBox]);

  // ── 标签防压叠（2026-11-19）：按画框实测尺寸挑互不重叠的一组标签显示 ──
  // 被压住的标签仅视觉隐藏（visibility），DOM 文本保留 —— 测试读 textContent 不受影响
  const frameRef = useRef<HTMLDivElement>(null);
  const [frameSize, setFrameSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setFrameSize((prev) =>
        Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1
          ? prev
          : { w: r.width, h: r.height }
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const visibleLabels = useMemo(() => {
    const statePrio: Record<MapPinState, number> = {
      current: 1,
      end: 2,
      start: 3,
      visited: 4,
      planned: 5,
      explore: 6,
    };
    return pickVisibleLabels(
      pins.map((p) => ({
        id: p.place.id,
        leftPct: p.left,
        topPct: p.top,
        text: p.place.name,
        priority:
          p.place.id === activeId ? 0 : statePrio[p.state] ?? 9,
        below: p.top < 10 || p.index % 2 === 0,
      })),
      frameSize.w,
      frameSize.h
    );
  }, [pins, activeId, frameSize]);

  if (!CHINA_GEO_READY) {
    return (
      <div className={`cmap is-degraded ${className ?? ''}`} data-testid="china-map">
        <p className="cmap-degraded" data-testid="cmap-degraded">
          底图数据未就绪：已切换为降级视图（不显示地图，行程卡片与逐日时间不受影响）。
        </p>
      </div>
    );
  }

  /** 主图范围框（在附图里高亮出来，让人看懂「这一块在中国哪里」） */
  const focusRect = {
    x: geo.mainBox.lngMin * KX,
    y: 90 - geo.mainBox.latMax,
    w: (geo.mainBox.lngMax - geo.mainBox.lngMin) * KX,
    h: geo.mainBox.latMax - geo.mainBox.latMin,
  };

  const linkPairs = links
    ? pins.slice(0, Math.max(0, Math.min(linkCount ?? pins.length, pins.length) - 1))
    : [];

  return (
    <div
      className={`cmap is-${variant}${geo.localBox ? ' is-local' : ' is-national'} ${className ?? ''}`}
      data-testid="china-map"
      data-map-view={geo.localBox ? 'local' : 'national'}
      data-basemap={tmap.ready ? 'tencent' : 'svg'}
    >
      {caption ? (
        <p className="cmap-caption">
          {caption}
          {focusLabel ? <span className="cmap-caption-focus"> · {focusLabel}</span> : null}
        </p>
      ) : null}

      <div className="cmap-frame" ref={frameRef} style={{ aspectRatio: `${mainVB.w} / ${mainVB.h}` }}>
        {/* 自研示意底图：始终在 DOM（海报导出与 SDK 失效时直接可见） */}
        <svg
          className="cmap-svg"
          viewBox={`${mainVB.x} ${mainVB.y} ${mainVB.w} ${mainVB.h}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={`中国地图${geo.localBox ? '局部放大' : ''}：行程地点相对位置示意`}
        >
          <defs>
            <linearGradient id="cmap-sea" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#f2f5f8" />
              <stop offset="100%" stopColor="#e8eef3" />
            </linearGradient>
            <linearGradient id="cmap-land" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#e4eaef" />
              <stop offset="100%" stopColor="#dae2e9" />
            </linearGradient>
            <pattern id="cmap-grain" width="26" height="26" patternUnits="userSpaceOnUse">
              <circle cx="3" cy="4" r="0.28" fill="rgba(13,27,38,0.06)" />
              <circle cx="17" cy="14" r="0.24" fill="rgba(13,27,38,0.05)" />
              <circle cx="9" cy="22" r="0.2" fill="rgba(13,27,38,0.04)" />
            </pattern>
            <linearGradient id="cmap-link" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#c8862f" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#0b3a5b" stopOpacity="0.5" />
            </linearGradient>
          </defs>

          <rect x={mainVB.x} y={mainVB.y} width={mainVB.w} height={mainVB.h} fill="url(#cmap-sea)" />
          <rect x={mainVB.x} y={mainVB.y} width={mainVB.w} height={mainVB.h} fill="url(#cmap-grain)" />

          {/* 经纬网 */}
          <g className="cmap-graticule" stroke="rgba(13,27,38,0.085)" strokeWidth="1">
            {gc.map((l) => (
              <line
                key={l.key}
                x1={l.a[0]}
                y1={l.a[1]}
                x2={l.b[0]}
                y2={l.b[1]}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>

          {/* 陆地轮廓 + 省级界线 */}
          <g className="cmap-land">
            {LAND_PATHS.map((d, i) => (
              <path
                key={`land${i}`}
                d={d}
                fill="url(#cmap-land)"
                stroke="#93a6b4"
                strokeWidth="1.1"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
          <g className="cmap-province" fill="none" stroke="rgba(13,27,38,0.14)">
            {PROVINCE_PATHS.map((d, i) => (
              <path key={`prov${i}`} d={d} strokeWidth="0.7" vectorEffect="non-scaling-stroke" />
            ))}
          </g>

          {/* 经纬网标注 */}
          <g className="cmap-gc-label">
            {gc.map((l) => (
              <text
                key={`t${l.key}`}
                x={l.lx}
                y={l.ly}
                textAnchor={l.anchor}
                fontSize={mainVB.w * 0.017}
              >
                {l.label}
              </text>
            ))}
          </g>
        </svg>

        {/* 腾讯地图真实底图（SDK 就绪后盖在示意底图上） */}
        <div
          className="cmap-tmap"
          ref={tmapRef}
          data-testid="cmap-tmap"
          style={{ display: tmap.ready ? 'block' : 'none' }}
          aria-hidden={!tmap.ready}
        />

        {/* 连线覆盖层：百分比坐标（两种底图共用），只表示相对位置与先后顺序 */}
        <svg className="cmap-overlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {linkPairs.length > 0 ? (
            <g className="cmap-links" data-testid="cmap-links">
              {linkPairs.map((p, i) => {
                const q = pins[i + 1];
                const x1 = p.left;
                const y1 = p.top;
                const x2 = q.left;
                const y2 = q.top;
                const cx = (x1 + x2) / 2;
                const cy = (y1 + y2) / 2 - Math.hypot(x2 - x1, y2 - y1) * 0.1;
                return (
                  <path
                    key={`link${i}`}
                    d={`M${x1.toFixed(3)} ${y1.toFixed(3)}Q${cx.toFixed(3)} ${cy.toFixed(3)} ${x2.toFixed(3)} ${y2.toFixed(3)}`}
                    fill="none"
                    stroke="url(#cmap-link)"
                    strokeWidth="1.8"
                    strokeDasharray="5 5.5"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </g>
          ) : null}
        </svg>

        {/* 附图：全国缩略位置图（并框出主图范围）或南海诸岛 */}
        <div
          className="cmap-inset"
          data-testid="cmap-inset"
          data-inset-kind={geo.insetKind}
          style={{
            aspectRatio: `${insetVB.w} / ${insetVB.h}`,
            width: geo.insetKind === 'china' ? '30%' : '20%',
          }}
        >
          <svg
            viewBox={`${insetVB.x} ${insetVB.y} ${insetVB.w} ${insetVB.h}`}
            preserveAspectRatio="xMidYMid meet"
            className="cmap-inset-svg"
            aria-hidden="true"
          >
            <rect x={insetVB.x} y={insetVB.y} width={insetVB.w} height={insetVB.h} fill="#fbfcfd" />
            {LAND_PATHS.map((d, i) => (
              <path
                key={`il${i}`}
                d={d}
                fill="#dde5eb"
                stroke="#9bafbd"
                strokeWidth="0.8"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {geo.insetKind === 'south-sea' ? (
              <g fill="none" stroke="#0b3a5b" strokeWidth="1.5">
                {NINE_DASH_PATHS.map((d, i) => (
                  <path key={`nd${i}`} d={d} vectorEffect="non-scaling-stroke" />
                ))}
              </g>
            ) : (
              <rect
                className="cmap-focus-rect"
                x={focusRect.x}
                y={focusRect.y}
                width={focusRect.w}
                height={focusRect.h}
                fill="rgba(200,134,47,0.16)"
                stroke="#c8862f"
                strokeWidth="1.2"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          <span className="cmap-inset-label">
            {geo.insetKind === 'china' ? '全国位置' : '南海诸岛'}
          </span>
        </div>

        {/* 节点：百分比定位的 HTML 层，字号与点击区不随地图缩放 */}
        <div className="cmap-pins">
          {pins.map((p) => {
            // 边缘锚定（2026-11-24 海报溢出回归）：按标签估算宽度决定向画框内侧延伸，
            // 最靠边的钉点标签也不会顶出画框 / 白卡
            const estW = p.place.name.length * 13 + 12;
            const cx = (p.left / 100) * (frameSize.w || 1);
            const anchorCls =
              frameSize.w > 0
                ? cx + estW / 2 > frameSize.w - 2
                  ? ' is-anchor-end'
                  : cx - estW / 2 < 2
                    ? ' is-anchor-start'
                    : ''
                : p.left > 72
                  ? ' is-anchor-end'
                  : p.left < 28
                    ? ' is-anchor-start'
                    : '';
            const cls = `cmap-pin is-${p.state}${p.place.id === activeId ? ' is-active' : ''}${anchorCls}`;
            const labelBelow = p.top < 10;
            return (
              <button
                key={p.place.id}
                type="button"
                className={cls}
                style={{ left: `${p.left}%`, top: `${p.top}%` }}
                data-testid="cmap-pin"
                data-place-id={p.place.id}
                data-state={p.state}
                title={p.place.name}
                aria-label={`${MAP_STATE_LABEL[p.state]} · ${p.place.name}`}
                onClick={onSelect ? () => onSelect(p.place.id) : undefined}
              >
                <span className="cmap-dot">
                  <i>{p.index}</i>
                </span>
                <span
                  className={`cmap-label${labelBelow || p.index % 2 === 0 ? ' is-below' : ''}${
                    visibleLabels.has(p.place.id) ? '' : ' is-quiet'
                  }`}
                >
                  {p.place.name}
                </span>
              </button>
            );
          })}
          {hopper ? (
            <span
              className="cmap-hopper"
              data-testid="cmap-hopper"
              style={{ left: `${hopper.left}%`, top: `${hopper.top}%` }}
            >
              <i key={hopToken} className="is-hopping" />
            </span>
          ) : null}
        </div>

        {active ? (
          <div className="cmap-info" data-testid="cmap-info">
            <b>{active.place.name}</b>
            <span className="cmap-info-state">{MAP_STATE_LABEL[active.state]}</span>
            {active.place.note ? <p>{active.place.note}</p> : null}
            <p className="cmap-info-coord">
              {active.lat.toFixed(2)}°N · {active.lng.toFixed(2)}°E
            </p>
          </div>
        ) : null}
      </div>

      {legend ? (
        <div className="cmap-legend" data-testid="cmap-legend">
          {colored.map((s) => (
            <span key={s} className={`cmap-lg is-${s}`}>
              <i />
              {MAP_STATE_LABEL[s]}
            </span>
          ))}
        </div>
      ) : null}

      <p className="cmap-note" data-testid="cmap-note">
        {variant === 'poster' ? (
          <>
            示意底图 · {PROJECTION_NOTE} · 虚线仅为地点相对位置与先后顺序示意，<b>不是导航路线</b> ·{' '}
            {CN_GEO_SOURCE.note}
          </>
        ) : tmap.ready ? (
          <>
            底图：腾讯地图（合规官方底图，国界与南海诸岛以官方口径为准）·
            虚线仅为地点相对位置与先后顺序示意，<b>不是导航路线</b> · 附图为{' '}
            {geo.insetKind === 'china' ? '全国位置' : '南海诸岛'}
          </>
        ) : (
          <>
            底图：{CN_GEO_SOURCE.source}（{CN_GEO_SOURCE.fetchedAt} 取数）· {PROJECTION_NOTE} ·
            {geo.localBox ? '主图为行程所在地的局部放大，附图为全国位置' : '主图为全国，附图为南海诸岛'} ·
            虚线仅为地点相对位置与先后顺序示意，<b>不是导航路线</b> · {CN_GEO_SOURCE.note}
          </>
        )}
      </p>
      {missing.length > 0 ? (
        <p className="cmap-missing" data-testid="cmap-missing">
          以下地点暂无可靠坐标，未在地图上标注：{missing.join('、')}
        </p>
      ) : null}
    </div>
  );
}
