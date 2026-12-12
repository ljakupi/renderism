import { addMessage, emitEvent, isImageInput, listInputs, updateMessage } from "@renderism/core";
import { projectTools } from "./tools.ts";

type ToolResult = Awaited<ReturnType<ReturnType<typeof projectTools>["set_brief"]["handler"]>>;

/** The real agent passes at most this many style references to one render (render_view's schema). */
const MAX_STYLE_REFERENCES = 4;

const BRIEF = {
  views: "Each uploaded view is rendered from its own camera. (Written by the stand-in agent of the browser test.)",
  scene: "The building, its site and materials as they appear in the uploaded views. (Written by the stand-in agent of the browser test.)",
  look: "Soft daylight under a light overcast sky, natural colours. (Written by the stand-in agent of the browser test.)",
};

/**
 * The agent's stand-in for the browser test (RENDERISM_STUB_AGENT): a fixed sequence of the
 * project's own tool calls, recorded in the transcript as the real agent's are. It writes the
 * brief, then renders each uploaded view once. No model is asked anything. It is refused while
 * any real key is set, so its renders can only come from the image model's stand-in.
 */
export async function runScriptedTurn(projectId: string, signal: AbortSignal): Promise<void> {
  const tools = projectTools(projectId, signal);
  const images = listInputs(projectId).filter(isImageInput);
  const views = images.filter((input) => input.kind === "snapshot");
  const styleReferences = images.filter((input) => input.kind === "reference").slice(0, MAX_STYLE_REFERENCES).map((input) => input.relPath);

  if (!views.length) {
    addMessage({ projectId, role: "assistant", kind: "text", data: { text: "There are no views of your design to render yet. Upload one or more, then ask again." } });
    return;
  }

  const steps = [
    { name: "set_brief", summary: "Writing the render brief", run: () => tools.set_brief.handler(BRIEF, undefined) },
    ...views.map((view) => ({
      name: "render_view",
      summary: `Rendering: ${view.filename}`,
      run: () => tools.render_view.handler({
        source: view.relPath, view_notes: "", style_references: styleReferences, samples: [], fix: undefined, label: view.filename,
      }, undefined),
    })),
  ];
  for (const step of steps) {
    if (signal.aborted) break;
    await recordToolCall(projectId, step.name, step.summary, step.run, signal);
  }

  if (signal.aborted) {
    addMessage({ projectId, role: "system", kind: "result", data: { note: "Stopped." } });
    return;
  }
  addMessage({
    projectId, role: "assistant", kind: "text",
    data: { text: `I wrote the render brief and rendered ${views.length === 1 ? "your view" : `your ${views.length} views`}.` },
  });
  addMessage({ projectId, role: "system", kind: "result", data: { costUsd: 0, turns: steps.length } });
}

/** One tool call as a transcript row: running, then done, failed or stopped, with what it returned. */
async function recordToolCall(projectId: string, name: string, summary: string, run: () => Promise<ToolResult>, signal: AbortSignal) {
  const row = addMessage({ projectId, role: "tool", kind: "tool", data: { name, status: "running", summary } });
  emitEvent(projectId, { type: "agent.status", running: true, activity: summary });
  const result = await run();
  const output = result.content.map((part) => (part.type === "text" ? part.text : "")).join("\n").trim();
  const status = signal.aborted ? "stopped" : result.isError ? "error" : "done";
  updateMessage(row.id, {
    status,
    output: status === "stopped" ? "" : output.slice(0, 4000),
    images: [...new Set(output.match(/\brenders\/[\w.\-]+\.(?:png|jpg)\b/g) ?? [])],
  });
}
