/**
 * What a view draws, as data: the seam between an app (which knows its
 * geometry, kernel and documents) and 3D View (which knows none of them).
 * An app tessellates its model into display bodies; 3D View draws them,
 * and answers a pick with a body id and an entity id the app resolves.
 *
 * Dependency-free: typed arrays and strings, no three.js. Coordinates are
 * world units, Z up.
 */

/** How an edge is inked. The four Technical pens and their dashes read these (DR-025, §19). */
export type EdgeKind =
    /** A crease between faces, or a free edge: the object pen. */
    | 'hard'
    /** A smooth edge between faces of one surface: the hair pen, hidden unless asked for. */
    | 'soft'
    /** A fold that opens toward the viewer's side of the paper: dashed. */
    | 'valley'
    /** A fold that opens away: dash-dot. */
    | 'mountain'
    /** A line with no face: construction, a wire, a guide. */
    | 'wire';

export const EDGE_KINDS: readonly EdgeKind[] = ['hard', 'soft', 'valley', 'mountain', 'wire'];

export interface DisplayEdges {
    /** Segment endpoints: 6 numbers per segment (x0 y0 z0 x1 y1 z1). */
    readonly positions: Float32Array;
    /** One index into `EDGE_KINDS` per segment. */
    readonly kinds: Uint8Array;
    /** The entity each segment belongs to (one edge may be several segments), indexing `edgeIds`. */
    readonly entity?: Uint32Array;
    /** The app's ids for `entity`'s indices. */
    readonly edgeIds?: readonly string[];
}

export interface DisplayFaces {
    /** Vertex positions: 3 numbers per vertex. */
    readonly positions: Float32Array;
    /** Optional per-vertex normals, 3 per vertex. Absent: faces are flat-shaded. */
    readonly normals?: Float32Array;
    /** Triangle corners, 3 per triangle. */
    readonly indices: Uint32Array;
    /** The face each triangle belongs to, indexing `faceIds`. */
    readonly entity?: Uint32Array;
    /** The app's ids for `entity`'s indices. */
    readonly faceIds?: readonly string[];
    /**
     * A color token per face, indexing like `faceIds` (by `entity`): a CSS
     * custom property such as `--cat-1`, read from the page and re-read on a
     * theme change. Absent: every face is paper. Needs `entity`.
     */
    readonly colors?: readonly string[];
    /**
     * A color of the app's own per face, indexing like `faceIds` (by
     * `entity`): 3 numbers each, linear RGB in 0..1, for a document whose
     * faces carry their own material colors. A face with a token in `colors`
     * takes the token; a face whose red is negative (or past the array's end)
     * is paper. Not re-read on a theme change: the document owns it. Needs
     * `entity`.
     */
    readonly rgb?: Float32Array;
}

/** One body: something the app selects and highlights as a unit. */
export interface DisplayBody {
    readonly id: string;
    readonly faces?: DisplayFaces;
    readonly edges?: DisplayEdges;
    /**
     * Edges still show through faces up to this far in front of them, world
     * units: for a body drawn just off another (parts laid a small gap off a
     * model), whose own outline would otherwise hide behind its neighbor's
     * face at a seam. The largest in a list applies to every edge.
     */
    readonly edgeLift?: number;
}

export type DisplayList = readonly DisplayBody[];

/** What a pick found: the body, and the face or edge in it, by the app's ids. */
export interface DisplayHit {
    readonly body: string;
    readonly kind: 'face' | 'edge';
    /** The app's id for the face or edge; absent if the body gave none. */
    readonly id?: string;
    /** Where the ray met it, world units. */
    readonly point: readonly [number, number, number];
    /** Along the ray from its origin. */
    readonly distance: number;
    /**
     * A face hit's unit normal, the triangle's own as wound (counterclockwise
     * seen from its front), world axes. Absent on an edge hit.
     */
    readonly normal?: readonly [number, number, number];
}

export interface Bounds {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
}

/** The axis-aligned box around every face and edge, or null for an empty list. */
export function boundsOf(list: DisplayList): Bounds | null {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    const take = (p: Float32Array): void => {
        for (let i = 0; i + 2 < p.length; i += 3) {
            for (let k = 0; k < 3; k++) {
                const v = p[i + k];
                if (v < min[k]) min[k] = v;
                if (v > max[k]) max[k] = v;
            }
        }
    };
    for (const body of list) {
        if (body.faces) take(body.faces.positions);
        if (body.edges) take(body.edges.positions);
    }
    if (min[0] > max[0]) return null;
    return { min: [min[0], min[1], min[2]], max: [max[0], max[1], max[2]] };
}

/** The sphere around a box: what a fit frames. An empty list frames a unit sphere at the origin. */
export function boundingSphere(bounds: Bounds | null): { center: [number, number, number]; radius: number } {
    if (!bounds) return { center: [0, 0, 0], radius: 1 };
    const c: [number, number, number] = [
        (bounds.min[0] + bounds.max[0]) / 2,
        (bounds.min[1] + bounds.max[1]) / 2,
        (bounds.min[2] + bounds.max[2]) / 2,
    ];
    const r = Math.hypot(bounds.max[0] - c[0], bounds.max[1] - c[1], bounds.max[2] - c[2]);
    return { center: c, radius: r > 0 ? r : 1 };
}

/** The problems with a body's arrays, as sentences; empty when it is well formed. */
export function checkBody(body: DisplayBody): string[] {
    const out: string[] = [];
    const f = body.faces;
    if (f) {
        const vertices = f.positions.length / 3;
        if (f.positions.length % 3) out.push(`${body.id}: face positions are not whole triples`);
        if (f.indices.length % 3) out.push(`${body.id}: face indices are not whole triangles`);
        if (f.normals && f.normals.length !== f.positions.length) out.push(`${body.id}: a normal per vertex is needed`);
        for (const i of f.indices) if (i >= vertices) { out.push(`${body.id}: a face index is past the last vertex`); break; }
        if (f.entity && f.entity.length !== f.indices.length / 3) out.push(`${body.id}: a face entity per triangle is needed`);
        if (f.entity && f.faceIds) for (const e of f.entity) if (e >= f.faceIds.length) { out.push(`${body.id}: a face entity has no id`); break; }
    }
    const e = body.edges;
    if (e) {
        const segments = e.positions.length / 6;
        if (e.positions.length % 6) out.push(`${body.id}: edge positions are not whole segments`);
        if (e.kinds.length !== segments) out.push(`${body.id}: an edge kind per segment is needed`);
        for (const k of e.kinds) if (k >= EDGE_KINDS.length) { out.push(`${body.id}: an edge kind is unknown`); break; }
        if (e.entity && e.entity.length !== segments) out.push(`${body.id}: an edge entity per segment is needed`);
        if (e.entity && e.edgeIds) for (const i of e.entity) if (i >= e.edgeIds.length) { out.push(`${body.id}: an edge entity has no id`); break; }
    }
    return out;
}
