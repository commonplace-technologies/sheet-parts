/**
 * Distinct patterns: parts grouped by shape, where two flat outlines are the
 * same pattern if one is the other turned, moved or turned over (cut face
 * down), within a tolerance. Each outline is resampled evenly along its
 * length, centred, and laid on its principal axes; two outlines match when
 * the farthest any resampled point lies from the other outline's points
 * (both ways) is within the tolerance, under one of the axis flips, or
 * under any turn when the outline has no clear long axis.
 */
import type { V2 } from './vec';

const N = 96;

interface Sig { area: number; perim: number; pts: V2[]; poly: V2[]; round: boolean }

function signature(poly: V2[]): Sig {
    const n = poly.length;
    let area = 0, cx = 0, cy = 0, perim = 0;
    for (let i = 0; i < n; i++) {
        const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % n], c = x0 * y1 - x1 * y0;
        area += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c; perim += Math.hypot(x1 - x0, y1 - y0);
    }
    area /= 2;
    if (Math.abs(area) > 1e-12) { cx /= 6 * area; cy /= 6 * area; } else { cx = poly.reduce((a, p) => a + p[0], 0) / n; cy = poly.reduce((a, p) => a + p[1], 0) / n; }
    // Even points along the outline.
    const pts: V2[] = [];
    let i = 0, run = 0;
    for (let k = 0; k < N; k++) {
        const want = (k * perim) / N;
        while (i < n) {
            const a = poly[i], b = poly[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (run + l >= want || i === n - 1) { const t = l > 0 ? Math.min(1, (want - run) / l) : 0; pts.push([a[0] + t * (b[0] - a[0]) - cx, a[1] + t * (b[1] - a[1]) - cy]); break; }
            run += l; i++;
        }
    }
    // Principal axes of the outline's area (exact, so they do not depend on where resampling starts).
    let sxx = 0, syy = 0, sxy = 0;
    for (let k = 0; k < n; k++) {
        const x0 = poly[k][0] - cx, y0 = poly[k][1] - cy, x1 = poly[(k + 1) % n][0] - cx, y1 = poly[(k + 1) % n][1] - cy, c = x0 * y1 - x1 * y0;
        sxx += c * (x0 * x0 + x0 * x1 + x1 * x1); syy += c * (y0 * y0 + y0 * y1 + y1 * y1); sxy += c * (x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0);
    }
    if (area < 0) { sxx = -sxx; syy = -syy; sxy = -sxy; }
    sxy /= 2;
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), c = Math.cos(th), s = Math.sin(th);
    const l1 = (sxx + syy) / 2 + Math.hypot((sxx - syy) / 2, sxy), l2 = (sxx + syy) / 2 - Math.hypot((sxx - syy) / 2, sxy);
    const turn = ([x, y]: V2): V2 => [c * x + s * y, -s * x + c * y];
    return { area: Math.abs(area), perim, pts: pts.map(turn), poly: poly.map(([x, y]) => turn([x - cx, y - cy])), round: l2 > 0.9 * l1 };
}

const segDist = (p: V2, a: V2, b: V2): number => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};

/** The farthest any of `pts` lies from the closed outline `poly`, stopping early past `cap`. */
function farthest(pts: V2[], poly: V2[], cap: number): number {
    let worst = 0;
    for (const p of pts) {
        let best = Infinity;
        for (let i = 0; i < poly.length && best > 0; i++) best = Math.min(best, segDist(p, poly[i], poly[(i + 1) % poly.length]));
        worst = Math.max(worst, best);
        if (worst > cap) break;
    }
    return worst;
}

function same(a: Sig, b: Sig, tol: number): boolean {
    if (Math.abs(a.perim - b.perim) > 2 * tol + 0.01 * a.perim || Math.abs(a.area - b.area) > tol * Math.max(a.perim, b.perim)) return false;
    const turns = a.round || b.round ? Array.from({ length: 120 }, (_, k) => (k * Math.PI) / 60) : [0, Math.PI];
    for (const flip of [1, -1]) for (const t of turns) {
        const c = Math.cos(t), s = Math.sin(t);
        const move = ([x, y]: V2): V2 => [c * flip * x - s * y, s * flip * x + c * y];
        if (farthest(a.pts, b.poly.map(move), tol) <= tol && farthest(b.pts.map(move), a.poly, tol) <= tol) return true;
    }
    return false;
}

/** Group outlines into patterns: the group of each outline, and how many groups. */
export function patternGroups(outlines: V2[][], tol = 0.5): { group: number[]; count: number } {
    const sigs = outlines.map(signature), reps: number[] = [], group: number[] = [];
    sigs.forEach((sg, i) => {
        const g = reps.findIndex((r) => same(sigs[r], sg, tol));
        if (g >= 0) group.push(g); else { group.push(reps.length); reps.push(i); }
    });
    return { group, count: reps.length };
}
