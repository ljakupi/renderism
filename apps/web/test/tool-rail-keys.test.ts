// Issue #72: the keys of the tool rail. The rail keeps its toolbar role, so the arrow keys move
// between its tools (apps/web/lib/toolbar.ts decides where to). That the focus follows, and that the
// rail is one tab stop, is in e2e/tool-rail.spec.ts; how the tooltip looks is reviewed in the app.
//
// toolbarMove(key, current, count): the index a key moves to from the tool at `current` of a vertical
// toolbar of `count` tools, or null when the key is not one of the toolbar's.
import assert from "node:assert/strict";
import { test } from "node:test";

// Loaded per test, so that while the module is missing each test fails on its own instead of the file not loading.
const toolbar = () => import("../lib/toolbar.ts");

test("tool rail keys: Down moves to the next tool and Up to the previous one", async () => {
  const { toolbarMove } = await toolbar();
  assert.equal(toolbarMove("ArrowDown", 0, 4), 1);
  assert.equal(toolbarMove("ArrowDown", 2, 4), 3);
  assert.equal(toolbarMove("ArrowUp", 3, 4), 2);
  assert.equal(toolbarMove("ArrowUp", 1, 4), 0);
});

test("tool rail keys: Home moves to the first tool and End to the last, from anywhere", async () => {
  const { toolbarMove } = await toolbar();
  for (const current of [0, 2, 3]) {
    assert.equal(toolbarMove("Home", current, 4), 0, `Home from ${current}`);
    assert.equal(toolbarMove("End", current, 4), 3, `End from ${current}`);
  }
});

test("tool rail keys: at either end the arrow keys still belong to the rail and lead to one of its tools", async () => {
  const { toolbarMove } = await toolbar();
  // Staying at the end and going round to the other end are both fine; leaving the rail is not.
  assert.ok([0, 3].includes(toolbarMove("ArrowDown", 3, 4)!), "Down from the last tool");
  assert.ok([0, 3].includes(toolbarMove("ArrowUp", 0, 4)!), "Up from the first tool");
  assert.equal(toolbarMove("ArrowDown", 0, 1), 0, "Down with a single tool");
  assert.equal(toolbarMove("ArrowUp", 0, 1), 0, "Up with a single tool");
});

test("tool rail keys: every other key is left alone (the tools' own keys, Enter, Tab, Escape, and Left and Right, which step through the versions)", async () => {
  const { toolbarMove } = await toolbar();
  for (const key of ["Enter", " ", "Tab", "Escape", "ArrowLeft", "ArrowRight", "PageDown", "v", "0", "+"]) {
    assert.equal(toolbarMove(key, 1, 4), null, `the key "${key}"`);
  }
});
