/**
 * A pool of workers for the chart fits a run asks for (`chartFit.ts`): each
 * batch is split among the workers and this thread, balanced by triangle
 * count, and the answers come back in order. The answers are the same as
 * worked in this thread (`charts.ts` `drive`), so a run's parts are the same
 * with or without a pool. Kernel calls a worker makes go to this thread's
 * `kernelLog`, on this thread's clock.
 *
 * The workers are made by the host (`makeWorker`): a Web Worker on the page
 * (`chartWorker.ts`), a worker thread in Node. Each runs {@link serveChartFits}.
 */
import { chartFitter, type ChartAnswer, type ChartBatch, type ChartFitter, type ChartJob, type ChartSetup } from './chartFit';
import { kernelLog } from './kernelLog';
import type { KernelCall } from './progress';

/** A message to a worker: the setup (once per charts run), then jobs. */
export type ChartRequest = { setup: ChartSetup } | { seq: number; setupId: number; jobs: WireJob[]; log: boolean };
/** A job as sent: its triangles packed (a typed array copies far faster than a list of numbers). */
type WireJob = Omit<ChartJob, 'tris'> & { tris: Int32Array };
/** A worker's answer to a request with jobs: the answers, and its kernel calls (`at` on the shared clock, ms since the epoch). */
export interface ChartReply { seq: number; answers: ChartAnswer[]; calls: KernelCall[] }

/** What a pool needs of a worker: send it a message, and hear its answers. */
export interface ChartWorkerPort {
    post: (message: ChartRequest) => void;
    listen: (on: (reply: ChartReply) => void) => void;
    terminate: () => void;
}

/** A worker's side: answer each request (`post` sends a reply back). `origin` is the worker's `performance.timeOrigin`. */
export function serveChartFits(post: (reply: ChartReply) => void, origin: number): (message: ChartRequest) => void {
    let fitter: ChartFitter | undefined, id = -1;
    return (message) => {
        if ('setup' in message) { fitter = chartFitter(message.setup); id = message.setup.id; return; }
        if (!fitter || id !== message.setupId) throw new Error('chart worker: jobs before their setup');
        const calls: KernelCall[] = [];
        kernelLog.sink = message.log ? (c) => calls.push({ ...c, at: (c.at ?? 0) + origin }) : undefined;
        try {
            post({ seq: message.seq, answers: message.jobs.map((j) => fitter!.work({ ...j, tris: Array.from(j.tris) } as ChartJob)), calls });
        } finally {
            kernelLog.sink = undefined;
        }
    };
}

export class ChartPool {
    private workers: { port: ChartWorkerPort; setupId: number; waiting: Map<number, (r: ChartReply) => void> }[];
    private seq = 0;
    private local?: { id: number; fitter: ChartFitter };

    constructor(makeWorker: () => ChartWorkerPort, size: number) {
        this.workers = Array.from({ length: size }, () => {
            const w = { port: makeWorker(), setupId: -1, waiting: new Map<number, (r: ChartReply) => void>() };
            w.port.listen((r) => { const done = w.waiting.get(r.seq); w.waiting.delete(r.seq); done?.(r); });
            return w;
        });
    }

    get size(): number { return this.workers.length; }

    /** The batch's answers. A batch of one job is worked here; a larger one is shared with the workers. */
    async work(batch: ChartBatch): Promise<ChartAnswer[]> {
        const { setup, jobs } = batch;
        if (jobs.length <= 1 || !this.workers.length) return batch.run();
        // Largest first, each to the least loaded of the workers and this thread (the last slot).
        const slots = this.workers.length + 1, load = new Array<number>(slots).fill(0), share: number[][] = Array.from({ length: slots }, () => []);
        const order = jobs.map((_, i) => i).sort((a, b) => jobs[b].tris.length - jobs[a].tris.length);
        for (const i of order) {
            let s = 0;
            for (let k = 1; k < slots; k++) if (load[k] < load[s]) s = k;
            share[s].push(i); load[s] += jobs[i].tris.length + 50;
        }
        const answers = new Array<ChartAnswer>(jobs.length);
        const log = !!kernelLog.sink;
        const pending = this.workers.map((w, k) => {
            if (!share[k].length) return undefined;
            if (w.setupId !== setup.id) { w.port.post({ setup }); w.setupId = setup.id; }
            const seq = this.seq++;
            const reply = new Promise<ChartReply>((resolve) => w.waiting.set(seq, resolve));
            w.port.post({ seq, setupId: setup.id, jobs: share[k].map((i) => ({ ...jobs[i], tris: Int32Array.from(jobs[i].tris) })), log });
            return reply.then((r) => {
                r.answers.forEach((a, j) => { answers[share[k][j]] = a; });
                for (const c of r.calls) kernelLog.sink?.({ ...c, at: (c.at ?? 0) - performance.timeOrigin });
            });
        });
        const mine = share[slots - 1];
        if (mine.length) {
            if (this.local?.id !== setup.id) this.local = { id: setup.id, fitter: chartFitter(setup) };
            for (const i of mine) answers[i] = this.local.fitter.work(jobs[i]);
        }
        await Promise.all(pending);
        return answers;
    }

    /** Work a run that asks for batches of chart fits (`charts.ts` `drive`, with the pool). */
    async drive<T>(steps: Generator<ChartBatch, T, ChartAnswer[]>): Promise<T> {
        let r = steps.next();
        while (!r.done) r = steps.next(await this.work(r.value));
        return r.value;
    }

    terminate(): void { for (const w of this.workers) w.port.terminate(); this.workers = []; }
}
