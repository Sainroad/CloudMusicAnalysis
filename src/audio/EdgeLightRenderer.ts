import { clamp } from '../lib/format';
import { hexToRgb } from '../lib/sectionMeta';
import type { LightStyle } from '../types';
import type { RhythmFeatures } from './RhythmEngine';

export interface LightPalette {
  primary: string;
  secondary: string;
  accent?: string | null;
}

export interface LightRenderOptions {
  mode: 'idle' | 'playing' | 'paused';
  style: LightStyle;
  intensity: number;
  sensitivity: number;
  features: RhythmFeatures;
  segmentKey: string;
  palette: LightPalette;
}

type Rgb = [number, number, number];

interface LayerSpec {
  /** Base depth of the water band measured inward from the window edge. */
  base: number;
  amp: number;
  alpha: number;
  lambda: number;
  speed: number;
  phase: number;
  /** Strength of the luminous crest line at the wave boundary (0 hides it). */
  crest: number;
  bulgeFactor?: number;
}

interface StyleSpec {
  depth: number;
  bulge: number;
  rimWidth: number;
  rippleMax: number;
  rippleLife: number;
  beatRipple: number;
  layers: LayerSpec[];
}

interface Ripple {
  born: number;
  delay: number;
  life: number;
  strength: number;
  maxInset: number;
}

const TAU = Math.PI * 2;
const EDGE_PHASES = [0.35, 1.85, 3.4, 4.9];
const EDGE_SPINS = [1, -1, 1, -1];
const EDGE_TINTS = [0.32, 0.68, 0.22, 0.78];

const STYLE_SPECS: Record<LightStyle, StyleSpec> = {
  led: {
    depth: 1.0,
    bulge: 22,
    rimWidth: 1.5,
    rippleMax: 62,
    rippleLife: 900,
    beatRipple: 0.62,
    layers: [
      { base: 34, amp: 13, alpha: 0.2, lambda: 320, speed: 0.42, phase: 0.0, crest: 0 },
      { base: 22, amp: 13, alpha: 0.28, lambda: 240, speed: 0.62, phase: 1.7, crest: 0 },
      { base: 11, amp: 12, alpha: 0.4, lambda: 200, speed: 0.86, phase: 3.1, crest: 1, bulgeFactor: 1.0 },
    ],
  },
  neon: {
    depth: 0.86,
    bulge: 16,
    rimWidth: 1.25,
    rippleMax: 68,
    rippleLife: 1000,
    beatRipple: 0.56,
    layers: [
      { base: 20, amp: 10, alpha: 0.14, lambda: 280, speed: 0.52, phase: 0.4, crest: 0 },
      { base: 11, amp: 11, alpha: 0.3, lambda: 200, speed: 0.92, phase: 2.1, crest: 1, bulgeFactor: 1.0 },
      { base: 22, amp: 9, alpha: 0.23, lambda: 240, speed: 0.7, phase: 4.0, crest: 0.55, bulgeFactor: 0.9 },
    ],
  },
  soft: {
    depth: 1.25,
    bulge: 28,
    rimWidth: 2.3,
    rippleMax: 50,
    rippleLife: 1500,
    beatRipple: 0.7,
    layers: [
      { base: 46, amp: 16, alpha: 0.19, lambda: 420, speed: 0.3, phase: 0.2, crest: 0 },
      { base: 30, amp: 16, alpha: 0.25, lambda: 330, speed: 0.43, phase: 1.5, crest: 0, bulgeFactor: 1.05 },
      { base: 16, amp: 14, alpha: 0.32, lambda: 280, speed: 0.55, phase: 2.9, crest: 1, bulgeFactor: 1.15 },
    ],
  },
};

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp(t);
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

function rgba(rgb: Rgb, alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}

/**
 * Water-wave edge light. Instead of an LED bead strip, each of the four edges
 * grows layered translucent waves that swell toward the centre of the window.
 * Beats send rounded-rect ripples gliding inward and section changes release a
 * stronger ripple surge. Geometry follows the rounded shell rectangle.
 */
export class EdgeLightRenderer {
  private canvas: HTMLCanvasElement;
  private shell: HTMLElement;
  private ctx: CanvasRenderingContext2D | null;
  private rect = { x: 0, y: 0, w: 0, h: 0, r: 28 };
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private lastSegmentKey = '';
  private segmentAt = -10000;
  private ripples: Ripple[] = [];
  private lastBeatRippleAt = -10000;
  private lastAmbientAt = -10000;
  private primaryRgb: Rgb = [255, 122, 89];
  private secondaryRgb: Rgb = [255, 209, 102];
  private accentRgb: Rgb | null = null;
  private lastPaletteSig = '';

  constructor(canvas: HTMLCanvasElement, shell: HTMLElement) {
    this.canvas = canvas;
    this.shell = shell;
    this.ctx = canvas.getContext('2d');
    this.resize();
  }

  resize(): void {
    const stage = this.canvas.parentElement;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const shellRect = this.shell.getBoundingClientRect();
    const w = Math.max(1, Math.round(stageRect.width));
    const h = Math.max(1, Math.round(stageRect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w !== this.cssW || h !== this.cssH || dpr !== this.dpr) {
      this.cssW = w;
      this.cssH = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.rect = {
      x: shellRect.left - stageRect.left,
      y: shellRect.top - stageRect.top,
      w: shellRect.width,
      h: shellRect.height,
      r: Math.min(28, shellRect.width / 2, shellRect.height / 2),
    };
  }

  private _roundedPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    const radius = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.arcTo(x + w, y, x + w, y + radius, radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
    ctx.lineTo(x + radius, y + h);
    ctx.arcTo(x, y + h, x, y + h - radius, radius);
    ctx.lineTo(x, y + radius);
    ctx.arcTo(x, y, x + radius, y, radius);
    ctx.closePath();
  }

  private _spawnRipple(now: number, strength: number, life: number, maxInset: number, delay = 0): void {
    this.ripples.push({ born: now, delay, life, strength, maxInset });
    if (this.ripples.length > 10) this.ripples.splice(0, this.ripples.length - 10);
  }

  render(nowMs: number, options: LightRenderOptions): void {
    const ctx = this.ctx;
    const { x, y, w, h, r } = this.rect;
    if (!ctx || w < 20 || h < 20) return;
    const time = nowMs / 1000;
    const { mode, style, intensity, sensitivity, features, segmentKey, palette } = options;
    const spec = STYLE_SPECS[style] || STYLE_SPECS.led;

    const paletteSig = `${palette.primary}|${palette.secondary}|${palette.accent || ''}`;
    if (paletteSig !== this.lastPaletteSig) {
      this.lastPaletteSig = paletteSig;
      this.primaryRgb = hexToRgb(palette.primary);
      this.secondaryRgb = hexToRgb(palette.secondary);
      this.accentRgb = palette.accent ? hexToRgb(palette.accent) : null;
    }

    // Section changes release a wide, bright inward surge.
    if (segmentKey !== this.lastSegmentKey) {
      if (this.lastSegmentKey) {
        this.segmentAt = nowMs;
        this._spawnRipple(nowMs, 1.12, spec.rippleLife * 1.25, spec.rippleMax * 1.28, 0);
        this._spawnRipple(nowMs, 0.72, spec.rippleLife * 1.1, spec.rippleMax * 1.1, 150);
      }
      this.lastSegmentKey = segmentKey;
    }
    const segAge = nowMs - this.segmentAt;
    const segEnv = segAge >= 0 && segAge < 1500 ? Math.sin(clamp(segAge / 1500) * Math.PI) : 0;

    const live = mode === 'playing' && features.active && features.source !== 'none' && !features.silent;
    const reactive = live ? 1 : 0;
    const sens = 0.62 + sensitivity * 0.52;
    const bass = reactive ? clamp(features.bass * sens) : 0;
    const mid = reactive ? clamp(features.mid * sens) : 0;
    const high = reactive ? clamp(features.high * (0.76 + sensitivity * 0.34)) : 0;
    const energy = reactive ? clamp(features.energy * sens) : 0;
    const beat = reactive ? clamp(features.beat * (0.68 + sensitivity * 0.34)) : 0;
    const breath = 0.5 + 0.5 * Math.sin(time * 0.72);
    const calm = reactive ? 1 : 0.52;
    const speedFactor = reactive ? 1 : 0.55;

    const white: Rgb = [255, 250, 242];
    const primary = this.primaryRgb;
    const secondary = this.secondaryRgb;
    const accent = this.accentRgb;
    const accentMix = accent ? 0.08 + 0.2 * mid : 0;

    const master = reactive
      ? clamp(0.74 + 0.3 * intensity + 0.14 * energy + 0.2 * beat + 0.22 * segEnv, 0.5, 1.35)
      : clamp(0.42 + 0.3 * intensity + 0.08 * breath, 0.32, 0.82);
    const depthScale = spec.depth * (0.86 + 0.16 * intensity) * (reactive ? 1 + 0.36 * bass + 0.18 * beat : 1 + 0.06 * breath);
    const ampScale = (reactive ? 0.78 + 0.5 * bass + 0.42 * beat + 0.2 * energy : 0.62 + 0.1 * breath) * (0.8 + 0.3 * intensity);
    const bulgeScale = reactive ? 0.55 + 0.78 * bass + 0.68 * beat + 0.3 * segEnv : 0.36 + 0.16 * breath;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Soft aura hugging the window rim (outside the shell).
    const auraGrad = ctx.createLinearGradient(x, y, x + w, y + h);
    const auraA = mixRgb(primary, secondary, 0.35);
    const auraB = mixRgb(secondary, accent || primary, 0.4);
    auraGrad.addColorStop(0, rgba(auraA, 1));
    auraGrad.addColorStop(0.5, rgba(mixRgb(primary, secondary, 0.62), 1));
    auraGrad.addColorStop(1, rgba(auraB, 1));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    this._roundedPath(ctx, x, y, w, h, r);
    ctx.strokeStyle = auraGrad;
    ctx.globalAlpha = clamp(0.09 * master + 0.05 * beat, 0, 0.22);
    ctx.lineWidth = 20 + 10 * bass;
    ctx.stroke();
    ctx.globalAlpha = clamp(0.16 * master + 0.1 * beat, 0, 0.34);
    ctx.lineWidth = 7 + 3 * bass;
    ctx.stroke();
    ctx.restore();

    // Beat & ambient ripples spawn.
    if (reactive && beat > 0.5 && nowMs - this.lastBeatRippleAt > 250) {
      this._spawnRipple(
        nowMs,
        0.55 + 0.36 * beat,
        spec.rippleLife * (0.92 + 0.16 * energy),
        spec.rippleMax * (0.82 + 0.3 * bass),
        0,
      );
      this.lastBeatRippleAt = nowMs;
    }
    if (nowMs - this.lastAmbientAt > 3100) {
      if (this.lastAmbientAt > 0) {
        this._spawnRipple(nowMs, reactive ? 0.26 : 0.22, spec.rippleLife * 1.6, spec.rippleMax * 0.72, 0);
      }
      this.lastAmbientAt = nowMs;
    }
    const maxLife = spec.rippleLife * 1.6;
    this.ripples = this.ripples.filter((rip) => nowMs - rip.born - rip.delay < Math.max(rip.life, maxLife));

    // Everything below lives inside the rounded shell.
    ctx.save();
    this._roundedPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, Math.max(0, r - 0.5));
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';

    // Layered inward water bands on all four edges.
    for (let edge = 0; edge < 4; edge++) {
      const isHorizontal = edge < 2;
      const isTop = edge === 0;
      const isLeft = edge === 2;
      const len = isHorizontal ? w : h;
      const steps = Math.max(18, Math.min(46, Math.round(len / 20)));
      const spin = EDGE_SPINS[edge];
      const phaseBase = EDGE_PHASES[edge];

      let fillRgb = mixRgb(primary, secondary, EDGE_TINTS[edge]);
      if (accent && accentMix > 0) fillRgb = mixRgb(fillRgb, accent, accentMix);

      for (let li = 0; li < spec.layers.length; li++) {
        const layer = spec.layers[li];
        const baseDepth = layer.base * depthScale;
        const amp = layer.amp * ampScale;
        const bulge = spec.bulge * bulgeScale * (layer.bulgeFactor ?? 1);
        const cycles = Math.max(1.35, len / layer.lambda);
        const layerSpeed = layer.speed * speedFactor;
        const maxD = Math.max(4, baseDepth + amp * 1.45 + bulge + 3);

        // Boundary of the water bulge, sampled along the edge.
        const px: number[] = [];
        const py: number[] = [];
        for (let k = 0; k <= steps; k++) {
          const s = k / steps;
          const theta = s * TAU * cycles - time * layerSpeed * spin + phaseBase + layer.phase;
          const waveA = Math.sin(theta);
          const waveB = Math.sin(theta * 0.52 + 1.9 + phaseBase * 0.7);
          const centerHump = Math.exp(-Math.pow((s - 0.5) / 0.27, 2));
          const depth = Math.max(
            3,
            baseDepth + amp * (0.5 + 0.5 * waveA) + amp * 0.26 * waveB + bulge * centerHump,
          );
          if (isHorizontal) {
            px.push(x + s * w);
            py.push(isTop ? y + depth : y + h - depth);
          } else {
            px.push(isLeft ? x + depth : x + w - depth);
            py.push(y + s * h);
          }
        }

        // Translucent body fading toward the centre.
        ctx.beginPath();
        if (isHorizontal) {
          const edgeY = isTop ? y : y + h;
          ctx.moveTo(x, edgeY);
          ctx.lineTo(x + w, edgeY);
          for (let k = steps; k >= 0; k--) ctx.lineTo(px[k], py[k]);
        } else {
          const edgeX = isLeft ? x : x + w;
          ctx.moveTo(edgeX, y);
          ctx.lineTo(edgeX, y + h);
          for (let k = steps; k >= 0; k--) ctx.lineTo(px[k], py[k]);
        }
        ctx.closePath();

        let grad: CanvasGradient;
        if (isTop) grad = ctx.createLinearGradient(0, y, 0, y + maxD);
        else if (edge === 1) grad = ctx.createLinearGradient(0, y + h, 0, y + h - maxD);
        else if (isLeft) grad = ctx.createLinearGradient(x, 0, x + maxD, 0);
        else grad = ctx.createLinearGradient(x + w, 0, x + w - maxD, 0);

        const bodyRgb = mixRgb(fillRgb, layer.crest > 0.8 ? mixRgb(primary, secondary, 0.55) : fillRgb, layer.crest > 0.8 ? 0.25 : 0);
        const a = layer.alpha * master * calm;
        grad.addColorStop(0, rgba(bodyRgb, clamp(a * 0.92, 0, 0.6)));
        grad.addColorStop(0.3, rgba(bodyRgb, clamp(a * 0.58, 0, 0.46)));
        grad.addColorStop(0.68, rgba(bodyRgb, clamp(a * 0.2, 0, 0.24)));
        grad.addColorStop(1, rgba(bodyRgb, 0));
        ctx.fillStyle = grad;
        ctx.fill();

        if (layer.crest <= 0) continue;

        // Luminous crest line riding the leading edge of the wave.
        ctx.beginPath();
        for (let k = 0; k <= steps; k++) {
          if (k === 0) ctx.moveTo(px[k], py[k]);
          else ctx.lineTo(px[k], py[k]);
        }
        const crestRgb = mixRgb(
          mixRgb(fillRgb, primary, 0.35),
          white,
          clamp(0.2 + 0.28 * beat + 0.12 * high + 0.1 * segEnv, 0, 0.62),
        );
        const crestGrad = isHorizontal
          ? ctx.createLinearGradient(x, 0, x + w, 0)
          : ctx.createLinearGradient(0, y, 0, y + h);
        const flow = 0.5 + 0.5 * Math.sin(time * 0.7 + edge * 1.3 + energy * 1.4);
        const crestRgbB = mixRgb(mixRgb(fillRgb, secondary, 1 - flow), white, 0.2 + 0.26 * beat);
        crestGrad.addColorStop(0, rgba(crestRgb, 1));
        crestGrad.addColorStop(0.5, rgba(crestRgbB, 1));
        crestGrad.addColorStop(1, rgba(crestRgb, 1));

        const width =
          spec.rimWidth *
          layer.crest *
          (0.82 + 0.34 * intensity) *
          (reactive ? 1 + 0.5 * beat + 0.3 * bass + 0.18 * energy : 0.9 + 0.1 * breath);
        const crestAlpha = clamp(layer.crest * master * calm * 0.86, 0, 0.94);
        const baseAlpha = clamp(layer.crest * master * calm * 0.72, 0, 0.88);

        ctx.strokeStyle = crestGrad;
        ctx.globalAlpha = clamp(baseAlpha * 0.16 + 0.04, 0, 0.3);
        ctx.lineWidth = width * 5.2;
        ctx.stroke();
        ctx.globalAlpha = clamp(baseAlpha * 0.36, 0, 0.5);
        ctx.lineWidth = width * 2.3;
        ctx.stroke();
        ctx.globalAlpha = clamp(crestAlpha, 0, 0.94);
        ctx.lineWidth = width;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    // Rounded-rectangle ripples travelling toward the centre.
    for (const rip of this.ripples) {
      const local = nowMs - rip.born - rip.delay;
      if (local < 0 || local >= rip.life) continue;
      const u = clamp(local / rip.life, 0, 1);
      const ease = 1 - Math.pow(1 - u, 1.9);
      const inset = 6 + ease * rip.maxInset;
      const attack = clamp(u / 0.18, 0, 1);
      const fade = Math.pow(1 - u, 1.55);
      const alpha = clamp(rip.strength * attack * fade * master * calm * 0.46, 0, 0.55);
      if (alpha <= 0.004) continue;
      const ringRgb = mixRgb(mixRgb(primary, secondary, 0.58), white, 0.12 + 0.12 * beat);
      const ringW = (2.3 - 1.3 * u) * (0.85 + 0.3 * intensity);
      this._roundedPath(
        ctx,
        x + inset,
        y + inset,
        w - inset * 2,
        h - inset * 2,
        Math.max(6, r - inset),
      );
      ctx.strokeStyle = rgba(ringRgb, 1);
      ctx.globalAlpha = clamp(alpha * 0.18, 0, 0.22);
      ctx.lineWidth = ringW * 6.5;
      ctx.stroke();
      ctx.globalAlpha = clamp(alpha * 0.34, 0, 0.36);
      ctx.lineWidth = ringW * 2.6;
      ctx.stroke();
      ctx.globalAlpha = alpha;
      ctx.lineWidth = ringW;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.restore();

    // Crisp rim stroke on top of the shell border.
    const rimGrad = ctx.createLinearGradient(x, y, x + w, y + h);
    rimGrad.addColorStop(0, rgba(mixRgb(primary, secondary, 0.35), 1));
    rimGrad.addColorStop(0.5, rgba(mixRgb(primary, secondary, 0.65), 1));
    rimGrad.addColorStop(1, rgba(mixRgb(secondary, accent || primary, 0.4), 1));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    this._roundedPath(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, Math.max(0, r - 0.75));
    ctx.strokeStyle = rimGrad;
    ctx.globalAlpha = clamp(0.34 * master + 0.2 * beat + 0.14 * segEnv, 0, 0.82);
    ctx.lineWidth = 1.35 + 0.5 * beat + 0.25 * intensity;
    ctx.stroke();
    ctx.restore();

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  destroy(): void {
    this.ctx = null;
    this.ripples = [];
  }
}
