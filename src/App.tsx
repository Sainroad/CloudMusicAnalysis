import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { EdgeLightRenderer } from './audio/EdgeLightRenderer';
import { IDLE_FEATURES, RhythmEngine, type AudioCaptureState, type RhythmFeatures } from './audio/RhythmEngine';
import { SimulatedRhythm } from './audio/SimulatedRhythm';
import { EmptyState } from './components/EmptyState';
import { InsightPanel } from './components/InsightPanel';
import { MatchModal } from './components/MatchModal';
import { NowPlaying } from './components/NowPlaying';
import { RhythmPanel } from './components/RhythmPanel';
import { SegmentStage } from './components/SegmentStage';
import { SettingsModal } from './components/SettingsModal';
import { TitleBar } from './components/TitleBar';
import { buildDemoAnalysis, buildDemoMedia, DEMO_COVER_DATA_URL, DEMO_DURATION_MS } from './lib/demo';
import { clamp, errorMessage, nextSectionAt, sectionAt } from './lib/format';
import { LivePositionClock } from './lib/positionClock';
import { extractCoverAccent, IDLE_THEME, SECTION_META, type SectionTheme } from './lib/sectionMeta';
import { emitFrame } from './lib/visualBus';
import type {
  AITestResult,
  AnalysisResult,
  AppSettings,
  LightStyle,
  MediaSnapshot,
  PlayerControlState,
  PlayerControlRequest,
} from './types';

const DEMO_MEDIA = buildDemoMedia();
const DEMO_START_OFFSET_MS = 60;

interface ToastState {
  id: number;
  text: string;
  tone: 'info' | 'warn';
}

interface AudioState {
  status: AudioCaptureState;
  message?: string;
}

interface VisualState {
  palette: { primary: string; secondary: string; accent: string | null };
  style: LightStyle;
  intensity: number;
  sensitivity: number;
  segmentKey: string;
  livePlaying: boolean;
  hasTrack: boolean;
}

function describeAudioError(error: unknown): string {
  const err = error as { name?: string; message?: string } | null;
  const msg = String(err?.message || error || '');
  if (msg === 'CAPTURE_BUSY') return '系统声纹正在开启，请稍候…';
  if (err?.name === 'NotAllowedError' || /permission|notallowed|gesture|denied/i.test(msg)) {
    return '需要允许系统声纹采集，请点击下方按钮重试。';
  }
  if (/NO_AUDIO_TRACK|NotFound/i.test(msg)) {
    return '未采集到系统输出声轨，请确认扬声器或耳机正在输出声音后重试。';
  }
  if (/LOOPBACK_UNSUPPORTED/i.test(msg)) return '当前系统环境不支持系统声纹回环采集。';
  return `系统声纹采集失败：${msg.slice(0, 80) || '未知错误'}`;
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [snapshot, setSnapshot] = useState<MediaSnapshot | null>(null);
  const [booted, setBooted] = useState(false);
  const [mode, setMode] = useState<'live' | 'demo'>('live');
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [positionMs, setPositionMs] = useState(0);
  const [audioState, setAudioState] = useState<AudioState>({ status: 'idle' });
  const [demoPlaying, setDemoPlaying] = useState(true);
  const [coverAccent, setCoverAccent] = useState<string | null>(null);
  const [maximized, setMaximized] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [matchOpen, setMatchOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [playerCtl, setPlayerCtl] = useState<{ available: boolean; playing: boolean } | null>(null);
  const [playerBusy, setPlayerBusy] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lightRef = useRef<EdgeLightRenderer | null>(null);

  const modeRef = useRef<'live' | 'demo'>('live');
  const settingsRef = useRef<AppSettings | null>(null);
  const snapshotRef = useRef<MediaSnapshot | null>(null);
  const analysisRef = useRef<AnalysisResult | null>(null);
  const analysisSeqRef = useRef(0);
  const liveClockRef = useRef(new LivePositionClock());
  const playerRef = useRef({
    available: false,
    positionMs: 0,
    durationMs: 0,
    playing: false,
    anchorAt: 0,
  });
  const playerBusyRef = useRef(false);
  const livePosRef = useRef(0);
  const livePlayingRef = useRef(false);
  const demoAnchorPosRef = useRef(0);
  const demoAnchorTimeRef = useRef(0);
  const demoPlayingRef = useRef(true);
  const toastTimerRef = useRef<number | null>(null);
  const autoStartedRef = useRef(false);
  const lyricRetryRef = useRef('');

  const engineRef = useRef<RhythmEngine | null>(null);
  const simRef = useRef<SimulatedRhythm | null>(null);
  if (!engineRef.current) {
    engineRef.current = new RhythmEngine({
      onStateChange: (status, message) => {
        if (modeRef.current === 'live') setAudioState({ status, message });
      },
    });
  }
  if (!simRef.current) simRef.current = new SimulatedRhythm();

  const visualRef = useRef<VisualState>({
    palette: { primary: IDLE_THEME.primary, secondary: IDLE_THEME.secondary, accent: null },
    style: 'led',
    intensity: 0.82,
    sensitivity: 0.68,
    segmentKey: 'idle',
    livePlaying: false,
    hasTrack: false,
  });

  const showToast = useCallback((text: string, tone: 'info' | 'warn' = 'info') => {
    setToast({ id: Date.now(), text, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  async function startLoopback() {
    const engine = engineRef.current;
    if (!engine || engine.isRunning) return;
    try {
      await engine.start();
    } catch (error) {
      setAudioState({ status: 'error', message: describeAudioError(error) });
    }
  }

  function switchMode(next: 'live' | 'demo') {
    if (next === modeRef.current) return;
    modeRef.current = next;
    setMode(next);
    setMatchOpen(false);
    if (next === 'demo') {
      if (engineRef.current?.isRunning) engineRef.current.stop();
      const now = performance.now();
      demoAnchorPosRef.current = 0;
      demoAnchorTimeRef.current = now;
      demoPlayingRef.current = true;
      setDemoPlaying(true);
      setPositionMs(0);
      simRef.current?.start(now);
      const demoAnalysis = buildDemoAnalysis();
      analysisSeqRef.current++;
      analysisRef.current = demoAnalysis;
      setAnalysis(demoAnalysis);
      setAnalysisLoading(false);
      setAnalysisError(null);
      liveClockRef.current.reset();
      setCoverAccent(null);
    } else {
      simRef.current?.setPaused(true, performance.now());
      analysisSeqRef.current++;
      analysisRef.current = null;
      setAnalysis(null);
      setAnalysisError(null);
      setAnalysisLoading(false);
      const media = snapshotRef.current?.media;
      if (media) liveClockRef.current.update(media, performance.now());
      if (settingsRef.current?.audio.autoCapture ?? true) void startLoopback();
    }
  }

  async function reanalyzeLive(force = true) {
    const media = snapshotRef.current?.media;
    if (!media || modeRef.current !== 'live') return;
    const seq = ++analysisSeqRef.current;
    setAnalysisLoading(true);
    setAnalysisError(null);
    try {
      const result = await window.soundlens.analyzeTrack(media, { force });
      if (seq !== analysisSeqRef.current) return;
      const current = snapshotRef.current?.media;
      if (modeRef.current !== 'live' || !current || current.trackKey !== media.trackKey) return;
      analysisRef.current = result;
      setAnalysis(result);
      setAnalysisLoading(false);
    } catch (error) {
      if (seq !== analysisSeqRef.current) return;
      setAnalysisLoading(false);
      setAnalysisError(`无法完成结构分析：${errorMessage(error)}`);
      showToast(`重新分析失败：${errorMessage(error)}`, 'warn');
    }
  }

  async function handleSaveSettings(patch: Record<string, unknown>): Promise<AppSettings> {
    const before = settingsRef.current;
    const updated = await window.soundlens.updateSettings(patch);
    settingsRef.current = updated;
    setSettings(updated);
    showToast('设置已保存');
    const aiChanged =
      !before ||
      before.ai.enabled !== updated.ai.enabled ||
      before.ai.baseUrl !== updated.ai.baseUrl ||
      before.ai.model !== updated.ai.model ||
      before.ai.hasApiKey !== updated.ai.hasApiKey;
    if (modeRef.current === 'live' && aiChanged && snapshotRef.current?.media) {
      void reanalyzeLive(true);
    }
    if (modeRef.current === 'live' && updated.audio.autoCapture && !engineRef.current?.isRunning) {
      void startLoopback();
    }
    return updated;
  }

  async function handleBind(songId: string | null): Promise<void> {
    const media = snapshotRef.current?.media;
    if (!media || modeRef.current !== 'live') throw new Error('当前没有正在播放的实时歌曲');
    const response = await window.soundlens.bindTrack(media, songId);
    analysisSeqRef.current++;
    analysisRef.current = response.result;
    setAnalysis(response.result);
    setAnalysisError(null);
    setAnalysisLoading(false);
    settingsRef.current = response.settings;
    setSettings(response.settings);
    showToast(songId ? `已绑定网易云歌曲 #${songId}` : '已恢复自动匹配');
  }

  async function handleRefreshMedia() {
    setRefreshing(true);
    try {
      const snap = await window.soundlens.getMediaSnapshot();
      snapshotRef.current = snap;
      setSnapshot(snap);
      if (snap.media) liveClockRef.current.update(snap.media, performance.now());
      showToast(snap.media ? `已检测到播放会话：${snap.media.title}` : '暂未检测到播放会话，请确认播放器正在播放');
    } catch (error) {
      showToast(`检测失败：${errorMessage(error)}`, 'warn');
    } finally {
      setRefreshing(false);
    }
  }

  function toggleDemoPlayback() {
    const now = performance.now();
    if (demoPlayingRef.current) {
      const pos = Math.min(DEMO_DURATION_MS, demoAnchorPosRef.current + (now - demoAnchorTimeRef.current));
      demoAnchorPosRef.current = pos;
      setPositionMs(pos);
      demoPlayingRef.current = false;
      setDemoPlaying(false);
      simRef.current?.setPaused(true, now);
    } else {
      demoAnchorTimeRef.current = now;
      demoPlayingRef.current = true;
      setDemoPlaying(true);
      simRef.current?.setPaused(false, now);
    }
  }

  function seekDemo(targetMs: number, keepPlaying?: boolean) {
    const now = performance.now();
    const target = clamp(targetMs, 0, DEMO_DURATION_MS - 400);
    demoAnchorPosRef.current = target;
    demoAnchorTimeRef.current = now;
    setPositionMs(target);
    if (keepPlaying !== undefined && keepPlaying !== demoPlayingRef.current) {
      demoPlayingRef.current = keepPlaying;
      setDemoPlaying(keepPlaying);
      simRef.current?.setPaused(!keepPlaying, now);
    }
    if (!demoPlayingRef.current) simRef.current?.setPaused(true, now);
  }

  function currentDemoPosition(now: number): number {
    const base = demoAnchorPosRef.current + (demoPlayingRef.current ? now - demoAnchorTimeRef.current : 0);
    return ((base % DEMO_DURATION_MS) + DEMO_DURATION_MS) % DEMO_DURATION_MS;
  }

  function nextDemoSection() {
    const sections = analysisRef.current?.sections || [];
    const target = nextSectionAt(sections, currentDemoPosition(performance.now()));
    if (target) seekDemo(target.startMs + DEMO_START_OFFSET_MS, demoPlayingRef.current);
  }

  function applyPlayerState(next: PlayerControlState, fromPoll = false) {
    if (!next || !next.available || !Number.isFinite(Number(next.durationMs))) return;
    const now = performance.now();
    const prev = playerRef.current;
    let positionMs = Math.max(0, Math.round(Number(next.positionMs) || 0));
    if (fromPoll && prev.available && prev.playing && Boolean(next.playing)) {
      const predicted = prev.positionMs + (now - prev.anchorAt);
      // NetEase updates its progress in coarse chunks; never let a poll drag the
      // interpolated timeline backwards while playback continues.
      if (Math.abs(positionMs - predicted) <= 2200) positionMs = Math.max(positionMs, predicted);
    }
    const state = {
      available: true,
      positionMs,
      durationMs: Math.max(0, Math.round(Number(next.durationMs) || 0)),
      playing: Boolean(next.playing),
      anchorAt: now,
    };
    playerRef.current = state;
    setPlayerCtl((previous) =>
      previous && previous.available && previous.playing === state.playing
        ? previous
        : { available: true, playing: state.playing },
    );
    setPositionMs(state.positionMs);
  }

  async function controlLive(action: 'seek' | 'toggle', targetMs?: number) {
    if (modeRef.current !== 'live') return;
    const media = snapshotRef.current?.media;
    if (!media || !media.isNetEase) return;
    if (playerBusyRef.current) return;
    playerBusyRef.current = true;
    setPlayerBusy(true);
    const wasEnabled = playerRef.current.available;
    const desiredPlaying = !livePlayingRef.current;
    const payload: PlayerControlRequest = {
      action: action === 'seek' ? 'seek' : desiredPlaying ? 'play' : 'pause',
      resume: {
        positionMs: Math.round(livePosRef.current || 0),
        playing: Boolean(livePlayingRef.current),
      },
    };
    if (action === 'seek') payload.positionMs = Math.max(0, Number(targetMs) || 0);
    if (!wasEnabled) showToast('正在重启网易云以启用播放控制…');
    try {
      const result = await window.soundlens.controlPlayer(payload);
      if (modeRef.current !== 'live') return;
      if (result && result.ok && result.available) {
        applyPlayerState(result);
        if (result.restarted) showToast('已启用网易云播放控制');
      } else {
        showToast(`播放控制不可用：${result && result.error ? result.error : '未知错误'}`, 'warn');
      }
    } catch (error) {
      showToast(`播放控制失败：${errorMessage(error)}`, 'warn');
    } finally {
      playerBusyRef.current = false;
      setPlayerBusy(false);
    }
  }

  /* ---------------- data bootstrap & subscriptions ---------------- */
  useEffect(() => {
    let cancelled = false;
    const api = window.soundlens;
    (async () => {
      try {
        const [loadedSettings, snap] = await Promise.all([api.getSettings(), api.getMediaSnapshot()]);
        if (cancelled) return;
        settingsRef.current = loadedSettings;
        setSettings(loadedSettings);
        snapshotRef.current = snap;
        setSnapshot(snap);
        if (snap.media) liveClockRef.current.update(snap.media, performance.now());
      } catch (error) {
        if (!cancelled) showToast(`初始化失败：${errorMessage(error)}`, 'warn');
      } finally {
        if (!cancelled) setBooted(true);
      }
    })();

    const unsubMedia = api.onMediaUpdate((snap) => {
      snapshotRef.current = snap;
      setSnapshot(snap);
      if (snap.media) liveClockRef.current.update(snap.media, performance.now());
      else liveClockRef.current.reset();
    });
    const unsubMax = api.onMaximizedChange((value) => setMaximized(value));
    void api.windowIsMaximized().then(setMaximized).catch(() => undefined);

    return () => {
      cancelled = true;
      unsubMedia();
      unsubMax();
    };
  }, [showToast]);

  useEffect(() => {
    if (!settings) return;
    settingsRef.current = settings;
    if (!autoStartedRef.current) {
      autoStartedRef.current = true;
      if (settings.audio.autoCapture) void startLoopback();
    }
  }, [settings]);

  useEffect(() => {
    return () => {
      engineRef.current?.stop();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  /* ---------------- live track analysis ---------------- */
  const liveMedia = snapshot?.media ?? null;

  useEffect(() => {
    if (mode !== 'live') return;
    const media = snapshot?.media ?? null;
    if (!media) {
      analysisSeqRef.current++;
      analysisRef.current = null;
      setAnalysis(null);
      setAnalysisLoading(false);
      setAnalysisError(null);
      return;
    }
    const seq = ++analysisSeqRef.current;
    if (analysisRef.current?.trackKey !== media.trackKey) {
      analysisRef.current = null;
      setAnalysis(null);
    }
    setAnalysisLoading(true);
    setAnalysisError(null);
    window.soundlens
      .analyzeTrack(media, { force: false })
      .then((result) => {
        if (seq !== analysisSeqRef.current || modeRef.current !== 'live') return;
        analysisRef.current = result;
        setAnalysis(result);
        setAnalysisLoading(false);
      })
      .catch((error) => {
        if (seq !== analysisSeqRef.current || modeRef.current !== 'live') return;
        setAnalysisLoading(false);
        setAnalysisError(`无法完成结构分析：${errorMessage(error)}`);
      });
  }, [mode, snapshot?.media?.trackKey]);

  useEffect(() => {
    if (!liveMedia && matchOpen) setMatchOpen(false);
    if (mode !== 'live' && matchOpen) setMatchOpen(false);
  }, [liveMedia, mode, matchOpen]);

  // If the song is matched but lyrics came back empty (transient API hiccup),
  // retry once per track so the precise lyric-based timeline loads by itself.
  useEffect(() => {
    if (mode !== 'live' || !liveMedia || !analysis) return;
    if (!analysis.netease.matched || !analysis.netease.song || analysis.hasLyrics) return;
    const key = liveMedia.trackKey;
    if (lyricRetryRef.current === key) return;
    lyricRetryRef.current = key;
    const timer = window.setTimeout(() => {
      if (modeRef.current !== 'live') return;
      const media = snapshotRef.current?.media;
      if (!media || media.trackKey !== key) return;
      void reanalyzeLive(true);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [mode, liveMedia, analysis]);

  /* ---------------- NetEase playback control bridge ---------------- */
  useEffect(() => {
    if (mode !== 'live' || !liveMedia?.isNetEase) {
      playerRef.current = { ...playerRef.current, available: false, playing: false };
      setPlayerCtl(null);
      return;
    }
    playerRef.current = { available: false, positionMs: 0, durationMs: 0, playing: false, anchorAt: 0 };
    setPlayerCtl(null);
    let cancelled = false;
    let timer = 0;
    const poll = async () => {
      try {
        const state = await window.soundlens.getPlayerState();
        if (cancelled || modeRef.current !== 'live') return;
        const media = snapshotRef.current?.media;
        if (!media?.isNetEase) return;
        if (state && state.ok && state.available && Number.isFinite(Number(state.durationMs))) {
          applyPlayerState(state, true);
        } else if (playerRef.current.available) {
          playerRef.current = { ...playerRef.current, available: false, playing: false };
          setPlayerCtl({ available: false, playing: false });
        }
      } catch {
        // Fall back to the estimated clock while the control port is unavailable.
      } finally {
        if (!cancelled) timer = window.setTimeout(poll, 650);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, liveMedia?.trackKey, liveMedia?.isNetEase]);

  /* ---------------- demo clock & position ticker ---------------- */
  useEffect(() => {
    const tick = () => {
      if (modeRef.current === 'demo') {
        const now = performance.now();
        if (demoPlayingRef.current) {
          let pos = demoAnchorPosRef.current + (now - demoAnchorTimeRef.current);
          if (pos >= DEMO_DURATION_MS) {
            pos = 0;
            demoAnchorPosRef.current = 0;
            demoAnchorTimeRef.current = now;
          }
          setPositionMs(pos);
        }
      } else {
        const media = snapshotRef.current?.media;
        if (media) {
          if (playerRef.current.available && media.isNetEase) {
            const pc = playerRef.current;
            const duration = pc.durationMs || analysisRef.current?.durationMs || media.durationMs || 0;
            const elapsed = pc.playing ? performance.now() - pc.anchorAt : 0;
            const pos = Math.min(duration > 0 ? duration : Number.MAX_SAFE_INTEGER, Math.max(0, pc.positionMs + elapsed));
            livePosRef.current = pos;
            setPositionMs(pos);
          } else {
            const duration = analysisRef.current?.durationMs || media.durationMs || 0;
            const pos = liveClockRef.current.position(performance.now(), duration);
            livePosRef.current = pos;
            setPositionMs(pos);
          }
        } else {
          livePosRef.current = 0;
          setPositionMs(0);
        }
      }
    };
    const id = window.setInterval(tick, 90);
    return () => window.clearInterval(id);
  }, []);

  /* ---------------- derived view model ---------------- */
  const isDemo = mode === 'demo';
  const currentTrack = isDemo ? DEMO_MEDIA : liveMedia;
  const playerActive = Boolean(!isDemo && liveMedia?.isNetEase && playerCtl?.available);
  const isPlaying = isDemo
    ? demoPlaying
    : playerActive
      ? Boolean(playerCtl?.playing)
      : Boolean(liveMedia?.isPlaying);
  const timelineDuration = Math.max(
    1,
    analysis?.durationMs ||
      (isDemo
        ? DEMO_DURATION_MS
        : (playerActive && playerRef.current.durationMs) || currentTrack?.durationMs || 1),
  );
  const rawPosition = clamp(positionMs, 0, timelineDuration);
  const currentSection = analysis ? sectionAt(analysis.sections, rawPosition) : null;
  const nextSection = analysis ? nextSectionAt(analysis.sections, rawPosition) : null;

  const theme: SectionTheme = currentSection ? SECTION_META[currentSection.label] ?? IDLE_THEME : IDLE_THEME;
  const paletteAccent = analysis && !isDemo ? coverAccent : isDemo && analysis ? coverAccent : null;

  const coverSrc = analysis
    ? analysis.engine === 'demo'
      ? DEMO_COVER_DATA_URL
      : analysis.netease.song?.coverDataUrl || null
    : isDemo
      ? DEMO_COVER_DATA_URL
      : null;

  let sourceKind: 'netease' | 'other' | 'none' | 'demo' = 'none';
  let sourceLabel = '等待播放';
  if (isDemo) {
    sourceKind = 'demo';
    sourceLabel = '演示模式';
  } else if (liveMedia) {
    sourceKind = liveMedia.isNetEase ? 'netease' : 'other';
    sourceLabel = liveMedia.sourceLabel || '系统媒体';
  } else if (snapshot?.helperError) {
    sourceLabel = '媒体桥接异常';
  }

  livePlayingRef.current = isPlaying;

  visualRef.current = {
    palette: { primary: theme.primary, secondary: theme.secondary, accent: paletteAccent },
    style: settings?.light.style ?? 'led',
    intensity: settings?.light.intensity ?? 0.82,
    sensitivity: settings?.light.sensitivity ?? 0.68,
    segmentKey: `${isDemo ? 'demo' : liveMedia?.trackKey ?? 'none'}:${currentSection?.id ?? (analysis ? 'none' : currentTrack ? 'loading' : 'idle')}`,
    livePlaying: isPlaying,
    hasTrack: Boolean(currentTrack),
  };

  const stageStyle = useMemo(
    () =>
      ({
        '--seg-color': theme.primary,
        '--seg-color-2': theme.secondary,
        '--seg-accent': paletteAccent || theme.secondary,
        '--seg-tint': theme.tint,
      }) as CSSProperties,
    [theme.primary, theme.secondary, theme.tint, paletteAccent],
  );

  /* ---------------- cover accent extraction ---------------- */
  useEffect(() => {
    const src = coverSrc;
    if (!src) {
      setCoverAccent(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) setCoverAccent(extractCoverAccent(img));
    };
    img.onerror = () => {
      if (!cancelled) setCoverAccent(null);
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [coverSrc]);

  useEffect(() => {
    if (mode === 'demo' && currentSection) simRef.current?.setMood(currentSection.label);
  }, [mode, currentSection?.id, currentSection?.label]);

  /* ---------------- edge light renderer & resize ---------------- */
  useEffect(() => {
    const canvas = canvasRef.current;
    const shell = shellRef.current;
    const stage = stageRef.current;
    if (!canvas || !shell || !stage) return;
    const renderer = new EdgeLightRenderer(canvas, shell);
    lightRef.current = renderer;
    const observer = new ResizeObserver(() => renderer.resize());
    observer.observe(stage);
    observer.observe(shell);
    const onResize = () => renderer.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      observer.disconnect();
      renderer.destroy();
      if (lightRef.current === renderer) lightRef.current = null;
    };
  }, []);

  /* ---------------- main 60 fps visual loop ---------------- */
  useEffect(() => {
    let raf = 0;
    let lastEmitActive: boolean | null = null;
    let motionAt = -Infinity;
    let lastLightAt = -Infinity;
    const lastMotion = { beat: -1, energy: -1, halo: -1 };
    type MotionEls = {
      halo: HTMLElement | null;
      innerGlow: HTMLElement | null;
      shellGlow: HTMLElement | null;
      coverGlow: HTMLElement | null;
      coverFrame: HTMLElement | null;
      heroDot: HTMLElement | null;
      sourceDot: HTMLElement | null;
      bpmDot: HTMLElement | null;
    };
    let motionEls: MotionEls | null = null;
    const collectMotionEls = (stage: HTMLElement): MotionEls => ({
      halo: stage.querySelector('.outer-halo'),
      innerGlow: stage.querySelector('.shell-inner-glow'),
      shellGlow: stage.querySelector('.shell-glow'),
      coverGlow: stage.querySelector('.cover-glow'),
      coverFrame: stage.querySelector('.cover-frame'),
      heroDot: stage.querySelector('.hero-live-dot'),
      sourceDot: stage.querySelector('.rhythm-source i'),
      bpmDot: stage.querySelector('.bpm-beat-dot'),
    });

    const frame = (now: number) => {
      const demoNow = modeRef.current === 'demo';
      const vr = visualRef.current;
      const playingNow = demoNow ? demoPlayingRef.current : vr.livePlaying;
      let raw: RhythmFeatures = IDLE_FEATURES;
      // While paused/idle the audio analyser is not advanced: every visual and
      // DOM consumer is gated to zeros, so skipping the analysis avoids wasted work.
      if (playingNow) {
        if (demoNow) {
          if (simRef.current) raw = simRef.current.tick(now);
        } else if (engineRef.current) {
          raw = engineRef.current.tick(now);
        }
      }

      const active = playingNow && raw.active && !raw.silent && raw.source !== 'none';
      const gated: RhythmFeatures = active ? raw : IDLE_FEATURES;

      const stage = stageRef.current;
      if (stage) {
        // Apply beat/energy-driven accents directly to the handful of elements that
        // animate instead of rewriting CSS custom properties on `.stage` every frame
        // (which forced a full-subtree style recalculation at 60 fps).
        if (now - motionAt >= 30) {
          const sens = 0.62 + vr.sensitivity * 0.55;
          const beatVal = active ? clamp(raw.beat * sens) : 0;
          const energyVal = active ? clamp(raw.energy * sens) : 0;
          const haloVal = active ? clamp(0.28 + raw.energy * 0.22 + raw.beat * 0.36) * vr.intensity : 0;
          if (
            Math.abs(beatVal - lastMotion.beat) > 0.0005 ||
            Math.abs(energyVal - lastMotion.energy) > 0.0005 ||
            Math.abs(haloVal - lastMotion.halo) > 0.0005
          ) {
            motionAt = now;
            lastMotion.beat = beatVal;
            lastMotion.energy = energyVal;
            lastMotion.halo = haloVal;
            if (!motionEls || !motionEls.halo || !motionEls.halo.isConnected) motionEls = collectMotionEls(stage);
            if (motionEls.halo) {
              motionEls.halo.style.opacity = (0.13 + haloVal * 0.4).toFixed(3);
              motionEls.halo.style.transform = `scale(${(0.986 + haloVal * 0.016).toFixed(4)})`;
            }
            if (motionEls.innerGlow) motionEls.innerGlow.style.opacity = (0.1 + energyVal * 0.12 + beatVal * 0.16).toFixed(3);
            if (motionEls.shellGlow) motionEls.shellGlow.style.opacity = (0.5 + energyVal * 0.4).toFixed(3);
            if (motionEls.coverGlow) {
              motionEls.coverGlow.style.opacity = (0.22 + energyVal * 0.2 + beatVal * 0.26).toFixed(3);
              motionEls.coverGlow.style.transform = `scale(${(0.95 + beatVal * 0.045).toFixed(4)})`;
            }
            if (motionEls.coverFrame) motionEls.coverFrame.style.transform = `scale(${(1 + beatVal * 0.018).toFixed(4)})`;
            if (motionEls.heroDot) {
              motionEls.heroDot.style.opacity = (0.58 + beatVal * 0.42).toFixed(3);
              motionEls.heroDot.style.transform = `scale(${(1 + beatVal * 0.35).toFixed(4)})`;
            }
            if (motionEls.sourceDot) {
              const op = demoNow ? 0.5 + beatVal * 0.5 : 0.55 + beatVal * 0.45;
              motionEls.sourceDot.style.opacity = op.toFixed(3);
            }
            if (motionEls.bpmDot) {
              motionEls.bpmDot.style.opacity = (0.25 + beatVal * 0.75).toFixed(3);
              motionEls.bpmDot.style.transform = `scale(${(0.8 + beatVal * 0.55).toFixed(4)})`;
            }
          }
        }
      }

      const lightMode: 'idle' | 'playing' | 'paused' = demoNow
        ? demoPlayingRef.current
          ? 'playing'
          : 'paused'
        : vr.hasTrack
          ? vr.livePlaying
            ? 'playing'
            : 'paused'
          : 'idle';

      // Cap canvas painting at ~60 fps even on 120/165 Hz displays; the soft glow
      // does not need more frames than the eye can follow and this bounds GPU cost.
      if (now - lastLightAt >= 15.5) {
        lastLightAt = now;
        lightRef.current?.render(now, {
          mode: lightMode,
          style: vr.style,
          intensity: vr.intensity,
          sensitivity: vr.sensitivity,
          features: gated,
          segmentKey: vr.segmentKey,
          palette: vr.palette,
        });
      }
      // Paused/idle frames are static: emit once on entering the idle state so panels
      // settle to zero, then stay silent until playback resumes.
      if (active || lastEmitActive !== active) {
        emitFrame(gated, now);
      }
      lastEmitActive = active;
      raf = window.requestAnimationFrame(frame);
    };
    raf = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  /* ---------------- motion elements ---------------- */
  /* ---------------- handlers ---------------- */
  const handleRetryAnalysis = useCallback(() => {
    void reanalyzeLive(true);
  }, []);
  const handleOpenMatch = useCallback(() => {
    if (modeRef.current === 'live' && snapshotRef.current?.media) setMatchOpen(true);
  }, []);
  const handleEnableAudio = useCallback(() => {
    void startLoopback();
  }, []);
  const handleMinimize = useCallback(() => void window.soundlens.windowMinimize(), []);
  const handleToggleMaximize = useCallback(() => {
    void window.soundlens.windowToggleMaximize().then((value) => setMaximized(Boolean(value)));
  }, []);
  const handleClose = useCallback(() => void window.soundlens.windowClose(), []);
  const handleTestAI = useCallback((draft: { baseUrl?: string; model?: string; apiKey?: string }): Promise<AITestResult> => {
    return window.soundlens.testAI(draft);
  }, []);
  const handleSearch = useCallback((query: string) => window.soundlens.searchNetease(query), []);

  return (
    <div className={`stage${isPlaying ? '' : ' is-paused'}`} ref={stageRef} style={stageStyle}>
      <div className="outer-halo" aria-hidden="true" />
      <div className="shell" ref={shellRef}>
        <div className="shell-grain" aria-hidden="true" />
        <div className="shell-glow" aria-hidden="true" />
        <div className="shell-inner-glow" aria-hidden="true" />

        <TitleBar
          mode={mode}
          onModeChange={switchMode}
          sourceKind={sourceKind}
          sourceLabel={sourceLabel}
          maximized={maximized}
          onMinimize={handleMinimize}
          onToggleMaximize={handleToggleMaximize}
          onClose={handleClose}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <div className="content">
          {!booted ? (
            <div className="boot-stage">
              <span className="boot-pulse" aria-hidden="true" />
              <p>正在连接 Windows 媒体会话…</p>
            </div>
          ) : mode === 'live' && !liveMedia ? (
            <EmptyState
              helperError={snapshot?.helperError ?? null}
              audioRunning={audioState.status === 'running'}
              refreshing={refreshing}
              onEnterDemo={() => switchMode('demo')}
              onRefresh={() => void handleRefreshMedia()}
            />
          ) : currentTrack ? (
            <main className="workspace">
              <NowPlaying
                media={currentTrack}
                coverSrc={coverSrc}
                theme={theme}
                isDemo={isDemo}
                isPlaying={isPlaying}
                demoPlaying={demoPlaying}
                positionMs={rawPosition}
                durationMs={timelineDuration}
                hasNextDemo={Boolean(nextSection)}
                playerEnabled={playerActive}
                playerBusy={playerBusy}
                onToggleDemo={toggleDemoPlayback}
                onReplayDemo={() => seekDemo(0, true)}
                onNextDemoSection={nextDemoSection}
                onToggleLive={() => void controlLive('toggle')}
                onSeekLive={(target) => void controlLive('seek', target)}
              />

              <SegmentStage
                analysis={analysis}
                section={currentSection}
                nextSection={nextSection}
                positionMs={rawPosition}
                durationMs={timelineDuration}
                loading={analysisLoading}
                error={analysisError}
                isDemo={isDemo}
                trackTitle={currentTrack.title}
                onRetry={handleRetryAnalysis}
                onSeek={isDemo ? (targetMs) => seekDemo(targetMs) : undefined}
              />

              <div className="side-col">
                <InsightPanel
                  analysis={analysis}
                  loading={analysisLoading}
                  error={analysisError}
                  isDemo={isDemo}
                  onRetry={handleRetryAnalysis}
                  onOpenMatch={handleOpenMatch}
                />
                <div className="side-divider" aria-hidden="true" />
                <RhythmPanel
                  mode={mode}
                  isPlaying={isPlaying}
                  audioState={audioState.status}
                  audioMessage={audioState.message}
                  onEnableAudio={handleEnableAudio}
                />
              </div>
            </main>
          ) : null}
        </div>

        {settingsOpen && settings && (
          <SettingsModal
            settings={settings}
            onClose={() => setSettingsOpen(false)}
            onSave={handleSaveSettings}
            onTestAI={handleTestAI}
          />
        )}

        {matchOpen && mode === 'live' && liveMedia && (
          <MatchModal
            track={liveMedia}
            currentSong={analysis?.netease.song ?? null}
            binding={analysis?.netease.binding ?? 'auto'}
            onClose={() => setMatchOpen(false)}
            onSearch={handleSearch}
            onBind={handleBind}
          />
        )}

        {toast && (
          <div className={`toast ${toast.tone}`} role="status" key={toast.id}>
            {toast.tone === 'warn' ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
            <span>{toast.text}</span>
          </div>
        )}
      </div>

      <canvas className="edge-canvas" ref={canvasRef} aria-hidden="true" />
    </div>
  );
}
