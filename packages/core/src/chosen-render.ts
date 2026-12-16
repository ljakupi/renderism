/** Which of a view's renders stands for it, and what the assistant noted on it. Kept free of Node imports so the browser can use it. */
import type { Artifact } from "./types.ts";

type Render = Pick<Artifact, "meta">;

/**
 * Whether a render is an attempt that was rejected because its camera had moved (issue #22). It is
 * kept and can be looked at, but it is not a render of its view, unless the user chose it all the same.
 */
export const isRejected = ({ meta }: Render): boolean => meta.rejected === true && !meta.final;

/** The chosen one of a view's renders, given newest first: the one marked final, else the newest that was not rejected. */
export const chosenRender = <T extends Render>(newestFirst: readonly T[]): T | undefined =>
  newestFirst.find((render) => render.meta.final) ?? newestFirst.find((render) => !isRejected(render));

/** The assistant's word to the user on one finding of a render's check (issue #112): what still differs. Stored in `meta.notes`. */
export type FindingNote = { finding: string; note: string };

const textOf = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const noteText = (entry: unknown) => (typeof entry === "object" && entry !== null && "note" in entry ? textOf(entry.note) : "");

/** Everything the assistant wrote for the user on a render, each an item of its own: its caveats, then its notes on findings. */
export function renderNotes({ meta }: Render): string[] {
  const notes: unknown[] = Array.isArray(meta.notes) ? meta.notes : [];
  return [textOf(meta.caveats), ...notes.map(noteText)].filter(Boolean);
}
