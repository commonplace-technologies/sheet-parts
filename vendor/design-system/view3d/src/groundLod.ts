// How sharp each tile of a map ground should be: the pure half of
// `MapGround`'s `lod` option. A tile's image is sized to the pixels it covers
// on screen, within a texel budget for the whole ground, so a close view gets
// the detail and the far ground costs little. Re-exported from `index.ts`.

/** The ground's level-of-detail settings. */
export interface GroundLod {
    /** Smallest image a tile gets, px a side (also the size it is first painted at). Default 256. */
    min?: number;
    /** All tiles' images together, in megatexels (a texel is 4 bytes, a third more with mipmaps). Default 48. */
    budgetMegatexels?: number;
    /** Most tiles repainted in one pass. Default 8. */
    perPass?: number;
}

/** One tile as the planner sees it. */
export interface LodTile {
    key: string;
    /** Its image's size now, px a side. */
    size: number;
    /** The size its last drawing asked for, or 0 if it was not drawn (off screen). */
    want: number;
}

/** The power of two at or above `px`, between `min` and `max`. */
export function texelsFor(px: number, min: number, max: number): number {
    const p = 2 ** Math.ceil(Math.log2(Math.max(1, px)));
    return Math.min(max, Math.max(min, p));
}

/**
 * Which tiles to repaint, and at what size, to move toward what the view
 * asks for within the budget: tiles off screen fall to `min` first, freeing
 * texels; then the tiles most short of their want grow, largest shortfall
 * first, while the budget holds. A tile is never asked to shrink below what
 * it wants. At most `perPass` repaints.
 */
export function planLod(tiles: readonly LodTile[], min: number, budgetTexels: number, perPass: number): { key: string; size: number }[] {
    let used = tiles.reduce((a, t) => a + t.size * t.size, 0);
    const jobs: { key: string; size: number }[] = [];
    // Shrink: off-screen tiles to min, and on-screen tiles bigger than they want down to it.
    const shrink = tiles
        .map((t) => ({ t, to: t.want === 0 ? min : t.want }))
        .filter(({ t, to }) => to < t.size)
        .sort((a, b) => b.t.size * b.t.size - b.to * b.to - (a.t.size * a.t.size - a.to * a.to));
    // Grow: largest shortfall first, nearest the view (biggest want) breaking ties.
    const grow = tiles.filter((t) => t.want > t.size).sort((a, b) => b.want / b.size - a.want / a.size || b.want - a.want);
    // Shrinking costs a repaint; do it only when growth needs the room, or the ground is over budget.
    const need = grow.reduce((a, t) => a + t.want * t.want - t.size * t.size, 0);
    for (const { t, to } of shrink) {
        if (jobs.length >= perPass) break;
        if (used <= budgetTexels && used + need <= budgetTexels) break;
        jobs.push({ key: t.key, size: to });
        used -= t.size * t.size - to * to;
    }
    for (const t of grow) {
        if (jobs.length >= perPass) break;
        // Grow as far as the budget allows, in powers of two.
        let to = t.want;
        while (to > t.size && used + to * to - t.size * t.size > budgetTexels) to /= 2;
        if (to <= t.size) continue;
        jobs.push({ key: t.key, size: to });
        used += to * to - t.size * t.size;
    }
    return jobs;
}
