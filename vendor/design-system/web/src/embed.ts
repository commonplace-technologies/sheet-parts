/**
 * Embedded or standalone (HOUSE_STYLE §18c, ruled 2026-12-11).
 *
 * An app runs embedded when it is in a frame on another page (a portfolio
 * entry, a doc), and standalone when it is the top-level window, which
 * includes the host's "View standalone →". Over a view (3D or 2D) the settings panel
 * starts folded embedded and open standalone; `?panel=open` or
 * `?panel=folded` on the app's URL overrides both. Nothing else decides it:
 * not the window's width, not a remembered choice.
 *
 * The other half of the embed protocol, the theme, is `followEmbedder` in
 * `theme.ts`.
 */

/** Whether this page is in a frame. A cross-origin parent still counts. */
export function isEmbedded(win: Pick<Window, 'self' | 'top'> | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  if (!win) return false;
  try {
    return win.self !== win.top;
  } catch {
    // A browser that refuses even to compare a foreign top: we are framed.
    return true;
  }
}

/** The panel a URL's query asks for (`?panel=open|folded`), if any. */
export function panelFromSearch(search: string): 'open' | 'folded' | null {
  const asked = new URLSearchParams(search).get('panel');
  return asked === 'open' || asked === 'folded' ? asked : null;
}

/**
 * Whether the settings panel starts open: the URL's `?panel=` if it says,
 * otherwise open standalone and folded embedded.
 */
export function panelStartsOpen(
  search: string = typeof window === 'undefined' ? '' : window.location.search,
  embedded: boolean = isEmbedded(),
): boolean {
  const asked = panelFromSearch(search);
  return asked ? asked === 'open' : !embedded;
}
