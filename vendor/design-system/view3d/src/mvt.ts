// A Mapbox Vector Tile (MVT 2.1) reader: just enough to draw a basemap tile
// onto the ground. Layers, features, their properties and geometry in tile
// units. Dependency-free, like basemap/; a protobuf reader in a page.

export type MvtValue = string | number | boolean | null;

export interface MvtFeature {
    id?: number;
    /** 1 point, 2 line, 3 polygon. */
    type: 1 | 2 | 3;
    properties: Record<string, MvtValue>;
    /** Rings or lines as flat [x0, y0, x1, y1, …] in tile units (0..extent). */
    geometry: number[][];
}

export interface MvtLayer {
    name: string;
    extent: number;
    features: MvtFeature[];
}

class Pbf {
    pos = 0;
    readonly buf: Uint8Array;
    constructor(buf: Uint8Array) {
        this.buf = buf;
    }
    get done(): boolean {
        return this.pos >= this.buf.length;
    }
    varint(): number {
        let r = 0, shift = 0, b: number;
        do {
            b = this.buf[this.pos++];
            r += (b & 0x7f) * 2 ** shift;
            shift += 7;
        } while (b & 0x80);
        return r;
    }
    tag(): [number, number] {
        const t = this.varint();
        return [t >>> 3, t & 7];
    }
    bytes(): Uint8Array {
        const n = this.varint();
        const out = this.buf.subarray(this.pos, this.pos + n);
        this.pos += n;
        return out;
    }
    skip(wire: number): void {
        if (wire === 0) this.varint();
        else if (wire === 1) this.pos += 8;
        else if (wire === 2) this.pos += this.varint();
        else if (wire === 5) this.pos += 4;
        else throw new Error(`MVT: unknown wire type ${wire}`);
    }
    packed(): number[] {
        const end = this.varint() + this.pos;
        const out: number[] = [];
        while (this.pos < end) out.push(this.varint());
        return out;
    }
}

const zigzag = (n: number) => (n % 2 === 1 ? -(n + 1) / 2 : n / 2);
const decoder = new TextDecoder();

function readValue(buf: Uint8Array): MvtValue {
    const p = new Pbf(buf);
    let v: MvtValue = null;
    while (!p.done) {
        const [f, w] = p.tag();
        const view = new DataView(buf.buffer, buf.byteOffset + p.pos);
        if (f === 1) v = decoder.decode(p.bytes());
        else if (f === 2) { v = view.getFloat32(0, true); p.pos += 4; }
        else if (f === 3) { v = view.getFloat64(0, true); p.pos += 8; }
        else if (f === 4 || f === 5) v = p.varint();
        else if (f === 6) v = zigzag(p.varint());
        else if (f === 7) v = p.varint() !== 0;
        else p.skip(w);
    }
    return v;
}

/** Commands to rings or lines: MoveTo starts one, LineTo extends it, ClosePath ends a ring. */
export function decodeGeometry(cmds: readonly number[]): number[][] {
    const out: number[][] = [];
    let x = 0, y = 0, cur: number[] | null = null;
    for (let i = 0; i < cmds.length;) {
        const c = cmds[i++], id = c & 7, count = c >> 3;
        if (id === 7) {
            if (cur && cur.length >= 2) cur.push(cur[0], cur[1]);
            continue;
        }
        for (let k = 0; k < count; k++) {
            x += zigzag(cmds[i++]); y += zigzag(cmds[i++]);
            if (id === 1) { cur = [x, y]; out.push(cur); } else cur?.push(x, y);
        }
    }
    return out;
}

function readFeature(buf: Uint8Array, keys: string[], values: MvtValue[]): MvtFeature {
    const p = new Pbf(buf);
    const f: MvtFeature = { type: 1, properties: {}, geometry: [] };
    while (!p.done) {
        const [field, w] = p.tag();
        if (field === 1) f.id = p.varint();
        else if (field === 2) {
            const tags = p.packed();
            for (let i = 0; i + 1 < tags.length; i += 2) f.properties[keys[tags[i]]] = values[tags[i + 1]];
        } else if (field === 3) f.type = p.varint() as 1 | 2 | 3;
        else if (field === 4) f.geometry = decodeGeometry(p.packed());
        else p.skip(w);
    }
    return f;
}

function readLayer(buf: Uint8Array): MvtLayer {
    const p = new Pbf(buf);
    const keys: string[] = [], values: MvtValue[] = [], raw: Uint8Array[] = [];
    let name = '', extent = 4096;
    while (!p.done) {
        const [field, w] = p.tag();
        if (field === 1) name = decoder.decode(p.bytes());
        else if (field === 2) raw.push(p.bytes());
        else if (field === 3) keys.push(decoder.decode(p.bytes()));
        else if (field === 4) values.push(readValue(p.bytes()));
        else if (field === 5) extent = p.varint();
        else p.skip(w);
    }
    return { name, extent, features: raw.map((r) => readFeature(r, keys, values)) };
}

/** Every layer of a vector tile, by name. */
export function readMvt(data: ArrayBuffer | Uint8Array): Map<string, MvtLayer> {
    const p = new Pbf(data instanceof Uint8Array ? data : new Uint8Array(data));
    const out = new Map<string, MvtLayer>();
    while (!p.done) {
        const [field, w] = p.tag();
        if (field === 3) {
            const l = readLayer(p.bytes());
            out.set(l.name, l);
        } else p.skip(w);
    }
    return out;
}
