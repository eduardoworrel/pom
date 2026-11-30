/**
 * A dock window draws its screen in an iframe of this same panel, so the
 * screen's breakpoints and `matchMedia` read the window's size, not the
 * browser's (`components/pieces/windows.tsx`). The iframe's address carries
 * `?pom-window=1`; read once at start, because the screen inside navigates on
 * and its links drop the query.
 */
export const WINDOW_FRAME_PARAM = "pom-window";

const framed = (() => {
  try {
    return new URLSearchParams(window.location.search).get(WINDOW_FRAME_PARAM) === "1";
  } catch {
    return false;
  }
})();

/** Which dock app the window belongs to (`system:<key>`, `plugin:<code>`), read once like the flag. */
export const WINDOW_APP_PARAM = "pom-app";
const app = (() => {
  try {
    return new URLSearchParams(window.location.search).get(WINDOW_APP_PARAM);
  } catch {
    return null;
  }
})();

/** The dock app this window draws, so it can list that app's pages; `null` outside a window. */
export function windowApp(): string | null {
  return framed ? app : null;
}

/** Whether this page is the content of a dock window (no menu, top bar or dock). */
export function isWindowFrame(): boolean {
  return framed;
}

/** The iframe address that draws `path` (a route under the panel's basename) as a window's content. */
export function windowFrameUrl(path: string, appKey?: string, basename = "/admin-ui"): string {
  const url = new URL(`${basename}${path.startsWith("/") ? path : `/${path}`}`, window.location.origin);
  url.searchParams.set(WINDOW_FRAME_PARAM, "1");
  if (appKey) url.searchParams.set(WINDOW_APP_PARAM, appKey);
  return `${url.pathname}${url.search}${url.hash}`;
}

// Marks the document so `index.css` makes the frame see-through.
if (typeof document !== "undefined" && isWindowFrame()) document.documentElement.dataset.windowFrame = "";
