// Draws the pictures of the heavy project (seed-heavy.ts): a plain building under a sky, with the
// grain of a photograph, so that each file weighs and decodes about as much as a real render.
import { crc32, deflate } from "node:zlib";
import { promisify } from "node:util";

const compress = promisify(deflate);

/** Which picture: `view` sets the building, `version` its colours and grain. `scale` enlarges the same picture. */
export type Drawing = { view: number; version: number; width: number; height: number; scale?: number; /** 0 for the flat colours of a modelling program, 1 for a photograph. */ grain: number };

/** Fixed random bytes (an xorshift generator with a fixed seed), so the same picture is drawn every time. */
const NOISE = (() => {
  const bytes = new Int8Array(1_048_573); // a prime length: rows of no usual width repeat the same grain
  let state = 0x2f6e2b1;
  for (let i = 0; i < bytes.length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    bytes[i] = state;
  }
  return bytes;
})();

type Colour = readonly [number, number, number];
const SKY: Colour = [168, 196, 222];
const GROUND: Colour = [132, 140, 104];
const GLASS: Colour = [70, 86, 98];
const WALLS: readonly Colour[] = [[206, 198, 184], [172, 120, 96], [188, 188, 186], [150, 128, 100]];

/** The colour of a point of the building, with `x` and `y` from 0 to 1: sky, ground, wall or window. */
function colourAt(view: number, x: number, y: number): Colour {
  const left = 0.12 + (view % 5) * 0.05;
  const top = 0.22 + (view % 3) * 0.08;
  if (x > left && x < left + 0.6 && y > top && y < 0.8) {
    const across = ((x - left) * (10 + (view % 4))) % 1;
    const up = ((y - top) * 8) % 1;
    const window = across > 0.3 && across < 0.8 && up > 0.25 && up < 0.8;
    return window ? GLASS : (WALLS[view % WALLS.length] ?? GLASS);
  }
  return y < 0.72 ? SKY : GROUND;
}

/** The drawing as a PNG file of `width` x `height` times `scale`. */
export function drawnPng({ view, version, width, height, scale = 1, grain }: Drawing): Promise<Buffer> {
  const out = { width: width * scale, height: height * scale };
  const stride = 1 + out.width * 3; // each row starts with its filter: 0, none
  const rows = Buffer.alloc(stride * out.height);
  const warmth = version * 5;
  for (let y = 0; y < out.height; y++) {
    const light = 20 - Math.round((40 * y) / out.height);
    for (let x = 0; x < out.width; x++) {
      const colour = colourAt(view, x / out.width, y / out.height);
      const noise = ((NOISE[(Math.floor(y / scale) * width + Math.floor(x / scale) + view * 7919 + version * 104_729) % NOISE.length] ?? 0) * grain) >> 3;
      const at = y * stride + 1 + x * 3;
      rows[at] = clamp(colour[0] + light + noise + warmth);
      rows[at + 1] = clamp(colour[1] + light + noise);
      rows[at + 2] = clamp(colour[2] + light + noise - warmth);
    }
  }
  return png(out.width, out.height, rows);
}

const clamp = (value: number) => Math.min(255, Math.max(0, value));

async function png(width: number, height: number, rows: Buffer): Promise<Buffer> {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits per channel, RGB, no interlacing
  const signature = Buffer.from("89504e470d0a1a0a", "hex");
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", await compress(rows, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}

/** One part of a PNG file: its length, its name, what it holds and a checksum. */
function chunk(name: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(name, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}
