// Pictures for the tests of the moved camera (issue #22), made from the sample building's views: a
// copy that is framed differently, then given new colours, a little softness and JPEG compression,
// as a render differs from its source in its colours whatever the camera did.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

export const SAMPLE_VIEWS = ["street-side.jpg", "from-above.jpg"] as const;
export const sampleView = (name: (typeof SAMPLE_VIEWS)[number]): Buffer =>
  readFileSync(fileURLToPath(new URL(`../../../../evals/fixtures/sample-building/views/${name}`, import.meta.url)));

const sizeOf = async (image: Buffer) => {
  const { width, height } = await sharp(image).metadata();
  return { width: width!, height: height! };
};

/**
 * The picture cropped and enlarged: what it shows is `by` times as large in the frame. The crop is
 * taken from the middle, or at `from` (0, 0 is the top left corner, 1, 1 the bottom right one).
 */
export async function enlarged(image: Buffer, by: number, from = { x: 0.5, y: 0.5 }): Promise<Buffer> {
  const { width, height } = await sizeOf(image);
  const crop = { width: Math.round(width / by), height: Math.round(height / by) };
  return sharp(image)
    .extract({ left: Math.round((width - crop.width) * from.x), top: Math.round((height - crop.height) * from.y), ...crop })
    .resize(width, height, { fit: "fill" }).png().toBuffer();
}

/** The picture with what it shows `to` times as large (below 1) in the middle of the frame; its border is carried on outwards. */
export async function reduced(image: Buffer, to: number): Promise<Buffer> {
  const { width, height } = await sizeOf(image);
  const inner = { width: Math.round(width * to), height: Math.round(height * to) };
  const left = Math.floor((width - inner.width) / 2);
  const top = Math.floor((height - inner.height) / 2);
  return sharp(await sharp(image).resize(inner.width, inner.height, { fit: "fill" }).png().toBuffer())
    .extend({ left, right: width - inner.width - left, top, bottom: height - inner.height - top, extendWith: "copy" }).png().toBuffer();
}

/** The picture with what it shows moved right and down, both as fractions of the frame's WIDTH (negative: left, up). */
export async function shifted(image: Buffer, right: number, down = 0): Promise<Buffer> {
  const { width, height } = await sizeOf(image);
  const x = Math.round(width * right);
  const y = Math.round(width * down);
  const wider = await sharp(image)
    .extend({ left: Math.max(0, x), right: Math.max(0, -x), top: Math.max(0, y), bottom: Math.max(0, -y), extendWith: "copy" }).png().toBuffer();
  return sharp(wider).extract({ left: Math.max(0, -x), top: Math.max(0, -y), width, height }).png().toBuffer();
}

/** A render of the picture: other colours, at working size (about 1426 px wide), softer, and encoded as JPEG. */
export const recoloured = (image: Buffer): Promise<Buffer> =>
  sharp(image).resize({ width: 1426 }).removeAlpha()
    .recomb([[0.75, 0.2, 0.1], [0.1, 0.7, 0.15], [0.05, 0.25, 0.6]]).linear([0.85, 0.8, 0.75], [12, 14, 25])
    .blur(0.8).jpeg({ quality: 70 }).toBuffer();

/** The answer of the stubbed image model: a render of the source view it was sent, framed as `frame` says. */
export async function renderOf(source: Buffer, frame: (image: Buffer) => Promise<Buffer> = async (image) => image): Promise<Buffer> {
  return sharp(await recoloured(await frame(source))).png({ compressionLevel: 1 }).toBuffer();
}
