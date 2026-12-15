/** How long the work waits in a browser that cannot say when the page is at rest. */
const WITHOUT_IDLE_MS = 1000;

/**
 * Runs `work` once, when the page is at rest, and returns a function that cancels it. Safari has no
 * idle callbacks; there the work runs after a moment instead.
 */
export function whenIdle(work: () => void): () => void {
  if (typeof requestIdleCallback === "function" && typeof cancelIdleCallback === "function") {
    const idle = requestIdleCallback(() => work());
    return () => cancelIdleCallback(idle);
  }
  const timer = setTimeout(work, WITHOUT_IDLE_MS);
  return () => clearTimeout(timer);
}
