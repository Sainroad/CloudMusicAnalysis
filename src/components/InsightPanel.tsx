import { memo } from 'react';
import {
  AudioLines,
  Check,
  Cpu,
  FlaskConical,
  RefreshCw,
  Search,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { formatConfidence } from '../lib/format';
import type { AnalysisResult } from '../types';

interface InsightPanelProps {
  analysis: AnalysisResult | null;
  loading: boolean;
  error: string | null;
  isDemo: boolean;
  onRetry: () => void;
  onOpenMatch: () => void;
}

const MATCH_METHOD_LABEL: Record<string, string> = {
  search: '网易云搜索自动匹配',
  'web-index': '全网索引补全后校验',
  'local-queue': '网易云播放列表匹配',
  manual: '手动绑定曲目',
  auto: '自动匹配',
  demo: '演示数据',
};

function engineIcon(engine: string) {
  if (engine === 'llm') return <Sparkles size={13} />;
  if (engine === 'demo') return <FlaskConical size={13} />;
  if (engine === 'audio') return <AudioLines size={13} />;
  return <Cpu size={13} />;
}

function ConfidenceRing({ value }: { value: number }) {
  const radius = 21;
  const circumference = 2 * Math.PI * radius;
  const pct = Math.max(0, Math.min(1, value));
  return (
    <div className="confidence-ring" aria-label={`综合置信度 ${formatConfidence(value)}`}>
      <svg viewBox="0 0 52 52" width="52" height="52" aria-hidden="true">
        <circle cx="26" cy="26" r={radius} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="3.2" />
        <circle
          cx="26"
          cy="26"
          r={radius}
          fill="none"
          stroke="var(--seg-color)"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeDasharray={`${circumference * pct} ${circumference}`}
          transform="rotate(-90 26 26)"
        />
      </svg>
      <span className="confidence-num">{Math.round(pct * 100)}</span>
      <span className="confidence-unit">%</span>
    </div>
  );
}

function InsightPanelBase({ analysis, loading, error, isDemo, onRetry, onOpenMatch }: InsightPanelProps) {
  if (!analysis) {
    return (
      <section className="insight-section">
        <div className="section-head">
          <h3>识别洞察</h3>
          <span className="section-tag">AI ANALYSIS</span>
        </div>
        {error ? (
          <div className="insight-empty">
            <TriangleAlert size={18} />
            <p>{error}</p>
          </div>
        ) : (
          <div className="insight-loading" aria-live="polite">
            <div className="skeleton-line skeleton-insight" />
            <div className="skeleton-line skeleton-insight short" />
            <div className="skeleton-line skeleton-insight" />
            <p>正在读取网易云歌词并构建段落时间轴…</p>
          </div>
        )}
      </section>
    );
  }

  const { netease } = analysis;
  const song = netease.song;
  const isMatched = netease.matched && Boolean(song);
  const engineText = analysis.engineLabel ?? (analysis.engine === 'llm' ? 'AI 大模型' : '本地智能引擎');
  const warnings = analysis.warnings.filter(Boolean);

  return (
    <section className="insight-section">
      <div className="section-head">
        <h3>识别洞察</h3>
        {loading ? <span className="section-tag is-busy">解析中…</span> : <span className="section-tag">AI ANALYSIS</span>}
      </div>

      <div className="insight-top">
        <div className="engine-block">
          <span className="mini-label">识别引擎</span>
          <span className={`engine-badge engine-${analysis.engine}`}>
            {engineIcon(analysis.engine)}
            {engineText}
          </span>
          <span className="mini-label engine-sub">{analysis.sections.length} 个段落 · 已对齐播放时间轴</span>
        </div>
        <div className="confidence-block">
          <ConfidenceRing value={analysis.overallConfidence} />
          <span className="mini-label">综合置信度</span>
        </div>
      </div>

      <p className="insight-summary">{analysis.summary}</p>

      {isDemo ? (
        <div className="match-row match-demo">
          <div className="match-icon">
            <FlaskConical size={15} />
          </div>
          <div className="match-text">
            <span className="mini-label">演示曲目</span>
            <strong>内置样例 · 不请求网易云</strong>
            <span className="match-sub">切换到「实时识别」后将自动匹配网易云歌词</span>
          </div>
        </div>
      ) : isMatched && song ? (
        <div className="match-row">
          <div className="match-icon">
            <Check size={15} />
          </div>
          <div className="match-text">
            <span className="mini-label">网易云匹配</span>
            <strong title={`${song.title} · ${song.artist}`}>
              {song.title} <i>·</i> {song.artist}
            </strong>
            <span className="match-sub">
              {MATCH_METHOD_LABEL[netease.matchedBy] || '自动匹配'} · 相似度 {formatConfidence(netease.score)}
            </span>
          </div>
          <button type="button" className="text-btn" onClick={onOpenMatch} title="更换网易云匹配">
            更换
          </button>
        </div>
      ) : (
        <div className="match-row match-missing">
          <div className="match-icon">
            <TriangleAlert size={15} />
          </div>
          <div className="match-text">
            <span className="mini-label">网易云匹配</span>
            <strong>{netease.status === 'error' ? '歌词服务暂不可用' : '未匹配到可靠歌词'}</strong>
            <span className="match-sub">
              {netease.status === 'error' ? '已回退按曲长低置信度粗分' : '可手动搜索歌名，或粘贴网易云链接 / ID'}
            </span>
          </div>
          <button type="button" className="text-btn" onClick={onOpenMatch}>
            匹配
          </button>
        </div>
      )}

      {warnings.length > 0 && (
        <ul className="warn-list">
          {warnings.slice(0, 2).map((warning, index) => (
            <li key={`${index}-${warning.slice(0, 12)}`} title={warning}>
              <TriangleAlert size={12} />
              <span>{warning}</span>
            </li>
          ))}
        </ul>
      )}

      {!isDemo && (
        <div className="insight-actions">
          <button type="button" className="btn btn-small btn-ghost" onClick={onRetry} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            {loading ? '解析中…' : '重新分析'}
          </button>
          <button type="button" className="btn btn-small btn-ghost" onClick={onOpenMatch}>
            <Search size={13} />
            更换匹配
          </button>
          <span className="cache-note">{analysis.cached ? '已命中缓存' : '刚刚生成'}</span>
        </div>
      )}
    </section>
  );
}

export const InsightPanel = memo(InsightPanelBase);
