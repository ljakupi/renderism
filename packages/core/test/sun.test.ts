// Issue #115 (W25 · Sun control for uploaded images): the stored sun, and the sun in the words of each
// view. The contract is in support/sun.ts. Also, in @renderism/core/estimates:
//   newSunEstimate(history, views): RequestEstimate   the price before the click: the app's estimate for
//     rendering one view (estimateFrom for 1, the assistant's work and the image together), times the views.
//   findSidesLimit(history, views): number   the most that finding the sides of the building may cost, in
//     whole cents: the upper end of the estimate for as many views, and never more than TURN_CAP_USD. The
//     button states it and the turn is paused at it (apps/web/test/sun-limit.test.ts).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { SIDES, sidesOf, storedIn, storedSun, sun, sunOf, sunRead, WHY, type BuildingSides, type SunRead } from "./support/sun.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-sun-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
const estimates = await import("../src/estimates.ts");
const api = sunOf(core);
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const sides = sidesOf("street.jpg", "garden.jpg", "corner.jpg");
const view = (name: string, group: "exterior" | "interior" | null = "exterior") => ({ relPath: `${name}.jpg`, group });

function project() {
  const { id } = core.createProject({ title: "Sun" });
  for (const filename of ["street.jpg", "garden.jpg", "corner.jpg"]) core.saveInput(id, { filename, mime: "image/jpeg", bytes: Buffer.from(filename), kind: "snapshot", size: { width: 1480, height: 740 } });
  const [street, garden, corner] = core.listViews(id).map((each) => each.relPath);
  return { id, sides: sidesOf(street!, garden!, corner!) };
}

// --- Stored ---------------------------------------------------------------------------------------

test("the sun with its explanation is stored per project and survives a restart; a project without one has none", () => {
  const [made, other] = [project(), project()];
  assert.deepEqual([storedIn(core, made.id).sun, storedIn(core, made.id).sides], [null, null]);
  api.setSides(made.id, made.sides);
  api.setSides(other.id, other.sides);
  api.setSun(made.id, sunRead(45, { height: 12.5, light: "soft" }));
  core.closeDb();
  assert.deepEqual(storedIn(core, made.id).sun, { direction: 45, height: 12.5, light: "soft", why: WHY, lightBy: "assistant" });
  assert.deepEqual(storedIn(core, made.id).sides, made.sides);
  assert.equal(storedIn(core, other.id).sun, null);
});

test("a sun without an explanation is refused with a sentence that asks for one, and the sun before stays", () => {
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sunRead(90));
  for (const refused of [sun(10) as SunRead, sunRead(10, { why: "" }), sunRead(10, { why: "  \n " })]) {
    assert.throws(() => api.setSun(made.id, refused), /\bwhy\b|expla|reason/i, JSON.stringify(refused));
  }
  assert.deepEqual(storedIn(core, made.id).sun, storedSun(90));
});

test("an explanation of 300 characters is taken, and a longer one is refused with a sentence that says how long it may be", () => {
  const made = project();
  api.setSides(made.id, made.sides);
  const longest = "a".repeat(300);
  assert.equal(api.setSun(made.id, sunRead(90, { why: longest })).sun?.why, longest);
  assert.throws(() => api.setSun(made.id, sunRead(10, { why: `${longest}a` })), /\b300\b/);
  assert.deepEqual(storedIn(core, made.id).sun, storedSun(90, { why: longest }));
});

test("the user's choice of light is stored and keeps the direction, the height and the explanation, also after a restart", () => {
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sunRead(45, { height: 33 }));
  for (const light of ["overcast", "soft", "clear"] as const) {
    assert.deepEqual(api.setLight(made.id, light).sun, storedSun(45, { height: 33, light, lightBy: "user" }));
  }
  core.closeDb();
  assert.deepEqual(storedIn(core, made.id).sun, storedSun(45, { height: 33, light: "clear", lightBy: "user" }));
});

test("the assistant changes its whole sun until the user chooses the light, and afterwards the direction, the height and the explanation but not the light", () => {
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sunRead(45));
  assert.deepEqual(api.setSun(made.id, sunRead(90, { light: "soft" })).sun, storedSun(90, { light: "soft" }));
  api.setLight(made.id, "soft"); // the light it has already: now it is the user's
  const why = "The right face is the lightest, so the sun stands before it.";
  assert.deepEqual(api.setSun(made.id, sunRead(200, { height: 60, light: "clear", why })).sun, storedSun(200, { height: 60, light: "soft", why, lightBy: "user" }));
});

test("a direction, a height or a light outside its range is refused with a sentence, the ends of the range are taken, and the sun before stays", () => {
  const made = project();
  api.setSides(made.id, made.sides);
  for (const [direction, rest] of [[0, { height: 0 }], [359.5, { height: 90, light: "overcast" }]] as const) assert.deepEqual(api.setSun(made.id, sunRead(direction, rest)).sun, storedSun(direction, rest));
  const before = storedIn(core, made.id).sun;
  const sentence = (error: Error) => error.message.trim().length > 10;
  for (const refused of [sunRead(-1), sunRead(360), sunRead(Number.NaN), sunRead(10, { height: -1 }), sunRead(10, { height: 91 }), sunRead(10, { light: "night" as never })]) {
    assert.throws(() => api.setSun(made.id, refused), sentence, JSON.stringify(refused));
  }
  assert.throws(() => api.setLight(made.id, "night" as never), /\blight\b/i);
  assert.deepEqual(storedIn(core, made.id).sun, before);
});

test("a sun without known sides of the building is refused, and so is a light without a sun: there is nothing to set it against", () => {
  const { id, sides } = project();
  assert.throws(() => api.setSun(id, sunRead(0)), /sides?\b/i);
  api.setSides(id, sides);
  assert.throws(() => api.setLight(id, "soft"), /\bsun\b/i);
  assert.equal(storedIn(core, id).sun, null);
});

test("sides that do not fit together are refused and nothing is stored: none at all, a name twice, a camera that shows an unknown side or belongs to no view", () => {
  const { id, sides: good } = project();
  const camera = good.cameras[0]!;
  for (const refused of [
    { ...good, sides: [], cameras: [] }, { ...good, sides: [...SIDES, SIDES[0]!] }, { ...good, cameras: [{ ...camera, shows: ["river side"] }] },
    { ...good, cameras: [{ ...camera, view: "inputs/none.jpg" }] }, { ...good, cameras: [{ ...camera, looks: 400 }] },
  ]) assert.throws(() => api.setSides(id, refused), (error: Error) => error.message.trim().length > 10, JSON.stringify(refused));
  assert.equal(storedIn(core, id).sides, null);
});

test("choosing a light makes no job, no render, no charge and no message, and open pages are told of it", () => {
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sunRead(30));
  const events: { type: string; project?: unknown }[] = [];
  const stop = core.subscribe(made.id, (event) => void events.push(event));
  for (const light of ["soft", "clear", "overcast"] as const) api.setLight(made.id, light);
  stop();
  assert.deepEqual([core.listJobs(made.id), core.listArtifacts(made.id), core.listMessages(made.id)], [[], [], []]);
  assert.equal(core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === made.id).length, 0);
  assert.deepEqual([...new Set(events.map((event) => event.type))], ["project.updated"]);
  assert.equal((events.at(-1)!.project as { sun: { light: string } }).sun.light, "overcast");
});

// --- In words ---------------------------------------------------------------------------------------

test("for a sun between the street and the car park, the views of the front, the back and a corner say which sides are lit and where the light comes from", () => {
  const [front, back, corner] = ["street", "garden", "corner"].map((name) => api.sunInView(sun(45), sides, view(name)));
  assert.match(front!, /street side is lit/);
  assert.match(front!, /\bleft\b/);
  assert.match(front!, /behind the camera/);
  assert.match(back!, /garden side is in shade/);
  assert.match(back!, /\bright\b/);
  assert.match(back!, /towards the camera/);
  assert.match(corner!, /street side is lit/);
  assert.match(corner!, /neighbour side is in shade/);
  assert.match(corner!, /\bleft\b/);
  for (const text of [front!, back!, corner!]) {
    assert.doesNotMatch(text, /(garden|neighbour) side is lit|(street|car park) side is in shade/, "no side is said to be what it is not");
    assert.ok(text.includes(api.sunName(sun(45), sides)), "the same sun is named in every view");
  }
});

// The camera stands in the street and looks at the building, so its left is the car park side.
for (const [direction, said] of [
  [0, ["behind the camera"]], [45, ["behind the camera", "left"]], [90, ["left"]], [135, ["left", "towards the camera"]],
  [180, ["towards the camera"]], [225, ["right", "towards the camera"]], [270, ["right"]], [315, ["behind the camera", "right"]],
] as [number, string[]][]) {
  test(`seen from the street, a sun at ${direction} degrees comes from: ${said.join(", ")}, and from nowhere else`, () => {
    const text = api.sunInView(sun(direction), sides, view("street"));
    assert.deepEqual(["behind the camera", "left", "right", "towards the camera"].filter((words) => new RegExp(`\\b${words}\\b`).test(text)).sort(), said.sort(), text);
  });
}

test("a side is lit while the sun stands before it and in shade once the sun is behind it, on both sides of the edge and across zero", () => {
  for (const direction of [80, 280, 350]) assert.match(api.sunInView(sun(direction), sides, view("street")), /street side is lit/, `${direction}`);
  for (const direction of [100, 260]) assert.match(api.sunInView(sun(direction), sides, view("street")), /street side is in shade/, `${direction}`);
});

test("inside, the sun comes through the windows the view shows when it stands before them, and else there is no direct sun", () => {
  const room: BuildingSides = { sides: [{ name: "balcony side", faces: 0 }, { name: "courtyard side", faces: 180 }], cameras: [{ view: "living.jpg", looks: 0, shows: ["balcony side"] }], north: null };
  for (const direction of [0, 80, 280]) {
    const text = api.sunInView(sun(direction), room, view("living", "interior"));
    assert.match(text, /through the windows?\b/i, `${direction}: ${text}`);
    assert.ok(text.includes("balcony side"), text);
    assert.doesNotMatch(text, /no direct sun/i);
  }
  for (const direction of [100, 180, 260]) assert.match(api.sunInView(sun(direction), room, view("living", "interior")), /no direct sun/i, `${direction}`);
  assert.match(api.sunInView(sun(0), room, view("living", "interior")), /towards the camera/);
  assert.doesNotMatch(api.sunInView(sun(0), room, view("living", "interior")), /fa[cç]ade|exterior| is lit/i, "nothing about the outside of a building");
});

test("the height and the light are said: low, high and between read differently, and so do clear, soft and overcast", () => {
  const at = (height: number) => api.sunInView(sun(0, { height }), sides, view("street"));
  assert.match(at(10), /\blow\b/i);
  assert.match(at(75), /\bhigh\b/i);
  assert.equal(new Set([at(10), at(40), at(75)]).size, 3);
  for (const light of ["clear", "soft", "overcast"] as const) assert.match(api.sunInView(sun(0, { light }), sides, view("street")), new RegExp(`\\b${light}\\b`, "i"));
});

test("under an overcast sky no side is said to be lit or in shade", () => {
  for (const name of ["street", "garden", "corner"]) assert.doesNotMatch(api.sunInView(sun(45, { light: "overcast" }), sides, view(name)), /side is (lit|in shade)/);
});

test("a view the map has no camera for is told the sun against the building, and nothing about its frame or its sides", () => {
  const text = api.sunInView(sun(0), sides, view("new-view"));
  assert.ok(text.includes(api.sunName(sun(0), sides)));
  assert.doesNotMatch(text, /\b(left|right)\b|the camera|side is (lit|in shade)/);
});

test("the sun is named by the side it comes from, or by both between two, and by compass names only when the user has said where north is", () => {
  const COMPASS = /\b(north|south|east|west)/i;
  assert.match(api.sunName(sun(0), sides), /street side/);
  assert.doesNotMatch(api.sunName(sun(0), sides), /(car park|garden|neighbour) side/);
  const between = api.sunName(sun(315), sides);
  assert.ok(between.includes("street side") && between.includes("neighbour side"), between);
  for (const direction of [0, 45, 200]) assert.doesNotMatch(api.sunName(sun(direction), sides), COMPASS);
  const withNorth = { ...sides, north: 180 }; // the garden is to the north, so the street to the south and the car park to the west
  assert.match(api.sunName(sun(0), withNorth), /\bsouth\b(?!-)/i);
  assert.match(api.sunName(sun(45), withNorth), /south-west/i);
  assert.match(api.sunName(sun(90), withNorth), /(?<!-)\bwest\b/i);
});

const ALL_ROUND = Array.from({ length: 72 }, (_, i) => i * 5);
/** How far `to` lies clockwise of `from`, 0 to 360. */
const clockwise = (from: number, to: number) => (to - from + 360) % 360;
const apart = (a: number, b: number) => Math.min(clockwise(a, b), clockwise(b, a));
for (const [what, ...faces] of [
  ["one side", 0], ["one side that faces another way", 250], ["two opposite sides", 0, 180], ["two opposite sides, turned", 90, 270],
  ["two sides close together", 0, 40], ["two sides close together, across zero", 340, 20], ["three sides", 0, 90, 180],
] as [string, ...number[]][]) {
  const known: BuildingSides = { sides: faces.map((facing, i) => ({ name: `${["street", "garden", "courtyard"][i]} side`, faces: facing })), cameras: [], north: null };
  const facesOf = (name: string) => known.sides.find((side) => side.name === name)!.faces;
  const named = (text: string) => known.sides.filter((side) => text.includes(side.name));

  test(`with ${what} known, suns more than an eighth of a turn apart have different names, all around the circle`, () => {
    const names = ALL_ROUND.map((direction) => ({ direction, name: api.sunName(sun(direction), known) }));
    const shared = names.flatMap((a) => names.filter((b) => a.direction < b.direction && apart(a.direction, b.direction) > 45 && a.name === b.name).map((b) => `${a.direction} and ${b.direction}: ${a.name}`));
    assert.deepEqual(shared, []);
  });

  test(`with ${what} known, the name says rightly where the sun stands from the sides it names, all around the circle`, () => {
    const wrong = ALL_ROUND.filter((direction) => {
      const name = api.sunName(sun(direction), known);
      const turns = [...name.matchAll(/(?:(\d+)° )?\b(anticlockwise|clockwise) (?:of|from) the (\w+ side)/g)];
      if (turns.length) {
        return !turns.every(([, degrees, way, side]) => {
          const round = way === "clockwise" ? clockwise(facesOf(side!), direction) : clockwise(direction, facesOf(side!));
          return round > 0 && round <= 180 && (degrees === undefined || Math.abs(round - Number(degrees)) <= 5);
        });
      }
      const sides = named(name);
      if (/\bopposite\b/.test(name)) return !(sides.length === 1 && apart(sides[0]!.faces, direction) > 150);
      if (sides.length === 1) return apart(sides[0]!.faces, direction) > 45;
      const [a, b] = sides;
      return !(a && b && apart(a.faces, b.faces) < 180 && apart(a.faces, direction) + apart(b.faces, direction) === apart(a.faces, b.faces));
    });
    assert.deepEqual(wrong.map((direction) => `${direction}: ${api.sunName(sun(direction), known)}`), []);
  });
}

// --- Versions with another sun -----------------------------------------------------------------------

test("the app knows which views were rendered with another sun: by each view's chosen render, without those left out or not rendered", () => {
  const views = ["a", "b", "c", "d", "e"].map((name) => ({ relPath: name, included: name !== "d" }));
  const render = (source: string, made?: object, meta: object = {}) => ({ kind: "render", meta: { source, ...(made ? { sun: { ...made, name: "a sun" } } : {}), ...meta } });
  const renders = [
    render("a", sun(90)), render("a", sun(0)), // newest first: the new sun
    render("b", sun(90)), render("b", sun(0), { final: true }), // the user went back to the old one
    render("c"), // from before there was a sun
    render("d", sun(0)),
  ];
  const other = (now: ReturnType<typeof sun> | null) => api.viewsWithOtherSun(views, renders, now).map((each) => each.relPath);
  assert.deepEqual(other(sun(90)), ["b", "c"]);
  assert.deepEqual(other(storedSun(90, { why: "Another reason.", lightBy: "user" })), ["b", "c"], "the explanation and who chose the light are no difference");
  assert.deepEqual(other(sun(91)), ["a", "b", "c"], "a degree further is another sun");
  assert.deepEqual(other(sun(90, { height: 60 })), ["a", "b", "c"], "another height is another sun");
  assert.deepEqual(other(sun(90, { light: "soft" })), ["a", "b", "c"], "and so is another light");
  assert.deepEqual(other(null), [], "without a sun there is nothing to differ from");
});

// --- The price before the click ------------------------------------------------------------------------

test("the estimate is the number of views times the app's current estimate per render, and changes with the number of views", () => {
  const { estimateFrom, newSunEstimate } = estimates as unknown as typeof estimates & { newSunEstimate: typeof estimates.estimateFrom };
  const measured = { 1: { lowUsd: 0.31, usd: 0.4, highUsd: 0.52, basis: "history" }, 3: { lowUsd: 5, usd: 6, highUsd: 7, basis: "history" } } as const;
  for (const history of [{}, measured]) {
    const one = estimateFrom(history, 1);
    for (const views of [0, 1, 2, 3, 12]) {
      const total = newSunEstimate(history, views);
      for (const key of ["lowUsd", "usd", "highUsd"] as const) assert.ok(Math.abs(total[key] - views * one[key]) < 1e-9, `${key} of ${views} views: ${total[key]}`);
      assert.equal(total.basis, one.basis);
    }
  }
});

test("what finding the sides may cost is one figure in whole cents: the upper end for as many views, never more than a turn may spend", () => {
  const { findSidesLimit, TURN_CAP_USD } = estimates as unknown as typeof estimates & { findSidesLimit: (history: object, views: number) => number };
  const limit = (highUsd: number) => findSidesLimit({ 1: { lowUsd: 0.1, usd: 0.2, highUsd, basis: "history" } }, 1);
  assert.equal(findSidesLimit({}, 1), 1.2);
  assert.equal(limit(0.53), 0.53);
  const uneven = limit(0.52494);
  assert.ok(Math.abs(uneven * 100 - Math.round(uneven * 100)) < 1e-9 && Math.abs(uneven - 0.52494) < 0.01, `the page writes it in cents, so it is in cents: ${uneven}`);
  assert.deepEqual([limit(9), findSidesLimit({}, 12)], [TURN_CAP_USD, TURN_CAP_USD]);
});
