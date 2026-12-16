import { addMessage, closeTurn, emitEvent, isImageInput, listInputs, listMarks, listViews, MAX_CHANGE_WORDS, requestedChanges, requireProject, turn as turned, updateMessage, type BuildingSides, type SunRead, type View } from "@renderism/core";
import { z } from "zod";
import type { OnlyView } from "./hooks.ts";
import { emptyParts, type SunTurn } from "./sun-turn.ts";
import { splitToolOutput } from "./tool-failures.ts";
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
 * brief (and before that, with marks on the views, makes the list of changes from them and waits for the user's yes), then renders each included view of the shot list once, in its order. No model is asked anything. It is refused while
 * any real key is set, so its renders can only come from the image model's stand-in. With
 * `only` it renders that view, or the views chosen at the sun control, and keeps the shared brief as it
 * is, but for the sun control it first writes the scene and the look when they are empty; asked for the sides of the building it saves those and a sun and renders nothing. `turnId` is the user's message that started the turn.
 */
export async function runScriptedTurn(projectId: string, turnId: string, signal: AbortSignal, only?: OnlyView | SunTurn): Promise<void> {
  const tools = projectTools(projectId, signal, turnId);
  const images = listInputs(projectId).filter(isImageInput);
  // The views the user kept in the shot list, in its order; a view left out is not rendered.
  const filenames = new Map(images.map((input) => [input.relPath, input.filename]));
  const included = listViews(projectId).filter((view) => view.included && filenames.has(view.relPath));
  if (only && "task" in only && only.task === "sides") {
    const status = await recordToolCall(projectId, "set_brief", "Working out the sides of the building", () => callTool(tools.set_brief, { ...NO_TEXT, sides: sidesFor(projectId, included), sun: sunFor(projectId) }), signal);
    if (status === "done") addMessage({ projectId, role: "assistant", kind: "text", data: { text: "I worked out the sides of the building and the sun. You can choose the light in Render now." } });
    closeTurn(projectId, turnId, signal.aborted ? { note: "Stopped." } : { turns: 1 });
    return;
  }
  const chosen = only && new Set("task" in only ? (only.task === "render" ? only.views.map(({ source }) => source) : []) : [only.source]);
  const views = included.filter((view) => !chosen || chosen.has(view.relPath));
  const styleReferences = images.filter((input) => input.kind === "reference").slice(0, MAX_STYLE_REFERENCES).map((input) => input.relPath);

  if (!views.length) {
    const text = images.some((input) => input.kind === "snapshot")
      ? "Every view is left out of the renders. Include the ones to render in the list of views, then ask again."
      : "There are no views of your design to render yet. Upload one or more, then ask again.";
    addMessage({ projectId, role: "assistant", kind: "text", data: { text } });
    return;
  }

  if (!(await changesConfirmed(projectId, tools))) {
    if (signal.aborted) closeTurn(projectId, turnId, { note: "Stopped." });
    else {
      addMessage({ projectId, role: "assistant", kind: "text", data: { text: "You did not confirm the changes drawn on your views, so I rendered nothing. Change what you drew, or ask again." } });
      closeTurn(projectId, turnId, { turns: 1 });
    }
    return;
  }

  const missing = only && "task" in only ? emptyParts(requireProject(projectId)) : [];
  const briefToWrite = only === undefined ? { ...NO_TEXT, ...BRIEF, sides: sidesFor(projectId, views), sun: sunFor(projectId) }
    : missing.length ? { ...NO_TEXT, ...Object.fromEntries(missing.map((part) => [part, BRIEF[part]])), sides: undefined, sun: undefined }
    : null;
  const brief = briefToWrite
    ? await recordToolCall(projectId, "set_brief", "Describing the building and the look", () => callTool(tools.set_brief, briefToWrite), signal)
    : "kept";
  const notRendered: string[] = [];
  for (const view of views) {
    if (signal.aborted) break;
    const label = viewLabel(view.name);
    const render = () => callTool(tools.render_view, {
      source: view.relPath, view_notes: "", style_references: styleReferences, samples: [], fix: undefined, label,
    });
    if ((await recordToolCall(projectId, "render_view", `Rendering: ${label}`, render, signal)) !== "done") notRendered.push(filenames.get(view.relPath) ?? view.name);
  }

  if (signal.aborted) {
    closeTurn(projectId, turnId, { note: "Stopped." });
    return;
  }
  addMessage({ projectId, role: "assistant", kind: "text", data: { text: closingMessage(views.length, notRendered, brief) } });
  closeTurn(projectId, turnId, { turns: views.length + 1 });
}

const NO_TEXT = { views: undefined, shared: undefined, scene: undefined, look: undefined };
/** Made up, as the stand-in sees no picture: a building with four sides. */
const SIDES = [{ name: "street side", faces: 0 }, { name: "driveway side", faces: 90 }, { name: "garden side", faces: 180 }, { name: "neighbour side", faces: 270 }];

/** The sides of the building with a camera for every view: those known, and for a view without one a camera at the next side. */
function sidesFor(projectId: string, views: readonly View[]): BuildingSides {
  const known = requireProject(projectId).sides ?? { sides: SIDES, cameras: [], north: null };
  const added = views.filter((view) => !known.cameras.some((camera) => camera.view === view.relPath)).map((view, i) => {
    const side = known.sides[(known.cameras.length + i) % known.sides.length];
    return side ? [{ view: view.relPath, looks: view.group === "interior" ? side.faces : turned(side.faces + 180), shows: [side.name] }] : [];
  });
  const files = new Set(listViews(projectId).map(({ relPath }) => relPath));
  return { ...known, cameras: [...known.cameras.filter((camera) => files.has(camera.view)), ...added.flat()] };
}

/** A made-up sun for a project that has none, round the corner of its first side; one that is there stays. */
function sunFor(projectId: string): SunRead | undefined {
  const { sides, sun } = requireProject(projectId);
  if (sun) return undefined;
  return { direction: turned((sides?.sides[0]?.faces ?? 0) + 30), height: 35, light: "clear", why: "This sun is made up by the stand-in agent of the browser test, which sees no picture." };
}

/** Whether rendering can start: there are no marks, or the list of them is confirmed, if need be by asking. Each mark is one change. */
async function changesConfirmed(projectId: string, tools: ReturnType<typeof projectTools>): Promise<boolean> {
  const marks = listMarks(projectId);
  if (!marks.length || requestedChanges(projectId)?.confirmed) return true;
  const changes = marks.map(({ id, note, shape }) => ({ marks: [id], what: note.trim().slice(0, MAX_CHANGE_WORDS) || `what the ${shape} marks`, also_in: [] }));
  await callTool(tools.set_requested_changes, { changes });
  return requestedChanges(projectId)?.confirmed === true;
}

/** What the turn did, from what succeeded: a failed render is named, never counted as made. */
function closingMessage(viewCount: number, notRendered: string[], briefStatus: ToolStatus | "kept"): string {
  const rendered = viewCount - notRendered.length;
  const brief = briefStatus === "done" || briefStatus === "kept" ? "" : "I could not save the description of the building and the look; the reason is shown above. ";
  if (!notRendered.length) {
    return `${briefStatus === "done" ? "I described the building and the look, and rendered" : `${brief}I rendered`} ${viewCount === 1 ? "your view" : `your ${viewCount} views`}.`;
  }
  const names = notRendered.length === 1 ? notRendered[0] : `${notRendered.slice(0, -1).join(", ")} and ${notRendered[notRendered.length - 1]}`;
  const done = rendered === 0 ? "None of your views could be rendered." : `I rendered ${rendered} of your ${viewCount} views.`;
  return `${brief}${done} ${names} could not be rendered; the reason is shown above.`;
}

/** render_view takes a short name of the view (at most 80 characters); a name in the shot list can be longer. */
const MAX_LABEL = 80;
const viewLabel = (name: string) => (name.length > MAX_LABEL ? `${name.slice(0, MAX_LABEL - 1).trimEnd()}…` : name);

/** Call a tool's handler with its input checked against the tool's own schema, as the agent's calls are. */
async function callTool<Args>(definition: { inputSchema: z.ZodRawShape; handler: (args: Args, extra: unknown) => Promise<ToolResult> }, input: Args) {
  z.object(definition.inputSchema).parse(input);
  return definition.handler(input, undefined);
}

type ToolStatus = "done" | "error" | "stopped";

/** One tool call as a transcript row: running, then done, failed or stopped, with what it returned. */
async function recordToolCall(projectId: string, name: string, summary: string, run: () => Promise<ToolResult>, signal: AbortSignal): Promise<ToolStatus> {
  const row = addMessage({ projectId, role: "tool", kind: "tool", data: { name, status: "running", summary } });
  emitEvent(projectId, { type: "agent.status", running: true, activity: summary });
  let result: ToolResult;
  try {
    result = await run();
  } catch (error) {
    result = { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
  }
  const { output, reason } = splitToolOutput(result.content.map((part) => (part.type === "text" ? part.text : "")).join("\n"));
  const images = [...new Set(output.match(/\brenders\/[\w.\-]+\.(?:png|jpg)\b/g) ?? [])];
  // Stop does not undo a render that was saved meanwhile: it is in the gallery, so its row says done.
  const renderSaved = !result.isError && images.length > 0;
  const status: ToolStatus = signal.aborted && !renderSaved ? "stopped" : result.isError ? "error" : "done";
  updateMessage(row.id, {
    status,
    output: status === "stopped" ? "" : output.slice(0, 4000),
    ...(status === "error" && reason ? { reason } : {}),
    images,
  });
  return status;
}
