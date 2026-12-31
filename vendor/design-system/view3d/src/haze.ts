/**
 * Distance haze for a map scene: the world fades to a color with distance,
 * as air does, so the far ground stops shimmering and the edge of the data
 * is lost in it instead of ending at a cliff against the page. Pure: the
 * stage turns this into the scene's linear fog on every frame.
 */

export interface HazeOptions {
    /** What the far world fades to, usually the page or the sheet's paper. */
    color: string | number;
    /** Where the haze begins, in eye-to-target distances (default 1.2). */
    start?: number;
    /** Where the world is gone, in eye-to-target distances (default 4). */
    end?: number;
}

export const HAZE_START = 1.2;
export const HAZE_END = 4;

/**
 * The fog's near and far, in scene units of depth from the eye, for an eye
 * `distance` from what it looks at. Scaled by that distance, so a view from
 * overhead (everything about as far as the target) stays clear and a low,
 * grazing view fades toward its horizon, at every zoom.
 */
export function hazeRange(distance: number, opts: Pick<HazeOptions, 'start' | 'end'> = {}): { near: number; far: number } {
    const start = Math.max(0, opts.start ?? HAZE_START);
    const end = Math.max(start + 1e-3, opts.end ?? HAZE_END);
    const d = Math.max(distance, 1e-6);
    return { near: start * d, far: end * d };
}
