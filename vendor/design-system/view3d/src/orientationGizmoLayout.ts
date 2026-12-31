/*
 * Ported verbatim from Modeler's src/core/render/orientationGizmoLayout.ts (John, 2026-12-14: Modeler's camera
 * is the reference for 3D View). Modeler's tolerance names are inlined as
 * their values.
 */
/**
 * orientationGizmoLayout — the pure math behind the viewport orientation
 * gizmo (`src/components/OrientationGizmo.tsx`), modeled on Blender's
 * navigation gizmo.
 *
 * The gizmo shows the six axis directions of the ACTIVE coordinate frame
 * (ADR-044 — the CCS at the leaf of `activePath`, else the WCS) as balls
 * around a center, rotated with the camera. The positive balls carry their
 * axis letter and a stem back to the center; the negative balls are quieter.
 * Clicking a ball looks along that axis TOWARD the center (the camera sits
 * on the ball's side), mapped onto the standard view presets; clicking the
 * ball that is already facing the viewer flips to the opposite side, as
 * Blender does. Dragging anywhere on the gizmo orbits the view.
 *
 * Everything here is DOM- and React-free so it can be unit tested.
 */

import { Matrix4, Quaternion, Spherical, Vector3 } from 'three';

import {
    VIEW_PRESET_ORBIT_DOT,
    computeViewPresetViewDir,
    type ViewPresetName,
} from './viewPresets';
/** Modeler's ORBIT_POLAR_MARGIN: 1000 × its angular resolution (1e-6 rad). */
const ORBIT_POLAR_MARGIN = 1e-3;

// ── Layout constants (CSS px) ───────────────────────────────────────────────

/**
 * Side of the gizmo's square box.
 * @internal
 */
export const ORIENTATION_GIZMO_SIZE_PX = 96;
/**
 * Inset of the box from the top edge of the viewport's clear region (the
 * canvas less the floating islands, DR-037). Clears the Inspector show/hide
 * toggle (`.layout-inspector-toggle`, 24 px at 8 px from the corner) that
 * shares the clear region's top-right corner.
 * @internal
 */
export const ORIENTATION_GIZMO_TOP_PX = 40;
/**
 * Inset of the box from the clear region's right edge — aligned with that toggle.
 * @internal
 */
export const ORIENTATION_GIZMO_RIGHT_PX = 8;
/**
 * Distance from the center to a ball's center for an axis lying in the screen plane.
 * @internal
 */
export const ORIENTATION_GIZMO_AXIS_PX = 34;
/**
 * Radius of a positive-axis ball (the lettered ones).
 * @internal
 */
export const ORIENTATION_GIZMO_BALL_PX = 9;
/**
 * Radius of a negative-axis ball.
 * @internal
 */
export const ORIENTATION_GIZMO_NEG_BALL_PX = 7.5;
/**
 * Radius of the hover backdrop disc.
 * @internal
 */
export const ORIENTATION_GIZMO_BACKDROP_PX = ORIENTATION_GIZMO_SIZE_PX / 2 - 1;

/**
 * Orbit sensitivity of a drag on the gizmo, radians per CSS pixel. A drag
 * across the gizmo's full width turns the view a little over 180°, close to
 * Blender's feel.
 * @internal
 */
export const ORIENTATION_GIZMO_ORBIT_RAD_PER_PX = Math.PI / ORIENTATION_GIZMO_SIZE_PX;

/**
 * Pointer travel, px, below which a press-release on a ball is a click (snap
 * to that view) rather than a drag (orbit).
 * @internal
 */
export const ORIENTATION_GIZMO_CLICK_SLOP_PX = 3;

/**
 * Dot product above which the view already looks along a ball's axis, so a
 * click on that ball flips to the opposite view instead. Matches the
 * orbit-away threshold's order of magnitude (~0.8°).
 * @internal
 */
export const ORIENTATION_GIZMO_ALIGNED_DOT = 0.9999;

/**
 * Radius of the center hot spot that toggles parallel / perspective (Unity's
 * center cube). It wins over a ball drawn across it, so it stays reachable
 * when an axis faces the viewer; that ball's outer ring still picks it.
 * @internal
 */
export const ORIENTATION_GIZMO_CENTER_PX = 5;

/**
 * Side of each button in the row under the disc: the House compact icon
 * button (WCAG 2.5.8's 24 px floor).
 * @internal
 */
export const ORIENTATION_GIZMO_BUTTON_PX = 24;

/**
 * Opacity of the whole gizmo at rest; it comes to full strength while the
 * pointer or keyboard focus is on it, or during a drag (Autodesk's inactive
 * ViewCube). Quiet over the work until it is wanted.
 * @internal
 */
export const ORIENTATION_GIZMO_IDLE_OPACITY = 0.5;

/** Keeps a drag-orbit off the poles so OrbitControls' Z-up frame never degenerates. */
const POLAR_EPS = ORBIT_POLAR_MARGIN;

// ── Axes ────────────────────────────────────────────────────────────────────

/**
 * Which axis of the active frame.
 * @internal
 */
export type GizmoAxis = 'x' | 'y' | 'z';

/**
 * One of the six balls.
 * @internal
 */
export interface GizmoAxisId {
    axis: GizmoAxis;
    /** +1 for the lettered ball, −1 for its opposite. */
    sign: 1 | -1;
}

/**
 * Stable key for a ball (`'+x'`, `'-z'`, …).
 * @internal
 */
export function gizmoAxisKey(id: GizmoAxisId): string {
    return `${id.sign > 0 ? '+' : '-'}${id.axis}`;
}

/**
 * The six balls in a fixed order.
 * @internal
 */
export const GIZMO_AXES: readonly GizmoAxisId[] = [
    { axis: 'x', sign: 1 },
    { axis: 'y', sign: 1 },
    { axis: 'z', sign: 1 },
    { axis: 'x', sign: -1 },
    { axis: 'y', sign: -1 },
    { axis: 'z', sign: -1 },
];

const AXIS_INDEX: Record<GizmoAxis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

/**
 * A ball's place on screen, relative to the gizmo center.
 * @internal
 */
export interface GizmoBallLayout extends GizmoAxisId {
    /** Screen offset from the gizmo center, px, +x right, +y DOWN (SVG). */
    x: number;
    y: number;
    /** View-space depth of the axis tip: +1 points at the viewer, −1 away. */
    depth: number;
}

const _dir = new Vector3();
const _invView = new Quaternion();

/**
 * Lay out the six balls for a camera orientation.
 *
 * @param cameraQuaternion The camera's world orientation (`camera.quaternion`
 *   for an unparented camera).
 * @param ccsToWcs The active frame's CCS→WCS transform; only its rotation is
 *   used (directions go through `transformDirection`).
 * @returns The balls sorted BACK TO FRONT (draw order), so the ball nearest
 *   the viewer paints last and wins the pick.
 * @internal
 */
export function layoutOrientationGizmo(
    cameraQuaternion: Quaternion,
    ccsToWcs: Matrix4,
): GizmoBallLayout[] {
    _invView.copy(cameraQuaternion).invert();
    const balls: GizmoBallLayout[] = GIZMO_AXES.map((id) => {
        _dir.set(0, 0, 0).setComponent(AXIS_INDEX[id.axis], id.sign);
        _dir.transformDirection(ccsToWcs).applyQuaternion(_invView);
        return {
            ...id,
            x: _dir.x * ORIENTATION_GIZMO_AXIS_PX,
            y: -_dir.y * ORIENTATION_GIZMO_AXIS_PX,
            depth: _dir.z,
        };
    });
    // Stable for ties: a positive ball draws over its equal-depth sibling.
    return balls.sort((a, b) => a.depth - b.depth || a.sign - b.sign);
}

/**
 * The ball under a point, or `null`. `px`, `py` are relative to the gizmo
 * center in the same frame as {@link GizmoBallLayout}. Balls are tested
 * front to back, so an overlapped ball loses to the one drawn over it.
 * @internal
 */
export function pickOrientationGizmoBall(
    balls: readonly GizmoBallLayout[],
    px: number,
    py: number,
): GizmoBallLayout | null {
    for (let i = balls.length - 1; i >= 0; i--) {
        const b = balls[i];
        const r = b.sign > 0 ? ORIENTATION_GIZMO_BALL_PX : ORIENTATION_GIZMO_NEG_BALL_PX;
        const dx = px - b.x;
        const dy = py - b.y;
        if (dx * dx + dy * dy <= r * r) return b;
    }
    return null;
}

/**
 * Whether a point (relative to the gizmo center) is on the center hot spot.
 * @internal
 */
export function hitsOrientationGizmoCenter(px: number, py: number): boolean {
    return px * px + py * py <= ORIENTATION_GIZMO_CENTER_PX ** 2;
}

// ── Click → view ────────────────────────────────────────────────────────────

/**
 * The view preset that puts the camera on a ball's side of the model,
 * looking toward the center (Blender: click −Y for the front view).
 * @internal
 */
export function presetForGizmoAxis(id: GizmoAxisId): ViewPresetName {
    switch (id.axis) {
        case 'x': return id.sign > 0 ? 'right' : 'left';
        case 'y': return id.sign > 0 ? 'back' : 'front';
        case 'z': return id.sign > 0 ? 'plan' : 'bottom';
    }
}

/**
 * The preset a click on `id` should request. When the viewer is already
 * looking along that axis (the ball faces them), the click flips to the
 * opposite side instead — Blender's behavior, and the only way to reach
 * the far side of an axis whose opposite ball is hidden behind the center.
 *
 * @param viewDir The live world target→camera unit direction.
 * @param ccsToWcs The active frame's CCS→WCS transform.
 * @internal
 */
export function presetForGizmoClick(
    id: GizmoAxisId,
    viewDir: Vector3,
    ccsToWcs: Matrix4,
): ViewPresetName {
    _dir.set(0, 0, 0).setComponent(AXIS_INDEX[id.axis], id.sign).transformDirection(ccsToWcs);
    const aligned = _dir.dot(viewDir) > ORIENTATION_GIZMO_ALIGNED_DOT;
    return presetForGizmoAxis(aligned ? { axis: id.axis, sign: id.sign > 0 ? -1 : 1 } : id);
}

// ── Drag → orbit ────────────────────────────────────────────────────────────

const _offset = new Vector3();
const _spherical = new Spherical();
const _toYUp = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(0, 1, 0));
const _fromYUp = _toYUp.clone().invert();

/**
 * Turntable orbit about world Z (the app is Z-up), the rotation a drag on the
 * gizmo applies: dragging right swings the view as if grabbing the gizmo and
 * turning it right; dragging down tips the top toward the viewer. Blender's
 * gizmo drag, and the same sense as the middle-button orbit.
 *
 * @returns The new camera position (a fresh vector) at the same distance
 *   from `target`. The camera must then `lookAt(target)` (OrbitControls'
 *   `update()` does that).
 * @internal
 */
export function orbitCameraPosition(
    position: Vector3,
    target: Vector3,
    dxPx: number,
    dyPx: number,
): Vector3 {
    _offset.subVectors(position, target).applyQuaternion(_toYUp);
    _spherical.setFromVector3(_offset);
    _spherical.theta -= dxPx * ORIENTATION_GIZMO_ORBIT_RAD_PER_PX;
    _spherical.phi -= dyPx * ORIENTATION_GIZMO_ORBIT_RAD_PER_PX;
    _spherical.phi = Math.min(Math.PI - POLAR_EPS, Math.max(POLAR_EPS, _spherical.phi));
    _spherical.makeSafe();
    return new Vector3().setFromSpherical(_spherical).applyQuaternion(_fromYUp).add(target);
}

// ── Quarter turns ───────────────────────────────────────────────────────────

const _turnOffset = new Vector3();
const WORLD_Z = new Vector3(0, 0, 1);

/**
 * Turn the view a quarter turn about the vertical through the orbit target —
 * the rotate arrows (Autodesk ViewCube, Onshape, FreeCAD). The camera keeps
 * its distance and height; only its azimuth moves.
 *
 * `sense` is how the model appears to turn ON SCREEN: `1` clockwise, `−1`
 * counter-clockwise. Looking down or level (Plan, elevations, Iso) the model
 * turns clockwise when the camera swings counter-clockwise about +Z; looking
 * up (Bottom) the screen is mirrored, so the swing reverses. In Plan this
 * rotates the drawing on screen; from an elevation it steps to the next side;
 * from Iso it steps to the next iso corner.
 *
 * @returns The new camera position (a fresh vector).
 * @internal
 */
export function turnViewQuarter(position: Vector3, target: Vector3, sense: 1 | -1): Vector3 {
    _turnOffset.subVectors(position, target);
    // "Looking up" means clearly from below (Bottom), not an elevation whose
    // camera height is ±1e-15 — the sign of a level view is noise.
    const lookingUp = _turnOffset.z < -0.5 * _turnOffset.length();
    const angle = (Math.PI / 2) * sense * (lookingUp ? -1 : 1);
    return _turnOffset.applyAxisAngle(WORLD_Z, angle).add(target).clone();
}

const PRESETS_BY_MATCH_ORDER: readonly ViewPresetName[] = [
    'plan', 'bottom', 'front', 'back', 'left', 'right', 'iso',
];

/**
 * The view preset a target→camera direction already is, or `null` for a free
 * view. Uses the orbit-away threshold, so it agrees with the status-bar
 * indicator about what counts as "still in that view".
 * @internal
 */
export function presetMatchingViewDir(viewDir: Vector3, ccsToWcs: Matrix4): ViewPresetName | null {
    for (const name of PRESETS_BY_MATCH_ORDER) {
        if (computeViewPresetViewDir(name, ccsToWcs).dot(viewDir) >= VIEW_PRESET_ORBIT_DOT) return name;
    }
    return null;
}
