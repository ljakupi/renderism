// Spike 5: a modelling-app screenshot (SketchUp / ArchiCAD style) straight to a photoreal render,
// with the look taken from sample renders of other buildings.
// Question: does geometry hold without a Blender scene, and how should style references be passed?
//   A) style as a written brief only
//   B) the sample renders passed as full images with an explicit "style only" role
//   C) second view: brief + material crops cut from the approved first view
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { GoogleGenAI } from "@google/genai";
import { need, out, save, timed } from "./lib.ts";

need("GEMINI_API_KEY");
const ai = new GoogleGenAI({ httpOptions: { apiVersion: "v1beta" } });
const MIME: Record<string, string> = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const img = (name: string) => ({ type: "image" as const, mime_type: MIME[extname(name)]!, data: readFileSync(out(name)).toString("base64") });
const text = (t: string) => ({ type: "text" as const, text: t });

const RULES = `Turn IMAGE 1, a screenshot from a 3D modelling program, into a photorealistic architectural photograph of the same building from the same camera.
IMAGE 1 is the only source of geometry. Keep the camera position, perspective, framing and crop exactly. Keep every building element exactly where it is and the same shape and size: walls, roof line, parapets, every window and door opening, mullions, balustrades, canopy, chimney, boundary walls, paving edges, parking bays, furniture, trees and vehicles.
Do not add, remove, move or redesign anything. Do not change the number or proportion of windows. Replace the flat screenshot shading, the black outline strokes and the blank white background with real materials, real light and a real sky.`;

const SCENE = `Scene: a two-storey flat-roofed commercial building with a cafe on the glazed ground floor (tables and chairs inside), a slim projecting canopy above the ground-floor glazing, and upper-floor windows with frameless glass balustrades.
Materials: facade in smooth warm greige mineral render with fine texture; slim dark anthracite aluminium window frames with clear glass; white canopy; asphalt car park with white painted bay lines; red clay brick boundary wall; neighbouring building in plain light-grey render; walkway in large beige stone-effect pavers; mown green lawn; tall dark-green cypress trees; a white car.`;

const STYLE = `Look: calm high-end architectural photography. Low late-afternoon sun from the side, warm and soft, with long gentle shadows; pale clear blue sky with a few thin clouds; interior lights softly glowing warm behind the glass. Muted, natural, slightly desaturated palette. Full-frame camera, sharp everywhere, no vignette, no lens flare, no people, no text.`;

async function run(label: string, outName: string, input: unknown[]) {
  const interaction = await timed(label, () =>
    ai.interactions.create({ model: "gemini-nano-banana-3", input, response_format: { type: "image", mime_type: "image/png", image_size: "2K" } } as any),
  );
  save(outName, (interaction as any).output_image.data);
  console.log(label, "usage", JSON.stringify((interaction as any).usage ?? null));
}

const which = process.argv[2] ?? "AB";
const jobs: Promise<void>[] = [];
if (which.includes("A")) {
  jobs.push(run("A brief only", "snap/view1_A.png", [text(`${RULES}\n\n${SCENE}\n\n${STYLE}`), img("snap/view1.jpg")]));
}
if (which.includes("B")) {
  jobs.push(run("B full style images", "snap/view1_B.png", [
    text(`${RULES}\n\n${SCENE}`),
    img("snap/view1.jpg"),
    text("The next two images are STYLE REFERENCES showing DIFFERENT buildings. Take from them only the photographic look: quality of light, sky, colour grading, mood and the level of material realism. Never copy their architecture, windows, objects, framing or aspect ratio. The output must have the framing and aspect ratio of IMAGE 1."),
    img("snap/style1.webp"),
    img("snap/style2.jpg"),
  ]));
}
if (which.includes("C")) {
  const src = process.argv[3] ?? "snap/view1_A.png";
  // crops are w:h:x:y in the approved first view; set after looking at it
  const crops: Record<string, string> = JSON.parse(process.argv[4] ?? "{}");
  for (const [name, crop] of Object.entries(crops)) {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", out(src), "-vf", `crop=${crop}`, out(`snap/sw_${name}.png`)]);
  }
  jobs.push(run("C second view with swatches", "snap/view2_C.png", [
    text(`${RULES}\n\n${SCENE}\nAlso visible in this view: a flat roof with a light-grey membrane and a rendered parapet, a small recessed balcony, and a black steel pergola with white retractable fabric over a paved terrace.\n\n${STYLE}`),
    img("snap/view2.jpg"),
    text(`The following small images are MATERIAL SAMPLES cut from an approved photograph of this same building, in this order: ${Object.keys(crops).join(", ")}. Reproduce exactly these materials, colours and this light. They are not part of the composition.`),
    ...Object.keys(crops).map((c) => img(`snap/sw_${c}.png`)),
  ]));
}
await Promise.all(jobs);
