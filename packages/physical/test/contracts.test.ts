// Issue #155 (M6 · The Mitsuba worker): the request and result schemas (zod, in packages/physical) are
// added to M1's contract generation, so `corepack pnpm contracts` writes contracts/worker/.
//
// The contract these tests use for what goes over the worker's socket (one JSON object per line, as
// the Blender worker): { id: integer, method: "render" | "status" | "shutdown", params?: object }.
// mitsuba-request.schema.json describes such a line. The params of `render` are the client's request
// (see client-refusals.test.ts) plus two absolute folders the client resolved: `sceneFolder` (the
// revision's scenes/<revision>/) and `outputFolder` (the attempt folder the worker writes into).
// The worker answers one line, { id, result } or { id, error }. mitsuba-result.schema.json
// describes passes.json.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { renderLine, ROOT } from "./support/physical.ts";

const FILES = ["contracts/worker/mitsuba-request.schema.json", "contracts/worker/mitsuba-result.schema.json"];
const loadScript = () => import("../../scene/scripts/contracts.ts");
const committed = (file: string) => z.fromJSONSchema(JSON.parse(readFileSync(join(ROOT, file), "utf8")));

test("the contracts script generates contracts/worker/mitsuba-request.schema.json and mitsuba-result.schema.json, and the committed files equal what it generates", async () => {
  const { generateContracts } = await loadScript();
  const generated: Record<string, string> = await generateContracts();
  for (const file of FILES) {
    assert.ok(file in generated, `the contracts script generates ${file}`);
    assert.ok(existsSync(join(ROOT, file)), `${file} is committed`);
    assert.equal(readFileSync(join(ROOT, file), "utf8"), generated[file], `${file} differs from what \`corepack pnpm contracts\` generates; run it and commit the result`);
  }
});

test("the committed request schema accepts a render line with its resolved folders, and the status and shutdown lines", () => {
  const schema = committed(FILES[0]!);
  const line = renderLine();
  const parsed = schema.safeParse(line);
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues?.slice(0, 3)));
  const perspective = renderLine({ camera: { projection: "perspective", position: [0, 0, 0], target: [0, 1, 0], up: [0, 0, 1], fovDeg: 90, fovAxis: "vertical", shift: [0.125, -0.125] } });
  assert.ok(schema.safeParse(perspective).success, "a perspective camera with a shift");
  assert.ok(schema.safeParse({ id: 2, method: "status" }).success || schema.safeParse({ id: 2, method: "status", params: {} }).success, "status");
  assert.ok(schema.safeParse({ id: 3, method: "shutdown" }).success || schema.safeParse({ id: 3, method: "shutdown", params: {} }).success, "shutdown");
});

test("the committed request schema refuses an unknown field, a wrong type, an unknown method and spp outside 1–4096", () => {
  const schema = committed(FILES[0]!);
  const line = renderLine();
  assert.equal(schema.safeParse({ ...line, params: { ...line.params, xml: "<scene/>" } }).success, false, "an unknown field");
  assert.equal(schema.safeParse(renderLine({ spp: "64" })).success, false, "spp as text");
  assert.equal(schema.safeParse(renderLine({ spp: 0 })).success, false, "spp 0");
  assert.equal(schema.safeParse(renderLine({ spp: 4097 })).success, false, "spp 4097");
  assert.equal(schema.safeParse(renderLine({ integrator: "volpath" })).success, false, "an integrator outside the list");
  assert.equal(schema.safeParse({ ...line, method: "exec" }).success, false, "an unknown method");
});
