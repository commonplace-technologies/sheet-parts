/**
 * The fitted-developables method: charts that each lie within the gap of
 * one plane, cylinder or cone (`charts.ts`), each laid flat exactly on its
 * surface (`develop.ts`). A part is one flat piece; it bends to its
 * surface without folds, so it has no bend lines, only its outline, glue
 * flaps on its seams, and the seams where a piece that wraps glues to
 * itself.
 */
import { developableChartsSteps, drive } from './charts';
import type { ChartAnswer, ChartBatch } from './chartFit';
import { developChart, type FlatPiece } from './develop';
import { foldedNets, type FoldLine } from './nets';
import { bendRadiusAt, projectTo, type Developable } from './developable';
import { featureCurves } from './features';
import { slitStraight } from './slit';
import { straightenSeams } from './straighten';
import { fitBorders } from './borders';
import { selfCrossings } from './unfold';
import { narrowerThan } from './narrow';
export { projectTo };
import { centroid, cutPath, flapOwner, type GlueLoop } from './joins';
import { topology, vtx, type MeshTopology } from './mesh';
import { mirrorWeld, reflect, reflectDir, type MirrorPlane } from './symmetry';
import type { OutlinePoint, Outlines, RegionOutline, Seam } from './outline';
import type { Regions } from './regions';
import type { V2, V3 } from './vec';

export interface FittedPart {
    region: number;
    /** The outline on the model, its flat twin, and each side's seam (index into `seams`, -1 on an open edge). */
    outline: RegionOutline;
    flat: V2[];
    /** Inner outlines (holes), flat. */
    holes: V2[][];
    /** The holes' corners, mesh vertices (as `holes`). */
    holeVerts: number[][];
    surface: Developable;
    gap: number;
    /** The piece's triangles projected onto its surface, for drawing. */
    shape: [V3, V3, V3][];
    /** Fold lines where pieces of a folded net (`nets.ts`) stay joined, flat. */
    folds: FoldLine[];
    /** How many developable pieces the part holds (more than one in a folded net). */
    pieces: number;
    /** The tightest radius the part bends to, model units; infinite for a flat part. */
    bendRadius: number;
    /** The outer loop, then the holes, before thinning: for pairing the sides to glue (`joins.ts` `glueRuns`). */
    glue: GlueLoop[];
    /** Per triangle of `outline.tris`, which developable piece of the net it is in; a fold runs between two. */
    member: number[];
    /** A folded net's pieces, each on its own surface: its outline on the model (unthinned), the same corners flat, and its holes on the model. */
    members?: NetMember[];
    /** Mirrored: per outline side, whether a slit's side carries the flap, chosen so that twins match. */
    slitFlap?: boolean[];
}

export interface NetMember {
    surface: Developable; loop: V3[]; flat: V2[]; holes: V3[][];
    /** Where the piece lies in the part's flat: the turn (and mirror) and shift from its own `flat`, as numbers. */
    place?: { m: boolean; c: number; s: number; t: V2 };
}

export interface Fitted {
    /** The mesh the parts are made of: the input, with triangles split where seams were cut straight. */
    top: MeshTopology;
    regions: Regions;
    outlines: Outlines;
    parts: FittedPart[];
}

const area2 = (l: V2[]): number => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };

/** The rigid motion (a turn, a shift, and a mirror if that fits better) carrying `a` onto `b`, least squares. */
function rigidPlace(a: V2[], b: V2[]): { m: boolean; c: number; s: number; t: V2 } {
    const n = a.length;
    let best: { m: boolean; c: number; s: number; t: V2; r: number } | undefined;
    for (const m of [false, true]) {
        const am = a.map(([x, y]): V2 => [m ? -x : x, y]);
        const ca = am.reduce((c, p) => [c[0] + p[0] / n, c[1] + p[1] / n], [0, 0]), cb = b.reduce((c, p) => [c[0] + p[0] / n, c[1] + p[1] / n], [0, 0]);
        let sc = 0, ss = 0;
        for (let i = 0; i < n; i++) { const x = am[i][0] - ca[0], y = am[i][1] - ca[1], u = b[i][0] - cb[0], v = b[i][1] - cb[1]; sc += x * u + y * v; ss += x * v - y * u; }
        const th = Math.atan2(ss, sc), c = Math.cos(th), s = Math.sin(th);
        const t: V2 = [cb[0] - (c * ca[0] - s * ca[1]), cb[1] - (s * ca[0] + c * ca[1])];
        const r = am.reduce((e, [x, y], i) => e + (c * x - s * y + t[0] - b[i][0]) ** 2 + (s * x + c * y + t[1] - b[i][1]) ** 2, 0);
        if (!best || r < best.r) best = { m, c, s, t, r };
    }
    const { m, c, s, t } = best!;
    return { m, c, s, t };
}

/** Ramer–Douglas–Peucker on an open run of flat points (ends kept): the indices kept. */
function thin(pts: V2[], tol: number): number[] {
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const go = (i: number, j: number): void => {
        const [ax, ay] = pts[i], [bx, by] = pts[j], dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy);
        let best = -1, at = -1;
        for (let k = i + 1; k < j; k++) {
            const [px, py] = pts[k];
            const d = l > 1e-12 ? Math.abs(dx * (py - ay) - dy * (px - ax)) / l : Math.hypot(px - ax, py - ay);
            if (d > best) { best = d; at = k; }
        }
        if (best > tol) { keep[at] = 1; go(i, at); go(at, j); }
    };
    if (pts.length > 2) go(0, pts.length - 1);
    return [...keep.keys()].filter((i) => keep[i]);
}

interface Loop { flat: V2[]; verts: number[]; seam: number[] }

/** A piece's outline loops: flat corners in order, mesh vertices, and each side's neighbor key. */
function traceLoops(top: MeshTopology, piece: FlatPiece, pieceOf: Int32Array): { loops: Loop[]; neighbor: (i: number, k: number) => number } {
    const m = top.mesh, index = new Map<number, number>();
    piece.tris.forEach((t, i) => index.set(t, i));
    const isOut = (i: number, k: number): boolean => piece.outline[3 * i + k];
    // The neighbor across an outline side: another piece, this piece (a wrap seam), or -1 (open edge).
    const neighbor = (i: number, k: number): number => {
        const tw = top.twin[3 * piece.tris[i] + k];
        return tw < 0 ? -1 : pieceOf[Math.floor(tw / 3)];
    };
    const used = new Set<number>(), loops: Loop[] = [];
    for (let i0 = 0; i0 < piece.tris.length; i0++) for (let k0 = 0; k0 < 3; k0++) {
        if (!isOut(i0, k0) || used.has(3 * i0 + k0)) continue;
        const loop: Loop = { flat: [], verts: [], seam: [] };
        let i = i0, k = k0;
        for (let guard = 0; guard < 6 * piece.tris.length + 6; guard++) {
            used.add(3 * i + k);
            loop.flat.push(piece.corners[3 * i + k]);
            loop.verts.push(m.tri[3 * piece.tris[i] + k]);
            loop.seam.push(neighbor(i, k));
            // Next outline side: from this side's end corner, turn through the piece's triangles.
            let ni = i, nk = (k + 1) % 3;
            for (let spin = 0; !isOut(ni, nk) && spin < 256; spin++) {
                const tw = top.twin[3 * piece.tris[ni] + nk];
                const j = index.get(Math.floor(tw / 3))!;
                ni = j; nk = ((tw % 3) + 1) % 3;
            }
            i = ni; k = nk;
            if (i === i0 && k === k0) break;
        }
        loops.push(loop);
    }
    return { loops, neighbor };
}

/** A developable reflected in a mirror plane. */
function reflectSurface(pl: MirrorPlane, s: Developable): Developable {
    if (s.kind === 'plane') { const n = reflectDir(pl, s.normal), p = reflect(pl, [s.normal[0] * s.d, s.normal[1] * s.d, s.normal[2] * s.d]); return { kind: 'plane', normal: n, d: n[0] * p[0] + n[1] * p[1] + n[2] * p[2] }; }
    if (s.kind === 'cylinder') return { kind: 'cylinder', axis: reflectDir(pl, s.axis), center: reflect(pl, s.center), radius: s.radius };
    return { kind: 'cone', axis: reflectDir(pl, s.axis), apex: reflect(pl, s.apex), halfAngle: s.halfAngle };
}

/**
 * Mirroring (`symmetry.ts`): `top0` and `sharp` are one half of a mirror-symmetric model, cut on `plane`. The
 * half is segmented, fitted and laid flat; then the half and its pieces are mirrored, so every part has a mirror
 * twin cut from the same pattern turned over. The plane is a seam, unless `straddle`: then a part touching the
 * plane may fold onto its twin there, making one part that is its own mirror image.
 */
export interface MirrorOptions { plane: MirrorPlane; straddle: boolean }

export type FittedOptions = { gap: number; detail: number; flapDepth: number; fold?: number; room?: V2; straighten?: boolean; borders?: boolean; slit?: boolean; features?: number; minHinge?: number; mirror?: MirrorOptions; progress?: (stage: string, of?: Int32Array, count?: number, done?: number, total?: number, detail?: string) => void };

export function fittedParts(top0: MeshTopology, sharp: Regions, opts: FittedOptions): Fitted {
    return drive(fittedPartsSteps(top0, sharp, opts));
}

/** {@link fittedParts}, as a run that asks for its chart fits in batches (`charts.ts` `developableChartsSteps`). */
export function* fittedPartsSteps(top0: MeshTopology, sharp: Regions, opts: FittedOptions): Generator<ChartBatch, Fitted, ChartAnswer[]> {
    const say = opts.progress ?? ((): void => undefined);
    // Feature curves: a seam along a valley is wanted, along a ridge half as much. Charts grow up to them and
    // their borders settle into them.
    const feat = opts.features ? featureCurves(top0, { scale: 1.25 * opts.gap }) : undefined;
    const crease = feat && Float64Array.from(feat.edge, (s) => opts.features! * (s < 0 ? -s : 0.5 * s));
    const seamCost = crease && Float64Array.from(crease, (w) => 1 - w);
    say('Fitting developable charts');
    let seeds = 0;
    const charts = yield* developableChartsSteps(top0, sharp, { gap: opts.gap, crease, onMerge: (n, of) => {
        seeds ||= n;
        say('Fitting developable charts', of, -1, seeds - n, seeds, `${n} charts from ${seeds} seeds`);
    } });
    const fits = charts.fits.slice();
    const curveKey = new Set<number>();
    if (feat) for (let h = 0; h < feat.edge.length; h++) if (feat.edge[h]) {
        const a = top0.mesh.tri[h], b = top0.mesh.tri[3 * Math.floor(h / 3) + (h % 3 + 1) % 3];
        curveKey.add(Math.min(a, b) * top0.nV + Math.max(a, b));
    }
    // Borders as short as the gap allows, fitted over the whole mesh at once.
    say('Settling chart borders', charts.of, charts.count);
    if (opts.borders !== false) {
        const chartRegion = new Int32Array(charts.count);
        for (let t = 0; t < top0.nT; t++) chartRegion[charts.of[t]] = sharp.of[t];
        charts.of = fitBorders(top0, charts.of, charts.count, (c) => fits[c].surface, { gap: opts.gap, chartRegion, triRegion: sharp.of, seamCost });
    }
    // Seams cut straight through the triangles they cross, where both sides stay within the gap.
    let top = top0;
    say('Straightening seams', charts.of, charts.count);
    if (opts.straighten !== false) {
        const region = new Int32Array(charts.count);
        for (let t = 0; t < top0.nT; t++) region[charts.of[t]] = sharp.of[t];
        const st = straightenSeams(top0, charts.of, (c) => fits[c].surface, opts.gap, (a, b) => region[a] === region[b],
            feat ? (a, b) => curveKey.has(Math.min(a, b) * top0.nV + Math.max(a, b)) : undefined);
        top = st.top; charts.of = st.of;
    }
    // A chart that wraps its axis is slit open along one straight generator.
    if (opts.slit !== false) { const sl = slitStraight(top, charts.of, charts.count, (c) => fits[c].surface); top = sl.top; charts.of = sl.of; }
    const byChart: number[][] = Array.from({ length: charts.count }, () => []);
    for (let t = 0; t < top.nT; t++) byChart[charts.of[t]].push(t);
    let pieces: { piece: FlatPiece; chart: number; gap: number; folds: FoldLine[]; count: number }[] = [];
    for (let c = 0; c < charts.count; c++) {
        say('Laying charts flat', undefined, undefined, c, charts.count);
        for (const piece of developChart(top, byChart[c], fits[c].surface)) pieces.push({ piece, chart: c, gap: fits[c].gap, folds: [], count: 1 });
    }
    // Mirrored: the half and its pieces, and their mirror images, as one model.
    let half = -1, canon: Int32Array | undefined, halfTris = 0;
    if (opts.mirror) {
        const pl = opts.mirror.plane, nT = top.nT, nC = charts.count;
        const w = mirrorWeld(top.mesh, pl, 1e-9 * top.mesh.pos.reduce((a, x) => Math.max(a, Math.abs(x)), 1));
        const tv = w.twinVertex;
        canon = new Int32Array(w.mesh.pos.length / 3).map((_, i) => i);
        tv.forEach((v2, v) => { canon![v2] = v; });
        halfTris = nT;
        top = topology(w.mesh);
        const chartOf = new Int32Array(2 * nT);
        chartOf.set(charts.of);
        for (let t = 0; t < nT; t++) chartOf[nT + t] = charts.of[t] + nC;
        charts.of = chartOf;
        for (let c = 0; c < nC; c++) fits.push({ surface: reflectSurface(pl, fits[c].surface), gap: fits[c].gap });
        // Triangle (a, b, c) mirrors to (a', c', b'): corners 1 and 2 swap, and so do sides 0 (a→b) and 2 (c→a).
        const twins = pieces.map(({ piece, chart, gap }) => ({
            piece: {
                tris: piece.tris.map((t) => t + nT),
                corners: piece.tris.flatMap((_, i) => [0, 2, 1].map((k): V2 => [-piece.corners[3 * i + k][0], piece.corners[3 * i + k][1]])),
                outline: piece.tris.flatMap((_, i) => [2, 1, 0].map((k) => piece.outline[3 * i + k])),
                seams: piece.seams.map(([a, b]): [number, number] => [tv[a], tv[b]]),
            },
            chart: chart + nC, gap, folds: [] as FoldLine[], count: 1,
        }));
        half = pieces.length;
        pieces = [...pieces, ...twins];
    }
    let of: Int32Array = new Int32Array(top.nT);
    pieces.forEach(({ piece }, r) => { for (const t of piece.tris) of[t] = r; });
    // Each triangle's developable piece, before pieces join into nets: a fold runs where two meet.
    const member = Int32Array.from(of);
    const singles = pieces;
    // Folded nets: neighbours whose seam lies flat alike stay joined, with a fold line between them.
    if (opts.fold && opts.fold > 0) {
        say('Folding pieces into nets');
        // Mirrored: a seam folds only with its mirror image's; a seam on the plane only if straddling, run by run.
        const cross = (a: number, b: number): boolean => (a < half) !== (b < half);
        const mirrored = half >= 0;
        const twin = mirrored ? Int32Array.from(pieces, (_, i) => (i < half ? i + half : i - half)) : undefined;
        const { nets, netOf } = foldedNets(top, pieces.map((q) => q.piece), of, opts.fold, opts.room, opts.minHinge,
            mirrored ? (a, b) => (!cross(a, b) ? 0 : opts.mirror!.straddle ? 0 : undefined) : undefined, mirrored ? cross : undefined, twin);
        pieces = nets.map((n) => ({
            piece: n.piece, chart: pieces[n.members[0]].chart, gap: Math.max(...n.members.map((x) => pieces[x].gap)), folds: n.folds, count: n.members.length,
        }));
        of = netOf;
    }
    const regions: Regions = { of, count: pieces.length };

    // Seams: one per pair of pieces that share sides, and one per piece that wraps; numbered from 1.
    const seams: Seam[] = [], seamOf = new Map<string, number>();
    const seamFor = (a: number, b: number): number => {
        const key = `${Math.min(a, b)}:${Math.max(a, b)}`;
        let s = seamOf.get(key);
        if (s === undefined) { s = seams.length; seams.push({ regions: [Math.min(a, b), Math.max(a, b)], label: s + 1 }); seamOf.set(key, s); }
        return s;
    };

    const parts: FittedPart[] = [];
    const outlines: RegionOutline[] = [];
    pieces.forEach(({ piece, chart, gap, folds, count }, r) => {
        say('Tracing outlines', undefined, undefined, r, pieces.length);
        const surface = fits[chart].surface;
        const { loops } = traceLoops(top, piece, of);
        // Outer loop: the largest; lay it counterclockwise (outside up), mirroring the piece if need be.
        loops.sort((a, b) => Math.abs(area2(b.flat)) - Math.abs(area2(a.flat)));
        const mirror = loops.length > 0 && area2(loops[0].flat) < 0;
        const fix = (p: V2): V2 => (mirror ? [-p[0], p[1]] : [p[0], p[1]]);
        const thinLoop = (loop: (typeof loops)[number], detail: number): { flat: V2[]; verts: number[]; seam: number[] } => {
            // Thin each run of sides with one neighbor, keeping the corners where the neighbor changes.
            const n = loop.flat.length;
            const flat = loop.flat.map(fix);
            let start = loop.seam.findIndex((s, i) => s !== loop.seam[(i + n - 1) % n]);
            if (start < 0) start = 0;
            const keep: number[] = [];
            for (let i = 0; i < n;) {
                let j = i + 1;
                while (j < n && loop.seam[(start + j) % n] === loop.seam[(start + i) % n]) j++;
                const run = Array.from({ length: j - i + 1 }, (_, q) => flat[(start + i + q) % n]);
                for (const q of thin(run, detail).slice(0, -1)) keep.push((start + i + q) % n);
                i = j;
            }
            return { flat: keep.map((i) => flat[i]), verts: keep.map((i) => loop.verts[i]), seam: keep.map((i) => loop.seam[i]) };
        };
        // A hole narrower than the gap (a sliver between two runs of a cut, say) stands for less than the fit
        // misses by, as a part that narrow is left off: it is not cut, and its sides are not glued.
        loops.splice(1, loops.length - 1, ...loops.slice(1).filter((l) => !narrowerThan([l.flat], opts.gap)));
        // Thinning may cut across a narrow neck, or flatten a thin part to a line: thin less where the
        // outline would cross itself or keep fewer than three corners.
        const thinned = loops.map((loop) => {
            for (const d of [opts.detail, opts.detail / 4]) { const t = thinLoop(loop, d); if (t.flat.length >= 3 && selfCrossings(t.flat) === 0) return t; }
            return thinLoop(loop, 0);
        });
        const outer = thinned[0];
        const seamOfSide = outer.seam.map((nb) => (nb < 0 ? -1 : seamFor(r, nb)));
        const points: OutlinePoint[] = outer.verts.map((v, i) => ({ v, p: vtx(top.mesh, v), n: [0, 0, 1], seam: seamOfSide[i] }));
        const outline: RegionOutline = { region: r, tris: piece.tris, points, cuts: piece.seams };
        outlines.push(outline);
        // Each triangle onto its own chart's surface: a folded net spans several. A corner its pieces share at a fold
        // goes to the mean of its places on their surfaces, so the net stays in one piece in 3D, as the paper does.
        const m = top.mesh;
        const places = new Map<number, Map<number, V3>>();
        for (const t of piece.tris) for (let k = 0; k < 3; k++) {
            const v = m.tri[3 * t + k], c = charts.of[t];
            let e = places.get(v);
            if (!e) places.set(v, (e = new Map()));
            if (!e.has(c)) e.set(c, projectTo(fits[c].surface, vtx(m, v)));
        }
        const at = (v: number): V3 => {
            const qs = [...places.get(v)!.values()];
            return [0, 1, 2].map((k) => qs.reduce((a, q) => a + q[k], 0) / qs.length) as V3;
        };
        const shape = piece.tris.map((t): [V3, V3, V3] => [at(m.tri[3 * t]), at(m.tri[3 * t + 1]), at(m.tri[3 * t + 2])]);
        const glue: GlueLoop[] = loops.map((l) => ({ v: l.verts, flat: l.flat.map(fix), self: l.seam.map((nb) => nb === r) }));
        // The tightest bend: each triangle's corners on its own chart's surface.
        let bendRadius = Infinity;
        for (const t of piece.tris) {
            const sf = fits[charts.of[t]].surface;
            if (sf.kind === 'plane') continue;
            for (let k = 0; k < 3; k++) bendRadius = Math.min(bendRadius, bendRadiusAt(sf, vtx(m, m.tri[3 * t + k])));
        }
        let members: NetMember[] | undefined;
        if (count > 1) {
            members = [...new Set(piece.tris.map((t) => member[t]))].map((mi) => {
                const ls = traceLoops(top, singles[mi].piece, member).loops.sort((a, b) => Math.abs(area2(b.flat)) - Math.abs(area2(a.flat)))
                    .filter((l, i) => i === 0 || !narrowerThan([l.flat], opts.gap));
                // The piece's place in the part: its own triangles' corners onto the same corners in the net (as cut).
                const own = singles[mi].piece, at = new Map<number, number>();
                piece.tris.forEach((t, i) => at.set(t, i));
                const from: V2[] = [], to: V2[] = [];
                own.tris.forEach((t, i) => { const j = at.get(t); if (j !== undefined) for (let k = 0; k < 3; k++) { from.push(own.corners[3 * i + k]); to.push(fix(piece.corners[3 * j + k])); } });
                return { surface: fits[singles[mi].chart].surface, loop: ls[0].verts.map((v) => vtx(top.mesh, v)), flat: ls[0].flat, holes: ls.slice(1).map((l) => l.verts.map((v) => vtx(top.mesh, v))), place: rigidPlace(from, to) };
            });
        }
        // Mirrored: a slit's flap goes on the side that runs one way along the half's vertices, the other way on the
        // mirror half, so a part and its twin put it on mirrored sides.
        let slitFlap: boolean[] | undefined;
        if (canon) {
            const flip = piece.tris[0] >= halfTris, n = points.length;
            slitFlap = points.map((q, i) => (canon![q.v] < canon![points[(i + 1) % n].v]) !== flip);
        }
        parts.push({ slitFlap, members, region: r, outline, glue, bendRadius, flat: outer.flat, holes: thinned.slice(1).map((l) => l.flat), holeVerts: thinned.slice(1).map((l) => l.verts), surface, gap, shape, folds: folds.map((f) => ({ a: fix(f.a), b: fix(f.b), angle: f.angle })), pieces: count, member: piece.tris.map((t) => member[t]) });
    });
    // Mirrored: a seam's twin puts its flap on the twin of the part that has it, so twins cut alike. A seam
    // between a part and its own twin lies on the plane: neither side has a flap (a strip glues it, `pipeline.ts`).
    if (half >= 0) {
        const nT = top.nT / 2, twinRegion = new Int32Array(pieces.length);
        for (let r = 0; r < pieces.length; r++) { const t = pieces[r].piece.tris[0]; twinRegion[r] = of[t < nT ? t + nT : t - nT]; }
        for (const sm of seams) {
            if (sm.owner !== undefined || sm.regions[0] === sm.regions[1]) continue;
            const [a, b] = sm.regions;
            if (twinRegion[a] === b) { sm.owner = -1; continue; }
            sm.owner = flapOwner(sm, a) ? a : b;
            const tw = seamOf.get(`${Math.min(twinRegion[a], twinRegion[b])}:${Math.max(twinRegion[a], twinRegion[b])}`);
            if (tw !== undefined && seams[tw] !== sm) seams[tw].owner = twinRegion[sm.owner];
        }
    }
    return { top, regions, outlines: { regions: outlines, seams, tolerance: opts.detail }, parts };
}

/** The cut path of a fitted part: its outer outline with glue flaps (`joins.ts`). */
export function fittedCut(part: FittedPart, seams: Seam[], flapDepth: number) {
    return { ...cutPath(part.flat, part.outline.points.map((q) => q.seam), seams, part.region, { flapDepth, slitFlap: part.slitFlap }), labelAt: centroid(part.flat) };
}
