/**
 * Writes the sheets out: a DXF (release 12 ASCII, POLYLINE and TEXT
 * entities, which every cutter's software reads) and an SVG per sheet.
 * Layers: CUT (the cut path), SCORE (flap bases), VALLEY and MOUNTAIN
 * (bend lines), TEXT (part numbers), SEAM (seam numbers along each glued
 * side, the same number on both parts), SHEET (the stock's outline).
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
function sheetAngle(l: SeamLabel, pl: Placed): number {
    let a = ((l.angle + pl.angle) * 180) / Math.PI;
    a = ((a % 360) + 360) % 360;
    if (a > 90 && a <= 270) a -= 180;
    return a > 180 ? a - 360 : a;
}

const LAYERS: [string, number][] = [['CUT', 7], ['SCORE', 5], ['VALLEY', 3], ['MOUNTAIN', 1], ['TEXT', 2], ['SEAM', 4], ['SHEET', 8]];
const f = (x: number): string => (Math.abs(x) < 1e-12 ? '0' : x.toFixed(6));

export function toDxf(parts: SheetPart[], sheets: Sheets, gapBetweenSheets: number): string {
    const out: string[] = [];
    const g = (code: number, value: string | number): void => { out.push(String(code).padStart(3), String(value)); };
    g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'TABLES'); g(0, 'TABLE'); g(2, 'LAYER'); g(70, LAYERS.length);
    for (const [name, color] of LAYERS) { g(0, 'LAYER'); g(2, name); g(70, 0); g(62, color); g(6, 'CONTINUOUS'); }
    g(0, 'ENDTAB'); g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'ENTITIES');
    const shift = (s: number): number => s * (sheets.width + gapBetweenSheets);
    const poly = (layer: string, pts: V2[], closed: boolean, dx: number): void => {
        g(0, 'POLYLINE'); g(8, layer); g(66, 1); g(10, 0); g(20, 0); g(70, closed ? 1 : 0);
        for (const p of pts) { g(0, 'VERTEX'); g(8, layer); g(10, f(p[0] + dx)); g(20, f(p[1])); }
        g(0, 'SEQEND'); g(8, layer);
    };
    for (let s = 0; s < sheets.count; s++) {
        const dx = shift(s);
        poly('SHEET', [[0, 0], [sheets.width, 0], [sheets.width, sheets.height], [0, sheets.height]], true, dx);
    }
    for (const pl of sheets.placed) {
        const part = parts[pl.part], dx = shift(pl.sheet);
        const t = (p: V2): V2 => toSheet(p, pl);
        poly('CUT', part.cut.map(t), true, dx);
        for (const h of part.holes ?? []) poly('CUT', h.map(t), true, dx);
        for (const [layer, lines] of [['SCORE', part.score], ['VALLEY', part.valley], ['MOUNTAIN', part.mountain]] as const) {
            for (const [a, b] of lines) poly(layer, [t(a), t(b)], false, dx);
        }
        const at = t(part.labelAt);
        g(0, 'TEXT'); g(8, 'TEXT'); g(10, f(at[0] + dx)); g(20, f(at[1])); g(40, f(part.labelHeight)); g(1, part.label);
        g(72, 1); g(73, 2); g(11, f(at[0] + dx)); g(21, f(at[1]));
        for (const l of part.seamLabels ?? []) {
            const q = t(l.at);
            g(0, 'TEXT'); g(8, 'SEAM'); g(10, f(q[0] + dx)); g(20, f(q[1])); g(40, f(l.height)); g(1, l.text);
            g(50, f(sheetAngle(l, pl))); g(72, 1); g(73, 2); g(11, f(q[0] + dx)); g(21, f(q[1]));
        }
    }
    g(0, 'ENDSEC'); g(0, 'EOF');
    return out.join('\r\n') + '\r\n';
}

/** One sheet as SVG, in the model's units (y up, flipped for SVG), lines colored by layer through CSS variables with plain fallbacks. */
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
