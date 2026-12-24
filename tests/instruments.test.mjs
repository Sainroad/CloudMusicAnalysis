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
