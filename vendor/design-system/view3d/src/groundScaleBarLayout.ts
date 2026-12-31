/*
 * groundScaleBarLayout: ported verbatim from Modeler src/core/render/GroundScaleBarLayout.ts (Modeler's viewport is the
 * reference for 3D View: John, 2026-12-14); imports retargeted, Modeler's
 * tolerance constants inlined. Modeler's editor imports it from here. Not
 * re-exported from the index.
 */
/**
 * GroundScaleBarLayout — where the ground scale bar lies and how long it is,
 * for one camera. The bar belongs to the world axes: it lies on the ground
 * (z = 0) in the +X−Y quadrant beside the origin, runs along +X, parallel to
 * the grid lines, and its length is a whole number of cells of a rung the
 * grid is drawing there.
 *
 * History: plan 084 Phase 3's v0.1.4 ground ruler anchored the bar at a
 * lower-left screen sample and switched axis with the view; v0.1.6 replaced it
 * with a screen HUD (`ViewportScaleBar`, since deleted). Owner, 2026-09-29:
 * back into model space, attached to the axes' frame. Contract v0.1.6
 * §4.5.4 still describes the HUD and needs an amendment.
 *
 * Pure: three.js math only (no scene, no React, no DOM). `GroundScaleBar.tsx`
 * calls {@link groundScaleBarLayout} when it has no layout and once each time
 * the camera settles after moving (it holds the previous layout while the
 * camera moves — see `cameraSettle.ts`), and rebuilds nothing unless the
 * returned {@link GroundScaleBarLayout.key} changes.
 *
 * ## The steps
 *
 * 1. **The origin must be in view from above.** It must project inside the
 *    depth range, and the view must meet the ground from above at more than
 *    a grazing angle (where the grid has faded out); otherwise `null`.
 * 2. **Scale at the origin.** The ground → screen Jacobian at the origin,
 *    from symmetric projections one CSS pixel apart: `pxPerWorld` along X
 *    (the bar's axis — also the span the grid levels the bar's family of
 *    lines by) and along Y.
 * 3. **Length and lettering.** `scaleBarReadingFor` (the shared contract
 *    picker) at the X `pxPerWorld` sets the total. The ground bar draws it
 *    as an architect's graphic scale with **two majors** — 0, half, total
 *    (owner reference, 2026-09-29) — lettering the half-way mark in the
 *    reading's own unit and notation (`scaleBarLetter`).
 * 4. **Whole cells.** The snap rung is a ladder rung the grid draws at the
 *    origin that divides the length ({@link groundScaleBarRung}).
 * 5. **Anchor.** {@link GROUND_SCALE_BAR_OFFSET_PX} out along +X and −Y on
 *    screen, at the origin's scale (−Y since John, 2026-12-31: in +X+Y the
 *    bar sat under the model in most views): the bar sits in the same place relative to
 *    the origin at every zoom, including when the grid level jumps (owner,
 *    2026-09-29 — chosen over snapping the zero end to a grid line, which
 *    jumped by up to a cell whenever the level changed). So the ends need not
 *    fall on grid lines; the bar is parallel to them and whole cells long.
 */
import {
    Vector3,
    type Camera,
    type OrthographicCamera,
    type PerspectiveCamera,
} from 'three';

import { ladderUnits, type DisplayUnits as UnitSystem } from './displayUnits';
import { groundGridWeights as ladderWeights, groundLadder as ladderOf } from './groundLadder';
const groundGridWeights = (pxPerWorld: number, units: UnitSystem) => ladderWeights(pxPerWorld, ladderUnits(units));
const groundLadder = (units: UnitSystem) => ladderOf(ladderUnits(units));
import { scaleBarLetter, scaleBarReadingFor, type ScaleBarTick } from './scaleBarPick';
/** Modeler's PARAM_RESOLUTION and SCALE_BAR_WHOLE_REL (src/core/math/tolerances). */
const PARAM_RESOLUTION = 1e-9;
const SCALE_BAR_WHOLE_REL = 1e-6;

// ── Tunables (owner live-test values) ───────────────────────────────────────

/**
 * Where the bar's zero end sits, CSS px out from each axis at the origin's
 * scale: past the axis letters (32 px quads centered on their rays).
 * @internal
 */
export const GROUND_SCALE_BAR_OFFSET_PX = 40;

/**
 * Major divisions of the ground bar: 0, half, total. The first is
 * subdivided in the drawing (`groundScaleBarCells`).
 * @internal
 */
export const GROUND_SCALE_BAR_MAJORS = 2;

/**
 * A grid rung counts as drawn at the origin when its cross-fade opacity
 * (`groundGridWeights` alpha) is at least this. Deliberately low: a rung in
 * mid-fade is on screen, and the bar's own ticks carry the reading.
 * @internal
 */
export const GROUND_SCALE_BAR_MIN_RUNG_ALPHA = 0.01;

/**
 * The view-angle cosine below which the ground counts as edge-on: the
 * grid's grazing fade (`GroundGrid.tsx`, `smoothstep(0.02, 0.2, cosView)`)
 * has already taken it to nothing, so there is no grid for the bar to lie on.
 * @internal
 */
export const GROUND_SCALE_BAR_GRAZING_COS = 0.02;

// ── Types ───────────────────────────────────────────────────────────────────

/** @internal */
export type GroundAxis = 'x' | 'y';

/** @internal */
export interface GroundScaleBarLayout {
    /** Display unit system the bar was lettered for. */
    units: UnitSystem;
    /** The bar's zero end on the ground plane (z = 0), in the +X−Y quadrant. */
    anchor: { x: number; y: number };
    /** The ground axis the bar runs along (always `'x'` since the axes-frame trial). */
    axis: GroundAxis;
    /** +1 / −1: the bar runs from `anchor` toward `sign · axis` (always +1 since the axes-frame trial). */
    sign: 1 | -1;
    /** Total length, world meters (the contract picker's friendly value). */
    worldLength: number;
    /** Major divisions (always {@link GROUND_SCALE_BAR_MAJORS}; the first is subdivided when drawn). */
    segments: number;
    /** Ticks 0 → 1 along the bar; a thinned tick has `label: ''`. */
    ticks: ScaleBarTick[];
    /** Unit written once after the last label; '' when the labels carry it. */
    unitTag: string;
    /** CSS px per world meter along the bar's axis (X), at the origin. */
    pxPerWorld: number;
    /** CSS px per world meter along Y at the origin (across the bar; sizes the numerals). */
    pxPerWorldAcross: number;
    /** CSS px per world meter the grid's level selection sees at the hit, for the line family the bar's ticks belong to (constant `axis` coordinate). */
    gridPxPerWorld: number;
    /** The drawn ground ladder rung whose cells measure the bar, meters. */
    rung: number;
    /** Whether `rung` divides `worldLength` (the bar is a whole number of its cells). */
    endsOnGrid: boolean;
    /** Screen position (CSS px, y down) of the origin, where the scale was read. */
    sample: { x: number; y: number };
    /**
     * The discrete spec — anchor, axis, sign, length, segments, lettering.
     * Equal keys ⇒ identical geometry and labels; the component rebuilds only
     * when it changes.
     */
    key: string;
}

// ── Camera helpers ──────────────────────────────────────────────────────────

const _origin = new Vector3();
const _dir = new Vector3();
const _fwd = new Vector3();
const _p = new Vector3();

function isOrtho(camera: Camera): camera is OrthographicCamera {
    return (camera as OrthographicCamera).isOrthographicCamera === true;
}

function isPersp(camera: Camera): camera is PerspectiveCamera {
    return (camera as PerspectiveCamera).isPerspectiveCamera === true;
}

/**
 * World meters per CSS px at the origin, when the camera sees the top of the
 * ground there at a non-grazing angle inside its depth range; else `null`.
 */
function originWorldPerPx(camera: Camera, height: number): number | null {
    camera.getWorldDirection(_fwd);
    if (isOrtho(camera)) {
        _dir.copy(_fwd);
        _origin.set(0, 0, 0).applyMatrix4(camera.matrixWorldInverse);
        const depth = -_origin.z;
        if (depth < camera.near || depth > camera.far) return null;
    } else if (isPersp(camera)) {
        _origin.setFromMatrixPosition(camera.matrixWorld);
        _dir.copy(_origin).negate();
        const dist = _dir.length();
        if (!(dist > 0)) return null;
        _dir.divideScalar(dist);
        const depth = dist * _dir.dot(_fwd);
        if (depth <= camera.near || depth > camera.far) return null;
    } else {
        return null;
    }
    // Only the top of the ground, and not edge-on (the grid has faded there).
    if (!(_dir.z < -GROUND_SCALE_BAR_GRAZING_COS)) return null;
    let worldPerPx: number;
    if (isOrtho(camera)) {
        const zoom = camera.zoom || 1;
        worldPerPx = Math.abs(camera.top - camera.bottom) / zoom / Math.max(1, height);
    } else {
        const persp = camera as PerspectiveCamera;
        const depth = -_p.set(0, 0, 0).applyMatrix4(persp.matrixWorldInverse).z;
        const halfFov = (persp.fov * Math.PI) / 360;
        worldPerPx = (2 * depth * Math.tan(halfFov)) / (persp.zoom || 1) / Math.max(1, height);
    }
    return worldPerPx > 0 && Number.isFinite(worldPerPx) ? worldPerPx : null;
}

/** World point on the ground → CSS px (y down). `null` when behind the camera / outside the depth range. */
function toScreen(camera: Camera, x: number, y: number, width: number, height: number): { x: number; y: number } | null {
    _p.set(x, y, 0).project(camera);
    if (!Number.isFinite(_p.x) || !Number.isFinite(_p.y) || _p.z < -1 || _p.z > 1) return null;
    return { x: ((_p.x + 1) / 2) * width, y: ((1 - _p.y) / 2) * height };
}

/**
 * Screen px per world meter along a ground axis at (x, y): the symmetric
 * difference of two projections `eps` apart.
 */
function screenPerWorld(
    camera: Camera, x: number, y: number, axis: GroundAxis, eps: number, width: number, height: number,
): { x: number; y: number } | null {
    const dx = axis === 'x' ? eps : 0;
    const dy = axis === 'y' ? eps : 0;
    const a = toScreen(camera, x - dx, y - dy, width, height);
    const b = toScreen(camera, x + dx, y + dy, width, height);
    if (!a || !b) return null;
    return { x: (b.x - a.x) / (2 * eps), y: (b.y - a.y) / (2 * eps) };
}

// ── Rung choice ─────────────────────────────────────────────────────────────

/** @internal */
export interface GroundScaleBarRung {
    /** The drawn rung whose cells measure the bar, meters. */
    rung: number;
    /** Whether it divides the bar length (the bar is a whole number of its cells). */
    endsOnGrid: boolean;
}

function divides(length: number, rung: number): boolean {
    const q = length / rung;
    return q >= 1 - PARAM_RESOLUTION && Math.abs(q - Math.round(q)) <= SCALE_BAR_WHOLE_REL * q;
}

/**
 * The ladder rung whose cells measure a bar of `worldLength`, given the
 * scale the grid's level selection sees at the origin.
 *
 * Among the rungs the grid draws there (alpha ≥
 * {@link GROUND_SCALE_BAR_MIN_RUNG_ALPHA}) that divide the length: the most
 * opaque, ties to the coarser (its lines are the more emphatic). If none
 * divides it — the length is not a whole number of any drawn rung — the
 * **fallback** is the drawn rung nearest, in log space, to the coarsest
 * ladder rung that does divide it (or to the length itself when no rung
 * does), with `endsOnGrid: false`. `null` when the grid draws nothing.
 * @internal
 */
export function groundScaleBarRung(
    worldLength: number,
    gridPxPerWorld: number,
    units: UnitSystem,
): GroundScaleBarRung | null {
    if (!(worldLength > 0) || !(gridPxPerWorld > 0)) return null;
    const drawn = groundGridWeights(gridPxPerWorld, units).filter((w) => w.alpha >= GROUND_SCALE_BAR_MIN_RUNG_ALPHA);
    if (drawn.length === 0) return null;

    let best: { rung: number; alpha: number } | null = null;
    for (const w of drawn) {
        if (!divides(worldLength, w.rung)) continue;
        if (!best || w.alpha > best.alpha || (w.alpha === best.alpha && w.rung > best.rung)) {
            best = { rung: w.rung, alpha: w.alpha };
        }
    }
    if (best) return { rung: best.rung, endsOnGrid: true };

    let ideal = worldLength;
    for (const r of groundLadder(units)) if (divides(worldLength, r)) ideal = r;
    let fallback = drawn[0].rung;
    for (const w of drawn) {
        if (Math.abs(Math.log(w.rung / ideal)) < Math.abs(Math.log(fallback / ideal))) fallback = w.rung;
    }
    return { rung: fallback, endsOnGrid: false };
}

// ── The layout ──────────────────────────────────────────────────────────────

/**
 * Whether the bar can be drawn: the camera sees the top of the ground at the
 * origin (the layout's own step-1 test). `false` exactly when
 * {@link groundScaleBarLayout} would return `null` for want of ground. The
 * component uses it to hide a held bar mid-gesture without re-laying it out.
 *
 * The camera's world matrix and projection must be current.
 * @internal
 */
export function groundScaleBarSeesGround(camera: Camera, width: number, height: number): boolean {
    return width > 0 && height > 0 && originWorldPerPx(camera, height) !== null
        && toScreen(camera, 0, 0, width, height) !== null;
}

/**
 * Lay the ground scale bar out for a camera: beside the origin in the +X−Y
 * quadrant, along +X, a whole number of grid cells long.
 *
 * The camera's world matrix and projection must be current (call
 * `camera.updateMatrixWorld()` first when driving it by hand).
 *
 * @param width    viewport width, CSS px.
 * @param height   viewport height, CSS px.
 * @returns the layout, or `null` when the origin's ground is not in view.
 * @internal
 */
export function groundScaleBarLayout(
    camera: Camera,
    width: number,
    height: number,
    units: UnitSystem,
): GroundScaleBarLayout | null {
    // 1–2. The origin, seen from above, and the scale there.
    const origin = originScale(camera, width, height);
    if (!origin) return null;
    const { lenX, lenY, at } = origin;
    // The bar's ticks and ends are lines of constant x, and `GroundGrid`
    // levels that family by its spacing along X — the same span.
    const pxPerWorld = lenX;
    const gridPxPerWorld = lenX;

    // 3. Length, segments, lettering.
    const reading = scaleBarReadingFor(pxPerWorld, units);
    if (!reading) return null;

    // 4. Snap rung.
    const snap = groundScaleBarRung(reading.worldLength, gridPxPerWorld, units);
    if (!snap) return null;
    const { rung, endsOnGrid } = snap;

    // 5. Anchor: a fixed screen offset from both axes.
    const { x: ax, y: ay } = anchorFor(lenX, lenY);

    // Two majors: 0, half, total. The ends keep the picker's own lettering.
    const ticks: ScaleBarTick[] = [
        { fraction: 0, label: reading.ticks[0].label },
        { fraction: 0.5, label: scaleBarLetter(reading.worldLength / 2, reading, units) },
        { fraction: 1, label: reading.ticks[reading.ticks.length - 1].label },
    ];
    const labels = ticks.map((t) => t.label).join('|');
    const key = `${units}|${reading.worldLength}|${labels}|${reading.unitTag}|${ax}|${ay}`;
    return {
        units,
        anchor: { x: ax, y: ay },
        axis: 'x',
        sign: 1,
        worldLength: reading.worldLength,
        segments: GROUND_SCALE_BAR_MAJORS,
        ticks,
        unitTag: reading.unitTag,
        pxPerWorld,
        pxPerWorldAcross: lenY,
        gridPxPerWorld,
        rung,
        endsOnGrid,
        sample: at,
        key,
    };
}

/** The origin's screen position and the ground's scale there, or `null` (steps 1–2). */
function originScale(
    camera: Camera,
    width: number,
    height: number,
): { lenX: number; lenY: number; at: { x: number; y: number } } | null {
    if (!(width > 0) || !(height > 0)) return null;
    const eps = originWorldPerPx(camera, height);
    if (eps === null) return null;
    const at = toScreen(camera, 0, 0, width, height);
    if (!at) return null;
    const vX = screenPerWorld(camera, 0, 0, 'x', eps, width, height);
    const vY = screenPerWorld(camera, 0, 0, 'y', eps, width, height);
    if (!vX || !vY) return null;
    const lenX = Math.hypot(vX.x, vX.y);
    const lenY = Math.hypot(vY.x, vY.y);
    const det = vX.x * vY.y - vY.x * vX.y;
    if (!(Math.abs(det) > PARAM_RESOLUTION * lenX * lenY)) return null;
    return { lenX, lenY, at };
}

/**
 * {@link GROUND_SCALE_BAR_OFFSET_PX} out along +X and −Y at the given scales,
 * to six significant figures so floating-point noise never changes it.
 */
function anchorFor(lenX: number, lenY: number): { x: number; y: number } {
    return {
        x: Number((GROUND_SCALE_BAR_OFFSET_PX / lenX).toPrecision(6)),
        y: -Number((GROUND_SCALE_BAR_OFFSET_PX / lenY).toPrecision(6)),
    };
}

/**
 * The ground point at `fraction` ∈ [0, 1] along a laid-out bar.
 * @internal
 */
export function groundScaleBarPoint(layout: GroundScaleBarLayout, fraction: number): { x: number; y: number } {
    const d = layout.sign * layout.worldLength * fraction;
    return layout.axis === 'x'
        ? { x: layout.anchor.x + d, y: layout.anchor.y }
        : { x: layout.anchor.x, y: layout.anchor.y + d };
}
