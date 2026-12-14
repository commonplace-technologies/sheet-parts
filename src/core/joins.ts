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
    /** Per side, whether a slit's side carries the flap, where set (mirrored parts); else the first half of its sides. */
    slitFlap?: boolean[];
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
    if (seam.owner !== undefined) return region === seam.owner;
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
            if (opts.slitFlap) { if (!opts.slitFlap[i]) continue; } else {
                const sides = seamOfSide.flatMap((x, k) => (x === s ? [k] : []));
                if (sides.indexOf(i) >= sides.length / 2) continue;
            }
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

/** A seam's number printed beside one of its sides, so the two parts it joins can be matched. */
export interface SeamLabel {
    text: string;
    /** The text's middle, in the part's flat coordinates. */
    at: V2;
    /** Text direction, radians from +x, along the side. */
    angle: number;
    height: number;
}

/** A run of `count` sides of a part's outline from side `start`, glued to one run of another (or the same) part. */
export interface GlueRun {
    start: number;
    count: number;
    /** The number both runs of the pair carry, from 1. */
    label: number;
    /** The loop (index into `glueRuns`' input) the run glues to; its own loop for a part glued to itself. */
    partner: number;
}

/** One loop of a part's outline for pairing: model vertex ids in order, the flat points, and per side whether it glues to the same part. */
export interface GlueLoop {
    v: number[];
    flat: V2[];
    /** Side i glues back onto this part (a cut inside a folded net, or a slit). */
    self?: boolean[];
}

/**
 * Pairs the sides to glue across all loops (outer outlines and holes of
 * every part). Side `i` of a loop runs from vertex `i` to `i + 1`; two
 * sides on the same model edge glue together. Consecutive sides stay in one
 * run while their partners are consecutive on one loop, walked the other
 * way, so a pair of runs is one seam as the builder sees it. Where a part
 * glues to itself (inside a folded net, whose cut edges all lead back to
 * the same part), a run also breaks where either loop turns sharper than
 * `maxTurn` (radians), so one number never wraps a corner of the net.
 * Runs are numbered in loop order. Loops must be traced without thinning,
 * so both sides of a seam have the same vertices.
 */
export function glueRuns(loops: GlueLoop[], maxTurn = Math.PI / 4): GlueRun[][] {
    const parts = loops.map((l) => l.v);
    // How far loop p turns at its point j.
    const turn = (p: number, j: number): number => {
        const f = loops[p].flat, n = f.length, a = f[(j + n - 1) % n], b = f[j], c = f[(j + 1) % n];
        return Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])));
    };
    const key = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);
    const sidesOf = new Map<string, [number, number][]>();
    parts.forEach((vs, p) => vs.forEach((v, i) => {
        const k = key(v, vs[(i + 1) % vs.length]);
        const l = sidesOf.get(k);
        if (l) l.push([p, i]); else sidesOf.set(k, [[p, i]]);
    }));
    const partner = (p: number, i: number): [number, number] | undefined => {
        const vs = parts[p], l = sidesOf.get(key(vs[i], vs[(i + 1) % vs.length]));
        if (!l || l.length !== 2) return undefined;
        return l[0][0] === p && l[0][1] === i ? l[1] : l[0];
    };
    // Side i+1 continues side i's run when both are glued and their partners are neighbours, walked the other way.
    const continues = (p: number, i: number): boolean => {
        const n = parts[p].length, a = partner(p, i), b = partner(p, (i + 1) % n);
        if (!a || !b || a[0] !== b[0]) return false;
        // Where a cut ends inside a net, its two sides meet and glue to each other: two runs, not one.
        if (a[0] === p && a[1] === (i + 1) % n) return false;
        const m = parts[a[0]].length;
        if (b[1] !== (a[1] + m - 1) % m) return false;
        if (!loops[p].self?.[i]) return true;
        // The shared point: i+1 here, a[1] on the partner.
        return turn(p, (i + 1) % n) <= maxTurn && turn(a[0], a[1]) <= maxTurn;
    };
    const runs: GlueRun[][] = [];
    const runAt: Map<string, GlueRun>[] = [];
    let next = 1;
    parts.forEach((vs, p) => {
        const n = vs.length, list: GlueRun[] = [], at = new Map<string, GlueRun>();
        runs.push(list); runAt.push(at);
        if (n < 2) return;
        let start = -1;
        for (let i = 0; i < n; i++) if (!continues(p, (i + n - 1) % n)) { start = i; break; }
        if (start < 0) start = 0; // one run all the way round
        for (let k = 0; k < n;) {
            const i0 = (start + k) % n;
            let m = 1;
            while (k + m < n && continues(p, (start + k + m - 1) % n)) m++;
            k += m;
            if (!partner(p, i0)) continue;
            const run: GlueRun = { start: i0, count: m, label: 0, partner: partner(p, i0)![0] };
            list.push(run);
            for (let j = 0; j < m; j++) at.set(String((i0 + j) % n), run);
        }
    });
    runs.forEach((list, p) => {
        for (const run of list) {
            if (run.label) continue;
            run.label = next++;
            const q = partner(p, run.start)!;
            const other = runAt[q[0]].get(String(q[1]));
            if (other && other !== run && !other.label) other.label = run.label;
        }
    });
    return runs;
}

/**
 * One label per glue run, at the middle of the run and just inside the
 * outline (outside a hole), set along the side, so the two parts of a pair show the same
 * number at the edges to glue. Text is no taller than `maxHeight` and
 * shrinks to fit a short run.
 */
export function seamLabels(flat: V2[], runs: GlueRun[], maxHeight: number, hole = false): SeamLabel[] {
    const n = flat.length, out: SeamLabel[] = [];
    if (n < 3) return out;
    let area = 0;
    for (let i = 0; i < n; i++) { const p = flat[i], q = flat[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
    // The part lies inside a counterclockwise outer loop, outside a hole's loop.
    const inward = (area >= 0) !== hole ? 1 : -1;
    const sideLen = (i: number): number => { const a = flat[i], b = flat[(i + 1) % n]; return Math.hypot(b[0] - a[0], b[1] - a[1]); };
    for (const { start, count, label } of runs) {
        let total = 0;
        for (let j = 0; j < count; j++) total += sideLen((start + j) % n);
        if (total < 1e-9) continue;
        // The side holding the run's midpoint, and the point on it.
        let walk = total / 2, j = 0;
        while (j < count - 1 && walk > sideLen((start + j) % n)) { walk -= sideLen((start + j) % n); j++; }
        const i = (start + j) % n, a = flat[i], b = flat[(i + 1) % n], l = sideLen(i) || 1;
        const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l, t = Math.min(1, walk / l);
        const text = String(label);
        const height = Math.max(1.5, Math.min(maxHeight, total / (0.75 * text.length + 1)));
        const off = 0.9 * height * inward;
        let angle = Math.atan2(uy, ux);
        if (angle > Math.PI / 2) angle -= Math.PI; else if (angle <= -Math.PI / 2) angle += Math.PI;
        out.push({ text, at: [a[0] + ux * l * t - uy * off, a[1] + uy * l * t + ux * off], angle, height });
    }
    return out;
}
