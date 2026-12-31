/*
 * groundScaleBar: the three.js parts of Modeler's ground scale bar, ported
 * verbatim from Modeler src/components/GroundScaleBar.tsx (everything but
 * its React component, which stays in Modeler and imports these; its
 * helpers are exported here so it can) and groundScaleBarMaterials.ts.
 * Modeler's viewport is the reference for 3D View (John, 2026-12-14). Not
 * re-exported from the index.
 */
/**
 * GroundScaleBar — the ground ruler (plan 084 Phase 3; display style
 * contract v0.1.4 §4.5, "Modeler — the ground ruler"), restored for the
 * axes-frame trial (owner, 2026-09-29): it now lies beside the origin in the
 * +X−Y quadrant (moved from +X+Y 2026-12-31), part of the world axes, instead of at a lower-left screen
 * sample. Contract v0.1.6 made the scale bar a screen HUD
 * (`ViewportScaleBar`, now deleted); the contract needs an amendment to
 * match.
 *
 * A graphic scale bar lying on the ground plane, taking the camera's
 * distortion like the grid under it. Where it lies, which way it runs and
 * what it reads come from the pure `GroundScaleBarLayout`; this component
 * only draws that layout.
 *
 * - **Geometry.** A flat strip in z = 0 of alternating ink / paper segments,
 *   framed and ticked in 1 px ink lines. Built once per segment count in a
 *   unit frame (x ∈ [0, 1] along the bar) and placed by the group's
 *   position / rotation / scale, so a new anchor or length is a transform
 *   write, never a geometry rebuild. Polygon-offset forward of the grid (the
 *   grid is offset back), depth-tested so model geometry occludes it.
 * - **Color** (§4.5.2). The theme's ink and paper primitives
 *   (`themeInkAndPaper`), re-read on a theme flip — so the bar self-inverts
 *   whatever style is active. Never wobbled, never pen-weighted, unchanged
 *   under the CAD hairline law: it reads no edge treatment at all.
 * - **Labels** (§4.5.3). The numerals lie on the ground too, on the side of
 *   the bar away from the X axis, reading along +X: the House face rasterized to a canvas
 *   texture per tick on a flat quad in the bar's unit frame, tinted with the
 *   theme ink. Sized when the bar is laid out so their larger on-screen
 *   dimension is about {@link GROUND_SCALE_BAR_LABEL_PX} px, and never
 *   stretched: they foreshorten exactly like the ground they lie on (owner
 *   live-test 2026-09-29 — stretched numerals read as floating). Redrawn only
 *   when the layout key changes (and once when the House face loads).
 * - **Not pickable, not an inference target, not in exports or replays.**
 *   Every mesh's `raycast` is a no-op, and the objects live on their own
 *   three.js layer ({@link GROUND_SCALE_BAR_LAYER}) — the active viewport
 *   camera enables it, while raycasters (layer 0) and any other camera
 *   (the visual encoder's `RetrospectiveRenderer` replays with a fresh
 *   camera) do not see it. Exports build from the scene graph, so the bar
 *   never reaches them. The live `VisualCropExtractor` reads the composited
 *   framebuffer and cannot exclude any drawn pixel — the grid, axes and every
 *   overlay are in those crops too.
 * - **Leaf-isolated.** Subscribes to `grid.show`, the scale-bar flag and the
 *   unit system only. The layout runs in `useFrame` into refs; no React state
 *   changes per frame, on cursor moves, or on orbit.
 * - **Holds still while the camera moves** (owner live-tests 2026-09-16 and
 *   2026-09-29: the bar hopped, then swam). Each frame `cameraSettleStep`
 *   compares the camera's world and projection matrices and the viewport size
 *   with the previous frame. While anything changes, nothing about the bar
 *   changes — not its reading, not its place — so it rides the ground exactly
 *   like model geometry. Once the camera has been unchanged for
 *   {@link GROUND_SCALE_BAR_SETTLE_MS}, the layout is recomputed once, and if
 *   anything changed (place or reading) the new bar cross-fades in over the
 *   old one ({@link GROUND_SCALE_BAR_FADE_MS}). With no layout yet it lays out
 *   at once. A held bar hides when the camera stops seeing the origin's
 *   ground (the layout's own test).
 */
import {
    BufferGeometry,
    CanvasTexture,
    Float32BufferAttribute,
    Group,
    LineBasicMaterial,
    LineSegments,
    Mesh,
    MeshBasicMaterial,
    PlaneGeometry,
    type Intersection,
    type Material,
    type Object3D,
    type Raycaster,
} from 'three';
import { type GroundScaleBarLayout } from './groundScaleBarLayout';
import { groundScaleBarFillMaterial, groundScaleBarLineMaterial } from './groundScaleBarMaterials';


// ── Tunables ────────────────────────────────────────────────────────────────

/**
 * Strip width (both checker rows) as a fraction of the bar length —
 * world-proportional, so it takes the same distortion as the bar (≈ 10 px on
 * a 160 px bar, two 5 px rows).
 * @internal
 */
export const GROUND_SCALE_BAR_WIDTH_RATIO = 0.06;

/** How far each major tick rises past the strip toward its numeral, as a fraction of the bar length. @internal */
export const GROUND_SCALE_BAR_TICK_OVERHANG_RATIO = 0.025;

/**
 * Numeral height on screen when the bar is laid out, CSS px (the digits'
 * height). `ScaleBarPick`'s thinning assumes a 6 px advance per character at
 * this size.
 * @internal
 */
export const GROUND_SCALE_BAR_LABEL_PX = 10;

/** Clear space between the tick ends and the numerals, CSS px at lay-out. @internal */
export const GROUND_SCALE_BAR_LABEL_GAP_PX = 3;

/** Numeral canvas, texels: wide enough for the longest lettering (`1000 mi`). */
const LABEL_CANVAS_W = 512;
const LABEL_CANVAS_H = 64;
/** Font size in texels; the digits are about {@link DIGIT_HEIGHT_EM} of it. */
const LABEL_FONT_TEXELS = 48;
const DIGIT_HEIGHT_EM = 0.72;

/**
 * The three.js layer the bar's objects live on (alone). The viewport camera
 * enables it each frame; raycasters and replay cameras never do.
 * @internal
 */
export const GROUND_SCALE_BAR_LAYER = 31;

/**
 * How long the camera must be unchanged, ms of frame time, before the bar
 * re-lays itself out after a gesture. Until then it holds its layout and
 * rides the ground. Owner live-test value.
 * @internal
 */
export const GROUND_SCALE_BAR_SETTLE_MS = 150;

/**
 * Cross-fade length, ms of frame time, when a settle changes the bar (its
 * place or its reading): the old bar fades out as the new one fades in,
 * instead of a one-frame swap.
 * Owner live-test value.
 * @internal
 */
export const GROUND_SCALE_BAR_FADE_MS = 200;

/** Upper bound on ticks (contract segment counts are 3, 4 or 5). */
const MAX_TICKS = 6;

// ── Pure pieces (exported for tests) ────────────────────────────────────────

/**
 * The bar's raycast: never hits.
 * @internal
 */
export function groundScaleBarRaycast(_raycaster: Raycaster, _intersects: Intersection[]): void {
    /* not pickable */
}

/** @internal */
export interface GroundScaleBarGeometries {
    ink: BufferGeometry;
    paper: BufferGeometry;
    lines: BufferGeometry;
}

export function quad(out: number[], x0: number, x1: number, y0: number, y1: number) {
    out.push(x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y0, 0, x1, y1, 0, x0, y1, 0);
}

/**
 * The bar's cell boundaries, 0 → 1, for `segments` major divisions: the
 * first major is subdivided into a quarter, a quarter and a half (like an
 * architect's graphic scale, 0 · 2.5 · 5 · 10 · 20), the rest are whole.
 * @internal
 */
export function groundScaleBarCells(segments: number): number[] {
    const major = 1 / segments;
    const cells = [0, major / 4, major / 2];
    for (let i = 1; i <= segments; i++) cells.push(i === segments ? 1 : i * major);
    return cells;
}

/**
 * Fill the bar's geometries for `segments` major divisions in the unit frame:
 * x ∈ [0, 1] along the bar, y across it, z = 0. Two checker rows over the
 * {@link groundScaleBarCells}: the top row (+Y, toward the numerals) starts
 * paper, the bottom row starts ink, and both alternate cell by cell. Lines:
 * the strip's two long edges, and a tick at each major division rising from
 * the bottom edge past the top toward its numeral.
 * @internal
 */
export function buildGroundScaleBarGeometry(segments: number, g: GroundScaleBarGeometries): void {
    const h = GROUND_SCALE_BAR_WIDTH_RATIO / 2;
    const o = h + GROUND_SCALE_BAR_TICK_OVERHANG_RATIO;
    const ink: number[] = [];
    const paper: number[] = [];
    const cells = groundScaleBarCells(segments);
    for (let i = 0; i < cells.length - 1; i++) {
        const [x0, x1] = [cells[i], cells[i + 1]];
        quad(i % 2 === 0 ? paper : ink, x0, x1, 0, h); // top row
        quad(i % 2 === 0 ? ink : paper, x0, x1, -h, 0); // bottom row
    }
    const lines: number[] = [0, -h, 0, 1, -h, 0, 0, h, 0, 1, h, 0];
    for (let i = 0; i <= segments; i++) lines.push(i / segments, -h, 0, i / segments, o, 0);
    g.ink.setAttribute('position', new Float32BufferAttribute(ink, 3));
    g.paper.setAttribute('position', new Float32BufferAttribute(paper, 3));
    g.lines.setAttribute('position', new Float32BufferAttribute(lines, 3));
    for (const geo of [g.ink, g.paper, g.lines]) geo.computeBoundingSphere();
}

/**
 * The text of each tick label: its lettering, with the unit tag once after
 * the last label (contract §4.5.3). Thinned ticks are ''.
 * @internal
 */
export function groundScaleBarLabelTexts(layout: GroundScaleBarLayout): string[] {
    const n = layout.ticks.length - 1;
    return layout.ticks.map((t, i) =>
        t.label && i === n && layout.unitTag ? `${t.label} ${layout.unitTag}` : t.label);
}

/**
 * The canvas font for the numerals: the resolved `--font-sans` stack (the
 * House face), or the House face by name when it cannot be read.
 * @internal
 */
export function groundScaleBarLabelFont(
    root: Element | null = typeof document === 'undefined' ? null : document.documentElement,
): string {
    const stack = root ? getComputedStyle(root).getPropertyValue('--font-sans').trim() : '';
    return `400 ${LABEL_FONT_TEXELS}px ${stack || "'Commonplace Gothic'"}`;
}

/** Draw `text` white on transparent, centered both ways (tabular numerals). */
export function drawLabel(canvas: HTMLCanvasElement, text: string, font: string): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!text) return;
    ctx.font = font;
    (ctx as CanvasRenderingContext2D & { fontVariantNumeric?: string }).fontVariantNumeric = 'tabular-nums';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText(text);
    const ascent = m.actualBoundingBoxAscent || LABEL_FONT_TEXELS * DIGIT_HEIGHT_EM;
    const descent = m.actualBoundingBoxDescent || 0;
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + (ascent - descent) / 2);
}

/**
 * Which numerals to draw, given each one's measured on-screen width along
 * the bar and the major-tick spacing, CSS px. The contract picker thins for
 * its own 6 px-per-character estimate at 10 px; the ground numerals are the
 * House face at their own size, so they are thinned again against what they
 * actually measure, with the picker's ladder: every one, every other one
 * (with the last), the ends and the middle, the ends. An empty text stays
 * empty.
 * @internal
 */
export function groundScaleBarFittingLabels(
    texts: readonly string[],
    widthsPx: readonly number[],
    spacingPx: number,
): string[] {
    const n = texts.length - 1;
    const present = texts.map((t, i) => (t ? i : -1)).filter((i) => i >= 0);
    const fits = (keep: number[]) => keep.every((i, k) =>
        k === 0 || (i - keep[k - 1]) * spacingPx >= (widthsPx[i] + widthsPx[keep[k - 1]]) / 2 + GROUND_SCALE_BAR_LABEL_GAP_PX * 2);
    const alternate = present.filter((i) => (i % 2 === 0 && i !== n - 1) || i === n);
    const middle = n % 2 === 0 ? [0, n / 2, n] : [0, n];
    const keep = [present, alternate, middle.filter((i) => present.includes(i)), [0, n].filter((i) => present.includes(i))]
        .find(fits) ?? [0, n];
    const kept = new Set(keep);
    return texts.map((t, i) => (kept.has(i) ? t : ''));
}

/**
 * Where each numeral quad goes in the bar's unit frame (x along the bar in
 * [0, 1], y across it, both in bar lengths): centered on its tick, above the
 * tick ends on the +Y side. One world size in both directions — true ground
 * lettering, foreshortened like the ground — chosen so the digits' larger
 * on-screen dimension (along X or across it) is
 * {@link GROUND_SCALE_BAR_LABEL_PX} px at lay-out.
 * @internal
 */
export function groundScaleBarLabelPlacement(layout: GroundScaleBarLayout): {
    width: number;
    height: number;
    y: number;
} {
    const L = layout.worldLength;
    // One scale for both directions: the ground's larger on-screen scale.
    const pxPerWorld = Math.max(layout.pxPerWorld, layout.pxPerWorldAcross);
    // Screen px per texel at lay-out, from the digit height.
    const pxPerTexel = GROUND_SCALE_BAR_LABEL_PX / (LABEL_FONT_TEXELS * DIGIT_HEIGHT_EM);
    const width = (LABEL_CANVAS_W * pxPerTexel) / pxPerWorld / L;
    const height = (LABEL_CANVAS_H * pxPerTexel) / pxPerWorld / L;
    const tickEnd = GROUND_SCALE_BAR_WIDTH_RATIO / 2 + GROUND_SCALE_BAR_TICK_OVERHANG_RATIO;
    const gap = GROUND_SCALE_BAR_LABEL_GAP_PX / pxPerWorld / L;
    const digits = GROUND_SCALE_BAR_LABEL_PX / pxPerWorld / L;
    return { width, height, y: tickEnd + gap + digits / 2 };
}

// ── Component ───────────────────────────────────────────────────────────────

/**
 * One drawable bar: strip, frame and ticks, and its numerals, under a group
 * placed in the bar's unit frame. The ruler keeps two, so a new reading can
 * fade in while the old one fades out.
 */
export interface BarSlot {
    group: Group;
    geometries: GroundScaleBarGeometries;
    materials: { ink: MeshBasicMaterial; paper: MeshBasicMaterial; lines: LineBasicMaterial };
    labels: Mesh[];
    /** The layout this slot draws, or `null` when empty. */
    layout: GroundScaleBarLayout | null;
    segments: number;
}

export function createSlot(labelGeometry: PlaneGeometry): BarSlot {
    const geometries: GroundScaleBarGeometries = {
        ink: new BufferGeometry(),
        paper: new BufferGeometry(),
        lines: new BufferGeometry(),
    };
    // Shared with the startup prewarm (`groundScaleBarMaterials.ts`), so these
    // programs are already linked when the lazily loaded bar first draws.
    const materials = {
        ink: groundScaleBarFillMaterial(),
        paper: groundScaleBarFillMaterial(),
        lines: groundScaleBarLineMaterial(),
    };
    const ink = new Mesh(geometries.ink, materials.ink);
    const paper = new Mesh(geometries.paper, materials.paper);
    const lines = new LineSegments(geometries.lines, materials.lines);
    ink.userData.groundScaleBarPart = 'ink';
    paper.userData.groundScaleBarPart = 'paper';
    lines.userData.groundScaleBarPart = 'lines';
    const labels = Array.from({ length: MAX_TICKS }, () => {
        const canvas = document.createElement('canvas');
        canvas.width = LABEL_CANVAS_W;
        canvas.height = LABEL_CANVAS_H;
        const material = groundScaleBarFillMaterial(new CanvasTexture(canvas));
        const mesh = new Mesh(labelGeometry, material);
        mesh.userData.groundScaleBarPart = 'label';
        mesh.userData.text = '';
        mesh.visible = false;
        return mesh;
    });
    const group = new Group();
    group.userData.groundScaleBarSlot = true;
    group.visible = false;
    for (const o of [paper, ink, lines, ...labels] as Object3D[]) {
        o.raycast = groundScaleBarRaycast;
        o.layers.set(GROUND_SCALE_BAR_LAYER);
        o.frustumCulled = false;
        o.renderOrder = 1;
        group.add(o);
    }
    return { group, geometries, materials, labels, layout: null, segments: 0 };
}

export function disposeSlot(slot: BarSlot): void {
    for (const g of Object.values(slot.geometries)) g.dispose();
    for (const m of Object.values(slot.materials) as Material[]) m.dispose();
    for (const mesh of slot.labels) {
        const material = mesh.material as MeshBasicMaterial;
        material.map?.dispose();
        material.dispose();
    }
}

/** Every material of a slot, for opacity and theme writes. */
export function slotMaterials(slot: BarSlot): (MeshBasicMaterial | LineBasicMaterial)[] {
    return [
        slot.materials.ink,
        slot.materials.paper,
        slot.materials.lines,
        ...slot.labels.map((m) => m.material as MeshBasicMaterial),
    ];
}

export function setSlotOpacity(slot: BarSlot, opacity: number): void {
    for (const m of slotMaterials(slot)) m.opacity = opacity;
    slot.group.visible = opacity > 0 && slot.layout !== null;
}

/**
 * Thin the numerals against their measured House-face widths at lay-out
 * ({@link groundScaleBarFittingLabels}). Without a 2D canvas (tests) the
 * picker's thinning stands.
 */
export function fitLabels(texts: string[], layout: GroundScaleBarLayout, font: string): string[] {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return texts;
    ctx.font = font;
    // On-screen width along the bar: the numerals' world size is set by the
    // larger ground scale (see groundScaleBarLabelPlacement), seen along X.
    const pxPerTexel = (GROUND_SCALE_BAR_LABEL_PX / (LABEL_FONT_TEXELS * DIGIT_HEIGHT_EM))
        * (layout.pxPerWorld / Math.max(layout.pxPerWorld, layout.pxPerWorldAcross));
    const widths = texts.map((t) => (t ? ctx.measureText(t).width * pxPerTexel : 0));
    const spacingPx = (layout.worldLength * layout.pxPerWorld) / (layout.ticks.length - 1);
    return groundScaleBarFittingLabels(texts, widths, spacingPx);
}

/** Empty a slot and hide it. */
export function clearSlot(slot: BarSlot): void {
    slot.layout = null;
    setSlotOpacity(slot, 0);
}

/** Draw `layout` into `slot`: geometry, length, numerals. The anchor is set separately. */
export function applyLayout(slot: BarSlot, layout: GroundScaleBarLayout): void {
    slot.layout = layout;
    if (layout.segments !== slot.segments) {
        buildGroundScaleBarGeometry(layout.segments, slot.geometries);
        slot.segments = layout.segments;
        slot.group.userData.geometryBuilds = ((slot.group.userData.geometryBuilds as number) ?? 0) + 1;
    }
    const angle = layout.axis === 'x'
        ? (layout.sign > 0 ? 0 : Math.PI)
        : (layout.sign > 0 ? Math.PI / 2 : -Math.PI / 2);
    // The numerals and the ticks toward them go on the side away from the X
    // axis: in the −Y quadrant the bar's frame is mirrored across its length,
    // and each numeral mirrored back so it still reads.
    const away = layout.anchor.y < 0 ? -1 : 1;
    slot.group.position.set(layout.anchor.x, layout.anchor.y, 0);
    slot.group.rotation.set(0, 0, angle);
    slot.group.scale.set(layout.worldLength, layout.worldLength * away, 1);
    const place = groundScaleBarLabelPlacement(layout);
    const font = groundScaleBarLabelFont();
    const texts = fitLabels(groundScaleBarLabelTexts(layout), layout, font);
    slot.labels.forEach((mesh, i) => {
        const text = texts[i] ?? '';
        const tick = layout.ticks[i];
        mesh.visible = Boolean(text && tick);
        if (mesh.userData.text !== text) {
            mesh.userData.text = text;
            const map = (mesh.material as MeshBasicMaterial).map as CanvasTexture;
            drawLabel(map.image as HTMLCanvasElement, text, font);
            map.needsUpdate = true;
        }
        if (!tick) return;
        mesh.position.set(tick.fraction, place.y, 0);
        mesh.scale.set(place.width, place.height * away, 1);
    });
}
