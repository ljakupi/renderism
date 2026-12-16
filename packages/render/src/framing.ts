// How a render's framing differs from its source (issue #22), and how that is said. Kept free of
// Node imports, so the page can use it too; the check itself is in camera.ts.

/**
 * How a render's framing sits against its source. A point of the source at (x, y) from the centre of
 * the frame is at (scale * x + shiftX, scale * y + shiftY) in the render, every length as a fraction
 * of the frame's width, right and down positive: at `scale` 1.15 everything is 15 % larger.
 */
export type Framing = { scale: number; shiftX: number; shiftY: number };
/** The check's answer: the framing, and whether it is so far from the source's that the camera moved. */
export type CameraReport = Framing & { moved: boolean };

/** A change smaller than this is not named: accepted renders differ from their source by as much. */
const WORTH_NAMING = 0.03;
const percent = (fraction: number) => `${Math.round(Math.abs(fraction) * 100)} %`;

/**
 * What became of the picture, to follow "Compared with the original, ": "everything is about 17 %
 * larger", "everything sits about 10 % of the frame's width further left", or both.
 */
export function framingChange({ scale, shiftX, shiftY }: Framing): string {
  const shifts = [
    { by: shiftX, way: shiftX > 0 ? "right" : "left" },
    { by: shiftY, way: shiftY > 0 ? "down" : "up" },
  ].filter(({ by }) => Math.abs(by) >= WORTH_NAMING).map(({ by, way }, i) => `${percent(by)}${i === 0 ? " of the frame's width" : ""} further ${way}`);
  const parts = [
    Math.abs(scale - 1) >= WORTH_NAMING && `is about ${percent(scale - 1)} ${scale > 1 ? "larger" : "smaller"}`,
    shifts.length > 0 && `sits about ${shifts.join(" and ")}`,
  ].filter(Boolean);
  return parts.length ? `everything ${parts.join(" and ")}` : "everything is almost where it was";
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The check's answer as stored on a render (`meta.camera`), or null for a render made before the check existed. */
export function storedCameraReport(camera: unknown): CameraReport | null {
  if (typeof camera !== "object" || camera === null) return null;
  const { moved, scale, shiftX, shiftY } = camera as Record<string, unknown>;
  return typeof moved === "boolean" && finite(scale) && finite(shiftX) && finite(shiftY) ? { moved, scale, shiftX, shiftY } : null;
}
