/*
 * Ported verbatim from Modeler's src/core/scene/viewPresets.ts (John, 2026-12-14: Modeler's camera
 * is the reference for 3D View). Modeler's tolerance names are inlined as
 * their values.
 */
/**
 * viewPresets — ADR-052 Phase 4 PR-1: standard parallel view presets.
 *
 * Pure math for the six canonical architectural view directions (Plan /
 * Front / Back / Left / Right / Iso). A preset is a CAMERA MOVE, not a
 * persistent entity (the ADR-052 §4 `Camera`-preset constructors — plan
 * slab / elevation halfspace cut conventions, `ProjectedEntity`, saved
 * named views — are later Phase-4 PRs): selecting one orients the live
 * ORTHOGRAPHIC viewport camera to the canonical direction expressed in
 * the ACTIVE coordinate frame (ADR-044 — the CCS at the leaf of
 * `activePath` when inside a Context, else the WCS) and zoom-extents-
 * frames the model via the existing #486 framing helpers.
 *
 * Conventions (Z-up world, architectural):
 *   - **Plan** looks down −Z (camera above the model). Screen-up is the
 *     frame's +Y ("north up") via the epsilon-tilt described below.
 *   - **Front** looks along +Y (camera on the −Y side); **Back** is the
 *     mirror. **Left** looks along +X (camera on −X); **Right** mirrors.
 *     Screen-up is the frame's +Z (verticals stay vertical).
 *   - **Iso** is the standard pictorial: camera along the frame's
 *     normalized (+1, −1, +1), matching the app's boot orbit
 *     `[10, −10, 10]`.
 *
 * The returned direction is the world-space **target→camera** unit
 * vector — the same convention `computeOrthoZoomForBoundingBox` /
 * `computeFramingForBoundingBox` consume (`position = target + dir·d`).
 *
 * ## The plan-view epsilon tilt
 *
 * The viewport camera keeps `up = (0, 0, 1)` (Z-up — OrbitControls
 * derives its orbit pole from `camera.up`, and re-pointing it per-preset
 * would corrupt every subsequent orbit gesture). A straight-down plan
 * view is exactly parallel to that up vector, which makes `lookAt`
 * degenerate (three.js falls back to an arbitrary perturbation whose
 * screen-up lands on −X, not the drafting convention's +Y). Instead of
 * mutating `camera.up`, the preset direction itself is tilted by
 * {@link VIEW_PRESET_TILT} radians away from the degenerate axis, toward
 * the frame's south (−Y), so `lookAt` resolves screen-up ≈ frame +Y
 * ("north up") deterministically. ~0.06° — visually indistinguishable
 * from a true plan under parallel projection, and OrbitControls sees a
 * regular (non-polar) orbit. The same guard generalizes to any preset a
 * rotated CCS pitches into world-vertical (e.g. a Front elevation inside
 * a Context rotated 90° about X): whenever the computed direction is
 * within {@link VIEW_PRESET_TILT} of ±world-up, it is tilted the same
 * way — toward −(screen-up hint) when looking down, toward +hint when
 * looking up (the bottom view), so screen-up lands on the hint either way.
 */

import { Matrix4, Vector3 } from 'three';
/** Modeler's PLAN_VIEW_TILT: 1000 × its angular resolution (1e-6 rad). */
const PLAN_VIEW_TILT = 1e-3;

/**
 * The six standard parallel view presets (Lane A §1A acceptance list),
 * plus `bottom` — reachable only from the orientation gizmo's −Z ball, so
 * it is deliberately absent from {@link VIEW_PRESET_NAMES} (the status-bar
 * picker and the `view.preset.*` action catalog).
 * @internal
 */
export type ViewPresetName = 'plan' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso';

/**
 * Display order for preset pickers (status bar / menus).
 * @internal
 */
export const VIEW_PRESET_NAMES: readonly ViewPresetName[] = [
    'plan',
    'front',
    'back',
    'left',
    'right',
    'iso',
];

/**
 * Compact display label per preset (status-bar picker + tests).
 * @internal
 */
export const VIEW_PRESET_LABELS: Record<ViewPresetName, string> = {
    plan: 'Plan',
    bottom: 'Bottom',
    front: 'Front',
    back: 'Back',
    left: 'Left',
    right: 'Right',
    iso: 'Iso',
};

/**
 * Tilt angle (radians, small-angle ≈ its own sine) applied to a preset
 * direction that lands parallel to the camera's world up — see the
 * module doc ("plan-view epsilon tilt"). 1e-3 rad ≈ 0.057°.
 * @internal
 */
export const VIEW_PRESET_TILT = PLAN_VIEW_TILT;

/**
 * Orbit-away threshold: while a preset is current, the controller
 * compares the live target→camera direction against the direction the
 * preset applied; a dot product below this clears the "current preset"
 * indicator (Lane A §1A — orbiting away silently drops it). Since
 * interaction contract Q-C8 no pointer gesture can orbit while
 * `isProjectionPlaneView` (`projectionPlaneView.ts`) holds (see
 * `middleDragNavigation.ts`),
 * so in practice only the Iso preset is dropped this way. 0.9999 ≈
 * 0.8°: far above numeric noise from `OrbitControls.update()`, far
 * below any deliberate orbit drag. Pan and the zoom-to-cursor wheel
 * translate camera + target together (direction-preserving), so they
 * do NOT drop the preset — only orbiting does.
 * @internal
 */
export const VIEW_PRESET_ORBIT_DOT = 0.9999;

/** World up — the viewport cameras mount with `up = [0, 0, 1]`. */
const WORLD_UP = new Vector3(0, 0, 1);

/**
 * Frame-local target→camera directions per preset (Z-up). Plan places
 * the camera at +Z looking down; Front places it at −Y looking +Y (the
 * architectural "front of the building faces south" convention); Iso matches the boot orbit's (+1, −1, +1) octant.
 */
const LOCAL_VIEW_DIR: Record<ViewPresetName, [number, number, number]> = {
    plan: [0, 0, 1],
    bottom: [0, 0, -1],
    front: [0, -1, 0],
    back: [0, 1, 0],
    left: [-1, 0, 0],
    right: [1, 0, 0],
    iso: [1, -1, 1],
};

/**
 * Frame-local screen-up hint per preset — the direction the preset wants
 * pointing up the screen, used ONLY to resolve the degenerate
 * world-vertical case (see module doc). Plan wants frame-north (+Y) up;
 * everything else wants frame-vertical (+Z) up.
 */
const LOCAL_UP_HINT: Record<ViewPresetName, [number, number, number]> = {
    plan: [0, 1, 0],
    bottom: [0, -1, 0],
    front: [0, 0, 1],
    back: [0, 0, 1],
    left: [0, 0, 1],
    right: [0, 0, 1],
    iso: [0, 0, 1],
};

/**
 * The world-space frame vectors of a view preset, expressed in the active
 * coordinate frame — the shared direction math both consumers reuse
 * (single source; do not duplicate the tables):
 *
 * - {@link computeViewPresetViewDir} (Phase 4 PR-1) applies the epsilon
 *   tilt on top of `viewDir` for the live viewport (OrbitControls owns the
 *   camera's `up`, so the degenerate world-vertical case is resolved by
 *   tilting the direction).
 * - The Phase-4 PR-2 drawing-plane camera constructors
 *   (`drawingPlaneCameras.ts`) instead commit `upHint` as the persisted
 *   camera's own honest `up` vector — a persisted `Camera` entity owns its
 *   up, so it needs **no** tilt and its projection plane stays exactly
 *   axis-true (a 0.057°-tilted plan plane would drift z across the sheet).
 *
 * - `viewDir` — unit **target→camera** direction, world space.
 * - `upHint` — the preset's screen-up direction, world space (frame +Y
 *   "north" for plan, frame +Z for everything else). Unit for any
 *   rotation+uniform-scale frame; not guaranteed orthogonal to `viewDir`
 *   under shear (callers that need a strict frame orthonormalize —
 *   contract §4's `u = w × up` does this by construction).
 * @internal
 */
export interface ViewPresetFrameVectors {
    viewDir: Vector3;
    upHint: Vector3;
}

/**
 * Compute the untilted world-space frame vectors for `preset` in the
 * active coordinate frame — see {@link ViewPresetFrameVectors} for the
 * two consumers and why the tilt is NOT applied here.
 *
 * @param preset Which canonical view to compute.
 * @param ccsToWcs The active frame's CCS→WCS transform
 *   (`activeCcsToWcsMatrix(activePath)` — identity at the WCS root, per
 *   ADR-044). Only the rotation content matters: directions go through
 *   `Vector3.transformDirection` (upper-3×3 then re-normalize), so a
 *   scaled Context still yields unit directions.
 * @returns Fresh `Vector3`s; callers may mutate freely.
 * @internal
 */
export function computeViewPresetFrameVectors(
    preset: ViewPresetName,
    ccsToWcs: Matrix4,
): ViewPresetFrameVectors {
    return {
        viewDir: new Vector3(...LOCAL_VIEW_DIR[preset])
            .normalize()
            .transformDirection(ccsToWcs),
        upHint: new Vector3(...LOCAL_UP_HINT[preset])
            .normalize()
            .transformDirection(ccsToWcs),
    };
}

/**
 * Compute the world-space **target→camera** unit direction for `preset`
 * expressed in the active coordinate frame.
 *
 * @param preset Which canonical view to compute.
 * @param ccsToWcs The active frame's CCS→WCS transform
 *   (`activeCcsToWcsMatrix(activePath)` — identity at the WCS root, per
 *   ADR-044). Only the rotation content matters: directions go through
 *   `Vector3.transformDirection` (upper-3×3 then re-normalize), so a
 *   scaled Context still yields a unit direction.
 * @returns A fresh unit `Vector3`; callers may mutate freely.
 * @internal
 */
export function computeViewPresetViewDir(
    preset: ViewPresetName,
    ccsToWcs: Matrix4,
): Vector3 {
    const { viewDir: dir, upHint } = computeViewPresetFrameVectors(preset, ccsToWcs);

    // Degeneracy guard — direction (anti)parallel to the camera's world
    // up within the tilt angle: tilt so lookAt resolves screen-up ≈ +hint
    // (see module doc). Looking DOWN (dir ≈ +up) that means tilting toward
    // −hint; looking UP (dir ≈ −up, the bottom view) the same screen-up
    // needs the opposite tilt, hence the sign. cos(t) ≈ 1 − t²/2;
    // comparing |dot| against cos(VIEW_PRESET_TILT) keeps the check in the
    // same angular units as the tilt itself.
    const cosTilt = Math.cos(VIEW_PRESET_TILT);
    const upDot = dir.dot(WORLD_UP);
    if (Math.abs(upDot) >= cosTilt) {
        dir.addScaledVector(upHint, -Math.sign(upDot) * VIEW_PRESET_TILT).normalize();
    }

    return dir;
}
