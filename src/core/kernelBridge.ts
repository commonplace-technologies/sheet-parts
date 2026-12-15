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
import { kernelLog, logged } from './kernelLog';
import { cross, dot, sub, unit, type V2, type V3 } from './vec';

export interface KernelPiece {
    /** The flat outline(s), model units: the first is the outer loop. */
    loops: V2[][];
    /** Flat area, model units²: each face's outer loop less its holes. */
    area: number;
    /** Largest edge-length strain the kernel measured: 0 when exact. */
    strain: number;
    exact: boolean;
    /** The kernel's flat corners, placed on sheet-parts' flat (`KernelCorners`). */
    corners: KernelCorners;
    /** How many faces the part went to the kernel as (strips of a part that turns past half a turn). */
    strips: number;
    /** The kernel's triangles of the face, model units, when asked for. */
    tris?: Float32Array;
}

export type KernelResult = { ok: true; piece: KernelPiece } | { ok: false; reason: string };

let ready: Promise<void> | null = null;
export { kernelLog };
/** Load the kernel's lazy parts once. */
export function kernelReady(): Promise<void> {
    if (!ready) {
        const t0 = performance.now();
        ready = loadKernel().then(() => { kernelLog.sink?.({ call: 'loadKernel', ms: performance.now() - t0, at: t0, ok: true, result: 'loaded' }); });
    }
    return ready;
}

type P3 = [number, number, number];

/**
 * Where a point of a kernel face's loop came from: corner `i` of the outer
 * loop (`hole` -1) or of hole `hole`, as the caller gave them; `i` -2 is the
 * cone's apex. Points the bridge adds (steps along a cone's side, strip cuts)
 * have none.
 */
export interface Source { hole: number; i: number }
const SOURCE = new WeakMap<object, Source>();
const tagged = <T extends object>(p: T, hole: number, i: number): T => { SOURCE.set(p, { hole, i }); return p; };

/** A part's kernel faces: each a mesh document of one face `f`, and where each vertex `v<loop>_<i>` came from. */
export interface PartDocs { docs: object[]; sources: (Source | undefined)[][][]; own?: (V2[][] | undefined)[] }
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
export function partDocument(loop: V3[], flat: V2[], s: Developable, metersPerUnit: number, holes: V3[][] = [], holeFlat?: V2[][]): PartDocs | { reason: string } {
    const k = metersPerUnit;
    if (loop.length < 3) return { reason: 'its outline has fewer than three corners' };
    let from = loop.map((_, i) => i);
    if (s.kind === 'cone') ({ loop, flat, from } = slitToApex(loop, flat, s));
    if (s.kind === 'plane') {
        const u = unit(cross(s.normal, Math.abs(s.normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), v = cross(s.normal, u);
        const onPlane = (l: V3[]): V3[] => l.map((p): V3 => { const e = dot(p, s.normal) - s.d; return [p[0] - e * s.normal[0], p[1] - e * s.normal[1], p[2] - e * s.normal[2]]; });
        const turn = (l: V3[]): number => area(l.map((p): V2 => [dot(p, u), dot(p, v)]));
        // The outer loop counterclockwise about the plane's normal, holes clockwise.
        let pts = onPlane(loop).map((p, i) => tagged(p, -1, from[i]));
        if (turn(pts) < 0) pts = pts.reverse();
        const inner = holes.map((h, hi) => ({ h, hi })).filter(({ h }) => h.length >= 3).map(({ h, hi }) => { const q = onPlane(h).map((p, i) => tagged(p, hi, i)); return turn(q) > 0 ? q.reverse() : q; });
        const loops = [pts, ...inner];
        return { docs: [oneFace(loops.map((l) => l.map((p): P3 => [p[0] * k, p[1] * k, p[2] * k])), { kind: 'planar' }, () => undefined)], sources: [loops.map((l) => l.map((p) => SOURCE.get(p)))] };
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
    // Back from (angle, distance) to sheet-parts' own flat: any point of a face (a step, a strip's cut) has its place there.
    const own = ([t, g]: V2): V2 => {
        const f = fa[i0][0] + sg * (t - raw[i0]);
        return s.kind === 'cylinder' ? [f * s.radius, g] : [g * Math.cos(f * sa), g * Math.sin(f * sa)];
    };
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
            pts.push(tagged([before, 0], -1, from[i]), tagged([after, 0], -1, from[i]));
            continue;
        }
        pts.push(tagged([tg[i][0], tg[i][1]], -1, from[i]));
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
    const holeIndex = holes.map((h, hi) => (h.length >= 3 ? hi : -1)).filter((hi) => hi >= 0);
    const inner = holeIndex.map((hi) => holes[hi]);
    if (inner.length) {
        // A hole's corners in the outer loop's (angle, distance): the angle of each point about the axis, and its
        // place along the generator. A part that turns all the way round covers an angle more than once (at
        // different places along the generator), so each hole takes the turn that puts it inside the outline.
        const mid = (tMin + tMax) / 2;
        const meanF = fa.reduce((m, q, i) => (isApex[i] ? m : m + q[0]), 0) / Math.max(1, isApex.filter((x) => !x).length);
        const holeTG = inner.map((h, hn) => {
            // Where sheet-parts laid the hole, when given: in the same flat as the outline, so on the same turn of it.
            const hf = holeFlat?.[holeIndex[hn]];
            if (hf && hf.length === h.length) return hf.map((q, i): V2 => {
                if (s.kind === 'cylinder') return tagged(at([q[0] / s.radius, q[1]], fa[i0][0]), holeIndex[hn], i);
                let f = Math.atan2(q[1], q[0]) / sa;
                const turn = (2 * Math.PI) / sa;
                while (f - meanF > turn / 2) f -= turn; while (meanF - f > turn / 2) f += turn;
                return tagged(at([f, Math.hypot(q[0], q[1])], fa[i0][0]), holeIndex[hn], i);
            });
            const tg0 = h.map((p, i): V2 => tagged(((): V2 => {
                const q = sub(p, base);
                let t = Math.atan2(dot(q, e2), dot(q, e1));
                while (t - mid > Math.PI) t -= 2 * Math.PI; while (mid - t > Math.PI) t += 2 * Math.PI;
                return [t, s.kind === 'cylinder' ? dot(q, a) : Math.hypot(q[0], q[1], q[2])];
            })(), holeIndex[hn], i));
            if (tMax - tMin < 2 * Math.PI - 1e-6) return tg0;
            // Unwrap the hole's own angles, then shift it by whole turns until it lies inside the outline.
            for (let i = 1; i < tg0.length; i++) { while (tg0[i][0] - tg0[i - 1][0] > Math.PI) tg0[i][0] -= 2 * Math.PI; while (tg0[i - 1][0] - tg0[i][0] > Math.PI) tg0[i][0] += 2 * Math.PI; }
            const turns = Array.from({ length: 2 * Math.ceil((tMax - tMin) / (2 * Math.PI)) + 3 }, (_, i) => i - Math.ceil((tMax - tMin) / (2 * Math.PI)) - 1);
            const best = turns.map((k) => ({ k, n: tg0.filter(([t, g]) => insidePoly([t + 2 * Math.PI * k, g], pts)).length })).sort((x, y) => y.n - x.n)[0];
            return tg0.map(([t, g], i): V2 => tagged([t + 2 * Math.PI * best.k, g], holeIndex[hn], i));
        });
        // A holed piece that turns less than a whole turn stays one face (the kernel lays a face flat up to a whole turn).
        if (tMax - tMin < 2 * Math.PI - 1e-6) return gather([railFace(pts, s, k, gPad, own, holeTG)]);
        // All the way round: strips, cut along rulings that miss every hole, each hole in the strip that holds it.
        const spans = holeTG.map((h) => [Math.min(...h.map((x) => x[0])), Math.max(...h.map((x) => x[0]))]);
        const n = Math.max(2, Math.ceil((tMax - tMin) / ((2 * Math.PI) / 3) - 1e-9));
        const room = 1e-4 * (tMax - tMin);
        const cuts: number[] = [];
        for (let i = 1; i < n; i++) {
            let c = tMin + ((tMax - tMin) * i) / n;
            // Move the cut off any hole it would run through, to the nearer side of it (and of any hole that side meets).
            for (let tries = 0; tries < spans.length + 1; tries++) {
                const hit = spans.find(([lo, hi]) => c >= lo - room && c <= hi + room);
                if (!hit) break;
                c = c - hit[0] <= hit[1] - c ? hit[0] - 2 * room : hit[1] + 2 * room;
            }
            if (spans.some(([lo, hi]) => c >= lo - room && c <= hi + room)) return { reason: 'it has a hole and turns all the way round, and no ruling between its holes cuts it' };
            cuts.push(c);
        }
        cuts.sort((x, y) => x - y);
        const bounds = [tMin, ...cuts, tMax];
        const faces: Face[] = [];
        let placedHoles = 0;
        for (let i = 0; i + 1 < bounds.length; i++) {
            const lo = bounds[i], hi = bounds[i + 1];
            if (hi - lo >= 2 * Math.PI - 1e-6) return { reason: 'it has a hole and turns all the way round, and its holes leave no room to cut it' };
            const poly = clipStrip(pts, lo, hi);
            if (poly.length < 3) continue;
            const mine = holeTG.filter((_, j) => spans[j][0] > lo && spans[j][1] < hi);
            placedHoles += mine.length;
            faces.push(railFace(poly, s, k, gPad, own, mine));
        }
        if (placedHoles < holeTG.length) return { reason: 'it turns all the way round and a hole lies across its seam' };
        return gather(faces);
    }
    // The outer strips end exactly at the outline's own extremes, so the corners there stay its own.
    const edge = (i: number): number => (i === 0 ? tMin : i === strips ? tMax : tMin + ((tMax - tMin) * i) / strips);
    const polys = strips === 1 ? [pts] : Array.from({ length: strips }, (_, i) => clipStrip(pts, edge(i), edge(i + 1))).filter((q) => q.length >= 3);
    return gather(polys.map((poly) => railFace(poly, s, k, gPad, own)));
}

type Face = { doc: object; sources: (Source | undefined)[][]; own?: V2[][] };
const gather = (faces: Face[]): PartDocs => ({ docs: faces.map((f) => f.doc), sources: faces.map((f) => f.sources), own: faces.map((f) => f.own) });

/**
 * A cone piece that surrounds its apex (a closed cap) lies flat only with a
 * slit from its edge to the apex: the cone's full turn is less than a turn
 * flat. Sheet-parts cuts it along mesh edges, which stop short of the apex,
 * so its flat outline runs in from one corner and back out to the same
 * corner on the model. That run becomes a slit along the ruling to the
 * apex: the cap's outline as it must be cut to close up exactly.
 */
export function slitToApex(loop: V3[], flat: V2[], s: Developable & { kind: 'cone' }): { loop: V3[]; flat: V2[]; from: number[] } {
    const same = { loop, flat, from: loop.map((_, i) => i) };
    const n = flat.length;
    const reach = Math.max(...flat.map((q) => Math.hypot(q[0], q[1])));
    if (flat.some((q) => Math.hypot(q[0], q[1]) <= 1e-9 * reach)) return same;
    // Winding of the flat outline about the origin (the apex): a cap goes round it once.
    let w = 0;
    for (let i = 0; i < n; i++) {
        const p = flat[i], q = flat[(i + 1) % n];
        w += Math.atan2(p[0] * q[1] - p[1] * q[0], p[0] * q[0] + p[1] * q[1]);
    }
    if (Math.abs(w) < Math.PI) return same;
    // The slit: two corners at one place on the model; the corners between them run toward the apex.
    const size = Math.max(...loop.map((p) => Math.hypot(p[0] - loop[0][0], p[1] - loop[0][1], p[2] - loop[0][2])));
    let best: { i: number; j: number; r: number } | undefined;
    for (let i = 0; i < n; i++) for (let m = 2; m < n - 1; m++) {
        const j = (i + m) % n, p = loop[i], q = loop[j];
        if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 1e-9 * size) continue;
        // The run i+1 .. j-1 is the slit's far side; the shorter its reach from the apex, the better.
        const r = Math.min(...Array.from({ length: m - 1 }, (_, t) => Math.hypot(...flat[(i + 1 + t) % n])));
        if (!best || m < (best.j - best.i + n) % n || (m === (best.j - best.i + n) % n && r < best.r)) best = { i, j, r };
    }
    if (!best) return same;
    const keep: number[] = [];
    for (let t = best.j; t !== best.i; t = (t + 1) % n) keep.push(t);
    keep.push(best.i);
    return { loop: [...keep.map((t) => loop[t]), s.apex], flat: [...keep.map((t) => flat[t]), [0, 0]], from: [...keep, -2] };
}

/** Even-odd point in polygon. */
function insidePoly(p: V2, poly: V2[]): boolean {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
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
    // A corner within a hair of a cut stays (it is the cut's end), rather than giving way to a new point.
    const e = 1e-12 * Math.max(1, Math.abs(lo), Math.abs(hi));
    return clip(clip(poly, (p) => p[0] >= lo - e, at(lo)), (p) => p[0] <= hi + e, at(hi));
}

/** One trimmed-rail face on a cylinder or cone, bounded by the polygon `pts` in (angle, distance along the generator). */
function railFace(pts: V2[], s: Developable & { kind: 'cylinder' | 'cone' }, k: number, gPadAll: number, own: (q: V2) => V2, holes: V2[][] = []): Face {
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
    let uv = pts.map(toUV), src = pts.map((p) => SOURCE.get(p));
    // The face's front is S_u × S_v; its outer loop runs counterclockwise in (u, v), its holes clockwise.
    if (area(uv) < 0) { uv = uv.reverse(); src = src.reverse(); }
    const inner = holes.map((h) => { const q = h.map(toUV), w = h.map((p) => SOURCE.get(p)); return area(q) > 0 ? { q: q.reverse(), w: w.reverse() } : { q, w }; });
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
            const apexSrc = src[at] ?? src[(at + 1) % n];
            uv = Array.from({ length: n - 2 }, (_, m) => uv[(at + 2 + m) % n]);
            src = Array.from({ length: n - 2 }, (_, m) => src[(at + 2 + m) % n]);
            uv.push([NaN, 0]); src.push(apexSrc);
            apex = n - 2;
        }
    }
    const loops = [uv, ...inner.map((x) => x.q)];
    const place = (q: V2): P3 => (Number.isNaN(q[0]) ? base.map((x) => x * k) as P3 : S(q));
    const doc = oneFace(loops.map((l) => l.map(place)), { kind: 'trimmed-rail', railA, railB, sourceKind: 'ruled' },
        (l, i) => {
            const j = (i + 1) % loops[l].length;
            if (l === 0 && (i === apex || j === apex)) return undefined;
            return { type: 'trim-rim', host, uvCurve: { type: 'uv-line', start: loops[l][i], end: loops[l][j] }, offset: 0 };
        });
    // Each vertex's place on sheet-parts' own flat (the apex at its origin).
    const ownOf = (l: V2[]): V2[] => l.map(([u, v]) => (Number.isNaN(u) ? [0, 0] : own([t0 + u * sweep, g0 + v * (g1 - g0)])));
    return { doc, sources: [src, ...inner.map((x) => x.w)], own: loops.map(ownOf) };
}

/**
 * The rigid motion (a turn, a shift, and a mirror if that fits better) that
 * lays points `a` best onto `b`, least squares.
 */
export function fitRigid(a: V2[], b: V2[]): (p: V2) => V2 {
    const n = a.length;
    if (!n) return (p) => p;
    let best: { f: (p: V2) => V2; r: number } | undefined;
    for (const m of [1, -1]) {
        const am = a.map(([x, y]): V2 => [x, m * y]);
        const ca = am.reduce((c, p) => [c[0] + p[0] / n, c[1] + p[1] / n], [0, 0]);
        const cb = b.reduce((c, p) => [c[0] + p[0] / n, c[1] + p[1] / n], [0, 0]);
        let sc = 0, ss = 0;
        for (let i = 0; i < n; i++) {
            const x = am[i][0] - ca[0], y = am[i][1] - ca[1], u = b[i][0] - cb[0], v = b[i][1] - cb[1];
            sc += x * u + y * v; ss += x * v - y * u;
        }
        const th = n > 1 ? Math.atan2(ss, sc) : 0, c = Math.cos(th), sn = Math.sin(th);
        const f = ([x0, y0]: V2): V2 => { const x = x0 - ca[0], y = m * y0 - ca[1]; return [cb[0] + c * x - sn * y, cb[1] + sn * x + c * y]; };
        const r = a.reduce((t, p, i) => { const q = f(p); return t + (q[0] - b[i][0]) ** 2 + (q[1] - b[i][1]) ** 2; }, 0);
        if (!best || r < best.r) best = { f, r };
    }
    return best!.f;
}

/**
 * The kernel's flat corners of a part, placed where sheet-parts laid the
 * part: each face's development (a strip, a piece of a net) moved rigidly
 * onto the same corners of `flat`. `outer[i]` is the kernel's place of
 * corner i of the outline given (a corner the bridge took out, such as a
 * cap's slit end, goes to the apex), `holes[h][i]` the same for holes.
 */
export interface KernelCorners { outer: (V2 | undefined)[]; holes: (V2 | undefined)[][]; /** Corners moved to the apex (a cap's slit end). */ toApex?: number[] }

/** Lay a part flat through the kernel: its outline (and the same corners flat) on its surface, read as one face (or a few strips) and unfolded exactly. */
export async function kernelPiece(loop: V3[], flat: V2[], s: Developable, metersPerUnit: number, triangles = false, holes: V3[][] = []): Promise<KernelResult> {
    await kernelReady();
    return kernelPieceNow(loop, flat, s, metersPerUnit, triangles, holes);
}

/** `kernelPiece` once the kernel is loaded (`kernelReady`); `target`: where to place the corners (default `flat`, undefined where unknown). */
export function kernelPieceNow(loop: V3[], flat: V2[], s: Developable, metersPerUnit: number, triangles = false, holes: V3[][] = [], target: (V2 | undefined)[] = flat, holeFlat?: V2[][]): KernelResult {
    const made = partDocument(loop, flat, s, metersPerUnit, holes, holeFlat);
    if ('reason' in made) return { ok: false, reason: made.reason };
    const k = metersPerUnit;
    const loops: V2[][] = [];
    let strain = 0, exact = true, flatArea = 0;
    const tris: number[] = [];
    const corners: KernelCorners = { outer: loop.map(() => undefined), holes: holes.map((h) => h.map(() => undefined)) };
    let apexAt: V2 | undefined;
    const ownPlaced: { src: Source; at: V2 }[] = [];
    for (const [d, doc] of made.docs.entries()) {
        const read = logged('loadMesh', () => loadMesh(doc), (r) => (r.ok ? [true, `face read (${(doc as { mesh: { halfEdges: unknown[] } }).mesh.halfEdges.length / 2} edges)`] : [false, r.error.message]));
        if (!read.ok) return { ok: false, reason: `the kernel refused the face: ${read.error.message}` };
        const laid = logged('unfold', () => unfold(read.mesh, ['f'], { exactOnly: true }), (r) => {
            const pc = r.islands[0]?.pieces[0];
            return pc ? [true, pc.exact ? 'exact' : `strain ${pc.strain.toExponential(1)}`] : [false, `refused: ${r.refused[0]?.code ?? 'no piece'}`];
        });
        const piece = laid.islands[0]?.pieces[0];
        if (!piece) return { ok: false, reason: `the kernel did not lay it flat: ${laid.refused[0]?.code ?? 'no piece'}` };
        const mine = piece.loops.map((l) => l.map(([x, y]): V2 => [x / k, y / k]));
        flatArea += mine.reduce((t, l, i) => t + (i ? -1 : 1) * Math.abs(area(l)), 0);
        loops.push(...mine);
        // Each vertex's place on the page: the start of its half-edge out (h<loop>_<i> runs from v<loop>_<i>),
        // with where the vertex lies on sheet-parts' own flat.
        const placed: { src?: Source; at: V2; own?: V2 }[] = [];
        for (const e of piece.edges) {
            const m = /^h(\d+)_(\d+)$/.exec(e.halfEdgeId);
            if (!m || !e.path.length) continue;
            const l = +m[1], i = +m[2], src = made.sources[d][l]?.[i];
            const ownAt = made.own?.[d]?.[l]?.[i] ?? (src && src.hole < 0 && src.i >= 0 ? flat[src.i] : undefined);
            placed.push({ src, at: [e.path[0][0] / k, e.path[0][1] / k], own: ownAt });
        }
        // Onto sheet-parts' own flat by every vertex with a place there (a cap's slit end aside: sheet-parts' flat is not exact there).
        const pairs = placed.filter((x) => x.own && !(x.src && x.src.i === -2));
        if (pairs.length >= 2) {
            const move = fitRigid(pairs.map((x) => x.at), pairs.map((x) => x.own!));
            for (const { src, at } of placed) if (src) ownPlaced.push({ src, at: move(at) });
        }
        strain = Math.max(strain, piece.strain); exact &&= piece.exact;
        if (triangles) {
            const t = logged('kernelTessellation', () => kernelTessellation(read.mesh).selectedFaceTriangles(new Set(['f'])), (r) => (r ? [true, `${r.length / 9} triangles`] : [false, 'no triangles']));
            if (t) for (const x of t) tris.push(x / k);
        }
    }
    // Then from sheet-parts' own flat to where the caller wants the corners (`target`; the same frame unless given).
    const tp = ownPlaced.filter((x) => x.src.hole < 0 && x.src.i >= 0 && target[x.src.i]);
    const sameFrame = target === flat;
    if (sameFrame || tp.length >= 2) {
        const move = sameFrame ? (p: V2): V2 => p : fitRigid(tp.map((x) => x.at), tp.map((x) => target[x.src.i]!));
        for (const { src, at } of ownPlaced) {
            const q = move(at);
            if (src.i === -2) apexAt ??= q;
            else if (src.hole < 0) corners.outer[src.i] ??= q;
            else corners.holes[src.hole][src.i] ??= q;
        }
    }
    // Corners the bridge took out of a cap's outline (its slit's far end) go to the apex.
    if (apexAt) {
        corners.toApex = corners.outer.flatMap((q, i) => (q ? [] : [i]));
        corners.outer = corners.outer.map((q) => q ?? apexAt);
    }
    return { ok: true, piece: { loops, area: flatArea, strain, exact, strips: made.docs.length, corners, ...(triangles ? { tris: Float32Array.from(tris) } : {}) } };
}
