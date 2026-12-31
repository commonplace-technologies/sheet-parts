/**
 * Lines a view draws that no app sends: the profile of a curved surface and
 * the line where two surfaces pass through each other. Both come from the
 * display list's triangles, as data, with no three.js.
 *
 * A **profile** is view-dependent: a mesh edge between two triangles of a
 * smooth surface is on the profile when one triangle faces the eye and the
 * other faces away. The candidates and their two face normals are found once
 * per display list ({@link profileCandidates}); the facing test runs per
 * frame on the GPU, in the line's vertex shader (`stage.ts`), so orbiting
 * costs nothing on the CPU. {@link isProfile} is the same test, for tests and
 * for a view without three.js.
 *
 * An **intersection** is view-independent: the segments where two triangles
 * that share no corner cross ({@link intersectionLines}), found once per
 * display list with a sweep over the triangles' boxes and chained into
 * polylines so a style strokes each crossing as one mark.
 */
import type { DisplayBody, DisplayEdges, DisplayFaces, DisplayList } from './displayList';
import { EDGE_KINDS } from './displayList';

type Vec3 = [number, number, number];

/**
 * The largest turn between two triangles' normals, in degrees, at which their
 * shared edge can be a profile. Past it the edge is a crease the app draws
 * itself (a box's 90° edge); a cylinder in six facets turns 60° per facet.
 */
export const PROFILE_MAX_TURN_DEG = 60;
/** Triangles past which intersections are not looked for (a city's buildings, a map's ground). */
export const INTERSECTION_TRIANGLE_LIMIT = 200_000;

/** A float's bits, with -0 read as 0. */
function floatBits(f32: Float32Array, u32: Uint32Array, i: number): number {
    return f32[i] === 0 ? 0 : u32[i];
}

function bitsOf(f: Float32Array): Uint32Array {
    return new Uint32Array(f.buffer, f.byteOffset, f.length);
}

/**
 * Welded vertices: one id per vertex, the lowest index at the same position
 * (bit for bit), and a lookup from any position to that id (-1: none).
 */
export function welder(positions: Float32Array): { ids: Uint32Array; find(p: Float32Array, at: number): number } {
    const count = positions.length / 3;
    const ids = new Uint32Array(count);
    const bits = bitsOf(positions);
    let size = 1;
    while (size < count * 2) size <<= 1;
    const mask = size - 1;
    const table = new Int32Array(size).fill(-1);
    const hash = (x: number, y: number, z: number): number => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
    const probe = (x: number, y: number, z: number, insert: number): number => {
        for (let h = hash(x, y, z); ; h = (h + 1) & mask) {
            const at = table[h];
            if (at < 0) { if (insert >= 0) table[h] = insert; return insert; }
            if (floatBits(positions, bits, at * 3) === x && floatBits(positions, bits, at * 3 + 1) === y && floatBits(positions, bits, at * 3 + 2) === z) return at;
        }
    };
    for (let v = 0; v < count; v++) ids[v] = probe(floatBits(positions, bits, v * 3), floatBits(positions, bits, v * 3 + 1), floatBits(positions, bits, v * 3 + 2), v);
    return {
        ids,
        find(p, at) {
            const b = bitsOf(p);
            return count === 0 ? -1 : probe(floatBits(p, b, at), floatBits(p, b, at + 1), floatBits(p, b, at + 2), -1);
        },
    };
}

/** One id per vertex: vertices at the same position share one, the lowest index. */
export function weld(positions: Float32Array): Uint32Array {
    return welder(positions).ids;
}

/** A table keyed by an unordered pair of ids, as open addressing over typed arrays. */
class PairTable {
    readonly lo: Int32Array;
    readonly hi: Int32Array;
    readonly first: Int32Array;
    readonly second: Int32Array;
    readonly count: Int32Array;
    private readonly mask: number;
    constructor(capacity: number) {
        let size = 1;
        while (size < capacity * 2) size <<= 1;
        this.mask = size - 1;
        this.lo = new Int32Array(size).fill(-1);
        this.hi = new Int32Array(size);
        this.first = new Int32Array(size);
        this.second = new Int32Array(size);
        this.count = new Int32Array(size);
    }
    /** The slot of pair (a, b), made if `make`; -1 if absent. */
    slot(a: number, b: number, make: boolean): number {
        const lo = a < b ? a : b, hi = a < b ? b : a;
        for (let h = (Math.imul(lo, 73856093) ^ Math.imul(hi, 19349663)) & this.mask; ; h = (h + 1) & this.mask) {
            if (this.lo[h] < 0) {
                if (!make) return -1;
                this.lo[h] = lo; this.hi[h] = hi;
                return h;
            }
            if (this.lo[h] === lo && this.hi[h] === hi) return h;
        }
    }
}

function triangleNormal(p: Float32Array, a: number, b: number, c: number): Vec3 | null {
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    return len > 0 ? [nx / len, ny / len, nz / len] : null;
}

/** Profile candidates: each edge's two ends, and the two face normals either side of it. */
export interface ProfileCandidates {
    /** 6 numbers per edge (x0 y0 z0 x1 y1 z1). */
    readonly positions: Float32Array;
    /** 6 numbers per edge: the first triangle's unit normal, then the second's. */
    readonly normals: Float32Array;
}

/**
 * The edges of a body's faces that can be on its profile: shared by exactly
 * two triangles that are not coplanar, turn less than
 * {@link PROFILE_MAX_TURN_DEG} and are not an edge the app already draws
 * (any kind but soft).
 */
export function profileCandidates(faces: DisplayFaces, edges?: DisplayEdges): ProfileCandidates {
    const p = faces.positions;
    const idx = faces.indices;
    const triangles = Math.floor(idx.length / 3);
    const { ids, find } = welder(p);
    const sides = new PairTable(triangles * 3);
    for (let t = 0; t < triangles; t++) {
        for (let k = 0; k < 3; k++) {
            const a = ids[idx[t * 3 + k]], b = ids[idx[t * 3 + (k + 1) % 3]];
            if (a === b) continue;
            const h = sides.slot(a, b, true);
            const n = sides.count[h]++;
            if (n === 0) sides.first[h] = t;
            else if (n === 1) sides.second[h] = t;
        }
    }
    if (edges) {
        for (let s = 0; s < edges.kinds.length; s++) {
            if (EDGE_KINDS[edges.kinds[s]] === 'soft') continue;
            const a = find(edges.positions, s * 6), b = find(edges.positions, s * 6 + 3);
            if (a < 0 || b < 0) continue;
            const h = sides.slot(a, b, false);
            if (h >= 0) sides.count[h] = -1; // drawn already
        }
    }
    const minDot = Math.cos((PROFILE_MAX_TURN_DEG + 1e-6) * Math.PI / 180);
    const positions: number[] = [];
    const normals: number[] = [];
    for (let h = 0; h < sides.lo.length; h++) {
        if (sides.lo[h] < 0 || sides.count[h] !== 2) continue;
        const t0 = sides.first[h], t1 = sides.second[h];
        const n0 = triangleNormal(p, idx[t0 * 3], idx[t0 * 3 + 1], idx[t0 * 3 + 2]);
        const n1 = triangleNormal(p, idx[t1 * 3], idx[t1 * 3 + 1], idx[t1 * 3 + 2]);
        if (!n0 || !n1) continue;
        const d = n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2];
        if (d > 1 - 1e-9 || d < minDot) continue;
        const a = sides.lo[h], b = sides.hi[h];
        positions.push(p[a * 3], p[a * 3 + 1], p[a * 3 + 2], p[b * 3], p[b * 3 + 1], p[b * 3 + 2]);
        normals.push(...n0, ...n1);
    }
    return { positions: new Float32Array(positions), normals: new Float32Array(normals) };
}

/**
 * Whether a candidate edge is on the profile seen from `eye`: one of its
 * triangles faces the eye and the other does not. `eye` is a point (a
 * perspective camera); with `direction` (a parallel camera's line of sight,
 * eye toward target) the eye is at infinity. The shader in `stage.ts` runs the
 * same test.
 */
export function isProfile(
    a: readonly number[], b: readonly number[], n0: readonly number[], n1: readonly number[],
    view: { eye: readonly number[] } | { direction: readonly number[] },
): boolean {
    const e = 'eye' in view
        ? [view.eye[0] - (a[0] + b[0]) / 2, view.eye[1] - (a[1] + b[1]) / 2, view.eye[2] - (a[2] + b[2]) / 2]
        : [-view.direction[0], -view.direction[1], -view.direction[2]];
    const s0 = n0[0] * e[0] + n0[1] * e[1] + n0[2] * e[2];
    const s1 = n1[0] * e[0] + n1[1] * e[1] + n1[2] * e[2];
    return (s0 > 0) !== (s1 > 0);
}

// --- Intersections --------------------------------------------------------------

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Where a triangle meets a plane (signed distances `d` of its corners): two points, or null. */
function crossing(p: readonly Vec3[], d: readonly number[]): [Vec3, Vec3] | null {
    const out: Vec3[] = [];
    for (let i = 0; i < 3; i++) {
        if (d[i] === 0) out.push([p[i][0], p[i][1], p[i][2]]);
        const j = (i + 1) % 3;
        if ((d[i] < 0 && d[j] > 0) || (d[i] > 0 && d[j] < 0)) out.push(lerp(p[i], p[j], d[i] / (d[i] - d[j])));
    }
    return out.length >= 2 ? [out[0], out[1]] : null;
}

/**
 * The segment where two triangles cross, or null when they miss, only touch
 * (neither passes through the other's plane), or are coplanar (faces that
 * lie on each other are not an intersection to ink). `eps` is the distance under which a corner is on the
 * other's plane.
 */
export function triangleIntersection(a: readonly Vec3[], b: readonly Vec3[], eps: number): [Vec3, Vec3] | null {
    const na = cross(sub(a[1], a[0]), sub(a[2], a[0]));
    const nb = cross(sub(b[1], b[0]), sub(b[2], b[0]));
    const la = Math.hypot(...na), lb = Math.hypot(...nb);
    if (la === 0 || lb === 0) return null;
    const ua: Vec3 = [na[0] / la, na[1] / la, na[2] / la];
    const ub: Vec3 = [nb[0] / lb, nb[1] / lb, nb[2] / lb];
    const snap = (x: number): number => (Math.abs(x) < eps ? 0 : x);
    const da = a.map((p) => snap(dot(ub, sub(p, b[0]))));
    if ((da[0] > 0 && da[1] > 0 && da[2] > 0) || (da[0] < 0 && da[1] < 0 && da[2] < 0)) return null;
    if (da[0] === 0 && da[1] === 0 && da[2] === 0) return null;
    const db = b.map((p) => snap(dot(ua, sub(p, a[0]))));
    if ((db[0] > 0 && db[1] > 0 && db[2] > 0) || (db[0] < 0 && db[1] < 0 && db[2] < 0)) return null;
    if (db[0] === 0 && db[1] === 0 && db[2] === 0) return null;
    // Two triangles that each only touch the other's plane (boxes side by side) meet; they do not cross.
    const straddles = (d: readonly number[]): boolean => d.some((x) => x > 0) && d.some((x) => x < 0);
    if (!straddles(da) && !straddles(db)) return null;
    const sa = crossing(a, da);
    const sb = crossing(b, db);
    if (!sa || !sb) return null;
    const dir = cross(ua, ub);
    if (Math.hypot(...dir) < 1e-9) return null;
    const ta = [dot(dir, sa[0]), dot(dir, sa[1])];
    const tb = [dot(dir, sb[0]), dot(dir, sb[1])];
    const lo = Math.max(Math.min(ta[0], ta[1]), Math.min(tb[0], tb[1]));
    const hi = Math.min(Math.max(ta[0], ta[1]), Math.max(tb[0], tb[1]));
    if (hi - lo <= eps) return null;
    // Both segments lie on the planes' common line: read the overlap off A's.
    const span = ta[1] - ta[0];
    if (Math.abs(span) <= eps * 1e-3) return null;
    return [lerp(sa[0], sa[1], (lo - ta[0]) / span), lerp(sa[0], sa[1], (hi - ta[0]) / span)];
}

/** Every triangle of a list, flat: corners, boxes, body, face and welded corner ids. */
interface Soup {
    readonly count: number;
    /** 9 per triangle. */
    readonly corners: Float64Array;
    /** 6 per triangle: min xyz, max xyz. */
    readonly box: Float64Array;
    readonly body: Int32Array;
    /** The face (entity) in its body, or -1. */
    readonly face: Int32Array;
    /** 3 per triangle, welded, unique across bodies. */
    readonly ids: Int32Array;
    /** 4 per triangle: unit normal and offset (n·p = d); a zero normal for a degenerate triangle. */
    readonly plane: Float64Array;
}

function soupOf(list: DisplayList): Soup {
    let count = 0;
    for (const b of list) if (b.faces) count += Math.floor(b.faces.indices.length / 3);
    const corners = new Float64Array(count * 9), box = new Float64Array(count * 6);
    const body = new Int32Array(count), face = new Int32Array(count), ids = new Int32Array(count * 3);
    const plane = new Float64Array(count * 4);
    let t = 0, idBase = 0;
    list.forEach((b: DisplayBody, bi) => {
        const f = b.faces;
        if (!f) return;
        const w = weld(f.positions);
        for (let i = 0; i * 3 + 2 < f.indices.length; i++, t++) {
            body[t] = bi;
            face[t] = f.entity ? f.entity[i] : -1;
            for (let k = 0; k < 3; k++) {
                const v = f.indices[i * 3 + k];
                ids[t * 3 + k] = idBase + w[v];
                for (let c = 0; c < 3; c++) corners[t * 9 + k * 3 + c] = f.positions[v * 3 + c];
            }
            for (let c = 0; c < 3; c++) {
                const a = corners[t * 9 + c], b2 = corners[t * 9 + 3 + c], d = corners[t * 9 + 6 + c];
                box[t * 6 + c] = Math.min(a, b2, d);
                box[t * 6 + 3 + c] = Math.max(a, b2, d);
            }
        }
        idBase += w.length;
    });
    for (let i = 0; i < count; i++) {
        const c = i * 9;
        const ux = corners[c + 3] - corners[c], uy = corners[c + 4] - corners[c + 1], uz = corners[c + 5] - corners[c + 2];
        const vx = corners[c + 6] - corners[c], vy = corners[c + 7] - corners[c + 1], vz = corners[c + 8] - corners[c + 2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len > 0) { nx /= len; ny /= len; nz /= len; } else { nx = ny = nz = 0; }
        plane[i * 4] = nx; plane[i * 4 + 1] = ny; plane[i * 4 + 2] = nz;
        plane[i * 4 + 3] = nx * corners[c] + ny * corners[c + 1] + nz * corners[c + 2];
    }
    return { count, corners, box, body, face, ids, plane };
}

/**
 * A bounding-volume tree over the soup's boxes: nodes as typed arrays, each
 * either two children or a run of `order` (a leaf).
 */
function treeOf(soup: Soup): { order: Int32Array; nodeBox: Float64Array; left: Int32Array; right: Int32Array; start: Int32Array; size: Int32Array } {
    const n = soup.count;
    const order = Int32Array.from({ length: n }, (_, i) => i);
    const centers = new Float64Array(n * 3);
    for (let t = 0; t < n; t++) for (let c = 0; c < 3; c++) centers[t * 3 + c] = (soup.box[t * 6 + c] + soup.box[t * 6 + 3 + c]) / 2;
    const cap = 2 * n + 1;
    const nodeBox = new Float64Array(cap * 6), left = new Int32Array(cap).fill(-1), right = new Int32Array(cap).fill(-1), start = new Int32Array(cap), size = new Int32Array(cap);
    let nodes = 0;
    const build = (from: number, to: number): number => {
        const node = nodes++;
        const bx = nodeBox.subarray(node * 6, node * 6 + 6);
        bx.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
        const cmin = [Infinity, Infinity, Infinity], cmax = [-Infinity, -Infinity, -Infinity];
        for (let i = from; i < to; i++) {
            const t = order[i];
            for (let c = 0; c < 3; c++) {
                bx[c] = Math.min(bx[c], soup.box[t * 6 + c]);
                bx[3 + c] = Math.max(bx[3 + c], soup.box[t * 6 + 3 + c]);
                cmin[c] = Math.min(cmin[c], centers[t * 3 + c]);
                cmax[c] = Math.max(cmax[c], centers[t * 3 + c]);
            }
        }
        const axis = [0, 1, 2].reduce((m, c) => (cmax[c] - cmin[c] > cmax[m] - cmin[m] ? c : m), 0);
        if (to - from <= 4 || cmax[axis] - cmin[axis] === 0) {
            start[node] = from; size[node] = to - from;
            return node;
        }
        // Split at the middle of the centers' spread (a partition, not a sort).
        const mid = (cmin[axis] + cmax[axis]) / 2;
        let i = from, j = to - 1;
        while (i <= j) {
            if (centers[order[i] * 3 + axis] < mid) i++;
            else { const s = order[i]; order[i] = order[j]; order[j] = s; j--; }
        }
        if (i === from || i === to) i = (from + to) >> 1;
        left[node] = build(from, i);
        right[node] = build(i, to);
        return node;
    };
    if (n > 0) build(0, n);
    return { order, nodeBox, left, right, start, size };
}

/** Whether triangle `t` lies wholly off one side of triangle `of`'s plane (or `of` is degenerate). */
function oneSide(plane: Float64Array, corners: Float64Array, of: number, t: number, eps: number): boolean {
    const nx = plane[of * 4], ny = plane[of * 4 + 1], nz = plane[of * 4 + 2], d = plane[of * 4 + 3];
    if (nx === 0 && ny === 0 && nz === 0) return true;
    let above = 0, below = 0;
    for (let k = 0; k < 3; k++) {
        const c = t * 9 + k * 3;
        const s = nx * corners[c] + ny * corners[c + 1] + nz * corners[c + 2] - d;
        if (s > eps) above++;
        else if (s < -eps) below++;
    }
    return above === 3 || below === 3;
}

const scratchA: Vec3[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
const scratchB: Vec3[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
function load(out: Vec3[], corners: Float64Array, t: number): Vec3[] {
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) out[k][c] = corners[t * 9 + k * 3 + c];
    return out;
}

/**
 * Every segment where the display list's surfaces pass through each other,
 * as polylines: two triangles that share no corner and lie on different
 * faces (or bodies) and cross. Empty past `limit` triangles.
 */
export function intersectionLines(list: DisplayList, limit = INTERSECTION_TRIANGLE_LIMIT): Vec3[][] {
    const search = intersectionSearch(list, limit);
    for (;;) {
        const step = search.next();
        if (step.done) return step.value;
    }
}

/**
 * {@link intersectionLines} in slices: the search yields every few hundred
 * triangles, so a view can spread it over frames and keep moving.
 */
export function* intersectionSearch(list: DisplayList, limit = INTERSECTION_TRIANGLE_LIMIT): Generator<void, Vec3[][], void> {
    const soup = soupOf(list);
    const n = soup.count;
    if (n < 2 || n > limit) return [];
    yield;
    const tree = treeOf(soup);
    const { box, body, face, ids, corners, plane } = soup;
    const root = tree.nodeBox;
    const size = Math.max(root[3] - root[0], root[4] - root[1], root[5] - root[2]);
    const eps = Math.max(size, 1e-9) * 1e-7;
    const segments: [Vec3, Vec3][] = [];
    const stack = new Int32Array(128);
    for (let a = 0; a < n; a++) {
        if ((a & 255) === 255) yield;
        let top = 0;
        stack[top++] = 0;
        while (top > 0) {
            const node = stack[--top];
            const nb = node * 6;
            if (root[nb] > box[a * 6 + 3] + eps || box[a * 6] > root[nb + 3] + eps
                || root[nb + 1] > box[a * 6 + 4] + eps || box[a * 6 + 1] > root[nb + 4] + eps
                || root[nb + 2] > box[a * 6 + 5] + eps || box[a * 6 + 2] > root[nb + 5] + eps) continue;
            const l = tree.left[node];
            if (l >= 0) {
                if (top + 2 > stack.length) throw new Error('intersectionLines: tree too deep');
                stack[top++] = l;
                stack[top++] = tree.right[node];
                continue;
            }
            for (let i = tree.start[node], end = i + tree.size[node]; i < end; i++) {
                const b = tree.order[i];
                if (b <= a) continue;
                if (box[b * 6] > box[a * 6 + 3] + eps || box[a * 6] > box[b * 6 + 3] + eps
                    || box[b * 6 + 1] > box[a * 6 + 4] + eps || box[a * 6 + 1] > box[b * 6 + 4] + eps
                    || box[b * 6 + 2] > box[a * 6 + 5] + eps || box[a * 6 + 2] > box[b * 6 + 5] + eps) continue;
                if (body[a] === body[b] && face[a] >= 0 && face[a] === face[b]) continue;
                const a0 = ids[a * 3], a1 = ids[a * 3 + 1], a2 = ids[a * 3 + 2];
                const b0 = ids[b * 3], b1 = ids[b * 3 + 1], b2 = ids[b * 3 + 2];
                if (a0 === b0 || a0 === b1 || a0 === b2 || a1 === b0 || a1 === b1 || a1 === b2 || a2 === b0 || a2 === b1 || a2 === b2) continue;
                if (oneSide(plane, corners, b, a, eps) || oneSide(plane, corners, a, b, eps)) continue;
                const s = triangleIntersection(load(scratchA, corners, a), load(scratchB, corners, b), eps);
                if (s) segments.push(s);
            }
        }
    }
    return chain(segments, eps * 10);
}

/** Join segments that meet end to end (ends within `tol`) into polylines. */
export function chain(segments: readonly [Vec3, Vec3][], tol: number): Vec3[][] {
    // Merge ends closer than tol into one node, with a hash grid of cell tol.
    const cell = (x: number): number => Math.floor(x / tol);
    const grid = new Map<number, number[]>();
    const keyOf = (x: number, y: number, z: number): number => ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0);
    const nodes: Vec3[] = [];
    const nodeOf = (p: Vec3): number => {
        const cx = cell(p[0]), cy = cell(p[1]), cz = cell(p[2]);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
            for (const i of grid.get(keyOf(cx + dx, cy + dy, cz + dz)) ?? []) {
                const q = nodes[i];
                if (Math.abs(q[0] - p[0]) <= tol && Math.abs(q[1] - p[1]) <= tol && Math.abs(q[2] - p[2]) <= tol) return i;
            }
        }
        nodes.push(p);
        const key = keyOf(cx, cy, cz);
        const l = grid.get(key);
        if (l) l.push(nodes.length - 1); else grid.set(key, [nodes.length - 1]);
        return nodes.length - 1;
    };
    const ends = segments.map(([a, b]) => [nodeOf(a), nodeOf(b)] as const);
    const at = new Map<number, number[]>();
    ends.forEach(([a, b], s) => {
        if (a === b) return;
        for (const k of [a, b]) { const l = at.get(k); if (l) l.push(s); else at.set(k, [s]); }
    });
    const used = new Uint8Array(segments.length);
    const next = (node: number): [number, number] | null => {
        for (const s of at.get(node) ?? []) {
            if (used[s]) continue;
            const [a, b] = ends[s];
            return [s, a === node ? b : a];
        }
        return null;
    };
    const lines: Vec3[][] = [];
    for (let s = 0; s < segments.length; s++) {
        if (used[s] || ends[s][0] === ends[s][1]) continue;
        used[s] = 1;
        const line = [ends[s][0], ends[s][1]];
        for (let m = next(line[line.length - 1]); m; m = next(line[line.length - 1])) { used[m[0]] = 1; line.push(m[1]); }
        for (let m = next(line[0]); m; m = next(line[0])) { used[m[0]] = 1; line.unshift(m[1]); }
        lines.push(line.map((i) => nodes[i]));
    }
    return lines;
}

/** Polylines as a display body's edges: hard, one entity per polyline, so a style strokes each as one mark. */
export function polylinesAsEdges(lines: readonly (readonly Vec3[])[]): DisplayEdges {
    const positions: number[] = [];
    const entity: number[] = [];
    lines.forEach((line, e) => {
        for (let i = 1; i < line.length; i++) { positions.push(...line[i - 1], ...line[i]); entity.push(e); }
    });
    return {
        positions: new Float32Array(positions),
        kinds: new Uint8Array(entity.length).fill(EDGE_KINDS.indexOf('hard')),
        entity: new Uint32Array(entity),
    };
}
