/**
 * A part as cut (`SheetPart`), and the sheets drawn for the page's sheet
 * view (`sheetSvg`, colored through CSS variables). The files are written
 * by the Commonplace kernel: `sheetPages.ts` (SVG, PDF) and `dxfKernel.ts`.
 */
import type { SeamLabel } from './joins';
import type { Placed, Sheets } from './layout';
import { toSheet } from './layout';
import type { V2 } from './vec';

export interface SheetPart {
    cut: V2[];
    /** Inner cut loops (holes). */
    holes?: V2[][];
    score: [V2, V2][];
    valley: [V2, V2][];
    mountain: [V2, V2][];
    label: string;
    /** The part's color on screen, an index into the house categorical colors (`--sp-part-1`…); not exported. */
    color?: number;
    labelAt: V2;
    labelHeight: number;
    /** Seam numbers beside the sides to glue; the same number is on the matching side of the other part. */
    seamLabels?: SeamLabel[];
}

/** A seam label's direction on the sheet, degrees, turned so the text never reads upside down. */
export function sheetAngle(l: SeamLabel, pl: Placed): number {
    let a = ((l.angle + pl.angle) * 180) / Math.PI;
    a = ((a % 360) + 360) % 360;
    if (a > 90 && a <= 270) a -= 180;
    return a > 180 ? a - 360 : a;
}

const f = (x: number): string => (Math.abs(x) < 1e-12 ? '0' : x.toFixed(6));

/** One sheet as SVG for the page (y up, flipped for SVG), lines colored by layer through CSS variables with plain fallbacks. */
export function sheetSvg(parts: SheetPart[], sheets: Sheets, sheet: number, forExport: boolean): string {
    const W = sheets.width, H = sheets.height;
    const y = (v: number): number => H - v;
    const pen = Math.max(W, H) / 900;
    const style = forExport
        ? { cut: '#000', score: '#1f5fbf', valley: '#2f8f3f', mountain: '#c0392b', text: '#000', seam: '#555', sheet: '#999' }
        : { cut: 'var(--sp-cut)', score: 'var(--sp-score)', valley: 'var(--sp-valley)', mountain: 'var(--sp-mountain)', text: 'var(--sp-cut)', seam: 'var(--sp-score)', sheet: 'var(--sp-sheet)' };
    const parts2: string[] = [];
    parts2.push(`<rect x="0" y="0" width="${f(W)}" height="${f(H)}" fill="${forExport ? 'none' : 'var(--sp-paper)'}" stroke="${style.sheet}" stroke-width="${f(pen)}"/>`);
    for (const pl of sheets.placed.filter((p) => p.sheet === sheet)) {
        const part = parts[pl.part];
        const t = (p: V2): string => { const q = toSheet(p, pl); return `${f(q[0])},${f(y(q[1]))}`; };
        const fill = !forExport && part.color !== undefined ? `var(--sp-part-${part.color + 1})` : 'none';
        const ring = (l: V2[]): string => `M${l.map(t).join('L')}Z`;
        parts2.push(`<g id="part-${pl.part}"><path d="${[part.cut, ...(part.holes ?? [])].map(ring).join('')}" fill-rule="evenodd" fill="${fill}" stroke="${style.cut}" stroke-width="${f(pen)}"/>`);
        const line = (a: V2, b: V2, color: string, dash: string): string => `<line x1="${t(a).split(',')[0]}" y1="${t(a).split(',')[1]}" x2="${t(b).split(',')[0]}" y2="${t(b).split(',')[1]}" stroke="${color}" stroke-width="${f(pen * 0.8)}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
        for (const [a, b] of part.score) parts2.push(line(a, b, style.score, `${f(pen * 2)} ${f(pen * 2)}`));
        for (const [a, b] of part.valley) parts2.push(line(a, b, style.valley, `${f(pen * 6)} ${f(pen * 3)}`));
        // Yoshizawa–Randlett: a mountain fold is dash-dot-dot, a valley fold dashed.
        for (const [a, b] of part.mountain) parts2.push(line(a, b, style.mountain, `${f(pen * 6)} ${f(pen * 2)} ${f(pen)} ${f(pen * 2)} ${f(pen)} ${f(pen * 2)}`));
        const at = toSheet(part.labelAt, pl);
        parts2.push(`<text x="${f(at[0])}" y="${f(y(at[1]))}" font-size="${f(part.labelHeight)}" text-anchor="middle" dominant-baseline="middle" fill="${style.text}" font-family="Commonplace Gothic, sans-serif">${part.label}</text>`);
        for (const l of part.seamLabels ?? []) {
            const q = toSheet(l.at, pl);
            parts2.push(`<text x="${f(q[0])}" y="${f(y(q[1]))}" transform="rotate(${f(-sheetAngle(l, pl))} ${f(q[0])} ${f(y(q[1]))})" font-size="${f(l.height)}" text-anchor="middle" dominant-baseline="middle" fill="${style.seam}" font-family="Commonplace Gothic, sans-serif" font-style="italic" class="seam-label">${l.text}</text>`);
        }
        parts2.push('</g>');
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(-pen * 2)} ${f(-pen * 2)} ${f(W + pen * 4)} ${f(H + pen * 4)}" preserveAspectRatio="xMidYMid meet">${parts2.join('')}</svg>`;
}
