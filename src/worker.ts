/** Runs the pipeline off the page's thread: posts back a Result, or an error message. */
import { run, type Params } from './core/pipeline';
import type { TriMesh } from './core/mesh';

self.onmessage = (e: MessageEvent<{ id: number; mesh: TriMesh; params: Params }>) => {
    const { id, mesh, params } = e.data;
    try {
        (self as unknown as Worker).postMessage({ id, result: run(mesh, params) });
    } catch (err) {
        (self as unknown as Worker).postMessage({ id, error: (err as Error).message });
    }
};
