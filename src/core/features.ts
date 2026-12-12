/**
 * Feature curves: the ridges and valleys of the form, where a seam reads as
 * intended. Each vertex gets a shape operator from its smoothed normal field
 * (normal differences over its one-ring, fitted by least squares in its tangent
 * plane: a simplified Rusinkiewicz 2004). Each edge then gets the surface's
 * curvature across it, the bend a seam along that edge would follow, and that
 * is compared with the curvature around it: an edge lies on a feature where it
 * bends clearly more than its surroundings do (a crease of a bump, the fold
 * where an ear meets a head), not where the whole surface is round (a cylinder
 * has no feature). The result is a field, strongest along the crest of each
 * crease; the seam's graph cut (`borders.ts`) finds the curve in it, as a cut
 * in an image follows the strongest edge (contrast-sensitive Potts weights).
 */
import type { MeshTopology } from './mesh';
import { vtx } from './mesh';
import { cross, dot, sub, type V3 } from './vec';

export interface Features {
    /** Per half-edge: +s across a ridge, −s across a valley, 0 elsewhere; s in (0, 1] is the crease's strength. */
    edge: Float64Array;
    /** Per vertex: the stronger principal curvature, signed (convex positive). */
    curvature: Float64Array;
}

const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

/**
 * `scale`: the width of the smallest crease worth a seam, model units. Normals are smoothed over about this
 * radius first, so scan noise and fine relief (hair, lettering) do not count, and the surroundings an edge is
 * compared with reach about three times as far. Without `scale`, a few one-ring rounds.
 */
export function featureCurves(top: MeshTopology, opts: { scale?: number } = {}): Features {
    const m = top.mesh, nV = top.nV, nT = top.nT;
    const P = (v: number): V3 => vtx(m, v);
    const ring: Set<number>[] = Array.from({ length: nV }, () => new Set());
    for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
        const a = m.tri[3 * t + k], b = m.tri[3 * t + (k + 1) % 3];
        ring[a].add(b); ring[b].add(a);
    }
    const nbr = ring.map((s) => [...s]);
    let edgeSum = 0, edgeN = 0;
    for (let v = 0; v < nV; v++) for (const w of nbr[v]) { const d = sub(P(w), P(v)); edgeSum += Math.hypot(d[0], d[1], d[2]); edgeN++; }
    const meanEdge = edgeN ? edgeSum / edgeN : 1;
    // A random walk of r one-ring steps spreads about √r edges.
    const rounds = opts.scale ? Math.min(400, Math.max(2, Math.ceil((opts.scale / meanEdge) ** 2))) : 2;
    /** Average a per-vertex field over the one-ring, `r` times. */
    const smooth = (f: Float64Array, dim: number, r: number, after?: (f: Float64Array) => void): Float64Array => {
        for (let i = 0; i < r; i++) {
            const s = Float64Array.from(f);
            for (let v = 0; v < nV; v++) {
                for (const w of nbr[v]) for (let j = 0; j < dim; j++) s[dim * v + j] += f[dim * w + j];
                for (let j = 0; j < dim; j++) s[dim * v + j] /= nbr[v].length + 1;
            }
            f = s; after?.(f);
        }
        return f;
    };

    // Area-weighted vertex normals, smoothed.
    let n: Float64Array = new Float64Array(3 * nV);
    for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) n[3 * m.tri[3 * t + k] + i] += top.normal[3 * t + i] * top.area[t];
    const norm = (f: Float64Array): void => { for (let v = 0; v < nV; v++) { const u = unit([f[3 * v], f[3 * v + 1], f[3 * v + 2]]); f[3 * v] = u[0]; f[3 * v + 1] = u[1]; f[3 * v + 2] = u[2]; } };
    norm(n);
    n = smooth(n, 3, rounds, norm);
    const N = (v: number): V3 => [n[3 * v], n[3 * v + 1], n[3 * v + 2]];

    // Shape operator per vertex, S = [[a, b], [b, c]] in the tangent frame (u, w): dn ≈ S e over the ring.
    const shape = new Float64Array(3 * nV), frame: [V3, V3][] = new Array(nV);
    const kmax = new Float64Array(nV);
    for (let v = 0; v < nV; v++) {
        const nv = N(v), p = P(v);
        const t0: V3 = Math.abs(nv[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        const u = unit(cross(nv, t0)), w = cross(nv, u);
        frame[v] = [u, w];
        const A = [0, 0, 0, 0, 0, 0, 0, 0, 0], B = [0, 0, 0];
        for (const q of nbr[v]) {
            const e = sub(P(q), p), d = sub(N(q), nv);
            const ex = dot(e, u), ey = dot(e, w), dx = dot(d, u), dy = dot(d, w);
            const rows: [number[], number][] = [[[ex, ey, 0], dx], [[0, ex, ey], dy]];
            for (const [r, y] of rows) for (let i = 0; i < 3; i++) { B[i] += r[i] * y; for (let j = 0; j < 3; j++) A[3 * i + j] += r[i] * r[j]; }
        }
        const sol = solve3(A, B);
        if (!sol) continue;
        shape.set(sol, 3 * v);
        const [a, b, c] = sol, mean = (a + c) / 2, rad = Math.hypot((a - c) / 2, b);
        kmax[v] = Math.abs(mean + rad) >= Math.abs(mean - rad) ? mean + rad : mean - rad;
    }
    // The curvature around each vertex: |k| averaged over about three times the scale.
    const around = smooth(Float64Array.from(kmax, Math.abs), 1, 9 * rounds);
    /** Normal curvature at v in direction d (3D, projected to the tangent plane). */
    const bend = (v: number, d: V3): number => {
        const [u, w] = frame[v], x = dot(d, u), y = dot(d, w), l = Math.hypot(x, y);
        if (!l) return 0;
        const ex = x / l, ey = y / l, [a, b, c] = [shape[3 * v], shape[3 * v + 1], shape[3 * v + 2]];
        return a * ex * ex + 2 * b * ex * ey + c * ey * ey;
    };
    const edge = new Float64Array(3 * nT);
    const open = new Uint8Array(nV);
    for (let h = 0; h < 3 * nT; h++) if (top.twin[h] < 0) { open[m.tri[h]] = 1; open[m.tri[3 * Math.floor(h / 3) + (h % 3 + 1) % 3]] = 1; }
    for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
        const a = m.tri[3 * t + k], b = m.tri[3 * t + (k + 1) % 3];
        if (open[a] || open[b]) continue;
        // Across the edge: in the tangent plane, square to it.
        const e = sub(P(b), P(a));
        const ka = bend(a, cross(N(a), e)), kb = bend(b, cross(N(b), e)), kx = (ka + kb) / 2;
        if (Math.sign(ka) !== Math.sign(kb)) continue;
        const bg = (around[a] + around[b]) / 2;
        if (!(bg > 0)) continue;
        // Contrast: 0 at 1.5× the surroundings' bend, full at 3×.
        const s = Math.min(1, (Math.abs(kx) / bg - 1.5) / 1.5);
        if (s > 0) edge[3 * t + k] = Math.sign(kx) * s;
    }
    return { edge, curvature: kmax };
}

function solve3(A: number[], b: number[]): [number, number, number] | null {
    const det = (M: number[]): number => M[0] * (M[4] * M[8] - M[5] * M[7]) - M[1] * (M[3] * M[8] - M[5] * M[6]) + M[2] * (M[3] * M[7] - M[4] * M[6]);
    const d = det(A);
    if (Math.abs(d) < 1e-18) return null;
    const col = (i: number): number[] => A.map((x, j) => (j % 3 === i ? b[Math.floor(j / 3)] : x));
    return [det(col(0)) / d, det(col(1)) / d, det(col(2)) / d];
}
