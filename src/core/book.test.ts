import { describe, expect, it } from 'vitest';
import { paperPDF, paperPagesPDF, type PaperModel } from '@commonplace-technologies/kernel';
import { assemblyBook, buildOrder, partTriangles } from './book';
import { partBodies } from './bookViews';
import { DEFAULTS, run } from './pipeline';
import { twistedBox } from './samples';

describe('assembly book', () => {
    const r = run(twistedBox(120, 200), { ...DEFAULTS, method: 'fitted' });

    it('adds every part once and glues every seam once, after both its parts are down', () => {
        const steps = buildOrder(r);
        expect(steps.map((s) => s.part).sort((a, b) => a - b)).toEqual(r.drawn.map((_, i) => i));
        const glued = steps.flatMap((s) => [...s.joins.map((j) => j.label), ...s.closes]).sort((a, b) => a - b);
        expect(glued).toEqual(r.joins.map((j) => j.label));
        const at = new Map(steps.map((s, i) => [s.part, i]));
        steps.forEach((s, i) => { for (const j of s.joins) expect(at.get(j.to)!).toBeLessThan(i); });
        // Each step after the first joins what is built, on a connected model.
        for (const s of steps.slice(1)) expect(s.joins.length).toBeGreaterThan(0);
    });

    it('draws a cover, views, four steps a page and a map per sheet, and the kernel writes them as PDF', () => {
        const pages = assemblyBook(r, 'Twisted box', { resolution: 80 });
        expect(pages.length).toBe(2 + Math.ceil(r.drawn.length / 4) + r.sheets.count);
        for (const p of pages) for (const f of p.fills) for (const ring of f.rings) for (const [x, y] of ring) {
            expect(x).toBeGreaterThanOrEqual(-1e-9); expect(x).toBeLessThanOrEqual(p.width + 1e-9);
            expect(y).toBeGreaterThanOrEqual(-1e-9); expect(y).toBeLessThanOrEqual(p.height + 1e-9);
        }
        const pdf = paperPDF({ pages } as unknown as PaperModel, 'Twisted box');
        expect(pdf.startsWith('%PDF-1.4')).toBe(true);
        expect(pdf).toContain(`/Count ${pages.length}`);
        expect(pdf).toContain('(1. Start with part ');
    });

    it('draws the views by the kernel from each part\'s exact faces', async () => {
        const bodies = await partBodies(r, partTriangles(r));
        expect(bodies.length).toBe(r.drawn.length);
        expect(bodies.every((b) => b.exact && b.meshes.length > 0)).toBe(true);
        const pages = assemblyBook(r, 'Twisted box', { bodies });
        expect(pages[0].lines.some((l) => l.layer === 'visible' || l.layer === 'silhouette')).toBe(true);
        expect(pages[0].texts.filter((t) => t.kind === 'part').length).toBeGreaterThan(1);
        const pdf = paperPagesPDF(pages as unknown as Parameters<typeof paperPagesPDF>[0], 'Twisted box');
        expect(pdf).toContain(`/Count ${pages.length}`);
    }, 60_000);
});
