// The picture laid over a terrain tile: a basemap's vector tile and any
// GeoJSON the app brings (a city's sidewalks, its pavement edges), painted
// into one square image per terrain tile. Widths are in meters on the ground,
// not pixels, because in a 3D view a street is as wide as it is.
//
// Drawn through a 2D canvas context, which the caller supplies (a test hands
// in a recorder), so this file holds the drawing rules and no DOM.

import { latToTileY, lonToTileX, tileMeters, type TileId } from './mapFrame';
import type { MvtFeature, MvtLayer, MvtValue } from './mvt';

/** One way of drawing some features. */
export interface DrapeRule {
    /** The vector tile layer (ignored for GeoJSON). */
    layer?: string;
    /** Draw a feature only if each named property holds one of the values. */
    where?: Record<string, readonly MvtValue[]>;
    /** Fill polygons with this CSS color. */
    fill?: string;
    /** Stroke lines (and polygon outlines) with this CSS color. */
    line?: string;
    /** Stroke width in meters on the ground. */
    width?: number;
    /** The narrowest a stroke is drawn, in pixels of the tile image, so a street seen from far stays a line. */
    minPx?: number;
    /** Dash pattern in meters. */
    dash?: readonly number[];
    /**
     * Draw over the ground's contours, not under them, as a printed quad
     * breaks its contours at a road. Only `MapGround` with contours reads
     * it; anywhere else the rule draws in its place in the order.
     */
    overContours?: boolean;
}

export interface DrapeStyle {
    /** The ground's own color, under everything. */
    background: string;
}

/** The parts of CanvasRenderingContext2D the drape uses. */
export interface DrapeContext {
    fillStyle: unknown;
    strokeStyle: unknown;
    lineWidth: number;
    lineCap: CanvasLineCap;
    lineJoin: CanvasLineJoin;
    fillRect(x: number, y: number, w: number, h: number): void;
    beginPath(): void;
    moveTo(x: number, y: number): void;
    lineTo(x: number, y: number): void;
    closePath(): void;
    fill(rule?: CanvasFillRule): void;
    stroke(): void;
    setLineDash(segments: number[]): void;
}

export function matches(props: Record<string, MvtValue>, where: DrapeRule['where']): boolean {
    if (!where) return true;
    for (const [k, vs] of Object.entries(where)) if (!vs.includes(props[k] ?? null)) return false;
    return true;
}

/** A GeoJSON feature the drape reads: lines and polygons, lon/lat. */
export interface GeoFeature {
    properties?: Record<string, MvtValue> | null;
    geometry: { type: string; coordinates: unknown } | null;
}

/** How one image is laid on one tile: pixels per meter, and where a lon/lat falls. */
export interface DrapeFrame {
    size: number;
    pxPerMeter: number;
    /** lon/lat to image pixel. */
    project(lon: number, lat: number): [number, number];
    /** The tile the image is laid on; lets `paintGeoJson` skip what falls outside it. */
    tile?: TileId;
}

export function drapeFrame(tile: TileId, size: number): DrapeFrame {
    return {
        size,
        pxPerMeter: size / tileMeters(tile),
        project: (lon, lat) => [(lonToTileX(lon, tile.z) - tile.x) * size, (latToTileY(lat, tile.z) - tile.y) * size],
        tile,
    };
}

function strokeOf(ctx: DrapeContext, rule: DrapeRule, f: DrapeFrame): boolean {
    if (!rule.line || !rule.width) return false;
    ctx.strokeStyle = rule.line;
    ctx.lineWidth = Math.max(rule.width * f.pxPerMeter, rule.minPx ?? 0);
    ctx.setLineDash(rule.dash ? rule.dash.map((d) => d * f.pxPerMeter) : []);
    return true;
}

function paint(ctx: DrapeContext, rule: DrapeRule, f: DrapeFrame, polygon: boolean, paths: number[][]) {
    if (!paths.length) return;
    const trace = () => {
        ctx.beginPath();
        for (const p of paths) {
            ctx.moveTo(p[0], p[1]);
            for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
            if (polygon) ctx.closePath();
        }
    };
    if (polygon && rule.fill) {
        ctx.fillStyle = rule.fill;
        trace();
        ctx.fill('evenodd');
    }
    if (strokeOf(ctx, rule, f)) {
        trace();
        ctx.stroke();
    }
}

/**
 * Paint a vector tile's layers by the rules, in rule order. `scale`, `dx` and
 * `dy` place an ancestor tile (from `overzoom`) so only the finer tile's
 * quarter fills the image.
 */
export function paintMvt(
    ctx: DrapeContext, layers: Map<string, MvtLayer>, rules: readonly DrapeRule[], f: DrapeFrame,
    place: { scale: number; dx: number; dy: number } = { scale: 1, dx: 0, dy: 0 },
): void {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const rule of rules) {
        const layer = rule.layer ? layers.get(rule.layer) : undefined;
        if (!layer) continue;
        const k = (f.size * place.scale) / layer.extent;
        const ox = place.dx * f.size, oy = place.dy * f.size;
        const pick = (feat: MvtFeature) => matches(feat.properties, rule.where);
        for (const feat of layer.features) {
            if (feat.type === 1 || !pick(feat)) continue;
            const paths = feat.geometry.map((g) => g.map((v, i) => (i % 2 ? v * k - oy : v * k - ox)));
            paint(ctx, rule, f, feat.type === 3, paths);
        }
    }
}

function lineSets(geom: GeoFeature['geometry']): { polygon: boolean; parts: number[][][] } | null {
    if (!geom) return null;
    const c = geom.coordinates;
    switch (geom.type) {
        case 'LineString': return { polygon: false, parts: [c as number[][]] };
        case 'MultiLineString': return { polygon: false, parts: c as number[][][] };
        case 'Polygon': return { polygon: true, parts: c as number[][][] };
        case 'MultiPolygon': return { polygon: true, parts: (c as number[][][][]).flat() };
        default: return null;
    }
}

/**
 * A feature read once for every tile it is painted on: its rings in Web
 * Mercator at zoom 0 (the unit square; zoom z is the same numbers times 2^z,
 * exactly, so a tile's pixels are one multiply and one subtract away), and
 * their bounds. A map ground paints the same overlay on a hundred or more
 * tiles, and projecting every vertex of every feature onto every one of them
 * was most of a city scene's load time.
 */
interface PreparedFeature {
    polygon: boolean;
    parts: Float64Array[];
    minX: number; minY: number; maxX: number; maxY: number;
}

// Keyed by the feature object: features handed to the drape are read, never changed.
const prepared = new WeakMap<GeoFeature, PreparedFeature | null>();

function prepare(feat: GeoFeature): PreparedFeature | null {
    const hit = prepared.get(feat);
    if (hit !== undefined) return hit;
    const s = lineSets(feat.geometry);
    let out: PreparedFeature | null = null;
    if (s) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        const parts = s.parts.map((ring) => {
            const a = new Float64Array(ring.length * 2);
            for (let i = 0; i < ring.length; i++) {
                const x = lonToTileX(ring[i][0], 0), y = latToTileY(ring[i][1], 0);
                a[i * 2] = x; a[i * 2 + 1] = y;
                if (x < minX) minX = x; if (x > maxX) maxX = x;
                if (y < minY) minY = y; if (y > maxY) maxY = y;
            }
            return a;
        });
        out = { polygon: s.polygon, parts, minX, minY, maxX, maxY };
    }
    prepared.set(feat, out);
    return out;
}

/** The widest a rule's stroke is drawn, in image pixels (0 for a fill alone). */
function strokePx(rule: DrapeRule, f: DrapeFrame): number {
    return rule.line && rule.width ? Math.max(rule.width * f.pxPerMeter, rule.minPx ?? 0) : 0;
}

/**
 * Paint GeoJSON features (lon/lat) by the rules; a rule's `layer` is ignored.
 * On a frame that names its tile, a feature whose bounds (widened by the
 * stroke) miss the tile is skipped without being projected.
 */
export function paintGeoJson(ctx: DrapeContext, features: readonly GeoFeature[], rules: readonly DrapeRule[], f: DrapeFrame): void {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const t = f.tile;
    for (const rule of rules) {
        if (!t) {
            for (const feat of features) {
                if (!matches(feat.properties ?? {}, rule.where)) continue;
                const s = lineSets(feat.geometry);
                if (!s) continue;
                const paths = s.parts.map((ring) => ring.flatMap(([lon, lat]) => f.project(lon, lat)));
                paint(ctx, rule, f, s.polygon, paths);
            }
            continue;
        }
        const n = 2 ** t.z, size = f.size;
        // The tile in zoom-0 units, widened by half the stroke (and a pixel for antialiasing).
        const pad = (strokePx(rule, f) / 2 + 1) / size / n;
        const x0 = t.x / n - pad, x1 = (t.x + 1) / n + pad, y0 = t.y / n - pad, y1 = (t.y + 1) / n + pad;
        for (const feat of features) {
            const p = prepare(feat);
            if (!p || p.maxX < x0 || p.minX > x1 || p.maxY < y0 || p.minY > y1) continue;
            if (!matches(feat.properties ?? {}, rule.where)) continue;
            const paths = p.parts.map((a) => {
                const out = new Array<number>(a.length);
                for (let i = 0; i < a.length; i += 2) {
                    out[i] = (a[i] * n - t.x) * size;
                    out[i + 1] = (a[i + 1] * n - t.y) * size;
                }
                return out;
            });
            paint(ctx, rule, f, p.polygon, paths);
        }
    }
}
