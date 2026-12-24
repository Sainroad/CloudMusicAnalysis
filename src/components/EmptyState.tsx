import { ArrowRight, Disc3, RefreshCw } from 'lucide-react';

interface EmptyStateProps {
  helperError: string | null;
  audioRunning: boolean;
  refreshing: boolean;
  onEnterDemo: () => void;
  onRefresh: () => void;
}

const WAVE_BARS = [12, 22, 16, 30, 20, 38, 26, 44, 18, 32, 24, 40, 28, 18, 36, 22, 46, 30, 20, 34, 24, 42, 26, 16, 32, 20, 38, 24, 14, 28, 18, 10];

export function EmptyState({ helperError, audioRunning, refreshing, onEnterDemo, onRefresh }: EmptyStateProps) {
  return (
    <section className="empty-state">
      <div className="empty-visual" aria-hidden="true">
        <div className="empty-orbit orbit-a" />
        <div className="empty-orbit orbit-b" />
        <div className="empty-orbit orbit-c" />
        <div className="empty-core">
          <Disc3 size={54} strokeWidth={1.1} />
          <span>STANDBY</span>
        </div>
        <div className="empty-wave">
          {WAVE_BARS.map((height, index) => (
            <span key={index} style={{ height: `${height}px`, animationDelay: `${(index % 9) * -0.18}s` }} />
          ))}
        </div>
      </div>

      <div className="empty-copy">
        <p className="eyebrow">
          <span className="eyebrow-line" />
          NO SIGNAL · 等待播放
        </p>
        <h1 className="empty-title">
          等待
          <br />
          音乐<em>响起</em>
        </h1>
        <p className="empty-desc">
          打开网易云音乐播放任意歌曲，声段会读取系统媒体会话、匹配网易云歌词并解析当前段落；系统声纹回环同时驱动窗口四边的律动光效。
        </p>
        <div className="empty-actions">
          <button type="button" className="btn btn-primary" onClick={onEnterDemo}>
            进入演示模式
            <ArrowRight size={15} />
          </button>
          <button type="button" className="btn btn-ghost" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
            {refreshing ? '检测中…' : '重新检测'}
          </button>
        </div>
        <div className="empty-checks">
          <span className={`check-item ${helperError ? 'is-warn' : 'is-ok'}`}>
            <i />
            {helperError ? '系统媒体桥接异常' : 'Windows 媒体会话已就绪'}
          </span>
          <span className="check-sep">/</span>
          <span className={`check-item ${audioRunning ? 'is-ok' : 'is-muted'}`}>
            <i />
            {audioRunning ? '系统声纹回环已开启' : '系统声纹将在播放时驱动光效'}
          </span>
        </div>
        {helperError && <p className="empty-error">{helperError}</p>}
      </div>
    </section>
  );
}
