import { clamp } from '../lib/format';
import type { SectionLabel } from '../types';
import { IDLE_GENRE, type GenreSnapshot } from './GenreAnalyzer';
import {
  IDLE_INSTRUMENTS,
  INSTRUMENT_COUNT,
  INSTRUMENT_INDEX,
  InstrumentAnalyzer,
  type InstrumentSnapshot,
} from './InstrumentAnalyzer';
import { SPECTRUM_BARS, type RhythmFeatures } from './RhythmEngine';

const DEMO_GENRE: GenreSnapshot = {
  id: 'disco',
  zh: '迪斯科',
  en: 'DISCO',
  confidence: 0.78,
  alternates: [
    { id: 'electronic', zh: '电子', en: 'ELECTRONIC', score: 0.15 },
    { id: 'pop', zh: '流行', en: 'POP', score: 0.07 },
  ],
  updatedAt: 0,
};

const MOOD_SCALE: Record<SectionLabel, number> = {
  intro: 0.58,
  verse: 0.84,
  prechorus: 0.94,
  chorus: 1.14,
  interlude: 0.74,
  bridge: 0.8,
  outro: 0.58,
  unknown: 0.7,
};

/** Deterministic 118 BPM synthetic groove used only in demo mode. */
export class SimulatedRhythm {
  readonly bpm = 118;
  private startAt = 0;
  private pausedAt = 0;
  private paused = false;
  private pausedTotal = 0;
  private moodScale = 0.84;
  private readonly spectrum: number[] = new Array<number>(SPECTRUM_BARS).fill(0);
  private readonly demoGenre: GenreSnapshot = { ...DEMO_GENRE, alternates: DEMO_GENRE.alternates };
  private readonly instrumentAnalyzer = new InstrumentAnalyzer();
  private readonly instrumentRaw = new Array<number>(INSTRUMENT_COUNT).fill(0);
  private instruments: InstrumentSnapshot = IDLE_INSTRUMENTS;
  private lastTickAt = 0;
  private readonly features: RhythmFeatures = {
    source: 'demo',
    active: true,
    silent: true,
    energy: 0,
    bass: 0,
    lowMid: 0,
    mid: 0,
    high: 0,
    beat: 0,
    bpm: this.bpm,
    spectrum: this.spectrum,
    genre: IDLE_GENRE,
    instruments: IDLE_INSTRUMENTS,
    updatedAt: 0,
  };

  start(now: number): void {
    this.startAt = now;
    this.pausedAt = 0;
    this.paused = false;
    this.pausedTotal = 0;
    this.lastTickAt = 0;
    this.instrumentAnalyzer.reset(now);
    this.instruments = IDLE_INSTRUMENTS;
    this.features.instruments = IDLE_INSTRUMENTS;
  }

  setPaused(paused: boolean, now: number): void {
    if (paused === this.paused) return;
    if (paused) {
      this.pausedAt = now;
      this.paused = true;
    } else if (this.pausedAt) {
      this.pausedTotal += now - this.pausedAt;
      this.pausedAt = 0;
      this.paused = false;
    }
  }

  setMood(label: SectionLabel): void {
    const target = MOOD_SCALE[label] ?? 0.84;
    this.moodScale += (target - this.moodScale) * 0.5;
  }

  private _elapsed(now: number): number {
    const pausedNow = this.paused ? now - this.pausedAt : 0;
    return Math.max(0, (now - this.startAt - this.pausedTotal - pausedNow) / 1000);
  }

  tick(now: number): RhythmFeatures {
    const f = this.features;
    if (this.paused) {
      if (f.silent === false || f.energy !== 0) {
        this.spectrum.fill(0);
      }
      this.lastTickAt = 0;
      this.instrumentAnalyzer.reset(now);
      this.instruments = IDLE_INSTRUMENTS;
      f.source = 'demo';
      f.active = true;
      f.silent = true;
      f.energy = 0;
      f.bass = 0;
      f.lowMid = 0;
      f.mid = 0;
      f.high = 0;
      f.beat = 0;
      f.bpm = this.bpm;
      f.genre = IDLE_GENRE;
      f.instruments = IDLE_INSTRUMENTS;
      f.updatedAt = now;
      return f;
    }

    const dt = this.lastTickAt ? clamp((now - this.lastTickAt) / 1000, 0.008, 0.085) : 1 / 60;
    this.lastTickAt = now;
    const t = this._elapsed(now);
    const beats = (t * this.bpm) / 60;
    const beatPhase = beats % 1;
    const beatIndex = Math.floor(beats);
    const downbeat = beatIndex % 4 === 0;
    const mood = this.moodScale;

    const kick = Math.exp(-beatPhase * 6.4) * (downbeat ? 1 : 0.8);
    const snare = beatIndex % 4 === 2 ? Math.exp(-beatPhase * 8.8) : 0;
    const hatPhase = (beats * 2) % 1;
    const hat = Math.exp(-hatPhase * 9.5) * (Math.floor(beats * 2) % 2 === 0 ? 0.82 : 0.58);

    const bass = clamp((0.24 + 0.44 * kick + 0.07 * Math.sin(t * 2.1) + 0.04 * Math.sin(t * 5.3)) * mood);
    const lowMid = clamp((0.2 + 0.17 * kick + 0.11 * Math.sin(t * 3.3 + 1) + 0.05 * snare) * mood);
    const mid = clamp((0.24 + 0.12 * Math.sin(t * 1.35 + 0.5) + 0.09 * Math.sin(t * 4.7) + 0.06 * snare) * (0.82 + mood * 0.16));
    const high = clamp((0.14 + 0.27 * hat + 0.05 * Math.sin(t * 8.7 + 0.3)) * mood);
    const energy = clamp(bass * 0.44 + lowMid * 0.2 + mid * 0.23 + high * 0.13 + 0.05);
    const beat = clamp(kick * (downbeat ? 1 : 0.76));

    const spectrum = this.spectrum;
    for (let k = 0; k < SPECTRUM_BARS; k++) {
      const p = k / (SPECTRUM_BARS - 1);
      if (p < 0.26) {
        const lowShape = Math.exp(-p * 7.2) * (0.7 + 0.3 * kick) + 0.2 * kick;
        spectrum[k] = clamp((0.16 + lowShape * 0.78 + 0.05 * Math.sin(t * 2.8 + k * 0.8)) * mood);
      } else if (p < 0.7) {
        const q = (p - 0.26) / 0.44;
        const melody =
          0.3 +
          0.16 * Math.sin(t * 2.2 + q * 5.4) +
          0.11 * Math.sin(t * 4.3 + q * 9) +
          0.06 * Math.sin(t * 7.1 + k);
        spectrum[k] = clamp((melody + 0.08 * snare + 0.06 * kick) * (0.86 + 0.16 * mood));
      } else {
        const q = (p - 0.7) / 0.3;
        const shimmer = 0.12 + 0.34 * hat * (0.55 + 0.45 * Math.sin(t * 5.5 + k * 1.7)) + 0.06 * Math.sin(t * 9.2 + q * 4);
        spectrum[k] = clamp(shimmer * (0.78 + 0.3 * mood));
      }
    }

    const raw = this.instrumentRaw;
    const phrase = 0.5 + 0.5 * Math.sin(t * 0.47 + 0.6);
    const sway = 0.5 + 0.5 * Math.sin(t * 1.15 + 1.2);
    // Slightly longer envelopes than the visual pulse so the instrument card can
    // clearly show kick/snare/hi-hat trade the spotlight between beats.
    const kickInst = Math.exp(-beatPhase * 3.4) * (downbeat ? 1 : 0.78);
    const snareInst = beatIndex % 4 === 2 ? Math.exp(-beatPhase * 4.6) : 0;
    const hatInst = Math.exp(-hatPhase * 5.2) * (Math.floor(beats * 2) % 2 === 0 ? 0.85 : 0.62);
    raw[INSTRUMENT_INDEX.kick] = clamp((0.16 + 0.72 * kickInst + 0.05 * Math.sin(t * 2.2)) * (0.92 + mood * 0.08));
    raw[INSTRUMENT_INDEX.snare] = clamp(0.08 + 0.8 * snareInst + 0.04 * sway);
    raw[INSTRUMENT_INDEX.hihat] = clamp(0.1 + 0.72 * hatInst);
    raw[INSTRUMENT_INDEX.bass] = clamp(
      0.26 + 0.32 * kick + 0.14 * Math.sin(t * 1.05 + 0.8) + 0.06 * (mood - 0.6),
    );
    raw[INSTRUMENT_INDEX.piano] = clamp(0.12 + 0.26 * phrase + 0.1 * (1 - sway));
    raw[INSTRUMENT_INDEX.guitar] = clamp(0.12 + 0.26 * sway + 0.1 * snare + 0.07 * Math.sin(t * 2.9));
    raw[INSTRUMENT_INDEX.synth] = clamp(
      0.24 + 0.18 * (mood - 0.55) + 0.1 * Math.sin(t * 0.85 + 0.4),
    );
    raw[INSTRUMENT_INDEX.vocal] = clamp(0.08 + 0.26 * phrase + 0.18 * (mood - 0.72));
    this.instruments = this.instrumentAnalyzer.update(raw, dt, now);

    this.demoGenre.updatedAt = now;
    f.source = 'demo';
    f.active = true;
    f.silent = false;
    f.energy = energy;
    f.bass = bass;
    f.lowMid = lowMid;
    f.mid = mid;
    f.high = high;
    f.beat = beat;
    f.bpm = this.bpm;
    f.spectrum = spectrum;
    f.genre = this.demoGenre;
    f.instruments = this.instruments;
    f.updatedAt = now;
    return f;
  }
}
