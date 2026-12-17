import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "rfy-render-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { buildRenderText, imagePath, setFinalRender, webCopyPath } = await import("../src/index.ts");
const { compareStructure } = await import("@renderism/verification");
const { encodeImage, imageSize } = await import("@renderism/images");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** A flat "building": sky, a wall with two windows, and a ground strip in `ground` colour. */
async function drawing(file: string, opts: { ground: string; windows?: number; shift?: number; noise?: boolean }) {
  const windows = Array.from({ length: opts.windows ?? 2 }, (_, i) =>
    `<rect x="${140 + i * 150 + (opts.shift ?? 0)}" y="110" width="90" height="70" fill="#2b3a4a" stroke="#111" stroke-width="3"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300">
    <rect width="600" height="300" fill="${opts.noise ? "#b9d3ee" : "#ffffff"}"/>
    <rect x="100" y="70" width="400" height="150" fill="#b8a999" stroke="#111" stroke-width="3"/>${windows}
    <rect x="0" y="220" width="600" height="80" fill="${opts.ground}"/></svg>`;
  const path = join(dir, file);
  await sharp(Buffer.from(svg)).png().toFile(path);
  return path;
}

test("structure check: same outlines score high, changed geometry and replaced ground are reported", async () => {
  const source = await drawing("source.png", { ground: "#7f9a28" });
  const faithful = await drawing("faithful.png", { ground: "#5f8a3a", noise: true });
  const changed = await drawing("changed.png", { ground: "#4a4a4a", windows: 3, shift: -60, noise: true });
  const good = await compareStructure(source, faithful);
  const bad = await compareStructure(source, changed);
  assert.ok(good.score > 0.85, `faithful scored ${good.score}`);
  assert.ok(bad.score < good.score - 0.1, `changed scored ${bad.score} against ${good.score}`);
  assert.ok(bad.regions.some((r) => r.where.startsWith("bottom") && /green covered/.test(r.note)), JSON.stringify(bad.regions));
  assert.ok(!good.regions.some((r) => /covered/.test(r.note)), JSON.stringify(good.regions));
});

test("images: encode shrinks to the limit, crops by fractions and rejects a bad box", async () => {
  const source = await drawing("encode.png", { ground: "#7f9a28" });
  assert.deepEqual(await imageSize(source), { width: 600, height: 300 });
  const small = await encodeImage(source, { maxEdge: 200 });
  assert.deepEqual([small.width, small.height, small.mimeType], [200, 100, "image/jpeg"]);
  const crop = await encodeImage(source, { maxEdge: 1000, box: [0.5, 0.5, 1, 1] });
  assert.deepEqual([crop.width, crop.height], [300, 150]);
  const enlarged = await encodeImage(source, { maxEdge: 1000, minEdge: 400, box: [0.5, 0.5, 0.75, 0.75] });
  assert.deepEqual([enlarged.width, enlarged.height], [400, 200]);
  await assert.rejects(encodeImage(source, { maxEdge: 100, box: [0.5, 0.5, 0.4, 1] }), /box must be/);
});

test("prompt: blocks appear only for what is passed, and the rules always lead", () => {
  const bare = buildRenderText({ scene: "S", look: "L", viewNotes: "V", styleReferences: 0, samples: [] });
  assert.match(bare.main, /^Turn IMAGE 1/);
  assert.ok(bare.main.includes("THE BUILDING AND ITS MATERIALS\nS") && bare.main.includes("THIS VIEW\nV") && bare.main.includes("THE LOOK\nL"));
  assert.deepEqual([bare.style, bare.samples, bare.fix], [undefined, undefined, undefined]);
  const full = buildRenderText({ scene: "", look: "", viewNotes: "", styleReferences: 2, samples: ["facade render", "lawn"], fixProblems: "lawn became asphalt" });
  assert.match(full.style!, /2 images are STYLE REFERENCES showing DIFFERENT buildings/);
  assert.match(full.samples!, /2 images are REFERENCE CROPS/);
  assert.match(full.samples!, /\(1\) facade render; \(2\) lawn/);
  assert.match(bare.main, /stand-ins/);
  assert.match(full.fix!, /lawn became asphalt/);
  assert.ok(!full.main.includes("THE LOOK"));
});

test("project images: only image files in the known folders, and one final render per view", async () => {
  const p = core.createProject({ title: "Render" });
  assert.throws(() => imagePath(p.id, "scene/scene.blend"), /not an image/);
  assert.throws(() => imagePath(p.id, "../other/inputs/a.png"), /not an image|escapes/);
  assert.throws(() => imagePath(p.id, "inputs/missing.png"), /does not exist/);
  assert.equal(webCopyPath("renders/ab12.png"), "renders/ab12.web.jpg");
  const a = core.addArtifact({ projectId: p.id, kind: "render", relPath: "renders/a.png", meta: { source: "inputs/v1.jpg", final: true } });
  const b = core.addArtifact({ projectId: p.id, kind: "render", relPath: "renders/b.png", meta: { source: "inputs/v1.jpg" } });
  const c = core.addArtifact({ projectId: p.id, kind: "render", relPath: "renders/c.png", meta: { source: "inputs/v2.jpg", final: true } });
  setFinalRender(p.id, "renders/b.png");
  const final = (id: string) => core.listArtifacts(p.id).find((x) => x.id === id)!.meta.final;
  assert.deepEqual([final(a.id), final(b.id), final(c.id)], [false, true, true]);
  assert.throws(() => setFinalRender(p.id, "renders/nope.png"), /not a render/);
});
