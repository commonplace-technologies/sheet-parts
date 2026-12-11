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
import { vtx, type MeshTopology } from './mesh';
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

/**
 * The shortest seam two pieces fold along: the larger of a fraction of the smaller piece's size (the square root of
 * its area), so a large piece never hangs off a corner, and a fraction of the model's diagonal, so a hinge is long
 * enough to fold by hand (ADR-138 Q4, John Bacus, 2026-12-10).
 */
const HINGE = 0.25, HINGE_DIAGONAL = 0.01;

/** `room`: the largest net, w × h (a sheet less its margins and flaps); a join that would not fit is skipped. */
export function foldedNets(top: MeshTopology, pieces: FlatPiece[], pieceOf: Int32Array, tol: number, room: V2 = [Infinity, Infinity]): { nets: Net[]; netOf: Int32Array } {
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
    interface Pair { a: number; b: number; sides: [number, number][]; len: number }
    const pairs = new Map<string, Pair>();
    for (let t = 0; t < top.nT; t++) for (let k = 0; k < 3; k++) {
        const tw = top.twin[3 * t + k];
        if (tw < 0) continue;
        const u = Math.floor(tw / 3), A = pieceOf[t], B = pieceOf[u];
        if (A >= B) continue;
        const key = `${A}:${B}`;
        let e = pairs.get(key);
        if (!e) pairs.set(key, (e = { a: A, b: B, sides: [], len: 0 }));
        e.sides.push([3 * idx[t] + k, 3 * idx[u] + (tw % 3)]);
        e.len += Math.hypot(...(sub(vtx(m, m.tri[3 * t + (k + 1) % 3]), vtx(m, m.tri[3 * t + k])) as [number, number, number]));
    }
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
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.pos.length; i++) { lo[i % 3] = Math.min(lo[i % 3], m.pos[i]); hi[i % 3] = Math.max(hi[i % 3], m.pos[i]); }
    const floor = HINGE_DIAGONAL * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    const candidates = [...pairs.values()].filter((e) => e.len >= Math.max(floor, HINGE * Math.min(size[e.a], size[e.b]))).filter((e) => { const q = seamPoints(e, frames[e.a], frames[e.b]); return fit(q.from, q.to).miss <= tol; }).sort((x, y) => y.len - x.len);

    const parent = pieces.map((_, i) => i);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    const members = pieces.map((_, i) => [i]);
    const joined = new Set<string>();
    /** A net laid out: all its triangles' corners in their frames, and which sides are its cut edge. */
    const layout = (list: number[], fr: (p: number) => Frame, join: Set<string>): { corners: V2[]; outline: boolean[] } => {
        const inNet = new Set(list), corners: V2[] = [], outline: boolean[] = [];
        for (const p of list) {
            const P = pieces[p], f = fr(p);
            for (let i = 0; i < P.tris.length; i++) for (let k = 0; k < 3; k++) {
                corners.push(apply(f, P.corners[3 * i + k]));
                let out = P.outline[3 * i + k];
                if (out) {
                    const tw = top.twin[3 * P.tris[i] + k], q = tw < 0 ? -1 : pieceOf[Math.floor(tw / 3)];
                    if (q >= 0 && q !== p && inNet.has(q) && join.has(`${Math.min(p, q)}:${Math.max(p, q)}`)) out = false;
                }
                outline.push(out);
            }
        }
        return { corners, outline };
    };
    for (const e of candidates) {
        const ra = find(e.a), rb = find(e.b);
        if (ra === rb) continue;
        const q = seamPoints(e, frames[e.a], frames[e.b]);
        const r = fit(q.from, q.to);
        const moved = new Map(members[rb].map((p) => [p, compose(r, frames[p])]));
        const list = [...members[ra], ...members[rb]];
        const key = `${e.a}:${e.b}`;
        const join = new Set(joined).add(key);
        const { corners, outline } = layout(list, (p) => moved.get(p) ?? frames[p], join);
        if (!fitsIn(corners, room[0], room[1]) || overlaps(corners, outline)) continue;
        for (const [p, f] of moved) frames[p] = f;
        joined.add(key);
        parent[rb] = ra;
        members[ra] = list;
        members[rb] = [];
    }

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
            if (!joined.has(`${e.a}:${e.b}`) || !list.includes(e.a)) continue;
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
