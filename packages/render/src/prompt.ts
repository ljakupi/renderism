import type { RequestedChange } from "@renderism/core";
import { changesText, guideText } from "./requested-changes.ts";
import { sunText } from "./sun.ts";

/** What the render prompt is assembled from. All text is written by the agent except RULES. */
export type RenderRequest = {
  /** The building and its materials, element by element. Shared by every render of the project. */
  scene: string;
  /** The photographic look. Shared by every render of the project. */
  look: string;
  /** What this particular view shows and where, plus anything specific to it. */
  viewNotes: string;
  /** Number of style reference images (other buildings) that follow. */
  styleReferences: number;
  /** Names of the reference crops (materials and objects cut from approved renders of this building) that follow. */
  samples: string[];
  /** What the user asked to add, remove or change in this view, from the list they confirmed. A guide that shows where follows the source. */
  changes?: readonly RequestedChange[];
  /** The project's sun as this view states it (`sunInView`); none while the light is only what the look says. */
  sun?: string;
  /** Whether a reference crop comes from a picture that is no render, such as an upload, whose light is not this sun's. */
  samplesInOtherLight?: boolean;
  /** Set when this render corrects an earlier attempt, which is then passed as an image. */
  fixProblems?: string;
  /** Set when the camera moved in the attempt before this one: what became of the picture (`framingChange`). */
  cameraMoved?: string;
};

/** The fixed part of every render prompt: what may change and what may not. */
export const RULES = `Turn IMAGE 1 into a photorealistic architectural photograph of the same building from the same camera. IMAGE 1 is a view exported from a 3D modelling program (flat shading, outline strokes, placeholder textures, often a blank background).

IMAGE 1 is the only source of geometry:
- Keep the camera position, perspective, framing and crop exactly.
- Keep every built element where it is, with the same shape, size and proportions: walls, roof lines, parapets, every window and door opening and its divisions, balustrades, canopies, chimneys, boundary walls, paving edges and ground surfaces. This includes neighbouring buildings: same outline, same number of volumes, same openings or none.
- A surface keeps its kind: lawn stays lawn, paving stays paving, asphalt stays asphalt, a solid wall stays solid, glazing stays glazing.
- A plain surface stays plain. Do not invent joints, panel lines, cladding seams, steps, recesses, openings, signs or fixtures that IMAGE 1 does not show and the text below does not ask for.
- Do not add, remove, move, extend or redesign anything. Do not change how many windows there are or where they sit.
- Where IMAGE 1 has a blank background, add a plausible sky and distant surroundings that do not draw attention.

Trees, shrubs, cars, people and furniture in IMAGE 1 are the modelling program's stand-ins. Each one stays in its place, at its size and facing the same way, and none is added or removed, but each becomes the real thing described in the text below: a real tree of the named species instead of a low-polygon or cut-out tree, a real car of the named type and colour instead of a blocky model. No stand-in may survive into the photograph as it is drawn.

Replace only what is not real: flat shading, outline strokes and placeholder textures become real materials, real light with soft shadows, and natural reflections. No people unless the text below asks for them, no text, no watermark, no border.`;

/**
 * The text blocks of a render request, in the order the images are interleaved:
 * [main, source image, guide block?, guide, style block?, style images…, crops block?, reference crops…, fix block?, previous attempt].
 */
export function buildRenderText(r: RenderRequest) {
  const changes = r.changes?.length ? r.changes : undefined;
  const main = [
    RULES,
    r.scene && `THE BUILDING AND ITS MATERIALS\n${r.scene}`,
    r.viewNotes && `THIS VIEW\n${r.viewNotes}`,
    changes && changesText(changes),
    r.look && `THE LOOK\n${r.look}`,
    r.sun && sunText(r.sun),
    r.cameraMoved && `THE FRAMING\nThis request was answered once already with a moved camera: compared with IMAGE 1, ${r.cameraMoved}. That is an error. Use the camera of IMAGE 1 exactly, without zooming, cropping or reframing: whatever touches an edge of the frame in IMAGE 1 touches the same edge at the same point in the output.`,
    "IMAGE 1 follows.",
  ].filter(Boolean).join("\n\n");

  const guide = changes && guideText(changes);

  const style = r.styleReferences
    ? `The next ${r.styleReferences === 1 ? "image is a STYLE REFERENCE showing a DIFFERENT building" : `${r.styleReferences} images are STYLE REFERENCES showing DIFFERENT buildings`}. Take only the photographic look from ${r.styleReferences === 1 ? "it" : "them"}: ${r.sun ? "" : "quality and direction of light, sky, "}colour grading, mood, and how real and detailed the materials feel.${r.sun ? " Not the light: the direction of the light, its softness and the sky are those of THE SUN." : ""} Never copy architecture, windows, objects, people, framing or aspect ratio from a style reference. The output keeps the framing and aspect ratio of IMAGE 1.`
    : undefined;

  const samples = r.samples.length
    ? `The next ${r.samples.length} image${r.samples.length === 1 ? " is a REFERENCE CROP" : "s are REFERENCE CROPS"} cut from approved photographs of this same building and site, taken from other cameras${r.samplesInOtherLight ? " or under another sun" : ""}, in this order: ${r.samples.map((s, i) => `(${i + 1}) ${s}`).join("; ")}. Each shows a material or an object that IMAGE 1 also shows. It is the same physical thing, so in the output it must look the same: the same material, colour, surface pattern and joints (or the same absence of joints), the same tree species and crown, the same car${r.samplesInOtherLight ? "" : ", the same light"}.${r.samplesInOtherLight ? " The light in a crop, with its shadows, highlights and colour cast, is that of another sun: leave it out, and light the thing as THE SUN says." : ""} A crop only says what a thing looks like. Its position, size, outline and viewing angle come from IMAGE 1 alone: never copy the camera or framing of a crop, and never add an element because a crop shows it.`
    : undefined;

  const fix = r.fixProblems
    ? `The last image is a PREVIOUS ATTEMPT at this render. Keep its look and everything that is right in it, but correct these errors:\n${r.fixProblems}\nIn the corrected render the geometry matches IMAGE 1${changes ? " but for THE REQUESTED CHANGES, which are all in it at their places" : ""}${r.samples.length ? ", and every element shown in a reference crop looks as it does in that crop" : ""}.`
    : undefined;

  return { main, guide, style, samples, fix };
}

/** The images of a request, named for the record: project paths, and where each reference crop is cut. */
export type RequestImages = {
  source: string;
  styleReferences: string[];
  crops: { from: string; box: readonly number[] }[];
  fixOf?: string;
};

/**
 * The request as the image model receives it, for the record (run logs, the benchmark): the text blocks
 * of `buildRenderText` in order, with a line in brackets where each image goes.
 */
export function recordRequest(text: ReturnType<typeof buildRenderText>, images: RequestImages): string {
  return [
    text.main, `[IMAGE 1: the source view ${images.source}]`,
    text.guide, text.guide && "[the guide: IMAGE 1 with the requested changes marked on it]",
    text.style, ...(text.style ? images.styleReferences.map((ref) => `[style reference ${ref}]`) : []),
    text.samples, ...(text.samples ? images.crops.map((c, i) => `[reference crop ${i + 1}: box ${c.box.join(", ")} of ${c.from}]`) : []),
    text.fix, text.fix && images.fixOf ? `[the previous attempt ${images.fixOf}]` : undefined,
  ].filter(Boolean).join("\n\n");
}
