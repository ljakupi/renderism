// Spike 2: 360 panoramas. Compare (a) finishing the equirect image directly with
// (b) finishing six cube faces. Needs the swatches from spike 1b.
import { GoogleGenAI } from "@google/genai";
import { b64, need, save, timed, FIDELITY_RULES, SCENE_BIBLE } from "./lib.ts";

need("GEMINI_API_KEY");
const ai = new GoogleGenAI({ httpOptions: { apiVersion: "v1beta" } });
const MODEL = "gemini-nano-banana-3";

const SWATCHES = ["swatch_floor", "swatch_sofa", "swatch_rug", "swatch_table", "swatch_outside"];
const SWATCH_NOTE =
  "The following small images are MATERIAL SWATCHES from an approved render of this room, in this order: " +
  "oak floor, sofa fabric, rug, walnut table top, view outside the windows. Reproduce these exact materials. " +
  "They are not part of the composition.";

// Full-frame references from another camera make the model copy that camera (spike 1),
// so consistency comes from the Scene Bible plus material swatches (written by spike 1b).
async function finish(baseName: string, outName: string, aspect: string | undefined, extra: string) {
  const interaction = await timed(`finish ${baseName}`, () =>
    ai.interactions.create({
      model: MODEL,
      input: [
        { type: "text", text: `${FIDELITY_RULES}\n${extra}\n\nScene:\n${SCENE_BIBLE}\n\nIMAGE 1 is the BASE RENDER: the only source of geometry and camera.` },
        { type: "image", mime_type: "image/png", data: b64(baseName) },
        { type: "text", text: SWATCH_NOTE },
        ...SWATCHES.map((r) => ({ type: "image" as const, mime_type: "image/png", data: b64(`${r}.png`) })),
      ],
      response_format: { type: "image", mime_type: "image/png", ...(aspect ? { aspect_ratio: aspect } : {}), image_size: "2K" },
    } as any),
  );
  save(outName, (interaction as any).output_image.data);
}

const jobs: Promise<void>[] = [];

// (a) equirectangular. "2:1" is not an accepted aspect_ratio, so leave it out and see
// whether the output follows the 2:1 input.
jobs.push(
  finish(
    "pano_equirect.png",
    "final_pano_equirect.png",
    undefined,
    "The image is a 360-degree equirectangular panorama with a 2:1 aspect ratio. Keep the 2:1 aspect ratio and the equirectangular projection exactly; the left and right edges must match seamlessly.",
  ).catch((e) => console.log("equirect failed:", String(e?.message ?? e).slice(0, 300))),
);

// (b) six cube faces, each finished on its own
for (const face of ["front", "right", "back", "left", "up", "down"]) {
  jobs.push(
    finish(
      `cube_${face}.png`,
      `final_cube_${face}.png`,
      "1:1",
      "This is one 90-degree face of a cube map; content at the image edges must stay exactly where it is, because the faces are stitched together.",
    ).catch((e) => console.log(`cube ${face} failed:`, String(e?.message ?? e).slice(0, 300))),
  );
}
await Promise.all(jobs);
