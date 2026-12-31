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
 *
 * The reading is Modeler's own gesture ({@link createTouchCameraGesture}, in
 * ./touchGesture; John, 2026-12-15: every 3D View uses Modeler's touch), and
 * its steps move the camera as Modeler's do: an orbit about a pivot chosen
 * where the fingers are when it starts, a pan, and a pinch as wheel notches
 * (15% each) through the wheel's zoom, which catches on the surface under
 * the fingers.
 */
import { zoomToward, type WheelScene } from './gestures';
import { orbitBy, panBy, toNdc, type OrbitCamera, type Vec3, type Viewport } from './orbitCamera';
import { orbitAbout, reseatTarget } from './pivotOrbit';
import { createTouchCameraGesture, pinchNotches, type TouchCameraGesture, type TouchPoint } from './touchGesture';

export type TouchCameraModel = 'trackball' | 'simultaneous' | 'classified';
export const TOUCH_CAMERA_MODELS: readonly TouchCameraModel[] = ['trackball', 'simultaneous', 'classified'];
export const DEFAULT_TOUCH_CAMERA: TouchCameraModel = 'trackball';
/** The per-device preference (§20 *The preference*). */
export const TOUCH_CAMERA_KEY = 'commonplace.touchCamera';

/** One at a time: the travel or spread change (CSS px) that decides the gesture (Modeler's CLASSIFY_PX). */
export { CLASSIFY_PX } from './touchGesture';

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

export interface Finger {
    readonly x: number;
    readonly y: number;
    /** The pointer's id; fingers are told apart by it. Without one, by their place in the list. */
    readonly id?: number;
}

export interface TouchCameraOptions {
    readonly model?: TouchCameraModel;
    /** A plan or an elevation: a drag pans, a twist or a tilt does nothing. */
    readonly flatView?: boolean;
    /** What a pinch zooms toward (the model and the surface under the fingers), as the wheel's. */
    readonly scene?: WheelScene;
    /** Where an orbit turns about, for fingers at (`x`, `y`) CSS px; the target when absent. */
    readonly orbitPivot?: (x: number, y: number) => Vec3 | null;
}

/**
 * One multi-finger gesture, from the second finger landing to the last but
 * one lifting. Feed it every finger's position on every move.
 */
export class TouchCamera {
    private gesture: TouchCameraGesture | null = null;
    private model: TouchCameraModel | null = null;
    private flat = false;
    private height = 1;
    private pivot: Vec3 | null = null;
    private orbiting = false;

    /** Forget the gesture (all fingers up, or a cancel). */
    reset(): void {
        this.gesture = null;
        this.model = null;
        this.pivot = null;
        this.orbiting = false;
    }

    /** The pivot of the orbit in progress, or null. */
    get orbitPivot(): Vec3 | null {
        return this.pivot;
    }

    /**
     * The camera after the fingers moved to `fingers` (two or more), or `cam`
     * unchanged on the first reading of a new count of fingers.
     */
    move(cam: OrbitCamera, fingers: readonly Finger[], viewport: Viewport, opts: TouchCameraOptions = {}): OrbitCamera {
        if (fingers.length < 2) { this.reset(); return cam; }
        const model = opts.model ?? DEFAULT_TOUCH_CAMERA;
        if (!this.gesture || this.model !== model) {
            this.gesture = createTouchCameraGesture(model, () => this.flat, () => this.height);
            this.model = model;
        }
        this.flat = opts.flatView ?? false;
        this.height = viewport.height;
        const points = new Map<number, TouchPoint>(fingers.map((f, i) => [f.id ?? i, { x: f.x, y: f.y }]));
        const step = this.gesture.update(points);
        if (!step) return cam;
        const h = viewport.height;
        let c = cam;
        if (step.pan) c = panBy(c, step.pan.dx, step.pan.dy, h);
        if (step.orbit) {
            if (!this.orbiting) {
                this.orbiting = true;
                this.pivot = opts.orbitPivot?.(step.at.x, step.at.y) ?? null;
                if (this.pivot) c = reseatTarget(c, this.pivot);
            }
            c = this.pivot ? orbitAbout(c, this.pivot, step.orbit.dx, step.orbit.dy, h) : orbitBy(c, step.orbit.dx, step.orbit.dy, h);
        }
        const notches = step.zoom === undefined ? 0 : pinchNotches(step.zoom);
        if (notches !== 0) {
            c = zoomToward(c, toNdc(step.at.x, step.at.y, viewport), notches, 'zoom', viewport.width / Math.max(h, 1), opts.scene);
        }
        return c;
    }
}
