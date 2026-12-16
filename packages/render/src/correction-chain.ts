// How many corrections a render has behind it (issue #28). A correction sends the attempt before it to the
// image model, which repeats that picture's artefacts and adds its own, so after several the render looks
// over-processed. Guidance for the model is to stop after two; then the view is rendered from its source again.
import { FailureWithReason, type Artifact } from "@renderism/core";
import { z } from "zod";
import { renderShownIn } from "./render-file.ts";

/** The longest chain of corrections a render may have. */
export const MAX_CORRECTIONS = 2;

/** What a render is made from, as far as its chain goes: its source, and the attempt it corrects. */
type MadeFrom = { source: string; fix?: { render: string } };

const recordedLength = z.number().int().nonnegative();
const recordedOrigin = z.object({ source: z.string().catch(""), fixOf: z.string().optional().catch(undefined) });

/**
 * How many corrections the picture in a file has behind it; 0 for a file that is no render. A render from
 * before the length was recorded is counted by what it was made from. `counted` holds the renders met on
 * the way, so that a damaged record that leads back on itself comes to an end.
 */
function correctionsIn(projectId: string, file: string, counted = new Map<string, number>()): number {
  const render = file ? renderShownIn(projectId, file) : undefined;
  if (!render) return 0;
  const known = counted.get(render.id) ?? recordedLength.safeParse(render.meta.corrections).data;
  if (known !== undefined) return known;
  counted.set(render.id, 0);
  const length = lengthOf(projectId, madeFrom(render), counted);
  counted.set(render.id, length);
  return length;
}

function madeFrom({ meta }: Artifact): MadeFrom {
  const { source, fixOf } = recordedOrigin.parse(meta);
  return { source, ...(fixOf ? { fix: { render: fixOf } } : {}) };
}

/** The length of a chain: one more than the attempt that is corrected. A source that is itself a render brings its corrections along. */
function lengthOf(projectId: string, { source, fix }: MadeFrom, counted?: Map<string, number>): number {
  const ofSource = correctionsIn(projectId, source, counted);
  return fix ? Math.max(ofSource, correctionsIn(projectId, fix.render, counted)) + 1 : ofSource;
}

/**
 * The length of the chain a new render will have, for its record: 0 for a first attempt, 1 for a correction
 * of it, and so on. A correction that would make the chain longer than `MAX_CORRECTIONS` is refused.
 */
export function chainLength(projectId: string, request: MadeFrom): number {
  const length = lengthOf(projectId, request);
  if (!request.fix || length <= MAX_CORRECTIONS) return length;
  const corrected = [request.fix.render, request.source].find((file) => correctionsIn(projectId, file) >= MAX_CORRECTIONS);
  throw new FailureWithReason(
    `${corrected} already has ${MAX_CORRECTIONS} corrections behind it, one made on the other, so it cannot be corrected once more: each correction adds to the artefacts of the one before, and the picture starts to look over-processed. ` +
      "Render the view again without `fix`, with the view itself as `source` (the uploaded view or the scene preview, not a render of it). " +
      "Put every correction so far into view_notes, as what the frame should show, and pass crops of what was right in the best attempt in `samples`.",
    "This picture was already corrected twice, and correcting it further would make it look over-processed. The assistant has to render the view from your original again, with all corrections in one go.",
  );
}
