/**
 * The cut path of a flat part: its outline with a glue flap on one side of
 * each seam. The flap goes on alternate parts seam by seam (odd seams on
 * the lower-numbered region), so neither part of a pair carries them all.
 * A flap is a trapezoid outside the side, its base a score line, its ends
 * chamfered at 45° (shorter on a short side). A flap that would cross the
 * outline or another flap is made shallower, and left off if it still would.
 */
import type { Seam } from './outline';
import { type V2 } from './vec';

export interface JoinOptions {
    /** Flap depth in model units; 0 for no flaps. */
    flapDepth: number;
}

export interface CutPath {
    /** The closed line the cutter follows. */
    cut: V2[];
    /** Lines scored or marked, not cut: flap bases. */
    score: [V2, V2][];
}

export function flapOwner(seam: Seam, region: number): boolean {
    const [r, s] = seam.regions;
    if (r === s) return true;
    const low = Math.min(r, s);
    return seam.label % 2 === 1 ? region === low : region !== low;
}

export function cutPath(flat: V2[], seamOfSide: number[], seams: Seam[], region: number, opts: JoinOptions): CutPath {
    const n = flat.length;
    // The sides that carry a flap, at full depth (shorter on a short side).
    const depth = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        const s = seamOfSide[i];
        if (s < 0 || opts.flapDepth <= 0) continue;
        const seam = seams[s];
        if (seam.regions[0] === seam.regions[1]) {
            // A slit's two sides are both on this part: flaps on the first half of its sides only.
            const sides = seamOfSide.flatMap((x, k) => (x === s ? [k] : []));
            if (sides.indexOf(i) >= sides.length / 2) continue;
        } else if (!flapOwner(seam, region)) continue;
        const l = Math.hypot(flat[(i + 1) % n][0] - flat[i][0], flat[(i + 1) % n][1] - flat[i][1]);
        if (l < 1e-9) continue;
        depth[i] = Math.min(opts.flapDepth, l / 3);
    }
    // A flap that would cross the outline or another flap is halved, up to three times, then left off. Leaving one
    // off bares its side, which another flap may cross in turn, so this goes on until nothing crosses.
    for (let round = 0; ; round++) {
        const { cut, owner } = build(flat, depth);
        const bad = crossingOwners(cut, owner);
        if (bad.size === 0) {
            const score: [V2, V2][] = [];
            for (let i = 0; i < n; i++) if (depth[i] > 0) score.push([flat[i], flat[(i + 1) % n]]);
            return { cut, score };
        }
        for (const i of bad) depth[i] = round < 3 ? depth[i] / 2 : 0;
    }
}

/** The outline with a trapezoid flap of `depth[i]` outside side `i`; `owner[k]`: the side whose flap segment `k` (from cut point `k`) belongs to, or -1. */
function build(flat: V2[], depth: Float64Array): { cut: V2[]; owner: number[] } {
    const n = flat.length, cut: V2[] = [], owner: number[] = [];
    for (let i = 0; i < n; i++) {
        const a = flat[i], b = flat[(i + 1) % n];
        const d = depth[i];
        if (d <= 0) { cut.push(a); owner.push(-1); continue; }
        const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
        const ux = dx / l, uy = dy / l, ox = uy, oy = -ux;
        cut.push(a, [a[0] + ox * d + ux * d, a[1] + oy * d + uy * d], [b[0] + ox * d - ux * d, b[1] + oy * d - uy * d]);
        owner.push(i, i, i);
    }
    return { cut, owner };
}

/** The sides whose flaps take part in a crossing of the closed line `cut`. */
function crossingOwners(cut: V2[], owner: number[]): Set<number> {
    const n = cut.length, bad = new Set<number>();
    const orient = (a: V2, b: V2, c: V2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        if (owner[i] < 0 && owner[j] < 0) continue;
        const p = cut[i], q = cut[(i + 1) % n], r = cut[j], s = cut[(j + 1) % n];
        const eps = 1e-9 * (1 + Math.abs(p[0]) + Math.abs(p[1]));
        const d1 = orient(r, s, p), d2 = orient(r, s, q), d3 = orient(p, q, r), d4 = orient(p, q, s);
        if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) {
            if (owner[i] >= 0) bad.add(owner[i]);
            if (owner[j] >= 0) bad.add(owner[j]);
        }
    }
    return bad;
}

/** Area centroid of a closed outline (for the part number). */
export function centroid(pts: V2[]): V2 {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length];
        const c = p[0] * q[1] - q[0] * p[1];
        a += c; cx += (p[0] + q[0]) * c; cy += (p[1] + q[1]) * c;
    }
    if (Math.abs(a) < 1e-12) return pts[0] ?? [0, 0];
    return [cx / (3 * a), cy / (3 * a)];
}
