// Which way a view is rendered, decided here and nowhere else. Free of the database and of Node, so the
// browser decides it the same way (`@renderism/core/view-route`).
import type { ModelViewSource } from "./model-view-source.ts";

/** Redrawn from its picture by the image model, or rendered from the 3D model. */
export type ViewRoute = "image" | "model";

/** A view with a source in the 3D model is a model view; every other one is a view of an uploaded image. */
export const routeOf = (view: { source: ModelViewSource | null }): ViewRoute => (view.source === null ? "image" : "model");
