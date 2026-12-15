// Contours: the style MapGround's shader draws them in, the blur that
// generalizes the ground first, and, for an app that wants the lines as
// geometry (a plot, an export), marching squares over a grid, one walk for
// every level at once. Pure, so a test reads it.

/** One step of a contour-interval ladder: at map scales down to 1:`maxScale`, this interval. */
export interface ContourStep {
    /** The largest scale denominator the step serves (1:24,000 is 24000). */
    maxScale: number;
    /** The interval, in the style's unit. */
    interval: number;
}

/**
 * How a ground draws its contours. Defaults are the US Topo cartographic
 * specification (USGS National Geospatial Program, Elevation): index
 * 0.504 pt in RGB 145,88,40; intermediate 0.216 pt in RGB 179,134,89; every
 * fifth contour an index. Widths are in points at the view's own scale, as
 * the sheet prints them: 1 pt is 1/72 in of screen, so a line is as fine on
 * the screen as on paper and is drawn by its coverage of a pixel.
 */
export interface ContourStyle {
    /**
     * The interval by the view's scale, finest first. The view's scale is
     * read per pixel off the ground's own size there (meters per CSS pixel,
     * at 96 px to the inch), so a parallel view has one interval and a
     * perspective generalizes with distance. Past the last step, its interval.
     */
    ladder: readonly ContourStep[];
    /** Every how many intervals an index contour falls (default 5). */
    index?: number;
    /** Length of the unit in meters (default 1). */
    unitMeters?: number;
    /** Default US Topo intermediate, `rgb(179,134,89)`. */
    color?: string;
    /** Default US Topo index, `rgb(145,88,40)`. */
    indexColor?: string;
    /**
     * Generalize the ground before contouring, as a draftsman does: a blur
     * about this many meters across (default 0). Lidar terrain wanders a few
     * centimeters, and a contour on a gentle slope wanders meters with it.
     */
    smoothMeters?: number;
    /** Line widths in points (default 0.216 and 0.504, US Topo). */
    widthPt?: number;
    indexWidthPt?: number;
    /**
     * Where the lines would crowd closer than this many screen pixels (a
     * steep mountainside), the intermediate ones fade out and the index lines
     * carry on alone. Default 3.
     */
    minSpacingPx?: number;
}

/** US Topo's contour colors and weights (points). */
export const US_TOPO_CONTOURS = Object.freeze({
    color: 'rgb(179,134,89)',
    indexColor: 'rgb(145,88,40)',
    widthPt: 0.216,
    indexWidthPt: 0.504,
});

/** Meters of the screen in one CSS pixel (96 to the inch): a view's scale is its meters per pixel over this. */
export const METERS_PER_CSS_PX = 0.0254 / 96;

/** The interval a ladder gives at a scale denominator. */
export function contourInterval(ladder: readonly ContourStep[], scale: number): number {
    for (const step of ladder) if (scale <= step.maxScale) return step.interval;
    return ladder[ladder.length - 1]?.interval ?? 0;
}

/** Every multiple of `interval` strictly inside (min, max]. */
export function contourLevels(min: number, max: number, interval: number): number[] {
    if (!(interval > 0) || !(max > min)) return [];
    const out: number[] = [];
    for (let v = Math.floor(min / interval) * interval + interval; v <= max; v += interval) out.push(v);
    return out;
}

/** Whether a level is an index contour: a multiple of `indexInterval`, within a float's slack. */
export function isIndexLevel(level: number, indexInterval: number): boolean {
    const k = level / indexInterval;
    return Math.abs(k - Math.round(k)) < 1e-6;
}

/**
 * The segments where a grid (row by row, `width` × `height`) crosses each
 * level, as flat [x0, y0, x1, y1, …] in grid units (column, row), one array
 * per level in the order given. Saddles take the cell's mean.
 */
export function contourSegments(grid: ArrayLike<number>, width: number, height: number, levels: readonly number[]): number[][] {
    const out = levels.map(() => [] as number[]);
    if (!levels.length) return out;
    for (let y = 0; y + 1 < height; y++) {
        for (let x = 0; x + 1 < width; x++) {
            const a = grid[y * width + x], b = grid[y * width + x + 1];
            const c = grid[(y + 1) * width + x + 1], d = grid[(y + 1) * width + x];
            const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
            for (let k = 0; k < levels.length; k++) {
                const L = levels[k];
                if (L <= lo || L > hi) continue;
                cell(a, b, c, d, x, y, L, out[k]);
            }
        }
    }
    return out;
}

function cell(a: number, b: number, c: number, d: number, x: number, y: number, L: number, seg: number[]): void {
    const code = (a > L ? 8 : 0) | (b > L ? 4 : 0) | (c > L ? 2 : 0) | (d > L ? 1 : 0);
    if (code === 0 || code === 15) return;
    const t = (v0: number, v1: number) => (Math.abs(v1 - v0) < 1e-12 ? 0.5 : Math.min(1, Math.max(0, (L - v0) / (v1 - v0))));
    const top = (): [number, number] => [x + t(a, b), y];
    const right = (): [number, number] => [x + 1, y + t(b, c)];
    const bottom = (): [number, number] => [x + t(d, c), y + 1];
    const left = (): [number, number] => [x, y + t(a, d)];
    const push = (p: [number, number], q: [number, number]) => seg.push(p[0], p[1], q[0], q[1]);
    switch (code) {
        case 1: case 14: push(left(), bottom()); break;
        case 2: case 13: push(bottom(), right()); break;
        case 3: case 12: push(left(), right()); break;
        case 4: case 11: push(top(), right()); break;
        case 6: case 9: push(top(), bottom()); break;
        case 7: case 8: push(left(), top()); break;
        case 5: case 10: {
            const above = (a + b + c + d) / 4 > L;
            // Code 5: b and d high. Joined through the middle when the middle is high.
            if ((code === 5) === above) { push(left(), top()); push(bottom(), right()); }
            else { push(left(), bottom()); push(top(), right()); }
            break;
        }
    }
}

/** Blur a grid in place by `passes` box filters of radius `r` cells each way (edges clamped). */
export function boxBlur(grid: Float32Array, width: number, height: number, r: number, passes = 2): void {
    if (r < 1) return;
    const tmp = new Float32Array(grid.length);
    const run = (src: Float32Array, dst: Float32Array, n: number, lines: number, at: (line: number, i: number) => number) => {
        for (let l = 0; l < lines; l++) {
            let sum = 0;
            for (let i = -r; i <= r; i++) sum += src[at(l, Math.min(n - 1, Math.max(0, i)))];
            for (let i = 0; i < n; i++) {
                dst[at(l, i)] = sum / (2 * r + 1);
                sum += src[at(l, Math.min(n - 1, i + r + 1))] - src[at(l, Math.max(0, i - r))];
            }
        }
    };
    for (let p = 0; p < passes; p++) {
        run(grid, tmp, width, height, (row, i) => row * width + i);
        run(tmp, grid, height, width, (col, i) => i * width + col);
    }
}
