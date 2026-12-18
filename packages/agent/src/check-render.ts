// The check of a render against its source (issue #112), and the choice of a render that depends on it.
import {
  addCost, FailureWithReason, getArtifactByPath, listApprovals, listArtifactsOfKind, listMessages, newId, renderSun, requireProject, storedChanges, sunInView, updateArtifactMeta, viewOfSource, type Artifact, type FindingNote,
} from "@renderism/core";
import { askModel, CHECK_ESTIMATE_USD, MODEL } from "@renderism/ai";
import { imagePath, refuseModelView, setFinalRender } from "@renderism/render";
import { checkCamera, checkPairs, framingChange, storedCameraReport, type Framing } from "@renderism/verification";
import { z } from "zod";
import { checkAnswer, checkQuestion, CHECKER_INSTRUCTIONS, type Allowed } from "./check-request.ts";
import { changeLines } from "./requested-changes.ts";

const { kind, confidence, importance } = checkAnswer.shape.findings.element.shape;
const finding = z.object({
  id: z.string(),
  /** Of the source's frame, as fractions. */
  area: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  kind, sourceShows: z.string(), renderShows: z.string(), confidence, importance,
});
/** One difference between a render and its source. */
export type Finding = z.infer<typeof finding>;
const storedCheck = z.object({ findings: z.array(finding) });

/** The findings of a render's check, or undefined while it has not been checked. */
export const storedFindings = (render: Pick<Artifact, "meta">): Finding[] | undefined => storedCheck.safeParse(render.meta.check).data?.findings;

/** Compare a render with its source, area by area, in one model call (paid). `signal` and `onBilled`: see `askModel`. */
export async function findDifferences(
  { source, render, framing, allowed }: { source: string; render: string; framing: Framing; allowed: Allowed },
  call: { signal: AbortSignal; onBilled: (usd: number | null) => void },
): Promise<Finding[]> {
  const pairs = await checkPairs(source, render, framing);
  const { findings } = await askModel({ system: CHECKER_INSTRUCTIONS, parts: checkQuestion(pairs, framing, allowed), schema: checkAnswer }, call);
  return findings.map(({ pair, source_shows: sourceShows, render_shows: renderShows, ...rest }) => {
    const area = pairs[pair - 1]?.area;
    if (!area) throw new FailureWithReason(`The checker named pair ${pair}, and there are ${pairs.length}.`, "The comparison with your view could not be used. Ask the assistant to try again.");
    return { id: newId().slice(0, 8), area, sourceShows, renderShows, ...rest };
  });
}

/** The render a file given by the assistant is; refused when it is none. */
export function renderOf(projectId: string, relPath: string): Artifact {
  const render = getArtifactByPath(projectId, relPath);
  if (render?.kind === "render") return render;
  throw new FailureWithReason(`${relPath} is not a render of this project. Give the render's file exactly as render_view returned it.`,
    "The assistant named a picture that is not one of the project's renders. Ask it to try again.");
}

/** Everything the user wrote to the assistant, oldest first: messages, and notes on an approval. */
function userWords(projectId: string): string[] {
  const messages = listMessages(projectId).filter((message) => message.role === "user" && message.kind === "text")
    .map((message) => ({ at: message.createdAt, text: String(message.data.text ?? "") }));
  const notes = listApprovals(projectId).filter(({ status }) => status === "approved" || status === "rejected")
    .map(({ resolvedAt, createdAt, note }) => ({ at: resolvedAt ?? createdAt, text: note }));
  return [...messages, ...notes].filter(({ text }) => text.trim()).sort((a, b) => a.at - b.at).map(({ text }) => text);
}

/** Whether a render was made in place of an attempt that was rejected because its camera had moved. */
const isSecondAttempt = (projectId: string, render: Artifact) =>
  render.jobId !== null && listArtifactsOfKind(projectId, "render").some((other) => other.id !== render.id && other.jobId === render.jobId && other.meta.rejected === true);

type CheckOptions = {
  /** Aborted when the turn ends: a check whose request was not sent yet is dropped, one that was sent is finished, charged and stored. */
  signal: AbortSignal;
  turnId?: string;
};
// Checks that are running, by render: two calls for the same one share it, and its charge, also when
// the second comes from a later turn. They outlive Next.js dev reloads.
const shared: typeof globalThis & { __renderismChecks?: Map<string, Promise<Finding[]>> } = globalThis;
const running = (shared.__renderismChecks ??= new Map());

/**
 * Compare a render with its source and store what differs on the render. A render is checked once:
 * asked again, the stored findings come back without a call, so a second try cannot lose one. A render
 * of a view of the 3D model is refused, whether it was checked or not.
 */
export async function checkRender(projectId: string, relPath: string, options: CheckOptions): Promise<Finding[]> {
  refuseModelView(projectId, relPath);
  const render = renderOf(projectId, relPath);
  const stored = storedFindings(render);
  if (stored) return stored;
  const current = running.get(render.id);
  if (current) {
    return current.catch((error: unknown) => {
      // The other call's turn was stopped before its request was sent; this one's was not.
      if (error instanceof Error && error.name === "AbortError" && !options.signal.aborted) return checkRender(projectId, relPath, options);
      throw error;
    });
  }
  const check = makeCheck(projectId, render, options).finally(() => running.delete(render.id));
  running.set(render.id, check);
  return check;
}

async function makeCheck(projectId: string, render: Artifact, { signal, turnId }: CheckOptions): Promise<Finding[]> {
  const view = render.meta.source;
  if (typeof view !== "string") {
    throw new FailureWithReason(`${render.relPath} has no source on record, so there is nothing to compare it with. Render the view again.`,
      "It is not recorded which view this render was made from, so it cannot be compared. Ask the assistant to render the view again.");
  }
  const files = { source: imagePath(projectId, view), render: imagePath(projectId, render.relPath) };
  // A render from before its framing was measured and stored is measured now.
  const camera = storedCameraReport(render.meta.camera) ?? await checkCamera(files.source, files.render);
  if (render.meta.rejected === true || (camera.moved && !isSecondAttempt(projectId, render))) {
    throw new FailureWithReason(
      `The camera moved in ${render.relPath}: compared with the source, ${framingChange(camera)}. It is not checked; render the view again with render_view and check the new render.`,
      "The framing of this render changed, so it is not compared in detail. The view has to be rendered again first.",
    );
  }

  const { briefScene: scene, briefLook: look, sides } = requireProject(projectId);
  // As the render was made, not as they are asked for now: the marks may have changed since.
  const changes = changeLines(storedChanges.parse(render.meta.changes ?? []));
  const made = renderSun(render);
  const sun = made && sides ? sunInView(made, sides, { relPath: view, group: viewOfSource(projectId, view)?.group ?? null }) : undefined;
  const findings = await findDifferences({ ...files, framing: camera, allowed: { scene, look, asked: userWords(projectId), changes, sun } }, {
    signal,
    onBilled: (usd) => addCost(projectId, {
      provider: "anthropic", kind: "check", view, turnId, amountUsd: usd ?? CHECK_ESTIMATE_USD, meta: { model: MODEL, render: render.relPath, ...(usd === null ? { estimated: true } : {}) },
    }),
  });
  updateArtifactMeta(render.id, { check: { findings } });
  return findings;
}

/**
 * The assistant's choice of a render as the version of its view. The render must have been checked,
 * and each important finding needs a note, which the user reads on the render beside the caveats.
 * (A finding that was corrected belongs to the earlier render; the corrected one has its own check.)
 */
export function chooseCheckedRender(projectId: string, relPath: string, caveats: string, notes: readonly FindingNote[]): void {
  refuseModelView(projectId, relPath);
  const findings = storedFindings(renderOf(projectId, relPath));
  if (!findings) {
    throw new FailureWithReason(
      `${relPath} has not been checked against its source, so it cannot be chosen yet. Call check_render with render "${relPath}", correct or note what it finds, then choose the render.`,
      "This render was not compared with your view yet. The assistant has to do that before it can choose it.",
    );
  }
  const unknown = notes.filter((note) => !findings.some(({ id }) => id === note.finding));
  if (unknown.length) {
    throw new FailureWithReason(
      `The check of ${relPath} has no finding ${unknown.map((note) => note.finding).join(", ")}. Its findings: ${findings.map(({ id }) => id).join(", ") || "none"}.`,
      "The assistant's notes did not belong to this render. It has to write them again.",
    );
  }
  const written = notes.map(({ finding, note }) => ({ finding, note: note.trim() })).filter(({ note }) => note);
  const open = findings.filter(({ id, importance }) => importance === "important" && !written.some((note) => note.finding === id));
  if (open.length) {
    throw new FailureWithReason(
      `${relPath} cannot be chosen yet: ${open.length} important finding${open.length > 1 ? "s" : ""} of its check ${open.length > 1 ? "are" : "is"} neither corrected nor noted.\n${open.map(findingLine).join("\n")}\n` +
      "Correct them together with render_view and `fix` (or, when the render has two corrections behind it, render from the source again with every correction in view_notes), then check and choose the new render. When a finding cannot be corrected, or is still there after that, pass a note on each in `notes`.",
      "This render still differs from your view. The assistant has to correct that or note it on the render first.",
    );
  }
  setFinalRender(projectId, relPath, caveats, written);
}

/** A finding as the assistant reads it. */
export function findingLine({ id, area, kind, sourceShows, renderShows, confidence, importance }: Finding): string {
  return `- ${id} (${importance}, ${kind}, confidence ${confidence}), in the part ${JSON.stringify(area)} of the source: the source shows ${sourceShows}; the render shows ${renderShows}`;
}
