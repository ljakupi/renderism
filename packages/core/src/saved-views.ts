// The saved views of a published scene revision, as its scene.json lists them. Only what a view of the
// model is made from is read here (id, name, what is hidden); the scene itself was checked whole by
// readScene (@renderism/scene) before it was published. A revision's folder never changes under its
// name, so what was read once is kept.
import { readFileSync } from "node:fs";
import { z } from "zod";
import { resolveInProject } from "./paths.ts";
import { ShotListError } from "./views.ts";

const savedView = z.object({
  id: z.string(),
  name: z.string(),
  hiddenLayers: z.array(z.string()),
  hiddenOccurrences: z.array(z.string()),
});
export type SavedView = z.infer<typeof savedView>;

const sceneViews = z.object({ views: z.array(savedView) });

/** Read revisions kept, by their scene.json; the oldest is let go past this many. */
const KEPT = 32;
const read = new Map<string, SavedView[]>();

/**
 * The refusal of a scene that cannot be read any more, with the technical error as its cause. The file
 * has to be saved anew: the same bytes give the same revision, which is not read a second time.
 */
const unusable = (cause: unknown) => new ShotListError(
  "The 3D model that was read from this file is damaged and cannot be used. Save the file again in SketchUp or Archicad, then add the new copy.", { cause },
);

/** The saved views of the scene at `relPath` (`scenes/<revision>/scene.json`), in their order. Throws a ShotListError when it cannot be read. */
export function savedViewsOf(projectId: string, relPath: string): SavedView[] {
  const file = resolveInProject(projectId, relPath);
  const known = read.get(file);
  if (known) return known;
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw unusable(error);
  }
  const parsed = sceneViews.safeParse(json);
  if (!parsed.success) throw unusable(parsed.error);
  read.set(file, parsed.data.views);
  if (read.size > KEPT) read.delete(read.keys().next().value ?? file);
  return parsed.data.views;
}
