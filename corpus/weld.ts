/**
 * Spike: weld a model's fitted parts into ONE kernel mesh document.
 *
 * Every part becomes one face on its own surface (planar, or a trimmed-rail
 * face on its cylinder or cone), bounded by its unthinned glue loop, so the
 * two sides of every seam run through the same mesh vertices and pair up
 * as twin half-edges. Each half-edge carries its own face's curve (a
 * trim-rim in that face's (u, v)); the twins' curves agree at the shared
 * corners but, between them, only within the fitting gap. Each corner is
 * placed as near every surface that meets there as alternating projection
 * gets it.
 */
import type { Developable } from '../src/core/developable';
import type { FittedPart } from '../src/core/fitted';
import type { MeshTopology } from '../src/core/mesh';
import { cross, dot, sub, unit, type V2, type V3 } from '../src/core/vec';

type P3 = [number, number, number];
const FORMAT_VERSION = '2026-05-06';

export interface WeldReport {
    doc: object;
    faces: number;
    /** Parts left out, by reason. */
    skipped: Record<string, number>;
    halfEdges: number;
    /** Sides with no partner (open edges and seams onto skipped parts). */
    boundary: number;
    /** Largest distance from a corner to a surface that meets there, model units. */
    cornerResidual: number;
    /** Face id → part index. */
    partOf: Map<string, number>;
}

const project = (p: V3, s: Developable): V3 => {
    if (s.kind === 'plane') { const e = dot(p, s.normal) - s.d; return [p[0] - e * s.normal[0], p[1] - e * s.normal[1], p[2] - e * s.normal[2]]; }
    if (s.kind === 'cylinder') {
        const q = sub(p, s.center), h = dot(q, s.axis), r: V3 = [q[0] - h * s.axis[0], q[1] - h * s.axis[1], q[2] - h * s.axis[2]];
        const l = Math.hypot(...r) || 1;
        return [0, 1, 2].map((i) => s.center[i] + h * s.axis[i] + (s.radius * r[i]) / l) as V3;
    }
    // Cone: nearest point on the generator through p's angle.
    const q = sub(p, s.apex), h = dot(q, s.axis), r: V3 = [q[0] - h * s.axis[0], q[1] - h * s.axis[1], q[2] - h * s.axis[2]];
    const l = Math.hypot(...r) || 1;
    const g: V3 = [0, 1, 2].map((i) => Math.cos(s.halfAngle) * s.axis[i] + (Math.sin(s.halfAngle) * r[i]) / l) as V3;
    const t = Math.max(0, dot(q, g));
    return [0, 1, 2].map((i) => s.apex[i] + t * g[i]) as V3;
};
const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const area = (l: V2[]): number => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };


interface RailFrame { a: V3; e1: V3; e2: V3; base: V3; cone: boolean; at: (t: number, g: number) => V3 }
function railFrame(s: Developable & { kind: 'cylinder' | 'cone' }): RailFrame {
    const a = s.axis, e1 = unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(a, e1);
    const base = s.kind === 'cylinder' ? s.center : s.apex, cone = s.kind === 'cone';
    const at = (t: number, g: number): V3 => {
        const h = cone ? g * Math.cos(s.halfAngle) : g, r = cone ? g * Math.sin(s.halfAngle) : s.radius;
        return [0, 1, 2].map((i) => base[i] + h * a[i] + r * (Math.cos(t) * e1[i] + Math.sin(t) * e2[i])) as V3;
    };
    return { a, e1, e2, base, cone, at };
}
/** (angle about the axis, unwrapped along the loop; place along the generator) per point. */
function unwrap(pts: V3[], f: RailFrame): V2[] {
    let prev = 0;
    return pts.map((p, i): V2 => {
        const q = sub(p, f.base);
        let t = Math.atan2(dot(q, f.e2), dot(q, f.e1));
        if (i > 0) { while (t - prev > Math.PI) t -= 2 * Math.PI; while (prev - t > Math.PI) t += 2 * Math.PI; }
        prev = t;
        return [t, f.cone ? Math.hypot(...q) : dot(q, f.a)];
    });
}
/** How far the loop turns about the axis on its way round (about 0 for a disc beside the axis). */
function windingOf(tg: V2[], pts: V3[], f: RailFrame): number {
    const q = sub(pts[0], f.base), last = tg[tg.length - 1][0];
    let x = Math.atan2(dot(q, f.e2), dot(q, f.e1));
    while (x - last > Math.PI) x -= 2 * Math.PI; while (last - x > Math.PI) x += 2 * Math.PI;
    return x - tg[0][0];
}

interface FacePlan { part: number; loop: number[]; surface: object | null; uv: V2[] | null; host: object | null; S: ((uv: V2) => V3) | null }

/** A rail face's frame for a loop of points on a cylinder or cone: (u, v) per corner, counterclockwise. */
function railPlan(pts: V3[], s: Developable & { kind: 'cylinder' | 'cone' }, k: number): { uv: V2[]; surface: object; host: object; S: (uv: V2) => V3 } | string {
    const a = s.axis, e1 = unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(a, e1);
    const base = s.kind === 'cylinder' ? s.center : s.apex;
    const sa = s.kind === 'cone' ? Math.sin(s.halfAngle) : 0, ca = s.kind === 'cone' ? Math.cos(s.halfAngle) : 1;
    let prev = 0;
    const tg = pts.map((p, i): V2 => {
        const q = sub(p, base);
        let t = Math.atan2(dot(q, e2), dot(q, e1));
        if (i > 0) { while (t - prev > Math.PI) t -= 2 * Math.PI; while (prev - t > Math.PI) t += 2 * Math.PI; }
        prev = t;
        return [t, s.kind === 'cylinder' ? dot(q, a) : Math.hypot(...q)];
    });
    // Winding about the axis: a loop that goes round it is a band, not a disc.
    let w = tg[tg.length - 1][0] - tg[0][0];
    { const t = Math.atan2(dot(sub(pts[0], base), e2), dot(sub(pts[0], base), e1)); let x = t; while (x - tg[tg.length - 1][0] > Math.PI) x -= 2 * Math.PI; while (tg[tg.length - 1][0] - x > Math.PI) x += 2 * Math.PI; w = x - tg[0][0]; }
    if (Math.abs(w) > 1) return 'it wraps round its axis';
    const ts = tg.map((x) => x[0]), gs = tg.map((x) => x[1]);
    const tMin = Math.min(...ts), tMax = Math.max(...ts), gMin = Math.min(...gs), gMax = Math.max(...gs);
    if (tMax - tMin > (2 * Math.PI) / 3) return 'it turns past a third of a turn';
    if (s.kind === 'cone' && gMin <= 1e-6 * (gMax || 1)) return 'it reaches its cone\'s apex';
    const tPad = 0.02, gPad = 0.02 * (gMax - gMin) + 1e-6;
    const g0 = s.kind === 'cone' ? Math.max(gMin - gPad, 0.5 * gMin) : gMin - gPad, g1 = gMax + gPad;
    const sweep = tMax - tMin + 2 * tPad;
    const center = (g: number): V3 => { const h = s.kind === 'cylinder' ? g : g * ca; return [base[0] + h * a[0], base[1] + h * a[1], base[2] + h * a[2]]; };
    const radius = (g: number): number => (s.kind === 'cylinder' ? s.radius : g * sa);
    // Orientation: u runs with the angle, or against it, so the loop is counterclockwise in (u, v).
    const raw = tg.map(([t, g]): V2 => [(t - (tMin - tPad)) / sweep, (g - g0) / (g1 - g0)]);
    const flip = area(raw) < 0;
    const tStart = flip ? tMax + tPad : tMin - tPad, n: V3 = flip ? [-a[0], -a[1], -a[2]] : a;
    const ref: V3 = [0, 1, 2].map((i) => Math.cos(tStart) * e1[i] + Math.sin(tStart) * e2[i]) as V3;
    const bi = cross(n, ref);
    const uv = tg.map(([t, g]): V2 => [(flip ? tStart - t : t - tStart) / sweep, (g - g0) / (g1 - g0)]);
    const rail = (g: number) => ({ type: 'arc', center: center(g).map((x) => x * k), normal: n, radius: radius(g) * k, startAngle: 0, sweepAngle: sweep, refAxis: ref });
    const railA = rail(g0), railB = rail(g1);
    const S = ([u, v]: V2): V3 => {
        const th = u * sweep, g = g0 + v * (g1 - g0), c = center(g), r = radius(g);
        return [0, 1, 2].map((i) => (c[i] + r * (Math.cos(th) * ref[i] + Math.sin(th) * bi[i])) * k) as V3;
    };
    return { uv, surface: { kind: 'trimmed-rail', railA, railB, sourceKind: 'ruled' }, host: { railA, railB }, S };
}

export function weld(top: MeshTopology, parts: FittedPart[], k: number): WeldReport {
    const skipped: Record<string, number> = {};
    const skip = (r: string) => { skipped[r] = (skipped[r] ?? 0) + 1; };
    const kept: { i: number; loop: number[] }[] = [];
    parts.forEach((p, i) => {
        if (p.pieces > 1) return skip('a folded net of several pieces');
        if (p.glue.length !== 1) return skip('it has a hole');
        const loop = p.glue[0].v;
        if (loop.length < 3) return skip('fewer than three corners');
        kept.push({ i, loop });
    });
    // Corners: as near every surface that meets there as alternating projection gets them.
    const surfacesAt = new Map<number, Developable[]>();
    for (const { i, loop } of kept) for (const v of loop) { const l = surfacesAt.get(v) ?? []; if (!l.includes(parts[i].surface)) l.push(parts[i].surface); surfacesAt.set(v, l); }
    const pos = new Map<number, V3>();
    let cornerResidual = 0;
    for (const [v, ss] of surfacesAt) {
        let p: V3 = [top.mesh.pos[3 * v], top.mesh.pos[3 * v + 1], top.mesh.pos[3 * v + 2]];
        for (let it = 0; it < 50; it++) {
            const q = ss.map((s) => project(p, s));
            p = [0, 1, 2].map((j) => q.reduce((t, x) => t + x[j], 0) / q.length) as V3;
        }
        for (const s of ss) cornerResidual = Math.max(cornerResidual, dist(p, project(p, s)));
        pos.set(v, p);
    }
    // Wide parts on a cylinder or cone go as strips between straight generators (they join along
    // those as exact lines on the one surface). A strip's cut corner is put into the neighbor's side too.
    const THIRD = (2 * Math.PI) / 3;
    let nextId = top.nV;
    const splits = new Map<string, { id: number; frac: number }[]>();
    const cutLine = new Map<number, { part: number; line: number; g: number }>();
    for (const { i, loop } of kept) {
        const s = parts[i].surface;
        if (s.kind === 'plane') continue;
        const fr = railFrame(s), tg = unwrap(loop.map((v) => project(pos.get(v)!, s)), fr);
        if (Math.abs(windingOf(tg, loop.map((v) => pos.get(v)!), fr)) > 1) continue;
        const ts = tg.map((x) => x[0]), tMin = Math.min(...ts), tMax = Math.max(...ts);
        if (tMax - tMin <= THIRD) continue;
        const n = Math.ceil((tMax - tMin) / (0.9 * THIRD));
        const cuts = Array.from({ length: n - 1 }, (_, m) => tMin + ((m + 1) * (tMax - tMin)) / n + 1e-7);
        for (let j = 0; j < loop.length; j++) {
            const [t0, g0] = tg[j], [t1, g1] = tg[(j + 1) % loop.length];
            cuts.forEach((c, m) => {
                if ((c - t0) * (c - t1) >= 0) return;
                const frac = (c - t0) / (t1 - t0), g = g0 + frac * (g1 - g0), id = nextId++;
                pos.set(id, fr.at(c, g));
                cutLine.set(id, { part: i, line: m, g });
                const key = `${loop[j]}>${loop[(j + 1) % loop.length]}`;
                splits.set(key, [...(splits.get(key) ?? []), { id, frac }]);
            });
        }
    }
    const withSplits = (loop: number[]): number[] => {
        const out: number[] = [];
        for (let j = 0; j < loop.length; j++) {
            const a = loop[j], b = loop[(j + 1) % loop.length];
            out.push(a);
            const own = (splits.get(`${a}>${b}`) ?? []).slice().sort((x, y) => x.frac - y.frac);
            const theirs = (splits.get(`${b}>${a}`) ?? []).slice().sort((x, y) => y.frac - x.frac);
            out.push(...own.map((x) => x.id), ...theirs.map((x) => x.id));
        }
        return out;
    };
    const faceLoops: { part: number; loop: number[] }[] = [];
    for (const { i, loop: l0 } of kept) {
        const loop = withSplits(l0), n = loop.length;
        const mine = loop.map((v) => { const c = cutLine.get(v); return c && c.part === i ? c : undefined; });
        if (!mine.some(Boolean)) { faceLoops.push({ part: i, loop }); continue; }
        // Pair each line's cut corners in order along the generator: chords between strips.
        const partner = new Map<number, number>();
        const lines = new Map<number, number[]>();
        mine.forEach((c, j) => { if (c) lines.set(c.line, [...(lines.get(c.line) ?? []), j]); });
        let odd = false;
        for (const js of lines.values()) {
            js.sort((x, y) => mine[x]!.g - mine[y]!.g);
            if (js.length % 2) { odd = true; break; }
            for (let q = 0; q < js.length; q += 2) { partner.set(js[q], js[q + 1]); partner.set(js[q + 1], js[q]); }
        }
        if (odd) { skip('a strip cut crosses its outline an odd number of times'); continue; }
        const seen = new Set<number>();
        for (let start = 0; start < n; start++) {
            if (seen.has(start)) continue;
            const piece: number[] = [];
            let cur = start;
            for (let guard = 0; guard < 4 * n && !seen.has(cur); guard++) {
                seen.add(cur); piece.push(loop[cur]);
                const nx = (cur + 1) % n;
                if (partner.has(nx)) { piece.push(loop[nx]); seen.add(nx); cur = partner.get(nx)!; } else cur = nx;
            }
            if (piece.length >= 3) faceLoops.push({ part: i, loop: piece });
        }
    }
    // Faces.
    const plans: FacePlan[] = [];
    for (const { part: i, loop } of faceLoops) {
        const s = parts[i].surface;
        if (s.kind === 'plane') { plans.push({ part: i, loop, surface: { kind: 'planar' }, uv: null, host: null, S: null }); continue; }
        const r = railPlan(loop.map((v) => project(pos.get(v)!, s)), s, k);
        if (typeof r === 'string') { skip(r); continue; }
        plans.push({ part: i, loop, surface: r.surface, uv: r.uv, host: r.host, S: r.S });
    }
    // Vertices used.
    const used = new Set<number>();
    for (const f of plans) for (const v of f.loop) used.add(v);
    // Half-edges: side j of face f runs loop[j] → loop[j + 1].
    type HE = { id: string; vertex: string; twin?: string; next?: string; prev?: string; face?: string; curve?: object; from: number; to: number };
    const hes: HE[] = [];
    const byKey = new Map<string, HE[]>();
    const outOf = new Map<number, string>();
    const partOf = new Map<string, number>();
    plans.forEach((f, fi) => {
        const n = f.loop.length, fid = `f${fi}`;
        partOf.set(fid, f.part);
        for (let j = 0; j < n; j++) {
            const a = f.loop[j], b = f.loop[(j + 1) % n];
            const curve = f.uv ? { type: 'trim-rim', host: f.host, uvCurve: { type: 'uv-line', start: f.uv[j], end: f.uv[(j + 1) % n] }, offset: 0 } : undefined;
            const h: HE = { id: `h${fi}_${j}`, vertex: `v${b}`, next: `h${fi}_${(j + 1) % n}`, prev: `h${fi}_${(j + n - 1) % n}`, face: fid, ...(curve ? { curve } : {}), from: a, to: b };
            hes.push(h);
            const key = `${a}>${b}`;
            byKey.set(key, [...(byKey.get(key) ?? []), h]);
            outOf.set(a, h.id);
        }
    });
    // Twins; a side with no partner gets a boundary twin with no face.
    const boundary: HE[] = [];
    for (const h of [...hes]) {
        if (h.twin) continue;
        const other = (byKey.get(`${h.to}>${h.from}`) ?? []).find((x) => !x.twin);
        if (other) { h.twin = other.id; other.twin = h.id; continue; }
        const b: HE = { id: `b${h.id}`, vertex: `v${h.from}`, twin: h.id, ...(h.curve ? { curve: h.curve } : {}), from: h.to, to: h.from };
        h.twin = b.id; boundary.push(b);
    }
    // Boundary loops: b ends at v; the boundary half-edge after it leaves v, found by turning round v through the faces.
    const byId = new Map<string, HE>(); for (const h of [...hes, ...boundary]) byId.set(h.id, h);
    for (const b of boundary) {
        let e = byId.get(b.twin!)!;
        for (let guard = 0; guard < 1000; guard++) {
            const p = byId.get(e.prev!)!, t = byId.get(p.twin!)!;
            if (!t.face) { b.next = t.id; t.prev = b.id; break; }
            e = t;
        }
    }
    const all = [...hes, ...boundary];
    const vertices = [...used].map((v) => ({ id: `v${v}`, position: pos.get(v)!.map((x) => x * k), halfEdge: outOf.get(v) }));
    const doc = {
        format: 'commonplace-kernel-mesh', formatVersion: FORMAT_VERSION,
        mesh: {
            vertices,
            halfEdges: all.map(({ from: _f, to: _t, ...h }) => h),
            faces: plans.map((f, fi) => ({ id: `f${fi}`, outerLoop: `h${fi}_0`, innerLoops: [], surface: f.surface })),
        },
    };
    return { doc, faces: plans.length, skipped, halfEdges: all.length, boundary: boundary.length, cornerResidual, partOf };
}
