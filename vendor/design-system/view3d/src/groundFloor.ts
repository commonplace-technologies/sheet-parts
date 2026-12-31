// Keeping a map's camera above its ground. Pure, so tested and re-exported
// from `index.ts`; the stage applies it to every move a person makes
// (`View3D.setFloor`).
//
// Two limits. The tilt: how far the view may swing up from looking straight
// down, so an orbit can never carry the eye under the ground plane and look
// up at the map from below. And, for a perspective eye over terrain, a
// clearance: the eye stays a few meters above the ground under it, so an
// orbit about a pivot on a slope, or a zoom into a hillside, stops at the
// surface instead of going through it. A parallel view has no eye in the
// scene, so only the tilt applies to it.

import type { OrbitCamera } from './orbitCamera';

export interface GroundFloor {
    /** The most the view may tilt from straight down, degrees: 90 is level with the horizon. Default 85. */
    maxTiltDeg?: number;
    /** The ground's height (world z) under a world point, or null off the ground (`MapGround.heightAt`). */
    heightAt?: (x: number, y: number) => number | null;
    /** How far above the ground a perspective eye stays, m. Default 2. */
    clearance?: number;
}

/** The view's tilt from straight down, degrees: 0 looking down, 90 level, 180 looking straight up. */
export function tiltDeg(cam: OrbitCamera): number {
    const o = [cam.eye[0] - cam.target[0], cam.eye[1] - cam.target[1], cam.eye[2] - cam.target[2]];
    const r = Math.hypot(o[0], o[1], o[2]);
    return r === 0 ? 0 : (Math.acos(Math.max(-1, Math.min(1, o[2] / r))) * 180) / Math.PI;
}

/** Whether a camera keeps the floor: tilt within the limit, and a perspective eye above the ground. */
export function keepsFloor(cam: OrbitCamera, floor: GroundFloor): boolean {
    if (tiltDeg(cam) > (floor.maxTiltDeg ?? 85) + 1e-9) return false;
    if (cam.projection !== 'perspective' || !floor.heightAt) return true;
    const h = floor.heightAt(cam.eye[0], cam.eye[1]);
    return h === null || cam.eye[2] >= h + (floor.clearance ?? 2) - 1e-9;
}

const mix = (a: readonly number[], b: readonly number[], t: number) =>
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t] as const;

/**
 * The move from `prev` toward `next` that keeps the floor. `next` if it does;
 * else each `fallback` in turn (an orbit offers its turn without the tilt, so
 * dragging along the floor still turns the view); else as far toward `next`
 * as the floor allows, found by halving. A camera that already breaks the
 * floor (an app put it there) is not held to it, so it is never trapped.
 */
export function constrainToFloor(prev: OrbitCamera, next: OrbitCamera, floor: GroundFloor, fallbacks: readonly OrbitCamera[] = []): OrbitCamera {
    if (keepsFloor(next, floor) || !keepsFloor(prev, floor)) return next;
    for (const f of fallbacks) if (keepsFloor(f, floor)) return f;
    let lo = 0, hi = 1;
    for (let i = 0; i < 12; i++) {
        const t = (lo + hi) / 2;
        if (keepsFloor({ ...next, eye: mix(prev.eye, next.eye, t), target: mix(prev.target, next.target, t) }, floor)) lo = t;
        else hi = t;
    }
    return lo === 0 ? prev : { ...next, eye: mix(prev.eye, next.eye, lo), target: mix(prev.target, next.target, lo) };
}
