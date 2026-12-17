// The keys every later step of the model route is cached and made stale by. A change of camera or
// geometry changes the camera key; a change of look changes the look and recipe keys, not the camera key.
import { contentKey } from "./revision.ts";
import type { SectionPlane } from "./schema.ts";
import type { FrameSize } from "./sizes.ts";

/** What of a scene is hidden in a view: layer names and occurrence ids. */
export type Visibility = { hiddenLayers: string[]; hiddenOccurrences: string[] };
export type SectionState = { planes: SectionPlane[] };
/** Anything with a JSON form, such as a view's camera as scene.json has it. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue | undefined };
export type RendererSettings = { variant: string; mitsubaVersion: string; spp: number; seed: number; denoiser: string | null };

export const geometryKey = (sceneRevision: string, visibility: Visibility, sectionState: SectionState): string =>
  contentKey({ sceneRevision, visibility, sectionState });

export const cameraKey = (geometryKey: string, camera: JsonValue, aspect: [number, number]): string =>
  contentKey({ geometryKey, camera, aspect });

/** Each revision is null while there is none of its kind. */
export const lookKey = (materialOverlayRevision: string | null, lightingRevision: string | null, entourageRevision: string | null): string =>
  contentKey({ materialOverlayRevision, lightingRevision, entourageRevision });

export const recipeKey = (cameraKey: string, lookKey: string, renderer: RendererSettings, size: FrameSize): string =>
  contentKey({ cameraKey, lookKey, renderer, size });
