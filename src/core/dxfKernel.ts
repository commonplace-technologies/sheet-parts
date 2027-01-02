/**
 * The sheets as one DXF, written by the Commonplace kernel (kernel-dxf):
 * each sheet a kernel page (`sheetPages`) drawn by `paperPageDxf`, the
 * sheets side by side `gapBetweenSheets` apart, written by `writeDxf`
 * (AutoCAD 2000, millimeters). The kernel puts every number on its `text`
 * layer; seam numbers are moved to a `seam` layer of their own (kernel#432
 * asks for a layer per text kind).
 */
import { paperPageDxf, writeDxf, type DxfDrawing, type DxfEntity } from '@commonplace-technologies/kernel-dxf';
import type { SheetPart } from './export';
import type { Sheets } from './layout';
import { sheetPages } from './sheetPages';

type P = readonly [number, number];
const moved = (e: DxfEntity, dx: number): DxfEntity => {
    const m = (p: P): P => [p[0] + dx, p[1]];
    switch (e.kind) {
        case 'line': return { ...e, from: m(e.from), to: m(e.to) };
        case 'circle': case 'arc': case 'ellipse': return { ...e, center: m(e.center) };
        case 'spline': return { ...e, controls: e.controls.map(m) };
        case 'polyline': return { ...e, points: e.points.map(m) };
        case 'text': return { ...e, at: m(e.at) };
    }
};

export function sheetsDrawing(parts: SheetPart[], sheets: Sheets, gapBetweenSheets: number): DxfDrawing {
    const layers = new Map<string, DxfDrawing['layers'][number]>(), entities: DxfEntity[] = [];
    sheetPages(parts, sheets).forEach((page, s) => {
        const d = paperPageDxf(page), dx = s * (sheets.width + gapBetweenSheets);
        for (const l of d.layers) layers.set(l.name, l);
        // paperPageDxf writes the page's texts last, in order.
        const first = d.entities.length - page.texts.length;
        d.entities.forEach((e, i) => {
            const seam = i >= first && page.texts[i - first].kind === 'edge-id';
            entities.push(moved(seam ? { ...e, layer: 'seam' } : e, dx));
        });
    });
    if (entities.some((e) => e.layer === 'seam')) layers.set('seam', { name: 'seam', color: 4 });
    return { units: 'mm', layers: [...layers.values()], entities };
}

export const toDxfKernel = (parts: SheetPart[], sheets: Sheets, gapBetweenSheets: number): string => {
    const r = writeDxf(sheetsDrawing(parts, sheets, gapBetweenSheets));
    if (!r.ok) throw new Error(`DXF not written: ${r.error.message}`);
    return r.text;
};
