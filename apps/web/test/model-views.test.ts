// Issue #151 (M2 · Model views), added after GREEN: the decisions of the views panel and of "Add as a
// view" (lib/model-views.ts), without a browser.
//
//   nameFromSavedView(savedName): string   a name a view may have: the saved view's, shortened when it is too long
//   rowsInOrder(list, imageRows, modelRow)  every row in the shot list's order, image and model views mixed; an
//     image row whose place in the list has not arrived yet comes last
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_VIEW_NAME } from "@renderism/core/view-names";
import type { View } from "@renderism/core";

const lib = () => import("../lib/model-views.ts");

test("a saved view's name is kept up to the longest a view may have, and shortened beyond it", async () => {
  const { nameFromSavedView } = await lib();
  assert.equal(nameFromSavedView("Garden side"), "Garden side");
  const longest = "a".repeat(MAX_VIEW_NAME);
  assert.equal(nameFromSavedView(longest), longest);

  const shortened = nameFromSavedView(`Garden side ${"b".repeat(MAX_VIEW_NAME)}`);
  assert.ok(shortened.length <= MAX_VIEW_NAME, `${shortened.length} characters`);
  assert.ok(shortened.startsWith("Garden side bbb"), shortened);
});

test("a shortened name does not end in half a character, and a saved view without a name still gives one", async () => {
  const { nameFromSavedView } = await lib();
  for (const before of [MAX_VIEW_NAME - 3, MAX_VIEW_NAME - 2, MAX_VIEW_NAME - 1]) {
    const name = nameFromSavedView(`${"a".repeat(before)}\u{1F3E0}\u{1F3E0}\u{1F3E0}`);
    assert.doesNotMatch(name, /\p{Surrogate}/u, `cut after ${before} letters`);
    assert.ok(name.length <= MAX_VIEW_NAME);
  }
  assert.ok(nameFromSavedView("  ").trim().length > 0);
});

test("rows follow the shot list with image and model views mixed, and an image row not in the list yet comes last", async () => {
  const { rowsInOrder } = await lib();
  const model = { kind: "model" } as unknown as View["source"];
  const list = [{ id: "m1", source: model }, { id: "i1", source: null }, { id: "m2", source: model }, { id: "i2", source: null }] as unknown as View[];
  const imageRows = [{ listId: null, name: "just added" }, { listId: "i2", name: "image 2" }, { listId: "i1", name: "image 1" }];
  const rows = rowsInOrder(list, imageRows, (view) => ({ listId: view.id, name: `model ${view.id}` }));
  assert.deepEqual(rows.map((row) => row.name), ["model m1", "image 1", "model m2", "image 2", "just added"]);
});
