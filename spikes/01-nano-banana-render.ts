// Spike 1: Nano Banana 3 as a photoreal finisher on a Blender base render.
// Question: does geometry hold, and what does one 2K finish + 4K upscale cost in time?
import { GoogleGenAI } from "@google/genai";
import { b64, need, save, timed, FIDELITY_RULES, SCENE_BIBLE } from "./lib.ts";

need("GEMINI_API_KEY");
const ai = new GoogleGenAI({ httpOptions: { apiVersion: "v1beta" } });
const MODEL = "gemini-nano-banana-3";

async function finish(baseName: string, outName: string, extra = "", refs: string[] = []) {
  const interaction = await timed(`finish ${baseName}`, () =>
    ai.interactions.create({
      model: MODEL,
      input: [
        { type: "text", text: `${FIDELITY_RULES}\n\nScene:\n${SCENE_BIBLE}\n${extra}` },
        { type: "image", mime_type: "image/png", data: b64(baseName) },
        ...refs.map((r) => ({ type: "image" as const, mime_type: "image/png", data: b64(r) })),
      ],
      response_format: { type: "image", mime_type: "image/png", aspect_ratio: "16:9", image_size: "2K" },
    } as any),
  );
  save(outName, (interaction as any).output_image.data);
  console.log("usage:", JSON.stringify((interaction as any).usage ?? {}));
}

async function upscale(name: string, outName: string) {
  const interaction = await timed(`upscale ${name}`, () =>
    ai.interactions.create({
      model: MODEL,
      input: [{ type: "image", mime_type: "image/png", data: b64(name) }],
      generation_config: { image_config: { task: "upscale" } },
      response_format: { type: "image", mime_type: "image/png", image_size: "4K" },
    } as any),
  );
  save(outName, (interaction as any).output_image.data);
}

// Start frame (hero), then the end frame using the hero as a full-frame look reference.
// Result: the model copies the hero's framing, so this output is kept only as the
// failing example. The accepted end frame comes from 01b-reference-roles.ts (variant B).
await finish("base_living.png", "final_living_2k.png");
await finish(
  "base_living_end.png",
  "final_living_end_copied_hero.png",
  "The second image is an approved render of the same room: match its materials, colours and lighting exactly.",
  ["final_living_2k.png"],
);
await upscale("final_living_2k.png", "final_living_4k.png");
