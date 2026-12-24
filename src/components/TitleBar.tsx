import {
  Copy,
  FlaskConical,
  Minus,
  MonitorSpeaker,
  Music2,
  Radio,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';

interface TitleBarProps {
  mode: 'live' | 'demo';
  onModeChange: (mode: 'live' | 'demo') => void;
  sourceKind: 'netease' | 'other' | 'none' | 'demo';
  sourceLabel: string;
  maximized: boolean;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onOpenSettings: () => void;
}

export function TitleBar({
  mode,
  onModeChange,
  sourceKind,
  sourceLabel,
  maximized,
  onMinimize,
  onToggleMaximize,
  onClose,
  onOpenSettings,
}: TitleBarProps) {
  const SourceIcon = sourceKind === 'demo' ? FlaskConical : sourceKind === 'netease' ? Music2 : sourceKind === 'other' ? MonitorSpeaker : Radio;

  return (
    <header className="titlebar">
      <div className="brand" aria-label="声段 SoundLens">
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 28 28" width="26" height="26" fill="none">
            <circle cx="14" cy="14" r="12" stroke="currentColor" strokeOpacity="0.28" />
            <path d="M8.5 14v.2M11.2 10.6v6.8M14 7.8v12.4M16.8 10.2v7.6M19.5 12.6v2.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
        </span>
        <span className="brand-name">声段</span>
        <span className="brand-divider" aria-hidden="true">/</span>
        <span className="brand-sub">SOUNDLENS</span>
      </div>

      <div className="mode-switch no-drag" role="tablist" aria-label="工作模式">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'live'}
          className={`mode-btn ${mode === 'live' ? 'is-active' : ''}`}
          onClick={() => onModeChange('live')}
        >
          <Radio size={12} strokeWidth={2.4} />
          实时识别
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'demo'}
          className={`mode-btn ${mode === 'demo' ? 'is-active' : ''}`}
          onClick={() => onModeChange('demo')}
        >
          <Sparkles size={12} strokeWidth={2.2} />
          演示模式
        </button>
      </div>

      <div className="titlebar-right no-drag">
        <div className={`source-chip source-${sourceKind}`} title="当前播放源">
          <SourceIcon size={13} strokeWidth={2.1} />
          <span>{sourceLabel}</span>
        </div>
        <button type="button" className="icon-btn" aria-label="设置" title="设置" onClick={onOpenSettings}>
          <SlidersHorizontal size={16} />
        </button>
        <div className="win-controls">
          <button type="button" className="win-btn" aria-label="最小化" title="最小化" onClick={onMinimize}>
            <Minus size={15} />
          </button>
          <button
            type="button"
            className="win-btn"
            aria-label={maximized ? '还原窗口' : '最大化'}
            title={maximized ? '还原窗口' : '最大化'}
            onClick={onToggleMaximize}
          >
            {maximized ? <Copy size={12} /> : <Square size={12} />}
          </button>
          <button type="button" className="win-btn win-close" aria-label="关闭" title="关闭" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
      </div>
    </header>
  );
}
