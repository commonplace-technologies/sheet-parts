/**
 * Sheet materials: what a part is cut from. Each entry is in the shape of
 * the Commonplace kernel's material library (`MaterialSpec`, lengths in
 * meters, `materials/*.json` in the kernel repository), so the two can be
 * shared; only the fields Sheet Parts reads are kept.
 *
 * The aluminum and plywood entries are the kernel's own, with its
 * sources. The paper, board and plastic entries are starting values, not
 * measured: a test piece of the actual stock is the check.
 */

export interface SheetMaterial {
    id: string;
    name: string;
    /** Meters. */
    thickness: number;
    stock: { form: 'sheet'; length: number; width: number };
    /** Width of the cut, meters. */
    kerf: number;
    /** Smallest radius it bends to without creasing or cracking, bend axis along and across the grain, meters. */
    bend: { axisAlong: number; axisAcross: number };
    source: string;
}

const ESTIMATE = 'Starting value, not measured: bend a test strip of your stock.';

export const MATERIALS: SheetMaterial[] = [
    { id: 'card-letter', name: 'Card 0.3 mm, Letter', thickness: 0.0003, stock: { form: 'sheet', length: 0.2794, width: 0.2159 }, kerf: 0, bend: { axisAlong: 0.003, axisAcross: 0.005 }, source: ESTIMATE },
    { id: 'card-12in', name: 'Card 0.3 mm, 12 × 12 in', thickness: 0.0003, stock: { form: 'sheet', length: 0.3048, width: 0.3048 }, kerf: 0, bend: { axisAlong: 0.003, axisAcross: 0.005 }, source: ESTIMATE },
    { id: 'chipboard-1.5', name: 'Chipboard 1.5 mm, 610 × 457 mm', thickness: 0.0015, stock: { form: 'sheet', length: 0.61, width: 0.457 }, kerf: 0.0002, bend: { axisAlong: 0.04, axisAcross: 0.06 }, source: ESTIMATE },
    { id: 'pp-0.5', name: 'Polypropylene 0.5 mm, 610 × 457 mm', thickness: 0.0005, stock: { form: 'sheet', length: 0.61, width: 0.457 }, kerf: 0.0001, bend: { axisAlong: 0.005, axisAcross: 0.005 }, source: ESTIMATE },
    {
        id: 'ply-birch-6', name: 'Birch plywood 6 mm, 2440 × 1220 mm', thickness: 0.006, stock: { form: 'sheet', length: 2.44, width: 1.22 }, kerf: 0.006,
        bend: { axisAlong: 0.6096, axisAcross: 1.524 }, source: 'Commonplace kernel materials/plywood.json: APA minimum bending radii for plywood (cold bent, dry), of the next thicker imperial panel',
    },
    {
        id: 'al-5052-2', name: 'Aluminum 5052-H32 2 mm, 2500 × 1250 mm', thickness: 0.002, stock: { form: 'sheet', length: 2.5, width: 1.25 }, kerf: 0.001,
        bend: { axisAlong: 0.362694300518, axisAcross: 0.362694300518 }, source: 'Commonplace kernel materials/sheet-metal.json: elastic limit E·t/(2·σy), aluminum 5052-H32',
    },
];

/** A material's sheet, mm, the longer side first. */
export const sheetSize = (m: SheetMaterial): [number, number] => {
    const a = m.stock.length * 1000, b = m.stock.width * 1000;
    return a >= b ? [a, b] : [b, a];
};

/**
 * The smallest radius the material takes whichever way the grain runs, mm.
 * Parts are turned to pack, so the grain may cross any bend; the stricter
 * radius is the safe one.
 */
export const safeBendRadius = (m: SheetMaterial): number => 1000 * Math.max(m.bend.axisAlong, m.bend.axisAcross);
