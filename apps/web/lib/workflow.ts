import type { Artifact, InputFile, Project } from "@renderify/core";

export type Step = { key: string; label: string };

const FULL: Step[] = [
  { key: "upload", label: "Upload" }, { key: "model", label: "Model" }, { key: "materials", label: "Materials" }, { key: "views", label: "Views" },
  { key: "renders", label: "Renders" }, { key: "videos", label: "Videos" }, { key: "tour", label: "Tour" },
];
// An existing design is rendered from its own views: no modelling and no camera placement.
const FROM_VIEWS: Step[] = [
  { key: "upload", label: "Upload" }, { key: "look", label: "Look" }, { key: "renders", label: "Renders" }, { key: "videos", label: "Videos" }, { key: "tour", label: "Tour" },
];

/** The steps this project goes through and where it stands, worked out from what exists. */
export function workflow(state: { project: Project; inputs: InputFile[]; artifacts: Artifact[] }): { steps: Step[]; current: number } {
  const { project, inputs, artifacts } = state;
  const hasRenders = artifacts.some((a) => a.kind === "render");
  const hasScene = artifacts.some((a) => a.kind === "preview");
  const at = (steps: Step[], key: string) => ({ steps, current: steps.findIndex((s) => s.key === key) });
  if (project.startMode === "existing" && !hasScene) {
    if (hasRenders) return at(FROM_VIEWS, "renders");
    const hasBrief = Boolean(project.briefScene || project.briefLook);
    return at(FROM_VIEWS, hasBrief ? "renders" : inputs.some((i) => i.kind === "snapshot") ? "look" : "upload");
  }
  return at(FULL, hasRenders ? "renders" : hasScene ? "model" : "upload");
}
