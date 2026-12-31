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
 * | Mouse wheel                | zooms toward the cursor (Modeler's catch)  |
 * | Trackpad swipe / pinch     | orbits (Shift: pans) / zooms               |
 * | Alt + wheel                | dollies along the cursor ray               |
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
    PINCH_GAIN, resolveWheelAction, wheelPixelDelta, wheelZoomDelta,
    type WheelLike, type WheelSource,
} from '../../navigation/src/wheelSource';
import {
    ZOOM_STEP, add, basis, dot, length, orbitBy, panBy, pointOnTargetPlane, rayThrough, scale, scrollBy, sub,
    type Ndc, type OrbitCamera, type Ray, type Vec3, type Viewport,
} from './orbitCamera';
import { computeWheelZoom, zoomNotches } from './wheelZoom';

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

/**
 * How many notches (positive in) a wheel event zooms, as Modeler counts
 * them: the delta in notch units (100 px, a line 33 px, a page 800 px; at
 * most three an event), for a mouse as for a trackpad, so a fine-grained
 * wheel zooms in fine steps; a pinch then times {@link PINCH_GAIN}.
 */
export function wheelNotches(source: WheelSource, e: WheelLike, direction: WheelDirection = DEFAULT_WHEEL_DIRECTION): number {
    const n = zoomNotches({ deltaY: wheelZoomDelta(source, e, direction), deltaMode: e.deltaMode });
    return n * (source === 'pinch' ? PINCH_GAIN : 1);
}

/** Parallel zoom per wheel notch (Modeler's 1.1; partial notches compound). */
export const PARALLEL_ZOOM_STEP = 1.1;

/**
 * What the view knows about its model, for the wheel to zoom toward the
 * surface under the cursor (Modeler's catch and pass-through). Without it
 * the zoom heads for the extents plane and never catches.
 */
export interface WheelScene {
    /** The camera's near distance, as drawn. */
    near: number;
    /** The model's bounding sphere, or null for an empty view. */
    bounds: { readonly center: Vec3; readonly radius: number } | null;
    /** Distance along `ray` from its origin to the first surface it meets, or null. */
    hit?: (ray: Ray) => number | null;
    /** Zoom-in notches taken while parked at a catch point; the view keeps it between events. */
    parkedCredit: number;
}

/**
 * Zoom by `notches` (positive in) toward the cursor at `ndc`, as Modeler's
 * viewport does. Parallel: 1.1× per notch about the cursor's point on the
 * target plane, which stays under the cursor. Perspective: along the
 * cursor ray by {@link computeWheelZoom} (1.1× a notch with a floor,
 * stopping in front of the surface under the cursor, the next notch
 * passing through it); `dolly` steps through anything. Eye and target move
 * together.
 */
export function zoomToward(
    cam: OrbitCamera, ndc: Ndc, notches: number, mode: 'zoom' | 'dolly', aspect: number, scene?: WheelScene,
): OrbitCamera {
    if (!notches || !Number.isFinite(notches)) return cam;
    if (cam.projection === 'parallel') {
        const focus = pointOnTargetPlane(cam, ndc, aspect);
        const s = PARALLEL_ZOOM_STEP ** -notches;
        const about = (p: Vec3) => add(focus, scale(sub(p, focus), s));
        return { ...cam, eye: about(cam.eye), target: about(cam.target) };
    }
    const ray = rayThrough(cam, ndc, aspect);
    const near = scene?.near ?? length(sub(cam.target, cam.eye)) / 100;
    const bounds = scene?.bounds ?? null;
    const hit = scene?.hit;
    const result = computeWheelZoom({
        notches,
        mode,
        passThrough: 'catch',
        near,
        sceneDiagonal: bounds ? 2 * bounds.radius : null,
        // Cast again from `from` along the ray, so the far side of a body
        // is found behind its near side.
        firstHitBeyond: (from) => {
            if (!hit) return null;
            const d = hit({ origin: add(ray.origin, scale(ray.direction, from)), direction: ray.direction });
            return d === null ? null : from + d;
        },
        fallbackDistance: extentsPlaneDistance(cam, ray, bounds?.center ?? null),
        parkedCredit: scene?.parkedCredit ?? 0,
    });
    if (scene) scene.parkedCredit = result.parkedCredit;
    if (result.move === 0) return cam;
    const move = scale(ray.direction, result.move);
    return { ...cam, eye: add(cam.eye, move), target: add(cam.target, move) };
}

/**
 * Where the cursor ray meets the plane facing the camera through the
 * model's center (else the target), as a distance along the ray: what the
 * zoom heads for over empty space (Modeler's computeOrbitPivot).
 */
export function extentsPlaneDistance(cam: OrbitCamera, ray: Ray, center: Vec3 | null): number | null {
    const { forward } = basis(cam);
    const inFront = (p: Vec3) => dot(sub(p, cam.eye), forward) > 0;
    const anchor = center && inFront(center) ? center : inFront(cam.target) ? cam.target : null;
    if (!anchor) return null;
    const denom = dot(ray.direction, forward);
    if (Math.abs(denom) < 1e-12) return null;
    const t = dot(sub(anchor, ray.origin), forward) / denom;
    return t > 0 ? t : null;
}

/**
 * Apply a wheel event from `source` (classified by `navigation/`'s
 * `classifyWheel`) with the cursor at `ndc`.
 */
export function applyWheel(
    cam: OrbitCamera, source: WheelSource, e: WheelLike, ndc: Ndc, viewport: Viewport, opts: GestureOptions = {}, scene?: WheelScene,
): OrbitCamera {
    const action = resolveWheelAction(source, e, { flatView: opts.flatView ?? false });
    if (action === 'orbit') return orbitBy(cam, -e.deltaX, -e.deltaY, viewport.height);
    if (action === 'pan') {
        const { dx, dy } = wheelPixelDelta(e);
        return scrollBy(cam, dx, dy, viewport.height);
    }
    const notches = wheelNotches(source, e, opts.wheelDirection);
    return zoomToward(cam, ndc, notches, action === 'dolly' ? 'dolly' : 'zoom', viewport.width / Math.max(viewport.height, 1), scene);
}

/** Orbit about a new center (a double-click on the model): the eye moves with it, so the view does not jump. */
export function retarget(cam: OrbitCamera, point: Vec3): OrbitCamera {
    const move = sub(point, cam.target);
    return { ...cam, target: point, eye: add(cam.eye, move) };
}
