// Issue #155 (M6 · The Mitsuba worker): SketchUp's two-sided faces show the right paint from each
// side, also when mirrored, and a texture is mapped with the mesh's UVs. Starts the real Mitsuba
// worker; skips itself where the environment is not installed. Contract as in mitsuba-camera.test.ts;
// the beauty pass is float32, 3 channels, linear RGB.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import sharp from "sharp";
import {
  IDENTITY, MIRROR_X, mitsubaSkip, parallelAlongY, publishScene, quadMesh, readPass, renderRequest, temporaryData, twoSidedPanel,
  type RenderResult,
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
