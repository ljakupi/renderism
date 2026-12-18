// The decisions of a project screen's shell, kept pure so they are tested without a browser: the
// phases, the phase a project opens in, the tools of each phase and the running indicator.
import type { Artifact, ChatMessage, InputFile, Job, Project } from "@renderism/core";

export const PHASES = [
  { key: "model", label: "Model" },
  { key: "look", label: "Look" },
  { key: "render", label: "Render" },
  { key: "deliver", label: "Deliver" },
] as const;
export type PhaseKey = (typeof PHASES)[number]["key"];

export const isPhase = (value: unknown): value is PhaseKey => PHASES.some((phase) => phase.key === value);

/**
 * The phase a project opens in. A phase named in the address wins when it is one of the four;
 * otherwise it follows what exists: nothing added opens in Model, views alone in Look, and a brief
 * or a render in Render.
 */
export function openingPhase(state: { project: Project; inputs: InputFile[]; artifacts: Artifact[] }, requested?: string | null): PhaseKey {
  if (isPhase(requested)) return requested;
  const { project, inputs, artifacts } = state;
  if (project.briefScene || project.briefLook || artifacts.some((artifact) => artifact.kind === "render")) return "render";
  return inputs.some((input) => input.kind === "snapshot") ? "look" : "model";
}

/**
 * A button of the tool rail. A "mode" stays selected (announced as pressed) until another mode is
 * chosen; an "action" does its job once.
 */
export type Tool = { id: string; name: string; shortcut: string; kind: "mode" | "action" };

const SELECT: Tool = { id: "select", name: "Select", shortcut: "V", kind: "mode" };
const ADD_VIEWS: Tool = { id: "add-views", name: "Add views", shortcut: "U", kind: "action" };
const ADD_MODEL_FILE: Tool = { id: "add-model-file", name: "Add a model file", shortcut: "M", kind: "action" };
const ADD_REFERENCE: Tool = { id: "add-reference", name: "Add a reference photo", shortcut: "U", kind: "action" };
const COMPARE: Tool = { id: "compare", name: "Compare with the original", shortcut: "C", kind: "action" };
const DOWNLOAD: Tool = { id: "download", name: "Download this version", shortcut: "D", kind: "action" };
/** Deliver's download: the selected row's chosen render at working size, never its 4K file. */
const DOWNLOAD_SELECTED: Tool = { id: "download", name: "Download the selected render", shortcut: "D", kind: "action" };
const ZOOM_IN: Tool = { id: "zoom-in", name: "Zoom in", shortcut: "+", kind: "action" };
const ZOOM_OUT: Tool = { id: "zoom-out", name: "Zoom out", shortcut: "-", kind: "action" };
const FIT: Tool = { id: "fit", name: "Fit to the canvas", shortcut: "0", kind: "action" };

const LINE: Tool = { id: "line", name: "Line", shortcut: "L", kind: "mode" };
const LOOP: Tool = { id: "loop", name: "Loop", shortcut: "O", kind: "mode" };
const BOX: Tool = { id: "box", name: "Box", shortcut: "B", kind: "mode" };
const POINT: Tool = { id: "point", name: "Point", shortcut: "P", kind: "mode" };
const UNDO: Tool = { id: "undo", name: "Undo", shortcut: "Z", kind: "action" };

/** The assistant's button, at the foot of the rail in every phase. */
export const ASSISTANT_TOOL: Tool = { id: "assistant", name: "Assistant", shortcut: "A", kind: "action" };

// Only tools that work today. Marking a region (#42) and approving (#41) come with their issues.
const TOOLS: Record<PhaseKey, readonly Tool[]> = {
  model: [SELECT, ADD_VIEWS, ADD_MODEL_FILE],
  look: [SELECT, ADD_REFERENCE],
  render: [SELECT, COMPARE, ZOOM_IN, ZOOM_OUT, FIT, DOWNLOAD],
  deliver: [SELECT, DOWNLOAD_SELECTED],
};

/** The tools while a picture is drawn on: they take the place of its phase's. */
const DRAWING_TOOLS: readonly Tool[] = [SELECT, LINE, LOOP, BOX, POINT, UNDO];

export const phaseTools = (phase: PhaseKey, drawing = false): readonly Tool[] => (drawing ? DRAWING_TOOLS : TOOLS[phase]);

/** The tool of a phase, or the assistant, that a key stands for. */
export function toolForKey(phase: PhaseKey, key: string, drawing = false): Tool | undefined {
  // "=" is the unshifted "+" key on most keyboards.
  const wanted = key === "=" ? "+" : key.toLowerCase();
  return [...phaseTools(phase, drawing), ASSISTANT_TOOL].find((tool) => tool.shortcut.toLowerCase() === wanted);
}

export type FailedJob = { job: Job; reason: string };
export type RunningIndicator = {
  /** What the top bar says, such as "Rendering 1 of 2"; null while nothing runs or waits. */
  text: string | null;
  running: Job[];
  waiting: Job[];
  /** Jobs that failed since the screen was opened, newest first, each with its reason in words. */
  failed: FailedJob[];
};

const NO_REASON = "It stopped without giving a reason. Try again, or ask the assistant what happened.";

/** The reason given when an image file could not be decoded. */
export const UNREADABLE_IMAGE = "The image could not be read. Export the view again as JPEG or PNG, add it in Model and try again.";

/**
 * Failures the render and job code stored in its own words before it stored a reason beside them,
 * and errors written for the assistant, each with what it means for the user and what to do. The patterns follow the
 * messages in packages/render/src (jobs.ts, render-source.ts), packages/core/src (jobs.ts, views.ts, db/client.ts),
 * packages/blender/src/worker.ts, blender_exec and set_shot_list in packages/agent/src/tools.ts, budgetGuard in
 * packages/agent/src/hooks.ts and sharp's decoding errors.
 */
const KNOWN_FAILURES: Array<[RegExp, string]> = [
  // The texts that quote something (a script's error, a name the assistant gave) come first: the quote could match a pattern below.
  [/^script failed\b/i, "A step in building the 3D scene did not work, so the scene was put back as it was. Ask the assistant to try again."],
  [/^blender (not found|exited|did not)\b|connection to blender/i,
    "The program that builds the 3D scene stopped or did not answer. Try again; if it keeps happening, restart the app."],
  [/Stop here and tell the user|Do not retry\. Tell the user/, "What is left of the project budget does not cover this step. Raise the budget in the project settings to continue."],
  [/is not a view of the design in this project|order must (list all|name every)\b/,
    "The names or the order of the views could not be saved. Ask the assistant to try again."],
  [/is not a file of this project as it is listed/,
    "The picture to render is not one of the project's views. Ask the assistant to render a view from the list of views."],
  [/unsupported image format|not a readable image|corrupt|premature end|vips|bad seek|jpeg.*error|png.*error/i, UNREADABLE_IMAGE],
  [/is not an image in |does not exist in this project/i,
    "An image this needed is no longer in the project. Add the view again in Model, then try again."],
  [/is not a render of this project/i,
    "The render this needed is no longer in the project. Choose another version in Render, then try again."],
  [/no handler registered/i, "The app could not start this task. Restart the app and try again."],
  [/interrupted: the app was restarted/i, "It stopped because the app was restarted. Start it again, or ask the assistant to."],
];

/** Text that reads as the program's, not a person's: file paths, ids, or not a sentence. */
const PROGRAM_TEXT = /\b(inputs|renders|previews|panoramas|scene|passes)\/|\b[0-9a-f]{8}-|^[^A-Z]|[^.!?)"]$/;

/**
 * A failure's reason in plain words for a job or a tool call that failed before reasons were stored (issue #74):
 * the stored text when it was written for people, else what it means.
 */
export function failureReason(error: string | null): string {
  const text = error?.trim() ?? "";
  if (!text) return NO_REASON;
  const known = KNOWN_FAILURES.find(([pattern]) => pattern.test(text));
  if (known) return known[1];
  return PROGRAM_TEXT.test(text) ? NO_REASON : text;
}

/** Why a job failed, in plain words: the sentence stored with the failure, else the fallback for older jobs. */
export function jobFailureReason(job: Job): string {
  return job.reason?.trim() || failureReason(job.error);
}

const STEP_FAILED = "This step did not work. Ask the assistant to try again, or to tell you what happened.";

/** Errors of a tool call that say to the user, in so many words, what to do: shown as they are. */
const WRITTEN_FOR_THE_USER = /^The project budget is used up\. Raise it |^GEMINI_API_KEY is not set\./;

/**
 * Why a tool call failed, in plain words, from the data of its row in the chat: the sentence stored
 * with the failure, else the fallback for rows without one. `output` is what the assistant was given,
 * where the app puts "Error: " before the error's message. A tool's errors are written for the
 * assistant and often read like sentences, so one that failureReason passes through is shown only
 * when it is known to be written for the user.
 */
export function toolFailureReason({ reason, output }: ChatMessage["data"]): string {
  if (typeof reason === "string" && reason.trim()) return reason.trim();
  const error = typeof output === "string" ? output.replace(/^Error: /, "").trim() : "";
  const said = failureReason(error);
  return said === error && !WRITTEN_FOR_THE_USER.test(error) ? STEP_FAILED : said;
}

/** What is running, what is waiting and what failed since `openedAt` (ms), and the line that sums it up. */
export function runningIndicator(jobs: Job[], openedAt: number): RunningIndicator {
  const running = jobs.filter((job) => job.status === "running");
  const waiting = jobs.filter((job) => job.status === "queued");
  const failed = jobs
    .filter((job) => job.status === "failed" && (job.finishedAt ?? job.createdAt) >= openedAt)
    .sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt))
    .map((job) => ({ job, reason: jobFailureReason(job) }));
  const active = running.length + waiting.length;
  const verb = [...running, ...waiting].every((job) => job.type.startsWith("render.")) ? "Rendering" : "Working";
  return { text: active > 0 ? `${verb} ${running.length} of ${active}` : null, running, waiting, failed };
}

const JOB_NAMES: Record<string, string> = {
  "render.view": "Render", "render.upscale": "4K version", "blender.exec": "Scene script", "blender.preview": "Scene preview", "blender.info": "Reading the scene",
  "skp.materials": "Reading the materials", "blender.import": "Importing the 3D model", "scene.import": "Reading the 3D model",
};

/** A job as a person reads it: what it makes, and of which view when it says. */
export function jobTitle(job: Job): string {
  const name = JOB_NAMES[job.type] ?? "Task";
  const label = payloadText(job, "label");
  return label ? `${name}: ${label}` : name;
}

/** A text field of a job's payload (such as the `source` view of a render), or "" when it has none. */
export function payloadText(job: Job, field: string): string {
  const { payload } = job;
  if (typeof payload !== "object" || payload === null || !(field in payload)) return "";
  const value: unknown = (payload as Record<string, unknown>)[field];
  return typeof value === "string" ? value.trim() : "";
}
