/** Draws the assembly book off the page's thread and writes it as PDF through the kernel's paper-model writer. */
import { paperPDF, type PaperModel } from '@commonplace-technologies/kernel';
import { assemblyBook } from './core/book';
import { MATERIALS } from './core/materials';
import type { Result } from './core/pipeline';

self.onmessage = (e: MessageEvent<{ result: Result; title: string; material?: string }>) => {
    try {
        const pages = assemblyBook(e.data.result, e.data.title, { material: MATERIALS.find((m) => m.id === e.data.material) });
        // paperPDF reads only a model's pages; ours are drawn in the same shape.
        const pdf = paperPDF({ pages } as unknown as PaperModel, `${e.data.title} · assembly book`);
        (self as unknown as Worker).postMessage({ pdf: Uint8Array.from(pdf, (c) => c.charCodeAt(0)), pages: pages.length });
    } catch (err) {
        (self as unknown as Worker).postMessage({ error: (err as Error).message });
    }
};
