/**
 * Charts: the mesh split into the fewest patches that each lie within
 * `gap` of one plane, cylinder or cone (`developable.ts`), so each patch
 * can be one exact developable part. After D-Charts (Julius, Kraevoy and
 * Sheffer, 2005), grown bottom up as in hierarchical face clustering
 * (Garland, Willmott and Heckbert, 2001):
 *
 * 1. Seed small compact clusters inside each sharp-edge region.
 * 2. Repeatedly merge the pair of neighboring clusters whose union fits a
 *    developable with the smallest gap, while that gap is within `gap`.
 *
 * 3. Dissolve charts, smallest first: hand each triangle to a neighboring
 *    chart whose developable it lies near, and keep the move only when
 *    every receiving chart, refit, is still within `gap`.
 *
 * Clusters never merge across a sharp or open edge.
 */
import { chartFitter, type ChartAnswer, type ChartBatch, type ChartJob, type ChartSetup } from './chartFit';
import { liesFlat } from './develop';
import { distanceTo, KERNEL_FIT, MINIMAX, type Developable, type Fit } from './developable';
import { vtx, type MeshTopology } from './mesh';
import type { Regions } from './regions';

export interface Charts extends Regions {
    /** Each chart's developable and its gap. */
    fits: Fit[];
}

export interface ChartOptions {
    /** Largest distance from a chart's vertices to its developable, model units. */
    gap: number;
    /** Triangles per seed cluster. Default: enough for about 3000 seeds, at least 8. */
    seedSize?: number;
    /** Most vertices a fit reads; larger clusters are sampled evenly. Default 1500. */
    maxSample?: number;
    /** Largest share of a chart's area that may face away from its surface's normal. Default 1 (off): `liesFlat` catches charts that fold. */
    misfacing?: number;
    /** Passes of the border smoothing. Default 6; 0 skips it. */
    smoothPasses?: number;
    /** Passes of the dissolve step. Default 4; 0 skips it. */
    dissolvePasses?: number;
    /**
     * Per half-edge, 0 to 1: how much a seam is wanted there (a feature curve, `features.ts`). Seeds do not
     * cross such edges, and two clusters whose shared border follows them merge after every other pair.
     */
    crease?: Float64Array;
    /** Called as charts merge: how many there are now, and each triangle's chart. */
    onMerge?: (charts: number, of: Int32Array) => void;
    /** Experiment: seed of a random factor on merge costs (0: none). */
    noise?: number;
    /** Experiment: return the charts after merging and dissolving, as candidate triangle sets. */
    raw?: boolean;
}

/** A small seeded random generator (mulberry32). */
function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A min-heap of [cost, a, b, stamp]. */
class Heap {
    private a: [number, number, number, number][] = [];
    get size(): number { return this.a.length; }
    push(x: [number, number, number, number]): void {
        const a = this.a; a.push(x);
        let i = a.length - 1;
        while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
    }
    pop(): [number, number, number, number] {
        const a = this.a, top = a[0], last = a.pop()!;
        if (a.length) {
            a[0] = last;
            for (let i = 0; ;) {
                const l = 2 * i + 1, r = l + 1; let m = i;
                if (l < a.length && a[l][0] < a[m][0]) m = l;
                if (r < a.length && a[r][0] < a[m][0]) m = r;
                if (m === i) break;
                [a[m], a[i]] = [a[i], a[m]]; i = m;
            }
        }
        return top;
    }
    peek(): [number, number, number, number] { return this.a[0]; }
}

/** How many pairs' full fits a merge asks for at once. Bigger keeps more workers busy, and wastes more fits a merge makes stale. */
const AHEAD = 8;
let nextSetup = 0;
// eslint-disable-next-line
const await_fs = (): any => (globalThis as any).__fs;

/** {@link developableChartsSteps}, with every fit worked in this thread. */
export function developableCharts(top: MeshTopology, sharp: Regions, opts: ChartOptions): Charts {
    return drive(developableChartsSteps(top, sharp, opts));
}

/** Work a run that asks for batches of chart fits, in this thread. */
export function drive<T>(steps: Generator<ChartBatch, T, ChartAnswer[]>): T {
    let r = steps.next();
    while (!r.done) r = steps.next(r.value.run());
    return r.value;
}

/**
 * The charts, as a run that asks for its fits in batches (`chartFit.ts`):
 * drive it with {@link drive} or a pool of workers (`chartPool.ts`).
 */
export function* developableChartsSteps(top: MeshTopology, sharp: Regions, opts: ChartOptions): Generator<ChartBatch, Charts, ChartAnswer[]> {
    const nT = top.nT, m = top.mesh;
    const seedSize = opts.seedSize ?? Math.max(1, Math.ceil(nT / 3000));
    const maxSample = opts.maxSample ?? 1500;
    const neighborsOf = (t: number): number[] => {
        const out: number[] = [];
        for (let k = 0; k < 3; k++) { const tw = top.twin[3 * t + k]; if (tw >= 0) out.push(Math.floor(tw / 3)); }
        return out;
    };

    // Seeds stay within 60° of their first triangle's normal, so none wraps a thin edge.
    const facing = (a: number, b: number): number =>
        top.normal[3 * a] * top.normal[3 * b] + top.normal[3 * a + 1] * top.normal[3 * b + 1] + top.normal[3 * a + 2] * top.normal[3 * b + 2];
    // 1. Seeds: breadth-first patches of about seedSize triangles, each within one sharp region.
    const of = new Int32Array(nT).fill(-1);
    let count = 0;
    for (let s = 0; s < nT; s++) {
        if (of[s] >= 0) continue;
        const queue = [s]; of[s] = count;
        let size = 1;
        for (let qi = 0; qi < queue.length && size < seedSize; qi++) {
            for (const u of neighborsOf(queue[qi])) {
                if (of[u] >= 0 || sharp.of[u] !== sharp.of[s] || size >= seedSize || facing(u, s) < 0.5) continue;
                if (opts.crease && [0, 1, 2].some((k) => Math.floor(top.twin[3 * queue[qi] + k] / 3) === u && opts.crease![3 * queue[qi] + k] > 0.3)) continue;
                of[u] = count; queue.push(u); size++;
            }
        }
        count++;
    }
    // Fold seeds of one or two triangles into a neighbor in the same sharp region, so fits are not degenerate.
    const tris: number[][] = Array.from({ length: count }, () => []);
    for (let t = 0; t < nT; t++) tris[of[t]].push(t);
    for (let c = 0; c < count && seedSize > 2; c++) {
        if (tris[c].length > 2) continue;
        let to = -1;
        for (const t of tris[c]) for (const u of neighborsOf(t)) if (of[u] !== c && sharp.of[u] === sharp.of[t]) to = of[u];
        if (to < 0) continue;
        for (const t of tris[c]) { of[t] = to; tris[to].push(t); }
        tris[c] = [];
    }

    // 2. Merge greedily by the union's gap.
    const alive = tris.map((t) => t.length > 0);
    const stamp = new Int32Array(count);
    const setup: ChartSetup = { id: nextSetup++, top, gap: opts.gap, maxSample, misfacing: opts.misfacing ?? 1, kernelFit: KERNEL_FIT.on, minimax: MINIMAX.on };
    const { work } = chartFitter(setup);
    /** The answers to `jobs`, from whoever works the batch (in this thread, unless a pool takes it). */
    function* ask(jobs: ChartJob[]): Generator<ChartBatch, ChartAnswer[], ChartAnswer[]> {
        if (!jobs.length) return [];
        return yield { setup, jobs, run: () => jobs.map(work) };
    }
    const near: Set<number>[] = Array.from({ length: count }, () => new Set());
    for (let t = 0; t < nT; t++) for (const u of neighborsOf(t)) {
        const a = of[t], b = of[u];
        if (a !== b && sharp.of[t] === sharp.of[u]) { near[a].add(b); near[b].add(a); }
    }
    const EXP: string = (globalThis as any).process?.env?.EXP ?? '';
    const heap = new Heap();
    const rand = opts.noise ? rng(opts.noise * 7919) : undefined;
    const NOISE = Number((globalThis as any).process?.env?.NOISE ?? 0.3);
    // Offers use the quick least-squares fit; a pair just over the gap is queued
    // behind every pair within it and gets the slower minimax fit only if popped.
    // The share of a pair's shared border that is wanted as a seam, length-weighted.
    const creaseShare = (a: number, b: number): number => {
        if (!opts.crease) return 0;
        const [x, y] = tris[a].length < tris[b].length ? [a, b] : [b, a];
        let want = 0, all = 0;
        for (const t of tris[x]) for (let k = 0; k < 3; k++) {
            const tw = top.twin[3 * t + k];
            if (tw < 0 || of[Math.floor(tw / 3)] !== y) continue;
            const p = vtx(m, m.tri[3 * t + k]), q = vtx(m, m.tri[3 * t + (k + 1) % 3]);
            const l = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
            all += l; want += l * opts.crease[3 * t + k];
        }
        return all > 0 ? want / all : 0;
    };
    /** Queue pairs as candidate merges, ranked by their quick fit's gap (worked as one batch). */
    function* offer(pairs: [number, number][]): Generator<ChartBatch, void, ChartAnswer[]> {
        const gaps = yield* ask(pairs.map(([a, b]) => ({ op: 'offer', tris: tris[a].concat(tris[b]) })));
        pairs.forEach(([a, b], i) => {
            const g = gaps[i] as number;
            if (g <= 2 * opts.gap) heap.push([(g + 2 * opts.gap * creaseShare(a, b)) * (rand ? 1 + NOISE * rand() : 1), a, b, stamp[a] * 1e6 + stamp[b]]);
        });
    }
    let charts = alive.filter(Boolean).length;
    opts.onMerge?.(charts, of);
    const first: [number, number][] = [];
    for (let a = 0; a < count; a++) if (alive[a]) for (const b of near[a]) if (a < b && alive[b]) first.push([a, b]);
    yield* offer(first);
    // The pairs are taken in the heap's order, one at a time, as if popped one by one; but the full fits of the
    // next few that share no chart are asked for together, so a pool can work them at once. Once a merge queues
    // a pair, or one waiting on the heap would pop, before the rest, the rest go back on the heap (their answers
    // kept): the merges are the same as one at a time.
    const valid = (e: [number, number, number, number]): boolean => alive[e[1]] && alive[e[2]] && e[3] === stamp[e[1]] * 1e6 + stamp[e[2]];
    const known = new Map<string, boolean>();
    const pend = new Map<string, Developable>();
    const mfit: (Developable | null)[] = new Array(count).fill(null);
    const keyOf = (e: [number, number, number, number]): string => `${e[1]},${e[2]},${e[3]}`;
    while (heap.size) {
        // A pair that shares a chart with one before it in the batch waits on the heap: that merge would make it stale.
        const batch: [number, number, number, number][] = [], held: [number, number, number, number][] = [], used = new Set<number>();
        while (heap.size && batch.length < AHEAD) {
            const e = heap.pop();
            if (!valid(e)) continue;
            if (used.has(e[1]) || used.has(e[2])) { held.push(e); if (held.length >= 4 * AHEAD) break; continue; }
            batch.push(e); used.add(e[1]); used.add(e[2]);
        }
        for (const e of held) heap.push(e);
        const fresh = batch.filter((e) => !known.has(keyOf(e)));
        const PRIOR = EXP.includes('prior');
        const answers = yield* ask(fresh.map((e): ChartJob => PRIOR
            ? { op: 'refit', tris: tris[e[1]].concat(tris[e[2]]), priors: [mfit[e[1]], mfit[e[2]]].filter((x): x is Developable => !!x) }
            : { op: 'merge', tris: tris[e[1]].concat(tris[e[2]]) }));
        fresh.forEach((e, i) => { const a = answers[i] as boolean | { fit: Fit; ok: boolean }; if (typeof a === 'boolean') known.set(keyOf(e), a); else { known.set(keyOf(e), a.ok); if (a.ok) pend.set(keyOf(e), a.fit.surface); } });
        for (let i = 0; i < batch.length; i++) {
            const e = batch[i], [, a, b] = e;
            if (!valid(e)) continue;
            const ok = known.get(keyOf(e))!;
            known.delete(keyOf(e));
            if (ok) {
                mfit[a] = pend.get(keyOf(e)) ?? null; mfit[b] = null;
                // b joins a.
                for (const t of tris[b]) of[t] = a;
                tris[a] = tris[a].concat(tris[b]); tris[b] = []; alive[b] = false;
                for (const c of near[b]) { if (c === a) continue; near[c].delete(b); near[c].add(a); near[a].add(c); }
                near[a].delete(b); near[b].clear();
                stamp[a]++;
                yield* offer([...near[a]].filter((c) => alive[c]).map((c): [number, number] => [Math.min(a, c), Math.max(a, c)]));
                if (opts.onMerge) opts.onMerge(--charts, of);
            }
            const rest = batch.slice(i + 1).filter(valid);
            if (!rest.length) break;
            while (heap.size && !valid(heap.peek())) heap.pop();
            if (heap.size && heap.peek()[0] <= rest[0][0]) { for (const x of rest) heap.push(x); break; }
        }
    }

    // 3. Dissolve small charts into their neighbors.
    const live = tris.map((_, c) => c).filter((c) => alive[c]);
    const fit: (Fit | null)[] = tris.map(() => null);
    (yield* ask(live.map((c) => ({ op: 'fit', tris: tris[c] })))).forEach((f, i) => { fit[live[i]] = f as Fit; });
    const areaOf = (ts: number[]): number => ts.reduce((s, t) => s + top.area[t], 0);
    let slack = 1;
    const near3 = (c: number, t: number): boolean => {
        const s = fit[c]!.surface;
        for (let k = 0; k < 3; k++) if (distanceTo(s, vtx(m, m.tri[3 * t + k])) > slack * opts.gap) return false;
        return true;
    };
    const stats: Record<string, number> = ((globalThis as any).EXP_STATS ??= {});
    function* dissolve(): Generator<ChartBatch, void, ChartAnswer[]> {
    for (let pass = 0; pass < (opts.dissolvePasses ?? 4); pass++) {
        let removed = 0;
        const order = tris.map((_, c) => c).filter((c) => alive[c]).sort((x, y) => areaOf(tris[x]) - areaOf(tris[y]));
        for (const c of order) {
            if (!alive[c]) continue;
            // Grow the receivers inward from c's boundary.
            const to = new Map<number, number>();
            for (let grew = true; grew && to.size < tris[c].length;) {
                grew = false;
                for (const t of tris[c]) {
                    if (to.has(t)) continue;
                    for (const u of neighborsOf(t)) {
                        if (sharp.of[u] !== sharp.of[t]) continue;
                        const d = of[u] !== c ? of[u] : to.get(u);
                        if (d === undefined || d === c || !near3(d, t)) continue;
                        to.set(t, d); grew = true; break;
                    }
                }
            }
            if (to.size < tris[c].length) continue;
            const gain = new Map<number, number[]>();
            for (const [t, d] of to) { const g = gain.get(d); if (g) g.push(t); else gain.set(d, [t]); }
            // Every receiver, refit, must still be within the gap and lie flat.
            const receivers = [...gain.keys()];
            const refits = (yield* ask(receivers.map((d) => ({ op: 'refit', tris: tris[d].concat(gain.get(d)!) })))) as { fit: Fit; ok: boolean }[];
            if (!refits.every((r) => r.ok)) continue;
            const refit = new Map(receivers.map((d, i) => [d, refits[i].fit]));
            for (const [d, ts] of gain) { for (const t of ts) of[t] = d; tris[d] = tris[d].concat(ts); fit[d] = refit.get(d)!; }
            for (const e of near[c]) { near[e].delete(c); for (const f of near[c]) if (f !== e) { near[e].add(f); } }
            tris[c] = []; alive[c] = false; near[c].clear(); fit[c] = null;
            removed++;
            opts.onMerge?.(--charts, of);
        }
        if (!removed) break;
    }
    }
    yield* dissolve();
    if (EXP.includes('loose')) { const n0 = alive.filter(Boolean).length; for (const k of [1.5, 2, 3]) { slack = k; yield* dissolve(); } slack = 1; stats.loose = (stats.loose ?? 0) + n0 - alive.filter(Boolean).length; }
    // Experiment 2: prune seams. Every pair of neighbouring charts is tried as one, by the full fit, until none joins.
    if (EXP.includes('prune')) {
        stats.pruneBefore = (stats.pruneBefore ?? 0) + tris.filter((t, c) => alive[c] && t.length).length;
        for (let round = 0; round < 20; round++) {
            const pairs: [number, number][] = [];
            for (let a = 0; a < count; a++) if (alive[a]) for (const b of near[a]) if (a < b && alive[b]) pairs.push([a, b]);
            pairs.sort((x, y) => Math.min(areaOf(tris[x[0]]), areaOf(tris[x[1]])) - Math.min(areaOf(tris[y[0]]), areaOf(tris[y[1]])));
            const rs = (yield* ask(pairs.map(([a, b]) => ({ op: 'refit', tris: tris[a].concat(tris[b]) })))) as { fit: Fit; ok: boolean }[];
            const used = new Set<number>();
            let joined = 0;
            pairs.forEach(([a, b], i) => {
                if (!rs[i].ok || used.has(a) || used.has(b)) return;
                used.add(a); used.add(b);
                for (const t of tris[b]) of[t] = a;
                tris[a] = tris[a].concat(tris[b]); tris[b] = []; alive[b] = false; fit[a] = rs[i].fit; fit[b] = null;
                for (const c of near[b]) { if (c === a) continue; near[c].delete(b); near[c].add(a); near[a].add(c); }
                near[a].delete(b); near[b].clear();
                joined++;
            });
            if (!joined) break;
            stats.pruneJoined = (stats.pruneJoined ?? 0) + joined;
            yield* dissolve();
        }
        stats.pruneAfter = (stats.pruneAfter ?? 0) + tris.filter((t, c) => alive[c] && t.length).length;
    }

    if (opts.raw) {
        const ids = tris.map((_, c) => c).filter((c) => alive[c] && tris[c].length);
        return { of, count, fits: [], cand: ids.map((c) => tris[c]), candFit: ids.map((c) => fit[c]) } as unknown as Charts;
    }
    // Experiment 1: pool the charts of several merge orders and cover the mesh with the fewest of them.
    if (EXP.includes('pool')) {
        const K = Number((globalThis as any).process?.env?.POOL ?? 6);
        const ownIds = tris.map((_, c) => c).filter((c) => alive[c] && tris[c].length);
        const cand: number[][] = ownIds.map((c) => tris[c].slice());
        const candFit: (Fit | null)[] = ownIds.map((c) => fit[c]);
        const own = cand.length;
        for (let r = 1; r < K; r++) {
            const sub = (yield* developableChartsSteps(top, sharp, { ...opts, noise: r, raw: true, onMerge: undefined })) as unknown as { cand: number[][] };
            stats['run' + r] = (stats['run' + r] ?? 0) + sub.cand.length;
            cand.push(...sub.cand); candFit.push(...(sub as unknown as { candFit: (Fit | null)[] }).candFit);
        }
        const dump = (globalThis as any).process?.env?.DUMP;
        if (dump) (await_fs()).writeFileSync(dump, JSON.stringify({ nT, area: Array.from(top.area), cand }));
        // Greedy cover by uncovered area, then drop any chart the others cover.
        const covered = new Int32Array(nT);
        const areaC = cand.map(areaOf);
        const chosen: number[] = [];
        const gainOf = (i: number): number => { let g = 0; for (const t of cand[i]) if (!covered[t]) g += top.area[t]; return g; };
        // Lazy greedy: gains only shrink.
        const lazy = cand.map((_, i) => [areaC[i], i]).sort((x, y) => y[0] - x[0]);
        let left = nT;
        while (left > 0 && lazy.length) {
            const [, i] = lazy.shift()!;
            const g = gainOf(i);
            if (g <= 0) continue;
            if (lazy.length && g < lazy[0][0]) { let lo = 0, hi = lazy.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (lazy[mid][0] > g) lo = mid + 1; else hi = mid; } lazy.splice(lo, 0, [g, i]); continue; }
            chosen.push(i);
            for (const t of cand[i]) { if (!covered[t]) left--; covered[t]++; }
        }
        chosen.sort((x, y) => areaC[x] - areaC[y]);
        const keep = new Set(chosen);
        for (const i of chosen) if (cand[i].every((t) => covered[t] > 1)) { keep.delete(i); for (const t of cand[i]) covered[t]--; }
        let sel = [...keep].sort((x, y) => areaC[y] - areaC[x]);
        if (EXP.includes('milp')) {
            const out = (globalThis as any).__milp(JSON.stringify({ nT, area: Array.from(top.area), cand, best: sel }));
            sel = (JSON.parse(out) as number[]).sort((x, y) => areaC[y] - areaC[x]);
        }
        stats.poolOwn = (stats.poolOwn ?? 0) + own; stats.poolSel = (stats.poolSel ?? 0) + sel.length; stats.poolCand = (stats.poolCand ?? 0) + cand.length;
        // Each triangle goes to the largest chosen chart that holds it; then each chart's pieces become charts of their own.
        of.fill(-1);
        for (const i of sel.slice().reverse()) for (const t of cand[i]) of[t] = i; // largest last wins
        const parts: number[][] = [], partFit: (Fit | null)[] = [];
        const label = new Int32Array(nT).fill(-1);
        for (let t0 = 0; t0 < nT; t0++) {
            if (label[t0] >= 0) continue;
            const q = [t0]; label[t0] = parts.length;
            for (let qi = 0; qi < q.length; qi++) for (const u of neighborsOf(q[qi])) if (label[u] < 0 && of[u] === of[t0] && sharp.of[u] === sharp.of[t0]) { label[u] = parts.length; q.push(u); }
            parts.push(q); partFit.push(candFit[of[t0]]);
        }
        count = parts.length;
        tris.length = 0; tris.push(...parts);
        for (let t = 0; t < nT; t++) of[t] = label[t];
        alive.length = 0; alive.push(...parts.map(() => true));
        fit.length = 0;
        fit.push(...partFit);
        near.length = 0;
        for (let c = 0; c < count; c++) near.push(new Set());
        for (let t = 0; t < nT; t++) for (const u of neighborsOf(t)) { const a = of[t], b = of[u]; if (a !== b && sharp.of[t] === sharp.of[u]) { near[a].add(b); near[b].add(a); } }
        stats.poolPieces = (stats.poolPieces ?? 0) + count;
        yield* dissolve();
        stats.poolAfter = (stats.poolAfter ?? 0) + alive.filter(Boolean).length;
    }
    // 4. Smooth the borders: a triangle with two sides on another chart moves
    // there when it lies within the gap of that chart's surface, so the outline
    // a cutter follows does not saw back and forth along the mesh's triangles.
    const before = Int32Array.from(of);
    for (let pass = 0; pass < (opts.smoothPasses ?? 6); pass++) {
        let moved = 0;
        for (let t = 0; t < nT; t++) {
            const c = of[t];
            const ns = neighborsOf(t).filter((u) => sharp.of[u] === sharp.of[t]).map((u) => of[u]);
            for (const d of new Set(ns)) {
                if (d === c || ns.filter((x) => x === d).length < 2 || !fit[d] || tris[c].length <= 1 || !near3(d, t)) continue;
                of[t] = d; moved++;
                break;
            }
        }
        if (!moved) break;
        for (let c = 0; c < count; c++) tris[c] = [];
        for (let t = 0; t < nT; t++) tris[of[t]].push(t);
    }
    // A chart the smoothing left unable to lie flat goes back to how it was, with the triangles it traded.
    for (let round = 0; round < 4; round++) {
        const bad = new Set<number>();
        const touched = new Set<number>();
        for (let t = 0; t < nT; t++) if (of[t] !== before[t]) { touched.add(of[t]); touched.add(before[t]); }
        for (const c of touched) if (tris[c].length && fit[c] && !liesFlat(top, tris[c], fit[c]!.surface)) bad.add(c);
        if (!bad.size) break;
        for (let t = 0; t < nT; t++) if (of[t] !== before[t] && (bad.has(of[t]) || bad.has(before[t]))) of[t] = before[t];
        for (let c = 0; c < count; c++) tris[c] = [];
        for (let t = 0; t < nT; t++) tris[of[t]].push(t);
    }
    for (let c = 0; c < count; c++) if (alive[c] && !tris[c].length) alive[c] = false;

    // Renumber, and fit each chart on all its vertices.
    const map = new Int32Array(count).fill(-1);
    let n = 0;
    for (let c = 0; c < count; c++) if (alive[c] && tris[c].length) map[c] = n++;
    const out = new Int32Array(nT);
    for (let t = 0; t < nT; t++) out[t] = map[of[t]];
    const kept = tris.map((_, c) => c).filter((c) => map[c] >= 0);
    // The merge fits read a sample; each chart keeps whichever surface is closer over every vertex.
    const finals = yield* ask(kept.map((c): ChartJob => ({ op: 'final', tris: tris[c], prior: fit[c]?.surface })));
    const fits: Fit[] = [];
    kept.forEach((c, i) => { fits[map[c]] = finals[i] as Fit; });
    return { of: out, count: n, fits };
}
