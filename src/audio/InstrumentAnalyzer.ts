import { clamp } from '../lib/format';

export type InstrumentId = 'kick' | 'snare' | 'hihat' | 'bass' | 'piano' | 'guitar' | 'synth' | 'vocal';

export interface InstrumentMeta {
  id: InstrumentId;
  zh: string;
  en: string;
  accent: string;
  hint: string;
}

export const INSTRUMENTS: readonly InstrumentMeta[] = [
  { id: 'kick', zh: '底鼓', en: 'KICK', accent: '#ff8f6b', hint: '低频鼓点瞬态与 30–160 Hz 能量' },
  { id: 'snare', zh: '军鼓', en: 'SNARE', accent: '#f6c453', hint: '中频冲击瞬态与宽带噪声' },
  { id: 'hihat', zh: '踩镲', en: 'HI-HAT', accent: '#ffe7a3', hint: '高频瞬态与空气感能量' },
  { id: 'bass', zh: '贝斯', en: 'BASS', accent: '#ff7aa8', hint: '持续低频能量与偏低频谱重心' },
  { id: 'piano', zh: '钢琴', en: 'KEYS', accent: '#7cc4ff', hint: '中低频琴体共鸣、中频谐波与清晰起音' },
  { id: 'guitar', zh: '吉他', en: 'GUITAR', accent: '#6fe3b5', hint: '中高频拨弦瞬态与适中噪声度' },
  { id: 'synth', zh: '合成器', en: 'SYNTH', accent: '#b79cff', hint: '高频持续铺底与稳定动态' },
  { id: 'vocal', zh: '人声', en: 'VOCAL', accent: '#ff9fcf', hint: '中高频能量与随响度起伏的动态' },
];

export const INSTRUMENT_COUNT = INSTRUMENTS.length;

export const INSTRUMENT_INDEX = {} as Record<InstrumentId, number>;
for (let i = 0; i < INSTRUMENTS.length; i++) INSTRUMENT_INDEX[INSTRUMENTS[i].id] = i;

/** Per-instrument activation levels in INSTRUMENTS order (0..1). */
export interface InstrumentSnapshot {
  levels: number[];
  topId: InstrumentId | null;
  updatedAt: number;
}

export const IDLE_INSTRUMENTS: InstrumentSnapshot = {
  levels: new Array<number>(INSTRUMENT_COUNT).fill(0),
  topId: null,
  updatedAt: 0,
};

/** Acoustic descriptors used by the local heuristic instrument estimator. */
export interface InstrumentInput {
  sub: number;
  lowMid: number;
  mid: number;
  presence: number;
  air: number;
  centroid: number;
  flatness: number;
  onset: number;
  dynamics: number;
  energy: number;
  beat: number;
  lowAttack: number;
  midAttack: number;
  highAttack: number;
  silent: boolean;
}

// Expand the mid range of raw scores so active instruments stand out from the
// quiet baseline without needing per-track calibration.
function contrast(raw: number): number {
  return clamp((raw - 0.18) / 0.62);
}

/**
 * Heuristic per-frame instrument estimation from spectral balance, transient
 * attacks, spectral flatness/centroid and loudness dynamics. It estimates which
 * instruments are likely prominent in the mix; it does not perform source separation.
 */
export function estimateInstrumentLevels(
  input: InstrumentInput,
  out: number[] = new Array<number>(INSTRUMENT_COUNT).fill(0),
): number[] {
  if (input.silent || input.energy < 0.015) {
    out.fill(0);
    return out;
  }
  const sub = clamp(input.sub);
  const lowMid = clamp(input.lowMid);
  const mid = clamp(input.mid);
  const presence = clamp(input.presence);
  const air = clamp(input.air);
  const centroid = clamp(input.centroid);
  const flatness = clamp(input.flatness);
  const onset = clamp(input.onset);
  const dynamics = clamp(input.dynamics);
  const beat = clamp(input.beat);
  const lowAttack = clamp(input.lowAttack);
  const midAttack = clamp(input.midAttack);
  const highAttack = clamp(input.highAttack);

  const lowShare = clamp(sub * 2.0 + lowMid * 1.1);
  const subShare = clamp(sub * 1.85 + lowMid * 0.45);
  const midShare = clamp(mid * 2.2 + presence * 1.4);
  const highShare = clamp(presence * 1.9 + air * 2.4);
  const presenceShare = clamp(presence * 2.2);
  const tonalMid = midShare * (1 - 0.36 * clamp(flatness * 1.25));
  const lowCentroid = clamp((1 - centroid) * 1.2);
  const steady = clamp(1 - dynamics * 0.72);
  const rhythmic = clamp(onset * 1.15);
  const wet = 0.55 + 0.45 * flatness;
  const noisiness = clamp(flatness * 1.7);
  const lowMask = 0.55 + 0.45 * clamp(1 - midShare * 0.72);
  const guitarGate = 0.62 + 0.38 * clamp(presence * 3.2);
  // Piano body spans low-mid fundamentals (left hand) plus mid/presence harmonics.
  const pianoBody = clamp(lowMid * 1.75 + mid * 2.15 + presence * 0.7);

  // A drum hit needs a sharp low transient; sustained tonal mids (piano) are not a kick.
  const kickTonalDamp = 1 - 0.26 * tonalMid * clamp(midShare * 1.1);
  const kickEvidence =
    (0.4 * lowShare * lowMask + 0.42 * lowAttack + 0.18 * beat * (0.35 + 0.65 * lowShare)) * kickTonalDamp;
  // Snare is a broadband noise burst: require high-band presence, high attack and
  // noise content together, and damp it when warm tonal mids dominate the mix.
  const snareRaw =
    (0.26 * midShare + 0.24 * midAttack + 0.24 * highAttack + 0.14 * presenceShare + 0.12 * noisiness * highShare) *
    (0.62 + 0.38 * clamp(highShare * 1.2));
  const snareTonalDamp = 1 - 0.3 * tonalMid * clamp(1 - noisiness * 0.65);
  const snareEvidence = snareRaw * snareTonalDamp;
  const hihatEvidence =
    0.36 * highShare + 0.44 * highAttack + 0.14 * clamp(air * 3.0) + 0.06 * clamp(onset * 0.9);

  const bassRaw = 0.5 * subShare + 0.2 * lowAttack + 0.16 * lowCentroid + 0.1 * steady + 0.04 * lowShare;
  // Strong tonal mids (piano, strings) should not be mistaken for a sustained bass line.
  const bassTonalDamp = 1 - 0.32 * tonalMid * clamp(midShare * 1.2);
  const bassEvidence = bassRaw * bassTonalDamp;

  // Synth pads/leads live in the high band and hold a steady level. Damp them in
  // warm tonal mixes, and require real high-band share to show up.
  const synthTonalDamp = 1 - 0.28 * pianoBody * tonalMid;
  const synthBrightGate = 0.55 + 0.45 * clamp(highShare * 1.25);
  const synthEvidence =
    (0.36 * clamp(presence * 2.1) + 0.3 * clamp(air * 2.8) + 0.16 * centroid + 0.18 * steady) *
    synthTonalDamp *
    synthBrightGate;

  // Piano: warm (not bright) tonal body with clear mid attacks. Besides the
  // brightness/noise terms, explicitly suppress keys when the mix is dominated
  // by bright synths or a strong drum groove — a club mix is not a piano piece.
  const pianoRaw = 0.42 * tonalMid + 0.3 * pianoBody + 0.12 * midAttack + 0.08 * lowAttack + 0.08 * lowCentroid;
  const pianoToneDamp = 1 - 0.38 * noisiness * clamp(highShare * 1.2);
  const brightDominance = clamp(highShare / (highShare + midShare * 0.9 + 0.001));
  const pianoWarmGate = clamp(
    1 - Math.max(0, highShare - 0.5) * 1.6 - Math.max(0, brightDominance - 0.42) * 2.2,
  );
  const drumPressure = Math.max(contrast(kickEvidence), contrast(snareEvidence) * 0.8, contrast(hihatEvidence) * 0.7);
  const pianoGrooveGate = 1 - 0.35 * clamp((drumPressure - 0.2) * 1.4) * clamp(0.35 + beat * 0.9 + onset * 0.25);
  const synthLevel = contrast(synthEvidence);
  const pianoSynthGate = 1 - 0.4 * clamp((synthLevel - 0.25) * 1.4) * clamp((highShare - 0.32) * 2.5);
  const pianoEvidence = pianoRaw * pianoToneDamp * pianoWarmGate * pianoGrooveGate * pianoSynthGate;

  out[INSTRUMENT_INDEX.kick] = contrast(kickEvidence);
  out[INSTRUMENT_INDEX.snare] = contrast(snareEvidence);
  out[INSTRUMENT_INDEX.hihat] = contrast(hihatEvidence);
  out[INSTRUMENT_INDEX.bass] = contrast(bassEvidence);
  out[INSTRUMENT_INDEX.piano] = contrast(pianoEvidence);
  out[INSTRUMENT_INDEX.guitar] = contrast(
    (0.24 * midShare + 0.32 * presenceShare + 0.22 * rhythmic * wet + 0.14 * midAttack + 0.08 * highAttack) *
      guitarGate,
  );
  out[INSTRUMENT_INDEX.synth] = synthLevel;
  out[INSTRUMENT_INDEX.vocal] = contrast(
    0.24 * midShare +
      0.24 * presenceShare +
      0.4 * clamp((dynamics - 0.3) * 2.0) +
      0.12 * clamp(onset * 0.9),
  );
  return out;
}

const RISE_TAU = 0.1;
const FALL_TAU = 0.45;
const ACTIVE_THRESHOLD = 0.24;
const LEVEL_FLOOR = 0.006;

/**
 * Smooths per-instrument activation targets and tracks the currently most
 * prominent instrument. Reuses the same snapshot/array to avoid per-frame GC.
 */
export class InstrumentAnalyzer {
  private levels = new Array<number>(INSTRUMENT_COUNT).fill(0);
  private snapshot: InstrumentSnapshot = { levels: this.levels, topId: null, updatedAt: 0 };

  update(targets: ArrayLike<number>, dt: number, now: number): InstrumentSnapshot {
    const frameDt = clamp(dt, 0.008, 0.1);
    const rise = 1 - Math.exp(-frameDt / RISE_TAU);
    const fall = 1 - Math.exp(-frameDt / FALL_TAU);
    const levels = this.levels;
    let topId: InstrumentId | null = null;
    let top = ACTIVE_THRESHOLD;
    for (let i = 0; i < INSTRUMENT_COUNT; i++) {
      const target = clamp(targets[i] ?? 0);
      const current = levels[i];
      const next = current + (target - current) * (target > current ? rise : fall);
      const level = next < LEVEL_FLOOR ? 0 : next;
      levels[i] = level;
      if (level > top) {
        top = level;
        topId = INSTRUMENTS[i].id;
      }
    }
    const snapshot = this.snapshot;
    snapshot.topId = topId;
    snapshot.updatedAt = now;
    return snapshot;
  }

  reset(now = 0): InstrumentSnapshot {
    this.levels.fill(0);
    const snapshot = this.snapshot;
    snapshot.topId = null;
    snapshot.updatedAt = now;
    return snapshot;
  }

  snapshotState(): InstrumentSnapshot {
    return this.snapshot;
  }
}
