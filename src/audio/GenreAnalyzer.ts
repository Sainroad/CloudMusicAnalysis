import { clamp } from '../lib/format';

export type GenreId = 'pop' | 'rock' | 'disco' | 'electronic' | 'hiphop' | 'jazz' | 'classical' | 'metal' | 'folk';

export interface GenreMeta {
  id: GenreId;
  zh: string;
  en: string;
  accent: string;
}

export const GENRE_META: Record<GenreId, GenreMeta> = {
  pop: { id: 'pop', zh: '流行', en: 'POP', accent: '#ff8fb3' },
  rock: { id: 'rock', zh: '摇滚', en: 'ROCK', accent: '#ff6b6b' },
  disco: { id: 'disco', zh: '迪斯科', en: 'DISCO', accent: '#f6c453' },
  electronic: { id: 'electronic', zh: '电子', en: 'ELECTRONIC', accent: '#56d6ff' },
  hiphop: { id: 'hiphop', zh: '嘻哈', en: 'HIP-HOP', accent: '#ffb057' },
  jazz: { id: 'jazz', zh: '爵士', en: 'JAZZ', accent: '#b48cff' },
  classical: { id: 'classical', zh: '古典', en: 'CLASSICAL', accent: '#d8c9a3' },
  metal: { id: 'metal', zh: '金属', en: 'METAL', accent: '#ff8b5e' },
  folk: { id: 'folk', zh: '民谣', en: 'FOLK', accent: '#9ad6a4' },
};

export const GENRE_ORDER: GenreId[] = [
  'pop',
  'rock',
  'disco',
  'electronic',
  'hiphop',
  'jazz',
  'classical',
  'metal',
  'folk',
];

export interface GenreAlternate {
  id: GenreId;
  zh: string;
  en: string;
  score: number;
}

export interface GenreSnapshot {
  id: GenreId | 'unknown';
  zh: string;
  en: string;
  confidence: number;
  alternates: GenreAlternate[];
  updatedAt: number;
}

export const IDLE_GENRE: GenreSnapshot = {
  id: 'unknown',
  zh: '—',
  en: '等待声音',
  confidence: 0,
  alternates: [],
  updatedAt: 0,
};

export const ANALYZING_GENRE: GenreSnapshot = {
  id: 'unknown',
  zh: '分析中',
  en: 'ANALYZING',
  confidence: 0,
  alternates: [],
  updatedAt: 0,
};

/** Per-frame acoustic descriptors extracted from the loopback analyser. */
export interface GenreInput {
  /** Weighted spectral band shares, normalised so the five bands sum to about 1. */
  sub: number;
  lowMid: number;
  mid: number;
  presence: number;
  air: number;
  /** Log-normalised spectral centroid (0 = 80 Hz, 1 = 12 kHz). */
  centroid: number;
  /** Normalised spectral flatness; higher means noisier / more distorted. */
  flatness: number;
  /** Normalised transient onset density (0..1, ~0 = sparse, 1 = very busy). */
  onset: number;
  /** Normalised loudness variation over the past few seconds. */
  dynamics: number;
  /** Beat interval stability (0..1; 1 = metronomic). */
  regularity: number;
  energy: number;
  bpm: number;
  silent: boolean;
  dt: number;
  now: number;
}

type DimKey = 'sub' | 'lowMid' | 'mid' | 'presence' | 'air' | 'centroid' | 'flatness' | 'onset' | 'dynamics' | 'regularity' | 'energy';

const DIMS: DimKey[] = ['sub', 'lowMid', 'mid', 'presence', 'air', 'centroid', 'flatness', 'onset', 'dynamics', 'regularity', 'energy'];

const DIM_WEIGHTS: Record<DimKey, number> = {
  sub: 1.0,
  lowMid: 0.85,
  mid: 1.0,
  presence: 1.0,
  air: 0.9,
  centroid: 1.15,
  flatness: 1.5,
  onset: 1.5,
  dynamics: 1.4,
  regularity: 1.2,
  energy: 0.8,
};

const DIM_TOLERANCE: Record<DimKey, number> = {
  sub: 0.11,
  lowMid: 0.085,
  mid: 0.08,
  presence: 0.07,
  air: 0.07,
  centroid: 0.17,
  flatness: 0.24,
  onset: 0.24,
  dynamics: 0.28,
  regularity: 0.24,
  energy: 0.28,
};

interface GenreProfile {
  targets: Record<DimKey, number>;
  tempo: { min: number; ideal: number; max: number; weight: number };
}

const PROFILES: Record<GenreId, GenreProfile> = {
  pop: {
    targets: { sub: 0.19, lowMid: 0.27, mid: 0.24, presence: 0.17, air: 0.12, centroid: 0.58, flatness: 0.38, onset: 0.52, dynamics: 0.3, regularity: 0.78, energy: 0.6 },
    tempo: { min: 82, ideal: 112, max: 148, weight: 0.12 },
  },
  rock: {
    targets: { sub: 0.13, lowMid: 0.22, mid: 0.25, presence: 0.23, air: 0.17, centroid: 0.68, flatness: 0.6, onset: 0.68, dynamics: 0.34, regularity: 0.76, energy: 0.74 },
    tempo: { min: 76, ideal: 124, max: 176, weight: 0.12 },
  },
  disco: {
    targets: { sub: 0.22, lowMid: 0.24, mid: 0.2, presence: 0.17, air: 0.17, centroid: 0.64, flatness: 0.42, onset: 0.76, dynamics: 0.26, regularity: 0.9, energy: 0.74 },
    tempo: { min: 104, ideal: 120, max: 136, weight: 0.24 },
  },
  electronic: {
    targets: { sub: 0.24, lowMid: 0.21, mid: 0.19, presence: 0.18, air: 0.18, centroid: 0.71, flatness: 0.46, onset: 0.72, dynamics: 0.24, regularity: 0.9, energy: 0.74 },
    tempo: { min: 106, ideal: 128, max: 160, weight: 0.22 },
  },
  hiphop: {
    targets: { sub: 0.31, lowMid: 0.27, mid: 0.19, presence: 0.13, air: 0.1, centroid: 0.46, flatness: 0.33, onset: 0.45, dynamics: 0.29, regularity: 0.82, energy: 0.62 },
    tempo: { min: 68, ideal: 88, max: 108, weight: 0.26 },
  },
  jazz: {
    targets: { sub: 0.1, lowMid: 0.3, mid: 0.29, presence: 0.19, air: 0.12, centroid: 0.57, flatness: 0.29, onset: 0.5, dynamics: 0.66, regularity: 0.52, energy: 0.48 },
    tempo: { min: 64, ideal: 110, max: 168, weight: 0.06 },
  },
  classical: {
    targets: { sub: 0.08, lowMid: 0.32, mid: 0.32, presence: 0.18, air: 0.1, centroid: 0.52, flatness: 0.23, onset: 0.24, dynamics: 0.82, regularity: 0.4, energy: 0.44 },
    tempo: { min: 55, ideal: 100, max: 160, weight: 0.03 },
  },
  metal: {
    targets: { sub: 0.18, lowMid: 0.25, mid: 0.22, presence: 0.22, air: 0.13, centroid: 0.72, flatness: 0.68, onset: 0.84, dynamics: 0.23, regularity: 0.84, energy: 0.82 },
    tempo: { min: 96, ideal: 148, max: 200, weight: 0.18 },
  },
  folk: {
    targets: { sub: 0.07, lowMid: 0.3, mid: 0.33, presence: 0.2, air: 0.1, centroid: 0.49, flatness: 0.25, onset: 0.34, dynamics: 0.6, regularity: 0.66, energy: 0.42 },
    tempo: { min: 66, ideal: 94, max: 132, weight: 0.1 },
  },
};

interface ProfileVector {
  targets: number[];
  tolerances: number[];
  weights: number[];
  totalWeight: number;
  tempo: GenreProfile['tempo'];
}

// Flatten the per-dimension data once so the hot per-frame classifier only walks
// numeric arrays instead of doing string-keyed lookups through three objects.
const PROFILE_VECTORS = {} as Record<GenreId, ProfileVector>;
for (const id of GENRE_ORDER) {
  const profile = PROFILES[id];
  const targets = DIMS.map((key) => profile.targets[key]);
  const tolerances = DIMS.map((key) => DIM_TOLERANCE[key]);
  const weights = DIMS.map((key) => DIM_WEIGHTS[key]);
  let totalWeight = 0;
  for (let i = 0; i < weights.length; i++) totalWeight += weights[i];
  PROFILE_VECTORS[id] = { targets, tolerances, weights, totalWeight, tempo: profile.tempo };
}

const SOFTMAX_TEMP = 0.045;

function tempoFit(bpm: number, tempo: GenreProfile['tempo']): number | null {
  if (!Number.isFinite(bpm) || bpm <= 0) return null;
  if (bpm < tempo.min || bpm > tempo.max) {
    const dist = bpm < tempo.min ? tempo.min - bpm : bpm - tempo.max;
    return clamp(1 - dist / 34, 0, 1) * 0.55;
  }
  const half = bpm >= tempo.ideal ? Math.max(1, tempo.max - tempo.ideal) : Math.max(1, tempo.ideal - tempo.min);
  const d = clamp((bpm - tempo.ideal) / half, 0, 1);
  return 1 - 0.45 * d * d;
}

export interface GenreProbabilities {
  scores: Record<GenreId, number>;
  probs: Record<GenreId, number>;
}

/** Pure per-frame genre scoring; exposed for diagnostics and tests. */
export function classifyGenreFeatures(input: GenreInput): GenreProbabilities {
  const values = new Array<number>(DIMS.length);
  for (let i = 0; i < DIMS.length; i++) values[i] = clamp(input[DIMS[i]]);
  const bpm = input.bpm;

  const scores = {} as Record<GenreId, number>;
  let maxScore = -Infinity;
  for (let g = 0; g < GENRE_ORDER.length; g++) {
    const id = GENRE_ORDER[g];
    const profile = PROFILE_VECTORS[id];
    const targets = profile.targets;
    const tolerances = profile.tolerances;
    const weights = profile.weights;
    let dimSum = 0;
    for (let d = 0; d < values.length; d++) {
      const diff = (values[d] - targets[d]) / tolerances[d];
      const fit = Math.exp(-0.5 * diff * diff);
      dimSum += fit * weights[d];
    }
    const dimScore = profile.totalWeight > 0 ? dimSum / profile.totalWeight : 0;
    const tempo = tempoFit(bpm, profile.tempo);
    let score = dimScore;
    if (tempo !== null) {
      const w = profile.tempo.weight;
      score = dimScore * (1 - w) + tempo * w;
    }
    scores[id] = score;
    if (score > maxScore) maxScore = score;
  }
  const raw = {} as Record<GenreId, number>;
  let sum = 0;
  for (const id of GENRE_ORDER) {
    const v = Math.exp((scores[id] - maxScore) / SOFTMAX_TEMP);
    raw[id] = v;
    sum += v;
  }
  const probs = {} as Record<GenreId, number>;
  for (const id of GENRE_ORDER) probs[id] = raw[id] / Math.max(1e-9, sum);
  return { scores, probs };
}

/**
 * Turns frame-level acoustic descriptors into a smoothed, hysteresis-stabilised
 * genre estimate. The genre only switches after a challenger has led for ~0.9 s,
 * which keeps the on-screen label calm during borderline passages.
 */
export class GenreAnalyzer {
  private probs: Record<GenreId, number> | null = null;
  private stableId: GenreId | null = null;
  private pendingId: GenreId | null = null;
  private pendingMs = 0;
  private activeMs = 0;
  private silentMs = 0;
  private snapshot: GenreSnapshot = { ...ANALYZING_GENRE, alternates: [] };

  reset(): void {
    this.probs = null;
    this.stableId = null;
    this.pendingId = null;
    this.pendingMs = 0;
    this.activeMs = 0;
    this.silentMs = 0;
    this.snapshot = { ...IDLE_GENRE, alternates: [] };
  }

  snapshotState(): GenreSnapshot {
    return this.snapshot;
  }

  update(input: GenreInput): GenreSnapshot {
    const dt = clamp(input.dt || 1 / 60, 0.005, 0.12);
    const now = input.now;

    if (input.silent || input.energy < 0.015) {
      this.silentMs += dt * 1000;
      this.activeMs = Math.max(0, this.activeMs - dt * 900);
      if (this.silentMs > 1300 || this.activeMs <= 0) {
        this.probs = null;
        this.stableId = null;
        this.pendingId = null;
        this.pendingMs = 0;
        this.activeMs = 0;
        this.snapshot = { ...IDLE_GENRE, updatedAt: now };
      }
      return this.snapshot;
    }
    this.silentMs = 0;
    this.activeMs += dt * 1000;

    const { probs: instant } = classifyGenreFeatures(input);
    if (!this.probs) {
      this.probs = { ...instant };
    } else {
      const alpha = 1 - Math.exp(-dt / 0.95);
      for (const id of GENRE_ORDER) {
        this.probs[id] += (instant[id] - this.probs[id]) * alpha;
      }
    }
    const probs = this.probs;
    const sorted = GENRE_ORDER.map((id) => ({ id, score: probs[id] })).sort((a, b) => b.score - a.score);
    const top = sorted[0];

    if (!this.stableId) {
      if (this.activeMs >= 500) this.stableId = top.id;
    } else if (top.id !== this.stableId) {
      if (top.id !== this.pendingId) {
        this.pendingId = top.id;
        this.pendingMs = 0;
      }
      this.pendingMs += dt * 1000;
      const challenger = probs[top.id];
      const incumbent = probs[this.stableId];
      if (this.pendingMs >= 850 && challenger > incumbent * 1.06 + 0.008) {
        this.stableId = top.id;
        this.pendingId = null;
        this.pendingMs = 0;
      }
    } else {
      this.pendingId = null;
      this.pendingMs = 0;
    }

    const activeId = this.stableId || top.id;
    const meta = GENRE_META[activeId];
    const ramp = clamp(this.activeMs / 2100, 0, 1);
    const confidence = clamp(probs[activeId] * (0.62 + 0.38 * ramp), 0.05, 0.97);
    const alternates: GenreAlternate[] = sorted
      .filter((entry) => entry.id !== activeId)
      .slice(0, 2)
      .map((entry) => ({
        id: entry.id,
        zh: GENRE_META[entry.id].zh,
        en: GENRE_META[entry.id].en,
        score: Math.round(entry.score * 1000) / 1000,
      }));

    this.snapshot = {
      id: activeId,
      zh: meta.zh,
      en: meta.en,
      confidence: Math.round(confidence * 1000) / 1000,
      alternates,
      updatedAt: now,
    };
    return this.snapshot;
  }
}
