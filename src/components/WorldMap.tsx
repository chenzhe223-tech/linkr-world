// Link-R World — 游戏化中国地图首页
//
// 产品核心理念：R = Roam · Route · Relate · Real · Remember
// Explore → Find Route → Resonance → Real → Memory → Roam Again
// 游戏是入口，旅行规划是核心价值：用「跳一跳」式的轻量探索采集旅行需求，
// 逐步替掉传统长问卷，降低用户表达旅行愿望的心理负担。
//
// 流程：
//   入口  中国地图 + 五个 R 路标（全部落在城市库的真实目的地）+ Start Exploring / Surprise Me / Resume
//   跳跃  每答完一站，小旅行家跳到下一个路标（纯 CSS 过渡，不做物理引擎）
//   问句  五站 = 五个 R：探索(目的地+风格) → 路径(时间+出发地+天数) → 共鸣(同行+节奏) → 真实(预算+自驾+备注) → 记忆(画像确认)
//   丰富  走到过的路标连成虚线，选中的目的地（可多城）作为金色终点亮起（与路标同城则合并）；可回跳改答案（不丢已填）
//   收口  画像卡确认，交给既有行程引擎生成（可随时跳过游戏直接填表单）
//
// 为什么用中国地图而不是世界地图：国内版的行程全部发生在国内，世界地图上中国只是一小块，
// 点全挤在一起既看不出方位也点不中；换成自研中国经纬线地图后，路标按真实经纬度落位，
// 相对方位与距离一眼可读，地图与行程卡片共用同一份坐标数据，不会各说一套。
//
// 站点为什么落在真实目的地城市：五个路标不只是「问题计数器」，它们本身就是能去旅行的地方
// （成都/西安/泉州/上海/北京，全部在目的地城市库里），每一站的引导句说明该 R 维度为什么在这里问这个问题。

import { useEffect, useMemo, useState } from "react";
import { getCity, type CityInfo, type CityId } from "../data/cities";
import {
  ALL_CITY_BY_KEY,
  HOT_CITIES,
  CITY_PROVINCES,
  searchCities,
  type CitySpot,
} from "../data/citiesAll";
import type { DateIssue } from "../lib/consistency";
import type { FiveR } from "../lib/types";
import { FIVE_R_META } from "../lib/tripMath";
import { AppHeader } from "../brand/AppHeader";
import { ChinaMap, type MapPinState, type MapPlace } from "./ChinaMap";

/* ── 旅程草稿（本地留存，支持 Resume Journey） ─────────────── */

export interface JourneyDraft {
  /** time: 'soon' | 'date' | 'undecided' */
  timeMode: "soon" | "date" | "undecided";
  startDate: string;
  /** 出发时段（去程班次按此排） */
  departSlot: "auto" | "morning" | "afternoon" | "evening";
  /** 抵达首站 / 离开末站的预计时间（"HH:MM"，可空） */
  arriveTime: string;
  leaveTime: string;
  /** 返程方案：workday = 赶周一 9 点上班；flexible = 时间随意 */
  returnPlan: "workday" | "flexible";
  origin: string;
  /** dest: 'picked' | 'later'（稍后按风格推荐） */
  destMode: "picked" | "later";
  /** 目的地城市（有序、可多选：点击顺序 = 路线顺序；key 为全量城市库 key，精选 13 城沿用 pinyin id） */
  cityIds: string[];
  days: number | null;
  styles: string[];
  companions: string;
  pace: string;
  budget: string;
  freeText: string;
  /** 自驾追问：每天驾驶时长 */
  driveHours: string;
  /** 走到的步骤（Resume 用） */
  step: number;
}

const DRAFT_KEY = "lrw-journey-draft";

const EMPTY_DRAFT: JourneyDraft = {
  timeMode: "soon",
  startDate: "",
  departSlot: "auto",
  arriveTime: "",
  leaveTime: "",
  returnPlan: "workday",
  origin: "",
  destMode: "picked",
  cityIds: [],
  days: null,
  styles: [],
  companions: "",
  pace: "",
  budget: "",
  freeText: "",
  driveHours: "",
  step: 0,
};

function loadDraft(): JourneyDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as JourneyDraft & { cityId?: CityId | null };
    if (!d || typeof d !== "object") return null;
    const merged = { ...EMPTY_DRAFT, ...d };
    // 旧版草稿只有单选 cityId：迁移到多选结构，不丢 Resume
    if (!Array.isArray(merged.cityIds)) {
      merged.cityIds = d.cityId ? [d.cityId] : [];
    }
    return merged;
  } catch {
    return null;
  }
}

function saveDraft(d: JourneyDraft) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* 存不进就不存 */
  }
}

/** 下一个周六（周末口径默认出发日） */
function nextSaturday(from = new Date()): string {
  const d = new Date(from);
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7));
  return d.toISOString().slice(0, 10);
}

/* ── 五 R 站台定义 ───────────────────────────────────────── */

/**
 * 跳一跳的五个落点 = 产品的五个 R 维度（Roam · Route · Relate · Real · Remember），
 * 每一站都落在城市库里的真实目的地城市 —— 路标本身就是能去旅行的地方，
 * 而不是随便找个空地当跳板。选点规矩：① 彼此拉开（不重叠、点得中）；
 * ② 若用户选中的目的地恰好是路标所在城市，终点标记与该路标合并，不重复打点。
 */
type DimKey = FiveR;

const R_META = new Map(FIVE_R_META.map((m) => [m.key, m]));

interface Station {
  key: DimKey;
  /** 城市库 id：坐标/名称与目的地共用同一份数据 */
  cityId: string;
  /** 到站时的一句引导：说明该 R 维度为什么在这里问这个问题 */
  note: string;
}

export const STATIONS: Station[] = [
  {
    key: "roam",
    cityId: "chengdu",
    note: "定方向：想去哪儿、想要什么感觉。",
  },
  {
    key: "route",
    cityId: "xian",
    note: "排时刻：何时出发、从哪儿来、玩多久。",
  },
  {
    key: "relate",
    cityId: "quanzhou",
    note: "留位置：和谁去、什么节奏。",
  },
  {
    key: "real",
    cityId: "shanghai",
    note: "落现实：预算档、自驾时长、备注。",
  },
  {
    key: "remember",
    cityId: "beijing",
    note: "沉淀画像，生成属于你的行程。",
  },
];

function rMeta(key: DimKey) {
  return R_META.get(key) ?? FIVE_R_META[0];
}

function stCity(st: Station): CityInfo {
  return getCity(st.cityId)!;
}

/** 站点显示名：维度 × 真实目的地（例：探索·成都） */
function stationName(st: Station): string {
  return `${rMeta(st.key).label}·${stCity(st).name}`;
}

/** 风格 chips：文案与行程引擎的兴趣词对齐（书店/咖啡/夜市/茶/古城/海边/山/博物馆/市集） */
const STYLE_CHIPS = [
  "自然风光",
  "海边",
  "山野徒步",
  "古城小镇",
  "城市漫步",
  "文化展览",
  "美食市集",
  "咖啡书店",
  "摄影出片",
  "夜市烟火",
  "自驾",
  "休闲不赶路",
];

const COMPANION_CHIPS = ["一个人", "情侣", "和朋友", "带父母和孩子"];
const PACE_CHIPS = ["不赶路", "正常节奏", "紧凑打卡"];
const BUDGET_CHIPS = ["经济档", "舒适档", "轻奢档"];
const DRIVE_CHIPS = ["每天 ≤2 小时", "每天 3–4 小时", "不开长途"];

/** 按风格推荐目的地（确定性：风格 → 城市主题词匹配，给出 3 座） */
function recommendCities(cities: CityInfo[], styles: string[]): CityInfo[] {
  const keys: Record<string, string[]> = {
    自然风光: ["苍山", "火山", "雪水", "洱海", "茶山"],
    海边: ["海", "湾"],
    山野徒步: ["山", "徒步", "茶山"],
    古城小镇: ["古城", "白族", "纳西", "骑楼"],
    城市漫步: ["弄堂", "街巷", "书"],
    文化展览: ["博物", "展览", "碑"],
    美食市集: ["食", "市集", "小吃"],
    咖啡书店: ["咖啡", "书"],
    摄影出片: ["摄影", "日出", "光影"],
    夜市烟火: ["夜市", "烟火"],
    自驾: ["环湖", "公路"],
    休闲不赶路: ["温泉", "慢", "泡"],
  };
  const want = styles.flatMap((s) => keys[s] ?? [s]);
  const scored = cities.map((c) => {
    const hay = `${c.name}${c.character.join("")}${c.slogan.title}${c.slogan.sub}`;
    const hit = want.filter((k) => hay.includes(k)).length;
    return { c, hit };
  });
  return scored
    .sort(
      (a, b) => b.hit - a.hit || a.c.name.localeCompare(b.c.name, "zh-Hans-CN"),
    )
    .slice(0, 3)
    .map((x) => x.c);
}

/** 草稿 → 一句旅行愿望（走既有行程引擎的解析口径；多城按路线顺序连成「甲、乙、丙」） */
export function composeWish(d: JourneyDraft): string {
  const names = d.cityIds
    .map((id) => getCity(id)?.name ?? id)
    .filter(Boolean);
  const destText = names.length > 0 ? names.join("、") : "一座慢城";
  const parts: string[] = [];
  if (d.timeMode === "undecided") parts.push("日期未定，");
  if (d.days) parts.push(`${d.days} 天`);
  const styleText = d.styles.length > 0 ? d.styles.join("、") : "";
  const extra = [
    d.pace,
    d.budget === "经济档" ? "穷游" : d.budget === "轻奢档" ? "轻奢" : "",
    d.freeText,
    d.driveHours,
  ]
    .filter(Boolean)
    .join("，");
  const head = d.companions ? `${d.companions}去` : "去";
  return `${head}${destText} ${parts.join(" ")}，想${styleText || "随便走走"}${extra ? "，" + extra : ""}。`
    .replace(/\s+/g, " ")
    .trim();
}

/* ── 组件 ────────────────────────────────────────────────── */

interface WorldMapProps {
  cities: CityInfo[];
  memoryCount: number;
  onGoMemory: () => void;
  /** 跳过游戏，直接用传统表单填写 */
  onOpenForm: () => void;
  /** 画像卡确认 → 生成行程（App 负责一致性检查与生成） */
  onStart: (draft: JourneyDraft) => void;
  /** 口径矛盾提示（App 检查后回传，与表单同一套交互） */
  dateIssue?: DateIssue | null;
  onApplyDateFix?: () => void;
  onIgnoreDateFix?: () => void;
}

export function WorldMap({
  cities,
  memoryCount,
  onGoMemory,
  onOpenForm,
  onStart,
  dateIssue,
  onApplyDateFix,
  onIgnoreDateFix,
}: WorldMapProps) {
  const [started, setStarted] = useState(false);
  const [draft, setDraft] = useState<JourneyDraft>(EMPTY_DRAFT);
  const [step, setStep] = useState(0); // 0..4 = STATIONS 下标
  const [showResume, setShowResume] = useState(false);
  const [resumeDraft, setResumeDraft] = useState<JourneyDraft | null>(null);

  // Step 1：检查有没有未完成的旅程
  useEffect(() => {
    const d = loadDraft();
    if (d && (d.step > 0 || d.cityIds.length > 0 || d.origin || d.styles.length > 0)) {
      setResumeDraft(d);
      setShowResume(true);
    }
  }, []);

  // Step 2/3：每一步落盘（避免误操作丢失已填信息）
  useEffect(() => {
    if (!started) return;
    saveDraft({ ...draft, step });
  }, [draft, step, started]);

  const jumpTo = (i: number) => {
    if (i <= step) setStep(i);
  };

  const next = () => setStep((s) => Math.min(STATIONS.length - 1, s + 1));
  const back = () => setStep((s) => Math.max(0, s - 1));

  const surprise = () => {
    // 确定性的"惊喜"：按今天日期从城市表轮换，不出随机数（可复现，测试友好）
    const dayNum = Math.floor(Date.now() / 86_400_000);
    const c = cities[dayNum % cities.length];
    const d: JourneyDraft = {
      ...EMPTY_DRAFT,
      cityIds: [c.id],
      destMode: "picked",
      timeMode: "soon",
      startDate: nextSaturday(),
    };
    setDraft(d);
    setStarted(true);
    setStep(STATIONS.findIndex((s) => s.key === "remember"));
  };

  const startFresh = () => {
    setDraft({ ...EMPTY_DRAFT, startDate: nextSaturday() });
    setStarted(true);
    setStep(0);
  };

  const resume = () => {
    if (resumeDraft) {
      setDraft(resumeDraft);
      setStarted(true);
      setStep(Math.min(resumeDraft.step, STATIONS.length - 1));
    }
    setShowResume(false);
  };

  const set = (patch: Partial<JourneyDraft>) =>
    setDraft((d) => ({ ...d, ...patch }));

  const toggleStyle = (s: string) =>
    setDraft((d) => ({
      ...d,
      styles: d.styles.includes(s)
        ? d.styles.filter((x) => x !== s)
        : [...d.styles, s].slice(0, 4),
    }));

  /** 目的地多选：点一次加到路线末尾，再点取消（顺序 = 路线顺序） */
  const toggleCity = (id: string) =>
    setDraft((d) => ({
      ...d,
      destMode: "picked",
      cityIds: d.cityIds.includes(id)
        ? d.cityIds.filter((x) => x !== id)
        : [...d.cityIds, id],
    }));

  /** 已选目的地（路线顺序）：全量城市库都能取到（精选 13 城 + 合成档案） */
  const picked = useMemo(
    () =>
      draft.cityIds
        .map((id) => getCity(id))
        .filter((c): c is CityInfo => Boolean(c)),
    [draft.cityIds],
  );
  const recs = useMemo(
    () =>
      draft.destMode === "later" && draft.styles.length > 0
        ? recommendCities(cities, draft.styles)
        : [],
    [draft.destMode, draft.styles, cities],
  );

  // 未完成的必填项：目的地（至少一座）
  const canGenerate = draft.destMode === "picked" && draft.cityIds.length > 0;

  if (!started) {
    return (
      <div className="worldmap" data-testid="worldmap">
        <AppHeader
          inWorkbench={false}
          onGoWorkbench={() => undefined}
          onGoLanding={() => undefined}
          onGoMemory={onGoMemory}
          memoryCount={memoryCount}
        />
        <div className="wm-stage">
          <div className="wm-hero">
            <p className="eyebrow on-blue">LINK-R WORLD · 游戏化旅行规划</p>
            <h1>
              在中国的版图上，
              <br />
              跳着跳着就把旅行<em>想清楚了</em>。
            </h1>
            <p className="wm-lede">
              不用先填一张问卷。地图上五个路标就是产品的五个 R ——
              探索·成都、路径·西安、共鸣·泉州、真实·上海、记忆·北京，全是真实目的地城市。
              每跳一站回答一组小问题，落地即成一份走得下去的行程。
            </p>
            <div className="wm-cta">
              <button
                type="button"
                className="btn-primary wm-cta-main"
                data-testid="wm-start"
                onClick={startFresh}
              >
                Start Exploring · 开始探索
              </button>
              <button
                type="button"
                className="btn-ghost"
                data-testid="wm-surprise"
                onClick={surprise}
              >
                Surprise Me · 给我惊喜
              </button>
              {showResume && resumeDraft ? (
                <button
                  type="button"
                  className="btn-ghost"
                  data-testid="wm-resume"
                  onClick={resume}
                >
                  Resume Journey · 继续上次（第{" "}
                  {Math.min(resumeDraft.step + 1, STATIONS.length)} 站）
                </button>
              ) : null}
            </div>
            <button
              type="button"
              className="btn-link wm-skip-form"
              data-testid="wm-skip-form"
              onClick={onOpenForm}
            >
              不想玩，直接填写表单 →
            </button>
          </div>
          <div className="wm-maphost" data-testid="wm-map">
            <ExploreMap />
            <p className="wm-map-hint" data-testid="wm-map-hint">
              地图上五个金色路标就是五个 R 维度，也全是能真正去旅行的目的地：
              <strong>探索·成都 → 路径·西安 → 共鸣·泉州 → 真实·上海 → 记忆·北京</strong>
              。跳着答完，行程需求就自己长出来了。也可以随时跳过，直接填表单。
            </p>
          </div>
        </div>
      </div>
    );
  }

  const cur = STATIONS[step];
  const curR = rMeta(cur.key);
  const curCity = stCity(cur);

  return (
    <div className="worldmap" data-testid="worldmap">
      <AppHeader
        inWorkbench={false}
        onGoWorkbench={() => undefined}
        onGoLanding={onOpenForm}
        onGoMemory={onGoMemory}
        memoryCount={memoryCount}
      />
      <div className="wm-stage wm-playing">
        <div className="wm-play-main">
          <div className="wm-hud">
            <div
              className="wm-progress"
              aria-label={`第 ${step + 1} 站，共 ${STATIONS.length} 站`}
            >
              {STATIONS.map((s, i) => (
                <span
                  key={s.key}
                  className={`wm-pip${i < step ? " done" : i === step ? " now" : ""}`}
                >
                  {i < step ? (draftSkipped(s.key, draft) ? "?" : "✓") : i + 1}
                </span>
              ))}
            </div>
            <p className="wm-progress-label">
              <b>
                {step + 1}/{STATIONS.length}
              </b>{" "}
              <span style={{ color: curR.color }}>{curR.label}</span> {curR.labelEn} · {curCity.name}
            </p>
            <p className="wm-station-note" data-testid="wm-station-note">
              {cur.note}
            </p>
          </div>

          <div className="wm-card" data-testid="wm-card" key={cur.key}>
            {cur.key === "roam" ? (
              <div>
                <StepHead
                  title="想去哪儿？想要什么感觉？"
                  hint="目的地可多选连城；风格最多选 4 个。"
                />
                <DestBlock
                  draft={draft}
                  set={set}
                  onToggleCity={toggleCity}
                />
                <StyleBlock draft={draft} toggleStyle={toggleStyle} />
                <StepNav
                  onNext={next}
                  onBack={back}
                  canNext={
                    (draft.destMode === "later" || draft.cityIds.length > 0) &&
                    draft.styles.length > 0
                  }
                />
              </div>
            ) : cur.key === "route" ? (
              <div>
                <StepHead
                  title="什么时候出发、从哪儿来、玩多久？"
                  hint="时间、出发地可跳过；天数定了才好排密度。"
                />
                <TimeBlock draft={draft} set={set} />
                <OriginBlock draft={draft} set={set} />
                <div className="wm-qgroup" data-testid="wm-days">
                  <DaysBlock draft={draft} set={set} />
                </div>
                <StepNav
                  onNext={next}
                  onBack={back}
                  onSkip={next}
                  canNext={draft.days !== null}
                  nextLabel="下一站"
                />
              </div>
            ) : cur.key === "relate" ? (
              <div>
                <StepHead
                  title="和谁一起去？什么节奏？"
                  hint="为同行的人留位置，每条都可不选。"
                />
                <RelateBlock draft={draft} set={set} />
                <StepNav onNext={next} onBack={back} nextLabel="下一站" />
              </div>
            ) : cur.key === "real" ? (
              <div>
                <StepHead
                  title="预算、自驾与备注"
                  hint="留空的按大众口径来。"
                />
                <RealBlock draft={draft} set={set} />
                <StepNav
                  onNext={next}
                  onBack={back}
                  nextLabel="去确认行程画像"
                />
              </div>
            ) : (
              <ProfileStep
                draft={draft}
                picked={picked}
                recs={recs}
                setDraft={setDraft}
                onJump={(i) => setStep(i)}
                canGenerate={canGenerate}
                onStart={() => canGenerate && onStart(draft)}
                dateIssue={dateIssue}
                onApplyDateFix={onApplyDateFix}
                onIgnoreDateFix={onIgnoreDateFix}
              />
            )}
          </div>

          {/* 动态探索：目的地未定 → 风格选完后给推荐 */}
          {recs.length > 0 && draft.destMode === "later" && draft.cityIds.length === 0 ? (
            <div className="wm-recs" data-testid="wm-recs">
              <p className="wm-recs-title">按你的风格，先推荐三座城：</p>
              <div className="wm-chips">
                {recs.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="wm-chip"
                    onClick={() => toggleCity(c.id)}
                  >
                    {c.name} · {c.slogan.title}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* 游戏化不能拖慢规划：任何时候都能直接进常规表单 */}
          <button
            type="button"
            className="btn-link wm-skip-inline"
            data-testid="wm-skip-form-inline"
            onClick={onOpenForm}
          >
            不想继续玩，直接填写表单 →
          </button>
        </div>

        <div className="wm-maphost" data-testid="wm-map">
          <ExploreMap step={step} picked={picked} onJump={jumpTo} />
          <p className="wm-map-hint">
            虚线是已经走过的探索路径，金色是当前路标。点已到过的路标可以回头改答案，已填内容不会丢。
          </p>
        </div>
      </div>
    </div>
  );
}

/* ── 问题块（不含导航，由站卡统一收口） ──────────────────── */

function StepHead({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="wm-step-head">
      <h2>{title}</h2>
      {hint ? <p>{hint}</p> : null}
    </div>
  );
}

function StepNav({
  onNext,
  onBack,
  onSkip,
  nextLabel = "落定，跳下一站",
  canNext = true,
}: {
  onNext: () => void;
  onBack: () => void;
  onSkip?: () => void;
  nextLabel?: string;
  canNext?: boolean;
}) {
  return (
    <div className="wm-nav">
      <button type="button" className="btn-link" onClick={onBack}>
        ← 返回修改
      </button>
      {onSkip ? (
        <button type="button" className="btn-link" onClick={onSkip}>
          跳过 / 不确定
        </button>
      ) : null}
      <button
        type="button"
        className="btn-primary"
        onClick={onNext}
        disabled={!canNext}
      >
        {nextLabel}
      </button>
    </div>
  );
}

interface BlockCtx {
  draft: JourneyDraft;
  set: (patch: Partial<JourneyDraft>) => void;
}

function TimeBlock({ draft, set }: BlockCtx) {
  const options: Array<{
    key: JourneyDraft["timeMode"];
    label: string;
    hint: string;
  }> = [
    { key: "soon", label: "近期出发", hint: "帮你按最近的周末排" },
    { key: "date", label: "我有具体日期", hint: "选哪天就从哪天开始排" },
    {
      key: "undecided",
      label: "日期未定",
      hint: "先把行程画出来，日期以后再说",
    },
  ];
  const slots: Array<{ key: JourneyDraft["departSlot"]; label: string }> = [
    { key: "auto", label: "推荐" },
    { key: "morning", label: "上午" },
    { key: "afternoon", label: "下午" },
    { key: "evening", label: "傍晚" },
  ];
  return (
    <div className="wm-qgroup">
      <p className="wm-field-label">什么时候出发？</p>
      <div className="wm-options">
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            className={`wm-option${draft.timeMode === o.key ? " on" : ""}`}
            onClick={() =>
              set({
                timeMode: o.key,
                startDate: o.key === "soon" ? nextSaturday() : draft.startDate,
              })
            }
          >
            <b>{o.label}</b>
            <span>{o.hint}</span>
          </button>
        ))}
      </div>
      {draft.timeMode === "date" ? (
        <input
          type="date"
          className="wm-date"
          data-testid="wm-date"
          value={draft.startDate}
          onChange={(e) => set({ startDate: e.target.value })}
        />
      ) : null}

      {/* 出发时段：去程班次按此排（如 12 月 11 号从上海出发 → 上午/下午/傍晚） */}
      <p className="wm-field-label">预计出发时段？</p>
      <div className="wm-chips">
        {slots.map((s) => (
          <button
            key={s.key}
            type="button"
            className={`wm-chip${draft.departSlot === s.key ? " on" : ""}`}
            aria-pressed={draft.departSlot === s.key}
            data-testid={`wm-depart-${s.key}`}
            onClick={() => set({ departSlot: s.key })}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* 抵达 / 离开预计时间：第一天与末日按此排准 */}
      <div className="wm-time-row">
        <label>
          抵达时间 · 首站
          <input
            type="time"
            className="wm-input"
            data-testid="wm-arrive-time"
            value={draft.arriveTime}
            onChange={(e) => set({ arriveTime: e.target.value })}
          />
        </label>
        <label>
          离开时间 · 末站
          <input
            type="time"
            className="wm-input"
            data-testid="wm-leave-time"
            value={draft.leaveTime}
            onChange={(e) => set({ leaveTime: e.target.value })}
          />
        </label>
      </div>

      {/* 返程方案：工作日（赶周一 9 点上班）/ 时间随意 —— AI 两种方案都会给 */}
      <p className="wm-field-label">返程怎么安排？</p>
      <div className="wm-chips">
        {([
          { key: "workday", label: "工作日返程 · 赶周一上班" },
          { key: "flexible", label: "时间随意 · 不赶上班" },
        ] as const).map((r) => (
          <button
            key={r.key}
            type="button"
            className={`wm-chip${draft.returnPlan === r.key ? " on" : ""}`}
            aria-pressed={draft.returnPlan === r.key}
            data-testid={`wm-return-${r.key}`}
            onClick={() => set({ returnPlan: r.key })}
          >
            {r.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function OriginBlock({ draft, set }: BlockCtx) {
  return (
    <div className="wm-qgroup">
      <p className="wm-field-label">从哪里出发？（只用来算大交通，可跳过）</p>
      <input
        className="wm-input"
        data-testid="wm-origin"
        value={draft.origin}
        onChange={(e) => set({ origin: e.target.value })}
        placeholder="例如：杭州（可跳过）"
      />
    </div>
  );
}

/** 热门线路（一键看整条线；云南 10 天连游这类多城需求从这里一次选齐） */
const CITY_GROUPS: Array<{ label: string; ids: string[] }> = [
  {
    label: "云南线",
    ids: ["dali", "lijiang", "tengchong", "puer", "xishuangbanna"],
  },
  { label: "江浙沪", ids: ["shanghai", "hangzhou", "suzhou", "wuxi"] },
  { label: "其他目的地", ids: ["beijing", "xian", "chengdu", "quanzhou"] },
];

/**
 * 目的地选择器：全量城市（373 城）。
 * 搜索 + 热门线路 + 热门城市 + 按省折叠 —— 平铺 300+ 个 chip 没人看得动。
 * data-testid 每城只在第一次渲染时挂（wm-city-<key>），避免重复定位。
 */
function DestBlock({
  draft,
  set,
  onToggleCity,
}: BlockCtx & { onToggleCity: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [openProv, setOpenProv] = useState<string | null>(null);
  // 2026-11-19 用户反馈：34 省平铺拉到底很痛苦 —— 省份整块默认折叠，要用再展开
  const [provOpen, setProvOpen] = useState(false);
  // 2026-11-19：热门城市 30 枚全铺太占屏 —— 默认只露 12 枚，其余点开；已选的城始终露出
  const [hotOpen, setHotOpen] = useState(false);
  const orderOf = (id: string) => draft.cityIds.indexOf(id);
  const HOT_DEFAULT = 12;
  const hotShown = HOT_CITIES.filter(
    (c, i) => i < HOT_DEFAULT || hotOpen || orderOf(c.key) >= 0
  );
  const seen = new Set<string>();
  const badged = new Set<string>();

  const chip = (c: { key: string; name: string }) => {
    const at = orderOf(c.key);
    const first = !seen.has(c.key);
    seen.add(c.key);
    // 路线序号只在首次出现处标一次：同一座城在「热门线路/热门城市/省份」里重复出现时不重复计数
    const showBadge = at >= 0 && !badged.has(c.key);
    if (showBadge) badged.add(c.key);
    return (
      <button
        key={c.key}
        type="button"
        className={`wm-chip${at >= 0 ? " on" : ""}`}
        aria-pressed={at >= 0}
        {...(first ? { "data-testid": `wm-city-${c.key}` } : { "data-city": c.key })}
        onClick={() => onToggleCity(c.key)}
      >
        {showBadge ? <em className="wm-chip-order">{at + 1}</em> : null}
        {c.name}
      </button>
    );
  };

  const searching = q.trim().length > 0;
  const results = searching ? searchCities(q.trim(), 24) : [];

  return (
    <div className="wm-qgroup">
      <p className="wm-field-label">想去哪儿？（可多选几座城，连成一条路线）</p>
      <p className="wm-qhint">按点击顺序连成路线，再点一次取消；全量城市可搜。</p>
      <div className="wm-dest-modes">
        <button
          type="button"
          className={`wm-option${draft.destMode === "picked" ? " on" : ""}`}
          onClick={() => set({ destMode: "picked" })}
        >
          <b>已确定目的地</b>
          <span>下面可点一座或多座城</span>
        </button>
        <button
          type="button"
          className={`wm-option${draft.destMode === "later" ? " on" : ""}`}
          onClick={() => set({ destMode: "later", cityIds: [] })}
        >
          <b>还没想好</b>
          <span>风格选完后帮你推荐</span>
        </button>
      </div>
      {draft.destMode === "picked" ? (
        <div className="wm-city-picker">
          <input
            className="wm-input wm-city-search"
            data-testid="wm-city-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜城市：拉萨、呼伦贝尔、喀什……"
            aria-label="搜索城市"
          />
          {searching ? (
            <div className="wm-chips">
              {results.length > 0 ? (
                results.map((c) => chip(c))
              ) : (
                <p className="wm-qhint">没找到「{q.trim()}」，换个词试试。</p>
              )}
            </div>
          ) : (
            <>
              <div className="wm-city-group">
                <p className="wm-group-label">热门线路</p>
                {CITY_GROUPS.map((g) => (
                  <div key={g.label} className="wm-city-group">
                    <p className="wm-group-label wm-group-sub">{g.label}</p>
                    <div className="wm-chips">
                      {g.ids
                        .map((id) => ALL_CITY_BY_KEY.get(id))
                        .filter((c): c is CitySpot => Boolean(c))
                        .map((c) => chip(c))}
                    </div>
                  </div>
                ))}
              </div>
              <div className="wm-city-group">
                <p className="wm-group-label">热门城市</p>
                <div className="wm-chips">{hotShown.map((c) => chip(c))}</div>
                {HOT_CITIES.length > HOT_DEFAULT ? (
                  <button
                    type="button"
                    className={`wm-prov-toggle${hotOpen ? " on" : ""}`}
                    aria-expanded={hotOpen}
                    onClick={() => setHotOpen(!hotOpen)}
                  >
                    <span>{hotOpen ? "收起热门城市" : `展开全部热门城市（${HOT_CITIES.length}）`}</span>
                    <span className="wm-prov-arrow" aria-hidden>
                      {hotOpen ? "−" : "+"}
                    </span>
                  </button>
                ) : null}
              </div>
              <div className="wm-city-group">
                <button
                  type="button"
                  className={`wm-prov-toggle${provOpen ? " on" : ""}`}
                  aria-expanded={provOpen}
                  data-testid="wm-prov-toggle"
                  onClick={() => setProvOpen(!provOpen)}
                >
                  <span>全部城市 · 按省份</span>
                  <span className="wm-prov-count">
                    {CITY_PROVINCES.length} 省 · {ALL_CITY_BY_KEY.size} 城
                  </span>
                  <span className="wm-prov-arrow" aria-hidden>
                    {provOpen ? "−" : "+"}
                  </span>
                </button>
                {provOpen ? (
                  <div className="wm-prov-scroll" data-testid="wm-prov-scroll">
                    {CITY_PROVINCES.map((p) => (
                      <div key={p.province} className="wm-prov">
                        <button
                          type="button"
                          className={`wm-prov-head${openProv === p.province ? " on" : ""}`}
                          aria-expanded={openProv === p.province}
                          onClick={() => setOpenProv(openProv === p.province ? null : p.province)}
                        >
                          <span>{p.province}</span>
                          <span className="wm-prov-count">{p.cities.length} 城</span>
                          <span className="wm-prov-arrow" aria-hidden>
                            {openProv === p.province ? "−" : "+"}
                          </span>
                        </button>
                        {openProv === p.province ? (
                          <div className="wm-chips wm-prov-list">{p.cities.map((c) => chip(c))}</div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </>
          )}
          {draft.cityIds.length > 1 ? (
            <p className="wm-route-preview" data-testid="wm-route-preview">
              路线：
              {draft.cityIds
                .map((id) => getCity(id)?.name ?? id)
                .join(" → ")}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function StyleBlock({
  draft,
  toggleStyle,
}: {
  draft: JourneyDraft;
  toggleStyle: (s: string) => void;
}) {
  return (
    <div className="wm-qgroup">
      <p className="wm-field-label">
        这趟旅行，你最想要什么感觉？（最多 4 个；选「自驾」会多问一句开车的事）
      </p>
      <div className="wm-chips">
        {STYLE_CHIPS.map((s) => (
          <button
            key={s}
            type="button"
            className={`wm-chip${draft.styles.includes(s) ? " on" : ""}`}
            aria-pressed={draft.styles.includes(s)}
            onClick={() => toggleStyle(s)}
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

function DaysBlock({ draft, set }: BlockCtx) {
  // 2026-11-19：取消「不超过 5 天」限制 —— 天数自由定义（1–30 天）
  const ranges: Array<{ label: string; min: number; max: number }> = [
    { label: "1–2 天", min: 1, max: 2 },
    { label: "3–5 天", min: 3, max: 5 },
    { label: "6–9 天", min: 6, max: 9 },
    { label: "10 天以上", min: 10, max: 30 },
  ];
  // 已有天数时恢复所在区间（从画像卡「改」跳回来不丢展开态）
  const [range, setRange] = useState<number | null>(() => {
    const d = draft.days;
    if (d === null) return null;
    return ranges.find((r) => d >= r.min && d <= r.max)?.max ?? null;
  });
  const exact = draft.days;
  // 点区间就自动落一个默认天数：不强迫用户二次点击，
  // 否则「下一站」会一直禁用（2026-10-10 用户反馈"无法点击下一步"）
  const pickRange = (r: { min: number; max: number }) => {
    setRange(r.max);
    const d = draft.days;
    const inRange = d !== null && d >= r.min && d <= r.max;
    if (!inRange) set({ days: r.min === 1 ? 2 : r.min });
  };
  const rangeDef = range !== null ? ranges.find((r) => r.max === range) : undefined;
  // 具体天数 chips：1–9 天全铺；10+ 给常用值 + 自定义输入（避免 21 个 chip 刷屏）
  const exactChips =
    rangeDef && rangeDef.max <= 9
      ? Array.from({ length: rangeDef.max - rangeDef.min + 1 }, (_, k) => rangeDef.min + k)
      : rangeDef
        ? [10, 12, 15, 20, 25, 30]
        : [];
  return (
    <div>
      <p className="wm-field-label">玩几天？</p>
      <p className="wm-qhint">1–30 天自由定义，逐日按闭环时间账排布。</p>
      <div className="wm-chips">
        {ranges.map((r) => (
          <button
            key={r.label}
            type="button"
            className={`wm-chip${range === r.max ? " on" : ""}`}
            onClick={() => pickRange(r)}
          >
            {r.label}
          </button>
        ))}
      </div>
      {range !== null && exactChips.length > 0 ? (
        <div>
          <p className="wm-field-label">具体几天？（已帮你选了个顺手的，可改）</p>
          <div className="wm-chips">
            {exactChips.map((n) => (
              <button
                key={n}
                type="button"
                className={`wm-chip${exact === n ? " on" : ""}`}
                onClick={() => set({ days: n })}
              >
                {n} 天
              </button>
            ))}
            {rangeDef && rangeDef.min >= 10 ? (
              <label className="wm-days-custom">
                <input
                  type="number"
                  min={10}
                  max={30}
                  value={exact !== null && exact >= 10 ? exact : ""}
                  placeholder="自定义"
                  aria-label="自定义天数"
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 10 && v <= 30) set({ days: v });
                  }}
                />
                <span>天</span>
              </label>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function RelateBlock({ draft, set }: BlockCtx) {
  return (
    <div>
      <div className="wm-qgroup">
        <p className="wm-field-label">和谁一起去</p>
        <div className="wm-chips">
          {COMPANION_CHIPS.map((c) => (
            <button
              key={c}
              type="button"
              className={`wm-chip${draft.companions === c ? " on" : ""}`}
              onClick={() => set({ companions: draft.companions === c ? "" : c })}
            >
              {c}
            </button>
          ))}
        </div>
      </div>
      <div className="wm-qgroup">
        <p className="wm-field-label">节奏</p>
        <div className="wm-chips">
          {PACE_CHIPS.map((c) => (
            <button
              key={c}
              type="button"
              className={`wm-chip${draft.pace === c ? " on" : ""}`}
              onClick={() => set({ pace: draft.pace === c ? "" : c })}
            >
              {c}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function RealBlock({ draft, set }: BlockCtx) {
  const wantsDrive = draft.styles.includes("自驾");
  return (
    <div>
      <div className="wm-qgroup">
        <p className="wm-field-label">预算档</p>
        <div className="wm-chips">
          {BUDGET_CHIPS.map((c) => (
            <button
              key={c}
              type="button"
              className={`wm-chip${draft.budget === c ? " on" : ""}`}
              onClick={() => set({ budget: draft.budget === c ? "" : c })}
            >
              {c}
            </button>
          ))}
        </div>
      </div>
      {wantsDrive ? (
        <div className="wm-qgroup">
          <p className="wm-field-label">自驾的话，每天开车多久能接受？</p>
          <div className="wm-chips" data-testid="wm-drive">
            {DRIVE_CHIPS.map((c) => (
              <button
                key={c}
                type="button"
                className={`wm-chip${draft.driveHours === c ? " on" : ""}`}
                onClick={() =>
                  set({ driveHours: draft.driveHours === c ? "" : c })
                }
              >
                {c}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="wm-qgroup">
        <p className="wm-field-label">还有什么想说的（自由发挥）</p>
        <textarea
          className="wm-input"
          rows={2}
          value={draft.freeText}
          onChange={(e) => set({ freeText: e.target.value })}
          placeholder="例如：想住有院子的民宿 / 不吃辣 / 想看日出"
        />
      </div>
    </div>
  );
}

function ProfileStep({
  draft,
  picked,
  recs,
  setDraft,
  onJump,
  canGenerate,
  onStart,
  dateIssue,
  onApplyDateFix,
  onIgnoreDateFix,
}: {
  draft: JourneyDraft;
  picked: CityInfo[];
  recs: CityInfo[];
  setDraft: (fn: (d: JourneyDraft) => JourneyDraft) => void;
  onJump: (step: number) => void;
  canGenerate: boolean;
  onStart: () => void;
  dateIssue?: DateIssue | null;
  onApplyDateFix?: () => void;
  onIgnoreDateFix?: () => void;
}) {
  // step 值 = 站点下标（改哪行跳回哪一站：探索=0 路径=1 共鸣=2 真实=3）
  const rows: Array<{ label: string; value: string; step: number }> = [
    {
      label: "出发时间",
      value:
        draft.timeMode === "undecided"
          ? "日期未定"
          : draft.startDate || "近期出发（最近的周末）",
      step: 1,
    },
    {
      label: "出发地",
      value: draft.origin || "未填（只影响大交通估算）",
      step: 1,
    },
    {
      label: "目的地",
      value:
        picked.length > 0
          ? picked.map((c) => `${c.name} · ${c.province}`).join(" → ")
          : draft.destMode === "later"
            ? "待定（看下面推荐）"
            : "未选",
      step: 0,
    },
    {
      label: "旅行天数",
      value: draft.days ? `${draft.days} 天` : "未定",
      step: 1,
    },
    { label: "旅行风格", value: draft.styles.join(" · ") || "未选", step: 0 },
    {
      label: "同行与节奏",
      value:
        [draft.companions, draft.pace].filter(Boolean).join(" · ") ||
        "按大众口径",
      step: 2,
    },
    {
      label: "预算与备注",
      value:
        [draft.budget, draft.driveHours, draft.freeText]
          .filter(Boolean)
          .join(" · ") || "按大众口径",
      step: 3,
    },
  ];
  return (
    <div data-testid="wm-profile">
      <StepHead
        title="你的旅行画像"
        hint="点「改」跳回对应站，不用重新玩。"
      />
      <div className="wm-profile-rows">
        {rows.map((r) => (
          <div key={r.label} className="wm-profile-row">
            <span className="k">{r.label}</span>
            <span className="v">{r.value}</span>
            <button
              type="button"
              className="btn-link"
              onClick={() => onJump(r.step)}
            >
              改
            </button>
          </div>
        ))}
      </div>
      {draft.destMode === "later" && picked.length === 0 && recs.length > 0 ? (
        <div className="wm-chips">
          {recs.map((c) => (
            <button
              key={c.id}
              type="button"
              className="wm-chip"
              onClick={() =>
                setDraft((d) => ({
                  ...d,
                  cityIds: d.cityIds.includes(c.id) ? d.cityIds : [...d.cityIds, c.id],
                  destMode: "picked",
                }))
              }
            >
              {c.name} · {c.slogan.title}
            </button>
          ))}
        </div>
      ) : null}
      {dateIssue ? (
        <div className="date-issue" role="alert" data-testid="wm-date-issue">
          <p className="date-issue-title">前后矛盾了，先对一下口径</p>
          <p className="date-issue-msg">{dateIssue.message}</p>
          <div className="date-issue-actions">
            <button
              type="button"
              className="btn-primary"
              onClick={onApplyDateFix}
            >
              {dateIssue.fixLabel}
            </button>
            <button
              type="button"
              className="btn-link"
              onClick={onIgnoreDateFix}
            >
              仍按当前口径生成
            </button>
          </div>
        </div>
      ) : null}
      <div className="wm-nav">
        <button type="button" className="btn-link" onClick={() => onJump(0)}>
          ← 从头再跳一遍
        </button>
        <button
          type="button"
          className="btn-primary wm-cta-main"
          data-testid="wm-generate"
          onClick={onStart}
          disabled={!canGenerate}
        >
          {canGenerate ? "生成我的行程 →" : "先选目的地城市"}
        </button>
      </div>
    </div>
  );
}

/** 该站是否是「跳过 / 不确定」过去的（路径上画问号） */
function draftSkipped(key: DimKey, d: JourneyDraft): boolean {
  switch (key) {
    case "roam":
      return d.destMode === "later" && d.cityIds.length === 0 && d.styles.length === 0;
    case "route":
      return d.timeMode === "undecided" && d.origin.trim() === "" && d.days === null;
    case "relate":
      return !d.companions && !d.pace;
    case "real":
      return !d.budget && !d.driveHours && !d.freeText;
    default:
      return false;
  }
}

/* ── 世界地图画布：经纬网 + 发光路径 + 可点节点 ─────────── */

/**
 * 首页的探索地图：中国地图 + 五个 R 路标 + 跳跃的小旅行家。
 *
 * 状态只从 draft / step 推导，不另存一份 —— 所以「回到上一站改答案」不会丢已经填过的东西。
 * 地图上的节点与行程卡片共用同一份坐标数据（STATIONS / cities），不会各说一套。
 * 多城目的地逐个亮成金色终点；若某座目的地与路标同城（如目的地=成都而探索站在成都），
 * 终点标记并入该路标，不重复打点。
 */
function ExploreMap({
  step,
  picked,
  onJump,
}: {
  step?: number;
  picked?: CityInfo[];
  onJump?: (i: number) => void;
}) {
  const dests = picked ?? [];
  const places = useMemo<MapPlace[]>(() => {
    const list: MapPlace[] = STATIONS.map((st) => {
      const c = stCity(st);
      return {
        id: `st-${st.key}`,
        name: stationName(st),
        lat: c.lat,
        lng: c.lng,
        note: st.note,
      };
    });
    for (const city of dests) {
      const hit = STATIONS.findIndex((s) => s.cityId === city.id);
      if (hit >= 0) {
        // 目的地与路标同城：合并到路标上，不重复打点
        list[hit] = {
          ...list[hit],
          note: `${list[hit].note} · 已选目的地`,
        };
      } else {
        list.push({
          id: `dest-${city.id}`,
          name: city.name,
          lat: city.lat,
          lng: city.lng,
          note: `已选目的地 · ${city.province} · ${city.slogan.title}`,
        });
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dests.map((c) => c.id).join(",")]);

  const destKey = dests.map((c) => c.id).join(",");
  const states = useMemo(() => {
    const out: Record<string, MapPinState> = {};
    const chosen = new Set<string>(dests.map((c) => c.id));
    STATIONS.forEach((st, i) => {
      let s: MapPinState =
        step === undefined
          ? "explore"
          : i < step
            ? "visited"
            : i === step
              ? "current"
              : "explore";
      // 同城目的地：还没走到时以金色终点呈现（走到后让位给进度状态）
      if (chosen.has(st.cityId) && s === "explore") s = "end";
      out[`st-${st.key}`] = s;
    });
    for (const city of dests) {
      if (!STATIONS.some((s) => s.cityId === city.id)) {
        out[`dest-${city.id}`] = "end";
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, destKey]);

  const curIdx = step === undefined ? 0 : Math.min(step, STATIONS.length - 1);
  const hopperId = `st-${STATIONS[curIdx].key}`;

  return (
    <ChinaMap
      places={places}
      states={states}
      links
      linkCount={
        step === undefined ? 1 : Math.min(step + 1, STATIONS.length)
      }
      hopperId={hopperId}
      hopToken={step ?? 0}
      forceWholeCountry
      variant="stage"
      caption={
        step === undefined
          ? "中国 · 五个 R 探索路标"
          : `第 ${curIdx + 1} 站 · ${stationName(STATIONS[curIdx])}`
      }
      onSelect={
        onJump
          ? (id) => {
              const i = STATIONS.findIndex((st) => `st-${st.key}` === id);
              // 只允许回跳到走过的路标，前面的路标保持「待探索」
              if (i >= 0 && step !== undefined && i <= step) onJump(i);
            }
          : undefined
      }
    />
  );
}
