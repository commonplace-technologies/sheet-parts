/**
 * The assembly book: pages a builder follows after cutting. A cover with
 * the totals and the model drawn with its part numbers, four views of the
 * model, one step per part in gluing order (what is built so far in gray,
 * the new part in its color, and which seam numbers join it to what), and
 * a map of each cut sheet. Pages are drawn here as lines, text and fills
 * in millimeters, in the shape of the Commonplace kernel's paper-model
 * pages, so the kernel's PDF writer (`paperPDF`) writes them.
 *
 * The views are drawn by a small depth buffer: each part's triangles are
 * rasterized, and each pixel row is written as runs of one color, which
 * keeps hidden surfaces hidden without sorting and keeps the file small.
 */
import type { Result } from './pipeline';
import type { V2 } from './vec';
import { toSheet } from './layout';

export interface BookLine { layer: 'cut' | 'score' | 'valley' | 'mountain' | 'guide'; points: V2[] }
export interface BookText { kind: 'part' | 'edge-id' | 'page'; text: string; at: V2; size: number; angle: number }
export interface BookFill { faceId: string; rings: V2[][]; color: string }
export interface BookPage { index: number; width: number; height: number; lines: BookLine[]; texts: BookText[]; fills: BookFill[]; regions: never[] }

export interface BookOptions {
    /** Page size, mm; US Letter by default. */
    page?: V2;
    margin?: number;
    /** Part colors, hex, indexed like `Result.regionColor`'s values. */
    colors?: string[];
    /** Pixels across a view's longer side. */
    resolution?: number;
}

/** One step of the build: the part to add, the seams that join it to what is built, and those that close it on itself. */
export interface BuildStep {
    part: number;
    joins: { label: number; to: number }[];
    closes: number[];
}

/** The house categorical colors (light theme), 45% over white, as on screen. */
export const PART_COLORS = ['#1d69a8', '#945e00', '#4c0000', '#4e0373', '#652717', '#863b09', '#92834e', '#1b90a5'].map((c) => mix(c, '#ffffff', 0.45));
const GRAY = '#d9d9d9', INSIDE = '#8c8c8c', INK = '#262626';

function mix(a: string, b: string, t: number): string {
    const p = (s: string, i: number): number => parseInt(s.slice(1 + 2 * i, 3 + 2 * i), 16);
    return '#' + [0, 1, 2].map((i) => Math.round(p(a, i) * t + p(b, i) * (1 - t)).toString(16).padStart(2, '0')).join('');
}

/**
 * Gluing order: start from the largest part, then add the part sharing the
 * most glued length with what is built; a part with no seam to what is
 * built starts again from the largest left.
 */
export function buildOrder(r: Pick<Result, 'drawn' | 'joins'>): BuildStep[] {
    const n = r.drawn.length, built = new Uint8Array(n), steps: BuildStep[] = [];
    const area = r.drawn.map((d) => { let a = 0; for (let i = 0; i < d.cut.length; i++) { const p = d.cut[i], q = d.cut[(i + 1) % d.cut.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; });
    const shared = new Float64Array(n);
    for (let k = 0; k < n; k++) {
        let next = -1;
        for (let i = 0; i < n; i++) if (!built[i] && shared[i] > 0 && (next < 0 || shared[i] > shared[next])) next = i;
        if (next < 0) for (let i = 0; i < n; i++) if (!built[i] && (next < 0 || area[i] > area[next])) next = i;
        built[next] = 1;
        const step: BuildStep = { part: next, joins: [], closes: [] };
        for (const j of r.joins) {
            const [a, b] = j.parts;
            if (a === next && b === next) step.closes.push(j.label);
            else if (a === next || b === next) {
                const other = a === next ? b : a;
                if (built[other]) step.joins.push({ label: j.label, to: other });
                else shared[other] += j.length;
            }
        }
        steps.push(step);
    }
    return steps;
}

type V3 = [number, number, number];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** A direction to look from: azimuth round z and elevation above the xy plane, degrees. */
export function viewFrom(azimuth: number, elevation: number): V3 {
    const a = (azimuth * Math.PI) / 180, e = (elevation * Math.PI) / 180;
    // The direction the camera looks: from the eye toward the model.
    return [-Math.cos(e) * Math.cos(a), -Math.cos(e) * Math.sin(a), -Math.sin(e)];
}

interface Scene { tris: Float64Array; partOf: Int32Array; color: string[] }

/** Every drawn part's triangles on the model, 9 numbers each. */
function scene(r: Result, colors: string[]): Scene {
    const m = r.top.mesh, list: number[] = [], partOf: number[] = [];
    r.drawnPart.forEach((pi, k) => {
        for (const t of r.parts[pi].outline.tris) {
            for (let c = 0; c < 3; c++) { const v = m.tri[3 * t + c]; list.push(m.pos[3 * v], m.pos[3 * v + 1], m.pos[3 * v + 2]); }
            partOf.push(k);
        }
    });
    return { tris: Float64Array.from(list), partOf: Int32Array.from(partOf), color: r.drawnPart.map((pi) => colors[r.regionColor[r.parts[pi].region] % colors.length]) };
}

/** Per drawn part: drawn in its color, in gray (built), or left out. */
type Show = 'color' | 'gray' | 'hidden';

interface Raster { w: number; h: number; id: Int32Array; shade: Uint8Array; back: Uint8Array; px: number; x0: number; y0: number }

/** The scene seen along `dir`, fitted to `bounds` (the projected box of the whole model) at `res` pixels across. */
function raster(s: Scene, show: Show[], dir: V3, res: number): Raster {
    const up: V3 = Math.abs(dir[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1];
    const u = unit(cross(dir, up)), v = cross(u, dir);
    const T = s.tris, nT = s.partOf.length;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < T.length; i += 3) {
        const p: V3 = [T[i], T[i + 1], T[i + 2]], x = dot(p, u), y = dot(p, v);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const px = Math.max(x1 - x0, y1 - y0) / res || 1, w = Math.ceil((x1 - x0) / px) + 1, h = Math.ceil((y1 - y0) / px) + 1;
    const z = new Float64Array(w * h).fill(Infinity), id = new Int32Array(w * h).fill(-1), shade = new Uint8Array(w * h), back = new Uint8Array(w * h);
    const light = unit([-dir[0] - 0.3 * u[0] + 0.5 * v[0], -dir[1] - 0.3 * u[1] + 0.5 * v[1], -dir[2] - 0.3 * u[2] + 0.5 * v[2]]);
    for (let t = 0; t < nT; t++) {
        if (show[s.partOf[t]] === 'hidden') continue;
        const o = 9 * t, P: V3[] = [[T[o], T[o + 1], T[o + 2]], [T[o + 3], T[o + 4], T[o + 5]], [T[o + 6], T[o + 7], T[o + 8]]];
        const n = unit(cross([P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]]));
        const facing = dot(n, dir) < 0;
        const lum = Math.abs(dot(n, light)), level = lum > 0.8 ? 3 : lum > 0.55 ? 2 : lum > 0.3 ? 1 : 0;
        const X = P.map((p) => (dot(p, u) - x0) / px), Y = P.map((p) => (dot(p, v) - y0) / px), Z = P.map((p) => dot(p, dir));
        const area = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]);
        if (Math.abs(area) < 1e-12) continue;
        const ia = Math.max(0, Math.floor(Math.min(...X))), ib = Math.min(w - 1, Math.ceil(Math.max(...X)));
        const ja = Math.max(0, Math.floor(Math.min(...Y))), jb = Math.min(h - 1, Math.ceil(Math.max(...Y)));
        for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
            const cx = i + 0.5, cy = j + 0.5;
            const b0 = ((X[1] - cx) * (Y[2] - cy) - (X[2] - cx) * (Y[1] - cy)) / area;
            const b1 = ((X[2] - cx) * (Y[0] - cy) - (X[0] - cx) * (Y[2] - cy)) / area;
            const b2 = 1 - b0 - b1;
            if (b0 < -1e-9 || b1 < -1e-9 || b2 < -1e-9) continue;
            const d = b0 * Z[0] + b1 * Z[1] + b2 * Z[2], k = j * w + i;
            if (d >= z[k]) continue;
            z[k] = d; id[k] = s.partOf[t]; shade[k] = level; back[k] = facing ? 0 : 1;
        }
    }
    return { w, h, id, shade, back, px, x0, y0 };
}

/** Part `k`'s area-weighted normal. */
function facing(s: Scene, k: number): V3 {
    const T = s.tris, n: V3 = [0, 0, 0];
    for (let t = 0; t < s.partOf.length; t++) {
        if (s.partOf[t] !== k) continue;
        const o = 9 * t, c = cross([T[o + 3] - T[o], T[o + 4] - T[o + 1], T[o + 5] - T[o + 2]], [T[o + 6] - T[o], T[o + 7] - T[o + 1], T[o + 8] - T[o + 2]]);
        n[0] += c[0]; n[1] += c[1]; n[2] += c[2];
    }
    return n;
}

/** A raster as fills (runs of one color per row) and part numbers, fitted into the box at (x, y), size (bw, bh) on the page. */
function drawRaster(ra: Raster, s: Scene, show: Show[], box: [number, number, number, number], page: BookPage, numbers: boolean, labelSize: number): void {
    const [bx, by, bw, bh] = box, cell = Math.min(bw / ra.w, bh / ra.h);
    const ox = bx + (bw - cell * ra.w) / 2, oy = by + (bh - cell * ra.h) / 2;
    const colorAt = (k: number): string | null => {
        const p = ra.id[k];
        if (p < 0) return null;
        // A border between parts, and the outline, is inked.
        const i = k % ra.w, j = (k - i) / ra.w;
        for (const [di, dj] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
            const ii = i + di, jj = j + dj;
            const q = ii < 0 || jj < 0 || ii >= ra.w || jj >= ra.h ? -1 : ra.id[jj * ra.w + ii];
            // One pixel wide: a seam between parts is inked on its right and upper side only.
            if (q !== p && (q < 0 || di > 0 || dj > 0)) return INK;
        }
        if (ra.back[k]) return INSIDE;
        const base = show[p] === 'color' ? s.color[p] : GRAY;
        return mix(base, '#000000', [0.72, 0.8, 0.9, 1][ra.shade[k]]);
    };
    const byColor = new Map<string, V2[][]>();
    for (let j = 0; j < ra.h; j++) {
        let i = 0;
        while (i < ra.w) {
            const c = colorAt(j * ra.w + i);
            let e = i + 1;
            while (e < ra.w && colorAt(j * ra.w + e) === c) e++;
            if (c) {
                const x = ox + i * cell, y = oy + j * cell, x2 = ox + e * cell, y2 = y + cell * 1.02;
                const l = byColor.get(c) ?? [];
                l.push([[x, y], [x2, y], [x2, y2], [x, y2]]);
                byColor.set(c, l);
            }
            i = e;
        }
    }
    for (const [color, rings] of byColor) page.fills.push({ faceId: 'view', rings, color });
    if (!numbers) return;
    // Each shown part's number at its visible pixel nearest the middle of what shows.
    const sum = new Map<number, [number, number, number]>();
    for (let k = 0; k < ra.id.length; k++) {
        const p = ra.id[k];
        if (p < 0 || ra.back[k] || show[p] !== 'color') continue;
        const e = sum.get(p) ?? [0, 0, 0];
        e[0] += k % ra.w; e[1] += Math.floor(k / ra.w); e[2]++;
        sum.set(p, e);
    }
    for (const [p, [sx, sy, c]] of sum) {
        if (c < 12) continue;
        const mx = sx / c, my = sy / c;
        let best = -1, bd = Infinity;
        for (let k = 0; k < ra.id.length; k++) {
            if (ra.id[k] !== p || ra.back[k]) continue;
            const d = (k % ra.w - mx) ** 2 + (Math.floor(k / ra.w) - my) ** 2;
            if (d < bd) { bd = d; best = k; }
        }
        page.texts.push({ kind: 'part', text: String(p + 1), at: [ox + ((best % ra.w) + 0.5) * cell, oy + (Math.floor(best / ra.w) + 0.5) * cell], size: labelSize, angle: 0 });
    }
}

/** Splits a list of phrases into lines of at most `chars` characters. */
function wrap(words: string[], chars: number, sep = ' · '): string[] {
    const out: string[] = [];
    let line = '';
    for (const w of words) {
        if (line && line.length + sep.length + w.length > chars) { out.push(line); line = w; } else line = line ? line + sep + w : w;
    }
    if (line) out.push(line);
    return out;
}

const VIEWS: [number, number][] = [[-60, 30], [30, 30], [120, 30], [210, 30], [-60, -25], [120, -25]];

/** The assembly book's pages for a result. `title` names the model. */
export function assemblyBook(r: Result, title: string, opts: BookOptions = {}): BookPage[] {
    const [W, H] = opts.page ?? [215.9, 279.4], M = opts.margin ?? 15, res = opts.resolution ?? 220;
    const s = scene(r, opts.colors ?? PART_COLORS), n = r.drawn.length;
    const pages: BookPage[] = [];
    const page = (): BookPage => { const p: BookPage = { index: pages.length, width: W, height: H, lines: [], texts: [], fills: [], regions: [] }; pages.push(p); return p; };
    const text = (p: BookPage, t: string, x: number, y: number, size: number, kind: BookText['kind'] = 'edge-id'): void => { p.texts.push({ kind, text: t, at: [x, y], size, angle: 0 }); };
    const all: Show[] = Array(n).fill('color');
    const steps = buildOrder(r);
    const glued = r.joins.reduce((a, j) => a + j.length, 0);

    // Cover.
    const cover = page();
    text(cover, title, W / 2, H - M - 6, 9, 'part');
    text(cover, 'Assembly book', W / 2, H - M - 15, 5);
    const big = raster(s, all, unit(viewFrom(-60, 30)), res);
    drawRaster(big, s, all, [M, 70, W - 2 * M, H - 2 * M - 95], cover, true, 3.6);
    const sheets = r.sheets;
    [
        `${n} parts on ${sheets.count} sheet${sheets.count === 1 ? '' : 's'} of ${Math.round(sheets.width)} x ${Math.round(sheets.height)} mm`,
        `${r.joins.length} seams to glue, ${(glued / 1000).toFixed(2)} m in all · ${steps.length} steps`,
        'Every glued edge carries a seam number; the edge it meets carries the same one.',
        'Lines: cut solid · flap base and score dotted · valley fold dashed · mountain fold dash-dot',
    ].forEach((l, i) => text(cover, l, W / 2, 56 - 7 * i, 3.6));
    const legendY = 22, legend: [BookLine['layer'], string][] = [['cut', 'Cut'], ['score', 'Score'], ['valley', 'Valley'], ['mountain', 'Mountain']];
    legend.forEach(([layer, name], i) => {
        const x = M + 10 + i * ((W - 2 * M) / 4);
        cover.lines.push({ layer, points: [[x, legendY], [x + 18, legendY]] });
        text(cover, name, x + 9, legendY - 4, 3);
    });

    // Views.
    const views = page();
    text(views, `${title} · views`, W / 2, H - M - 4, 5, 'part');
    const vw = (W - 2 * M) / 2, vh = (H - 2 * M - 14) / 3;
    VIEWS.forEach(([az, el], i) => {
        const ra = raster(s, all, unit(viewFrom(az, el)), Math.round(res * 0.6));
        drawRaster(ra, s, all, [M + (i % 2) * vw, M + (2 - Math.floor(i / 2)) * vh, vw, vh], views, true, 2.8);
    });

    // Steps, four to a page.
    const built: Show[] = Array(n).fill('hidden');
    const cw = (W - 2 * M) / 2, ch = (H - 2 * M - 10) / 2;
    let sp: BookPage | null = null;
    steps.forEach((st, i) => {
        if (i % 4 === 0) { sp = page(); text(sp, `${title} · steps ${i + 1} to ${Math.min(steps.length, i + 4)} of ${steps.length}`, W / 2, H - M - 4, 4.5, 'part'); }
        const p = sp!, cx = M + (i % 2) * cw, cy = M + (1 - Math.floor((i % 4) / 2)) * ch;
        for (const k of built.keys()) if (built[k] === 'color') built[k] = 'gray';
        built[st.part] = 'color';
        // Look from where the new part faces most (its area-weighted normal), among the standard views.
        let dir = unit(viewFrom(-60, 30)), most = -Infinity;
        const nrm = facing(s, st.part);
        for (const [az, el] of VIEWS) { const d = unit(viewFrom(az, el)), c = -dot(d, nrm); if (c > most) { most = c; dir = d; } }
        drawRaster(raster(s, built, dir, Math.round(res * 0.7)), s, built, [cx + 2, cy + 22, cw - 4, ch - 26], p, false, 3);
        // The new part's number where it shows.
        const ra = raster(s, built, dir, 48);
        let sx = 0, sy = 0, c = 0;
        for (let k = 0; k < ra.id.length; k++) if (ra.id[k] === st.part && !ra.back[k]) { sx += k % ra.w; sy += Math.floor(k / ra.w); c++; }
        if (c) {
            const cell = Math.min((cw - 4) / ra.w, (ch - 26) / ra.h), ox = cx + 2 + (cw - 4 - cell * ra.w) / 2, oy = cy + 22 + (ch - 26 - cell * ra.h) / 2;
            text(p, String(st.part + 1), ox + (sx / c + 0.5) * cell, oy + (sy / c + 0.5) * cell, 4, 'part');
        }
        text(p, `${i + 1}. ${i === 0 ? 'Start with' : 'Add'} part ${st.part + 1}`, cx + cw / 2, cy + 17, 3.8, 'part');
        const said = [
            ...st.joins.map((j) => `seam ${j.label} to part ${j.to + 1}`),
            ...st.closes.map((l) => `close seam ${l}`),
        ];
        const lines = wrap(said.length ? said : ['nothing to glue yet'], 48);
        lines.slice(0, 3).forEach((l, k) => text(p, (k === 0 && st.joins.length ? 'Glue ' : '') + l + (k === 2 && lines.length > 3 ? ' ...' : ''), cx + cw / 2, cy + 11 - 4.2 * k, 3));
    });

    // Sheet maps.
    for (let sh = 0; sh < sheets.count; sh++) {
        const p = page();
        const k = Math.min((W - 2 * M) / sheets.width, (H - 2 * M - 16) / sheets.height);
        const ox = (W - k * sheets.width) / 2, oy = H - M - 12 - k * sheets.height;
        const at = (q: V2): V2 => [ox + q[0] * k, oy + q[1] * k];
        text(p, `${title} · sheet ${sh + 1} of ${sheets.count} · ${Math.round(sheets.width)} x ${Math.round(sheets.height)} mm, drawn at 1:${(1 / k).toFixed(1)}`, W / 2, H - M - 4, 4, 'part');
        p.lines.push({ layer: 'guide', points: [at([0, 0]), at([sheets.width, 0]), at([sheets.width, sheets.height]), at([0, sheets.height]), at([0, 0])] });
        for (const pl of sheets.placed.filter((q) => q.sheet === sh)) {
            const d = r.drawn[pl.part];
            const ring = d.cut.map((q) => at(toSheet(q, pl)));
            p.fills.push({ faceId: `part ${pl.part + 1}`, rings: [ring], color: s.color[pl.part] });
            p.lines.push({ layer: 'cut', points: [...ring, ring[0]] });
            text(p, String(pl.part + 1), ...at(toSheet(d.labelAt, pl)), Math.max(2.5, Math.min(6, d.labelHeight * k * 1.4)), 'part');
        }
    }
    for (const p of pages) text(p, `${p.index + 1} / ${pages.length}`, W / 2, M / 2, 2.6, 'page');
    return pages;
}
