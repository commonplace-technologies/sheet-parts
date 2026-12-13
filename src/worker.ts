/**
 * Runs the pipeline off the page's thread: posts back a Result, or an error
 * message. For fitted parts it then builds each part in the Commonplace
 * kernel (`core/kernelParts.ts`, loaded on first use) and posts what the
 * kernel made of them as a second message.
 */
import { run, type Params } from './core/pipeline';
import type { TriMesh } from './core/mesh';

const post = (m: unknown, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<{ id: number; mesh: TriMesh; params: Params }>) => {
    const { id, mesh, params } = e.data;
    let result;
    try {
        result = run(mesh, params);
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
        post({ id, kernel, kernelMs: performance.now() - t0 }, kernel.flatMap((k) => (k?.tris ? [k.tris.buffer] : [])));
    } catch (err) {
        post({ id, kernelError: (err as Error).message });
    }
};
