// TencentRouteMap.jsx —— 腾讯地图 JSAPI GL React 路线组件
//
// 依赖 API（均为前端 SDK 能力，不消耗 WebService 配额）：
//   - JSAPI GL 加载器      https://map.qq.com/api/gljs?v=1.exp&key=<KEY>（按 Key 计「地图加载次数」配额）
//   - TMap.Map            地图实例，fitBounds(bounds, { padding }) 取景
//   - TMap.MultiPolyline  虚线路线（PolylineStyle.dashArray）
//   - TMap.MultiLabel     文本标签，collisionOptions.sameSource + rank 图层内碰撞避让
//   - TMap.DOMOverlay     自定义编号针点，sameSource 碰撞按 css zIndex，DOM 双击聚焦
// 坐标系：GCJ-02。WGS-84 / BD-09 数据请先经后端转换接口转 GCJ-02，勿在前端硬编码纠偏。
import React, { useEffect, useRef, useCallback, useState } from 'react';
import PropTypes from 'prop-types';

/* ------------------------------------------------------------------ *
 * SDK 加载器（单例；多组件实例共享同一次加载）
 * ------------------------------------------------------------------ */
let loaderPromise = null;

export function loadTMapGL(key, version = '1.exp') {
  if (typeof window === 'undefined') return Promise.reject(new Error('无 window 环境（SSR）'));
  if (window.TMap) return Promise.resolve(window.TMap);
  if (loaderPromise) return loaderPromise;

  loaderPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `https://map.qq.com/api/gljs?v=${version}&key=${encodeURIComponent(key)}`;
    script.async = true;
    script.charset = 'utf-8';
    script.onload = () => {
      if (window.TMap) resolve(window.TMap);
      else reject(new Error('JSAPI GL 已加载但未找到 TMap 命名空间，请检查 Key 是否有效'));
    };
    script.onerror = () => {
      loaderPromise = null; // 失败允许重试
      reject(new Error('腾讯地图 JSAPI 加载失败：CDN 不可达或 Key 无效'));
    };
    document.head.appendChild(script);
  });
  return loaderPromise;
}

/* ------------------------------------------------------------------ *
 * 常量与工具
 * ------------------------------------------------------------------ */
const PIN_CSS = `
.trm-pin { position:absolute; transform:translate(-50%,-100%); will-change:transform; }
.trm-pin-bubble { display:flex; align-items:center; gap:5px; padding:3px 8px; background:#0B3A5B; color:#fff;
  border-radius:14px; font-size:12px; white-space:nowrap; box-shadow:0 1px 4px rgba(0,0,0,.25); cursor:pointer; }
.trm-pin-num { display:inline-flex; width:16px; height:16px; align-items:center; justify-content:center;
  background:#C8862F; color:#fff; border-radius:50%; font-size:10px; font-weight:600; flex:none; }
.trm-pin-tip { position:absolute; left:50%; top:100%; transform:translateX(-50%);
  border:5px solid transparent; border-top-color:#0B3A5B; }
.trm-pin.is-active .trm-pin-bubble { background:#C8862F; }
.trm-pin.is-active .trm-pin-num { background:#fff; color:#C8862F; }
.trm-pin.is-active .trm-pin-tip { border-top-color:#C8862F; }
`;

/* 优先级规则：当前站(40) > 终点(30) > 起点(20) > 其他(10)
 * 同时用于：标签碰撞 rank（越大越优先保留）、针点 css zIndex（DOMOverlay sameSource 碰撞依据） */
function priorityOf(city, sorted, activeId) {
  if (activeId && city.id === activeId) return 40;
  if (city.id === sorted[sorted.length - 1].id) return 30;
  if (city.id === sorted[0].id) return 20;
  return 10;
}

/* ------------------------------------------------------------------ *
 * 主组件
 * ------------------------------------------------------------------ *
 * props:
 *  - apiKey         {string}  JSAPI Key（必填，lbs.qq.com 控制台申请）
 *  - cities         [{id,name,lat,lng,order}] GCJ-02（必填，按 order 连线、编号）
 *  - activeId       {string}  当前站 id，标签/针点优先级最高（可选）
 *  - provinceBounds {[[lat,lng],[lat,lng]]} 省域 bbox（可选）：
 *      传入后与城市点集合取并集再 fitBounds，保证省域轮廓完整不裁边；
 *      不传则仅按城市点取景——城市点贴近省界时省轮廓可能被裁，建议传入（可用
 *      WebService 行政区划接口拿到省 bbox，属于一次性离线数据，无需前端实时调用）。
 *  - dashColor/dashWidth/focusZoomStep  视觉与交互参数
 *  - onPinClick     点击针点回调（city）
 * ------------------------------------------------------------------ */
export default function TencentRouteMap({
  apiKey,
  cities,
  activeId,
  provinceBounds,
  dashColor = '#0B3A5B',
  dashWidth = 3,
  focusZoomStep = 2,
  className = '',
  style = {},
  onPinClick,
}) {
  const hostRef = useRef(null);
  const mapRef = useRef(null);
  const lineRef = useRef(null);
  const labelRef = useRef(null);
  const pinsRef = useRef([]);
  const latest = useRef({});          // 回调里读取最新 props
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState('');

  latest.current = { cities, activeId, provinceBounds, dashColor, dashWidth, focusZoomStep, onPinClick };
  const T = () => window.TMap;

  /* ---------- 取景：点集合(∪省域 bbox) + 10% 边距 ---------- */
  const fitAll = useCallback(() => {
    const map = mapRef.current;
    const TMap = T();
    const { cities: cs, provinceBounds: pb } = latest.current;
    if (!map || !TMap || !cs || !cs.length) return;
    const bounds = new TMap.LatLngBounds();
    cs.forEach((c) => bounds.extend(new TMap.LatLng(c.lat, c.lng)));
    if (pb && pb.length === 2) {
      bounds.extend(new TMap.LatLng(pb[0][0], pb[0][1]));
      bounds.extend(new TMap.LatLng(pb[1][0], pb[1][1]));
    }
    const el = hostRef.current;
    // 10% 边距：以容器较短边的 10% 作为四周留白
    const padding = Math.max(20, Math.floor(Math.min(el.clientWidth, el.clientHeight) * 0.1));
    map.fitBounds(bounds, { padding });
  }, []);

  /* ---------- 1) 加载 SDK 并创建地图（apiKey 变化才重建） ---------- */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (!host.clientWidth || !host.clientHeight) {
      // 尺寸为 0 时 new TMap.Map 会同步抛 "far <= 0" / "null frustum"
      setErr('地图容器没有可用尺寸（需确定宽高且未被 display:none 隐藏）');
      return;
    }
    let disposed = false;
    loadTMapGL(apiKey)
      .then((TMap) => {
        if (disposed) return;
        try {
          mapRef.current = new TMap.Map(host, {
            zoom: 5,
            center: new TMap.LatLng(32, 110),
            mapStyleId: 'DEFAULT',
          });
        } catch (e) {
          setErr('地图创建失败：' + String(e)); // catch 到的是裸字符串
          return;
        }
        setReady(true); // 触发数据图层 effect
      })
      .catch((e) => setErr(e.message));
    return () => {
      disposed = true;
      pinsRef.current.forEach((p) => p.destroy && p.destroy());
      pinsRef.current = [];
      lineRef.current = null;
      labelRef.current = null;
      if (mapRef.current) { mapRef.current.destroy(); mapRef.current = null; }
      setReady(false);
    };
  }, [apiKey]);

  /* ---------- 2) 数据图层同步（cities / 视觉参数变化时） ---------- */
  useEffect(() => {
    if (!ready) return;
    const TMap = T();
    const map = mapRef.current;
    if (!TMap || !map) return;

    const sorted = [...cities].sort((a, b) => a.order - b.order);
    const { dashColor: dc, dashWidth: dw, activeId: act } = latest.current;

    // 路线虚线。整体替换用 setGeometries；若改增量必须带原 id，否则每次都会「新增」一批
    if (!lineRef.current) {
      lineRef.current = new TMap.MultiPolyline({
        map,
        styles: {
          route: new TMap.PolylineStyle({
            color: dc,
            width: dw,            // 线宽须为正整数
            dashArray: [8, 8],    // 虚线；非法值会静默回退为实线
            lineCap: 'round',
          }),
        },
        geometries: [],
      });
    } else {
      lineRef.current.setStyles({ route: new TMap.PolylineStyle({ color: dc, width: dw, dashArray: [8, 8], lineCap: 'round' }) });
    }
    lineRef.current.setGeometries(
      sorted.slice(0, -1).map((c, i) => ({
        id: `seg-${c.id}`,
        styleId: 'route',
        path: [new TMap.LatLng(c.lat, c.lng), new TMap.LatLng(sorted[i + 1].lat, sorted[i + 1].lng)],
        properties: { cityId: c.id },
      }))
    );

    // 文本标签：开启图层内碰撞避让，rank 决定保留谁
    if (!labelRef.current) {
      labelRef.current = new TMap.MultiLabel({
        map,
        collisionOptions: { sameSource: true },
        styles: {
          lbl: new TMap.LabelStyle({
            color: '#22313C',
            size: 12,
            offset: { x: 0, y: 26 }, // 放在针点下方
            alignment: 'center',
            verticalAlignment: 'middle',
          }),
        },
        geometries: [],
      });
    }
    labelRef.current.setGeometries(sorted.map((c) => ({
      id: `lbl-${c.id}`,
      styleId: 'lbl',
      position: new TMap.LatLng(c.lat, c.lng),
      content: c.name,
      rank: priorityOf(c, sorted, act),
      properties: { cityId: c.id },
    })));

    // 编号针点：SDK 就绪后基于 TMap.DOMOverlay 定义子类，全量重建（点数小，代价可忽略）
    pinsRef.current.forEach((p) => p.destroy && p.destroy());
    pinsRef.current = [];
    class NumberPin extends TMap.DOMOverlay {
      onInit(options) { this.o = options; }
      createDOM() {
        const pin = document.createElement('div');
        pin.className = 'trm-pin';
        pin.innerHTML = '<div class="trm-pin-bubble"><span class="trm-pin-num"></span><span class="trm-pin-name"></span></div><i class="trm-pin-tip"></i>';
        pin.querySelector('.trm-pin-num').textContent = this.o.num;
        pin.querySelector('.trm-pin-name').textContent = this.o.name;
        pin.addEventListener('dblclick', (e) => {
          e.stopPropagation(); // 不让地图收到双击（避免叠加默认缩放）
          const m = mapRef.current;
          if (m) {
            m.setCenter(this.o.position);
            m.setZoom(Math.min(m.getZoom() + this.o.focusStep, 18));
          }
        });
        pin.addEventListener('click', (e) => {
          e.stopPropagation();
          this.o.onClick && this.o.onClick(this.o.city);
        });
        this._pin = pin;
        this.applyStyle();
        return pin;
      }
      applyStyle() {
        if (!this._pin) return;
        this._pin.style.zIndex = String(this.o.priority);   // sameSource 碰撞依据
        this._pin.classList.toggle('is-active', !!this.o.active);
      }
      onDestroy() { this._pin = null; }
    }
    pinsRef.current = sorted.map((c, i) => new NumberPin({
      map,
      isStopPropagation: true,
      position: new TMap.LatLng(c.lat, c.lng),
      city: c,
      num: i + 1,
      priority: priorityOf(c, sorted, act),
      active: act ? c.id === act : false,
      focusStep: latest.current.focusZoomStep,
      onClick: latest.current.onPinClick,
    }));

    fitAll(); // 数据变化自动取景
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, cities, dashColor, dashWidth]);

  /* ---------- 3) activeId 变化：只更新针点高亮与标签 rank ---------- */
  useEffect(() => {
    if (!ready) return;
    const sorted = [...cities].sort((a, b) => a.order - b.order);
    pinsRef.current.forEach((pin) => {
      pin.o.priority = priorityOf(pin.o.city, sorted, activeId);
      pin.o.active = activeId ? pin.o.city.id === activeId : false;
      pin.applyStyle && pin.applyStyle();
    });
    if (labelRef.current) {
      // updateGeometries 必须带原 id 才是「更新」，不带会走新增分支
      labelRef.current.updateGeometries(
        labelRef.current.getGeometries().map((g) => {
          const c = sorted.find((x) => `lbl-${x.id}` === g.id);
          return c ? { ...g, rank: priorityOf(c, sorted, activeId) } : g;
        })
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, activeId]);

  /* ---------- 渲染 ---------- */
  return (
    <div
      ref={hostRef}
      className={`trm-host ${className}`}
      style={{ position: 'relative', width: '100%', height: '100%', ...style }}
    >
      {err && (
        <div style={{
          position: 'absolute', inset: 0, zIndex: 1002, display: 'flex',
          alignItems: 'center', justifyContent: 'center', background: '#F7F9FA',
          color: '#6B7C89', fontSize: 14, padding: 20, textAlign: 'center',
        }}>{err}</div>
      )}
      <button
        type="button"
        onClick={fitAll}
        style={{
          position: 'absolute', right: 14, bottom: 14, zIndex: 1001, // 必须 > SDK 内部透明层 z-index:1000，否则「看得见点不动」
          padding: '6px 14px', fontSize: 13, cursor: 'pointer',
          background: '#fff', color: '#0B3A5B', border: '1px solid #E3E9ED',
          borderRadius: 6, boxShadow: '0 2px 8px rgba(11,58,91,.12)',
        }}
      >
        重置全景
      </button>
      <style>{PIN_CSS}</style>
    </div>
  );
}

TencentRouteMap.propTypes = {
  apiKey: PropTypes.string.isRequired,
  cities: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.string.isRequired,
    name: PropTypes.string.isRequired,
    lat: PropTypes.number.isRequired,
    lng: PropTypes.number.isRequired,
    order: PropTypes.number.isRequired,
  })).isRequired,
  activeId: PropTypes.string,
  provinceBounds: PropTypes.arrayOf(PropTypes.arrayOf(PropTypes.number)),
  dashColor: PropTypes.string,
  dashWidth: PropTypes.number,
  focusZoomStep: PropTypes.number,
  className: PropTypes.string,
  style: PropTypes.object,
  onPinClick: PropTypes.func,
};
