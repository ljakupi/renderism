// Pictures for the tests of the colour comparison between views (issue #24): the sample building's two
// views with the front wall, which both show, painted another colour and given a texture, as a render of
// the view would have it. Everything else in the picture keeps its own colours.
import sharp from "sharp";
import { sampleView } from "./camera-images.ts";

export type Colour = [red: number, green: number, blue: number];
/** Where each view shows a plain piece of the front wall, and nothing else. */
export const FRONT_WALL = {
  "street-side.jpg": [0.4325, 0.4217, 0.5675, 0.4703],
  "from-above.jpg": [0.473, 0.4635, 0.527, 0.4946],
} as const satisfies Record<string, readonly [number, number, number, number]>;
type ViewFile = keyof typeof FRONT_WALL;

/** The front wall as the sample views have it, and the same facade material on the side the modelling program shades. */
export const BEIGE: Colour = [203, 193, 177];
export const BEIGE_SHADED_SIDE: Colour = [165, 157, 144];
/** A colour with less or more light on it: its channels scaled alike, which keeps its hue. */
export const lit = (colour: Colour, by: number): Colour => colour.map((channel) => Math.min(255, Math.round(channel * by))) as Colour;

type Texture = {
  /** Grain of the surface: patches of `size` pixels, up to `strength` lighter or darker. */
  grain?: { size: number; strength: number };
  /** The left `share` of the wall's box has this colour instead: a highlight, a reflection, a cast shadow. */
  patch?: { share: number; colour: Colour };
};

/** Numbers from 0 to 1 that are the same on every run. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A view with its front wall painted, as a PNG of the view's own size. */
export async function paintedView(view: ViewFile, colour: Colour, { grain = { size: 1, strength: 3 }, patch }: Texture = {}): Promise<Buffer> {
  const { data, info } = await sharp(sampleView(view)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const random = seeded(24);
  const across = Math.ceil(width / grain.size);
  const shades = Array.from({ length: across * Math.ceil(height / grain.size) }, () => Math.round((random() * 2 - 1) * grain.strength));
  const [left, top, right, bottom] = FRONT_WALL[view];
  const patchEnds = left + (right - left) * (patch?.share ?? 0);
  for (let i = 0; i < width * height; i++) {
    if (!BEIGE.every((channel, c) => Math.abs(data[i * 3 + c]! - channel) <= 14)) continue;
    const [x, y] = [i % width, Math.floor(i / width)];
    const inPatch = patch && x / width >= left && x / width < patchEnds && y / height >= top && y / height <= bottom;
    const shade = shades[Math.floor(y / grain.size) * across + Math.floor(x / grain.size)]!;
    for (let c = 0; c < 3; c++) data[i * 3 + c] = Math.max(0, Math.min(255, (inPatch ? patch.colour : colour)[c]! + shade));
  }
  return sharp(data, { raw: { width, height, channels: 3 } }).png().toBuffer();
}
