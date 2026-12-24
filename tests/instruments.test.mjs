import { describe, expect, it } from 'vitest';
import {
  INSTRUMENTS,
  INSTRUMENT_INDEX,
  InstrumentAnalyzer,
  estimateInstrumentLevels,
} from '../src/audio/InstrumentAnalyzer';

const base = {
  sub: 0.19,
  lowMid: 0.27,
  mid: 0.24,
  presence: 0.17,
  air: 0.12,
  centroid: 0.58,
  flatness: 0.38,
  onset: 0.52,
  dynamics: 0.3,
  energy: 0.6,
  beat: 0.35,
  lowAttack: 0.15,
  midAttack: 0.12,
  highAttack: 0.1,
  silent: false,
};

function topInstrument(input) {
  const levels = estimateInstrumentLevels({ ...base, ...input });
  let best = 0;
  for (let i = 1; i < levels.length; i++) {
    if (levels[i] > levels[best]) best = i;
  }
  return { id: INSTRUMENTS[best].id, level: levels[best], levels };
}

describe('InstrumentAnalyzer', () => {
  it('exposes a fixed eight-instrument catalogue with unique ids', () => {
    expect(INSTRUMENTS).toHaveLength(8);
    expect(new Set(INSTRUMENTS.map((item) => item.id)).size).toBe(8);
    expect(INSTRUMENT_INDEX.vocal).toBe(INSTRUMENTS.length - 1);
  });

  it('favours kick on a low-end transient hit', () => {
    const { id } = topInstrument({
      sub: 0.42,
      lowMid: 0.34,
      mid: 0.1,
      presence: 0.08,
      air: 0.06,
      centroid: 0.3,
      flatness: 0.25,
      energy: 0.8,
      beat: 0.95,
      lowAttack: 0.9,
      midAttack: 0.1,
      highAttack: 0.05,
    });
    expect(id).toBe('kick');
  });

  it('favours bass over kick when low energy is sustained without a strong attack', () => {
    const { id } = topInstrument({
      sub: 0.4,
      lowMid: 0.4,
      mid: 0.1,
      presence: 0.05,
      air: 0.05,
      centroid: 0.18,
      flatness: 0.2,
      dynamics: 0.1,
      onset: 0.2,
      energy: 0.7,
      beat: 0.12,
      lowAttack: 0.05,
      midAttack: 0.05,
      highAttack: 0.04,
    });
    expect(id).toBe('bass');
  });

  it('favours piano over bass for a soft piano passage with low-mid fundamentals', () => {
    const { id, levels } = topInstrument({
      sub: 0.22,
      lowMid: 0.29,
      mid: 0.36,
      presence: 0.11,
      air: 0.02,
      centroid: 0.5,
      flatness: 0.28,
      onset: 0.42,
      dynamics: 0.38,
      energy: 0.55,
      beat: 0.35,
      lowAttack: 0.32,
      midAttack: 0.22,
      highAttack: 0.03,
    });
    expect(id).toBe('piano');
    expect(levels[INSTRUMENT_INDEX.piano]).toBeGreaterThan(levels[INSTRUMENT_INDEX.bass] + 0.15);
  });

  it('favours piano for a brighter piano passage without mistaking attacks for drums', () => {
    const { id, levels } = topInstrument({
      sub: 0.14,
      lowMid: 0.24,
      mid: 0.33,
      presence: 0.2,
      air: 0.09,
      centroid: 0.64,
      flatness: 0.3,
      onset: 0.5,
      dynamics: 0.4,
      energy: 0.6,
      beat: 0.4,
      lowAttack: 0.22,
      midAttack: 0.34,
      highAttack: 0.08,
    });
    expect(id).toBe('piano');
    expect(levels[INSTRUMENT_INDEX.piano]).toBeGreaterThan(levels[INSTRUMENT_INDEX.bass]);
    expect(levels[INSTRUMENT_INDEX.piano]).toBeGreaterThan(levels[INSTRUMENT_INDEX.kick]);
    expect(levels[INSTRUMENT_INDEX.piano]).toBeGreaterThan(levels[INSTRUMENT_INDEX.snare]);
  });

  it('favours piano on a darker low-register piano passage with weak highs', () => {
    const { id, levels } = topInstrument({
      sub: 0.26,
      lowMid: 0.31,
      mid: 0.27,
      presence: 0.07,
      air: 0.01,
      centroid: 0.45,
      flatness: 0.35,
      onset: 0.4,
      dynamics: 0.35,
      energy: 0.5,
      beat: 0.3,
      lowAttack: 0.4,
      midAttack: 0.1,
      highAttack: 0.02,
    });
    expect(id).toBe('piano');
    expect(levels[INSTRUMENT_INDEX.piano]).toBeGreaterThan(levels[INSTRUMENT_INDEX.bass]);
  });

  it('keeps piano on top and snare low for a drumless piano/vocal ballad', () => {
    const { id, levels } = topInstrument({
      sub: 0.24,
      lowMid: 0.3,
      mid: 0.31,
      presence: 0.13,
      air: 0.05,
      centroid: 0.5,
      flatness: 0.62,
      onset: 0.38,
      dynamics: 0.32,
      energy: 0.55,
      beat: 0.38,
      lowAttack: 0.22,
      midAttack: 0.18,
      highAttack: 0.08,
    });
    expect(id).toBe('piano');
    expect(levels[INSTRUMENT_INDEX.snare]).toBeLessThan(levels[INSTRUMENT_INDEX.piano] - 0.25);
    expect(levels[INSTRUMENT_INDEX.kick]).toBeLessThan(levels[INSTRUMENT_INDEX.piano]);
    expect(levels[INSTRUMENT_INDEX.synth]).toBeLessThan(levels[INSTRUMENT_INDEX.piano]);
  });

  it('keeps piano above snare and pad in a brighter piano + vocal + pad mix', () => {
    const { id, levels } = topInstrument({
      sub: 0.2,
      lowMid: 0.28,
      mid: 0.32,
      presence: 0.16,
      air: 0.07,
      centroid: 0.56,
      flatness: 0.68,
      onset: 0.4,
      dynamics: 0.3,
      energy: 0.6,
      beat: 0.35,
      lowAttack: 0.18,
      midAttack: 0.2,
      highAttack: 0.12,
    });
    expect(id).toBe('piano');
    expect(levels[INSTRUMENT_INDEX.snare]).toBeLessThan(levels[INSTRUMENT_INDEX.piano]);
    expect(levels[INSTRUMENT_INDEX.synth]).toBeLessThan(levels[INSTRUMENT_INDEX.piano]);
  });

  it('suppresses piano in a bright synth-led club mix', () => {
    const { id, levels } = topInstrument({
      sub: 0.24,
      lowMid: 0.26,
      mid: 0.16,
      presence: 0.2,
      air: 0.16,
      centroid: 0.7,
      flatness: 0.45,
      onset: 0.55,
      dynamics: 0.3,
      energy: 0.75,
      beat: 0.75,
      lowAttack: 0.5,
      midAttack: 0.25,
      highAttack: 0.35,
    });
    expect(id).not.toBe('piano');
    expect(levels[INSTRUMENT_INDEX.piano]).toBeLessThan(0.1);
    expect(levels[INSTRUMENT_INDEX.synth]).toBeGreaterThan(0.35);
  });

  it('keeps a warm piano ballad clearly piano-led with low drum levels', () => {
    const { id, levels } = topInstrument({
      sub: 0.23,
      lowMid: 0.29,
      mid: 0.3,
      presence: 0.1,
      air: 0.08,
      centroid: 0.5,
      flatness: 0.5,
      onset: 0.4,
      dynamics: 0.32,
      energy: 0.55,
      beat: 0.4,
      lowAttack: 0.25,
      midAttack: 0.2,
      highAttack: 0.1,
    });
    expect(id).toBe('piano');
    expect(levels[INSTRUMENT_INDEX.piano]).toBeGreaterThan(levels[INSTRUMENT_INDEX.kick] + 0.15);
    expect(levels[INSTRUMENT_INDEX.piano]).toBeGreaterThan(levels[INSTRUMENT_INDEX.snare] + 0.2);
    expect(levels[INSTRUMENT_INDEX.piano]).toBeGreaterThan(levels[INSTRUMENT_INDEX.synth] + 0.2);
  });

  it('still favours snare on a genuine broadband percussive hit', () => {
    const { id } = topInstrument({
      sub: 0.12,
      lowMid: 0.2,
      mid: 0.3,
      presence: 0.25,
      air: 0.15,
      centroid: 0.66,
      flatness: 0.55,
      onset: 0.72,
      dynamics: 0.3,
      energy: 0.7,
      beat: 0.6,
      lowAttack: 0.25,
      midAttack: 0.7,
      highAttack: 0.58,
    });
    expect(id).toBe('snare');
  });

  it('favours hi-hat on bright high-frequency transients', () => {
    const { id } = topInstrument({
      sub: 0.04,
      lowMid: 0.07,
      mid: 0.1,
      presence: 0.3,
      air: 0.34,
      centroid: 0.82,
      flatness: 0.5,
      onset: 0.7,
      energy: 0.7,
      beat: 0.4,
      lowAttack: 0.05,
      midAttack: 0.15,
      highAttack: 0.9,
    });
    expect(id).toBe('hihat');
  });

  it('favours synth on a steady ambient pad', () => {
    const { id } = topInstrument({
      sub: 0.05,
      lowMid: 0.09,
      mid: 0.18,
      presence: 0.3,
      air: 0.32,
      centroid: 0.78,
      flatness: 0.32,
      onset: 0.2,
      dynamics: 0.12,
      energy: 0.55,
      beat: 0.1,
      lowAttack: 0.05,
      midAttack: 0.05,
      highAttack: 0.05,
    });
    expect(id).toBe('synth');
  });

  it('favours vocal when mid/presence energy rides on strong loudness dynamics', () => {
    const { id } = topInstrument({
      sub: 0.08,
      lowMid: 0.26,
      mid: 0.32,
      presence: 0.22,
      air: 0.09,
      centroid: 0.52,
      flatness: 0.24,
      onset: 0.45,
      dynamics: 0.66,
      energy: 0.55,
      beat: 0.25,
      lowAttack: 0.1,
      midAttack: 0.15,
      highAttack: 0.05,
    });
    expect(id).toBe('vocal');
  });

  it('returns zeros while silent and after reset', () => {
    const levels = estimateInstrumentLevels({ ...base, silent: true });
    expect(levels.every((v) => v === 0)).toBe(true);

    const analyzer = new InstrumentAnalyzer();
    const loud = estimateInstrumentLevels(base);
    for (let i = 0; i < 12; i++) analyzer.update(loud, 1 / 30, i * 33);
    expect(analyzer.snapshotState().topId).not.toBeNull();
    const reset = analyzer.reset(100);
    expect(reset.topId).toBeNull();
    expect(reset.levels.every((v) => v === 0)).toBe(true);
  });

  it('smooths activation levels and drops below the active threshold when sound stops', () => {
    const analyzer = new InstrumentAnalyzer();
    const targets = new Array(INSTRUMENTS.length).fill(0);
    targets[INSTRUMENT_INDEX.bass] = 0.9;
    let snapshot = analyzer.snapshotState();
    let t = 0;
    for (let i = 0; i < 4; i++) {
      t += 33;
      snapshot = analyzer.update(targets, 0.033, t);
    }
    const early = snapshot.levels[INSTRUMENT_INDEX.bass];
    expect(early).toBeGreaterThan(0.15);
    expect(early).toBeLessThan(0.9);

    for (let i = 0; i < 90; i++) {
      t += 33;
      snapshot = analyzer.update(targets, 0.033, t);
    }
    expect(snapshot.levels[INSTRUMENT_INDEX.bass]).toBeGreaterThan(0.85);
    expect(snapshot.topId).toBe('bass');

    const zeros = new Array(INSTRUMENTS.length).fill(0);
    for (let i = 0; i < 240; i++) {
      t += 33;
      snapshot = analyzer.update(zeros, 0.033, t);
    }
    expect(snapshot.levels[INSTRUMENT_INDEX.bass]).toBeLessThan(0.02);
    expect(snapshot.topId).toBeNull();
  });
});
