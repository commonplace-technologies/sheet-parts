/**
 * The world frame 3D View draws under a model, as Modeler draws it
 * (`SceneAxes`, `GroundScaleBar`): the three world axes, each lettered on its
 * positive ray near the origin, a dot at the origin, and a graphic scale bar
 * lying on the ground beside it.
 *
 * - **Axes.** Each positive ray is solid and interrupted where its letter
 *   sits; each negative ray is dashed. Lines are the hair pen in the axis
 *   colors (`--axis-x`, `--axis-y`, `--axis-z`; §9 keeps them).
 * - **Letters** lie in model space, each in a plane that contains its axis,
 *   turned about that axis to face the camera as far as it can, so a letter
 *   never leaves its axis and stays readable at steep oblique views. "X"
 *   reads along +X; "Y" and "Z" stand with their axis as up. A letter that
 *   would read upside down is turned half a turn in its plane. Looking
 *   straight down an axis, its letter keeps its last turn.
 * - **The dot** marks the origin in ink, facing the camera.
 * - **The scale bar** lies on the ground (z = 0) in the +X+Y quadrant, 40 px
 *   out from both axes, running along +X: an architect's graphic scale with
 *   two majors (0, half, total), the first subdivided, lettered by `render/`'s
 *   scale bar picker in meters. It is hidden when the origin is out of view
 *   or the ground is seen edge-on.
 *
 * Everything is a constant size on screen (CSS px, read at the origin's
 * depth), so it reads the same at a desk and at a building. Nothing here is
 * pickable. Uses three.js; imported by `stage.ts` only.
 */
import {
    CanvasTexture, CircleGeometry, DoubleSide, Group, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3,
    type Color, type Quaternion,
} from 'three';
import { LineMaterial, LineSegments2, LineSegmentsGeometry } from 'three-stdlib';
import { penMmToCssPx, TECHNICAL } from '../../render/src/displayStyles';
import { scaleBarLetter, scaleBarReading } from '../../render/src/scaleBar';
import { basis, distance, project, sub, dot, worldPerPixel, type OrbitCamera, type Vec3, type Viewport } from './orbitCamera';

/** Side of each letter's square, CSS px. */
export const AXIS_GLYPH_PX = 32;
/** From the origin to each letter's center along its axis, CSS px. */
export const AXIS_GLYPH_ALONG_PX = 56;
/** Half the gap each positive ray leaves for its letter, CSS px. */
export const AXIS_GAP_HALF_PX = 22;
/** The origin dot's radius, CSS px. */
export const AXIS_DOT_PX = 3.5;
/** Dash and gap of the negative rays, CSS px. */
export const AXIS_DASH_PX = 6;
export const AXIS_DASH_GAP_PX = 4;
/** Where the scale bar's zero end sits, CSS px out from each axis. */
export const SCALE_BAR_OFFSET_PX = 40;
/** The scale bar's depth across, and its numerals' height, CSS px. */
export const SCALE_BAR_DEPTH_PX = 8;
export const SCALE_BAR_TEXT_PX = 14;
/** Cells the bar's first half is divided into. */
export const SCALE_BAR_FIRST_CELLS = 4;
/** Below this cosine between the view and the ground's normal the ground is edge-on: no bar. */
export const SCALE_BAR_GRAZING_COS = 0.05;

const AXIS_LENGTH_RADII = 40;
const DIRS: readonly Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const LETTERS = ['X', 'Y', 'Z'] as const;
const MOUNT: readonly ('along' | 'up')[] = ['along', 'up', 'up'];

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scaleV = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const norm = (a: Vec3): Vec3 | null => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : null; };

/**
 * World units per CSS px at the origin's depth (the target's scale in a
 * parallel view; scaled by depth in perspective).
 */
export function worldPerPixelAtOrigin(cam: OrbitCamera, viewportHeight: number): number {
    const wpp = worldPerPixel(cam, viewportHeight);
    if (cam.projection === 'parallel') return wpp;
    const d = distance(cam);
    const depth = dot(sub([0, 0, 0], cam.eye), basis(cam).forward);
    return depth > 0 && d > 0 ? (wpp * depth) / d : 0;
}

/**
 * How a letter quad sits: right, up and normal (right × up = normal), turned
 * about `axis` to face `toCamera`, upright on screen. `last` is kept when the
 * camera looks straight down the axis.
 */
export function letterBasis(
    axis: Vec3, mount: 'along' | 'up', toCamera: Vec3, screenRight: Vec3, screenUp: Vec3, last: Vec3,
): { right: Vec3; up: Vec3; normal: Vec3 } {
    const n = norm(sub(toCamera, scaleV(axis, dot(toCamera, axis)))) ?? last;
    let right: Vec3;
    let up: Vec3;
    if (mount === 'along') { right = axis; up = cross(n, axis); } else { up = axis; right = cross(axis, n); }
    const flip = mount === 'along' ? dot(right, screenRight) < 0 : dot(up, screenUp) < 0;
    if (flip) { right = scaleV(right, -1); up = scaleV(up, -1); }
    return { right, up, normal: n };
}

/** The scale bar for this camera, or null where it cannot lie (origin out of view, ground edge-on). */
export interface GroundBarLayout {
    /** The zero end, on z = 0. */
    readonly anchor: readonly [number, number];
    /** Total length, world units. */
    readonly length: number;
    /** Depth across the bar, and numeral height, in world units. */
    readonly depth: number;
    readonly textHeight: number;
    /** Labels at 0, half and the end; the last carries the unit. */
    readonly labels: readonly { readonly at: number; readonly text: string }[];
    /** Equal keys draw the same bar. */
    readonly key: string;
}

/** How long the camera must rest before the scale bar lays out again, ms (Modeler's GROUND_SCALE_BAR_SETTLE_MS). */
export const SCALE_BAR_SETTLE_MS = 150;

/** The metric unit a model's scale bar is lettered in, by how long a world unit is. */
export function scaleBarUnitFor(metersPerUnit: number): 'mm' | 'cm' | 'm' {
    return metersPerUnit < 0.005 ? 'mm' : metersPerUnit < 0.5 ? 'cm' : 'm';
}

/**
 * The bar for `cam`. `metersPerUnit` is how long a world unit is (1: the
 * model is in meters; 0.001: millimeters); the bar is lettered in the
 * model's unit until a length is better read in another.
 */
export function groundBarLayout(cam: OrbitCamera, viewport: Viewport, metersPerUnit = 1, units: 'metric' | 'imperial' = 'metric'): GroundBarLayout | null {
    const { forward } = basis(cam);
    const toGround = cam.projection === 'parallel' ? -forward[2] : norm(sub(cam.eye, [0, 0, 0]))?.[2] ?? 0;
    if (toGround < SCALE_BAR_GRAZING_COS) return null;
    const o = project(cam, [0, 0, 0], viewport);
    if (o.depth <= 0 || o.x < 0 || o.y < 0 || o.x > viewport.width || o.y > viewport.height) return null;
    const wpp = worldPerPixelAtOrigin(cam, viewport.height);
    if (!(wpp > 0)) return null;
    const eps = wpp;
    const px = project(cam, [eps, 0, 0], viewport);
    const py = project(cam, [0, eps, 0], viewport);
    const pxPerX = Math.hypot(px.x - o.x, px.y - o.y) / eps;
    const pxPerY = Math.hypot(py.x - o.x, py.y - o.y) / eps;
    if (!(pxPerX > 0) || !(pxPerY > 0)) return null;
    const anchor: [number, number] = [SCALE_BAR_OFFSET_PX / pxPerX, SCALE_BAR_OFFSET_PX / pxPerY];
    // The picker sizes the bar at the origin's scale; in perspective the bar's far end can grow past the
    // view's edge (a small frame, the bar running toward the eye). Pick shorter bars until its end, with
    // room for its unit, is in view.
    const mpu = metersPerUnit > 0 ? metersPerUnit : 1;
    const docUnit = scaleBarUnitFor(mpu);
    let reading = scaleBarReading(pxPerX / mpu, units, docUnit);
    for (let k = 1; reading && k <= 8; k *= 2) {
        const end = project(cam, [anchor[0] + reading.worldLength / mpu, anchor[1], 0], viewport);
        const room = 3 * SCALE_BAR_TEXT_PX;
        if (end.depth > 0 && end.x > room && end.x < viewport.width - room && end.y > room && end.y < viewport.height - room) break;
        reading = scaleBarReading((pxPerX * 2 * k) / mpu, units, docUnit);
    }
    if (!reading) return null;
    const meters = reading.worldLength;
    const L = meters / mpu;
    const unit = reading.unitTag || docUnit;
    const labels = [
        { at: 0, text: '0' },
        { at: L / 2, text: scaleBarLetter(meters / 2, reading, units) },
        { at: L, text: `${scaleBarLetter(meters, reading, units)} ${unit}` },
    ];
    return {
        anchor,
        length: L,
        depth: SCALE_BAR_DEPTH_PX / pxPerY,
        textHeight: SCALE_BAR_TEXT_PX / pxPerY,
        labels,
        key: `${L}|${labels.map((l) => l.text).join(',')}|${anchor[0].toPrecision(3)}|${anchor[1].toPrecision(3)}`,
    };
}

/** A canvas texture of `text` in the House face, bold, white on clear (tinted by its material). */
function textTexture(text: string, font: string): { texture: CanvasTexture; aspect: number } {
    const canvas = document.createElement('canvas');
    const px = 96;
    const ctx = canvas.getContext('2d');
    const f = `700 ${px}px ${font}`;
    let width = px * 0.7 * Math.max(text.length, 1);
    if (ctx) { ctx.font = f; width = Math.max(ctx.measureText(text).width, 1); }
    canvas.width = Math.ceil(width + px * 0.2);
    canvas.height = Math.ceil(px * 1.2);
    if (ctx) {
        ctx.font = f;
        ctx.fillStyle = 'white';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, canvas.width / 2, canvas.height / 2 + px * 0.04);
    }
    const texture = new CanvasTexture(canvas);
    texture.anisotropy = 4;
    return { texture, aspect: canvas.width / canvas.height };
}

function houseFont(): string {
    if (typeof getComputedStyle === 'undefined') return 'monospace';
    return getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim() || 'monospace';
}

/** Pieces a ray draws in along each axis. */
const RAY_PIECES = 48;

/**
 * The ray along `dir` from `from` to `to` (world units), in pieces that grow
 * geometrically. A fat line that passes behind the eye is clipped piece by
 * piece, so the part in front stays drawn (one long segment crossing the
 * near plane can drop whole), and the pieces stay short where the ray is
 * near.
 */
export function rayPieces(dir: Vec3, from: number, to: number): number[] {
    const out: number[] = [];
    if (!(to > from)) return out;
    const start = Math.max(from, to * 1e-4);
    if (from < start) out.push(...scaleV(dir, from), ...scaleV(dir, start));
    const k = (to / start) ** (1 / RAY_PIECES);
    let t = start;
    for (let i = 0; i < RAY_PIECES; i++) {
        const next = i === RAY_PIECES - 1 ? to : t * k;
        out.push(...scaleV(dir, t), ...scaleV(dir, next));
        t = next;
    }
    return out;
}

export class WorldFrame {
    readonly group = new Group();
    private readonly hair = penMmToCssPx((TECHNICAL.pen ?? { hair: 0.18 }).hair);
    // Transparent, so they draw after the (transparent) grid and an axis is never covered by the grid line it lies on.
    private readonly rayInk = [0, 1, 2].map(() => new LineMaterial({ linewidth: this.hair, transparent: true }));
    private readonly rayDash = [0, 1, 2].map(() => new LineMaterial({ linewidth: this.hair, dashed: true, transparent: true }));
    private readonly positive: LineSegments2[] = [];
    private readonly negative: LineSegments2[] = [];
    private readonly letters: Mesh[] = [];
    private readonly letterMaterials = LETTERS.map(() => new MeshBasicMaterial({ transparent: true, side: DoubleSide, depthWrite: false }));
    private readonly lastNormal: Vec3[] = [[0, 0, 1], [0, 0, 1], [0, -1, 0]];
    private readonly dot = new Mesh(new CircleGeometry(1, 24), new MeshBasicMaterial({ side: DoubleSide }));
    private readonly bar = new Group();
    private readonly barInk = new MeshBasicMaterial({ side: DoubleSide, depthWrite: false, transparent: true });
    private readonly barPaper = new MeshBasicMaterial({ side: DoubleSide, depthWrite: false, transparent: true });
    private readonly barOutline = new LineMaterial({ linewidth: 1 });
    private readonly textCache = new Map<string, { texture: CanvasTexture; aspect: number }>();
    private labelMaterials: MeshBasicMaterial[] = [];
    private barKey = '';
    private axesShown = true;
    private barShown = true;
    private font = houseFont();
    private reach = 10;

    /** How long a world unit is, in meters, for the scale bar's lettering. */
    private readonly metersPerUnit: number;

    private readonly units: 'metric' | 'imperial';
    /** The camera and view the bar was last laid out for, and when they last changed (Modeler's cameraSettle). */
    private settleSnapshot = '';
    private lastChangeMs = -Infinity;
    private settleOwed = false;
    private barLaidOut = false;

    /** `metersPerUnit`: how long a world unit is (1: meters). `units`: the scale bar's lettering. */
    constructor(metersPerUnit = 1, units: 'metric' | 'imperial' = 'metric') {
        this.metersPerUnit = metersPerUnit;
        this.units = units;
        for (let i = 0; i < 3; i++) {
            const pos = new LineSegments2(new LineSegmentsGeometry(), this.rayInk[i]);
            const neg = new LineSegments2(new LineSegmentsGeometry(), this.rayDash[i]);
            const letter = new Mesh(new PlaneGeometry(1, 1), this.letterMaterials[i]);
            letter.renderOrder = 1;
            letter.matrixAutoUpdate = false;
            pos.renderOrder = 1;
            neg.renderOrder = 1;
            this.positive.push(pos);
            this.negative.push(neg);
            this.letters.push(letter);
            this.group.add(pos, neg, letter);
        }
        this.dot.renderOrder = 2;
        this.bar.renderOrder = 1;
        this.group.add(this.dot, this.bar);
        for (const o of [...this.positive, ...this.negative, ...this.letters, this.dot]) o.raycast = () => {};
        this.drawLetters();
        // A canvas cannot wait for a web font: redraw the letters once the House face has loaded.
        if (typeof document !== 'undefined' && document.fonts?.ready) {
            void document.fonts.ready.then(() => { this.font = houseFont(); this.clearText(); this.drawLetters(); this.barKey = ''; });
        }
    }

    /** Set how far the rays reach (from the model's size). */
    setReach(radius: number): void {
        this.reach = Math.max(radius * AXIS_LENGTH_RADII, 10);
        for (let i = 0; i < 3; i++) {
            const g = this.negative[i].geometry as LineSegmentsGeometry;
            g.setPositions(rayPieces(scaleV(DIRS[i], -1), 0, this.reach));
            this.negative[i].computeLineDistances();
        }
    }

    recolor(axes: readonly Color[], ink: Color, paper: Color): void {
        axes.forEach((c, i) => { this.rayInk[i].color = c; this.rayDash[i].color = c; this.letterMaterials[i].color = c; });
        (this.dot.material as MeshBasicMaterial).color = ink;
        this.barInk.color = ink;
        this.barPaper.color = paper;
        this.barOutline.color = ink;
        this.barKey = '';
    }

    /**
     * The axes' and origin's opacity (default 1). Modeler draws the world
     * axes at the first fade step inside a Context, so the Context's own axes
     * read as the frame in force (ADR-099 D3). The scale bar keeps full ink.
     */
    setOpacity(opacity: number): void {
        const a = Math.max(0, Math.min(1, opacity));
        for (const m of [...this.rayInk, ...this.rayDash, ...this.letterMaterials]) m.opacity = a;
        const dot = this.dot.material as MeshBasicMaterial;
        dot.transparent = a < 1;
        dot.opacity = a;
    }

    /** Show or hide the lettered axes with the origin, and the ground scale bar. */
    setParts(parts: { axes?: boolean; scaleBar?: boolean }): void {
        if (parts.axes !== undefined) this.axesShown = parts.axes;
        if (parts.scaleBar !== undefined) { this.barShown = parts.scaleBar; this.barLaidOut = false; }
        for (const o of [...this.positive, ...this.negative, ...this.letters, this.dot]) o.visible = this.axesShown;
    }

    setResolution(width: number, height: number): void {
        for (const m of [...this.rayInk, ...this.rayDash, this.barOutline]) m.resolution.set(width, height);
    }

    /** Whether the lettered axes are shown (the grid leaves their lines to them). */
    get showsAxes(): boolean {
        return this.axesShown;
    }

    /**
     * Lay the frame out for `cam` (call before each render; `facing` is the
     * three camera's orientation in the frame's own Z-up space, which the
     * origin dot turns to face). The scale bar holds still while the camera
     * moves and lays out once it has rested {@link SCALE_BAR_SETTLE_MS}
     * (Modeler's cameraSettle). Returns the ms after which the caller should
     * draw again for that layout, or null when none is owed.
     */
    update(cam: OrbitCamera, facing: Quaternion, viewport: Viewport, nowMs = 0): number | null {
        const wpp = worldPerPixelAtOrigin(cam, viewport.height);
        this.group.visible = wpp > 0;
        if (!(wpp > 0)) return null;
        const { right: sRight, up: sUp } = basis(cam);
        for (let i = 0; i < 3; i++) {
            const a = DIRS[i];
            const g = this.positive[i].geometry as LineSegmentsGeometry;
            const gapA = (AXIS_GLYPH_ALONG_PX - AXIS_GAP_HALF_PX) * wpp;
            const gapB = (AXIS_GLYPH_ALONG_PX + AXIS_GAP_HALF_PX) * wpp;
            g.setPositions([0, 0, 0, ...scaleV(a, gapA), ...rayPieces(a, gapB, Math.max(this.reach, gapB))]);
            this.rayDash[i].dashSize = AXIS_DASH_PX * wpp;
            this.rayDash[i].gapSize = AXIS_DASH_GAP_PX * wpp;

            const center = scaleV(a, AXIS_GLYPH_ALONG_PX * wpp);
            const toCam = cam.projection === 'parallel' ? scaleV(basis(cam).forward, -1) : sub(cam.eye, center);
            const b = letterBasis(a, MOUNT[i], toCam, sRight, sUp, this.lastNormal[i]);
            this.lastNormal[i] = b.normal;
            const s = AXIS_GLYPH_PX * wpp;
            const m = new Matrix4().makeBasis(
                new Vector3(...scaleV(b.right, s)), new Vector3(...scaleV(b.up, s)), new Vector3(...b.normal),
            ).setPosition(...center);
            this.letters[i].matrix.copy(m);
            this.letters[i].matrixWorldNeedsUpdate = true;
        }
        this.dot.scale.setScalar(AXIS_DOT_PX * wpp);
        this.dot.quaternion.copy(facing);
        return this.settleBar(cam, viewport, nowMs);
    }

    /** Modeler's cameraSettle rules: lay out at once the first time; hold while moving; lay out once on rest. */
    private settleBar(cam: OrbitCamera, viewport: Viewport, nowMs: number): number | null {
        const snapshot = [...cam.eye, ...cam.target, cam.fov, cam.projection, viewport.width, viewport.height].join(',');
        if (snapshot !== this.settleSnapshot) {
            this.settleSnapshot = snapshot;
            this.lastChangeMs = nowMs;
            this.settleOwed = true;
        }
        if (!this.barLaidOut) {
            this.barLaidOut = true;
            this.settleOwed = false;
            this.lastChangeMs = -Infinity;
            this.updateBar(cam, viewport);
            return null;
        }
        const since = nowMs - this.lastChangeMs;
        if (since < SCALE_BAR_SETTLE_MS) return SCALE_BAR_SETTLE_MS - since;
        if (this.settleOwed) {
            this.settleOwed = false;
            this.updateBar(cam, viewport);
        }
        return null;
    }

    private updateBar(cam: OrbitCamera, viewport: Viewport): void {
        const layout = groundBarLayout(cam, viewport, this.metersPerUnit, this.units);
        this.bar.visible = layout !== null && this.barShown;
        if (!layout || layout.key === this.barKey) return;
        this.barKey = layout.key;
        for (const child of [...this.bar.children]) {
            this.bar.remove(child);
            (child as Mesh).geometry?.dispose();
        }
        for (const m of this.labelMaterials) m.dispose();
        this.labelMaterials = [];
        const [x0, y0] = layout.anchor;
        const L = layout.length;
        const d = layout.depth;
        const z = 0;
        const cell = (a: number, b: number, mat: MeshBasicMaterial): void => {
            const g = new PlaneGeometry(b - a, d);
            g.translate((a + b) / 2, y0 + d / 2, z);
            const mesh = new Mesh(g, mat);
            mesh.renderOrder = 1;
            mesh.raycast = () => {};
            this.bar.add(mesh);
        };
        const half = L / 2;
        const step = half / SCALE_BAR_FIRST_CELLS;
        for (let k = 0; k < SCALE_BAR_FIRST_CELLS; k++) cell(x0 + k * step, x0 + (k + 1) * step, k % 2 === 0 ? this.barInk : this.barPaper);
        cell(x0 + half, x0 + L, this.barInk);
        const outline = new LineSegmentsGeometry();
        outline.setPositions([
            x0, y0, z, x0 + L, y0, z, x0 + L, y0, z, x0 + L, y0 + d, z,
            x0 + L, y0 + d, z, x0, y0 + d, z, x0, y0 + d, z, x0, y0, z,
        ]);
        const line = new LineSegments2(outline, this.barOutline);
        line.renderOrder = 1;
        line.raycast = () => {};
        this.bar.add(line);
        // Numerals lie on the ground beyond the bar (+Y), reading along +X, each centered on its mark
        // (the last left-aligned so its unit runs on past the end).
        const h = layout.textHeight;
        for (const [i, label] of layout.labels.entries()) {
            const t = this.text(label.text);
            const w = h * t.aspect;
            const g = new PlaneGeometry(w, h);
            const cx = x0 + label.at + (i === layout.labels.length - 1 ? w / 2 - h * 0.3 : 0);
            g.translate(cx, y0 + d + h * 0.65, z);
            const material = new MeshBasicMaterial({ map: t.texture, color: this.barInk.color, transparent: true, side: DoubleSide, depthWrite: false });
            this.labelMaterials.push(material);
            const mesh = new Mesh(g, material);
            mesh.renderOrder = 1;
            mesh.raycast = () => {};
            this.bar.add(mesh);
        }
    }

    private text(s: string): { texture: CanvasTexture; aspect: number } {
        let t = this.textCache.get(s);
        if (!t) { t = textTexture(s, this.font); this.textCache.set(s, t); }
        return t;
    }

    private clearText(): void {
        for (const t of this.textCache.values()) t.texture.dispose();
        this.textCache.clear();
    }

    private drawLetters(): void {
        LETTERS.forEach((ch, i) => {
            const old = this.letterMaterials[i].map;
            const t = textTexture(ch, this.font);
            this.letterMaterials[i].map = t.texture;
            this.letterMaterials[i].needsUpdate = true;
            old?.dispose();
        });
    }

    dispose(): void {
        for (const o of [...this.positive, ...this.negative]) o.geometry.dispose();
        for (const l of this.letters) l.geometry.dispose();
        for (const child of this.bar.children) (child as Mesh).geometry?.dispose();
        this.dot.geometry.dispose();
        for (const m of [...this.rayInk, ...this.rayDash, ...this.letterMaterials, this.barInk, this.barPaper, this.barOutline, this.dot.material as MeshBasicMaterial]) {
            (m as MeshBasicMaterial).map?.dispose();
            m.dispose();
        }
        for (const m of this.labelMaterials) m.dispose();
        this.clearText();
    }
}
