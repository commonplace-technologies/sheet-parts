/**
 * What a cut takes: sheets and their area, the parts' area and the share
 * of the stock they use, and the length of each kind of line (what a
 * cutter's time and a builder's glue go by). With a material, also the
 * parts that bend tighter than it can.
 */
import type { Result } from './pipeline';
import { safeBendRadius, type SheetMaterial } from './materials';
import type { V2 } from './vec';

export interface Totals {
    sheets: number;
    sheet: V2;
    /** Square meters. */
    stockArea: number;
    partArea: number;
    /** Part area over stock area. */
    use: number;
    /** Meters. */
    cut: number;
    score: number;
    fold: number;
    glue: number;
    /** Drawn parts that bend tighter than the material allows, with their radius, mm. */
    tooTight: { part: number; radius: number }[];
    /** The material's safe bend radius, mm, when there is one. */
    minRadius?: number;
}

const ringArea = (l: V2[]): number => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };
const ringLength = (l: V2[]): number => { let s = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; s += Math.hypot(q[0] - p[0], q[1] - p[1]); } return s; };
const segLength = (ls: [V2, V2][]): number => ls.reduce((s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);

export function totals(r: Pick<Result, 'sheetParts' | 'drawnPart' | 'parts' | 'sheets' | 'joins'>, material?: SheetMaterial): Totals {
    let partArea = 0, cut = 0, score = 0, fold = 0;
    for (const d of r.sheetParts) {
        partArea += ringArea(d.cut) - (d.holes ?? []).reduce((s, h) => s + ringArea(h), 0);
        cut += ringLength(d.cut) + (d.holes ?? []).reduce((s, h) => s + ringLength(h), 0);
        score += segLength(d.score);
        fold += segLength(d.valley) + segLength(d.mountain);
    }
    const { width, height, count } = r.sheets;
    const stockArea = count * width * height;
    const minRadius = material ? safeBendRadius(material) : undefined;
    const tooTight = minRadius === undefined ? [] : r.drawnPart.flatMap((pi, k) => {
        const radius = r.parts[pi].bendRadius ?? Infinity;
        return radius < minRadius ? [{ part: k, radius }] : [];
    });
    return {
        sheets: count, sheet: [width, height], stockArea: stockArea / 1e6, partArea: partArea / 1e6, use: stockArea > 0 ? partArea / stockArea : 0,
        cut: cut / 1000, score: score / 1000, fold: fold / 1000, glue: r.joins.reduce((s, j) => s + j.length, 0) / 1000, tooTight, minRadius,
    };
}
