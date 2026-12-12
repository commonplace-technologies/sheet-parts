import { describe, expect, it } from 'vitest';
import { paperPDF, type PaperModel } from '@commonplace-technologies/kernel';
import { assemblyBook, buildOrder } from './book';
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
});
