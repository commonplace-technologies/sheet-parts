// The few things 3D View reads from a 3D Tiles 1.1 tileset (OGC 22-025r4):
// where its local east-north-up frame stands on the earth, and each content's
// URI and transform inside that frame. Pure, no three.js, so a test reads it.
//
// A tileset small enough to load whole (a town's buildings, a few tens of
// megabytes) is all this serves: there is no screen-space-error traversal,
// every tile with content is drawn. A tileset that needs refinement wants a
// streaming reader behind the same `loadTileset` signature.

import type { MapOrigin } from './mapFrame';

export interface TileContent {
    /** Absolute URL of the content (a .glb). */
    uri: string;
    /** Column-major 4x4: content frame to the root's local ENU frame. */
    transform: number[];
}

export interface TilesetIndex {
    /** Where the root's ENU frame stands: `asset.extras.origin`, or read off the root transform. */
    origin: MapOrigin;
    /** The height datum the origin's height is in (`asset.extras.heightDatum`), 'ellipsoid' if unsaid. */
    heightDatum: string;
    contents: TileContent[];
    /** `asset.extras` as written, for an app's own keys. */
    extras: Record<string, unknown>;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Column-major 4x4 product a * b. */
export function mat4Multiply(a: readonly number[], b: readonly number[]): number[] {
    const o = new Array<number>(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
}

const A = 6378137;
const E2 = 0.00669437999014;

/** WGS 84 ECEF to longitude, latitude (degrees) and ellipsoid height (Bowring, sub-millimeter at the surface). */
export function ecefToLonLatHeight(x: number, y: number, z: number): [number, number, number] {
    const b = A * Math.sqrt(1 - E2);
    const ep2 = (A * A - b * b) / (b * b);
    const p = Math.hypot(x, y);
    const th = Math.atan2(z * A, p * b);
    const lat = Math.atan2(z + ep2 * b * Math.sin(th) ** 3, p - E2 * A * Math.cos(th) ** 3);
    const s = Math.sin(lat);
    const N = A / Math.sqrt(1 - E2 * s * s);
    return [(Math.atan2(y, x) * 180) / Math.PI, (lat * 180) / Math.PI, p / Math.cos(lat) - N];
}

interface RawTile {
    transform?: number[];
    content?: { uri?: string; url?: string };
    contents?: { uri: string }[];
    children?: RawTile[];
}

/**
 * Read a tileset whose root transform places an east-north-up frame, as a
 * city tileset's does. The origin is `asset.extras.origin` when the writer
 * gave one (its height then in `heightDatum`, so it meets the terrain's), or
 * the root transform's translation read back to the ellipsoid.
 */
export function readTileset(json: unknown, baseUrl: string): TilesetIndex {
    const t = json as { asset?: { version?: string; extras?: Record<string, unknown> }; root?: RawTile };
    if (!t?.asset || !t.root) throw new Error('Not a 3D Tiles tileset');
    const extras = t.asset.extras ?? {};
    let origin = extras.origin as MapOrigin | undefined;
    let heightDatum = typeof extras.heightDatum === 'string' ? extras.heightDatum : 'ellipsoid';
    if (!origin || ![origin.lon, origin.lat, origin.height].every(Number.isFinite)) {
        const m = t.root.transform;
        if (!m) throw new Error('Tileset has no origin: no asset.extras.origin and no root transform');
        const [lon, lat, height] = ecefToLonLatHeight(m[12], m[13], m[14]);
        origin = { lon, lat, height };
        heightDatum = 'ellipsoid';
    }
    const contents: TileContent[] = [];
    const walk = (tile: RawTile, parent: number[], isRoot: boolean) => {
        // The root's own transform is the ENU-to-ECEF placement; below it, frames compose.
        const here = isRoot ? IDENTITY : mat4Multiply(parent, tile.transform ?? IDENTITY);
        const uris = tile.contents?.map((c) => c.uri) ?? (tile.content ? [tile.content.uri ?? tile.content.url ?? ''] : []);
        for (const uri of uris) if (uri) contents.push({ uri: new URL(uri, baseUrl).href, transform: here });
        for (const child of tile.children ?? []) walk(child, here, false);
    };
    walk(t.root, IDENTITY, true);
    return { origin, heightDatum, contents, extras };
}
