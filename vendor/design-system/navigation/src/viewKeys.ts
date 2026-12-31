/**
 * The keys that move a view (HOUSE_STYLE §20 *Keyboard*, V14; WCAG 2.1.1):
 * one table for every 2D and 3D View, so a view can be moved without a
 * pointer and no two apps disagree about which key does what.
 *
 * - **Arrows** pan a flat view a tenth of its size. In 3D they orbit
 *   {@link VIEW_KEY_ORBIT_DEG} a press, and with Shift they pan.
 * - **`+` / `=`** zoom in one wheel notch (1.1×) about the view's center,
 *   **`-`** zooms out.
 * - **`Shift+Z`** fits (§20 invariant 3).
 *
 * A key with Ctrl, ⌘ or Alt is never a view key: those belong to the app's
 * own shortcuts. {@link VIEW_KEY_ACTIONS} is the same table as action rows,
 * for an app that dispatches keys through its action registry (DR-044), so
 * the keys show in its menus and palette and can be remapped there; such an
 * app turns the view's own key handling off and invokes the view's
 * `command` from each action.
 *
 * Dependency-free, like the rest of `navigation/`.
 */

export type ViewKeyCommand =
    | 'pan-left' | 'pan-right' | 'pan-up' | 'pan-down'
    | 'orbit-left' | 'orbit-right' | 'orbit-up' | 'orbit-down'
    | 'zoom-in' | 'zoom-out' | 'fit';

/** What a key press carries that this table reads (a `KeyboardEvent` fits). */
export interface ViewKeyLike {
    readonly key: string;
    readonly shiftKey?: boolean;
    readonly ctrlKey?: boolean;
    readonly metaKey?: boolean;
    readonly altKey?: boolean;
}

/** An arrow pans this fraction of the view's width or height. */
export const VIEW_KEY_PAN_FRACTION = 0.1;
/** An arrow orbits a 3D view this many degrees. */
export const VIEW_KEY_ORBIT_DEG = 15;

const ARROWS: Record<string, 'left' | 'right' | 'up' | 'down'> = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
};

/**
 * The command a key press asks of a view, or null when it is not a view key.
 * `flat`: a 2D view, or a 3D view kept flat (arrows pan there, as an orbit
 * becomes a pan, §20 invariant 4).
 */
export function viewKeyCommand(e: ViewKeyLike, flat: boolean): ViewKeyCommand | null {
    if (e.ctrlKey || e.metaKey || e.altKey) return null;
    const arrow = ARROWS[e.key];
    if (arrow) return flat || e.shiftKey ? `pan-${arrow}` : `orbit-${arrow}`;
    if (e.key === '+' || e.key === '=') return 'zoom-in';
    if (e.key === '-' || e.key === '_') return 'zoom-out';
    if (e.shiftKey && e.key.toLowerCase() === 'z') return 'fit';
    return null;
}

/** One view key as an action row: what an app registers to dispatch it through its registry. */
export interface ViewKeyAction {
    /** A DR-044 action id in the `view` namespace. */
    readonly id: string;
    readonly label: string;
    readonly command: ViewKeyCommand;
    /** The default chord, as a menu letters it. */
    readonly keys: string;
    /** Which views have it: `'3d'` only for an orbit. */
    readonly views: '2d+3d' | '3d';
}

export const VIEW_KEY_ACTIONS: readonly ViewKeyAction[] = Object.freeze([
    { id: 'view.pan.left', label: 'Pan Left', command: 'pan-left', keys: '←', views: '2d+3d' },
    { id: 'view.pan.right', label: 'Pan Right', command: 'pan-right', keys: '→', views: '2d+3d' },
    { id: 'view.pan.up', label: 'Pan Up', command: 'pan-up', keys: '↑', views: '2d+3d' },
    { id: 'view.pan.down', label: 'Pan Down', command: 'pan-down', keys: '↓', views: '2d+3d' },
    { id: 'view.orbit.left', label: 'Orbit Left', command: 'orbit-left', keys: '←', views: '3d' },
    { id: 'view.orbit.right', label: 'Orbit Right', command: 'orbit-right', keys: '→', views: '3d' },
    { id: 'view.orbit.up', label: 'Orbit Up', command: 'orbit-up', keys: '↑', views: '3d' },
    { id: 'view.orbit.down', label: 'Orbit Down', command: 'orbit-down', keys: '↓', views: '3d' },
    { id: 'view.zoom.in', label: 'Zoom In', command: 'zoom-in', keys: '+', views: '2d+3d' },
    { id: 'view.zoom.out', label: 'Zoom Out', command: 'zoom-out', keys: '−', views: '2d+3d' },
    { id: 'view.zoom.fit', label: 'Zoom to Fit', command: 'fit', keys: '⇧Z', views: '2d+3d' },
] as const);

/** The default chord of a pan in 3D, where the bare arrow orbits. */
export function viewActionKeys(action: ViewKeyAction, flat: boolean): string {
    return !flat && action.command.startsWith('pan-') ? `⇧${action.keys}` : action.keys;
}
