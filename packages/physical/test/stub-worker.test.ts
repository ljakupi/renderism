// Issue #155 (M6 · The Mitsuba worker): the stand-in worker, RENDERISM_PHYSICAL_STUB=1, that browser
// tests and every test that needs no real light use. It answers `render` without Python or Mitsuba.
//
// The contract these tests use, beside the one in client-refusals.test.ts:
//   renderToFolder resolves to { folder, record }: `folder` is a folder inside the project's physical/,
//   holding passes.json (equal to `record`) and one raw little-endian file per pass, named in
//   record.passes[name].file. The stub writes `beauty` (3 channels), every requested aov, and
//   `occurrence` and `material` (1 channel each, uint32).
//   occurrence pass (docs/architecture/model-route.md §7): the occurrence's index in scene.json + 1, 0 for background.
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { after, test } from "node:test";
import { z } from "zod";
import { boxMesh, filesUnder, parallelAlongY, publishScene, readPass, recordChildProcesses, renderRequest, ROOT, temporaryData, translate, type RenderResult } from "./support/physical.ts";

const dir = temporaryData();
process.env.RENDERISM_PHYSICAL_STUB = "1";
const children = recordChildProcesses();
const core = await import("@renderism/core");
const load = () => import("../src/index.ts");
after(() => {
  children.restore();
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const project = core.createProject({ title: "Stand-in" });
// Occurrence 0 is a small shed, occurrence 1 the largest: the house.
const revision = await publishScene(project.id, "stub-house", {
  materials: [{ name: "Timber", color: [140, 100, 60] }, { name: "Render", color: [230, 230, 225] }],
  meshes: [boxMesh([2, -0.25, 0], [2.5, 0.25, 0.5], 0), boxMesh([-2, -1, 0], [1, 1, 3], 1)],
  occurrences: [{ name: "Shed", mesh: 0 }, { name: "House", mesh: 1 }],
});
// From y = -20 along +y, z up, 5 m in 400 px: 80 px per metre, (x, z) = (0, 1.5) at the centre of the frame.
const camera = parallelAlongY(-20, 5, 1.5);
const toPixel = (x: number, z: number) => [300 + 80 * x, 200 - 80 * (z - 1.5)] as const;
const request = renderRequest(revision, camera, { width: 600, height: 400, spp: 4, integrator: "aov", aovs: ["depth", "normal", "albedo", "shape"] });

async function render(over: Partial<typeof request> = {}): Promise<RenderResult> {
  const { renderToFolder } = await load();
  return renderToFolder(project.id, { ...request, ...over }, new AbortController().signal) as Promise<RenderResult>;
}

test("with the stand-in, a render on a published revision returns every requested pass at the requested size, without starting Python", async () => {
  const started = children.calls.length;
  const result = await render();
  assert.equal(children.calls.length, started, "no process of any kind was started");
  assert.ok(!relative(core.resolveInProject(project.id, "physical"), result.folder).startsWith(".."), "the result is inside the project's physical/ folder");
  assert.deepEqual(JSON.parse(readFileSync(join(result.folder, "passes.json"), "utf8")), result.record);
  assert.equal(result.record.width, 600);
  assert.equal(result.record.height, 400);
  const channels: Record<string, number> = { beauty: 3, depth: 1, normal: 3, albedo: 3, shape: 1, occurrence: 1, material: 1 };
  for (const [name, count] of Object.entries(channels)) {
    const pass = readPass(result, name); // checks the file's size against width × height × channels
    assert.equal(pass.channels, count, name);
  }
});

test("with the stand-in, a portrait frame and the edges of the working size come back at their size", async () => {
  for (const [width, height] of [[1400, 934], [934, 1400], [2, 2]] as const) {
    const result = await render({ width, height, aovs: ["depth"] });
    assert.equal(result.record.width, width);
    assert.equal(result.record.height, height);
    readPass(result, "depth");
    readPass(result, "occurrence");
  }
});

test("with the stand-in, spp of 1 and of 4096 are accepted", async () => {
  for (const spp of [1, 4096]) {
    const result = await render({ spp, width: 60, height: 40 });
    assert.equal(result.record.spp, spp);
  }
});

test("with the stand-in, two identical requests return identical bytes", async () => {
  const first = await render();
  const second = await render();
  assert.deepEqual(Object.keys(second.record.passes).sort(), Object.keys(first.record.passes).sort());
  for (const name of Object.keys(first.record.passes)) {
    const a = readFileSync(join(first.folder, first.record.passes[name]!.file));
    const b = readFileSync(join(second.folder, second.record.passes[name]!.file));
    assert.ok(a.equals(b), `the ${name} pass differs between two identical requests`);
  }
  const changed = await render({ camera: parallelAlongY(-20, 6, 1.5) });
  const before = readFileSync(join(first.folder, first.record.passes.occurrence!.file));
  assert.ok(!readFileSync(join(changed.folder, changed.record.passes.occurrence!.file)).equals(before), "a different camera gives a different occurrence pass");
});

test("with the stand-in, the occurrence pass is non-zero inside the projected box of the scene's largest occurrence, and 0 on the background", async () => {
  const result = await render();
  const { values } = readPass(result, "occurrence");
  const at = (x: number, y: number) => values[Math.floor(y) * 600 + Math.floor(x)];
  const [left, top] = toPixel(-2, 3);
  const [right, bottom] = toPixel(1, 0);
  for (let y = top + 3; y < bottom - 3; y += 2) {
    for (let x = left + 3; x < right - 3; x += 2) assert.equal(at(x, y), 2, `pixel (${x}, ${y}) inside the house is occurrence 1 + 1`);
  }
  const [shedLeft, shedTop] = toPixel(2, 0.5);
  const [shedRight, shedBottom] = toPixel(2.5, 0);
  assert.equal(at((shedLeft + shedRight) / 2, (shedTop + shedBottom) / 2), 1, "the shed is occurrence 0 + 1");
  for (const [x, y] of [[5, 5], [590, 10], [560, 60], [100, 395], [420, 150]]) assert.equal(at(x!, y!), 0, `pixel (${x}, ${y}) is background`);
});

// A block 2 m wide and high whose front is 4 m before a camera at the origin looking along +y, in 800 × 400 px.
// 90° across the height is 200 px for a step of 1 at 1 m depth, so the front is 50 px to each side of the principal
// point; 90° across the width is 400 px, so 100. The shift [0.125, -0.125] moves that point by (+100, -50).
const PERSPECTIVE = [
  { name: "a perspective camera", fovAxis: "vertical", shift: undefined, box: [350, 150, 450, 250] },
  { name: "a shifted perspective camera", fovAxis: "vertical", shift: [0.125, -0.125], box: [450, 100, 550, 200] },
  { name: "a shifted perspective camera with a horizontal field of view", fovAxis: "horizontal", shift: [0.125, -0.125], box: [400, 50, 600, 250] },
] satisfies { name: string; fovAxis: "vertical" | "horizontal"; shift: [number, number] | undefined; box: [number, number, number, number] }[];

for (const { name, fovAxis, shift, box } of PERSPECTIVE) {
  test(`the stand-in with ${name}: the occurrence pass fills the block's projected box and nothing beside it, at the front's axial depth`, async () => {
    const block = await publishScene(project.id, "stub-block", {
      materials: [{ name: "Timber", color: [140, 100, 60] }], meshes: [boxMesh([-1, 4, -1], [1, 5, 1])], occurrences: [{ name: "Block", mesh: 0 }],
    });
    const result = await render({
      sceneRevision: block, width: 800, height: 400, aovs: ["depth"],
      camera: { projection: "perspective", position: [0, 0, 0], target: [0, 1, 0], up: [0, 0, 1], fovDeg: 90, fovAxis, ...(shift ? { shift } : {}) },
    });
    const occurrence = readPass(result, "occurrence").values;
    const depth = readPass(result, "depth").values;
    const [left, top, right, bottom] = box;
    // The corners of the box, 2 px inside it and 2 px outside it.
    for (const [x, y] of [[left + 2, top + 2], [right - 3, top + 2], [left + 2, bottom - 3], [right - 3, bottom - 3]] as const) {
      assert.equal(occurrence[y * 800 + x], 1, `pixel (${x}, ${y}) is inside the block`);
      assert.ok(Math.abs(depth[y * 800 + x]! - 4) < 1e-3, `the depth at (${x}, ${y}) is ${depth[y * 800 + x]}`);
    }
    for (const [x, y] of [[left - 3, top + 20], [right + 2, top + 20], [left + 20, top - 3], [left + 20, bottom + 2]] as const) {
      assert.equal(occurrence[y * 800 + x], 0, `pixel (${x}, ${y}) is beside the block`);
    }
  });
}

test("the stand-in, canceled while it draws a scene of many parts, stops as a cancellation soon after, and lets the rest of the app work meanwhile", async () => {
  const { renderToFolder } = await load();
  // 100 slabs one behind the other, the farthest first, each filling the whole frame: many seconds of work.
  const slabs = await publishScene(project.id, "stub-slabs", {
    materials: [{ name: "Timber", color: [140, 100, 60] }],
    meshes: [boxMesh([-300, 0, -300], [300, 0.5, 300])],
    occurrences: Array.from({ length: 100 }, (_, i) => ({ name: `Slab ${i}`, mesh: 0, matrix: translate([0, 104 - i, 0]) })),
  });
  // Measured in this process's own CPU time, which other programs on the machine do not use up.
  const cpuSeconds = () => {
    const { user, system } = process.cpuUsage();
    return (user + system) / 1e6;
  };
  const before = filesUnder(core.resolveInProject(project.id, "physical"));
  const canceling = new AbortController();
  const started = cpuSeconds();
  let lastTurn = started, longestWait = 0, canceledAt: number | undefined;
  const otherWork = setInterval(() => {
    const t = cpuSeconds();
    longestWait = Math.max(longestWait, t - lastTurn);
    lastTurn = t;
    if (canceledAt === undefined && t - started > 1) {
      canceledAt = t;
      canceling.abort();
    }
  }, 5);
  try {
    await assert.rejects(renderToFolder(project.id, {
      ...request, sceneRevision: slabs, width: 1400, height: 934,
      camera: { projection: "perspective", position: [0, 0, 0], target: [0, 1, 0], up: [0, 0, 1], fovDeg: 60, fovAxis: "vertical" },
    }, canceling.signal), { name: "AbortError" });
  } finally {
    clearInterval(otherWork);
  }
  const ended = cpuSeconds();
  longestWait = Math.max(longestWait, ended - lastTurn);
  assert.ok(longestWait < 5, `other work in the process waited ${longestWait.toFixed(1)} s of CPU time for its turn`);
  assert.ok(canceledAt !== undefined && ended - canceledAt < 5, "it stopped soon after it was canceled");
  assert.deepEqual(filesUnder(core.resolveInProject(project.id, "physical")), before, "nothing of it is left");
});

test("the stand-in's passes.json follows the committed contracts/worker/mitsuba-result.schema.json", async () => {
  const result = await render();
  const schema = z.fromJSONSchema(JSON.parse(readFileSync(join(ROOT, "contracts/worker/mitsuba-result.schema.json"), "utf8")));
  const parsed = schema.safeParse(result.record);
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues?.slice(0, 3)));
});

test("the stand-in also refuses a revision that is not published in the project", async () => {
  const { renderToFolder } = await load();
  await assert.rejects(renderToFolder(project.id, { ...request, sceneRevision: "0123456789abcdef" }, new AbortController().signal), /0123456789abcdef|not published|no scene/i);
});
