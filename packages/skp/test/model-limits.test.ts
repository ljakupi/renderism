// Issue #32: what the reader of a SketchUp file's geometry refuses because of its size. A few kilobytes can
// describe any number of placements, since a component placed in another is placed as often as that one is.
//
//   readSkpModel(file, outDir) -> Promise<{ counts, cameras, skipped }>     in a process of its own
//
// At most 100,000 placements are read. Reading may take 5 minutes and 4 GB of memory (docs/skp-reader.md
// asks for a limit on both). What is over a limit rejects with an error whose `reason` says, in plain
// words, that the file holds too much. The 5 minutes have no test: nothing outside can shorten them.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { m, newModel } from "./support/skp-writer.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-skp-limits-"));
process.env.RENDERISM_DATA_DIR = join(dir, "data");
const { reasonOf } = await import("@renderism/core");
after(() => rmSync(dir, { recursive: true, force: true }));

let count = 0;
async function read(bytes: Uint8Array) {
  const { readSkpModel } = await import("../src/index.ts");
  const file = join(dir, `${++count}.skp`);
  writeFileSync(file, bytes);
  return readSkpModel(file, join(dir, `${count}`));
}
async function assertTooLarge(bytes: Uint8Array) {
  await assert.rejects(read(bytes), (error) => {
    assert.match(reasonOf(error) ?? "", /more than can be opened|too (large|big|much|many)/i);
    return true;
  });
}

/** A thousand groups of 99 tiles are 100,000 placements; `more` tiles lie beside them. */
function tiles(more: number): Uint8Array {
  const model = newModel();
  const tile = model.addComponentDefinition("Tile", (def) => def.addFace([m(0, 0, 0), m(0.1, 0, 0), m(0, 0.1, 0)]));
  const row = model.addComponentDefinition("Row", (def) => {
    for (let i = 0; i < 99; i++) def.addInstance(tile, { translation: m(i * 0.1, 0, 0) });
  });
  for (let i = 0; i < 1_000; i++) model.addInstance(row, { translation: m(0, i * 0.1, 0) });
  for (let i = 0; i < more; i++) model.addInstance(tile, { translation: m(-1 - i, 0, 0) });
  return model.toBytes();
}

test("a model of 100,000 placements is read", async () => {
  assert.equal((await read(tiles(0))).counts.objects, 100_000);
});

test("a model of 100,001 placements is refused as too large", async () => {
  await assertTooLarge(tiles(1));
});

// It takes about 15 s, more on a busy machine; the app's own 5 minutes end it at the latest.
test("a small file that stands for a million million placements is refused as too large, within its memory, instead of filling the machine's", { timeout: 360_000 }, async () => {
  const model = newModel();
  let part = model.addComponentDefinition("Part 0", (def) => def.addFace([m(0, 0, 0), m(1, 0, 0), m(0, 1, 0)]));
  for (let i = 1; i <= 40; i++) {
    const smaller = part;
    part = model.addComponentDefinition(`Part ${i}`, (def) => {
      def.addInstance(smaller);
      def.addInstance(smaller, { translation: m(0, 0, 1) });
    });
  }
  model.addInstance(part);
  const bytes = model.toBytes();
  assert.ok(bytes.length < 20_000, `the file has ${bytes.length} bytes`);
  await assertTooLarge(bytes);
});
