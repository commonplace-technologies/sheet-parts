/**
 * Fingers on the glass (HOUSE_STYLE §20 *Touch*) for an {@link OrbitCamera}.
 * Pure: no DOM, no three.js. A view feeds it where each finger is and gets a
 * new camera back.
 *
 * - **Two fingers or more are the camera**, read by the person's model,
 *   `commonplace.touchCamera` on this device:
 *
 * | | **Orbit** (`'trackball'`, default) | **Map** (`'simultaneous'`) | **One at a time** (`'classified'`) |
 * |---|---|---|---|
 * | Two-finger drag | orbit | pan | orbit |
 * | Pinch | zoom | zoom | zoom, never drifting into an orbit |
 * | Twist | — | turn about up | — |
 * | Three-finger drag | pan | tilt | pan |
 *
 *   Every model zooms toward the fingers' centroid and none rolls the
 *   camera. On a flat view a drag pans and a twist or a tilt does nothing
 *   (invariant 4).
 * - **One finger is not this module's.** It belongs to the work (a tap
 *   picks); the stage decides whether it may also move the camera on a
 *   view-only surface.
 * - A change in the number of fingers starts a new reading, so the camera
 *   never jumps when a finger lands or lifts.
 */
import { ZOOM_STEP, orbitBy, panBy, toNdc, zoomAt, type OrbitCamera, type Viewport } from './orbitCamera';

export type TouchCameraModel = 'trackball' | 'simultaneous' | 'classified';
export const TOUCH_CAMERA_MODELS: readonly TouchCameraModel[] = ['trackball', 'simultaneous', 'classified'];
export const DEFAULT_TOUCH_CAMERA: TouchCameraModel = 'trackball';
/** The per-device preference (§20 *The preference*). */
export const TOUCH_CAMERA_KEY = 'commonplace.touchCamera';

/** One at a time: the centroid travel (CSS px) that makes a two-finger gesture a drag. */
export const CLASSIFY_DRAG_PX = 10;
/** One at a time: the change in spread (as a ratio's log) that makes it a pinch. */
export const CLASSIFY_PINCH = Math.log(1.1);

/** The person's touch model on this device, or Orbit. Never throws (no storage, private mode). */
export function getTouchCameraModel(storage?: Pick<Storage, 'getItem'> | null): TouchCameraModel {
    try {
        const s = storage === undefined ? (typeof localStorage === 'undefined' ? null : localStorage) : storage;
        const v = s?.getItem(TOUCH_CAMERA_KEY);
        return (TOUCH_CAMERA_MODELS as readonly string[]).includes(v ?? '') ? (v as TouchCameraModel) : DEFAULT_TOUCH_CAMERA;
    } catch {
        return DEFAULT_TOUCH_CAMERA;
    }
}

export interface Finger { readonly x: number; readonly y: number }

interface Reading { readonly count: number; readonly cx: number; readonly cy: number; readonly spread: number; readonly angle: number }

function read(fingers: readonly Finger[]): Reading {
    const n = fingers.length;
    let cx = 0;
    let cy = 0;
    for (const f of fingers) { cx += f.x / n; cy += f.y / n; }
    let spread = 0;
    for (const f of fingers) spread += Math.hypot(f.x - cx, f.y - cy) / n;
    const angle = n >= 2 ? Math.atan2(fingers[1].y - fingers[0].y, fingers[1].x - fingers[0].x) : 0;
    return { count: n, cx, cy, spread, angle };
}

/** The shortest signed turn from `a` to `b`, in (-π, π]. */
function turn(a: number, b: number): number {
    let d = b - a;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d <= -Math.PI) d += 2 * Math.PI;
    return d;
}

export interface TouchCameraOptions {
    readonly model?: TouchCameraModel;
    /** A plan or an elevation: a drag pans, a twist or a tilt does nothing. */
    readonly flatView?: boolean;
}

/**
 * One multi-finger gesture, from the second finger landing to the last but
 * one lifting. Feed it every finger's position on every move.
 */
export class TouchCamera {
    private last: Reading | null = null;
    private start: Reading | null = null;
    private locked: 'drag' | 'pinch' | null = null;

    /** Forget the gesture (all fingers up, or a cancel). */
    reset(): void {
        this.last = null;
        this.start = null;
        this.locked = null;
    }

    /**
     * The camera after the fingers moved to `fingers` (two or more), or `cam`
     * unchanged on the first reading of a new count of fingers.
     */
    move(cam: OrbitCamera, fingers: readonly Finger[], viewport: Viewport, opts: TouchCameraOptions = {}): OrbitCamera {
        if (fingers.length < 2) { this.reset(); return cam; }
        const now = read(fingers);
        const prev = this.last;
        this.last = now;
        if (!prev || prev.count !== now.count) {
            this.start = now;
            this.locked = null;
            return cam;
        }
        const model = opts.model ?? DEFAULT_TOUCH_CAMERA;
        const flat = opts.flatView ?? false;
        const h = viewport.height;
        const dx = now.cx - prev.cx;
        const dy = now.cy - prev.cy;
        const ratio = prev.spread > 0 && now.spread > 0 ? now.spread / prev.spread : 1;
        const aspect = viewport.width / Math.max(h, 1);
        const zoom = (c: OrbitCamera): OrbitCamera =>
            zoomAt(c, toNdc(now.cx, now.cy, viewport), Math.log(ratio) / -Math.log(ZOOM_STEP), aspect);
        const drag = (c: OrbitCamera): OrbitCamera => (flat ? panBy(c, dx, dy, h) : orbitBy(c, dx, dy, h));

        if (now.count >= 3) {
            if (model === 'simultaneous') return flat ? cam : orbitBy(cam, 0, dy, h);
            return panBy(cam, dx, dy, h);
        }
        if (model === 'simultaneous') {
            let c = zoom(panBy(cam, dx, dy, h));
            // A twist turns the model with the fingers: the eye goes the other way round.
            if (!flat) c = orbitBy(c, (-turn(prev.angle, now.angle) / (2 * Math.PI)) * h, 0, h);
            return c;
        }
        if (model === 'classified') {
            const start = this.start ?? now;
            if (!this.locked) {
                if (Math.abs(Math.log(now.spread / Math.max(start.spread, 1e-9))) > CLASSIFY_PINCH) this.locked = 'pinch';
                else if (Math.hypot(now.cx - start.cx, now.cy - start.cy) > CLASSIFY_DRAG_PX) this.locked = 'drag';
                else return cam;
            }
            return this.locked === 'pinch' ? zoom(cam) : drag(cam);
        }
        return zoom(drag(cam));
    }
}
