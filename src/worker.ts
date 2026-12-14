/**
 * Runs the pipeline off the page's thread: posts back a Result, or an error
 * message. Fitted parts are built in the Commonplace kernel as the pipeline
 * runs (`core/kernelParts.ts`, loaded on first use) and cut from the
 * kernel's flat; what the kernel made of them follows as a second message.
 */
import { run, type Params } from './core/pipeline';
import type { TriMesh } from './core/mesh';

const post = (m: unknown, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<{ id: number; mesh: TriMesh; params: Params }>) => {
    const { id, mesh, params } = e.data;
    let result, kernelMs = 0;
    try {
        // Fitted parts are cut from the kernel's flat: load it first, and build each part in it as the pipeline runs.
        let build;
        if (params.method === 'fitted') {
            const k = await import('./core/kernelParts');
            await k.kernelReady();
            build = k.kernelPart;
        }
        result = run(mesh, params, build);
        kernelMs = result.parts.reduce((t, q) => t + (q.kernel?.ms ?? 0), 0);
        post({ id, result });
    } catch (err) {
        post({ id, error: (err as Error).message });
        return;
    }
    if (params.method !== 'fitted') return;
    try {
        const t0 = performance.now();
        const { kernelParts } = await import('./core/kernelParts');
        const kernel = await kernelParts(result.parts, result.top);
        kernelMs += performance.now() - t0;
        post({ id, kernel, kernelMs }, kernel.flatMap((k) => (k?.tris ? [k.tris.buffer] : [])));
    } catch (err) {
        post({ id, kernelError: (err as Error).message });
    }
};
