import { clamp } from '../lib/format';
import { GenreAnalyzer, IDLE_GENRE, type GenreSnapshot } from './GenreAnalyzer';

export interface RhythmFeatures {
  source: 'loopback' | 'demo' | 'none';
  active: boolean;
  silent: boolean;
  energy: number;
  bass: number;
  lowMid: number;
  mid: number;
  high: number;
  beat: number;
  bpm: number;
  spectrum: number[];
  genre: GenreSnapshot;
  updatedAt: number;
}

export const SPECTRUM_BARS = 24;

export const IDLE_FEATURES: RhythmFeatures = {
  source: 'none',
  active: false,
  silent: true,
  energy: 0,
  bass: 0,
  lowMid: 0,
  mid: 0,
  high: 0,
  beat: 0,
  bpm: 0,
  spectrum: new Array(SPECTRUM_BARS).fill(0),
  genre: IDLE_GENRE,
  updatedAt: 0,
};

const SMOOTH_BASS = [0.04, 0.17] as const;
const SMOOTH_LOW_MID = [0.055, 0.2] as const;
const SMOOTH_MID = [0.05, 0.2] as const;
const SMOOTH_HIGH = [0.025, 0.12] as const;

function approach(current: number, target: number, riseTau: number, fallTau: number, dt: number): number {
  const tau = target > current ? riseTau : fallTau;
  return current + (target - current) * (1 - Math.exp(-dt / tau));
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export type AudioCaptureState = 'idle' | 'starting' | 'running' | 'error';

export interface RhythmEngineCallbacks {
  onStateChange?: (state: AudioCaptureState, message?: string) => void;
}

/**
 * Captures Windows system output through Electron's loopback display-media handler and
 * exposes smoothed multi-band energy, a log spectrum, onset pulses and estimated BPM.
 */
export class RhythmEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private sink: GainNode | null = null;
  private freqData: Uint8Array | null = null;
  private timeData: Float32Array | null = null;
  private prevFreq: Float32Array | null = null;
  private sampleRate = 48000;
  private binHz = 23.4375;

  private lastTick = 0;
  private bass = 0;
  private lowMid = 0;
  private mid = 0;
  private high = 0;
  private energy = 0;
  private beat = 0;
  private bpm = 0;
  private spectrum = new Array<number>(SPECTRUM_BARS).fill(0);

  private genreAnalyzer = new GenreAnalyzer();
  private genre: GenreSnapshot = IDLE_GENRE;
  private weightedBands = { sub: 0.2, lowMid: 0.27, mid: 0.24, presence: 0.17, air: 0.12 };
  private centroidNorm = 0.56;
  private flatnessNorm = 0.36;
  private onsetDensity = 0.45;
  private energyDynamics = 0.32;
  private beatRegularity = 0.6;
  private fluxHistory: number[] = [];
  private fluxOnsets: number[] = [];
  private lastFluxOnsetAt = 0;
  private energyHistory: number[] = [];

  private lowHistory: number[] = [];
  private prevLowSignal = 0;
  private lastBeatAt = 0;
  private beatIntervals: number[] = [];
  private quietSince = 0;
  private silent = true;
  private running = false;
  private starting = false;

  private callbacks: RhythmEngineCallbacks;
  private features: RhythmFeatures = { ...IDLE_FEATURES, spectrum: [...IDLE_FEATURES.spectrum] };

  constructor(callbacks: RhythmEngineCallbacks = {}) {
    this.callbacks = callbacks;
  }

  get isRunning(): boolean {
    return this.running;
  }

  async start(): Promise<void> {
    if (this.running) return;
    if (this.starting) throw new Error('CAPTURE_BUSY');
    this.starting = true;
    this.callbacks.onStateChange?.('starting');
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error('LOOPBACK_UNSUPPORTED');
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        } as MediaTrackConstraints,
      });
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks.length) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error('NO_AUDIO_TRACK');
      }
      // Only the system audio loopback track is needed.
      stream.getVideoTracks().forEach((track) => track.stop());

      const ctx = new AudioContext({ latencyHint: 'interactive' });
      await ctx.resume().catch(() => undefined);
      const source = ctx.createMediaStreamSource(new MediaStream(audioTracks));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.68;
      analyser.minDecibels = -90;
      analyser.maxDecibels = -20;
      const sink = ctx.createGain();
      sink.gain.value = 0;
      source.connect(analyser);
      analyser.connect(sink);
      sink.connect(ctx.destination);

      this.ctx = ctx;
      this.analyser = analyser;
      this.stream = stream;
      this.source = source;
      this.sink = sink;
      this.sampleRate = ctx.sampleRate || 48000;
      this.binHz = this.sampleRate / analyser.fftSize;
      this.freqData = new Uint8Array(analyser.frequencyBinCount);
      this.timeData = new Float32Array(analyser.fftSize);
      this.prevFreq = new Float32Array(analyser.frequencyBinCount);
      this._resetAnalysis();
      this.running = true;

      const track = audioTracks[0];
      track.addEventListener('ended', () => {
        if (this.running) {
          this.running = false;
          this.callbacks.onStateChange?.('error', '系统声轨采集已结束');
        }
      });
      this.callbacks.onStateChange?.('running');
    } catch (error) {
      this._teardown();
      const err = error as Error;
      const wrapped = new Error(err?.message || 'CAPTURE_FAILED');
      wrapped.name = err?.name || 'Error';
      this.callbacks.onStateChange?.('error', wrapped.message);
      throw wrapped;
    } finally {
      this.starting = false;
    }
  }

  stop(): void {
    this.running = false;
    this._teardown();
    this._resetAnalysis();
    this.features = { ...IDLE_FEATURES, spectrum: [...IDLE_FEATURES.spectrum] };
    this.callbacks.onStateChange?.('idle');
  }

  private _teardown(): void {
    try {
      this.stream?.getTracks().forEach((track) => track.stop());
      this.source?.disconnect();
      this.analyser?.disconnect();
      this.sink?.disconnect();
      if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close().catch(() => undefined);
    } catch {
      // Ignore teardown errors.
    }
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.sink = null;
    this.ctx = null;
    this.freqData = null;
    this.timeData = null;
    this.prevFreq = null;
  }

  private _resetAnalysis(): void {
    this.lastTick = 0;
    this.bass = 0;
    this.lowMid = 0;
    this.mid = 0;
    this.high = 0;
    this.energy = 0;
    this.beat = 0;
    this.bpm = 0;
    this.spectrum.fill(0);
    this.weightedBands = { sub: 0.2, lowMid: 0.27, mid: 0.24, presence: 0.17, air: 0.12 };
    this.centroidNorm = 0.56;
    this.flatnessNorm = 0.36;
    this.onsetDensity = 0.45;
    this.energyDynamics = 0.32;
    this.beatRegularity = 0.6;
    this.fluxHistory = [];
    this.fluxOnsets = [];
    this.lastFluxOnsetAt = 0;
    this.energyHistory = [];
    this.genreAnalyzer.reset();
    this.genre = IDLE_GENRE;
    this.lowHistory = [];
    this.prevLowSignal = 0;
    this.lastBeatAt = 0;
    this.beatIntervals = [];
    this.quietSince = 0;
    this.silent = true;
  }

  private _bandRms(loHz: number, hiHz: number): number {
    if (!this.freqData) return 0;
    const total = this.freqData.length;
    const start = Math.max(1, Math.round(loHz / this.binHz));
    const end = Math.min(total - 1, Math.max(start, Math.round(hiHz / this.binHz)));
    let sum = 0;
    let count = 0;
    for (let i = start; i <= end; i++) {
      const v = this.freqData[i] / 255;
      sum += v * v;
      count++;
    }
    return Math.sqrt(sum / Math.max(1, count));
  }

  tick(now: number): RhythmFeatures {
    const analyser = this.analyser;
    const freqData = this.freqData;
    const timeData = this.timeData;
    const prevFreq = this.prevFreq;
    if (!this.running || !analyser || !freqData || !timeData || !prevFreq) {
      return this.features;
    }

    const dt = this.lastTick ? clamp((now - this.lastTick) / 1000, 0.008, 0.085) : 1 / 60;
    this.lastTick = now;

    analyser.getByteFrequencyData(freqData);
    analyser.getFloatTimeDomainData(timeData);

    // Raw band energies with modest gains to compensate for natural high-frequency roll-off.
    const bassRaw = clamp(this._bandRms(28, 160) * 1.32);
    const lowMidRaw = clamp(this._bandRms(160, 520) * 1.46);
    const midRaw = clamp(this._bandRms(520, 2200) * 1.62);
    const highRaw = clamp(this._bandRms(2200, 9500) * 2.15);

    this.bass = approach(this.bass, bassRaw, SMOOTH_BASS[0], SMOOTH_BASS[1], dt);
    this.lowMid = approach(this.lowMid, lowMidRaw, SMOOTH_LOW_MID[0], SMOOTH_LOW_MID[1], dt);
    this.mid = approach(this.mid, midRaw, SMOOTH_MID[0], SMOOTH_MID[1], dt);
    this.high = approach(this.high, highRaw, SMOOTH_HIGH[0], SMOOTH_HIGH[1], dt);
    this.energy = approach(
      this.energy,
      clamp(this.bass * 0.44 + this.lowMid * 0.2 + this.mid * 0.23 + this.high * 0.13),
      0.07,
      0.28,
      dt,
    );

    // Logarithmic spectrum bars, 40 Hz -> 14 kHz.
    const minF = 40;
    const maxF = 14000;
    for (let k = 0; k < SPECTRUM_BARS; k++) {
      const f0 = minF * Math.pow(maxF / minF, k / SPECTRUM_BARS);
      const f1 = minF * Math.pow(maxF / minF, (k + 1) / SPECTRUM_BARS);
      const raw = this._bandRms(f0, Math.max(f0 * 1.15, f1));
      const gain = 1.42 + (k / (SPECTRUM_BARS - 1)) * 0.95;
      const target = clamp(Math.pow(raw * gain, 0.88));
      this.spectrum[k] = approach(this.spectrum[k], target, 0.035, 0.16, dt);
    }

    // Positive spectral flux as a secondary onset cue.
    let flux = 0;
    const fluxBins = Math.min(freqData.length - 1, Math.round(6500 / this.binHz));
    for (let i = 1; i <= fluxBins; i++) {
      const diff = freqData[i] - prevFreq[i];
      if (diff > 0) flux += diff;
      prevFreq[i] = freqData[i];
    }
    const fluxNorm = clamp(flux / (255 * fluxBins) * 7.5);

    // Loudness / silence gate from time-domain RMS.
    let rms = 0;
    for (let i = 0; i < timeData.length; i += 4) rms += timeData[i] * timeData[i];
    rms = Math.sqrt(rms / Math.ceil(timeData.length / 4));
    if (rms < 0.0022) {
      if (!this.quietSince) this.quietSince = now;
      if (now - this.quietSince > 420) this.silent = true;
    } else {
      this.quietSince = 0;
      this.silent = false;
    }

    // Beat pulse decay.
    this.beat *= Math.exp(-dt * 5.0);
    if (this.beat < 0.001) this.beat = 0;

    if (!this.silent) {
      const lowSignal = bassRaw * 0.7 + lowMidRaw * 0.3;
      const history = this.lowHistory;
      if (history.length >= 20) {
        const mean = history.reduce((a, b) => a + b, 0) / history.length;
        const variance = history.reduce((a, b) => a + (b - mean) * (b - mean), 0) / history.length;
        const std = Math.sqrt(variance);
        const threshold = mean + Math.max(0.034, std * 1.18 + 0.008);
        const rising = lowSignal - this.prevLowSignal > 0.02;
        const strongEnough = lowSignal > 0.105;
        const onset = lowSignal > threshold && rising && strongEnough;
        const refractory = now - this.lastBeatAt > 215;
        if (onset && (refractory || !this.lastBeatAt)) {
          this._triggerBeat(now, lowSignal, mean, std, fluxNorm);
        }
      }
      history.push(lowSignal);
      if (history.length > 78) history.shift();
      this.prevLowSignal = lowSignal;
    } else {
      this.lowHistory = [];
      this.prevLowSignal = 0;
      this.lastBeatAt = 0;
      this.beatIntervals = [];
      if (this.bpm > 0) this.bpm = this.bpm < 0.4 ? 0 : this.bpm * 0.94;
    }

    if (this.lastBeatAt && now - this.lastBeatAt > 6000 && this.bpm > 0) {
      this.bpm = this.bpm < 0.4 ? 0 : this.bpm * 0.985;
    }

    this._updateGenre(now, dt, fluxNorm);

    this.features = {
      source: 'loopback',
      active: true,
      silent: this.silent,
      energy: clamp(this.energy),
      bass: clamp(this.bass),
      lowMid: clamp(this.lowMid),
      mid: clamp(this.mid),
      high: clamp(this.high),
      beat: clamp(this.beat),
      bpm: Math.round(this.bpm),
      spectrum: this.spectrum,
      genre: this.genre,
      updatedAt: now,
    };
    return this.features;
  }

  /**
   * Extracts extra descriptors for real-time genre estimation: weighted band
   * balance, spectral centroid, spectral flatness, transient onset density and
   * loudness dynamics. All smoothing happens here before the genre analyzer.
   */
  private _updateGenre(now: number, dt: number, fluxNorm: number): void {
    const freqData = this.freqData;
    if (!freqData) return;
    const silent = this.silent;

    if (!silent) {
      const subRaw = this._bandRms(25, 90) * 0.92;
      const lowRaw = this._bandRms(90, 420) * 1.18;
      const midRaw = this._bandRms(420, 2000) * 1.5;
      const presRaw = this._bandRms(2000, 5200) * 1.95;
      const airRaw = this._bandRms(5200, 12000) * 2.7;
      const total = subRaw + lowRaw + midRaw + presRaw + airRaw;
      if (total > 0.001) {
        this.weightedBands.sub = approach(this.weightedBands.sub, subRaw / total, 0.45, 1.05, dt);
        this.weightedBands.lowMid = approach(this.weightedBands.lowMid, lowRaw / total, 0.45, 1.05, dt);
        this.weightedBands.mid = approach(this.weightedBands.mid, midRaw / total, 0.45, 1.05, dt);
        this.weightedBands.presence = approach(this.weightedBands.presence, presRaw / total, 0.45, 1.05, dt);
        this.weightedBands.air = approach(this.weightedBands.air, airRaw / total, 0.45, 1.05, dt);
      }

      // Spectral centroid / flatness over 60 Hz – 11 kHz.
      let weightedHz = 0;
      let weight = 0;
      let logSum = 0;
      let arithSum = 0;
      let count = 0;
      const startBin = Math.max(1, Math.round(60 / this.binHz));
      const endBin = Math.min(freqData.length - 1, Math.round(11000 / this.binHz));
      for (let i = startBin; i <= endBin; i++) {
        const v = freqData[i] / 255;
        const hz = i * this.binHz;
        weightedHz += hz * v;
        weight += v;
        const m = v + 0.03;
        logSum += Math.log(m);
        arithSum += m;
        count++;
      }
      if (weight > 0.35 && count > 10) {
        const centroidHz = weightedHz / weight;
        const cNorm = clamp(Math.log(Math.max(60, centroidHz) / 80) / Math.log(12000 / 80));
        const flatRaw = Math.exp(logSum / count) / (arithSum / count);
        const fNorm = clamp((flatRaw - 0.18) / 0.62);
        this.centroidNorm = approach(this.centroidNorm, cNorm, 0.35, 0.85, dt);
        this.flatnessNorm = approach(this.flatnessNorm, fNorm, 0.45, 1.0, dt);
      }

      // Onset density from positive spectral-flux peaks (last 4.5 seconds).
      const fh = this.fluxHistory;
      if (fh.length >= 14) {
        let mean = 0;
        for (let i = 0; i < fh.length; i++) mean += fh[i];
        mean /= fh.length;
        let variance = 0;
        for (let i = 0; i < fh.length; i++) variance += (fh[i] - mean) * (fh[i] - mean);
        const std = Math.sqrt(variance / fh.length);
        const threshold = mean + Math.max(0.018, std * 0.95);
        if (fluxNorm > threshold && fluxNorm > 0.045 && now - this.lastFluxOnsetAt > 95) {
          this.lastFluxOnsetAt = now;
          this.fluxOnsets.push(now);
        }
      }
      fh.push(fluxNorm);
      if (fh.length > 70) fh.shift();
      while (this.fluxOnsets.length && now - this.fluxOnsets[0] > 4500) this.fluxOnsets.shift();
      const onsetTarget = clamp(this.fluxOnsets.length / 4.5 / 6.5, 0, 1);
      this.onsetDensity = approach(this.onsetDensity, onsetTarget, 0.55, 1.1, dt);

      // Loudness dynamics over roughly the last 5 seconds.
      const eh = this.energyHistory;
      eh.push(this.energy);
      if (eh.length > 300) eh.shift();
      if (eh.length >= 60) {
        let mean = 0;
        for (let i = 0; i < eh.length; i++) mean += eh[i];
        mean /= eh.length;
        let variance = 0;
        for (let i = 0; i < eh.length; i++) variance += (eh[i] - mean) * (eh[i] - mean);
        const cv = Math.sqrt(variance / eh.length) / (mean + 0.025);
        const dynTarget = clamp((cv - 0.08) / 0.42, 0, 1);
        this.energyDynamics = approach(this.energyDynamics, dynTarget, 0.8, 1.6, dt);
      }
    } else {
      this.fluxHistory = [];
      this.fluxOnsets = [];
      this.lastFluxOnsetAt = 0;
      this.energyHistory = [];
      this.beatRegularity = approach(this.beatRegularity, 0.55, 0.9, 1.7, dt);
    }

    this.genre = this.genreAnalyzer.update({
      sub: this.weightedBands.sub,
      lowMid: this.weightedBands.lowMid,
      mid: this.weightedBands.mid,
      presence: this.weightedBands.presence,
      air: this.weightedBands.air,
      centroid: this.centroidNorm,
      flatness: this.flatnessNorm,
      onset: this.onsetDensity,
      dynamics: this.energyDynamics,
      regularity: this.beatRegularity,
      energy: this.energy,
      bpm: Math.round(this.bpm),
      silent,
      dt,
      now,
    });
  }

  private _triggerBeat(now: number, signal: number, mean: number, std: number, fluxNorm: number): void {
    if (this.lastBeatAt > 0) {
      const interval = now - this.lastBeatAt;
      if (interval >= 260 && interval <= 1050) {
        this.beatIntervals.push(interval);
        if (this.beatIntervals.length > 9) this.beatIntervals.shift();
        let est = 60000 / median(this.beatIntervals);
        if (est > 0) {
          while (est < 72) est *= 2;
          while (est > 176) est /= 2;
          this.bpm = this.bpm > 0 ? this.bpm + (est - this.bpm) * 0.2 : est;
        }
        if (this.beatIntervals.length >= 3) {
          const meanInt = this.beatIntervals.reduce((sum, value) => sum + value, 0) / this.beatIntervals.length;
          const variance = this.beatIntervals.reduce((sum, value) => sum + (value - meanInt) * (value - meanInt), 0) / this.beatIntervals.length;
          const cv = Math.sqrt(variance) / Math.max(1, meanInt);
          const target = clamp(1 - cv * 2.2, 0, 1);
          this.beatRegularity += (target - this.beatRegularity) * 0.25;
        }
      }
    }
    this.lastBeatAt = now;
    const strength = clamp((signal - mean) / (std * 2.6 + 0.055) + fluxNorm * 0.18, 0, 1);
    this.beat = Math.max(this.beat, 0.74 + strength * 0.26);
  }
}
