/**
 * The orbit camera every Commonplace 3D view moves the same way: where the
 * eye stands, what it looks at, and how a drag, a scroll, a zoom, a preset
 * or a fit moves it. Z is up (architectural convention).
 *
 * - **Dependency-free.** No three.js, no DOM, no React. Points are plain
 *   `[x, y, z]` triples, so a WebGL view, a Canvas2D demo and a native port
 *   read the same arithmetic. `view3d/src/stage.ts` binds it to three.js.
 * - **Values, not objects.** Every function takes a camera and returns a new
 *   one; nothing is mutated.
 * - **Which button does what is not here.** That is `navigation/src`
 *   (HOUSE_STYLE §20, DR-029). This module is what the camera does once the
 *   button is decided (DR-045, amending DR-019 Decision 2's "how the camera
 *   moves stays the engine's" for views that opt in).
 *
 * The arithmetic is the kernel testbed's (`examples/kernel/testbed/
 * navigation.ts`, which three portfolio demos copy): a drag the height of
 * the view is one full turn, the pole is never crossed, a wheel notch scales
 * the distance by 0.95² about the point under the cursor, and the parallel
 * frustum is sized from the distance so a switch of projection keeps the
 * scale. View presets are Modeler's (`src/core/scene/viewPresets.ts`).
 */

export type Vec3 = readonly [number, number, number];

export type Projection = 'perspective' | 'parallel';

export interface OrbitCamera {
    /** Where the eye stands. */
    readonly eye: Vec3;
    /** What it looks at, and what it orbits about. */
    readonly target: Vec3;
    /** Vertical field of view, degrees. A parallel view keeps it to size its frustum. */
    readonly fov: number;
    readonly projection: Projection;
    /**
     * Screen-up when the eye is straight above or below the target, where Z-up
     * says nothing. A plan wants +Y (north up). Ignored everywhere else.
     */
    readonly poleUp: Vec3;
}

/** A view's size in CSS pixels. */
export interface Viewport {
    readonly width: number;
    readonly height: number;
}

/** A point on the screen as normalized device coordinates: −1..1, +Y up. */
export type Ndc = readonly [number, number];

export const WORLD_UP: Vec3 = [0, 0, 1];
export const DEFAULT_FOV = 45;
/** Distance scale per mouse-wheel notch: 1 / 1.1, the one zoom step of every view (V13). */
export const ZOOM_STEP = 1 / 1.1;
/** How close an orbit may come to the pole, radians from it. */
export const POLE_MARGIN = 1e-3;
/**
 * How much room a fit leaves around the model's bounding sphere: Modeler's
 * DEFAULT_FRAMING_PADDING (src/core/scene/cameraFraming.ts), picked by hand
 * so a model fills 50 to 80% of the view.
 */
export const FIT_MARGIN = 1.15;
/**
 * Where an empty view stands, in meters from the origin: Modeler's
 * DEFAULT_EMPTY_DISTANCE, the length of its boot eye (10, −10, 10).
 */
export const EMPTY_DISTANCE_M = 17.3;

// --- Vector arithmetic on triples --------------------------------------------

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export function normalize(a: Vec3): Vec3 {
    const l = length(a);
    return l > 0 ? scale(a, 1 / l) : [0, 0, 0];
}
const lerpAbout = (p: Vec3, focus: Vec3, s: number): Vec3 => add(focus, scale(sub(p, focus), s));

// --- Reading a camera ----------------------------------------------------------

/** Eye to target. */
export function distance(cam: OrbitCamera): number {
    return length(sub(cam.target, cam.eye));
}

export interface CameraBasis {
    /** Unit, from the eye toward the target. */
    readonly forward: Vec3;
    /** Unit, screen right. */
    readonly right: Vec3;
    /** Unit, screen up. */
    readonly up: Vec3;
}

/**
 * The camera's frame. Screen-up leans toward +Z; straight down or up, where
 * +Z is the view direction itself, it is `poleUp`.
 */
export function basis(cam: OrbitCamera): CameraBasis {
    const forward = normalize(sub(cam.target, cam.eye));
    let right = cross(forward, WORLD_UP);
    if (length(right) < 1e-9) right = cross(forward, cam.poleUp);
    if (length(right) < 1e-9) right = cross(forward, [0, 1, 0]);
    right = normalize(right);
    return { forward, right, up: cross(right, forward) };
}

/** Half the view's height, in world units, at the target's depth. */
export function halfHeightAtTarget(cam: OrbitCamera): number {
    return Math.max(distance(cam) * Math.tan((cam.fov * Math.PI) / 360), 1e-9);
}

/**
 * World units per CSS pixel at the target. The parallel frustum is sized from
 * the distance, so this is the same number in either projection, and a switch
 * of projection keeps what a pixel measures there.
 */
export function worldPerPixel(cam: OrbitCamera, viewportHeight: number): number {
    return viewportHeight > 0 ? (2 * halfHeightAtTarget(cam)) / viewportHeight : 0;
}

/** The parallel frustum's half extents for `aspect` (width / height). */
export function parallelHalfExtents(cam: OrbitCamera, aspect: number): { halfWidth: number; halfHeight: number } {
    const halfHeight = halfHeightAtTarget(cam);
    return { halfWidth: halfHeight * aspect, halfHeight };
}

/** Pixel position (top-left origin) to normalized device coordinates. */
export function toNdc(x: number, y: number, viewport: Viewport): Ndc {
    return [(x / viewport.width) * 2 - 1, -(y / viewport.height) * 2 + 1];
}

/** The point under `ndc` on the plane through the target that faces the camera. */
export function pointOnTargetPlane(cam: OrbitCamera, ndc: Ndc, aspect: number): Vec3 {
    const { right, up } = basis(cam);
    const h = halfHeightAtTarget(cam);
    return add(add(cam.target, scale(right, ndc[0] * h * aspect)), scale(up, ndc[1] * h));
}

export interface Ray {
    readonly origin: Vec3;
    /** Unit. */
    readonly direction: Vec3;
}

/** The ray a click at `ndc` sends into the scene. */
export function rayThrough(cam: OrbitCamera, ndc: Ndc, aspect: number): Ray {
    const onPlane = pointOnTargetPlane(cam, ndc, aspect);
    if (cam.projection === 'parallel') {
        const { forward } = basis(cam);
        return { origin: sub(onPlane, scale(forward, distance(cam))), direction: forward };
    }
    return { origin: cam.eye, direction: normalize(sub(onPlane, cam.eye)) };
}

/**
 * A world point to the screen: CSS pixels from the top left, and its depth
 * along the view direction (negative behind the eye). For views that draw
 * without a GPU: Canvas2D demos sort by depth and skip what is behind.
 */
export function project(cam: OrbitCamera, p: Vec3, viewport: Viewport): { x: number; y: number; depth: number } {
    const { forward, right, up } = basis(cam);
    const rel = sub(p, cam.eye);
    const depth = dot(rel, forward);
    const h = halfHeightAtTarget(cam);
    const aspect = viewport.width / viewport.height;
    // Perspective: the frustum's half height grows with depth; parallel: fixed at the target's.
    const half = cam.projection === 'parallel' ? h : h * (depth / distance(cam));
    const nx = dot(rel, right) / (half * aspect);
    const ny = dot(rel, up) / half;
    return { x: ((nx + 1) / 2) * viewport.width, y: ((1 - ny) / 2) * viewport.height, depth };
}

/** Near and far clip distances that hold a model of bounding radius `radius`. */
export function clipPlanes(radius: number): { near: number; far: number } {
    const r = Math.max(radius, 1e-6);
    return { near: r / 100, far: r * 100 };
}

// --- Moving a camera -------------------------------------------------------------

/**
 * Orbit about the target as a drag of (`dx`, `dy`) CSS px would: a drag the
 * view's height is one full turn. The model follows the hand, as three.js's
 * OrbitControls and Modeler's pivot orbit turn it: a drag right swings the
 * eye to the left around the model, a drag down raises it. Never crosses the
 * pole. Leaving a straight plan, the eye tips away from `poleUp`, so north
 * stays up the screen.
 */
export function orbitBy(cam: OrbitCamera, dx: number, dy: number, viewportHeight: number): OrbitCamera {
    if (viewportHeight <= 0) return cam;
    const o = sub(cam.eye, cam.target);
    const r = length(o);
    if (r === 0) return cam;
    const horizontal = Math.hypot(o[0], o[1]);
    // Azimuth of the eye about +Z; at the pole, the side opposite screen-up.
    const azimuth = horizontal > 1e-9 * r ? Math.atan2(o[1], o[0]) : Math.atan2(-cam.poleUp[1] * Math.sign(o[2] || 1), -cam.poleUp[0] * Math.sign(o[2] || 1));
    const polar = Math.acos(Math.max(-1, Math.min(1, o[2] / r)));
    const turn = (2 * Math.PI) / viewportHeight;
    const a = azimuth - turn * dx;
    const p = Math.max(POLE_MARGIN, Math.min(Math.PI - POLE_MARGIN, polar - turn * dy));
    const offset: Vec3 = [r * Math.sin(p) * Math.cos(a), r * Math.sin(p) * Math.sin(a), r * Math.cos(p)];
    return { ...cam, eye: add(cam.target, offset) };
}

/** Pan so the model follows the cursor through a drag of (`dx`, `dy`) CSS px. */
export function panBy(cam: OrbitCamera, dx: number, dy: number, viewportHeight: number): OrbitCamera {
    const wpp = worldPerPixel(cam, viewportHeight);
    const { right, up } = basis(cam);
    const move = add(scale(right, -dx * wpp), scale(up, dy * wpp));
    return { ...cam, eye: add(cam.eye, move), target: add(cam.target, move) };
}

/** Scroll the view as a trackpad scroll of (`dx`, `dy`) px moves a page: the opposite of a drag. */
export function scrollBy(cam: OrbitCamera, dx: number, dy: number, viewportHeight: number): OrbitCamera {
    return panBy(cam, -dx, -dy, viewportHeight);
}

/**
 * Zoom by `notches` (positive in) about the point under `ndc`, which stays
 * under the cursor. The eye and the target both move toward it, so the
 * orbit center follows what the user zoomed into.
 */
export function zoomAt(cam: OrbitCamera, ndc: Ndc, notches: number, aspect: number): OrbitCamera {
    if (!notches) return cam;
    const focus = pointOnTargetPlane(cam, ndc, aspect);
    const s = ZOOM_STEP ** notches;
    return { ...cam, eye: lerpAbout(cam.eye, focus, s), target: lerpAbout(cam.target, focus, s) };
}

/** Switch projection. The eye, target and scale at the target are kept. */
export function withProjection(cam: OrbitCamera, projection: Projection): OrbitCamera {
    return projection === cam.projection ? cam : { ...cam, projection };
}

// --- Presets and framing -------------------------------------------------------

export type ViewPresetName = 'plan' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso';

/** Modeler's presets, in its order (bottom is reached from the orientation gizmo only). */
export const VIEW_PRESET_NAMES: readonly ViewPresetName[] = ['plan', 'front', 'back', 'left', 'right', 'iso'];

/**
 * Target-to-eye direction and screen-up per preset. Plan stands above with
 * north up; Front stands on −Y looking +Y (the front of a building faces
 * south); Iso is the (+1, −1, +1) octant.
 */
export const VIEW_PRESETS: Readonly<Record<ViewPresetName, { readonly from: Vec3; readonly up: Vec3 }>> = {
    plan: { from: [0, 0, 1], up: [0, 1, 0] },
    bottom: { from: [0, 0, -1], up: [0, -1, 0] },
    front: { from: [0, -1, 0], up: [0, 0, 1] },
    back: { from: [0, 1, 0], up: [0, 0, 1] },
    left: { from: [-1, 0, 0], up: [0, 0, 1] },
    right: { from: [1, 0, 0], up: [0, 0, 1] },
    iso: { from: normalize([1, -1, 1]), up: [0, 0, 1] },
};

/** The distance at which a sphere of `radius` fills the narrower side of the view. */
export function fitDistance(radius: number, fov: number, aspect: number, margin = FIT_MARGIN): number {
    const halfV = (fov * Math.PI) / 360;
    const halfH = Math.atan(Math.tan(halfV) * aspect);
    return (margin * Math.max(radius, 1e-6)) / Math.sin(Math.min(halfV, halfH));
}

/** Target-to-eye direction for a fit: `from`, else where the eye is now, else Iso. */
function fitDirection(cam: OrbitCamera, from?: Vec3): Vec3 {
    const along = normalize(from ?? sub(cam.eye, cam.target));
    return length(along) === 0 ? VIEW_PRESETS.iso.from : along;
}

/**
 * The distance at which a parallel view's sphere of `radius` fills the
 * narrower side: Modeler's orthographic fit, whose half-extent on the
 * tighter axis is the padded radius. A parallel view's scale is its
 * distance (`halfHeightAtTarget`), so the fit is a distance here too.
 */
export function parallelFitDistance(radius: number, fov: number, aspect: number, margin = FIT_MARGIN): number {
    const halfHeight = margin * Math.max(radius, 1e-6) * Math.max(1, 1 / Math.max(aspect, 1e-9));
    return halfHeight / Math.tan((fov * Math.PI) / 360);
}

/** Frame a bounding sphere, looking along `from` (target-to-eye) or from where the eye is now. */
export function fitSphere(cam: OrbitCamera, center: Vec3, radius: number, aspect: number, from?: Vec3): OrbitCamera {
    const along = fitDirection(cam, from);
    const d = cam.projection === 'parallel' ? parallelFitDistance(radius, cam.fov, aspect) : fitDistance(radius, cam.fov, aspect);
    return { ...cam, target: center, eye: add(center, scale(along, d)) };
}

/** CSS px that an app's floating islands (header, rail, panel, footer) reach into the view from each edge. */
export interface ViewInsets {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
}

/**
 * The part of a view its islands leave clear (HOUSE_STYLE §18, DR-037): its
 * size, and its center's offset from the view's center (+y down). Insets
 * that would leave nothing are ignored. Modeler's `clearRegionOf`.
 */
export function clearRegionOf(viewport: Viewport, insets?: ViewInsets | null): { width: number; height: number; offsetX: number; offsetY: number } {
    const w = viewport.width > 0 ? viewport.width : 1;
    const h = viewport.height > 0 ? viewport.height : 1;
    const ok = (n: number) => Number.isFinite(n) && n >= 0;
    if (!insets || ![insets.top, insets.right, insets.bottom, insets.left].every(ok)) return { width: w, height: h, offsetX: 0, offsetY: 0 };
    const cw = w - insets.left - insets.right;
    const ch = h - insets.top - insets.bottom;
    if (cw < 1 || ch < 1) return { width: w, height: h, offsetX: 0, offsetY: 0 };
    return { width: cw, height: ch, offsetX: (insets.left - insets.right) / 2, offsetY: (insets.top - insets.bottom) / 2 };
}

/**
 * Frame a bounding sphere in the clear region of the view, as Modeler's
 * zoom extents does: fitted to the region's size (perspective through the
 * part of the field of view the region spans), then panned so the model's
 * center sits at the region's center. Null `radius`: an empty view, which
 * stands `emptyDistance` from `center`.
 */
export function fitInClearRegion(
    cam: OrbitCamera, center: Vec3, radius: number | null, viewport: Viewport, insets?: ViewInsets | null,
    opts: { from?: Vec3; emptyDistance?: number } = {},
): OrbitCamera {
    const region = clearRegionOf(viewport, insets);
    const h = viewport.height > 0 ? viewport.height : 1;
    const along = fitDirection(cam, opts.from);
    const tanHalf = Math.tan((cam.fov * Math.PI) / 360);
    let d: number;
    if (radius === null) d = opts.emptyDistance ?? EMPTY_DISTANCE_M;
    else if (cam.projection === 'parallel') {
        d = (FIT_MARGIN * Math.max(radius, 1e-6) * h) / Math.min(region.width, region.height) / tanHalf;
    } else {
        const clearFov = (2 * Math.atan(tanHalf * (region.height / h)) * 180) / Math.PI;
        d = fitDistance(radius, clearFov, region.width / region.height);
    }
    const framed: OrbitCamera = { ...cam, target: center, eye: add(center, scale(along, d)) };
    return region.offsetX || region.offsetY ? panBy(framed, region.offsetX, region.offsetY, h) : framed;
}

/** Look from a preset at the model's bounding sphere. A preset other than Iso is parallel. */
export function viewPreset(cam: OrbitCamera, name: ViewPresetName, center: Vec3, radius: number, aspect: number): OrbitCamera {
    const preset = VIEW_PRESETS[name];
    const turned = withProjection({ ...cam, poleUp: preset.up }, name === 'iso' ? cam.projection : 'parallel');
    return fitSphere(turned, center, radius, aspect, preset.from);
}

/**
 * A camera on the Iso direction, framing a sphere: parallel by default, as
 * Modeler starts a new person (an app may ask for perspective).
 */
export function initialCamera(center: Vec3, radius: number, aspect: number, fov = DEFAULT_FOV, projection: Projection = 'parallel'): OrbitCamera {
    const base: OrbitCamera = { eye: [0, 0, 0], target: center, fov, projection, poleUp: [0, 1, 0] };
    return fitSphere(base, center, radius, aspect, VIEW_PRESETS.iso.from);
}
