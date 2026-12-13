// Issue #60: Render, one view. The rail of the Render phase gains the tools One view needs (the
// decisions of the shell are pure, in lib/phases.ts):
//   - "Compare with the original" (already there) puts the original and the render in one frame;
//   - zooming: a tool and keys "to zoom in and out and to fit". The contract: phaseTools("render")
//     holds one tool whose name starts with "Zoom in", one with "Zoom out" and one with "Fit" (or
//     "Zoom to fit"), each with its own single key, as every tool has (test/phases.test.ts);
//   - Download (already there) saves the working-size file of the version shown.
// The browser tests in e2e/one-view.spec.ts use these tools from the rail and by their keys.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-one-view-tools-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
// Loaded per test, so that while the module is missing each test fails on its own instead of the file not loading.
const phases = import("../lib/phases.ts");
phases.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const ROLES = [
  ["compare", /^compare\b/i],
  ["zoom in", /^zoom in\b/i],
  ["zoom out", /^zoom out\b/i],
  ["fit", /^(zoom to )?fit\b/i],
  ["download", /^download\b/i],
] as const;

test("rail: Render has exactly one tool each to compare, zoom in, zoom out, fit and download", async () => {
  const { phaseTools } = await phases;
  const names = phaseTools("render").map((tool) => tool.name);
  for (const [role, pattern] of ROLES) {
    assert.equal(names.filter((name) => pattern.test(name)).length, 1, `one ${role} tool in Render: ${names.join(", ")}`);
  }
});

test("rail: the keys of compare, zoom in, zoom out and fit are each a single key, and none is an arrow key (arrows move between views and versions)", async () => {
  const { phaseTools, toolForKey } = await phases;
  const tools = phaseTools("render");
  for (const [role, pattern] of ROLES) {
    const tool = tools.find((candidate) => pattern.test(candidate.name));
    assert.ok(tool, `a ${role} tool`);
    assert.equal(tool.shortcut.length, 1, `${tool.name}: "${tool.shortcut}"`);
    assert.equal(toolForKey("render", tool.shortcut)?.name, tool.name, `${tool.name} is the tool its key stands for`);
  }
  for (const arrow of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
    assert.equal(toolForKey("render", arrow), undefined, `${arrow} is not a tool's key`);
  }
});

test("rail (regression guard): the zoom tools belong to Render only; Model, Look and Deliver do not list them", async () => {
  const { phaseTools } = await phases;
  for (const phase of ["model", "look", "deliver"] as const) {
    const names = phaseTools(phase).map((tool) => tool.name);
    assert.deepEqual(names.filter((name) => /zoom|^fit\b/i.test(name)), [], `${phase}: ${names.join(", ")}`);
  }
});
