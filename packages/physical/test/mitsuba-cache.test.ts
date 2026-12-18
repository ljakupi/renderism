// Issue #155 (M6 · The Mitsuba worker): the worker keeps at most 2 scene revisions loaded. A render of
// a revision it holds reports timings.loadMs of 0, and is lit and numbered as if it had just been loaded. Starts the real Mitsuba worker; skips itself where
// the environment is not installed. Contract as in mitsuba-camera.test.ts.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import { boxMesh, mitsubaSkip, parallelAlongY, publishScene, quadMesh, readPass, renderRequest, temporaryData, type RenderResult, type Vec3 } from "./support/physical.ts";

const skip = mitsubaSkip();
const dir = temporaryData();
delete process.env.RENDERISM_PHYSICAL_STUB;
delete process.env.RENDERISM_MITSUBA_VARIANT;
const core = await import("@renderism/core");
const load = () => import("../src/index.ts");
after(async () => {
  await load().then(({ physicalWorker }) => physicalWorker().stop()).catch(() => {});
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});
const project = core.createProject({ title: "Cache" });

const publish = (tag: string, size: number) => publishScene(project.id, tag, {
  materials: [{ name: "Concrete", color: [180, 180, 175] }],
  meshes: [boxMesh([-size, -size, 0], [size, size, size])],
  occurrences: [{ name: "Block", mesh: 0 }],
});

async function loadMs(revision: string): Promise<number> {
  const { renderToFolder } = await load();
  const result = await renderToFolder(project.id, renderRequest(revision, parallelAlongY(-10, 4, 0.5), {
    width: 64, height: 64, spp: 1, integrator: "aov", aovs: ["depth"],
  }), new AbortController().signal) as RenderResult;
  return result.record.timings.loadMs;
}

test("a second render of the same sceneRevision reports loadMs of 0; after two other revisions have been rendered, the first loads again", { skip }, async () => {
  const { physicalWorker } = await load();
  const [a, b, c] = [await publish("cache-a", 1), await publish("cache-b", 1.5), await publish("cache-c", 2)];
  const pid = (await physicalWorker().status()).pid;
  assert.ok((await loadMs(a)) > 0, "the first render loads the scene");
  assert.equal(await loadMs(a), 0, "the second is served from the cache");
  assert.ok((await loadMs(b)) > 0);
  assert.ok((await loadMs(c)) > 0);
  assert.ok((await loadMs(a)) > 0, "after two other revisions, the first loads again");
  assert.equal((await physicalWorker().status()).pid, pid, "all in one worker process: the reload is the cache's, not a restart's");
});

test("the cache holds 2 revisions: with one other revision rendered since, the first is still served from it", { skip }, async () => {
  const { physicalWorker } = await load();
  const [d, e] = [await publish("cache-d", 1), await publish("cache-e", 1.5)];
  const pid = (await physicalWorker().status()).pid;
  assert.ok((await loadMs(d)) > 0);
  assert.ok((await loadMs(e)) > 0);
  assert.equal(await loadMs(d), 0, "two revisions fit");
  assert.equal((await physicalWorker().status()).pid, pid);
});

test("a scene served from the cache is lit by the environment of the new request", { skip }, async () => {
  const { renderToFolder } = await load();
  const revision = await publishScene(project.id, "cache-light", {
    materials: [{ name: "White", color: [255, 255, 255] }], meshes: [quadMesh(2, 2, 1)], occurrences: [{ name: "Wall", mesh: 0 }],
  });
  // A white wall open to the whole sky shows the sky's own colour; it fills the middle half of the frame.
  const lit = async (radiance: Vec3) => {
    const result = await renderToFolder(project.id, renderRequest(revision, parallelAlongY(-10, 4), {
      width: 64, height: 64, spp: 16, integrator: "path", aovs: undefined, environment: { kind: "constant", radiance },
    }), new AbortController().signal) as RenderResult;
    const { values } = readPass(result, "beauty");
    // The mean of 8 × 8 px from (left, top): a path-traced pixel of the wall is a few percent off by chance.
    const mean = (left: number, top: number) => [0, 1, 2].map((k) => {
      let sum = 0;
      for (let y = top; y < top + 8; y++) for (let x = left; x < left + 8; x++) sum += values[(y * 64 + x) * 3 + k]!;
      return sum / 64;
    });
    for (const [what, color] of [["wall", mean(28, 28)], ["sky", mean(2, 2)]] as const) {
      color.forEach((v, k) => assert.ok(Math.abs(v - radiance[k]!) < 0.02, `the ${what} is ${color.map((c) => c.toFixed(3)).join(", ")} under ${radiance.join(", ")}`));
    }
    return result.record.timings.loadMs;
  };
  assert.ok((await lit([1, 1, 1])) > 0);
  assert.equal(await lit([0.2, 0.4, 0.8]), 0, "served from the cache");
  assert.equal(await lit([0.9, 0.3, 0.1]), 0);
});

test("the shape pass names the right occurrence and materials of a scene with several shapes, also after other scenes were loaded and evicted", { skip }, async () => {
  const { renderToFolder } = await load();
  // Three blocks side by side, 1 m wide with 1 m between, and the middle one has another material on one triangle of
  // its front: four shapes. Each scene puts the blocks at other places in its list.
  const X = [-2.5, -0.5, 1.5];
  const several = (tag: string, order: number[]) => publishScene(project.id, tag, {
    materials: [{ name: "Left", color: [200, 60, 60] }, { name: "Middle", color: [60, 200, 60] }, { name: "Right", color: [60, 60, 200] }, { name: "Patch", color: [200, 200, 60] }],
    meshes: X.map((x, i) => {
      const mesh = boxMesh([x, 0, -0.5], [x + 1, 1, 0.5], i);
      if (i === 1) mesh.material[4] = 3; // the lower right half of the side that faces the camera
      return mesh;
    }),
    occurrences: order.map((mesh) => ({ name: `Block ${mesh}`, mesh })),
  });
  // 4 m in 200 px, looking along +y: 50 px per metre, the world's origin at (200, 100).
  const check = async (revision: string, order: number[], when: string) => {
    const result = await renderToFolder(project.id, renderRequest(revision, parallelAlongY(-10, 4), {
      width: 400, height: 200, spp: 4, integrator: "aov", aovs: ["shape"],
    }), new AbortController().signal) as RenderResult;
    const { values } = readPass(result, "shape");
    const shapes = result.record.shapes as { occurrence: number; frontMaterial: number | null; backMaterial: number | null }[];
    assert.equal(shapes.length, 4, when);
    const seen = (x: number, y: number) => {
      const value = values[y * 400 + x]!;
      assert.ok(Number.isInteger(value), `${when}: ${value} at (${x}, ${y})`);
      return shapes[value - 1];
    };
    const expected = (block: number, material: number) => ({ occurrence: order.indexOf(block), frontMaterial: material, backMaterial: material });
    assert.deepEqual(seen(100, 100), expected(0, 0), `${when}: the left block`);
    assert.deepEqual(seen(190, 85), expected(1, 1), `${when}: the middle block`);
    assert.deepEqual(seen(210, 115), expected(1, 3), `${when}: the patch on it`);
    assert.deepEqual(seen(300, 100), expected(2, 2), `${when}: the right block`);
    assert.equal(values[100 * 400 + 150], 0, `${when}: between the blocks is background`);
  };
  const orders = { first: [0, 1, 2], second: [2, 0, 1], third: [1, 2, 0], fourth: [2, 1, 0] };
  const revisions: Record<string, string> = {};
  for (const [tag, order] of Object.entries(orders)) {
    revisions[tag] = await several(`shapes-${tag}`, order);
    await check(revisions[tag]!, order, `the ${tag} scene`);
  }
  await check(revisions.first!, orders.first, "the first scene, loaded again after it was evicted");
  await check(revisions.fourth!, orders.fourth, "the fourth scene, still loaded");
});
