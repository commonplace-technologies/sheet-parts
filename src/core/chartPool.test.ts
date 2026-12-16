import { describe, expect, it } from 'vitest';
import { ChartPool, serveChartFits, type ChartReply, type ChartWorkerPort } from './chartPool';
import { drive } from './charts';
import { DEFAULTS, run, runSteps } from './pipeline';
import { egg, twistedBox } from './samples';

/** A worker in this thread: messages are copied as a real worker's would be, and answered a turn later. */
function fakeWorker(): ChartWorkerPort {
    let on: (r: ChartReply) => void = () => undefined;
    const serve = serveChartFits((r) => setTimeout(() => on(structuredClone(r)), 0), performance.timeOrigin);
    return { post: (m) => setTimeout(() => serve(structuredClone(m)), 0), listen: (f) => { on = f; }, terminate: () => undefined };
}

describe('chart pool', () => {
    for (const [name, make] of [['egg', () => egg(80)], ['twisted box', () => twistedBox(120, 200)]] as const) {
        it(`gives the same parts as fitting in this thread (${name})`, { timeout: 60_000 }, async () => {
            const params = { ...DEFAULTS, method: 'fitted' as const, fitGap: 2 };
            const one = run(make(), params);
            const pool = new ChartPool(fakeWorker, 3);
            const many = await pool.drive(runSteps(make(), params));
            expect(many.drawn.map((d) => d.cut)).toEqual(one.drawn.map((d) => d.cut));
            expect(drive(runSteps(make(), params)).drawn.length).toBe(one.drawn.length);
        });
    }
});
