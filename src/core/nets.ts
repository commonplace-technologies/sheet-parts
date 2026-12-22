/**
 * Folded nets: neighbouring flat pieces (`develop.ts`) kept joined along the
 * seam between them, with a fold line there, so one cut part holds several
 * pieces. Two pieces can share a fold only where their seam lies flat the
 * same way in both (the two flat images of the seam match, after a turn and
 * a shift, within `tol`): a straight crease always does, a curved one only
 * when the surfaces on either side bend alike. Seams are joined longest
 * first; a join that would make the net's outline cross itself, or make
 * the net too big for the sheet, is skipped.
 */
import { overlaps, type FlatPiece } from './develop';
import { heNext, vtx, type MeshTopology } from './mesh';
import { cross, dot, sub, unit, type V2, type V3 } from './vec';

export interface FoldLine {
    a: V2;
    b: V2;
    /** Signed fold angle, radians: positive a valley seen from the outside, negative a mountain. */
    angle: number;
}

export interface Net {
    /** Indices of the pieces in the net. */
    members: number[];
    /** The pieces as one: their triangles, corners laid in the net's frame, and the net's own cut edge. */
    piece: FlatPiece;
    folds: FoldLine[];
}

/** A rigid motion of the page: mirror x first if `m`, then turn by `c, s` and shift by `t`. */
interface Frame { m: boolean; c: number; s: number; t: V2 }
const apply = (f: Frame, p: V2): V2 => {
    const x = f.m ? -p[0] : p[0], y = p[1];
    return [f.c * x - f.s * y + f.t[0], f.s * x + f.c * y + f.t[1]];
};

/** The turn and shift that best carry points `from` onto `to` (least squares), and the largest miss. */
function fit(from: V2[], to: V2[]): { c: number; s: number; t: V2; miss: number } {
    const n = from.length, ca: V2 = [0, 0], cb: V2 = [0, 0];
    for (let i = 0; i < n; i++) { cb[0] += from[i][0] / n; cb[1] += from[i][1] / n; ca[0] += to[i][0] / n; ca[1] += to[i][1] / n; }
    let sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) {
        const bx = from[i][0] - cb[0], by = from[i][1] - cb[1], ax = to[i][0] - ca[0], ay = to[i][1] - ca[1];
        sxx += bx * ax + by * ay; sxy += bx * ay - by * ax;
    }
    const th = Math.atan2(sxy, sxx), c = Math.cos(th), s = Math.sin(th);
    const t: V2 = [ca[0] - (c * cb[0] - s * cb[1]), ca[1] - (s * cb[0] + c * cb[1])];
    let miss = 0;
    for (let i = 0; i < n; i++) miss = Math.max(miss, Math.hypot(c * from[i][0] - s * from[i][1] + t[0] - to[i][0], s * from[i][0] + c * from[i][1] + t[1] - to[i][1]));
    return { c, s, t, miss };
}

const compose = (r: { c: number; s: number; t: V2 }, f: Frame): Frame => ({
    m: f.m, c: r.c * f.c - r.s * f.s, s: r.s * f.c + r.c * f.s,
    t: [r.c * f.t[0] - r.s * f.t[1] + r.t[0], r.s * f.t[0] + r.c * f.t[1] + r.t[1]],
});

/** Whether the points fit in a w × h box at some turn (tried every 3°). */
function fitsIn(pts: V2[], w: number, h: number): boolean {
    for (let d = 0; d < 90; d += 3) {
        const c = Math.cos((d * Math.PI) / 180), s = Math.sin((d * Math.PI) / 180);
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const [x, y] of pts) { const u = c * x - s * y, v = s * x + c * y; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
        const a = x1 - x0, b = y1 - y0;
        if ((a <= w && b <= h) || (a <= h && b <= w)) return true;
    }
    return false;
}

/** Whether a fold's corners are welded to their mean place (`weld` in `foldedNets`); off is the net as before. */
export const SHARED_CORNERS = { on: true };

/** The shortest seam two pieces fold along, as a fraction of the smaller piece's size (the square root of its area). */
const HINGE = 0.25;

/**
 * `room`: the largest net, w × h (a sheet less its margins and flaps); a join that would not fit is skipped.
 * `minHinge`: no seam shorter than this is folded, whatever the pieces' size (a setting, default 0; ADR-138 Q4).
 * `rank`: which seams may fold, and in what order: seams of lower rank are tried first (longest first within a
 * rank); undefined means never. Mirrored models (`symmetry.ts`) fold each half alike, then across the plane.
 * `byRun`: pairs of pieces whose shared sides fold run by run (each connected run of sides on its own), not
 * all at once: a half that touches its mirror image along two runs folds onto it along one.
 * `twin`: each piece's mirror image; a seam folds only together with its mirror image's seam.
 */
export function foldedNets(top: MeshTopology, pieces: FlatPiece[], pieceOf: Int32Array, tol: number, room: V2 = [Infinity, Infinity], minHinge = 0,
    rank?: (a: number, b: number) => number | undefined, byRun?: (a: number, b: number) => boolean, twin?: Int32Array): { nets: Net[]; netOf: Int32Array } {
    const m = top.mesh;
    const idx = new Int32Array(top.nT);
    pieces.forEach((p) => p.tris.forEach((t, i) => { idx[t] = i; }));
    // Lay every piece outside up: mirror the ones whose triangles run clockwise.
    const frames: Frame[] = pieces.map((p) => {
        let a = 0;
        for (let i = 0; i < p.tris.length; i++) {
            const [A, B, C] = [p.corners[3 * i], p.corners[3 * i + 1], p.corners[3 * i + 2]];
            a += (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
        }
        return { m: a < 0, c: 1, s: 0, t: [0, 0] };
    });
    // The sides each pair of pieces shares: (piece a's triangle side, piece b's), and their length.
    interface Pair { a: number; b: number; key: string; sides: [number, number][]; halfEdges: number[]; len: number }
    let pairs = new Map<string, Pair>();
    for (let t = 0; t < top.nT; t++) for (let k = 0; k < 3; k++) {
        const tw = top.twin[3 * t + k];
        if (tw < 0) continue;
        const u = Math.floor(tw / 3), A = pieceOf[t], B = pieceOf[u];
        if (A >= B) continue;
        const key = `${A}:${B}`;
        let e = pairs.get(key);
        if (!e) pairs.set(key, (e = { a: A, b: B, key, sides: [], halfEdges: [], len: 0 }));
        e.sides.push([3 * idx[t] + k, 3 * idx[u] + (tw % 3)]);
        e.halfEdges.push(3 * t + k, tw);
        e.len += Math.hypot(...(sub(vtx(m, m.tri[3 * t + (k + 1) % 3]), vtx(m, m.tri[3 * t + k])) as [number, number, number]));
    }
    if (byRun) {
        const split = new Map<string, Pair>();
        for (const e of pairs.values()) {
            if (!byRun(e.a, e.b)) { split.set(e.key, e); continue; }
            // Runs: sides joined where they share a mesh vertex.
            const n = e.sides.length, par = Array.from({ length: n }, (_, i) => i);
            const root = (x: number): number => (par[x] === x ? x : (par[x] = root(par[x])));
            const at = new Map<number, number>();
            for (let i = 0; i < n; i++) for (const v of [m.tri[e.halfEdges[2 * i]], m.tri[heNext(e.halfEdges[2 * i])]]) {
                const j = at.get(v);
                if (j === undefined) at.set(v, i); else par[root(i)] = root(j);
            }
            const runs = new Map<number, Pair>();
            for (let i = 0; i < n; i++) {
                const r = root(i);
                let q = runs.get(r);
                if (!q) runs.set(r, (q = { a: e.a, b: e.b, key: `${e.key}:${runs.size}`, sides: [], halfEdges: [], len: 0 }));
                q.sides.push(e.sides[i]); q.halfEdges.push(e.halfEdges[2 * i], e.halfEdges[2 * i + 1]);
                const h = e.halfEdges[2 * i];
                q.len += Math.hypot(...(sub(vtx(m, m.tri[heNext(h)]), vtx(m, m.tri[h])) as [number, number, number]));
            }
            for (const q of runs.values()) split.set(q.key, q);
        }
        pairs = split;
    }
    // Which pair (or run) each shared half-edge belongs to.
    const pairOfHalfEdge = new Map<number, string>();
    for (const e of pairs.values()) for (const h of e.halfEdges) pairOfHalfEdge.set(h, e.key);
    // A side's two flat ends in its piece's frame, and the matching ends across the seam.
    const ends = (pa: number, sa: number, pb: number, sb: number, fa: Frame, fb: Frame): { from: V2[]; to: V2[] } => {
        const A = pieces[pa], B = pieces[pb], ia = Math.floor(sa / 3), ka = sa % 3, ib = Math.floor(sb / 3), kb = sb % 3;
        return {
            to: [apply(fa, A.corners[3 * ia + ka]), apply(fa, A.corners[3 * ia + (ka + 1) % 3])],
            from: [apply(fb, B.corners[3 * ib + (kb + 1) % 3]), apply(fb, B.corners[3 * ib + kb])],
        };
    };
    const seamPoints = (e: Pair, fa: Frame, fb: Frame): { from: V2[]; to: V2[] } => {
        const from: V2[] = [], to: V2[] = [];
        for (const [sa, sb] of e.sides) { const q = ends(e.a, sa, e.b, sb, fa, fb); from.push(...q.from); to.push(...q.to); }
        return { from, to };
    };
    // A join needs a hinge worth folding: a piece touching along a sliver would hang off a corner.
    const size = pieces.map((p) => {
        let a = 0;
        for (let i = 0; i < p.tris.length; i++) {
            const [A, B, C] = [p.corners[3 * i], p.corners[3 * i + 1], p.corners[3 * i + 2]];
            a += Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])) / 2;
        }
        return Math.sqrt(a);
    });
    const rankOf = (e: Pair): number | undefined => (rank ? rank(e.a, e.b) : 0);
    const candidates = [...pairs.values()].filter((e) => rankOf(e) !== undefined)
        .filter((e) => e.len >= Math.max(minHinge, HINGE * Math.min(size[e.a], size[e.b]))).filter((e) => { const q = seamPoints(e, frames[e.a], frames[e.b]); return fit(q.from, q.to).miss <= tol; })
        .sort((x, y) => rankOf(x)! - rankOf(y)! || y.len - x.len);

    let parent = pieces.map((_, i) => i);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    let members = pieces.map((_, i) => [i]);
    let joined = new Set<string>();
    /** A net laid out: all its triangles' corners in their frames, and which sides are its cut edge. */
    const layout = (list: number[], fr: (p: number) => Frame, join: Set<string>): { corners: V2[]; outline: boolean[] } => {
        const inNet = new Set(list), corners: V2[] = [], outline: boolean[] = [], base = new Map<number, number>();
        for (const p of list) {
            const P = pieces[p], f = fr(p);
            base.set(p, corners.length);
            for (let i = 0; i < P.tris.length; i++) for (let k = 0; k < 3; k++) {
                corners.push(apply(f, P.corners[3 * i + k]));
                let out = P.outline[3 * i + k];
                if (out) {
                    const tw = top.twin[3 * P.tris[i] + k], q = tw < 0 ? -1 : pieceOf[Math.floor(tw / 3)];
                    if (q >= 0 && q !== p && inNet.has(q) && join.has(pairOfHalfEdge.get(3 * P.tris[i] + k) ?? '')) out = false;
                }
                outline.push(out);
            }
        }
        if (SHARED_CORNERS.on && list.length > 1) weld(list, base, corners, join);
        return { corners, outline };
    };
    /**
     * A folded seam's two sides meet within the fold's miss, not exactly: each corner on a fold goes to the mean of
     * its places in the pieces either side, so the net's outline does not cross itself by that miss where it
     * leaves the fold.
     */
    const weld = (list: number[], base: Map<number, number>, corners: V2[], join: Set<string>): void => {
        const par = new Int32Array(corners.length).map((_, i) => i);
        const root = (x: number): number => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
        const link = (a: number, b: number): void => { par[root(a)] = root(b); };
        let touched = false;
        for (const e of pairs.values()) {
            if (!join.has(e.key) || !base.has(e.a) || !base.has(e.b)) continue;
            const A = base.get(e.a)!, B = base.get(e.b)!;
            for (const [sa, sb] of e.sides) {
                const ia = Math.floor(sa / 3), ka = sa % 3, ib = Math.floor(sb / 3), kb = sb % 3;
                link(A + 3 * ia + ka, B + 3 * ib + (kb + 1) % 3);
                link(A + 3 * ia + (ka + 1) % 3, B + 3 * ib + kb);
                touched = true;
            }
        }
        if (!touched) return;
        // Within a piece, corners of one vertex at one place move together (not across a slit, where they lie apart).
        for (const p of list) {
            const P = pieces[p], b = base.get(p)!, first = new Map<number, number[]>();
            for (let c = 0; c < 3 * P.tris.length; c++) {
                const v = m.tri[3 * P.tris[Math.floor(c / 3)] + (c % 3)];
                const l = first.get(v);
                if (!l) { first.set(v, [c]); continue; }
                const at = l.find((x) => Math.abs(P.corners[x][0] - P.corners[c][0]) + Math.abs(P.corners[x][1] - P.corners[c][1]) < 1e-9);
                if (at === undefined) l.push(c); else link(b + c, b + at);
            }
        }
        const sum = new Map<number, [number, number, number]>();
        for (let i = 0; i < corners.length; i++) { const r = root(i), s = sum.get(r) ?? [0, 0, 0]; s[0] += corners[i][0]; s[1] += corners[i][1]; s[2]++; sum.set(r, s); }
        for (let i = 0; i < corners.length; i++) { const s = sum.get(root(i))!; if (s[2] > 1) corners[i] = [s[0] / s[2], s[1] / s[2]]; }
    };
    /** Join along `e` if the net stays flat, uncrossed and within the sheet; whether it did. */
    const tryJoin = (e: Pair): boolean => {
        const ra = find(e.a), rb = find(e.b);
        if (ra === rb) return true;
        const q = seamPoints(e, frames[e.a], frames[e.b]);
        const r = fit(q.from, q.to);
        const moved = new Map(members[rb].map((p) => [p, compose(r, frames[p])]));
        const list = [...members[ra], ...members[rb]];
        const join = new Set(joined).add(e.key);
        const { corners, outline } = layout(list, (p) => moved.get(p) ?? frames[p], join);
        if (!fitsIn(corners, room[0], room[1]) || overlaps(corners, outline)) return false;
        for (const [p, f] of moved) frames[p] = f;
        joined.add(e.key);
        parent[rb] = ra;
        members[ra] = list;
        members[rb] = [];
        return true;
    };
    const frames0 = frames.slice();
    const TRIALS = Number((globalThis as any).process?.env?.NETS ?? 1);
    const rnd = ((seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; })(12345);
    let best: { frames: Frame[]; parent: number[]; members: number[][]; joined: Set<string>; nets: number } | undefined;
    for (let trial = 0; trial < TRIALS; trial++) {
    if (trial) {
        frames.splice(0, frames.length, ...frames0);
        parent = pieces.map((_, i) => i); members = pieces.map((_, i) => [i]); joined = new Set<string>();
        const w = new Map(candidates.map((e) => [e, e.len * (1 + 0.6 * rnd())]));
        candidates.sort((x, y) => rankOf(x)! - rankOf(y)! || w.get(y)! - w.get(x)!);
    }
    for (const e of candidates) {
        if (find(e.a) === find(e.b)) continue;
        // Mirrored: a seam and its mirror image fold together or not at all, so the nets stay mirror images.
        const e2 = twin && twin[e.a] !== e.b ? pairs.get(`${Math.min(twin[e.a], twin[e.b])}:${Math.max(twin[e.a], twin[e.b])}`) : undefined;
        if (!e2 || e2 === e) { tryJoin(e); continue; }
        const saved = { frames: frames.slice(), parent: parent.slice(), members: members.slice(), joined: new Set(joined) };
        if (!tryJoin(e)) continue;
        if (tryJoin(e2)) continue;
        frames.splice(0, frames.length, ...saved.frames); parent.splice(0, parent.length, ...saved.parent); members.splice(0, members.length, ...saved.members);
        joined.clear(); for (const k of saved.joined) joined.add(k);
    }
    const n = members.filter((l) => l.length).length;
    if (!best || n < best.nets) best = { frames: frames.slice(), parent: parent.slice(), members: members.map((l) => l.slice()), joined: new Set(joined), nets: n };
    }
    if (best) { frames.splice(0, frames.length, ...best.frames); parent = best.parent; members = best.members; joined = best.joined; }
    { const st = ((globalThis as any).EXP_STATS ??= {}); st.netsBest = (st.netsBest ?? 0) + best!.nets; }

    const netOf = new Int32Array(top.nT);
    const nets: Net[] = [];
    pieces.forEach((_, p) => {
        if (find(p) !== p) return;
        const list = members[p];
        const { corners, outline } = layout(list, (x) => frames[x], joined);
        const tris = list.flatMap((x) => pieces[x].tris);
        for (const t of tris) netOf[t] = nets.length;
        // Fold lines: each joined seam's sides, as laid in the first piece, at the mesh's bend there.
        const folds: FoldLine[] = [];
        for (const e of pairs.values()) {
            if (!joined.has(e.key) || !list.includes(e.a)) continue;
            for (const [sa, sb] of e.sides) {
                const ta = pieces[e.a].tris[Math.floor(sa / 3)], tb = pieces[e.b].tris[Math.floor(sb / 3)], k = sa % 3;
                const nrm = (t: number): V3 => { const [a, b, c] = [0, 1, 2].map((j) => vtx(m, m.tri[3 * t + j])); return unit(cross(sub(b, a), sub(c, a))); };
                const na = nrm(ta), nb = nrm(tb), along = unit(sub(vtx(m, m.tri[3 * ta + (k + 1) % 3]), vtx(m, m.tri[3 * ta + k])));
                // Convex (bending away from the outside) is a mountain seen from outside.
                const angle = -Math.atan2(dot(cross(na, nb), along), dot(na, nb));
                const q = ends(e.a, sa, e.b, sb, frames[e.a], frames[e.b]);
                folds.push({ a: q.to[0], b: q.to[1], angle });
            }
        }
        nets.push({
            members: list,
            piece: { tris, corners, outline, seams: list.flatMap((x) => pieces[x].seams) },
            folds,
        });
    });
    return { nets, netOf };
}
