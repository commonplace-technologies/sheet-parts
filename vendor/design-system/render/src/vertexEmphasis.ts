/**
 * Vertex emphasis — the subtle widening at line ends, "the weight a hand
 * deposits where a stroke starts and stops" (Display Style Contract §6;
 * HOUSE_STYLE §19, the Technical style).
 *
 * This file is the LAW, not a renderer. It has no dependencies: it says how
 * wide a mark is at each point along it. Both editors draw the result with the
 * shared per-vertex-width material beside it, `perVertexWidthLine.ts`, which
 * needs three.js. It is kept in its own file so that the law stays
 * dependency-free (DR-025 §2.6).
 *
 * Normative (§6), and not amendable per app:
 *  - the width multiplier ramps smoothly from 1.0× the mark's pen width at the
 *    ramp's inner end to 1.35× at each endpoint;
 *  - the ramp targets 6× the pen width, and never exceeds 30% of the mark;
 *  - everything here is a pure function — no randomness, no clock (§2.4).
 *
 * What IS per app is the unit binding (§6, v0.1.1): what "6× the pen width"
 * measures against. Both bindings are here, named, so neither app re-derives
 * the arithmetic.
 *
 * Canonical source: platform/design-system/render. Consumers vendor `src/`
 * verbatim and drift-check it; never fork.
 */

/** §6 — the width multiplier at each endpoint. */
export const EMPHASIS_MAX_MULTIPLIER = 1.35;

/** §6 — the ramp's target length, in pen widths. */
export const EMPHASIS_RAMP_PEN_WIDTHS = 6;

/** §6 — the ramp never exceeds this fraction of the mark's length. */
export const EMPHASIS_MAX_RAMP_FRACTION = 0.3;

/**
 * The §8 nominal pitch Modeler's paperless viewport binds to: one screen inch
 * is 96 CSS px.
 */
export const EMPHASIS_NOMINAL_MARK_PX = 96;

/**
 * Ramp samples per end when a straight run is subdivided so that a renderer
 * interpolating width linearly between points still draws the smoothstep.
 */
export const EMPHASIS_RAMP_SUBDIVISIONS = 4;

/**
 * **The paper binding (Drafter).** Pen width and mark length are both true
 * paper measures in the same unit, so the ramp is exactly 6 pen widths,
 * capped at 30% of the mark. Returns a length in that unit.
 */
export function paperRampLength(penWidth: number, markLength: number): number {
  if (!(penWidth > 0) || !(markLength > 0)) return 0;
  return Math.min(EMPHASIS_RAMP_PEN_WIDTHS * penWidth, EMPHASIS_MAX_RAMP_FRACTION * markLength);
}

/**
 * **The nominal-pitch binding (Modeler).** The model viewport has no paper:
 * pen width resolves to zoom-invariant CSS px (§8), while a mark's length is in
 * world units. So the ramp binds to the mark's own arc length, as a fraction:
 * exact to the paper law when the mark spans one nominal screen inch (96 px),
 * proportional otherwise. Returns a length in the mark's units.
 */
export function nominalPitchRampLength(penWidthPx: number, markLength: number): number {
  if (!(penWidthPx > 0) || !(markLength > 0)) return 0;
  const fraction = Math.min(
    EMPHASIS_MAX_RAMP_FRACTION,
    (EMPHASIS_RAMP_PEN_WIDTHS * penWidthPx) / EMPHASIS_NOMINAL_MARK_PX,
  );
  return fraction * markLength;
}

/**
 * The §6 multiplier at arc distance `d` along a mark of length `markLength`,
 * for a ramp of length `rampLength` (from one of the bindings above; clamped
 * again here to the 30% bound, so a caller cannot exceed it). Smoothstep from
 * 1.35× at each end to 1.0× at the ramp's inner end; exactly 1.0 beyond it.
 */
export function emphasisMultiplierAt(d: number, markLength: number, rampLength: number): number {
  if (!(markLength > 0) || !(rampLength > 0)) return 1;
  const ramp = Math.min(rampLength, EMPHASIS_MAX_RAMP_FRACTION * markLength);
  const dNear = Math.max(0, Math.min(d, markLength - d));
  if (dNear >= ramp) return 1;
  const t = dNear / ramp;
  const s = t * t * (3 - 2 * t);
  return EMPHASIS_MAX_MULTIPLIER - (EMPHASIS_MAX_MULTIPLIER - 1) * s;
}

/** A point in 2 or 3 dimensions, as plain numbers — no renderer's vector type. */
export type Point = readonly number[];

export interface EmphasizedPolyline {
  /** The polyline, subdivided inside each endpoint ramp. */
  points: number[][];
  /** Width multiplier per point, aligned with `points`. */
  widths: number[];
}

function distance(a: Point, b: Point): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}

/**
 * Apply §6 to one mark: every input vertex is kept, `EMPHASIS_RAMP_SUBDIVISIONS`
 * samples are added inside each endpoint ramp, and each point gets its width
 * multiplier. `rampLength` comes from the caller's binding. Pure: the same
 * mark yields the same result every time.
 */
export function emphasizePolyline(points: readonly Point[], rampLength: number): EmphasizedPolyline {
  const copy = () => ({ points: points.map((p) => [...p]), widths: points.map(() => 1) });
  if (points.length < 2) return copy();

  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + distance(points[i], points[i - 1]));
  const markLength = cum[cum.length - 1];
  const ramp = Math.min(rampLength, EMPHASIS_MAX_RAMP_FRACTION * markLength);
  if (!(markLength > 0) || !(ramp > 0)) return copy();

  const at = new Set<number>(cum);
  for (let k = 1; k <= EMPHASIS_RAMP_SUBDIVISIONS; k++) {
    at.add((ramp * k) / EMPHASIS_RAMP_SUBDIVISIONS);
    at.add(markLength - (ramp * k) / EMPHASIS_RAMP_SUBDIVISIONS);
  }
  const eps = markLength * 1e-9;
  const sorted = [...at].filter((d) => d > -eps && d < markLength + eps).sort((a, b) => a - b);

  const out: EmphasizedPolyline = { points: [], widths: [] };
  let seg = 0;
  let prev = Number.NEGATIVE_INFINITY;
  for (const d of sorted) {
    if (d - prev < eps) continue;
    prev = d;
    while (seg < points.length - 2 && d > cum[seg + 1]) seg++;
    const len = cum[seg + 1] - cum[seg];
    const t = len > 0 ? Math.max(0, Math.min(1, (d - cum[seg]) / len)) : 0;
    const a = points[seg];
    const b = points[seg + 1];
    out.points.push(a.map((v, i) => v + (b[i] - v) * t));
    out.widths.push(emphasisMultiplierAt(d, markLength, ramp));
  }
  return out;
}
