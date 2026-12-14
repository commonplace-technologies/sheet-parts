/**
 * The right-press arbiter — what a right press means on a canvas (House
 * Style §20 invariants 5 and 6, and its macOS paragraph; platform DR-029
 * §2.3).
 *
 * The right button is bound twice on every Commonplace canvas: a DRAG moves
 * the camera (pan, or orbit under *Right orbits*), and a CLICK opens a menu
 * or ends a live gesture. The browser adds a third claimant, its own
 * `contextmenu`, and fires it at a different moment on each platform. This
 * module decides, one event at a time, which of those a press is. It is the
 * one copy of four that Modeler, Drafter, Editor and Simulator each grew
 * (`navigation/README.md` records how they differed and what was kept).
 *
 * **Pure.** Facts in, a verdict out. It reads no DOM, calls no callbacks and
 * never reads a clock: the caller passes the event's structural facts
 * (`button`, `ctrlKey`, `x`, `y`), the time (`now`, in ms from any monotonic
 * clock) and the context (`live`, `mac`, the preset's `gestureRightClick`),
 * and acts on the answer. It is a class only because a press is decided
 * across several events; each instance is one canvas's memory of the press
 * in flight.
 *
 * **What a right press is.** Button 2 anywhere, or, on macOS only, Ctrl +
 * the primary button: the one-button mouse's right click, idle or live,
 * click or drag (§20, owner ruling 2026-09-27). Off macOS, Ctrl + primary is
 * an ordinary press for the tool. A macOS Ctrl + primary press is released
 * as button 0, so a release is matched to its press by the button that
 * PRESSED, never by Ctrl, which may already be up.
 *
 * **The event orders it survives.**
 *  - macOS / Linux: `mousedown` → `contextmenu` → `mousemove…` → `mouseup`.
 *    The menu event arrives while the press is undecided, so it is kept
 *    away (a native menu would capture the pointer and no drag could start),
 *    and the release decides.
 *  - Windows: `mousedown` → `mousemove…` → `mouseup` → `contextmenu`, the
 *    menu arriving only after the release however long the hold. The release
 *    leaves a one-shot mark that the menu event consumes.
 *  - A `contextmenu` BEFORE its `mousedown` (listener order is not something
 *    to bet a document on). With a gesture live, the menu event ends it, and
 *    the late press of the same click is swallowed rather than read as a
 *    fresh idle click that would open a menu over what it just ended.
 *  - A `contextmenu` with no press at all: the keyboard's Menu key or
 *    Shift+F10. It ends a live gesture, or else is the app's idle outcome.
 *
 * **Invariant 6.** A right press that moves more than
 * {@link CLICK_DRAG_THRESHOLD_PX} CSS px (Euclidean) from its press point is
 * a drag, for good: coming back does not make it a click. A drag never opens
 * a menu, in either order. Under the threshold it is a click, so hand jitter
 * never moves the camera.
 *
 * **Invariant 5.** A right press during a live gesture ends it and opens no
 * menu. Under *Middle orbits* and *Middle pans* it cancels at the press.
 * Under *Right orbits* it finishes, but the right button there also orbits,
 * and orbiting mid-command must not end the command, so the press waits for
 * its release: a click finishes, a drag moved the camera and leaves the
 * gesture live.
 *
 * **The idle click is the app's choice** ({@link IdleRightClick}): its own
 * menu (Modeler, Drafter), the browser's (a view-only surface that has none),
 * or nothing (Editor's graph, Simulator). Everything else is the law and is
 * the same in every app.
 *
 * **No leak.** Every mark is one-shot and bounded: consumed by the menu event
 * it was set for, cleared by any later press, and expired
 * {@link SUPPRESS_WINDOW_MS} after the press's last activity (its press, or
 * its release, so a long Windows hold still suppresses). A later keyboard
 * menu always gets its answer.
 *
 * Canonical source: platform/design-system/navigation. Consumers vendor
 * `src/` verbatim and drift-check it; never fork.
 */

import type { GestureRightClick } from './navigationPresets';

/**
 * How long, in ms, a press's mark stays ours after the press's last activity.
 * Bounds every suppression: the Windows menu after a release, and the late
 * press after a menu that came first.
 */
export const SUPPRESS_WINDOW_MS = 500;

/**
 * How far (CSS px, Euclidean) a right press may travel from its press point
 * and still be a click (§20 invariant 6). Moving MORE than this makes it a
 * drag. 4 px matches Rhino's click-versus-drag threshold: enough to absorb
 * hand jitter on a real click, small enough that any deliberate drag clears
 * it at once.
 */
export const CLICK_DRAG_THRESHOLD_PX = 4;

/**
 * What an idle right CLICK means on this canvas, the one place apps differ.
 *  - `'appMenu'`: the app's own menu. The release answers `'openMenu'`, and
 *    the browser's menu is kept away in both orders (Modeler, Drafter).
 *  - `'browser'`: the browser's native menu, where the platform sends it
 *    after the release (Windows). On macOS and Linux that menu arrived at the
 *    press, while the press could still become a drag, and had to be kept
 *    away; it cannot be replayed, so a click there shows no menu. A
 *    view-only surface with no menu of its own.
 *  - `'nothing'`: no menu, and the browser's is kept away too, so "Back /
 *    Reload / Inspect" never opens over the canvas (Editor's graph,
 *    Simulator).
 */
export type IdleRightClick = 'appMenu' | 'browser' | 'nothing';

/** Options fixed for the life of one canvas's arbiter. */
export interface RightPressOptions {
    /** What an idle right click means here. Defaults to `'appMenu'`. */
    readonly idleClick?: IdleRightClick;
}

/** The facts of a `mousedown` (or `pointerdown`) on the canvas. */
export interface PressFacts {
    /** `MouseEvent.button`. */
    readonly button: number;
    readonly ctrlKey: boolean;
    /** The press point, client CSS px: the origin of the click-or-drag test. */
    readonly x: number;
    readonly y: number;
    /** Monotonic time, ms. */
    readonly now: number;
    /** A gesture is in flight right now (a tool mid-gesture, a gizmo, a marquee…). */
    readonly live: boolean;
    /** macOS: Ctrl + primary is the right press. */
    readonly mac: boolean;
    /**
     * What a right-click does to a live gesture under the current preset:
     * `rightClickDuringGesture(preset)`. Omitted → `'cancel'`.
     */
    readonly gestureRightClick?: GestureRightClick;
}

/** The facts of a `mouseup` (or `pointerup`), wherever it lands. */
export interface ReleaseFacts {
    /** `MouseEvent.button`: the PHYSICAL button released (0 ends a macOS Ctrl+click). */
    readonly button: number;
    readonly now: number;
    /**
     * Whether a gesture is still live. Omitted → assumed live. A *Right
     * orbits* click answers `'finish'` only while there is something to
     * finish.
     */
    readonly live?: boolean;
}

/** The facts of a `contextmenu` event on the canvas. */
export interface MenuFacts {
    readonly now: number;
    readonly live: boolean;
    /** As on {@link PressFacts}. Omitted → `'cancel'`. */
    readonly gestureRightClick?: GestureRightClick;
}

/**
 * What to do with a press:
 *  - `'pass'`: not a right press. The tool's, as usual.
 *  - `'cancel'`: cancel the live gesture now (never commit). The press goes
 *    no further and does not drag.
 *  - `'drag'`: a right press awaiting its click-or-drag decision, idle or
 *    (under *Right orbits*) live. It goes no further than the camera: arm
 *    the camera drag, report movement to {@link RightPressArbiter.onMove},
 *    and move the camera only once that says it is a drag. The release
 *    decides the rest.
 *  - `'suppress'`: the late press of a click whose menu event already ended
 *    the gesture. It goes nowhere and does not drag.
 */
export type PressVerdict = 'pass' | 'cancel' | 'drag' | 'suppress';

/**
 * What a release decided:
 *  - `'pass'`: not a right press's release. The tool's.
 *  - `'none'`: ours, and nothing to do (a drag ended, a canceling or
 *    swallowed press let go, a duplicate report). Keep it from the tool.
 *  - `'finish'`: a *Right orbits* click during a live gesture. Finish it,
 *    as Enter would with an empty value field (a gesture with no finish
 *    falls back to cancel, which is the caller's call).
 *  - `'openMenu'`: an idle click with `idleClick: 'appMenu'`. Open the app's
 *    menu now, at the release point.
 */
export type ReleaseVerdict = 'pass' | 'none' | 'finish' | 'openMenu';

/**
 * What to do with a `contextmenu` event:
 *  - `'suppress'`: `preventDefault()` it; it belongs to a press already
 *    decided (or still being decided), or the canvas has no menu.
 *  - `'browser'`: leave it alone; the native menu opens.
 *  - `'openMenu'`: `preventDefault()` it and open the app's menu now (no
 *    press explains it: the keyboard's Menu key or Shift+F10, idle).
 *  - `'cancel'` / `'finish'`: `preventDefault()` it and end the live gesture
 *    that way. No press explains it, so there is no drag to wait for.
 */
export type MenuVerdict = 'suppress' | 'browser' | 'openMenu' | 'cancel' | 'finish';

/**
 * Whether a press is a right press: button 2 anywhere, or, on macOS only,
 * Ctrl + the primary button (§20's macOS paragraph, owner ruling 2026-09-27).
 */
export function isSecondaryPress(button: number, ctrlKey: boolean, mac: boolean): boolean {
    return button === 2 || (mac && button === 0 && ctrlKey);
}

/**
 * The modifier keys a right press's camera drag resolves with. A macOS Ctrl +
 * primary press spent its Ctrl on being a right press, so it reads as a PLAIN
 * right press, never as "Ctrl + right" (§20's macOS paragraph): under *Right
 * orbits* it orbits, not drag-zooms. Pass the result to
 * `resolveDragAction(preset, 'right', keys, …)`. Button 2 keeps its keys.
 */
export function rightPressKeys<K extends { readonly ctrlKey: boolean }>(button: number, keys: K): K {
    return button === 2 ? keys : { ...keys, ctrlKey: false };
}

/** A right press held and not yet decided. */
interface PendingPress {
    /** The physical button that pressed: 2, or 0 for a macOS Ctrl+click. */
    readonly button: number;
    readonly x: number;
    readonly y: number;
    dragged: boolean;
    /** Made during a live gesture (*Right orbits*): the release finishes. */
    readonly live: boolean;
    /** Its own `contextmenu` already came (macOS / Linux order). */
    menuSeen: boolean;
}

/** A one-shot answer waiting for the menu event that belongs to a press. */
interface Mark {
    at: number;
    /** The physical button of the press it belongs to (-1: the keyboard). */
    readonly button: number;
    /** What that menu event gets. */
    readonly menu: 'suppress' | 'browser';
}

/** One canvas's right-press arbiter. */
export class RightPressArbiter {
    private readonly idleClick: IdleRightClick;
    private pendingPress: PendingPress | null = null;
    private mark: Mark | null = null;
    /** A decided press whose release is still to come and is ours (cancel, swallow). */
    private claimed: number | null = null;
    /** When a menu event ended a live gesture before any press was seen. */
    private menuEndedAt: number | null = null;

    constructor(options: RightPressOptions = {}) {
        this.idleClick = options.idleClick ?? 'appMenu';
    }

    /** A right press is held and undecided (a `'drag'` verdict not yet released). */
    get pending(): boolean {
        return this.pendingPress !== null;
    }

    /** The held right press has crossed the threshold: the camera may move. */
    get dragging(): boolean {
        return this.pendingPress?.dragged ?? false;
    }

    /** A press on the canvas. */
    onPress(f: PressFacts): PressVerdict {
        // Any press supersedes the press before it.
        this.pendingPress = null;
        this.claimed = null;
        if (!isSecondaryPress(f.button, f.ctrlKey, f.mac)) {
            // An ordinary press: no earlier press's menu is still coming.
            this.mark = null;
            this.menuEndedAt = null;
            return 'pass';
        }
        if (fresh(this.menuEndedAt, f.now)) {
            // The menu event came first and already ended the gesture; this
            // is the same click arriving late.
            this.menuEndedAt = null;
            this.mark = null;
            this.claimed = f.button;
            return 'suppress';
        }
        this.menuEndedAt = null;
        if (f.live) {
            this.mark = { at: f.now, button: f.button, menu: 'suppress' };
            if (f.gestureRightClick === 'finish') {
                // Right orbits: the right button also orbits. The release
                // decides; a macOS Ctrl+click waits exactly like button 2.
                this.pendingPress = pending(f, true);
                return 'drag';
            }
            this.claimed = f.button;
            return 'cancel';
        }
        // Idle: a camera drag, or, released in place, the idle click.
        this.mark = null;
        this.pendingPress = pending(f, false);
        return 'drag';
    }

    /**
     * Pointer movement, client CSS px. True once the held right press has
     * moved more than {@link CLICK_DRAG_THRESHOLD_PX} from its press point,
     * and for good. False with no right press held.
     */
    onMove(x: number, y: number): boolean {
        const p = this.pendingPress;
        if (p === null) return false;
        if (!p.dragged) {
            const dx = x - p.x;
            const dy = y - p.y;
            if (dx * dx + dy * dy > CLICK_DRAG_THRESHOLD_PX * CLICK_DRAG_THRESHOLD_PX) p.dragged = true;
        }
        return p.dragged;
    }

    /** A release, wherever it lands. Idempotent: a second report of it answers `'none'`. */
    onRelease(f: ReleaseFacts): ReleaseVerdict {
        const p = this.pendingPress;
        if (p !== null && f.button === p.button) {
            this.pendingPress = null;
            const click = !p.dragged;
            if (p.live) {
                // Its menu, if still to come (Windows), is ours from now.
                if (!p.menuSeen) this.mark = { at: f.now, button: p.button, menu: 'suppress' };
                else this.mark = null;
                return click && f.live !== false ? 'finish' : 'none';
            }
            this.mark = p.menuSeen
                ? null
                : { at: f.now, button: p.button, menu: click && this.idleClick === 'browser' ? 'browser' : 'suppress' };
            return click && this.idleClick === 'appMenu' ? 'openMenu' : 'none';
        }
        if (this.claimed !== null && f.button === this.claimed) {
            this.claimed = null;
            // A canceling press held long (Windows): its menu is still ours.
            if (this.mark !== null && this.mark.button === f.button) this.mark.at = f.now;
            return 'none';
        }
        // The right button is never the tool's.
        return f.button === 2 ? 'none' : 'pass';
    }

    /** A `contextmenu` event on the canvas. */
    onContextMenu(f: MenuFacts): MenuVerdict {
        const p = this.pendingPress;
        if (p !== null) {
            // Still held (macOS / Linux order): it may yet be a drag.
            p.menuSeen = true;
            return 'suppress';
        }
        // A press's own menu, checked BEFORE `live`: under Right orbits a
        // drag leaves the gesture live, and its Windows menu must not end it.
        const m = this.mark;
        if (m !== null) {
            this.mark = null;
            if (fresh(m.at, f.now)) return m.menu;
        }
        if (f.live) {
            // No press explains it: the keyboard, or a menu that beat its press.
            this.menuEndedAt = f.now;
            return f.gestureRightClick === 'finish' ? 'finish' : 'cancel';
        }
        return this.idleOutcome();
    }

    /**
     * A `contextmenu` that did NOT land on the canvas: on the app's menu the
     * release just opened (Windows order), or wherever the keyboard's went.
     * `'suppress'` when it belongs to our press or key; otherwise
     * `'browser'`. Consumes the mark.
     */
    onStrayContextMenu(now: number): 'suppress' | 'browser' {
        if (this.pendingPress !== null) return 'suppress';
        const m = this.mark;
        if (m === null) return 'browser';
        this.mark = null;
        return fresh(m.at, now) ? m.menu : 'browser';
    }

    /**
     * The app opened its menu on the Menu key or Shift+F10 itself: keep away
     * the `contextmenu` the key produces (on the key-up, on Windows).
     */
    markKeyboardMenu(now: number): void {
        this.mark = { at: now, button: -1, menu: 'suppress' };
    }

    /** Forget the press in flight (a `pointercancel`, a lost capture, an unmount). */
    abort(): void {
        this.pendingPress = null;
        this.claimed = null;
    }

    private idleOutcome(): MenuVerdict {
        if (this.idleClick === 'appMenu') return 'openMenu';
        return this.idleClick === 'browser' ? 'browser' : 'suppress';
    }
}

function pending(f: PressFacts, live: boolean): PendingPress {
    return { button: f.button, x: f.x, y: f.y, dragged: false, live, menuSeen: false };
}

function fresh(at: number | null, now: number): boolean {
    return at !== null && now - at <= SUPPRESS_WINDOW_MS;
}
