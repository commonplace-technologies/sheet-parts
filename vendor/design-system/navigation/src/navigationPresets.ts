/**
 * Navigation presets — which mouse button moves the camera (House Style
 * §20, platform DR-029; first built in Modeler under its plan 093).
 *
 * People arrive with a mouse-camera reflex another tool trained into
 * them, and those tools disagree: the middle button orbits in Blender,
 * pans in AutoCAD, and the right button orbits in Rhino. So the law
 * offers three presets and one wheel switch. This module is the preset
 * TABLE (as data, so the cursor, the Help card and the onboarding all
 * read one source) and the per-device PREFERENCE STORE.
 *
 * It is deliberately engine-free — no three.js, no React — because §20
 * says the table ships once and every app reads it (DR-029 §2.3). How the
 * camera orbits or pans is the consumer's viewport's business, in its own
 * engine (DR-019; Modeler's middle-drag resolver and scene controller are
 * the reference implementation); WHICH button does it is decided here.
 *
 * Canonical source: platform/design-system/navigation. Consumers vendor
 * `src/` verbatim and drift-check it; never fork.
 *
 * ## The invariants the table cannot express, and where they live
 *
 *   1. The primary button belongs to the work — the table has no `left`.
 *   2. The wheel zooms about the cursor — the consumer's wheel handler
 *      (Modeler's `SceneController` is the reference).
 *   3. Zoom to extents is a middle double-click and `Shift+Z` — unchanged
 *      in every preset.
 *   4. On a flat view, orbit becomes pan — {@link resolveDragAction}'s
 *      `flatView` flag.
 *   5. A right-click during a live gesture ends it —
 *      {@link rightClickDuringGesture}.
 *   6. A right press that drags never opens the menu — `RightPressArbiter`
 *      in `./rightPressArbiter.ts`, with the macOS Ctrl + primary press
 *      (see this module's README).
 *   7. Trackpad gestures are outside the presets — the consumer's trackpad
 *      handler never reads this module except for {@link applyWheelDirection}
 *      on a MOUSE wheel.
 *
 * ## Storage
 *
 * Per device, never per model: `localStorage` under the House
 * `commonplace.*` namespace, guarded against environments where it
 * throws. Same shape as Modeler's pointing-device store — a getter, a
 * persisting setter and a subscribe for `useSyncExternalStore`. Unlike
 * that store, the default IS written when chosen, so
 * {@link hasChosenNavigation} can tell "never asked" from "asked, and
 * kept the default".
 */

/** A navigation preset's id — the stored value. */
export type NavigationPreset = 'middle-orbits' | 'middle-pans' | 'right-orbits';

/** Which way a forward wheel roll zooms. */
export type WheelDirection = 'forward-in' | 'forward-out';

/** A camera drag. `dolly` is a drag-zoom. */
export type CameraAction = 'orbit' | 'pan' | 'dolly';

/** The buttons a preset maps. The primary button is never one (invariant 1). */
export type NavigationButton = 'middle' | 'right';

/**
 * The modifier class of a press: Shift wins over Ctrl / Cmd, so a
 * Shift+Ctrl press reads as Shift.
 */
export type ModifierClass = 'none' | 'shift' | 'ctrl';

/** The modifier keys of the pressing event. */
export interface NavigationModifierKeys {
    readonly shiftKey: boolean;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
}

/** What a right-click does while a gesture is live (invariant 5). */
export type GestureRightClick = 'cancel' | 'finish';

/** One preset, as the law states it. */
export interface NavigationPresetSpec {
    readonly id: NavigationPreset;
    /** The label — named by what it does, never by another tool. */
    readonly name: string;
    /** The subtitle — the only place other tools are named (nominatively). */
    readonly subtitle: string;
    /** `drag[button][modifier]` → the camera action. */
    readonly drag: Readonly<Record<NavigationButton, Readonly<Record<ModifierClass, CameraAction>>>>;
    readonly rightClickDuringGesture: GestureRightClick;
}

/**
 * The three presets, in the order every app shows them (§20). The first
 * is the default.
 *
 * Cells the §20 table leaves as "—" are filled so that no modifier ever
 * turns a camera drag into nothing: Ctrl / Cmd follows Shift on the middle
 * button (as Modeler did before presets), and the right button pans
 * whatever is held unless the preset says otherwise.
 */
export const NAVIGATION_PRESETS: readonly NavigationPresetSpec[] = [
    {
        id: 'middle-orbits',
        name: 'Middle orbits',
        subtitle: 'Like Blender, SolidWorks',
        drag: {
            middle: { none: 'orbit', shift: 'pan', ctrl: 'pan' },
            right: { none: 'pan', shift: 'pan', ctrl: 'pan' },
        },
        rightClickDuringGesture: 'cancel',
    },
    {
        id: 'middle-pans',
        name: 'Middle pans',
        subtitle: 'Like AutoCAD, Revit, Archicad',
        drag: {
            middle: { none: 'pan', shift: 'orbit', ctrl: 'orbit' },
            right: { none: 'pan', shift: 'pan', ctrl: 'pan' },
        },
        rightClickDuringGesture: 'cancel',
    },
    {
        id: 'right-orbits',
        name: 'Right orbits',
        subtitle: 'Like Rhino, Onshape',
        drag: {
            middle: { none: 'pan', shift: 'pan', ctrl: 'pan' },
            right: { none: 'orbit', shift: 'pan', ctrl: 'dolly' },
        },
        rightClickDuringGesture: 'finish',
    },
];

/** The default preset. */
export const DEFAULT_NAVIGATION_PRESET: NavigationPreset = 'middle-orbits';

/** The default wheel direction. */
export const DEFAULT_WHEEL_DIRECTION: WheelDirection = 'forward-in';

/** Look up a preset's spec. */
export function navigationPresetSpec(id: NavigationPreset): NavigationPresetSpec {
    const spec = NAVIGATION_PRESETS.find((p) => p.id === id);
    if (!spec) throw new Error(`unknown navigation preset: ${id}`);
    return spec;
}

/** The modifier class of a press. */
export function modifierClass(keys: NavigationModifierKeys): ModifierClass {
    if (keys.shiftKey) return 'shift';
    if (keys.ctrlKey || keys.metaKey) return 'ctrl';
    return 'none';
}

/**
 * The camera action a drag pressed now performs. On a flat view (a plan,
 * an elevation, a drawing plane) orbit becomes pan — invariant 4 — so no
 * pointer gesture can tip the camera off the plane.
 */
export function resolveDragAction(
    preset: NavigationPreset,
    button: NavigationButton,
    keys: NavigationModifierKeys,
    opts: { readonly flatView: boolean },
): CameraAction {
    const action = navigationPresetSpec(preset).drag[button][modifierClass(keys)];
    return opts.flatView && action === 'orbit' ? 'pan' : action;
}

/** What a right-click does during a live gesture under `preset`. */
export function rightClickDuringGesture(preset: NavigationPreset): GestureRightClick {
    return navigationPresetSpec(preset).rightClickDuringGesture;
}

/**
 * A MOUSE wheel's `deltaY`, in the "negative = zoom in" sense the viewport
 * reads, under `direction`. Never apply it to a trackpad or a pinch
 * (invariant 7): those follow the OS's own scrolling setting.
 */
export function applyWheelDirection(deltaY: number, direction: WheelDirection): number {
    return direction === 'forward-out' ? -deltaY : deltaY;
}

// ── Describing a preset (Help ▸ Navigation, the onboarding result card) ──

/** One line of a preset's description. */
export interface NavigationGestureLine {
    readonly gesture: string;
    readonly action: string;
}

const ACTION_WORD: Record<CameraAction, string> = { orbit: 'Orbit', pan: 'Pan', dolly: 'Zoom' };
const BUTTON_WORD: Record<NavigationButton, string> = { middle: 'Middle-drag', right: 'Right-drag' };
const MOD_PREFIX: Record<ModifierClass, string> = { none: '', shift: 'Shift + ', ctrl: 'Ctrl + ' };

/**
 * The preset as lines a person reads, generated from the table so the
 * words cannot drift from the behavior. Modifier rows that merely repeat
 * the plain drag are left out.
 *
 * `flatView: true` describes the preset on a permanent flat view (a 2D app,
 * invariant 4): every orbit reads as the pan it becomes there, so no line
 * can promise an orbit the app will never do. Drafter's navigation check
 * reads it this way.
 */
export function describeNavigationPreset(
    preset: NavigationPreset,
    wheel: WheelDirection = DEFAULT_WHEEL_DIRECTION,
    opts: { readonly flatView?: boolean } = {},
): NavigationGestureLine[] {
    const spec = navigationPresetSpec(preset);
    const flat = (a: CameraAction): CameraAction => (opts.flatView && a === 'orbit' ? 'pan' : a);
    const lines: NavigationGestureLine[] = [];
    for (const button of ['middle', 'right'] as const) {
        const row = spec.drag[button];
        const plain = flat(row.none);
        lines.push({ gesture: BUTTON_WORD[button], action: ACTION_WORD[plain] });
        for (const mod of ['shift', 'ctrl'] as const) {
            const action = flat(row[mod]);
            if (action !== plain) {
                lines.push({ gesture: `${MOD_PREFIX[mod]}${BUTTON_WORD[button].toLowerCase()}`, action: ACTION_WORD[action] });
            }
        }
    }
    lines.push({
        gesture: 'Scroll',
        action: wheel === 'forward-in' ? 'Zoom (forward zooms in)' : 'Zoom (forward zooms out)',
    });
    lines.push({ gesture: 'Double-click middle, or Shift+Z', action: 'Zoom to extents' });
    lines.push({
        gesture: 'Right-click during a gesture',
        action: spec.rightClickDuringGesture === 'finish' ? 'Finish it' : 'Cancel it',
    });
    return lines;
}

// ── The preference store ────────────────────────────────────────────────

/** The storage keys (§20). */
export const NAVIGATION_STORAGE_KEY = 'commonplace.navigation';
export const WHEEL_STORAGE_KEY = 'commonplace.wheel';
/**
 * Which pointing device sends this device's wheel events, when the person
 * has pinned it: `'mouse'` or `'trackpad'`; absent is `'auto'` (guessed per
 * stream by `classifyWheel`). Modeler kept this as its own `pointingDevice`
 * key; it is shared so every Commonplace view reads one answer.
 */
export const POINTING_DEVICE_STORAGE_KEY = 'commonplace.pointingDevice';

const PRESET_IDS: readonly string[] = NAVIGATION_PRESETS.map((p) => p.id);

function readKey(key: string): string | null {
    try {
        return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    } catch {
        return null;
    }
}

function writeKey(key: string, value: string): void {
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
    } catch {
        // Unpersisted but still applied for this session.
    }
}

let cachedPreset: NavigationPreset | null = null;
let cachedWheel: WheelDirection | null = null;
let cachedDevice: 'auto' | 'mouse' | 'trackpad' | null = null;
/** Set when a choice was made this session but could not be persisted. */
let chosenThisSession = false;
const listeners = new Set<() => void>();

function publish(): void {
    for (const cb of listeners) cb();
}

/** The current preset. */
export function getNavigationPreset(): NavigationPreset {
    if (cachedPreset === null) {
        const v = readKey(NAVIGATION_STORAGE_KEY);
        cachedPreset = v !== null && PRESET_IDS.includes(v) ? (v as NavigationPreset) : DEFAULT_NAVIGATION_PRESET;
    }
    return cachedPreset;
}

/**
 * Set, persist and publish the preset. The default is written too, so a
 * person who kept it is not asked again.
 */
export function setNavigationPreset(next: NavigationPreset): void {
    navigationPresetSpec(next); // throws on an unknown id
    // Read BEFORE writing: a cold cache would otherwise read the new value
    // back from storage and swallow the change.
    const changed = getNavigationPreset() !== next;
    chosenThisSession = true;
    writeKey(NAVIGATION_STORAGE_KEY, next);
    if (!changed) return;
    cachedPreset = next;
    publish();
}

/** The current wheel direction. */
export function getWheelDirection(): WheelDirection {
    if (cachedWheel === null) {
        cachedWheel = readKey(WHEEL_STORAGE_KEY) === 'forward-out' ? 'forward-out' : DEFAULT_WHEEL_DIRECTION;
    }
    return cachedWheel;
}

/** Set, persist and publish the wheel direction. */
export function setWheelDirection(next: WheelDirection): void {
    const changed = getWheelDirection() !== next;
    writeKey(WHEEL_STORAGE_KEY, next);
    if (!changed) return;
    cachedWheel = next;
    publish();
}

/** The pinned pointing device, or `'auto'` (pass it to `classifyWheel`). */
export function getPointingDevice(): 'auto' | 'mouse' | 'trackpad' {
    if (cachedDevice === null) {
        const v = readKey(POINTING_DEVICE_STORAGE_KEY);
        cachedDevice = v === 'mouse' || v === 'trackpad' ? v : 'auto';
    }
    return cachedDevice;
}

/** Pin (or, with `'auto'`, unpin), persist and publish the pointing device. */
export function setPointingDevice(next: 'auto' | 'mouse' | 'trackpad'): void {
    const changed = getPointingDevice() !== next;
    writeKey(POINTING_DEVICE_STORAGE_KEY, next);
    if (!changed) return;
    cachedDevice = next;
    publish();
}

/**
 * Whether this person has chosen a preset on this device — including
 * choosing to keep the default. The onboarding asks only when this is
 * false.
 */
export function hasChosenNavigation(): boolean {
    if (chosenThisSession) return true;
    const v = readKey(NAVIGATION_STORAGE_KEY);
    return v !== null && PRESET_IDS.includes(v);
}

/** Subscribe to preset or wheel changes; returns the unsubscribe. */
export function subscribeNavigation(cb: () => void): () => void {
    listeners.add(cb);
    return () => {
        listeners.delete(cb);
    };
}

/** Test seam: forget the cache so the next read hits storage. */
export function resetNavigationPresetsForTest(): void {
    cachedPreset = null;
    cachedWheel = null;
    cachedDevice = null;
    chosenThisSession = false;
    listeners.clear();
}

/**
 * The preference store as one object, for the web library's
 * `NavigationSettingsFields` (its `store` prop). The web library declares
 * the shape rather than importing this module, so the two stay vendorable
 * apart.
 */
export const NAVIGATION_SETTINGS = {
    presets: NAVIGATION_PRESETS,
    getPreset: getNavigationPreset,
    setPreset: setNavigationPreset,
    getWheel: getWheelDirection,
    setWheel: setWheelDirection,
    subscribe: subscribeNavigation,
} as const;
