/**
 * The page's fitted parts through the Commonplace kernel: each single-piece
 * part is built as one exact kernel face (`kernelBridge.ts`) and laid flat
 * by the kernel's `unfold`, which says whether the flat part is exact. The
 * kernel's own triangles of the face come back for the Parts view.
 */
import { fitRigid, kernelLog, kernelPieceNow, kernelReady, type KernelCorners } from './kernelBridge';
export { kernelReady };
import type { NetMember } from './fitted';
import type { V2, V3 } from './vec';
import type { PartResult } from './pipeline';
import { vtx, type MeshTopology } from './mesh';
import { projectTo } from './developable';


export interface KernelPartInfo {
    /** Laid flat with every length as on the surface. */
    exact: boolean;
    /** Largest edge-length strain the kernel measured (0 when exact). */
    strain: number;
    /** Flat area by the kernel, mm². */
    area: number;
    /** Faces the part went to the kernel as (strips of a part that turns past a third of a turn). */
    strips: number;
    /** A folded net: how many pieces it went to the kernel as. */
    pieces?: number;
    /** The kernel's triangles of the exact face, x y z mm, three points a triangle. */
    tris?: Float32Array;
    /** The part is cut from the kernel's flat: every corner of its outline and holes as the kernel laid it. */
    cut?: boolean;
    /** Time the kernel took on it, ms. */
    ms?: number;
    /** Why it is not cut from the kernel's flat, though built. */
    notCut?: string;
    /** Farthest a corner moved from sheet-parts' own flat to the kernel's, mm. */
    moved?: number;
    /** Why the kernel did not build it. */
    reason?: string;
}


/** The kernel's triangles turned to face the way the piece's outline (in the model's own order) does: the face's front is its rails', not the model's. */
function facing(t: Float32Array, loop: [number, number, number][]): Float32Array {
    const ref = [0, 0, 0];
    for (let i = 0; i < loop.length; i++) {
        const a = loop[i], b = loop[(i + 1) % loop.length];
        ref[0] += (a[1] - b[1]) * (a[2] + b[2]); ref[1] += (a[2] - b[2]) * (a[0] + b[0]); ref[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let d = 0;
    for (let j = 0; j + 8 < t.length; j += 9) {
        const u = [t[j + 3] - t[j], t[j + 4] - t[j + 1], t[j + 5] - t[j + 2]], v = [t[j + 6] - t[j], t[j + 7] - t[j + 1], t[j + 8] - t[j + 2]];
        d += ref[0] * (u[1] * v[2] - u[2] * v[1]) + ref[1] * (u[2] * v[0] - u[0] * v[2]) + ref[2] * (u[0] * v[1] - u[1] * v[0]);
    }
    if (d >= 0) return t;
    const out = Float32Array.from(t);
    for (let j = 0; j + 8 < t.length; j += 9) for (let k = 0; k < 3; k++) { out[j + 3 + k] = t[j + 6 + k]; out[j + 6 + k] = t[j + 3 + k]; }
    return out;
}

/** What the kernel made of one part: its build, and its flat corners where sheet-parts laid the part. */
export interface KernelCut {
    info: KernelPartInfo;
    /** The outline's corners as the kernel laid them flat (as `PartResult.flat`), when it built every one. */
    flat?: V2[];
    /** The holes' corners as the kernel laid them flat (as `PartResult.holes`). */
    holes?: V2[][];
}

const key = (p: V3): string => `${p[0]},${p[1]},${p[2]}`;

/**
 * Where a folded net's pieces meet: each piece's kernel face lies on its own surface, within the gap of the
 * model, so at a fold the two faces' sides stand apart by up to twice the gap (the folded paper bends to
 * close it). A band of triangles from one side to the other along each fold fills that, leaving each face
 * as the kernel made it. `tris`: each piece's triangles, turned to face the way the part does.
 */
export function foldBands(pieces: NetMember[], tris: Float32Array[]): Float32Array[] {
    const sideKey = (p: V3, q: V3): string => [key(p), key(q)].sort().join('|');
    const sides = new Map<string, number[]>();
    pieces.forEach((m, j) => m.loop.forEach((p, i) => { const k = sideKey(p, m.loop[(i + 1) % m.loop.length]); const js = sides.get(k) ?? []; if (!js.includes(j)) js.push(j); sides.set(k, js); }));
    // A corner where the kernel put it on piece j: its nearest triangle corner there.
    const memo = new Map<string, V3>();
    const corner = (j: number, p: V3): V3 => {
        const k = `${j}:${key(p)}`;
        let c = memo.get(k);
        if (c) return c;
        const t = tris[j], o = projectTo(pieces[j].surface, p);
        let best = Infinity, bi = -1;
        for (let v = 0; v + 2 < t.length; v += 3) { const d = (t[v] - o[0]) ** 2 + (t[v + 1] - o[1]) ** 2 + (t[v + 2] - o[2]) ** 2; if (d < best) { best = d; bi = v; } }
        c = bi >= 0 && best < 1 ? [t[bi], t[bi + 1], t[bi + 2]] : o;
        memo.set(k, c);
        return c;
    };
    return pieces.map((m, j) => {
        const band: number[] = [];
        m.loop.forEach((p, i) => {
            const q = m.loop[(i + 1) % m.loop.length], other = sides.get(sideKey(p, q))!.find((x) => x > j);
            if (other === undefined) return;
            const a = corner(j, p), b = corner(j, q), c = corner(other, q), d = corner(other, p);
            // Both ways round: the band may twist between two faces that face apart, and shows from either side.
            for (const x of [a, b, c, a, c, d, a, c, b, a, d, c]) band.push(x[0], x[1], x[2]);
        });
        return Float32Array.from(band);
    });
}

/**
 * One part through the kernel, once it is loaded (`kernelReady`): a folded
 * net piece by piece, each on its own surface, holes as inner loops. Every
 * corner of the part's outline and holes comes back where the kernel lays
 * it, each face moved rigidly onto where sheet-parts laid the part.
 */
export function kernelPart(q: PartResult, top: MeshTopology, index?: number): KernelCut | undefined {
    if (!q.flat || q.leftOff || !q.surface) return undefined;
    const t0 = performance.now();
    kernelLog.part = index;
    const r = build(q, top);
    kernelLog.part = undefined;
    r.info.ms = performance.now() - t0;
    return r;
}

/** Whether a flat loop is a line, or as near as no matter: on average under 0.01 mm wide. */
export function edgeOn(l: V2[]): boolean {
    let a = 0, per = 0;
    for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; per += Math.hypot(q[0] - p[0], q[1] - p[1]); }
    return Math.abs(a / 2) <= 0.005 * per;
}

function build(q: PartResult, top: MeshTopology): KernelCut {
    if (!q.flat || !q.surface) throw new Error('no flat');
    const no = (reason: string): KernelCut => ({ info: { exact: false, strain: 0, area: 0, strips: 0, reason } });
    const holeLoops = (q.holeVerts ?? []).map((h) => h.map((v) => vtx(top.mesh, v)));
    const edge: NetMember[] = [];
    const pieces: NetMember[] = q.members?.slice() ?? [{ surface: q.surface, loop: q.outline.points.map((p) => p.p), flat: q.flat, holes: holeLoops }];
    try {
        let exact = true, strain = 0, a = 0, strips = 0;
        const tris: Float32Array[] = [];
        // Each piece's corners as the kernel laid them, on the piece's own flat (sheet-parts' development of it).
        const laid: KernelCorners[] = [];
        for (let j = 0; j < pieces.length; j++) {
            const m = pieces[j];
            const r = kernelPieceNow(m.loop, m.flat, m.surface, 0.001, true, m.holes, m.flat, q.members ? undefined : q.holes);
            // A net's piece that lies flat as no more than a line (a facet seen edge-on by a surface within the gap of it) has no
            // paper to build: where the kernel cannot lay it flat, it is left out, and its neighbours place its corners.
            if (!r.ok && q.members && pieces.length > 1 && edgeOn(m.flat)) { edge.push(m); pieces.splice(j--, 1); continue; }
            if (!r.ok) return no(pieces.length > 1 ? `a piece of its net: ${r.reason}` : r.reason);
            exact &&= r.piece.exact; strain = Math.max(strain, r.piece.strain); strips += r.piece.strips;
            a += r.piece.area;
            tris.push(r.piece.tris ? facing(r.piece.tris, m.loop) : new Float32Array());
            laid.push(r.piece.corners);
        }
        // Every place the kernel gives each corner in the part (a corner on a cut or a fold has several).
        const at = new Map<string, V2[]>();
        const add = (p: V3, c: V2 | undefined): void => { if (c) at.set(key(p), [...(at.get(key(p)) ?? []), c]); };
        const placeAll = (m: NetMember, c: KernelCorners, move: (p: V2) => V2): void => {
            c.outer.forEach((x, i) => add(m.loop[i], x && move(x)));
            c.holes.forEach((h, hi) => h.forEach((x, i) => add(m.holes[hi][i], x && move(x))));
        };
        // Each piece where sheet-parts laid it in the part (a net's pieces by their place in the net).
        const placeOf = (m: NetMember) => { const f = m.place; return f ? ([x0, y]: V2): V2 => { const x = f.m ? -x0 : x0; return [f.c * x - f.s * y + f.t[0], f.s * x + f.c * y + f.t[1]]; } : (p: V2): V2 => p; };
        pieces.forEach((m, j) => placeAll(m, laid[j], placeOf(m)));
        // An edge-on piece's own corners: carried, with it, by the kernel's places of its corners its neighbours share.
        for (const m of edge) {
            const own = m.flat.map(placeOf(m)), from: V2[] = [], to: V2[] = [];
            m.loop.forEach((p, i) => {
                const c = at.get(key(p));
                if (c) { from.push(own[i]); to.push(c.reduce((b, x) => (Math.hypot(x[0] - own[i][0], x[1] - own[i][1]) < Math.hypot(b[0] - own[i][0], b[1] - own[i][1]) ? x : b))); }
            });
            if (!from.length) continue;
            const move = fitRigid(from, to);
            m.loop.forEach((p, i) => { if (!at.has(key(p))) add(p, move(own[i])); });
        }
        // A net's folds: the band where the folded paper meets across its pieces' surfaces.
        if (pieces.length > 1) tris.push(...foldBands(pieces, tris));
        const all = new Float32Array(tris.reduce((n, t) => n + t.length, 0));
        let o = 0; for (const t of tris) { all.set(t, o); o += t.length; }
        // Each corner of the outline takes the kernel's place nearest where sheet-parts laid it.
        const nearest = (p: V3, own: V2 | undefined): V2 | undefined => {
            const c = at.get(key(p));
            if (!c || !own) return c?.[0];
            return c.reduce((b, x) => (Math.hypot(x[0] - own[0], x[1] - own[1]) < Math.hypot(b[0] - own[0], b[1] - own[1]) ? x : b));
        };
        const flat = q.outline.points.map((p, i) => nearest(p.p, q.flat![i]));
        // A "hole" of fewer than three corners is a slit inside the part, no edge of the kernel's face: it stays as sheet-parts laid it.
        const holes = holeLoops.map((h, hi) => h.map((p, i) => (h.length < 3 ? q.holes?.[hi]?.[i] : nearest(p, q.holes?.[hi]?.[i]))));
        let every = flat.every(Boolean) && holes.every((h) => h.every(Boolean));
        // The kernel's part must be sheet-parts' part: each side as long (a cap's slit end aside, which goes to the apex).
        // Where sheet-parts' own flat is not exact (a folded net whose pieces it stretched to fit), they differ.
        const toApex = new Set(pieces.flatMap((m, j) => (laid[j].toApex ?? []).map((i) => key(m.loop[i]))));
        let why = '';
        if (every) {
            const pts = q.outline.points, n = pts.length;
            for (let i = 0; i < n && !why; i++) {
                const j = (i + 1) % n;
                if (toApex.has(key(pts[i].p)) || toApex.has(key(pts[j].p))) continue;
                const mine = Math.hypot(q.flat[j][0] - q.flat[i][0], q.flat[j][1] - q.flat[i][1]), theirs = Math.hypot(flat[j]![0] - flat[i]![0], flat[j]![1] - flat[i]![1]);
                if (Math.abs(theirs - mine) > 1 + 0.02 * mine) why = `sheet-parts' own flat of it is not the kernel's: a side is ${mine.toFixed(1)} mm, the kernel's ${theirs.toFixed(1)} mm`;
            }
            if (why) every = false;
        }
        let moved = 0;
        if (every) {
            flat.forEach((c, i) => { moved = Math.max(moved, Math.hypot(c![0] - q.flat![i][0], c![1] - q.flat![i][1])); });
            holes.forEach((h, hi) => h.forEach((c, i) => { const o2 = q.holes?.[hi]?.[i]; if (o2) moved = Math.max(moved, Math.hypot(c![0] - o2[0], c![1] - o2[1])); }));
        }
        const info: KernelPartInfo = { exact, strain, area: a, strips, tris: all, cut: every && exact, ...(why ? { notCut: why } : {}), ...(every ? { moved } : {}), ...(pieces.length > 1 ? { pieces: pieces.length } : {}) };
        return every && exact ? { info, flat: flat as V2[], holes: holes as V2[][] } : { info };
    } catch (e) { return no(`the kernel failed: ${(e as Error).message}`); }
}

/** Every part's kernel build, in order (`undefined` for a part that is left off or has no flat). */
export async function kernelParts(parts: PartResult[], top: MeshTopology): Promise<(KernelPartInfo | undefined)[]> {
    await kernelReady();
    return parts.map((q, i) => q.kernel ?? kernelPart(q, top, i)?.info);
}
