// Issue #115 (W25 · Sun control for uploaded images): what the control works out without a browser, in
// apps/web/lib/sun.ts.
//   directionForKey(key, direction): number | null   where an arrow key or Page Up and Page Down move the
//     sun: Right and Up further round, Left and Down back, around the building without an end. Null for a
//     key that does not move it.
//   SUN_STEP, HIGHEST_SUN: the step and the upper end of the height; the keys of the height are the
//     browser's own (e2e/sun.spec.ts).
//   otherSunLine(views, renders, sun): { text, names } | null   which views' chosen render has another
//     sun: every one of them in `names`. Null while there is no sun or no render.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { sidesOf, sun, sunOf } from "../../../packages/core/test/support/sun.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-sun-control-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { directionForKey, HIGHEST_SUN, otherSunLine, SUN_STEP } = await import("../lib/sun.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const last = 360 - SUN_STEP;
for (const [key, from, to] of [
  ["ArrowRight", 90, 90 + SUN_STEP], ["ArrowUp", 90, 90 + SUN_STEP], ["ArrowLeft", 90, 90 - SUN_STEP], ["ArrowDown", 90, 90 - SUN_STEP],
  ["ArrowRight", last, 0], ["ArrowUp", last, 0], ["ArrowLeft", 0, last], ["ArrowDown", 0, last],
] as const) {
  test(`${key} moves the sun from ${from} to ${to} degrees`, () => assert.equal(directionForKey(key, from), to));
}

test("Page Up and Page Down move the sun further than an arrow, across zero too, and back to where it was", () => {
  for (const from of [0, 90, last]) {
    const up = directionForKey("PageUp", from)!;
    assert.ok(up >= 0 && up < 360, `${from}: ${up}`);
    assert.ok((up - from + 360) % 360 > SUN_STEP && (up - from + 360) % 360 < 180, `${from}: ${up}`);
    assert.equal(directionForKey("PageDown", up), from);
  }
});

test("a sun between two steps is moved the way the key says, never out of the range the server takes", () => {
  for (const from of [0.4, 12.5, 177, 358, 359.9]) {
    for (const [key, sign] of [["ArrowRight", 1], ["ArrowLeft", -1]] as const) {
      const to = directionForKey(key, from)!;
      assert.ok(to >= 0 && to < 360, `${key} from ${from}: ${to}`);
      const moved = (sign * (to - from) + 720) % 360;
      assert.ok(moved > 0 && moved <= 2 * SUN_STEP, `${key} from ${from}: ${to}`);
    }
  }
});

test("other keys leave the sun where it is", () => {
  for (const key of ["Tab", "Enter", " ", "a", "Escape"]) assert.equal(directionForKey(key, 90), null, key);
});

test("both ends of the height are reached in whole steps and are heights the server takes", () => {
  assert.equal(HIGHEST_SUN % SUN_STEP, 0);
  const { id } = core.createProject({ title: "Sun" });
  core.saveInput(id, { filename: "street.jpg", mime: "image/jpeg", bytes: Buffer.from("x"), kind: "snapshot", size: { width: 1480, height: 740 } });
  const { sides, cameras, north } = sidesOf(core.listViews(id)[0]!.relPath, "", "");
  const api = sunOf(core);
  api.setSides(id, { sides, cameras: cameras.slice(0, 1), north });
  for (const height of [0, HIGHEST_SUN]) assert.equal(api.setSun(id, sun(0, { height })).sun?.height, height);
});

test("the views named as having another sun are those whose chosen render has one, or none on record; not those left out or not rendered", () => {
  const views = ["Entrance", "Terrace", "Driveway", "Roof", "Hall"].map((name) => ({ name, relPath: name, included: name !== "Roof" })) as never[];
  const render = (source: string, made?: object, meta: object = {}) => ({ kind: "render", meta: { source, ...(made ? { sun: { ...made, name: "a sun" } } : {}), ...meta } });
  const renders = [
    render("Entrance", sun(90)), render("Entrance", sun(0)), // newest first
    render("Terrace", sun(90)), render("Terrace", sun(0), { final: true }),
    render("Driveway"), render("Roof", sun(0)),
  ] as never[];
  const line = otherSunLine(views, renders, sun(90))!;
  const named = (text: string) => ["Entrance", "Terrace", "Driveway", "Roof", "Hall"].filter((name) => text.includes(name));
  assert.deepEqual(named(line.names), ["Terrace", "Driveway"]);
  assert.deepEqual(named(line.text), ["Terrace", "Driveway"]);

  const same = otherSunLine(views.slice(0, 1), renders, sun(90));
  assert.deepEqual(named(`${same?.text} ${same?.names}`), [], "nothing to name while every render has this sun");
  assert.equal(otherSunLine(views, renders, null), null);
  assert.equal(otherSunLine(views, [], sun(90)), null);
});

test("with many views on another sun, every one of them can still be read", () => {
  const all = Array.from({ length: 9 }, (_, i) => `Camera ${i + 1}`);
  const views = all.map((name) => ({ name, relPath: name, included: true })) as never[];
  const renders = all.map((source) => ({ kind: "render", meta: { source } })) as never[];
  const { names } = otherSunLine(views, renders, sun(0))!;
  for (const name of all) assert.ok(names.includes(name), name);
});
