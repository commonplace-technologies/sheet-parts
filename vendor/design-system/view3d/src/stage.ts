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
import { AmbientLight, BackSide, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, Fog, FrontSide, GreaterDepth, Group, InstancedInterleavedBuffer, InterleavedBufferAttribute, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, NoToneMapping, OrthographicCamera, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Raycaster, SRGBColorSpace, Scene, SphereGeometry, Vector3, WebGLRenderer, type Camera, type Object3D } from 'three';
import { LineMaterial, LineSegments2, LineSegmentsGeometry } from 'three-stdlib';
import { HAIRLINE_CSS_PX, PAPER_FACE_FLOOR, PAPER_FACE_KEY, TECHNICAL, objectStrokeCssPx, penMmToCssPx, type DisplayStyle } from '../../render/src/displayStyles';
import { RightPressArbiter, isSecondaryPress } from '../../navigation/src/rightPressArbiter';
import { getNavigationPreset, getPointingDevice, getWheelDirection, rightClickDuringGesture, type CameraAction } from '../../navigation/src/navigationPresets';
import { STREAM_GAP_MS, classifyWheel, createWheelStream, resolveWheelAction } from '../../navigation/src/wheelSource';
import { VIEW_KEY_ORBIT_DEG, VIEW_KEY_PAN_FRACTION, viewKeyCommand, type ViewKeyCommand } from '../../navigation/src/viewKeys';
import { EDGE_KINDS, boundingSphere, boundsOf, type DisplayEdges, type DisplayHit, type DisplayList } from './displayList';
import { CLICK_SLOP_PX, applyDrag, applyWheel, dragAction, retarget, type GestureOptions, type WheelScene } from './gestures';
import {
    EMPTY_DISTANCE_M, VIEW_PRESETS, basis, clipPlanes, distance, dot, fitInClearRegion, initialCamera, orbitBy, panBy, parallelHalfExtents, sub, toNdc, withProjection, worldPerPixel, zoomAt,
    type OrbitCamera, type ViewInsets, type Projection, type Ray, type Vec3, type ViewPresetName, type Viewport,
} from './orbitCamera';
import { pickAt, pickFace } from './pick';
import { orbitAbout, reseatTarget, resolveOrbitPivot } from './pivotOrbit';
import { hazeRange, type HazeOptions } from './haze';
import { constrainToFloor, type GroundFloor } from './groundFloor';
import { TouchCamera, getTouchCameraModel, type Finger, type TouchCameraModel, type TouchCameraOptions } from './touch';
import { isEmbedded } from '../../web/src/embed';
import { GIZMO_RIGHT_PX, GIZMO_TOP_PX, type GizmoCorner } from './gizmo';
import { OrientationGizmoHud } from './orientationGizmoHud';
import { WorldFrame } from './worldFrame';
import { originCatch } from './originCatch';
import { ViewNameHud, viewNameLabel } from './viewName';
import { DEFAULT_PAPER_KEY, paperKeyDirection, type PaperKeyOffset } from './paperKey';
import { dashSegment, edgeStrokes, styledStrokes } from './styledEdges';
import { intersectionSearch, polylinesAsEdges, profileCandidates, type ProfileCandidates } from './derivedEdges';
import { PerVertexWidthLineGeometry, PerVertexWidthLineMaterial } from '../../render/src/perVertexWidthLine';

export { dashSegment, edgeStrokes } from './styledEdges';
import { createGroundGridMaterial, groundGridRaycast, setGroundGridUnits, updateGroundGridView, type GroundUnits } from './groundGrid';

/** The part of a WebGLRenderer the stage uses; a test passes a fake. */
export interface StageRenderer {
    readonly domElement: HTMLCanvasElement;
    setPixelRatio(ratio: number): void;
    setSize(width: number, height: number, updateStyle?: boolean): void;
    render(scene: Scene, camera: Camera): void;
    dispose(): void;
}

export interface StageOptions extends GestureOptions {
    /**
     * The view's name for a screen reader (`aria-label`), e.g. "Model, Iso".
     * Default "3D view". The canvas is focusable with role `application`.
     */
    label?: string;
    /**
     * Whether the focused view takes its own keys (§20 *Keyboard*,
     * `navigation/`'s `viewKeyCommand`): arrows orbit, Shift+arrows pan,
     * `+` / `-` zoom, Shift+Z fits. Default true. An app that dispatches the
     * keys through its action registry (`VIEW_KEY_ACTIONS`) passes false and
     * calls {@link View3D.command} from each action.
     */
    keyboard?: boolean;
    /**
     * A marker on the world origin that, once the origin leaves the clear
     * region, stops at its edge and points toward it (V4). Default true.
     */
    originCatch?: boolean;
    /**
     * Name the view in text in the corner (V4 option C): "Iso", "Top",
     * "View" on a free orbit, "· Perspective" when it is. The name opens
     * Front, Right, Top, Iso and the projection switch. Default true; false
     * draws no corner.
     */
    viewName?: boolean;
    /** The paper light's key offset from the line of sight (default DEFAULT_PAPER_KEY); see View3D.setPaperKey. */
    paperKey?: PaperKeyOffset;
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
    /**
     * World center (house Z-up axes) of the app's selection, or null. An
     * orbit turns about it while there is one, as Modeler's does; Alt at the
     * press orbits about the point under the cursor instead.
     */
    selectionCenter?(): Vec3 | null;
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
     * Draw into the app's own scene instead of one the stage makes: its
     * background, fog, environment and `onBeforeRender` stay the app's, and
     * the stage adds its own objects as one group, {@link View3D.house}. For an
     * app whose world lives in a scene its programs already reach into
     * (Simulator). Disposing the stage removes the group, not the scene.
     */
    scene?: Scene;
    /**
     * Which axis is up in the app's scene (default `'z'`). Under `'y'` (a
     * three.js world, as Simulator's programs build) the stage's own objects
     * and its camera are turned to match; the camera, the display list, picks
     * and the house's names for directions stay Z-up, and
     * {@link View3D.toScene} / {@link View3D.fromScene} convert a point.
     */
    up?: 'z' | 'y';
    /**
     * Called after each draw with the renderer and the three camera it drew
     * with, for passes of the app's own over the view (a secondary camera's
     * picture in a corner).
     */
    onDraw?(renderer: StageRenderer, camera: PerspectiveCamera | OrthographicCamera): void;
    /**
     * The corner: `'top-left'` puts the view's name at the top left, where
     * the app keeps a panel at the top right; `false` draws no corner.
     * `true` draws the retired orientation gizmo in place of the name, for an
     * app that has not moved yet (V4, John 2026-12-24).
     */
    gizmo?: boolean | GizmoCorner;
    /** A renderer to draw with; by default a WebGLRenderer the stage owns. */
    renderer?: StageRenderer;
    /**
     * When a plain wheel or trackpad scroll moves the camera. `'always'`: any
     * scroll over the view. `'after-press'`: only once the view has been
     * pressed, until the pointer leaves it, so a page scrolling past an
     * embedded view is not caught by it. A pinch (Ctrl + wheel) always zooms
     * the view, never the page. Default: `'always'`, standalone or embedded,
     * as in Modeler (DR-049). `'after-press'` is an override for an app that
     * asks for it; none does by default.
     */
    wheel?: 'always' | 'after-press';
    /**
     * Every plain scroll zooms about the cursor, from a mouse wheel or a
     * trackpad alike; a swipe never orbits (a drag does). The browser cannot
     * say which device sent a scroll, and a smooth-scrolling mouse reads as a
     * trackpad to the guess, so a view-only view does not guess (DR-049,
     * owner 2026-12-14). A pinned device (`commonplace.pointingDevice`) still
     * wins: pinned to a trackpad, a swipe orbits as in Modeler. Shift or ⌘ +
     * scroll pans. Default: true on a view-only view (`leftOrbits` not false),
     * false in an editor, which guesses as Modeler does.
     */
    scrollZooms?: boolean;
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
     * The grid's and the scale bar's units (default `'metric'`): `'imperial'`
     * steps the grid through fractions of the inch, the inch, the foot and
     * decades of the foot, and letters the bar in feet and inches, as
     * Modeler does for a document in feet.
     */
    units?: GroundUnits;
    /**
     * The projection the view starts in (default `'parallel'`, as Modeler
     * starts a new person). The gizmo's switch changes it.
     */
    projection?: Projection;
    /**
     * Draw hard edges and folds that faces hide as short, fine, half-ink
     * dashes (default false): for thin parts and sheets, whose far side
     * matters.
     */
    hiddenEdges?: boolean;
    /**
     * Ink the profile of curved surfaces (default true): where a smooth
     * surface (faces turning no more than 60° at an edge) turns away from the
     * eye. Found per frame on the GPU, so it holds while the camera moves.
     */
    profileEdges?: boolean;
    /**
     * Ink the lines where surfaces pass through each other (default true):
     * found once per display list, up to 200,000 triangles, in slices of a
     * few milliseconds after the list is set, so they appear a moment after
     * the model and the view keeps moving meanwhile.
     */
    intersectionEdges?: boolean;
}

/**
 * Daylight for {@link View3D.setSun}: a sun at an azimuth and elevation (in
 * degrees: clockwise from +Y, north, and up from the ground; `solar.ts` gives
 * both for a place and a time), casting hard shadows.
 */
export interface SunLight {
    readonly azimuth: number;
    readonly elevation: number;
    /**
     * The light every face gets, as a fraction of its color (default 0.69:
     * a wall in shade prints about 217/255, as the 2010 Google Maps 3D sheets
     * did).
     */
    readonly floor?: number;
    /** The sun's own light on a face square to it, as a fraction (default 0.54: with the floor, a sunlit wall prints white). */
    readonly key?: number;
    /** Cast shadows (default true). Faces of the display list cast and take them; the app's own objects do where it sets `castShadow` / `receiveShadow`. */
    readonly shadows?: boolean;
    /** The shadow map's side in texels (default 4096). */
    readonly mapSize?: number;
}

const DAY_FLOOR = 0.69;
const DAY_KEY = 0.54;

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

/**
 * Draw a fat line only while it is on a surface's profile: each segment
 * carries its two face normals (`instanceNormal0`, `instanceNormal1`), and a
 * segment whose faces both face the eye, or both face away, collapses
 * outside the clip volume. The same test as `derivedEdges.isProfile`, in
 * view space: the eye is the origin in perspective, +Z away in parallel.
 */
function profiled(material: LineMaterial, key: string): LineMaterial {
    const before = material.onBeforeCompile.bind(material);
    material.onBeforeCompile = (shader, renderer) => {
        before(shader, renderer);
        shader.vertexShader = shader.vertexShader
            .replace('void main() {', 'attribute vec3 instanceNormal0;\nattribute vec3 instanceNormal1;\nvoid main() {')
            .replace('vec4 start = modelViewMatrix * vec4( instanceStart, 1.0 );', `vec4 start = modelViewMatrix * vec4( instanceStart, 1.0 );
            {
                vec3 toEye = projectionMatrix[ 2 ][ 3 ] == - 1.0
                    ? - 0.5 * ( start.xyz + ( modelViewMatrix * vec4( instanceEnd, 1.0 ) ).xyz )
                    : vec3( 0.0, 0.0, 1.0 );
                float s0 = dot( normalMatrix * instanceNormal0, toEye );
                float s1 = dot( normalMatrix * instanceNormal1, toEye );
                if ( ( s0 > 0.0 ) == ( s1 > 0.0 ) ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
            }`);
    };
    material.customProgramCacheKey = () => `view3d-profile-${key}`;
    return material;
}

/** How long one slice of the intersection search may run, ms: under a frame at 60 Hz. */
const CROSS_SLICE_MS = 8;
/** Intersection lines' extra lift, as a fraction of the model's radius. */
const CROSS_LIFT = 5e-4;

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
    /** What draws the view: the stage's WebGL renderer unless the app gave one. */
    readonly renderer: StageRenderer;
    /** The scene drawn: the app's ({@link StageOptions.scene}) or the stage's own. */
    readonly scene: Scene;
    /**
     * The stage's own objects (lights, grid, world frame, the display list and
     * its selection), as one group in {@link scene}, turned to the app's up
     * axis. An app that sweeps its scene between runs spares this group.
     */
    readonly house = new Group();
    private readonly paperFloor = new AmbientLight(0xffffff, Math.PI * PAPER_FACE_FLOOR);
    private three: PerspectiveCamera | OrthographicCamera;
    private readonly perspective = new PerspectiveCamera();
    private readonly parallel = new OrthographicCamera();
    private readonly sun = new DirectionalLight(0xffffff, Math.PI * PAPER_FACE_KEY);
    /** The sun of {@link setSun}, beside the paper key it replaces. */
    private readonly daylight = new DirectionalLight(0xffffff, Math.PI * DAY_KEY);
    private daySun: SunLight | null = null;
    private paperKey: PaperKeyOffset = DEFAULT_PAPER_KEY;
    private readonly model = new Group();
    private readonly overlay = new Group();
    private readonly ground = new Group();
    private readonly groundMaterial = createGroundGridMaterial();
    private groundMesh: Mesh | null = null;
    private pixelRatio = 1;
    /** When the scale bar owes its settle layout (Modeler's 150 ms), the redraw that lays it out. */
    private settleTimer: ReturnType<typeof setTimeout> | undefined;
    private readonly probe: HTMLSpanElement;
    private readonly front = new MeshLambertMaterial({ side: FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    private readonly back = new MeshLambertMaterial({ side: BackSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    /** Colored faces: a color per vertex, from the body's `colors`. */
    private readonly frontColored = new MeshLambertMaterial({ side: FrontSide, vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    /** How far edges show through faces in front of them (the list's largest `edgeLift`). */
    private readonly lift = { value: 0 };
    private readonly ink = lifted(new LineMaterial({ linewidth: penMmToCssPx(PEN.object) }), this.lift, 'ink');
    private readonly softInk = lifted(new LineMaterial({ linewidth: penMmToCssPx(PEN.hair) }), this.lift, 'soft');
    /** Technical's hard marks, widened toward their ends (contract §6; Modeler's VertexEmphasisEdges). */
    private readonly emphasisInk = lifted(new PerVertexWidthLineMaterial({ linewidth: penMmToCssPx(PEN.object) }), this.lift, 'emphasis');
    /** CAD's inks: a body's marks in its categorical color (§19 "Color by entity"), at the hairline. */
    private readonly entityInks = T.categorical.map((_, i) => lifted(new LineMaterial({ linewidth: HAIRLINE_CSS_PX }), this.lift, `entity-${i}`));
    /** Profiles of curved surfaces, at the object pen; under CAD, in the body's color. */
    private readonly profileInk = profiled(lifted(new LineMaterial({ linewidth: penMmToCssPx(PEN.object) }), this.lift, 'profile'), 'ink');
    private readonly profileEntityInks = T.categorical.map((_, i) => profiled(lifted(new LineMaterial({ linewidth: HAIRLINE_CSS_PX }), this.lift, `profile-entity-${i}`), `entity-${i}`));
    /**
     * How far intersection lines show through faces: a hair more than other
     * edges, since each lies along two faces at once and would otherwise
     * stipple where one of them is seen edge-on.
     */
    private readonly crossLift = { value: 0 };
    private readonly crossInk = lifted(new LineMaterial({ linewidth: penMmToCssPx(PEN.object) }), this.crossLift, 'cross');
    private readonly crossEmphasisInk = lifted(new PerVertexWidthLineMaterial({ linewidth: penMmToCssPx(PEN.object) }), this.crossLift, 'cross-emphasis');
    /** What the display list's triangles give, found once per list: each body's profile candidates and the intersections. */
    private derived: { list: DisplayList; profiles: (ProfileCandidates | null)[]; intersections: ReturnType<typeof polylinesAsEdges> | null } | null = null;
    /** The next slice of the intersection search under way. */
    private crossTimer: ReturnType<typeof setTimeout> | undefined;
    /** Diagrammatic's faces: the work's own color, unlit (contract §4.4). */
    private readonly flatFaces = new MeshBasicMaterial({ side: DoubleSide, vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    /** The display style set with {@link View3D.setDisplayStyle}, or null for the stage's own look. */
    private style: DisplayStyle | null = null;
    /** The display list's largest `edgeLift`. */
    private listLift = 0;
    /** Edges behind faces: drawn only where the depth test fails. */
    private readonly hiddenInk = (() => {
        const m = lifted(new LineMaterial({ linewidth: penMmToCssPx(PEN.hair), transparent: true, opacity: HIDDEN_OPACITY, depthWrite: false }), this.lift, 'hidden');
        m.depthFunc = GreaterDepth;
        return m;
    })();
    private readonly worldFrame: WorldFrame;
    /** A Context's own axes, drawn in its frame while one is set (Modeler's ContextAxes). */
    private contextAxes: WorldFrame | null = null;
    private readonly contextGroup = new Group();
    private localFrame: LocalFrame | null = null;
    /** CSS px the app's own islands cover at each edge; framing centers in the rest (§18, DR-037). */
    private insets: ViewInsets = { top: 0, right: 0, bottom: 0, left: 0 };
    private gizmo: OrientationGizmoHud | null = null;
    private viewName: ViewNameHud | null = null;
    private readonly selectInk = new LineMaterial({ linewidth: 3 });
    /** Line materials handed to the app by {@link lineMaterial}: sized with the view, disposed with it. */
    private readonly appInks: LineMaterial[] = [];
    private readonly selectFill = new MeshBasicMaterial({
        side: DoubleSide, transparent: true, opacity: 0.18, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    private readonly cleanup: (() => void)[] = [];
    private list: DisplayList = [];
    /** Whether a display list or {@link setBounds} has said where the model is (an empty view zooms without one). */
    private hasModel = false;
    /** Wheel zoom state kept between events (Modeler's catch: notches taken while parked). */
    private readonly wheelScene: WheelScene = { near: 0, bounds: null, parkedCredit: 0 };
    private readonly raycaster = new Raycaster();
    /** The mark at the pivot of an orbit in flight (Modeler's OrbitPivotMarker): a dot and a halo, a fixed size on screen. */
    private readonly pivotMark = new Group();
    private pivot: Vec3 | null = null;
    private cam: OrbitCamera;
    private floor: GroundFloor | null = null;
    private haze: HazeOptions | null = null;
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
     * paper light (a key offset from the eye and an even floor) and camera. The
     * stage does not pick them, bound them or dispose of them: call
     * {@link View3D.setBounds} for framing and {@link View3D.requestDraw}
     * after changing them.
     */
    readonly content = new Group();

    constructor(host: HTMLElement, opts: StageOptions = {}) {
        this.host = host;
        this.opts = { mac: MAC, ...opts };
        if (opts.paperKey) this.paperKey = opts.paperKey;
        this.worldFrame = new WorldFrame(opts.metersPerUnit ?? 1, opts.units ?? 'metric', () => this.requestDraw());
        if (opts.renderer) this.renderer = opts.renderer;
        else {
            const gl = new WebGLRenderer({ antialias: true, alpha: true });
            // The paper light draws a face at its color exactly: no tone mapping.
            gl.toneMapping = NoToneMapping;
            this.renderer = gl;
        }
        this.pixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
        this.renderer.setPixelRatio(this.pixelRatio);
        this.canvas = this.renderer.domElement;
        // The drawing buffer is sized in device pixels (`setSize(…, false)`): the canvas fills its host in
        // CSS pixels here, or a high-density screen would draw it twice the host's size.
        this.canvas.style.display = 'block';
        this.canvas.style.width = '100%';
        this.canvas.style.height = '100%';
        // Two fingers are always the camera, so the browser never pinch-zooms the page over the view. One
        // finger is the page's (a vertical scroll) unless it orbits here.
        this.canvas.style.touchAction = this.oneFinger() === 'orbit' ? 'none' : 'pan-y';
        // A view a keyboard can reach and a screen reader can name (WCAG 2.1.1, 4.1.2).
        this.canvas.tabIndex = 0;
        this.canvas.setAttribute('role', 'application');
        this.canvas.setAttribute('aria-roledescription', '3D view');
        this.canvas.setAttribute('aria-label', opts.label ?? '3D view');
        host.prepend(this.canvas);
        if (opts.originCatch !== false) {
            this.originMark = makeOriginMark();
            host.append(this.originMark);
        }
        this.probe = document.createElement('span');
        this.probe.hidden = true;
        host.append(this.probe);
        // three scales irradiance by the Lambert BRDF's 1/π, so π·f lights a face to fraction f of its color.
        this.scene = opts.scene ?? new Scene();
        this.three = this.perspective;
        this.house.name = 'view3d';
        // Z-up into a Y-up scene: (x, y, z) -> (x, z, -y), a quarter turn about x.
        if (opts.up === 'y') this.house.rotation.x = -Math.PI / 2;
        this.house.add(this.paperFloor, this.sun, this.ground, this.model, this.overlay, this.worldFrame.group, this.contextGroup, this.pivotMark);
        this.contextGroup.matrixAutoUpdate = false;
        this.pivotMark.visible = false;
        this.pivotMark.renderOrder = PIVOT_RENDER_ORDER;
        for (const [px, opacity, segments] of [[PIVOT_DOT_PX, 0.95, 16], [PIVOT_HALO_PX, 0.25, 24]] as const) {
            const mark = new Mesh(new SphereGeometry(1, segments, Math.round(segments * 0.75)), new MeshBasicMaterial({ transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false }));
            mark.scale.setScalar(px);
            mark.renderOrder = PIVOT_RENDER_ORDER - (px === PIVOT_HALO_PX ? 1 : 0);
            this.pivotMark.add(mark);
        }
        this.worldFrame.group.visible = opts.ground !== false;
        // The app's content is in the app's own axes, beside the house.
        this.scene.add(this.house, this.content);
        this.cam = this.framed(initialCamera(this.center, this.radius, this.aspect, undefined, opts.projection ?? 'parallel'));
        if (opts.gizmo !== true && opts.gizmo !== false && opts.viewName !== false) {
            if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
            this.viewName = new ViewNameHud(host, {
                label: () => viewNameLabel(this.cam),
                turnTo: (name) => this.grab(this.presetCamera(name)),
                projection: () => this.cam.projection,
                toggleProjection: () => this.grab(withProjection(this.cam, this.cam.projection === 'parallel' ? 'perspective' : 'parallel')),
            }, { top: GIZMO_TOP_PX, inset: GIZMO_RIGHT_PX, side: opts.gizmo === 'top-left' ? 'left' : 'right' });
        } else if (opts.gizmo === true) {
            // The retired gizmo (Modeler's OrientationGizmo), for an app that asks: in a Context it shows, and
            // turns to, the Context's axes (Modeler, ADR-044).
            const side = 'right';
            if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
            this.gizmo = new OrientationGizmoHud(host, {
                quaternion: () => this.house.quaternion.clone().invert().multiply(this.three.quaternion),
                position: () => new Vector3(...this.cam.eye),
                target: () => new Vector3(...this.cam.target),
                ccsToWcs: () => {
                    const f = this.localFrame;
                    return f
                        ? new Matrix4().makeBasis(new Vector3(...f.x), new Vector3(...f.y), new Vector3(...f.z)).setPosition(...f.origin)
                        : new Matrix4();
                },
                moveCamera: (p) => this.grab({ ...this.cam, eye: [p.x, p.y, p.z] }),
                requestView: (name) => this.grab(this.presetCamera(name)),
                toggleProjection: () => this.grab(withProjection(this.cam, this.cam.projection === 'parallel' ? 'perspective' : 'parallel')),
                perspective: () => this.cam.projection === 'perspective',
            }, { top: `${GIZMO_TOP_PX}px`, side, inset: `${GIZMO_RIGHT_PX}px`, stopViewEvents: true });
            this.gizmo.root.classList.add('view3d-gizmo');
            // A page without the House's icon-button rules still gets Modeler's 24 px buttons and 12 px icons.
            for (const b of this.gizmo.root.querySelectorAll<HTMLButtonElement>('[data-orientation-gizmo-button]')) {
                Object.assign(b.style, { width: '24px', height: '24px', display: 'grid', placeItems: 'center', padding: '0', border: '0', background: 'transparent', color: 'var(--black)', cursor: 'pointer' });
                b.querySelector('svg')?.setAttribute('width', '12');
                b.querySelector('svg')?.setAttribute('height', '12');
            }
            this.gizmo.root.style.zIndex = '1';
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
        this.listLift = Math.max(0, ...list.map((b) => b.edgeLift ?? 0));
        this.selected = null;
        this.hovered = null;
        const sphere = boundingSphere(boundsOf(list));
        this.center = sphere.center;
        this.radius = sphere.radius;
        this.liftEdges();
        this.hasModel = list.length > 0;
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
        this.hasModel = true;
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
        this.emphasisInk.color = css(T.ink);
        this.entityInks.forEach((m, i) => { m.color = css(T.categorical[i]); });
        this.profileInk.color = css(T.ink);
        this.crossInk.color = css(T.ink);
        this.crossEmphasisInk.color = css(T.ink);
        this.profileEntityInks.forEach((m, i) => { m.color = css(T.categorical[i]); });
        this.worldFrame.recolor(T.axes.map(css), css(T.ink), paper);
        this.contextAxes?.recolor(T.axes.map(css), css(T.ink), paper);
        this.selectInk.color = css(T.selection);
        this.selectFill.color = css(T.selection);
        for (const m of this.pivotMark.children) ((m as Mesh).material as MeshBasicMaterial).color = css(T.selection);
        // Face colors are baked into the faces: re-read them.
        if (this.list.some((b) => b.faces?.colors || b.faces?.rgb) || this.style?.faces === 'authored') this.rebuild();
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

    /**
     * Keep every move a person makes above a map's ground: no orbit under it,
     * no perspective eye through a hillside (`groundFloor.ts`). Null lifts it.
     * An app's own `camera = ...` is not held to it.
     */
    setFloor(floor: GroundFloor | null): void {
        this.floor = floor;
    }

    /**
     * Fade the world to `color` with distance (haze.ts): from `start` to `end`
     * times the eye's distance from its target, so a low view's far ground and
     * the edge of the data are lost in it while a view from overhead stays
     * clear. Sets the scene's fog, the app's scene included when it passed one,
     * and turns fog on for the stage's app inks ({@link lineMaterial}); `null`
     * takes it off.
     */
    setHaze(haze: HazeOptions | null): void {
        this.haze = haze;
        if (!haze) {
            if (this.scene.fog instanceof Fog) this.scene.fog = null;
        } else if (this.scene.fog instanceof Fog) {
            this.scene.fog.color = new Color(haze.color);
        } else {
            this.scene.fog = new Fog(new Color(haze.color), 1, 2);
        }
        for (const m of this.appInks) { m.fog = !!haze; m.needsUpdate = true; }
        this.requestDraw();
    }

    /**
     * Over a floor with terrain, the near plane comes in with the eye's height
     * above the ground: half of it (at least 10 cm), so an eye a few meters up
     * does not clip the ground in front of it. Infinity otherwise.
     */
    private floorNear(): number {
        const h = this.floor?.heightAt?.(this.cam.eye[0], this.cam.eye[1]);
        if (h === null || h === undefined) return Infinity;
        return Math.max(0.1, (this.cam.eye[2] - h) / 2);
    }

    /**
     * Run a view command (§20 *Keyboard*): from the view's own keys, or from
     * an app's action registry (`VIEW_KEY_ACTIONS`). Arrows orbit
     * {@link VIEW_KEY_ORBIT_DEG} a press (pan in a `flatView`), a pan moves a
     * tenth of the view, a zoom is one wheel notch about the center. A move
     * the person made, like a drag: it stops the spin.
     */
    command(command: ViewKeyCommand): boolean {
        if (command === 'fit') { this.fit(); this.opts.onGrab?.(); return true; }
        const { width, height } = this.viewport;
        if (!(width > 0 && height > 0)) return false;
        const flat = this.opts.flatView ?? false;
        const px = (VIEW_KEY_ORBIT_DEG / 360) * height;
        const sx = VIEW_KEY_PAN_FRACTION * width;
        const sy = VIEW_KEY_PAN_FRACTION * height;
        const cam = this.cam;
        switch (flat ? command.replace('orbit-', 'pan-') : command) {
            case 'orbit-left': this.grab(orbitBy(cam, -px, 0, height)); return true;
            case 'orbit-right': this.grab(orbitBy(cam, px, 0, height)); return true;
            case 'orbit-up': this.grab(orbitBy(cam, 0, -px, height)); return true;
            case 'orbit-down': this.grab(orbitBy(cam, 0, px, height)); return true;
            case 'pan-left': this.grab(panBy(cam, sx, 0, height)); return true;
            case 'pan-right': this.grab(panBy(cam, -sx, 0, height)); return true;
            case 'pan-up': this.grab(panBy(cam, 0, sy, height)); return true;
            case 'pan-down': this.grab(panBy(cam, 0, -sy, height)); return true;
            case 'zoom-in': this.grab(zoomAt(cam, [0, 0], 1, this.aspect)); return true;
            case 'zoom-out': this.grab(zoomAt(cam, [0, 0], -1, this.aspect)); return true;
            default: return false;
        }
    }

    /** A move the person made: it stops the spin and is reported to `onGrab`. `fallbacks` are gentler moves to try where the floor refuses it. */
    private originMark: HTMLElement | null = null;

    private grab(next: OrbitCamera, fallbacks?: () => OrbitCamera[]): void {
        if (this.spinOn) this.spinning = false;
        if (this.floor) next = constrainToFloor(this.cam, next, this.floor, fallbacks ? fallbacks() : []);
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
            // The eye goes round counterclockwise seen from above (a drag left), as it always has.
            if (dt > 0) this.camera = orbitBy(this.cam, -h * (this.spinRate / 60000) * dt, 0, h);
            this.spinFrame = requestAnimationFrame(step);
        };
        this.spinFrame = requestAnimationFrame(step);
    }

    /** World units per CSS pixel at the target (for a scale bar). */
    get worldPerPixel(): number {
        return worldPerPixel(this.cam, this.viewport.height);
    }

    /** Frame the whole model from where the camera looks now (Modeler's zoom extents). */
    fit(): void {
        this.camera = this.framed(this.cam);
    }

    /** Look from a preset; every preset but Iso is parallel. */
    setView(name: ViewPresetName): void {
        this.camera = this.presetCamera(name);
    }

    /**
     * CSS px along the view's right edge that the app's own floating panel
     * covers (0: none, or folded). Shorthand for {@link setInsets} with the
     * right edge only.
     */
    setInset(right: number): void {
        this.setInsets({ ...this.insets, right: Math.max(0, right) });
    }

    /**
     * CSS px the app's floating islands (header, rail, panel, footer) cover
     * at each edge. Fit and the views then frame the model in the part of the
     * view left clear (HOUSE_STYLE §18, DR-037), as Modeler does. The camera
     * does not move until the next fit.
     */
    setInsets(insets: Partial<ViewInsets>): void {
        const clean = (n: number | undefined) => Math.max(0, Number.isFinite(n) ? (n as number) : 0);
        this.insets = { top: clean(insets.top), right: clean(insets.right), bottom: clean(insets.bottom), left: clean(insets.left) };
    }

    /** `cam`'s look at the model, framed in the clear region; an empty view stands Modeler's 17.3 m from the origin. */
    private framed(cam: OrbitCamera, from?: Vec3): OrbitCamera {
        const metersPerUnit = this.opts.metersPerUnit ?? 1;
        return this.hasModel
            ? fitInClearRegion(cam, this.center, this.radius, this.viewport, this.insets, { from })
            : fitInClearRegion(cam, [0, 0, 0], null, this.viewport, this.insets, { from, emptyDistance: EMPTY_DISTANCE_M / metersPerUnit });
    }

    /**
     * A preset's camera (every preset but Iso parallel), framed in the clear
     * region. In a Context the preset is the Context's: Front looks along its
     * own +Y (Modeler, ADR-044).
     */
    private presetCamera(name: ViewPresetName): OrbitCamera {
        const preset = VIEW_PRESETS[name];
        const f = this.localFrame;
        const from = f ? dirOutOf(f, preset.from) : preset.from;
        const up = f ? dirOutOf(f, preset.up) : preset.up;
        const turned = withProjection({ ...this.cam, poleUp: up }, name === 'iso' ? this.cam.projection : 'parallel');
        return this.framed(turned, from);
    }

    /**
     * Enter a Context: draw its own lettered axes in `frame` (house Z-up
     * axes; null leaves it), turn the gizmo and the views to that frame, and
     * recede the world axes and the grid to {@link CONTEXT_RECEDE_OPACITY},
     * as Modeler does inside a Context (ADR-044, ADR-099 D3).
     */
    setContextFrame(frame: LocalFrame | null): void {
        this.localFrame = frame;
        if (frame && !this.contextAxes) {
            this.contextAxes = new WorldFrame(this.opts.metersPerUnit ?? 1, this.opts.units ?? 'metric', () => this.requestDraw());
            this.contextAxes.setParts({ scaleBar: false });
            this.contextAxes.setResolution(this.viewport.width, this.viewport.height);
            this.contextGroup.add(this.contextAxes.group);
            this.recolor();
        }
        if (frame) {
            const [o, x, y, z] = [frame.origin, frame.x, frame.y, frame.z];
            this.contextGroup.matrix.set(x[0], y[0], z[0], o[0], x[1], y[1], z[1], o[1], x[2], y[2], z[2], o[2], 0, 0, 0, 1);
            this.contextGroup.matrixWorldNeedsUpdate = true;
            this.contextAxes!.setReach(this.radius);
        }
        this.contextGroup.visible = frame !== null;
        const recede = frame ? CONTEXT_RECEDE_OPACITY : 1;
        this.worldFrame.setOpacity(recede);
        this.groundMaterial.uniforms.uOpacity.value = recede;
        this.requestDraw();
    }

    setProjection(projection: Projection): void {
        this.camera = withProjection(this.cam, projection);
    }

    /** World units a CSS pixel spans at `p`'s depth. */
    private pixelAt(p: Vec3): number {
        const c = this.cam;
        if (c.projection === 'parallel') return worldPerPixel(c, this.viewport.height);
        const depth = Math.max(dot(sub(p, c.eye), basis(c).forward), 1e-9);
        return this.viewport.height > 0 ? (2 * depth * Math.tan((c.fov * Math.PI) / 360)) / this.viewport.height : 1;
    }

    /**
     * Start an orbit at (`x`, `y`) CSS px: pick the pivot (the app's
     * selection unless Alt, else the model under the cursor, else the
     * model's depth), put the target on the view axis at its depth, and
     * show its mark.
     */
    private beginOrbit(x: number, y: number, alt: boolean): void {
        const pivot = resolveOrbitPivot(this.cam, toNdc(x, y, this.viewport), this.aspect, {
            selectionCenter: this.opts.selectionCenter?.() ?? null,
            ignoreSelection: alt,
            hit: (ray) => this.firstSurface(ray),
            extentsCenter: this.hasModel ? this.center : null,
        });
        this.pivot = pivot;
        this.camera = reseatTarget(this.cam, pivot);
        this.pivotMark.visible = true;
        this.requestDraw();
    }

    private endOrbit(): void {
        if (!this.pivot) return;
        this.pivot = null;
        this.pivotMark.visible = false;
        this.requestDraw();
    }

    /**
     * What the wheel zooms toward: the model's bounds and the first surface
     * along a ray, from the display list's faces and the meshes the app put
     * in {@link content}, whichever is nearer.
     */
    private zoomScene(): WheelScene {
        const w = this.wheelScene;
        const d = distance(this.cam);
        w.near = Math.min(clipPlanes(this.radius).near, d / 100);
        w.bounds = this.hasModel ? { center: this.center, radius: this.radius } : null;
        w.hit = (ray) => this.firstSurface(ray);
        return w;
    }

    /** Distance along `ray` (house axes) to the first face of the model, or null. */
    private firstSurface(ray: Ray): number | null {
        const listHit = pickFace(this.list, ray)?.distance ?? null;
        let contentHit: number | null = null;
        const surfaces = this.contentSurfaces();
        if (surfaces.length) {
            this.raycaster.set(new Vector3(...this.toScene(ray.origin)), new Vector3(...this.toScene(ray.direction)));
            const hit = this.raycaster.intersectObjects(surfaces, false)[0];
            if (hit) contentHit = hit.distance;
        }
        if (listHit === null) return contentHit;
        return contentHit === null ? listHit : Math.min(listHit, contentHit);
    }

    /**
     * The app's surfaces the wheel and an orbit's pivot read: every shown
     * mesh in {@link content}, or, when the app passed its own `scene`,
     * everything in it beside the house. Lines are not surfaces: a fat
     * line's raycast also needs a camera and throws without one, which
     * stopped every wheel zoom and orbit in a scene with drawn edges.
     */
    private contentSurfaces(): Mesh[] {
        const out: Mesh[] = [];
        const roots = this.opts.scene ? this.scene.children.filter((o) => o !== this.house) : [this.content];
        for (const root of roots) {
            root.traverseVisible((o) => {
                if (!(o instanceof Mesh) || isLine(o) || !shown(o)) return;
                out.push(o);
            });
        }
        return out;
    }

    /** What is under (`x`, `y`) CSS px from the canvas's top left. */
    pick(x: number, y: number): DisplayHit | null {
        return pickAt(this.list, this.cam, this.viewport, x, y, { showSoft: this.showSoft });
    }

    /** A point or direction from the house's Z-up axes into the scene's (the identity unless `up` is `'y'`). */
    toScene(v: Vec3): Vec3 {
        return this.opts.up === 'y' ? [v[0], v[2], -v[1]] : [v[0], v[1], v[2]];
    }

    /** A point or direction from the scene's axes into the house's Z-up ones. */
    fromScene(v: Vec3): Vec3 {
        return this.opts.up === 'y' ? [v[0], -v[2], v[1]] : [v[0], v[1], v[2]];
    }

    /** The three.js camera of the last draw, in the scene's axes (for an app's sprites, read-backs and passes). */
    get threeCamera(): PerspectiveCamera | OrthographicCamera {
        return this.three;
    }

    /**
     * Show or hide parts of the world frame (all shown by default), as a
     * display style asks: the grid, the lettered axes with the origin, and
     * the ground scale bar.
     */
    setFrame(parts: { grid?: boolean; axes?: boolean; scaleBar?: boolean }): void {
        if (parts.grid !== undefined) this.ground.visible = parts.grid;
        this.worldFrame.setParts(parts);
        this.requestDraw();
    }

    /**
     * Draw in one of the canonical display styles (HOUSE_STYLE §19, the
     * Display Style Contract), as Modeler's viewport does, or `null` for the
     * stage's own look (the default: lit face colors, plain pens). A style
     * sets the pens (CAD: a one-pixel hairline), Technical's widened line
     * ends, Sketching's hand-drawn strokes, CAD's color by entity (one
     * categorical color per body), the faces (paper, ignoring stored colors;
     * Diagrammatic: the work's own color, unlit) and which parts of the
     * world frame show. Its colors are House tokens and follow the theme.
     */
    setDisplayStyle(style: DisplayStyle | null): void {
        this.style = style;
        const object = style ? objectStrokeCssPx(style) : penMmToCssPx(PEN.object);
        const hair = style ? (style.pen ? penMmToCssPx(style.pen.hair) : HAIRLINE_CSS_PX) : penMmToCssPx(PEN.hair);
        this.ink.linewidth = object;
        this.emphasisInk.linewidth = object;
        this.profileInk.linewidth = object;
        this.crossInk.linewidth = object;
        this.crossEmphasisInk.linewidth = object;
        this.softInk.linewidth = hair;
        this.hiddenInk.linewidth = hair;
        this.setFrame({ grid: style?.grid ?? true, axes: style?.axes ?? true, scaleBar: style ? style.grid && style.scaleBar : true });
        this.liftEdges();
        this.rebuild();
        this.requestDraw();
    }

    /**
     * How far edges show through faces: the list's `edgeLift`, or under a
     * wobble its roughness, so a hand-drawn mark that dips behind its own
     * face still shows (Modeler's sketchLift).
     */
    private liftEdges(): void {
        const wobble = this.style?.wobble;
        this.lift.value = Math.max(this.listLift, wobble ? wobble.roughness / (this.opts.metersPerUnit ?? 1) : 0);
        this.crossLift.value = this.lift.value + this.radius * CROSS_LIFT;
    }

    /** The display style set with {@link setDisplayStyle}, or null. */
    get displayStyle(): DisplayStyle | null {
        return this.style;
    }

    /**
     * Turn the stage's paper light (an even floor and a key offset from the eye) on
     * or off (default on), for an app whose world brings lights of its own.
     */
    setPaperLight(on: boolean): void {
        this.paperFloor.visible = on;
        this.sun.visible = on;
        this.requestDraw();
    }

    /**
     * Where the paper light's key stands, as an offset from the line of sight
     * (default {@link DEFAULT_PAPER_KEY}: 30° left, 45° up, so top, left and
     * right faces take three tones). {@link HEADLIGHT_PAPER_KEY} puts it back
     * at the eye.
     */
    setPaperKey(offset: PaperKeyOffset): void {
        this.paperKey = offset;
        this.requestDraw();
    }

    /** The paper light's key offset ({@link setPaperKey}). */
    get paperKeyOffset(): PaperKeyOffset {
        return this.paperKey;
    }

    /**
     * Light the view by daylight instead of the paper light: an even floor
     * and a sun at `sun.azimuth`, `sun.elevation` (degrees), casting hard
     * shadows. Below the horizon the sun is out and every face takes the
     * floor alone. `null` goes back to the paper light. The shadow map
     * follows the view, centered on the target and only as wide as the
     * ground in view, so its texels stay small at any zoom and a low sun's
     * long shadow keeps a hard edge. An app that passes its own renderer
     * gets its shadow map turned on here.
     */
    setSun(sun: SunLight | null): void {
        this.daySun = sun;
        if (!sun) {
            this.house.remove(this.daylight, this.daylight.target);
            this.daylight.visible = false;
            this.daylight.castShadow = false;
            this.paperFloor.intensity = Math.PI * PAPER_FACE_FLOOR;
            this.sun.visible = this.paperFloor.visible;
            this.requestDraw();
            return;
        }
        const shadows = sun.shadows !== false;
        // In the house only while it shines, so the paper light's switch never meets it.
        if (!this.daylight.parent) this.house.add(this.daylight, this.daylight.target);
        this.sun.visible = false;
        this.paperFloor.visible = true;
        this.paperFloor.intensity = Math.PI * (sun.floor ?? DAY_FLOOR);
        this.daylight.intensity = Math.PI * (sun.key ?? DAY_KEY);
        this.daylight.visible = sun.elevation > 0;
        this.daylight.castShadow = shadows;
        if (shadows) {
            const size = sun.mapSize ?? 4096;
            if (this.daylight.shadow.mapSize.x !== size) {
                this.daylight.shadow.mapSize.set(size, size);
                this.daylight.shadow.map?.dispose();
                this.daylight.shadow.map = null;
            }
            const map = (this.renderer as Partial<WebGLRenderer>).shadowMap;
            if (map && !map.enabled) {
                map.enabled = true;
                if (!this.opts.renderer) map.type = PCFShadowMap;
                map.needsUpdate = true;
            }
            for (const mesh of this.model.children) { mesh.castShadow = true; mesh.receiveShadow = true; }
        }
        this.requestDraw();
    }

    /** The daylight of {@link setSun}, or null under the paper light. */
    get daylightSun(): SunLight | null {
        return this.daySun;
    }

    /** Stand the sun over the target and fit its shadow map to the ground in view. */
    private placeDaylight(): void {
        const sun = this.daySun;
        if (!sun || !this.daylight.visible) return;
        const az = sun.azimuth * Math.PI / 180, el = sun.elevation * Math.PI / 180;
        const dir: Vec3 = [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
        const t = this.cam.target;
        const reach = 2.5 * this.radius;
        this.daylight.target.position.set(...t);
        this.daylight.position.set(t[0] + dir[0] * reach, t[1] + dir[1] * reach, t[2] + dir[2] * reach);
        const { width, height } = this.viewport;
        const half = Math.min(Math.max(this.worldPerPixel * Math.max(width, height) / 2 * 1.25, this.radius * 0.05), this.radius * 1.2);
        const c = this.daylight.shadow.camera;
        if (Math.abs(c.right - half) > half * 0.01 || c.far !== reach + 2 * this.radius) {
            Object.assign(c, { left: -half, right: half, top: half, bottom: -half, near: reach * 0.02, far: reach + 2 * this.radius });
            c.updateProjectionMatrix();
        }
        // Acne off without lifting shadows off their feet: a bias of a few texels, in the model's own size.
        this.daylight.shadow.normalBias = this.radius * 3e-4;
        this.daylight.shadow.bias = -0.0004;
    }

    dispose(): void {
        cancelAnimationFrame(this.frame);
        cancelAnimationFrame(this.hoverFrame);
        this.spinOn = false;
        cancelAnimationFrame(this.spinFrame);
        for (const off of this.cleanup) off();
        clearTimeout(this.settleTimer);
        clearTimeout(this.crossTimer);
        for (const group of [this.model, this.overlay, this.ground]) disposeChildren(group);
        this.groundMaterial.dispose();
        for (const m of [this.front, this.frontColored, this.back, this.ink, this.softInk, this.hiddenInk, this.emphasisInk, ...this.entityInks, this.profileInk, ...this.profileEntityInks, this.crossInk, this.crossEmphasisInk, this.flatFaces, this.selectInk, this.selectFill, ...this.appInks]) m.dispose();
        this.worldFrame.dispose();
        this.daylight.shadow.map?.dispose();
        this.contextAxes?.dispose();
        this.gizmo?.dispose();
        this.viewName?.dispose();
        this.scene.remove(this.house, this.content);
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
        for (const m of [this.ink, this.softInk, this.hiddenInk, this.emphasisInk, ...this.entityInks, this.profileInk, ...this.profileEntityInks, this.crossInk, this.crossEmphasisInk, this.selectInk, ...this.appInks]) m.resolution.set(width, height);
        this.worldFrame.setResolution(width, height);
        this.contextAxes?.setResolution(width, height);
        this.opts.onResize?.(width, height);
        this.requestDraw();
    }

    /**
     * A line material for the app's own {@link content} (a tileset's edges, a
     * map's curbs) drawn with the stage's pen: widths in millimeters of the
     * house pens (`object` by default), kept at the view's resolution, and
     * lifted toward the eye by `lift` world units so an edge that lies on a
     * face wins the depth test without a polygon offset. The view disposes it.
     */
    lineMaterial(opts: { color?: Color | string | number; pen?: keyof typeof PEN | number; lift?: number; opacity?: number } = {}): LineMaterial {
        const pen = typeof opts.pen === 'number' ? opts.pen : PEN[opts.pen ?? 'object'] ?? PEN.object;
        const translucent = opts.opacity !== undefined && opts.opacity < 1;
        const m = new LineMaterial({ linewidth: penMmToCssPx(pen), transparent: translucent, opacity: opts.opacity ?? 1 });
        if (opts.color !== undefined) m.color = new Color(opts.color);
        const lift = { value: opts.lift ?? 0 };
        if (lift.value > 0) lifted(m, lift, `app-${this.appInks.length}`);
        const { width, height } = this.viewport;
        m.resolution.set(width, height);
        m.fog = !!this.haze;
        this.appInks.push(m);
        return m;
    }

    /** Draw on the next frame (after changing {@link content}); several calls in one frame draw once. */
    requestDraw(): void {
        if (this.frame || typeof requestAnimationFrame === 'undefined') return;
        this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
    }

    /** Draw now (normally the stage draws itself on the next frame after a change). */
    draw(): void {
        const three = this.syncCamera();
        // The key turns with the camera at an offset from the eye (paperKey.ts), in the house's own
        // (Z-up) space. A directional light aims at its target (the house origin), so only its
        // direction counts: the target-to-key direction, whatever the target.
        this.sun.position.set(...paperKeyDirection(this.cam.eye, this.cam.target, this.cam.poleUp, this.paperKey));
        this.placeDaylight();
        if (this.groundMesh && this.ground.visible) {
            this.groundMaterial.uniforms.uHideAxes.value = this.worldFrame.group.visible && this.worldFrame.showsAxes ? 1 : 0;
            updateGroundGridView(this.groundMaterial, this.cam, this.aspect, three.far, this.pixelRatio);
        }
        if (this.worldFrame.group.visible) {
            // The scale bar holds still while the camera moves and lays out once it rests (Modeler).
            const settleIn = this.worldFrame.update(three, this.viewport, performance.now());
            if (this.localFrame && this.contextAxes) this.contextAxes.update(three, this.viewport);
            if (settleIn !== null) {
                clearTimeout(this.settleTimer);
                this.settleTimer = setTimeout(() => this.requestDraw(), settleIn);
            }
        }
        this.gizmo?.update();
        this.viewName?.update();
        if (this.originMark) placeOriginMark(this.originMark, originCatch(this.cam, this.viewport, this.insets));
        if (this.pivot) {
            this.pivotMark.position.set(...this.pivot);
            this.pivotMark.scale.setScalar(this.pixelAt(this.pivot));
        }
        this.renderer.render(this.scene, three);
        this.opts.onDraw?.(this.renderer, three);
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
            Object.assign(three, { fov: c.fov, aspect: this.aspect, near: Math.min(clip.near, d / 100, this.floorNear()), far });
        }
        three.position.set(...this.toScene(c.eye));
        three.up.set(...this.toScene(up));
        three.lookAt(...this.toScene(c.target));
        this.three = three;
        if (this.haze && this.scene.fog instanceof Fog) Object.assign(this.scene.fog, hazeRange(d, this.haze));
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
        const derived = this.derivedEdges();
        this.list.forEach((body, index) => {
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
                const law = this.style?.faces;
                // Paper styles draw paper whatever the work stores; Diagrammatic draws its colors unlit.
                const colors = law === 'paper' ? null
                    : law === 'authored' ? (entity ? this.faceColors(tokens, own, entity) : null)
                    : (tokens || own) && entity ? this.faceColors(tokens, own, entity) : null;
                if (law === 'authored') {
                    if (geometry.index) geometry = geometry.toNonIndexed();
                    const triangles = geometry.getAttribute('position').count / 3;
                    const paper = this.front.color;
                    const rgb = new Float32Array(triangles * 9);
                    for (let t = 0; t < triangles; t++) for (let k = 0; k < 3; k++) (colors?.[t] ?? paper).toArray(rgb, t * 9 + k * 3);
                    geometry.setAttribute('color', new BufferAttribute(rgb, 3));
                    this.model.add(new Mesh(geometry, this.flatFaces));
                } else {
                if (colors) {
                    // A vertex shared by faces of two colors needs a copy for each: one per triangle corner.
                    if (geometry.index) geometry = geometry.toNonIndexed();
                    const rgb = new Float32Array(colors.length * 9);
                    colors.forEach((c, t) => { for (let k = 0; k < 3; k++) c.toArray(rgb, t * 9 + k * 3); });
                    geometry.setAttribute('color', new BufferAttribute(rgb, 3));
                }
                const faces = [new Mesh(geometry, colors ? this.frontColored : this.front), new Mesh(geometry, this.back)];
                if (this.daylight.castShadow) for (const m of faces) { m.castShadow = true; m.receiveShadow = true; }
                this.model.add(...faces);
                }
            }
            if (body.edges) this.addEdges(body.edges, index, dash);
            const profile = derived.profiles[index];
            if (profile && profile.positions.length > 0) this.addProfile(profile, index);
        });
        if (derived.intersections && derived.intersections.kinds.length > 0) this.addEdges(derived.intersections, -1, dash, { ink: this.crossInk, emphasis: this.crossEmphasisInk });
        this.worldFrame.setReach(this.radius);
        this.rebuildGround();
        this.rebuildOverlay();
    }

    /**
     * The profile candidates and intersections of the display list, found
     * once per list (a style or theme change reuses them).
     */
    private derivedEdges(): NonNullable<View3D['derived']> {
        if (this.derived?.list === this.list) return this.derived;
        const profiles = this.opts.profileEdges === false ? [] : this.list.map((b) => (b.faces ? profileCandidates(b.faces, b.edges) : null));
        const derived = { list: this.list, profiles, intersections: null };
        this.derived = derived;
        clearTimeout(this.crossTimer);
        if (this.opts.intersectionEdges !== false) {
            const search = intersectionSearch(this.list);
            const slice = (): void => {
                const until = performance.now() + CROSS_SLICE_MS;
                for (;;) {
                    const step = search.next();
                    if (step.done) {
                        if (this.derived !== derived || step.value.length === 0) return;
                        this.derived = { ...derived, intersections: polylinesAsEdges(step.value) };
                        this.rebuild();
                        this.requestDraw();
                        return;
                    }
                    if (performance.now() > until) break;
                }
                this.crossTimer = setTimeout(slice, 0);
            };
            this.crossTimer = setTimeout(slice, 0);
        }
        return derived;
    }

    /** A body's profile candidates, drawn where the shader finds them on the profile. */
    private addProfile(profile: ProfileCandidates, index: number): void {
        const geometry = new LineSegmentsGeometry();
        geometry.setPositions(profile.positions);
        const normals = new InstancedInterleavedBuffer(profile.normals, 6, 1);
        geometry.setAttribute('instanceNormal0', new InterleavedBufferAttribute(normals, 3, 0));
        geometry.setAttribute('instanceNormal1', new InterleavedBufferAttribute(normals, 3, 3));
        const material = this.style?.inkPolicy === 'entity' ? this.profileEntityInks[index % this.profileEntityInks.length] : this.profileInk;
        this.model.add(new LineSegments2(geometry, material));
    }

    /** A body's edges, inked in the display style (or the stage's own pens). */
    private addEdges(edges: DisplayEdges, index: number, dash: number, pens?: { ink: LineMaterial; emphasis: LineMaterial }): void {
        const style = this.style;
        const styled = style && (style.wobble || style.vertexEmphasis)
            ? styledStrokes(edges.positions, edges.kinds, edges.entity, style, { dash, objectPenPx: objectStrokeCssPx(style), metersPerUnit: this.opts.metersPerUnit })
            : { ...edgeStrokes(edges.positions, edges.kinds, dash), inkWidths: null };
        const { ink, soft, inkWidths } = styled;
        const entityInk = style?.inkPolicy === 'entity' && index >= 0 ? this.entityInks[index % this.entityInks.length] : null;
        if (this.opts.hiddenEdges) {
            const hidden = hiddenStrokes(edges.positions, edges.kinds, dash);
            if (hidden.length > 0) {
                const lines = this.lines(hidden, this.hiddenInk);
                lines.renderOrder = 1; // after the faces, so the depth it tests against is theirs
                this.model.add(lines);
            }
        }
        if (ink.length > 0) {
            if (inkWidths) {
                const geometry = new PerVertexWidthLineGeometry();
                geometry.setPositions(ink);
                geometry.setWidths(inkWidths);
                this.model.add(new LineSegments2(geometry, pens?.emphasis ?? this.emphasisInk));
            } else this.model.add(this.lines(ink, entityInk ?? pens?.ink ?? this.ink));
        }
        if (soft.length > 0) {
            const lines = this.lines(soft, entityInk ?? this.softInk);
            lines.visible = this.showSoft;
            this.softLines.push(lines);
            this.model.add(lines);
        }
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
    /**
     * The ground grid: Modeler's scale-adaptive shader grid (`groundGrid.ts`),
     * one plane that follows the view, in the cell and section inks. Built
     * once; this re-reads its colors and its ladder.
     */
    private rebuildGround(): void {
        if (this.opts.ground === false) return;
        if (!this.groundMesh) {
            this.groundMesh = new Mesh(new PlaneGeometry(2, 2), this.groundMaterial);
            this.groundMesh.frustumCulled = false;
            this.groundMesh.raycast = groundGridRaycast;
            this.groundMesh.renderOrder = -1;
            this.ground.add(this.groundMesh);
        }
        setGroundGridUnits(this.groundMaterial, this.opts.units ?? 'metric', this.opts.metersPerUnit ?? 1);
        // A token with alpha is ink laid over the field the grid lies on, mixed in sRGB as Modeler
        // mixes it (inkOverField: --grid-minor over --bg-canvas is #c1c1c1 in light).
        const field = token(this.probe, T.field).color.getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
        const over = (name: string): Color => {
            const { color, alpha } = token(this.probe, name);
            const c = color.getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
            const mix = (a: number, b: number): number => a * alpha + b * (1 - alpha);
            return new Color().setRGB(mix(c.r, field.r), mix(c.g, field.g), mix(c.b, field.b), SRGBColorSpace);
        };
        (this.groundMaterial.uniforms.uCellColor.value as Color).copy(over(T.gridMinor));
        (this.groundMaterial.uniforms.uSectionColor.value as Color).copy(over(T.gridMajor));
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

    private touchOptions(): TouchCameraOptions {
        return {
            model: this.opts.touchCamera ?? getTouchCameraModel(),
            flatView: this.opts.flatView ?? false,
            scene: this.zoomScene(),
            // As Modeler's fingers: the orbit turns about what is under them when it starts.
            orbitPivot: (x, y) => resolveOrbitPivot(this.cam, toNdc(x, y, this.viewport), this.aspect, {
                selectionCenter: this.opts.selectionCenter?.() ?? null,
                hit: (ray) => this.firstSurface(ray),
                extentsCenter: this.hasModel ? this.center : null,
            }),
        };
    }

    private oneFinger(): 'orbit' | 'none' {
        return this.opts.oneFinger ?? (this.opts.leftOrbits !== false && !isEmbedded() ? 'orbit' : 'none');
    }

    private local(e: { clientX: number; clientY: number }): { x: number; y: number } {
        const r = this.canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    private listen(): void {
        const canvas = this.canvas;
        if (this.opts.keyboard !== false) {
            this.on(canvas, 'keydown', (e) => {
                const command = viewKeyCommand(e, this.opts.flatView ?? false);
                if (command && this.command(command)) e.preventDefault();
            });
        }
        const mac = this.opts.mac ?? false;
        let drag: { id: number; button: number; action: CameraAction | null; x0: number; y0: number; x: number; y: number; moved: boolean; alt?: boolean } | null = null;
        let lastMiddle: { at: number; x: number; y: number } | null = null;

        // Fingers: one is a tap (a pick) or, on a view-only page, an orbit; two or more are the camera.
        const fingers = new Map<number, Finger>();
        const touch = new TouchCamera();
        const touchPoints = (): Finger[] => [...fingers].map(([id, f]) => ({ x: f.x, y: f.y, id }));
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
            drag = { id: e.pointerId, button: e.button, action, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, alt: e.altKey };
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
            if (!drag.moved) {
                // The press becomes a camera move: an orbit picks its pivot where the press was (Modeler).
                const at = this.local({ clientX: drag.x0, clientY: drag.y0 });
                if (drag.action === 'orbit') this.beginOrbit(at.x, at.y, drag.alt ?? false);
                canvas.style.cursor = drag.action ? CAMERA_CURSORS[drag.action] ?? '' : '';
            }
            drag.moved = true;
            drag.x = e.clientX;
            drag.y = e.clientY;
            if (drag.action === 'orbit' && this.pivot) { const p = this.pivot; this.grab(orbitAbout(this.cam, p, dx, dy, this.viewport.height), () => [orbitAbout(this.cam, p, dx, 0, this.viewport.height)]); }
            else if (drag.action) this.grab(applyDrag(this.cam, drag.action, dx, dy, this.viewport));
        });
        const release = (e: PointerEvent): void => {
            if (e.pointerType === 'touch' && fingers.delete(e.pointerId)) {
                // Fewer fingers start a new reading, so the camera does not jump; the last lift ends it.
                if (fingers.size >= 2) touch.move(this.cam, touchPoints(), this.viewport, this.touchOptions());
                else touch.reset();
            }
            if (!drag || e.pointerId !== drag.id) return;
            const click = !drag.moved && drag.button === 0 && !isSecondaryPress(0, e.ctrlKey, mac);
            if (drag.moved) { this.endOrbit(); canvas.style.cursor = ''; }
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
                this.grab(this.framed(this.cam));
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
        const wheelMode = this.opts.wheel ?? 'always';
        const scrollZooms = this.opts.scrollZooms ?? this.opts.leftOrbits !== false;
        let armed = false;
        let swipeTimer: ReturnType<typeof setTimeout> | 0 = 0;
        let cursorTimer: ReturnType<typeof setTimeout> | undefined;
        this.cleanup.push(() => { if (swipeTimer) clearTimeout(swipeTimer); clearTimeout(cursorTimer); });
        this.on(canvas, 'pointerdown', () => { armed = true; });
        this.on(canvas, 'pointerleave', () => { armed = false; });
        this.on(canvas, 'wheel', (e) => {
            // Not yet pressed: let the page scroll, but never let a pinch zoom the page.
            if (wheelMode === 'after-press' && !armed && !e.ctrlKey) return;
            e.preventDefault();
            const { x, y } = this.local(e);
            const pinned = getPointingDevice();
            let source = classifyWheel(e, e.timeStamp || performance.now(), stream, pinned);
            // A view-only view does not guess: a scroll is a zoom, whatever sent it (scrollZooms).
            if (scrollZooms && pinned === 'auto' && source === 'trackpad' && !e.shiftKey && !e.metaKey) source = 'mouse';
            const action = resolveWheelAction(source, e, { flatView: this.opts.flatView ?? false });
            if (action === 'orbit') {
                // A trackpad swipe orbits about one pivot a stream, as a drag does (Modeler).
                if (!swipeTimer) this.beginOrbit(x, y, false);
                else clearTimeout(swipeTimer);
                swipeTimer = setTimeout(() => { swipeTimer = 0; this.endOrbit(); }, STREAM_GAP_MS);
                if (this.pivot) { const p = this.pivot; this.grab(orbitAbout(this.cam, p, -e.deltaX, -e.deltaY, this.viewport.height), () => [orbitAbout(this.cam, p, -e.deltaX, 0, this.viewport.height)]); }
                return;
            }
            if (swipeTimer) { clearTimeout(swipeTimer); swipeTimer = 0; this.endOrbit(); }
            this.grab(applyWheel(this.cam, source, e, toNdc(x, y, this.viewport), this.viewport, this.gestures(), this.zoomScene()));
            // Pan and zoom wear a system cursor for a moment (Modeler, DR-038), never over a drag's.
            if (!drag) {
                canvas.style.cursor = action === 'pan' ? CAMERA_CURSORS.pan : CAMERA_CURSORS.zoom;
                clearTimeout(cursorTimer);
                cursorTimer = setTimeout(() => { if (!drag) canvas.style.cursor = ''; }, WHEEL_CURSOR_LINGER_MS);
            }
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

/** A fat line (three-stdlib's Line2 / LineSegments2, or a mesh drawn with a line material): drawn as a mesh, but no surface. */
function isLine(o: Mesh): boolean {
    const m = o as Mesh & { isLine2?: boolean; isLineSegments2?: boolean };
    if (m.isLine2 || m.isLineSegments2 || o instanceof LineSegments2) return true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    return mats.some((mat) => (mat as { isLineMaterial?: boolean } | undefined)?.isLineMaterial === true || mat instanceof LineMaterial);
}

/** Whether `o` and every parent are visible (three's raycaster does not ask). */
function shown(o: Object3D): boolean {
    for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
    return true;
}

/** Modeler's orbit pivot mark: a dot and a halo, CSS px radius. */
const PIVOT_DOT_PX = 5;
const PIVOT_HALO_PX = 11;
const PIVOT_RENDER_ORDER = 1001;
/** How long the wheel's cursor stays after the last event (Modeler). */
const WHEEL_CURSOR_LINGER_MS = 450;
/**
 * The system cursor a camera move wears (Modeler, DR-038): pan is the closed
 * hand, zoom the magnifier. Orbit has no system cursor; Modeler shows its
 * badge, which 3D View does not draw.
 */
const CAMERA_CURSORS: Record<'pan' | 'zoom' | 'dolly', string> & Partial<Record<CameraAction, string>> = { pan: 'grabbing', zoom: 'zoom-in', dolly: 'zoom-in' };

/**
 * The world frame's opacity inside a Context: Modeler's α(1), the first step
 * of its default context fade (contextFade.ts: alpha1 0.2).
 */
export const CONTEXT_RECEDE_OPACITY = 0.2;

/** A rigid frame in the house's Z-up axes: an origin and three orthonormal axes. */
export interface LocalFrame {
    readonly origin: Vec3;
    readonly x: Vec3;
    readonly y: Vec3;
    readonly z: Vec3;
}

/** A direction from `f`'s axes into the house's. */
function dirOutOf(f: LocalFrame, v: Vec3): Vec3 {
    return [
        f.x[0] * v[0] + f.y[0] * v[1] + f.z[0] * v[2],
        f.x[1] * v[0] + f.y[1] * v[1] + f.z[1] * v[2],
        f.x[2] * v[0] + f.y[2] * v[1] + f.z[2] * v[2],
    ];
}

// --- The origin that catches at the edge (V4 spike) ------------------------------

const ORIGIN_MARK_PX = 22;

function makeOriginMark(): HTMLElement {
    const el = document.createElement('div');
    el.setAttribute('data-origin-catch', '');
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, {
        position: 'absolute', left: '0', top: '0', width: `${ORIGIN_MARK_PX}px`, height: `${ORIGIN_MARK_PX}px`,
        pointerEvents: 'none', color: 'var(--text-color)',
    } satisfies Partial<CSSStyleDeclaration>);
    const c = ORIGIN_MARK_PX / 2;
    // A ring with a dot: the origin. Caught, a chevron outside the ring points the way.
    el.innerHTML = `<svg width="${ORIGIN_MARK_PX}" height="${ORIGIN_MARK_PX}" viewBox="0 0 ${ORIGIN_MARK_PX} ${ORIGIN_MARK_PX}" style="overflow:visible">`
        + `<circle cx="${c}" cy="${c}" r="5" fill="var(--bg-color)" stroke="currentColor" stroke-width="1.5"/>`
        + `<circle cx="${c}" cy="${c}" r="1.5" fill="currentColor"/>`
        + `<path data-chevron d="M ${c + 8} ${c - 4} L ${c + 12} ${c} L ${c + 8} ${c + 4}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`
        + `</svg>`;
    return el;
}

function placeOriginMark(el: HTMLElement, at: { x: number; y: number; inView: boolean; angle: number }): void {
    el.style.transform = `translate(${at.x - ORIGIN_MARK_PX / 2}px, ${at.y - ORIGIN_MARK_PX / 2}px)`;
    const chevron = el.querySelector<SVGPathElement>('[data-chevron]');
    if (chevron) {
        chevron.style.display = at.inView ? 'none' : '';
        const c = ORIGIN_MARK_PX / 2;
        chevron.setAttribute('transform', `rotate(${(at.angle * 180) / Math.PI} ${c} ${c})`);
    }
}
