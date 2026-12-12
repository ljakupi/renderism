// Manual check of the "existing design" path with real images (spends about a dollar):
//   node --env-file-if-exists=../../.env.local scripts/try-existing.ts <folder with view*.jpg and style*.*> ["<message>"] [projectId]
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { costSummary, createProject, listArtifacts, requireProject, saveInput, subscribe, updateProject } from "@renderify/core";
import { startAgentTurn } from "../src/index.ts";

const folder = process.argv[2];
if (!folder) throw new Error("pass a folder that holds view*.jpg and style*.* images");
const text = process.argv[3] ?? "This is a building I designed for my client. I want photoreal renders of these two views, in the style of my reference images.";
let projectId = process.argv[4];
if (!projectId) {
  projectId = createProject({ title: "Existing design try-out" }).id;
  updateProject(projectId, { startMode: "existing" });
  for (const name of readdirSync(folder).sort()) {
    const kind = /^view\d*\.(jpe?g|png|webp)$/.test(name) ? "snapshot" : /^style\d*\.(jpe?g|png|webp)$/.test(name) ? "reference" : undefined;
    if (kind) saveInput(projectId, { filename: name, mime: "", bytes: readFileSync(join(folder, name)), kind });
  }
}
console.log("project", projectId);
subscribe(projectId, (e) => {
  if (e.type === "message.created" && e.message.kind !== "tool") console.log(`[${e.message.role}/${e.message.kind}]`, JSON.stringify(e.message.data).slice(0, 3000));
  if (e.type === "message.created" && e.message.kind === "tool") console.log("→", e.message.data.name, "-", e.message.data.summary);
  if (e.type === "message.updated") console.log("  ←", e.message.data.status, String(e.message.data.output ?? "").slice(0, 700).replace(/\n/g, " | "));
});
await startAgentTurn(projectId, text).done;
const project = requireProject(projectId);
console.log("\nBRIEF scene:\n" + project.briefScene + "\n\nBRIEF look:\n" + project.briefLook);
for (const a of listArtifacts(projectId).filter((x) => x.kind === "render").reverse()) console.log("render", a.relPath, JSON.stringify({ ...a.meta, viewNotes: undefined, regions: undefined }));
console.log("cost", costSummary(projectId));
process.exit(0);
