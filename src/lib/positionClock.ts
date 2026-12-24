import type { MediaInfo } from '../types';

/**
 * Interpolates SMTC timeline positions between the ~650 ms system snapshots.
 * Large jumps are treated as seeks; small discrepancies are gently converged,
 * and stale raw positions never drag a playing timeline backwards.
 */
export class LivePositionClock {
  private trackKey = '';
  private anchorPos = 0;
  private anchorTime = 0;
  private rate = 0;
  private lastRaw = -1;

  reset(): void {
    this.trackKey = '';
    this.anchorPos = 0;
    this.anchorTime = 0;
    this.rate = 0;
    this.lastRaw = -1;
  }

  update(media: MediaInfo, now: number): void {
    const raw = Math.max(0, Number(media.positionMs) || 0);
    const playing = Boolean(media.isPlaying);
    const duration = Number(media.durationMs) || 0;

    if (media.trackKey !== this.trackKey) {
      this.trackKey = media.trackKey;
      this.anchorPos = raw;
      this.anchorTime = now;
      this.rate = playing ? 1 : 0;
      this.lastRaw = raw;
      return;
    }

    const oldRate = this.rate;
    const predicted = this.anchorPos + (now - this.anchorTime) * oldRate;

    if (!playing) {
      this.anchorPos = raw;
      this.anchorTime = now;
      this.rate = 0;
    } else if (oldRate === 0) {
      this.anchorPos = raw;
      this.anchorTime = now;
      this.rate = 1;
    } else {
      const diff = raw - predicted;
      const rawAdvanced = raw !== this.lastRaw;
      if (Math.abs(diff) > 2200) {
        // Seek detected.
        this.anchorPos = raw;
        this.anchorTime = now;
      } else if (rawAdvanced) {
        // Blend toward the reported position without visible stepping.
        this.anchorPos = Math.max(0, predicted + diff * 0.45);
        this.anchorTime = now;
      }
      this.rate = 1;
    }

    if (duration > 0 && playing && raw >= duration - 700) {
      this.anchorPos = duration;
      this.anchorTime = now;
      this.rate = 0;
    }
    this.lastRaw = raw;
  }

  position(now: number, durationMs: number): number {
    const raw = this.anchorPos + (now - this.anchorTime) * this.rate;
    const max = durationMs > 0 ? durationMs : raw;
    return Math.max(0, Math.min(max, raw));
  }
}
