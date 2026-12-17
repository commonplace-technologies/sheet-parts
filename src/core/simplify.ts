/**
 * A coarser copy of a mesh for a fast fit: Garland–Heckbert quadric edge collapses, stopped before any collapse
 * would move the surface by more than `maxDeviation` or make an edge longer than `maxEdge`. Borders and sharp
 * edges carry a perpendicular plane in their corners' quadrics, so they keep their line.
 *
 * The edge cap matters as much as the error bound: a fit checks a chart's corners, and the middle of a long thin
 * triangle can stand far from a surface fitted through its corners (fandisk's flat CAD faces, 5.6 mm at a 4 mm
 * gap without the cap). `deviation` is measured, not estimated: the farthest input corner from the result, so a
 * caller can spend exactly that much of its gap.
 *
 * Interim: kernel issue 558 proposes the same as the kernel's `simplifyMesh`; switch to it when it lands.
 */
import type { TriMesh } from './mesh';
import { pointTriangleDistance, type V3 } from './vec';

export interface SimplifyOptions {
    /** The farthest the surface may move, model units. */
    maxDeviation: number;
    /** The longest edge the result may have, model units. */
    maxEdge: number;
    /** Edges whose triangles' normals differ by more than this keep their line, degrees. */
    sharpDeg: number;
}

export interface Simplified {
    mesh: TriMesh;
    /** The farthest input corner from the result, model units (capped at `maxEdge`). */
    deviation: number;
}

export function simplify(input: TriMesh, o: SimplifyOptions): Simplified {
    const nV = input.pos.length / 3, nT = input.tri.length / 3;
    const P = Float64Array.from(input.pos), T = Int32Array.from(input.tri);
    const alive = new Uint8Array(nT).fill(1);
    const gone = new Uint8Array(nV);
    /** The corner each corner went to. */
    const into = new Int32Array(nV).map((_, i) => i);
    const find = (v: number): number => { while (into[v] !== v) { into[v] = into[into[v]]; v = into[v]; } return v; };
    const Q = new Float64Array(nV * 10);
    // Each vertex's triangles (stale entries are dropped as they are met).
    const vt: number[][] = Array.from({ length: nV }, () => []);
    for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) vt[T[3 * t + k]].push(t);
    const addQ = (v: number, a: number, b: number, c: number, d: number): void => {
        const o10 = v * 10;
        Q[o10] += a * a; Q[o10 + 1] += a * b; Q[o10 + 2] += a * c; Q[o10 + 3] += a * d; Q[o10 + 4] += b * b;
        Q[o10 + 5] += b * c; Q[o10 + 6] += b * d; Q[o10 + 7] += c * c; Q[o10 + 8] += c * d; Q[o10 + 9] += d * d;
    };
    const nrm = new Float64Array(3);
    /** Triangle t's normal (not unit) into `nrm`, with one corner moved to (x, y, z) when `w` is given; returns its length. */
    const normalOf = (t: number, w = -1, x = 0, y = 0, z = 0): number => {
        const i = 3 * T[3 * t], j = 3 * T[3 * t + 1], k = 3 * T[3 * t + 2];
        const ax = i === 3 * w ? x : P[i], ay = i === 3 * w ? y : P[i + 1], az = i === 3 * w ? z : P[i + 2];
        const bx = j === 3 * w ? x : P[j], by = j === 3 * w ? y : P[j + 1], bz = j === 3 * w ? z : P[j + 2];
        const cx = k === 3 * w ? x : P[k], cy = k === 3 * w ? y : P[k + 1], cz = k === 3 * w ? z : P[k + 2];
        const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
        nrm[0] = uy * vz - uz * vy; nrm[1] = uz * vx - ux * vz; nrm[2] = ux * vy - uy * vx;
        return Math.hypot(nrm[0], nrm[1], nrm[2]);
    };
    // Each triangle's plane.
    for (let t = 0; t < nT; t++) {
        const l = normalOf(t);
        if (!(l > 0)) continue;
        const a = nrm[0] / l, b = nrm[1] / l, c = nrm[2] / l, v0 = T[3 * t];
        const d = -(a * P[3 * v0] + b * P[3 * v0 + 1] + c * P[3 * v0 + 2]);
        for (let k = 0; k < 3; k++) addQ(T[3 * t + k], a, b, c, d);
    }
    // Triangles on each edge, keyed by its corners.
    const ek = (a: number, b: number): number => (a < b ? a * nV + b : b * nV + a);
    const onEdge = new Map<number, number[]>();
    for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
        const e = ek(T[3 * t + k], T[3 * t + (k + 1) % 3]);
        const l = onEdge.get(e); if (l) l.push(t); else onEdge.set(e, [t]);
    }
    // Border and sharp edges: a plane through the edge, perpendicular to its triangle, keeps it in place.
    const sharpCos = Math.cos((o.sharpDeg * Math.PI) / 180);
    for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
        const u = T[3 * t + k], v = T[3 * t + (k + 1) % 3];
        const ts = onEdge.get(ek(u, v))!;
        const l = normalOf(t); if (!(l > 0)) continue;
        const nx = nrm[0] / l, ny = nrm[1] / l, nz = nrm[2] / l;
        if (ts.length === 2) {
            const lo = normalOf(ts[0] === t ? ts[1] : ts[0]);
            if (!(lo > 0) || (nx * nrm[0] + ny * nrm[1] + nz * nrm[2]) / lo >= sharpCos) continue;
        }
        const ex = P[3 * v] - P[3 * u], ey = P[3 * v + 1] - P[3 * u + 1], ez = P[3 * v + 2] - P[3 * u + 2];
        let a = ey * nz - ez * ny, b = ez * nx - ex * nz, c = ex * ny - ey * nx;
        const m = Math.hypot(a, b, c); if (!(m > 0)) continue;
        a /= m; b /= m; c /= m;
        const d = -(a * P[3 * u] + b * P[3 * u + 1] + c * P[3 * u + 2]);
        addQ(u, a, b, c, d); addQ(v, a, b, c, d);
    }
    onEdge.clear();
    // A collapse's cost and where the kept corner goes: the best of the two corners and their midpoint.
    const best = new Float64Array(4);
    const cost = (u: number, v: number): number => {
        const q = new Float64Array(10);
        for (let i = 0; i < 10; i++) q[i] = Q[10 * u + i] + Q[10 * v + i];
        best[0] = Infinity;
        for (let c = 0; c < 3; c++) {
            const x = c === 0 ? P[3 * u] : c === 1 ? P[3 * v] : (P[3 * u] + P[3 * v]) / 2;
            const y = c === 0 ? P[3 * u + 1] : c === 1 ? P[3 * v + 1] : (P[3 * u + 1] + P[3 * v + 1]) / 2;
            const z = c === 0 ? P[3 * u + 2] : c === 1 ? P[3 * v + 2] : (P[3 * u + 2] + P[3 * v + 2]) / 2;
            const e = q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
            if (e < best[0]) { best[0] = e; best[1] = x; best[2] = y; best[3] = z; }
        }
        return best[0];
    };
    // A binary heap of collapses: cost, the two corners, and the first corner's stamp when queued.
    const stamp = new Int32Array(nV);
    let hc = new Float64Array(1024), hu = new Int32Array(1024), hv = new Int32Array(1024), hs = new Int32Array(1024), hn = 0;
    const swap = (i: number, j: number): void => {
        const c = hc[i]; hc[i] = hc[j]; hc[j] = c; const u = hu[i]; hu[i] = hu[j]; hu[j] = u;
        const v = hv[i]; hv[i] = hv[j]; hv[j] = v; const s = hs[i]; hs[i] = hs[j]; hs[j] = s;
    };
    const push = (c: number, u: number, v: number): void => {
        if (!(c <= o.maxDeviation * o.maxDeviation)) return;
        if (hn === hc.length) {
            const grow = <A extends Float64Array | Int32Array>(a: A): A => { const b = new (a.constructor as { new(n: number): A })(2 * a.length); b.set(a); return b; };
            hc = grow(hc); hu = grow(hu); hv = grow(hv); hs = grow(hs);
        }
        let i = hn++;
        hc[i] = c; hu[i] = u; hv[i] = v; hs[i] = stamp[u] + stamp[v];
        while (i > 0) { const p = (i - 1) >> 1; if (hc[p] <= hc[i]) break; swap(p, i); i = p; }
    };
    const pop = (): void => {
        swap(0, --hn);
        for (let i = 0; ;) {
            const l = 2 * i + 1, r = l + 1; let m = i;
            if (l < hn && hc[l] < hc[m]) m = l;
            if (r < hn && hc[r] < hc[m]) m = r;
            if (m === i) break;
            swap(m, i); i = m;
        }
    };
    const has = (t: number, v: number): boolean => T[3 * t] === v || T[3 * t + 1] === v || T[3 * t + 2] === v;
    const ring = (v: number, out: Set<number>): Set<number> => {
        out.clear();
        for (const t of vt[v]) if (alive[t]) for (let k = 0; k < 3; k++) { const w = T[3 * t + k]; if (w !== v) out.add(w); }
        return out;
    };
    for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
        const u = T[3 * t + k], v = T[3 * t + (k + 1) % 3];
        if (u < v || !(onEdgeTwice(t, u, v))) push(cost(u, v), u, v);
    }
    /** Whether edge u-v has a triangle other than t on it with the opposite direction (so it is queued once from there). */
    function onEdgeTwice(t: number, u: number, v: number): boolean {
        for (const s of vt[u]) if (s !== t && has(s, v)) return true;
        return false;
    }
    const nu = new Set<number>(), nv = new Set<number>();
    const maxEdge2 = o.maxEdge * o.maxEdge, cosFlip = 0.2;
    while (hn) {
        const u0 = hu[0], v0 = hv[0], s0 = hs[0];
        pop();
        if (gone[u0] || gone[v0] || s0 !== stamp[u0] + stamp[v0]) continue;
        // Link condition: the corners' shared neighbours are exactly the edge's opposite corners, so the mesh stays manifold.
        ring(u0, nu); if (!nu.has(v0)) continue;
        ring(v0, nv);
        let shared = 0; for (const w of nu) if (nv.has(w)) shared++;
        let edgeTris = 0; for (const t of vt[u0]) if (alive[t] && has(t, v0)) edgeTris++;
        if (shared !== edgeTris) continue;
        cost(u0, v0);
        const x = best[1], y = best[2], z = best[3];
        let ok = true;
        // No edge longer than maxEdge.
        for (const w of [nu, nv]) for (const n of w) {
            if (n === u0 || n === v0) continue;
            if ((P[3 * n] - x) ** 2 + (P[3 * n + 1] - y) ** 2 + (P[3 * n + 2] - z) ** 2 > maxEdge2) { ok = false; break; }
        }
        // No triangle turns over (or turns past about 78°).
        for (const w of [u0, v0]) {
            if (!ok) break;
            for (const t of vt[w]) {
                if (!alive[t] || (has(t, u0) && has(t, v0))) continue;
                const l0 = normalOf(t); const ax = nrm[0], ay = nrm[1], az = nrm[2];
                const l1 = normalOf(t, w, x, y, z);
                if (ax * nrm[0] + ay * nrm[1] + az * nrm[2] <= cosFlip * l0 * l1) { ok = false; break; }
            }
        }
        if (!ok) continue;
        // Collapse v0 into u0.
        gone[v0] = 1; into[v0] = u0;
        P[3 * u0] = x; P[3 * u0 + 1] = y; P[3 * u0 + 2] = z;
        for (let i = 0; i < 10; i++) Q[10 * u0 + i] += Q[10 * v0 + i];
        for (const t of vt[v0]) {
            if (!alive[t]) continue;
            if (has(t, u0)) { alive[t] = 0; continue; }
            for (let k = 0; k < 3; k++) if (T[3 * t + k] === v0) T[3 * t + k] = u0;
            vt[u0].push(t);
        }
        vt[v0] = [];
        vt[u0] = vt[u0].filter((t) => alive[t]);
        stamp[u0]++;
        // Queue u0's edges again at their new cost (other edges' quadrics are unchanged; a collapse refused earlier
        // gets another try when one of its corners moves).
        for (const w of ring(u0, nu)) push(cost(u0, w), u0, w);
    }
    // The result.
    const idx = new Int32Array(nV).fill(-1), pos: number[] = [], tri: number[] = [];
    for (let t = 0; t < nT; t++) if (alive[t]) for (let k = 0; k < 3; k++) {
        const v = T[3 * t + k];
        if (idx[v] < 0) { idx[v] = pos.length / 3; pos.push(P[3 * v], P[3 * v + 1], P[3 * v + 2]); }
        tri.push(idx[v]);
    }
    const mesh = { pos: Float64Array.from(pos), tri: Uint32Array.from(tri) };
    // Its distance from the input's corners: each corner's distance from the triangles round the corner it went to
    // bounds it from above; only a corner farther than maxDeviation from those is searched for nearer ones.
    const at = (i: number): V3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
    let deviation = 0;
    const far: number[] = [];
    const used = new Uint8Array(nV); for (const v of input.tri) used[v] = 1;
    for (let v = 0; v < nV; v++) {
        if (!used[v]) continue;
        const p: V3 = [input.pos[3 * v], input.pos[3 * v + 1], input.pos[3 * v + 2]], r = find(v);
        let d = Infinity;
        for (const t of vt[r]) if (alive[t]) d = Math.min(d, pointTriangleDistance(p, at(T[3 * t]), at(T[3 * t + 1]), at(T[3 * t + 2])));
        if (d > o.maxDeviation) far.push(v); else deviation = Math.max(deviation, d);
    }
    if (far.length) deviation = Math.max(deviation, farthest({ pos: input.pos, tri: new Uint32Array(0) }, mesh, o.maxEdge, far));
    return { mesh, deviation };
}

/** The farthest corner of `a` (of those in `only`, when given) from the surface of `b` (capped at `cap`, the reach of the search). */
export function farthest(a: TriMesh, b: TriMesh, cap: number, only?: number[]): number {
    const cell = cap, grid = new Map<string, number[]>();
    const at = (pos: Float64Array, i: number): V3 => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    const nT = b.tri.length / 3;
    for (let t = 0; t < nT; t++) {
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) {
            const c = b.pos[3 * b.tri[3 * t + k] + i] / cell;
            lo[i] = Math.min(lo[i], Math.floor(c)); hi[i] = Math.max(hi[i], Math.floor(c));
        }
        for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
            const key = `${x},${y},${z}`, l = grid.get(key);
            if (l) l.push(t); else grid.set(key, [t]);
        }
    }
    let worst = 0;
    for (const v of only ?? Array.from({ length: a.pos.length / 3 }, (_, i) => i)) {
        const p = at(a.pos, v), g = p.map((c) => Math.floor(c / cell));
        let d = cap;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
            for (const t of grid.get(`${g[0] + dx},${g[1] + dy},${g[2] + dz}`) ?? []) {
                d = Math.min(d, pointTriangleDistance(p, at(b.pos, b.tri[3 * t]), at(b.pos, b.tri[3 * t + 1]), at(b.pos, b.tri[3 * t + 2])));
            }
        }
        worst = Math.max(worst, d);
    }
    return worst;
}
