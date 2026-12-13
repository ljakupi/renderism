// What OpenSKP's TypeScript package reads from a .skp file, and a textured .glb (issue #29).
// Throwaway spike; the package is installed in node/ with npm ci --ignore-scripts (not a workspace package).
//
//   node probe_openskp_ts.mjs work/fixture/modern-house-furnished.skp work/out/openskp-ts
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const require = createRequire(new URL("./node/", import.meta.url));
const openskp = require("openskp");

const [src, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const buf = readFileSync(src);
const warnings = [];

let t = performance.now();
const model = openskp.parseSkp(buf);
const tParse = performance.now() - t;
const defs = [...model.definitions.values()];
const scopes = [model.root, ...defs];
const faces = scopes.flatMap((d) => [...d.faces.values()]);

t = performance.now();
const scene = openskp.buildScene(buf);
const tScene = performance.now() - t;
t = performance.now();
const glb = openskp.toGLB(scene, { textures: true, onLog: (level, msg) => warnings.push(`${level}: ${msg}`) });
const tGlb = performance.now() - t;
writeFileSync(join(out, "model.glb"), glb);

// Instancing kept: one node per placement, with the tag of each node in the scene tree.
t = performance.now();
const inst = openskp.buildInstancedScene(buf);
const instGlb = openskp.toInstancedGLB(inst, { textures: true });
const tInst = performance.now() - t;
writeFileSync(join(out, "model-instanced.glb"), instGlb);
const nodeTags = {};
let nodeCount = 0;
const walk = (n) => {
  nodeCount++;
  nodeTags[n.layer || "(none)"] = (nodeTags[n.layer || "(none)"] || 0) + 1;
  (n.children || []).forEach(walk);
};
walk(inst.sceneHierarchy);

const tris = scene.glbPrimitives.reduce((n, p) => n + p.indices.length / 3, 0);
const report = {
  reader: "openskp (TypeScript)",
  version: JSON.parse(readFileSync(new URL("./node/node_modules/openskp/package.json", import.meta.url))).version,
  file_version: model.version,
  units: model.units,
  definitions: defs.length,
  groups: defs.filter((d) => d.isGroup).length,
  instance_records: scopes.reduce((n, d) => n + d.instances.length, 0),
  face_records: faces.length,
  faces_with_back_material: faces.filter((f) => f.backMaterialId != null).length,
  hidden_faces: faces.filter((f) => f.hidden).length,
  triangles_incl_back_copies: tris,
  materials: model.materials.length,
  materials_textured: model.materials.filter((m) => m.texture).length,
  tags: model.layers.map((l) => ({ name: l.name, hidden: l.hidden })),
  scenes: model.pages.map((p) => ({
    name: p.name, eye_in: p.eye, target_in: p.target, up: p.up, fov_deg: p.fov, parallel: p.parallel,
    hidden_layers: p.hiddenLayers,
  })),
  current_camera: model.camera,
  scene_textures: scene.textures.length,
  instanced: {
    nodes: nodeCount, mesh_resources: inst.meshResources.length, node_tags: nodeTags,
    glb_bytes: instGlb.length, seconds: +(tInst / 1000).toFixed(2),
  },
  timing_s: { parse: +(tParse / 1000).toFixed(2), build_scene: +(tScene / 1000).toFixed(2), glb_export: +(tGlb / 1000).toFixed(2) },
  peak_rss_mb: Math.round(process.resourceUsage().maxRSS / 1024),
  glb_bytes: glb.length,
  warnings,
};
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
console.log(
  `openskp-ts ${report.version}: format ${report.file_version}, units ${report.units}\n` +
    `definitions ${report.definitions} (${report.groups} groups); instance records ${report.instance_records}\n` +
    `faces ${report.face_records}; triangles ${tris}; materials ${report.materials} (${report.materials_textured} textured)\n` +
    `tags ${report.tags.map((l) => l.name).join(", ")}; scenes ${report.scenes.map((s) => s.name).join(", ")}\n` +
    `glb ${glb.length} bytes, ${JSON.stringify(report.timing_s)}, peak ${report.peak_rss_mb} MB, warnings ${warnings.length}`,
);
