/**
 * From a triangle mesh to packed, cuttable parts: regions, outlines,
 * spanning patches, flat parts with folds, cut paths with flaps, sheets.
 * Lengths are millimeters throughout (the mesh is scaled on the way in).
 */
import { KERNEL_FIT } from './developable';
import { cutPath, centroid, glueRuns, seamLabels, type CutPath, type GlueLoop } from './joins';
import { fittedCut, fittedPartsSteps, type NetMember } from './fitted';
import { drive } from './charts';
import type { ChartAnswer, ChartBatch } from './chartFit';
import { findMirror, halfMesh, type Mirror, type MirrorPlane } from './symmetry';
import { narrowerThan } from './narrow';
import { simplify } from './simplify';
import type { Developable } from './developable';
import type { KernelPartInfo } from './kernelParts';
import type { OnProgress } from './progress';
import type { FoldLine } from './nets';
import { packSheets, type Sheets } from './layout';
import { bounds, topology, type MeshTopology, type TriMesh } from './mesh';
import { buildOutlines, type Outlines, type RegionOutline } from './outline';
import { spanPolygon, MAX_POINTS, type Patch } from './patch';
import { colorRegions, mergeNarrow, mergeSmall, refineRegions, sharpRegions, splitRegion, type Regions } from './regions';
import { selfCrossings, signedArea, unfoldPatch, type Fold } from './unfold';
import type { SheetPart } from './export';
import { len, pointTriangleDistance, type V2, type V3 } from './vec';

/** How many categorical colors the house style has (`--cat-1` to `--cat-8`). */
export const CATEGORICAL_COLORS = 8;

export interface Params {
    /** Millimeters per model unit. */
    unit: number;
    /** Edges sharper than this split regions, degrees. */
    sharpDeg: number;
    /** Split regions until there are this many (0 = sharp edges only). */
    targetParts: number;
    /** 0 = stiff (fewest bends), 1 = flexible (closest fit). */
    flex: number;
    /** Outline thinning tolerance as a fraction of the model's size. */
    detail: number;
    /** Most points per part outline. */
    maxPoints: number;
    /** Glue flap depth, mm; 0 for none. */
    flapDepth: number;
    /** Bends smaller than this are not drawn, degrees. */
    minFoldDeg: number;
    sheetW: number;
    sheetH: number;
    margin: number;
    gap: number;
    /** Split regions with a handle and parts that overlap themselves until they don't. */
    autoSplit: boolean;
    /** 'fitted': charts on planes, cylinders and cones, laid flat exactly; 'lamina': today's triangulated parts. */
    method: 'fitted' | 'lamina';
    /** Fitted method: the largest distance from the model to a part, model units after `unit`. */
    fitGap: number;
    /** Fit planes, cylinders and cones with the Commonplace kernel's fitter (kernel-stl `fitSurface`) instead of ours. */
    fitKernel?: boolean;
    /**
     * Fitted method: fit a simplified copy of the model (`simplify.ts`: the surface moves at most an eighth of the gap,
     * no edge longer than three gaps), at the gap less how far it moved. On 15 corpus models: about 3x faster, 542 parts
     * against 539 (the new triangles change the greedy merge order; counts move a few either way per model). Off by default.
     */
    fitFast?: boolean;
    /** Fitted method: cut seams straight through the triangles they cross, where both sides stay within the gap. */
    fitStraight: boolean;
    /** Fitted method: relabel chart borders to be as short as the gap allows (`borders.ts`). */
    fitBorders: boolean;
    /** Fitted method: slit a wrapping chart open along one straight generator (`slit.ts`). */
    fitSlit: boolean;
    /** Fitted method: how much cheaper a seam is along a valley (a ridge: half that), 0 to 1 (`features.ts`). */
    fitFeatures: number;
    /** Fitted method: join neighbouring pieces into folded nets where their seam's flat images match within this, mm; 0 for one piece per part. */
    fitFold: number;
    /** Fitted method: the shortest seam a fold may join, as a fraction of the model's diagonal; 0 for no floor. */
    fitHinge: number;
    /**
     * Fitted method: solve half a mirror-symmetric model and mirror it (`symmetry.ts`), so parts come in mirror pairs.
     * 'straddle' (the page's choice): a part may fold onto its twin across the plane; 'seam': the plane is always a
     * seam (kept for the corpus comparison). Off by default.
     */
    mirror?: 'off' | 'seam' | 'straddle';
    /** Mirroring: the most the model may differ from its mirror image (95th percentile), model units after `unit`. */
    mirrorTol?: number;
}

export const DEFAULTS: Params = {
    unit: 1, sharpDeg: 30, targetParts: 0, flex: 0.5, detail: 0.004, maxPoints: 60,
    flapDepth: 8, minFoldDeg: 1, sheetW: 610, sheetH: 457, margin: 10, gap: 6, autoSplit: true,
    method: 'lamina', fitGap: 2, fitKernel: true, fitFold: 0.5, fitStraight: true, fitBorders: true, fitSlit: true, fitFeatures: 0, fitHinge: 0, mirror: 'off', mirrorTol: 1,
};

export interface PartResult {
    region: number;
    outline: RegionOutline;
    patch?: Patch;
    flat?: V2[];
    folds: Fold[];
    /** Outline sides that cross each other when flat. */
    crossings: number;
    /** Farthest model vertex of the region from the part, mm. */
    deviation: number;
    problem?: string;
    /** Whether splitting the region in two may fix the problem. */
    splittable?: boolean;
    cut?: CutPath;
    /** Flat size, mm. */
    size: V2;
    /** Fitted parts: the piece on its surface, for drawing, and its holes, flat. */
    shape?: [V3, V3, V3][];
    holes?: V2[][];
    /** Fitted folded nets: fold lines given as flat segments, not by `folds`' outline indices. */
    creases?: FoldLine[];
    /** Fitted parts: per triangle of `outline.tris`, its piece of the net (folds run between pieces). */
    member?: number[];
    /** Fitted: how many developable pieces the part holds. */
    pieces?: number;
    /** Fitted: the tightest radius the part bends to, mm; infinite for a flat part. */
    bendRadius?: number;
    /** Fitted: the surface the part lies on (the first piece's, in a folded net). */
    surface?: Developable;
    /** Fitted folded nets: each piece on its own surface, for building in the kernel. */
    members?: NetMember[];
    /** Fitted: the part as the kernel built it and laid it flat, once the page asks (`kernelParts.ts`). */
    kernel?: KernelPartInfo;
    /** Fitted: the holes' corners, mesh vertices (as `holes`). */
    holeVerts?: number[][];
    /** Fitted: left off the sheets, because it is narrower than the gap (`narrow.ts`). */
    leftOff?: boolean;
    /** Fitted: the outline's loops before thinning, for numbering the seams (`glueRuns`). */
    glue?: GlueLoop[];
}

export interface Join {
    label: number;
    parts: [number, number];
    length: number;
}

export interface Result {
    /** The mesh the regions are made of (the fitted method splits triangles where it cuts seams straight). */
    top: MeshTopology;
    /** The model as read. */
    model: MeshTopology;
    regions: Regions;
    /** Each region's color, an index into the house categorical colors (`CATEGORICAL_COLORS`). */
    regionColor: Int32Array;
    outlines: Outlines;
    parts: PartResult[];
    sheets: Sheets;
    /** Parts as drawn (`drawn[k]` is `parts[drawnPart[k]]`). */
    drawn: SheetPart[];
    /** What is laid on the sheets, indexed by `sheets.placed[].part`: the drawn parts, then glue strips. */
    sheetParts: SheetPart[];
    /** Mirrored: strips that glue the seams on the mirror plane (twins carry no flap there), each with its seam number. */
    strips: { label: number; length: number }[];
    /** Which entry of `parts` each drawn part is. */
    drawnPart: number[];
    /** Every glued seam: its number, the two drawn parts it joins (the same twice inside a part) and its length, mm. */
    joins: Join[];
    diagonal: number;
    timeMs: number;
    /** Mirroring asked: the plane found, how far the model is from symmetric about it, and whether it was used. */
    mirror?: Mirror & { used: boolean };
}

export function scaleMesh(mesh: TriMesh, s: number): TriMesh {
    return { pos: mesh.pos.map((x) => x * s), tri: mesh.tri };
}

/** The kernel's build of a fitted part, and its flat corners (`kernelParts.ts` `kernelPart`, once the kernel is loaded). */
export type KernelBuild = (part: PartResult, top: MeshTopology, index?: number) => { info: KernelPartInfo; flat?: V2[]; holes?: V2[][] } | undefined;

/** Runs the pipeline; for fitted parts, `kernel` builds each part in the kernel and the sheets are cut from its flat. */
export function run(input: TriMesh, p: Params, kernel?: KernelBuild, onProgress?: OnProgress): Result {
    return drive(runSteps(input, p, kernel, onProgress));
}

/** {@link run}, as a run that asks for its chart fits in batches: drive it in this thread or with a pool of workers (`chartPool.ts`). */
export function* runSteps(input: TriMesh, p: Params, kernel?: KernelBuild, onProgress?: OnProgress): Generator<ChartBatch, Result, ChartAnswer[]> {
    const t0 = performance.now();
    const say = onProgress ?? ((): void => undefined);
    /** The input's triangles tinted by regions over them (`of`, on the input's own topology). */
    const tint = (of: Int32Array, count: number): Uint8Array => {
        const c = colorRegions(top, { of, count }, CATEGORICAL_COLORS);
        return Uint8Array.from(of, (r) => c[r]);
    };
    say({ stage: 'Reading the model' });
    const mesh = p.unit === 1 ? input : scaleMesh(input, p.unit);
    const top = topology(mesh);
    const diag = len(bounds(mesh).size);
    say({ stage: 'Splitting at sharp edges' });
    // Fitted: only regions narrower than the gap merge, so small flat facets keep their creases (a polycube's faces are each
    // a small share of the surface, and merging by share let charts wrap cylinders round its square corners).
    const sharp = p.method === 'fitted' ? mergeNarrow(top, sharpRegions(top, p.sharpDeg), p.fitGap) : mergeSmall(top, sharpRegions(top, p.sharpDeg), 0.004);
    say({ stage: 'Splitting at sharp edges', tint: tint(sharp.of, sharp.count) });
    if (p.method === 'fitted') return yield* runFitted();
    say({ stage: 'Refining regions' });
    let regions = p.targetParts > sharp.count ? refineRegions(top, sharp, p.targetParts) : sharp;
    say({ stage: 'Spanning and laying parts flat', tint: tint(regions.of, regions.count) });
    const lengthScale = diag / 10;
    const weights = { fit: 1, bend: (0.02 + 2 * (1 - p.flex) * (1 - p.flex)) * lengthScale };
    let outlines: Outlines = buildOutlines(top, regions, p.detail * diag, Math.min(p.maxPoints, MAX_POINTS));
    let parts = makeParts();
    // A region with a handle, or a part that overlaps itself flat, is split in two and the whole is redone.
    for (let round = 0; round < 12 && p.autoSplit; round++) {
        const bad = parts.filter((q) => q.splittable).map((q) => q.region);
        if (bad.length === 0) break;
        let next = regions;
        for (const r of bad) next = splitRegion(top, next, r);
        if (next.count === regions.count) break;
        regions = next;
        outlines = buildOutlines(top, regions, p.detail * diag, Math.min(p.maxPoints, MAX_POINTS));
        parts = makeParts();
    }
    function makeParts(): PartResult[] { return outlines.regions.map((outline) => {
        const base: PartResult = { region: outline.region, outline, folds: [], crossings: 0, deviation: 0, size: [0, 0] };
        if (outline.problem) return { ...base, problem: outline.problem, splittable: /handle/.test(outline.problem) };
        const pts = outline.points.map((q) => q.p), nrm = outline.points.map((q) => q.n);
        let patch: Patch;
        try { patch = spanPolygon(pts, nrm, weights); } catch (e) { return { ...base, problem: (e as Error).message }; }
        const { flat, folds } = unfoldPatch(pts, patch);
        // Lay every part outside-up: a clockwise flat outline is mirrored.
        if (signedArea(flat) < 0) for (const q of flat) q[0] = -q[0];
        const crossings = selfCrossings(flat);
        let deviation = 0;
        const seen = new Set<number>();
        for (const t of outline.tris) for (let k = 0; k < 3; k++) {
            const v = mesh.tri[3 * t + k];
            if (seen.has(v)) continue;
            seen.add(v);
            const q: V3 = [mesh.pos[3 * v], mesh.pos[3 * v + 1], mesh.pos[3 * v + 2]];
            let d = Infinity;
            for (const [i, j, l] of patch.triangles) d = Math.min(d, pointTriangleDistance(q, pts[i], pts[j], pts[l]));
            deviation = Math.max(deviation, d);
        }
        const seamOfSide = outline.points.map((q) => q.seam);
        const cut = cutPath(flat, seamOfSide, outlines.seams, outline.region, { flapDepth: p.flapDepth });
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const q of cut.cut) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
        const problem = crossings > 0 ? 'This part overlaps itself when flat. Split it into more parts.' : undefined;
        return { ...base, patch, flat, folds, crossings, deviation, cut, size: [x1 - x0, y1 - y0], problem, splittable: crossings > 0 };
    }); }
    return finish(regions, outlines, parts);

    function* runFitted(): Generator<ChartBatch, Result, ChartAnswer[]> {
        KERNEL_FIT.on = !!p.fitKernel;
        let fmesh = mesh, ftop = top, fsharp = sharp, gap = p.fitGap, mirror: Result['mirror'];
        // Fast: fit a simplified copy, at the gap less the farthest any corner of the model is from it.
        if (p.fitFast) {
            say({ stage: 'Simplifying the model' });
            const s = simplify(mesh, { maxDeviation: p.fitGap / 8, maxEdge: 3 * p.fitGap, sharpDeg: p.sharpDeg });
            if (s.deviation < p.fitGap / 2 && s.mesh.tri.length < 0.8 * mesh.tri.length) {
                fmesh = s.mesh; gap = p.fitGap - s.deviation;
                ftop = topology(fmesh);
                fsharp = mergeNarrow(ftop, sharpRegions(ftop, p.sharpDeg), p.fitGap);
                say({ stage: 'Simplifying the model', detail: `${mesh.tri.length / 3} → ${fmesh.tri.length / 3} triangles, moved at most ${s.deviation.toFixed(2)}` });
            }
        }
        // Mirroring: fit one half of the model, if it is symmetric enough, and mirror the result.
        if (p.mirror && p.mirror !== 'off') {
            const m = findMirror(fmesh);
            mirror = { ...m, used: m.p95 <= (p.mirrorTol ?? 1) };
            if (mirror.used) {
                ftop = topology(halfMesh(fmesh, m, 1e-5 * diag));
                fsharp = mergeNarrow(ftop, sharpRegions(ftop, p.sharpDeg), p.fitGap);
            }
        }
        // Charts on the input's own triangles tint the model as they settle (not on a mirrored half: its triangles are not the input's).
        // A tint at most every 400 ms in a stage (coloring the regions takes a moment on a large model).
        let tinted = 0, tintStage = '';
        const progress = (stage: string, of?: Int32Array, count?: number, done?: number, total?: number, detail?: string): void => {
            const now = performance.now();
            const wantTint = !!of && ftop === top && (stage !== tintStage || now - tinted > 400);
            if (wantTint) { tinted = now; tintStage = stage; }
            say({ stage, done, total, detail, ...(wantTint ? { tint: tint(of!, count !== undefined && count >= 0 ? count : of!.reduce((m, x) => Math.max(m, x), -1) + 1) } : {}) });
        };
        const f = yield* fittedPartsSteps(ftop, fsharp, { progress, mirror: mirror?.used ? { plane: mirror, straddle: p.mirror === 'straddle' } : undefined, gap, detail: p.detail * diag, flapDepth: p.flapDepth, fold: p.fitFold, straighten: p.fitStraight, borders: p.fitBorders, slit: p.fitSlit, features: p.fitFeatures, minHinge: p.fitHinge * diag,
            room: [p.sheetW - 2 * p.margin - 2 * p.flapDepth, p.sheetH - 2 * p.margin - 2 * p.flapDepth] });
        // Kept parts keep their order and go first (left-off parts last), so the n-th kept part is part n in the table.
        let kept = 0;
        const fparts: PartResult[] = f.parts.map((q0, fi) => {
            // A part narrower than the gap stands for less than the fit already misses by: it is left off the sheets.
            const leftOff = narrowerThan([q0.flat, ...q0.holes], p.fitGap);
            const index = leftOff ? -1 : kept++;
            if (kernel) say({ stage: 'Building parts in the kernel', done: fi, total: f.parts.length });
            // The kernel, when given: the part is cut from the kernel's flat corners.
            const k = !leftOff && kernel ? kernel({ region: q0.region, outline: q0.outline, flat: q0.flat, holes: q0.holes, holeVerts: q0.holeVerts, glue: q0.glue, surface: q0.surface, members: q0.members } as PartResult, f.top, index) : undefined;
            if (k) say({ stage: 'Building parts in the kernel', done: fi + 1, total: f.parts.length, part: { index, info: k.info } });
            const q = k?.flat ? { ...q0, flat: k.flat, holes: k.holes ?? q0.holes } : q0;
            const c = fittedCut(q, f.outlines.seams, p.flapDepth);
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (const v of c.cut) { x0 = Math.min(x0, v[0]); y0 = Math.min(y0, v[1]); x1 = Math.max(x1, v[0]); y1 = Math.max(y1, v[1]); }
            return {
                region: q.region, outline: q.outline, flat: q.flat, folds: [], crossings: 0, deviation: q.gap,
                cut: { cut: c.cut, score: c.score }, size: [x1 - x0, y1 - y0], shape: q.shape, holes: q.holes, holeVerts: q.holeVerts, creases: q.folds, pieces: q.pieces, member: q.member, glue: q.glue, bendRadius: q.bendRadius, surface: q.surface, members: q.members,
                ...(leftOff ? { leftOff } : {}), ...(k ? { kernel: k.info } : {}),
            };
        });
        // Left-off parts go last.
        say({ stage: 'Laying out the sheets' });
        const r = finish(f.regions, f.outlines, [...fparts.filter((q) => !q.leftOff), ...fparts.filter((q) => q.leftOff)], f.top, mirror?.used ? mirror : undefined);
        return mirror ? { ...r, mirror } : r;
    }

    function finish(regions: Regions, outlines: Outlines, parts: PartResult[], tp: MeshTopology = top, plane?: MirrorPlane): Result {
    const regionColor = colorRegions(tp, regions, CATEGORICAL_COLORS);
    const drawnPart: number[] = [];
    const drawn: SheetPart[] = [];
    parts.forEach((part, i) => {
        if (!part.flat || !part.cut || part.leftOff) return;
        const minFold = (p.minFoldDeg * Math.PI) / 180;
        const lines = (sign: number): [V2, V2][] => [
            ...part.folds.filter((f) => f.angle * sign > minFold).map((f): [V2, V2] => [part.flat![f.a], part.flat![f.b]]),
            ...(part.creases ?? []).filter((f) => f.angle * sign > minFold).map((f): [V2, V2] => [f.a, f.b]),
        ];
        const small = Math.min(part.size[0], part.size[1]);
        const labelHeight = Math.max(3, Math.min(14, small * 0.12));
        drawn.push({
            cut: part.cut.cut, score: part.cut.score, valley: lines(1), mountain: lines(-1),
            holes: part.holes, label: String(i + 1), color: regionColor[part.region], labelAt: centroid(part.flat), labelHeight,
        });
        drawnPart.push(i);
    });
    // Seam numbers: both sides of every glued edge carry the same one, never round a corner.
    const loops: GlueLoop[][] = drawnPart.map((i) => parts[i].glue ?? [{
        v: parts[i].outline.points.map((q) => q.v), flat: parts[i].flat!,
        self: parts[i].outline.points.map((q) => q.seam >= 0 && outlines.seams[q.seam].regions[0] === outlines.seams[q.seam].regions[1]),
    }]);
    const all = loops.flat(), runs = glueRuns(all);
    const partOfLoop = loops.flatMap((ls, k) => ls.map(() => k));
    const joins = new Map<number, Join>();
    let at = 0;
    drawn.forEach((d, k) => {
        d.seamLabels = loops[k].flatMap((l, h) => seamLabels(l.flat, runs[at++], Math.min(5, 0.6 * d.labelHeight), h > 0));
    });
    runs.forEach((list, li) => {
        const f = all[li].flat, n = f.length;
        for (const r of list) {
            if (joins.has(r.label)) continue;
            let length = 0;
            for (let j = 0; j < r.count; j++) { const a = f[(r.start + j) % n], b = f[(r.start + j + 1) % n]; length += Math.hypot(b[0] - a[0], b[1] - a[1]); }
            joins.set(r.label, { label: r.label, parts: [partOfLoop[li], partOfLoop[r.partner]], length });
        }
    });
    // Mirrored: a seam on the plane between two twins is glued by a strip under it, half on each side, so the
    // twins stay mirror images (a flap would be on one of them only).
    const strips: Result['strips'] = [];
    if (plane && p.flapDepth > 0) {
        const m = tp.mesh, on = (v: number): boolean => Math.abs(m.pos[3 * v] * plane.normal[0] + m.pos[3 * v + 1] * plane.normal[1] + m.pos[3 * v + 2] * plane.normal[2] - plane.d) < 1e-6 * diag;
        const seen = new Set<number>();
        runs.forEach((list, li) => {
            const l = all[li], n = l.v.length;
            for (const r of list) {
                if (seen.has(r.label) || partOfLoop[li] === partOfLoop[r.partner]) continue;
                let plain = true;
                for (let j = 0; j <= r.count && plain; j++) plain = on(l.v[(r.start + j) % n]);
                if (!plain) continue;
                seen.add(r.label);
                strips.push({ label: r.label, length: joins.get(r.label)?.length ?? 0 });
            }
        });
    }
    const w = 2 * p.flapDepth, room = Math.max(w, Math.max(p.sheetW, p.sheetH) - 2 * p.margin);
    const stripParts: SheetPart[] = strips.flatMap(({ label, length }) => {
        const pieces = Math.max(1, Math.ceil(length / room));
        return Array.from({ length: pieces }, (): SheetPart => {
            const L = length / pieces;
            return { cut: [[0, 0], [L, 0], [L, w], [0, w]], score: [[[0, w / 2], [L, w / 2]]], valley: [], mountain: [], label: `${label}`, labelAt: [L / 2, w / 4], labelHeight: Math.min(4, 0.3 * w) };
        });
    });
    const sheetParts = [...drawn, ...stripParts];
    const sheets = packSheets(sheetParts.map((d) => d.cut), p.sheetW, p.sheetH, p.margin, p.gap);
    return { top: tp, model: top, regions, regionColor, outlines, parts, sheets, drawn, sheetParts, strips, drawnPart, joins: [...joins.values()].sort((a, b) => a.label - b.label), diagonal: diag, timeMs: performance.now() - t0 };
    }
}
