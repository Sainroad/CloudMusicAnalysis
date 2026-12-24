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

interface EdgeColor {
  base: Rgb;
  hot: Rgb;
  baseCss: string;
  hotCss: string;
}

const WHITE: Rgb = [255, 250, 242];

/**
 * Card-border flash system. Inspired by the four metric cards of a dashboard:
 * each side of the window carries its own accent hue in a crisp rounded outline,
 * stays understated between beats, then flashes bright with a soft outer halo on
 * every beat (with a short cascade around the four sides) and on section changes.
 * When paused or idle the renderer draws a still, dim border and resets all motion.
 *
 * Geometry (Path2D), conic gradients and the held-frame output are cached so the
 * 60 fps loop only re-issues GPU strokes and never rebuilds paths or repaints
 * identical paused frames.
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

function rgbCss(rgb: Rgb): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

function mixCss(from: Rgb, to: Rgb, k: number): string {
  const r = Math.round(from[0] + (to[0] - from[0]) * k);
  const g = Math.round(from[1] + (to[1] - from[1]) * k);
  const b = Math.round(from[2] + (to[2] - from[2]) * k);
  return `rgb(${r}, ${g}, ${b})`;
}

function roundedPath(x: number, y: number, w: number, h: number, r: number): Path2D {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  const path = new Path2D();
  path.moveTo(x + radius, y);
  path.lineTo(x + w - radius, y);
  path.arcTo(x + w, y, x + w, y + radius, radius);
  path.lineTo(x + w, y + h - radius);
  path.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  path.lineTo(x + radius, y + h);
  path.arcTo(x, y + h, x, y + h - radius, radius);
  path.lineTo(x, y + radius);
  path.arcTo(x, y, x + radius, y, radius);
  path.closePath();
  return path;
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
  private paletteVersion = 0;
  /** [top, right, bottom, left] */
  private edgeColors: EdgeColor[] = [
    { base: [255, 122, 89], hot: [255, 168, 138], baseCss: 'rgb(255, 122, 89)', hotCss: 'rgb(255, 168, 138)' },
    { base: [255, 165, 95], hot: [255, 200, 150], baseCss: 'rgb(255, 165, 95)', hotCss: 'rgb(255, 200, 150)' },
    { base: [255, 209, 102], hot: [255, 224, 156], baseCss: 'rgb(255, 209, 102)', hotCss: 'rgb(255, 224, 156)' },
    { base: [255, 145, 78], hot: [255, 186, 135], baseCss: 'rgb(255, 145, 78)', hotCss: 'rgb(255, 186, 135)' },
  ];

  private borderPath: Path2D | null = null;
  private edgePaths: Path2D[] = [];
  private baseGradient: CanvasGradient | null = null;
  private hotGradient: CanvasGradient | null = null;
  private geometryVersion = 0;
  private heldSignature = '';

  private flash = [0, 0, 0, 0];
  private historyT: number[] = [];
  private historyV: number[] = [];
  private surge = 0;
  private lastFrameAt = 0;

  constructor(canvas: HTMLCanvasElement, shell: HTMLElement) {
    this.canvas = canvas;
    this.shell = shell;
    this.ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
    this.resize();
  }

  resize(): void {
    const stage = this.canvas.parentElement;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const shellRect = this.shell.getBoundingClientRect();
    const w = Math.max(1, Math.round(stageRect.width));
    const h = Math.max(1, Math.round(stageRect.height));
    // The border light is a soft glow layer rather than crisp text: rendering it at
    // 1x CSS resolution keeps the outline visually identical while roughly halving
    // the pixel fill-rate on HiDPI displays.
    const dpr = 1;
    if (w !== this.cssW || h !== this.cssH || dpr !== this.dpr) {
      this.cssW = w;
      this.cssH = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.geometryVersion += 1;
      this.baseGradient = null;
      this.hotGradient = null;
      this.heldSignature = '';
    }
    const nextRect = {
      x: shellRect.left - stageRect.left,
      y: shellRect.top - stageRect.top,
      w: shellRect.width,
      h: shellRect.height,
      r: Math.min(28, shellRect.width / 2, shellRect.height / 2),
    };
    const prev = this.rect;
    const changed = prev.x !== nextRect.x || prev.y !== nextRect.y || prev.w !== nextRect.w || prev.h !== nextRect.h || prev.r !== nextRect.r;
    this.rect = nextRect;
    if (changed || !this.borderPath) this._rebuildGeometryPaths();
  }

  private _rebuildGeometryPaths(): void {
    const { x, y, w, h, r } = this.rect;
    const inset = 0.75;
    this.borderPath = roundedPath(x + inset, y + inset, w - inset * 2, h - inset * 2, Math.max(0, r - inset));

    const segments: Array<[number, number, number, number]> = [
      [x + r, y + inset, x + w - r, y + inset],
      [x + w - inset, y + r, x + w - inset, y + h - r],
      [x + w - r, y + h - inset, x + r, y + h - inset],
      [x + inset, y + h - r, x + inset, y + r],
    ];
    this.edgePaths = segments.map(([x1, y1, x2, y2]) => {
      const path = new Path2D();
      path.moveTo(x1, y1);
      path.lineTo(x2, y2);
      return path;
    });
    this.geometryVersion += 1;
    this.baseGradient = null;
    this.hotGradient = null;
    this.heldSignature = '';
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
    this.edgeColors = bases.map((base) => {
      const hot = mixRgb(base, WHITE, 0.24);
      return { base, hot, baseCss: rgbCss(base), hotCss: rgbCss(hot) };
    });
    this.paletteVersion += 1;
    this.baseGradient = null;
    this.hotGradient = null;
    this.heldSignature = '';
  }

  private _ensureGradients(ctx: CanvasRenderingContext2D): void {
    if (this.baseGradient && this.hotGradient) return;
    const { x, y, w, h } = this.rect;
    const cx = x + w / 2;
    const cy = y + h / 2;
    const edges = this.edgeColors;
    if (!this.baseGradient) {
      const grad = ctx.createConicGradient(0, cx, cy);
      grad.addColorStop(0, edges[1].baseCss);
      grad.addColorStop(0.25, edges[2].baseCss);
      grad.addColorStop(0.5, edges[3].baseCss);
      grad.addColorStop(0.75, edges[0].baseCss);
      grad.addColorStop(1, edges[1].baseCss);
      this.baseGradient = grad;
    }
    if (!this.hotGradient) {
      const grad = ctx.createConicGradient(0, cx, cy);
      grad.addColorStop(0, edges[1].hotCss);
      grad.addColorStop(0.25, edges[2].hotCss);
      grad.addColorStop(0.5, edges[3].hotCss);
      grad.addColorStop(0.75, edges[0].hotCss);
      grad.addColorStop(1, edges[1].hotCss);
      this.hotGradient = grad;
    }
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
    this.historyT.length = 0;
    this.historyV.length = 0;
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
    const path = this.borderPath;
    if (!path) return;
    this._ensureGradients(ctx);
    const level = (mode === 'paused' ? spec.held : spec.held * 0.6) * (0.72 + 0.28 * intensity);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = this.baseGradient as CanvasGradient;
    ctx.globalAlpha = clamp(level * 0.16, 0, 0.12);
    ctx.lineWidth = 16 * spec.glow;
    ctx.stroke(path);
    ctx.globalAlpha = clamp(level * 0.3, 0, 0.18);
    ctx.lineWidth = 6 * spec.glow;
    ctx.stroke(path);
    ctx.globalAlpha = clamp(level, 0, 0.4);
    ctx.lineWidth = spec.coreWidth * (0.72 + 0.28 * intensity);
    ctx.stroke(path);
    ctx.restore();
  }

  private _drawPlaying(
    ctx: CanvasRenderingContext2D,
    spec: StyleSpec,
    intensity: number,
    energy: number,
    bass: number,
  ): void {
    const path = this.borderPath;
    if (!path) return;
    this._ensureGradients(ctx);

    const f0 = clamp(this.flash[0], 0, 1.15);
    const f1 = clamp(this.flash[1], 0, 1.15);
    const f2 = clamp(this.flash[2], 0, 1.15);
    const f3 = clamp(this.flash[3], 0, 1.15);
    const avg = (f0 + f1 + f2 + f3) / 4;
    const peak = Math.max(f0, f1, f2, f3);
    const level = 0.62 + 0.38 * intensity;
    const glow = spec.glow;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Resting coloured outline + halo, matching the soft glow of the reference cards.
    ctx.strokeStyle = this.baseGradient as CanvasGradient;
    ctx.globalAlpha = clamp((0.16 + 0.3 * avg + 0.05 * energy) * glow * level, 0, 0.55);
    ctx.lineWidth = (3.2 + 2.0 * avg + 1.6 * bass) * glow;
    ctx.stroke(path);
    ctx.globalAlpha = clamp((0.08 + 0.18 * avg + 0.03 * energy) * glow * level, 0, 0.55);
    ctx.lineWidth = (6.5 + 4.2 * avg + 2.4 * bass) * glow;
    ctx.stroke(path);
    ctx.globalAlpha = clamp((0.04 + 0.11 * avg) * glow * level, 0, 0.55);
    ctx.lineWidth = (11 + 7.0 * avg + 3.0 * bass) * glow;
    ctx.stroke(path);
    ctx.globalAlpha = clamp((0.02 + 0.06 * avg) * glow * level, 0, 0.55);
    ctx.lineWidth = (17 + 9.0 * avg + 4.0 * bass) * glow;
    ctx.stroke(path);
    ctx.globalAlpha = clamp(spec.rest * level + 0.09 * energy + 0.34 * peak, 0, 0.9);
    ctx.lineWidth = spec.coreWidth * (0.8 + 0.24 * intensity) * (1 + 0.18 * peak);
    ctx.stroke(path);

    // Hot core appears only while a flash is in progress.
    if (peak > 0.03) {
      ctx.strokeStyle = this.hotGradient as CanvasGradient;
      ctx.globalAlpha = clamp(peak * (0.1 + 0.24 * spec.hot), 0, 0.66);
      ctx.lineWidth = spec.coreWidth * (0.52 + 0.28 * peak);
      ctx.stroke(path);
    }

    // Per-edge straight flashes: each side uses its own accent and flashes slightly staggered,
    // echoing the four separately coloured cards in the reference.
    const flashes = [f0, f1, f2, f3];
    for (let edgeIndex = 0; edgeIndex < 4; edgeIndex++) {
      const f = flashes[edgeIndex];
      if (f <= 0.02) continue;
      const edgePath = this.edgePaths[edgeIndex];
      const edgeColor = this.edgeColors[edgeIndex];
      if (!edgePath || !edgeColor) continue;

      ctx.strokeStyle = edgeColor.baseCss;
      ctx.globalAlpha = clamp((0.15 + 0.32 * f) * glow * level, 0, 0.55);
      ctx.lineWidth = (3.0 + 2.2 * f) * glow;
      ctx.stroke(edgePath);
      ctx.globalAlpha = clamp((0.08 + 0.2 * f) * glow * level, 0, 0.55);
      ctx.lineWidth = (6.0 + 4.4 * f) * glow;
      ctx.stroke(edgePath);
      ctx.globalAlpha = clamp((0.04 + 0.12 * f) * glow * level, 0, 0.55);
      ctx.lineWidth = (10.5 + 7.0 * f) * glow;
      ctx.stroke(edgePath);
      ctx.globalAlpha = clamp((0.02 + 0.06 * f) * glow * level, 0, 0.55);
      ctx.lineWidth = (16 + 9.0 * f) * glow;
      ctx.stroke(edgePath);

      ctx.strokeStyle = mixCss(edgeColor.base, WHITE, clamp(0.06 + 0.26 * f, 0, 0.34));
      ctx.globalAlpha = clamp(f * 0.92, 0, 0.96);
      ctx.lineWidth = spec.coreWidth * (0.9 + 0.36 * f) * (0.86 + 0.24 * intensity);
      ctx.stroke(edgePath);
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

    const playing =
      mode === 'playing' && features.active && features.source !== 'none' && !features.silent;

    if (segmentKey !== this.lastSegmentKey) {
      if (playing && this.lastSegmentKey) this.surge = Math.max(this.surge, 0.92);
      this.lastSegmentKey = segmentKey;
    }

    // Paused, idle and silent moments are completely still: draw the held outline
    // once and skip identical frames instead of repainting the canvas at 60 fps.
    if (!playing) {
      this._resetMotion();
      const heldSig = `${mode}|${style}|${intensity.toFixed(3)}|${this.paletteVersion}|${this.geometryVersion}`;
      if (heldSig === this.heldSignature) return;
      this.heldSignature = heldSig;
      this._clear(ctx);
      this._drawHeld(ctx, mode === 'paused' ? 'paused' : 'idle', spec, intensity);
      return;
    }
    this.heldSignature = '';

    const dt = this.lastFrameAt ? clamp((nowMs - this.lastFrameAt) / 1000, 0.004, 0.06) : 1 / 60;
    this.lastFrameAt = nowMs;

    const sens = 0.68 + sensitivity * 0.5;
    const drive = clamp(features.beat * sens, 0, 1.2);
    const energy = clamp(features.energy * (0.5 + sensitivity * 0.45), 0, 1);
    const bass = clamp(features.bass * sens, 0, 1);

    this.historyT.push(nowMs);
    this.historyV.push(drive);
    let drop = 0;
    const cutoff = nowMs - 700;
    while (drop < this.historyT.length && this.historyT[drop] < cutoff) drop++;
    if (drop > 0) {
      this.historyT.splice(0, drop);
      this.historyV.splice(0, drop);
    }

    if (this.surge > 0) {
      this.surge *= Math.exp(-dt / 0.5);
      if (this.surge < 0.002) this.surge = 0;
    }

    const decaySec = spec.decay / 1000;
    const sampleCount = this.historyT.length;
    for (let i = 0; i < 4; i++) {
      const target = nowMs - i * spec.stagger;
      let sample = 0;
      for (let k = sampleCount - 1; k >= 0; k--) {
        if (this.historyT[k] <= target) {
          sample = this.historyV[k];
          break;
        }
      }
      const held = this.flash[i] * Math.exp(-dt / decaySec);
      this.flash[i] = clamp(Math.max(sample + this.surge, held), 0, 1.15);
    }

    this._clear(ctx);
    this._drawPlaying(ctx, spec, intensity, energy, bass);
  }

  destroy(): void {
    this.ctx = null;
    this.borderPath = null;
    this.edgePaths = [];
    this.baseGradient = null;
    this.hotGradient = null;
    this._resetMotion();
  }
}
