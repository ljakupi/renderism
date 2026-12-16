// Issue #115 (W25 · Sun control for uploaded images): what the control works out without a browser, in
// apps/web/lib/sun.ts.
//   otherSunLine(views, renders, sun): { text, names } | null   which views' chosen render has another
//     sun: every one of them in `names`. Null while there is no sun or no render.
import assert from "node:assert/strict";
import { test } from "node:test";
import { sun } from "../../../packages/core/test/support/sun.ts";

const { otherSunLine } = await import("../lib/sun.ts");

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
