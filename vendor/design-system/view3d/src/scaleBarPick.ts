/*
 * scaleBarPick: ported verbatim from Modeler src/core/render/ScaleBarPick.ts (Modeler's viewport is the
 * reference for 3D View: John, 2026-12-14); imports retargeted, Modeler's
 * tolerance constants inlined. Modeler's editor imports it from here. Not
 * re-exported from the index.
 */
/**
 * The scale bar's length picker and lettering — display style contract
 * v0.1.4 §4.5 (`docs/contracts/display-styles.md`), plan 084 Phase 2.
 *
 * **Replicated, not imported** (the House Style precedent: the two apps
 * vendor shared law rather than depend on each other). This module mirrors
 * Drafter's shipped picker:
 *
 *  - `drafter/src/core/sheets/scaleBarPick.ts` — `pickScaleBar`, the
 *    1/2/5×10ⁿ length nearest the 160 px target in log space, and the
 *    mantissa → segment-count rule (2 → quarters, otherwise fifths);
 *  - `drafter/src/components/hudScaleBar.ts` — the display-unit ladders
 *    (metric SI stepping; imperial miles / feet / inch fractions /
 *    decimal inches / microinches), the exact-precision lettering, and the
 *    label-thinning rule;
 *  - `drafter/src/core/units.ts` — the pieces of `formatLength` (imperial
 *    feet-inches with binary fractions), `trimZeros`, and the exact
 *    meters-per-inch/foot constants those two depend on.
 *
 * Parity is not asserted by reading: the shared fixture
 * `docs/contracts/scale-bar-picks.json` — generated from Drafter's shipped
 * picker and mirrored byte-identical in both repos — is replayed through
 * this module by `DisplayStyleContract.s10-08.scaleBar.test.ts` (contract §10
 * item 8).
 * Change the law in Drafter and here together, regenerate the fixture
 * there, and re-pin both ADRs.
 *
 * Pure and deterministic (contract §2.4). Nothing here renders — the ground
 * scale bar (`GroundScaleBar`) feeds it the pixels-per-world-unit measured
 * along X at the world origin.
 *
 * Modeler's world is meters (`formatDistance` in `appStore.ts` reads a
 * world distance as meters), so `pxPerWorld` means exactly what Drafter's
 * `viewport.scale` means: CSS px per world meter.
 */
import type { DisplayUnits as UnitSystem } from './displayUnits';
/** Modeler's SCALE_BAR_INCH_SLACK and SCALE_BAR_WHOLE_REL (src/core/math/tolerances/other.ts). */
const SCALE_BAR_INCH_SLACK = 1e-9;
const SCALE_BAR_WHOLE_REL = 1e-6;

// ── Units (mirrors drafter/src/core/units.ts) ───────────────────────────────

/** Exact meters per inch — the imperial display basis. */
const METERS_PER_INCH = 0.0254;
/** Exact meters per foot. */
const METERS_PER_FOOT = 0.3048;

/**
 * The two display-unit inputs of the contract picker, in Drafter's
 * vocabulary: a display system plus, for metric, the document's unit.
 * @internal
 */
export type ScaleBarDisplaySystem = 'metric' | 'imperial';
/** @internal */
export type ScaleBarMetricUnit = 'mm' | 'cm' | 'm';

const MM_PER_METRIC: Record<ScaleBarMetricUnit, number> = { mm: 1, cm: 10, m: 1000 };

function metersPer(u: ScaleBarMetricUnit): number {
    return MM_PER_METRIC[u] / 1000;
}

/** World meters → the system's length unit (feet for imperial). */
function fromWorldLength(worldMeters: number, system: ScaleBarDisplaySystem, unit: ScaleBarMetricUnit = 'm'): number {
    return system === 'imperial' ? worldMeters / METERS_PER_FOOT : worldMeters / metersPer(unit);
}

/** Drop trailing zeros (and a bare trailing dot) from a fixed decimal. */
function trimZeros(s: string): string {
    return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

function gcd(a: number, b: number): number {
    while (b) { [a, b] = [b, a % b]; }
    return a;
}

/** A non-negative world length (meters) as an architectural feet-inches string. */
function formatImperial(absMeters: number, denominator: number, zeroFeet: boolean): string {
    const denom = denominator >= 1 ? denominator : 16;
    // Work in whole 1/denom-inch units so rounding carries cleanly.
    const totalSub = Math.round((absMeters / METERS_PER_INCH) * denom);
    const subPerFoot = 12 * denom;
    const feet = Math.floor(totalSub / subPerFoot);
    const rem = totalSub - feet * subPerFoot;
    const inchWhole = Math.floor(rem / denom);
    let fracNum = rem - inchWhole * denom;
    let fracDen = denom;
    if (fracNum > 0) {
        const g = gcd(fracNum, fracDen);
        fracNum /= g;
        fracDen /= g;
    }

    const hasInch = inchWhole > 0 || fracNum > 0;
    const showFeet = feet > 0 || zeroFeet;
    const showInch = hasInch || !showFeet;
    let out = '';
    if (showFeet) out += `${feet}'`;
    if (showFeet && showInch) out += '-';
    if (showInch) {
        let inch = '';
        if (inchWhole > 0) inch += `${inchWhole}`;
        if (fracNum > 0) inch += `${inchWhole > 0 ? ' ' : (showFeet ? '0 ' : '')}${fracNum}/${fracDen}`;
        if (inch === '') inch = '0';
        out += `${inch}"`;
    }
    return out;
}

// ── The picker (mirrors drafter/src/core/sheets/scaleBarPick.ts) ────────────

/** The nominal on-screen length the bar aims at, CSS px (contract §4.5.1). */
const TARGET_PX = 160;

/** @internal */
export interface ScaleBarPick {
    /** The bar's total labeled length, in world units. */
    worldLength: number;
    /** The bar's on-screen length (`worldLength * scale`). */
    pixelLength: number;
    /** Number of alternating ink / paper segments. */
    segments: number;
    /** Tick world values, left→right, including 0 and the total; `fraction` 0→1. */
    ticks: { value: number; fraction: number }[];
}

/** Leading significant digit of a 1/2/5×10ⁿ value (→ 1, 2, or 5). */
function leadingDigit(value: number): 1 | 2 | 5 {
    const m = Math.round(value / Math.pow(10, Math.floor(Math.log10(value))));
    return m === 2 ? 2 : m === 5 ? 5 : 1;
}

/** Segment count per mantissa — chosen so every tick is a clean number. */
function segmentsFor(mantissa: 1 | 2 | 5): number {
    return mantissa === 2 ? 4 : 5;
}

/**
 * Pick the friendly 1/2/5×10ⁿ bar for a scale, round in the display unit.
 *
 * @param scale           pixels per world unit.
 * @param displayPerWorld display units per world unit (1000 for mm on a
 *                        meter world, 3.2808… for feet). Defaults to 1.
 * @param targetPx        the length to aim at, in the unit `scale` counts.
 * @returns the bar, or `null` for non-finite / non-positive inputs.
 * @internal
 */
export function pickScaleBar(scale: number, displayPerWorld: number = 1, targetPx: number = TARGET_PX): ScaleBarPick | null {
    if (!Number.isFinite(scale) || scale <= 0) return null;
    if (!Number.isFinite(displayPerWorld) || displayPerWorld <= 0) return null;

    const rawDisplay = (targetPx / scale) * displayPerWorld;
    const pow = Math.pow(10, Math.floor(Math.log10(rawDisplay)));
    const candidates = [0.5, 1, 2, 5, 10].map((m) => m * pow);
    let niceDisplay = candidates[0];
    let best = Infinity;
    for (const c of candidates) {
        const dist = Math.abs(Math.log(c) - Math.log(rawDisplay));
        if (dist < best) {
            best = dist;
            niceDisplay = c;
        }
    }

    const worldLength = niceDisplay / displayPerWorld;
    const pixelLength = worldLength * scale;
    const segments = segmentsFor(leadingDigit(niceDisplay));

    const ticks = [];
    for (let i = 0; i <= segments; i++) {
        const fraction = i / segments;
        ticks.push({ value: worldLength * fraction, fraction });
    }

    return { worldLength, pixelLength, segments, ticks };
}

// ── Lettering (mirrors drafter/src/components/hudScaleBar.ts) ───────────────

/**
 * Approximate advance of one lettering character at the 10 px label size.
 * @internal
 */
export const SCALE_BAR_CHAR_PX = 6;
const CHAR_PX = SCALE_BAR_CHAR_PX;
/** Clear space kept between two adjacent tick labels, px. */
const LABEL_GAP_PX = 6;

/** @internal */
export interface ScaleBarTick { fraction: number; label: string }

/** @internal */
export interface ScaleBarReading {
    /** The bar's total length, world meters. */
    worldLength: number;
    /** On-screen length, CSS px, at the scale it was picked for. */
    pixelLength: number;
    /** Alternating ink / paper segments. */
    segments: number;
    /** Ticks 0→1 along the bar; a thinned tick keeps its mark with `label: ''`. */
    ticks: ScaleBarTick[];
    /** Unit written once after the last label; '' when the labels carry it. */
    unitTag: string;
}

type Base = Omit<ScaleBarReading, 'ticks'> & { values: string[] };

/** Decimal places that letter `step` (and its multiples) exactly, capped. */
function decimalsFor(step: number): number {
    for (let d = 0; d <= 9; d++) {
        const k = step * 10 ** d;
        if (Math.abs(k - Math.round(k)) < SCALE_BAR_WHOLE_REL * Math.max(1, k)) return d;
    }
    return 9;
}

const SI: { tag: string; meters: number }[] = [
    { tag: 'km', meters: 1e3 },
    { tag: 'm', meters: 1 },
    { tag: 'cm', meters: 1e-2 },
    { tag: 'mm', meters: 1e-3 },
    { tag: 'µm', meters: 1e-6 },
    { tag: 'nm', meters: 1e-9 },
];

/** The unit a metric bar of `totalMeters` letters in. */
function metricUnitFor(totalMeters: number, documentUnit: ScaleBarMetricUnit): { tag: string; meters: number } {
    if (totalMeters >= 1e4) return SI[0];
    const doc = SI.find((u) => u.tag === documentUnit)!;
    if (totalMeters / doc.meters >= 0.01) return doc;
    return SI.find((u) => totalMeters / u.meters >= 1) ?? SI[SI.length - 1];
}

/** Inch lengths an architect's scale divides into, nearest-in-log wins. */
const INCH_LENGTHS = [0.25, 0.5, 1, 2, 4, 6, 12];

function metric(scale: number, documentUnit: ScaleBarMetricUnit): Base {
    const spec = pickScaleBar(scale, fromWorldLength(1, 'metric', documentUnit), TARGET_PX)!;
    const unit = metricUnitFor(spec.worldLength, documentUnit);
    const stepInUnit = spec.worldLength / spec.segments / unit.meters;
    const d = decimalsFor(stepInUnit);
    const values = spec.ticks.map((t) => trimZeros((t.value / unit.meters).toFixed(d)));
    return { worldLength: spec.worldLength, pixelLength: spec.pixelLength, segments: spec.segments, unitTag: unit.tag, values };
}

function imperial(scale: number): Base {
    const targetInches = (TARGET_PX / scale) / METERS_PER_INCH;

    if (targetInches >= 10 * 63360) {
        // Miles past ten of them.
        const perWorld = 1 / (63360 * METERS_PER_INCH);
        const spec = pickScaleBar(scale, perWorld, TARGET_PX)!;
        const d = decimalsFor((spec.worldLength / spec.segments) * perWorld);
        return {
            worldLength: spec.worldLength, pixelLength: spec.pixelLength, segments: spec.segments, unitTag: 'mi',
            values: spec.ticks.map((t) => trimZeros((t.value * perWorld).toFixed(d))),
        };
    }

    if (targetInches >= 12 * Math.SQRT2) {
        // Feet: round in feet, lettered feet-inches.
        const spec = pickScaleBar(scale, fromWorldLength(1, 'imperial'), TARGET_PX)!;
        return {
            worldLength: spec.worldLength, pixelLength: spec.pixelLength, segments: spec.segments, unitTag: '',
            values: spec.ticks.map((t) => formatImperial(t.value, 16, t.value === 0)),
        };
    }

    if (targetInches >= INCH_LENGTHS[0] / Math.SQRT2) {
        // Binary inch fractions: 6" in thirds, the rest in quarters.
        const totalIn = INCH_LENGTHS.reduce((best, c) =>
            Math.abs(Math.log(c / targetInches)) < Math.abs(Math.log(best / targetInches)) ? c : best);
        const segments = totalIn === 6 ? 3 : 4;
        const worldLength = totalIn * METERS_PER_INCH;
        const values: string[] = [];
        for (let i = 0; i <= segments; i++) {
            values.push(formatImperial((worldLength * i) / segments, 16, false));
        }
        return { worldLength, pixelLength: worldLength * scale, segments, unitTag: '', values };
    }

    if (targetInches < 0.001) {
        // Microinches below a thou.
        const perWorld = 1e6 / METERS_PER_INCH;
        const spec = pickScaleBar(scale, perWorld, TARGET_PX)!;
        const d = decimalsFor((spec.worldLength / spec.segments) * perWorld);
        return {
            worldLength: spec.worldLength, pixelLength: spec.pixelLength, segments: spec.segments, unitTag: 'µin',
            values: spec.ticks.map((t) => trimZeros((t.value * perWorld).toFixed(d))),
        };
    }

    // Decimal inches below a quarter inch.
    const spec = pickScaleBar(scale, 1 / METERS_PER_INCH, TARGET_PX)!;
    const stepIn = spec.worldLength / spec.segments / METERS_PER_INCH;
    const d = decimalsFor(stepIn);
    return {
        worldLength: spec.worldLength, pixelLength: spec.pixelLength, segments: spec.segments, unitTag: '',
        values: spec.ticks.map((t) => `${trimZeros((t.value / METERS_PER_INCH).toFixed(d))}"`),
    };
}

/**
 * Keep every label that fits; otherwise every other one (with the end);
 * otherwise the ends and the middle; otherwise the ends. Tick marks stay
 * either way — only lettering is dropped.
 */
function thin(values: string[], pixelLength: number, unitTag: string): ScaleBarTick[] {
    const n = values.length - 1;
    const width = (i: number) =>
        (values[i].length + (i === n && unitTag ? unitTag.length + 1 : 0)) * CHAR_PX;
    const fits = (keep: number[]) => keep.every((i, k) =>
        k === 0 || ((i - keep[k - 1]) / n) * pixelLength >= (width(i) + width(keep[k - 1])) / 2 + LABEL_GAP_PX);
    const all = values.map((_, i) => i);
    const alternate = all.filter((i) => (i % 2 === 0 && i !== n - 1) || i === n);
    const middle = n % 2 === 0 ? [0, n / 2, n] : [0, n];
    const keep = [all, alternate, middle, [0, n]].find(fits) ?? [0, n];
    const kept = new Set(keep);
    return values.map((v, i) => ({ fraction: i / n, label: kept.has(i) ? v : '' }));
}

/**
 * The contract §4.5 bar for a scale, in Drafter's display-unit vocabulary,
 * or `null` when the scale is unusable.
 *
 * @param pxPerWorld CSS px per world meter.
 * @internal
 */
export function scaleBarReading(
    pxPerWorld: number,
    system: ScaleBarDisplaySystem,
    documentUnit: ScaleBarMetricUnit,
): ScaleBarReading | null {
    if (!Number.isFinite(pxPerWorld) || pxPerWorld <= 0) return null;
    const base = system === 'imperial' ? imperial(pxPerWorld) : metric(pxPerWorld, documentUnit);
    return {
        worldLength: base.worldLength,
        pixelLength: base.pixelLength,
        segments: base.segments,
        unitTag: base.unitTag,
        ticks: thin(base.values, base.pixelLength, base.unitTag),
    };
}

/**
 * Letter an arbitrary world length the way `reading` letters its ticks —
 * same unit, same notation — for a mark the picker did not place (the ground
 * bar's half-way major). Metric: the reading's unit, decimals as the value
 * needs. Imperial: miles / microinches by tag; otherwise feet-inches, inch
 * fractions or decimal inches by the reading's total, as the picker chose.
 * @internal
 */
export function scaleBarLetter(value: number, reading: Pick<ScaleBarReading, 'worldLength' | 'unitTag'>, units: UnitSystem): string {
    const { system } = scaleBarUnitsFor(units);
    if (system === 'metric') {
        const unit = SI.find((u) => u.tag === reading.unitTag) ?? SI[1];
        const v = value / unit.meters;
        return trimZeros(v.toFixed(decimalsFor(v)));
    }
    if (reading.unitTag === 'mi') {
        const v = value / (63360 * METERS_PER_INCH);
        return trimZeros(v.toFixed(decimalsFor(v)));
    }
    if (reading.unitTag === 'µin') {
        const v = (value * 1e6) / METERS_PER_INCH;
        return trimZeros(v.toFixed(decimalsFor(v)));
    }
    const totalIn = reading.worldLength / METERS_PER_INCH;
    if (totalIn >= 12 - SCALE_BAR_INCH_SLACK) return formatImperial(value, 16, value === 0);
    if (totalIn >= INCH_LENGTHS[0] - SCALE_BAR_INCH_SLACK) return formatImperial(value, 16, false);
    const v = value / METERS_PER_INCH;
    return `${trimZeros(v.toFixed(decimalsFor(v)))}"`;
}

/**
 * Modeler's `UnitSystem` → the contract picker's display-unit inputs.
 * `'feet'` reads imperial (the feet / inch-fraction ladder); the two
 * metric systems read metric with that document unit.
 * @internal
 */
export function scaleBarUnitsFor(units: UnitSystem): { system: ScaleBarDisplaySystem; documentUnit: ScaleBarMetricUnit } {
    switch (units) {
        case 'feet': return { system: 'imperial', documentUnit: 'm' };
        case 'millimeters': return { system: 'metric', documentUnit: 'mm' };
        case 'meters': return { system: 'metric', documentUnit: 'm' };
    }
}

/**
 * The scale bar for a pixels-per-world-meter and Modeler's active unit
 * system — the entry point the viewport scale bar calls (contract §4.5.4).
 * @internal
 */
export function scaleBarReadingFor(pxPerWorld: number, units: UnitSystem): ScaleBarReading | null {
    const { system, documentUnit } = scaleBarUnitsFor(units);
    return scaleBarReading(pxPerWorld, system, documentUnit);
}
