/**
 * Phase 3 through the Commonplace kernel: each chart (`charts.ts`) becomes
 * one exact kernel face, laid flat by the kernel's `unfold`.
 *
 * - A plane chart is its outline, drawn closed.
 * - A cylinder or cone chart is drawn on a band of its surface: a straight
 *   generator revolved about the axis (`revolve`), which the kernel holds
 *   as exact ruled faces. The outline is drawn on the band's middle face
 *   (`draw.line` with `surfaceHostFaceId`), whose sides follow the surface.
 *
 * The kernel 0.1.3 refuses an outline that crosses from one face of a band
 * to the next (kernel issue 264), so a chart wider than the middle face, or
 * one that wraps, is not built here: it comes back with a reason.
 *
 * Lengths go to the kernel in meters (its paper output reads 1 unit as
 * 1 m) and come back in model units.
 */
import {
    HalfEdgeMesh,
    draw,
    loadKernel,
    meshVerbContext,
    revolve,
    setMeshPostconditionGate,
    unfold,
} from '@commonplace-technologies/kernel';
import type { Developable } from './developable';
import { vtx, type MeshTopology } from './mesh';
import { cross, dot, sub, unit, type V2, type V3 } from './vec';

export interface KernelPiece {
    /** The flat outline(s), model units: the first is the outer loop. */
    loops: V2[][];
    /** Largest edge-length strain the kernel measured: 0 when exact. */
    strain: number;
    exact: boolean;
}

export type KernelResult = { ok: true; piece: KernelPiece } | { ok: false; reason: string };

let ready: Promise<void> | null = null;
/** Load the kernel's lazy parts once, with its postcondition gate on. */
export function kernelReady(): Promise<void> {
    ready ??= loadKernel().then(() => { setMeshPostconditionGate(true); });
    return ready;
}

/** The chart's boundary loops as vertex indices, each in the triangles' winding. */
export function boundaryLoops(top: MeshTopology, tris: number[]): number[][] {
    const inSet = new Set(tris), m = top.mesh;
    const isOut = (he: number): boolean => { const tw = top.twin[he]; return tw < 0 || !inSet.has(Math.floor(tw / 3)); };
    const used = new Set<number>(), loops: number[][] = [];
    for (const t of tris) for (let k = 0; k < 3; k++) {
        const start = 3 * t + k;
        if (!isOut(start) || used.has(start)) continue;
        const loop: number[] = [];
        let he = start;
        for (let guard = 0; guard < 4 * tris.length + 8; guard++) {
            used.add(he);
            loop.push(m.tri[he]);
            // The next boundary side starts where this one ends: turn about that vertex inside the chart.
            let nx = 3 * Math.floor(he / 3) + ((he % 3) + 1) % 3;
            for (let spin = 0; !isOut(nx) && spin < 64; spin++) {
                const tw = top.twin[nx];
                nx = 3 * Math.floor(tw / 3) + ((tw % 3) + 1) % 3;
            }
            if (!isOut(nx)) return [];
            he = nx;
            if (he === start) break;
        }
        loops.push(loop);
    }
    return loops;
}

/** Douglas–Peucker on a closed loop of points, keeping corners within `tol`. */
function simplify(pts: V3[], tol: number): V3[] {
    const n = pts.length;
    if (n <= 8) return pts;
    const keep = new Uint8Array(n);
    const segDist = (p: V3, a: V3, b: V3): number => {
        const ab = sub(b, a), ap = sub(p, a), l2 = dot(ab, ab);
        const s = l2 > 0 ? Math.max(0, Math.min(1, dot(ap, ab) / l2)) : 0;
        const q: V3 = [a[0] + s * ab[0] - p[0], a[1] + s * ab[1] - p[1], a[2] + s * ab[2] - p[2]];
        return Math.hypot(q[0], q[1], q[2]);
    };
    const run = (i: number, j: number): void => {
        let best = -1, at = -1;
        for (let k = i + 1; k < j; k++) { const d = segDist(pts[k % n], pts[i % n], pts[j % n]); if (d > best) { best = d; at = k; } }
        if (best > tol) { keep[at % n] = 1; run(i, at); run(at, j); }
    };
    const third = Math.floor(n / 3);
    keep[0] = keep[third] = keep[2 * third] = 1;
    run(0, third); run(third, 2 * third); run(2 * third, n);
    return pts.filter((_, i) => keep[i]);
}

/** Frame about a cylinder's or cone's axis, and each point's angle and generator coordinate. */
function frame(s: Extract<Developable, { kind: 'cylinder' | 'cone' }>) {
    const a = s.axis, t: V3 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = unit(cross(a, t)), e2 = cross(a, e1);
    const base = s.kind === 'cylinder' ? s.center : s.apex;
    const sa = s.kind === 'cone' ? Math.sin(s.halfAngle) : 0, ca = s.kind === 'cone' ? Math.cos(s.halfAngle) : 1;
    /** Angle about the axis, and distance along the generator (height on a cylinder, slant from the apex on a cone). */
    const at = (p: V3): [number, number] => {
        const q = sub(p, base), h = dot(q, a), x = dot(q, e1), y = dot(q, e2);
        return [Math.atan2(y, x), s.kind === 'cylinder' ? h : h * ca + Math.hypot(x, y) * sa];
    };
    /** The point on the surface at angle th, generator coordinate g. */
    const on = (th: number, g: number): V3 => {
        const rho = s.kind === 'cylinder' ? s.radius : g * sa, h = s.kind === 'cylinder' ? g : g * ca;
        const c = Math.cos(th), si = Math.sin(th);
        return [base[0] + h * a[0] + rho * (c * e1[0] + si * e2[0]), base[1] + h * a[1] + rho * (c * e1[1] + si * e2[1]), base[2] + h * a[2] + rho * (c * e1[2] + si * e2[2])];
    };
    return { at, on, base };
}

const toM = (p: V3, k: number): [number, number, number] => [p[0] * k, p[1] * k, p[2] * k];

/**
 * Build one chart as a kernel face and unfold it. `metersPerUnit` scales
 * model units to meters; `tol` is how far, in model units, the drawn
 * outline may cut inside the chart's own boundary (it is simplified).
 */
export async function kernelPiece(
    top: MeshTopology, tris: number[], s: Developable, opts: { metersPerUnit: number; tol: number },
): Promise<KernelResult> {
    await kernelReady();
    const loops = boundaryLoops(top, tris);
    if (loops.length === 0) return { ok: false, reason: 'its outline could not be traced' };
    if (loops.length > 1) return { ok: false, reason: 'it has a hole or wraps around (more than one outline)' };
    const k = opts.metersPerUnit, mesh = new HalfEdgeMesh(), ctx = meshVerbContext(mesh);
    const raw = loops[0].map((v) => vtx(top.mesh, v));
    let outline: V3[];
    let host: string | undefined;
    if (s.kind === 'plane') {
        const d = s.d;
        outline = simplify(raw.map((p): V3 => { const e = dot(p, s.normal) - d; return [p[0] - e * s.normal[0], p[1] - e * s.normal[1], p[2] - e * s.normal[2]]; }), opts.tol);
    } else {
        const f = frame(s);
        // Unwrap the angles along the outline.
        const ag = raw.map(f.at);
        for (let i = 1; i < ag.length; i++) {
            while (ag[i][0] - ag[i - 1][0] > Math.PI) ag[i][0] -= 2 * Math.PI;
            while (ag[i - 1][0] - ag[i][0] > Math.PI) ag[i][0] += 2 * Math.PI;
        }
        if (Math.abs(ag[ag.length - 1][0] - ag[0][0]) > Math.PI) return { ok: false, reason: 'it wraps around its axis' };
        const ths = ag.map((x) => x[0]), gs = ag.map((x) => x[1]);
        const t0 = Math.min(...ths), t1 = Math.max(...ths), span = t1 - t0;
        // The band's three faces are each a third of the sweep; the chart sits in the middle one with 5% to spare.
        const sweep = 3 * span * 1.1;
        if (sweep > 2 * Math.PI) return { ok: false, reason: `it spans ${Math.round(span * 180 / Math.PI)}°, wider than one face of a band (kernel issue 264)` };
        const g0 = Math.min(...gs), g1 = Math.max(...gs), pad = 0.05 * (g1 - g0) + opts.tol;
        const lo = s.kind === 'cone' ? Math.max(g0 - pad, 0.02 * (g1 - g0) + 1e-9) : g0 - pad;
        if (s.kind === 'cone' && g0 - pad <= 0) return { ok: false, reason: 'it reaches its cone\'s apex' };
        const start = t0 - span * 1.15;
        const gen = await draw.line(ctx, { points: [toM(f.on(start, lo), k), toM(f.on(start, g1 + pad), k)] });
        if (!gen.ok || !gen.value) return { ok: false, reason: `the generator was refused: ${gen.error?.message}` };
        const axisTo: V3 = [f.base[0] + s.axis[0], f.base[1] + s.axis[1], f.base[2] + s.axis[2]];
        const rev = await revolve(ctx, { profile: { kind: 'wire', edgeIds: gen.value.halfEdgeIds }, axis: { from: toM(f.base, k), to: toM(axisTo, k) }, degrees: sweep * 180 / Math.PI });
        if (!rev.ok) return { ok: false, reason: `the band was refused: ${rev.error?.message}` };
        // The middle face: the one whose corners straddle the chart's middle angle.
        const mid = (t0 + t1) / 2;
        const faces = [...mesh.faces.values()];
        const angle = (p: { x: number; y: number; z: number }): number => {
            const th = f.at([p.x / k, p.y / k, p.z / k])[0];
            let d = th - mid;
            while (d > Math.PI) d -= 2 * Math.PI;
            while (d < -Math.PI) d += 2 * Math.PI;
            return d;
        };
        const middle = faces.find((fc) => {
            const ds = mesh.getFaceHalfEdges(fc).map((h) => angle(h.vertex.position));
            return Math.min(...ds) < 0 && Math.max(...ds) > 0;
        });
        if (!middle) return { ok: false, reason: 'the band had no face at the chart' };
        host = middle.id;
        outline = simplify(ag.map(([th, g]) => f.on(th, g)), opts.tol);
    }
    const before = new Set(mesh.faces.keys());
    const drawn = await draw.line(ctx, { points: outline.map((p) => toM(p, k)), closed: true, ...(host ? { surfaceHostFaceId: host } : {}) });
    if (!drawn.ok) return { ok: false, reason: `its outline was refused: ${drawn.error?.message}` };
    const made = [...mesh.faces.values()].filter((fc) => !before.has(fc.id));
    // The chart's face: the new face bounded by the drawn outline (the smaller side on a band).
    const ids = new Set(drawn.value!.halfEdgeIds);
    const face = made.find((fc) => fc.id !== host && mesh.getFaceHalfEdges(fc).some((h) => ids.has(h.id) || (h.twin && ids.has(h.twin.id))));
    if (!face) return { ok: false, reason: 'no face was made from its outline' };
    const flat = unfold(mesh, [face.id], { exactOnly: true });
    const piece = flat.islands[0]?.pieces[0];
    if (!piece) return { ok: false, reason: `the kernel did not lay it flat: ${flat.refused[0]?.code ?? 'no piece'}` };
    return {
        ok: true,
        piece: { loops: piece.loops.map((l) => l.map(([x, y]): V2 => [x / k, y / k])), strain: piece.strain, exact: piece.exact },
    };
}
