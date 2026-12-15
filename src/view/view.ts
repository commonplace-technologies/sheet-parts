/**
 * The page's view: the model or the parts (`MeshDrawing`) drawn by the
 * house's 3D View (`vendor/design-system/view3d`, design-system v6.31.1),
 * in millimeters. 3D View owns the camera and the house navigation law, the
 * Technical display style, hidden edges, the grid, the lettered world axes,
 * the ground scale bar and the orientation gizmo; this file only turns a
 * drawing into 3D View's display list and keeps the page's API.
 */
import { EDGE_KINDS as VIEW_EDGE_KINDS, boundsOf, type Bounds, type DisplayBody, type DisplayList } from '../../vendor/design-system/view3d/src/index';
import { View3D } from '../../vendor/design-system/view3d/src/stage';
import { EDGE_KINDS, type MeshDrawing } from './protocol';

export type ViewName = 'top' | 'front' | 'iso';

/** The page's edge kinds, as 3D View's indices. */
const KIND = EDGE_KINDS.map((k) => VIEW_EDGE_KINDS.indexOf(k));

/** One drawing as a 3D View display body: the same triangles and segments, its face colors and edge lift. */
export function displayBody(m: MeshDrawing, index: number): DisplayBody {
    const vertices = m.positions.length / 3;
    const indices = new Uint32Array(vertices);
    for (let i = 0; i < vertices; i++) indices[i] = i;
    const faceOf = new Uint32Array(vertices / 3);
    for (let f = 0; f + 1 < m.faceStarts.length; f++) faceOf.fill(f, m.faceStarts[f] / 3, m.faceStarts[f + 1] / 3);
    let segments = 0;
    for (let e = 0; e + 1 < m.edgeStarts.length; e++) segments += Math.max(0, m.edgeStarts[e + 1] - m.edgeStarts[e] - 1);
    const positions = new Float32Array(segments * 6);
    const kinds = new Uint8Array(segments);
    const entity = new Uint32Array(segments);
    let s = 0;
    for (let e = 0; e + 1 < m.edgeStarts.length; e++) {
        for (let p = m.edgeStarts[e]; p + 1 < m.edgeStarts[e + 1]; p++, s++) {
            positions.set(m.edgePoints.subarray(p * 3, p * 3 + 6), s * 6);
            kinds[s] = KIND[m.edgeKinds[e]];
            entity[s] = e;
        }
    }
    return {
        id: `${index}:${m.label}`,
        faces: { positions: m.positions, normals: m.normals, indices, entity: faceOf, faceIds: m.faceIds, colors: m.faceColors },
        edges: { positions, kinds, entity, edgeIds: m.edgeIds },
        edgeLift: m.edgeLift,
    };
}

export class View {
    private readonly stage: View3D;
    private shown: Bounds | null = null;

    /**
     * `metersPerUnit`: how long a model unit is (0.001: millimeters).
     * `onParallel`: called whenever the projection may have changed (the
     * gizmo's center, a view, the page's own toggle), with whether it is parallel.
     */
    constructor(host: HTMLElement, metersPerUnit = 1, onParallel?: (on: boolean) => void) {
        this.stage = new View3D(host, {
            metersPerUnit, hiddenEdges: true, gizmo: 'top-left', projection: 'perspective',
            onCamera: (cam) => onParallel?.(cam.projection === 'parallel'),
        });
    }

    /**
     * Show a drawing. The camera stays where it is if the model is about where it was, or with `keepCamera`
     * (a run's partial drawing: its bounds are not the model's, and the next full drawing is compared with the last).
     */
    setMeshes(meshes: readonly MeshDrawing[], keepCamera = false): void {
        const list: DisplayList = meshes.map(displayBody);
        if (keepCamera) { this.stage.setDisplayList(list, { fit: false }); return; }
        const before = this.shown;
        const after = boundsOf(list);
        this.shown = after;
        const reach = after ? Math.hypot(...after.max.map((v, i) => v - after.min[i])) : 0;
        const moved = !before || !after
            || Math.hypot(...before.min.map((v, i) => v - after.min[i])) + Math.hypot(...before.max.map((v, i) => v - after.max[i])) > 0.25 * Math.max(reach, 1e-9);
        this.stage.setDisplayList(list, { fit: moved });
    }

    fit(): void {
        this.stage.fit();
    }

    /** Pixels at the view's right edge that the settings panel covers (0 when it is folded); fit and the views frame the rest. */
    setCoveredRight(px: number): void {
        this.stage.setInset(px);
    }

    setView(name: ViewName): void {
        this.stage.setView(name === 'top' ? 'plan' : name);
    }

    setParallel(on: boolean): void {
        this.stage.setProjection(on ? 'parallel' : 'perspective');
    }
}
