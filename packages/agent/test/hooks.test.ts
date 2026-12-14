import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { budgetGuard, toolAudit, projectStateBlock, startAgentTurn } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const pre = (tool: string, input: unknown = {}) =>
  ({ hook_event_name: "PreToolUse", tool_name: `mcp__renderism__${tool}`, tool_input: input, tool_use_id: "t1", session_id: "s", transcript_path: "", cwd: "" }) as any;
const opts = { signal: new AbortController().signal };
const decision = (out: any) => out.hookSpecificOutput?.permissionDecision;

test("budget guard: free tools pass, paid tools are denied past the budget, everything stops at zero", async () => {
  const p = core.createProject({ title: "Budget" });
  core.updateProject(p.id, { budgetUsd: 1 });
  const guard = budgetGuard(p.id, { render_final: (input) => (input.size === "4K" ? 0.8 : 0.1) });

  assert.deepEqual(await guard(pre("blender_exec"), "t1", opts), {});
  assert.deepEqual(await guard(pre("render_final", { size: "4K" }), "t1", opts), {});

  core.addCost(p.id, { provider: "anthropic", kind: "agent_turn", amountUsd: 0.5 });
  const denied: any = await guard(pre("render_final", { size: "4K" }), "t1", opts);
  assert.equal(decision(denied), "deny");
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /\$0\.80.*\$0\.50/);
  assert.deepEqual(await guard(pre("render_final", { size: "2K" }), "t1", opts), {});

  core.addCost(p.id, { provider: "gemini", kind: "render", amountUsd: 0.6 });
  assert.equal(decision(await guard(pre("blender_exec"), "t1", opts)), "deny");
  assert.throws(() => startAgentTurn(p.id, "hello"), /budget is used up|ANTHROPIC_API_KEY/);
});

test("tool audit appends one JSON line per call and truncates long input", async () => {
  const p = core.createProject({ title: "Audit" });
  const audit = toolAudit(p.id);
  await audit({ ...pre("blender_exec", { code: "x".repeat(10_000) }), hook_event_name: "PostToolUse", tool_response: {}, duration_ms: 42 }, "t1", opts);
  await audit({ ...pre("blender_preview"), hook_event_name: "PostToolUseFailure", error: "boom" }, "t1", opts);
  const lines = readFileSync(core.resolveInProject(p.id, "logs/agent-tools.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].ok, true);
  assert.equal(lines[0].durationMs, 42);
  assert.ok(lines[0].input.length < 4100);
  assert.equal(lines[1].ok, false);
});

test("project state block lists the facts the agent needs", () => {
  const p = core.createProject({ title: "Casa Uno", buildingType: "house", styleNotes: "warm minimal" });
  core.saveInput(p.id, { filename: "ground.ifc", mime: "", bytes: new Uint8Array(2500) });
  core.saveInput(p.id, { filename: "front view.jpg", mime: "image/jpeg", bytes: new Uint8Array(900) });
  core.saveInput(p.id, { filename: "mood.jpg", mime: "image/jpeg", bytes: new Uint8Array(900), kind: "reference" });
  let block = projectStateBlock(p.id);
  assert.match(block, /^<project_state>\ntitle: Casa Uno\nstart: not chosen\n/);
  assert.match(block, /building type: house/);
  assert.match(block, /scene file: none/);
  // Issue #39: the views are listed as the shot list, each by its name with its file (packages/agent/test/shot-list.test.ts).
  assert.match(block, /^.*Front view.*inputs\/[0-9a-f]{8}-front_view\.jpg.*$|^.*inputs\/[0-9a-f]{8}-front_view\.jpg.*Front view.*$/m);
  assert.match(block, /style references \(other buildings, look only\):\n  - inputs\/[0-9a-f]{8}-mood\.jpg/);
  assert.match(block, /model and CAD files \(cannot be opened yet\):\n  - inputs\/[0-9a-f]{8}-ground\.ifc \(3 kB\)/);
  assert.match(block, /render brief, scene: not written yet/);
  assert.match(block, /renders so far: none/);
  assert.match(block, /\$0\.00 spent of \$25\.00/);
  assert.ok(!block.includes("description:"));

  core.updateProject(p.id, { startMode: "existing", briefLook: "low warm sun" });
  core.addArtifact({ projectId: p.id, kind: "render", relPath: "renders/a1.png", meta: { source: "inputs/x-front.jpg", structure: 0.5 } });
  core.addArtifact({ projectId: p.id, kind: "render", relPath: "renders/a2.png", meta: { source: "inputs/x-front.jpg", structure: 0.76, final: true, hires: {} } });
  block = projectStateBlock(p.id);
  assert.match(block, /start: existing/);
  assert.match(block, /render brief, look: low warm sun/);
  assert.match(block, /of inputs\/x-front\.jpg: 2 attempts; chosen renders\/a2\.png \(structure 0\.76\), the user has downloaded its 4K version/);
});

test("a turn's cost comes from its own token usage", async () => {
  const { usageCost } = await import("../src/session.ts");
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  // Two requests measured against the SDK's own figures (0.032984, then 0.005636 more), with
  // one-hour cache writes.
  const first = { input_tokens: 2, cache_creation_input_tokens: 4112, cache_read_input_tokens: 0, output_tokens: 4,
    cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 4112 } };
  const second = { input_tokens: 4, cache_creation_input_tokens: 607, cache_read_input_tokens: 3520, output_tokens: 3,
    cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 607 } };
  near(usageCost([first]), 0.032984);
  near(usageCost([first, second]), 0.03862);
  // Five-minute cache writes, and a record without the breakdown.
  near(usageCost([{ input_tokens: 2, cache_creation_input_tokens: 7581, output_tokens: 148,
    cache_creation: { ephemeral_5m_input_tokens: 7581, ephemeral_1h_input_tokens: 0 } }]), 0.040873);
  near(usageCost([{ cache_creation_input_tokens: 1000 }]), 0.005);
  assert.equal(usageCost([]), 0);
  assert.equal(usageCost([{ output_tokens: null }]), 0);
});

test("output tokens reported at the end of a reply are counted", async () => {
  const { mergeUsage, usageCost } = await import("../src/session.ts");
  // One reply of a real run: the report at its start has the input side and one output token,
  // the report at its end has the output (1,804 tokens, thinking included).
  const start = { input_tokens: 2, cache_creation_input_tokens: 6458, cache_read_input_tokens: 9293, output_tokens: 1,
    cache_creation: { ephemeral_5m_input_tokens: 6458, ephemeral_1h_input_tokens: 0 } };
  const end = { output_tokens: 1804 };
  const whole = mergeUsage(start, end);
  assert.deepEqual([whole.input_tokens, whole.output_tokens, whole.cache_read_input_tokens, whole.cache_creation.ephemeral_5m_input_tokens], [2, 1804, 9293, 6458]);
  assert.ok(Math.abs(usageCost([whole]) - 0.0702366) < 1e-9, String(usageCost([whole])));
  // A repeated early report must not undo the final one.
  assert.equal(mergeUsage(whole, start).output_tokens, 1804);
  assert.deepEqual(mergeUsage(undefined, start), start);
});
