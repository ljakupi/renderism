// How what was read from a SketchUp file is put in words.
import type { ModelFile } from "@renderism/blender";

export type Material = Extract<ModelFile["surfaces"], { status: "read" }>["materials"][number];

/** "26.2.0" as SketchUp names its versions: "2026 (26.2.0)". */
export const versionName = (version: string) => `20${version.split(".")[0]} (${version})`;

/** A length under a metre is given in centimetres, as on a material sample. */
const length = (metres: number) =>
  metres >= 1 ? { figure: metres.toFixed(2), unit: "m" } : { figure: String(Number((metres * 100).toFixed(metres < 0.1 ? 1 : 0))), unit: "cm" };

function size(widthM: number, heightM: number): string {
  const [width, height] = [length(widthM), length(heightM)];
  return `${width.figure}${width.unit === height.unit ? "" : ` ${width.unit}`} × ${height.figure} ${height.unit}`;
}

/** What a material is made of in the file: its texture with the size of one repeat, or only a colour; and how much can be seen through it. */
export function materialLine({ texture, opacity }: Pick<Material, "texture" | "opacity">): string {
  const look = texture ? `Texture, ${size(texture.widthM, texture.heightM)}` : "Colour only";
  return opacity < 1 ? `${look}, ${Math.round((1 - opacity) * 100)}% see-through` : look;
}

/**
 * The reasons why parts of a file could not be read, each once. When no reader could read the file itself,
 * one reason says it; the readers have different words for it.
 */
export const failures = ({ surfaces, geometry, unreadable }: ModelFile): string[] =>
  [...new Set((unreadable ? [surfaces] : [surfaces, geometry]).flatMap((part) => (part.status === "failed" ? [part.reason] : [])))];
