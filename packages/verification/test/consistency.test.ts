// Issue #24 (C4 · Cross-view colour check): one element of a design, measured in several renders. The
// contract, exported by @renderism/verification (src/consistency.ts):
//
//   compareElement(regions, against?): Promise<ElementComparison>
//     regions: { view: string; image: string; box: Box; side?: string }[]
//       where one element is seen: the view's name, the picture's path, the part that shows the element,
//       and for a wall the side of the building it belongs to. At least two regions.
//     against: { sun: StoredSun | null; sides: BuildingSides | null }, as a project has them.
//     ElementComparison = { matches: boolean; differences: { kind; mismatch: boolean; departs: string[] }[] }
//       One entry per kind that was found, none when the regions look alike; `matches` is false as soon
//       as one of them is a mismatch. `departs`: the names of the views that depart, as far as that is known.
//     Only another colour is a mismatch. A difference in light is a hint to look at, as amended by the owner on
//     2026-12-16 after the paid run: an overhang puts sun and shade on one side of a building, so light alone never
//     makes a render wrong.
//       kind "colour": another hue or saturation, whatever the lightness. Always a mismatch.
//       kind "lightness": only lighter or darker. Reported, never a mismatch; `departs` is empty unless the step is
//         far beyond sun and shade.
//       kind "sunlight", in place of "lightness": regions of one side (the same name), sunlit in one and in
//         shade in another. Reported, never a mismatch. `departs` holds those that disagree with the sun, and is
//         empty while the sun or the side's direction is not known, and under an overcast sky.
//     Which view departs: the one that is unlike most others; of two, the second, so the accepted render is
//       given first. For "sunlight", with the sun and the side's direction known, those that disagree with
//       the sun, however many they are: a side is lit while the sun stands less than 90 degrees from where it faces.
//       Such a view is one in other light than the right one of its side. Of a side that is lit, the lightest
//       is right, whatever the views of other sides show. Of a side in shade the darkest is, unless it is
//       far beyond sun and shade and the other views speak against it: then the darkest of those left is. A view that fits the right one when the two are compared alone does not depart because of a third.
//     Far beyond sun and shade, the view that fits fewest others departs, of any side, but never one that is right
//       beside another view of its side by the rule above: then those far from it depart.
//     A view that departs on its own side is no reason to name a view of another side that looks like the others.
//     Left open, as neither the issue nor the sun decides it: which of two views far beyond each other on a side in
//       shade is named; whether a view of a side in shade that is as light as the lit side is named at once, or only
//       when there is a right one beside it; one view of the lit side against two far darker ones of the side in shade.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { BEIGE, BEIGE_SHADED_SIDE, FRONT_WALL, lit, paintedView, type Colour } from "./support/painted-views.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-consistency-"));
process.env.RENDERISM_DATA_DIR = dir;
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => {
  throw new Error("network access is not allowed in tests");
}) as typeof fetch;
const verification = await import("../src/index.ts");
after(() => {
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
});

type Region = { view: string; image: string; box: [number, number, number, number]; side?: string };
type Difference = { kind: "colour" | "lightness" | "sunlight"; mismatch: boolean; departs: string[] };
type Against = {
  sun: { direction: number; height: number; light: "clear" | "soft" | "overcast"; why: string; lightBy: "user" | "assistant" } | null;
  sides: { sides: { name: string; faces: number }[]; cameras: []; north: number | null } | null;
};
const { compareElement } = verification as unknown as { compareElement(regions: Region[], against?: Against): Promise<{ matches: boolean; differences: Difference[] }> };

let files = 0;
/** The front wall in a render of one of the sample views. */
async function wall(view: string, colour: Colour, { from = "street-side.jpg", side, ...texture }: { from?: keyof typeof FRONT_WALL; side?: string } & Parameters<typeof paintedView>[2] = {}): Promise<Region> {
  const image = join(dir, `${(files += 1)}.png`);
  writeFileSync(image, await paintedView(from, colour, texture));
  return { view, image, box: [...FRONT_WALL[from]], ...(side ? { side } : {}) };
}
const ABOVE = { from: "from-above.jpg" } as const;

const COOL_GREY: Colour = [184, 190, 196];
const NEUTRAL_GREY: Colour = [192, 192, 191];
/** The same wall out of the sun: about the step in brightness between sun and shade in a photograph. */
const IN_SHADE = lit(BEIGE, 0.6);

// --- Colour and lightness ----------------------------------------------------------------------------

test("a warm beige wall against the same wall in a cooler grey is a mismatch of colour, and the second view departs", async () => {
  for (const grey of [COOL_GREY, NEUTRAL_GREY]) {
    const result = await compareElement([await wall("Street", BEIGE), await wall("From above", grey, ABOVE)]);
    assert.equal(result.matches, false, String(grey));
    assert.deepEqual(result.differences.filter(({ mismatch }) => mismatch), [{ kind: "colour", mismatch: true, departs: ["From above"] }]);
  }
  const reversed = await compareElement([await wall("From above", COOL_GREY, ABOVE), await wall("Street", BEIGE)]);
  assert.deepEqual(reversed.differences.filter(({ mismatch }) => mismatch), [{ kind: "colour", mismatch: true, departs: ["Street"] }]);
});

test("a grey wall in shade is still another colour than the beige wall in the sun: the shade does not explain it away", async () => {
  const result = await compareElement([await wall("Street", BEIGE), await wall("From above", lit(COOL_GREY, 0.6), ABOVE)]);
  assert.equal(result.matches, false);
  assert.deepEqual(result.differences.find(({ kind }) => kind === "colour"), { kind: "colour", mismatch: true, departs: ["From above"] });
});

test("the same hue, much less saturated, is a mismatch of colour", async () => {
  const result = await compareElement([await wall("Street", [154, 78, 60]), await wall("From above", [131, 106, 100], ABOVE)]);
  assert.deepEqual(result.differences.find(({ kind }) => kind === "colour"), { kind: "colour", mismatch: true, departs: ["From above"] });
});

test("two crops of the same colour with different texture noise match, with nothing to report", async () => {
  const result = await compareElement([
    await wall("Street", BEIGE, { grain: { size: 1, strength: 2 } }),
    await wall("From above", BEIGE, { ...ABOVE, grain: { size: 3, strength: 16 } }),
  ]);
  assert.deepEqual(result, { matches: true, differences: [] });
});

test("a tint too small to be another colour matches, on a beige wall and on a nearly neutral one, whose hue says little", async () => {
  for (const [one, two] of [[BEIGE, [204, 194, 181]], [[200, 200, 198], [198, 200, 201]]] as [Colour, Colour][]) {
    const result = await compareElement([await wall("Street", one), await wall("From above", two, ABOVE)]);
    assert.deepEqual(result, { matches: true, differences: [] }, `${one} and ${two}`);
  }
});

test("highlights, reflections and cast shadows on a part of the wall do not decide the result", async () => {
  const result = await compareElement([
    await wall("Street", BEIGE, { patch: { share: 0.15, colour: [255, 255, 255] } }),
    await wall("From above", BEIGE, { ...ABOVE, patch: { share: 0.15, colour: [24, 28, 48] } }),
  ]);
  assert.deepEqual(result, { matches: true, differences: [] });
});

test("the same wall made lighter is reported as a lightness difference, and is no mismatch", async () => {
  // As far apart as the sample building's own facade on a lit and on a shaded side.
  const result = await compareElement([await wall("Street", BEIGE_SHADED_SIDE), await wall("From above", BEIGE, ABOVE)]);
  assert.equal(result.matches, true);
  assert.deepEqual(result.differences.map(({ kind, mismatch }) => ({ kind, mismatch })), [{ kind: "lightness", mismatch: false }]);
});

test("a synthetic pair, the same colour and one darkened as by shade, is a lightness difference and not a hue mismatch", async () => {
  for (const colour of [BEIGE, [154, 78, 60], [143, 174, 108]] as Colour[]) {
    const result = await compareElement([await wall("Street", colour), await wall("From above", lit(colour, 0.6), ABOVE)]);
    assert.equal(result.matches, true, String(colour));
    assert.deepEqual(result.differences.map(({ kind, mismatch }) => ({ kind, mismatch })), [{ kind: "lightness", mismatch: false }]);
  }
});

test("a difference in lightness far beyond sun and shade is reported with the view that departs, and is no mismatch, neither of lightness nor of colour", async () => {
  const result = await compareElement([await wall("Street", BEIGE), await wall("From above", lit(BEIGE, 0.2), ABOVE)]);
  assert.deepEqual(result, { matches: true, differences: [{ kind: "lightness", mismatch: false, departs: ["From above"] }] });
});

test("of three views, the one unlike the other two departs, also when it comes first", async () => {
  const result = await compareElement([await wall("Street", COOL_GREY), await wall("From above", BEIGE, ABOVE), await wall("Corner", BEIGE)]);
  assert.equal(result.matches, false);
  assert.deepEqual(result.differences.filter(({ mismatch }) => mismatch), [{ kind: "colour", mismatch: true, departs: ["Street"] }]);
});

// --- One side of the building, and the sun -----------------------------------------------------------

const sides = { sides: [{ name: "street side", faces: 350 }, { name: "garden side", faces: 170 }], cameras: [] as [], north: null };
const sunAt = (direction: number): Against => ({ sun: { direction, height: 35, light: "clear", why: "The canopy throws its shadow to the left.", lightBy: "assistant" }, sides });
/** 50 degrees from where the street side faces, across zero; and behind the building. */
const [BEFORE_THE_STREET, BEHIND_IT] = [sunAt(40), sunAt(170)];
const street = { side: "street side" };

test("the same side, lit in one render and shaded in another, is a difference in light to look at and no mismatch, and the view that disagrees with the project's sun is named", async () => {
  const [sunny, shady] = [await wall("Sunny view", BEIGE, street), await wall("Shady view", IN_SHADE, { ...ABOVE, ...street })];
  for (const [against, departs] of [[BEFORE_THE_STREET, "Shady view"], [BEHIND_IT, "Sunny view"]] as const) {
    for (const regions of [[sunny, shady], [shady, sunny]]) {
      assert.deepEqual(await compareElement(regions, against), { matches: true, differences: [{ kind: "sunlight", mismatch: false, departs: [departs] }] });
    }
  }
});

test("the sun decides which views of a side are named, not how many there are", async () => {
  const regions = [await wall("Street", BEIGE, street), await wall("Corner", BEIGE, street), await wall("From above", IN_SHADE, { ...ABOVE, ...street })];
  const { matches, differences } = await compareElement(regions, BEHIND_IT);
  assert.equal(matches, true);
  assert.deepEqual(differences.map(({ kind, mismatch, departs }) => ({ kind, mismatch, departs: [...departs].sort() })), [{ kind: "sunlight", mismatch: false, departs: ["Corner", "Street"] }]);
});

test("the same side, lit in one render and shaded in another, is reported also while the sun or the sides are not known, without naming a view", async () => {
  const regions = [await wall("Street", BEIGE, street), await wall("From above", IN_SHADE, { ...ABOVE, ...street })];
  for (const against of [undefined, { sun: null, sides: null }, { sun: null, sides }]) {
    assert.deepEqual(await compareElement(regions, against), { matches: true, differences: [{ kind: "sunlight", mismatch: false, departs: [] }] });
  }
});

test("two different sides, one lit and one shaded, are not a mismatch for that reason", async () => {
  const regions = [await wall("Street", BEIGE, street), await wall("From above", IN_SHADE, { ...ABOVE, side: "garden side" })];
  for (const against of [BEFORE_THE_STREET, undefined]) {
    const { matches, differences } = await compareElement(regions, against);
    assert.equal(matches, true);
    assert.deepEqual(differences.map(({ kind, mismatch }) => ({ kind, mismatch })), [{ kind: "lightness", mismatch: false }]);
  }
});

test("two different sides in different colours are still a mismatch of colour", async () => {
  const { matches, differences } = await compareElement([await wall("Street", BEIGE, street), await wall("From above", lit(COOL_GREY, 0.6), { ...ABOVE, side: "garden side" })], BEFORE_THE_STREET);
  assert.equal(matches, false);
  assert.deepEqual(differences.filter(({ mismatch }) => mismatch), [{ kind: "colour", mismatch: true, departs: ["From above"] }]);
});

test("the same side a little lighter from above than at eye level is no mismatch: both show it in the same light", async () => {
  const { matches, differences } = await compareElement([await wall("Street", lit(BEIGE, 0.92), street), await wall("From above", BEIGE, { ...ABOVE, ...street })], BEFORE_THE_STREET);
  assert.equal(matches, true);
  assert.deepEqual(differences.filter(({ kind, mismatch }) => mismatch || kind === "sunlight"), []);
});

test("the same side in another colour and in another light is told as both, each with the view that departs, and only the colour is a mismatch", async () => {
  const regions = [await wall("Street", BEIGE, street), await wall("From above", lit(COOL_GREY, 0.6), { ...ABOVE, ...street })];
  const { matches, differences } = await compareElement(regions, BEHIND_IT);
  assert.equal(matches, false);
  assert.deepEqual([...differences].sort((a, b) => a.kind.localeCompare(b.kind)), [
    { kind: "colour", mismatch: true, departs: ["From above"] },
    { kind: "sunlight", mismatch: false, departs: ["Street"] },
  ]);
});

// The sample building's own brightnesses, measured in its two views (CIE lightness, 0 to 100): the front
// wall, which the light falls on, 78; the side turned away from it 65, which is 0.81 of the front's pixel
// values. The front wall at 0.92 of them, "a little lighter from above", has 73. So the two are told apart by
// brightness. What lies between (the side seen from above, 70 or 0.88, which may be lit at a slant) is left open.
test("the same side with the brightness of the sample building's lit facade in one render and of its shaded facade in another is sunlit and in shade: a difference in light, and the sun says which view is named", async () => {
  const [sunny, shady] = [await wall("Sunny view", BEIGE, street), await wall("Shady view", BEIGE_SHADED_SIDE, { ...ABOVE, ...street })];
  for (const [against, departs] of [[BEFORE_THE_STREET, "Shady view"], [BEHIND_IT, "Sunny view"]] as const) {
    for (const regions of [[sunny, shady], [shady, sunny]]) {
      assert.deepEqual(await compareElement(regions, against), { matches: true, differences: [{ kind: "sunlight", mismatch: false, departs: [departs] }] });
    }
  }
});

test("two different sides with the brightnesses of the sample building's lit and shaded facades are no mismatch", async () => {
  const { matches, differences } = await compareElement([await wall("Street", BEIGE, street), await wall("From above", BEIGE_SHADED_SIDE, { ...ABOVE, side: "garden side" })], BEFORE_THE_STREET);
  assert.equal(matches, true);
  assert.deepEqual(differences.filter(({ kind, mismatch }) => mismatch || kind === "sunlight"), []);
});

test("under an overcast sky one side that is sunlit in one render and in shade in another is reported, and no view is named, wherever the sun stands", async () => {
  const regions = [await wall("Street", BEIGE, street), await wall("From above", IN_SHADE, { ...ABOVE, ...street })];
  const overcast = ({ sun, sides }: Against): Against => ({ sun: sun && { ...sun, light: "overcast" }, sides });
  for (const against of [BEFORE_THE_STREET, BEHIND_IT]) {
    assert.deepEqual(await compareElement(regions, overcast(against)), { matches: true, differences: [{ kind: "sunlight", mismatch: false, departs: [] }] });
  }
});

test("a view in the same light as the right one is not named because a third view is in other light", async () => {
  const at = async (share: number, from: keyof typeof FRONT_WALL = "street-side.jpg") => wall(`at ${share}`, lit(BEIGE, share), { from, ...street });
  for (const [middle, dark] of [[0.92, 0.85], [0.9, 0.84], [0.88, 0.84], [0.92, 0.81]] as const) {
    const regions = [await at(1), await at(middle, "from-above.jpg"), await at(dark)] as const;
    // Lit by the sun, the lightest view is right; with the sun behind the side, the darkest.
    for (const [against, right] of [[BEFORE_THE_STREET, regions[0]], [BEHIND_IT, regions[2]]] as const) {
      const departing: string[] = [];
      for (const region of regions) {
        if (region !== right && (await compareElement([right, region], against)).differences.length) departing.push(region.view);
      }
      const { matches, differences } = await compareElement([...regions], against);
      assert.deepEqual(differences.flatMap(({ kind, departs }) => departs.map((view) => `${kind}: ${view}`)), departing.map((view) => `sunlight: ${view}`), `1, ${middle} and ${dark}, right is ${right.view}`);
      assert.equal(matches, true);
    }
  }
});

test("a lit side of three views, one a little darker and one as dark as the sample building's shaded facade: only the last is named", async () => {
  const regions = [await wall("Street", BEIGE, street), await wall("From above", lit(BEIGE, 0.92), { ...ABOVE, ...street }), await wall("Corner", BEIGE_SHADED_SIDE, street)];
  assert.deepEqual(await compareElement(regions, BEFORE_THE_STREET), { matches: true, differences: [{ kind: "sunlight", mismatch: false, departs: ["Corner"] }] });
});

test("a view of another side that looks exactly like the right view of the first side does not depart because a third view is far too dark", async () => {
  const [right, dark, other] = [await wall("Right", BEIGE, street), await wall("Far too dark", lit(BEIGE, 0.2), { ...ABOVE, ...street }), await wall("Other side", BEIGE, { side: "garden side" })];
  for (const against of [BEFORE_THE_STREET, undefined]) {
    for (const regions of [[right, dark, other], [other, right, dark]]) {
      const { matches, differences } = await compareElement(regions, against);
      assert.equal(matches, true);
      // While the sun is not known, nobody can say which view of one side has the wrong light.
      assert.deepEqual(differences.find(({ kind }) => kind === "sunlight"), { kind: "sunlight", mismatch: false, departs: against ? ["Far too dark"] : [] });
      assert.deepEqual(differences.flatMap(({ departs }) => departs).filter((view) => view !== "Far too dark"), []);
    }
  }
});

// --- Up to three views on two sides --------------------------------------------------------------------

/** The wall alone at a share of its pixel values: a small picture, as many are compared below. */
const plain = new Map<number, Promise<string>>();
const plainWall = (share: number) => {
  const made = plain.get(share) ?? (async () => {
    const file = join(dir, `plain-${share}.png`);
    const [left, top, right, bottom] = FRONT_WALL["street-side.jpg"];
    const whole = sharp(await paintedView("street-side.jpg", lit(BEIGE, share)));
    const { width, height } = await whole.metadata();
    await whole.extract({ left: Math.ceil(left * width!), top: Math.ceil(top * height!), width: Math.floor((right - left) * width!) - 1, height: Math.floor((bottom - top) * height!) - 1 }).toFile(file);
    return file;
  })();
  plain.set(share, made);
  return made;
};

/**
 * One combination: the views as "share/side", side s being the street side and t the opposite one, and where the
 * sun stands for s. `departs` are the views that must be named and `open` those that may be, by their place, from
 * 1; no other may. 1 and 0.6 are sun and shade; 0.12 is as far from 0.6 as 0.2 is from 1, beyond sun and shade.
 */
type Case = { sun: "lit" | "behind" | "unknown"; views: string; departs: number[]; open?: number[] };
const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

/** Every case in every order of its views: which views are named that may not be, and which are not that must be. */
async function faults(cases: readonly Case[]): Promise<string[]> {
  const found: string[] = [];
  for (const { sun, views, departs, open = [] } of cases) {
    const regions = await Promise.all(views.split(" ").map(async (view, i): Promise<Region> => {
      const [share, side] = view.split("/");
      return { view: `${i + 1}`, image: await plainWall(Number(share)), box: [0, 0, 1, 1], side: side === "s" ? "street side" : "garden side" };
    }));
    for (const order of ORDERS) {
      const { matches, differences } = await compareElement(order.map((place) => regions[place]!), { lit: BEFORE_THE_STREET, behind: BEHIND_IT, unknown: undefined }[sun]);
      const named = [...new Set(differences.flatMap((difference) => difference.departs.map(Number)))].sort();
      const wrongly = named.filter((place) => !departs.includes(place) && !open.includes(place));
      const missed = departs.filter((place) => !named.includes(place));
      if (wrongly.length || missed.length || !matches || differences.some(({ mismatch }) => mismatch)) {
        found.push(`${matches ? "" : "a mismatch; "}${sun}: ${order.map((place) => views.split(" ")[place]).join(" ")}: ${differences.map(({ kind, departs: places }) => `${kind} ${places.map((place) => views.split(" ")[Number(place) - 1]).join(" and ")}`).join(", ")}; wrongly named: ${wrongly.map((place) => views.split(" ")[place - 1]).join(", ") || "none"}; not named: ${missed.map((place) => views.split(" ")[place - 1]).join(", ") || "none"}`);
      }
    }
  }
  return found;
}

test("the lightest view of a side in the sun is right: it never departs, and every view of any side that is far darker does", async () => {
  assert.deepEqual(await faults([
    { sun: "lit", views: "1/s 0.2/s 0.2/t", departs: [2, 3] },
    { sun: "lit", views: "1/s 0.12/s 0.12/t", departs: [2, 3] },
    { sun: "lit", views: "0.6/s 0.12/s 0.12/t", departs: [2, 3] },
    { sun: "lit", views: "1/s 0.6/s 0.12/t", departs: [2, 3] },
    { sun: "lit", views: "1/s 0.12/s 1/t", departs: [2] },
    { sun: "lit", views: "1/s 0.12/s 0.6/t", departs: [2] },
    { sun: "lit", views: "1/s 0.6/s 0.6/t", departs: [2] },
    { sun: "lit", views: "1/s 0.6/s 1/t", departs: [2] },
    { sun: "lit", views: "1/s 0.6/s 0.12/s", departs: [2, 3] },
    { sun: "lit", views: "1/s 0.12/s 0.12/s", departs: [2, 3] },
  ]), []);
});

test("on a side in shade, a view far too dark departs and not the views that fit each other", async () => {
  assert.deepEqual(await faults([
    { sun: "behind", views: "0.7/s 0.2/s 0.7/s", departs: [2] },
    { sun: "behind", views: "0.7/s 0.2/s 1/t", departs: [2] },
    { sun: "behind", views: "0.6/s 0.12/s 0.6/s", departs: [2] },
    { sun: "behind", views: "0.6/s 0.12/s 1/t", departs: [2] },
    { sun: "behind", views: "0.6/s 0.12/s 0.6/t", departs: [2] },
    { sun: "behind", views: "1/s 0.12/s 1/s", departs: [2] },
    { sun: "behind", views: "1/s 0.2/s 1/t", departs: [2], open: [1] },
    { sun: "behind", views: "1/s 0.12/s 0.6/t", departs: [2], open: [1] },
  ]), []);
});

test("on a side in shade with a sunlit view, one in shade and one far too dark, the one in shade is right", async () => {
  assert.deepEqual(await faults([{ sun: "behind", views: "1/s 0.6/s 0.12/s", departs: [1, 3] }]), []);
});

test("on a side in shade the darkest view is right while nothing speaks against it", async () => {
  assert.deepEqual(await faults([
    { sun: "behind", views: "1/s 0.6/s 1/t", departs: [1] },
    { sun: "behind", views: "1/s 0.6/s 0.6/t", departs: [1] },
    { sun: "behind", views: "1/s 0.6/s 0.6/s", departs: [1] },
    { sun: "behind", views: "0.6/s 0.12/s 0.12/s", departs: [1] },
    { sun: "behind", views: "1/s 0.12/s 0.12/t", departs: [1] },
  ]), []);
});

test("a view of one side far darker than two fitting views of the other, or than all others, departs, and no view that is right beside it", async () => {
  assert.deepEqual(await faults([
    { sun: "lit", views: "1/s 1/s 0.12/t", departs: [3] },
    { sun: "lit", views: "0.6/s 0.6/s 0.12/t", departs: [3] },
    { sun: "behind", views: "0.6/s 0.6/s 0.12/t", departs: [3] },
    { sun: "behind", views: "1/s 0.6/s 0.12/t", departs: [1, 3] },
  ]), []);
});

test("while the sun is not known, no view is named because of sun and shade on one side, and one is only where it is far darker than views of another side", async () => {
  assert.deepEqual(await faults([
    { sun: "unknown", views: "1/s 0.6/s 1/s", departs: [] },
    { sun: "unknown", views: "0.6/s 0.12/s 0.6/s", departs: [] },
    { sun: "unknown", views: "1/s 1/s 0.12/t", departs: [3] },
    { sun: "unknown", views: "1/s 0.2/s 1/t", departs: [], open: [2] },
    { sun: "unknown", views: "0.6/s 0.12/s 1/t", departs: [], open: [2] },
  ]), []);
});

// --- As in the paid run of 2026-12-16 ------------------------------------------------------------------

/** One plain colour: the median of a part that was compared in that run. */
async function measured(view: string, [r, g, b]: Colour, side?: string): Promise<Region> {
  const image = join(dir, `${(files += 1)}.png`);
  await sharp({ create: { width: 60, height: 40, channels: 3, background: { r, g, b } } }).png().toFile(image);
  return { view, image, box: [0, 0, 1, 1], ...(side ? { side } : {}) };
}

test("timber in the sun and the same timber in the shadow of an overhang, and a white edge beside a brighter one, are differences in light and no mismatch", async () => {
  for (const [one, two] of [[[128, 81, 47], [84, 48, 26]], [[184, 181, 179], [238, 233, 228]]] as [Colour, Colour][]) {
    for (const [side, kind] of [["street side", "sunlight"], [undefined, "lightness"]] as const) {
      const { matches, differences } = await compareElement([await measured("Iso", one, side), await measured("Front", two, side)], BEFORE_THE_STREET);
      assert.equal(matches, true, `${one} and ${two}`);
      assert.deepEqual(differences.map((difference) => ({ kind: difference.kind, mismatch: difference.mismatch })), [{ kind, mismatch: false }]);
    }
  }
});

test("another colour together with another brightness, as a deck in the sun and a bluer one in shade, is a mismatch of colour and a difference in light", async () => {
  const { matches, differences } = await compareElement([await measured("Iso", [112, 109, 103]), await measured("Front", [51, 68, 84])]);
  assert.equal(matches, false);
  assert.deepEqual(differences.map(({ kind, mismatch }) => ({ kind, mismatch })).sort((a, b) => a.kind.localeCompare(b.kind)), [{ kind: "colour", mismatch: true }, { kind: "lightness", mismatch: false }]);
});

// --- Nearly black surfaces, and more than three views --------------------------------------------------

test("two nearly black surfaces with slightly different tints match, also on one side of the building", async () => {
  for (const side of [undefined, "street side"]) {
    const result = await compareElement([await wall("Street", [12, 12, 14], { side }), await wall("From above", [16, 15, 13], { ...ABOVE, side })], BEFORE_THE_STREET);
    assert.deepEqual(result, { matches: true, differences: [] }, String(side));
  }
});

test("two dark surfaces that are plainly of different colours are a mismatch of colour", async () => {
  const result = await compareElement([await wall("Street", [30, 34, 46]), await wall("From above", [62, 28, 22], ABOVE)]);
  assert.deepEqual(result.differences.find(({ kind }) => kind === "colour"), { kind: "colour", mismatch: true, departs: ["From above"] });
});

test("of four views, two against two, one of the two pairs departs, whole", async () => {
  const regions = [await wall("One", BEIGE), await wall("Two", COOL_GREY), await wall("Three", BEIGE, ABOVE), await wall("Four", COOL_GREY, ABOVE)];
  const { matches, differences } = await compareElement(regions);
  assert.equal(matches, false);
  const departs = differences.find(({ kind }) => kind === "colour")?.departs ?? [];
  // Which pair is right cannot be known from the colours; naming a part of a pair would leave a mismatch behind.
  assert.ok(["One,Three", "Four,Two"].includes([...departs].sort().join()), departs.join());
});

test("a drift over three views is a mismatch when the first and the last differ, and one of those two is named, but not all three", async () => {
  const halfway = BEIGE.map((channel, c) => Math.round((channel + NEUTRAL_GREY[c]!) / 2)) as Colour;
  const { matches, differences } = await compareElement([await wall("First", BEIGE), await wall("Middle", halfway, ABOVE), await wall("Last", NEUTRAL_GREY)]);
  assert.equal(matches, false);
  const departs = differences.find(({ kind }) => kind === "colour")?.departs ?? [];
  assert.ok(departs.length < 3 && (departs.includes("First") || departs.includes("Last")), departs.join());
});

test("a side that gets darker over three views, from sun to shade, is a difference in light: the shaded view is named while the sun stands before the side, and the sunlit one is not", async () => {
  const { matches, differences } = await compareElement([await wall("First", BEIGE, street), await wall("Middle", lit(BEIGE, 0.8), { ...ABOVE, ...street }), await wall("Last", IN_SHADE, street)], BEFORE_THE_STREET);
  assert.equal(matches, true);
  const departs = differences.find(({ kind }) => kind === "sunlight")?.departs ?? [];
  assert.ok(departs.includes("Last") && !departs.includes("First"), departs.join());
});

// --- What cannot be compared -------------------------------------------------------------------------

test("fewer than two regions, and a box that is none, are refused", async () => {
  assert.equal(typeof compareElement, "function");
  const one = await wall("Street", BEIGE);
  await assert.rejects(() => compareElement([one]), /two|another/i);
  await assert.rejects(() => compareElement([]), /two|another/i);
  for (const box of [[0.6, 0.4, 0.4, 0.5], [0.4, 0.4, 1.4, 0.5]] as Region["box"][]) {
    await assert.rejects(() => compareElement([one, { ...one, view: "From above", box }]), /box/i);
  }
});
