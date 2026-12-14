/**
 * Color vision, as arithmetic (DR-031 §4, plan 031 Phase 0).
 *
 * The House separation floor is a distance in OKLab: two functional colors
 * are "apart" when they are at least {@link SEPARATION_FLOOR} from each other.
 * Measured for normal vision only, that floor passed colors a red-green
 * color-blind user cannot tell apart. This module measures the same distance
 * after simulating each common deficiency, so a test can hold every pair to
 * the floor for every eye.
 *
 * The simulation is Machado, Oliveira & Fernandes (2009), "A physiologically-
 * based model for simulation of color vision deficiency", IEEE TVCG 15(6), at
 * severity 1.0 (dichromacy). Each matrix is applied to LINEAR sRGB and the
 * result clamped to [0, 1]; the distance is then taken in OKLab (Ottosson).
 *
 * Pure functions, no dependencies. Consumers vendor this directory
 * (`render/src/`) verbatim and import from it, so Modeler's `CueColors.test.ts`
 * and Drafter's `cues.test.ts` measure with exactly these matrices rather
 * than a copy of them.
 */

/** A color vision to measure under. `normal` applies no simulation. */
export type Vision = 'normal' | 'protan' | 'deutan' | 'tritan';

/** Every vision the floor must hold under, normal first. */
export const VISIONS: readonly Vision[] = ['normal', 'protan', 'deutan', 'tritan'];

/**
 * The House separation floor in OKLab distance (§19, DR-025 §2.3). A
 * just-noticeable difference is about 0.02; the floor is four times that.
 * Under about 0.03, two thin lines read as one color.
 */
export const SEPARATION_FLOOR = 0.08;

type Matrix3 = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

/**
 * Machado 2009, severity 1.0, for linear RGB. Rows are output R, G, B.
 */
export const CVD_MATRICES: Readonly<Record<Exclude<Vision, 'normal'>, Matrix3>> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

/** A color as linear sRGB, each channel in [0, 1]. */
export type LinearRgb = [number, number, number];

/** A color in OKLab: [L, a, b]. */
export type Oklab = [number, number, number];

/** `#rrggbb` → linear sRGB (the sRGB transfer function, IEC 61966-2-1). */
export function linearRgb(hex: string): LinearRgb {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`cvd: expected #rrggbb, got ${hex}`);
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return [r, g, b];
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Linear sRGB as seen under `vision` (Machado 2009, severity 1.0), clamped to [0, 1]. */
export function simulateLinear(rgb: LinearRgb, vision: Vision): LinearRgb {
  if (vision === 'normal') return [rgb[0], rgb[1], rgb[2]];
  const m = CVD_MATRICES[vision];
  const [r, g, b] = rgb;
  return [
    clamp01(m[0][0] * r + m[0][1] * g + m[0][2] * b),
    clamp01(m[1][0] * r + m[1][1] * g + m[1][2] * b),
    clamp01(m[2][0] * r + m[2][1] * g + m[2][2] * b),
  ];
}

/** Linear sRGB → OKLab (Ottosson 2020). */
export function oklabFromLinear([r, g, b]: LinearRgb): Oklab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** `#rrggbb` → OKLab, as seen under `vision` (normal by default). */
export function oklab(hex: string, vision: Vision = 'normal'): Oklab {
  return oklabFromLinear(simulateLinear(linearRgb(hex), vision));
}

/** Euclidean OKLab distance between two `#rrggbb` colors, both seen under `vision`. */
export function oklabDistance(a: string, b: string, vision: Vision = 'normal'): number {
  const [p, q] = [oklab(a, vision), oklab(b, vision)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** The OKLab distance between `a` and `b` under every vision in {@link VISIONS}. */
export function separations(a: string, b: string): Record<Vision, number> {
  return {
    normal: oklabDistance(a, b, 'normal'),
    protan: oklabDistance(a, b, 'protan'),
    deutan: oklabDistance(a, b, 'deutan'),
    tritan: oklabDistance(a, b, 'tritan'),
  };
}

/** The vision under which `a` and `b` are closest, and that distance. */
export function worstSeparation(a: string, b: string): { vision: Vision; distance: number } {
  const all = separations(a, b);
  return VISIONS.reduce<{ vision: Vision; distance: number }>(
    (worst, vision) => (all[vision] < worst.distance ? { vision, distance: all[vision] } : worst),
    { vision: 'normal', distance: all.normal },
  );
}
