// Issue #55 (W10 · Keep the app fast with many renders), found in review: One view's code is fetched
// ahead once the page is at rest, with requestIdleCallback, which Safari does not have; opening
// Render there threw and took the whole project screen down. Contract, in apps/web/lib/when-idle.ts:
//
//   whenIdle(work: () => void): () => void
//
//     Runs `work` once, later, never during the call itself, and returns a function that cancels it.
//     - Where the browser has requestIdleCallback and cancelIdleCallback, they are used.
//     - Where it has neither, a timer (setTimeout) takes their place, of at most a few seconds.
//     Cancelling before the work has run means it never runs; cancelling afterwards does nothing.
//     The globals are looked up, under their bare names, when whenIdle is called.
//
// components/one-view-on-demand.tsx is to fetch One view's code through it, and not to call
// requestIdleCallback or cancelIdleCallback itself.
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";

// Loaded per test, so that while the module is missing each test fails on its own instead of the file not loading.
const idle = import("../lib/when-idle.ts" as string) as Promise<{ whenIdle: (work: () => void) => () => void }>;
idle.catch(() => {});

const globals = globalThis as { requestIdleCallback?: unknown; cancelIdleCallback?: unknown };
const A_FEW_SECONDS = 5_000;

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => {
  mock.timers.reset();
  delete globals.requestIdleCallback;
  delete globals.cancelIdleCallback;
});

/** A browser that has the two functions; `rest` is the moment its page comes to rest. */
function browserWithIdleCallbacks() {
  const waiting = new Map<number, () => void>();
  let handle = 0;
  globals.requestIdleCallback = (work: () => void) => {
    waiting.set(++handle, work);
    return handle;
  };
  globals.cancelIdleCallback = (cancelled: number) => void waiting.delete(cancelled);
  return {
    rest: () => {
      const due = [...waiting.values()];
      waiting.clear();
      for (const work of due) work();
    },
  };
}

test("in a browser without idle callbacks nothing throws and the work is done once, a little later", async () => {
  const { whenIdle } = await idle;
  const work = mock.fn();
  const cancel = whenIdle(work);
  assert.equal(work.mock.callCount(), 0, "not during the call itself");
  mock.timers.tick(A_FEW_SECONDS);
  assert.equal(work.mock.callCount(), 1);
  cancel(); // the screen closes after the work was done
  mock.timers.tick(A_FEW_SECONDS);
  assert.equal(work.mock.callCount(), 1);
});

test("in a browser without idle callbacks work cancelled before it ran is never done", async () => {
  const { whenIdle } = await idle;
  const work = mock.fn();
  whenIdle(work)();
  mock.timers.tick(A_FEW_SECONDS);
  assert.equal(work.mock.callCount(), 0);
});

test("in a browser with idle callbacks the work waits until the page is at rest, and is done once", async () => {
  const { whenIdle } = await idle;
  const page = browserWithIdleCallbacks();
  const work = mock.fn();
  whenIdle(work);
  mock.timers.tick(A_FEW_SECONDS);
  assert.equal(work.mock.callCount(), 0, "not while the page is busy, however long");
  page.rest();
  mock.timers.tick(A_FEW_SECONDS);
  assert.equal(work.mock.callCount(), 1);
});

test("in a browser with idle callbacks work cancelled before the page is at rest is never done", async () => {
  const { whenIdle } = await idle;
  const page = browserWithIdleCallbacks();
  const work = mock.fn();
  whenIdle(work)();
  page.rest();
  mock.timers.tick(A_FEW_SECONDS);
  assert.equal(work.mock.callCount(), 0);
});
