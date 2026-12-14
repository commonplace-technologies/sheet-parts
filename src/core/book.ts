/**
 * The assembly book: pages a builder follows after cutting. A cover with
 * the totals and the model drawn with its part numbers, four views of the
 * model, one step per part in gluing order (what is built so far in gray,
 * the new part in its color, and which seam numbers join it to what), and
 * a map of each cut sheet. Pages are drawn here as lines, text and fills
 * in millimeters, in the shape of the Commonplace kernel's paper-model
 * pages, so the kernel's PDF writer (`paperPDF`) writes them.
 *
 * The views show the parts as they will build (the page's Parts view) in
 * vectors: each part's triangles merged into one shape per shade, painted
 * back to front, with its outline and folds drawn where nothing stands in
 * front. A small depth buffer decides both: which shape hides which, and
 * which stretches of a line show.
 */
import type { Result } from './pipeline';
import type { V2 } from './vec';
import { toSheet } from './layout';
import { partsDrawing } from '../draw';
import type { SheetMaterial } from './materials';
import { totals } from './totals';
import { kernelView, labelPlaces, type PartBodies } from './bookViews';

export interface BookLine { layer: 'cut' | 'score' | 'valley' | 'mountain' | 'guide' | 'visible' | 'silhouette' | 'hidden' | 'ghost'; points: V2[]; fill?: true }
export interface BookText { kind: 'part' | 'edge-id' | 'page'; text: string; at: V2; size: number; angle: number }
export interface BookFill { faceId: string; rings: V2[][]; color: string }
export interface BookPage {
    index: number; width: number; height: number; lines: BookLine[]; texts: BookText[]; fills: BookFill[]; regions: never[];
    /** Pens for the kernel's view layers (`visible`, `silhouette`, `ghost`), from its view style. */
    pens?: Record<string, { width: number; color: string; dash: readonly number[] }>;
    fillBleed?: number;
}

export interface BookOptions {
    /** Page size, mm; US Letter by default. */
    page?: V2;
    margin?: number;
    /** Part colors, hex, indexed like `Result.regionColor`'s values. */
    colors?: string[];
    /** Pixels across a view's longer side. */
    resolution?: number;
    /** Bends smaller than this are not drawn, degrees (as on the page). */
    minFoldDeg?: number;
    /** What the parts are cut from, for the cover's totals and bend check. */
    material?: SheetMaterial;
    /** Each drawn part as kernel meshes (`bookViews.partBodies`): the views are then drawn by the kernel's `viewDrawing`. */
    bodies?: PartBodies[];
}

/** One step of the build: the part to add, the seams that join it to what is built, and those that close it on itself. */
export interface BuildStep {
    part: number;
    joins: { label: number; to: number }[];
    closes: number[];
}

/** The house categorical colors (light theme), 45% over white, as on screen. */
export const PART_COLORS = ['#1d69a8', '#945e00', '#4c0000', '#4e0373', '#652717', '#863b09', '#92834e', '#1b90a5'].map((c) => mix(c, '#ffffff', 0.45));
const GRAY = '#d9d9d9', INSIDE = '#b5b5b5';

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

interface SceneLine { part: number; kind: 'cut' | 'valley' | 'mountain'; pts: V3[] }
interface Scene { tris: Float64Array; partOf: Int32Array; color: string[]; lines: SceneLine[]; /** Each drawn part's number, as on the sheets. */ label: string[] }

/**
 * The parts as they will build (the page's Parts view, `partsDrawing`):
 * fitted parts on their surfaces, triangulated parts as their patches, with
 * their outlines and folds. Triangles are 9 numbers each.
 */
function scene(r: Result, colors: string[], minFoldDeg: number): Scene {
    const d = partsDrawing(r, minFoldDeg), drawnOf = new Map(r.drawnPart.map((pi, k) => [pi, k]));
    const partOfId = (id: string): number => drawnOf.get(Number(/^\w+ (\d+)/.exec(id)?.[1] ?? 0) - 1) ?? -1;
    const list: number[] = [], partOf: number[] = [];
    d.faceIds.forEach((id, f) => {
        const k = partOfId(id);
        if (k < 0) return;
        for (let v = d.faceStarts[f]; v < d.faceStarts[f + 1]; v += 3) {
            for (let c = 0; c < 3; c++) list.push(d.positions[3 * (v + c)], d.positions[3 * (v + c) + 1], d.positions[3 * (v + c) + 2]);
            partOf.push(k);
        }
    });
    const lines: SceneLine[] = [];
    d.edgeIds.forEach((id, e) => {
        const k = partOfId(id);
        if (k < 0) return;
        const pts: V3[] = [];
        for (let v = d.edgeStarts[e]; v < d.edgeStarts[e + 1]; v++) pts.push([d.edgePoints[3 * v], d.edgePoints[3 * v + 1], d.edgePoints[3 * v + 2]]);
        lines.push({ part: k, kind: d.edgeKinds[e] === 2 ? 'valley' : d.edgeKinds[e] === 3 ? 'mountain' : 'cut', pts });
    });
    return { tris: Float64Array.from(list), partOf: Int32Array.from(partOf), color: r.drawnPart.map((pi) => colors[r.regionColor[r.parts[pi].region] % colors.length]), lines, label: r.drawn.map((d) => d.label) };
}

/** Each drawn part's triangles as the Parts view shows them, 9 numbers a triangle. */
export function partTriangles(r: Result, minFoldDeg = 1): Float64Array[] {
    const s = scene(r, PART_COLORS, minFoldDeg), lists: number[][] = r.drawn.map(() => []);
    s.partOf.forEach((k, t) => { for (let i = 0; i < 9; i++) lists[k].push(s.tris[9 * t + i]); });
    return lists.map((l) => Float64Array.from(l));
}

/** Per drawn part: drawn in its color, in gray (built), or left out. */
type Show = 'color' | 'gray' | 'hidden';

/**
 * A view's depth buffer: per pixel the part in front, whether its back
 * shows, and its depth. Triangles fall into groups (part and shade, or the
 * part's inside); `before` holds group pairs `a * G + b` where a pixel of
 * group a lies behind group b, the order the vector drawing paints them in.
 */
interface Raster {
    w: number; h: number; id: Int32Array; back: Uint8Array; z: Float64Array; px: number; x0: number; y0: number; u: V3; v: V3; dir: V3;
    group: Int32Array; depth: Float64Array; before: Set<number>;
}
/** Groups per part: four shades of the outside, then the inside. */
const GROUPS = 5;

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
    const z = new Float64Array(w * h).fill(Infinity), id = new Int32Array(w * h).fill(-1), back = new Uint8Array(w * h), gAt = new Int32Array(w * h).fill(-1);
    const group = new Int32Array(nT).fill(-1), depth = new Float64Array(nT), before = new Set<number>(), G = GROUPS * s.color.length;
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
        const g = GROUPS * s.partOf[t] + (facing ? level : 4);
        group[t] = g; depth[t] = (Z[0] + Z[1] + Z[2]) / 3;
        const ia = Math.max(0, Math.floor(Math.min(...X))), ib = Math.min(w - 1, Math.ceil(Math.max(...X)));
        const ja = Math.max(0, Math.floor(Math.min(...Y))), jb = Math.min(h - 1, Math.ceil(Math.max(...Y)));
        for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
            const cx = i + 0.5, cy = j + 0.5;
            const b0 = ((X[1] - cx) * (Y[2] - cy) - (X[2] - cx) * (Y[1] - cy)) / area;
            const b1 = ((X[2] - cx) * (Y[0] - cy) - (X[0] - cx) * (Y[2] - cy)) / area;
            const b2 = 1 - b0 - b1;
            if (b0 < -1e-9 || b1 < -1e-9 || b2 < -1e-9) continue;
            const d = b0 * Z[0] + b1 * Z[1] + b2 * Z[2], k = j * w + i;
            if (d >= z[k]) { if (gAt[k] !== g) before.add(g * G + gAt[k]); continue; }
            if (gAt[k] >= 0 && gAt[k] !== g) before.add(gAt[k] * G + g);
            z[k] = d; id[k] = s.partOf[t]; back[k] = facing ? 0 : 1; gAt[k] = g;
        }
    }
    return { w, h, id, back, z, px, x0, y0, u, v, dir, group, depth, before };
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

/**
 * The view's surfaces as vector shapes: each group's triangles merged into
 * rings (sides shared by two of its triangles cancel), painted back to
 * front in the order the depth buffer found (a group behind another, at
 * any pixel, goes first; a cycle is broken at the farthest group).
 */
function vectorFills(ra: Raster, s: Scene, show: Show[], proj: (q: V3) => V2, page: BookPage): void {
    const T = s.tris, tris = new Map<number, number[]>(), far = new Map<number, number>();
    ra.group.forEach((g, t) => {
        if (g < 0 || show[s.partOf[t]] === 'hidden') return;
        (tris.get(g) ?? tris.set(g, []).get(g)!).push(t);
        far.set(g, Math.max(far.get(g) ?? -Infinity, ra.depth[t]));
    });
    // Paint order.
    const G = GROUPS * s.color.length, after = new Map<number, number[]>(), need = new Map<number, number>();
    for (const g of tris.keys()) need.set(g, 0);
    for (const e of ra.before) {
        const a = Math.floor(e / G), b = e % G;
        if (!tris.has(a) || !tris.has(b)) continue;
        (after.get(a) ?? after.set(a, []).get(a)!).push(b);
        need.set(b, need.get(b)! + 1);
    }
    const order: number[] = [], done = new Set<number>();
    while (order.length < tris.size) {
        let next = -1;
        for (const [g, c] of need) if (!done.has(g) && c === 0 && (next < 0 || far.get(g)! > far.get(next)!)) next = g;
        if (next < 0) for (const g of need.keys()) if (!done.has(g) && (next < 0 || far.get(g)! > far.get(next)!)) next = g;
        done.add(next); order.push(next);
        for (const b of after.get(next) ?? []) need.set(b, need.get(b)! - 1);
    }
    const key = (p: V2): string => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`;
    for (const g of order) {
        const part = Math.floor(g / GROUPS), kind = g % GROUPS;
        const color = kind === 4 ? INSIDE : mix(show[part] === 'color' ? s.color[part] : GRAY, '#000000', [0.72, 0.8, 0.9, 1][kind]);
        // Directed sides, every triangle turned counterclockwise; a side met both ways is inside the group.
        const sides = new Map<string, { a: V2; b: V2; kb: string }>();
        for (const t of tris.get(g)!) {
            const o = 9 * t;
            let P = [proj([T[o], T[o + 1], T[o + 2]]), proj([T[o + 3], T[o + 4], T[o + 5]]), proj([T[o + 6], T[o + 7], T[o + 8]])];
            if ((P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]) < 0) P = [P[0], P[2], P[1]];
            for (let k = 0; k < 3; k++) {
                const a = P[k], b = P[(k + 1) % 3], ka = key(a), kb = key(b);
                if (ka === kb) continue;
                const back = `${kb}>${ka}`;
                if (sides.has(back)) sides.delete(back); else sides.set(`${ka}>${kb}`, { a, b, kb });
            }
        }
        // Chain the sides left into rings.
        const from = new Map<string, { a: V2; b: V2; kb: string }[]>();
        for (const [k, e] of sides) { const ka = k.slice(0, k.indexOf('>')); (from.get(ka) ?? from.set(ka, []).get(ka)!).push(e); }
        const rings: V2[][] = [];
        for (const [start, list] of from) {
            while (list.length) {
                const ring: V2[] = [];
                let e = list.pop()!, guard = sides.size + 1;
                ring.push(e.a);
                while (e.kb !== start && guard-- > 0) {
                    const nx = from.get(e.kb);
                    if (!nx || nx.length === 0) break;
                    ring.push(e.b);
                    e = nx.pop()!;
                }
                if (ring.length >= 3) rings.push(ring);
            }
        }
        if (rings.length) page.fills.push({ faceId: 'view', rings, color });
    }
}

/** A raster as fills (runs of one color per row) and part numbers, fitted into the box at (x, y), size (bw, bh) on the page. */
function drawRaster(ra: Raster, s: Scene, show: Show[], box: [number, number, number, number], page: BookPage, numbers: boolean, labelSize: number): void {
    const [bx, by, bw, bh] = box, cell = Math.min(bw / ra.w, bh / ra.h);
    const ox = bx + (bw - cell * ra.w) / 2, oy = by + (bh - cell * ra.h) / 2;
    const toPage = (x: number, y: number): V2 => [ox + x * cell, oy + y * cell];
    const at = (q: V3): [number, number, number] => [(dot(q, ra.u) - ra.x0) / ra.px, (dot(q, ra.v) - ra.y0) / ra.px, dot(q, ra.dir)];
    vectorFills(ra, s, show, (q) => { const a = at(q); return toPage(a[0], a[1]); }, page);
    // Outlines and folds as lines, where nothing stands in front: each is sampled at a fifth of a
    // pixel against the depth buffer, and the stretches that show are drawn.
    const shows = (x: number, y: number, d: number): boolean => {
        const i = Math.floor(x), j = Math.floor(y);
        let front = Infinity;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            const ii = i + di, jj = j + dj;
            if (ii >= 0 && jj >= 0 && ii < ra.w && jj < ra.h) front = Math.min(front, ra.z[jj * ra.w + ii]);
        }
        return d <= front + 4 * ra.px;
    };
    for (const l of s.lines) {
        // Parts already built show their outlines only.
        if (show[l.part] === 'hidden' || (show[l.part] === 'gray' && l.kind !== 'cut')) continue;
        // Samples along the line, a fifth of a pixel apart, each shown or hidden; a hidden stretch under two pixels is
        // bridged (a line on a silhouette grazes its own surface).
        const pts: V2[] = [], vis: boolean[] = [], corner: boolean[] = [];
        for (let q = 0; q + 1 < l.pts.length; q++) {
            const A = at(l.pts[q]), B = at(l.pts[q + 1]);
            const steps = Math.max(1, Math.ceil(5 * Math.hypot(B[0] - A[0], B[1] - A[1])));
            for (let t = q === 0 ? 0 : 1; t <= steps; t++) {
                const f = t / steps, x = A[0] + (B[0] - A[0]) * f, y = A[1] + (B[1] - A[1]) * f;
                pts.push(toPage(x, y)); vis.push(shows(x, y, A[2] + (B[2] - A[2]) * f)); corner.push(t === 0 || t === steps);
            }
        }
        for (let i = 0; i < vis.length;) {
            if (vis[i]) { i++; continue; }
            let j = i;
            while (j < vis.length && !vis[j]) j++;
            if (j - i < 10 && i > 0 && j < vis.length) for (let k = i; k < j; k++) vis[k] = true;
            i = j;
        }
        let run: V2[] = [];
        const flush = (): void => { if (run.length > 1) page.lines.push({ layer: l.kind, points: run }); run = []; };
        for (let i = 0; i < pts.length; i++) {
            if (!vis[i]) { flush(); continue; }
            // Keep corners and the ends of shown stretches; samples along a straight side add nothing.
            if (run.length === 0 || corner[i] || i + 1 === pts.length || !vis[i + 1]) run.push(pts[i]);
        }
        flush();
    }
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
        page.texts.push({ kind: 'part', text: s.label[p], at: [ox + ((best % ra.w) + 0.5) * cell, oy + (Math.floor(best / ra.w) + 0.5) * cell], size: labelSize, angle: 0 });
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
    const s = scene(r, opts.colors ?? PART_COLORS, opts.minFoldDeg ?? 1), n = r.drawn.length;
    const pages: BookPage[] = [];
    const page = (): BookPage => { const p: BookPage = { index: pages.length, width: W, height: H, lines: [], texts: [], fills: [], regions: [] }; pages.push(p); return p; };
    const text = (p: BookPage, t: string, x: number, y: number, size: number, kind: BookText['kind'] = 'edge-id'): void => { p.texts.push({ kind, text: t, at: [x, y], size, angle: 0 }); };
    const all: Show[] = Array(n).fill('color');
    const steps = buildOrder(r);
    /** A view into a box on the page: by the kernel when it has the parts' meshes, else by the depth buffer. Returns where part `want`'s number went, if asked. */
    const view = (show: Show[], dir: V3, box: [number, number, number, number], p: BookPage, numbers: boolean, labelSize: number, rasterRes: number): void => {
        if (!opts.bodies) { drawRaster(raster(s, show, dir, rasterRes), s, show, box, p, numbers, labelSize); return; }
        const [bx, by, bw, bh] = box;
        const { drawing, partOf } = kernelView(opts.bodies, s.color, show, dir, bw, bh);
        const at = (q: readonly number[]): V2 => [bx + q[0], by + q[1]];
        for (const f of drawing.fills) p.fills.push({ faceId: f.faceId, rings: f.rings.map((ring) => ring.map(at)), color: f.color });
        for (const l of drawing.lines) p.lines.push({ layer: l.layer as BookLine['layer'], points: l.points.map(at), ...(l.fill ? { fill: true as const } : {}) });
        if (drawing.pens) p.pens = { ...p.pens, ...(drawing.pens as BookPage['pens']) };
        if (drawing.fillBleed !== undefined) p.fillBleed = drawing.fillBleed;
        const places = labelPlaces(drawing, partOf);
        if (numbers) for (const [k, pl] of places) if (show[k] === 'color' && pl.clearance >= labelSize / 3) p.texts.push({ kind: 'part', text: s.label[k], at: at(pl.at), size: labelSize, angle: 0 });
        lastPlaces = new Map([...places].map(([k, v]) => [k, at(v.at)]));
    };
    let lastPlaces = new Map<number, V2>();

    // Cover.
    const cover = page();
    text(cover, title, W / 2, H - M - 6, 9, 'part');
    text(cover, 'Assembly book', W / 2, H - M - 15, 5);
    view(all, unit(viewFrom(-60, 30)), [M, 70, W - 2 * M, H - 2 * M - 95], cover, true, 3.6, res);
    const sheets = r.sheets;
    const t = totals(r, opts.material), m = opts.material;
    [
        `${n} parts on ${sheets.count} sheet${sheets.count === 1 ? '' : 's'} of ${Math.round(sheets.width)} x ${Math.round(sheets.height)} mm${m ? ` · ${m.name.split(',')[0]}` : ''} · parts use ${(100 * t.use).toFixed(0)}% of the stock`,
        `${r.joins.length} seams to glue, ${t.glue.toFixed(2)} m · cut ${t.cut.toFixed(2)} m · score ${t.score.toFixed(2)} m · fold ${t.fold.toFixed(2)} m · ${steps.length} steps`,
        t.tooTight.length ? `Bends tighter than the material takes (${t.minRadius!.toFixed(0)} mm): parts ${t.tooTight.map((x) => s.label[x.part]).join(', ')}` : 'Every glued edge carries a seam number; the edge it meets carries the same one.',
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
        view(all, unit(viewFrom(az, el)), [M + (i % 2) * vw, M + (2 - Math.floor(i / 2)) * vh, vw, vh], views, true, 2.8, Math.round(res * 0.6));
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
        view(built, dir, [cx + 2, cy + 22, cw - 4, ch - 26], p, false, 3, Math.round(res * 0.7));
        // The new part's number where it shows.
        const place = lastPlaces.get(st.part);
        if (opts.bodies && place) text(p, s.label[st.part], place[0], place[1], 4, 'part');
        const ra = opts.bodies ? null : raster(s, built, dir, 48);
        let sx = 0, sy = 0, c = 0;
        if (ra) for (let k = 0; k < ra.id.length; k++) if (ra.id[k] === st.part && !ra.back[k]) { sx += k % ra.w; sy += Math.floor(k / ra.w); c++; }
        if (ra && c) {
            const cell = Math.min((cw - 4) / ra.w, (ch - 26) / ra.h), ox = cx + 2 + (cw - 4 - cell * ra.w) / 2, oy = cy + 22 + (ch - 26 - cell * ra.h) / 2;
            text(p, s.label[st.part], ox + (sx / c + 0.5) * cell, oy + (sy / c + 0.5) * cell, 4, 'part');
        }
        text(p, `${i + 1}. ${i === 0 ? 'Start with' : 'Add'} part ${s.label[st.part]}`, cx + cw / 2, cy + 17, 3.8, 'part');
        const said = [
            ...st.joins.map((j) => `seam ${j.label} to part ${s.label[j.to]}`),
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
            // Past the drawn parts come glue strips (mirrored models), labelled with the seam they glue.
            const d = r.sheetParts[pl.part], strip = pl.part >= r.drawn.length;
            const ring = d.cut.map((q) => at(toSheet(q, pl)));
            const label = strip ? `strip ${d.label}` : s.label[pl.part];
            p.fills.push({ faceId: strip ? `strip ${pl.part}` : `part ${label}`, rings: [ring], color: strip ? '#e8e8e8' : s.color[pl.part] });
            p.lines.push({ layer: 'cut', points: [...ring, ring[0]] });
            text(p, label, ...at(toSheet(d.labelAt, pl)), Math.max(2.5, Math.min(6, d.labelHeight * k * 1.4)), 'part');
        }
    }
    for (const p of pages) text(p, `${p.index + 1} / ${pages.length}`, W / 2, M / 2, 2.6, 'page');
    return pages;
}
