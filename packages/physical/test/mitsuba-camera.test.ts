// Issue #155 (M6 · The Mitsuba worker): the real worker's status and variant, and the camera proved to
// the pixel on four analytic cases. Starts the real Mitsuba worker (tests that do live in
// packages/physical/test only); skips itself where the environment is not installed.
//
// The contract these tests use, beside client-refusals.test.ts and stub-worker.test.ts:
//   status() reports { mitsubaVersion, variant, pid } of the running worker process (started if needed).
//   passes.json `variant` is the variant the result was made with; `shapes` has one entry per Mitsuba
//   shape (here, one sphere of one material: exactly one).
//   shape pass: float32, 1 channel; shape index + 1 where a pixel is covered, 0 on the background,
//   filtered like the other passes (so with a box filter a pixel's value is (index + 1) × its coverage).
//   depth pass: float32, 1 channel; axial depth in metres along the camera's forward axis, 0 on the
//   background, filtered the same way (so depth / coverage is the mean depth of what covers a pixel).
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import {
  envOf, mitsubaSkip, publishScene, readPass, recordChildProcesses, renderRequest, serverStart, sphereMesh, temporaryData, translate,
  type OccurrenceSpec, type RenderResult, type RequestCamera, type Vec3,
} from "./support/physical.ts";

const skip = mitsubaSkip();
const dir = temporaryData();
delete process.env.RENDERISM_PHYSICAL_STUB;
delete process.env.RENDERISM_MITSUBA_VARIANT;
const children = recordChildProcesses();
const core = await import("@renderism/core");
const load = () => import("../src/index.ts");
after(async () => {
  await load().then(({ physicalWorker }) => physicalWorker().stop()).catch(() => {});
  children.restore();
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});
const project = core.createProject({ title: "Camera" });
const onOwnersMac = process.platform === "darwin" && process.arch === "arm64";

test("the worker process is started with no keys: its environment holds PATH and HOME only", { skip }, async () => {
  process.env.ANTHROPIC_API_KEY = "test-key-that-must-not-reach-the-worker";
  try {
    const { physicalWorker } = await load();
    await physicalWorker().stop();
    await physicalWorker().status();
    const start = serverStart(children.calls);
    assert.ok(start, "the worker's server.py was started as a child process");
    const env = envOf(start);
    assert.ok(env, "its environment is built, not inherited");
    for (const name of Object.keys(env)) assert.ok(["PATH", "HOME"].includes(name), `the worker's environment holds ${name}`);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("status reports Mitsuba 3.9.1, on metal_ad_rgb on the owner's Apple silicon Mac", { skip }, async () => {
  const { physicalWorker } = await load();
  const status = await physicalWorker().status();
  assert.equal(status.mitsubaVersion, "3.9.1");
  assert.ok(["metal_ad_rgb", "llvm_ad_rgb", "scalar_rgb"].includes(status.variant), status.variant);
  if (onOwnersMac) assert.equal(status.variant, "metal_ad_rgb");
  assert.ok(Number.isInteger(status.pid) && status.pid > 0);
});

test("with RENDERISM_MITSUBA_VARIANT=scalar_rgb, status reports scalar_rgb", { skip }, async () => {
  const { physicalWorker } = await load();
  process.env.RENDERISM_MITSUBA_VARIANT = "scalar_rgb";
  try {
    await physicalWorker().stop();
    const status = await physicalWorker().status();
    assert.equal(status.variant, "scalar_rgb");
    assert.equal(status.mitsubaVersion, "3.9.1");
  } finally {
    delete process.env.RENDERISM_MITSUBA_VARIANT;
    await physicalWorker().stop();
  }
});

// The four cases of the issue, and a fifth worked out from its definitions: with fovAxis "horizontal" the 90° span
// the 800 px width, so a step of 1 at 1 m depth is 400 px; the shift puts the principal point at (560, 240), and the
// point is 0.2 to the left of it and 0.1 below at 1 m depth: (560 - 80, 240 + 40). Camera at `position`; the point is where the sphere's centre sits.
const R = 0.01;
const CASES: { groups?: OccurrenceSpec[]; name: string; width: number; height: number; camera: RequestCamera; point: Vec3; pixel: [number, number]; depth: number }[] = [
  {
    name: "perspective", width: 800, height: 400, point: [1, 2, 1], pixel: [500, 100], depth: 2,
    camera: { projection: "perspective", position: [0, 0, 0], target: [0, 1, 0], up: [0, 0, 1], fovDeg: 90, fovAxis: "vertical" },
  },
  {
    name: "shifted", width: 800, height: 400, point: [1, 2, 1], pixel: [600, 50], depth: 2,
    camera: { projection: "perspective", position: [0, 0, 0], target: [0, 1, 0], up: [0, 0, 1], fovDeg: 90, fovAxis: "vertical", shift: [0.125, -0.125] },
  },
  {
    name: "rolled portrait", width: 400, height: 800, point: [0.5, 2, -0.5], pixel: [300, 300], depth: 2,
    camera: { projection: "perspective", position: [0, 0, 0], target: [0, 1, 0], up: [1, 0, 0], fovDeg: 90, fovAxis: "vertical" },
  },
  {
    name: "shifted, with a horizontal field of view", width: 800, height: 400, point: [-0.4, 2, -0.2], pixel: [480, 280], depth: 2,
    camera: { projection: "perspective", position: [0, 0, 0], target: [0, 1, 0], up: [0, 0, 1], fovDeg: 90, fovAxis: "horizontal", shift: [0.2, 0.1] },
  },
  {
    name: "parallel", width: 800, height: 400, point: [1, 0, 1], pixel: [500, 100], depth: 10,
    camera: { projection: "parallel", position: [0, -10, 0], target: [0, 0, 0], up: [0, 0, 1], heightM: 4 },
  },
  {
    // The marker sits at (0.3, -0.2, 0.1) in its group. The group turns it a quarter round z, (x, y, z) -> (-y, x, z), and
    // moves it by (0.4, 1.7, 0.4): (0.6, 2, 0.5). The outer group turns that a quarter round x, (x, y, z) -> (x, -z, y),
    // and moves it by (-0.1, 2.5, -1.5): (0.5, 2, 0.5). Leaving out a group, or the other order, puts it elsewhere.
    name: "placed two groups deep", width: 800, height: 400, point: [0.5, 2, 0.5], pixel: [450, 150], depth: 2,
    camera: { projection: "perspective", position: [0, 0, 0], target: [0, 1, 0], up: [0, 0, 1], fovDeg: 90, fovAxis: "vertical" },
    groups: [
      { name: "Wing", mesh: null, matrix: [1, 0, 0, -0.1, 0, 0, -1, 2.5, 0, 1, 0, -1.5, 0, 0, 0, 1] },
      { name: "Room", mesh: null, parent: 0, matrix: [0, -1, 0, 0.4, 1, 0, 0, 1.7, 0, 0, 1, 0.4, 0, 0, 0, 1] },
      { name: "Marker", mesh: 0, parent: 1, matrix: translate([0.3, -0.2, 0.1]) },
    ],
  },
];

/**
 * The visible surface of a sphere is nearer than its centre. Averaged over its silhouette (as the
 * box filter averages depth over coverage), the axial depth is the centre's less 2r/3 along the line
 * of sight: the mean of √(1 − ρ²) over a disc is 2/3. Along the line of sight to the centre that is
 * 2r/3 × depth / distance for a perspective camera, and 2r/3 for a parallel one.
 */
function meanSurfaceDepth(c: (typeof CASES)[number]) {
  if (c.camera.projection === "parallel") return c.depth - (2 * R) / 3;
  const distance = Math.hypot(...c.point.map((v, i) => v - c.camera.position[i]!));
  return c.depth - ((2 * R) / 3) * (c.depth / distance);
}

for (const c of CASES) {
  test(`projection, ${c.name}: the sphere's coverage centroid lands within 0.5 px of (${c.pixel.join(", ")}) and its depth within 1e-3 m of ${c.depth} m`, { skip }, async () => {
    const { renderToFolder, physicalWorker } = await load();
    const revision = await publishScene(project.id, `camera-${c.point.join("_")}`, {
      materials: [{ name: "Grey", color: [128, 128, 128] }],
      meshes: [sphereMesh(R)],
      occurrences: c.groups ?? [{ name: "Marker", mesh: 0, matrix: translate(c.point) }],
    });
    const result = await renderToFolder(project.id, renderRequest(revision, c.camera, {
      width: c.width, height: c.height, integrator: "aov", aovs: ["depth", "shape"], spp: 64, rfilter: "box", seed: 1,
    }), new AbortController().signal) as RenderResult;
    assert.equal(result.record.width, c.width);
    assert.equal(result.record.height, c.height);
    assert.equal(result.record.variant, (await physicalWorker().status()).variant, "the variant used is returned with the result");
    assert.equal(result.record.shapes.length, 1, "one sphere of one material is one shape");

    const shape = readPass(result, "shape").values;
    const depth = readPass(result, "depth").values;
    let weight = 0, sx = 0, sy = 0, depthSum = 0;
    for (let j = 0; j < c.height; j++) {
      for (let i = 0; i < c.width; i++) {
        const k = j * c.width + i;
        const coverage = shape[k]!; // shape index 0 + 1, times coverage
        if (coverage <= 0) continue;
        weight += coverage;
        sx += coverage * (i + 0.5);
        sy += coverage * (j + 0.5);
        depthSum += depth[k]!;
      }
    }
    assert.ok(weight > 0.5, `the sphere covers ${weight} px; it should be seen`);
    const centroid = [sx / weight, sy / weight];
    const error = Math.hypot(centroid[0]! - c.pixel[0], centroid[1]! - c.pixel[1]);
    assert.ok(error < 0.5, `the centroid is at (${centroid.map((v) => v.toFixed(3)).join(", ")}), ${error.toFixed(3)} px from (${c.pixel.join(", ")})`);
    const meanDepth = depthSum / weight;
    const expected = meanSurfaceDepth(c);
    assert.ok(Math.abs(meanDepth - expected) < 1e-3, `the depth is ${meanDepth.toFixed(5)} m; the sphere's surface is at ${expected.toFixed(5)} m (its centre at ${c.depth} m)`);
  });
}
