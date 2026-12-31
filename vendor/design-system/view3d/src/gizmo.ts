/**
 * The orientation gizmo in a 3D View's top-right corner, as Modeler draws it
 * (`OrientationGizmo`, after Blender's).
 *
 * Six balls show the world axes as the camera sees them. The +X, +Y and +Z
 * balls are filled, lettered and carry a stem to the center; their opposites
 * are hollow and show their name on hover.
 *
 * - **Click a ball** to look from that side (+Z Plan, −Z Bottom, −Y Front,
 *   +Y Back, +X Right, −X Left). Clicking the ball that already faces you
 *   flips to the opposite side.
 * - **Drag** on the gizmo to orbit.
 * - **Click the center** to switch parallel and perspective.
 * - **↺ / ↻** turn the view a quarter turn about the vertical; **Iso**
 *   returns to the pictorial view.
 * - At rest the gizmo sits at half strength and comes up to full under the
 *   pointer or keyboard focus, so it stays quiet over the work.
 *
 * The gizmo itself is Modeler's, drawn by `orientationGizmoHud.ts` (6.33.0);
 * this file keeps where a View3D puts it and the OrbitCamera forms of its
 * layout and turns, which apps and tests may call without a DOM.
 */
import { add, basis, length, sub, type OrbitCamera, type Vec3, type ViewPresetName } from './orbitCamera';

export const GIZMO_SIZE_PX = 96;
export const GIZMO_TOP_PX = 8;
export const GIZMO_RIGHT_PX = 8;
/** Which top corner of the view the gizmo sits in. */
export type GizmoCorner = 'top-right' | 'top-left';
/** Center to a ball, CSS px, for an axis square to the screen. */
export const GIZMO_AXIS_PX = 34;
export const GIZMO_BALL_PX = 9;
export const GIZMO_NEG_BALL_PX = 7.5;
export const GIZMO_CENTER_PX = 5;
export const GIZMO_BUTTON_PX = 24;
export const GIZMO_IDLE_OPACITY = 0.5;
export const GIZMO_CLICK_SLOP_PX = 3;
/** A drag across the gizmo's width turns the view half a turn. */
export const GIZMO_ORBIT_PX_PER_TURN = 2 * GIZMO_SIZE_PX;

export interface GizmoAxis { readonly axis: 0 | 1 | 2; readonly sign: 1 | -1 }
export const GIZMO_AXES: readonly GizmoAxis[] = [
    { axis: 0, sign: 1 }, { axis: 1, sign: 1 }, { axis: 2, sign: 1 },
    { axis: 0, sign: -1 }, { axis: 1, sign: -1 }, { axis: 2, sign: -1 },
];
const NAMES = ['X', 'Y', 'Z'];
export const gizmoLabel = (a: GizmoAxis): string => `${a.sign > 0 ? '' : '−'}${NAMES[a.axis]}`;

export interface GizmoBall extends GizmoAxis {
    /** Offset from the gizmo's center, CSS px, y down. */
    readonly x: number;
    readonly y: number;
    /** Toward the viewer, −1 to 1. */
    readonly depth: number;
}

/** The balls for `cam`, back to front. */
export function gizmoLayout(cam: OrbitCamera): GizmoBall[] {
    const { right, up, forward } = basis(cam);
    return GIZMO_AXES.map((a) => {
        const d: Vec3 = [a.axis === 0 ? a.sign : 0, a.axis === 1 ? a.sign : 0, a.axis === 2 ? a.sign : 0];
        const dot = (v: Vec3): number => v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
        return { ...a, x: dot(right) * GIZMO_AXIS_PX, y: -dot(up) * GIZMO_AXIS_PX, depth: -dot(forward) };
    }).sort((p, q) => p.depth - q.depth);
}

/** The ball under (`x`, `y`) from the center, front-most first, or null. */
export function gizmoBallAt(balls: readonly GizmoBall[], x: number, y: number): GizmoBall | null {
    for (let i = balls.length - 1; i >= 0; i--) {
        const b = balls[i];
        const r = b.sign > 0 ? GIZMO_BALL_PX : GIZMO_NEG_BALL_PX;
        if (Math.hypot(x - b.x, y - b.y) <= r + 1) return b;
    }
    return null;
}

const PRESET: Record<string, ViewPresetName> = { '2:1': 'plan', '2:-1': 'bottom', '1:-1': 'front', '1:1': 'back', '0:1': 'right', '0:-1': 'left' };
/** The view a ball looks from. */
export function gizmoPreset(a: GizmoAxis): ViewPresetName {
    return PRESET[`${a.axis}:${a.sign}`];
}

/** The view a click on `a` asks for: its side, or the opposite one if the camera already looks from there. */
export function gizmoClickPreset(cam: OrbitCamera, a: GizmoAxis): ViewPresetName {
    const { forward } = basis(cam);
    const facing = -forward[a.axis] * a.sign > 0.9999;
    return gizmoPreset(facing ? { axis: a.axis, sign: (-a.sign) as 1 | -1 } : a);
}

const turnZ = (v: Vec3, angle: number): Vec3 => {
    const c = Math.cos(angle), s = Math.sin(angle);
    return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
};

/**
 * A quarter turn about the vertical (`sense` +1 counterclockwise seen from
 * above). In Plan or Bottom the drawing turns on screen; from an elevation
 * it steps to the next side; from Iso to the next corner.
 */
export function turnQuarter(cam: OrbitCamera, sense: 1 | -1): OrbitCamera {
    const o = sub(cam.eye, cam.target);
    const lookingUp = o[2] < -0.5 * length(o);
    const angle = (Math.PI / 2) * sense * (lookingUp ? -1 : 1);
    return { ...cam, eye: add(cam.target, turnZ(o, angle)), poleUp: turnZ(cam.poleUp, angle) };
}
