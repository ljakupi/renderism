// The turns the sun control starts (issue #115): rendering the chosen views with the sun and its light as they are set,
// and working out the sides of the building and the sun of a project that has none yet.
import { getArtifactByPath, listMarks, requestedChanges, requireProject, type Project } from "@renderism/core";
import { asText } from "./block-text.ts";
import type { OnlyView } from "./hooks.ts";
import { qualified, type ToolName } from "./tools.ts";

/** A turn started at the sun control: these views rendered with the sun as it is now, or only the sides and the sun worked out, for `limitUsd` at most. */
export type SunTurn = { task: "render"; views: OnlyView[] } | { task: "sides"; limitUsd: number };

/** The parts of the brief every render prompt holds that nobody has written yet. */
export const emptyParts = ({ briefScene, briefLook }: Pick<Project, "briefScene" | "briefLook">): ("scene" | "look")[] =>
  [...(briefScene.trim() ? [] : ["scene" as const]), ...(briefLook.trim() ? [] : ["look" as const])];

/** What the app adds to the message of such a turn. */
export function sunTurnBlock(turn: SunTurn, brief: Pick<Project, "briefScene" | "briefLook">): string {
  if (turn.task === "sides") {
    return `<sun_control>
The sides of the building and the sun are not saved yet, or not both. Look at every view, work out the sides and the cameras, read the sun from the views as the system prompt says, and save them with set_brief: \`sides\`, and \`sun\` with its \`why\`. Always save both, and the list \`shared\` as well when it is missing or lacks an element. Keep the rest of the brief, the names and order of the views and the chosen renders as they are. Nothing is rendered or checked in this turn. Then tell the user in a sentence or two which sides you found, where the sun stands and what shows it, and that they can choose the light in Render.
</sun_control>`;
  }
  const empty = emptyParts(brief).map((part) => `\`${part}\``).join(" and ");
  return `<sun_control>
views to render: ${turn.views.map(({ name, source }) => `${asText(name)} (${source})`).join(", ")}
Render each of these views again with the sun as <project_state> gives it, and no other view. The user has seen the estimate and started this, so do not ask for approval first. The app states the sun and its light in every request; do not describe the light in view_notes.
${empty ? `The brief has no ${empty} yet. Look at all views and write ${empty} with set_brief first, as for any project, so that every view gets the same building and look; render_view renders nothing while there is no \`scene\`. Once written, it stays for the rest of this turn.\n` : ""}A render made with another sun or light brings its old light back, so the app refuses crops and \`fix\` from one. Unless an accepted render already has this sun, render one of these views first from its source, without crops from renders and without \`fix\`, with the materials written out in view_notes as the brief has them. Once it is right, take the crops for the other views from that render. Check and choose each new render as always, and when this turn makes more than one, compare what they share with compare_elements; renders of other views that keep another light are not compared with them. Keep what is written of the scene and the look as it is; only a camera that is not saved yet, and the list \`shared\` when it is missing or lacks an element, are saved with set_brief first.
</sun_control>`;
}

/** The parts of the brief each of these turns may save; the render turn also those that are still empty. */
const BRIEF_PARTS: Record<SunTurn["task"], readonly string[]> = { render: ["sides", "views", "shared"], sides: ["sides", "views", "shared", "sun"] };

/** Tools that change nothing in the project: they look, ask the user or say what is going on. */
const HARMLESS: readonly ToolName[] = ["look_at", "model_info", "scene_info", "request_approval", "report_progress"];
/** The tools each of these turns may use; any other, also one added later, is refused. */
const TOOLS: Record<SunTurn["task"], readonly ToolName[]> = {
  render: [...HARMLESS, "set_brief", "set_requested_changes", "render_view", "check_render", "compare_elements", "set_final_render"],
  sides: [...HARMLESS, "set_brief"],
};

/** Whether nothing can be rendered until the user has confirmed the list of what they drew on the views. */
const awaitsChanges = (projectId: string) => listMarks(projectId).length > 0 && !requestedChanges(projectId)?.confirmed;

/**
 * Why a tool call is refused in a turn of the sun control, or undefined when it may run. The turn keeps
 * to what its button said: only the views chosen are rendered, checked and given another version, and
 * the sun and what is written of the scene and the look, which every view shares, stay.
 */
export function sunTurnRefusal(projectId: string, turn: SunTurn, toolName: string, toolInput: Record<string, unknown>): string | undefined {
  const only = turn.task === "render"
    ? `In this turn the user had these views rendered with the sun they set, and no others: ${turn.views.map(({ name, source }) => `"${name}" (${source})`).join(", ")}.`
    : "In this turn the sides of the building and the sun are worked out and saved with set_brief, and nothing else is changed, rendered or checked.";
  const tool = TOOLS[turn.task].find((name) => qualified(name) === toolName);
  if (!tool) return `${only} So this tool is not used now. Finish the task without it; if you think it is needed, say so to the user, who can ask for it in a new message.`;

  const isChosen = (source: unknown) => turn.task === "render" && turn.views.some((view) => view.source === source);
  if (tool === "render_view" && !isChosen(toolInput.source)) return `${only} If another view needs a render too, say so to the user.`;
  if (tool === "render_view" && emptyParts(requireProject(projectId)).includes("scene")) {
    return "The building is not described yet, so each view would get other materials. Write the brief's `scene` with set_brief first, then render.";
  }
  if ((tool === "check_render" || tool === "set_final_render") && typeof toolInput.render === "string") {
    const render = getArtifactByPath(projectId, toolInput.render);
    // A file that is not a render is left to the tool, whose error says so.
    if (render && !isChosen(render.meta.source)) return `${only} ${toolInput.render} is a render of another view, which stays as it is. If it needs work too, say so to the user.`;
  }
  if (tool === "set_requested_changes" && !awaitsChanges(projectId)) {
    return `${only} The list of changes the user drew on the views needs no new confirmation, so it stays as it is. If it should change, say so to the user.`;
  }
  if (tool === "set_brief") {
    const allowed = [...BRIEF_PARTS[turn.task], ...(turn.task === "render" ? emptyParts(requireProject(projectId)) : [])];
    const other = Object.keys(toolInput).filter((part) => toolInput[part] !== undefined && !allowed.includes(part));
    if (other.length) return `${only} So set_brief takes only ${allowed.join(", ")} now, not ${other.join(", ")}: the rest of the brief drives every view. If it should change, say so to the user.`;
  }
  return undefined;
}
