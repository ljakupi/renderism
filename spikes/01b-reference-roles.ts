// Spike 1b: the full-frame hero reference made the model copy the hero's framing.
// Two fixes compared on the end frame:
//   A) explicit image roles, reference first, base last
//   B) no full-frame reference: material crops ("swatches") cut from the approved hero
import { execFileSync } from "node:child_process";
import { GoogleGenAI } from "@google/genai";
import { b64, need, out, save, timed, FIDELITY_RULES, SCENE_BIBLE } from "./lib.ts";

need("GEMINI_API_KEY");
const ai = new GoogleGenAI({ httpOptions: { apiVersion: "v1beta" } });
const img = (name: string) => ({ type: "image" as const, mime_type: "image/png", data: b64(name) });
const text = (t: string) => ({ type: "text" as const, text: t });

async function run(label: string, outName: string, input: unknown[]) {
  const interaction = await timed(label, () =>
    ai.interactions.create({
      model: "gemini-nano-banana-3",
      input,
      response_format: { type: "image", mime_type: "image/png", aspect_ratio: "16:9", image_size: "2K" },
    } as any),
  );
  save(outName, (interaction as any).output_image.data);
}

const which = process.argv[2] ?? "A";

if (which === "A") {
  await run("A roles", "final_living_end_A.png", [
    text(
      "IMAGE 1 is a LOOK REFERENCE ONLY: an approved photo of the same room taken from a DIFFERENT camera position. " +
        "Use it only for materials, colours, textures, lighting mood and the view outside. Never copy its framing, perspective or object positions.",
    ),
    img("final_living_2k.png"),
    text(
      "IMAGE 2 is the BASE RENDER and the only source of geometry and camera. " +
        "The output must have exactly the framing, perspective and object outlines of IMAGE 2, pixel-aligned with it.\n\n" +
        `${FIDELITY_RULES}\n\nScene:\n${SCENE_BIBLE}`,
    ),
    img("base_living_end.png"),
  ]);
} else {
  // crops from the 2720x1530 hero: floor, sofa fabric, rug, table top, outside view
  const crops: Record<string, string> = {
    swatch_floor: "520:300:2150:1180",
    swatch_sofa: "420:300:1640:1080",
    swatch_rug: "360:240:900:1180",
    swatch_table: "300:110:1080:1000",
    swatch_outside: "440:440:140:400",
  };
  for (const [name, crop] of Object.entries(crops)) {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", out("final_living_2k.png"), "-vf", `crop=${crop}`, out(`${name}.png`)]);
  }
  await run("B swatches", "final_living_end_2k.png", [
    text(
      `${FIDELITY_RULES}\n\nScene:\n${SCENE_BIBLE}\n\n` +
        "IMAGE 1 is the BASE RENDER: the only source of geometry and camera.",
    ),
    img("base_living_end.png"),
    text(
      "The following small images are MATERIAL SWATCHES from an approved render of this room, in this order: " +
        "oak floor, sofa fabric, rug, walnut table top, view outside the windows. Reproduce these exact materials and this exact outside view. " +
        "They are not part of the composition.",
    ),
    ...Object.keys(crops).map((c) => img(`${c}.png`)),
  ]);
}
