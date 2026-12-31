/*
 * axisDash: ported verbatim from Modeler src/core/render/AxisDash.ts (Modeler's viewport is the
 * reference for 3D View: John, 2026-12-14); imports retargeted, Modeler's
 * tolerance constants inlined. Modeler's editor imports it from here. Not
 * re-exported from the index.
 */
/**
 * The axis dash — the second channel an axis carries on its negative half
 * (House Style §17 / §19; Display Style Contract v0.5 §2.3, §10 item 12).
 *
 * The world axes (`SceneAxes`) set the pattern: 6 px dashes, 4 px gaps,
 * constant on screen. The witness axes and the axis-locked rubber band
 * "inherit the dash" (§2.3), so they read these constants rather than
 * their own, and scale them to world units the same way: by the size of a
 * CSS pixel at one anchor point's depth.
 */
import { OrthographicCamera, PerspectiveCamera, Vector3, type Camera } from 'three';

/**
 * Negative-half dash, CSS px.
 * @internal
 */
export const AXIS_DASH_PX = 6;
/**
 * Negative-half gap, CSS px.
 * @internal
 */
export const AXIS_DASH_GAP_PX = 4;

const _p = new Vector3();

/**
 * World units per CSS pixel at `point`'s depth, or `null` when the point
 * is behind a perspective camera (or the viewport has no height).
 * @internal
 */
export function worldUnitsPerPixelAt(
    camera: Camera,
    viewportHeightPx: number,
    point: { x: number; y: number; z: number },
): number | null {
    if (viewportHeightPx <= 0) return null;
    if (camera instanceof OrthographicCamera) {
        const zoom = camera.zoom || 1;
        return Math.abs(camera.top - camera.bottom) / zoom / viewportHeightPx;
    }
    if (camera instanceof PerspectiveCamera) {
        const depth = -_p.set(point.x, point.y, point.z).applyMatrix4(camera.matrixWorldInverse).z;
        if (!(depth > 0)) return null;
        const fov = (camera.fov * Math.PI) / 180;
        return (2 * depth * Math.tan(fov / 2)) / (camera.zoom || 1) / viewportHeightPx;
    }
    return null;
}
