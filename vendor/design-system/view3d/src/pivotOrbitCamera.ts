/*
 * pivotOrbitCamera: Modeler's pivot orbit for a three.js camera driven by
 * OrbitControls, ported verbatim from Modeler src/components/pivotOrbit.ts
 * (the reference for 3D View's motion: John, 2026-12-14). Modeler's editor
 * imports it from here; View3D's own stage uses the pure pivotOrbit.ts on an
 * OrbitCamera. Not re-exported from the index (it needs three.js).
 */
/**
 * pivotOrbit — middle-drag orbit about a pivot chosen at press time, for
 * every 3D view: perspective, and orthographic outside the projection-plane
 * views (which pan instead — contract Q-C8, `middleDragNavigation.ts`).
 *
 * `OrbitControls` always orbits about `controls.target`, and nothing keeps
 * that point meaningful: the perspective wheel zoom dollies camera and
 * target together toward whatever lies under the cursor, and the
 * orthographic one pans them, so the target ends up at an arbitrary place
 * (often far behind or in front of the model) and an orbit swings the
 * model off screen.
 *
 * Instead, each orbit press picks its own pivot ({@link resolveOrbitPivot}):
 *
 *   1. the center of the selection, when something is selected ("orbit
 *      around selection") — the selection stays put while the view turns
 *      about it, wherever the press was. Holding Alt / Option at the press
 *      skips this step, to orbit about the cursor point with a selection
 *      standing ({@link ignoresSelection}) — Shift / Ctrl / Cmd already
 *      turn a middle-drag into a pan, so Alt is the free modifier;
 *   2. otherwise, where the ray from the camera through the press point
 *      first hits the model's geometry — the model turns about the very
 *      point that was pressed;
 *   3. otherwise, where that ray crosses the plane through the center of
 *      the model extents facing the camera ({@link computeOrbitPivot}) —
 *      a press in empty space still pivots at the model's depth.
 *
 * In cases 2 and 3 the pivot is under the cursor, so the model turns about
 * a point in (or level with) it rather than about a stale target. The pivot
 * is reported through `onPivot` for the on-screen marker
 * (`OrbitPivotMarker`) while the drag lasts.
 *
 * Orthographic cameras need no special case beyond the press ray: its
 * origin lies on the near plane rather than at the camera (see
 * {@link pressRay}), and a rigid rotation about the pivot leaves `zoom`,
 * and so the apparent scale, untouched.
 *
 * The drag itself is a rigid rotation of the camera about that pivot
 * ({@link applyPivotOrbit}): yaw about the world up axis, pitch about the
 * camera's right axis, with OrbitControls' sensitivity (a full turn per
 * viewport height) and its polar clamp. Because the pivot is generally
 * OFF the view axis, `OrbitControls` cannot do this — its `update()` ends
 * in `lookAt(target)`, which would snap the view to the pivot. So the
 * orbit is done here, and `controls.target` is carried along by the same
 * rotation (re-seated on the view axis at the pivot's depth when the press
 * starts), which keeps it consistent for the pan speed, the orthographic
 * zoom plane and zoom-extents' view direction.
 */

import { Plane, Quaternion, Ray, Vector2, Vector3, type Camera } from 'three';

/** The polar-angle margin kept from the up / down poles, radians. */
const POLE_EPS = 1e-3;

/**
 * The orbit pivot for a press at `ndc`: where the camera ray through
 * `ndc` meets the plane through `extentsCenter` perpendicular to the
 * view direction.
 *
 * Falls back to the plane through `fallback` (the current orbit target)
 * when the scene is empty (`extentsCenter` null) or its center is not in
 * front of the camera (the camera is inside or past the model). If
 * neither is in front, returns `fallback`.
 * @internal
 */
export function computeOrbitPivot(
    camera: Camera,
    ndc: Vector2,
    extentsCenter: Vector3 | null,
    fallback: Vector3,
): Vector3 {
    const ray = pressRay(camera, ndc);
    const forward = camera.getWorldDirection(new Vector3());
    const anchor = extentsCenter && isInFront(camera, extentsCenter)
        ? extentsCenter
        : isInFront(camera, fallback) ? fallback : null;
    if (!anchor) return fallback.clone();

    const plane = new Plane().setFromNormalAndCoplanarPoint(forward, anchor);
    return ray.intersectPlane(plane, new Vector3()) ?? anchor.clone();
}

/**
 * The candidate pivot sources {@link resolveOrbitPivot} weighs, in order.
 * @internal
 */
export interface OrbitPivotSources {
    /** World center of the selection, or null when nothing is selected. */
    readonly selectionCenter: Vector3 | null;
    /**
     * The first hit of a world ray on the model beyond `near` (the distance
     * along the ray the view clips away — {@link pressRayClipDistance}).
     */
    readonly pickGeometry: ((ray: Ray, near: number) => Vector3 | null) | null;
    /** World center of the model extents, or null for an empty scene. */
    readonly extentsCenter: Vector3 | null;
    /** The current orbit target — the last resort. */
    readonly fallback: Vector3;
}

/**
 * The orbit pivot for a press at `ndc`: the selection center when there is
 * a selection in front of the camera; else the first hit of the press ray
 * on the model; else {@link computeOrbitPivot}'s extents-plane point.
 * @internal
 */
export function resolveOrbitPivot(camera: Camera, ndc: Vector2, sources: OrbitPivotSources): Vector3 {
    const { selectionCenter, pickGeometry, extentsCenter, fallback } = sources;
    if (selectionCenter && isInFront(camera, selectionCenter)) return selectionCenter.clone();
    const hit = pickGeometry?.(pressRay(camera, ndc), pressRayClipDistance(camera)) ?? null;
    return hit ?? computeOrbitPivot(camera, ndc, extentsCenter, fallback);
}

/** Whether `p` lies beyond the camera's near plane. */
function isInFront(camera: Camera, p: Vector3): boolean {
    camera.updateMatrixWorld();
    const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld);
    return p.clone().sub(eye).dot(camera.getWorldDirection(new Vector3())) > nearOf(camera);
}

/**
 * The world ray through `ndc`: from the camera for a perspective camera;
 * for an orthographic one, from `ndc` on the near plane along the view
 * direction (every orthographic ray is parallel). @internal
 */
export function pressRay(camera: Camera, ndc: Vector2): Ray {
    camera.updateMatrixWorld();
    if (isOrthographic(camera)) {
        const origin = new Vector3(ndc.x, ndc.y, -1).unproject(camera);
        return new Ray(origin, camera.getWorldDirection(new Vector3()));
    }
    const origin = new Vector3().setFromMatrixPosition(camera.matrixWorld);
    const through = new Vector3(ndc.x, ndc.y, 0.5).unproject(camera);
    return new Ray(origin, through.sub(origin).normalize());
}

/**
 * How far along {@link pressRay} the view clips geometry away: the near
 * distance from a perspective camera; 0 for an orthographic one, whose
 * press ray already starts on the near plane. @internal
 */
export function pressRayClipDistance(camera: Camera): number {
    return isOrthographic(camera) ? 0 : nearOf(camera);
}

function isOrthographic(camera: Camera): boolean {
    return (camera as Camera & { isOrthographicCamera?: boolean }).isOrthographicCamera === true;
}

function nearOf(camera: Camera): number {
    return (camera as Camera & { near?: number }).near ?? 0;
}

/**
 * Put `target` on the camera's view axis at `pivot`'s depth. The view
 * does not change; only the point `controls.target` names does.
 * @internal
 */
export function reseatTargetOnViewAxis(camera: Camera, target: Vector3, pivot: Vector3): void {
    camera.updateMatrixWorld();
    const origin = new Vector3().setFromMatrixPosition(camera.matrixWorld);
    const forward = camera.getWorldDirection(new Vector3());
    const depth = pivot.clone().sub(origin).dot(forward);
    if (depth > 0) target.copy(origin).addScaledVector(forward, depth);
}

/**
 * Orbit `camera` about `pivot` by a pointer drag of (`dx`, `dy`) pixels
 * on a viewport `height` pixels tall, rotating `target` with it.
 *
 * Signs and sensitivity match `OrbitControls` (drag right swings the
 * camera to the left around the model; drag down raises it). Yaw is about
 * `camera.up`; pitch is about the camera's right axis, clamped so the view
 * direction never reaches a pole — so no roll is ever introduced and
 * `OrbitControls.update()`'s `lookAt(target)` afterwards is a no-op.
 * @internal
 */
export function applyPivotOrbit(
    camera: Camera,
    target: Vector3,
    pivot: Vector3,
    dx: number,
    dy: number,
    height: number,
): void {
    if (height <= 0) return;
    const up = camera.up.clone().normalize();
    const yaw = -2 * Math.PI * dx / height;
    let pitch = -2 * Math.PI * dy / height;

    // Clamp pitch so the view direction's polar angle (from `up`) stays
    // inside (POLE_EPS, π − POLE_EPS). OrbitControls measures the polar
    // angle of the camera OFFSET, i.e. of −forward.
    const forward = camera.getWorldDirection(new Vector3());
    const polar = Math.acos(Math.min(1, Math.max(-1, -forward.dot(up))));
    const nextPolar = Math.min(Math.PI - POLE_EPS, Math.max(POLE_EPS, polar + pitch));
    pitch = nextPolar - polar;

    // Rotating the offset about (up × offset) by +a increases the polar
    // angle; that axis is the camera's right axis (forward × up).
    const right = new Vector3().crossVectors(forward, up);
    const q = new Quaternion();
    if (right.lengthSq() > 1e-12) {
        q.setFromAxisAngle(right.normalize(), pitch);
    }
    q.premultiply(new Quaternion().setFromAxisAngle(up, yaw));

    camera.position.sub(pivot).applyQuaternion(q).add(pivot);
    camera.quaternion.premultiply(q);
    target.sub(pivot).applyQuaternion(q).add(pivot);
    camera.updateMatrixWorld();
}

/**
 * Whether an orbit press skips "orbit around selection": Alt / Option held.
 * @internal
 */
export function ignoresSelection(e: { altKey: boolean }): boolean {
    return e.altKey;
}

/**
 * The slice of `OrbitControls` the pivot orbit drives.
 * @internal
 */
export interface PivotOrbitControls {
    target: Vector3;
    update: () => void;
}

/**
 * What {@link createPivotOrbit} reads on each press.
 * @internal
 */
export interface PivotOrbitDeps {
    readonly controls: PivotOrbitControls;
    /** The viewport element (for the press NDC and the height). */
    readonly element: HTMLElement;
    /** The live camera. */
    readonly getCamera: () => Camera;
    /** Whether the pivot orbit drives this camera; otherwise the press is left to `OrbitControls`. */
    readonly accepts: (camera: Camera) => boolean;
    /** The pivot of the drag in flight, at press; `null` at release. */
    readonly onPivot?: (pivot: Vector3 | null) => void;
    /** World center of the current selection, or null. Wins when set, unless Alt is held. */
    readonly getSelectionCenter?: () => Vector3 | null;
    /**
     * The first hit of a world ray on the model beyond `near`, or null on
     * a miss. Tried after the selection; omit to skip the geometry pick.
     */
    readonly pickGeometry?: (ray: Ray, near: number) => Vector3 | null;
    /** World-space center of the model extents, or null for an empty scene. */
    readonly getExtentsCenter: () => Vector3 | null;
}

/**
 * One orbit about one pivot: chosen when the session starts, turned by
 * {@link PivotOrbitSession.rotate}, released by `end()`. A middle-drag
 * drives one per press; a trackpad swipe stream drives one per stream.
 * @internal
 */
export interface PivotOrbitSession {
    /** Orbit by a drag of (`dx`, `dy`) pixels (OrbitControls' sensitivity). */
    rotate: (dx: number, dy: number) => void;
    /** End the orbit (clears the marker). Idempotent. */
    end: () => void;
}

/** Options for {@link createPivotOrbit}'s `startSession`. @internal */
export interface PivotOrbitSessionOptions {
    /** Skip "orbit around selection" (Alt held). */
    readonly ignoreSelection: boolean;
    /** Called once when the session ends, however it ends. */
    readonly onEnd?: () => void;
}

/**
 * The pivot orbit driver.
 *
 * - `begin(e)` is called from the middle-drag press-time hook once the
 *   press resolves to an orbit: it returns false (leave the press to
 *   `OrbitControls`) for a camera `accepts` refuses, and otherwise starts
 *   a session and drives it from the pointer until the button is released.
 * - `startSession(clientX, clientY, opts)` starts a session at a screen
 *   point without pointer tracking (the trackpad swipe-orbit), or returns
 *   null for a refused camera.
 *
 * Starting a session ends any other in flight. `dispose()` ends it too.
 * @internal
 */
export function createPivotOrbit(deps: PivotOrbitDeps): {
    begin: (e: PointerEvent) => boolean;
    startSession: (clientX: number, clientY: number, opts: PivotOrbitSessionOptions) => PivotOrbitSession | null;
    dispose: () => void;
} {
    let current: PivotOrbitSession | null = null;

    const startSession = (
        clientX: number,
        clientY: number,
        opts: PivotOrbitSessionOptions,
    ): PivotOrbitSession | null => {
        const camera = deps.getCamera();
        if (!deps.accepts(camera)) return null;
        current?.end();

        const el = deps.element;
        const rect = el.getBoundingClientRect();
        const w = rect.width || el.clientWidth;
        const h = rect.height || el.clientHeight;
        if (w <= 0 || h <= 0) return null;
        const ndc = new Vector2(
            ((clientX - rect.left) / w) * 2 - 1,
            -((clientY - rect.top) / h) * 2 + 1,
        );

        const { controls } = deps;
        const pivot = resolveOrbitPivot(camera, ndc, {
            selectionCenter: opts.ignoreSelection ? null : deps.getSelectionCenter?.() ?? null,
            pickGeometry: deps.pickGeometry ?? null,
            extentsCenter: deps.getExtentsCenter(),
            fallback: controls.target,
        });
        reseatTargetOnViewAxis(camera, controls.target, pivot);
        deps.onPivot?.(pivot.clone());

        let active = true;
        const session: PivotOrbitSession = {
            rotate: (dx, dy) => {
                if (!active) return;
                applyPivotOrbit(deps.getCamera(), controls.target, pivot, dx, dy, el.clientHeight || h);
                controls.update();
            },
            end: () => {
                if (!active) return;
                active = false;
                if (current === session) current = null;
                deps.onPivot?.(null);
                opts.onEnd?.();
            },
        };
        current = session;
        return session;
    };

    const begin = (e: PointerEvent): boolean => {
        const doc = deps.element.ownerDocument;
        const pointerId = e.pointerId;
        let lastX = e.clientX;
        let lastY = e.clientY;

        const onMove = (m: PointerEvent) => {
            if (m.pointerId !== pointerId) return;
            session?.rotate(m.clientX - lastX, m.clientY - lastY);
            lastX = m.clientX;
            lastY = m.clientY;
        };
        const onUp = (u: PointerEvent) => {
            if (u.pointerId === pointerId) session?.end();
        };
        // However the session ends — release, or another session starting —
        // the drag's listeners go with it.
        const session = startSession(e.clientX, e.clientY, {
            ignoreSelection: ignoresSelection(e),
            onEnd: () => {
                doc.removeEventListener('pointermove', onMove);
                doc.removeEventListener('pointerup', onUp);
                doc.removeEventListener('pointercancel', onUp);
            },
        });
        if (!session) return false;
        doc.addEventListener('pointermove', onMove);
        doc.addEventListener('pointerup', onUp);
        doc.addEventListener('pointercancel', onUp);
        return true;
    };

    return { begin, startSession, dispose: () => current?.end() };
}
