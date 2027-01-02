/*
 * Ported verbatim from Modeler's src/core/scene/cameraFraming.ts (all but its SceneGraph traversal, which stays in Modeler) (John, 2026-12-14: Modeler's camera
 * is the reference for 3D View). Modeler's tolerance names are inlined as
 * their values.
 */
/**
 * cameraFraming — pure helpers for Shift+Z "zoom-extents" framing.
 *
 * Issue #486 — the legacy zoom-extents implementation called
 * `OrbitControls.reset()`, which restored the camera to its initial
 * `[10, -10, 10]` position with target at the origin regardless of
 * what was actually authored. For an ordinary 4×5×3 cuboid authored
 * near the origin this left the geometry at ~3-5% of the viewport's
 * smaller dimension — the user had to manually zoom in significantly
 * to see what they drew. CAD convention frames authored
 * geometry at 50–80% of the smaller viewport dimension.
 *
 * Split out as a pure module so the FOV math can be unit-tested
 * without mounting the R3F Canvas or instantiating OrbitControls.
 * SceneController calls {@link computeFramingInClearRegion} /
 * {@link computeOrthoZoomInClearRegion} from the `zoom-extents` event
 * handler (and the view-preset / drawing fits): the full-canvas framing,
 * fitted to and centered in the part of the canvas the floating chrome
 * leaves clear (DR-037).
 */
import { Box3, Vector3, Matrix4 } from 'three';

/** Modeler's relative resolution. */
const RESOLUTION_REL = 1e-9;
/** Modeler's absolute zero for a unit-scale quantity. */
const UNIT_ZERO = 1e-12;

/**
 * Result of {@link computeFramingForBoundingBox}: the camera position
 * to set, the new orbit target, and (for perspective cameras) the
 * world-space camera-to-target distance. Caller copies `target` into
 * `controls.target` and `position` into `camera.position`, then calls
 * `controls.update()`.
 * @internal
 */
export interface FramingResult {
    position: Vector3;
    target: Vector3;
    distance: number;
}

/**
 * Default padding factor — the bounding sphere is fit inside this
 * fraction of the frustum, so the geometry is comfortably inside the
 * viewport rather than kissing the edges. 1.15 was picked by hand for
 * a 4×5×3 cuboid: gives ~60% of the smaller viewport dimension at the
 * default 45° FOV, which sits squarely inside the 40-80% acceptance
 * band in the issue.
 * @internal
 */
export const DEFAULT_FRAMING_PADDING = 1.15;

/**
 * Default camera distance for the empty-scene / collinear / single-
 * vertex case — see {@link computeFramingForBoundingBox}. Picked to
 * match the initial Canvas camera position magnitude (sqrt(300) ≈
 * 17.3) so an empty Shift+Z roughly preserves the at-mount framing.
 * @internal
 */
export const DEFAULT_EMPTY_DISTANCE = 17.3;

/**
 * A framed bounding box has collapsed (empty, or one vertex) when its
 * radius is float noise at its center's coordinates: at most
 * {@link RESOLUTION_REL} × |center| (plan 041 P3, class 7 D2; was an
 * absolute 1e-6, which framed a part smaller than that as empty, at the
 * default distance, about 10⁷ times its size). A box at the origin
 * collapses only at radius zero.
 */
function isCollapsed(radius: number, center: Vector3): boolean {
    return radius <= RESOLUTION_REL * center.length();
}

/**
 * The camera→target direction of `viewDir`, or −Y when it is zero. The
 * caller passes a unit direction or the raw camera − target vector, so
 * the zero test is {@link UNIT_ZERO} on its squared length (plan 041 P3,
 * class 7 D2; was 1e-6, which dropped the orbit of a camera within 1e-3
 * of its target).
 */
function viewDirection(viewDir: Vector3): Vector3 {
    return viewDir.lengthSq() > UNIT_ZERO
        ? viewDir.clone().normalize()
        : new Vector3(0, -1, 0);
}

/**
 * Compute a camera position + target that frames `bbox` so its
 * bounding sphere fits inside a frustum padded by `padding`.
 *
 * The formula:
 *   distance = (radius / sin(fov_y / 2)) * padding
 *
 * `fov_y` is read from the camera (Three.js perspective cameras store
 * the **vertical** FOV in degrees). For viewports that are narrower
 * than they are tall, the horizontal FOV is smaller and dominates;
 * we tighten on the smaller-dimension axis by dividing by aspect when
 * `aspect < 1`.
 *
 * The camera position is computed along the camera's current view
 * vector (camera → target unit direction) so the orbit is preserved —
 * Shift+Z reframes the view but doesn't snap to a default orbit.
 * When the camera and target coincide (degenerate orbit), the helper
 * falls back to the negative-Y world axis (matches the initial
 * `[10, -10, 10]` view direction's dominant component).
 *
 * `bbox` may be empty / collapsed: when min ≈ max on every axis we
 * frame the bbox center at a fixed default distance
 * ({@link DEFAULT_EMPTY_DISTANCE}). Callers that already know they
 * have an empty scene should pass an empty Box3 — the helper does
 * the same thing.
 *
 * @param bbox World-space axis-aligned bounding box to frame.
 * @param fovYDeg Camera vertical FOV in degrees.
 * @param aspect Viewport aspect ratio (width / height). 1 if not known.
 * @param viewDir Current camera→target unit direction (the helper
 *   places the camera *opposite* this, looking AT the target).
 *   Pass `(currentCamPos - currentTarget).normalize()` to preserve orbit.
 * @param padding Padding factor; 1.0 means the bounding sphere
 *   touches the frustum, 1.15 (default) leaves a comfortable margin.
 * @internal
 */
export function computeFramingForBoundingBox(
    bbox: Box3,
    fovYDeg: number,
    aspect: number,
    viewDir: Vector3,
    padding: number = DEFAULT_FRAMING_PADDING,
): FramingResult {
    // Defensive: treat NaN / non-finite FOV as the Canvas default
    // rather than producing a NaN camera position. Same for aspect.
    const safeFov = Number.isFinite(fovYDeg) && fovYDeg > 0 && fovYDeg < 180
        ? fovYDeg
        : 45;
    const safeAspect = Number.isFinite(aspect) && aspect > 0
        ? aspect
        : 1;
    const safePadding = Number.isFinite(padding) && padding > 0
        ? padding
        : 1;

    const center = bbox.isEmpty()
        ? new Vector3(0, 0, 0)
        : bbox.getCenter(new Vector3());

    const size = bbox.isEmpty()
        ? new Vector3(0, 0, 0)
        : bbox.getSize(new Vector3());

    // Bounding-sphere radius = half the bbox diagonal. For a 4×5×3
    // bbox the radius is √(50)/2 ≈ 3.54 — about 50% bigger than the
    // largest face's half-extent, which is what makes the framing
    // robust against rotation: any orientation of the bbox fits in
    // the sphere.
    const radius = size.length() / 2;

    const dir = viewDirection(viewDir);

    // Empty / collapsed bbox → frame the center (origin if empty) at
    // a default distance. The result still preserves the current
    // view direction so Shift+Z on an empty scene doesn't suddenly
    // snap orbit.
    if (isCollapsed(radius, center)) {
        const target = center;
        const position = target.clone().addScaledVector(dir, DEFAULT_EMPTY_DISTANCE);
        return { position, target, distance: DEFAULT_EMPTY_DISTANCE };
    }

    const fovYRad = (safeFov * Math.PI) / 180;
    // Horizontal FOV: 2 * atan(tan(fovY/2) * aspect).
    const fovXRad = 2 * Math.atan(Math.tan(fovYRad / 2) * safeAspect);

    // Use the smaller FOV so the geometry fits the tighter axis. For
    // a wide viewport (aspect > 1) vertical is tighter; for a tall
    // viewport (aspect < 1) horizontal is tighter. Tan/sin both grow
    // monotonically in [0, π/2) so the smaller angle yields the
    // larger required distance.
    const limitingFov = Math.min(fovYRad, fovXRad);

    const distance = (radius / Math.sin(limitingFov / 2)) * safePadding;
    const target = center;
    const position = target.clone().addScaledVector(dir, distance);

    return { position, target, distance };
}

/**
 * Default standoff distance (world units) for the orthographic zoom-
 * extents camera placement. An ortho camera's apparent scale is set by
 * `zoom`, not distance, so the standoff only has to clear the bbox so the
 * geometry sits inside the symmetric near/far frustum. We back off by the
 * bbox diagonal plus this constant so even a large model stays in front of
 * the camera with margin.
 * @internal
 */
export const DEFAULT_ORTHO_STANDOFF = 100;

/**
 * Result of {@link computeOrthoZoomForBoundingBox}: the orbit target (bbox
 * center), the camera position (target backed off along the current view
 * direction), and the `camera.zoom` value to assign so the bbox fits the
 * viewport with the given padding. Caller copies `target` into
 * `controls.target`, `position` into `camera.position`, sets `camera.zoom`,
 * then calls `camera.updateProjectionMatrix()` + `controls.update()`.
 * @internal
 */
export interface OrthoFramingResult {
    position: Vector3;
    target: Vector3;
    zoom: number;
}

/**
 * Compute the `camera.zoom` (plus position + target) that frames `bbox`
 * inside an orthographic viewport with `padding` margin.
 *
 * An R3F/drei `OrthographicCamera` left untouched uses the symmetric
 * frustum `left/right/top/bottom = ±(width|height)/2 / zoom` (drei's
 * `<OrthographicCamera>` sets the frustum from the canvas pixel size). So
 * the world half-extent visible across the viewport's width is
 * `(widthPx / 2) / zoom` world units, and likewise for height. To fit the
 * bbox we need, on each axis:
 *
 *   zoom_w = (widthPx  / 2) / (worldHalfWidth  * padding)
 *   zoom_h = (heightPx / 2) / (worldHalfHeight * padding)
 *
 * and take `min(zoom_w, zoom_h)` so the *tighter* axis fits (a larger
 * zoom would crop it). We use the bbox bounding-sphere radius for the
 * per-axis world half-extent so the framing is rotation-robust (any orbit
 * of the bbox fits), matching the perspective path's bounding-sphere
 * convention.
 *
 * @param bbox World-space AABB to frame.
 * @param viewportWidthPx Canvas CSS width in pixels.
 * @param viewportHeightPx Canvas CSS height in pixels.
 * @param viewDir Current camera→target direction (camera placed *opposite*
 *   this so orbit is preserved). Degenerate (zero-length) falls back to -Y.
 * @param padding Margin factor (≥1 leaves space around the geometry).
 * @internal
 */
export function computeOrthoZoomForBoundingBox(
    bbox: Box3,
    viewportWidthPx: number,
    viewportHeightPx: number,
    viewDir: Vector3,
    padding: number = DEFAULT_FRAMING_PADDING,
): OrthoFramingResult {
    const safeW = Number.isFinite(viewportWidthPx) && viewportWidthPx > 0 ? viewportWidthPx : 1;
    const safeH = Number.isFinite(viewportHeightPx) && viewportHeightPx > 0 ? viewportHeightPx : 1;
    const safePadding = Number.isFinite(padding) && padding > 0 ? padding : 1;

    const center = bbox.isEmpty() ? new Vector3(0, 0, 0) : bbox.getCenter(new Vector3());
    const size = bbox.isEmpty() ? new Vector3(0, 0, 0) : bbox.getSize(new Vector3());
    const radius = size.length() / 2;

    const dir = viewDirection(viewDir);

    // Empty / collapsed bbox → a sensible default zoom so an empty
    // Shift+Z doesn't blow the scale to ±Infinity. ≈50 frames a few-meter
    // scene the same as the initial Canvas zoom.
    const DEFAULT_ZOOM = 50;

    if (isCollapsed(radius, center)) {
        const target = center;
        const position = target.clone().addScaledVector(dir, DEFAULT_ORTHO_STANDOFF);
        return { position, target, zoom: DEFAULT_ZOOM };
    }

    const worldHalf = radius * safePadding;
    const zoomW = (safeW / 2) / worldHalf;
    const zoomH = (safeH / 2) / worldHalf;
    const zoom = Math.min(zoomW, zoomH);

    const target = center;
    // Stand off far enough to clear the bbox: diagonal + constant margin.
    const standoff = radius * 2 + DEFAULT_ORTHO_STANDOFF;
    const position = target.clone().addScaledVector(dir, standoff);

    return { position, target, zoom };
}

// ── The clear region (House Style §18, DR-037) ─────────────────────────

/**
 * How far each floating island reaches into the canvas, in CSS pixels from
 * the canvas's edges. Under the floating frame the viewport runs under the
 * header, rail, panel and footer, and "Fit frames the clear region": a fit
 * centers the model in what they leave, not in the window. Structural, so
 * this module stays free of the DOM (`components/clearRegion.ts` measures it).
 * @internal
 */
export interface ViewportInsets {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

/**
 * The clear region of a `widthPx × heightPx` canvas: its size, and the
 * offset of its center from the canvas's center (screen axes, +y DOWN).
 * Insets that would leave nothing (or are not finite) are ignored and the
 * whole canvas is the region — a fit never collapses to a point because a
 * panel was wider than the window.
 * @internal
 */
export function clearRegionOf(
    widthPx: number,
    heightPx: number,
    insets?: ViewportInsets | null,
): { width: number; height: number; offsetX: number; offsetY: number } {
    const w = Number.isFinite(widthPx) && widthPx > 0 ? widthPx : 1;
    const h = Number.isFinite(heightPx) && heightPx > 0 ? heightPx : 1;
    const ok = (n: number) => Number.isFinite(n) && n >= 0;
    if (!insets || ![insets.top, insets.right, insets.bottom, insets.left].every(ok)) {
        return { width: w, height: h, offsetX: 0, offsetY: 0 };
    }
    const cw = w - insets.left - insets.right;
    const ch = h - insets.top - insets.bottom;
    if (cw < 1 || ch < 1) return { width: w, height: h, offsetX: 0, offsetY: 0 };
    return {
        width: cw,
        height: ch,
        offsetX: (insets.left - insets.right) / 2,
        offsetY: (insets.top - insets.bottom) / 2,
    };
}

/**
 * The world-space pan that moves the point at the screen's center to the
 * clear region's center: add it to both the camera position and the orbit
 * target. The screen basis is the one `camera.lookAt(target)` with `up`
 * builds (three's `Matrix4.lookAt`), so a near-vertical view gets the same
 * right/up the render does. `worldPerPx` is the world size of one CSS pixel
 * at the target (perspective: `2·d·tan(fovY/2) / heightPx`; orthographic:
 * `1 / zoom`).
 * @internal
 */
export function computeClearRegionPan(
    position: Vector3,
    target: Vector3,
    up: Vector3,
    offsetX: number,
    offsetY: number,
    worldPerPx: number,
): Vector3 {
    if ((offsetX === 0 && offsetY === 0) || !(worldPerPx > 0) || !Number.isFinite(worldPerPx)) {
        return new Vector3();
    }
    const right = new Vector3();
    const screenUp = new Vector3();
    const back = new Vector3();
    new Matrix4().lookAt(position, target, up).extractBasis(right, screenUp, back);
    // Moving the camera left moves the picture right: to show the target
    // `offsetX` px right of center, the camera goes `offsetX` px left; to
    // show it `offsetY` px lower (screen +y is down), the camera goes up.
    return right
        .multiplyScalar(-offsetX * worldPerPx)
        .addScaledVector(screenUp, offsetY * worldPerPx);
}

/**
 * {@link computeFramingForBoundingBox}, fitted to the clear region of a
 * `widthPx × heightPx` canvas and panned so the model sits at its center.
 * With no insets it is exactly the full-canvas framing.
 * @internal
 */
export function computeFramingInClearRegion(
    bbox: Box3,
    fovYDeg: number,
    widthPx: number,
    heightPx: number,
    viewDir: Vector3,
    up: Vector3,
    insets?: ViewportInsets | null,
    padding: number = DEFAULT_FRAMING_PADDING,
): FramingResult {
    const h = Number.isFinite(heightPx) && heightPx > 0 ? heightPx : 1;
    const region = clearRegionOf(widthPx, h, insets);
    const fov = Number.isFinite(fovYDeg) && fovYDeg > 0 && fovYDeg < 180 ? fovYDeg : 45;
    const tanHalf = Math.tan((fov * Math.PI) / 360);
    // The vertical FOV the clear region's height subtends; the region's own
    // aspect then gives the horizontal one.
    const clearFovY = (2 * Math.atan(tanHalf * (region.height / h)) * 180) / Math.PI;
    const framing = computeFramingForBoundingBox(bbox, clearFovY, region.width / region.height, viewDir, padding);
    const worldPerPx = (2 * framing.distance * tanHalf) / h;
    const pan = computeClearRegionPan(framing.position, framing.target, up, region.offsetX, region.offsetY, worldPerPx);
    framing.position.add(pan);
    framing.target.add(pan);
    return framing;
}

/**
 * {@link computeOrthoZoomForBoundingBox}, fitted to the clear region of a
 * `widthPx × heightPx` canvas and panned so the model sits at its center.
 * With no insets it is exactly the full-canvas framing.
 * @internal
 */
export function computeOrthoZoomInClearRegion(
    bbox: Box3,
    widthPx: number,
    heightPx: number,
    viewDir: Vector3,
    up: Vector3,
    insets?: ViewportInsets | null,
    padding: number = DEFAULT_FRAMING_PADDING,
): OrthoFramingResult {
    const region = clearRegionOf(widthPx, heightPx, insets);
    const framing = computeOrthoZoomForBoundingBox(bbox, region.width, region.height, viewDir, padding);
    const pan = computeClearRegionPan(framing.position, framing.target, up, region.offsetX, region.offsetY, 1 / framing.zoom);
    framing.position.add(pan);
    framing.target.add(pan);
    return framing;
}
