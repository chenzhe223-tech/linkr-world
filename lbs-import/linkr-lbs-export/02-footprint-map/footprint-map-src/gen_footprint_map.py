# -*- coding: utf-8 -*-
"""生成腾冲→丽江旅行足迹地图看板 HTML + 节点数据 JSON"""
import json, os

HERE = os.path.dirname(os.path.abspath(__file__))
it = json.load(open(os.path.join(HERE, "腾冲丽江6天5晚行程.json"), encoding="utf-8"))
days = {d["index"]: d for d in it["days"]}

nodes = []
for x in it["items"]:
    if not x.get("lat") or x["kind"] == "交通":
        continue
    d = days[x["dayIndex"]]
    nodes.append({
        "seq": len(nodes) + 1,
        "dayIndex": x["dayIndex"],
        "date": d["date"],
        "city": d["city"] if "→" not in d["city"] else d["city"].split("→")[1],
        "theme": d["theme"],
        "name": x["name"],
        "kind": x["kind"],
        "time": x["time"],
        "durationMin": x["durationMin"],
        "costCNY": x["costCNY"],
        "status": x["status"],
        "lat": x["lat"],
        "lng": x["lng"],
    })

arcs = [{"from": {"lat": a["lat"], "lng": a["lng"]},
         "to": {"lat": b["lat"], "lng": b["lng"]},
         "dayA": a["dayIndex"], "dayB": b["dayIndex"],
         "migrate": a["city"] != b["city"]}
        for a, b in zip(nodes, nodes[1:])]

nodes_json_path = os.path.join(HERE, "腾冲丽江足迹节点.json")
json.dump({"destination": it["destination"], "nodes": nodes}, open(nodes_json_path, "w", encoding="utf-8"),
          ensure_ascii=False, indent=2)

KEY = "FFXBZ-32HEX-L2Z4R-ZHSD4-BJVOO-WAFUJ"  # 本地预览用，公网发布请改代理转发

html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>腾冲 → 丽江 · 旅行足迹地图</title>
<script charset="utf-8" src="https://map.qq.com/api/gljs?v=1.exp&key=__KEY__&libraries=visualization"
    onerror="handleCDNError()"></script>
<style>
:root {
  --navy: #0B3A5B;
  --gold: #C8862F;
  --bg: #FFFFFF;
  --panel: #F7F9FA;
  --border: #E3E9ED;
  --text: #22313C;
  --text-sub: #6B7C89;
  --hover: #EFF4F7;
  --shadow: 0 2px 12px rgba(11,58,91,.08);
}
html.dark {
  --bg: #0E1620;
  --panel: #14202C;
  --border: #24313D;
  --text: #D8E2EA;
  --text-sub: #8FA1AE;
  --hover: #1B2A38;
  --shadow: 0 2px 12px rgba(0,0,0,.4);
}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { height: 100%; }
body { font-family: "PingFang SC","Microsoft YaHei",sans-serif; background: var(--bg); color: var(--text); display: flex; }

/* 侧栏 */
#sidebar { width: 320px; flex: none; display: flex; flex-direction: column; border-right: 1px solid var(--border); background: var(--panel); z-index: 1; position: relative; }
#sidebar header { padding: 18px 18px 12px; border-bottom: 1px solid var(--border); }
#sidebar h1 { font-size: 17px; color: var(--navy); letter-spacing: .5px; }
html.dark #sidebar h1 { color: #7FB2D9; }
#sidebar .sub { font-size: 12px; color: var(--text-sub); margin-top: 4px; }
#toolbar { padding: 12px 18px; display: flex; gap: 8px; border-bottom: 1px solid var(--border); }
button { font: inherit; cursor: pointer; border-radius: 6px; padding: 7px 14px; font-size: 13px; transition: all .15s; }
#btnTour { background: var(--navy); color: #fff; border: none; }
#btnTour.playing { background: var(--gold); }
#btnTheme { background: transparent; color: var(--text); border: 1px solid var(--border); }
button:hover { opacity: .88; }
#daylist { flex: 1; overflow-y: auto; padding: 10px 12px 18px; }
.day { margin-bottom: 6px; }
.day-head { display: flex; align-items: baseline; gap: 8px; padding: 10px 8px 4px; cursor: default; }
.day-badge { flex: none; width: 34px; height: 22px; line-height: 22px; text-align: center; background: var(--navy); color: #fff; font-size: 11px; border-radius: 4px; }
.day.migrate-day .day-badge { background: var(--gold); }
.day-title { font-size: 13px; font-weight: 600; }
.day-city { margin-left: auto; font-size: 11px; color: var(--text-sub); }
.node { display: flex; align-items: center; gap: 10px; padding: 7px 8px 7px 14px; margin: 2px 0 2px 8px; border-left: 2px solid var(--border); cursor: pointer; border-radius: 0 6px 6px 0; }
.node:hover { background: var(--hover); }
.node.active { background: var(--hover); border-left-color: var(--gold); }
.node .dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--gold); }
.node .name { font-size: 12.5px; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.node .time { font-size: 11px; color: var(--text-sub); flex: none; }
.node.kind-餐饮 .dot { background: #B9764F; }
.node.kind-景点 .dot { background: var(--gold); }

/* 地图 */
#map { flex: 1; position: relative; z-index: 1; }
#legend { position: absolute; right: 14px; bottom: 14px; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 10px 14px; font-size: 12px; color: var(--text-sub); box-shadow: var(--shadow); z-index: 2; }
#legend b { color: var(--text); font-weight: 600; }
#tourTip { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); background: var(--navy); color: #fff; padding: 6px 16px; border-radius: 20px; font-size: 13px; display: none; z-index: 2; box-shadow: var(--shadow); }

/* 信息窗体（enableCustom：content 即窗体） */
#iwCard { width: 260px; background: var(--bg); border: 1px solid var(--border); border-radius: 10px; box-shadow: var(--shadow); overflow: hidden; font-size: 13px; }
#iwCard .iw-head { background: var(--navy); color: #fff; padding: 10px 14px; display: flex; align-items: center; }
html.dark #iwCard .iw-head { background: #16374F; }
#iwCard .iw-head .iw-name { font-weight: 600; flex: 1; }
#iwCard .iw-head .iw-close { cursor: pointer; opacity: .75; padding: 0 4px; font-size: 15px; }
#iwCard .iw-head .iw-close:hover { opacity: 1; }
#iwCard .iw-body { padding: 12px 14px; line-height: 1.9; color: var(--text); }
#iwCard .iw-row { display: flex; justify-content: space-between; gap: 10px; }
#iwCard .iw-row span:first-child { color: var(--text-sub); flex: none; }
#iwCard .tag { display: inline-block; padding: 1px 8px; border-radius: 10px; font-size: 11px; }
#iwCard .tag.ok { background: rgba(200,134,47,.12); color: var(--gold); }
#iwCard .tag.check { background: rgba(107,124,137,.15); color: var(--text-sub); }
#iwCard .theme { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--border); font-size: 12px; color: var(--text-sub); }

#fallback { position: absolute; inset: 0; display: none; align-items: center; justify-content: center; color: var(--text-sub); font-size: 14px; z-index: 3; background: var(--bg); }
</style>
</head>
<body>
<div id="sidebar">
  <header>
    <h1>腾冲 → 丽江 · 足迹</h1>
    <div class="sub">2026.12.08 – 12.13 ｜ 6 天 5 晚 ｜ <span id="cnt"></span> 个足迹点</div>
  </header>
  <div id="toolbar">
    <button id="btnTour">▶ 巡游足迹</button>
    <button id="btnTheme">深色</button>
  </div>
  <div id="daylist"></div>
</div>
<div id="map">
  <div id="tourTip"></div>
  <div id="legend"><b>赭金</b> · 景点／体验 ｜ <b>棕</b> · 餐饮 ｜ <b>弧线</b> · 依次足迹（跨城迁徙线更醒目）</div>
  <div id="fallback">地图加载失败，请检查网络后刷新页面重试。</div>
</div>

<script>
function handleCDNError() {
  console.error('腾讯地图 JSAPI 加载失败：CDN 不可达或 Key 无效');
  document.getElementById('fallback').style.display = 'flex';
}
var NODES = __NODES__;
var ARCS  = __ARCS__;

function checkWebGL() {
  try { return !!(window.WebGLRenderingContext &&
    document.createElement('canvas').getContext('webgl')); } catch (e) { return false; }
}

var map, markerLayer, arcLayer, infoWindow, currentSeq = -1, timer = null;

function initMap() {
  var el = document.getElementById('map');
  if (!checkWebGL()) { el.innerHTML = '<div style="padding:40px;color:#6B7C89">当前浏览器不支持 WebGL，无法渲染地图。</div>'; return; }
  if (!el.clientWidth || !el.clientHeight) { console.warn('[TMap] 容器尺寸为 0，跳过创建'); return; }
  try {
    map = new TMap.Map(el, {
      zoom: 8, minZoom: 4, maxZoom: 16,
      center: new TMap.LatLng(26.0, 99.35),
      mapStyleId: 'DEFAULT',
      viewMode: '2D'
    });
  } catch (e) {
    console.error('[TMap] 地图创建失败：' + String(e));
    document.getElementById('fallback').style.display = 'flex';
    return;
  }

  // 弧线（按时间顺序连线，动画流动）
  arcLayer = new TMap.visualization.Arc({ animatable: true, mode: 'vertical' }).addTo(map).setData(
    ARCS.map(function (a, i) { return { id: 'arc' + i, from: a.from, to: a.to }; })
  );

  // 足迹点标记
  markerLayer = new TMap.MultiMarker({
    map: map,
    styles: {
      spot:  { width: 22, height: 22, color: '#C8862F', borderWidth: 2, borderColor: '#FFFFFF' },
      food:  { width: 18, height: 18, color: '#B9764F', borderWidth: 2,   borderColor: '#FFFFFF' },
      active:{ width: 30, height: 30, color: '#0B3A5B', borderWidth: 3,   borderColor: '#FFFFFF' }
    },
    geometries: NODES.map(function (n, i) {
      return { id: 'p' + i, position: new TMap.LatLng(n.lat, n.lng),
               styleId: n.kind === '餐饮' ? 'food' : 'spot',
               properties: { seq: i } };
    }),
    isStopPropagation: true
  });

  // 自定义信息窗体
  infoWindow = new TMap.InfoWindow({
    map: map, enableCustom: true, position: map.getCenter(), offset: { x: 0, y: -20 }
  });
  infoWindow.close();

  markerLayer.on('click', function (e) {
    var seq = e.geometry.properties.seq;
    showNode(seq, false);
  });
  map.on('click', function () { infoWindow.close(); setActive(-1); });

  buildSidebar();
  fitAll();
}

function iwDom(n) {
  var kindTag = n.status === 'verified' ? '<span class="tag ok">已核实</span>' : '<span class="tag check">待核实</span>';
  var dur = n.durationMin ? (n.durationMin >= 60 ? Math.floor(n.durationMin/60)+' 小时'+(n.durationMin%60 ? (n.durationMin%60)+' 分':'') : n.durationMin+' 分') : '—';
  return '<div id="iwCard">'
    + '<div class="iw-head"><span class="iw-name">' + n.name + '</span><span class="iw-close" data-iwclose>✕</span></div>'
    + '<div class="iw-body">'
    +   '<div class="iw-row"><span>第 ' + (n.dayIndex + 1) + ' 天（' + n.date.slice(5) + '）</span><span>' + kindTag + '</span></div>'
    +   '<div class="iw-row"><span>类型</span><span>' + n.kind + ' · ' + n.city + '</span></div>'
    +   '<div class="iw-row"><span>时间 / 停留</span><span>' + n.time + ' · 约 ' + dur + '</span></div>'
    +   '<div class="iw-row"><span>人均</span><span>¥ ' + n.costCNY + '</span></div>'
    +   '<div class="theme">当日主题：' + n.theme + '</div>'
    + '</div></div>';
}

function setActive(seq) {
  markerLayer.setGeometries(markerLayer.getGeometries().map(function (g) {
    var node = NODES[+g.id.slice(1)];
    var want = (+g.id.slice(1) === seq) ? 'active' : (node.kind === '餐饮' ? 'food' : 'spot');
    if (g.styleId !== want) { g.styleId = want; return g; }
    return g;
  }));
  document.querySelectorAll('.node').forEach(function (el) {
    el.classList.toggle('active', +el.dataset.seq === seq);
  });
}

function showNode(seq, pan) {
  var n = NODES[seq];
  var pos = new TMap.LatLng(n.lat, n.lng);
  infoWindow.open();
  infoWindow.setPosition(pos);
  infoWindow.setContent(iwDom(n));
  if (pan !== false) {
    map.setZoom(Math.max(map.getZoom(), 10.5));
    map.setCenter(pos);
  }
  currentSeq = seq;
  setActive(seq);
}

// 信息窗内点击：document 捕获阶段拦截，避免冒泡成地图点击把窗口关掉
document.addEventListener('click', function (ev) {
  if (!infoWindow || !infoWindow.dom || !infoWindow.dom.contains(ev.target)) return;
  if (ev.target.dataset && ev.target.dataset.iwclose !== undefined) infoWindow.close();
  ev.stopPropagation();
}, true);

function buildSidebar() {
  document.getElementById('cnt').textContent = NODES.length;
  var html = '';
  NODES.forEach(function (n, i) {
    if (i === 0 || n.dayIndex !== NODES[i-1].dayIndex) {
      var d = n;
      var migrate = n.theme.indexOf('大交通') >= 0 ? ' migrate-day' : '';
      html += '<div class="day' + migrate + '"><div class="day-head">'
        + '<span class="day-badge">D' + (n.dayIndex + 1) + '</span>'
        + '<span class="day-title">' + n.theme + '</span>'
        + '<span class="day-city">' + n.date.slice(5) + '</span></div>';
    }
    html += '<div class="node kind-' + n.kind + '" data-seq="' + i + '">'
      + '<span class="dot"></span><span class="name">' + n.name + '</span>'
      + '<span class="time">' + n.time + '</span></div>';
    if (i === NODES.length - 1 || NODES[i+1].dayIndex !== n.dayIndex) html += '</div>';
  });
  document.getElementById('daylist').innerHTML = html;
  document.getElementById('daylist').addEventListener('click', function (ev) {
    var el = ev.target.closest('.node');
    if (el) showNode(+el.dataset.seq, true);
  });
}

function fitAll() {
  var lats = NODES.map(function (n) { return n.lat; }), lngs = NODES.map(function (n) { return n.lng; });
  map.fitBounds(new TMap.LatLngBounds(
    new TMap.LatLng(Math.min.apply(null, lats) - 0.4, Math.min.apply(null, lngs) - 0.4),
    new TMap.LatLng(Math.max.apply(null, lats) + 0.4, Math.max.apply(null, lngs) + 0.4)));
}

/* 巡游足迹 */
var btnTour = document.getElementById('btnTour'), tip = document.getElementById('tourTip');
btnTour.addEventListener('click', function () {
  if (timer) { stopTour(); return; }
  btnTour.textContent = '■ 停止巡游'; btnTour.classList.add('playing'); tip.style.display = 'block';
  var i = 0;
  function step() {
    if (i >= NODES.length) { stopTour(); return; }
    showNode(i, true);
    tip.textContent = '巡游中 · ' + (i + 1) + '/' + NODES.length + ' ' + NODES[i].name;
    i++;
    timer = setTimeout(step, 2600);
  }
  step();
});
function stopTour() {
  clearTimeout(timer); timer = null;
  btnTour.textContent = '▶ 巡游足迹'; btnTour.classList.remove('playing');
  tip.style.display = 'none';
}

/* 深浅主题 */
document.getElementById('btnTheme').addEventListener('click', function () {
  var dark = document.documentElement.classList.toggle('dark');
  this.textContent = dark ? '浅色' : '深色';
  try { map.setMapStyleId(dark ? 'DARK' : 'DEFAULT'); } catch (e) { console.warn('切换底图样式失败', e); }
});

initMap();
</script>
</body>
</html>
"""

html = html.replace("__KEY__", KEY).replace("__NODES__", json.dumps(nodes, ensure_ascii=False)).replace(
    "__ARCS__", json.dumps(arcs, ensure_ascii=False))

out_html = os.path.join(HERE, "腾冲丽江足迹地图.html")
open(out_html, "w", encoding="utf-8").write(html)
print("OK", out_html, nodes_json_path, "nodes:", len(nodes), "arcs:", len(arcs))
