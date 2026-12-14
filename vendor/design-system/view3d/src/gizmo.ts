/**
 * The orientation gizmo in a 3D View's top-right corner, as Modeler draws it
 * (`OrientationGizmo`, after Blender's).
 *
 * Six balls show the world axes as the camera sees them. The +X, +Y and +Z
 * balls are filled, lettered and carry a stem to the center; their opposites
 * are hollow and show their name on hover.
 *
 * - **Click a ball** to look from that side (+Z Plan, −Z Bottom, −Y Front,
 *   +Y Back, +X Right, −X Left). Clicking the ball that already faces you
 *   flips to the opposite side.
 * - **Drag** on the gizmo to orbit.
 * - **Click the center** to switch parallel and perspective.
 * - **↺ / ↻** turn the view a quarter turn about the vertical; **Iso**
 *   returns to the pictorial view.
 * - At rest the gizmo sits at half strength and comes up to full under the
 *   pointer or keyboard focus, so it stays quiet over the work.
 *
 * House Style: ink and paper only (`--black`, `--white`, which invert with
 * the theme), no axis hues; axes are told apart by their letter, positive
 * from negative by filled against hollow, near from far by opacity. Plain
 * DOM over the canvas; nothing enters the three.js scene. The layout and the
 * turns are pure functions, tested without a DOM.
 */
import { add, basis, length, sub, type OrbitCamera, type Vec3, type ViewPresetName } from './orbitCamera';

export const GIZMO_SIZE_PX = 96;
export const GIZMO_TOP_PX = 8;
export const GIZMO_RIGHT_PX = 8;
/** Which top corner of the view the gizmo sits in. */
export type GizmoCorner = 'top-right' | 'top-left';
/** Center to a ball, CSS px, for an axis square to the screen. */
export const GIZMO_AXIS_PX = 34;
export const GIZMO_BALL_PX = 9;
export const GIZMO_NEG_BALL_PX = 7.5;
export const GIZMO_CENTER_PX = 5;
export const GIZMO_BUTTON_PX = 24;
export const GIZMO_IDLE_OPACITY = 0.5;
export const GIZMO_CLICK_SLOP_PX = 3;
/** A drag across the gizmo's width turns the view half a turn. */
export const GIZMO_ORBIT_PX_PER_TURN = 2 * GIZMO_SIZE_PX;

export interface GizmoAxis { readonly axis: 0 | 1 | 2; readonly sign: 1 | -1 }
export const GIZMO_AXES: readonly GizmoAxis[] = [
    { axis: 0, sign: 1 }, { axis: 1, sign: 1 }, { axis: 2, sign: 1 },
    { axis: 0, sign: -1 }, { axis: 1, sign: -1 }, { axis: 2, sign: -1 },
];
const NAMES = ['X', 'Y', 'Z'];
export const gizmoLabel = (a: GizmoAxis): string => `${a.sign > 0 ? '' : '−'}${NAMES[a.axis]}`;

export interface GizmoBall extends GizmoAxis {
    /** Offset from the gizmo's center, CSS px, y down. */
    readonly x: number;
    readonly y: number;
    /** Toward the viewer, −1 to 1. */
    readonly depth: number;
}

/** The balls for `cam`, back to front. */
export function gizmoLayout(cam: OrbitCamera): GizmoBall[] {
    const { right, up, forward } = basis(cam);
    return GIZMO_AXES.map((a) => {
        const d: Vec3 = [a.axis === 0 ? a.sign : 0, a.axis === 1 ? a.sign : 0, a.axis === 2 ? a.sign : 0];
        const dot = (v: Vec3): number => v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
        return { ...a, x: dot(right) * GIZMO_AXIS_PX, y: -dot(up) * GIZMO_AXIS_PX, depth: -dot(forward) };
    }).sort((p, q) => p.depth - q.depth);
}

/** The ball under (`x`, `y`) from the center, front-most first, or null. */
export function gizmoBallAt(balls: readonly GizmoBall[], x: number, y: number): GizmoBall | null {
    for (let i = balls.length - 1; i >= 0; i--) {
        const b = balls[i];
        const r = b.sign > 0 ? GIZMO_BALL_PX : GIZMO_NEG_BALL_PX;
        if (Math.hypot(x - b.x, y - b.y) <= r + 1) return b;
    }
    return null;
}

const PRESET: Record<string, ViewPresetName> = { '2:1': 'plan', '2:-1': 'bottom', '1:-1': 'front', '1:1': 'back', '0:1': 'right', '0:-1': 'left' };
/** The view a ball looks from. */
export function gizmoPreset(a: GizmoAxis): ViewPresetName {
    return PRESET[`${a.axis}:${a.sign}`];
}

/** The view a click on `a` asks for: its side, or the opposite one if the camera already looks from there. */
export function gizmoClickPreset(cam: OrbitCamera, a: GizmoAxis): ViewPresetName {
    const { forward } = basis(cam);
    const facing = -forward[a.axis] * a.sign > 0.9999;
    return gizmoPreset(facing ? { axis: a.axis, sign: (-a.sign) as 1 | -1 } : a);
}

const turnZ = (v: Vec3, angle: number): Vec3 => {
    const c = Math.cos(angle), s = Math.sin(angle);
    return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
};

/**
 * A quarter turn about the vertical (`sense` +1 counterclockwise seen from
 * above). In Plan or Bottom the drawing turns on screen; from an elevation
 * it steps to the next side; from Iso to the next corner.
 */
export function turnQuarter(cam: OrbitCamera, sense: 1 | -1): OrbitCamera {
    const o = sub(cam.eye, cam.target);
    const lookingUp = o[2] < -0.5 * length(o);
    const angle = (Math.PI / 2) * sense * (lookingUp ? -1 : 1);
    return { ...cam, eye: add(cam.target, turnZ(o, angle)), poleUp: turnZ(cam.poleUp, angle) };
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const INK = 'var(--black)';
const PAPER = 'var(--white)';
const RULE = 'var(--rule-object, 1.5px)';
const HALF = GIZMO_SIZE_PX / 2;

const ICON_TURN_CW = '<path d="M9.5 3.2A4.5 4.5 0 1 0 10.5 7"/><path d="M10.2 0.8v2.9H7.3"/>';
const ICON_TURN_CCW = '<path d="M2.5 3.2A4.5 4.5 0 1 1 1.5 7"/><path d="M1.8 0.8v2.9h2.9"/>';
const ICON_ISO = '<path d="M6 1 10.5 3.5v5L6 11 1.5 8.5v-5Z"/><path d="M1.5 3.5 6 6l4.5-2.5M6 6v5"/>';

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
    const el = document.createElementNS(SVG_NS, tag);
    // A presentation attribute cannot read a custom property, so a token goes in as style.
    for (const [k, v] of Object.entries(attrs)) {
        if (typeof v === 'string' && v.includes('var(')) el.style.setProperty(k, v);
        else el.setAttribute(k, String(v));
    }
    return el;
}

export interface GizmoHost {
    camera(): OrbitCamera;
    setView(name: ViewPresetName): void;
    setCamera(cam: OrbitCamera): void;
    orbit(dx: number, dy: number): void;
    toggleProjection(): void;
}

export class OrientationGizmo {
    readonly root: HTMLDivElement;
    private readonly svg: SVGSVGElement;
    private readonly backdrop: SVGCircleElement;
    private readonly layer: SVGGElement;
    private balls: GizmoBall[] = [];
    private hovered: string | null = null;
    private readonly off: (() => void)[] = [];

    private readonly host: GizmoHost;

    constructor(container: HTMLElement, host: GizmoHost, corner: GizmoCorner = 'top-right') {
        this.host = host;
        const root = document.createElement('div');
        root.className = 'view3d-gizmo';
        Object.assign(root.style, {
            position: 'absolute', top: `${GIZMO_TOP_PX}px`, [corner === 'top-left' ? 'left' : 'right']: `${GIZMO_RIGHT_PX}px`, width: `${GIZMO_SIZE_PX}px`,
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px', opacity: String(GIZMO_IDLE_OPACITY),
            transition: 'opacity var(--duration-fast, 120ms)', userSelect: 'none', touchAction: 'none', zIndex: '1',
        });
        this.root = root;
        this.svg = svg('svg', { width: GIZMO_SIZE_PX, height: GIZMO_SIZE_PX, viewBox: `${-HALF} ${-HALF} ${GIZMO_SIZE_PX} ${GIZMO_SIZE_PX}`, role: 'img', 'aria-label': 'View orientation' });
        this.svg.style.cursor = 'pointer';
        this.backdrop = svg('circle', { r: HALF - 1, fill: INK, 'fill-opacity': 0 });
        this.layer = svg('g', {});
        const center = svg('circle', { r: GIZMO_CENTER_PX, fill: 'transparent' });
        const centerTitle = svg('title', {});
        centerTitle.textContent = 'Parallel / perspective';
        center.append(centerTitle);
        this.svg.append(this.backdrop, this.layer, center);
        const buttons = document.createElement('div');
        Object.assign(buttons.style, { display: 'flex', gap: '2px' });
        const button = (label: string, icon: string, run: () => void): HTMLButtonElement => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'house-icon-button house-icon-button--compact';
            b.setAttribute('aria-label', label);
            b.title = label;
            Object.assign(b.style, { width: `${GIZMO_BUTTON_PX}px`, height: `${GIZMO_BUTTON_PX}px`, display: 'grid', placeItems: 'center', padding: '0', border: '0', background: 'transparent', color: INK, cursor: 'pointer' });
            b.innerHTML = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="square">${icon}</svg>`;
            b.addEventListener('click', run);
            return b;
        };
        buttons.append(
            button('Turn left', ICON_TURN_CCW, () => host.setCamera(turnQuarter(host.camera(), -1))),
            button('Iso', ICON_ISO, () => host.setView('iso')),
            button('Turn right', ICON_TURN_CW, () => host.setCamera(turnQuarter(host.camera(), 1))),
        );
        root.append(this.svg, buttons);
        if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
        container.append(root);

        const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | SVGElement, type: K, fn: (e: HTMLElementEventMap[K]) => void): void => {
            el.addEventListener(type, fn as EventListener);
            this.off.push(() => el.removeEventListener(type, fn as EventListener));
        };
        const lift = (up: boolean): void => { root.style.opacity = up ? '1' : String(GIZMO_IDLE_OPACITY); this.backdrop.setAttribute('fill-opacity', up ? '0.08' : '0'); };
        on(root, 'pointerenter', () => lift(true));
        on(root, 'pointerleave', () => { lift(root.contains(document.activeElement)); this.hover(null); });
        on(root, 'focusin', () => lift(true));
        on(root, 'focusout', () => lift(false));

        let press: { id: number; x: number; y: number; lx: number; ly: number; moved: boolean } | null = null;
        const local = (e: PointerEvent): [number, number] => {
            const r = this.svg.getBoundingClientRect();
            return [e.clientX - r.left - HALF, e.clientY - r.top - HALF];
        };
        on(this.svg, 'pointerdown', (e) => {
            e.stopPropagation();
            press = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false };
            this.svg.setPointerCapture?.(e.pointerId);
        });
        on(this.svg, 'pointermove', (e) => {
            if (!press || e.pointerId !== press.id) {
                const [x, y] = local(e);
                const b = gizmoBallAt(this.balls, x, y);
                this.hover(b ? gizmoLabel(b) : null);
                return;
            }
            if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < GIZMO_CLICK_SLOP_PX) return;
            press.moved = true;
            // The gizmo's own turn rate: half a turn across its width, in the stage's orbit units.
            const k = (2 * Math.PI) / GIZMO_ORBIT_PX_PER_TURN;
            host.orbit((e.clientX - press.lx) * k, (e.clientY - press.ly) * k);
            press.lx = e.clientX;
            press.ly = e.clientY;
        });
        const up = (e: PointerEvent): void => {
            if (!press || e.pointerId !== press.id) return;
            const moved = press.moved;
            press = null;
            if (moved || e.type !== 'pointerup') return;
            const [x, y] = local(e);
            if (Math.hypot(x, y) <= GIZMO_CENTER_PX) { host.toggleProjection(); return; }
            const b = gizmoBallAt(this.balls, x, y);
            if (b) host.setView(gizmoClickPreset(host.camera(), b));
        };
        on(this.svg, 'pointerup', up);
        on(this.svg, 'pointercancel', up);
        // Nothing here reaches the stage's own handlers (a press here is not a pick or an orbit of the view).
        for (const t of ['wheel', 'dblclick', 'contextmenu'] as const) on(root, t, (e) => e.stopPropagation());
    }

    /** Lay the balls out for `cam`. */
    update(cam: OrbitCamera): void {
        this.balls = gizmoLayout(cam);
        this.layer.replaceChildren();
        for (const b of this.balls) {
            const g = svg('g', { opacity: (0.55 + 0.45 * (b.depth + 1) / 2).toFixed(3) });
            const name = gizmoLabel(b);
            const hot = this.hovered === name;
            if (b.sign > 0) {
                g.append(svg('line', { x1: 0, y1: 0, x2: b.x, y2: b.y, stroke: INK, 'stroke-width': RULE }));
                g.append(svg('circle', { cx: b.x, cy: b.y, r: GIZMO_BALL_PX, fill: hot ? PAPER : INK, stroke: INK, 'stroke-width': RULE }));
            } else {
                g.append(svg('circle', { cx: b.x, cy: b.y, r: GIZMO_NEG_BALL_PX, fill: hot ? INK : PAPER, stroke: INK, 'stroke-width': RULE }));
            }
            if (b.sign > 0 || hot) {
                const t = svg('text', {
                    x: b.x, y: b.y, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: (b.sign > 0) !== hot ? PAPER : INK,
                    'font-size': b.sign > 0 ? 11 : 8, 'font-weight': 700, 'font-family': 'var(--font-sans)',
                });
                t.style.pointerEvents = 'none';
                t.textContent = b.sign > 0 ? NAMES[b.axis] : name;
                g.append(t);
            }
            const title = svg('title', {});
            title.textContent = `${name}: ${gizmoPreset(b)}`;
            g.append(title);
            this.layer.append(g);
        }
    }

    private hover(name: string | null): void {
        if (name === this.hovered) return;
        this.hovered = name;
        this.update(this.host.camera());
    }

    dispose(): void {
        for (const f of this.off) f();
        this.root.remove();
    }
}
