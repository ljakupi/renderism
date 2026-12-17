// Issue #112 (C9 · Check every render against its source, area by area): the areas and the crops.
//
// The contract, from @renderism/render's entry point:
//
//   checkAreas(size: { width; height }): Box[]
//     The areas of a source view of that size, as fractions of its frame. Together they cover the
//     frame; next to each other they overlap by at least 2 % of it; each is at most half of the frame.
//   checkPairs(sourcePath, renderPath, framing: Framing): Promise<CheckPair[]>
//   CheckPair = { area: Box; source: EncodedImage; render: EncodedImage }
//     One pair per area, in the order of checkAreas. `area` is in the SOURCE's frame, and both
//     pictures show exactly that area from edge to edge: the render's crop is cut where `framing`
//     (checkCamera's answer, see src/framing.ts) says the area went. Where the render does not reach,
//     either its crop is filled up, or both crops and `area` are cut down alike.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { enlarged, reduced, shifted } from "../../render/test/support/camera-images.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-check-tiles-"));
process.env.RENDERISM_DATA_DIR = dir;
type Box = [number, number, number, number];
type Picture = { data: string; width: number; height: number };
type Framing = { scale: number; shiftX: number; shiftY: number };
const { checkAreas, checkPairs } = (await import("../src/index.ts")) as unknown as {
  checkAreas: (size: { width: number; height: number }) => Box[];
  checkPairs: (source: string, render: string, framing: Framing) => Promise<{ area: Box; source: Picture; render: Picture }[]>;
};
after(() => rmSync(dir, { recursive: true, force: true }));

const VIEWS = { wide: [1480, 740], "very wide": [2000, 500], square: [1000, 1000], tall: [740, 1480], "very tall": [500, 2000] } as const;
const inside = ([x0, y0, x1, y1]: Box, x: number, y: number, margin = 0) =>
  x >= x0 + margin && x <= x1 - margin && y >= y0 + margin && y <= y1 - margin;

for (const [name, [width, height]] of Object.entries(VIEWS)) {
  test(`the tiles cover the whole frame of a ${name} view`, () => {
    const areas = checkAreas({ width, height });
    for (const [x0, y0, x1, y1] of areas) assert.ok(x0 >= 0 && y0 >= 0 && x1 <= 1 && y1 <= 1 && x0 < x1 && y0 < y1, "inside the frame");
    for (let x = 0; x <= 100; x++) {
      for (let y = 0; y <= 100; y++) assert.ok(areas.some((area) => inside(area, x / 100, y / 100, -1e-6)), `${x} %, ${y} % is in no tile`);
    }
  });

  test(`the tiles of a ${name} view are parts of it that overlap, so nothing is only seen cut through`, () => {
    const areas = checkAreas({ width, height });
    for (const area of areas) {
      const [x0, y0, x1, y1] = area;
      assert.ok((x1 - x0) * (y1 - y0) <= 0.5, `a tile shows at most half of the frame: ${area}`);
      const sides = [[x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2], [(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1]] as const;
      for (const [x, y] of sides) {
        const onTheFrame = [x, y].some((at) => at < 0.001 || at > 0.999);
        assert.ok(onTheFrame || areas.some((other) => other !== area && inside(other, x, y, 0.02)), `the edge of ${area} at ${x}, ${y} is inside another tile, by at least 2 % of the frame`);
      }
    }
  });
}
/** A plain picture with one magenta disc, `at` from the centre of the frame, in fractions of its width. */
const marked = (width: number, height: number, at: readonly [number, number]) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#b8b4ac"/>
    <circle cx="${width * (0.5 + at[0])}" cy="${height / 2 + width * at[1]}" r="${Math.min(width, height) * 0.008}" fill="#ff00ff"/></svg>`)).png().toBuffer();

/** Where the mark is in a crop, as fractions of the crop; null when the crop does not show it. */
async function markIn({ data }: Picture): Promise<[number, number] | null> {
  const { data: raw, info } = await sharp(Buffer.from(data, "base64")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let n = 0, x = 0, y = 0;
  for (let i = 0; i < info.width * info.height; i++) {
    if (raw[i * 3]! > 190 && raw[i * 3 + 1]! < 90 && raw[i * 3 + 2]! > 190) { n++; x += i % info.width; y += Math.floor(i / info.width); }
  }
  return n ? [x / n / info.width, y / n / info.height] : null;
}

const FRAMINGS: { name: string; framing: Framing; make: (image: Buffer) => Promise<Buffer> }[] = [
  { name: "scaled by 15 % and shifted", framing: { scale: 1.15, shiftX: 0.04, shiftY: -0.03 }, make: async (image) => shifted(await enlarged(image, 1.15), 0.04, -0.03) },
  { name: "15 % smaller and shifted", framing: { scale: 0.85, shiftX: -0.04, shiftY: 0.03 }, make: async (image) => shifted(await reduced(image, 0.85), -0.04, 0.03) },
  { name: "framed as its source", framing: { scale: 1, shiftX: 0, shiftY: 0 }, make: async (image) => image },
];
const SIZES = { wide: [1480, 740], square: [1000, 1000], tall: [740, 1480] } as const;

for (const { name, framing, make } of FRAMINGS) {
  for (const [shape, [width, height]] of Object.entries(SIZES)) {
    test(`a render ${name} is lined up: a marked point falls within 2 % of the frame width in both crops (${shape} view)`, async () => {
      for (const [n, at] of ([[0, 0], [-0.3, -0.12], [0.31, 0.14]] as const).entries()) {
        const [source, render] = [join(dir, `s-${n}.png`), join(dir, `r-${n}.png`)];
        const picture = await marked(width, height, at);
        writeFileSync(source, picture);
        writeFileSync(render, await sharp(await make(picture)).resize({ width: 1426 }).png().toBuffer());
        const [px, py] = [0.5 + at[0], 0.5 + (at[1] * width) / height];

        let seen = 0;
        for (const { area, ...crops } of await checkPairs(source, render, framing)) {
          if (!inside(area, px, py, 0.01)) continue;
          seen++;
          const [x0, y0, x1, y1] = area;
          for (const which of ["source", "render"] as const) {
            const mark = await markIn(crops[which]);
            assert.ok(mark, `the ${which}'s crop of ${area} shows the mark at ${px}, ${py}`);
            const off = Math.hypot(x0 + mark[0] * (x1 - x0) - px, (y0 + mark[1] * (y1 - y0) - py) * (height / width));
            assert.ok(off <= 0.02, `${which}: ${(off * 100).toFixed(1)} % of the frame width away, in ${area}`);
          }
        }
        assert.ok(seen > 0, "a pair shows the marked point");
      }
    });
  }
}

test("there is one pair per area, in the same order, and its crops keep the detail of a view 1480 px wide", async () => {
  const [source, render] = [join(dir, "detail-s.png"), join(dir, "detail-r.png")];
  writeFileSync(source, await marked(1480, 740, [0, 0]));
  writeFileSync(render, await marked(1426, 713, [0, 0]));
  const pairs = await checkPairs(source, render, { scale: 1, shiftX: 0, shiftY: 0 });
  assert.deepEqual(pairs.map((pair) => pair.area), checkAreas({ width: 1480, height: 740 }));
  for (const { area, source: crop } of pairs) assert.ok(crop.width >= (area[2] - area[0]) * 1480 * 0.95, `${area}: only ${crop.width} px wide`);
});
