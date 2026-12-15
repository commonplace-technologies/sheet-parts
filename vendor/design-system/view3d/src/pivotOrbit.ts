/**
 * pivotOrbit: an orbit about a pivot chosen when the press starts, as
 * Modeler's viewport orbits (Modeler src/components/pivotOrbit.ts, the
 * reference for 3D View's motion: John, 2026-12-14). Pure arithmetic on an
 * {@link OrbitCamera}; the stage draws the pivot's mark.
 *
 * The wheel zoom moves the eye and the target together toward whatever is
 * under the cursor, so the target soon names an arbitrary point, and an
 * orbit about it swings the model off the screen. So each orbit press
 * picks its own pivot ({@link resolveOrbitPivot}):
 *
 *   1. the center of the selection, when the app has one in front of the
 *      eye ("orbit around selection"). Alt at the press skips it;
 *   2. otherwise the point where the press ray first meets the model, so
 *      the model turns about the very point pressed;
 *   3. otherwise where that ray crosses the plane through the model's
 *      center facing the camera, so a press in empty space still pivots at
 *      the model's depth.
 *
 * At the press the target is re-seated on the view axis at the pivot's
 * depth ({@link reseatTarget}); the view does not change. The drag is then a
 * rigid rotation of eye and target about the pivot ({@link orbitAbout}):
 * the turn {@link orbitBy} makes (a turn per view height, never across the
 * pole), applied about the pivot instead of the target.
 */
import { extentsPlaneDistance } from './gestures';
import {
    add, basis, cross, dot, length, normalize, orbitBy, rayThrough, scale, sub,
    type Ndc, type OrbitCamera, type Ray, type Vec3,
} from './orbitCamera';

/** Where a press may find its pivot, tried in this order. */
export interface OrbitPivotSources {
    /** World center of the app's selection, or null. Wins when in front, unless `ignoreSelection`. */
    readonly selectionCenter?: Vec3 | null;
    /** Alt held at the press: skip the selection. */
    readonly ignoreSelection?: boolean;
    /** Distance along `ray` to the first surface of the model, or null. */
    readonly hit?: (ray: Ray) => number | null;
    /** The model's center, or null for an empty view. */
    readonly extentsCenter: Vec3 | null;
}

/** The pivot for a press at `ndc`. See the module doc. */
export function resolveOrbitPivot(cam: OrbitCamera, ndc: Ndc, aspect: number, sources: OrbitPivotSources): Vec3 {
    const { forward } = basis(cam);
    const inFront = (p: Vec3) => dot(sub(p, cam.eye), forward) > 0;
    const sel = sources.ignoreSelection ? null : sources.selectionCenter ?? null;
    if (sel && inFront(sel)) return sel;
    const ray = rayThrough(cam, ndc, aspect);
    const d = sources.hit?.(ray) ?? null;
    if (d !== null) return add(ray.origin, scale(ray.direction, d));
    const t = extentsPlaneDistance(cam, ray, sources.extentsCenter);
    return t === null ? cam.target : add(ray.origin, scale(ray.direction, t));
}

/**
 * The target moved along the view axis to `pivot`'s depth: the view is
 * unchanged. A parallel view's scale is its eye-to-target distance, so there
 * the eye slides along with the target.
 */
export function reseatTarget(cam: OrbitCamera, pivot: Vec3): OrbitCamera {
    const { forward } = basis(cam);
    if (cam.projection === 'parallel') {
        const shift = scale(forward, dot(sub(pivot, cam.target), forward));
        return { ...cam, eye: add(cam.eye, shift), target: add(cam.target, shift) };
    }
    const depth = dot(sub(pivot, cam.eye), forward);
    return depth > 0 ? { ...cam, target: add(cam.eye, scale(forward, depth)) } : cam;
}

/** `v` turned by `angle` radians about the unit `axis` (Rodrigues). */
function rotate(v: Vec3, axis: Vec3, angle: number): Vec3 {
    const c = Math.cos(angle), s = Math.sin(angle);
    return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)));
}

/**
 * Orbit about `pivot` by a drag of (`dx`, `dy`) CSS px: the turn
 * {@link orbitBy} would make about the target (azimuth about +Z, then
 * polar about the camera's right axis, clamped short of the pole),
 * applied to the eye and the target about `pivot`.
 */
export function orbitAbout(cam: OrbitCamera, pivot: Vec3, dx: number, dy: number, viewportHeight: number): OrbitCamera {
    const next = orbitBy(cam, dx, dy, viewportHeight);
    if (next === cam) return cam;
    const o0 = sub(cam.eye, cam.target);
    const o1 = sub(next.eye, cam.target);
    const r = length(o0);
    if (r === 0) return cam;
    const polar = (o: Vec3) => Math.acos(Math.max(-1, Math.min(1, o[2] / r)));
    const pitch = polar(o1) - polar(o0);
    // The azimuth turn: from the pitched offset to the new one, about +Z.
    const { right } = basis(cam);
    const pitched = rotate(o0, normalize(right), pitch);
    const h0: Vec3 = [pitched[0], pitched[1], 0];
    const h1: Vec3 = [o1[0], o1[1], 0];
    const yaw = length(h0) > 1e-12 * r && length(h1) > 1e-12 * r
        ? Math.atan2(cross(h0, h1)[2], dot(h0, h1))
        : 0;
    const turn = (v: Vec3): Vec3 => rotate(rotate(v, normalize(right), pitch), [0, 0, 1], yaw);
    return {
        ...cam,
        eye: add(pivot, turn(sub(cam.eye, pivot))),
        target: add(pivot, turn(sub(cam.target, pivot))),
    };
}
