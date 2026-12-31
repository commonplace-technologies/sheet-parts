/**
 * touchGesture: Modeler's multi-finger camera gesture, ported verbatim from
 * Modeler src/components/touchCamera.ts (createTouchCameraGesture,
 * pinchNotches; the reference for 3D View's motion: John, 2026-12-14). It
 * turns finger positions into camera steps in screen pixels (orbit, pan,
 * zoom ratio) for any camera: Modeler's editor drives its three.js camera
 * with them. The models are House Style §20's (see ./touch).
 */
import type { TouchCameraModel } from './touch';

/** Motion (px, centroid travel or spread change) that decides a `classified` gesture. */
export const CLASSIFY_PX = 12;


export interface TouchPoint {
    readonly x: number;
    readonly y: number;
}

/** One frame of camera motion, in screen pixels and ratios. */
export interface TouchCameraStep {
    /** Orbit by a drag of this many pixels (the pivot orbit's sensitivity). */
    readonly orbit?: { readonly dx: number; readonly dy: number };
    /** Move the view so the content follows the fingers by this many pixels. */
    readonly pan?: { readonly dx: number; readonly dy: number };
    /** Spread ratio this frame: above 1 zooms in. */
    readonly zoom?: number;
    /** Where the fingers are: the orbit pivot and the zoom center. */
    readonly at: TouchPoint;
}

export interface TouchCameraGesture {
    /** The fingers now down, by pointer id. Returns the step since the last call, or null. */
    update(points: ReadonlyMap<number, TouchPoint>): TouchCameraStep | null;
}

interface Frame {
    readonly ids: string;
    readonly count: number;
    readonly centroid: TouchPoint;
    readonly spread: number;
    readonly angle: number;
}

function frameOf(points: ReadonlyMap<number, TouchPoint>): Frame | null {
    if (points.size < 2) return null;
    const pts = [...points.entries()].sort((a, b) => a[0] - b[0]);
    let cx = 0;
    let cy = 0;
    for (const [, p] of pts) { cx += p.x; cy += p.y; }
    cx /= pts.length;
    cy /= pts.length;
    let spread = 0;
    for (const [, p] of pts) spread += Math.hypot(p.x - cx, p.y - cy);
    spread /= pts.length;
    const [a, b] = [pts[0][1], pts[1][1]];
    return {
        ids: pts.map(([id]) => id).join(','),
        count: pts.length,
        centroid: { x: cx, y: cy },
        spread,
        angle: Math.atan2(b.y - a.y, b.x - a.x),
    };
}

/** The signed angle from `a` to `b`, in (−π, π]. */
function angleDelta(a: number, b: number): number {
    let d = b - a;
    while (d <= -Math.PI) d += 2 * Math.PI;
    while (d > Math.PI) d -= 2 * Math.PI;
    return d;
}

/**
 * A new gesture for `model`. `flatView` is read on every update: true in a
 * projection-plane view, where a drag pans and a twist does nothing.
 * `viewportHeight` scales a twist into an orbit drag (a full turn per
 * height, the pivot orbit's sensitivity).
 */
export function createTouchCameraGesture(
    model: TouchCameraModel,
    flatView: () => boolean,
    viewportHeight: () => number,
): TouchCameraGesture {
    let prev: Frame | null = null;
    let lock: 'drag' | 'pinch' | null = null;
    let travel = 0;
    let spreadAt0 = 0;

    return {
        update(points) {
            const cur = frameOf(points);
            const last = prev;
            prev = cur;
            // A finger added or lifted re-bases the gesture; it never jumps.
            if (cur === null || last === null || last.ids !== cur.ids) {
                if (cur !== null && (last === null || last.count !== cur.count)) {
                    lock = null;
                    travel = 0;
                    spreadAt0 = cur.spread;
                }
                return null;
            }
            const dx = cur.centroid.x - last.centroid.x;
            const dy = cur.centroid.y - last.centroid.y;
            const ratio = last.spread > 1e-6 ? cur.spread / last.spread : 1;
            const flat = flatView();
            const at = cur.centroid;
            const drag = { dx, dy };
            const turn = (d: typeof drag) => (flat ? { pan: d } : { orbit: d });

            if (cur.count >= 3) {
                if (model === 'simultaneous') return flat ? { pan: drag, at } : { orbit: { dx: 0, dy }, at };
                return { pan: drag, at };
            }

            if (model === 'simultaneous') {
                const twist = flat ? 0 : angleDelta(last.angle, cur.angle);
                // Turning the fingers clockwise turns the model clockwise.
                const orbit = twist !== 0 ? { dx: (twist * viewportHeight()) / (2 * Math.PI), dy: 0 } : undefined;
                return { pan: drag, zoom: ratio, ...(orbit ? { orbit } : {}), at };
            }
            if (model === 'trackball') return { ...turn(drag), zoom: ratio, at };

            // classified
            if (lock === null) {
                travel += Math.hypot(dx, dy);
                const pinched = Math.abs(cur.spread - spreadAt0) * 2;
                if (Math.max(travel, pinched) < CLASSIFY_PX) return null;
                lock = pinched > travel ? 'pinch' : 'drag';
            }
            return lock === 'pinch' ? { zoom: ratio, at } : { ...turn(drag), at };
        },
    };
}

/** Wheel notches for a spread ratio: one notch per 15 % (the wheel zoom's step). */
export function pinchNotches(ratio: number): number {
    if (!(ratio > 0) || ratio === 1) return 0;
    return Math.log(ratio) / Math.log(1.15);
}
