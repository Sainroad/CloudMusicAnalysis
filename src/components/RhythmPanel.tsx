import { memo, useEffect, useRef } from 'react';
import { Mic, Power } from 'lucide-react';
import { GENRE_META, IDLE_GENRE, type GenreId } from '../audio/GenreAnalyzer';
import { SPECTRUM_BARS, type AudioCaptureState } from '../audio/RhythmEngine';
import { clamp } from '../lib/format';
import { subscribeFrame } from '../lib/visualBus';

interface RhythmPanelProps {
  mode: 'live' | 'demo';
  isPlaying: boolean;
  audioState: AudioCaptureState;
  audioMessage?: string;
  onEnableAudio: () => void;
}

const BAND_ROWS = [
  { key: 'bass', label: '低频', freq: '28–160 Hz' },
  { key: 'mid', label: '中频', freq: '160–2.2k' },
  { key: 'high', label: '高频', freq: '2.2k–9.5k' },
] as const;

const FRAME_INTERVAL_MS = 28;

function RhythmPanelBase({ mode, isPlaying, audioState, audioMessage, onEnableAudio }: RhythmPanelProps) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const bassFill = useRef<HTMLSpanElement | null>(null);
  const midFill = useRef<HTMLSpanElement | null>(null);
  const highFill = useRef<HTMLSpanElement | null>(null);
  const bassVal = useRef<HTMLSpanElement | null>(null);
  const midVal = useRef<HTMLSpanElement | null>(null);
  const highVal = useRef<HTMLSpanElement | null>(null);
  const bpmRef = useRef<HTMLSpanElement | null>(null);
  const genreCardRef = useRef<HTMLDivElement | null>(null);
  const genreNameRef = useRef<HTMLElement | null>(null);
  const genreEnRef = useRef<HTMLSpanElement | null>(null);
  const genreConfRef = useRef<HTMLSpanElement | null>(null);
  const altNameRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const altValRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const altFillRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    const last = {
      bass: -1,
      mid: -1,
      high: -1,
      bpm: -1,
      id: '',
      conf: -1,
      alts: ['', ''],
      accentId: '',
      ready: null as boolean | null,
      writeAt: -Infinity,
    };
    const barScale = new Float32Array(SPECTRUM_BARS).fill(-1);
    const barOpacity = new Float32Array(SPECTRUM_BARS).fill(-1);

    return subscribeFrame((features, now) => {
      // The audio features update at display refresh rate; the side panel only needs
      // ~35 Hz DOM updates and skips unchanged values entirely when settling to zero.
      if (now - last.writeAt < FRAME_INTERVAL_MS) return;
      last.writeAt = now;

      for (let i = 0; i < SPECTRUM_BARS; i++) {
        const el = barRefs.current[i];
        if (!el) continue;
        const v = clamp(features.spectrum[i] ?? 0);
        const scale = 0.06 + v * 0.94;
        if (Math.abs(scale - barScale[i]) > 0.002) {
          barScale[i] = scale;
          el.style.transform = `scaleY(${scale.toFixed(3)})`;
        }
        const opacity = 0.35 + v * 0.65;
        if (Math.abs(opacity - barOpacity[i]) > 0.004) {
          barOpacity[i] = opacity;
          el.style.opacity = opacity.toFixed(2);
        }
      }

      const setMeter = (
        fill: HTMLSpanElement | null,
        label: HTMLSpanElement | null,
        value: number,
        key: 'bass' | 'mid' | 'high',
      ) => {
        const v = clamp(value);
        if (fill) fill.style.transform = `scaleX(${Math.max(0.015, v).toFixed(3)})`;
        const pct = Math.round(v * 100);
        if (label && pct !== last[key]) {
          last[key] = pct;
          label.textContent = String(pct);
        }
      };
      setMeter(bassFill.current, bassVal.current, features.bass, 'bass');
      setMeter(midFill.current, midVal.current, features.mid, 'mid');
      setMeter(highFill.current, highVal.current, features.high, 'high');

      const bpm = features.bpm > 0 ? Math.round(features.bpm) : 0;
      if (bpmRef.current && bpm !== last.bpm) {
        last.bpm = bpm;
        bpmRef.current.textContent = bpm > 0 ? String(bpm) : '--';
      }

      const g = features.genre || IDLE_GENRE;
      const card = genreCardRef.current;
      const ready = g.id !== 'unknown';
      if (card && last.ready !== ready) {
        last.ready = ready;
        card.classList.toggle('is-idle', !ready);
      }
      const accentId = ready ? g.id : '';
      if (card && last.accentId !== accentId) {
        last.accentId = accentId;
        const accent = ready ? GENRE_META[g.id as GenreId]?.accent : '';
        if (accent) card.style.setProperty('--genre-accent', accent);
      }
      if (!ready) {
        if (last.id !== 'unknown') {
          last.id = 'unknown';
          last.conf = -1;
          last.alts = ['', ''];
          if (genreNameRef.current) genreNameRef.current.textContent = g.zh || '—';
          if (genreEnRef.current) genreEnRef.current.textContent = g.en || '等待声音';
          if (genreConfRef.current) genreConfRef.current.textContent = '--';
          for (let i = 0; i < 2; i++) {
            if (altNameRefs.current[i]) altNameRefs.current[i]!.textContent = '—';
            if (altValRefs.current[i]) altValRefs.current[i]!.textContent = '';
            if (altFillRefs.current[i]) altFillRefs.current[i]!.style.width = '0%';
          }
        }
        return;
      }
      if (last.id !== g.id) {
        last.id = g.id;
        if (genreNameRef.current) genreNameRef.current.textContent = g.zh;
        if (genreEnRef.current) genreEnRef.current.textContent = g.en;
      }
      const pct = Math.round(g.confidence * 100);
      if (pct !== last.conf) {
        last.conf = pct;
        if (genreConfRef.current) genreConfRef.current.textContent = `${pct}%`;
      }
      for (let i = 0; i < 2; i++) {
        const alt = g.alternates[i];
        const key = alt ? `${alt.id}:${Math.round(alt.score * 100)}` : '';
        if (last.alts[i] === key) continue;
        last.alts[i] = key;
        if (altNameRefs.current[i]) altNameRefs.current[i]!.textContent = alt ? alt.zh : '—';
        if (altValRefs.current[i]) altValRefs.current[i]!.textContent = alt ? `${Math.max(1, Math.round(alt.score * 100))}%` : '';
        if (altFillRefs.current[i]) {
          altFillRefs.current[i]!.style.width = alt ? `${Math.min(100, Math.max(4, alt.score * 100))}%` : '0%';
        }
      }
    });
  }, []);

  const isDemo = mode === 'demo';
  const captureLive = !isDemo && audioState === 'running';
  const sourceText = isDemo ? '演示节拍' : captureLive ? '系统回环' : audioState === 'starting' ? '开启中…' : '未开启';
  const sourceClass = isDemo ? 'is-demo' : captureLive ? 'is-live' : audioState === 'starting' ? 'is-pending' : 'is-off';

  const meterRefs = { bass: bassFill, mid: midFill, high: highFill };
  const valueRefs = { bass: bassVal, mid: midVal, high: highVal };

  return (
    <section className="rhythm-section">
      <div className="section-head">
        <h3>声纹律动</h3>
        <span className={`rhythm-source ${sourceClass}`}>
          <i />
          {sourceText}
        </span>
      </div>

      <div className="spectrum" aria-hidden="true">
        {Array.from({ length: SPECTRUM_BARS }).map((_, i) => (
          <span key={i} ref={(el) => { barRefs.current[i] = el; }} className="spec-bar" />
        ))}
      </div>

      <div className="rhythm-stats">
        <div className="bpm-box">
          <span className="mini-label">EST. BPM</span>
          <div className="bpm-readout">
            <span className="bpm-value" ref={bpmRef}>--</span>
            <span className="bpm-beat-dot" aria-hidden="true" />
          </div>
          <span className="bpm-caption">实时节拍估算</span>
        </div>
        <div className="band-meters">
          {BAND_ROWS.map((row) => (
            <div className="band-row" key={row.key} title={row.freq}>
              <span className="band-name">{row.label}</span>
              <span className="band-track">
                <span className="band-fill" ref={(el) => { meterRefs[row.key].current = el; }} />
              </span>
              <span className="band-value">
                <span ref={(el) => { valueRefs[row.key].current = el; }}>0</span>
              </span>
            </div>
          ))}
        </div>
      </div>

      <div
        className="genre-card is-idle"
        ref={genreCardRef}
        title="根据实时频谱重心、频段能量、瞬态密度、响度动态与节拍稳定性在本地估算，仅供氛围参考"
      >
        <div className="genre-head">
          <span className="mini-label genre-label">
            实时曲风 <em>LIVE GENRE</em>
          </span>
          <span className="genre-conf">
            置信 <b ref={genreConfRef}>--</b>
          </span>
        </div>
        <div className="genre-main">
          <strong className="genre-name" ref={genreNameRef}>
            {IDLE_GENRE.zh}
          </strong>
          <span className="genre-en" ref={genreEnRef}>
            {IDLE_GENRE.en}
          </span>
        </div>
        <div className="genre-alts">
          {[0, 1].map((i) => (
            <div className="genre-alt" key={i}>
              <span className="genre-alt-name" ref={(el) => { altNameRefs.current[i] = el; }}>
                —
              </span>
              <span className="genre-alt-track">
                <i ref={(el) => { altFillRefs.current[i] = el; }} />
              </span>
              <span className="genre-alt-pct" ref={(el) => { altValRefs.current[i] = el; }} />
            </div>
          ))}
        </div>
      </div>

      {isDemo ? (
        <p className="rhythm-note">内置 118 BPM 模拟节拍与演示曲风，仅用于演示光效与界面切换，不读取真实音频。</p>
      ) : captureLive ? (
        <p className="rhythm-note">
          <Mic size={12} />
          {isPlaying ? '正在采集系统输出，实时声纹驱动四边光效与曲风估算。' : '播放暂停，光效自动收敛为呼吸律动。'}
        </p>
      ) : (
        <div className="audio-off">
          <p>
            {audioState === 'starting'
              ? '正在请求系统声纹回环…'
              : audioState === 'error'
                ? audioMessage || '系统声纹未能开启，光效当前处于呼吸模式。'
                : '系统声纹尚未开启，开启后窗口四边会随低音、节拍与高频律动。'}
          </p>
          <button type="button" className="btn btn-small btn-ghost" onClick={onEnableAudio} disabled={audioState === 'starting'}>
            <Power size={12} />
            {audioState === 'starting' ? '正在开启…' : audioState === 'error' ? '重试开启' : '开启系统声纹'}
          </button>
        </div>
      )}
    </section>
  );
}

export const RhythmPanel = memo(RhythmPanelBase);
