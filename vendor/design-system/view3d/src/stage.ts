/**
 * 3D View's three.js stage: draws a {@link DisplayList} in the Technical
 * display style (HOUSE_STYLE §19, `render/`) under an {@link OrbitCamera}
 * moved by the house navigation (§20, `gestures.ts`), and answers picks with
 * {@link DisplayHit}s (`pick.ts`). Data in, hits out: it reads no kernel and
 * holds no tools. Ported from the kernel testbed's `view.ts` (DR-045).
 *
 * Faces are paper under the paper light (an even floor and a key, no tone
 * mapping), their backs a step darker so a sheet's orientation shows. Hard
 * edges and wires are theme ink at the object pen; creases are dashed
 * (valley) or dash-dot (mountain); soft edges are the hair pen, hidden
 * unless asked for. A two-tier grid on z = 0, the lettered world axes in the
 * house axis colors, the origin and a ground scale bar stand under the model
 * (`worldFrame.ts`), and an orientation gizmo sits in the top-right corner
 * (`gizmo.ts`).
 *
 * The canvas is transparent: the host paints the field (`--bg-canvas`)
 * behind it. Not re-exported from `index.ts`, so importing 3D View's
 * core costs no three.js; import this file directly.
 */
import {
    AmbientLight, BackSide, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, FrontSide,
    GreaterDepth, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshLambertMaterial, NoToneMapping, OrthographicCamera,
    PerspectiveCamera, Scene, WebGLRenderer, type Camera, type Object3D,
} from 'three';
import { LineMaterial, LineSegments2, LineSegmentsGeometry } from 'three-stdlib';
import { PAPER_FACE_FLOOR, PAPER_FACE_KEY, TECHNICAL, penMmToCssPx } from '../../render/src/displayStyles';
import { RightPressArbiter, isSecondaryPress } from '../../navigation/src/rightPressArbiter';
import { getNavigationPreset, getWheelDirection, rightClickDuringGesture, type CameraAction } from '../../navigation/src/navigationPresets';
import { classifyWheel, createWheelStream } from '../../navigation/src/wheelSource';
import { EDGE_KINDS, boundingSphere, boundsOf, type DisplayHit, type DisplayList } from './displayList';
import { CLICK_SLOP_PX, applyDrag, applyWheel, dragAction, retarget, type GestureOptions } from './gestures';
import {
    basis, clipPlanes, distance, fitSphere, initialCamera, orbitBy, panBy, parallelHalfExtents, toNdc, viewPreset, withProjection, worldPerPixel,
    type OrbitCamera, type Projection, type Vec3, type ViewPresetName, type Viewport,
} from './orbitCamera';
import { pickAt } from './pick';
import { TouchCamera, getTouchCameraModel, type Finger, type TouchCameraModel } from './touch';
import { isEmbedded } from '../../web/src/embed';
import { OrientationGizmo, type GizmoCorner } from './gizmo';
import { WorldFrame } from './worldFrame';

/** The part of a WebGLRenderer the stage uses; a test passes a fake. */
export interface StageRenderer {
    readonly domElement: HTMLCanvasElement;
    setPixelRatio(ratio: number): void;
    setSize(width: number, height: number, updateStyle?: boolean): void;
    render(scene: Scene, camera: Camera): void;
    dispose(): void;
}

export interface StageOptions extends GestureOptions {
    /** Called with what a plain primary click lands on (null: nothing). */
    onPick?(hit: DisplayHit | null): void;
    /** Called when what is under the cursor changes. */
    onHover?(hit: DisplayHit | null): void;
    /** Called after every camera move, with the new camera. */
    onCamera?(camera: OrbitCamera): void;
    /**
     * Called when the person moves the camera (a drag, the wheel, fingers, a
     * double-click, the gizmo), after `onCamera`; not for moves the app makes.
     * The spin stops at the same moment.
     */
    onGrab?(): void;
    /** Called when the view's size changes, in CSS px (for the resolution of the app's own fat lines). */
    onResize?(width: number, height: number): void;
    /**
     * Turn the camera slowly about the vertical through the target, in turns
     * a minute (default 0: still). It stops at the person's first move; set
     * {@link View3D.spinning} to start it again.
     */
    spin?: number;
    /** Draw the grid, the lettered world axes, the origin and the ground scale bar (default true). */
    ground?: boolean;
    /**
     * Draw the orientation gizmo: `true` (the default) in the top-right
     * corner, `'top-left'` where the app keeps a panel at the top right,
     * `false` not at all.
     */
    gizmo?: boolean | GizmoCorner;
    /** A renderer to draw with; by default a WebGLRenderer the stage owns. */
    renderer?: StageRenderer;
    /**
     * When a plain wheel or trackpad scroll moves the camera. `'always'`: any
     * scroll over the view. `'after-press'`: only once the view has been
     * pressed, until the pointer leaves it, so a page scrolling past an
     * embedded view is not caught by it. A pinch (Ctrl + wheel) always zooms
     * the view, never the page. Default: `'after-press'` in a frame
     * (`isEmbedded()`), `'always'` standalone.
     */
    wheel?: 'always' | 'after-press';
    /**
     * The touch model for two and three fingers (§20 *Touch*). Default: the
     * person's own, `commonplace.touchCamera` on this device, else Orbit.
     */
    touchCamera?: TouchCameraModel;
    /**
     * What one finger dragging does. `'none'` (§20: one finger belongs to the
     * work): it scrolls the page past an embedded view, and a tap picks.
     * `'orbit'`: on a view-only page, as a left drag does there (a pan on a
     * flat view). Default: `'orbit'` standalone when `leftOrbits` is not
     * false, `'none'` embedded.
     */
    oneFinger?: 'orbit' | 'none';
    /**
     * How long a world unit is, in meters (default 1). The ground scale bar
     * is lettered in the model's unit: 0.001 reads millimeters.
     */
    metersPerUnit?: number;
    /**
     * Draw hard edges and folds that faces hide as short, fine, half-ink
     * dashes (default false): for thin parts and sheets, whose far side
     * matters.
     */
    hiddenEdges?: boolean;
}

const PEN = TECHNICAL.pen ?? { hair: 0.18, object: 0.35, frame: 0.7 };
const T = TECHNICAL.tokens;
/** Hidden edges' dashes, as fractions of the fold dash. */
const HIDDEN_DASH = [0.3, 0.4];
/** Hidden edges' ink, as a fraction of full ink. */
const HIDDEN_OPACITY = 0.45;

/**
 * Let a fat line show through faces up to `lift.value` world units in front
 * of it: each end is drawn that much nearer the eye (along the ray in
 * perspective, along the view in parallel) before the depth test.
 */
function lifted(material: LineMaterial, lift: { value: number }, key: string): LineMaterial {
    material.onBeforeCompile = (shader) => {
        shader.uniforms.lift = lift;
        shader.vertexShader = shader.vertexShader
            .replace('void main() {', 'uniform float lift;\nvoid main() {')
            .replace('vec4 end = modelViewMatrix * vec4( instanceEnd, 1.0 );', `vec4 end = modelViewMatrix * vec4( instanceEnd, 1.0 );
            if ( lift > 0.0 ) {
                if ( projectionMatrix[ 2 ][ 3 ] == - 1.0 ) {
                    start.xyz *= max( 0.05, 1.0 - lift / length( start.xyz ) );
                    end.xyz *= max( 0.05, 1.0 - lift / length( end.xyz ) );
                } else {
                    start.z += lift;
                    end.z += lift;
                }
            }`);
    };
    material.customProgramCacheKey = () => `view3d-lifted-${key}`;
    return material;
}

/** How much darker a back face is than paper, as a light fraction. */
const BACK_FACE_SHADE = 0.9;
/** A middle double-click: two presses this close in time and space. */
const DOUBLE_MS = 400;
const DOUBLE_PX = 6;
const MAC = typeof navigator !== 'undefined' && /mac|iphone|ipad|ipod/i.test(`${navigator.platform} ${navigator.userAgent}`);

/** A house token as a color and an alpha, as the browser resolves it (so `var()` and `color-mix` work). */
function token(probe: HTMLElement, name: string): { color: Color; alpha: number } {
    probe.style.color = `var(${name})`;
    const text = getComputedStyle(probe).color;
    const n = (text.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
    if (text.startsWith('color(')) return { color: new Color().setRGB(n[0], n[1], n[2], 'srgb'), alpha: n[3] ?? 1 };
    return { color: new Color().setRGB((n[0] ?? 128) / 255, (n[1] ?? 128) / 255, (n[2] ?? 128) / 255, 'srgb'), alpha: n[3] ?? 1 };
}

/** Segment (`a` → `b`) cut into dashes by `pattern` (on, off, on, off … in world units). */
export function dashSegment(a: Vec3, b: Vec3, pattern: readonly number[], out: number[]): void {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (len === 0 || pattern.length === 0) return;
    let t = 0;
    let k = 0;
    while (t < len) {
        const step = Math.min(pattern[k], len - t);
        if (k % 2 === 0) {
            const s = t / len, e = (t + step) / len;
            out.push(a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s,
                a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e);
        }
        t += step;
        k = (k + 1) % pattern.length;
    }
}

/** A body's edges sorted by how they are drawn: solid ink, soft hairline, and dashed creases (already cut). */
export function edgeStrokes(positions: Float32Array, kinds: Uint8Array, dash: number): { ink: number[]; soft: number[] } {
    const ink: number[] = [];
    const soft: number[] = [];
    for (let s = 0; s < kinds.length; s++) {
        const a: Vec3 = [positions[s * 6], positions[s * 6 + 1], positions[s * 6 + 2]];
        const b: Vec3 = [positions[s * 6 + 3], positions[s * 6 + 4], positions[s * 6 + 5]];
        const kind = EDGE_KINDS[kinds[s]] ?? 'hard';
        if (kind === 'soft') soft.push(...a, ...b);
        else if (kind === 'valley') dashSegment(a, b, [dash, dash * 0.7], ink);
        else if (kind === 'mountain') dashSegment(a, b, [dash * 1.6, dash * 0.6, dash * 0.2, dash * 0.6], ink);
        else ink.push(...a, ...b);
    }
    return { ink, soft };
}

/** Every edge but a soft one, as the short fine dashes a hidden edge is drawn in. */
export function hiddenStrokes(positions: Float32Array, kinds: Uint8Array, dash: number): number[] {
    const out: number[] = [];
    const pattern = HIDDEN_DASH.map((f) => f * dash);
    for (let s = 0; s < kinds.length; s++) {
        const kind = EDGE_KINDS[kinds[s]] ?? 'hard';
        if (kind === 'soft' || kind === 'wire') continue;
        const a: Vec3 = [positions[s * 6], positions[s * 6 + 1], positions[s * 6 + 2]];
        const b: Vec3 = [positions[s * 6 + 3], positions[s * 6 + 4], positions[s * 6 + 5]];
        dashSegment(a, b, pattern, out);
    }
    return out;
}

function disposeChildren(group: Group): void {
    for (const child of [...group.children]) {
        group.remove(child);
        (child as Object3D & { geometry?: BufferGeometry }).geometry?.dispose();
    }
}

export class View3D {
    readonly canvas: HTMLCanvasElement;
    private readonly host: HTMLElement;
    private readonly opts: StageOptions;
    private readonly renderer: StageRenderer;
    private readonly scene = new Scene();
    private readonly perspective = new PerspectiveCamera();
    private readonly parallel = new OrthographicCamera();
    private readonly sun = new DirectionalLight(0xffffff, Math.PI * PAPER_FACE_KEY);
    private readonly model = new Group();
    private readonly overlay = new Group();
    private readonly ground = new Group();
    private readonly probe: HTMLSpanElement;
    private readonly front = new MeshLambertMaterial({ side: FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    private readonly back = new MeshLambertMaterial({ side: BackSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    /** Colored faces: a color per vertex, from the body's `colors`. */
    private readonly frontColored = new MeshLambertMaterial({ side: FrontSide, vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    /** How far edges show through faces in front of them (the list's largest `edgeLift`). */
    private readonly lift = { value: 0 };
    private readonly ink = lifted(new LineMaterial({ linewidth: penMmToCssPx(PEN.object) }), this.lift, 'ink');
    private readonly softInk = lifted(new LineMaterial({ linewidth: penMmToCssPx(PEN.hair) }), this.lift, 'soft');
    /** Edges behind faces: drawn only where the depth test fails. */
    private readonly hiddenInk = (() => {
        const m = lifted(new LineMaterial({ linewidth: penMmToCssPx(PEN.hair), transparent: true, opacity: HIDDEN_OPACITY, depthWrite: false }), this.lift, 'hidden');
        m.depthFunc = GreaterDepth;
        return m;
    })();
    private readonly worldFrame: WorldFrame;
    /** CSS px along the view's right edge that the app's own panel covers; framing centers in the rest. */
    private insetRight = 0;
    private gizmo: OrientationGizmo | null = null;
    private readonly selectInk = new LineMaterial({ linewidth: 3 });
    private readonly selectFill = new MeshBasicMaterial({
        side: DoubleSide, transparent: true, opacity: 0.18, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    private readonly cleanup: (() => void)[] = [];
    private list: DisplayList = [];
    private cam: OrbitCamera;
    private center: Vec3 = [0, 0, 0];
    private radius = 1;
    private softLines: LineSegments2[] = [];
    private showSoft = false;
    private selected: DisplayHit | null = null;
    private hovered: DisplayHit | null = null;
    private frame = 0;
    private hoverFrame = 0;
    private spinFrame = 0;
    private spinAt = 0;
    private spinRate = 0;
    private spinOn = false;

    /**
     * The app's own three.js objects, drawn with the model under the same
     * paper light (a key from the eye and an even floor) and camera. The
     * stage does not pick them, bound them or dispose of them: call
     * {@link View3D.setBounds} for framing and {@link View3D.requestDraw}
     * after changing them.
     */
    readonly content = new Group();

    constructor(host: HTMLElement, opts: StageOptions = {}) {
        this.host = host;
        this.opts = { mac: MAC, ...opts };
        this.worldFrame = new WorldFrame(opts.metersPerUnit ?? 1);
        if (opts.renderer) this.renderer = opts.renderer;
        else {
            const gl = new WebGLRenderer({ antialias: true, alpha: true });
            // The paper light draws a face at its color exactly: no tone mapping.
            gl.toneMapping = NoToneMapping;
            this.renderer = gl;
        }
        this.renderer.setPixelRatio(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
        this.canvas = this.renderer.domElement;
        // The drawing buffer is sized in device pixels (`setSize(…, false)`): the canvas fills its host in
        // CSS pixels here, or a high-density screen would draw it twice the host's size.
        this.canvas.style.display = 'block';
        this.canvas.style.width = '100%';
        this.canvas.style.height = '100%';
        // Two fingers are always the camera, so the browser never pinch-zooms the page over the view. One
        // finger is the page's (a vertical scroll) unless it orbits here.
        this.canvas.style.touchAction = this.oneFinger() === 'orbit' ? 'none' : 'pan-y';
        host.prepend(this.canvas);
        this.probe = document.createElement('span');
        this.probe.hidden = true;
        host.append(this.probe);
        // three scales irradiance by the Lambert BRDF's 1/π, so π·f lights a face to fraction f of its color.
        this.scene.add(new AmbientLight(0xffffff, Math.PI * PAPER_FACE_FLOOR), this.sun, this.ground, this.model, this.content, this.overlay);
        this.worldFrame.group.visible = opts.ground !== false;
        this.scene.add(this.worldFrame.group);
        this.cam = initialCamera(this.center, this.radius, this.aspect);
        if (opts.gizmo !== false) {
            this.gizmo = new OrientationGizmo(host, {
                camera: () => this.cam,
                setView: (name) => this.grab(this.clearOfInset(viewPreset(this.cam, name, this.center, this.radius, this.aspect))),
                setCamera: (cam) => this.grab(cam),
                orbit: (dx, dy) => this.grab(orbitBy(this.cam, dx / (2 * Math.PI) * this.viewport.height, dy / (2 * Math.PI) * this.viewport.height, this.viewport.height)),
                toggleProjection: () => this.grab(withProjection(this.cam, this.cam.projection === 'parallel' ? 'perspective' : 'parallel')),
            }, opts.gizmo === 'top-left' ? 'top-left' : 'top-right');
        }
        this.recolor();
        this.listen();
        this.resize();
        this.spinRate = opts.spin ?? 0;
        this.spinning = this.spinRate > 0;
    }

    // --- The model --------------------------------------------------------------------

    /** Show a display list. `fit` frames it (default: only when nothing was shown before). */
    setDisplayList(list: DisplayList, opts: { fit?: boolean } = {}): void {
        const first = this.list.length === 0;
        this.list = list;
        this.lift.value = Math.max(0, ...list.map((b) => b.edgeLift ?? 0));
        this.selected = null;
        this.hovered = null;
        const sphere = boundingSphere(boundsOf(list));
        this.center = sphere.center;
        this.radius = sphere.radius;
        this.rebuild();
        if (opts.fit ?? first) this.fit();
        else this.requestDraw();
    }

    /**
     * The sphere the view frames, bounds its grid and axes by and clips to,
     * for content that is not a display list (the app's {@link content}).
     * `fit` frames it (default false). A later display list replaces it.
     */
    setBounds(center: Vec3, radius: number, opts: { fit?: boolean } = {}): void {
        const r = Math.max(radius, 1e-6);
        const regrid = Math.abs(Math.log10(r) - Math.log10(this.radius)) > 0.3 || Math.hypot(center[0] - this.center[0], center[1] - this.center[1]) > this.radius;
        this.center = center;
        this.radius = r;
        this.worldFrame.setReach(r);
        if (regrid) this.rebuildGround();
        if (opts.fit) this.fit();
        else this.requestDraw();
    }

    /** The sphere the view frames now (from the display list, or {@link setBounds}). */
    get bounds(): { center: Vec3; radius: number } {
        return { center: this.center, radius: this.radius };
    }

    get displayList(): DisplayList {
        return this.list;
    }

    setSoftVisible(on: boolean): void {
        this.showSoft = on;
        for (const lines of this.softLines) lines.visible = on;
        this.requestDraw();
    }

    /** Highlight a hit (a face's triangles or an edge's segments) in the selection color; null clears it. */
    setSelection(hit: DisplayHit | null): void {
        this.selected = hit;
        this.rebuildOverlay();
        this.requestDraw();
    }

    /** Re-read the colors from the page's tokens: call after a theme change the stage could not see. */
    recolor(): void {
        const css = (name: string): Color => token(this.probe, name).color;
        const paper = css(T.paper);
        this.front.color = paper;
        this.back.color = paper.clone().multiplyScalar(BACK_FACE_SHADE);
        this.ink.color = css(T.ink);
        this.softInk.color = css(T.ink);
        this.hiddenInk.color = css(T.ink);
        this.worldFrame.recolor(T.axes.map(css), css(T.ink), paper);
        this.selectInk.color = css(T.selection);
        this.selectFill.color = css(T.selection);
        // Face colors are baked into the faces: re-read them.
        if (this.list.some((b) => b.faces?.colors || b.faces?.rgb)) this.rebuild();
        else this.rebuildGround();
        this.requestDraw();
    }

    // --- The camera -------------------------------------------------------------------

    get camera(): OrbitCamera {
        return this.cam;
    }

    set camera(next: OrbitCamera) {
        this.cam = next;
        this.requestDraw();
        this.opts.onCamera?.(next);
    }

    /** A move the person made: it stops the spin and is reported to `onGrab`. */
    private grab(next: OrbitCamera): void {
        if (this.spinOn) this.spinning = false;
        this.camera = next;
        this.opts.onGrab?.();
    }

    /** Whether the camera spins (the `spin` option's rate, or one turn in 30 s if none was given). */
    get spinning(): boolean {
        return this.spinOn;
    }

    set spinning(on: boolean) {
        if (on && this.spinRate <= 0) this.spinRate = 2;
        this.spinOn = on;
        if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this.spinFrame);
        this.spinFrame = 0;
        if (!on || typeof requestAnimationFrame === 'undefined') return;
        this.spinAt = 0;
        const step = (now: number): void => {
            if (!this.spinOn) return;
            const dt = this.spinAt ? Math.min(now - this.spinAt, 100) : 0;
            this.spinAt = now;
            const h = this.viewport.height;
            // orbitBy turns a full circle for a drag the view's height.
            if (dt > 0) this.camera = orbitBy(this.cam, h * (this.spinRate / 60000) * dt, 0, h);
            this.spinFrame = requestAnimationFrame(step);
        };
        this.spinFrame = requestAnimationFrame(step);
    }

    /** World units per CSS pixel at the target (for a scale bar). */
    get worldPerPixel(): number {
        return worldPerPixel(this.cam, this.viewport.height);
    }

    /** Frame the whole model from where the camera looks now. */
    fit(): void {
        this.camera = this.clearOfInset(fitSphere(this.cam, this.center, this.radius, this.aspect));
    }

    /** Look from a preset; every preset but Iso is parallel. */
    setView(name: ViewPresetName): void {
        this.camera = this.clearOfInset(viewPreset(this.cam, name, this.center, this.radius, this.aspect));
    }

    /**
     * CSS px along the view's right edge that the app's own floating panel
     * covers (0: none, or folded). Fit and the views then center the model
     * in the part of the view left clear (HOUSE_STYLE §18). The camera does
     * not move until the next fit.
     */
    setInset(right: number): void {
        this.insetRight = Math.max(0, right);
    }

    /** `cam` slid so what it centers sits in the middle of the clear part of the view. */
    private clearOfInset(cam: OrbitCamera): OrbitCamera {
        const { width, height } = this.viewport;
        // A narrow view: the panel covers it, there is nothing to center in.
        if (!(this.insetRight > 0) || width === 0 || this.insetRight >= width / 2) return cam;
        return panBy(cam, -this.insetRight / 2, 0, height);
    }

    setProjection(projection: Projection): void {
        this.camera = withProjection(this.cam, projection);
    }

    /** What is under (`x`, `y`) CSS px from the canvas's top left. */
    pick(x: number, y: number): DisplayHit | null {
        return pickAt(this.list, this.cam, this.viewport, x, y, { showSoft: this.showSoft });
    }

    dispose(): void {
        cancelAnimationFrame(this.frame);
        cancelAnimationFrame(this.hoverFrame);
        this.spinOn = false;
        cancelAnimationFrame(this.spinFrame);
        for (const off of this.cleanup) off();
        for (const group of [this.model, this.overlay, this.ground]) disposeChildren(group);
        for (const m of [this.front, this.frontColored, this.back, this.ink, this.softInk, this.hiddenInk, this.selectInk, this.selectFill]) m.dispose();
        this.worldFrame.dispose();
        this.gizmo?.dispose();
        this.renderer.dispose();
        this.canvas.remove();
        this.probe.remove();
    }

    // --- Drawing ----------------------------------------------------------------------

    /** The view's size in CSS px. */
    get viewport(): Viewport {
        return { width: Math.max(this.host.clientWidth, 1), height: Math.max(this.host.clientHeight, 1) };
    }

    private get aspect(): number {
        const v = this.viewport;
        return v.width / v.height;
    }

    private resize(): void {
        const { width, height } = this.viewport;
        this.renderer.setSize(width, height, false);
        for (const m of [this.ink, this.softInk, this.hiddenInk, this.selectInk]) m.resolution.set(width, height);
        this.worldFrame.setResolution(width, height);
        this.opts.onResize?.(width, height);
        this.requestDraw();
    }

    /** Draw on the next frame (after changing {@link content}); several calls in one frame draw once. */
    requestDraw(): void {
        if (this.frame || typeof requestAnimationFrame === 'undefined') return;
        this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
    }

    /** Draw now (normally the stage draws itself on the next frame after a change). */
    draw(): void {
        const three = this.syncCamera();
        this.sun.position.copy(three.position);
        if (this.worldFrame.group.visible) this.worldFrame.update(this.cam, three, this.viewport);
        this.gizmo?.update(this.cam);
        this.renderer.render(this.scene, three);
    }

    /** Put the orbit camera onto the three camera for its projection. */
    private syncCamera(): PerspectiveCamera | OrthographicCamera {
        const c = this.cam;
        const { up } = basis(c);
        const d = distance(c);
        const clip = clipPlanes(this.radius);
        const far = Math.max(clip.far, d + 4 * this.radius);
        const three = c.projection === 'parallel' ? this.parallel : this.perspective;
        if (three instanceof OrthographicCamera) {
            const { halfWidth, halfHeight } = parallelHalfExtents(c, this.aspect);
            Object.assign(three, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight, near: -far, far });
        } else {
            Object.assign(three, { fov: c.fov, aspect: this.aspect, near: Math.min(clip.near, d / 100), far });
        }
        three.position.set(...c.eye);
        three.up.set(...up);
        three.lookAt(...c.target);
        three.updateProjectionMatrix();
        three.updateMatrixWorld();
        return three;
    }

    private lines(segments: readonly number[], material: LineMaterial): LineSegments2 {
        const geometry = new LineSegmentsGeometry();
        geometry.setPositions(segments as number[]);
        return new LineSegments2(geometry, material);
    }

    /**
     * Each triangle's color, from its face's token (`entity` indexes `colors`),
     * else its face's own `rgb`; paper where a face has neither.
     */
    private faceColors(colors: readonly string[] | undefined, rgb: Float32Array | undefined, entity: Uint32Array): Color[] {
        const read = new Map<string, Color>();
        const own = new Map<number, Color>();
        const paper = this.front.color;
        return Array.from(entity, (f) => {
            const name = colors?.[f];
            if (name) {
                let c = read.get(name);
                if (!c) { c = token(this.probe, name).color; read.set(name, c); }
                return c;
            }
            if (rgb && f * 3 + 2 < rgb.length && rgb[f * 3] >= 0) {
                let c = own.get(f);
                // Linear already: three's working space, so no conversion.
                if (!c) { c = new Color(rgb[f * 3], rgb[f * 3 + 1], rgb[f * 3 + 2]); own.set(f, c); }
                return c;
            }
            return paper;
        });
    }

    private rebuild(): void {
        disposeChildren(this.model);
        this.softLines = [];
        const dash = this.radius / 40;
        for (const body of this.list) {
            if (body.faces) {
                let geometry = new BufferGeometry();
                geometry.setAttribute('position', new BufferAttribute(body.faces.positions, 3));
                geometry.setIndex(new BufferAttribute(body.faces.indices, 1));
                if (body.faces.normals) geometry.setAttribute('normal', new BufferAttribute(body.faces.normals, 3));
                else {
                    // No normals: flat faces, each triangle its own.
                    geometry = geometry.toNonIndexed();
                    geometry.computeVertexNormals();
                }
                const { colors: tokens, rgb: own, entity } = body.faces;
                const colors = (tokens || own) && entity ? this.faceColors(tokens, own, entity) : null;
                if (colors) {
                    // A vertex shared by faces of two colors needs a copy for each: one per triangle corner.
                    if (geometry.index) geometry = geometry.toNonIndexed();
                    const rgb = new Float32Array(colors.length * 9);
                    colors.forEach((c, t) => { for (let k = 0; k < 3; k++) c.toArray(rgb, t * 9 + k * 3); });
                    geometry.setAttribute('color', new BufferAttribute(rgb, 3));
                }
                this.model.add(new Mesh(geometry, colors ? this.frontColored : this.front), new Mesh(geometry, this.back));
            }
            if (body.edges) {
                const { ink, soft } = edgeStrokes(body.edges.positions, body.edges.kinds, dash);
                if (this.opts.hiddenEdges) {
                    const hidden = hiddenStrokes(body.edges.positions, body.edges.kinds, dash);
                    if (hidden.length > 0) {
                        const lines = this.lines(hidden, this.hiddenInk);
                        lines.renderOrder = 1; // after the faces, so the depth it tests against is theirs
                        this.model.add(lines);
                    }
                }
                if (ink.length > 0) this.model.add(this.lines(ink, this.ink));
                if (soft.length > 0) {
                    const lines = this.lines(soft, this.softInk);
                    lines.visible = this.showSoft;
                    this.softLines.push(lines);
                    this.model.add(lines);
                }
            }
        }
        this.worldFrame.setReach(this.radius);
        this.rebuildGround();
        this.rebuildOverlay();
    }

    /** The selected face's triangles or edge's segments, over the model. */
    private rebuildOverlay(): void {
        disposeChildren(this.overlay);
        const hit = this.selected;
        const body = hit && this.list.find((b) => b.id === hit.body);
        if (!hit || !body) return;
        if (hit.kind === 'face' && body.faces) {
            const f = body.faces;
            const which = hit.id === undefined ? -1 : (f.faceIds ?? []).indexOf(hit.id);
            const tris: number[] = [];
            for (let t = 0; t * 3 + 2 < f.indices.length; t++) {
                if (which >= 0 && f.entity?.[t] !== which) continue;
                for (let k = 0; k < 3; k++) { const v = f.indices[t * 3 + k] * 3; tris.push(f.positions[v], f.positions[v + 1], f.positions[v + 2]); }
            }
            const geometry = new BufferGeometry();
            geometry.setAttribute('position', new Float32BufferAttribute(tris, 3));
            this.overlay.add(new Mesh(geometry, this.selectFill));
        } else if (hit.kind === 'edge' && body.edges) {
            const e = body.edges;
            const which = hit.id === undefined ? -1 : (e.edgeIds ?? []).indexOf(hit.id);
            const segs: number[] = [];
            for (let s = 0; s < e.kinds.length; s++) {
                if (which >= 0 && e.entity?.[s] !== which) continue;
                for (let k = 0; k < 6; k++) segs.push(e.positions[s * 6 + k]);
            }
            if (segs.length > 0) this.overlay.add(this.lines(segs, this.selectInk));
        }
    }

    /**
     * The two-tier grid on z = 0 (minor lines a power of ten apart that suits
     * the model, every tenth a major line). The axes, the origin and the
     * scale bar are the {@link WorldFrame}'s.
     */
    private rebuildGround(): void {
        disposeChildren(this.ground);
        if (this.opts.ground === false) return;
        const span = Math.max(this.radius, 1e-6);
        const minor = 10 ** Math.floor(Math.log10(span));
        const major = minor * 10;
        const half = Math.max(major, Math.ceil((span * 4) / major) * major);
        const cx = Math.round(this.center[0] / minor) * minor;
        const cy = Math.round(this.center[1] / minor) * minor;
        for (const { step, name, minorTier } of [
            { step: minor, name: T.gridMinor, minorTier: true }, { step: major, name: T.gridMajor, minorTier: false },
        ]) {
            const points: number[] = [];
            const lo = (c: number): number => Math.ceil((c - half) / step);
            const hi = (c: number): number => Math.floor((c + half) / step);
            // Every tenth minor line is a major one; the lines through the origin are the axes (WorldFrame).
            const skip = (k: number): boolean => (minorTier && k % 10 === 0) || k === 0;
            // Each line in pieces a minor step long: a line that passes behind the eye is clipped piece by
            // piece, so the near grid stays drawn (one long line crossing the near plane can drop whole).
            const along = (fixed: number, axis: 0 | 1): void => {
                for (let t = -half; t < half - 1e-9; t += minor) {
                    const a = axis === 0 ? [fixed, cy + t] : [cx + t, fixed];
                    const b = axis === 0 ? [fixed, cy + t + minor] : [cx + t + minor, fixed];
                    points.push(a[0], a[1], 0, b[0], b[1], 0);
                }
            };
            for (let k = lo(cx); k <= hi(cx); k++) if (!skip(k)) along(k * step, 0);
            for (let k = lo(cy); k <= hi(cy); k++) if (!skip(k)) along(k * step, 1);
            const geometry = new BufferGeometry();
            geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
            const { color, alpha } = token(this.probe, name);
            const grid = new LineSegments(geometry, new LineBasicMaterial({ color, transparent: alpha < 1, opacity: alpha, depthWrite: false }));
            grid.renderOrder = -1;
            this.ground.add(grid);
        }
    }

    // --- Input ------------------------------------------------------------------------

    private on<K extends keyof HTMLElementEventMap>(target: HTMLElement | Window, type: K, fn: (e: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions): void {
        target.addEventListener(type, fn as EventListener, options);
        this.cleanup.push(() => target.removeEventListener(type, fn as EventListener, options));
    }

    /** The gesture options now: the app's, else the person's own preset and wheel direction on this device (§20). */
    private gestures(): GestureOptions {
        return { ...this.opts, preset: this.opts.preset ?? getNavigationPreset(), wheelDirection: this.opts.wheelDirection ?? getWheelDirection() };
    }

    private touchOptions(): { model: TouchCameraModel; flatView: boolean } {
        return { model: this.opts.touchCamera ?? getTouchCameraModel(), flatView: this.opts.flatView ?? false };
    }

    private oneFinger(): 'orbit' | 'none' {
        return this.opts.oneFinger ?? (this.opts.leftOrbits !== false && !isEmbedded() ? 'orbit' : 'none');
    }

    private local(e: MouseEvent): { x: number; y: number } {
        const r = this.canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    private listen(): void {
        const canvas = this.canvas;
        const mac = this.opts.mac ?? false;
        let drag: { id: number; button: number; action: CameraAction | null; x0: number; y0: number; x: number; y: number; moved: boolean } | null = null;
        let lastMiddle: { at: number; x: number; y: number } | null = null;

        // Fingers: one is a tap (a pick) or, on a view-only page, an orbit; two or more are the camera.
        const fingers = new Map<number, Finger>();
        const touch = new TouchCamera();
        const touchPoints = (): Finger[] => [...fingers.values()];
        this.on(canvas, 'pointerdown', (e) => {
            if (e.pointerType === 'touch') {
                fingers.set(e.pointerId, this.local(e));
                canvas.setPointerCapture?.(e.pointerId);
                if (fingers.size === 1 && !drag) {
                    const action = this.oneFinger() === 'orbit' ? (this.opts.flatView ? 'pan' : 'orbit') : null;
                    drag = { id: e.pointerId, button: 0, action, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false };
                } else {
                    // A second finger takes the gesture over: the first finger's drag or tap is canceled.
                    drag = null;
                    touch.move(this.cam, touchPoints(), this.viewport, this.touchOptions());
                }
                return;
            }
            if (drag) return;
            const keys = { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey };
            // A pen is the primary button, precise, and never moves the camera (§20 Touch).
            const action = e.pointerType === 'pen' ? null : dragAction(e.button, keys, this.gestures());
            drag = { id: e.pointerId, button: e.button, action, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false };
            canvas.setPointerCapture?.(e.pointerId);
        });
        this.on(canvas, 'pointermove', (e) => {
            if (e.pointerType === 'touch' && fingers.has(e.pointerId)) {
                fingers.set(e.pointerId, this.local(e));
                if (fingers.size >= 2) {
                    this.grab(touch.move(this.cam, touchPoints(), this.viewport, this.touchOptions()));
                    return;
                }
            }
            if (!drag) { if (e.pointerType !== 'touch') this.scheduleHover(e); return; }
            if (e.pointerId !== drag.id) return;
            if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < CLICK_SLOP_PX) return;
            const dx = e.clientX - drag.x;
            const dy = e.clientY - drag.y;
            drag.moved = true;
            drag.x = e.clientX;
            drag.y = e.clientY;
            if (drag.action) this.grab(applyDrag(this.cam, drag.action, dx, dy, this.viewport));
        });
        const release = (e: PointerEvent): void => {
            if (e.pointerType === 'touch' && fingers.delete(e.pointerId)) {
                // Fewer fingers start a new reading, so the camera does not jump; the last lift ends it.
                if (fingers.size >= 2) touch.move(this.cam, touchPoints(), this.viewport, this.touchOptions());
                else touch.reset();
            }
            if (!drag || e.pointerId !== drag.id) return;
            const click = !drag.moved && drag.button === 0 && !isSecondaryPress(0, e.ctrlKey, mac);
            drag = null;
            if (click && e.type === 'pointerup') {
                const { x, y } = this.local(e);
                this.opts.onPick?.(this.pick(x, y));
            }
        };
        this.on(canvas, 'pointerup', release);
        this.on(canvas, 'pointercancel', release);
        this.on(canvas, 'pointerleave', () => { if (!drag) this.setHover(null); });

        // No autoscroll on a middle press; a middle double-click frames the model.
        this.on(canvas, 'mousedown', (e) => {
            if (e.button !== 1) return;
            e.preventDefault();
            const prev = lastMiddle;
            lastMiddle = { at: e.timeStamp, x: e.clientX, y: e.clientY };
            if (prev && e.timeStamp - prev.at < DOUBLE_MS && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < DOUBLE_PX) {
                lastMiddle = null;
                this.grab(fitSphere(this.cam, this.center, this.radius, this.aspect));
            }
        });
        // A double-click on the model orbits about that point from then on.
        this.on(canvas, 'dblclick', (e) => {
            const { x, y } = this.local(e);
            const hit = this.pick(x, y);
            if (hit) this.grab(retarget(this.cam, hit.point));
        });

        // A right press that drags never opens a menu; a plain right click keeps the browser's.
        const gestureRightClick = rightClickDuringGesture(this.gestures().preset ?? 'middle-orbits');
        const arbiter = new RightPressArbiter({ idleClick: 'browser' });
        this.on(canvas, 'pointerdown', (e) => {
            if (isSecondaryPress(e.button, e.ctrlKey, mac)) {
                arbiter.onPress({ button: e.button, ctrlKey: e.ctrlKey, x: e.clientX, y: e.clientY, now: e.timeStamp, live: false, mac, gestureRightClick });
            }
        });
        if (typeof window !== 'undefined') {
            this.on(window, 'pointermove', (e) => { if (arbiter.pending) arbiter.onMove(e.clientX, e.clientY); });
            this.on(window, 'pointerup', (e) => { if (arbiter.pending) arbiter.onRelease({ button: e.button, now: e.timeStamp, live: false }); });
            this.on(window, 'pointercancel', () => arbiter.abort());
            this.on(window, 'contextmenu', (e) => {
                const verdict = canvas.contains(e.target as Node)
                    ? arbiter.onContextMenu({ now: e.timeStamp, live: false, gestureRightClick })
                    : arbiter.onStrayContextMenu(e.timeStamp);
                if (verdict !== 'browser') e.preventDefault();
            }, { capture: true });
        }

        // The wheel: a mouse zooms about the cursor; a trackpad swipe orbits (Shift: pans); a pinch zooms.
        const stream = createWheelStream();
        const wheelMode = this.opts.wheel ?? (isEmbedded() ? 'after-press' : 'always');
        let armed = false;
        this.on(canvas, 'pointerdown', () => { armed = true; });
        this.on(canvas, 'pointerleave', () => { armed = false; });
        this.on(canvas, 'wheel', (e) => {
            // Not yet pressed: let the page scroll, but never let a pinch zoom the page.
            if (wheelMode === 'after-press' && !armed && !e.ctrlKey) return;
            e.preventDefault();
            const { x, y } = this.local(e);
            const source = classifyWheel(e, e.timeStamp || performance.now(), stream);
            this.grab(applyWheel(this.cam, source, e, toNdc(x, y, this.viewport), this.viewport, this.gestures()));
        }, { passive: false });

        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(() => this.resize());
            observer.observe(this.host);
            this.cleanup.push(() => observer.disconnect());
        }
        // A theme change made by the page (a toggle, or an embedder's `commonplace.theme` message, which the
        // page's theme.js puts on <html> as a class) re-reads the colors.
        if (typeof MutationObserver !== 'undefined') {
            const themes = new MutationObserver(() => this.recolor());
            themes.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
            this.cleanup.push(() => themes.disconnect());
        }
        if (typeof window !== 'undefined' && window.matchMedia) {
            const scheme = window.matchMedia('(prefers-color-scheme: dark)');
            const flip = (): void => this.recolor();
            scheme.addEventListener?.('change', flip);
            this.cleanup.push(() => scheme.removeEventListener?.('change', flip));
        }
    }

    private scheduleHover(e: PointerEvent): void {
        if (!this.opts.onHover || typeof requestAnimationFrame === 'undefined') return;
        const { x, y } = this.local(e);
        cancelAnimationFrame(this.hoverFrame);
        this.hoverFrame = requestAnimationFrame(() => this.setHover(this.pick(x, y)));
    }

    private setHover(hit: DisplayHit | null): void {
        const same = hit === this.hovered || (hit && this.hovered && hit.body === this.hovered.body && hit.kind === this.hovered.kind && hit.id === this.hovered.id);
        if (same) return;
        this.hovered = hit;
        this.opts.onHover?.(hit);
    }
}
