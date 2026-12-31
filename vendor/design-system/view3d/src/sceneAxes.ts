/*
 * sceneAxes: the pure and three.js parts of Modeler's world axes, ported
 * verbatim from Modeler src/components/SceneAxes.tsx (everything but its
 * React components, which stay in Modeler and import these). Modeler's
 * viewport is the reference for 3D View (John, 2026-12-14). Not re-exported
 * from the index.
 */
/**
 * SceneAxes — the three world axes, each lettered "X", "Y", "Z" ON its
 * positive ray near the origin, in the House face (Commonplace Gothic,
 * §1 / §19) set like the orientation gizmo's labels (capitals, weight 700).
 * The positive ray is solid and interrupted where its letter sits; the
 * negative ray is dashed; a dot marks the origin.
 *
 * The letters lie in model space, not on screen-facing billboards: each lies
 * in a plane that CONTAINS its axis, turned about that axis each frame to face
 * the camera as far as it can (a billboard with one degree of freedom). So a
 * letter never leaves its axis, and stays readable at steep oblique views
 * where a letter fixed in a coordinate plane would go edge-on. A letter that
 * would read upside-down (its axis pointing down or left on screen) is
 * turned half a turn within its plane, so it stays upright. Looking
 * straight down an axis leaves its letter edge-on; it keeps its last turn.
 * Each is tinted with its axis's color.
 *
 * - Each letter is the House face rasterized once to a canvas texture (white
 *   on transparent, tinted by the material color) on a quad in its plane. A
 *   canvas cannot read `var(--font-sans)`, so the resolved stack is read from
 *   the root, as `AnnotationCanvas.labelFont` does, and the texture is redrawn
 *   once the face has loaded.
 * - Constant size on screen: the letters and the gap in each ray are sized in
 *   `useFrame` from world units per CSS pixel at the origin's depth, so they
 *   read the same at a desk and at a building. Sizes below are in pixels.
 * - Each positive ray is two segments, origin → gap and gap → far end, drawn
 *   from one unit buffer per axis and placed by position + scale along it.
 * - Each negative ray starts with a solid stub as long as three dashes and
 *   their two gaps, then a gap, then dashes to −`AXIS_LENGTH`. The stub shares
 *   the positive ray's unit buffer (negative scale); the dashed segment is
 *   shifted out past the stub. Dash and gap are set per frame in pixels, so
 *   the stub and dashing read the same at every
 *   zoom.
 * - The origin dot is a small disc in the gizmo's ink, turned to face the
 *   camera each frame, at the same constant screen size as the letters.
 * - Not pickable: every ray's, letter's and the dot's `raycast` is a no-op.
 * - The per-frame objects live in one ref (`AxisObjects`), filled by
 *   callback refs.
 * - Letters are transparent at renderOrder 1, so they sort after the ground
 *   grid they lie on; depth-tested, so the model still hides them.
 * - No React state per frame; transforms are written straight to objects.
 *
 * ## One figure, two frames (plan 099 P2, ADR-099 D3)
 *
 * The figure is {@link AxesFigure}, parameterized by a rigid frame: with no
 * frame it is the world axes ({@link SceneAxes}); with the active Context's
 * frame it is that Context's local axes (`ContextAxes`). Everything above is
 * computed in the figure's own frame: the camera's direction, position and
 * screen-up are carried into it each frame, and the pixel scale is read at
 * the frame's origin, not the world's. The ground scale bar is a separate
 * component and stays with the world origin.
 *
 * - `opacity` < 1 recedes the figure (the world axes while inside a
 *   Context, D3); `overlay` puts it on the over-the-model render order
 *   (`overlayRenderOrder.ts`) so faded geometry drawn in the transparent pass
 *   never paints over it. Both make the line materials transparent; the
 *   material is re-keyed when that flips, because `transparent` is part of
 *   three's program key (the opaque and transparent variants are prewarmed
 *   by `OverlayMaterialPrewarm`).
 */
import {
    Matrix4,
    Quaternion,
    Vector3,
    type Camera,
    type LineDashedMaterial,
    type LineSegments,
} from 'three';
import { AXIS_DASH_GAP_PX, AXIS_DASH_PX, worldUnitsPerPixelAt } from './axisDash';


/**
 * World-axis ray length. The axes are drawn as "infinite" reference rays;
 * 1000 is far past any authorable model and was the original inline value.
 */
export const AXIS_LENGTH = 1000;

/**
 * Object names of the negative (dashed) rays and the letters (tests, debugging).
 * @internal
 */
export const AXIS_NEGATIVE_NAME = 'scene-axis-negative';
/** @internal */
export const AXIS_LETTER_NAME = 'scene-axis-letter';

/**
 * Side of each letter's square quad, in CSS pixels. The Context axes'
 * re-seat drag (ADR-099 D8) grabs a letter within this square.
 * @internal
 */
export const AXIS_GLYPH_SIZE_PX = 32;
export const GLYPH_SIZE = AXIS_GLYPH_SIZE_PX;
/**
 * Distance from the origin to each letter's center, along its axis, in
 * pixels: where the Context axes' re-seat drag finds an axis tip.
 * @internal
 */
export const AXIS_GLYPH_ALONG_PX = 56;
export const GLYPH_ALONG = AXIS_GLYPH_ALONG_PX;
/** Clear space between the letter's ink and each end of the ray gap, in pixels. */
export const GAP_PAD = 10;
/** Texture resolution per letter, in texels. */
export const TEXTURE_PX = 128;
/** Font size in texels: the House face fills most of the quad. */
export const FONT_TEXELS = 112;

/**
 * Origin dot radius, in CSS pixels.
 * @internal
 */
export const AXIS_DOT_RADIUS_PX = 3.5;
export const DOT_RADIUS_PX = AXIS_DOT_RADIUS_PX;
/** Hoisted so the dot's `args` keep their identity across renders. */
export const DOT_ARGS: [number, number] = [DOT_RADIUS_PX, 24];

/** Negative-ray dash and gap, in CSS pixels: the shared axis dash (`AxisDash.ts`). */
export const DASH_PX = AXIS_DASH_PX;
export const DASH_GAP_PX = AXIS_DASH_GAP_PX;
/** Solid stub at the start of each negative ray: the length of the first three dashes. */
export const STUB_PX = 3 * DASH_PX + 2 * DASH_GAP_PX;

/** Hoisted so the geometry's `args` keep their identity across renders. */
export const PLANE_ARGS: [number, number] = [GLYPH_SIZE, GLYPH_SIZE];

/**
 * Unit-length ray buffers, X / Y / Z order to match `style.scene.axes.colors`.
 *
 * MODULE CONSTANTS on purpose. R3F's `commitUpdate` compares `args`
 * ELEMENT-WISE by identity and reconstructs the instance when any entry
 * changed, which routes the attribute through `swapInstances`: detach,
 * dispose, re-allocate, re-attach. Written inline as
 * `args={[new Float32Array([...]), 3]}` the array is a fresh object every
 * render, so every attribute was torn down and rebuilt on every
 * `ViewportScene` render (#1646). Hoisted, the identities are stable and the
 * diff finds nothing to do. Three never mutates these. Both segments of a
 * ray share its buffer; each segment's length comes from its scale.
 *
 * @internal
 */
export const AXIS_UNIT_POSITIONS: readonly Float32Array[] = [
    new Float32Array([0, 0, 0, 1, 0, 0]),
    new Float32Array([0, 0, 0, 0, 1, 0]),
    new Float32Array([0, 0, 0, 0, 0, 1]),
];

/**
 * Negative-ray buffers, X / Y / Z, and their shared line-distance attribute
 * (0 at the origin, `AXIS_LENGTH` at the far end) for the dashed material.
 * Module constants for the same reason as `AXIS_UNIT_POSITIONS`.
 *
 * @internal
 */
export const AXIS_NEGATIVE_POSITIONS: readonly Float32Array[] = [
    new Float32Array([0, 0, 0, -AXIS_LENGTH, 0, 0]),
    new Float32Array([0, 0, 0, 0, -AXIS_LENGTH, 0]),
    new Float32Array([0, 0, 0, 0, 0, -AXIS_LENGTH]),
];
export const AXIS_NEGATIVE_DISTANCES = new Float32Array([0, AXIS_LENGTH]);

/** The world axes as unit vectors, X / Y / Z. */
export const AXIS_DIRS: readonly Vector3[] = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];

/**
 * How a letter sits on its axis: `'along'` runs its width along the axis
 * (reads along it), `'up'` stands with the axis as its up.
 * @internal
 */
export type LetterMount = 'along' | 'up';

/**
 * Each letter's quad center (on its axis, in pixels), how it mounts on the
 * axis, and the plane normal it starts from before the first frame turns it:
 * "X" reads along +X, "Y" and "Z" stand with their axis as up. `inkAxis` is
 * the letter's own extent that runs along the ray (sizes the gap).
 */
export const LETTERS = [
    { char: 'X', position: [GLYPH_ALONG, 0, 0], mount: 'along', inkAxis: 'width', normal: [0, 0, 1] },
    { char: 'Y', position: [0, GLYPH_ALONG, 0], mount: 'up', inkAxis: 'height', normal: [0, 0, 1] },
    { char: 'Z', position: [0, 0, GLYPH_ALONG], mount: 'up', inkAxis: 'height', normal: [0, -1, 0] },
] as const;

export const _toCam = new Vector3();
export const _right = new Vector3();
export const _up = new Vector3();
export const _basis = new Matrix4();
export const _screenUp = new Vector3();

/**
 * Turns a letter about its axis to face `toCamera` as far as it can.
 * `normal` is updated in place to the component of `toCamera` perpendicular
 * to `axis` (normalized), unless that is degenerate (looking straight down
 * the axis), when it keeps its last value. Writes the letter's rotation into
 * `out`: local X = right, Y = up, Z = `normal`, right-handed, so the quad's
 * front faces the camera and the letter is never mirrored. When `screenUp`
 * is given, a letter whose up would point down the screen is turned half a
 * turn within its plane (right and up both negated), so it reads upright.
 * @internal
 */
export function turnLetterAboutAxis(
    axis: Vector3,
    mount: LetterMount,
    toCamera: Vector3,
    normal: Vector3,
    out: Matrix4,
    screenUp?: Vector3,
): Matrix4 {
    const along = toCamera.dot(axis);
    const nx = toCamera.x - along * axis.x;
    const ny = toCamera.y - along * axis.y;
    const nz = toCamera.z - along * axis.z;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-9 * Math.max(1, toCamera.length())) normal.set(nx / len, ny / len, nz / len);
    if (mount === 'along') {
        _right.copy(axis);
        _up.crossVectors(normal, axis);
    } else {
        _up.copy(axis);
        _right.crossVectors(axis, normal);
    }
    if (screenUp && _up.dot(screenUp) < 0) {
        _right.negate();
        _up.negate();
    }
    return out.makeBasis(_right, _up, normal);
}

/** Fallback half-length of a letter's ink along its ray, in pixels, before measurement. */
export const DEFAULT_INK_HALF = GLYPH_SIZE * 0.3;

/**
 * The canvas font for the letters: the resolved `--font-sans` stack at
 * weight 700 (the orientation gizmo's labels), or the House face by name
 * when it cannot be read.
 * @internal
 */
export function axisLabelFont(
    root: Element | null = typeof document === 'undefined' ? null : document.documentElement,
): string {
    const stack = root ? getComputedStyle(root).getPropertyValue('--font-sans').trim() : '';
    return `700 ${FONT_TEXELS}px ${stack || "'Commonplace Gothic'"}`;
}

/**
 * Draws `char` white on transparent, centered on its ink box, and returns the
 * ink box in texels (null when there is no 2D context, e.g. jsdom).
 */
export function drawLetter(
    canvas: HTMLCanvasElement,
    char: string,
    font: string,
): { width: number; height: number } | null {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = font;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText(char);
    const ascent = m.actualBoundingBoxAscent || FONT_TEXELS * 0.5;
    const descent = m.actualBoundingBoxDescent || 0;
    const left = m.actualBoundingBoxLeft || 0;
    const right = m.actualBoundingBoxRight || FONT_TEXELS * 0.5;
    // Center the ink box on the canvas both ways.
    ctx.fillText(char, canvas.width / 2 + (left - right) / 2, canvas.height / 2 + (ascent - descent) / 2);
    return { width: left + right, height: ascent + descent };
}

export const ORIGIN = { x: 0, y: 0, z: 0 } as const;

/**
 * World units per CSS pixel at the world origin, or `null` when the origin
 * is behind a perspective camera.
 * @internal
 */
export function worldUnitsPerPixelAtOrigin(
    camera: Camera,
    viewportHeightPx: number,
): number | null {
    return worldUnitsPerPixelAt(camera, viewportHeightPx, ORIGIN);
}

/**
 * The ray's two segments along axis `i`, in world units: origin → `nearEnd`
 * and `farStart` → `AXIS_LENGTH`. With no scale (origin behind the camera)
 * the ray is drawn whole. `farStart` past the end means no far segment.
 * @internal
 */
export function axisRaySegments(
    worldPerPx: number | null,
    inkHalfPx: number,
): { nearEnd: number; farStart: number } {
    if (worldPerPx === null) return { nearEnd: AXIS_LENGTH, farStart: AXIS_LENGTH };
    const half = inkHalfPx + GAP_PAD;
    return {
        nearEnd: Math.min(AXIS_LENGTH, Math.max(0, GLYPH_ALONG - half) * worldPerPx),
        farStart: Math.min(AXIS_LENGTH, (GLYPH_ALONG + half) * worldPerPx),
    };
}

/**
 * A rigid frame the axes figure is drawn in: its origin and orientation in
 * world space.
 * @internal
 */
export interface AxesFramePose {
    position: Vector3;
    quaternion: Quaternion;
}

/**
 * The objects `SceneAxes` updates each frame, X / Y / Z in each list.
 * @internal
 */
export interface AxisObjects {
    near: (LineSegments | null)[];
    far: (LineSegments | null)[];
    dash: (LineDashedMaterial | null)[];
    stub: (LineSegments | null)[];
    negative: (LineSegments | null)[];
}
