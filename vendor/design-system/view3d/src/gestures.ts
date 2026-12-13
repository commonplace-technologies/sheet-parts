/**
 * What a drag or a wheel does to an {@link OrbitCamera}, by the house
 * navigation law (HOUSE_STYLE §20, DR-029) and DR-045. Which button does
 * what comes from `navigation/`; how the camera then moves is
 * `orbitCamera.ts`. Pure: no DOM, no three.js. A view feeds it the facts of
 * an event (button, keys, deltas) and gets a new camera back.
 *
 * The default preset, *Middle orbits*:
 *
 * | Input                      | Does                                       |
 * |----------------------------|--------------------------------------------|
 * | Left drag                  | orbits, on a view-only surface (§20 allows) |
 * | Middle drag                | orbits (Shift: pans)                       |
 * | Right drag                 | pans                                       |
 * | Mouse wheel                | zooms about the cursor                     |
 * | Trackpad swipe / pinch     | orbits (Shift: pans) / zooms               |
 * | Alt + wheel                | dollies toward the target                  |
 *
 * On a flat view (a plan or an elevation in parallel) nothing orbits: an
 * orbit becomes a pan (invariant 4).
 */
import {
    DEFAULT_NAVIGATION_PRESET, DEFAULT_WHEEL_DIRECTION, resolveDragAction,
    type CameraAction, type NavigationModifierKeys, type NavigationPreset, type WheelDirection,
} from '../../navigation/src/navigationPresets';
import { isSecondaryPress, rightPressKeys } from '../../navigation/src/rightPressArbiter';
import {
    PINCH_GAIN, WHEEL_LINE_PX, WHEEL_PAGE_PX, resolveWheelAction, wheelPixelDelta, wheelZoomDelta,
    type WheelLike, type WheelSource,
} from '../../navigation/src/wheelSource';
import {
    ZOOM_STEP, add, length, orbitBy, panBy, scale, scrollBy, sub, zoomAt,
    type Ndc, type OrbitCamera, type Vec3, type Viewport,
} from './orbitCamera';

/** The most notches one wheel event may zoom, so a flung trackpad cannot leap. */
export const MAX_NOTCHES_PER_EVENT = 3;
/** Pixels of vertical drag per notch of a drag-dolly. */
export const DOLLY_PX_PER_NOTCH = 20;
/** Pixels a press may travel and still be a click. */
export const CLICK_SLOP_PX = 4;

export interface GestureOptions {
    readonly preset?: NavigationPreset;
    /** A plan or an elevation: orbits become pans. */
    readonly flatView?: boolean;
    /**
     * A left drag orbits. §20 allows it on a view-only surface (no tools);
     * an editor whose left button selects passes false.
     */
    readonly leftOrbits?: boolean;
    /** macOS: Ctrl + primary is a right press. */
    readonly mac?: boolean;
    readonly wheelDirection?: WheelDirection;
}

/** The camera action a press of `button` (a DOM `MouseEvent.button`) starts, or null for none. */
export function dragAction(button: number, keys: NavigationModifierKeys, opts: GestureOptions = {}): CameraAction | null {
    const preset = opts.preset ?? DEFAULT_NAVIGATION_PRESET;
    const flatView = opts.flatView ?? false;
    if (isSecondaryPress(button, keys.ctrlKey, opts.mac ?? false)) {
        return resolveDragAction(preset, 'right', rightPressKeys(button, keys), { flatView });
    }
    if (button === 1) return resolveDragAction(preset, 'middle', keys, { flatView });
    if (button === 0 && (opts.leftOrbits ?? true)) return flatView ? 'pan' : 'orbit';
    return null;
}

/** Move toward (`notches` > 0) or away from the target along the line of sight. The target stays. */
export function dollyBy(cam: OrbitCamera, notches: number): OrbitCamera {
    if (!notches) return cam;
    const o = sub(cam.eye, cam.target);
    if (length(o) === 0) return cam;
    return { ...cam, eye: add(cam.target, scale(o, ZOOM_STEP ** notches)) };
}

/** Apply a drag step of (`dx`, `dy`) CSS px under `action`. */
export function applyDrag(cam: OrbitCamera, action: CameraAction, dx: number, dy: number, viewport: Viewport): OrbitCamera {
    if (action === 'orbit') return orbitBy(cam, dx, dy, viewport.height);
    if (action === 'pan') return panBy(cam, dx, dy, viewport.height);
    return dollyBy(cam, -dy / DOLLY_PX_PER_NOTCH);
}

/** How many notches (positive in) a wheel event zooms. A mouse notch is one; a trackpad or pinch is scaled by distance. */
export function wheelNotches(source: WheelSource, e: WheelLike, direction: WheelDirection = DEFAULT_WHEEL_DIRECTION): number {
    const d = wheelZoomDelta(source, e, direction);
    if (source === 'mouse') return d < 0 ? 1 : d > 0 ? -1 : 0;
    const unit = e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? WHEEL_PAGE_PX : 1;
    const n = ((-d * unit) / 100) * (source === 'pinch' ? PINCH_GAIN : 1);
    return Math.max(-MAX_NOTCHES_PER_EVENT, Math.min(MAX_NOTCHES_PER_EVENT, n));
}

/**
 * Apply a wheel event from `source` (classified by `navigation/`'s
 * `classifyWheel`) with the cursor at `ndc`.
 */
export function applyWheel(
    cam: OrbitCamera, source: WheelSource, e: WheelLike, ndc: Ndc, viewport: Viewport, opts: GestureOptions = {},
): OrbitCamera {
    const action = resolveWheelAction(source, e, { flatView: opts.flatView ?? false });
    if (action === 'orbit') return orbitBy(cam, -e.deltaX, -e.deltaY, viewport.height);
    if (action === 'pan') {
        const { dx, dy } = wheelPixelDelta(e);
        return scrollBy(cam, dx, dy, viewport.height);
    }
    const notches = wheelNotches(source, e, opts.wheelDirection);
    if (action === 'dolly') return dollyBy(cam, notches);
    return zoomAt(cam, ndc, notches, viewport.width / Math.max(viewport.height, 1));
}

/** Orbit about a new center (a double-click on the model): the eye moves with it, so the view does not jump. */
export function retarget(cam: OrbitCamera, point: Vec3): OrbitCamera {
    const move = sub(point, cam.target);
    return { ...cam, target: point, eye: add(cam.eye, move) };
}
