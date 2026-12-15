/**
 * Runs the pipeline off the page's thread: posts back a Result, or an error
 * message. Fitted parts are built in the Commonplace kernel as the pipeline
 * runs (`core/kernelParts.ts`, loaded on first use) and cut from the
 * kernel's flat; what the kernel made of them follows as a second message.
 *
 * As it runs it posts its progress (`core/progress.ts`): the stage, the
 * model tinted by its regions, each part as the kernel builds it, and every
 * call made into the kernel (`kernelBridge.ts` `kernelLog`).
 */
import { run, type Params } from './core/pipeline';
import type { TriMesh } from './core/mesh';
import type { KernelCall, Progress } from './core/progress';

const post = (m: unknown, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<{ id: number; mesh: TriMesh; params: Params }>) => {
    const { id, mesh, params } = e.data;
    // Kernel calls and plain stage steps go out at most every 50 ms; a new stage, a tint or a built part at once.
    // Times go out on the worker's clock, from the start of the run.
    const t0 = performance.now();
    let log: KernelCall[] = [], last = 0, lastStage = '';
    const flush = (progress?: Progress): void => {
        if (!progress && !log.length) return;
        post({ id, progress: progress && { ...progress, at: progress.at ?? performance.now() - t0 }, log: log.map((c) => ({ ...c, at: (c.at ?? t0) - t0 })) });
        log = []; last = performance.now();
    };
    // A stage's last step goes out before the next stage, so its final count is not lost to the throttle.
    let held: Progress | undefined;
    const onProgress = (p: Progress): void => {
        const at = performance.now() - t0;
        if (p.stage !== lastStage && held) flush(held);
        held = undefined;
        if (p.stage !== lastStage || p.tint || p.part || performance.now() - last > 50) flush({ ...p, at });
        else held = { ...p, at };
        lastStage = p.stage;
    };
    let result, kernelMs = 0;
    try {
        // Fitted parts are cut from the kernel's flat: load it first, and build each part in it as the pipeline runs.
        let build;
        if (params.method === 'fitted') {
            onProgress({ stage: 'Loading the kernel' });
            const k = await import('./core/kernelParts');
            const { kernelLog } = await import('./core/kernelBridge');
            kernelLog.sink = (c) => { log.push(c); if (performance.now() - last > 50) flush(); };
            await k.kernelReady();
            build = k.kernelPart;
        }
        result = run(mesh, params, build, onProgress);
        flush();
        kernelMs = result.parts.reduce((t, q) => t + (q.kernel?.ms ?? 0), 0);
        post({ id, result });
    } catch (err) {
        flush();
        post({ id, error: (err as Error).message });
        return;
    }
    if (params.method !== 'fitted') return;
    try {
        const t0 = performance.now();
        const { kernelParts } = await import('./core/kernelParts');
        const kernel = await kernelParts(result.parts, result.top);
        kernelMs += performance.now() - t0;
        flush();
        post({ id, kernel, kernelMs }, kernel.flatMap((k) => (k?.tris ? [k.tris.buffer] : [])));
    } catch (err) {
        flush();
        post({ id, kernelError: (err as Error).message });
    }
};
