/**
 * Whether a flat part is narrower than the gap: no point of it lies more
 * than half the gap from its edge. Such a part stands for less than the
 * fitting already lets the model miss by, so it is left off the sheets.
 */
import type { V2 } from './vec';

/** Distance from p to segment ab. */
function toSegment(p: V2, a: V2, b: V2): number {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    const t = l > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Even-odd: inside the outer loop and outside every hole. */
function inside(p: V2, loops: V2[][]): boolean {
    let c = false;
    for (const l of loops) for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
        const a = l[i], b = l[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
}

/** Whether every point of the part (outer loop first, then holes) lies within `gap / 2` of its edge. Sampled on a grid of `gap / 8`. */
export function narrowerThan(loops: V2[][], gap: number): boolean {
    if (!(gap > 0) || !loops.length) return false;
    // An outline of fewer than three corners has no width at all.
    if (loops[0].length < 3) return true;
    const half = gap / 2, step = gap / 8;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of loops[0]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    if (Math.min(x1 - x0, y1 - y0) <= gap) return true;
    for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) {
        const p: V2 = [x, y];
        if (!inside(p, loops)) continue;
        let d = Infinity;
        for (const l of loops) for (let i = 0; i < l.length && d > half; i++) d = Math.min(d, toSegment(p, l[i], l[(i + 1) % l.length]));
        if (d > half) return false;
    }
    return true;
}
