// Issue #5 (G5 · Benchmark runner), regression guard added after GREEN: the benchmark passes its own image
// model client to the render job; the app passes none and must keep the real one. No paid call: there is no key,
// so the real client refuses before any request is made.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-render-jobs-"));
process.env.RENDERISM_DATA_DIR = dir;
delete process.env.GEMINI_API_KEY;
const core = await import("@renderism/core");
const { registerRenderJobs, renderView } = await import("../src/index.ts");
const { WORKING_SIZE } = await import("@renderism/ai");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

test("regression guard: registerRenderJobs uses the image model client it is given, and the real one when none is given", async () => {
  const project = core.createProject({ title: "Render jobs" });
  const bytes = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();
  const input = core.saveInput(project.id, { filename: "view.png", mime: "image/png", bytes, kind: "snapshot" });

  const sizes: (string | undefined)[] = [];
  registerRenderJobs({
    generate: async (_parts, opts = {}) => {
      sizes.push(opts.size);
      return { png: bytes, seconds: 1, usage: null };
    },
  });
  const result = await renderView(project.id, { source: input.relPath });
  assert.deepEqual(sizes, [WORKING_SIZE]);
  assert.match(result.relPath, /^renders\/.+\.png$/);

  registerRenderJobs();
  await assert.rejects(renderView(project.id, { source: input.relPath }), /GEMINI_API_KEY is not set/);
  assert.equal(sizes.length, 1, "the stub from the earlier registration was used again");
});
