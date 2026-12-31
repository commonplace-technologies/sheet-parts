// The origin that catches at the edge (V4 spike, John 2026-12-24: "in
// architectural contexts the origin will often be off screen … a version that
// 'catches' at the edge of the viewport"). Dependency-free.
//
// While the world origin is in the clear part of the view, its marker sits
// on it. Once a pan or orbit takes it off screen (or behind the eye), the
// marker stops at the edge of the clear region, on the line from the
// region's center toward the origin, and turns to point at it, so the person
// always knows which way the origin lies. A DRAFT for review: nothing in a
// stage uses it unless `originCatch` is on.

import { project, type OrbitCamera, type Vec3, type ViewInsets, type Viewport } from './orbitCamera';

/** How far inside the clear region's edge a caught marker stands, CSS px. */
export const ORIGIN_CATCH_MARGIN_PX = 20;

export interface OriginCatch {
    /** Where to draw the marker, CSS px from the view's top left. */
    readonly x: number;
    readonly y: number;
    /** True when the origin itself is in view; false when the marker is caught at the edge. */
    readonly inView: boolean;
    /** Caught: the direction toward the origin, radians, screen-space (0 = right, π/2 = down). */
    readonly angle: number;
}

const NO_INSETS: ViewInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * Where the origin's marker goes for `cam` in `viewport`, inside the region
 * the islands leave (`insets`) less `margin`.
 */
export function originCatch(
    cam: OrbitCamera, viewport: Viewport, insets: ViewInsets = NO_INSETS,
    margin = ORIGIN_CATCH_MARGIN_PX, origin: Vec3 = [0, 0, 0],
): OriginCatch {
    const left = insets.left + margin;
    const top = insets.top + margin;
    const right = viewport.width - insets.right - margin;
    const bottom = viewport.height - insets.bottom - margin;
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    const p = project(cam, origin, viewport);
    let dx = p.x - cx;
    let dy = p.y - cy;
    // Behind the eye, a perspective projection mirrors through the center: turn it back.
    if (cam.projection === 'perspective' && p.depth <= 0) { dx = -dx; dy = -dy; }
    const inside = p.depth > 0 || cam.projection === 'parallel';
    if (inside && p.x >= left && p.x <= right && p.y >= top && p.y <= bottom) {
        return { x: p.x, y: p.y, inView: true, angle: Math.atan2(dy, dx) };
    }
    if (dx === 0 && dy === 0) dy = 1;
    const hw = Math.max((right - left) / 2, 0);
    const hh = Math.max((bottom - top) / 2, 0);
    // Scale the direction until it meets the rectangle.
    const t = Math.min(dx !== 0 ? hw / Math.abs(dx) : Infinity, dy !== 0 ? hh / Math.abs(dy) : Infinity);
    return { x: cx + dx * t, y: cy + dy * t, inView: false, angle: Math.atan2(dy, dx) };
}
