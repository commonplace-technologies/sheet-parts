/**
 * Mirror symmetry: find the plane a model is (nearly) mirror symmetric
 * about, cut the model in half on it, and weld a half to its mirror image.
 *
 * Detection is the usual global approach for approximate symmetry: guess
 * planes through the area-weighted centre (the principal axes, the world
 * axes and an even spread of directions), score each by how far the
 * surface reflected in it lands from the surface, then refine the best few
 * by iterated closest points (each sample paired with the surface point
 * nearest its reflection; the plane that best bisects the pairs). A scanned
 * model is never exactly symmetric, so the result carries the asymmetry:
 * how far the reflected surface lands from the surface, as a median, a 95th
 * percentile and a largest value.
 */
import type { TriMesh } from './mesh';
import { add, cross, dot, len, scale, sub, unit, type V3 } from './vec';

export interface MirrorPlane {
    /** Unit normal; the plane is the points x with `normal · x = d`. */
    normal: V3;
    d: number;
}

export interface Mirror extends MirrorPlane {
    /** Distance from the reflected surface to the surface: median, 95th percentile and largest, model units. */
    median: number;
    p95: number;
    max: number;
}

export const reflect = (pl: MirrorPlane, p: V3): V3 => {
    const e = 2 * (dot(pl.normal, p) - pl.d);
    return [p[0] - e * pl.normal[0], p[1] - e * pl.normal[1], p[2] - e * pl.normal[2]];
};
/** A direction reflected (no shift). */
export const reflectDir = (pl: MirrorPlane, v: V3): V3 => {
    const e = 2 * dot(pl.normal, v);
    return [v[0] - e * pl.normal[0], v[1] - e * pl.normal[1], v[2] - e * pl.normal[2]];
};

/** Closest point on triangle abc to p (Ericson, Real-Time Collision Detection §5.1.5). */
function closestOnTriangle(p: V3, a: V3, b: V3, c: V3): V3 {
    const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
    const d1 = dot(ab, ap), d2 = dot(ac, ap);
    if (d1 <= 0 && d2 <= 0) return a;
    const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) return b;
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, scale(ab, d1 / (d1 - d3)));
    const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
    if (d6 >= 0 && d5 <= d6) return c;
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, scale(ac, d2 / (d2 - d6)));
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, scale(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
    const den = va + vb + vc;
    if (!(Math.abs(den) > 1e-300)) return a;
    return add(a, add(scale(ab, vb / den), scale(ac, vc / den)));
}

/** Triangles bucketed on a uniform grid, for the surface point nearest a query point. */
class SurfaceGrid {
    private cells = new Map<number, number[]>();
    private min: V3; private cell: number; private n: [number, number, number];
    private stamp: Uint32Array; private tick = 0; private cs: [V3, V3, V3][];
    constructor(private mesh: TriMesh) {
        this.stamp = new Uint32Array(mesh.tri.length / 3);
        this.cs = Array.from({ length: mesh.tri.length / 3 }, (_, t) => this.corners(t));
        const pos = mesh.pos, nT = mesh.tri.length / 3;
        const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pos[i + k]); hi[k] = Math.max(hi[k], pos[i + k]); }
        const size = sub(hi, lo);
        // About two triangles per cell over the surface: cells of a side near the mean triangle's.
        let area = 0;
        for (let t = 0; t < nT; t++) area += this.triArea(t);
        this.cell = Math.max(Math.sqrt((2 * area) / Math.max(1, nT)) * 1.5, len(size) / 400, 1e-9);
        this.min = lo;
        this.n = [0, 1, 2].map((k) => Math.max(1, Math.ceil(size[k] / this.cell) + 1)) as [number, number, number];
        for (let t = 0; t < nT; t++) {
            const [a, b, c] = this.corners(t);
            const i0 = this.idx(a.map((x, k) => Math.min(x, b[k], c[k])) as V3), i1 = this.idx(a.map((x, k) => Math.max(x, b[k], c[k])) as V3);
            for (let x = i0[0]; x <= i1[0]; x++) for (let y = i0[1]; y <= i1[1]; y++) for (let z = i0[2]; z <= i1[2]; z++) {
                const key = this.key(x, y, z);
                const l = this.cells.get(key);
                if (l) l.push(t); else this.cells.set(key, [t]);
            }
        }
    }
    private triArea(t: number): number { const [a, b, c] = this.corners(t); return len(cross(sub(b, a), sub(c, a))) / 2; }
    private corners(t: number): [V3, V3, V3] {
        const p = this.mesh.pos, tr = this.mesh.tri;
        return [0, 1, 2].map((k) => { const v = tr[3 * t + k]; return [p[3 * v], p[3 * v + 1], p[3 * v + 2]]; }) as [V3, V3, V3];
    }
    private idx(p: V3): [number, number, number] { return [0, 1, 2].map((k) => Math.min(this.n[k] - 1, Math.max(0, Math.floor((p[k] - this.min[k]) / this.cell)))) as [number, number, number]; }
    private key(x: number, y: number, z: number): number { return (x * this.n[1] + y) * this.n[2] + z; }
    /** The surface point nearest p, searched out to `cap`; undefined if none is that close. */
    nearest(p: V3, cap: number): { q: V3; d: number } | undefined {
        const c = this.idx(p);
        let best: { q: V3; d: number } | undefined;
        const tick = ++this.tick;
        const rings = Math.ceil(cap / this.cell) + 1;
        for (let r = 0; r <= rings; r++) {
            // Every cell in ring r is at least (r − 1) cells from p.
            if (best && best.d <= (r - 1) * this.cell) break;
            for (let x = c[0] - r; x <= c[0] + r; x++) for (let y = c[1] - r; y <= c[1] + r; y++) {
                const edge = Math.abs(x - c[0]) === r || Math.abs(y - c[1]) === r;
                for (let z = c[2] - r; z <= c[2] + r; z += edge || r === 0 ? 1 : 2 * r) {
                if (x < 0 || y < 0 || z < 0 || x >= this.n[0] || y >= this.n[1] || z >= this.n[2]) continue;
                const l = this.cells.get(this.key(x, y, z));
                if (!l) continue;
                for (const t of l) {
                    if (this.stamp[t] === tick) continue;
                    this.stamp[t] = tick;
                    const [a, b, cc] = this.cs[t];
                    const q = closestOnTriangle(p, a, b, cc), d = len(sub(q, p));
                    if (!best || d < best.d) best = { q, d };
                }
                }
            }
        }
        return best && best.d <= cap ? best : undefined;
    }
}

/** Area-weighted random points on the surface (a fixed seed, so runs repeat). */
function samplePoints(mesh: TriMesh, n: number, seed = 1): V3[] {
    const pos = mesh.pos, tri = mesh.tri, nT = tri.length / 3;
    const v = (i: number): V3 => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    const cum = new Float64Array(nT);
    let acc = 0;
    for (let t = 0; t < nT; t++) { const a = v(tri[3 * t]), b = v(tri[3 * t + 1]), c = v(tri[3 * t + 2]); acc += len(cross(sub(b, a), sub(c, a))); cum[t] = acc; }
    let s = seed >>> 0;
    const rnd = (): number => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    const out: V3[] = [];
    for (let i = 0; i < n; i++) {
        const x = rnd() * acc;
        let lo = 0, hi = nT - 1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < x) lo = m + 1; else hi = m; }
        let r1 = rnd(), r2 = rnd();
        if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
        const a = v(tri[3 * lo]), b = v(tri[3 * lo + 1]), c = v(tri[3 * lo + 2]);
        out.push(add(a, add(scale(sub(b, a), r1), scale(sub(c, a), r2))));
    }
    return out;
}

function centreAndAxes(pts: V3[]): { c: V3; axes: V3[] } {
    const c: V3 = [0, 0, 0];
    for (const p of pts) { c[0] += p[0] / pts.length; c[1] += p[1] / pts.length; c[2] += p[2] / pts.length; }
    const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const p of pts) { const q = sub(p, c); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[3 * i + j] += q[i] * q[j]; }
    // Power iteration with deflation is enough for three axes.
    const axes: V3[] = [];
    const M = m.slice();
    for (let k = 0; k < 3; k++) {
        let v: V3 = unit([1 + k, 0.3 - k, 0.7 * k + 0.1]);
        for (const a of axes) v = unit(sub(v, scale(a, dot(v, a))));
        for (let it = 0; it < 100; it++) {
            let w: V3 = [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
            for (const a of axes) w = sub(w, scale(a, dot(w, a)));
            if (len(w) < 1e-300) break;
            v = unit(w);
        }
        axes.push(v);
    }
    return { c, axes };
}

/**
 * The plane the mesh is most nearly mirror symmetric about, with its asymmetry. `samples`: points scored per
 * plane in the final measure (fewer while searching).
 */
export function findMirror(mesh: TriMesh, samples = 4000): Mirror {
    const grid = new SurfaceGrid(mesh);
    const pts = samplePoints(mesh, samples);
    const { c, axes } = centreAndAxes(pts);
    let lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
    for (const p of pts) { lo = lo.map((x, k) => Math.min(x, p[k])) as V3; hi = hi.map((x, k) => Math.max(x, p[k])) as V3; }
    const diag = len(sub(hi, lo)), cap = 0.02 * diag;
    const dists = (pl: MirrorPlane, ps: V3[]): number[] => ps.map((p) => grid.nearest(reflect(pl, p), cap)?.d ?? cap);
    const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
    // Candidate normals: principal axes, world axes, and a Fibonacci spread over the half sphere.
    const dirs: V3[] = [...axes, [1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const F = 80, golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < F; i++) { const z = 1 - (i + 0.5) / F, r = Math.sqrt(1 - z * z); dirs.push([r * Math.cos(i * golden), r * Math.sin(i * golden), z]); }
    const few = pts.slice(0, 250);
    const scored = dirs.map((n) => ({ normal: unit(n), d: dot(unit(n), c) })).map((pl) => ({ pl, s: mean(dists(pl, few)) })).sort((a, b) => a.s - b.s);
    // Refine the best few by iterated closest points, trimming the worst fifth of the pairs each round.
    const mid = pts.slice(0, 1000);
    let best: { pl: MirrorPlane; s: number } | undefined;
    for (const { pl: start } of scored.slice(0, 5)) {
        let pl = start;
        for (let it = 0; it < 15; it++) {
            const pairs = mid.map((p) => { const r = reflect(pl, p), h = grid.nearest(r, cap); return h ? { p, q: reflect(pl, h.q), d: h.d } : undefined; })
                .filter((x): x is { p: V3; q: V3; d: number } => !!x).sort((a, b) => a.d - b.d);
            const keep = pairs.slice(0, Math.max(10, Math.floor(0.8 * pairs.length)));
            // q is the surface point nearest p's reflection, reflected back: the pair (p, R(q)) is bisected by the plane.
            let nv: V3 = [0, 0, 0];
            const partner = keep.map(({ p, q }) => ({ p, m: reflect(pl, q) }));
            for (const { p, m } of partner) { let v = sub(p, m); if (dot(v, pl.normal) < 0) v = scale(v, -1); nv = add(nv, v); }
            const n = unit(nv);
            if (len(n) === 0) break;
            const d = mean(partner.map(({ p, m }) => dot(n, scale(add(p, m), 0.5))));
            // A plane that drifts off the model has lost its pairs: stop there.
            if (Math.abs(d - dot(n, c)) > 0.25 * diag) break;
            const moved = Math.abs(d - pl.d) + diag * len(sub(n, pl.normal));
            pl = { normal: n, d };
            if (moved < 1e-6 * diag) break;
        }
        for (const q of [start, pl]) { const s = mean(dists(q, mid)); if (!best || s < best.s) best = { pl: q, s }; }
    }
    const all = dists(best!.pl, pts).sort((a, b) => a - b);
    return { ...best!.pl, median: all[all.length >> 1], p95: all[Math.floor(0.95 * (all.length - 1))], max: all[all.length - 1] };
}

/**
 * The part of the mesh on the plane's positive side (`normal · x ≥ d`), its triangles cut where they cross
 * the plane; points within `eps` of the plane are moved onto it, so the cut edge lies exactly on it.
 */
export function halfMesh(mesh: TriMesh, pl: MirrorPlane, eps: number): TriMesh {
    const pos: number[] = [], tri: number[] = [];
    const nV = mesh.pos.length / 3;
    const side = new Float64Array(nV);
    const map = new Int32Array(nV).fill(-1);
    for (let v = 0; v < nV; v++) {
        let s = mesh.pos[3 * v] * pl.normal[0] + mesh.pos[3 * v + 1] * pl.normal[1] + mesh.pos[3 * v + 2] * pl.normal[2] - pl.d;
        if (Math.abs(s) < eps) s = 0;
        side[v] = s;
    }
    const at = (v: number): number => {
        if (map[v] >= 0) return map[v];
        const p: V3 = [mesh.pos[3 * v], mesh.pos[3 * v + 1], mesh.pos[3 * v + 2]];
        const q = side[v] === 0 ? sub(p, scale(pl.normal, dot(pl.normal, p) - pl.d)) : p;
        map[v] = pos.length / 3; pos.push(...q);
        return map[v];
    };
    const cutAt = new Map<number, number>();
    const cross0 = (a: number, b: number): number => {
        const key = Math.min(a, b) * nV + Math.max(a, b);
        let i = cutAt.get(key);
        if (i === undefined) {
            const t = side[a] / (side[a] - side[b]);
            const pa: V3 = [mesh.pos[3 * a], mesh.pos[3 * a + 1], mesh.pos[3 * a + 2]], pb: V3 = [mesh.pos[3 * b], mesh.pos[3 * b + 1], mesh.pos[3 * b + 2]];
            let q = add(pa, scale(sub(pb, pa), t));
            q = sub(q, scale(pl.normal, dot(pl.normal, q) - pl.d));
            i = pos.length / 3; pos.push(...q); cutAt.set(key, i);
        }
        return i;
    };
    for (let t = 0; t < mesh.tri.length / 3; t++) {
        const v = [mesh.tri[3 * t], mesh.tri[3 * t + 1], mesh.tri[3 * t + 2]];
        const s = v.map((x) => side[x]);
        if (s.every((x) => x >= 0)) { if (s.some((x) => x > 0)) tri.push(at(v[0]), at(v[1]), at(v[2])); continue; }
        if (s.every((x) => x <= 0)) continue;
        // Walk the triangle's corners, keeping the positive side and adding a point where a side crosses.
        const poly: number[] = [];
        for (let k = 0; k < 3; k++) {
            const a = v[k], b = v[(k + 1) % 3];
            if (side[a] >= 0) poly.push(at(a));
            if ((side[a] > 0 && side[b] < 0) || (side[a] < 0 && side[b] > 0)) poly.push(cross0(a, b));
        }
        for (let k = 1; k + 1 < poly.length; k++) tri.push(poly[0], poly[k], poly[k + 1]);
    }
    return { pos: Float64Array.from(pos), tri: Uint32Array.from(tri) };
}

/**
 * The half welded to its mirror image: vertices `0..nV` are the half's, the mirror's follow except where a
 * vertex lies on the plane (within `eps`), which both halves share. Triangle `t + nT` is triangle `t` mirrored.
 */
export function mirrorWeld(half: TriMesh, pl: MirrorPlane, eps: number): { mesh: TriMesh; twinVertex: Int32Array } {
    const nV = half.pos.length / 3, nT = half.tri.length / 3;
    const twinVertex = new Int32Array(nV);
    const pos = Array.from(half.pos);
    for (let v = 0; v < nV; v++) {
        const p: V3 = [half.pos[3 * v], half.pos[3 * v + 1], half.pos[3 * v + 2]];
        if (Math.abs(dot(pl.normal, p) - pl.d) <= eps) { twinVertex[v] = v; continue; }
        twinVertex[v] = pos.length / 3;
        pos.push(...reflect(pl, p));
    }
    const tri = new Uint32Array(6 * nT);
    tri.set(half.tri);
    // A mirror image turns the other way round: swap two corners to keep the outside out.
    for (let t = 0; t < nT; t++) {
        tri[3 * (nT + t)] = twinVertex[half.tri[3 * t]];
        tri[3 * (nT + t) + 1] = twinVertex[half.tri[3 * t + 2]];
        tri[3 * (nT + t) + 2] = twinVertex[half.tri[3 * t + 1]];
    }
    return { mesh: { pos: Float64Array.from(pos), tri }, twinVertex };
}
