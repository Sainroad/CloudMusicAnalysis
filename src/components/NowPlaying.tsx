import { Disc3, Pause, Play, RotateCcw, SkipForward, Waves } from 'lucide-react';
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
  onToggleDemo: () => void;
  onReplayDemo: () => void;
  onNextDemoSection: () => void;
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
  onToggleDemo,
  onReplayDemo,
  onNextDemoSection,
}: NowPlayingProps) {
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
          <span className="now-time">{formatTime(positionMs)}</span>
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
          <div
            className="live-sync-row"
            title={media.via === 'window' ? '未检测到系统 SMTC 会话，已通过网易云窗口标题与音频回环识别；拖动播放进度后可能需要重新匹配' : undefined}
          >
            <Waves size={14} />
            <span>
              {media.isNetEase
                ? media.via === 'window'
                  ? '网易云桌面端 · 窗口标题识别'
                  : '网易云桌面端 · SMTC 实时会话'
                : `${media.sourceLabel} · 回退媒体会话`}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
}
