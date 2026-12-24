import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import {
  clamp,
  formatConfidence,
  formatSpan,
  formatTime,
  lyricIndexAt,
  sectionDisplayName,
} from '../lib/format';
import { SECTION_META } from '../lib/sectionMeta';
import type { AnalysisResult, LyricLine, Section } from '../types';

interface SegmentStageProps {
  analysis: AnalysisResult | null;
  section: Section | null;
  nextSection: Section | null;
  positionMs: number;
  durationMs: number;
  loading: boolean;
  error: string | null;
  isDemo: boolean;
  trackTitle: string;
  onRetry: () => void;
  onSeek?: (targetMs: number) => void;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${pad2(m)}:${pad2(s)}`;
}

function Timeline({
  analysis,
  currentSection,
  positionMs,
  durationMs,
  onSeek,
}: {
  analysis: AnalysisResult;
  currentSection: Section | null;
  positionMs: number;
  durationMs: number;
  onSeek?: (targetMs: number) => void;
}) {
  const total = Math.max(1, durationMs);
  const interactive = Boolean(onSeek);
  const trackRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const pendingRef = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const displayMs = scrubMs ?? positionMs;
  const progress = clamp(displayMs / total) * 100;
  const sections = analysis.sections;

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const msFromPointer = (event: PointerEvent<HTMLDivElement>): number | null => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    const ratio = clamp((event.clientX - rect.left) / rect.width);
    return Math.round(ratio * total);
  };

  const commitSeek = (targetMs: number) => {
    if (!onSeek) return;
    pendingRef.current = targetMs;
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending !== null) onSeek(pending);
    });
  };

  const flushSeek = (targetMs: number) => {
    if (!onSeek) return;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingRef.current = null;
    onSeek(targetMs);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!onSeek || event.button !== 0) return;
    const target = msFromPointer(event);
    if (target === null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    setScrubMs(target);
    commitSeek(target);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const target = msFromPointer(event);
    if (target === null) return;
    setScrubMs(target);
    commitSeek(target);
  };

  const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const target = msFromPointer(event);
    if (target !== null) {
      setScrubMs(target);
      flushSeek(target);
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
    setScrubMs(null);
  };

  const cancelDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
    setScrubMs(null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onSeek) return;
    const step = event.shiftKey ? 10000 : 5000;
    let target: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') target = displayMs - step;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') target = displayMs + step;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = total;
    if (target === null) return;
    event.preventDefault();
    flushSeek(clamp(target, 0, total));
  };

  return (
    <div className="timeline" aria-label="全曲段落时间轴">
      <div className="timeline-head">
        <span className="timeline-caption">全曲结构</span>
        <span className="timeline-count">
          {sections.length} 个段落 · {formatTime(displayMs)} / {formatTime(durationMs)}
        </span>
      </div>
      <div
        ref={trackRef}
        className={`timeline-track${interactive ? ' is-interactive' : ''}${dragging ? ' is-scrubbing' : ''}`}
        role={interactive ? 'slider' : 'list'}
        tabIndex={interactive ? 0 : undefined}
        aria-orientation={interactive ? 'horizontal' : undefined}
        aria-valuemin={interactive ? 0 : undefined}
        aria-valuemax={interactive ? durationMs : undefined}
        aria-valuenow={interactive ? Math.round(displayMs) : undefined}
        aria-valuetext={interactive ? formatTime(displayMs) : undefined}
        aria-label={interactive ? '全曲进度，可点击拖动或使用方向键跳转' : undefined}
        title={interactive ? '点击或拖动时间轴跳转播放位置' : undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={cancelDrag}
        onKeyDown={handleKeyDown}
      >
        {sections.map((s) => {
          const meta = SECTION_META[s.label] ?? SECTION_META.verse;
          const widthPct = ((s.endMs - s.startMs) / total) * 100;
          const isCurrent = currentSection?.id === s.id;
          const isPast = s.endMs <= displayMs;
          const shortName = s.label === 'verse' || s.label === 'chorus' || s.label === 'prechorus' ? `${meta.zh}${s.occurrence}` : meta.zh;
          return (
            <div
              key={s.id}
              role="listitem"
              tabIndex={0}
              className={`tl-block ${isCurrent ? 'is-current' : ''} ${isPast ? 'is-past' : ''} ${s.label === 'unknown' ? 'is-unknown' : ''}`}
              style={{ flexGrow: Math.max(1, s.endMs - s.startMs), ['--block-a' as string]: meta.primary, ['--block-b' as string]: meta.secondary }}
              aria-label={`${sectionDisplayName(s)}，${formatSpan(s.startMs, s.endMs)}，置信度 ${formatConfidence(s.confidence)}`}
            >
              <span className="tl-fill" />
              {widthPct > 8.5 && <span className="tl-name">{shortName}</span>}
              <span className="tl-tip" role="tooltip">
                <strong>
                  {sectionDisplayName(s)} <em>{meta.en}</em>
                </strong>
                <span className="tl-tip-time">
                  {formatSpan(s.startMs, s.endMs)} · {Math.round((s.endMs - s.startMs) / 1000)} 秒
                </span>
                <span className="tl-tip-reason">{s.reason}</span>
              </span>
            </div>
          );
        })}
        <div className="tl-playhead" style={{ left: `${progress}%` }} aria-hidden="true">
          <i />
        </div>
        {interactive && scrubMs !== null && (
          <span className="tl-scrub-tip" style={{ left: `${clamp(progress, 6, 94)}%` }} aria-hidden="true">
            {formatTime(scrubMs)}
          </span>
        )}
      </div>
      <div className="timeline-ticks" aria-hidden="true">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <span key={t}>{formatTime(total * t)}</span>
        ))}
      </div>
    </div>
  );
}

function StageSkeleton({ trackTitle }: { trackTitle: string }) {
  return (
    <div className="stage-skeleton" aria-live="polite">
      <p className="eyebrow">
        <span className="eyebrow-line" />
        ANALYZING TRACK
      </p>
      <div className="skeleton-line skeleton-title" />
      <div className="skeleton-line skeleton-sub" />
      <p className="skeleton-copy">正在匹配网易云歌词并解析《{trackTitle || '当前歌曲'}》的段落结构…</p>
      <div className="skeleton-bar" />
      <div className="skeleton-timeline">
        {[18, 26, 12, 20, 8, 16].map((w, i) => (
          <span key={i} style={{ flexGrow: w }} />
        ))}
      </div>
    </div>
  );
}

function instrumentalHint(label: Section['label']): string {
  if (label === 'intro') return '前奏 · 器乐铺陈，等待人声进入';
  if (label === 'interlude') return '间奏 · 器乐段落';
  if (label === 'outro') return '尾奏 · 渐弱收束';
  if (label === 'unknown') return '正在聆听声纹，等待段落边界…';
  return '♪ 器乐段落';
}

export function SegmentStage({
  analysis,
  section,
  nextSection,
  positionMs,
  durationMs,
  loading,
  error,
  isDemo,
  trackTitle,
  onRetry,
  onSeek,
}: SegmentStageProps) {
  if (!analysis) {
    if (error) {
      return (
        <section className="stage-col stage-fallback">
          <div className="fallback-icon">
            <TriangleAlert size={26} />
          </div>
          <h2>这段旋律还没解析出来</h2>
          <p>{error}</p>
          <button type="button" className="btn btn-primary" onClick={onRetry}>
            <RefreshCw size={14} />
            重新解析
          </button>
        </section>
      );
    }
    return (
      <section className="stage-col">
        <StageSkeleton trackTitle={trackTitle} />
      </section>
    );
  }

  const total = analysis.sections.length;
  const safeDuration = Math.max(1, durationMs);
  const pos = clamp(positionMs, 0, safeDuration);
  const meta = section ? SECTION_META[section.label] ?? SECTION_META.verse : SECTION_META.unknown;
  const nextMeta = nextSection ? SECTION_META[nextSection.label] ?? SECTION_META.verse : null;
  const sectionIndex = section ? (section.index ?? analysis.sections.findIndex((s) => s.id === section.id)) : 0;
  const sectionProgress = section ? clamp((pos - section.startMs) / Math.max(1, section.endMs - section.startMs)) : 0;
  const countdown = nextSection ? nextSection.startMs - pos : 0;

  const lyrics: LyricLine[] = analysis.lyrics;
  const lyricIndex = lyricIndexAt(lyrics, pos);
  const candidate = lyricIndex >= 0 ? lyrics[lyricIndex] : null;
  const lineInsideSection = Boolean(
    candidate && section && candidate.timeMs >= section.startMs && candidate.timeMs < section.endMs,
  );
  const currentLyric = lineInsideSection ? candidate : null;
  const nextLyric = lyricIndex >= 0 ? lyrics[lyricIndex + 1] ?? null : lyrics[0] ?? null;

  return (
    <section className="stage-col">
      <div className="segment-hero" key={section?.id ?? analysis.trackKey}>
        <div className="hero-backdrop" aria-hidden="true">
          {meta.en}
        </div>

        <div className="hero-top">
          <span className="eyebrow">
            <span className="hero-live-dot" />
            {isDemo ? 'DEMO SEGMENT' : 'NOW IN SEGMENT'} · 当前段落
          </span>
          <span className="hero-top-right">
            {loading && <span className="stage-refreshing">重新解析中…</span>}
            <span className="hero-count">
              SECTION {pad2(sectionIndex + 1)} <i>/</i> {pad2(total)}
            </span>
          </span>
        </div>

        <div className="hero-title-row">
          <h1 className="hero-zh">{meta.zh}</h1>
          <div className="hero-side">
            <span className="hero-en">{meta.en}</span>
            <div className="hero-side-row">
              {section && section.occurrence > 1 && <span className="hero-occ">NO. {pad2(section.occurrence)}</span>}
              <span className="hero-conf">置信 {section ? formatConfidence(section.confidence) : '—'}</span>
            </div>
          </div>
        </div>

        <p className="hero-reason">{section?.reason ?? analysis.summary}</p>

        <div className="hero-progress">
          <div className="hero-progress-track">
            <div className="hero-progress-fill" style={{ width: `${sectionProgress * 100}%` }} />
          </div>
          <div className="hero-progress-meta">
            <span>
              段落内 {formatTime(pos - (section?.startMs ?? 0))} / {formatTime((section?.endMs ?? safeDuration) - (section?.startMs ?? 0))}
            </span>
            <span className="hero-progress-pct">{Math.round(sectionProgress * 100)}%</span>
          </div>
        </div>
      </div>

      <div className="next-strip">
        <span className="next-label">下一段</span>
        {nextSection && nextMeta ? (
          <>
            <span className="next-dot" style={{ background: nextMeta.primary }} />
            <span className="next-name">{sectionDisplayName(nextSection)}</span>
            <span className="next-en">{nextMeta.en}</span>
            <span className="next-in">
              {countdown > 1000 ? `约 ${formatCountdown(countdown)} 后进入` : '即将进入'}
            </span>
          </>
        ) : (
          <>
            <span className="next-dot next-dot-end" />
            <span className="next-name">全曲结束</span>
            <span className="next-en">END OF TRACK</span>
            <span className="next-in">保持聆听</span>
          </>
        )}
      </div>

      <Timeline analysis={analysis} currentSection={section} positionMs={pos} durationMs={safeDuration} onSeek={onSeek} />

      <div className={`lyric-panel ${currentLyric ? 'has-line' : 'is-instrumental'}`}>
        <div className="lyric-label">
          <span>{currentLyric ? '正在唱' : '此刻'}</span>
          {currentLyric?.tr && <em>LYRICS</em>}
        </div>
        <div className="lyric-content">
          {currentLyric ? (
            <p className="lyric-current" key={`${lyricIndex}-${currentLyric.timeMs}`}>
              {currentLyric.text}
            </p>
          ) : (
            <p className="lyric-instrumental">
              <span className="lyric-wave" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
              {analysis.hasLyrics ? instrumentalHint(section?.label ?? 'verse') : '纯音乐 / 暂无歌词，当前结构按曲长低置信度粗分'}
            </p>
          )}
          {currentLyric?.tr && <p className="lyric-translation">{currentLyric.tr}</p>}
          {nextLyric && !(currentLyric && nextLyric.timeMs === currentLyric.timeMs) && (
            <p className="lyric-next">
              <span>下一句</span>
              {nextLyric.text}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
