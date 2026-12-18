// Issue #155 (M6 · The Mitsuba worker): SketchUp's two-sided faces show the right paint from each
// side, also when mirrored, and a texture is mapped with the mesh's UVs. Starts the real Mitsuba
// worker; skips itself where the environment is not installed. Contract as in mitsuba-camera.test.ts;
// the beauty pass is float32, 3 channels, linear RGB.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import sharp from "sharp";
import {
  IDENTITY, MIRROR_X, mitsubaSkip, parallelAlongY, publishScene, quadMesh, readPass, renderRequest, smoothColumn, temporaryData, twoSidedPanel,
  type RenderResult, type RequestCamera,
} from "./support/physical.ts";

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
const project = core.createProject({ title: "Sides" });

async function render(revision: string, request: ReturnType<typeof renderRequest>): Promise<RenderResult> {
  const { renderToFolder } = await load();
  return renderToFolder(project.id, request, new AbortController().signal) as Promise<RenderResult>;
}

// The panel (1 × 1 m, in y = 0, front facing -y) seen square-on from either side: 2 m in 200 px, so
// it fills pixels 50–150 both ways. Under constant light of radiance 1 a diffuse surface open to the
// whole sky shows its own colour.
const FRONT = parallelAlongY(-5, 2);
const BEHIND = parallelAlongY(5, 2);
const RED: [number, number, number] = [200, 40, 40];
const BLUE: [number, number, number] = [40, 40, 200];

type Tally = { red: number; blue: number; black: number; total: number };
function tallyPanel(result: RenderResult): Tally {
  const { values } = readPass(result, "beauty");
  const tally: Tally = { red: 0, blue: 0, black: 0, total: 0 };
  for (let y = 53; y < 147; y++) {
    for (let x = 53; x < 147; x++) {
      const k = (y * 200 + x) * 3;
      const [r, g, b] = [values[k]!, values[k + 1]!, values[k + 2]!];
      tally.total++;
      if (Math.max(r, g, b) < 0.05) tally.black++;
      else if (r > 3 * g && r > 3 * b) tally.red++;
      else if (b > 3 * r && b > 3 * g) tally.blue++;
    }
  }
  return tally;
}

function assertSeen(tally: Tally, expected: "red" | "blue", from: string) {
  const otherColour = expected === "red" ? tally.blue : tally.red;
  assert.equal(tally.black, 0, `${tally.black} of the panel's pixels are black seen from ${from}`);
  assert.ok(otherColour < 0.001 * tally.total, `${otherColour} of ${tally.total} pixels have the other colour seen from ${from}`);
  assert.ok(tally[expected] > 0.99 * tally.total, `only ${tally[expected]} of ${tally.total} pixels are ${expected} seen from ${from}`);
}

const panelRequest = (revision: string, camera: typeof FRONT) =>
  renderRequest(revision, camera, { width: 200, height: 200, integrator: "path", spp: 16, maxDepth: 4, aovs: undefined, rfilter: "box", seed: 2 });

for (const [placement, matrix] of [["placed as it is", IDENTITY], ["placed by a matrix that mirrors x", MIRROR_X]] as const) {
  test(`two sides, ${placement}: red seen from the front, blue from behind, under 0.1 % of the other colour and no black`, { skip }, async () => {
    const revision = await publishScene(project.id, `panel-${placement}`, {
      materials: [{ name: "Red paint", color: RED }, { name: "Blue paint", color: BLUE }],
      meshes: [twoSidedPanel()],
      occurrences: [{ name: "Panel", mesh: 0, matrix }],
    });
    assertSeen(tallyPanel(await render(revision, panelRequest(revision, FRONT))), "red", "the front");
    assertSeen(tallyPanel(await render(revision, panelRequest(revision, BEHIND))), "blue", "behind");
  });
}

test("a 2 m wide quad with UVs from 0 to 4 and a stripe texture, in the parallel case, shows 4 periods of 0.5 m ± 2 mm", { skip }, async () => {
  // One period of the texture: black on its left half, white on its right half.
  const width = 64, height = 4;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = width / 2; x < width; x++) raw.fill(255, (y * width + x) * 3, (y * width + x) * 3 + 3);
  const png = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
  const revision = await publishScene(project.id, "stripes", {
    materials: [{ name: "Stripes", color: [255, 255, 255], texture: "textures/stripes.png" }],
    meshes: [quadMesh(2, 1, 4)],
    occurrences: [{ name: "Quad", mesh: 0 }],
    files: { "textures/stripes.png": png },
  });
  // The parallel case: from (0, -10, 0) towards the origin, z up, 4 m in 400 px, so 100 px per metre;
  // the quad spans pixels 300–500 across and 150–250 down.
  const result = await render(revision, renderRequest(revision, parallelAlongY(-10, 4), {
    width: 800, height: 400, integrator: "path", spp: 64, maxDepth: 4, aovs: undefined, rfilter: "box", seed: 3,
  }));
  const { values } = readPass(result, "beauty");
  const profile: number[] = [];
  for (let x = 0; x < 800; x++) {
    let sum = 0;
    for (let y = 180; y < 220; y++) sum += values[(y * 800 + x) * 3]! + values[(y * 800 + x) * 3 + 1]! + values[(y * 800 + x) * 3 + 2]!;
    profile.push(sum / 120);
  }
  const inside = profile.slice(303, 497);
  const mid = (Math.min(...inside) + Math.max(...inside)) / 2;
  assert.ok(Math.max(...inside) - Math.min(...inside) > 0.5, "the stripes are seen in the beauty pass");
  const rising: number[] = [], falling: number[] = [];
  for (let x = 303; x < 496; x++) {
    const a = profile[x]!, b = profile[x + 1]!;
    if ((a < mid) === (b < mid)) continue;
    const edge = x + 0.5 + (mid - a) / (b - a); // between the centres of pixels x and x + 1
    (a < mid ? rising : falling).push(edge);
  }
  // Inside the quad: an edge at each half period, one way at u = 0.5, 1.5, 2.5, 3.5, the other at u = 1, 2, 3.
  const [four, three] = rising.length === 4 ? [rising, falling] : [falling, rising];
  assert.equal(four.length, 4, `edges one way: ${rising.map((e) => e.toFixed(2)).join(", ")}`);
  assert.equal(three.length, 3, `edges the other way: ${falling.map((e) => e.toFixed(2)).join(", ")}`);
  for (const edges of [four, three]) {
    for (let i = 1; i < edges.length; i++) {
      const periodM = (edges[i]! - edges[i - 1]!) / 100;
      assert.ok(Math.abs(periodM - 0.5) <= 0.002, `a period of ${periodM.toFixed(4)} m between edges at ${edges[i - 1]!.toFixed(2)} and ${edges[i]!.toFixed(2)} px`);
    }
  }
});

test("a texture is upright and not mirrored: v = 0 is the bottom of the picture, u = 0 its left", { skip }, async () => {
  // The picture's quarters: red and green above, blue and white below.
  const size = 32;
  const raw = Buffer.alloc(size * size * 3);
  const quarters = [[[255, 0, 0], [0, 255, 0]], [[0, 0, 255], [255, 255, 255]]] as const;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.set(quarters[y < size / 2 ? 0 : 1][x < size / 2 ? 0 : 1], (y * size + x) * 3);
  const revision = await publishScene(project.id, "quarters", {
    materials: [{ name: "Quarters", color: [255, 255, 255], texture: "textures/quarters.png" }],
    meshes: [quadMesh(1, 1, 1)],
    occurrences: [{ name: "Quad", mesh: 0 }],
    files: { "textures/quarters.png": await sharp(raw, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer() },
  });
  // Seen from its front, its u to the right and its v upwards: it fills pixels 50-150 both ways.
  const { values } = readPass(await render(revision, panelRequest(revision, FRONT)), "beauty");
  const at = (x: number, y: number) => [0, 1, 2].map((k) => (values[(y * 200 + x) * 3 + k]! > 0.5 ? 1 : 0));
  assert.deepEqual(
    { topLeft: at(75, 75), topRight: at(125, 75), bottomLeft: at(75, 125), bottomRight: at(125, 125) },
    { topLeft: [1, 0, 0], topRight: [0, 1, 0], bottomLeft: [0, 0, 1], bottomRight: [1, 1, 1] },
  );
});

// Seen from outside along y, 3 m in 400 px, so that its sides are met at every angle down to the column's two edges;
// and from inside, near one side, so that the sides beside the camera are met at a low angle.
const OUTSIDE = parallelAlongY(-5, 3);
const INSIDE: RequestCamera = { projection: "perspective", position: [0.8, 0, 0], target: [0.8, 1, 0], up: [0, 0, 1], fovDeg: 90, fovAxis: "horizontal" };
for (const { name, variant, matrix, camera, paint } of [
  { name: "from outside it is red", variant: undefined, matrix: IDENTITY, camera: OUTSIDE, paint: "red" },
  { name: "from outside it is red, on scalar_rgb", variant: "scalar_rgb", matrix: IDENTITY, camera: OUTSIDE, paint: "red" },
  { name: "from outside it is red, placed by a matrix that mirrors x", variant: undefined, matrix: MIRROR_X, camera: OUTSIDE, paint: "red" },
  { name: "from inside it is blue", variant: undefined, matrix: IDENTITY, camera: INSIDE, paint: "blue" },
]) {
  test(`two sides of a round column with smooth normals: ${name}, on every pixel it covers, in beauty and in albedo`, { skip }, async () => {
    const { physicalWorker } = await load();
    const revision = await publishScene(project.id, `column-${matrix === MIRROR_X ? "mirrored" : "as-it-is"}`, {
      materials: [{ name: "Red paint", color: RED }, { name: "Blue paint", color: BLUE }],
      meshes: [smoothColumn()],
      occurrences: [{ name: "Column", mesh: 0, matrix }],
    });
    if (variant) {
      process.env.RENDERISM_MITSUBA_VARIANT = variant;
      await physicalWorker().stop();
    }
    let result: RenderResult;
    try {
      result = await render(revision, renderRequest(revision, camera, {
        width: 400, height: 400, integrator: "path", aovs: ["albedo", "shape"], spp: 64, maxDepth: 2, rfilter: "box", seed: 4,
      }));
    } finally {
      if (variant) {
        delete process.env.RENDERISM_MITSUBA_VARIANT;
        await physicalWorker().stop();
      }
    }
    const coverage = readPass(result, "shape").values; // one shape: index 0 + 1, times coverage
    const right = paint === "red" ? 0 : 2, wrong = 2 - right;
    for (const pass of ["beauty", "albedo"]) {
      const { values } = readPass(result, pass);
      let covered = 0;
      const off: string[] = [];
      for (let k = 0; k < 400 * 400; k++) {
        if (coverage[k]! < 0.9999) continue;
        covered++;
        // The paint's own two channels are 0.578 and 0.021: a pixel with any share of the other paint is over a tenth.
        if (!(values[k * 3 + right]! > 0.05 && values[k * 3 + wrong]! < 0.1 * values[k * 3 + right]!)) off.push(`(${k % 400}, ${Math.floor(k / 400)})`);
      }
      assert.ok(covered > 60_000, `the column covers ${covered} pixels; more are expected`);
      assert.equal(off.length, 0, `${off.length} of ${covered} pixels are not ${paint} in the ${pass} pass, such as ${off.slice(0, 3).join(" ")}`);
    }
  });
}

test("regression guard: the round column keeps its smooth normals: the normal pass turns across one flat side", { skip }, async () => {
  const revision = await publishScene(project.id, "column-normals", {
    materials: [{ name: "Red paint", color: RED }, { name: "Blue paint", color: BLUE }],
    meshes: [smoothColumn()],
    occurrences: [{ name: "Column", mesh: 0 }],
  });
  const result = await render(revision, renderRequest(revision, OUTSIDE, { width: 400, height: 400, integrator: "aov", aovs: ["normal"], spp: 16, rfilter: "box", seed: 4 }));
  const { values } = readPass(result, "normal");
  const at = (x: number) => values[(200 * 400 + x) * 3]!; // the normal's x in the middle row
  // The side facing the camera runs from x = cos 249° = -0.358 (pixel 152) to x = cos 279° = 0.156 (pixel 221), and the
  // normals at its corners have those same x. Flat, it would be cos 264° = -0.105 all over.
  assert.ok(at(155) < -0.25, `at its left end the normal's x is ${at(155)}`);
  assert.ok(at(218) > 0.05, `at its right end the normal's x is ${at(218)}`);
});
