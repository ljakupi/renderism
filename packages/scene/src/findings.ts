// What a reader, a check or a job found, in one shape everywhere on the model route. `message` and
// `resolve` are read by the architect: plain words, no internal names, no paths of the machine.
import { FailureWithReason } from "@renderism/core";
import { z } from "zod";

/** Every finding code known so far. Later issues add theirs here. */
export const FINDING_CODES = [
  "singular-transform",
  "buffer-invalid",
  "scene-invalid",
  "scene-too-large",
  "format-mismatch",
  "format-unsupported",
  "reader-unavailable",
  "units-unknown",
  "texture-missing",
  "aspect-from-window",
  "fov-axis-assumed",
  "material-unmatched",
  "hidden-objects-unresolved",
  "section-plane-unapplied",
  "sun-not-read",
  "location-not-used",
] as const;
export type FindingCode = (typeof FINDING_CODES)[number];

export const findingSchema = z.strictObject({
  code: z.enum(FINDING_CODES),
  /** `hold` blocks the affected views at the next gate; a note cannot waive it. */
  severity: z.enum(["hold", "warn", "info"]),
  message: z.string().min(1),
  /** The ids of the views it concerns, or every view. */
  views: z.union([z.array(z.string()), z.literal("all")]),
  /** What the architect can do about it. */
  resolve: z.string(),
});
export type Finding = z.infer<typeof findingSchema>;
export type Severity = Finding["severity"];

const finding = (severity: Severity) =>
  (code: FindingCode, message: string, resolve: string, views: Finding["views"] = "all"): Finding => ({ code, severity, message, views, resolve });

export const hold = finding("hold");
export const warn = finding("warn");
export const info = finding("info");

/**
 * A refusal of a scene or a model file: the code in the technical message (for the assistant and for
 * debugging), and a sentence for the architect as the reason.
 */
export class SceneFailure extends FailureWithReason {
  readonly code: FindingCode;
  constructor(code: FindingCode, detail: string, reason: string, options?: ErrorOptions) {
    super(`${code}: ${detail}`, reason, options);
    this.name = "SceneFailure";
    this.code = code;
  }
}
