// Link-R World × Paper Roadbook 3D — 纸雕微缩景观渲染组件
//
// 约束对齐：
//   - three 只在这里动态 import('three')，工作台首屏不扛 3D 引擎（按需加载）；
//   - 全部几何程序化生成（零外部模型 / 零 CDN），单文件打包体积可控；
//   - 关闭即 dispose：几何、材质、纹理、渲染器全量释放；
//   - WebGL 不可用 / 上下文丢失时降级为 2D 信息卡（rb-fallback），绝不白屏。

import { useEffect, useRef, useState } from 'react';
import type * as THREE from 'three';
import type { RoadbookNode, RoadbookSceneSchema, RoadbookTripSchema } from '../lib/roadbookTypes';
import { ROADBOOK_THEMES } from '../lib/roadbookTypes';
import { terrainHeight } from '../lib/roadbookAdapter';

export interface PaperRoadbook3DProps {
  trip: RoadbookTripSchema;
  scene: RoadbookSceneSchema;
  /** 当前高亮天（null = 全景） */
  activeDay: number | null;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  /** 减少动态效果（跟随系统偏好） */
  reducedMotion?: boolean;
}

function findNode(trip: RoadbookTripSchema, nodeId: string | null): RoadbookNode | null {
  if (!nodeId) return null;
  for (const d of trip.days) {
    for (const n of d.nodes) if (n.id === nodeId) return n;
  }
  return null;
}

export function PaperRoadbook3D({
  trip,
  scene,
  activeDay,
  selectedNodeId,
  onSelectNode,
  reducedMotion,
}: PaperRoadbook3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const labelLayerRef = useRef<HTMLDivElement | null>(null);
  const selectRef = useRef(onSelectNode);
  selectRef.current = onSelectNode;
  const activeDayRef = useRef(activeDay);
  activeDayRef.current = activeDay;
  const selectedRef = useRef(selectedNodeId);
  selectedRef.current = selectedNodeId;
  const apiRef = useRef<{ focusDay: (d: number | null) => void } | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    setFailed(false);
    setReady(false);

    (async () => {
      let T3: typeof import('three');
      try {
        T3 = await import('three');
      } catch {
        if (!cancelled) setFailed(true);
        return;
      }
      if (cancelled) return;

      try {
        const palette = ROADBOOK_THEMES[scene.theme] ?? ROADBOOK_THEMES['morandi-paper'];
        const width = Math.max(320, host.clientWidth);
        const height = Math.max(260, host.clientHeight);

        /* ── 渲染器 / 相机 / 光 ── */
        const renderer = new T3.WebGLRenderer({ antialias: true, alpha: false });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        renderer.setClearColor(new T3.Color(palette.sky), 1);
        renderer.domElement.setAttribute('data-testid', 'rb-canvas');
        renderer.domElement.style.display = 'block';
        renderer.domElement.style.width = '100%';
        renderer.domElement.style.height = '100%';
        renderer.domElement.style.touchAction = 'none';
        host.appendChild(renderer.domElement);

        const scene3 = new T3.Scene();
        scene3.fog = new T3.Fog(new T3.Color(palette.sky).getHex(), 180, 420);
        const camera = new T3.PerspectiveCamera(42, width / height, 0.5, 900);

        scene3.add(new T3.AmbientLight(0xffffff, 0.72));
        const sun = new T3.DirectionalLight(0xfff4e2, 0.85);
        sun.position.set(70, 120, 55);
        scene3.add(sun);
        const fill = new T3.DirectionalLight(0xdfe8f2, 0.35);
        fill.position.set(-60, 40, -80);
        scene3.add(fill);

        /* ── 纸雕台座 + 地形 ── */
        const relief = scene.terrain.baseRelief;
        const seed = scene.terrain.elevationSeed;
        const slab = new T3.Mesh(
          new T3.BoxGeometry(128, 6, 128),
          new T3.MeshLambertMaterial({ color: new T3.Color(palette.paper).getHex(), flatShading: true }),
        );
        slab.position.y = -5.2;
        scene3.add(slab);

        const terrGeo = new T3.PlaneGeometry(120, 120, 88, 88);
        terrGeo.rotateX(-Math.PI / 2);
        const pos = terrGeo.attributes.position as THREE.BufferAttribute;
        const colors = new Float32Array(pos.count * 3);
        const cLow = new T3.Color(palette.groundLow);
        const cMid = new T3.Color(palette.groundMid);
        const cHigh = new T3.Color(palette.groundHigh);
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const z = pos.getZ(i);
          const y = terrainHeight(x, z, seed, relief);
          pos.setY(i, y);
          const t = Math.min(1, Math.max(0, (y + 3) / 8));
          const c = t < 0.5 ? cLow.clone().lerp(cMid, t * 2) : cMid.clone().lerp(cHigh, (t - 0.5) * 2);
          colors[i * 3] = c.r;
          colors[i * 3 + 1] = c.g;
          colors[i * 3 + 2] = c.b;
        }
        terrGeo.setAttribute('color', new T3.BufferAttribute(colors, 3));
        terrGeo.computeVertexNormals();
        scene3.add(new T3.Mesh(terrGeo, new T3.MeshLambertMaterial({ vertexColors: true, flatShading: true })));

        /* ── 水面 ── */
        for (const wb of scene.terrain.waterBodies) {
          const shape = new T3.Shape();
          wb.points.forEach(([px, pz], i) => (i === 0 ? shape.moveTo(px, pz) : shape.lineTo(px, pz)));
          shape.closePath();
          const water = new T3.Mesh(
            new T3.ShapeGeometry(shape),
            new T3.MeshLambertMaterial({
              color: new T3.Color(palette.water).getHex(),
              transparent: true,
              opacity: 0.88,
              side: T3.DoubleSide,
            }),
          );
          water.rotation.x = -Math.PI / 2;
          water.position.y = wb.type === 'sea' ? 0.8 : 1.6;
          scene3.add(water);
        }

        /* ── 纸雕道具（程序化 prefab）── */
        const mat = (hex: string, flat = true) =>
          new T3.MeshLambertMaterial({ color: new T3.Color(hex).getHex(), flatShading: flat });

        function buildPrefab(prefab: string): THREE.Group {
          const g = new T3.Group();
          const paper = mat(palette.paper);
          const accent = mat(palette.accent);
          const green = mat(palette.groundMid);
          const deep = mat(palette.groundHigh);
          if (prefab === 'volcano') {
            const cone = new T3.Mesh(new T3.ConeGeometry(6, 8, 7), mat(palette.groundHigh));
            cone.position.y = 4;
            g.add(cone);
            const crater = new T3.Mesh(new T3.TorusGeometry(1.6, 0.7, 6, 10), accent);
            crater.rotation.x = Math.PI / 2;
            crater.position.y = 8;
            g.add(crater);
          } else if (prefab === 'hot-spring') {
            const pool = new T3.Mesh(new T3.CylinderGeometry(3.4, 3.4, 0.6, 12), mat(palette.water));
            pool.position.y = 0.5;
            g.add(pool);
            for (let i = 0; i < 3; i++) {
              const puff = new T3.Mesh(new T3.SphereGeometry(0.9 - i * 0.18, 6, 6), paper);
              puff.position.set(Math.sin(i * 2) * 1.2, 1.8 + i * 1.1, Math.cos(i * 2) * 1.2);
              g.add(puff);
            }
          } else if (prefab === 'old-town') {
            for (let i = 0; i < 4; i++) {
              const w = 2.4 + (i % 2) * 0.9;
              const b = new T3.Mesh(new T3.BoxGeometry(w, 2.6 + (i % 3), w), mat(i % 2 ? palette.paper : palette.groundLow));
              b.position.set((i - 1.5) * 3.2, (2.6 + (i % 3)) / 2, (i % 2) * 1.6 - 0.8);
              g.add(b);
              const roof = new T3.Mesh(new T3.ConeGeometry(w * 0.85, 1.6, 4), accent);
              roof.position.copy(b.position).setY(b.position.y + (2.6 + (i % 3)) / 2 + 0.8);
              roof.rotation.y = Math.PI / 4;
              g.add(roof);
            }
          } else if (prefab === 'peak') {
            for (let i = 0; i < 3; i++) {
              const cone = new T3.Mesh(new T3.ConeGeometry(4.4 - i, 6 + i * 2.6, 6), mat(i === 0 ? palette.groundMid : palette.groundHigh));
              cone.position.set((i - 1) * 4.4, (6 + i * 2.6) / 2, i * 2 - 1.5);
              g.add(cone);
            }
          } else if (prefab === 'tree-cluster') {
            for (let i = 0; i < 5; i++) {
              const trunk = new T3.Mesh(new T3.CylinderGeometry(0.28, 0.36, 1.6, 5), mat(palette.groundLow));
              const ang = (i / 5) * Math.PI * 2;
              trunk.position.set(Math.cos(ang) * 2.2, 0.8, Math.sin(ang) * 2.2);
              g.add(trunk);
              const crown = new T3.Mesh(new T3.ConeGeometry(1.5, 2.8, 6), green);
              crown.position.copy(trunk.position).setY(2.8);
              g.add(crown);
            }
          } else if (prefab === 'train') {
            const body = new T3.Mesh(new T3.BoxGeometry(7, 2.2, 2.4), accent);
            body.position.y = 1.4;
            g.add(body);
            const roofT = new T3.Mesh(new T3.BoxGeometry(7.2, 0.5, 2.6), paper);
            roofT.position.y = 2.7;
            g.add(roofT);
            for (let i = 0; i < 3; i++) {
              const win = new T3.Mesh(new T3.BoxGeometry(1.2, 0.8, 0.12), deep);
              win.position.set(-2.2 + i * 2.2, 1.7, 1.26);
              g.add(win);
            }
          } else if (prefab === 'car') {
            const body = new T3.Mesh(new T3.BoxGeometry(3.6, 1.2, 1.9), accent);
            body.position.y = 0.95;
            g.add(body);
            const cab = new T3.Mesh(new T3.BoxGeometry(1.9, 1, 1.7), paper);
            cab.position.set(-0.2, 1.9, 0);
            g.add(cab);
          } else {
            // pin：细杆 + 圆头（城市 / 默认标记）
            const stem = new T3.Mesh(new T3.CylinderGeometry(0.22, 0.22, 3.4, 6), deep);
            stem.position.y = 1.7;
            g.add(stem);
            const head = new T3.Mesh(new T3.SphereGeometry(1.15, 10, 10), accent);
            head.position.y = 4;
            g.add(head);
          }
          return g;
        }

        const propGroups: Array<{ group: THREE.Group; nodeId?: string; dayIndex: number }> = [];
        const nodeDay = new Map<string, number>();
        trip.days.forEach((d) => d.nodes.forEach((n) => nodeDay.set(n.id, d.dayIndex)));
        for (const p of scene.props) {
          const g = buildPrefab(p.prefab);
          g.position.set(p.position[0], p.position[1], p.position[2]);
          g.scale.setScalar(p.scale);
          g.rotation.y = p.rotationY;
          const dayIndex = p.linkedNodeId ? (nodeDay.get(p.linkedNodeId) ?? -1) : -2;
          g.traverse((obj) => {
            obj.userData.nodeId = p.linkedNodeId;
            obj.userData.dayIndex = dayIndex;
          });
          scene3.add(g);
          propGroups.push({ group: g, nodeId: p.linkedNodeId, dayIndex });
        }

        /* ── 每日轨迹光带 ── */
        const routeObjs: Array<{
          mesh: THREE.Mesh;
          curve: THREE.CatmullRomCurve3;
          dayIndex: number;
          marker: THREE.Mesh;
        }> = [];
        for (const r of scene.routes) {
          if (r.points.length < 2) continue;
          // 折线加密 + 段中起拱：轨迹贴节点但越过屋顶（光带感），
          // 否则城市簇内轨迹整个被纸雕建筑吞掉（2026-11-29 包围盒实锤）
          const raw = r.points.map((p) => new T3.Vector3(p[0], p[1], p[2]));
          const dense: THREE.Vector3[] = [];
          for (let s = 0; s < raw.length - 1; s++) {
            for (let k = 0; k < 6; k++) {
              const t = k / 6;
              const x = raw[s].x + (raw[s + 1].x - raw[s].x) * t;
              const z = raw[s].z + (raw[s + 1].z - raw[s].z) * t;
              const arch = 6.0 * Math.sin(Math.PI * t);
              const y = raw[s].y + (raw[s + 1].y - raw[s].y) * t + arch;
              dense.push(new T3.Vector3(x, Math.max(y, terrainHeight(x, z, seed, relief) + 3.2), z));
            }
          }
          dense.push(raw[raw.length - 1].clone().setY(
            Math.max(raw[raw.length - 1].y, terrainHeight(raw[raw.length - 1].x, raw[raw.length - 1].z, seed, relief) + 2.2),
          ));
          const curve = new T3.CatmullRomCurve3(dense);
          const geo = new T3.TubeGeometry(curve, 48, 1.0, 6, false);
          const mesh = new T3.Mesh(
            geo,
            new T3.MeshBasicMaterial({
              // 主题色 + 提饱和：Morandi 原色与灰绿地形同化，0.62 细管实测「隐身」（2026-11-30 红管实验）
              color: new T3.Color(r.color).offsetHSL(0, 0.3, -0.02),
              transparent: true,
              opacity: 0.96,
            }),
          );
          mesh.renderOrder = 5;
          scene3.add(mesh);
          const marker = new T3.Mesh(
            new T3.SphereGeometry(0.85, 10, 10),
            new T3.MeshBasicMaterial({ color: new T3.Color(palette.accent).getHex() }),
          );
          marker.visible = false;
          scene3.add(marker);
          routeObjs.push({ mesh, curve, dayIndex: r.dayIndex, marker });
        }

        /* ── 城市名标签（HTML 覆盖层，逐帧投影）── */
        const labelLayer = labelLayerRef.current;
        const labels: Array<{ el: HTMLDivElement; pos: THREE.Vector3 }> = [];
        if (labelLayer) {
          labelLayer.innerHTML = '';
          for (const c of trip.cities) {
            // 城市 pin 是 p-city-<id>
            const prop = scene.props.find((p) => p.id === `p-city-${c.id}`);
            const at = prop ? new T3.Vector3(prop.position[0], prop.position[1] + 6.5, prop.position[2]) : new T3.Vector3();
            const el = document.createElement('div');
            el.className = 'rb-city-label';
            el.textContent = c.name;
            labelLayer.appendChild(el);
            labels.push({ el, pos: at });
          }
        }

        /* ── 自研轻量 orbit（拖拽旋转 / 滚轮缩放 / 双指缩放）── */
        const camState = {
          theta: 0.85,
          phi: 0.82,
          radius: 175,
          target: new T3.Vector3(0, 0, 0),
          goalTheta: 0.85,
          goalPhi: 0.82,
          goalRadius: 175,
          goalTarget: new T3.Vector3(0, 0, 0),
        };
        const ov = scene.cameraPresets.overview;
        camState.target.set(ov.target[0], ov.target[1], ov.target[2]);
        camState.goalTarget.copy(camState.target);

        const applyCam = () => {
          const { theta, phi, radius, target } = camState;
          camera.position.set(
            target.x + radius * Math.sin(phi) * Math.sin(theta),
            target.y + radius * Math.cos(phi),
            target.z + radius * Math.sin(phi) * Math.cos(theta),
          );
          camera.lookAt(target);
        };
        applyCam();

        let dragging = false;
        let moved = 0;
        let lastX = 0;
        let lastY = 0;
        const pointers = new Map<number, { x: number; y: number }>();
        let pinchStart = 0;

        const onPointerDown = (e: PointerEvent) => {
          renderer.domElement.setPointerCapture(e.pointerId);
          pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
          } else {
            dragging = true;
            moved = 0;
            lastX = e.clientX;
            lastY = e.clientY;
          }
        };
        const onPointerMove = (e: PointerEvent) => {
          if (!pointers.has(e.pointerId)) return;
          pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            if (pinchStart > 0) {
              camState.goalRadius = Math.min(320, Math.max(48, camState.goalRadius * (pinchStart / dist)));
              pinchStart = dist;
            }
            return;
          }
          if (!dragging) return;
          const dx = e.clientX - lastX;
          const dy = e.clientY - lastY;
          moved += Math.abs(dx) + Math.abs(dy);
          lastX = e.clientX;
          lastY = e.clientY;
          camState.goalTheta += dx * 0.0052;
          camState.goalPhi = Math.min(1.42, Math.max(0.28, camState.goalPhi - dy * 0.0042));
        };
        const onPointerUp = (e: PointerEvent) => {
          pointers.delete(e.pointerId);
          if (pointers.size < 2) pinchStart = 0;
          dragging = false;
          if (moved < 7) {
            // 点击 → 射线拾取节点
            const rect = renderer.domElement.getBoundingClientRect();
            const ndc = new T3.Vector2(
              ((e.clientX - rect.left) / rect.width) * 2 - 1,
              -((e.clientY - rect.top) / rect.height) * 2 + 1,
            );
            const ray = new T3.Raycaster();
            ray.setFromCamera(ndc, camera);
            const hits = ray.intersectObjects(scene3.children, true);
            const hit = hits.find((h) => h.object.userData && h.object.userData.nodeId);
            selectRef.current(hit ? (hit.object.userData.nodeId as string) : null);
          }
        };
        const onWheel = (e: WheelEvent) => {
          e.preventDefault();
          camState.goalRadius = Math.min(320, Math.max(48, camState.goalRadius * (e.deltaY > 0 ? 1.08 : 0.92)));
        };
        const dom = renderer.domElement;
        dom.addEventListener('pointerdown', onPointerDown);
        dom.addEventListener('pointermove', onPointerMove);
        dom.addEventListener('pointerup', onPointerUp);
        dom.addEventListener('pointercancel', onPointerUp);
        dom.addEventListener('wheel', onWheel, { passive: false });

        /* ── 主题高亮：按 activeDay 调轨迹/道具透明度 ── */
        const applyHighlight = () => {
          const day = activeDayRef.current;
          for (const r of routeObjs) {
            const m = r.mesh.material as THREE.MeshBasicMaterial;
            m.opacity = day === null || r.dayIndex === day ? 0.95 : 0.18;
            r.marker.visible = day !== null && r.dayIndex === day && !reducedMotion;
          }
          for (const p of propGroups) {
            const active = day === null || p.dayIndex < 0 || p.dayIndex === day || p.dayIndex === -2;
            p.group.traverse((obj) => {
              const mesh = obj as THREE.Mesh;
              if (mesh.isMesh && mesh.material) {
                const mm = mesh.material as THREE.Material & { opacity: number; transparent: boolean };
                mm.transparent = !active;
                mm.opacity = active ? 1 : 0.1;
              }
            });
          }
        };
        applyHighlight();
        // 可观测性：场景对象数写进 canvas data 属性（E2E / 排障用）
        dom.dataset.routes = String(routeObjs.length);
        dom.dataset.props = String(propGroups.length);
        dom.dataset.routePoints = String(scene.routes.reduce((s, r) => s + r.points.length, 0));

        /* ── 相机动画目标 ── */
        const focusDay = (day: number | null) => {
          const preset =
            day !== null ? scene.cameraPresets.dayFocus[day] : scene.cameraPresets.overview;
          if (preset) {
            camState.goalTarget.set(preset.target[0], preset.target[1], preset.target[2]);
            const dx = preset.pos[0] - preset.target[0];
            const dy = preset.pos[1] - preset.target[1];
            const dz = preset.pos[2] - preset.target[2];
            camState.goalRadius = Math.min(320, Math.max(48, Math.sqrt(dx * dx + dy * dy + dz * dz)));
            camState.goalTheta = Math.atan2(dx, dz);
            camState.goalPhi = Math.min(1.42, Math.max(0.28, Math.acos(dy / camState.goalRadius)));
          }
          applyHighlight();
        };
        focusDay(activeDayRef.current);
        apiRef.current = { focusDay };

        /* ── 渲染循环 ── */
        let raf = 0;
        const tick = (t: number) => {
          raf = requestAnimationFrame(tick);
          const k = reducedMotion ? 1 : 0.12;
          camState.theta += (camState.goalTheta - camState.theta) * k;
          camState.phi += (camState.goalPhi - camState.phi) * k;
          camState.radius += (camState.goalRadius - camState.radius) * k;
          camState.target.lerp(camState.goalTarget, k);
          applyCam();
          if (!reducedMotion) {
            for (const r of routeObjs) {
              if (!r.marker.visible) continue;
              const u = ((t / 3600) % 1);
              const pt = r.curve.getPointAt(u);
              r.marker.position.copy(pt);
            }
          }
          if (labelLayer) {
            const w2 = renderer.domElement.clientWidth;
            const h2 = renderer.domElement.clientHeight;
            for (const lb of labels) {
              const v = lb.pos.clone().project(camera);
              const x = (v.x * 0.5 + 0.5) * w2;
              const y = (-v.y * 0.5 + 0.5) * h2;
              lb.el.style.transform = `translate(-50%,-100%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
              lb.el.style.opacity = v.z < 1 ? '1' : '0';
            }
          }
          renderer.render(scene3, camera);
        };
        raf = requestAnimationFrame(tick);

        /* ── 尺寸自适应 ── */
        const ro = new ResizeObserver(() => {
          const w = Math.max(320, host.clientWidth);
          const h = Math.max(260, host.clientHeight);
          renderer.setSize(w, h);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        });
        ro.observe(host);

        cleanup = () => {
          apiRef.current = null;
          cancelAnimationFrame(raf);
          ro.disconnect();
          dom.removeEventListener('pointerdown', onPointerDown);
          dom.removeEventListener('pointermove', onPointerMove);
          dom.removeEventListener('pointerup', onPointerUp);
          dom.removeEventListener('pointercancel', onPointerUp);
          dom.removeEventListener('wheel', onWheel);
          scene3.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (mesh.isMesh) {
              mesh.geometry?.dispose();
              const m = mesh.material as THREE.Material | THREE.Material[];
              if (Array.isArray(m)) m.forEach((x) => x.dispose());
              else m?.dispose();
            }
          });
          renderer.dispose();
          if (renderer.domElement.parentElement === host) host.removeChild(renderer.domElement);
          if (labelLayer) labelLayer.innerHTML = '';
        };
        setReady(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      if (cleanup) cleanup();
    };
    // scene/trip 变化即重建（主题切换走这里）
  }, [trip, scene, reducedMotion]);

  // activeDay 变化不重建，只调高亮与相机
  useEffect(() => {
    apiRef.current?.focusDay(activeDay);
  }, [activeDay]);

  const selected = findNode(trip, selectedNodeId);

  return (
    <div className="rb-stage" data-testid="rb-stage">
      {failed ? (
        <div className="rb-fallback" data-testid="rb-fallback">
          <p className="rb-fb-title">{trip.title}</p>
          <p className="rb-fb-sub">
            当前环境未启用 WebGL，3D 纸雕路书已降级为行程速览。以下数据即 trip.json 内容：
          </p>
          <ul className="rb-fb-list">
            {trip.days.map((d) => (
              <li key={d.dayIndex}>
                <b>第 {d.dayIndex + 1} 天</b> · {d.cityId} · {d.summary} —— {d.nodes.map((n) => n.name).join(' / ')}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <div className="rb-canvas-host" ref={hostRef} />
          <div className="rb-label-layer" ref={labelLayerRef} aria-hidden="true" />
          {!ready ? (
            <div className="rb-loading" data-testid="rb-loading">
              纸雕场景生成中…
            </div>
          ) : null}
          {selected ? (
            <div className="rb-node-card" data-testid="rb-node-card">
              <button
                type="button"
                className="rb-node-close"
                onClick={() => onSelectNode(null)}
                aria-label="关闭详情"
              >
                ×
              </button>
              <p className="rb-node-cat">{selected.category}</p>
              <p className="rb-node-name">{selected.name}</p>
              <p className="rb-node-meta">
                {selected.timeSlot ? <span>{selected.timeSlot}</span> : null}
                {selected.cost !== undefined ? <span>¥ {selected.cost}</span> : null}
                <span>{selected.isConfirmed ? '已确认' : '估算'}</span>
              </p>
              {selected.note ? <p className="rb-node-note">{selected.note}</p> : null}
              {selected.media && selected.media.length > 0 ? (
                <div className="rb-node-media">
                  {selected.media.map((m) => (
                    <img key={m.id} src={m.dataUrlOrPath} alt={m.caption ?? selected.name} />
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
