import { useRef, useState, type CSSProperties } from 'react';
import { Disc3, Loader2, Pause, Play, RotateCcw, SkipForward, Waves } from 'lucide-react';
import { formatTime } from '../lib/format';
import type { SectionTheme } from '../lib/sectionMeta';
import type { MediaInfo } from '../types';

interface NowPlayingProps {
  media: MediaInfo;
  coverSrc: string | null;
  theme: SectionTheme;
  isDemo: boolean;
  isPlaying: boolean;
  demoPlaying: boolean;
  positionMs: number;
  durationMs: number;
  hasNextDemo: boolean;
  playerEnabled: boolean;
  playerBusy: boolean;
  onToggleDemo: () => void;
  onReplayDemo: () => void;
  onNextDemoSection: () => void;
  onToggleLive: () => void;
  onSeekLive: (targetMs: number) => void;
}

export function NowPlaying({
  media,
  coverSrc,
  theme,
  isDemo,
  isPlaying,
  demoPlaying,
  positionMs,
  durationMs,
  hasNextDemo,
  playerEnabled,
  playerBusy,
  onToggleDemo,
  onReplayDemo,
  onNextDemoSection,
  onToggleLive,
  onSeekLive,
}: NowPlayingProps) {
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const scrubRef = useRef<number | null>(null);
  const liveTotal = Math.max(1, durationMs);
  const livePosition = Math.min(liveTotal, Math.max(0, scrubMs ?? positionMs));
  const seekPercent = Math.min(100, Math.max(0, (livePosition / liveTotal) * 100));

  const setScrub = (value: number | null) => {
    scrubRef.current = value;
    setScrubMs(value);
  };

  const commitScrub = () => {
    const value = scrubRef.current;
    scrubRef.current = null;
    setScrubMs(null);
    if (value !== null) onSeekLive(value);
  };

  return (
    <aside className="now-col">
      <div className="cover-wrap">
        <div className="cover-glow" aria-hidden="true" />
        <div className={`cover-disc ${isPlaying ? '' : 'is-paused'}`} aria-hidden="true">
          <div className="cover-disc-label" />
        </div>
        <div className="cover-frame">
          {coverSrc ? (
            <img src={coverSrc} alt={`${media.title} 专辑封面`} draggable={false} />
          ) : (
            <div className="generic-cover" style={{ background: `radial-gradient(120% 120% at 20% 10%, ${theme.primary}55, transparent 55%), linear-gradient(150deg, #1a202b, #0c1017)` }}>
              <Disc3 size={48} strokeWidth={1.1} />
              <span>{theme.en}</span>
            </div>
          )}
          <div className="cover-sheen" aria-hidden="true" />
        </div>
      </div>

      <div className="track-meta">
        <p className="eyebrow track-eyebrow">
          {isDemo ? 'DEMO TRACK · 演示音轨' : media.isNetEase ? 'NETEASE CLOUD MUSIC' : `SOURCE · ${media.sourceLabel}`}
        </p>
        <h2 className="track-title">{media.title}</h2>
        <p className="track-artist">{media.artist || '未知歌手'}</p>
        <p className="track-album">{media.album || '未知专辑'}</p>
      </div>

      <div className="now-footer">
        <div className="now-time-row">
          <span className="now-time">{formatTime(isDemo ? positionMs : livePosition)}</span>
          <span className="now-time-total">/ {formatTime(durationMs)}</span>
          <span className={`now-state ${isPlaying ? 'is-playing' : ''}`}>
            <i />
            {isPlaying ? (isDemo ? '演示播放中' : '正在播放') : '已暂停'}
          </span>
        </div>

        {isDemo ? (
          <div className="demo-controls" role="group" aria-label="演示播放控制">
            <button type="button" className="transport-btn transport-main" aria-label={demoPlaying ? '暂停演示' : '继续演示'} title={demoPlaying ? '暂停' : '继续'} onClick={onToggleDemo}>
              {demoPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
            </button>
            <button type="button" className="transport-btn" aria-label="重新播放演示" title="重播" onClick={onReplayDemo}>
              <RotateCcw size={14} />
            </button>
            <button type="button" className="transport-btn" aria-label="跳到下一段" title="跳到下一段" onClick={onNextDemoSection} disabled={!hasNextDemo}>
              <SkipForward size={14} />
            </button>
            <span className="demo-controls-caption">演示控制</span>
          </div>
        ) : (
          <>
            {media.isNetEase ? (
              <div className="live-transport" role="group" aria-label="网易云播放控制">
                <button
                  type="button"
                  className="transport-btn transport-main"
                  aria-label={isPlaying ? '暂停音乐' : '播放音乐'}
                  title={
                    isPlaying
                      ? '暂停网易云播放'
                      : playerEnabled
                        ? '继续播放网易云'
                        : '首次控制会重启网易云并自动启用进度控制'
                  }
                  onClick={onToggleLive}
                  disabled={playerBusy}
                >
                  {playerBusy ? (
                    <Loader2 size={15} className="spin" />
                  ) : isPlaying ? (
                    <Pause size={15} fill="currentColor" />
                  ) : (
                    <Play size={15} fill="currentColor" />
                  )}
                </button>
                <input
                  type="range"
                  className="live-seek"
                  min={0}
                  max={Math.round(liveTotal)}
                  step={500}
                  value={Math.round(livePosition)}
                  style={{ '--seek-pct': `${seekPercent}%` } as CSSProperties}
                  onPointerDown={() => setScrub(scrubRef.current ?? livePosition)}
                  onChange={(event) => setScrub(Number(event.target.value))}
                  onPointerUp={commitScrub}
                  onMouseUp={commitScrub}
                  onTouchEnd={commitScrub}
                  onKeyUp={(event) => {
                    if (/^(Arrow|Page|Home|End)/.test(event.key)) commitScrub();
                  }}
                  onBlur={() => {
                    if (scrubRef.current !== null) commitScrub();
                  }}
                  aria-label="音乐播放进度"
                  aria-valuetext={`${formatTime(livePosition)} / ${formatTime(liveTotal)}`}
                  title={
                    playerEnabled
                      ? '拖动控制网易云播放进度'
                      : '首次拖动会重启网易云并自动启用进度控制'
                  }
                  disabled={playerBusy}
                />
                {playerBusy ? <Loader2 size={13} className="spin live-seek-spin" /> : null}
              </div>
            ) : null}
            <div
              className="live-sync-row"
              title={media.via === 'window' ? '未检测到系统 SMTC 会话，已通过网易云窗口标题、播放队列与本地播放日志同步进度' : undefined}
            >
              <Waves size={14} />
              <span>
                {media.isNetEase
                  ? media.via === 'window'
                    ? '网易云桌面端 · 窗口标题识别'
                    : '网易云桌面端 · SMTC 实时会话'
                  : `${media.sourceLabel} · 回退媒体会话`}
              </span>
              {media.isNetEase ? (
                <span className={`live-control-tag ${playerEnabled ? 'is-ready' : ''}`}>
                  {playerBusy ? '启用中…' : playerEnabled ? '进度可控' : '拖动启用控制'}
                </span>
              ) : null}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
