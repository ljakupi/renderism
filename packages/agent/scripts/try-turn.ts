// Manual check of one real agent turn (spends a few cents of Anthropic credit):
//   node --env-file-if-exists=../../.env.local scripts/try-turn.ts "<message>" [projectId]
import { createProject, listMessages, subscribe, costSummary } from "@renderism/core";
import { blenderWorker } from "@renderism/blender";
import { startAgentTurn } from "../src/index.ts";

const text = process.argv[2] ?? "Build a simple 5 x 4 m room with a 2.7 m ceiling and one window in the south wall, then show me a preview.";
const projectId = process.argv[3] ?? createProject({ title: "Agent try-out" }).id;
console.log("project", projectId);
subscribe(projectId, (e) => {
  if (e.type === "message.created" && e.message.kind !== "tool") console.log(`[${e.message.role}/${e.message.kind}]`, JSON.stringify(e.message.data).slice(0, 600));
  if (e.type === "message.created" && e.message.kind === "tool") console.log("→", e.message.data.name, "-", e.message.data.summary);
  if (e.type === "message.updated") console.log("  ←", e.message.data.status, String(e.message.data.output ?? "").slice(0, 200).replace(/\n/g, " | "), e.message.data.images ?? "");
  if (e.type === "job.updated" && e.job.status !== "running") console.log("  job", e.job.type, e.job.status);
});
await startAgentTurn(projectId, text).done;
console.log("cost", costSummary(projectId), "messages", listMessages(projectId).length);
await blenderWorker().stop();
process.exit(0);
