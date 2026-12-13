// Whether the views panel and the assistant are open, remembered in the browser. Cookies rather
// than localStorage, so the server draws the screen the way it was left and nothing moves on load.

export type ShellLayout = { viewsOpen: boolean; assistantOpen: boolean };
export type LayoutPart = keyof ShellLayout;

const COOKIES: Record<LayoutPart, string> = { viewsOpen: "renderism-views", assistantOpen: "renderism-assistant" };
const CLOSED = "closed";

/** The layout as the cookies left it; both parts are open until the user closes them. */
export function readLayout(cookie: (name: string) => string | undefined): ShellLayout {
  return { viewsOpen: cookie(COOKIES.viewsOpen) !== CLOSED, assistantOpen: cookie(COOKIES.assistantOpen) !== CLOSED };
}

/** Remember, in the browser, whether a part of the screen is open. */
export function rememberLayout(part: LayoutPart, open: boolean) {
  document.cookie = `${COOKIES[part]}=${open ? "open" : CLOSED}; path=/; max-age=31536000; samesite=lax`;
}
