import { describe, expect, it } from 'vitest';
import { GENRE_META, GenreAnalyzer, classifyGenreFeatures } from '../src/audio/GenreAnalyzer';

const base = {
  sub: 0.2,
  lowMid: 0.26,
  mid: 0.23,
  presence: 0.17,
  air: 0.14,
  centroid: 0.62,
  flatness: 0.42,
  onset: 0.55,
  dynamics: 0.32,
  regularity: 0.78,
  energy: 0.65,
  bpm: 118,
  silent: false,
  dt: 1 / 30,
  now: 0,
};

const samples = {
  pop: { sub: 0.19, lowMid: 0.27, mid: 0.24, presence: 0.17, air: 0.12, centroid: 0.58, flatness: 0.38, onset: 0.52, dynamics: 0.3, regularity: 0.78, energy: 0.6, bpm: 112 },
  rock: { sub: 0.13, lowMid: 0.22, mid: 0.25, presence: 0.23, air: 0.17, centroid: 0.68, flatness: 0.6, onset: 0.68, dynamics: 0.34, regularity: 0.76, energy: 0.74, bpm: 132 },
  disco: { sub: 0.22, lowMid: 0.24, mid: 0.2, presence: 0.17, air: 0.17, centroid: 0.64, flatness: 0.42, onset: 0.76, dynamics: 0.26, regularity: 0.9, energy: 0.74, bpm: 121 },
  electronic: { sub: 0.24, lowMid: 0.21, mid: 0.19, presence: 0.18, air: 0.18, centroid: 0.71, flatness: 0.46, onset: 0.72, dynamics: 0.24, regularity: 0.9, energy: 0.74, bpm: 128 },
  hiphop: { sub: 0.31, lowMid: 0.27, mid: 0.19, presence: 0.13, air: 0.1, centroid: 0.46, flatness: 0.33, onset: 0.45, dynamics: 0.29, regularity: 0.82, energy: 0.62, bpm: 88 },
  jazz: { sub: 0.1, lowMid: 0.3, mid: 0.29, presence: 0.19, air: 0.12, centroid: 0.57, flatness: 0.29, onset: 0.5, dynamics: 0.66, regularity: 0.52, energy: 0.48, bpm: 112 },
  classical: { sub: 0.08, lowMid: 0.32, mid: 0.32, presence: 0.18, air: 0.1, centroid: 0.52, flatness: 0.23, onset: 0.24, dynamics: 0.82, regularity: 0.4, energy: 0.44, bpm: 0 },
  metal: { sub: 0.18, lowMid: 0.25, mid: 0.22, presence: 0.22, air: 0.13, centroid: 0.72, flatness: 0.68, onset: 0.84, dynamics: 0.23, regularity: 0.84, energy: 0.82, bpm: 152 },
  folk: { sub: 0.07, lowMid: 0.3, mid: 0.33, presence: 0.2, air: 0.1, centroid: 0.49, flatness: 0.25, onset: 0.34, dynamics: 0.6, regularity: 0.66, energy: 0.42, bpm: 94 },
};

function topGenre(input) {
  const { probs } = classifyGenreFeatures({ ...base, ...input });
  return Object.entries(probs).sort((a, b) => b[1] - a[1])[0][0];
}

describe('GenreAnalyzer', () => {
  it('covers the expected genre catalogue', () => {
    expect(Object.keys(GENRE_META)).toEqual(
      expect.arrayContaining(['rock', 'disco', 'jazz', 'pop', 'electronic', 'hiphop', 'classical', 'metal', 'folk']),
    );
  });

  it.each(Object.keys(samples))('classifies a %s-like feature profile', (genre) => {
    expect(topGenre(samples[genre])).toBe(genre);
  });

  it('smooths over time and only switches after a stable challenger', () => {
    const analyzer = new GenreAnalyzer();
    let t = 0;
    let snapshot = analyzer.snapshotState();
    for (let i = 0; i < 120; i++) {
      t += 33;
      snapshot = analyzer.update({ ...base, ...samples.disco, now: t });
    }
    expect(snapshot.id).toBe('disco');
    expect(snapshot.confidence).toBeGreaterThan(0.35);
    expect(snapshot.alternates).toHaveLength(2);

    // A brief one-second blip should not immediately take over the label.
    for (let i = 0; i < 18; i++) {
      t += 33;
      snapshot = analyzer.update({ ...base, ...samples.rock, now: t });
    }
    expect(snapshot.id).toBe('disco');

    // Sustained rock eventually wins.
    for (let i = 0; i < 90; i++) {
      t += 33;
      snapshot = analyzer.update({ ...base, ...samples.rock, now: t });
    }
    expect(snapshot.id).toBe('rock');
  });

  it('resets to idle after sustained silence', () => {
    const analyzer = new GenreAnalyzer();
    let t = 0;
    let snapshot = analyzer.snapshotState();
    for (let i = 0; i < 60; i++) {
      t += 33;
      snapshot = analyzer.update({ ...base, ...samples.jazz, now: t });
    }
    expect(snapshot.id).toBe('jazz');
    for (let i = 0; i < 60; i++) {
      t += 33;
      snapshot = analyzer.update({ ...base, silent: true, energy: 0, now: t });
    }
    expect(snapshot.id).toBe('unknown');
  });
});
