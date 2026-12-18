// Measures the Mitsuba worker on this machine: its cold start, and the load and the render of a generated
// scene of 200,000 triangles in 1,500 occurrences, per variant. Free; the results are kept in
// docs/physical-renderer.md. Uses a data folder of its own, removed at the end.
//   node packages/physical/scripts/measure.ts [samples per pixel, 64 if left out] [variant ...]
import { mkdtempSync, rmSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";

const data = mkdtempSync(join(tmpdir(), "rph-measure-"));
process.env.RENDERISM_DATA_DIR = data;
const core = await import("@renderism/core");
const { contentKey, SceneWriter } = await import("@renderism/scene");
const { physicalWorker, renderToFolder } = await import("../src/index.ts");

const [spp = "64", ...named] = process.argv.slice(2);
const variants = named.length ? named : ["metal_ad_rgb", "scalar_rgb"];
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
type Surface = { positions: number[]; indices: number[] };

/** A grid of `columns` × `rows` quads, each vertex where `at` puts its column and row. */
function grid(columns: number, rows: number, at: (column: number, row: number) => number[]): Surface {
  const positions: number[] = [], indices: number[] = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= columns; c++) positions.push(...at(c, r));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const a = r * (columns + 1) + c, b = a + columns + 1;
      indices.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  return { positions, indices };
}

/** A round tower of 12 sides and 5 storeys with a pointed roof: 12 × 5 × 2 + 12 = 132 triangles. */
function tower(radius: number, height: number): Surface {
  const wall = grid(12, 5, (c, r) => [radius * Math.cos((c * Math.PI) / 6), radius * Math.sin((c * Math.PI) / 6), (r * height) / 5]);
  const top = wall.positions.length / 3;
  wall.positions.push(0, 0, height * 1.2);
  for (let c = 0; c < 12; c++) wall.indices.push(5 * 13 + c, 5 * 13 + c + 1, top);
  return wall;
}

async function publish(projectId: string): Promise<string> {
  const writer = new SceneWriter({
    source: { product: "sketchup", format: "skp", fileSha256: "0".repeat(64), filename: "measure.skp", formatVersion: null, exporter: null },
    units: { metresPerUnit: 1, upAxis: "z", sourceUnit: "m", sourceUpAxis: "z" },
    layers: [], sun: null, site: null, lights: [], findings: [],
    capabilities: {
      layers: "not-in-source", savedViews: "not-in-source", sun: "not-in-source", site: "not-in-source", sides: "not-in-source",
      smoothing: "not-in-source", sectionPlanes: "not-in-source", lights: "not-in-source", textures: "not-in-source",
    },
  });
  for (let i = 0; i < 20; i++) {
    writer.addMaterial({ id: `m${i}`, name: `Paint ${i}`, sourceId: `${i}`, color: [60 + 9 * i, 200 - 6 * i, 120], opacity: 1, texture: null, pbr: null, provenance: "source" });
  }
  let triangles = 0;
  const surfaces = [grid(41, 26, (c, r) => [c * 4 - 82, r * 4 - 10, 0]), ...Array.from({ length: 20 }, (_, i) => tower(0.6 + 0.04 * i, 3 + 0.5 * i))];
  const sizes = surfaces.map(({ positions, indices }, i) => {
    const count = indices.length / 3;
    writer.addMesh({
      id: `mesh-${i}`, name: `Mesh ${i}`, positions: Float32Array.from(positions), uvs: new Float32Array((positions.length / 3) * 2),
      indices: Uint32Array.from(indices), material: new Uint32Array(count).fill(i % 20), side: new Uint8Array(count), sourceFace: Uint32Array.from({ length: count }, (_, t) => t),
    });
    return count;
  });
  for (let i = 0; i < 1500; i++) {
    const mesh = i === 0 ? 0 : 1 + (i % 20);
    const matrix = i === 0 ? identity : [1, 0, 0, (i % 50) * 3 - 75, 0, 1, 0, Math.floor(i / 50) * 3, 0, 0, 1, 0, 0, 0, 0, 1];
    writer.addOccurrence({ id: `o${i}`, sourcePath: `/${i}`, name: `Part ${i}`, parent: null, matrix, mesh, layer: null, hidden: false });
    triangles += sizes[mesh] ?? 0;
  }
  const revision = contentKey({ measure: triangles });
  core.ensureProjectDirs(projectId);
  await writer.write(core.resolveInProject(projectId, `scenes/${revision}`));
  console.log(`scene: ${triangles} triangles in 1500 occurrences`);
  return revision;
}

const load = () => loadavg().map((v) => v.toFixed(1)).join(" ");
try {
  const project = core.createProject({ title: "Measure" });
  const sceneRevision = await publish(project.id);
  for (const variant of variants) {
    process.env.RENDERISM_MITSUBA_VARIANT = variant;
    await physicalWorker().stop();
    const started = performance.now();
    const status = await physicalWorker().status();
    console.log(`${status.variant}, Mitsuba ${status.mitsubaVersion}: cold start ${Math.round(performance.now() - started)} ms (load averages ${load()})`);
    for (const which of ["first", "second"]) {
      const { record } = await renderToFolder(project.id, {
        sceneRevision, width: 1400, height: 934, integrator: "path", spp: Number(spp), seed: 1, maxDepth: 8, rfilter: "gaussian",
        camera: { projection: "perspective", position: [-20, -25, 22], target: [5, 30, 3], up: [0, 0, 1], fovDeg: 60, fovAxis: "horizontal" },
        environment: { kind: "constant", radiance: [1, 1, 1] },
      }, new AbortController().signal, { timeoutMs: 3_600_000 });
      console.log(`  ${which} render at ${spp} spp: load ${record.timings.loadMs} ms, render ${record.timings.renderMs} ms (load averages ${load()})`);
    }
  }
} finally {
  await physicalWorker().stop();
  core.closeDb();
  rmSync(data, { recursive: true, force: true });
}
