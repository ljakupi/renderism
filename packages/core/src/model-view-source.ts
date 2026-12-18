// Where a view comes from (issue #151). A view of an uploaded image has no source: its image is its
// geometry. A view of the 3D model points at a published scene revision of a model file, and at what of
// it is hidden; later results are made with the keys of that source, and `whatIsStale` says which of
// them a change of the keys makes out of date.
import { z } from "zod";
import { geometryKey, type SectionState } from "./content-key.ts";

/** The key of a model view's row in the shot list (`relPath`). It names no file, so the image route cannot resolve it. */
export const modelViewKey = (viewId: string) => `model-view/${viewId}`;

/** As many hidden layers or parts as a scene may hold parts (SCENE_LIMITS.occurrences in @renderism/scene). */
const MAX_HIDDEN = 100_000;
const names = (what: string) =>
  z.array(z.string().min(1).max(1000), { error: `${what} is a list of names.` }).max(MAX_HIDDEN, `At most ${MAX_HIDDEN.toLocaleString("en")} ${what} can be hidden.`);

/** What of the scene is hidden in a view: layer names and the ids of placed parts. */
export const modelVisibility = z.strictObject({
  hiddenLayers: names("hidden layers"),
  hiddenOccurrences: names("hidden parts"),
});
export type ModelVisibility = z.infer<typeof modelVisibility>;

const aspect = z.tuple([z.number().positive(), z.number().positive()]);

export const modelViewSource = z.strictObject({
  kind: z.literal("model"),
  inputId: z.string(),
  sceneRevision: z.string(),
  /** The saved view of the model file it was made from; null for a view placed by hand. */
  savedViewId: z.string().nullable(),
  /** Null until the camera is set (M7, which widens this to the scene's camera). */
  camera: z.null(),
  aspect: aspect.nullable(),
  visibility: modelVisibility,
});
export type ModelViewSource = z.infer<typeof modelViewSource>;

/** A stored source: null for an image view. A value that is not a source is a damaged record and is refused. */
export function parseViewSource(json: string | null): ModelViewSource | null {
  if (json === null) return null;
  const parsed = modelViewSource.safeParse(JSON.parse(json));
  if (!parsed.success) throw new Error(`A view's stored source is damaged: ${parsed.error.issues[0]?.message ?? "not a source"}.`);
  return parsed.data;
}

/** Section planes are not set on a view yet; every view sees the whole model. */
const NO_SECTIONS: SectionState = { planes: [] };

/** The keys a model view's source gives: its geometry, and its camera once it has one. */
export function sourceKeys(source: ModelViewSource): { geometryKey: string; cameraKey: string | null } {
  // The camera is always null until M7 sets it, so there is no camera key yet.
  return { geometryKey: geometryKey(source.sceneRevision, source.visibility, NO_SECTIONS), cameraKey: null };
}

/**
 * What a later result was made with: the view's geometry and camera, the look (material overlays,
 * lighting, entourage) and the evidence image its camera was confirmed against. Null: none yet.
 */
export type ViewKeys = { geometryKey: string; cameraKey: string | null; lookKey: string | null; evidenceKey: string | null };

/** The kinds of later results a change can make out of date. */
export type Staleness = { confirmation: boolean; drafts: boolean; approvals: boolean; crossView: boolean };

/**
 * Which kinds of results made with `before` are out of date once the view is at `after`:
 * - geometry (scene revision, visibility, sections): everything;
 * - camera only: the confirmation, drafts and approvals, not the checks across views;
 * - look only: drafts, approvals and the checks across views, not the confirmation of the camera;
 * - evidence image only: the confirmation only.
 * Changes together make stale what either one does.
 */
export function whatIsStale(before: ViewKeys, after: ViewKeys): Staleness {
  const geometry = before.geometryKey !== after.geometryKey;
  const camera = geometry || before.cameraKey !== after.cameraKey;
  const look = before.lookKey !== after.lookKey;
  const evidence = before.evidenceKey !== after.evidenceKey;
  return {
    confirmation: camera || evidence,
    drafts: camera || look,
    approvals: camera || look,
    crossView: geometry || look,
  };
}
