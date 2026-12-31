/**
 * wheelZoom — the perspective scroll-wheel zoom: how far one wheel event
 * moves the camera along the cursor ray.
 *
 * ## What was wrong
 *
 * The previous zoom moved the camera 10% of the remaining distance to the
 * point under the cursor per notch. That never reaches the surface (after
 * n notches 0.9ⁿ of the gap is left), so a zoom stalled just in front of
 * the first thing under the cursor — no way into a room or past an
 * occluder — and it read only the SIGN of each event, so a trackpad (many
 * small events) zoomed several times faster than a mouse.
 *
 * ## What it does now ({@link computeWheelZoom})
 *
 * - **Steps with a floor.** A step is 1 − 1/1.1 (about 9%) of the distance per notch
 *   (compounded for a partial or multiple notch), but never less than a
 *   floor tied to the model's size, so a surface is reached in a bounded
 *   number of notches.
 * - **Catch point.** Zooming in stops `standoff` in front of the surface
 *   under the cursor. While parked there, the next full notch of zoom-in
 *   ({@link PASS_THROUGH_NOTCHES}, accumulated so a trackpad's small
 *   events count too) passes THROUGH the surface and lands `standoff`
 *   behind it, view direction unchanged. Thin walls (another surface
 *   within two standoffs behind the first) are passed in one go, so the
 *   camera never parks inside a wall's thickness or closer than `standoff`
 *   to any surface.
 * - **Free pass-through** (`passThrough: 'free'`) skips the parking: a
 *   step that would come within `standoff` of the surface goes straight
 *   through. Kept for comparison; the viewport uses `'catch'`.
 * - **Dolly** (`mode: 'dolly'`, Alt / Option + scroll) ignores geometry:
 *   a constant step per notch along the cursor ray, through anything.
 * - **Zoom out** is the mirror of the in-step (d → d · 1.1ⁿ), no catch.
 * - **Wheel normalization** ({@link zoomNotches}): pixel, line and page
 *   deltas are converted to notch units (a typical mouse notch ≈ 1), so a
 *   trackpad swipe or pinch zooms at the rate a mouse does.
 *
 * Distances are along the cursor ray from the camera; the caller moves the
 * camera and the orbit target together by `move · rayDir`.
 *
 * Ported verbatim from Modeler (src/components/wheelZoom.ts), whose viewport
 * is the reference for 3D View's motion (DR-045, John 2026-12-14). Change it
 * there and here together, with the same tests.
 */

/**
 * Fraction of the remaining distance one zoom-in notch covers: 1 − 1/1.1,
 * so a notch magnifies 1.1×, the step of every other view (2D View's
 * `WHEEL_STEP`, a parallel 3D view's `PARALLEL_ZOOM_STEP`; V13, John
 * 2026-12-24). It was 0.15 (1.18×).
 */
export const ZOOM_FRACTION_PER_NOTCH = 1 - 1 / 1.1;
/** Notches of zoom-in, while parked at a catch point, that pass through. */
export const PASS_THROUGH_NOTCHES = 0.9;
/** Largest notch count one wheel event may carry (a flung trackpad). */
const MAX_NOTCHES_PER_EVENT = 3;
/** A parked camera is within this multiple of `standoff` of the surface. */
const PARKED_SLACK = 1.5;
/** Most surfaces one pass-through will skip (thin wall layers). */
const MAX_PASS_LAYERS = 8;

/** Per-event inputs to {@link computeWheelZoom}. */
export interface WheelZoomInput {
    /** Signed notches: positive zooms in. See {@link zoomNotches}. */
    readonly notches: number;
    readonly mode: 'zoom' | 'dolly';
    readonly passThrough: 'catch' | 'free';
    /** Camera near distance. */
    readonly near: number;
    /** Diagonal of the model extents, or null for an empty scene. */
    readonly sceneDiagonal: number | null;
    /**
     * Distance along the cursor ray to the first surface strictly beyond
     * `from`, or null if none. Called with `from = near` for the surface
     * under the cursor, and again with larger `from` during a pass-through.
     */
    readonly firstHitBeyond: (from: number) => number | null;
    /**
     * Distance along the cursor ray to the point zoomed toward when the ray
     * hits nothing (the extents-depth plane), or null.
     */
    readonly fallbackDistance: number | null;
    /** Zoom-in notches accumulated while parked at the current catch point. */
    readonly parkedCredit: number;
}

/** Result of {@link computeWheelZoom}. */
export interface WheelZoomResult {
    /** Signed distance to move camera + target along the cursor ray (positive = forward). */
    readonly move: number;
    /** What happened, for the caller's feedback / tests. */
    readonly outcome: 'step' | 'caught' | 'parked' | 'passed' | 'none';
    /** The parked credit to carry into the next event. */
    readonly parkedCredit: number;
}

/**
 * The surface-standoff distance: how close a zoom may park to a surface,
 * and how far behind one a pass-through lands.
 */
export function zoomStandoff(near: number, sceneDiagonal: number | null): number {
    return Math.max(3 * near, 0.005 * (sceneDiagonal ?? 0));
}

/** The smallest zoom step per notch. */
export function zoomStepFloor(near: number, sceneDiagonal: number | null): number {
    return Math.max(2 * near, 0.002 * (sceneDiagonal ?? 0));
}

/**
 * Notches in a wheel event: positive for zoom-in (wheel up / pinch out).
 * Pixel deltas count 100 px as a notch; line deltas 33 lines-px (3 lines
 * ≈ one notch); page deltas 800 px. Clamped to ±{@link MAX_NOTCHES_PER_EVENT}.
 *
 */
export function zoomNotches(e: { deltaY: number; deltaMode: number }): number {
    const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 800 : 1);
    const n = -px / 100;
    return Math.max(-MAX_NOTCHES_PER_EVENT, Math.min(MAX_NOTCHES_PER_EVENT, n));
}

/** How far one wheel event moves the camera. See the module doc. */
export function computeWheelZoom(input: WheelZoomInput): WheelZoomResult {
    const { notches: n, near, sceneDiagonal } = input;
    if (n === 0 || !Number.isFinite(n)) return { move: 0, outcome: 'none', parkedCredit: input.parkedCredit };
    const floor = zoomStepFloor(near, sceneDiagonal);
    const standoff = zoomStandoff(near, sceneDiagonal);

    if (input.mode === 'dolly') {
        const unit = sceneDiagonal
            ? Math.max(0.02 * sceneDiagonal, floor)
            : Math.max(0.1 * (input.fallbackDistance ?? 10), floor);
        return { move: unit * n, outcome: 'step', parkedCredit: 0 };
    }

    const hit = input.firstHitBeyond(near);
    const target = hit ?? input.fallbackDistance ?? 10 * floor;

    if (n < 0) {
        const grow = Math.pow(1 - ZOOM_FRACTION_PER_NOTCH, n) - 1; // n < 0 ⇒ > 0
        return { move: -Math.max(grow * target, floor * -n), outcome: 'step', parkedCredit: 0 };
    }

    const step = Math.max((1 - Math.pow(1 - ZOOM_FRACTION_PER_NOTCH, n)) * target, floor * n);
    if (hit === null) return { move: step, outcome: 'step', parkedCredit: 0 };

    if (input.passThrough === 'catch' && hit <= standoff * PARKED_SLACK) {
        const credit = input.parkedCredit + n;
        if (credit < PASS_THROUGH_NOTCHES) return { move: 0, outcome: 'parked', parkedCredit: credit };
        return { move: passThroughLanding(hit, standoff, input.firstHitBeyond), outcome: 'passed', parkedCredit: 0 };
    }

    if (hit - step >= standoff) return { move: step, outcome: 'step', parkedCredit: 0 };
    if (input.passThrough === 'catch') {
        return { move: Math.max(0, hit - standoff), outcome: 'caught', parkedCredit: 0 };
    }
    return { move: passThroughLanding(hit, standoff, input.firstHitBeyond), outcome: 'passed', parkedCredit: 0 };
}

/**
 * Where a pass-through of the surface at `hit` lands: `standoff` behind
 * it, extended past every further surface closer than two standoffs
 * behind the last one passed, so the camera never ends up inside a thin
 * wall or within `standoff` of a surface.
 */
function passThroughLanding(
    hit: number,
    standoff: number,
    firstHitBeyond: (from: number) => number | null,
): number {
    let passed = hit;
    for (let i = 0; i < MAX_PASS_LAYERS; i++) {
        const next = firstHitBeyond(passed + 1e-9 * (1 + passed));
        if (next === null || next >= passed + 2 * standoff) break;
        passed = next;
    }
    return passed + standoff;
}
