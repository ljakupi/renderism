// Spike 4: Claude Agent SDK driving Blender through a custom tool and seeing the result.
// Needs spike 0 output (spikes/out/sample_house.blend).
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { need, out, ROOT } from "./lib.ts";

need("ANTHROPIC_API_KEY");
const run = promisify(execFile);
const BLENDER = process.env.BLENDER_BIN || "/Applications/Blender.app/Contents/MacOS/Blender";
const point = z.tuple([z.number(), z.number(), z.number()]);
let shot = 0;

const blenderPreview = tool(
  "blender_preview",
  "Render a quick preview of the project's 3D scene from a camera. Coordinates are metres; z is up; eye height is about 1.5. Returns the image.",
  { eye: point.describe("camera position [x,y,z]"), target: point.describe("point the camera looks at"), lens: z.number().min(10).max(85).default(20) },
  async ({ eye, target, lens }) => {
    const file = out(`agent_preview_${++shot}.png`);
    await run(
      BLENDER,
      ["-b", out("sample_house.blend"), "--python-exit-code", "1", "--python", `${ROOT}/packages/blender/bpy/preview.py`, "--",
        "--eye", eye.join(","), "--target", target.join(","), "--lens", String(lens), "--out", file],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    return {
      content: [
        { type: "text", text: `Preview ${shot} rendered from eye=${eye} target=${target} lens=${lens}mm.` },
        { type: "image", data: readFileSync(file).toString("base64"), mimeType: "image/png" },
      ],
    };
  },
  { annotations: { readOnlyHint: true } },
);

const blender = createSdkMcpServer({ name: "blender", version: "0.0.1", tools: [blenderPreview] });

const q = query({
  prompt: `The scene is a single room: x from 0 to 8 m (west to east), y from 0 to 6 m (south to north), ceiling at 2.7 m.
A wide window is in the south wall, a window in the west wall, a sofa near the middle-north, a kitchen counter in the north-east corner.
Use blender_preview to look around, then choose the two best camera views for marketing renders of this room.
For each, report eye, target, lens and one sentence on why. Check each chosen view with a preview before reporting it.`,
  options: {
    model: "claude-opus-5-5",
    effort: "medium",
    systemPrompt: "You are an architectural visualisation director working inside a 3D scene through tools. Be concise.",
    mcpServers: { blender },
    allowedTools: ["mcp__blender__blender_preview"],
    disallowedTools: ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch", "Agent"],
    settingSources: [],
    cwd: ROOT,
    maxTurns: 14,
    maxBudgetUsd: 2,
  },
});

for await (const message of q) {
  if (message.type === "assistant") {
    for (const block of message.message.content) {
      if (block.type === "text") console.log(block.text);
      if (block.type === "tool_use") console.log(`→ ${block.name} ${JSON.stringify(block.input)}`);
    }
  } else if (message.type === "result") {
    const r = message as any;
    console.log(`\nresult: ${r.subtype}, turns=${r.num_turns}, cost=$${r.total_cost_usd}, previews=${shot}`);
  }
}
