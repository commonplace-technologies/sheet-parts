// The map's ground in 3D View's world: where a longitude and latitude stand in
// the view's meters, which web-map tiles cover a stretch of ground, and what
// height a terrain tile's pixel holds. Pure, no three.js, so a test reads it.
//
// The world is the house's: X east, Y north, Z up, in meters, about an origin
// the app names (a town's center, a tileset's root). Away from that origin
// the ground is laid flat on a plane tangent to the earth there, so a site a
// few kilometers across is true to the centimeter and the mountains 25 km out
// stand some 50 m lower than the earth would hold them: a map, not a globe.

const A = 6378137;                 // WGS 84 semi-major axis, m
const E2 = 0.00669437999014;       // first eccentricity squared
const WEB_MERCATOR_EXTENT = 2 * Math.PI * A;

import type { Vec3 } from './orbitCamera';

/** Where the world's origin stands on the earth. */
export interface MapOrigin {
    lon: number;
    lat: number;
    /** The height that is z = 0, in the terrain's own datum. */
    height: number;
}

/** A local east-north-up frame at an origin: lon/lat/height to world meters and back. */
export interface LocalFrame {
    readonly origin: MapOrigin;
    toWorld(lon: number, lat: number, height?: number): Vec3;
    toLonLat(x: number, y: number): [number, number];
    /** Meters along the ground per degree of longitude and of latitude at the origin. */
    readonly metersPerDegree: [number, number];
}

export function localFrame(origin: MapOrigin): LocalFrame {
    const phi = (origin.lat * Math.PI) / 180;
    const s = Math.sin(phi);
    const w = Math.sqrt(1 - E2 * s * s);
    const N = A / w;                       // prime vertical radius
    const M = (A * (1 - E2)) / (w * w * w); // meridional radius
    const mx = (N * Math.cos(phi) * Math.PI) / 180;
    const my = (M * Math.PI) / 180;
    return {
        origin,
        metersPerDegree: [mx, my],
        toWorld: (lon, lat, height = origin.height) => [(lon - origin.lon) * mx, (lat - origin.lat) * my, height - origin.height],
        toLonLat: (x, y) => [origin.lon + x / mx, origin.lat + y / my],
    };
}

/** A web-map tile, `{z}/{x}/{y}`, y counting down from the north. */
export interface TileId {
    z: number;
    x: number;
    y: number;
}

export function tileKey(t: TileId): string {
    return `${t.z}/${t.x}/${t.y}`;
}

export function lonToTileX(lon: number, z: number): number {
    return ((lon + 180) / 360) * 2 ** z;
}

export function latToTileY(lat: number, z: number): number {
    const r = (lat * Math.PI) / 180;
    return ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** z;
}

export function tileXToLon(x: number, z: number): number {
    return (x / 2 ** z) * 360 - 180;
}

export function tileYToLat(y: number, z: number): number {
    return (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
}

/** A tile's bounds: west, south, east, north, in degrees. */
export function tileBounds({ z, x, y }: TileId): [number, number, number, number] {
    return [tileXToLon(x, z), tileYToLat(y + 1, z), tileXToLon(x + 1, z), tileYToLat(y, z)];
}

/** Ground meters across a tile at its own latitude. */
export function tileMeters({ z, y }: TileId): number {
    const lat = tileYToLat(y + 0.5, z);
    return (WEB_MERCATOR_EXTENT * Math.cos((lat * Math.PI) / 180)) / 2 ** z;
}

/** Every tile at zoom z touching a lon/lat box (west, south, east, north). */
export function tilesInBox(box: readonly [number, number, number, number], z: number): TileId[] {
    const [w, s, e, n] = box;
    const x0 = Math.floor(lonToTileX(w, z)), x1 = Math.floor(lonToTileX(e, z) - 1e-9);
    const y0 = Math.floor(latToTileY(n, z)), y1 = Math.floor(latToTileY(s, z) - 1e-9);
    const out: TileId[] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y });
    return out;
}

function intersects(a: readonly number[], b: readonly number[]): boolean {
    return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}

/** A stretch of ground and the finest tiles it is drawn from. */
export interface MapLevel {
    /** West, south, east, north, in degrees. */
    box: [number, number, number, number];
    /** The zoom of the tiles that cover it. */
    zoom: number;
}

/**
 * The tiles that draw a ground of nested levels, coarse to fine: the first
 * level's box at its zoom, and every tile that a finer level's box touches
 * split into its four children until it reaches that level's zoom. The tiles
 * returned do not overlap and leave no hole.
 */
export function groundTiles(levels: readonly MapLevel[]): TileId[] {
    if (!levels.length) return [];
    const [first, ...finer] = levels;
    const out: TileId[] = [];
    const visit = (t: TileId) => {
        const b = tileBounds(t);
        const wants = finer.filter((l) => l.zoom > t.z && intersects(b, l.box));
        if (!wants.length) return void out.push(t);
        for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) visit({ z: t.z + 1, x: 2 * t.x + dx, y: 2 * t.y + dy });
    };
    for (const t of tilesInBox(first.box, first.zoom)) visit(t);
    return out;
}

/** Fill `{z}`, `{x}` and `{y}` in a tile URL template. */
export function tileUrl(template: string, t: TileId): string {
    return template.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y));
}

/** A Terrarium-encoded pixel's height in meters (Mapzen's encoding: r·256 + g + b/256 − 32768). */
export function terrariumHeight(r: number, g: number, b: number): number {
    return r * 256 + g + b / 256 - 32768;
}

/** Decode Terrarium RGBA pixels into heights, row by row from the north. */
export function decodeTerrarium(rgba: ArrayLike<number>, width: number, height: number): Float32Array {
    const out = new Float32Array(width * height);
    for (let i = 0; i < out.length; i++) out[i] = terrariumHeight(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2]);
    return out;
}

/** Bilinear height at fractional pixel (u, v) of a grid, edges clamped; pixel centers at +0.5. */
export function sampleGrid(grid: Float32Array, width: number, height: number, u: number, v: number): number {
    const fx = Math.min(Math.max(u - 0.5, 0), width - 1), fy = Math.min(Math.max(v - 0.5, 0), height - 1);
    const x0 = Math.min(Math.floor(fx), width - 2), y0 = Math.min(Math.floor(fy), height - 2);
    const ax = fx - x0, ay = fy - y0;
    const i = y0 * width + x0;
    return grid[i] * (1 - ax) * (1 - ay) + grid[i + 1] * ax * (1 - ay) + grid[i + width] * (1 - ax) * ay + grid[i + width + 1] * ax * ay;
}

/**
 * The vector tile that holds the ground of a (possibly finer) tile, when the
 * vector source stops at `maxZoom`: the ancestor at that zoom, and where in it
 * the finer tile lies, as a scale and an offset in tile units.
 */
export function overzoom(t: TileId, maxZoom: number): { source: TileId; scale: number; dx: number; dy: number } {
    if (t.z <= maxZoom) return { source: t, scale: 1, dx: 0, dy: 0 };
    const k = 2 ** (t.z - maxZoom);
    const source = { z: maxZoom, x: Math.floor(t.x / k), y: Math.floor(t.y / k) };
    return { source, scale: k, dx: t.x - source.x * k, dy: t.y - source.y * k };
}
