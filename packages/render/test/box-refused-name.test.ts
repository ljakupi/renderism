// Issue #174, item 8: the error @renderism/images throws for a box that marks no usable part of a picture
// is named for what it is, "BoxRefused" (it was "FailureWithReason", the name of core's class, which it is
// not). Its plain reason, read by core's reasonOf, stays the one it was.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-box-refused-name-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { boxSize, encodeImage, readPart } = await import("@renderism/images");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const BEFORE = "The assistant marked a part of a picture in a way the app could not use. Ask the assistant to try again.";
const source = join(dir, "view.png");
await sharp({ create: { width: 200, height: 100, channels: 3, background: "#b8a999" } }).png().toFile(source);

async function refusal(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  assert.fail("the box was not refused");
}

test("8: a refused box's error has the name BoxRefused, and reasonOf gives the same reason as before", async () => {
  const box: [number, number, number, number] = [0.5, 0.5, 0.4, 1]; // right before left
  for (const [name, call] of [
    ["encodeImage", () => encodeImage(source, { maxEdge: 100, box })],
    ["readPart", () => readPart(source, box)],
    ["boxSize", () => boxSize(source, box)],
  ] as const) {
    const error = await refusal(call);
    assert.ok(error instanceof Error, `${name}: an Error`);
    assert.equal(error.name, "BoxRefused", name);
    assert.equal(core.reasonOf(error), BEFORE, `${name}: the reason for the architect`);
  }
});
