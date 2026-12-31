/**
 * The ground of a map in 3D View: terrain from a web-map tile pyramid, with
 * a street map and the app's own GeoJSON painted over it. It is a three.js
 * object the app puts in `stage.content`; under `setSun` it is lit, takes the
 * buildings' shadows and casts its own (a ridge darkens the valley behind it).
 *
 * ```ts
 * const frame = localFrame({ lon: -105.998, lat: 38.534, height: 2140 });
 * const ground = new MapGround({
 *   frame,
 *   levels: [{ box: valley, zoom: 11 }, { box: town, zoom: 15 }],
 *   terrain: { url: '/terrain/{z}/{x}/{y}.webp', maxZoom: 15 },
 *   basemap: { url: tilesTemplate, maxZoom: 14, rules: STREETS },
 *   overlays: [{ features: sidewalks, rules: [{ line: '#fff', width: 1.5 }] }],
 *   style: { background: '#e7e3da' },
 * });
 * stage.content.add(ground.group);
 * await ground.ready; stage.requestDraw();
 * ```
 *
 * Import it by its own path, as `stage.ts`: it needs three.js. The terrain
 * must be Terrarium-encoded, in the frame's height datum. Neighboring tiles
 * of different zooms meet at a skirt, a short wall hanging from every tile's
 * edge, so a seam never opens a hole.
 */
import {
    BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Vector2, Vector3, Group, LinearMipmapLinearFilter, Mesh, MeshLambertMaterial, SRGBColorSpace,
    type Camera, type WebGLRenderer,
} from 'three';
import { planLod, texelsFor, type GroundLod } from './groundLod';
import { paintGeoJson, paintMvt, drapeFrame, type DrapeContext, type DrapeRule, type DrapeStyle, type GeoFeature } from './drape';
import {
    decodeTerrarium, groundTiles, overzoom, sampleGrid, tileKey, tileMeters, tileUrl, tileXToLon, tileYToLat, lonToTileX, latToTileY,
    type MapLevel, type LocalFrame, type TileId,
} from './mapFrame';
import { readMvt } from './mvt';
import { boxBlur, METERS_PER_CSS_PX, US_TOPO_CONTOURS, type ContourStyle } from './contours';

export interface MapGroundOptions {
    frame: LocalFrame;
    /** Nested stretches of ground, coarse first (see `groundTiles`). */
    levels: MapLevel[];
    /**
     * A Terrarium tile pyramid, in the frame's height datum. Without one the
     * ground is flat at the frame origin's height: a city sheet on level
     * ground keeps the drape, contours off, and the shadows.
     */
    terrain?: { url: string; maxZoom: number } | null;
    /**
     * A vector basemap: a tile URL template, its deepest zoom, and how to draw
     * it. Rules (here and in `overlays`) marked `overContours` are painted on
     * a layer of their own that the shader lays over the contours.
     */
    basemap?: { url: string; maxZoom: number; rules: DrapeRule[] } | null;
    /** The app's own lines and areas, drawn over the basemap in order. */
    overlays?: { features: readonly GeoFeature[]; rules: DrapeRule[] }[];
    style: DrapeStyle;
    /**
     * Contour lines from the terrain, drawn by the ground's shader from each
     * point's (generalized) height, so they keep one width on the screen at
     * every distance and run unbroken across tiles of different zooms. Under
     * the app's own objects; over the draped map.
     */
    contours?: ContourStyle | null;
    /** Grid cells along a tile's side. Default 64. */
    segments?: number;
    /** Image size for a tile at the deepest level, and below it. Default 1024 and 512. With `lod`, the most a tile gets. */
    textureSize?: { finest: number; other: number };
    /**
     * Size each tile's image to the pixels it covers on screen, within a
     * texel budget (`groundLod.ts`): every tile is first painted at `lod.min`
     * and repainted sharper as a view comes close, softer as it leaves. Off
     * when omitted: every tile at its `textureSize`, painted once.
     */
    lod?: GroundLod | null;
    /** Called after the ground repaints tiles on its own (`lod`), so the app can draw again. */
    onChange?: () => void;
    /** How far the skirts hang, in meters. Default 30. */
    skirt?: number;
    fetchImpl?: typeof fetch;
}

interface TerrainGrid {
    tile: TileId;
    heights: Float32Array;
    width: number;
    height: number;
    /** The window of the grid this tile covers, when it was read from an ancestor. */
    scale: number;
    dx: number;
    dy: number;
}

export class MapGround {
    readonly group = new Group();
    readonly ready: Promise<void>;
    private readonly grids = new Map<string, TerrainGrid>();
    private readonly textures: CanvasTexture[] = [];
    private readonly materials: MeshLambertMaterial[] = [];
    private readonly geometries: BufferGeometry[] = [];
    private readonly finest: number;
    private readonly mvtCache = new Map<string, Promise<ReturnType<typeof readMvt> | null>>();
    /** Each tile's mesh and its image's size, and what the view last asked of it (`lod`). */
    private readonly tiles = new Map<string, LodEntry>();
    private lodTimer: ReturnType<typeof setTimeout> | null = null;
    private lodBusy = false;
    private disposed = false;

    private readonly opts: MapGroundOptions;
    /** The renderer's device pixels per CSS pixel, for the contours' widths and scale. */
    private readonly pixelRatio = { value: 1 };

    constructor(opts: MapGroundOptions) {
        this.opts = opts;
        this.group.name = 'map-ground';
        this.finest = Math.max(...opts.levels.map((l) => l.zoom));
        this.ready = this.build();
    }

    /** The ground's height (world z) under a world point, or null off the ground. */
    heightAt(x: number, y: number): number | null {
        const [lon, lat] = this.opts.frame.toLonLat(x, y);
        for (let z = this.finest; z >= 0; z--) {
            const t = { z, x: Math.floor(lonToTileX(lon, z)), y: Math.floor(latToTileY(lat, z)) };
            const g = this.grids.get(tileKey(t));
            if (!g) continue;
            const u = (lonToTileX(lon, z) - t.x + g.dx) / g.scale, v = (latToTileY(lat, z) - t.y + g.dy) / g.scale;
            return sampleGrid(g.heights, g.width, g.height, u * g.width, v * g.height) - this.opts.frame.origin.height;
        }
        return null;
    }

    dispose(): void {
        this.disposed = true;
        if (this.lodTimer) clearTimeout(this.lodTimer);
        for (const t of this.textures) t.dispose();
        for (const m of this.materials) m.dispose();
        for (const g of this.geometries) g.dispose();
        this.group.clear();
    }

    private async build(): Promise<void> {
        const tiles = groundTiles(this.opts.levels);
        const terrainCache = new Map<string, Promise<{ heights: Float32Array; width: number; height: number } | null>>();
        const { terrain } = this.opts;
        const flat = { heights: new Float32Array(4).fill(this.opts.frame.origin.height), width: 2, height: 2 };
        await Promise.all(tiles.map(async (t) => {
            const oz = overzoom(t, terrain ? terrain.maxZoom : t.z);
            const key = tileKey(oz.source);
            if (terrain && !terrainCache.has(key)) terrainCache.set(key, this.loadTerrain(terrain.url, oz.source));
            const dem = terrain ? await terrainCache.get(key)! : flat;
            if (!dem) return;
            const grid: TerrainGrid = { tile: t, ...dem, scale: oz.scale, dx: oz.dx, dy: oz.dy };
            this.grids.set(tileKey(t), grid);
            const size = this.opts.lod ? this.lodMin() : this.maxSize(t);
            const { base, overContours } = await this.paint(t, size);
            const mesh = this.mesh(grid, base, overContours);
            this.tiles.set(tileKey(t), { tile: t, mesh, size, want: 0, seenAt: -Infinity, corners: corners(mesh) });
            this.group.add(mesh);
        }));
    }

    private async loadTerrain(url: string, t: TileId) {
        const f = this.opts.fetchImpl ?? fetch;
        try {
            const res = await f(tileUrl(url, t));
            if (!res.ok) return null;
            const bmp = await createImageBitmap(await res.blob());
            const c = makeCanvas(bmp.width, bmp.height);
            const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
            ctx.drawImage(bmp, 0, 0);
            const px = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
            return { heights: decodeTerrarium(px, bmp.width, bmp.height), width: bmp.width, height: bmp.height };
        } catch {
            return null;
        }
    }

    /** The largest image a tile gets: its level's `textureSize`. */
    private maxSize(t: TileId): number {
        const { textureSize = { finest: 1024, other: 512 } } = this.opts;
        return t.z >= this.finest ? textureSize.finest : textureSize.other;
    }

    private lodMin(): number {
        return this.opts.lod?.min ?? 256;
    }

    private async paint(t: TileId, size: number): Promise<{ base: CanvasTexture; overContours: boolean }> {
        const { basemap, overlays = [], style, contours } = this.opts;
        const mvtCache = this.mvtCache;
        const frame = drapeFrame(t, size);
        // Without contours there is nothing to lay a rule over: every rule draws in its order.
        const split = !!contours && hasOverContours(basemap?.rules, overlays);
        const under = (rules: DrapeRule[]) => (split ? rules.filter((r) => !r.overContours) : rules);
        const over = (rules: DrapeRule[]) => rules.filter((r) => r.overContours);
        let layers: ReturnType<typeof readMvt> | null = null;
        let oz: ReturnType<typeof overzoom> | null = null;
        if (basemap) {
            oz = overzoom(t, basemap.maxZoom);
            const key = tileKey(oz.source);
            if (!mvtCache.has(key)) mvtCache.set(key, this.loadMvt(basemap.url, oz.source));
            layers = await mvtCache.get(key)!;
        }
        const draw = (ctx: DrapeContext, pick: (rules: DrapeRule[]) => DrapeRule[]) => {
            if (basemap && layers && oz) paintMvt(ctx, layers, pick(basemap.rules), frame, oz);
            for (const o of overlays) paintGeoJson(ctx, o.features, pick(o.rules), frame);
        };
        const canvas = makeCanvas(size, size);
        const ctx = canvas.getContext('2d') as unknown as DrapeContext & CanvasRenderingContext2D;
        ctx.fillStyle = style.background;
        ctx.fillRect(0, 0, size, size);
        draw(ctx, under);
        if (split) {
            // The rules over the contours go on the same image, last, and say
            // where they are in its alpha: the shader keeps the contours out
            // of a pixel by how far its alpha falls toward OVER_ALPHA. One
            // texture a tile rather than two, so a road or a lake that breaks
            // the lines costs no GPU memory.
            draw(ctx, over);
            const mask = makeCanvas(size, size);
            const m = mask.getContext('2d') as unknown as DrapeContext & CanvasRenderingContext2D;
            draw(m, (rules) => over(rules).map(asMask));
            ctx.globalCompositeOperation = 'destination-out';
            ctx.globalAlpha = 1 - OVER_ALPHA;
            ctx.drawImage(mask as CanvasImageSource, 0, 0);
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 1;
        }
        return { base: this.texture(canvas), overContours: split };
    }

    private texture(canvas: HTMLCanvasElement | OffscreenCanvas): CanvasTexture {
        const tex = new CanvasTexture(canvas as HTMLCanvasElement);
        tex.colorSpace = SRGBColorSpace;
        tex.minFilter = LinearMipmapLinearFilter;
        tex.anisotropy = 8;
        this.textures.push(tex);
        return tex;
    }

    /** Heights at a tile's (n+1)² vertices in the contour unit, generalized over `smoothMeters`. */
    private contourHeights(g: TerrainGrid, n: number, c: ContourStyle): Float32Array {
        const unit = c.unitMeters ?? 1;
        const r = Math.round((c.smoothMeters ?? 0) / 2 / (tileMeters(g.tile) / n));
        const m = n + 1 + 2 * r;
        const wide = new Float32Array(m * m);
        for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
            const u = ((i - r) / n + g.dx) / g.scale, v = ((j - r) / n + g.dy) / g.scale;
            wide[j * m + i] = sampleGrid(g.heights, g.width, g.height, u * g.width, v * g.height) / unit;
        }
        boxBlur(wide, m, m, r);
        const out = new Float32Array((n + 1) * (n + 1));
        for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) out[j * (n + 1) + i] = wide[(j + r) * m + i + r];
        return out;
    }

    private async loadMvt(url: string, t: TileId) {
        const f = this.opts.fetchImpl ?? fetch;
        try {
            const res = await f(tileUrl(url, t));
            return res.ok ? readMvt(await res.arrayBuffer()) : null;
        } catch {
            return null;
        }
    }

    /** What the view asks of a tile this frame: an image as many texels a side as the pixels its longest side covers. */
    private observe(key: string, renderer: WebGLRenderer, camera: Camera): void {
        const e = this.tiles.get(key);
        if (!e) return;
        renderer.getSize(SIZE);
        const ratio = renderer.getPixelRatio();
        const s = e.corners.map((c) => c.clone().applyMatrix4(e.mesh.matrixWorld).project(camera));
        const behind = s.some((p) => p.z > 1 || p.z < -1);
        const px = (a: Vector3, b: Vector3) => Math.hypot(((a.x - b.x) * SIZE.x) / 2, ((a.y - b.y) * SIZE.y) / 2) * ratio;
        const span = behind ? Infinity : Math.max(px(s[0], s[1]), px(s[0], s[2]), px(s[3], s[1]), px(s[3], s[2]));
        e.want = texelsFor(span, this.lodMin(), this.maxSize(e.tile));
        e.seenAt = now();
        if (e.want !== e.size) this.scheduleLod();
    }

    private scheduleLod(): void {
        if (this.lodTimer || this.lodBusy || this.disposed) return;
        this.lodTimer = setTimeout(() => { this.lodTimer = null; void this.refine(); }, 150);
    }

    /** Repaint the tiles the plan names, then ask for a draw; again while the view still wants more. */
    private async refine(): Promise<void> {
        const lod = this.opts.lod;
        if (!lod || this.disposed) return;
        this.lodBusy = true;
        try {
            // On screen means drawn in the latest frame: a culled tile is not drawn and keeps its old stamp.
            const latest = Math.max(...[...this.tiles.values()].map((e) => e.seenAt));
            const view = [...this.tiles.entries()].map(([key, e]) => ({ key, size: e.size, want: e.seenAt >= latest - 100 ? e.want : 0 }));
            const jobs = planLod(view, this.lodMin(), (lod.budgetMegatexels ?? 48) * 1e6, lod.perPass ?? 8);
            await Promise.all(jobs.map(async ({ key, size }) => {
                const e = this.tiles.get(key)!;
                const { base } = await this.paint(e.tile, size);
                if (this.disposed) { base.dispose(); return; }
                const mat = e.mesh.material as MeshLambertMaterial;
                const old = mat.map;
                mat.map = base;
                if (old) { old.dispose(); const i = this.textures.indexOf(old as CanvasTexture); if (i >= 0) this.textures.splice(i, 1); }
                e.size = size;
            }));
            if (jobs.length && !this.disposed) this.opts.onChange?.();
            if (jobs.length >= (lod.perPass ?? 8)) { this.lodBusy = false; this.scheduleLod(); }
        } finally {
            this.lodBusy = false;
        }
    }

    private mesh(g: TerrainGrid, texture: CanvasTexture, overContours = false): Mesh {
        const n = this.opts.segments ?? 64, skirt = this.opts.skirt ?? 30;
        const { frame } = this.opts;
        const { z, x, y } = g.tile;
        const verts = (n + 1) * (n + 1);
        // The grid, then each skirt's own top and bottom rows: a skirt shares no
        // vertex with the grid, so its walls never bend the ground's normals.
        const total = verts + 8 * (n + 1);
        const pos = new Float32Array(total * 3);
        const uv = new Float32Array(total * 2);
        const contourZ = this.opts.contours ? new Float32Array(total) : null;
        const smooth = contourZ ? this.contourHeights(g, n, this.opts.contours!) : null;
        const heightAt = (i: number, j: number) => {
            const u = (i / n + g.dx) / g.scale, v = (j / n + g.dy) / g.scale;
            return sampleGrid(g.heights, g.width, g.height, u * g.width, v * g.height);
        };
        let k = 0;
        const put = (i: number, j: number, drop: number) => {
            const lon = tileXToLon(x + i / n, z), lat = tileYToLat(y + j / n, z);
            const p = frame.toWorld(lon, lat, heightAt(i, j) - drop);
            pos.set(p, k * 3);
            uv.set([i / n, 1 - j / n], k * 2);
            if (contourZ && smooth) contourZ[k] = smooth[j * (n + 1) + i];
            return k++;
        };
        for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) put(i, j, 0);
        const idx: number[] = [];
        const at = (i: number, j: number) => j * (n + 1) + i;
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
            const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
            idx.push(a, d, b, b, d, c); // counterclockwise from above: y runs south as j grows
        }
        // Skirts: each edge's vertices twice more, at the edge and lowered, stitched together.
        const edges: [number, number][][] = [
            Array.from({ length: n + 1 }, (_, i) => [i, 0]),
            Array.from({ length: n + 1 }, (_, j) => [n, j]),
            Array.from({ length: n + 1 }, (_, i) => [n - i, n]),
            Array.from({ length: n + 1 }, (_, j) => [0, n - j]),
        ];
        for (const e of edges) {
            const top = e.map(([i, j]) => put(i, j, 0));
            const low = e.map(([i, j]) => put(i, j, skirt));
            for (let s = 0; s < n; s++) idx.push(top[s], top[s + 1], low[s], top[s + 1], low[s + 1], low[s]);
        }
        const geo = new BufferGeometry();
        geo.setAttribute('position', new BufferAttribute(pos, 3));
        geo.setAttribute('uv', new BufferAttribute(uv, 2));
        if (contourZ) geo.setAttribute('contourZ', new BufferAttribute(contourZ, 1));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        this.geometries.push(geo);
        const mat = new MeshLambertMaterial({ map: texture, side: DoubleSide });
        if (this.opts.contours) withContours(mat, this.opts.contours, this.pixelRatio, overContours);
        this.materials.push(mat);
        const mesh = new Mesh(geo, mat);
        mesh.name = `ground ${tileKey(g.tile)}`;
        mesh.userData.segments = n;
        const key = tileKey(g.tile);
        mesh.onBeforeRender = (renderer, _scene, camera, _geometry, material) => {
            this.pixelRatio.value = renderer.getPixelRatio();
            // A shadow pass draws the mesh in a depth material: only the view's own pass says what it needs.
            if (this.opts.lod && material === mesh.material) this.observe(key, renderer, camera);
        };
        mesh.receiveShadow = true;
        mesh.castShadow = true;
        return mesh;
    }
}

/** The most ladder steps the shader holds. */
const MAX_STEPS = 8;

/**
 * Teach a ground material to draw contours: lines where the generalized
 * height crosses a multiple of the interval the ladder gives at the scale
 * under each pixel, as fine as the sheet prints them (widths in points,
 * drawn by coverage), the intermediate lines faded where they would crowd.
 */
function withContours(mat: MeshLambertMaterial, c: ContourStyle, pixelRatio: { value: number }, overContours: boolean): void {
    const ladder = c.ladder.slice(0, MAX_STEPS);
    const steps = Array.from({ length: MAX_STEPS }, (_, i) => {
        const s = ladder[Math.min(i, ladder.length - 1)];
        return new Vector2(i < ladder.length ? s.maxScale : 1e30, s.interval);
    });
    const pt = 96 / 72; // CSS px per point
    const uniforms = {
        uSteps: { value: steps },
        uIndexEvery: { value: c.index ?? 5 },
        uColor: { value: new Color(c.color ?? US_TOPO_CONTOURS.color) },
        uIndexColor: { value: new Color(c.indexColor ?? US_TOPO_CONTOURS.indexColor) },
        uWidth: { value: (c.widthPt ?? US_TOPO_CONTOURS.widthPt) * pt },
        uIndexWidth: { value: (c.indexWidthPt ?? US_TOPO_CONTOURS.indexWidthPt) * pt },
        uMinSpacing: { value: c.minSpacingPx ?? 3 },
        uPixelRatio: pixelRatio,
        uMetersPerCssPx: { value: METERS_PER_CSS_PX },
        uOverAlpha: { value: OVER_ALPHA },
    };
    mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
            .replace('void main() {', 'attribute float contourZ;\nvarying float vContourZ;\nvarying vec2 vGroundXY;\nvoid main() {\n\tvContourZ = contourZ;\n\tvGroundXY = (modelMatrix * vec4(position, 1.0)).xy;');
        shader.fragmentShader = shader.fragmentShader
            .replace('void main() {', `${overContours ? '#define VIEW3D_OVER_CONTOURS\n' : ''}varying float vContourZ;
varying vec2 vGroundXY;
uniform vec2 uSteps[${MAX_STEPS}];
uniform float uIndexEvery, uWidth, uIndexWidth, uMinSpacing, uPixelRatio, uMetersPerCssPx;
uniform vec3 uColor, uIndexColor;
#ifdef VIEW3D_OVER_CONTOURS
uniform float uOverAlpha;
#endif
// Coverage of a pixel by a line \`width\` device px wide, \`d\` device px from its center.
float contourInk(float f, float width) {
\tfloat fw = max(fwidth(f), 1e-6);
\tfloat d = abs(fract(f + 0.5) - 0.5) / fw;
\treturn clamp(min(width, 1.0) * (1.0 - smoothstep(max(width, 1.0) * 0.5 - 0.5, max(width, 1.0) * 0.5 + 0.5, d)), 0.0, 1.0);
}
void main() {`)
            .replace('#include <map_fragment>', `#include <map_fragment>
\t{
#ifdef VIEW3D_OVER_CONTOURS
\t\t// Where a rule drawn over the contours lies, the image's alpha falls toward uOverAlpha: no line there.
\t\tfloat keep = 1.0 - clamp((1.0 - diffuseColor.a) / (1.0 - uOverAlpha), 0.0, 1.0);
\t\tdiffuseColor.a = 1.0;
#else
\t\tfloat keep = 1.0;
#endif
\t\t// The scale under this pixel: the ground's size across it (the shorter way, so a slanting view reads true).
\t\tfloat mpp = min(length(dFdx(vGroundXY)), length(dFdy(vGroundXY))) * uPixelRatio;
\t\tfloat scale = mpp / uMetersPerCssPx;
\t\tfloat interval = uSteps[${MAX_STEPS - 1}].y;
\t\tfor (int i = ${MAX_STEPS - 1}; i >= 0; i--) if (scale <= uSteps[i].x) interval = uSteps[i].y;
\t\tfloat f = vContourZ / interval;
\t\tfloat spacing = 1.0 / max(fwidth(f), 1e-6);
\t\tfloat minor = keep * contourInk(f, uWidth * uPixelRatio) * smoothstep(uMinSpacing * 0.6, uMinSpacing, spacing);
\t\tdiffuseColor.rgb = mix(diffuseColor.rgb, uColor, minor);
\t\tfloat fi = vContourZ / (interval * uIndexEvery);
\t\t// On a cliff even the index lines merge into a smudge; a quad stops them there, and so does this.
\t\tfloat major = keep * contourInk(fi, uIndexWidth * uPixelRatio) * smoothstep(uMinSpacing * 0.6, uMinSpacing, 1.0 / max(fwidth(fi), 1e-6));
\t\tdiffuseColor.rgb = mix(diffuseColor.rgb, uIndexColor, major);
\t}`);
    };
    mat.customProgramCacheKey = () => (overContours ? 'view3d-map-ground-contours-over' : 'view3d-map-ground-contours');
}

/**
 * The alpha a ground image keeps where a rule is drawn over the contours. Not
 * zero, so the color survives the canvas's premultiplied storage to within a
 * level; the shader reads 1 as "draw the contours" and this as "do not".
 */
export const OVER_ALPHA = 0.5;

/** A rule as its own coverage: opaque white where it paints, for the over-contours mask. */
function asMask(r: DrapeRule): DrapeRule {
    return { ...r, ...(r.fill ? { fill: '#ffffff' } : {}), ...(r.line ? { line: '#ffffff' } : {}) };
}

/** Whether any rule asks to be drawn over the contours. */
export function hasOverContours(basemapRules: readonly DrapeRule[] | undefined, overlays: readonly { rules: readonly DrapeRule[] }[]): boolean {
    return !!basemapRules?.some((r) => r.overContours) || overlays.some((o) => o.rules.some((r) => r.overContours));
}

function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
}

interface LodEntry {
    tile: TileId;
    mesh: Mesh;
    size: number;
    want: number;
    seenAt: number;
    /** The tile's four corners in the world: north-west, north-east, south-west, south-east. */
    corners: Vector3[];
}

const SIZE = new Vector2();
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** A ground mesh's four grid corners (its first (n+1)² vertices are the grid, row by row from the north). */
function corners(mesh: Mesh): Vector3[] {
    const pos = mesh.geometry.getAttribute('position');
    const n = mesh.userData.segments as number;
    return [0, n, n * (n + 1), (n + 1) * (n + 1) - 1].map((i) => new Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
}
