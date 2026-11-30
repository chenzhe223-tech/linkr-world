import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppHeader } from './brand/AppHeader';
import { Landing } from './components/Landing';
import { WorldMap, composeWish, type JourneyDraft } from './components/WorldMap';
import { TravelMood } from './components/TravelMood';
import { TripSummary } from './components/TripSummary';
import { JourneyClosure } from './components/JourneyClosure';
import { FareLedgerPanel } from './components/FareLedger';
import { buildFareLedger, type ManualFare } from './lib/fares';
import { ItineraryBoard } from './components/ItineraryBoard';
import { TripMap } from './components/TripMap';
import { TripPoster } from './components/TripPoster';
import { PlaceList } from './components/VerifiedPlaceList';
import { MemorySection } from './components/MemorySection';
import { StaySection } from './components/StaySection';
import { RhythmBand } from './components/RhythmBand';
import { ItemEditor, draftFromItem, emptyDraft, type EditorDraft } from './components/ItemEditor';
import { MemoryComposer } from './components/MemoryComposer';
import { MobileTabBar, type MobileTab } from './components/MobileTabBar';
import { EXAMPLE_PROMPT } from './components/TripPrompt';
import { aiPlanToTrip, emptyTrip, placeView } from './data/tripData';
import { CITY_BY_ID, CITIES, getCity, monthOfISO, type CityId } from './data/cities';
import { buildMood } from './lib/mood';
import { parseLegsFromText } from './lib/skeleton';
import type { SkeletonLeg } from './lib/types';
import {
  requestAiPlans,
  detectRouteFromText,
  AI_TIERS,
  type AiPlan,
  type AiPlanTier,
} from './lib/aiPlan';
import { AiPlanPanel } from './components/AiPlanPanel';
import { RoadbookDrawer } from './components/RoadbookDrawer';
import {
  budgetSummary,
  dayCityId,
  dayItems,
  fiveRProgress,
  formatCNY,
  formatKm,
  fullBudget,
  parseDateFromInput,
  parseDaysFromInput,
  parseStartMinutes,
  parseTierFromInput,
  summarizePrompt,
  type PromptSummary,
} from './lib/tripMath';
import { planIntercity } from './lib/transport';
import { buildLifecycle, humanDuration } from './lib/journey';
import { getCityRates } from './data/cityRates';
import { checkDateConsistency, type DateIssue } from './lib/consistency';
import type { ItineraryItem, MemoryEntry, ReturnPlan, Trip } from './lib/types';

/** 关闭动效偏好时，缩短模拟生成的等待 */
function preferReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 紧凑日期：「11 月 21 日 周六」→「11.21 周六」——meta 行保持几何整齐不折出半个词 */
function compactDayLabel(label: string | undefined): string {
  return (label ?? '').replace(/(\d+)\s*月\s*(\d+)\s*日/, '$1.$2');
}

export default function App() {
  const [cityId, setCityId] = useState<string>('shanghai');
  const city = getCity(cityId) ?? CITY_BY_ID.shanghai;

  // 出发地 / 出发日期（用户显式输入，驱动逐日行程）
  const [origin, setOrigin] = useState('');
  const [startDate, setStartDate] = useState('');
  /** 出发时段（去程班次按此排）：auto = 推荐 */
  const [departSlot, setDepartSlot] = useState<'auto' | 'morning' | 'afternoon' | 'evening'>('auto');
  /** 抵达首站城市的预计时间（"HH:MM"，可空） */
  const [arriveTime, setArriveTime] = useState('');
  /** 离开末站城市的预计时间（"HH:MM"，可空） */
  const [leaveTime, setLeaveTime] = useState('');
  /** 返程方案：workday = 赶周一 9 点上班；flexible = 时间随意 */
  const [returnPlan, setReturnPlan] = useState<ReturnPlan>('workday');
  /** 年龄（选填）：亲子 / 长辈出行时节奏自动放慢 */
  const [age, setAge] = useState('');
  /** 行程骨架：多段交通（意向 + 真实班次）。有锁定班次时，交通时刻一律取班次 */
  const [legs, setLegs] = useState<SkeletonLeg[]>([]);
  /** 用户是否手动动过骨架（动过就不再自动覆盖） */
  const legsTouched = useRef(false);
  const ageNum = useMemo(() => {
    const n = Number(age);
    return age.trim() !== '' && Number.isFinite(n) && n >= 1 && n <= 99 ? n : undefined;
  }, [age]);

  const base = useMemo(() => emptyTrip(cityId), [cityId]);


  /** 首屏：世界地图游戏入口（默认）→ 传统表单（landing）→ 工作台（workbench） */
  const [view, setView] = useState<'worldmap' | 'landing' | 'workbench'>('worldmap');
  /** 窄屏 App 壳：一次只显示一栏（宽屏忽略此状态，三栏并排） */
  const [mobileTab, setMobileTab] = useState<MobileTab>('plan');
  const [prompt, setPrompt] = useState('');
  const [chips, setChips] = useState<string[]>([]);

  /** 愿望文字里出现多段交通时，自动拆成行程骨架（用户手动编辑过就不再覆盖） */
  const reparseLegs = useCallback(() => {
    const parsed = parseLegsFromText(prompt, {
      startDate,
      origin,
      now: new Date().toISOString().slice(0, 10),
    });
    legsTouched.current = false;
    setLegs(parsed);
    return parsed;
  }, [prompt, startDate, origin]);

  useEffect(() => {
    if (legsTouched.current) return;
    const parsed = parseLegsFromText(prompt, {
      startDate,
      origin,
      now: new Date().toISOString().slice(0, 10),
    });
    // 只在「识别结果变化」时更新，避免每次输入都抖动
    setLegs((prev) => {
      const same =
        prev.length === parsed.length &&
        prev.every(
          (l, i) =>
            l.from === parsed[i]?.from &&
            l.to === parsed[i]?.to &&
            l.dateISO === parsed[i]?.dateISO &&
            l.intentSlot === parsed[i]?.intentSlot
        );
      if (same) return prev;
      // 已锁定班次的段尽量保留
      return parsed.map((p2) => {
        const old = prev.find(
          (o) => o.from === p2.from && o.to === p2.to && o.dateISO === p2.dateISO
        );
        return old && old.service ? { ...p2, service: old.service } : p2;
      });
    });
  }, [prompt, startDate, origin]);

  const handleLegsChange = useCallback((next: SkeletonLeg[]) => {
    legsTouched.current = true;
    setLegs(next);
  }, []);
  const [generating, setGenerating] = useState(false);
  const [genStep, setGenStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** 口径一致性：愿望与日期/天数矛盾时的提示卡（用户可一键修正或否决） */
  const [dateIssue, setDateIssue] = useState<DateIssue | null>(null);
  const [dateIssueDismissed, setDateIssueDismissed] = useState(false);
  /** 多城路线（有序）：跳一跳多选 / 文字识别暂存，finalize 时交给生成器 */
  const [routeIds, setRouteIds] = useState<string[] | null>(null);
  /** 行程脚注（如周末口径的往返闭环说明），写进 Trip 随概况展示 */
  const [tripNote, setTripNote] = useState<string | null>(null);

  // ── AI 全量行程建议（真实 DeepSeek 模型，每次三档） ─────────
  const [aiPlans, setAiPlans] = useState<Record<AiPlanTier, AiPlan | null>>({
    value: null,
    comfort: null,
    relax: null,
  });
  const [aiErrors, setAiErrors] = useState<Partial<Record<AiPlanTier, string>>>({});
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  /** 用户点了「AI 全量规划」：进工作台后自动跑一次 */
  const [aiPending, setAiPending] = useState(false);

  const [trip, setTrip] = useState<Trip>(base);
  const [summary, setSummary] = useState<PromptSummary>(() =>
    summarizePrompt('', cityId, monthOfISO(startDate), undefined)
  );

  const [selectedDay, setSelectedDay] = useState(0);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [posterOpen, setPosterOpen] = useState(false);
  // 3D 纸雕路书（Paper Roadbook 3D）抽屉 + ?view=3d 深链
  const [roadbookOpen, setRoadbookOpen] = useState(false);
  const [view3dPending] = useState(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('view') === '3d',
  );
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [editor, setEditor] = useState<{ mode: 'add' | 'edit'; draft: EditorDraft } | null>(null);
  const [composer, setComposer] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // 非必要信息自动折叠（2026-11-19）：工作台「行程详情」默认收起，点开才看可玩/往返/同行明细
  const [metaOpen, setMetaOpen] = useState(false);
  // P0-3：时间账本明细默认收起（结论句在概况栏常驻）
  const [closureOpen, setClosureOpen] = useState(false);
  const [pendingScroll, setPendingScroll] = useState<'memory' | null>(null);

  const memoryRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<number | null>(null);

  const budget = useMemo(() => budgetSummary(trip), [trip]);
  const fiveR = useMemo(() => fiveRProgress(trip, memories), [trip, memories]);

  // P0-6 旅行中速览：下一站（按选中块往后找；没选中就取当天往后第一个）
  const ontrip = useMemo(() => {
    const seq = [...trip.items].sort((a, b) =>
      a.dayIndex !== b.dayIndex
        ? a.dayIndex - b.dayIndex
        : (parseStartMinutes(a.time) ?? Number.POSITIVE_INFINITY) -
          (parseStartMinutes(b.time) ?? Number.POSITIVE_INFINITY)
    );
    const idx = selectedItemId ? seq.findIndex((i) => i.id === selectedItemId) : -1;
    const next =
      idx >= 0 ? seq[idx + 1] ?? null : seq.find((i) => i.dayIndex >= selectedDay) ?? null;
    if (!next) return null;
    return { item: next, place: placeView(next.placeId) };
  }, [trip, selectedItemId, selectedDay]);

  // 手工录入的实价：按行 id（方向|区间|日期|方式）留存；日期或方式变了 id 就变了，
  // 那一行自然回到「估算 / 待确认」，不会拿旧价格冒充新行程的实价。
  const [manualFares, setManualFares] = useState<Record<string, ManualFare>>(() => {
    try {
      const raw = localStorage.getItem('lrw-manual-fares');
      const parsed = raw ? (JSON.parse(raw) as Record<string, ManualFare>) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const saveManualFare = useCallback((id: string, fare: ManualFare) => {
    setManualFares((prev) => {
      const next = { ...prev, [id]: fare };
      try {
        localStorage.setItem('lrw-manual-fares', JSON.stringify(next));
      } catch {
        /* 存不进去就只在本次会话内生效 */
      }
      return next;
    });
  }, []);
  const removeManualFare = useCallback((id: string) => {
    setManualFares((prev) => {
      const next = { ...prev };
      delete next[id];
      try {
        localStorage.setItem('lrw-manual-fares', JSON.stringify(next));
      } catch {
        /* 同上 */
      }
      return next;
    });
  }, []);

  // 旅行闭环时间账本：去程 / 返程 / 城际 + 逐日可玩时间 + 可行性。
  // 行程块增删后必须重算（例如删掉一个块，当天就不再超窗口）。
  const lifecycle = useMemo(
    () => (trip.journey ? buildLifecycle(trip.journey, trip.items) : null),
    [trip]
  );

  // 票价账本：把闭环引擎算出的去程 / 返程翻译成可核对的票价行（估算 / 实价 / 待确认）。
  // 依赖 lifecycle 而不是单独再查一次交通 —— 同一份方案，不重复计算。
  const fareLedger = useMemo(
    () =>
      buildFareLedger({
        legs: lifecycle?.legs ?? [],
        travelers: trip.travelers,
        manual: manualFares,
      }),
    [lifecycle, trip.travelers, manualFares]
  );

  // 大交通：按出发地到目的地的距离与出发日期（当季）推荐方式与价格区间
  const intercity = useMemo(
    () =>
      planIntercity(
        trip.origin || origin,
        {
          name: city.name,
          lat: city.lat,
          lng: city.lng,
          hasAirport: getCityRates(cityId).hasAirport,
          hasDirectRail: getCityRates(cityId).hasDirectRail,
          transferNote: getCityRates(cityId).transferNote,
        },
        trip.startDate
      ),
    [trip.origin, trip.startDate, origin, city, cityId]
  );

  // 吃住行全包预算（档位来自用户输入：穷游 / 轻奢 / 默认舒适）
  // 未识别出发地时不硬塞大交通，避免把"没填出发地"算成一笔臆测的机票钱
  const allIn = useMemo(() => {
    // 预算的大交通两行来自票价账本（含用户录入的实价）；没有账本行时退回原估算
    const ledgerBased =
      fareLedger.lines.length > 0
        ? {
            recognized: true,
            roundTripLow: fareLedger.perPerson.low,
            roundTripHigh: fareLedger.perPerson.high,
          }
        : intercity.recognized && intercity.km >= 40
          ? intercity
          : null;
    return fullBudget(
      trip,
      getCityRates(cityId),
      ledgerBased,
      parseTierFromInput(`${trip.preference} ${prompt}`)
    );
  }, [trip, cityId, intercity, fareLedger, prompt]);

  // 首页实时情绪预览：输入 + 城市联动（月份口径：出发日期优先，没填就按当前月）
  const landingMood = useMemo(
    () =>
      buildMood(
        city,
        `${prompt} ${chips.join(' ')}`,
        monthOfISO(startDate || parseDateFromInput(prompt)),
        ageNum
      ),
    [city, prompt, chips, startDate, ageNum]
  );

  // 首页实时提示：从输入里识别出的天数与出发日期
  const daysHint = useMemo(() => parseDaysFromInput(prompt), [prompt]);
  const dateHint = useMemo(() => parseDateFromInput(prompt), [prompt]);

  // 切换城市：重置为该城市的空行程占位（内容只来自 AI 建议成稿）
  const handleSelectCity = useCallback((next: CityId) => {
    setCityId(next);
    const fresh = emptyTrip(next);
    setTrip(fresh);
    setSummary(summarizePrompt('', next, monthOfISO(startDate), ageNum));
    setSelectedDay(0);
    setSelectedItemId(null);
    setMemories([]);
    setError(null);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  /**
   * AI 全量建议 → 逐日行程与行程图成稿（分析 → 组织 → 成稿）。
   * 2026-11-30 起这是唯一的生成路径：内容全部来自 AI 建议，不再走规则骨架。
   */
  const draftFromAiPlan = useCallback(
    (plan: AiPlan, tier: AiPlanTier) => {
      const text = prompt.trim() || chips.join(' ');
      const route = routeIds && routeIds.length > 0 ? routeIds : detectRouteFromText(text);
      const fresh = aiPlanToTrip(plan, {
        origin,
        startDate: startDate || parseDateFromInput(text) || undefined,
        departSlot,
        arriveTime: arriveTime || undefined,
        leaveTime: leaveTime || undefined,
        returnPlan,
        keywords: text,
        route: route.length > 0 ? route : undefined,
        legs,
      });
      // 城市状态跟成稿首城走（多城时标题/地图/住宿口径才对得上）
      const firstCityKey = fresh.journey?.route?.[0];
      if (firstCityKey && firstCityKey !== cityId) setCityId(firstCityKey as CityId);
      const s = summarizePrompt(
        text,
        (firstCityKey ?? cityId) as CityId,
        monthOfISO(fresh.startDate || startDate),
        ageNum
      );
      setSummary(s);
      setTrip({
        ...fresh,
        note: tripNote ?? fresh.note,
        companions: s.companions,
        travelers: s.travelers,
        origin,
      });
      setRouteIds(fresh.journey && fresh.journey.route.length > 0 ? fresh.journey.route : null);
      setSelectedDay(0);
      const first = dayItems(fresh.items, 0)[0];
      setSelectedItemId(first ? first.id : null);
      const tierLabel = AI_TIERS.find((t) => t.id === tier)?.label ?? 'AI 建议';
      showToast(
        `已按 AI 全量建议成稿（${tierLabel}）：${fresh.days.length} 天 · ${fresh.items.length} 个行程块。`
      );
    },
    [
      prompt,
      chips,
      routeIds,
      origin,
      startDate,
      departSlot,
      arriveTime,
      leaveTime,
      returnPlan,
      ageNum,
      cityId,
      tripNote,
      showToast,
      legs,
    ]
  );

  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    []
  );

  // ── ?view=3d 深链：进工作台后自动打开 3D 纸雕路书（只开一次）──
  useEffect(() => {
    if (!view3dPending || view !== 'workbench') return;
    setRoadbookOpen(true);
  }, [view3dPending, view]);

  // ── 模拟生成：确定性步骤序列，最后一个 tick 完成收尾 ──────────
  useEffect(() => {
    if (!generating) return;
    const stepMs = preferReducedMotion() ? 50 : 340;
    const t = window.setTimeout(() => {
      if (genStep >= 5) {
        setGenerating(false);
        setView('workbench');
        const first = dayItems(trip.items, 0)[0];
        setSelectedItemId(first ? first.id : null);
        return;
      }
      setGenStep((s) => s + 1);
    }, stepMs);
    return () => window.clearTimeout(t);
  }, [generating, genStep, trip.items]);

  useEffect(() => {
    if (view !== 'workbench' || pendingScroll !== 'memory') return;
    const id = window.setTimeout(() => {
      memoryRef.current?.scrollIntoView({
        behavior: preferReducedMotion() ? 'auto' : 'smooth',
        block: 'start',
      });
      setPendingScroll(null);
    }, 60);
    return () => window.clearTimeout(id);
  }, [view, pendingScroll]);

  // 手机端：把顶部标题条的实际高度写进 --wb-bar-h，
  // 让吸顶的日期标签正好贴在它下面，不重叠也不错位。
  useEffect(() => {
    const el = barRef.current;
    if (view !== 'workbench' || !el) {
      document.documentElement.style.removeProperty('--wb-bar-h');
      return;
    }
    const apply = () => {
      document.documentElement.style.setProperty(
        '--wb-bar-h',
        `${Math.round(el.getBoundingClientRect().height)}px`
      );
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty('--wb-bar-h');
    };
  }, [view]);

  /** 切换手机端分栏：换栏后直接定位到该栏顶部（跳过主题条，停在标题条之下） */
  const goMobileTab = useCallback((tab: MobileTab) => {
    setMobileTab(tab);
    requestAnimationFrame(() => {
      const grid = document.querySelector('.workbench-grid');
      const target = document.querySelector(`[data-mtab="${tab}"]`);
      if (!(grid instanceof HTMLElement) || !(target instanceof HTMLElement)) {
        window.scrollTo({ top: 0, behavior: preferReducedMotion() ? 'auto' : 'smooth' });
        return;
      }
      const barVar = getComputedStyle(document.documentElement).getPropertyValue('--wb-bar-h');
      const barH = parseFloat(barVar) || 0;
      const top = grid.getBoundingClientRect().top + window.scrollY - barH - 2;
      window.scrollTo({ top, behavior: preferReducedMotion() ? 'auto' : 'smooth' });
    });
  }, []);

  /** 生成入口：唯一的生成路径 = AI 全量建议成稿（规则生成已于 2026-11-30 取消） */
  const handleGenerate = useCallback(() => {
    const text = prompt.trim() || chips.join(' ');
    if (text.length === 0) {
      setError('先写下一句旅行愿望，或至少选一个快捷偏好，才能生成。');
      return;
    }
    setError(null);
    // 口径一致性检查：愿望里的时间词与所选日期/天数矛盾时，先提示、不静默改
    // （2026-10-10 用户反馈：写了"周末去"却排出周四，应该提示并给一键修正）
    if (!dateIssueDismissed) {
      const issues = checkDateConsistency({
        text,
        startDate,
        days: parseDaysFromInput(text),
      });
      if (issues.length > 0) {
        setDateIssue(issues[0]);
        return;
      }
    }
    setDateIssue(null);
    setGenStep(0);
    setGenerating(true);
    setAiPending(true);
  }, [prompt, chips, startDate, dateIssueDismissed]);

  /** 一键按建议口径修正（改日期/天数 + 行程脚注），然后正常生成 */
  const applyDateFix = useCallback(() => {
    if (!dateIssue) return;
    setStartDate(dateIssue.fix.startDate);
    setTripNote(dateIssue.fix.note);
    setDateIssue(null);
    setDateIssueDismissed(true);
    setGenStep(0);
    setGenerating(true);
    setAiPending(true);
  }, [dateIssue]);

  /** 保持当前口径继续生成（用户否决了建议） */
  const ignoreDateFix = useCallback(() => {
    setDateIssue(null);
    setDateIssueDismissed(true);
    setTripNote(null);
    setGenStep(0);
    setGenerating(true);
    setAiPending(true);
  }, []);

  /**
   * AI 全量建议：详细输入（出发时段 / 到离预计时间 / 返程方案）→ 真实 DeepSeek 三档。
   * 任一档成功即按「舒适版 → 性价比 → 轻松畅游」顺延成稿 —— 逐日行程与行程图
   * 只从 AI 建议分析、组织、成稿，不再走任何规则生成。
   */
  const runAiPlan = useCallback(async () => {
    setAiLoading(true);
    setAiError(null);
    setAiErrors({});
    try {
      const wishText = prompt.trim() || chips.join(' ');
      // 路线来源优先级：显式多城路线 > 愿望文字点名的城市（不点 chip 也能切换）> 当前城市 chip
      const textRoute = detectRouteFromText(wishText);
      const cityRoute =
        routeIds && routeIds.length > 0 ? routeIds : textRoute.length > 0 ? textRoute : [cityId];
      const { plans, errors } = await requestAiPlans({
        wish: wishText,
        cities: cityRoute.map((id) => getCity(id)?.name ?? ''),
        days: parseDaysFromInput(prompt) ?? trip.days.length,
        origin: trip.origin || origin,
        startDate: trip.startDate || startDate,
        departSlot,
        arriveTime: arriveTime || undefined,
        leaveTime: leaveTime || undefined,
        returnPlan,
        companions: trip.companions,
        styles: chips,
        age: ageNum,
        legs,
      });
      setAiPlans(plans);
      setAiErrors(errors);
      const order: AiPlanTier[] = ['comfort', 'value', 'relax'];
      const pickedTier = order.find((t) => plans[t]) ?? null;
      const picked = pickedTier ? plans[pickedTier] : null;
      if (picked && pickedTier) {
        // Regeneration is a preview when an itinerary already exists.
        if (trip.items.length === 0) draftFromAiPlan(picked, pickedTier);
        else showToast('新方案已生成，原行程保持不变；确认采用后才替换。');
      } else {
        setAiError('三档都没生成成功，请重试。');
      }
    } catch (e) {
      setAiError(e instanceof Error ? e.message : 'AI 规划失败，请重试。');
    } finally {
      setAiLoading(false);
    }
  }, [
    prompt,
    chips,
    routeIds,
    cityId,
    trip,
    origin,
    startDate,
    departSlot,
    arriveTime,
    leaveTime,
    returnPlan,
    ageNum,
    draftFromAiPlan,
    legs,
  ]);

  // 生成动效走完 → 进工作台 → 自动跑 AI 成稿（同一请求不重复触发）
  useEffect(() => {
    if (view === 'workbench' && aiPending && !aiLoading) {
      setAiPending(false);
      void runAiPlan();
    }
  }, [view, aiPending, aiLoading, runAiPlan]);

  /** 「按本档成稿」：把当前档 AI 建议装订成逐日行程与行程图 */
  const adoptAiPlan = useCallback(
    (plan: AiPlan, tier: AiPlanTier) => {
      if (trip.items.length > 0 && !window.confirm('采用新方案将替换当前行程中的活动安排。已选择的交通骨架仍会保留。确定采用？')) return;
      draftFromAiPlan(plan, tier);
    },
    [draftFromAiPlan, trip.items.length]
  );

  const toggleChip = (key: string) => {
    setChips((prev) => (prev.includes(key) ? prev.filter((c) => c !== key) : [...prev, key]));
    setError(null);
  };

  const handleSelectItem = (id: string) => {
    setSelectedItemId(id);
    const item = trip.items.find((i) => i.id === id);
    if (item && item.dayIndex !== selectedDay) setSelectedDay(item.dayIndex);
  };

  const handleSaveItem = (item: ItineraryItem) => {
    setTrip((prev) => {
      const exists = prev.items.some((i) => i.id === item.id);
      return {
        ...prev,
        items: exists
          ? prev.items.map((i) => (i.id === item.id ? item : i))
          : [...prev.items, item],
      };
    });
    setSelectedDay(item.dayIndex);
    setSelectedItemId(item.id);
    setEditor(null);
    showToast(
      editor?.mode === 'add' ? '已加入行程块，预算与里程已重算。' : '修改已保存，日程已同步。'
    );
  };

  const handleDeleteItem = (id: string) => {
    const item = trip.items.find((i) => i.id === id);
    setTrip((prev) => ({ ...prev, items: prev.items.filter((i) => i.id !== id) }));
    if (selectedItemId === id) setSelectedItemId(null);
    showToast(item ? `已删除「${placeView(item.placeId)?.name ?? item.placeId}」。` : '已删除该行程块。');
  };

  const openAdd = (dayIndex: number) =>
    // 城市归属校验：新增体验按「当天实际所在城市」给候选，不拿全程首城污染别的天
    setEditor({ mode: 'add', draft: emptyDraft(dayCityId(trip, dayIndex) ?? cityId, dayIndex) });
  const openEdit = (item: ItineraryItem) =>
    setEditor({ mode: 'edit', draft: draftFromItem(item) });

  const openMemory = () => setComposer(true);

  const scrollToMemory = () => {
    setPendingScroll('memory');
    setView('workbench');
  };

  /** 游戏化入口完成 → 组装愿望、过一致性检查，然后走 AI 成稿链路 */
  const startFromJourney = useCallback(
    (draft: JourneyDraft) => {
      const text = composeWish(draft);
      setPrompt(text);
      setChips(draft.styles);
      setOrigin(draft.origin);
      setStartDate(draft.startDate || '');
      setDepartSlot(draft.departSlot ?? 'auto');
      setArriveTime(draft.arriveTime ?? '');
      setLeaveTime(draft.leaveTime ?? '');
      setReturnPlan(draft.returnPlan ?? 'workday');
      // 多城路线（点击顺序 = 路线顺序）：交给成稿器串成连线行程
      if (draft.cityIds.length > 0) {
        setCityId(draft.cityIds[0]);
        setRouteIds(draft.cityIds);
      } else {
        setRouteIds(null);
      }
      setError(null);
      const issues = checkDateConsistency({
        text,
        startDate: draft.startDate || '',
        days: parseDaysFromInput(text),
      });
      if (issues.length > 0) {
        setDateIssue(issues[0]);
        setDateIssueDismissed(false);
        return;
      }
      setDateIssue(null);
      setGenStep(0);
      setGenerating(true);
      setAiPending(true);
    },
    []
  );

  return (
    <div className="page">
      {view === 'worldmap' ? (
        <WorldMap
          cities={CITIES}
          memoryCount={memories.length}
          onGoMemory={scrollToMemory}
          onOpenForm={() => {
            setView('landing');
            setDateIssue(null);
          }}
          onStart={startFromJourney}
          dateIssue={dateIssue}
          onApplyDateFix={applyDateFix}
          onIgnoreDateFix={ignoreDateFix}
        />
      ) : view === 'landing' ? (
        <Landing
          value={prompt}
          onChange={(v) => {
            setPrompt(v);
            if (error) setError(null);
            // 愿望改了，口径矛盾提示要重新评估（否则修一次永远失效）
            setDateIssue(null);
            setDateIssueDismissed(false);
          }}
          chips={chips}
          onToggleChip={toggleChip}
          onGenerate={handleGenerate}
          onUseExample={() => {
            setPrompt(EXAMPLE_PROMPT);
            setError(null);
          }}
          generating={generating}
          genStep={genStep}
          error={error}
          onGoMemory={scrollToMemory}
          memoryCount={memories.length}
          city={city}
          cities={CITIES}
          onSelectCity={handleSelectCity}
          mood={landingMood}
          origin={origin}
          onOriginChange={setOrigin}
          startDate={startDate}
          onStartDateChange={(v) => {
            setStartDate(v);
            setDateIssue(null);
            setDateIssueDismissed(false);
          }}
          departSlot={departSlot}
          onDepartSlotChange={setDepartSlot}
          arriveTime={arriveTime}
          onArriveTimeChange={setArriveTime}
          leaveTime={leaveTime}
          onLeaveTimeChange={setLeaveTime}
          returnPlan={returnPlan}
          onReturnPlanChange={setReturnPlan}
          dateIssue={dateIssue}
          onApplyDateFix={applyDateFix}
          onIgnoreDateFix={ignoreDateFix}
          age={age}
          onAgeChange={setAge}
          daysHint={daysHint}
          dateHint={dateHint}
          legs={legs}
          onLegsChange={handleLegsChange}
          onReparseLegs={reparseLegs}
          skeletonDetected={legs.length >= 2}
        />
      ) : (
        <>
          <div className="workbench-bar" ref={barRef}>
            <div className="inner">
              <AppHeader
                inWorkbench
                onGoWorkbench={() => {
                  setView('workbench');
                  window.scrollTo({ top: 0, behavior: preferReducedMotion() ? 'auto' : 'smooth' });
                }}
                onGoLanding={() => {
                  // 「改写愿望」回世界地图入口：草稿本地留存，可继续上次旅程
                  setView('worldmap');
                  setGenerating(false);
                  setError(null);
                }}
                onGoMemory={scrollToMemory}
                memoryCount={memories.length}
              />
              <div className="titles">
                <div style={{ minWidth: 0 }}>
                  <p className="eyebrow">行程工作台 · Workbench</p>
                  {/* 标题以生成结果 trip.title 为准：多城连线时是「大理 → 丽江 · 3 天连线」，
                      summary.title 只是单城愿望摘要，2026-11-19 E2E 实测两者脱节会把多城标题盖没 */}
                  <h1 className="trip-title">{trip.title || summary.title}</h1>
                  {/* 核心口径常驻：路线 + 日期 + 天数（E2E 依赖 .trip-meta 内含「2 天/10.20/杭州 → 上海」） */}
                  <p className="trip-meta">
                    <span>
                      {trip.origin ? `${trip.origin} → ` : ''}
                      {trip.destination}
                    </span>
                    <span>
                      {compactDayLabel(trip.days[0]?.date)} –{' '}
                      {compactDayLabel(trip.days[trip.days.length - 1]?.date)} · {trip.days.length} 天
                    </span>
                  </p>
                  {/* 非必要明细自动折叠（2026-11-19）：可玩时长 / 往返 / 同行 / 行程块，点开再看 */}
                  <details
                    className="trip-details"
                    open={metaOpen}
                    onToggle={(e) => setMetaOpen(e.currentTarget.open)}
                  >
                    <summary className="trip-details-sum">行程详情</summary>
                    <p className="trip-meta-sub">
                      {lifecycle ? (
                        <span data-testid="bar-play">
                          实际可玩 <b>{humanDuration(lifecycle.playMinutes)}</b>
                        </span>
                      ) : null}
                      {lifecycle && lifecycle.mode === 'round-trip' ? (
                        <span>往返交通 {humanDuration(lifecycle.travelMinutes)}</span>
                      ) : null}
                      <span>同行：{trip.companions}（{trip.travelers} 人）</span>
                      <span>行程块 {trip.items.length} 个</span>
                    </p>
                  </details>
                </div>
                <div style={{ display: 'flex', gap: 28, alignItems: 'flex-end' }}>
                  <span className="mini-chips" style={{ marginTop: 0, gap: 22 }}>
                    <span className="mc" data-testid="bar-budget">
                      <b>
                        {formatCNY(allIn.low)}
                        {allIn.high > allIn.low ? ` – ${formatCNY(allIn.high)}` : ''}
                      </b>
                      吃住行预算
                    </span>
                    <span className="mc" data-testid="bar-roam">
                      <b>{formatKm(trip.items.reduce((s, i) => s + (i.roamKm ?? 0), 0))}</b>
                      {trip.destination}城市漫游
                    </span>
                  </span>
                  <button
                    type="button"
                    className="roadbook-open-btn"
                    data-testid="open-3d-roadbook"
                    title="生成 3D 纸雕路书（微缩景观 · 每日轨迹 · 记忆相册）"
                    onClick={() => setRoadbookOpen(true)}
                  >
                    ✦ 3D 路书
                  </button>
                </div>
              </div>
            </div>
          </div>

          <TravelMood city={city} mood={summary.mood} month={monthOfISO(trip.startDate)} />

          <div className="workbench-grid">
            {/* AI 全量行程建议（真实 DeepSeek）：每次三档 —— 性价比 / 舒适 / 轻松畅游 */}
            <div
              className={`wb-ai-slot${mobileTab === 'plan' ? ' is-mtab-active' : ''}`}
              data-mtab="plan"
            >
              <AiPlanPanel
                plans={aiPlans}
                errors={aiErrors}
                loading={aiLoading}
                error={aiError}
                returnPlan={returnPlan}
                onRun={runAiPlan}
                onAdoptPlan={adoptAiPlan}
              />
            </div>
            <aside
              className={`wb-col left${mobileTab === 'overview' ? ' is-mtab-active' : ''}`}
              data-mtab="overview"
              aria-label="旅程概况"
            >
              <div className="col-head">
                <p className="eyebrow">I · 旅程概况</p>
                <span className="idx">OVERVIEW</span>
              </div>
              <TripSummary
                trip={trip}
                summary={summary}
                budget={budget}
                allIn={allIn}
                intercity={intercity}
                cityRates={getCityRates(cityId)}
                selectedDay={selectedDay}
                onSelectDay={(d) => {
                  setSelectedDay(d);
                  setMobileTab('plan');
                }}
              />
              {lifecycle ? <JourneyClosure lifecycle={lifecycle} variant="summary" /> : null}
            </aside>
            {posterOpen ? (
              <TripPoster
                trip={trip}
                city={city}
                onClose={() => setPosterOpen(false)}
                onOpen3D={() => {
                  setPosterOpen(false);
                  setRoadbookOpen(true);
                }}
              />
            ) : null}
            {roadbookOpen ? (
              <RoadbookDrawer trip={trip} open={roadbookOpen} onClose={() => setRoadbookOpen(false)} />
            ) : null}

            <main
              className={`wb-col center${mobileTab === 'plan' ? ' is-mtab-active' : ''}`}
              data-mtab="plan"
              aria-label="逐日行程"
            >
              <div className="col-head">
                <p className="eyebrow">II · 逐日行程</p>
                <span className="idx">ITINERARY</span>
              </div>
              <ItineraryBoard
                trip={trip}
                cityId={city.id}
                legs={lifecycle?.legs}
                playMinutes={lifecycle?.days[selectedDay]?.playMinutes}
                selectedDay={selectedDay}
                selectedItemId={selectedItemId}
                onSelectDay={setSelectedDay}
                onSelectItem={handleSelectItem}
                onEditItem={openEdit}
                onDeleteItem={handleDeleteItem}
                onAddItem={openAdd}
              />
            </main>

            <aside
              className={`wb-col right${mobileTab === 'map' ? ' is-mtab-active' : ''}`}
              data-mtab="map"
              aria-label="路线与地点"
            >
              <div className="col-head">
                <p className="eyebrow">III · 路线与地点</p>
                <button
                  type="button"
                  className="poster-open-btn"
                  onClick={() => setPosterOpen(true)}
                  title="生成可分享的行程规划图（左行程 · 右地图 · 照片带）"
                >
                  ✦ 生成行程图
                </button>
              </div>
              {/* P0-6 旅行中简洁查看：下一站 / 时间 / 费用，一键在地图上定位 */}
              {ontrip ? (
                <div className="ontrip" data-testid="ontrip">
                  <p className="ontrip-label">旅行中 · 下一站</p>
                  <p className="ontrip-name">{ontrip.place?.name ?? '待定地点'}</p>
                  <p className="ontrip-facts">
                    <span>
                      第 {ontrip.item.dayIndex + 1} 天 · <b>{ontrip.item.time}</b>
                    </span>
                    <span>
                      {ontrip.item.transit.mode}约 <b>{ontrip.item.transit.minutes} 分钟</b>
                    </span>
                    <span>
                      该站预算 <b>{formatCNY(ontrip.item.cost)}</b>
                    </span>
                  </p>
                  <button
                    type="button"
                    className="ontrip-go"
                    onClick={() => handleSelectItem(ontrip.item.id)}
                  >
                    在地图上定位这一站
                  </button>
                </div>
              ) : null}
              <TripMap
                trip={trip}
                selectedDay={selectedDay}
                selectedItemId={selectedItemId}
                onSelectItem={handleSelectItem}
                focusLabel={city.name}
              />
              <div style={{ marginTop: 26 }}>
                <PlaceList
                  trip={trip}
                  selectedDay={selectedDay}
                  selectedItemId={selectedItemId}
                  onSelectItem={handleSelectItem}
                />
              </div>
            </aside>

            <div
              className={`wb-band-slot${mobileTab === 'overview' ? ' is-mtab-active' : ''}`}
              data-mtab="overview"
            >
              <RhythmBand
                trip={trip}
                fiveR={fiveR}
                selectedDay={selectedDay}
                onSelectDay={(d) => {
                  setSelectedDay(d);
                  setMobileTab('plan');
                }}
                memories={memories}
                onOpenMemory={openMemory}
              />
            </div>

            {/* 大交通票价账本：来源 / 查询时间 / 官方核对入口 / 手工录入实价 */}
            <div
              className={`wb-fare-slot${mobileTab === 'overview' ? ' is-mtab-active' : ''}`}
              data-mtab="overview"
            >
              <FareLedgerPanel
                ledger={fareLedger}
                onSave={saveManualFare}
                onRemove={removeManualFare}
              />
            </div>

            {/* 旅行时间账本：结论句在概况栏常驻，逐段明细默认收起（P0-3） */}
            <div
              className={`wb-closure-slot${mobileTab === 'overview' ? ' is-mtab-active' : ''}`}
              data-mtab="overview"
            >
              <button
                type="button"
                className="fold-sum"
                aria-expanded={closureOpen}
                onClick={() => setClosureOpen((v) => !v)}
                data-testid="closure-detail-toggle"
              >
                时间账本明细（去程 / 返程 / 逐日可玩）
              </button>
              <div className={`fold-body${closureOpen ? ' is-open' : ''}`}>
                {lifecycle ? <JourneyClosure lifecycle={lifecycle} variant="detail" /> : null}
              </div>
            </div>

            <div
              className={`wb-stay-slot${mobileTab === 'stay' ? ' is-mtab-active' : ''}`}
              data-mtab="stay"
            >
              <StaySection cityId={dayCityId(trip, selectedDay) ?? cityId} trip={trip} />
            </div>

            <div
              className={`wb-memory-slot${mobileTab === 'memory' ? ' is-mtab-active' : ''}`}
              data-mtab="memory"
            >
              <MemorySection
                memories={memories}
                onCompose={openMemory}
                onDelete={(id) => {
                  setMemories((prev) => prev.filter((m) => m.id !== id));
                  showToast('记忆已删除。');
                }}
                anchorRef={memoryRef}
              />
            </div>
          </div>

          <MobileTabBar
            active={mobileTab}
            onChange={goMobileTab}
            memoryCount={memories.length}
          />

          {mobileTab === 'plan' ? (
            <button
              type="button"
              className="mobile-fab"
              onClick={() => openAdd(selectedDay)}
              aria-label={`在第 ${selectedDay + 1} 天加一个体验块`}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M12 5.5v13M5.5 12h13" />
              </svg>
            </button>
          ) : null}
        </>
      )}

      {editor ? (
        <ItemEditor
          mode={editor.mode}
          draft={editor.draft}
          dayLabel={`第 ${editor.draft.dayIndex + 1} 天 · ${trip.days[editor.draft.dayIndex]?.date ?? ''}`}
          cityId={dayCityId(trip, editor.draft.dayIndex) ?? cityId}
          onCancel={() => setEditor(null)}
          onSave={handleSaveItem}
        />
      ) : null}

      {composer ? (
        <MemoryComposer
          trip={trip}
          defaultDayIndex={selectedDay}
          defaultItemId={selectedItemId}
          onCancel={() => setComposer(false)}
          onSave={(m) => {
            setMemories((prev) => [m, ...prev]);
            setComposer(false);
            setPendingScroll('memory');
            showToast('已沉淀一张 World Memory。');
          }}
        />
      ) : null}

      {toast ? (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
