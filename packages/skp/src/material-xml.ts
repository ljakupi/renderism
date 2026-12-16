// A material as the file describes it in its `material.xml`. Only the few values needed are read, so
// the elements are walked in order instead of bringing in an XML library.
import { z } from "zod";

export type Color = { r: number; g: number; b: number };
/** The physically based values the file switches on; one it leaves off is not there. */
export type PbrValues = { metalness?: number; roughness?: number; normalScale?: number; occlusionStrength?: number };
export type MaterialDescription = {
  /** As the file has it: a material of SketchUp's own library is "[Oak]", a tag's colour "Layer_roof". */
  name: string;
  color: Color;
  /** 0 to 1; 1 is opaque. */
  opacity: number;
  /** `path` is an entry of the archive: "./<file>" beside the material.xml, otherwise from the root. */
  texture: { path: string; widthM: number; heightM: number } | null;
  pbr: PbrValues | null;
};

const METRES_PER_INCH = 0.0254;

const on = z.string().default("0").transform((value) => value === "1");
/** A number written as text. Empty text is refused: on its own, Number("") is 0. */
const number = z.string().trim().min(1).pipe(z.coerce.number());
const channel = number.pipe(z.number().int().min(0).max(255));
const repeatInches = number.pipe(z.number().positive());

const materialAttributes = z.object({
  name: z.string(),
  colorRed: channel, colorGreen: channel, colorBlue: channel,
  /** How much light goes through; counts only when `useTrans` is on. */
  trans: number.pipe(z.number().min(0).max(1)).default(0),
  useTrans: on,
  hasTexture: on,
});
const textureAttributes = z.object({ xScale: repeatInches, yScale: repeatInches });
const imageAttributes = z.object({ path: z.string().min(1) });

/** Each physically based value, the element that switches it on and the element that holds it. */
const PBR_ELEMENTS = [
  ["metalness", "enable_metalness", "metallicFactor"],
  ["roughness", "enable_roughness", "roughnessFactor"],
  ["normalScale", "enable_normal", "normalScale"],
  ["occlusionStrength", "enable_occlusion", "occlusionStrength"],
] as const satisfies readonly (readonly [keyof PbrValues, string, string])[];

/** Read a material.xml. Throws when it is not one, or a value is missing or out of its range. */
export function parseMaterial(xml: string): MaterialDescription {
  const elements = firstElements(xml);
  const material = materialAttributes.parse(elements.get("material")?.attributes);

  let texture: MaterialDescription["texture"] = null;
  if (material.hasTexture) {
    const { xScale, yScale } = textureAttributes.parse(elements.get("texture")?.attributes);
    const { path } = imageAttributes.parse(elements.get("image")?.attributes);
    texture = { path, widthM: xScale * METRES_PER_INCH, heightM: yScale * METRES_PER_INCH };
  }

  const pbr: PbrValues = {};
  for (const [value, enable, holder] of PBR_ELEMENTS) {
    if (elements.get(enable)?.text.trim() === "1") pbr[value] = number.parse(elements.get(holder)?.text);
  }

  return {
    name: material.name,
    color: { r: material.colorRed, g: material.colorGreen, b: material.colorBlue },
    opacity: material.useTrans ? 1 - material.trans : 1,
    texture,
    pbr: Object.keys(pbr).length > 0 ? pbr : null,
  };
}

type Element = { attributes: Record<string, string>; text: string };

const START_TAG = /<(?:[\w.-]+:)?([\w.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/y;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
/** Parts whose text is not markup. Renderers keep whole XML documents of their own in CDATA. */
const SKIPPED = [["<![CDATA[", "]]>"], ["<!--", "-->"]] as const;

/** The first element of each name, without its namespace prefix: its attributes and the text up to the next tag. */
function firstElements(xml: string): Map<string, Element> {
  const found = new Map<string, Element>();
  let at = xml.indexOf("<");
  while (at >= 0) {
    const skipped = SKIPPED.find(([open]) => xml.startsWith(open, at));
    if (skipped) {
      const end = xml.indexOf(skipped[1], at);
      at = end < 0 ? -1 : xml.indexOf("<", end);
      continue;
    }
    START_TAG.lastIndex = at;
    const tag = START_TAG.exec(xml);
    const end = tag ? START_TAG.lastIndex : at + 1;
    const next = xml.indexOf("<", end);
    const [, name, attributes = ""] = tag ?? [];
    if (name && !found.has(name)) {
      found.set(name, {
        attributes: Object.fromEntries(Array.from(attributes.matchAll(ATTRIBUTE), ([, key = "", double, single]) => [key, unescapeXml(double ?? single ?? "")])),
        text: unescapeXml(xml.slice(end, next < 0 ? undefined : next)),
      });
    }
    at = next;
  }
  return found;
}

const NAMED_CHARACTERS: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function unescapeXml(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (escaped, decimal?: string, hex?: string, name?: string) => {
    if (name) return NAMED_CHARACTERS[name] ?? escaped;
    const code = decimal ? Number.parseInt(decimal, 10) : Number.parseInt(hex ?? "", 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : escaped;
  });
}
