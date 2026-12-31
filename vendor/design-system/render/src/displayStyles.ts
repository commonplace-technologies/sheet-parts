/**
 * The canonical display styles — the one set every document view offers.
 *
 * HOUSE_STYLE §19 names four ways of looking at the work (Technical,
 * Sketching, CAD, Diagrammatic), and the Display Style Contract (v0.8,
 * `docs/contracts/display-styles.md` in Modeler and Drafter) carries their
 * law. Until this module each editor wrote the four out again as its own
 * `VisualStyle` literals. This is the set as data, once: what each style
 * says, not how an editor draws it.
 *
 * - **Dependency-free.** No React, no three.js, no DOM. Colors are named as
 *   House tokens (`--bg-canvas`, `--black`, …), never as hex: §19 holds the
 *   values and they follow the theme (contract §2.3, §10 items 9–11).
 * - **The reading, not the payload** (contract §2.1). Each editor keeps its
 *   own style type and maps these fields onto it: Modeler's lighting, faces
 *   and AO; Drafter's field, ink and pens; Simulator's bodies and world.
 * - **Frozen.** Every object here is read-only. An editor that lets a user
 *   tune a style copies it first; the canonical presets never change at
 *   runtime.
 * - **Not here:** persistence and scope (each app's own, contract
 *   "What it does not govern"), the §9.2 id migrations (each app's own
 *   history), app-local presets (§9.3), and the plot (§4.6, Drafter's).
 */

/** The contract revision this module encodes. */
export const DISPLAY_STYLE_CONTRACT_VERSION = '0.8';

/** The shared envelope's schema version (contract §3). */
export const DISPLAY_STYLE_VERSION = 1;

/** The four canonical ids, in contract order (contract §3, §4). */
export const CANONICAL_DISPLAY_STYLE_IDS = [
  'builtin-technical',
  'builtin-sketching',
  'builtin-cad',
  'builtin-diagrammatic',
] as const;

export type CanonicalDisplayStyleId = (typeof CANONICAL_DISPLAY_STYLE_IDS)[number];

/** Contract §9.1 / HOUSE_STYLE §19: every editor opens on Technical. */
export const DEFAULT_DISPLAY_STYLE_ID: CanonicalDisplayStyleId = 'builtin-technical';

/** Pen weights for the three line tiers, in paper millimeters (contract §1). */
export interface PenSetMm {
  /** Construction and ruling hairlines; seam edges (contract §4, v0.1.1). */
  readonly hair: number;
  /** The work itself. */
  readonly object: number;
  /** Frames, borders, titleblock rules, a silhouette when one is drawn. */
  readonly frame: number;
}

/** The ISO 128-23 line group 0.35 pens: narrow, wide, extra-wide (§19, §22). */
export const TECHNICAL_PEN_SET: PenSetMm = Object.freeze({ hair: 0.18, object: 0.35, frame: 0.7 });

/** Diagrammatic's heavier ladder (contract §4.4). */
export const DIAGRAMMATIC_PEN_SET: PenSetMm = Object.freeze({ hair: 0.18, object: 0.5, frame: 0.7 });

/**
 * The wobble engine's parameters (contract §5), in the engine's own units:
 * Drafter binds them to paper millimeters, Modeler and Simulator to world
 * units. The engines are `icons/src/wobble.ts` (2D) and `wobble3d.ts` (3D).
 */
export interface WobbleParams {
  readonly roughness: number;
  readonly resolution: number;
  readonly overshoot: number;
  readonly bow: number;
}

/** Contract §5's canonical geometry-display calibration. */
export const CANONICAL_WOBBLE: WobbleParams = Object.freeze({
  roughness: 0.15,
  resolution: 0.6,
  overshoot: 0.08,
  bow: 0.5,
});

/**
 * How a 3D view lights a face that is paper (contract §4.1): a floor every
 * face keeps plus a key light that adds the rest to a face square to it,
 * summing to 1, with no tone mapping. A face then renders at its color
 * exactly when it faces the key and never darker than the floor, so white
 * paper stays lighter than the gray field. Modeler's numbers.
 */
export const PAPER_FACE_FLOOR = 0.88;
export const PAPER_FACE_KEY = 1 - PAPER_FACE_FLOOR;

/**
 * What a face or fill shows (contract §4 "faces / fills" row).
 *
 * - `'paper'` — `--white`, whatever color the work stores, lit evenly by
 *   {@link PAPER_FACE_FLOOR} and {@link PAPER_FACE_KEY}: the model reads as
 *   a paper model and the ink carries the form.
 * - `'authored'` — the work's own color at full chroma, **unlit**: no
 *   shading, no AO, no shadows, no interior bias (contract §4.4).
 */
export type FaceLaw = 'paper' | 'authored';

/** Where a mark's color comes from (contract §4, v0.1.2 `inkPolicy`). */
export type InkPolicy = 'mono' | 'entity';

/** How marks are weighted: true paper pens, or CAD's 1 CSS px hairline. */
export type EdgeTreatment = 'pen' | 'hairline';

/** The width of CAD's hairline, in CSS px, at every zoom (contract §4.3). */
export const HAIRLINE_CSS_PX = 1;

/** The House tokens a canonical style reads (contract §2.3; values: §19). */
export interface DisplayStyleTokens {
  readonly field: '--bg-canvas';
  readonly paper: '--white';
  readonly ink: '--black';
  readonly construction: '--construction';
  readonly selection: '--canvas-selection';
  readonly gridMajor: '--grid-major';
  readonly gridMinor: '--grid-minor';
  readonly axes: readonly ['--axis-x', '--axis-y', '--axis-z'];
  /**
   * Entity color by identity (§19 "Color by entity"), CAD only, in the order
   * entities take them: `--cat-1`'s blue comes seventh, so a view's first
   * entities never read as the selection (`--canvas-selection`).
   */
  readonly categorical: readonly [
    '--cat-2',
    '--cat-3',
    '--cat-4',
    '--cat-5',
    '--cat-6',
    '--cat-7',
    '--cat-1',
    '--cat-8',
  ];
}

/** One token set for all four: the canonical styles differ in law, not in ground. */
export const DISPLAY_STYLE_TOKENS: DisplayStyleTokens = Object.freeze({
  field: '--bg-canvas',
  paper: '--white',
  ink: '--black',
  construction: '--construction',
  selection: '--canvas-selection',
  gridMajor: '--grid-major',
  gridMinor: '--grid-minor',
  axes: Object.freeze(['--axis-x', '--axis-y', '--axis-z'] as const),
  categorical: Object.freeze([
    '--cat-2',
    '--cat-3',
    '--cat-4',
    '--cat-5',
    '--cat-6',
    '--cat-7',
    '--cat-1',
    '--cat-8',
  ] as const),
});

/** A canonical display style: one column of contract §4's table. */
export interface DisplayStyle {
  readonly id: CanonicalDisplayStyleId;
  readonly name: 'Technical' | 'Sketching' | 'CAD' | 'Diagrammatic';
  /** What it is for (§19's "For" column). */
  readonly role: 'working' | 'presentation';
  /** A one-line description for a picker, in the House voice. */
  readonly summary: string;
  readonly builtin: true;
  readonly version: typeof DISPLAY_STYLE_VERSION;
  /** Every canonical style follows the theme (contract §2.3). */
  readonly themeAware: true;

  /** `'mono'`: every mark in theme ink. `'entity'`: the mark's own color. */
  readonly inkPolicy: InkPolicy;
  readonly edgeTreatment: EdgeTreatment;
  /** Paper-mm pens; `null` exactly when `edgeTreatment` is `'hairline'`. */
  readonly pen: PenSetMm | null;
  /** The wobble calibration, or `null` for exact linework. */
  readonly wobble: WobbleParams | null;
  /** Technical's widened line ends (contract §6; `vertexEmphasis.ts`). */
  readonly vertexEmphasis: boolean;
  readonly faces: FaceLaw;
  /** Always false in the canonical four (contract §4.1, §4.4). */
  readonly shadows: false;
  readonly ambientOcclusion: false;

  readonly grid: boolean;
  readonly axes: boolean;
  /** Subordinate to the grid: never shown where the grid is hidden (§4). */
  readonly scaleBar: boolean;
  readonly construction: boolean;

  readonly tokens: DisplayStyleTokens;
}

function style(s: Omit<DisplayStyle, 'builtin' | 'version' | 'themeAware' | 'shadows' | 'ambientOcclusion' | 'tokens'>): DisplayStyle {
  return Object.freeze({
    ...s,
    builtin: true as const,
    version: DISPLAY_STYLE_VERSION,
    themeAware: true as const,
    shadows: false as const,
    ambientOcclusion: false as const,
    tokens: DISPLAY_STYLE_TOKENS,
  });
}

/** Technical — the working default (contract §4.1). */
export const TECHNICAL: DisplayStyle = style({
  id: 'builtin-technical',
  name: 'Technical',
  role: 'working',
  summary: 'Ink on paper at true pen weight. The working default.',
  inkPolicy: 'mono',
  edgeTreatment: 'pen',
  pen: TECHNICAL_PEN_SET,
  wobble: null,
  vertexEmphasis: true,
  faces: 'paper',
  grid: true,
  axes: true,
  scaleBar: true,
  construction: true,
});

/** Sketching — Technical, hand-drawn (contract §4.2). */
export const SKETCHING: DisplayStyle = style({
  id: 'builtin-sketching',
  name: 'Sketching',
  role: 'working',
  summary: 'Ink on paper, drawn by hand. Unruled.',
  inkPolicy: 'mono',
  edgeTreatment: 'pen',
  pen: TECHNICAL_PEN_SET,
  wobble: CANONICAL_WOBBLE,
  vertexEmphasis: false,
  faces: 'paper',
  grid: false,
  axes: false,
  scaleBar: false,
  construction: true,
});

/** CAD — no represented weight; color identifies (contract §4.3). */
export const CAD: DisplayStyle = style({
  id: 'builtin-cad',
  name: 'CAD',
  role: 'working',
  summary: 'Each mark in its own color, at a one-pixel hairline.',
  inkPolicy: 'entity',
  edgeTreatment: 'hairline',
  pen: null,
  wobble: null,
  vertexEmphasis: false,
  faces: 'paper',
  grid: true,
  axes: true,
  scaleBar: true,
  construction: true,
});

/** Diagrammatic — the presentation style (contract §4.4). */
export const DIAGRAMMATIC: DisplayStyle = style({
  id: 'builtin-diagrammatic',
  name: 'Diagrammatic',
  role: 'presentation',
  summary: 'Bold ink outlines over flat, unlit color. The work as an image.',
  inkPolicy: 'mono',
  edgeTreatment: 'pen',
  pen: DIAGRAMMATIC_PEN_SET,
  wobble: null,
  vertexEmphasis: false,
  faces: 'authored',
  grid: false,
  axes: false,
  scaleBar: false,
  construction: false,
});

/** The four, in contract order — the order every picker lists them in. */
export const DISPLAY_STYLES: readonly DisplayStyle[] = Object.freeze([
  TECHNICAL,
  SKETCHING,
  CAD,
  DIAGRAMMATIC,
]);

/** Is `id` one of the four reserved canonical ids? */
export function isCanonicalDisplayStyleId(id: unknown): id is CanonicalDisplayStyleId {
  return typeof id === 'string' && (CANONICAL_DISPLAY_STYLE_IDS as readonly string[]).includes(id);
}

/** The canonical style with `id`, or `undefined` for any other id. */
export function canonicalDisplayStyle(id: unknown): DisplayStyle | undefined {
  return DISPLAY_STYLES.find((s) => s.id === id);
}

/** Paper millimeters to CSS px at §8's nominal 96 px per inch. */
export function penMmToCssPx(mm: number): number {
  return (mm * 96) / 25.4;
}

/**
 * The on-screen width of a style's object-tier mark, in CSS px: the object
 * pen at 96 px per inch, or the hairline under CAD.
 */
export function objectStrokeCssPx(s: DisplayStyle): number {
  return s.pen ? penMmToCssPx(s.pen.object) : HAIRLINE_CSS_PX;
}
