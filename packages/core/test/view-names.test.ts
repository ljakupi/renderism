// Issue #73: the names views start with are also importable by the web app's browser code, from an
// entry point that does not load the database:
//
//   @renderism/core/view-names   exports defaultViewName(filename) and MAX_VIEW_NAME, the same as
//                                @renderism/core.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-view-names-"));
process.env.RENDERISM_DATA_DIR = dir;
type Names = { defaultViewName?: (filename: string) => string; MAX_VIEW_NAME?: number };
// Loaded per test, so that while the entry point is missing each test fails on its own.
const names = import("@renderism/core/view-names" as string) as Promise<Names>;
names.catch(() => {});
after(() => rmSync(dir, { recursive: true, force: true }));

test("view names entry point: gives the name a view starts with, without the file extension", async () => {
  const { defaultViewName, MAX_VIEW_NAME } = await names;
  assert.equal(typeof defaultViewName, "function", "@renderism/core/view-names exports defaultViewName");
  assert.equal(defaultViewName!("street-side.jpg"), "Street side");
  assert.equal(defaultViewName!("garden_side_looking_north_09.JPEG"), "Garden side looking north 09");
  assert.equal(MAX_VIEW_NAME, 120);
  assert.equal(defaultViewName!(`${"a".repeat(200)}.png`).length, 120);
});

test("view names entry point: the same names as @renderism/core (regression guard)", async () => {
  const { defaultViewName, MAX_VIEW_NAME } = await names;
  const core = await import("@renderism/core");
  for (const filename of ["View 08 - Garden side.jpg", "from-above.png", ".jpg", "terrace.webp"]) {
    assert.equal(defaultViewName!(filename), core.defaultViewName(filename), filename);
  }
  assert.equal(MAX_VIEW_NAME, core.MAX_VIEW_NAME);
  core.closeDb();
});
