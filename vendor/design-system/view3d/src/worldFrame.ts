/**
 * The world frame 3D View draws under a model: Modeler's lettered axes with
 * the origin dot and its ground scale bar (`modelerFrame.ts`, ported from
 * Modeler's SceneAxes and GroundScaleBar; 6.33.0).
 *
 * - **Axes.** Each positive ray is solid and interrupted where its letter
 *   sits; each negative ray is a short solid stub, a gap, then dashes. The
 *   letters lie in model space, each turned about its axis to face the
 *   camera, at a constant size on screen.
 * - **The scale bar** lies on the ground beside the origin in the +X−Y
 *   quadrant: Modeler's graphic scale on the grid's ladder, held still while
 *   the camera moves and re-read once it has rested 150 ms, cross-faded when
 *   the reading changes.
 *
 * Modeler's world is meters. The figures are drawn in meters inside
 * `group`, which is scaled back into the app's units (`metersPerUnit`), and
 * each frame the camera is carried into that meter space for their layout.
 * Nothing here is pickable. Uses three.js; imported by `stage.ts` only.
 */
import {
    Group, Matrix4, OrthographicCamera, PerspectiveCamera, Quaternion, Vector3, type Camera, type Color,
} from 'three';
import { AxesFigure, GroundScaleBarFigure } from './modelerFrame';
import { GROUND_SCALE_BAR_LAYER, GROUND_SCALE_BAR_SETTLE_MS } from './groundScaleBar';
import type { DisplayUnits } from './displayUnits';
import type { Viewport } from './orbitCamera';

/** The scale bar holds still while the camera moves and lays out once it has rested this long (Modeler). */
export const SCALE_BAR_SETTLE_MS = GROUND_SCALE_BAR_SETTLE_MS;

/** Modeler's display units for a View3D's `metersPerUnit` and `units`. */
export function displayUnitsFor(metersPerUnit: number, units: 'metric' | 'imperial'): DisplayUnits {
    if (units === 'imperial') return 'feet';
    return metersPerUnit < 0.01 ? 'millimeters' : 'meters';
}

const _m = new Matrix4();
const _p = new Vector3();
const _q = new Quaternion();
const _s = new Vector3();

/**
 * `camera` carried into `space` (a world matrix whose local space is the one
 * the figures draw in), into `out`: the same view, seen from that space.
 */
export function cameraInSpace(camera: Camera, space: Matrix4, out: { parallel: OrthographicCamera; perspective: PerspectiveCamera }): Camera {
    _m.copy(space).invert().multiply(camera.matrixWorld);
    _m.decompose(_p, _q, _s);
    const k = _s.x;
    let c: OrthographicCamera | PerspectiveCamera;
    if (camera instanceof OrthographicCamera) {
        c = out.parallel;
        Object.assign(c, {
            left: camera.left * k, right: camera.right * k, top: camera.top * k, bottom: camera.bottom * k,
            near: camera.near * k, far: camera.far * k, zoom: camera.zoom,
        });
    } else {
        const p = camera as PerspectiveCamera;
        c = out.perspective;
        Object.assign(c, { fov: p.fov, aspect: p.aspect, near: p.near * k, far: p.far * k, zoom: p.zoom });
    }
    c.layers.mask = camera.layers.mask;
    c.position.copy(_p);
    c.quaternion.copy(_q);
    c.scale.set(1, 1, 1);
    c.updateMatrixWorld(true);
    c.updateProjectionMatrix();
    return c;
}

export class WorldFrame {
    /** Add to the scene; its local space is the app's units. */
    readonly group = new Group();
    private readonly meters = new Group();
    private readonly axes: AxesFigure;
    private readonly bar: GroundScaleBarFigure;
    private readonly spaceCamera = { parallel: new OrthographicCamera(), perspective: new PerspectiveCamera() };
    private axesShown = true;
    private barShown = true;

    /**
     * `metersPerUnit`: how long a world unit is (1: meters). `units`: the scale
     * bar's lettering. `onFont`: the letters were redrawn in the House face
     * (Commonplace Gothic) after a fallback; draw the view again to show them.
     */
    constructor(metersPerUnit = 1, units: 'metric' | 'imperial' = 'metric', onFont?: () => void) {
        this.axes = new AxesFigure(['#000', '#000', '#000'], '#000', onFont);
        this.bar = new GroundScaleBarFigure(displayUnitsFor(metersPerUnit, units), onFont);
        this.meters.scale.setScalar(1 / metersPerUnit);
        this.meters.add(this.axes.group, this.bar.group);
        this.group.add(this.meters);
    }

    /** Kept for the stage: Modeler's axes run 1 km from the origin whatever the model's size. */
    setReach(_radius: number): void {}

    recolor(axes: readonly Color[], ink: Color, paper: Color): void {
        this.axes.recolor(axes, ink);
        this.bar.recolor(ink, paper);
    }

    /**
     * The axes' and origin's opacity (default 1). Modeler draws the world
     * axes at the first fade step inside a Context, so the Context's own axes
     * read as the frame in force (ADR-099 D3). The scale bar keeps full ink.
     */
    setOpacity(opacity: number): void {
        this.axes.setOpacity(Math.max(0, Math.min(1, opacity)));
    }

    /** Show or hide the lettered axes with the origin, and the ground scale bar. */
    setParts(parts: { axes?: boolean; scaleBar?: boolean }): void {
        if (parts.axes !== undefined) this.axesShown = parts.axes;
        if (parts.scaleBar !== undefined) { this.barShown = parts.scaleBar; this.bar.reset(); }
        this.axes.group.visible = this.axesShown;
        if (!this.barShown) this.bar.group.visible = false;
    }

    /** Kept for the stage: Modeler's lines are one device pixel, whatever the view's size. */
    setResolution(_width: number, _height: number): void {}

    /** Whether the lettered axes are shown (the grid leaves their lines to them). */
    get showsAxes(): boolean {
        return this.axesShown;
    }

    /**
     * Lay the frame out for `camera` (the three camera the view renders with;
     * call before each render, after the scene's matrices are current).
     * Returns the ms after which the caller should draw again for the scale
     * bar (holding for the camera to rest, or fading), or null when none is owed.
     */
    update(camera: Camera, viewport: Viewport, nowMs = 0): number | null {
        this.meters.updateWorldMatrix(true, false);
        const cam = cameraInSpace(camera, this.meters.matrixWorld, this.spaceCamera);
        if (this.axesShown) this.axes.update(cam, viewport.height);
        if (!this.barShown) return null;
        // The bar sits on its own layer (Modeler: shadow and section cameras do not see it).
        camera.layers.enable(GROUND_SCALE_BAR_LAYER);
        return this.bar.update(cam, viewport.width, viewport.height, nowMs) ? 16 : null;
    }

    dispose(): void {
        this.axes.dispose();
        this.bar.dispose();
    }
}
