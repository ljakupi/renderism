/** Workflow stages, in order (plan section 3). Kept free of Node imports so the browser can use it. */
export const STAGES = ["upload", "model", "materials", "views", "renders", "videos", "tour"] as const;
export type Stage = (typeof STAGES)[number];

/**
 * How a project starts. "existing": the user already has a design (views, screenshots, model files)
 * and wants renders of it; every new project starts so. "scratch": nothing designed yet, the tool
 * builds the 3D model; parked, so only projects that chose it earlier are in this mode.
 */
export const START_MODES = ["scratch", "existing"] as const;
export type StartMode = (typeof START_MODES)[number];
