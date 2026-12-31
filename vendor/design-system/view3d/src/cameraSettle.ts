/*
 * cameraSettle: ported verbatim from Modeler src/core/render/cameraSettle.ts (Modeler's viewport is the
 * reference for 3D View: John, 2026-12-14); imports retargeted, Modeler's
 * tolerance constants inlined. Modeler's editor imports it from here. Not
 * re-exported from the index.
 */
/**
 * cameraSettle — "is the camera moving, and has it just come to rest?", for
 * overlays that should hold still during a camera gesture and re-lay out once
 * it ends (the viewport scale bar, plan 084 Phase 3 follow-up).
 *
 * Source-agnostic: motion is any frame-to-frame change in the camera's world
 * matrix, its projection matrix, or the viewport size — so a pan, wheel zoom,
 * orbit, keyboard or programmatic move, projection flip and resize all count,
 * with no dependence on OrbitControls start / end events.
 *
 * Pure: no scene, no React, no DOM, no wall clock. The caller supplies the
 * frame time (R3F's frame clock in production, a hand-driven value in tests),
 * so a sequence of frames always yields the same sequence of decisions.
 */
import type { Camera } from 'three';
/** Modeler's PARAM_RESOLUTION (src/core/math/tolerances/basis.ts). */
const PARAM_RESOLUTION = 1e-9;

/**
 * Relative tolerance for "unchanged": two values are equal when they differ
 * by at most this fraction of the larger magnitude (floored at 1). Far below
 * any on-screen movement; above float noise from re-deriving the same matrix.
 * @internal
 */
export const CAMERA_SETTLE_EPSILON = PARAM_RESOLUTION;

/** Snapshot length: 16 world-matrix + 16 projection-matrix elements + width + height. */
const SNAPSHOT_LENGTH = 34;

/**
 * What an overlay should do this frame.
 *
 * - `'layout'` — recompute now (no layout yet, or the camera has just settled).
 * - `'hold'` — the camera is moving (or has not been still for the settle
 *   time): keep the previous layout, recompute nothing.
 * - `'keep'` — the camera has not changed since the last layout: nothing to do.
 * @internal
 */
export type CameraSettleDecision = 'layout' | 'hold' | 'keep';

/** @internal */
export interface CameraSettleState {
    /** The camera as of the previous frame, or `null` before the first frame. */
    snapshot: Float64Array | null;
    /** Frame time (ms) of the last observed change. */
    lastChangeMs: number;
    /** The camera changed since the last layout, and a settle layout is owed. */
    pending: boolean;
}

/** @internal */
export function createCameraSettleState(): CameraSettleState {
    return { snapshot: null, lastChangeMs: 0, pending: false };
}

function fill(out: Float64Array, camera: Camera, width: number, height: number): void {
    const m = camera.matrixWorld.elements;
    const p = camera.projectionMatrix.elements;
    for (let i = 0; i < 16; i++) {
        out[i] = m[i];
        out[16 + i] = p[i];
    }
    out[32] = width;
    out[33] = height;
}

function differs(a: Float64Array, b: Float64Array): boolean {
    for (let i = 0; i < SNAPSHOT_LENGTH; i++) {
        const x = a[i];
        const y = b[i];
        if (x === y) continue;
        if (!(Math.abs(x - y) <= CAMERA_SETTLE_EPSILON * Math.max(1, Math.abs(x), Math.abs(y)))) return true;
    }
    return false;
}

const _scratch = new Float64Array(SNAPSHOT_LENGTH);

/**
 * Observe one frame and decide. Mutates `state`.
 *
 * The camera's matrices must be current (call `camera.updateMatrixWorld()`
 * first). The rules, in order:
 *
 * 1. Any change from the previous frame (beyond {@link CAMERA_SETTLE_EPSILON})
 *    marks the camera as moving at `nowMs` and owes a settle layout.
 * 2. No layout yet ⇒ `'layout'` immediately — the first frame, or the frame
 *    an overlay is (re-)enabled, never waits for a settle.
 * 3. Changed within the last `settleMs` ⇒ `'hold'`.
 * 4. Still for at least `settleMs` with a settle owed ⇒ `'layout'`, once.
 * 5. Otherwise `'keep'`.
 *
 * A `'layout'` from rule 2 also clears the owed settle and the motion clock:
 * that layout already saw this frame's camera. (If the camera keeps moving,
 * rule 1 starts both again next frame.)
 *
 * @param hasLayout whether the overlay currently holds a layout.
 * @param nowMs     the frame time, ms (monotonic; any origin).
 * @param settleMs  how long the camera must be unchanged to count as settled.
 * @internal
 */
export function cameraSettleStep(
    state: CameraSettleState,
    camera: Camera,
    width: number,
    height: number,
    hasLayout: boolean,
    nowMs: number,
    settleMs: number,
): CameraSettleDecision {
    fill(_scratch, camera, width, height);
    if (!state.snapshot) {
        state.snapshot = new Float64Array(SNAPSHOT_LENGTH);
        state.snapshot.set(_scratch);
        state.lastChangeMs = nowMs;
        state.pending = true;
    } else if (differs(state.snapshot, _scratch)) {
        state.snapshot.set(_scratch);
        state.lastChangeMs = nowMs;
        state.pending = true;
    }

    if (!hasLayout) {
        // This layout sees this frame's camera: nothing is owed, and a camera
        // that stays put from here is still, not "recently moved".
        state.pending = false;
        state.lastChangeMs = -Infinity;
        return 'layout';
    }
    if (nowMs - state.lastChangeMs < settleMs) return 'hold';
    if (state.pending) {
        state.pending = false;
        return 'layout';
    }
    return 'keep';
}
