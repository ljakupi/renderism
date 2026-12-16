// Issue #114 (W24 · Draw on an uploaded view), review round 1: two pages open on the same view. What a
// page shows has to end up as what the server holds, or its next edit deletes what the other page drew.
//
// The contract
//   1. Every page ends up showing what the server holds, once every save is answered and every event has
//      arrived, whatever the marks were before: marks that another page put back to something this page
//      once sent are news like any others. The next edit builds on them.
//   2. A page's own saves come back to it as events, late or several at once. They change nothing here:
//      not the marks shown, not even the object they are in (a stroke or a move under way goes on), nor the undo history.
//      The same holds for an event that only tells of the assistant's list.
//   3. An edit of this page that the server has not stored yet, or whose save failed, wins for the whole
//      view: what another page stores meanwhile is not taken over, and is replaced when this page's marks
//      are stored (by itself, or with "Try again"). No mark of the page with the unsaved edit is lost; the
//      other page then shows the result. What another page stores AFTER this page's save is news (1), also when
//      it is heard of before this page's save was answered.
//
// These are tested on the pages themselves: useViewMarks(view) of components/use-view-marks.ts, in two
// real pages (lib/live.ts) with the real route and the real events between them; only the network is the
// test's. Of the hook they use { marks, change(marks), undo(), canUndo, error, retry() }. The decision
// whether stored marks are taken over belongs in a plain module under lib/, whose name and interface
// are free, as is how a page recognises its own saves: a request's body and headers, its answer and
// the event are passed on as they are, so each may carry something more (which must be told apart between pages: both
// count from one). It has to be optional: PUT { marks } alone still works (marks-route.test.ts).
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createElement } from "react";
import type { ProjectEvent } from "@renderism/core";
import { drawn, mark, marksOf, type MarkInput } from "../../../packages/core/test/support/marks.ts";
import { rootWithoutPage } from "./support/root-without-page.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-marks-two-pages-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { PUT } = await import("../app/api/views/[id]/marks/route.ts");
const { createLive, LiveContext } = await import("../lib/live.ts");
const { projectState } = await import("../lib/state.ts");
const { useViewMarks } = await import("../components/use-view-marks.ts");
const marks = marksOf(core);

type Request_ = { page: string; path: string; init: RequestInit; response?: Response; resolve: (response: Response) => void; reject: (error: Error) => void };
/** Which page a request comes from: the one whose edit led to it. */
const from = new AsyncLocalStorage<string>();
let network: Request_[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = ((path: string, init: RequestInit) => new Promise<Response>((resolve, reject) => network.push({ page: from.getStore() ?? "?", path, init, resolve, reject }))) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const overTheWire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

type Hook = { marks: MarkInput[]; canUndo: boolean; error: string; change: (marks: MarkInput[]) => void; undo: () => void; retry: () => void };

async function openPage(name: string, projectId: string, viewId: string) {
  const state = () => overTheWire(projectState(core.requireProject(projectId)));
  const live = createLive(state());
  const root = await rootWithoutPage();
  let hook!: Hook;
  const view = { id: viewId, projectId };
  root.render(createElement(LiveContext, { value: live }, createElement(function Page() {
    hook = useViewMarks(view);
    return null;
  })));
  /** Events on their way to this page, oldest first. */
  const inbox: ProjectEvent[] = [];
  const stop = core.subscribe(projectId, (event) => void inbox.push(overTheWire(event)));
  const act = async (what: () => void) => {
    from.run(name, () => root.update(what));
    await settle();
  };
  const oldest = (arrived: boolean) => {
    const request = network.find((each) => each.page === name && (each.response !== undefined) === arrived);
    assert.ok(request, `page ${name} has a request ${arrived ? "to answer" : "on its way"}`);
    return request;
  };
  const done = (request: Request_) => void (network = network.filter((each) => each !== request));
  return {
    inbox,
    shown: () => hook.marks.map(({ id, shape, kind, points, note }) => ({ id, shape, kind, points, note })),
    hook: () => hook,
    edit: (change: (marks: MarkInput[]) => MarkInput[]) => act(() => hook.change(change(hook.marks))),
    undo: () => act(() => hook.undo()),
    retry: () => act(() => hook.retry()),
    /** The page's oldest request reaches the server, which stores it and tells every page. */
    async arrive() {
      const request = oldest(false);
      const id = /\/api\/views\/([^/]+)\/marks/.exec(request.path)?.[1] ?? "";
      request.response = await PUT(new Request(`http://localhost:3100${request.path}`, request.init), { params: Promise.resolve({ id }) });
    },
    /** The answer to the page's oldest request that the server has handled comes back. */
    async answer() {
      const request = oldest(true);
      done(request);
      request.resolve(request.response!);
      await settle();
    },
    /** The page's oldest request never reaches the server. */
    async fail() {
      const request = oldest(false);
      done(request);
      request.reject(new TypeError("fetch failed"));
      await settle();
    },
    /** The next event reaches the page. */
    async hear() {
      const event = inbox.shift();
      assert.ok(event, `an event is on its way to page ${name}`);
      await act(() => live.dispatch(event));
    },
    /** The connection was lost with the events on it; connected again, the page reads the whole state. */
    async reconnect() {
      inbox.length = 0;
      await act(() => live.dispatch({ type: "reset", state: state() }));
    },
    waiting: () => network.filter((each) => each.page === name).length,
    /** Whether the server has handled a request whose answer is still on its way back. */
    arrived: () => network.some((each) => each.page === name && each.response !== undefined),
    close() {
      stop();
      root.unmount();
    },
  };
}
type Page = Awaited<ReturnType<typeof openPage>>;

/** Lets everything arrive: requests, their answers and events, until nothing is on its way. */
async function finish(...pages: Page[]) {
  for (let rounds = 0; pages.some((page) => page.waiting() || page.inbox.length); rounds++) {
    assert.ok(rounds < 50, "the pages never come to rest");
    for (const page of pages) {
      while (page.waiting()) {
        if (!page.arrived()) await page.arrive();
        await page.answer();
      }
      while (page.inbox.length) await page.hear();
    }
  }
}

const PATH = mark("path", "line", [[0.3, 0.9], [0.5, 0.6]], { note: "a light stone path" });
const LAMP = mark("lamp", "point", [[0.2, 0.8]], { note: "a garden light" });
const DOOR = mark("door", "box", [[0.4, 0.4], [0.5, 0.6]], { kind: "change", note: "oak" });
const SHED = mark("shed", "loop", [[0.7, 0.5], [0.8, 0.5], [0.78, 0.66]], { kind: "remove", note: "the old shed" });
const add = (...more: MarkInput[]) => (now: MarkInput[]) => [...now, ...more];
const without = (id: string) => (now: MarkInput[]) => now.filter((each) => each.id !== id);
const withKind = (id: string, kind: MarkInput["kind"]) => (now: MarkInput[]) => now.map((each) => (each.id === id ? { ...each, kind } : each));

/** Two pages open on one view, A and B; runs the test and closes them. */
function twoPages(name: string, run: (pages: { a: Page; b: Page; projectId: string; stored: () => MarkInput[]; assertAllShow: (expected: MarkInput[], when?: string) => void }) => Promise<void>) {
  test(name, async () => {
    network = [];
    const { id: projectId } = core.createProject({ title: "Two pages" });
    core.saveInput(projectId, { filename: "view.jpg", mime: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), kind: "snapshot", size: { width: 1480, height: 740 } });
    const viewId = core.listViews(projectId)[0]!.id;
    const [a, b] = [await openPage("A", projectId, viewId), await openPage("B", projectId, viewId)];
    const stored = () => marks.listMarks(projectId).map(drawn);
    const assertAllShow = (expected: MarkInput[], when = "") => {
      assert.deepEqual(stored(), expected, `the server ${when}`);
      assert.deepEqual(a.shown(), expected, `page A ${when}`);
      assert.deepEqual(b.shown(), expected, `page B ${when}`);
    };
    try {
      await run({ a, b, projectId, stored, assertAllShow });
    } finally {
      a.close();
      b.close();
    }
  });
}

// --- 1. Every page ends up with what the server holds -----------------------------------------------

twoPages("a mark that the other page deleted and brought back is shown again, and the next edit keeps it", async ({ a, b, assertAllShow }) => {
  await a.edit(add(PATH));
  await finish(a, b);
  await b.edit(without("path"));
  await finish(a, b);
  assertAllShow([], "after the deletion");
  await b.undo();
  await finish(a, b);
  assertAllShow([PATH], "after the undo");
  await a.edit(add(LAMP));
  await finish(a, b);
  assertAllShow([PATH, LAMP], "after the next edit");
});

twoPages("a mark's meaning that the other page changed and changed back is shown as it is stored, and the next edit keeps it", async ({ a, b, assertAllShow }) => {
  await a.edit(add(SHED));
  await finish(a, b);
  await b.edit(withKind("shed", "add"));
  await finish(a, b);
  assertAllShow([{ ...SHED, kind: "add" }]);
  await b.edit(withKind("shed", "remove"));
  await finish(a, b);
  assertAllShow([SHED]);
  await a.edit(add(LAMP));
  await finish(a, b);
  assertAllShow([SHED, LAMP]);
});

twoPages("of two quick edits, the other page going back to the first is taken over, and the next edit keeps it", async ({ a, b, assertAllShow }) => {
  await a.edit(add(PATH));
  await a.edit(add(LAMP)); // while the first is still being saved
  await finish(a, b);
  assertAllShow([PATH, LAMP]);
  await b.edit(without("lamp"));
  await finish(a, b);
  assertAllShow([PATH]);
  await a.edit(add(DOOR));
  await finish(a, b);
  assertAllShow([PATH, DOOR]);
});

twoPages("regression guard: pages that take turns, each with as many saves as the other, both show every change", async ({ a, b, assertAllShow }) => {
  const expected: MarkInput[] = [];
  for (const [page, each] of [[a, PATH], [b, LAMP], [a, DOOR], [b, SHED]] as const) {
    await page.edit(add(each));
    await finish(a, b);
    expected.push(each);
    assertAllShow(expected, `after ${each.id}`);
  }
});

twoPages("what the other page stores after this page's save is taken over, also when it is heard of before the save was answered", async ({ a, b, assertAllShow }) => {
  await a.edit(add(PATH));
  await a.arrive();
  await b.hear();
  await b.edit(add(LAMP));
  await b.arrive();
  await a.hear();
  await a.hear();
  await a.answer();
  await finish(a, b);
  assertAllShow([PATH, LAMP]);
  await a.edit(add(DOOR));
  await finish(a, b);
  assertAllShow([PATH, LAMP, DOOR]);
});

twoPages("after a lost connection the page shows what is stored, though it never heard of its own save, and goes on hearing the other page", async ({ a, b, assertAllShow }) => {
  await a.edit(add(PATH));
  await a.arrive();
  await a.answer();
  await b.hear();
  await b.edit(add(LAMP));
  await b.arrive();
  await b.answer();
  await a.reconnect();
  await finish(b);
  assertAllShow([PATH, LAMP], "after connecting again");
  await b.edit(without("lamp"));
  await finish(a, b);
  assertAllShow([PATH], "after the other page's next change");
});

// --- 2. A page's own saves coming back change nothing ------------------------------------------------

/** Every event now on its way reaches the page, and after each it shows the very same marks and can still undo. */
async function hearUnmoved(page: Page, events: number) {
  const before = page.hook().marks;
  assert.equal(page.inbox.length, events, "events on their way");
  while (page.inbox.length) {
    await page.hear();
    assert.equal(page.hook().marks, before, "the marks on the page are the very same object");
    assert.equal(page.hook().canUndo, true, "the undo history is kept");
  }
}

for (const [order, steps] of [["before the answer", ["arrive", "hear", "answer"]], ["after the answer", ["arrive", "answer", "hear"]]] as const) {
  twoPages(`regression guard: a page's own save, heard of ${order}, changes nothing on it, and undo still works`, async ({ a, b, assertAllShow }) => {
    await a.edit(add(PATH));
    for (const step of steps) {
      if (step === "hear") await hearUnmoved(a, 1);
      else await a[step]();
    }
    assert.deepEqual(a.shown(), [PATH]);
    await a.undo();
    await finish(a, b);
    assertAllShow([]);
  });
}

twoPages("regression guard: several own saves heard of late and at once never bring back what was drawn over since", async ({ a, b, assertAllShow }) => {
  await a.edit(add(PATH));
  await a.arrive();
  await a.answer();
  await a.edit(add(LAMP));
  await a.arrive();
  await a.answer();
  await a.edit(without("path")); // not sent yet when the first two are heard of
  await hearUnmoved(a, 2);
  assert.deepEqual(a.shown(), [LAMP]);
  await a.arrive();
  await a.answer();
  await hearUnmoved(a, 1);
  await a.undo();
  await a.undo();
  await finish(a, b);
  assertAllShow([PATH], "with two edits taken back");
});

twoPages("own saves heard of one by one when all are answered leave the last edit on the page", async ({ a, b, assertAllShow }) => {
  for (const each of [PATH, LAMP, DOOR]) {
    await a.edit(add(each));
    await a.arrive();
    await a.answer();
  }
  await hearUnmoved(a, 3);
  await finish(a, b);
  assertAllShow([PATH, LAMP, DOOR]);
});

twoPages("a mark drawn and undone again does not come back with the late event of its save", async ({ a, b, assertAllShow }) => {
  await a.edit(add(LAMP));
  await a.edit(add(PATH));
  await a.undo();
  await finish(a, b);
  assertAllShow([LAMP]);
  await a.edit(add(PATH));
  await a.arrive();
  await a.answer();
  await a.undo();
  await a.arrive();
  await a.answer();
  await hearUnmoved(a, 2);
  await finish(a, b);
  assertAllShow([LAMP]);
});

twoPages("regression guard: the assistant's list, made from the marks stored so far, does not undo what was drawn since", async ({ a, b, projectId, assertAllShow }) => {
  await a.edit(add(PATH));
  await a.arrive();
  await a.answer();
  await a.edit(add(LAMP));
  marks.confirmRequestedChanges(marks.setRequestedChanges(projectId, [{ marks: ["path"], what: "a light stone path" }]).id);
  await hearUnmoved(a, 3);
  await finish(a, b);
  assertAllShow([PATH, LAMP]);
});

// --- 3. An edit that is not stored yet wins ------------------------------------------------------------

twoPages("regression guard: another page's change that is stored while this page's edit is on its way is not taken over, and the edit then holds for both", async ({ a, b, assertAllShow }) => {
  await a.edit(add(PATH));
  await b.edit(add(LAMP));
  await b.arrive();
  await b.answer();
  await hearUnmoved(a, 1);
  assert.deepEqual(a.shown(), [PATH]);
  await finish(a, b);
  assertAllShow([PATH]);
  await b.edit(add(DOOR));
  await finish(a, b);
  assertAllShow([PATH, DOOR], "and afterwards each takes over the other's changes again");
});

twoPages("regression guard: another page's change after this page's save failed does not take the unsaved marks away: trying again stores them, and the undo history is kept", async ({ a, b, stored, assertAllShow }) => {
  await a.edit(add(PATH));
  await finish(a, b);
  await a.edit(add(LAMP));
  await a.fail();
  assert.ok(a.hook().error, "the page knows that its edit is not stored");
  await b.edit(add(DOOR));
  await b.arrive();
  await b.answer();
  await hearUnmoved(a, 1);
  assert.deepEqual(a.shown(), [PATH, LAMP]);
  assert.ok(a.hook().error, "and still says so");
  assert.deepEqual(stored(), [PATH, DOOR]);

  await a.retry();
  await finish(a, b);
  assertAllShow([PATH, LAMP]);
  assert.equal(a.hook().error, "");
  await a.undo();
  await finish(a, b);
  assertAllShow([PATH], "with the edit taken back");
});

twoPages("regression guard: with the connection lost while an edit could not be saved, the page keeps the edit when it is back", async ({ a, b, assertAllShow }) => {
  await a.edit(add(PATH));
  await a.fail();
  await b.edit(add(LAMP));
  await finish(b);
  await a.reconnect();
  assert.deepEqual(a.shown(), [PATH]);
  await a.retry();
  await finish(a, b);
  assertAllShow([PATH]);
});
