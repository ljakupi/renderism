// What the performance check puts into the page before the app starts (Playwright's addInitScript):
// it watches layout shifts, long tasks, the images the gallery loads and, while asked to, which
// components React renders again. `installProbe` is sent to the browser as text, so it must not use
// anything outside itself.

export type Shift = { value: number; at: number; moved: string[] };
export type LoadedImage = { url: string; boxWidth: number };
/** Components rendered again: how many inside the part that was allowed to, how many outside, and where those were. */
export type Renders = { inside: number; outside: number; where: Record<string, number> };
/** The part of the page an event belongs to. */
export type Part = "chat" | "progress";

export type Probe = {
  shifts: Shift[];
  longTasks: { at: number; duration: number }[];
  galleryImages: LoadedImage[];
  /** Hands the page an event as if the server had sent it. */
  send(event: unknown): void;
  countRenders(part: Part): void;
  stopCounting(): Renders;
};

declare global {
  interface Window {
    perfProbe: Probe;
  }
}

export function installProbe() {
  /** A node of React's tree, as far as counting needs it. These fields are the ones React's own developer tools read. */
  type Fiber = { tag: number; flags: number; child: Fiber | null; sibling: Fiber | null; return: Fiber | null; alternate: Fiber | null; stateNode: unknown };

  const shifts: Shift[] = [];
  const longTasks: Probe["longTasks"] = [];
  const galleryImages: LoadedImage[] = [];

  /** Where an element is, in words: the nearest part of the page with a name. */
  const placeOf = (element: Element | null): string => {
    const named = element?.closest("[aria-label], header, main");
    return named ? (named.getAttribute("aria-label") ?? named.tagName.toLowerCase()) : "the whole page";
  };

  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      // Shifts right after a click or a key count here too: opening a view starts with a click.
      const shift = entry as PerformanceEntry & { value: number; sources?: { node: Node | null }[] };
      const moved = (shift.sources ?? []).map(({ node }) => placeOf(node instanceof Element ? node : (node?.parentElement ?? null)));
      shifts.push({ value: shift.value, at: shift.startTime, moved });
    }
  }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) longTasks.push({ at: entry.startTime, duration: entry.duration });
  }).observe({ type: "longtask", buffered: true });

  // `load` does not bubble, but it can be caught on its way down: every file every <img> of the canvas loads.
  document.addEventListener(
    "load",
    ({ target }) => {
      if (target instanceof HTMLImageElement && target.closest("main")) galleryImages.push({ url: target.currentSrc, boxWidth: target.getBoundingClientRect().width });
    },
    true,
  );

  let stream: EventSource | null = null;
  window.EventSource = class extends EventSource {
    constructor(url: string | URL, options?: EventSourceInit) {
      super(url, options);
      stream = this;
    }
  };

  let counting: Part | null = null;
  let renders: Renders = { inside: 0, outside: 0, where: {} };

  /** The element a component draws: its own first one, or else the one around it. */
  const elementOf = (fiber: Fiber): Element | null => {
    for (let down: Fiber | null = fiber; down; down = down.child) if (down.stateNode instanceof Element) return down.stateNode;
    for (let up = fiber.return; up; up = up.return) if (up.stateNode instanceof Element) return up.stateNode;
    return null;
  };
  const belongs = (element: Element | null): boolean => {
    if (!element) return false;
    const assistant = element.closest('aside[aria-label="Assistant"]');
    if (counting === "chat") return assistant !== null;
    // What shows a render's progress: its tile, the running indicator in the top bar, and the
    // assistant's line on what its running step does (the last line of the transcript).
    if (element.closest("li")?.querySelector('[role="progressbar"]')) return true;
    if (element.closest("header div:has(> button[aria-controls])")) return true;
    const line = element.closest('[aria-live="polite"] > *');
    return assistant !== null && line !== null && line.nextElementSibling === null;
  };

  const COMPONENTS = [0, 1, 11, 15]; // function, class, forwardRef and memo components
  const RENDERED = 1; // the flag React sets on a component that did its work in this commit
  const visit = (fiber: Fiber, before: Fiber | null) => {
    if (COMPONENTS.includes(fiber.tag) && (fiber.flags & RENDERED) !== 0 && before) {
      const element = elementOf(fiber);
      if (belongs(element)) renders.inside += 1;
      else {
        renders.outside += 1;
        const place = placeOf(element);
        renders.where[place] = (renders.where[place] ?? 0) + 1;
      }
    }
    // The same child as before: React left everything below as it was.
    if (before && fiber.child === before.child) return;
    for (let child = fiber.child; child; child = child.sibling) visit(child, child.alternate);
  };

  // React, in a production build too, reports every commit to this hook when it is there; it was made for React's developer tools.
  Object.assign(window, {
    __REACT_DEVTOOLS_GLOBAL_HOOK__: {
      renderers: new Map(),
      supportsFiber: true,
      checkDCE() {},
      inject: () => 1,
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      onCommitFiberRoot(_renderer: number, root: { current: Fiber }) {
        if (counting) visit(root.current, root.current.alternate);
      },
    },
  });

  window.perfProbe = {
    shifts,
    longTasks,
    galleryImages,
    send(event) {
      if (!stream) throw new Error("the page has not opened its event stream");
      stream.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(event) }));
    },
    countRenders(part) {
      counting = part;
      renders = { inside: 0, outside: 0, where: {} };
    },
    stopCounting() {
      counting = null;
      return renders;
    },
  };
}
