// Street names laid flat on the ground along the street, as the 2010 Google
// 3D sheet set them: where each name goes. Pure, so tested and re-exported
// from `index.ts`; `streetLabelMeshes.ts` draws them (three.js).
//
// A street map cuts a street at every intersection, so a name's pieces are
// first joined back into straight runs; a label goes on each run long enough
// to hold it, longest first, and the same name repeats no closer than
// `spacing`. Ported from the city repo's NYC view (`src/labels.js`).

/** A named street: its centerline in world meters as flat xy pairs, and its width. */
export interface NamedStreet {
    name: string;
    /** Centerline, x0, y0, x1, y1, ... (world meters). */
    pts: readonly number[];
    /** Carriageway width, m. */
    width: number;
}

export interface StreetLabelOptions {
    /** The nearest the same name repeats, m. Default 420. */
    spacing?: number;
    /** A run stays straight while each piece turns less than this, degrees. Default 8. */
    straightDeg?: number;
    /** Letter height from the street's widest piece: `max(minHeight, width * heightPerWidth)`. Defaults 12 and 1. */
    minHeight?: number;
    heightPerWidth?: number;
    /** How much longer than the label a run must be. Default 1.15. */
    room?: number;
}

/** One label: its name, center, angle (rad, kept reading left to right) and letter height, m. */
export interface StreetLabel {
    name: string;
    x: number;
    y: number;
    angle: number;
    height: number;
}

export interface Run {
    a: [number, number];
    b: [number, number];
    len: number;
}

/** Greedily chain segments end to end while the direction holds (ends meet to the meter). */
export function joinRuns(segs: readonly (readonly number[])[], straightDeg = 8): Run[] {
    const straight = Math.cos((straightDeg * Math.PI) / 180);
    const key = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;
    const at = new Map<string, number[]>();
    segs.forEach((s, i) => {
        for (const k of [key(s[0], s[1]), key(s[2], s[3])]) {
            const l = at.get(k);
            if (l) l.push(i); else at.set(k, [i]);
        }
    });
    const used = new Set<number>(), runs: Run[] = [];
    const dir = (s: readonly number[]) => {
        const dx = s[2] - s[0], dy = s[3] - s[1], L = Math.hypot(dx, dy) || 1;
        return [dx / L, dy / L];
    };
    for (let i = 0; i < segs.length; i++) {
        if (used.has(i)) continue;
        used.add(i);
        const d0 = dir(segs[i]);
        const extend = (end: [number, number]): [number, number] => {
            for (;;) {
                const next = (at.get(key(end[0], end[1])) ?? []).find((j) => !used.has(j));
                if (next === undefined) return end;
                const s = segs[next], d = dir(s);
                if (Math.abs(d[0] * d0[0] + d[1] * d0[1]) < straight) return end;
                used.add(next);
                end = key(s[0], s[1]) === key(end[0], end[1]) ? [s[2], s[3]] : [s[0], s[1]];
            }
        };
        const b = extend([segs[i][2], segs[i][3]]);
        const a = extend([segs[i][0], segs[i][1]]);
        runs.push({ a, b, len: Math.hypot(b[0] - a[0], b[1] - a[1]) });
    }
    return runs;
}

/**
 * Where each street's name goes. `measure(name, height)` gives a label's
 * length in meters at a letter height (the drawing side knows its font).
 */
export function placeStreetLabels(streets: readonly NamedStreet[], measure: (name: string, height: number) => number, opts: StreetLabelOptions = {}): StreetLabel[] {
    const { spacing = 420, straightDeg = 8, minHeight = 12, heightPerWidth = 1, room = 1.15 } = opts;
    const byName = new Map<string, { width: number; segs: number[][] }>();
    for (const s of streets) {
        if (!s.name) continue;
        let e = byName.get(s.name);
        if (!e) byName.set(s.name, (e = { width: s.width, segs: [] }));
        e.width = Math.max(e.width, s.width);
        for (let i = 0; i + 3 < s.pts.length; i += 2) e.segs.push([s.pts[i], s.pts[i + 1], s.pts[i + 2], s.pts[i + 3]]);
    }
    const out: StreetLabel[] = [];
    for (const [name, { width, segs }] of byName) {
        const runs = joinRuns(segs, straightDeg).sort((p, q) => q.len - p.len);
        const height = Math.max(minHeight, width * heightPerWidth);
        const length = measure(name, height);
        const placed: [number, number][] = [];
        for (const run of runs) {
            if (run.len < length * room) break;
            const x = (run.a[0] + run.b[0]) / 2, y = (run.a[1] + run.b[1]) / 2;
            if (placed.some(([px, py]) => Math.hypot(px - x, py - y) < spacing)) continue;
            let angle = Math.atan2(run.b[1] - run.a[1], run.b[0] - run.a[0]);
            if (angle > Math.PI / 2) angle -= Math.PI; else if (angle < -Math.PI / 2) angle += Math.PI;
            out.push({ name, x, y, angle, height });
            placed.push([x, y]);
        }
    }
    return out;
}
