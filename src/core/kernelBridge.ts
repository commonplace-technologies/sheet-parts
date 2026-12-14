/**
 * Fitted parts through the Commonplace kernel: each part (`fitted.ts`)
 * becomes one exact kernel face, and the kernel's `unfold` lays it flat.
 *
 * The face is written as a kernel mesh document and read with `loadMesh`
 * (a part that turns past a third of a turn about its axis goes as strips),
 * which validates it:
 * - on a plane, a `planar` face bounded by straight edges;
 * - on a cylinder or cone, a `trimmed-rail` face. Its surface is the rail
 *   pair of two coaxial circles: `S(u, v) = (1 − v)·A(u) + v·B(u)`, which
 *   is exactly the cylinder or the cone. Its edges are `trim-rim` curves,
 *   straight lines in `(u, v)`, so they lie on the surface.
 *
 * Lengths go to the kernel in meters (its paper output reads 1 unit as
 * 1 m) and come back in model units.
 */
import { kernelTessellation, loadKernel, loadMesh, unfold } from '@commonplace-technologies/kernel';
import type { Developable } from './developable';
import { cross, dot, sub, unit, type V2, type V3 } from './vec';

export interface KernelPiece {
    /** The flat outline(s), model units: the first is the outer loop. */
    loops: V2[][];
    /** Largest edge-length strain the kernel measured: 0 when exact. */
    strain: number;
    exact: boolean;
    /** How many faces the part went to the kernel as (strips of a part that turns past half a turn). */
    strips: number;
    /** The kernel's triangles of the face, model units, when asked for. */
    tris?: Float32Array;
}

export type KernelResult = { ok: true; piece: KernelPiece } | { ok: false; reason: string };

let ready: Promise<void> | null = null;
/** Load the kernel's lazy parts once. */
export function kernelReady(): Promise<void> {
    ready ??= loadKernel();
    return ready;
}

type P3 = [number, number, number];
const FORMAT_VERSION = '2026-05-06';

/** A one-face mesh document: `loops[0]` the outer loop's corners, the rest holes; `curve(l, i)` the edge from corner i to i + 1 of loop l. */
function oneFace(loops: P3[][], surface: object, curve: (l: number, i: number) => object | undefined): object {
    const vertices: object[] = [], halfEdges: object[] = [];
    loops.forEach((pts, l) => {
        const n = pts.length, v = (i: number) => `v${l}_${i}`, h = (i: number) => `h${l}_${i}`, t = (i: number) => `t${l}_${i}`;
        pts.forEach((position, i) => vertices.push({ id: v(i), position, halfEdge: h(i) }));
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n, c = curve(l, i);
            // h runs v·i → v·j in the face; t, its twin, runs back with no face.
            halfEdges.push({ id: h(i), vertex: v(j), twin: t(i), next: h(j), prev: h((i + n - 1) % n), face: 'f', ...(c ? { curve: c } : {}) });
            halfEdges.push({ id: t(i), vertex: v(i), twin: h(i), next: t((i + n - 1) % n), prev: t(j), ...(c ? { curve: c } : {}) });
        }
    });
    return {
        format: 'commonplace-kernel-mesh', formatVersion: FORMAT_VERSION,
        mesh: { vertices, halfEdges, faces: [{ id: 'f', outerLoop: 'h0_0', innerLoops: loops.slice(1).map((_, l) => `h${l + 1}_0`), surface }] },
    };
}

const area = (l: V2[]): number => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };

/**
 * The mesh document for a part: its outline `loop` (points on or near the
 * surface, model units), the same corners as sheet-parts laid them flat
 * (`flat`), on surface `s`. The corners' places on a cylinder or cone come
 * from the flat outline, so the kernel's face is the piece sheet-parts
 * developed, seams and all, whatever way the outline turns about the axis.
 */
export function partDocument(loop: V3[], flat: V2[], s: Developable, metersPerUnit: number, holes: V3[][] = []): { docs: object[] } | { reason: string } {
    const k = metersPerUnit;
    if (loop.length < 3) return { reason: 'its outline has fewer than three corners' };
    if (s.kind === 'plane') {
        const u = unit(cross(s.normal, Math.abs(s.normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), v = cross(s.normal, u);
        const onPlane = (l: V3[]): V3[] => l.map((p): V3 => { const e = dot(p, s.normal) - s.d; return [p[0] - e * s.normal[0], p[1] - e * s.normal[1], p[2] - e * s.normal[2]]; });
        const turn = (l: V3[]): number => area(l.map((p): V2 => [dot(p, u), dot(p, v)]));
        // The outer loop counterclockwise about the plane's normal, holes clockwise.
        let pts = onPlane(loop);
        if (turn(pts) < 0) pts = pts.reverse();
        const inner = holes.filter((h) => h.length >= 3).map((h) => { const q = onPlane(h); return turn(q) > 0 ? q.reverse() : q; });
        return { docs: [oneFace([pts, ...inner].map((l) => l.map((p): P3 => [p[0] * k, p[1] * k, p[2] * k])), { kind: 'planar' }, () => undefined)] };
    }
    const a = s.axis, e1 = unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(a, e1);
    const base = s.kind === 'cylinder' ? s.center : s.apex;
    const sa = s.kind === 'cone' ? Math.sin(s.halfAngle) : 0;
    const raw = loop.map((p): number => { const q = sub(p, base); return Math.atan2(dot(q, e2), dot(q, e1)); });
    // The flat outline's own coordinates: the angle about the axis up to a turn and a sign
    // (the flat part may be mirrored), and the place along the generator.
    // On a cone, a corner at the apex (the flat origin) has no angle of its own: it takes its neighbours'.
    const reach = s.kind === 'cone' ? Math.max(...flat.map((q) => Math.hypot(q[0], q[1]))) : 0;
    const isApex = flat.map((q) => s.kind === 'cone' && Math.hypot(q[0], q[1]) <= 1e-9 * reach);
    const apexes = isApex.filter(Boolean).length;
    if (apexes > 1) return { reason: 'it meets its cone\'s apex more than once' };
    if (apexes && holes.some((h) => h.length >= 3)) return { reason: 'it has a hole and reaches its cone\'s apex' };
    let phi = 0, started = false;
    const fa = flat.map((q, i): V2 => {
        if (s.kind === 'cylinder') return [q[0] / s.radius, q[1]];
        if (isApex[i]) return [NaN, 0];
        let f = Math.atan2(q[1], q[0]);
        if (started) { while (f - phi > Math.PI) f -= 2 * Math.PI; while (phi - f > Math.PI) f += 2 * Math.PI; }
        phi = f; started = true;
        return [f / sa, Math.hypot(q[0], q[1])];
    });
    // A piece around its cone's apex: its flat outline winds round the origin.
    if (s.kind === 'cone' && !apexes) {
        let f = phi, g = Math.atan2(flat[0][1], flat[0][0]);
        while (g - f > Math.PI) g -= 2 * Math.PI; while (f - g > Math.PI) g += 2 * Math.PI;
        if (Math.abs(g - fa[0][0] * sa) > Math.PI) return { reason: 'it surrounds its cone\'s apex' };
    }
    // The sign, and the turn that puts the first corner at its angle on the model.
    const wrap = (x: number): number => x - 2 * Math.PI * Math.round(x / (2 * Math.PI));
    const i0 = isApex.indexOf(false);
    const miss = (sg: number): number => fa.reduce((m, [t], i) => isApex[i] ? m : m + Math.abs(wrap(raw[i] - raw[i0] - sg * (t - fa[i0][0]))), 0);
    const sg = miss(1) <= miss(-1) ? 1 : -1;
    const at = (q: V2, t0: number): V2 => [raw[i0] + sg * (q[0] - t0), q[1]];
    const tg = fa.map((q) => at(q, fa[i0][0]));
    const ts = tg.map((x) => x[0]).filter((x) => !Number.isNaN(x)), gs = tg.map((x) => x[1]);
    const tMin = Math.min(...ts), tMax = Math.max(...ts), gMin = Math.min(...gs), gMax = Math.max(...gs);
    const gPad = 0.02 * (gMax - gMin) + 1e-9;
    // On a cone a straight flat side is not straight in (angle, distance): follow it in steps.
    // The apex goes in as two points at distance 0, at the angles of the rulings on either side of it
    // (the kernel's face meets the apex along two rulings).
    const pts: V2[] = [];
    const n = flat.length;
    for (let i = 0; i < n; i++) {
        if (isApex[i]) {
            const before = tg[(i + n - 1) % n][0], after = tg[(i + 1) % n][0];
            if (Math.abs(after - before) < 1e-9) return { reason: 'it meets its cone\'s apex in a point' };
            pts.push([before, 0], [after, 0]);
            continue;
        }
        pts.push(tg[i]);
        if (s.kind !== 'cone' || isApex[(i + 1) % n]) continue;
        const p = flat[i], q = flat[(i + 1) % n], steps = Math.min(16, Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (0.02 * (gMax - gMin) + 1e-9))));
        let f = Math.atan2(p[1], p[0]);
        const f0 = f;
        for (let j = 1; j < steps; j++) {
            const x = p[0] + (j / steps) * (q[0] - p[0]), y = p[1] + (j / steps) * (q[1] - p[1]);
            let g = Math.atan2(y, x);
            while (g - f > Math.PI) g -= 2 * Math.PI; while (f - g > Math.PI) g += 2 * Math.PI;
            f = g;
            pts.push([tg[i][0] + sg * (g - f0) / sa, Math.hypot(x, y)]);
        }
    }
    // A face that turns all the way round would meet itself along its seam, and
    // the kernel reads a trim-rim edge back from its points in space: past a third
    // of a turn, the part goes to the kernel as strips of at most a third each.
    const strips = Math.max(1, Math.ceil((tMax - tMin) / ((2 * Math.PI) / 3) - 1e-9));
    const inner = holes.filter((h) => h.length >= 3);
    if (inner.length) {
        // A holed piece stays one face (strips would cut through the hole): the kernel lays a face flat up to a whole turn.
        if (tMax - tMin >= 2 * Math.PI - 1e-6) return { reason: 'it has a hole and turns all the way round' };
        // A hole's corners in the outer loop's (angle, distance): the angle of each point about the axis, taken
        // within half a turn of the outline's middle, and its place along the generator.
        const mid = (tMin + tMax) / 2;
        const holeTG = inner.map((h) => h.map((p): V2 => {
            const q = sub(p, base);
            let t = Math.atan2(dot(q, e2), dot(q, e1));
            while (t - mid > Math.PI) t -= 2 * Math.PI; while (mid - t > Math.PI) t += 2 * Math.PI;
            return [t, s.kind === 'cylinder' ? dot(q, a) : Math.hypot(q[0], q[1], q[2])];
        }));
        return { docs: [railFace(pts, s, k, gPad, holeTG)] };
    }
    const polys = strips === 1 ? [pts] : Array.from({ length: strips }, (_, i) => clipStrip(pts, tMin + ((tMax - tMin) * i) / strips, tMin + ((tMax - tMin) * (i + 1)) / strips)).filter((q) => q.length >= 3);
    return { docs: polys.map((poly) => railFace(poly, s, k, gPad)) };
}

/** The part of a polygon in (angle, distance) between two angles (Sutherland–Hodgman). */
function clipStrip(poly: V2[], lo: number, hi: number): V2[] {
    const clip = (pts: V2[], inside: (p: V2) => boolean, cut: (p: V2, q: V2) => V2): V2[] => {
        const out: V2[] = [];
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i], q = pts[(i + 1) % pts.length];
            if (inside(p)) { out.push(p); if (!inside(q)) out.push(cut(p, q)); } else if (inside(q)) out.push(cut(p, q));
        }
        return out;
    };
    const at = (c: number) => (p: V2, q: V2): V2 => { const f = (c - p[0]) / (q[0] - p[0]); return [c, p[1] + f * (q[1] - p[1])]; };
    return clip(clip(poly, (p) => p[0] >= lo, at(lo)), (p) => p[0] <= hi, at(hi));
}

/** One trimmed-rail face on a cylinder or cone, bounded by the polygon `pts` in (angle, distance along the generator). */
function railFace(pts: V2[], s: Developable & { kind: 'cylinder' | 'cone' }, k: number, gPadAll: number, holes: V2[][] = []): object {
    const a = s.axis, e1 = unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(a, e1);
    const base = s.kind === 'cylinder' ? s.center : s.apex;
    const sa = s.kind === 'cone' ? Math.sin(s.halfAngle) : 0, ca = s.kind === 'cone' ? Math.cos(s.halfAngle) : 1;
    const ts = pts.map((x) => x[0]), gs = pts.map((x) => x[1]);
    const tMin = Math.min(...ts), tMax = Math.max(...ts), gMin = Math.min(...gs), gMax = Math.max(...gs);
    const tPad = Math.max(0, Math.min(0.02, (2 * Math.PI - (tMax - tMin)) / 2)), gPad = Math.max(gPadAll, 1e-9);
    const t0 = tMin - tPad, sweep = tMax - tMin + 2 * tPad;
    const g0 = s.kind === 'cone' ? Math.max(gMin - gPad, 0.5 * gMin) : gMin - gPad, g1 = gMax + gPad;
    const center = (g: number): V3 => {
        const h = s.kind === 'cylinder' ? g : g * ca;
        return [base[0] + h * a[0], base[1] + h * a[1], base[2] + h * a[2]];
    };
    const radius = (g: number): number => (s.kind === 'cylinder' ? s.radius : g * sa);
    const ref: V3 = [0, 1, 2].map((i) => Math.cos(t0) * e1[i] + Math.sin(t0) * e2[i]) as V3;
    const bi = cross(a, ref);
    const rail = (g: number) => g === 0
        ? { type: 'segment', a: base.map((x) => x * k), b: base.map((x) => x * k) }
        : { type: 'arc', center: center(g).map((x) => x * k), normal: a, radius: radius(g) * k, startAngle: 0, sweepAngle: sweep, refAxis: ref };
    const railA = rail(g0), railB = rail(g1);
    const toUV = ([t, g]: V2): V2 => [(t - t0) / sweep, (g - g0) / (g1 - g0)];
    let uv = pts.map(toUV);
    // The face's front is S_u × S_v; its outer loop runs counterclockwise in (u, v), its holes clockwise.
    if (area(uv) < 0) uv = uv.reverse();
    const inner = holes.map((h) => { const q = h.map(toUV); return area(q) > 0 ? q.reverse() : q; });
    const S = ([u, v]: V2): P3 => {
        const th = u * sweep, g = g0 + v * (g1 - g0), c = center(g), r = radius(g);
        return [0, 1, 2].map((i) => (c[i] + r * (Math.cos(th) * ref[i] + Math.sin(th) * bi[i])) * k) as P3;
    };
    const host = { railA, railB };
    // At the apex (rail A a point), two corners on v = 0 are one vertex: the apex, between two rulings.
    let apex = -1;
    if (g0 === 0) {
        const low = uv.map(([, v]) => v <= 1e-12);
        const at = low.findIndex((x, i) => x && low[(i + 1) % uv.length]);
        if (at >= 0) {
            const n = uv.length;
            uv = Array.from({ length: n - 2 }, (_, m) => uv[(at + 2 + m) % n]);
            uv.push([NaN, 0]);
            apex = n - 2;
        }
    }
    const loops = [uv, ...inner];
    const place = (q: V2): P3 => (Number.isNaN(q[0]) ? base.map((x) => x * k) as P3 : S(q));
    return oneFace(loops.map((l) => l.map(place)), { kind: 'trimmed-rail', railA, railB, sourceKind: 'ruled' },
        (l, i) => {
            const j = (i + 1) % loops[l].length;
            if (l === 0 && (i === apex || j === apex)) return undefined;
            return { type: 'trim-rim', host, uvCurve: { type: 'uv-line', start: loops[l][i], end: loops[l][j] }, offset: 0 };
        });
}

/** Lay a part flat through the kernel: its outline (and the same corners flat) on its surface, read as one face (or a few strips) and unfolded exactly. */
export async function kernelPiece(loop: V3[], flat: V2[], s: Developable, metersPerUnit: number, triangles = false, holes: V3[][] = []): Promise<KernelResult> {
    await kernelReady();
    const made = partDocument(loop, flat, s, metersPerUnit, holes);
    if ('reason' in made) return { ok: false, reason: made.reason };
    const k = metersPerUnit;
    const loops: V2[][] = [];
    let strain = 0, exact = true;
    const tris: number[] = [];
    for (const doc of made.docs) {
        const read = loadMesh(doc);
        if (!read.ok) return { ok: false, reason: `the kernel refused the face: ${read.error.message}` };
        const laid = unfold(read.mesh, ['f'], { exactOnly: true });
        const piece = laid.islands[0]?.pieces[0];
        if (!piece) return { ok: false, reason: `the kernel did not lay it flat: ${laid.refused[0]?.code ?? 'no piece'}` };
        loops.push(...piece.loops.map((l) => l.map(([x, y]): V2 => [x / k, y / k])));
        strain = Math.max(strain, piece.strain); exact &&= piece.exact;
        if (triangles) { const t = kernelTessellation(read.mesh).selectedFaceTriangles(new Set(['f'])); if (t) for (const x of t) tris.push(x / k); }
    }
    return { ok: true, piece: { loops, strain, exact, strips: made.docs.length, ...(triangles ? { tris: Float32Array.from(tris) } : {}) } };
}
