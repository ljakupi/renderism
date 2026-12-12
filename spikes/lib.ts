import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const OUT = resolve(ROOT, "spikes/out");
mkdirSync(OUT, { recursive: true });

export const out = (name: string) => resolve(OUT, name);
export const b64 = (name: string) => readFileSync(out(name)).toString("base64");
export const save = (name: string, base64: string) => {
  writeFileSync(out(name), Buffer.from(base64, "base64"));
  console.log(`wrote spikes/out/${name}`);
};

export function need(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name}. Add it to .env.local (see .env.example).`);
    process.exit(1);
  }
  return value;
}

export async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const start = Date.now();
  try {
    return await fn();
  } finally {
    console.log(`${label}: ${((Date.now() - start) / 1000).toFixed(1)}s`);
  }
}

/** Scene Bible for the sample house: the one description every render shares. */
export const SCENE_BIBLE = `Modern single-storey living room, 8 x 6 m, 2.7 m ceiling.
Materials: matte warm-white painted walls; natural oak plank floor, satin finish; white ceiling;
slim dark anodised aluminium window frames with clear glass; grey woven fabric sofa; walnut coffee table;
beige wool rug; dark green matte kitchen cabinets with light stone counter.
Lighting: clear sunny day, sun from the south-west, soft natural daylight through the windows, no artificial lights.
Outside: lawn and a concrete terrace.`;

export const FIDELITY_RULES = `Turn this 3D base render into a photorealistic architectural photograph.
Keep the camera, perspective, room geometry, window and door positions, and every object's shape, size and position exactly as in the base render.
Do not add, remove or move furniture, walls, windows or openings. Do not change the framing or crop.
Only improve realism: physically plausible materials and textures, natural light and soft shadows, subtle reflections, fine detail.`;
