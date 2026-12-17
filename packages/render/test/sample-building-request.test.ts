// Issue #169 (M21 · Image helpers, AI clients and image checks in packages of their own), regression guard:
// moving the image helpers, the image-model client and the checks into packages of their own changes no
// request. The request sent to the image model for the sample building's first render (the text of
// buildRenderText, and the images: their order, kind, size and bytes) is the one the code sent before
// the move. fixtures/sample-building-first-request.json was written by the code before it, from this
// same project; an image is recorded by its type, size and the SHA-256 of the data sent.
// The image model is replaced at its boundary (registerRenderJobs({ generate })); nothing is paid.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-sample-request-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => {
  throw new Error("network access is not allowed in tests");
}) as typeof fetch;
const core = await import("@renderism/core");
const { registerRenderJobs, renderView } = await import("../src/index.ts");
after(() => {
  globalThis.fetch = realFetch;
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const FIXTURE = fileURLToPath(new URL("../../../evals/fixtures/sample-building/", import.meta.url));
const before = JSON.parse(readFileSync(new URL("./fixtures/sample-building-first-request.json", import.meta.url), "utf8")) as unknown[];

type Part = { text: string } | { image: { data: string; mimeType: string; width: number; height: number } };

test("regression guard: the sample building's first render sends the same request as before the move, text and images", async () => {
  // The project as `node evals/seed.ts sample-building` makes it: its views and references, in the fixture's order.
  const fixture = JSON.parse(readFileSync(join(FIXTURE, "fixture.json"), "utf8")) as { title: string; inputs: { file: string; kind: "snapshot" | "reference" }[] };
  const project = core.createProject({ title: `${fixture.title} (fixture)` });
  for (const input of fixture.inputs) {
    core.saveInput(project.id, { filename: input.file.split("/").pop()!, mime: "", bytes: readFileSync(join(FIXTURE, input.file)), kind: input.kind });
  }
  const requests: Part[][] = [];
  registerRenderJobs({
    generate: async (parts) => {
      requests.push(parts as Part[]);
      const view = (parts as Part[]).find((part) => "image" in part) as { image: { data: string } };
      const png = await sharp(Buffer.from(view.image.data, "base64")).resize({ width: 1426, height: 1426, fit: "inside" }).png().toBuffer();
      return { png, seconds: 1, usage: null };
    },
  });

  const [first] = core.listViews(project.id);
  await renderView(project.id, { source: first!.relPath });

  assert.ok(requests.length >= 1, "the image model was asked");
  const sent = requests[0]!.map((part) =>
    "text" in part
      ? { text: part.text }
      : { image: { mimeType: part.image.mimeType, width: part.image.width, height: part.image.height, sha256: createHash("sha256").update(part.image.data).digest("hex") } },
  );
  assert.deepEqual(sent, before);
});
