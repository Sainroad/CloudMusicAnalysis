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

interface StyleSpec {
  /** Resting thickness of the crisp border stroke (css px). */
  coreWidth: number;
  /** Multiplier for the outer glow spread. */
  glow: number;
  /** How far the flash core is pushed toward white. */
  hot: number;
  /** Exponential decay time of one beat flash (ms). */
  decay: number;
  /** Delay between adjacent edges so a flash travels around the frame (ms). */
  stagger: number;
  /** Resting border opacity while playing. */
  rest: number;
  /** Static border opacity while paused. */
  held: number;
}

interface FlashSample {
  t: number;
  v: number;
}

interface EdgeColor {
  base: Rgb;
  hot: Rgb;
}

const WHITE: Rgb = [255, 250, 242];

/**
 * Card-border flash system. Inspired by the four metric cards of a dashboard:
 * each side of the window carries its own accent hue in a crisp rounded outline,
 * stays understated between beats, then flashes bright with a soft outer halo on
 * every beat (with a short cascade around the four sides) and on section changes.
 * When paused or idle the renderer draws a still, dim border and resets all motion.
 */
const STYLE_SPECS: Record<LightStyle, StyleSpec> = {
  led: { coreWidth: 1.3, glow: 1.0, hot: 0.34, decay: 290, stagger: 48, rest: 0.3, held: 0.26 },
  neon: { coreWidth: 1.65, glow: 1.38, hot: 0.5, decay: 360, stagger: 58, rest: 0.36, held: 0.32 },
  soft: { coreWidth: 1.2, glow: 1.78, hot: 0.26, decay: 480, stagger: 72, rest: 0.26, held: 0.24 },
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

export class EdgeLightRenderer {
  private canvas: HTMLCanvasElement;
  private shell: HTMLElement;
  private ctx: CanvasRenderingContext2D | null;
  private rect = { x: 0, y: 0, w: 0, h: 0, r: 28 };
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;

  private lastSegmentKey = '';
  private primaryRgb: Rgb = [255, 122, 89];
  private secondaryRgb: Rgb = [255, 209, 102];
  private accentRgb: Rgb | null = null;
  private lastPaletteSig = '';
  /** [top, right, bottom, left] */
  private edgeColors: EdgeColor[] = [
    { base: [255, 122, 89], hot: [255, 168, 138] },
    { base: [255, 165, 95], hot: [255, 200, 150] },
    { base: [255, 209, 102], hot: [255, 224, 156] },
    { base: [255, 145, 78], hot: [255, 186, 135] },
  ];

  private flash = [0, 0, 0, 0];
  private history: FlashSample[] = [];
  private surge = 0;
  private lastFrameAt = 0;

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

  private _applyPalette(palette: LightPalette): void {
    const sig = `${palette.primary}|${palette.secondary}|${palette.accent || ''}`;
    if (sig === this.lastPaletteSig) return;
    this.lastPaletteSig = sig;
    this.primaryRgb = hexToRgb(palette.primary);
    this.secondaryRgb = hexToRgb(palette.secondary);
    this.accentRgb = palette.accent ? hexToRgb(palette.accent) : null;

    const p = this.primaryRgb;
    const s = this.secondaryRgb;
    const a = this.accentRgb;
    const bases: Rgb[] = [
      p,
      a ? mixRgb(p, a, 0.62) : mixRgb(p, s, 0.4),
      mixRgb(s, p, 0.42),
      a ? mixRgb(a, s, 0.36) : mixRgb(p, s, 0.78),
    ];
    this.edgeColors = bases.map((base) => ({ base, hot: mixRgb(base, WHITE, 0.24) }));
  }

  private _conicGradient(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    hot: boolean,
  ): CanvasGradient {
    const grad = ctx.createConicGradient(0, x + w / 2, y + h / 2);
    const colorAt = (edge: number) => {
      const c = this.edgeColors[edge];
      return rgba(hot ? c.hot : c.base, 1);
    };
    // Angle 0 is the right edge; clockwise: right → bottom → left → top → right.
    grad.addColorStop(0, colorAt(1));
    grad.addColorStop(0.25, colorAt(2));
    grad.addColorStop(0.5, colorAt(3));
    grad.addColorStop(0.75, colorAt(0));
    grad.addColorStop(1, colorAt(1));
    return grad;
  }

  private _clear(ctx: CanvasRenderingContext2D): void {
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  private _resetMotion(): void {
    this.flash[0] = 0;
    this.flash[1] = 0;
    this.flash[2] = 0;
    this.flash[3] = 0;
    this.history = [];
    this.surge = 0;
    this.lastFrameAt = 0;
  }

  /** Draws the still, dim outline used while paused or idle (no animation). */
  private _drawHeld(
    ctx: CanvasRenderingContext2D,
    mode: 'idle' | 'paused',
    spec: StyleSpec,
    intensity: number,
  ): void {
    const { x, y, w, h, r } = this.rect;
    const level = (mode === 'paused' ? spec.held : spec.held * 0.6) * (0.72 + 0.28 * intensity);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    this._roundedPath(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, Math.max(0, r - 0.75));
    ctx.strokeStyle = this._conicGradient(ctx, x, y, w, h, false);
    ctx.globalAlpha = clamp(level * 0.16, 0, 0.12);
    ctx.lineWidth = 16 * spec.glow;
    ctx.stroke();
    ctx.globalAlpha = clamp(level * 0.3, 0, 0.18);
    ctx.lineWidth = 6 * spec.glow;
    ctx.stroke();
    ctx.globalAlpha = clamp(level, 0, 0.4);
    ctx.lineWidth = spec.coreWidth * (0.72 + 0.28 * intensity);
    ctx.stroke();
    ctx.restore();
  }

  private _drawPlaying(
    ctx: CanvasRenderingContext2D,
    spec: StyleSpec,
    intensity: number,
    energy: number,
    bass: number,
  ): void {
    const { x, y, w, h, r } = this.rect;
    const f0 = clamp(this.flash[0], 0, 1.15);
    const f1 = clamp(this.flash[1], 0, 1.15);
    const f2 = clamp(this.flash[2], 0, 1.15);
    const f3 = clamp(this.flash[3], 0, 1.15);
    const avg = (f0 + f1 + f2 + f3) / 4;
    const peak = Math.max(f0, f1, f2, f3);
    const level = 0.62 + 0.38 * intensity;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Resting coloured outline + halo, matching the soft glow of the reference cards.
    const inset = 0.75;
    this._roundedPath(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2, Math.max(0, r - inset));
    ctx.strokeStyle = this._conicGradient(ctx, x, y, w, h, false);
    const baseGlow: Array<[number, number]> = [
      [3.2 + 2.0 * avg + 1.6 * bass, 0.16 + 0.3 * avg + 0.05 * energy],
      [6.5 + 4.2 * avg + 2.4 * bass, 0.08 + 0.18 * avg + 0.03 * energy],
      [11 + 7.0 * avg + 3.0 * bass, 0.04 + 0.11 * avg],
      [17 + 9.0 * avg + 4.0 * bass, 0.02 + 0.06 * avg],
    ];
    for (const [width, alpha] of baseGlow) {
      ctx.globalAlpha = clamp(alpha * spec.glow * level, 0, 0.55);
      ctx.lineWidth = width * spec.glow;
      ctx.stroke();
    }
    ctx.globalAlpha = clamp(spec.rest * level + 0.09 * energy + 0.34 * peak, 0, 0.9);
    ctx.lineWidth = spec.coreWidth * (0.8 + 0.24 * intensity) * (1 + 0.18 * peak);
    ctx.stroke();

    // Hot core appears only while a flash is in progress.
    if (peak > 0.03) {
      ctx.strokeStyle = this._conicGradient(ctx, x, y, w, h, true);
      ctx.globalAlpha = clamp(peak * (0.1 + 0.24 * spec.hot), 0, 0.66);
      ctx.lineWidth = spec.coreWidth * (0.52 + 0.28 * peak);
      ctx.stroke();
    }

    // Per-edge straight flashes: each side uses its own accent and flashes slightly staggered,
    // echoing the four separately coloured cards in the reference.
    const edges: Array<{ f: number; color: Rgb; x1: number; y1: number; x2: number; y2: number }> = [
      { f: f0, color: this.edgeColors[0].base, x1: x + r, y1: y + inset, x2: x + w - r, y2: y + inset },
      { f: f1, color: this.edgeColors[1].base, x1: x + w - inset, y1: y + r, x2: x + w - inset, y2: y + h - r },
      { f: f2, color: this.edgeColors[2].base, x1: x + w - r, y1: y + h - inset, x2: x + r, y2: y + h - inset },
      { f: f3, color: this.edgeColors[3].base, x1: x + inset, y1: y + h - r, x2: x + inset, y2: y + r },
    ];

    for (const edge of edges) {
      if (edge.f <= 0.02) continue;
      const coreColor = mixRgb(edge.color, WHITE, clamp(0.06 + 0.26 * edge.f, 0, 0.34));
      ctx.beginPath();
      ctx.moveTo(edge.x1, edge.y1);
      ctx.lineTo(edge.x2, edge.y2);
      ctx.strokeStyle = rgba(edge.color, 1);

      const edgeGlow: Array<[number, number]> = [
        [3.0 + 2.2 * edge.f, 0.15 + 0.32 * edge.f],
        [6.0 + 4.4 * edge.f, 0.08 + 0.2 * edge.f],
        [10.5 + 7.0 * edge.f, 0.04 + 0.12 * edge.f],
        [16 + 9.0 * edge.f, 0.02 + 0.06 * edge.f],
      ];
      for (const [width, alpha] of edgeGlow) {
        ctx.globalAlpha = clamp(alpha * spec.glow * level, 0, 0.55);
        ctx.lineWidth = width * spec.glow;
        ctx.stroke();
      }

      ctx.strokeStyle = rgba(coreColor, 1);
      ctx.globalAlpha = clamp(edge.f * 0.92, 0, 0.96);
      ctx.lineWidth = spec.coreWidth * (0.9 + 0.36 * edge.f) * (0.86 + 0.24 * intensity);
      ctx.stroke();
    }

    ctx.restore();
  }

  render(nowMs: number, options: LightRenderOptions): void {
    const ctx = this.ctx;
    const { w, h } = this.rect;
    if (!ctx || w < 20 || h < 20) return;
    const { mode, style, intensity, sensitivity, features, segmentKey, palette } = options;
    const spec = STYLE_SPECS[style] || STYLE_SPECS.led;

    this._applyPalette(palette);
    this._clear(ctx);

    const playing =
      mode === 'playing' && features.active && features.source !== 'none' && !features.silent;

    if (segmentKey !== this.lastSegmentKey) {
      if (playing && this.lastSegmentKey) this.surge = Math.max(this.surge, 0.92);
      this.lastSegmentKey = segmentKey;
    }

    // Paused, idle and silent moments are completely still: no flowing waves,
    // no ambient ripples, no ticking pulses — the border simply holds its outline.
    if (!playing) {
      this._resetMotion();
      this._drawHeld(ctx, mode === 'paused' ? 'paused' : 'idle', spec, intensity);
      return;
    }

    const dt = this.lastFrameAt ? clamp((nowMs - this.lastFrameAt) / 1000, 0.004, 0.06) : 1 / 60;
    this.lastFrameAt = nowMs;

    const sens = 0.68 + sensitivity * 0.5;
    const drive = clamp(features.beat * sens, 0, 1.2);
    const energy = clamp(features.energy * (0.5 + sensitivity * 0.45), 0, 1);
    const bass = clamp(features.bass * sens, 0, 1);

    this.history.push({ t: nowMs, v: drive });
    while (this.history.length && nowMs - this.history[0].t > 700) this.history.shift();

    if (this.surge > 0) {
      this.surge *= Math.exp(-dt / 0.5);
      if (this.surge < 0.002) this.surge = 0;
    }

    const decaySec = spec.decay / 1000;
    for (let i = 0; i < 4; i++) {
      const target = nowMs - i * spec.stagger;
      let sample = 0;
      for (let k = this.history.length - 1; k >= 0; k--) {
        if (this.history[k].t <= target) {
          sample = this.history[k].v;
          break;
        }
      }
      const held = this.flash[i] * Math.exp(-dt / decaySec);
      this.flash[i] = clamp(Math.max(sample + this.surge, held), 0, 1.15);
    }

    this._drawPlaying(ctx, spec, intensity, energy, bass);
  }

  destroy(): void {
    this.ctx = null;
    this._resetMotion();
  }
}
