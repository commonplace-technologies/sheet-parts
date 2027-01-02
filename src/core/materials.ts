/**
 * Sheet materials: what a part is cut from, as the Commonplace kernel's
 * materials (`MaterialSpec`, lengths in meters). The kernel's
 * `readMaterialLibrary` checks every entry (materials.test.ts); this module
 * imports only the kernel's types and data, so the page's first load does
 * not carry the kernel.
 *
 * Birch plywood and aluminum come from the kernel's own starter libraries
 * (`materials/plywood.json`, `materials/sheet-metal.json`), with their
 * sources. The kernel has no paper, board or plastic, so those are listed
 * here as starting values, not measured: a test piece of the actual stock
 * is the check.
 */
import type { MaterialSpec } from '@commonplace-technologies/kernel/fabrication';
import plywood from '@commonplace-technologies/kernel/materials/plywood.json';
import sheetMetal from '@commonplace-technologies/kernel/materials/sheet-metal.json';

export type SheetMaterial = MaterialSpec;

const ESTIMATE = 'Starting value, not measured: bend a test strip of your stock.';
/** A stiff sheet of our own: grain along its length, a small stretch both ways, glued with flaps. */
const ours = (id: string, name: string, thickness: number, [length, width]: [number, number], kerf: number, [axisAlong, axisAcross]: [number, number]) => ({
    id, name, direction: 'grain', thickness, stock: { form: 'sheet', length, width }, kerf,
    stretch: { along: { tension: 0.001, compression: 0.001 }, across: { tension: 0.001, compression: 0.001 } },
    bend: { axisAlong, axisAcross }, seams: [{ type: 'flap', allowance: 0.006 }], source: ESTIMATE,
});

const OURS = [
    ours('card-letter', 'Card 0.3 mm, Letter', 0.0003, [0.2794, 0.2159], 0, [0.003, 0.005]),
    ours('card-12in', 'Card 0.3 mm, 12 × 12 in', 0.0003, [0.3048, 0.3048], 0, [0.003, 0.005]),
    ours('chipboard-1.5', 'Chipboard 1.5 mm, 610 × 457 mm', 0.0015, [0.61, 0.457], 0.0002, [0.04, 0.06]),
    ours('pp-0.5', 'Polypropylene 0.5 mm, 610 × 457 mm', 0.0005, [0.61, 0.457], 0.0001, [0.005, 0.005]),
];
const kernelSource = (file: string, m: MaterialSpec): MaterialSpec => ({ ...m, source: `Commonplace kernel materials/${file}: ${m.source ?? ''}`.trim() });
const pick = (json: { materials: unknown[] }, id: string): MaterialSpec => json.materials.find((m) => (m as MaterialSpec).id === id) as MaterialSpec;

export const MATERIALS: SheetMaterial[] = [
    ...(OURS as unknown as MaterialSpec[]),
    kernelSource('plywood.json', pick(plywood, 'ply-birch-6')),
    kernelSource('sheet-metal.json', pick(sheetMetal, 'al-5052-2')),
];

/** A material's sheet, mm, the longer side first (a roll: its width, and a square of it). */
export const sheetSize = (m: SheetMaterial): [number, number] => {
    const a = (m.stock.length ?? m.stock.width) * 1000, b = m.stock.width * 1000;
    return a >= b ? [a, b] : [b, a];
};

/**
 * The smallest radius the material takes whichever way the grain runs, mm
 * (as the kernel's `bendRadiusAt` with no direction: the stricter one).
 * Parts are turned to pack, so the grain may cross any bend.
 */
export const safeBendRadius = (m: SheetMaterial): number => 1000 * Math.max(m.bend?.axisAlong ?? 0, m.bend?.axisAcross ?? 0);
