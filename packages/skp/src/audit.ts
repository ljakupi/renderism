// The audit of a SketchUp file: what in it is unclear or missing for photographs of the design. It
// informs and stops nothing.
import type { SkpMaterial } from "./contents.ts";
import type { SiteContext } from "./model/format.ts";

/** What the renders of a project are for; null when nothing says so yet. */
export type Work = "exterior" | "interior" | null;
export type ModelAudit = {
  /** Materials whose name does not say what they are made of. */
  unclearNames: string[];
  /** Materials without a texture image. */
  untextured: string[];
  /** Materials that cannot be seen at all: the image model easily misplaces such glass. */
  clearGlass: string[];
  savedScenes: { count: number; names: string[] } | "unknown";
  site: SiteContext | "unknown" | "not needed";
};

/** `scenes` (the saved scenes' names) and `site` are null when they are not known. */
export function auditModel({ materials, scenes, site, work }: { materials: SkpMaterial[]; scenes: string[] | null; site: SiteContext | null; work: Work }): ModelAudit {
  const namesOf = (found: (material: SkpMaterial) => boolean) => materials.filter(found).map(({ name }) => name);
  return {
    unclearNames: namesOf(({ name }) => saysNothing(name)),
    untextured: namesOf(({ texture }) => texture === null),
    clearGlass: namesOf(({ opacity }) => opacity === 0),
    savedScenes: scenes ? { count: scenes.length, names: scenes } : "unknown",
    site: work === "interior" ? "not needed" : (site ?? "unknown"),
  };
}

/** Words that programs, cameras and downloads put in names, and that say nothing about a material. */
const EMPTY_WORDS = new Set([
  "color", "colour", "farbe", "material", "materials", "mat", "texture", "textur", "image", "images", "img", "picture", "pic", "photo", "bild",
  "screenshot", "download", "untitled", "unnamed", "default", "standard", "new", "copy", "dsc", "dscn", "jpg", "jpeg", "png", "bmp", "tif", "tiff",
]);

/** Whether a name says nothing about the material: once numbers, codes and empty words are gone, no word is left. */
export function saysNothing(name: string): boolean {
  // One or two Latin letters are part of a code ("M07", "B20"); in other scripts a single sign can be a word.
  return !(name.match(/\p{L}+/gu) ?? []).some((word) => (word.length > 2 || !/^\p{Script=Latin}+$/u.test(word)) && !EMPTY_WORDS.has(word.toLowerCase()));
}
