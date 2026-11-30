// Link-R World × Paper Roadbook 3D — 协议类型层
//
// trip.json / scene.json 是 3D 纸雕路书的两大标准协议（与渲染引擎解耦）：
//   trip.json  —— 行程、日期、节点、消费、相册（旅行内容）
//   scene.json —— 地形、坐标、路线、镜头、主题、3D 组件（三维渲染）
// 本文件只定义类型与常量，不做任何计算；映射逻辑在 roadbookAdapter.ts。

/** 节点类别：scenic 景点 · food 餐饮 · stay 住宿 · transit 交通 · experience 体验 */
export type RoadbookNodeCategory = 'scenic' | 'food' | 'stay' | 'transit' | 'experience';

export interface RoadbookMedia {
  id: string;
  type: 'image';
  /** dataURL 或站点相对路径 */
  dataUrlOrPath: string;
  caption?: string;
}

export interface RoadbookCity {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export interface RoadbookNode {
  id: string;
  name: string;
  category: RoadbookNodeCategory;
  lat: number;
  lng: number;
  timeSlot?: string;
  note?: string;
  cost?: number;
  isConfirmed?: boolean;
  media?: RoadbookMedia[];
}

export interface RoadbookDay {
  dayIndex: number;
  cityId: string;
  summary: string;
  nodes: RoadbookNode[];
}

export interface RoadbookTripSchema {
  version: '1.0';
  tripId: string;
  shareCode?: string;
  title: string;
  dateRange?: { start: string; end: string };
  cities: RoadbookCity[];
  days: RoadbookDay[];
  ledger: {
    currency: 'CNY';
    totalEstimated: number;
    totalConfirmed: number;
  };
}

/* ── scene.json ─────────────────────────────────────────────── */

export type RoadbookThemeId = 'morandi-paper' | 'warm-journal' | 'night-starlight';

export type RoadbookRelief = 'mountain' | 'basin' | 'coastal' | 'plateau' | 'urban';

export type RoadbookPrefab =
  | 'old-town'
  | 'volcano'
  | 'hot-spring'
  | 'peak'
  | 'tree-cluster'
  | 'train'
  | 'car'
  | 'pin';

export type RoadbookTransportMode = 'walk' | 'car' | 'train' | 'flight';

export interface RoadbookProp {
  id: string;
  prefab: RoadbookPrefab;
  position: [number, number, number];
  scale: number;
  rotationY: number;
  linkedNodeId?: string;
}

export interface RoadbookRoute {
  dayIndex: number;
  color: string;
  points: [number, number, number][];
  transportMode: RoadbookTransportMode;
}

export interface RoadbookCameraPreset {
  pos: [number, number, number];
  target: [number, number, number];
}

export interface RoadbookSceneSchema {
  version: '1.0';
  theme: RoadbookThemeId;
  bounds: {
    centerLat: number;
    centerLng: number;
    /** 世界单位 / 经纬度（投影比例尺），> 0 */
    scale: number;
  };
  terrain: {
    baseRelief: RoadbookRelief;
    /** 地形噪波种子（决定纸雕山体起伏，可复现） */
    elevationSeed: number;
    waterBodies: Array<{ type: 'river' | 'lake' | 'sea'; points: [number, number][] }>;
  };
  props: RoadbookProp[];
  routes: RoadbookRoute[];
  cameraPresets: {
    overview: RoadbookCameraPreset;
    dayFocus: Record<number, RoadbookCameraPreset>;
  };
}

/* ── 质检报告（字段校验 + 场景饱满度）───────────────────────── */

export interface RoadbookQualityIssue {
  level: 'error' | 'warn';
  code: string;
  message: string;
  /** 出问题的字段路径，如 days[2].nodes */
  path?: string;
}

export interface RoadbookQualityReport {
  ok: boolean;
  errors: RoadbookQualityIssue[];
  warnings: RoadbookQualityIssue[];
}

export interface RoadbookBundle {
  trip: RoadbookTripSchema;
  scene: RoadbookSceneSchema;
  report: RoadbookQualityReport;
}

/* ── 主题色板（Morandi 体系对齐 global.css 低饱和色）─────────── */

export interface RoadbookThemePalette {
  id: RoadbookThemeId;
  label: string;
  sky: string;
  groundLow: string;
  groundMid: string;
  groundHigh: string;
  water: string;
  paper: string;
  accent: string;
  routeColors: string[];
  textOnSky: string;
}

export const ROADBOOK_THEMES: Record<RoadbookThemeId, RoadbookThemePalette> = {
  'morandi-paper': {
    id: 'morandi-paper',
    label: 'Morandi 纸雕',
    sky: '#EDE9E2',
    groundLow: '#A99E8B',
    groundMid: '#A8B5A5',
    groundHigh: '#8FA8B8',
    water: '#9FB8C4',
    paper: '#F5F2EC',
    accent: '#B5791F',
    routeColors: ['#8FA8B8', '#B5791F', '#8CA79B', '#A396A8', '#C4B49A', '#9A7B8A'],
    textOnSky: '#3A4550',
  },
  'warm-journal': {
    id: 'warm-journal',
    label: '暖阳手账',
    sky: '#F6EFE4',
    groundLow: '#C2A886',
    groundMid: '#C9A87C',
    groundHigh: '#B5791F',
    water: '#A9C4C9',
    paper: '#FBF6EC',
    accent: '#C06B3E',
    routeColors: ['#C06B3E', '#B5791F', '#8CA79B', '#A3846B', '#C4B49A', '#8E7AA0'],
    textOnSky: '#4A3B2E',
  },
  'night-starlight': {
    id: 'night-starlight',
    label: '夜间星轨',
    sky: '#2E3644',
    groundLow: '#3E4757',
    groundMid: '#5C6B7E',
    groundHigh: '#7E8FA3',
    water: '#3D5A70',
    paper: '#E8E4DC',
    accent: '#D9B26F',
    routeColors: ['#D9B26F', '#8FA8B8', '#A8B5A5', '#B79FB4', '#C4B49A', '#8EC3C9'],
    textOnSky: '#EDE9E2',
  },
};
