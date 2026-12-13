/** Draws the assembly book off the page's thread and writes it as PDF through the kernel's page writer. */
import { paperPagesPDF } from '@commonplace-technologies/kernel';
import { assemblyBook, partTriangles } from './core/book';
import { partBodies } from './core/bookViews';
import { MATERIALS } from './core/materials';
import type { Result } from './core/pipeline';

self.onmessage = async (e: MessageEvent<{ result: Result; title: string; material?: string }>) => {
    try {
        const r = e.data.result;
        // The views are drawn by the kernel, from each part's exact faces.
        const bodies = await partBodies(r, partTriangles(r));
        const pages = assemblyBook(r, e.data.title, { material: MATERIALS.find((m) => m.id === e.data.material), bodies });
        const pdf = paperPagesPDF(pages as unknown as Parameters<typeof paperPagesPDF>[0], `${e.data.title} · assembly book`);
        (self as unknown as Worker).postMessage({ pdf: Uint8Array.from(pdf, (c) => c.charCodeAt(0)), pages: pages.length, exact: bodies.filter((b) => b.exact).length, parts: bodies.length });
    } catch (err) {
        (self as unknown as Worker).postMessage({ error: (err as Error).message });
    }
};
