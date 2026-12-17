// Issue #169 (M21), regression guard added after GREEN: a part of a picture marked in a way the app cannot use is
// refused by @renderism/images (encodeImage, readPart, boxSize), which imports nothing of ours and so cannot throw
// core's FailureWithReason. The refusal must still carry its plain reason, read by core's reasonOf as every job
// failure is, so the architect is told what happened instead of the general "Something went wrong". The reason is
// the one the code gave before the move.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-box-refused-"));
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

/** The error a call throws; the test fails if it does not throw. */
async function refusal(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  assert.fail("the box was not refused");
}

const BAD_BOXES: [number, number, number, number][] = [
  [0.5, 0.5, 0.4, 1], // right before left
  [0, 0, 1.2, 1], // past the edge
  [0.2, 0.2, 0.205, 0.6], // narrower than 1 %
];

test("regression guard: a refused box keeps its plain reason for the architect, from encodeImage, readPart and boxSize", async () => {
  for (const box of BAD_BOXES) {
    for (const [name, call] of [
      ["encodeImage", () => encodeImage(source, { maxEdge: 100, box })],
      ["readPart", () => readPart(source, box)],
      ["boxSize", () => boxSize(source, box)],
    ] as const) {
      const error = await refusal(call);
      assert.ok(error instanceof Error, `${name} ${box}: an Error`);
      assert.match(error.message, /box must be/, `${name} ${box}: the message for the assistant`);
      assert.equal(core.reasonOf(error), BEFORE, `${name} ${box}: the reason for the architect`);
    }
  }
});

test("regression guard: a box that fits is not refused", async () => {
  assert.deepEqual(await boxSize(source, [0, 0, 0.5, 1]), { width: 100, height: 100 });
});
