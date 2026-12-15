/** Which of a view's renders stands for it. Kept free of Node imports so the browser can use it. */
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
