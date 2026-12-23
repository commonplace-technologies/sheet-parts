/**
 * Fitting one developable surface to a patch of a mesh: a plane, a
 * cylinder or a cone, the surfaces the kernel builds exactly and that
 * D-Charts (Julius, Kraevoy and Sheffer, 2005) segments a mesh into.
 *
 * - Plane: the area-weighted mean normal through the mean point.
 * - Cylinder: every normal is square to the axis, so the axis is the
 *   eigenvector of Σ w·n·nᵀ with the least eigenvalue; the section is a
 *   circle fitted to the points projected along the axis (Kåsa's algebraic
 *   fit).
 * - Cone: every normal makes one angle with the axis, so the axis is the
 *   eigenvector of the normals' covariance with the least eigenvalue
 *   (D-Charts' proxy); every tangent plane passes through the apex, which is
 *   the least-squares point of those planes.
 *
 * The measure is the largest distance from the patch's vertices to the
 * fitted surface, which is the gap the part will have.
 */
import { fitSurface as kernelFitSurface, type FittedSurface } from '@commonplace-technologies/kernel-stl';
import { cross, dot, sub, unit, type V3 } from './vec';
import { logged } from './kernelLog';

export type Developable =
    | { kind: 'plane'; normal: V3; d: number }
    | { kind: 'cylinder'; axis: V3; center: V3; radius: number }
    | { kind: 'cone'; axis: V3; apex: V3; halfAngle: number };

export interface Fit { surface: Developable; gap: number }

/** A patch to fit: points (its vertices) and its triangles' normals, centroids and areas. */
export interface Patch {
    points: V3[]; normals: V3[]; centroids: V3[]; areas: number[];
    /** The sampled triangles as a mesh patch, for the kernel's fitter (`KERNEL_FIT`). */
    mesh?: { points: V3[]; triangles: [number, number, number][] };
}

type M3 = [number, number, number, number, number, number, number, number, number];

/** Eigen-decomposition of a symmetric 3×3 by Jacobi rotations: values ascending, with their unit vectors. */
export function eigenSym3(m: M3): { values: [number, number, number]; vectors: [V3, V3, V3] } {
    const a = [[m[0], m[1], m[2]], [m[3], m[4], m[5]], [m[6], m[7], m[8]]];
    const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (let sweep = 0; sweep < 50; sweep++) {
        const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
        if (off < 1e-15 * (Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2]) + 1e-300)) break;
        for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
            if (Math.abs(a[p][q]) < 1e-300) continue;
            const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
            const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
            const c = 1 / Math.sqrt(t * t + 1), s = t * c;
            for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
            for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
            for (let k = 0; k < 3; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
        }
    }
    const order = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
    const vec = (i: number): V3 => [v[0][i], v[1][i], v[2][i]];
    return { values: order.map((i) => a[i][i]) as [number, number, number], vectors: order.map(vec) as [V3, V3, V3] };
}

function solve3(m: M3, b: V3): V3 | null {
    const [a, bb, c, d, e, f, g, h, i] = m;
    const det = a * (e * i - f * h) - bb * (d * i - f * g) + c * (d * h - e * g);
    if (!Number.isFinite(det) || Math.abs(det) < 1e-300) return null;
    return [
        (b[0] * (e * i - f * h) - bb * (b[1] * i - f * b[2]) + c * (b[1] * h - e * b[2])) / det,
        (a * (b[1] * i - f * b[2]) - b[0] * (d * i - f * g) + c * (d * b[2] - b[1] * g)) / det,
        (a * (e * b[2] - b[1] * h) - bb * (d * b[2] - b[1] * g) + b[0] * (d * h - e * g)) / det,
    ];
}

/** p projected onto the surface (its nearest point, for points near it). */
export function projectTo(s: Developable, p: V3): V3 {
    if (s.kind === 'plane') { const e = dot(p, s.normal) - s.d; return [p[0] - e * s.normal[0], p[1] - e * s.normal[1], p[2] - e * s.normal[2]]; }
    const base = s.kind === 'cylinder' ? s.center : s.apex;
    const q = sub(p, base), h = dot(q, s.axis);
    const r: V3 = [q[0] - h * s.axis[0], q[1] - h * s.axis[1], q[2] - h * s.axis[2]];
    const rl = Math.hypot(r[0], r[1], r[2]);
    const t: V3 = Math.abs(s.axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const rh: V3 = rl > 1e-12 ? [r[0] / rl, r[1] / rl, r[2] / rl] : unit(cross(s.axis, t));
    if (s.kind === 'cylinder') return [base[0] + h * s.axis[0] + s.radius * rh[0], base[1] + h * s.axis[1] + s.radius * rh[1], base[2] + h * s.axis[2] + s.radius * rh[2]];
    // The generator through p's angle, and p's foot on it.
    const sa = Math.sin(s.halfAngle), ca = Math.cos(s.halfAngle);
    const g: V3 = [ca * s.axis[0] + sa * rh[0], ca * s.axis[1] + sa * rh[1], ca * s.axis[2] + sa * rh[2]];
    const d = Math.max(0, dot(q, g));
    return [base[0] + d * g[0], base[1] + d * g[1], base[2] + d * g[2]];
}

/** Distance from p to a developable. */
export function distanceTo(s: Developable, p: V3): number {
    if (s.kind === 'plane') return Math.abs(dot(s.normal, p) - s.d);
    if (s.kind === 'cylinder') {
        const q = sub(p, s.center), h = dot(q, s.axis);
        const r = Math.hypot(q[0] - h * s.axis[0], q[1] - h * s.axis[1], q[2] - h * s.axis[2]);
        return Math.abs(r - s.radius);
    }
    const q = sub(p, s.apex), h = dot(q, s.axis);
    const rho = Math.hypot(q[0] - h * s.axis[0], q[1] - h * s.axis[1], q[2] - h * s.axis[2]);
    const ca = Math.cos(s.halfAngle), sa = Math.sin(s.halfAngle);
    // The cone is the ray at the half angle from the apex, turned about the axis.
    return h * ca + rho * sa >= 0 ? Math.abs(rho * ca - h * sa) : Math.hypot(h, rho);
}

/**
 * The radius the sheet bends to at `p` (on or near the surface), across its
 * rulings: infinite on a plane, the radius on a cylinder, and on a cone the
 * distance from the apex along the generator times the tangent of the half
 * angle (the curvature radius of the cone's circle there).
 */
export function bendRadiusAt(s: Developable, p: V3): number {
    if (s.kind === 'plane') return Infinity;
    if (s.kind === 'cylinder') return s.radius;
    const d: V3 = [p[0] - s.apex[0], p[1] - s.apex[1], p[2] - s.apex[2]];
    const along = Math.abs(d[0] * s.axis[0] + d[1] * s.axis[1] + d[2] * s.axis[2]);
    // Distance along the generator is along the axis over cos(half angle).
    return (along / Math.cos(s.halfAngle)) * Math.tan(s.halfAngle);
}

/** The unit normal of a developable at (near) p: the gradient of its distance. */
export function normalAt(s: Developable, p: V3): V3 {
    if (s.kind === 'plane') return s.normal;
    const base = s.kind === 'cylinder' ? s.center : s.apex;
    const q = sub(p, base), h = dot(q, s.axis);
    const r: V3 = [q[0] - h * s.axis[0], q[1] - h * s.axis[1], q[2] - h * s.axis[2]];
    const rl = Math.hypot(r[0], r[1], r[2]);
    if (rl === 0) return s.axis;
    const rh: V3 = [r[0] / rl, r[1] / rl, r[2] / rl];
    if (s.kind === 'cylinder') return rh;
    const ca = Math.cos(s.halfAngle), sa = Math.sin(s.halfAngle);
    return [ca * rh[0] - sa * s.axis[0], ca * rh[1] - sa * s.axis[1], ca * rh[2] - sa * s.axis[2]];
}

/**
 * Whether a patch's triangles face one way across the surface: the share
 * of area whose normal is not within about 78° of the surface's, on the
 * side most of the patch faces. A patch that folds back on itself (two
 * sides of a thin wall, a spout's near and far side) fits within the gap
 * but cannot lie flat as one piece.
 */
export function misfacing(s: Developable, pt: Patch): number {
    let pos = 0, neg = 0, total = 0;
    const d = pt.normals.map((n, i) => dot(n, normalAt(s, pt.centroids[i])));
    d.forEach((x, i) => { total += pt.areas[i]; if (x > 0) pos += pt.areas[i]; else neg += pt.areas[i]; });
    const sign = pos >= neg ? 1 : -1;
    let bad = 0;
    d.forEach((x, i) => { if (x * sign < 0.2) bad += pt.areas[i]; });
    return total > 0 ? bad / total : 0;
}

const gapOf = (s: Developable, pts: V3[]): number => {
    let g = 0;
    for (const p of pts) { const d = distanceTo(s, p); if (!(d <= g)) g = d; }
    return g;
};

function fitPlane(pt: Patch): Developable {
    const n: V3 = [0, 0, 0];
    pt.normals.forEach((m, i) => { for (let k = 0; k < 3; k++) n[k] += m[k] * pt.areas[i]; });
    const nn = unit(n);
    let d = 0, w = 0;
    pt.centroids.forEach((c, i) => { d += dot(nn, c) * pt.areas[i]; w += pt.areas[i]; });
    return { kind: 'plane', normal: nn, d: d / (w || 1) };
}

function normalMoment(pt: Patch, centered: boolean): M3 {
    let mean: V3 = [0, 0, 0], w = 0;
    if (centered) {
        pt.normals.forEach((n, i) => { for (let k = 0; k < 3; k++) mean[k] += n[k] * pt.areas[i]; w += pt.areas[i]; });
        mean = [mean[0] / w, mean[1] / w, mean[2] / w];
    }
    const m: M3 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    pt.normals.forEach((n0, i) => {
        const n = [n0[0] - mean[0], n0[1] - mean[1], n0[2] - mean[2]];
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[3 * r + c] += pt.areas[i] * n[r] * n[c];
    });
    return m;
}

function fitCylinder(pt: Patch): Developable | null {
    const axis = eigenSym3(normalMoment(pt, false)).vectors[0];
    const u = unit(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), v = cross(axis, u);
    // Kåsa: x² + y² + D x + E y + F = 0, least squares over the points.
    const A: M3 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const b: V3 = [0, 0, 0];
    for (const p of pt.points) {
        const x = dot(p, u), y = dot(p, v), r = [x, y, 1], z = -(x * x + y * y);
        for (let i = 0; i < 3; i++) { b[i] += r[i] * z; for (let j = 0; j < 3; j++) A[3 * i + j] += r[i] * r[j]; }
    }
    const s = solve3(A, b);
    if (!s) return null;
    const cx = -s[0] / 2, cy = -s[1] / 2, r2 = cx * cx + cy * cy - s[2];
    if (!(r2 > 0)) return null;
    const center: V3 = [cx * u[0] + cy * v[0], cx * u[1] + cy * v[1], cx * u[2] + cy * v[2]];
    return { kind: 'cylinder', axis, center, radius: Math.sqrt(r2) };
}

/** A cone through the tangent planes' apex about a given axis, its half angle the points' mean. */
function coneAbout(pt: Patch, axis0: V3, apex: V3): Developable | null {
    let axis = axis0, hs = 0;
    for (const p of pt.points) hs += dot(sub(p, apex), axis);
    if (hs < 0) axis = [-axis[0], -axis[1], -axis[2]];
    // Mean angle weighted by distance from the apex: near the apex the angle is noise.
    let ang = 0, w = 0;
    for (const p of pt.points) {
        const q = sub(p, apex), h = dot(q, axis), d = Math.hypot(q[0], q[1], q[2]);
        ang += d * Math.atan2(Math.hypot(q[0] - h * axis[0], q[1] - h * axis[1], q[2] - h * axis[2]), h);
        w += d;
    }
    const halfAngle = ang / w;
    return Number.isFinite(halfAngle) && apex.every(Number.isFinite) ? { kind: 'cone', axis, apex, halfAngle } : null;
}

/**
 * Cone candidates: the apex is the least-squares point of the tangent
 * planes; the axis is tried as each eigenvector of the normals'
 * covariance, since on a narrow arc of a cone two of its eigenvalues are
 * both near zero and the least one can be the wrong one.
 */
function fitCones(pt: Patch): Developable[] {
    const M = normalMoment(pt, false);
    const { values } = eigenSym3(M);
    if (values[0] < 1e-6 * values[2]) return []; // tangent planes share a line: a cylinder or a plane
    const b: V3 = [0, 0, 0];
    pt.normals.forEach((n, i) => { const s = pt.areas[i] * dot(n, pt.centroids[i]); for (let k = 0; k < 3; k++) b[k] += s * n[k]; });
    const apex = solve3(M, b);
    if (!apex) return [];
    return eigenSym3(normalMoment(pt, true)).vectors.map((a) => coneAbout(pt, a, apex)).filter((c): c is Developable => c !== null);
}

/**
 * Gauss–Newton on a cone's six numbers (apex, axis as two angles, half
 * angle) to least squares of the points' distances to it, a few steps from
 * a start. Used only where the closed-form fits miss by a little.
 */
function refineCone(pt: Patch, start: Developable & { kind: 'cone' }, steps = 8): Developable {
    const pts = pt.points.length > 400 ? Array.from({ length: 400 }, (_, i) => pt.points[Math.floor((i * pt.points.length) / 400)]) : pt.points;
    const toCone = (x: number[]): Developable & { kind: 'cone' } => {
        const st = Math.sin(x[3]);
        return { kind: 'cone', apex: [x[0], x[1], x[2]], axis: [st * Math.cos(x[4]), st * Math.sin(x[4]), Math.cos(x[3])], halfAngle: x[5] };
    };
    const res = (x: number[]): number[] => {
        const c = toCone(x), ca = Math.cos(c.halfAngle), sa = Math.sin(c.halfAngle);
        return pts.map((p) => {
            const q = sub(p, c.apex), h = dot(q, c.axis);
            const rho = Math.hypot(q[0] - h * c.axis[0], q[1] - h * c.axis[1], q[2] - h * c.axis[2]);
            return rho * ca - h * sa;
        });
    };
    const a = start.axis;
    let x = [...start.apex, Math.acos(Math.max(-1, Math.min(1, a[2]))), Math.atan2(a[1], a[0]), start.halfAngle];
    let r = res(x), cost = r.reduce((s, v) => s + v * v, 0), lambda = 1e-3;
    const scale = Math.max(1e-9, ...pts.map((p) => Math.hypot(...sub(p, start.apex))));
    for (let it = 0; it < steps; it++) {
        const eps = [1e-6 * scale, 1e-6 * scale, 1e-6 * scale, 1e-7, 1e-7, 1e-7];
        const J = eps.map((e, k) => { const y = [...x]; y[k] += e; return res(y).map((v, i) => (v - r[i]) / e); });
        const A = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => J[i].reduce((s, v, n) => s + v * J[j][n], 0)));
        const g = Array.from({ length: 6 }, (_, i) => J[i].reduce((s, v, n) => s + v * r[n], 0));
        let improved = false;
        for (let tries = 0; tries < 6 && !improved; tries++) {
            const B = A.map((row, i) => row.map((v, j) => v + (i === j ? lambda * (A[i][i] + 1e-12) : 0)));
            const d = solveN(B, g.map((v) => -v));
            if (!d) { lambda *= 10; continue; }
            const y = x.map((v, i) => v + d[i]);
            const ry = res(y), cy = ry.reduce((s, v) => s + v * v, 0);
            if (cy < cost) { x = y; r = ry; cost = cy; lambda /= 3; improved = true; } else lambda *= 10;
        }
        if (!improved) break;
    }
    return toCone(x);
}

/**
 * Levenberg–Marquardt on weighted residuals, `steps` steps from `x`.
 * `res(x)` gives one residual per point; `w` weighs each one's square.
 */
function lm(x0: number[], res: (x: number[]) => number[], eps: number[], w: number[], steps: number): number[] {
    let x = x0, r = res(x);
    const cost = (rr: number[]): number => rr.reduce((s, v, i) => s + w[i] * v * v, 0);
    let c = cost(r), lambda = 1e-3;
    const n = x.length;
    for (let it = 0; it < steps; it++) {
        const J = eps.map((e, k) => { const y = [...x]; y[k] += e; return res(y).map((v, i) => (v - r[i]) / e); });
        const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => J[i].reduce((s, v, m) => s + w[m] * v * J[j][m], 0)));
        const g = Array.from({ length: n }, (_, i) => J[i].reduce((s, v, m) => s + w[m] * v * r[m], 0));
        let improved = false;
        for (let tries = 0; tries < 6 && !improved; tries++) {
            const B = A.map((row, i) => row.map((v, j) => v + (i === j ? lambda * (A[i][i] + 1e-12) : 0)));
            const d = solveN(B, g.map((v) => -v));
            if (!d) { lambda *= 10; continue; }
            const y = x.map((v, i) => v + d[i]);
            const ry = res(y), cy = cost(ry);
            if (cy < c) { x = y; r = ry; c = cy; lambda /= 3; improved = true; } else lambda *= 10;
        }
        if (!improved) break;
    }
    return x;
}

/**
 * The surface of the same kind as `s` that comes closest to the points at
 * their farthest (minimax, not least squares), by Lawson's reweighting:
 * each round weighs every point by how far it still is, so the fit leans
 * toward the worst. The gap is a largest distance, so this is the fit it
 * asks for; it lets two charts merge that least squares just misses.
 */
function minimax(pt: Patch, s: Developable, rounds = 6): Developable {
    const pts = pt.points.length > 400 ? Array.from({ length: 400 }, (_, i) => pt.points[Math.floor((i * pt.points.length) / 400)]) : pt.points;
    const scale = Math.max(1e-9, ...pts.map((p) => Math.hypot(...sub(p, pts[0]))));
    const dir = (th: number, ph: number): V3 => [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)];
    const angles = (a: V3): [number, number] => [Math.acos(Math.max(-1, Math.min(1, a[2]))), Math.atan2(a[1], a[0])];
    let x: number[], toS: (x: number[]) => Developable, res: (x: number[]) => number[], eps: number[];
    if (s.kind === 'plane') {
        x = [...angles(s.normal), s.d];
        toS = (y) => ({ kind: 'plane', normal: dir(y[0], y[1]), d: y[2] });
        res = (y) => { const n = dir(y[0], y[1]); return pts.map((p) => dot(p, n) - y[2]); };
        eps = [1e-7, 1e-7, 1e-6 * scale];
    } else if (s.kind === 'cylinder') {
        x = [...s.center, ...angles(s.axis), s.radius];
        toS = (y) => ({ kind: 'cylinder', center: [y[0], y[1], y[2]], axis: dir(y[3], y[4]), radius: y[5] });
        res = (y) => {
            const a = dir(y[3], y[4]);
            return pts.map((p) => { const q: V3 = [p[0] - y[0], p[1] - y[1], p[2] - y[2]], h = dot(q, a); return Math.hypot(q[0] - h * a[0], q[1] - h * a[1], q[2] - h * a[2]) - y[5]; });
        };
        eps = [1e-6 * scale, 1e-6 * scale, 1e-6 * scale, 1e-7, 1e-7, 1e-6 * scale];
    } else {
        x = [...s.apex, ...angles(s.axis), s.halfAngle];
        toS = (y) => ({ kind: 'cone', apex: [y[0], y[1], y[2]], axis: dir(y[3], y[4]), halfAngle: y[5] });
        res = (y) => {
            const a = dir(y[3], y[4]), ca = Math.cos(y[5]), sa = Math.sin(y[5]);
            return pts.map((p) => { const q: V3 = [p[0] - y[0], p[1] - y[1], p[2] - y[2]], h = dot(q, a); return Math.hypot(q[0] - h * a[0], q[1] - h * a[1], q[2] - h * a[2]) * ca - h * sa; });
        };
        eps = [1e-6 * scale, 1e-6 * scale, 1e-6 * scale, 1e-7, 1e-7, 1e-7];
    }
    let w = pts.map(() => 1 / pts.length);
    let best = s, bestGap = gapOf(s, pts);
    for (let round = 0; round < rounds; round++) {
        x = lm(x, res, eps, w, 6);
        const cand = toS(x), g = gapOf(cand, pts);
        if (g < bestGap && !aroundApex(cand, pt.points)) { best = cand; bestGap = g; }
        const r = res(x).map(Math.abs);
        const sum = w.reduce((t, v, i) => t + v * r[i], 0);
        if (!(sum > 0)) break;
        w = w.map((v, i) => (v * r[i]) / sum + 1e-12);
    }
    return best;
}

/**
 * Whether a cone's apex sits among the points: some point is nearer the
 * apex than three tenths of the farthest, or past it. Developing a piece around
 * its apex stretches it, so a fit may not move the apex there.
 */
function aroundApex(s: Developable, pts: V3[]): boolean {
    if (s.kind !== 'cone') return false;
    const ca = Math.cos(s.halfAngle), sa = Math.sin(s.halfAngle);
    let near = Infinity, far = 0;
    for (const p of pts) {
        const q = sub(p, s.apex), h = dot(q, s.axis), d = Math.hypot(q[0], q[1], q[2]);
        const rho = Math.hypot(q[0] - h * s.axis[0], q[1] - h * s.axis[1], q[2] - h * s.axis[2]);
        if (h * ca + rho * sa < 0) return true;
        near = Math.min(near, d); far = Math.max(far, d);
    }
    return near < 0.3 * far;
}

function solveN(A: number[][], b: number[]): number[] | null {
    const n = b.length, M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
        if (Math.abs(M[p][c]) < 1e-300) return null;
        [M[c], M[p]] = [M[p], M[c]];
        for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((row, i) => row[n] / M[i][i]);
}

/**
 * The best of plane, cylinder and cone for a patch: the one with the
 * smallest gap. With `target`, a best gap over the target but within
 * three times it gets a Gauss–Newton refinement of its nearest cone, and
 * one within twice it the minimax fit (unless `refine` is false).
 */
/** Whether fits try the minimax refinement (a switch for comparing). */
export const MINIMAX = { on: true };

/** Whether fits come from the Commonplace kernel's fitter (`kernel-stl` `fitSurface`) rather than ours (a switch for comparing). */
export const KERNEL_FIT = { on: false };

/** The kernel's fitted surface as ours. */
function fromKernel(f: FittedSurface): Developable | null {
    if (f.kind === 'plane') { const n = [...f.normal] as V3; return { kind: 'plane', normal: n, d: dot(n, [...f.origin] as V3) }; }
    if (f.kind === 'cylinder') return { kind: 'cylinder', axis: [...f.axis] as V3, center: [...f.origin] as V3, radius: f.radius };
    if (f.kind === 'cone') return { kind: 'cone', axis: [...f.axis] as V3, apex: [...f.apex] as V3, halfAngle: f.halfAngle };
    return null;
}
function toKernel(s: Developable): FittedSurface {
    if (s.kind === 'plane') { const u = unit(cross(s.normal, Math.abs(s.normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])); const o: V3 = [s.normal[0] * s.d, s.normal[1] * s.d, s.normal[2] * s.d]; return { kind: 'plane', origin: o, normal: s.normal, uAxis: u, vAxis: cross(s.normal, u) }; }
    if (s.kind === 'cylinder') return { kind: 'cylinder', origin: s.center, axis: s.axis, radius: s.radius };
    return { kind: 'cone', apex: s.apex, axis: s.axis, halfAngle: s.halfAngle };
}

/** {@link fitDevelopable} by the kernel's fitter: the best of plane, cylinder and cone by least squares, and its minimax fit when just over the target. */
function fitByKernel(pt: Patch, target: number | undefined, refine: boolean): Fit {
    const patch = { points: pt.mesh!.points.map(([x, y, z]) => ({ x, y, z })), triangles: pt.mesh!.triangles };
    let best: Fit | null = null;
    for (const kind of ['plane', 'cylinder', 'cone'] as const) {
        const f = logged('fitSurface', () => kernelFitSurface(patch, { kind }), (r) => [true, r ? `${kind}, ${patch.triangles.length} triangles` : `no ${kind} fits`]);
        const s = f && fromKernel(f.surface);
        if (!s || aroundApex(s, pt.points)) continue;
        const g = gapOf(s, pt.points);
        if (!best || g < best.gap) best = { surface: s, gap: g };
    }
    if (!best) return { surface: fitPlane(pt), gap: Infinity };
    if (refine && target !== undefined && best.gap > target && best.gap < 2 * target) {
        const kind = best.surface.kind;
        const f = logged('fitSurface', () => kernelFitSurface(patch, { kind, objective: 'minimax', start: toKernel(best!.surface) }), (r) => [true, r ? `${kind} minimax, ${patch.triangles.length} triangles` : `no ${kind} fits`]);
        const s = f && fromKernel(f.surface);
        if (s && !aroundApex(s, pt.points)) { const g = gapOf(s, pt.points); if (g < best.gap) best = { surface: s, gap: g }; }
    }
    return best;
}

export function fitDevelopable(pt: Patch, target?: number, refine = true): Fit {
    if (KERNEL_FIT.on && pt.mesh) return fitByKernel(pt, target, refine);
    let best: Fit = { surface: fitPlane(pt), gap: 0 };
    best.gap = gapOf(best.surface, pt.points);
    let bestCone: Fit | null = null;
    for (const s of [fitCylinder(pt), ...fitCones(pt)]) {
        if (!s) continue;
        const g = gapOf(s, pt.points);
        if (s.kind === 'cone' && (!bestCone || g < bestCone.gap)) bestCone = { surface: s, gap: g };
        if (g < best.gap) best = { surface: s, gap: g };
    }
    if (target !== undefined && best.gap > target && best.gap < 3 * target && bestCone && bestCone.surface.kind === 'cone') {
        const s = refineCone(pt, bestCone.surface);
        const g = gapOf(s, pt.points);
        if (g < best.gap) best = { surface: s, gap: g };
    }
    // Still over, but not by much: the minimax fit of the best one.
    if (refine && MINIMAX.on && target !== undefined && best.gap > target && best.gap < 2 * target) {
        const s = minimax(pt, best.surface);
        const g = gapOf(s, pt.points);
        if (g < best.gap) best = { surface: s, gap: g };
    }
    return best;
}

/** Experiment 5: fits whose axis (and apex) come from a known neighbour's surface, refined by minimax when near. */
export function fitAbout(pt: Patch, prior: Developable, target: number): Fit {
    let s: Developable | null = null;
    if (prior.kind === 'plane') {
        let dd = 0, w = 0;
        pt.centroids.forEach((c, i) => { dd += dot(prior.normal, c) * pt.areas[i]; w += pt.areas[i]; });
        s = { kind: 'plane', normal: prior.normal, d: dd / (w || 1) };
    } else if (prior.kind === 'cylinder') {
        const axis = prior.axis;
        const u = unit(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), v = cross(axis, u);
        const A: M3 = [0, 0, 0, 0, 0, 0, 0, 0, 0]; const b: V3 = [0, 0, 0];
        for (const p of pt.points) { const x = dot(p, u), y = dot(p, v), r = [x, y, 1], z = -(x * x + y * y); for (let i = 0; i < 3; i++) { b[i] += r[i] * z; for (let j = 0; j < 3; j++) A[3 * i + j] += r[i] * r[j]; } }
        const q = solve3(A, b);
        if (q) { const cx = -q[0] / 2, cy = -q[1] / 2, r2 = cx * cx + cy * cy - q[2]; if (r2 > 0) s = { kind: 'cylinder', axis, center: [cx * u[0] + cy * v[0], cx * u[1] + cy * v[1], cx * u[2] + cy * v[2]], radius: Math.sqrt(r2) }; }
    } else s = coneAbout(pt, prior.axis, prior.apex);
    if (!s || aroundApex(s, pt.points)) return { surface: prior, gap: Infinity };
    let best: Fit = { surface: s, gap: gapOf(s, pt.points) };
    for (const start of [s, prior]) {
        const g0 = gapOf(start, pt.points);
        if (g0 > target && g0 < 3 * target) { const m = minimax(pt, start); if (!aroundApex(m, pt.points)) { const g = gapOf(m, pt.points); if (g < best.gap) best = { surface: m, gap: g }; } }
    }
    return best;
}
