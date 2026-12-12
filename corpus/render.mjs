// Renders corpus/out/compare/*: each model's parts on the model, two views, as PNG,
// with a z-buffer (2x supersampled) and the borders between parts drawn on top
// where visible. Usage: node corpus/render.mjs [model ...]
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import path from 'node:path';

const dir = path.join(path.dirname(new URL(import.meta.url).pathname), 'out', 'compare');
const CAT = ['#1d69a8', '#945e00', '#4c0000', '#4e0373', '#652717', '#863b09', '#92834e', '#1b90a5'];
const FILL = CAT.map((h) => [1, 3, 5].map((i) => 0.45 * parseInt(h.slice(i, i + 2), 16) + 0.55 * 255));
const NONE = [215, 215, 215];
const W = 560, H = 480, S = 2;

function png(w, h, rgb) {
    const raw = Buffer.alloc((3 * w + 1) * h);
    for (let y = 0; y < h; y++) { raw[y * (3 * w + 1)] = 0; rgb.copy(raw, y * (3 * w + 1) + 1, 3 * w * y, 3 * w * (y + 1)); }
    const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
    const chunk = (type, data) => {
        const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'ascii'); data.copy(b, 8);
        let c = -1; for (let i = 4; i < 8 + data.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8);
        b.writeInt32BE(~c, 8 + data.length); return b;
    };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

function render(pos, tri, col, edges, az, el) {
    const w = W * S, h = H * S;
    const ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
    const nV = pos.length / 3;
    // Center on the bounding box, Y up; camera looks down -Z after rotating.
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < nV; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pos[3 * i + k]); hi[k] = Math.max(hi[k], pos[3 * i + k]); }
    const c0 = lo.map((l, k) => (l + hi[k]) / 2);
    const P = new Float32Array(3 * nV);
    let r = 0;
    for (let i = 0; i < nV; i++) {
        const x = pos[3 * i] - c0[0], y = pos[3 * i + 1] - c0[1], z = pos[3 * i + 2] - c0[2];
        const x1 = ca * x + sa * z, z1 = -sa * x + ca * z;
        const y2 = ce * y - se * z1, z2 = se * y + ce * z1;
        P[3 * i] = x1; P[3 * i + 1] = y2; P[3 * i + 2] = z2;
        r = Math.max(r, Math.abs(x1) / w, Math.abs(y2) / h);
    }
    const sc = 0.46 / r;
    for (let i = 0; i < nV; i++) { P[3 * i] = w / 2 + P[3 * i] * sc; P[3 * i + 1] = h / 2 - P[3 * i + 1] * sc; }
    const depth = new Float32Array(w * h).fill(-Infinity);
    const img = Buffer.alloc(3 * w * h, 255);
    const nT = tri.length / 3;
    const L = [0.35, 0.5, 0.8], Ln = Math.hypot(...L);
    for (let t = 0; t < nT; t++) {
        const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
        const ax = P[3 * a], ay = P[3 * a + 1], az2 = P[3 * a + 2], bx = P[3 * b], by = P[3 * b + 1], bz = P[3 * b + 2], cx = P[3 * c], cy = P[3 * c + 1], cz = P[3 * c + 2];
        const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (Math.abs(area) < 1e-12) continue;
        // Shade by the normal in view space (screen y is down, so flip it), two-sided.
        const ux = bx - ax, uy = -(by - ay), uz = bz - az2, vx = cx - ax, vy = -(cy - ay), vz = cz - az2;
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
        const lam = Math.max(0, (nx * L[0] + ny * L[1] + nz * L[2]) / (nl * Ln));
        const k = 0.45 + 0.55 * lam;
        const base = col[t] === 255 ? NONE : FILL[col[t] % 8];
        const R = base[0] * k, G = base[1] * k, B = base[2] * k;
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
        const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const px = x + 0.5, py = y + 0.5;
            const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
            const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
            const w2 = 1 - w0 - w1;
            if (w0 < 0 || w1 < 0 || w2 < 0) continue;
            const z = w0 * az2 + w1 * bz + w2 * cz;
            const i = y * w + x;
            if (z <= depth[i]) continue;
            depth[i] = z; img[3 * i] = R; img[3 * i + 1] = G; img[3 * i + 2] = B;
        }
    }
    // Borders: a line about 1.5 output px wide, kept where it is at the surface.
    const bias = 0.004 / sc * w;
    for (let e = 0; e < edges.length; e += 2) {
        const a = edges[e], b = edges[e + 1];
        const ax = P[3 * a], ay = P[3 * a + 1], az2 = P[3 * a + 2], bx = P[3 * b], by = P[3 * b + 1], bz = P[3 * b + 2];
        const n = Math.ceil(Math.hypot(bx - ax, by - ay)) + 1;
        for (let s = 0; s <= n; s++) {
            const f = s / n, x = ax + f * (bx - ax), y = ay + f * (by - ay), z = az2 + f * (bz - az2);
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                const xi = Math.floor(x + dx), yi = Math.floor(y + dy);
                if (xi < 0 || yi < 0 || xi >= w || yi >= h) continue;
                const i = yi * w + xi;
                if (z + bias * 3 < depth[i]) continue;
                img[3 * i] = 30; img[3 * i + 1] = 30; img[3 * i + 2] = 30;
            }
        }
    }
    // Down-sample S×S.
    const out = Buffer.alloc(3 * W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let k = 0; k < 3; k++) {
        let s = 0; for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) s += img[3 * ((y * S + j) * w + x * S + i) + k];
        out[3 * (y * W + x) + k] = Math.round(s / (S * S));
    }
    return png(W, H, out);
}

const want = process.argv.slice(2);
const models = readdirSync(dir).filter((f) => f.endsWith('.mesh.bin')).map((f) => f.slice(0, -9)).filter((m) => !want.length || want.includes(m));
const load = (file) => {
    const buf = readFileSync(file);
    const nV = buf.readUInt32LE(0), nT = buf.readUInt32LE(4);
    return {
        pos: new Float32Array(buf.buffer.slice(buf.byteOffset + 8, buf.byteOffset + 8 + 12 * nV)),
        tri: new Uint32Array(buf.buffer.slice(buf.byteOffset + 8 + 12 * nV, buf.byteOffset + 8 + 12 * nV + 12 * nT)),
    };
};
for (const m of models) {
    const model = load(path.join(dir, `${m}.mesh.bin`));
    for (const method of (process.env.RENDER_METHODS ?? 'lamina,fitted').split(',')) {
        if (!existsSync(path.join(dir, `${m}-${method}.col.bin`))) continue;
        // A run's colors and edges number the triangles of the mesh its parts were cut from.
        const own = path.join(dir, `${m}-${method}.top.bin`);
        const { pos, tri } = existsSync(own) ? load(own) : model;
        const col = readFileSync(path.join(dir, `${m}-${method}.col.bin`));
        const eb = readFileSync(path.join(dir, `${m}-${method}.edge.bin`));
        const edges = new Uint32Array(eb.buffer.slice(eb.byteOffset, eb.byteOffset + eb.length));
        writeFileSync(path.join(dir, `${m}-${method}-front.png`), render(pos, tri, col, edges, -0.6, 0.3));
        writeFileSync(path.join(dir, `${m}-${method}-back.png`), render(pos, tri, col, edges, Math.PI - 0.6, 0.3));
    }
    process.stdout.write(`${m} `);
}
