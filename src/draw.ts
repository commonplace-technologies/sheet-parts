/** The model and the parts as the testbed's view draws them (`MeshDrawing`). */
import type { MeshDrawing } from './view/protocol';
import type { Result } from './core/pipeline';
import { topology, type TriMesh } from './core/mesh';
import { mergeSmall, sharpRegions } from './core/regions';
import type { V3 } from './core/vec';

interface Builder {
    positions: number[]; normals: number[]; faceIds: string[]; faceStarts: number[]; faceColors: string[];
    edgeIds: string[]; edgeKinds: number[]; edgeStarts: number[]; edgePoints: number[];
}
const start = (): Builder => ({ positions: [], normals: [], faceIds: [], faceStarts: [0], faceColors: [], edgeIds: [], edgeKinds: [], edgeStarts: [0], edgePoints: [] });

function triangle(b: Builder, a: V3, c: V3, d: V3): void {
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    b.positions.push(...a, ...c, ...d);
    for (let k = 0; k < 3; k++) b.normals.push(n[0] / l, n[1] / l, n[2] / l);
}
function edge(b: Builder, id: string, kind: number, pts: V3[]): void {
    b.edgeIds.push(id); b.edgeKinds.push(kind);
    for (const p of pts) b.edgePoints.push(...p);
    b.edgeStarts.push(b.edgePoints.length / 3);
}
function finish(b: Builder, label: string, summary: string): MeshDrawing {
    return {
        label, summary,
        positions: Float32Array.from(b.positions), normals: Float32Array.from(b.normals),
        faceIds: b.faceIds, faceStarts: Uint32Array.from(b.faceStarts), faceColors: b.faceColors,
        edgeIds: b.edgeIds, edgeKinds: Uint8Array.from(b.edgeKinds), edgeStarts: Uint32Array.from(b.edgeStarts), edgePoints: Float32Array.from(b.edgePoints),
        vertexIds: [], vertexPositions: new Float32Array(0),
    };
}

/** A part's face color token, from its region's categorical color (see `sheet-parts.css`). */
export const partColor = (c: number): string => `--sp-part-${c + 1}`;

/**
 * The model as read, before the parts are made: paper faces, inked along its
 * open edges and the borders of its sharp-edged regions (the pipeline's first
 * split, small regions merged, so a scan's noise draws no ink). The page shows
 * it at once while the worker makes the parts, so the camera has the model to frame.
 */
export function meshPreview(m: TriMesh, sharpDeg: number): MeshDrawing {
    const top = topology(m);
    const of = mergeSmall(top, sharpRegions(top, sharpDeg), 0.004).of;
    const p = (v: number): V3 => [m.pos[3 * v], m.pos[3 * v + 1], m.pos[3 * v + 2]];
    const b = start();
    for (let t = 0; t < top.nT; t++) triangle(b, p(m.tri[3 * t]), p(m.tri[3 * t + 1]), p(m.tri[3 * t + 2]));
    b.faceIds.push('model'); b.faceStarts.push(b.positions.length / 3);
    for (let h = 0; h < 3 * top.nT; h++) {
        const tw = top.twin[h], t = Math.floor(h / 3);
        if (tw >= 0 && (tw < h || of[Math.floor(tw / 3)] === of[t])) continue;
        edge(b, `edge ${h}`, 0, [p(m.tri[h]), p(m.tri[3 * t + ((h % 3) + 1) % 3])]);
    }
    return finish(b, 'Model', `${top.nT} triangles`);
}

/** `meshPreview` tinted: its triangles grouped into one face per color, `tint` a categorical color index per triangle. */
export function tinted(d: MeshDrawing, tint: Uint8Array): MeshDrawing {
    const nT = d.positions.length / 9;
    if (tint.length !== nT) return d;
    const colors = [...new Set(tint)].sort((a, b) => a - b);
    const positions = new Float32Array(d.positions.length), normals = new Float32Array(d.normals.length);
    const faceStarts = [0];
    let o = 0;
    for (const c of colors) {
        for (let t = 0; t < nT; t++) if (tint[t] === c) {
            positions.set(d.positions.subarray(9 * t, 9 * t + 9), o); normals.set(d.normals.subarray(9 * t, 9 * t + 9), o); o += 9;
        }
        faceStarts.push(o / 3);
    }
    return { ...d, positions, normals, faceIds: colors.map((c) => `regions ${c}`), faceStarts: Uint32Array.from(faceStarts), faceColors: colors.map((c) => partColor(c)) };
}

/** A drawing's ink only, no faces: the model behind the parts as the kernel builds them. */
export function inkOnly(d: MeshDrawing): MeshDrawing {
    return { ...d, positions: new Float32Array(0), normals: new Float32Array(0), faceIds: [], faceStarts: Uint32Array.of(0), faceColors: [] };
}

/** The parts the kernel has built so far: each its kernel face's triangles (x y z, model units), colored by its number. */
export function builtDrawing(parts: readonly { index: number; tris: Float32Array }[]): MeshDrawing {
    const b = start();
    for (const { index, tris } of parts) {
        for (let j = 0; j + 8 < tris.length; j += 9) triangle(b, [tris[j], tris[j + 1], tris[j + 2]], [tris[j + 3], tris[j + 4], tris[j + 5]], [tris[j + 6], tris[j + 7], tris[j + 8]]);
        b.faceIds.push(`part ${index + 1}`); b.faceStarts.push(b.positions.length / 3); b.faceColors.push(partColor(index % 8));
    }
    return finish(b, 'Built', `${parts.length} parts built`);
}

/** The model, one face per region, inked along the region borders and the cuts made to open them. */
export function modelDrawing(r: Result): MeshDrawing {
    const { top, regions } = r;
    const m = top.mesh;
    const p = (v: number): V3 => [m.pos[3 * v], m.pos[3 * v + 1], m.pos[3 * v + 2]];
    const b = start();
    const byRegion: number[][] = Array.from({ length: regions.count }, () => []);
    for (let t = 0; t < top.nT; t++) byRegion[regions.of[t]].push(t);
    byRegion.forEach((tris, ri) => {
        for (const t of tris) triangle(b, p(m.tri[3 * t]), p(m.tri[3 * t + 1]), p(m.tri[3 * t + 2]));
        b.faceIds.push(`part ${ri + 1}`); b.faceStarts.push(b.positions.length / 3); b.faceColors.push(partColor(r.regionColor[ri]));
    });
    for (let h = 0; h < 3 * top.nT; h++) {
        const tw = top.twin[h];
        const t = Math.floor(h / 3);
        if (tw >= 0 && (regions.of[Math.floor(tw / 3)] === regions.of[t] || tw < h)) continue;
        edge(b, `border ${h}`, 0, [p(m.tri[h]), p(m.tri[3 * t + ((h % 3) + 1) % 3])]);
    }
    for (const o of r.outlines.regions) o.cuts.forEach(([a, c], i) => edge(b, `cut ${o.region}.${i}`, 0, [p(a), p(c)]));
    return finish(b, 'Model', `${top.nT} triangles in ${regions.count} regions`);
}

/** The parts as they will build: each part's triangles, its outline inked, its bends dashed (valley) or dash-dotted (mountain). */
export function partsDrawing(r: Result, minFoldDeg: number): MeshDrawing {
    const b = start();
    const minFold = (minFoldDeg * Math.PI) / 180;
    r.parts.forEach((part, i) => {
        if (part.leftOff) return;
        if (part.shape) {
            // The kernel's own triangles of its exact face, once it has built the part; ours until then.
            const kt = part.kernel?.exact ? part.kernel.tris : undefined;
            if (kt?.length) for (let j = 0; j + 8 < kt.length; j += 9) triangle(b, [kt[j], kt[j + 1], kt[j + 2]], [kt[j + 3], kt[j + 4], kt[j + 5]], [kt[j + 6], kt[j + 7], kt[j + 8]]);
            else for (const [a, c, d] of part.shape) triangle(b, a, c, d);
            b.faceIds.push(`part ${i + 1}`); b.faceStarts.push(b.positions.length / 3); b.faceColors.push(partColor(r.regionColor[part.region]));
            shapeLines(b, r, i, minFold);
            return;
        }
        if (!part.patch) return;
        const pts = part.outline.points.map((q) => q.p);
        for (const [a, c, d] of part.patch.triangles) {
            if (part.patch.sense > 0) triangle(b, pts[a], pts[c], pts[d]); else triangle(b, pts[a], pts[d], pts[c]);
        }
        b.faceIds.push(`part ${i + 1}`); b.faceStarts.push(b.positions.length / 3); b.faceColors.push(partColor(r.regionColor[part.region]));
        edge(b, `outline ${i + 1}`, 0, [...pts, pts[0]]);
        for (const f of part.folds) if (Math.abs(f.angle) > minFold) edge(b, `bend ${i + 1}.${f.a}-${f.b}`, f.angle > 0 ? 2 : 3, [pts[f.a], pts[f.b]]);
    });
    // Each part lies up to its gap off the model, so a neighbour can stand up to twice that in front of its outline.
    const lift = 2 * r.parts.reduce((m, q) => Math.max(m, q.deviation), 0);
    return { ...finish(b, 'Parts', `${r.drawn.length} parts`), edgeLift: lift };
}

/**
 * A fitted part's lines, drawn on the face as it is drawn (each triangle on its own
 * piece's surface): the cut edge, including slits that open a wrapped piece, as
 * closed runs, and the folds between the pieces of a net, valley or mountain.
 */
function shapeLines(b: Builder, r: Result, i: number, minFold: number): void {
    const part = r.parts[i], shape = part.shape!, tris = part.outline.tris, top = r.top, m = top.mesh;
    const index = new Map<number, number>();
    tris.forEach((t, k) => index.set(t, k));
    const slit = new Set(part.outline.cuts.map(([a, c]) => `${Math.min(a, c)}:${Math.max(a, c)}`));
    const corner = (j: number, v: number): V3 => shape[j][[0, 1, 2].find((k) => m.tri[3 * tris[j] + k] === v)!];
    const p = (v: number): V3 => [m.pos[3 * v], m.pos[3 * v + 1], m.pos[3 * v + 2]];
    const near = (x: V3, y: V3): boolean => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 1e-6 * r.diagonal;
    // Cut-edge sides, by the vertex they start from.
    const out = new Map<number, { to: number; a: V3; c: V3 }[]>();
    tris.forEach((t, j) => {
        for (let k = 0; k < 3; k++) {
            const v = m.tri[3 * t + k], w = m.tri[3 * t + (k + 1) % 3], tw = top.twin[3 * t + k];
            const o = tw < 0 ? undefined : index.get(Math.floor(tw / 3));
            const a = shape[j][k], c = shape[j][(k + 1) % 3];
            if (o === undefined || slit.has(`${Math.min(v, w)}:${Math.max(v, w)}`)) {
                (out.get(v) ?? out.set(v, []).get(v)!).push({ to: w, a, c });
                continue;
            }
            if (tris[o] < t) continue;
            const a2 = corner(o, v), c2 = corner(o, w);
            // A fold runs between two pieces of a net; within a piece the surface bends smoothly.
            if (part.member ? part.member[j] === part.member[o] : near(a, a2) && near(c, c2)) continue;
            // Two pieces of a net meet here: a fold, its sense from the model (convex folds are mountains).
            const n = [top.normal[3 * t], top.normal[3 * t + 1], top.normal[3 * t + 2]];
            const y = p(m.tri[3 * tris[o]] !== v && m.tri[3 * tris[o]] !== w ? m.tri[3 * tris[o]] : m.tri[3 * tris[o] + 1] !== v && m.tri[3 * tris[o] + 1] !== w ? m.tri[3 * tris[o] + 1] : m.tri[3 * tris[o] + 2]);
            const pv = p(v), side = n[0] * (y[0] - pv[0]) + n[1] * (y[1] - pv[1]) + n[2] * (y[2] - pv[2]);
            const nu = [top.normal[3 * tris[o]], top.normal[3 * tris[o] + 1], top.normal[3 * tris[o] + 2]];
            const angle = Math.acos(Math.max(-1, Math.min(1, n[0] * nu[0] + n[1] * nu[1] + n[2] * nu[2])));
            if (angle <= minFold) continue;
            const mid = (x: V3, z: V3): V3 => [(x[0] + z[0]) / 2, (x[1] + z[1]) / 2, (x[2] + z[2]) / 2];
            edge(b, `fold ${i + 1}.${v}-${w}`, side < 0 ? 3 : 2, [mid(a, a2), mid(c, c2)]);
        }
    });
    // Chain the cut-edge sides into runs, each drawn as one line.
    let run = 0;
    for (const [v0, list] of out) {
        while (list.length) {
            const pts: V3[] = [];
            let s = list.pop()!;
            pts.push(s.a, s.c);
            for (let guard = 0; guard < 1e6; guard++) {
                const next = out.get(s.to);
                if (!next || !next.length) break;
                s = next.pop()!;
                if (!near(pts[pts.length - 1], s.a)) pts.push(s.a);
                pts.push(s.c);
                if (s.to === v0 && !(out.get(v0)?.length)) break;
            }
            edge(b, `outline ${i + 1}.${run++}`, 0, thin3(pts, r.outlines.tolerance));
        }
    }
}

/** Ramer–Douglas–Peucker in space, ends kept: the outline thinned as the sheet's cut line is. */
function thin3(pts: V3[], tol: number): V3[] {
    if (pts.length < 3 || !(tol > 0)) return pts;
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack: [number, number][] = [[0, pts.length - 1]];
    while (stack.length) {
        const [i, j] = stack.pop()!;
        if (j <= i + 1) continue;
        const a = pts[i], d = [pts[j][0] - a[0], pts[j][1] - a[1], pts[j][2] - a[2]], dl = Math.hypot(d[0], d[1], d[2]);
        let worst = -1, wi = -1;
        for (let k = i + 1; k < j; k++) {
            const q = [pts[k][0] - a[0], pts[k][1] - a[1], pts[k][2] - a[2]];
            const c = [q[1] * d[2] - q[2] * d[1], q[2] * d[0] - q[0] * d[2], q[0] * d[1] - q[1] * d[0]];
            const e = dl > 0 ? Math.hypot(c[0], c[1], c[2]) / dl : Math.hypot(q[0], q[1], q[2]);
            if (e > worst) { worst = e; wi = k; }
        }
        if (worst > tol) { keep[wi] = 1; stack.push([i, wi], [wi, j]); }
    }
    return pts.filter((_, k) => keep[k]);
}
