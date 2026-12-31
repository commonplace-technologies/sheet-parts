// Where the paper light's key stands (DR-045, contract §4.1). Dependency-free.
//
// The key turns with the camera, held at a fixed offset from the eye: the
// draftsman's light over the viewer's shoulder. A key AT the eye (a plain
// headlight) lights every face by its angle to the line of sight alone, so
// in an isometric view the top and both sides meet it at the same angle and
// take the same tone: the box reads as a wireframe that can flip. Offset to
// one side and up, the key gives top, left and right three tones from every
// orbit angle. A key fixed in the world (a sun) cannot promise that; for a
// daylight study use View3D.setSun.

import type { Vec3 } from './orbitCamera';

/** The key's offset from the line of sight, in degrees. */
export interface PaperKeyOffset {
    /** Toward the viewer's left (+) or right (-) of the line of sight. */
    readonly azimuth: number;
    /** Above (+) or below (-) the line of sight, toward screen-up. */
    readonly elevation: number;
}

/** The default: over the left shoulder, 30° left and 45° up. */
export const DEFAULT_PAPER_KEY: PaperKeyOffset = Object.freeze({ azimuth: 30, elevation: 45 });

/** The key at the eye, the light before DR-045's offset: one tone for faces equally oblique to the view. */
export const HEADLIGHT_PAPER_KEY: PaperKeyOffset = Object.freeze({ azimuth: 0, elevation: 0 });

const RAD = Math.PI / 180;

function sub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function cross(a: Vec3, b: Vec3): Vec3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm(a: Vec3): Vec3 { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

/**
 * The unit direction from the target toward the key, in the view's Z-up
 * space, for a camera at `eye` looking at `target`. Straight above or below
 * the target, `poleUp` stands in for screen-up (as the camera does).
 */
export function paperKeyDirection(eye: Vec3, target: Vec3, poleUp: Vec3, offset: PaperKeyOffset = DEFAULT_PAPER_KEY): Vec3 {
    const toEye = norm(sub(eye, target));
    const forward: Vec3 = [-toEye[0], -toEye[1], -toEye[2]];
    let right = cross(forward, [0, 0, 1]);
    if (Math.hypot(right[0], right[1], right[2]) < 1e-6) right = cross(forward, poleUp);
    right = norm(right);
    const up = cross(right, forward);
    const az = offset.azimuth * RAD;
    const el = offset.elevation * RAD;
    const ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
    return norm([
        ce * (ca * toEye[0] - sa * right[0]) + se * up[0],
        ce * (ca * toEye[1] - sa * right[1]) + se * up[1],
        ce * (ca * toEye[2] - sa * right[2]) + se * up[2],
    ]);
}
