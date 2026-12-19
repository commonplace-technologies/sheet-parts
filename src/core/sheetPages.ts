/**
 * The cut sheets as Commonplace kernel pages (the page drawings its paper
 * model writes), so the kernel writes every sheet file: DXF by kernel-dxf
 * (`paperPageDxf`, `writeDxf`), SVG by `paperPageSVG`, PDF by
 * `paperPagesPDF`. Millimeters, y up. Layers: `cut` (outlines and holes),
 * `score` (flap bases), `valley` and `mountain` (bends), `guide` (the
 * sheet's edge); texts: part numbers (`part`) and seam numbers (`edge-id`,
 * the same number on both sides of a seam).
 */
import type { paperPageSVG } from '@commonplace-technologies/kernel';
import { sheetAngle, type SheetPart } from './export';
import { toSheet, type Sheets } from './layout';
import type { V2 } from './vec';

export type KernelPage = Parameters<typeof paperPageSVG>[0];
type Line = KernelPage['lines'][number];
type Text = KernelPage['texts'][number];

/** One kernel page per sheet. */
export function sheetPages(parts: SheetPart[], sheets: Sheets): KernelPage[] {
    const pages: KernelPage[] = [];
    for (let s = 0; s < sheets.count; s++) {
        const W = sheets.width, H = sheets.height;
        const lines: Line[] = [{ layer: 'guide', points: [[0, 0], [W, 0], [W, H], [0, H], [0, 0]] }];
        const texts: Text[] = [];
        for (const pl of sheets.placed.filter((p) => p.sheet === s)) {
            const part = parts[pl.part];
            const t = (p: V2): [number, number] => { const q = toSheet(p, pl); return [q[0], q[1]]; };
            for (const ring of [part.cut, ...(part.holes ?? [])]) { const pts = ring.map(t); lines.push({ layer: 'cut', points: [...pts, pts[0]] }); }
            for (const [layer, segs] of [['score', part.score], ['valley', part.valley], ['mountain', part.mountain]] as const) {
                for (const [a, b] of segs) lines.push({ layer, points: [t(a), t(b)] });
            }
            texts.push({ kind: 'part', text: part.label, at: t(part.labelAt), size: part.labelHeight, degrees: 0, angle: 0 });
            for (const l of part.seamLabels ?? []) texts.push({ kind: 'edge-id', text: l.text, at: t(l.at), size: l.height, degrees: sheetAngle(l, pl), angle: (sheetAngle(l, pl) * Math.PI) / 180 });
        }
        pages.push({ index: s, width: W, height: H, lines, texts, fills: [], regions: [] } as unknown as KernelPage);
    }
    return pages;
}
