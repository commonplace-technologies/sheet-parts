/**
 * The fits a chart merge asks for (`charts.ts`), as work that can run in
 * any thread: a fitter is made from the mesh and the gap alone, and each
 * job names its triangles. `charts.ts` hands out jobs in batches
 * (`ChartBatch`); a batch is worked in place (`run`) or by a pool of
 * workers (`chartPool.ts`), with the same answers either way.
 */
import { liesFlat } from './develop';
import { distanceTo, fitAbout, fitDevelopable, KERNEL_FIT, MINIMAX, misfacing, type Developable, type Fit, type Patch } from './developable';
import { triNormal, vtx, type MeshTopology } from './mesh';
import type { V3 } from './vec';

/** What a fitter is made from: the mesh, the gap and the fit switches. One per charts run, sent once to each worker. */
export interface ChartSetup {
    /** Unique per charts run, so a worker makes its fitter once. */
    id: number;
    top: MeshTopology;
    gap: number;
    maxSample: number;
    misfacing: number;
    kernelFit: boolean;
    minimax: boolean;
}

/**
 * A fit the charts ask for, on a set of triangles: `offer`, the quick fit's gap
 * (to rank a candidate pair); `merge`, whether the full fit is within the gap
 * and lies flat (to take a pair); `fit`, the full fit; `refit`, the full fit
 * and whether it is within the gap and lies flat; `final`, a finished chart's
 * fit on all its vertices, or `prior` (its fit on a sample) when that is closer.
 */
export type ChartJob = { op: 'offer' | 'merge' | 'fit' | 'refit'; tris: number[]; priors?: Developable[] } | { op: 'final'; tris: number[]; prior?: Developable };

/** A job's answer: a gap (`offer`), a yes or no (`merge`), a fit (`fit`, `final`), or both (`refit`). */
export type ChartAnswer = number | boolean | Fit | { fit: Fit; ok: boolean };

/** A batch of jobs, the setup they need, and how to work them in place. */
export interface ChartBatch {
    setup: ChartSetup;
    jobs: ChartJob[];
    /** The answers, worked in this thread. */
    run: () => ChartAnswer[];
}

export interface ChartFitter {
    /** The patch of triangles `ts` that a fit reads: at most `limit` vertices and triangles, evenly spread. */
    patchOf: (ts: number[], limit?: number, kernel?: boolean) => Patch;
    /** The fit of triangles `ts`, on a sample, with its gap measured at every vertex; `refine` false is the quick fit. */
    fitChart: (ts: number[], refine?: boolean) => Fit;
    /** A job's answer. */
    work: (job: ChartJob) => ChartAnswer;
}

export function chartFitter(s: ChartSetup): ChartFitter {
    const { top, gap, maxSample } = s, m = top.mesh;
    const meshOf = (ts: number[]): { points: V3[]; triangles: [number, number, number][] } => {
        const at = new Map<number, number>(), points: V3[] = [];
        const id = (v: number): number => { let i = at.get(v); if (i === undefined) { i = points.length; at.set(v, i); points.push(vtx(m, v)); } return i; };
        return { points, triangles: ts.map((t): [number, number, number] => [id(m.tri[3 * t]), id(m.tri[3 * t + 1]), id(m.tri[3 * t + 2])]) };
    };
    /** `kernel`: with the sampled triangles as a mesh patch, for the kernel's fitter. */
    const patchOf = (ts: number[], limit = maxSample, kernel = s.kernelFit): Patch => {
        const seen = new Set<number>();
        for (const t of ts) for (let k = 0; k < 3; k++) seen.add(m.tri[3 * t + k]);
        let vs = [...seen];
        if (vs.length > limit) { const step = vs.length / limit; vs = Array.from({ length: limit }, (_, i) => vs[Math.floor(i * step)]); }
        let sample = ts;
        if (ts.length > limit) { const step = ts.length / limit; sample = Array.from({ length: limit }, (_, i) => ts[Math.floor(i * step)]); }
        return {
            points: vs.map((v) => vtx(m, v)),
            normals: sample.map((t) => triNormal(top, t)),
            centroids: sample.map((t): V3 => {
                const a = vtx(m, m.tri[3 * t]), b = vtx(m, m.tri[3 * t + 1]), c = vtx(m, m.tri[3 * t + 2]);
                return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
            }),
            areas: sample.map((t) => top.area[t]),
            ...(kernel ? { mesh: meshOf(sample) } : {}),
        };
    };
    /**
     * Fit on a sample, but measure the gap at every vertex, so large charts are held to it too.
     * A quick fit (`refine` false) only ranks a candidate merge, so it takes the
     * closed-form fit, not the kernel's refined one: tens of thousands of
     * candidates by Levenberg–Marquardt took 5x the time (teapot 3.4 s to 18 s).
     * Every chart that is kept is fitted by the kernel. Once the kernel's
     * fitSurface has `objective: 'estimate'` (kernel issue 435), candidates take that.
     */
    const fitChart = (ts: number[], refine = true): Fit => {
        // The fit switches are module state: a worker's copy of the module takes the setup's.
        KERNEL_FIT.on = s.kernelFit; MINIMAX.on = s.minimax;
        const pt = patchOf(ts, maxSample, s.kernelFit && refine);
        const f = fitDevelopable(pt, gap, refine);
        if (f.gap > gap) return f;
        // A chart that folds back on itself is no chart, whatever its gap.
        if (misfacing(f.surface, pt) > s.misfacing) return { surface: f.surface, gap: Infinity };
        const seen = new Set<number>();
        for (const t of ts) for (let k = 0; k < 3; k++) seen.add(m.tri[3 * t + k]);
        if (seen.size <= maxSample) return f;
        let g = 0;
        for (const v of seen) { g = Math.max(g, distanceTo(f.surface, vtx(m, v))); if (g > gap) break; }
        return { surface: f.surface, gap: g };
    };
    /** A finished chart's fit: on all its vertices, unless its fit on a sample (`prior`) is closer over them all. */
    const final = (ts: number[], prior?: Developable): Fit => {
        KERNEL_FIT.on = s.kernelFit; MINIMAX.on = s.minimax;
        const all = patchOf(ts, Infinity), full = fitDevelopable(all, gap);
        if (prior && (full.gap > gap || misfacing(full.surface, all) > s.misfacing || !liesFlat(top, ts, full.surface))) {
            let g = 0;
            for (const p of all.points) g = Math.max(g, distanceTo(prior, p));
            if (g <= Math.max(full.gap, gap)) return { surface: prior, gap: g };
        }
        return full;
    };
    const work = (job: ChartJob): ChartAnswer => {
        if (job.op === 'offer') return fitChart(job.tris, false).gap;
        if (job.op === 'final') return final(job.tris, job.prior);
        let f = fitChart(job.tris);
        if (job.op === 'fit') return f;
        if (f.gap > gap && 'priors' in job && job.priors?.length) {
            const pt = patchOf(job.tris, Infinity, false);
            for (const pr of job.priors) {
                const g = fitAbout(pt, pr, gap);
                if (g.gap <= gap && misfacing(g.surface, pt) <= s.misfacing && liesFlat(top, job.tris, g.surface)) {
                    const st = ((globalThis as any).EXP_STATS ??= {}); st.priorWins = (st.priorWins ?? 0) + 1;
                    f = g; break;
                }
            }
        }
        // The union must also lie flat as one piece; if not, the pair stays apart.
        const ok = !(f.gap > gap) && liesFlat(top, job.tris, f.surface);
        return job.op === 'merge' ? ok : { fit: f, ok };
    };
    return { patchOf, fitChart, work };
}
