// The turns the sun control starts (issue #115): rendering the chosen views with the sun as it is set, and
// working out the sides of the building so that it can be set.
import { getArtifactByPath } from "@renderism/core";
import { asText } from "./block-text.ts";
import type { OnlyView } from "./hooks.ts";
import { qualified } from "./tools.ts";

/** A turn started at the sun control: these views rendered with the sun as it is now, or only the sides worked out, so that it can be set. */
export type SunTurn = { task: "render"; views: OnlyView[] } | { task: "sides" };

/** What the app adds to the message of such a turn. */
export function sunTurnBlock(turn: SunTurn): string {
  if (turn.task === "sides") {
    return `<sun_control>
The user wants to set the sun, and the sides of the building are not saved yet. Look at the views, work out the sides and the cameras and save them with set_brief (\`sides\`), together with the \`sun\` that the look in the brief describes. Keep the rest of the brief. Nothing is rendered or checked in this turn. Then tell the user in a sentence or two which sides you found, and that they can set the sun in Render.
</sun_control>`;
  }
  return `<sun_control>
views to render: ${turn.views.map(({ name, source }) => `${asText(name)} (${source})`).join(", ")}
Render each of these views again with the sun as <project_state> gives it, and no other view. The user has seen the estimate and started this, so do not ask for approval first. The app states the sun in every request; do not describe the light in view_notes.
Render each view from its source, not with \`fix\` on a render made with another sun. So that the materials stay as they are, pass crops of the accepted renders in \`samples\`, of this view's own render too. Check and choose each new render as always. Keep the scene and the look of the brief as they are; only a camera that is not saved yet is added with set_brief first.
</sun_control>`;
}

/** The parts of the brief each of these turns may save. */
const BRIEF_PARTS: Record<SunTurn["task"], readonly string[]> = { render: ["sides", "views"], sides: ["sides", "views", "sun"] };

/**
 * Why a tool call is refused in a turn of the sun control, or undefined when it may run. The turn keeps
 * to what its button said: only the views chosen are rendered and checked, and the sun and the look of
 * the brief, which every view shares, stay.
 */
export function sunTurnRefusal(projectId: string, turn: SunTurn, toolName: string, toolInput: Record<string, unknown>): string | undefined {
  const views = turn.task === "render" ? turn.views : [];
  const isChosen = (source: unknown) => views.some((view) => view.source === source);
  const only = turn.task === "render"
    ? `In this turn the user had these views rendered with the sun they set, and no others: ${views.map(({ name, source }) => `"${name}" (${source})`).join(", ")}.`
    : "In this turn the sides of the building are worked out, and nothing is rendered or checked.";
  if (toolName === qualified("render_view") && !isChosen(toolInput.source)) return `${only} If another view needs a render too, say so to the user.`;
  if (toolName === qualified("check_render") && typeof toolInput.render === "string") {
    const render = getArtifactByPath(projectId, toolInput.render);
    // A file that is not a render is left to the tool, whose error says so.
    if (render && !isChosen(render.meta.source)) return `${only} If another render needs a check too, say so to the user.`;
  }
  if (toolName === qualified("set_brief")) {
    const allowed = BRIEF_PARTS[turn.task];
    const other = Object.keys(toolInput).filter((part) => toolInput[part] !== undefined && !allowed.includes(part));
    if (other.length) return `${only} So set_brief takes only ${allowed.join(", ")} now, not ${other.join(", ")}: the rest of the brief drives every view. If it should change, ask the user first.`;
  }
  return undefined;
}
