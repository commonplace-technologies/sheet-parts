/**
 * The ground grid's ladder: Modeler's src/core/render/GroundLadder.ts, the
 * reference for 3D View (John, 2026-12-14). Pure: the shader in
 * `groundGrid.ts` re-derives this level choice per fragment; this is where
 * the tests pin it.
 *
 * For an on-screen density the grid shows a cell rung (the finest at least
 * {@link GROUND_GRID_MIN_SPACING_PX} apart) and a major rung (the next one
 * up), and cross-fades toward the next level as the cell closes up, so the
 * picture is continuous in density. Every rung is an integer multiple of the
 * one below: coarse lines fall on fine ones, and the scale bar's ends fall
 * on grid lines.
 */
/** Minimum on-screen spacing of the finest drawn rung, CSS px (Modeler, and Drafter's field). */
export const GROUND_GRID_MIN_SPACING_PX = 20;
/**
 * Width of the cross-fade band, as a spacing ratio: a cell rung fades from
 * fully drawn at `minPx · span` to nothing at `minPx` (Modeler's owner
 * live test, 2026-09-15: 2, not 4).
 */
export const GROUND_GRID_FADE_SPAN = 2;
/** Size of the shader's rung array: every ladder must fit. */
export const GROUND_LADDER_MAX_RUNGS = 24;

const METERS_PER_INCH = 0.0254;

/** The grid's unit system: the display unit changes the rungs, not the world's unit. */
export type GroundUnits = 'metric' | 'imperial';

/** Metric rungs: decades of the meter, 1 nm to 1000 km. */
export const METRIC_GROUND_RUNGS_M: readonly number[] = Object.freeze(Array.from({ length: 16 }, (_, i) => 10 ** (i - 9)));

/** Imperial rungs, in inches: 1/4096" ×4 to 1", then 1', then decades of the foot to 1,000,000'. */
export const IMPERIAL_GROUND_RUNGS_IN: readonly number[] = Object.freeze([
    1 / 4096, 1 / 1024, 1 / 256, 1 / 64, 1 / 16, 1 / 4, 1, 12, 120, 1_200, 12_000, 120_000, 1_200_000, 12_000_000,
]);
const IMPERIAL_GROUND_RUNGS_M: readonly number[] = Object.freeze(IMPERIAL_GROUND_RUNGS_IN.map((inches) => inches * METERS_PER_INCH));

/** The rungs for a unit system, finest first, in meters. */
export function groundLadder(units: GroundUnits): readonly number[] {
    return units === 'imperial' ? IMPERIAL_GROUND_RUNGS_M : METRIC_GROUND_RUNGS_M;
}

function smooth01(u: number): number {
    const c = Math.min(1, Math.max(0, u));
    return c * c * (3 - 2 * c);
}

/** The level the grid shows at an on-screen density. */
export interface GroundLevel {
    /** Index of the cell rung in the ladder. */
    readonly index: number;
    /** Cell spacing, meters. */
    readonly cell: number;
    /** Major spacing, meters: the next rung up. */
    readonly major: number;
    /** Opacity of the cell lines: 1 well above the minimum spacing, 0 at it. */
    readonly fade: number;
}

/**
 * The level for `pxPerMeter` (CSS px per meter): the finest rung at least
 * `minPx` apart, fading in log spacing over the band. Past the coarse end,
 * the top rung with fade 0 (nothing drawn). The shader mirrors this.
 */
export function levelFor(pxPerMeter: number, units: GroundUnits, minPx = GROUND_GRID_MIN_SPACING_PX): GroundLevel {
    const rungs = groundLadder(units);
    const n = rungs.length;
    let i = 0;
    while (i < n && rungs[i] * pxPerMeter < minPx) i++;
    if (i === n) return { index: n - 1, cell: rungs[n - 1], major: rungs[n - 1], fade: 0 };
    const ratio = i > 0 ? rungs[i] / rungs[i - 1] : rungs[1] / rungs[0];
    const spacing = rungs[i] * pxPerMeter;
    const band = Math.min(ratio, GROUND_GRID_FADE_SPAN);
    const fade = smooth01(Math.log(spacing / minPx) / Math.log(band));
    return { index: i, cell: rungs[i], major: rungs[Math.min(i + 1, n - 1)], fade };
}

/** How one rung is drawn: opacity, and color from cell (0) to section (1). */
export interface GroundRungWeight {
    readonly rung: number;
    readonly alpha: number;
    readonly emphasis: number;
}

/** The cross-faded picture at `pxPerMeter`, continuous across level switches. The shader implements exactly this. */
export function groundGridWeights(pxPerMeter: number, units: GroundUnits, minPx = GROUND_GRID_MIN_SPACING_PX): GroundRungWeight[] {
    const rungs = groundLadder(units);
    const level = levelFor(pxPerMeter, units, minPx);
    const t = 1 - level.fade;
    const out: GroundRungWeight[] = [];
    const i = level.index;
    if (level.fade > 0) out.push({ rung: rungs[i], alpha: level.fade, emphasis: 0 });
    if (i + 1 < rungs.length) out.push({ rung: rungs[i + 1], alpha: 1, emphasis: 1 - t });
    if (i + 2 < rungs.length && t > 0) out.push({ rung: rungs[i + 2], alpha: t, emphasis: 1 });
    return out;
}
