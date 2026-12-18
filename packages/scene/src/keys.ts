// The keys every later step of the model route is cached and made stale by. A change of camera or
// geometry changes the camera key; a change of look changes the look and recipe keys, not the camera key.
import { contentKey } from "@renderism/core";
import type { FrameSize } from "./sizes.ts";

// Defined where the views are stored, and used from here by the rest of the model route.
export { cameraKey, geometryKey, type JsonValue, type SectionState, type Visibility } from "@renderism/core";

export type RendererSettings = { variant: string; mitsubaVersion: string; spp: number; seed: number; denoiser: string | null };

/** Each revision is null while there is none of its kind. */
export const lookKey = (materialOverlayRevision: string | null, lightingRevision: string | null, entourageRevision: string | null): string =>
  contentKey({ materialOverlayRevision, lightingRevision, entourageRevision });

export const recipeKey = (cameraKey: string, lookKey: string, renderer: RendererSettings, size: FrameSize): string =>
  contentKey({ cameraKey, lookKey, renderer, size });
