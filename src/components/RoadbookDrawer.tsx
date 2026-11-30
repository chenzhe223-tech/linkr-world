// Link-R World × Paper Roadbook 3D — 工作台 3D 路书抽屉
//
// 职责：主题切换（Morandi 纸雕 / 暖阳手账 / 夜间星轨）、按天聚焦与轨迹播放、
// 记忆照片脱敏挂载、trip.json / scene.json / 路书数据包导出、质检报告展示。

import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Trip } from '../lib/types';
import type { RoadbookMedia, RoadbookThemeId } from '../lib/roadbookTypes';
import { ROADBOOK_THEMES } from '../lib/roadbookTypes';
import { roadbookBundleJson, tripToRoadbook } from '../lib/roadbookAdapter';
import { sanitizeImageFile } from '../lib/mediaSanitizer';
import { PaperRoadbook3D } from './PaperRoadbook3D';

export interface RoadbookDrawerProps {
  trip: Trip;
  open: boolean;
  onClose: () => void;
}

const THEME_IDS: RoadbookThemeId[] = ['morandi-paper', 'warm-journal', 'night-starlight'];

function downloadJSON(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export function RoadbookDrawer({ trip, open, onClose }: RoadbookDrawerProps) {
  const [theme, setTheme] = useState<RoadbookThemeId>('morandi-paper');
  const [activeDay, setActiveDay] = useState<number | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [mediaByNodeId, setMediaByNodeId] = useState<Record<string, RoadbookMedia[]>>({});
  const [playing, setPlaying] = useState(false);
  const [note, setNote] = useState('');
  const [sanitizing, setSanitizing] = useState(false);
  const timerRef = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const bundle = useMemo(
    () => tripToRoadbook(trip, { theme, mediaByNodeId, memories: [] }),
    [trip, theme, mediaByNodeId],
  );

  if (!open) return null;

  const stopPlay = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setPlaying(false);
  };

  const startPlay = () => {
    if (timerRef.current !== null) return;
    setPlaying(true);
    let i = activeDay ?? 0;
    setActiveDay(i);
    timerRef.current = window.setInterval(() => {
      i = (i + 1) % Math.max(1, trip.days.length);
      setActiveDay(i);
    }, 2600);
  };

  const onPickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setSanitizing(true);
    try {
      const clean = await sanitizeImageFile(file);
      const target =
        selectedNodeId ??
        bundle.trip.days[activeDay ?? 0]?.nodes[0]?.id ??
        bundle.trip.days[0]?.nodes[0]?.id;
      if (!target) {
        setNote('当前行程没有可挂载的节点');
        return;
      }
      const media: RoadbookMedia = {
        id: `m-${Date.now().toString(36)}`,
        type: 'image',
        dataUrlOrPath: clean.dataUrl,
        caption: file.name,
      };
      setMediaByNodeId((prev) => ({ ...prev, [target]: [...(prev[target] ?? []), media] }));
      setSelectedNodeId(target);
      setNote(`照片已脱敏压缩（${Math.round(clean.bytes / 1024)} KB）并挂载`);
    } catch {
      setNote('照片处理失败，请换一张图片');
    } finally {
      setSanitizing(false);
    }
  };

  const report = bundle.report;
  const palette = ROADBOOK_THEMES[theme];

  return createPortal(
    <div
      className="rb-mask"
      data-testid="roadbook-drawer"
      role="dialog"
      aria-label="3D 纸雕路书"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopPlay();
          onClose();
        }
      }}
    >
      <div className="rb-panel" onClick={(e) => e.stopPropagation()}>
        <div className="rb-toolbar">
          <div className="rb-tb-group" role="group" aria-label="主题">
            {THEME_IDS.map((tid) => (
              <button
                key={tid}
                type="button"
                className={`rb-chip${theme === tid ? ' is-on' : ''}`}
                data-testid={`rb-theme-${tid}`}
                onClick={() => setTheme(tid)}
              >
                {ROADBOOK_THEMES[tid].label}
              </button>
            ))}
          </div>
          <div className="rb-tb-group" role="group" aria-label="按天聚焦">
            <button
              type="button"
              className={`rb-chip${activeDay === null ? ' is-on' : ''}`}
              onClick={() => {
                stopPlay();
                setActiveDay(null);
              }}
            >
              全景
            </button>
            {trip.days.map((d, i) => (
              <button
                key={d.index}
                type="button"
                className={`rb-chip${activeDay === i ? ' is-on' : ''}`}
                data-testid={`rb-day-chip-${i}`}
                onClick={() => {
                  stopPlay();
                  setActiveDay(i);
                }}
              >
                D{i + 1}
              </button>
            ))}
            <button
              type="button"
              className="rb-chip"
              data-testid="rb-play"
              onClick={() => (playing ? stopPlay() : startPlay())}
            >
              {playing ? '⏸ 暂停' : '▶ 轨迹播放'}
            </button>
          </div>
          <div className="rb-tb-group">
            <button
              type="button"
              className="rb-chip"
              data-testid="rb-photo-btn"
              onClick={() => fileRef.current?.click()}
              disabled={sanitizing}
            >
              {sanitizing ? '脱敏中…' : '＋ 记忆照片'}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              data-testid="rb-photo-input"
              style={{ display: 'none' }}
              onChange={(e) => {
                void onPickPhoto(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="rb-chip"
              data-testid="rb-export-trip"
              onClick={() => downloadJSON('trip.json', bundle.trip)}
            >
              导出 trip.json
            </button>
            <button
              type="button"
              className="rb-chip"
              data-testid="rb-export-scene"
              onClick={() => downloadJSON('scene.json', bundle.scene)}
            >
              导出 scene.json
            </button>
            <button
              type="button"
              className="rb-chip is-strong"
              data-testid="rb-export-bundle"
              onClick={() => downloadJSON('roadbook-bundle.json', JSON.parse(roadbookBundleJson(bundle)))}
            >
              导出路书数据包
            </button>
            <button
              type="button"
              className="rb-chip"
              data-testid="rb-close"
              onClick={() => {
                stopPlay();
                onClose();
              }}
            >
              关闭
            </button>
          </div>
        </div>

        <div className="rb-body">
          <PaperRoadbook3D
            trip={bundle.trip}
            scene={bundle.scene}
            activeDay={activeDay}
            selectedNodeId={selectedNodeId}
            onSelectNode={setSelectedNodeId}
            reducedMotion={prefersReducedMotion()}
          />
          <aside className="rb-side" aria-label="路书信息">
            <div className="rb-report" data-testid="rb-report">
              <p className="rb-side-h" style={{ color: palette.accent }}>
                场本质检
              </p>
              {report.ok && report.warnings.length === 0 ? (
                <p className="rb-ok">✓ 字段校验与饱满度检查全部通过</p>
              ) : null}
              {report.errors.map((e, i) => (
                <p key={`e${i}`} className="rb-err">
                  ✗ {e.message}
                </p>
              ))}
              {report.warnings.map((w, i) => (
                <p key={`w${i}`} className="rb-warn">
                  ⚠ {w.message}
                </p>
              ))}
            </div>
            <div className="rb-side-sec">
              <p className="rb-side-h">导出说明</p>
              <p className="rb-side-text">
                trip.json 行程 / 消费 / 相册 · scene.json 地形 / 路线 / 镜头 · 数据包含两者 + 质检报告，
                可直接喂给独立 3D 路书引擎。
              </p>
            </div>
            <div className="rb-side-sec">
              <p className="rb-side-h">记忆照片</p>
              <p className="rb-side-text">
                照片在浏览器端重编码，EXIF / GPS / 设备信息全部剥离后再挂载到节点相册。
              </p>
              {note ? <p className="rb-side-note">{note}</p> : null}
            </div>
            <div className="rb-side-sec">
              <p className="rb-side-h">操作</p>
              <p className="rb-side-text">
                拖拽旋转 · 滚轮 / 双指缩放 · 点击纸雕建筑查看节点详情 · D1–D{trip.days.length} 按天聚焦。
              </p>
            </div>
          </aside>
        </div>
      </div>
    </div>,
    document.body,
  );
}
