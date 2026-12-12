import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderify-core-"));
process.env.RENDERIFY_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

test("projects: create, list, update, delete with folder", () => {
  const p = core.createProject({ title: "  Villa A  ", description: "test" });
  assert.equal(p.title, "Villa A");
  assert.equal(p.stage, "upload");
  assert.ok(existsSync(join(core.projectDir(p.id), "inputs")));
  assert.equal(core.listProjects().length, 1);
  assert.equal(core.updateProject(p.id, { stage: "model", budgetUsd: 10 }).stage, "model");
  assert.throws(() => core.updateProject(p.id, { stage: "nope" as any }));
  assert.throws(() => core.createProject({ title: "" }));
  core.deleteProject(p.id);
  assert.equal(core.listProjects().length, 0);
  assert.ok(!existsSync(core.projectDir(p.id)));
});

test("paths: a relative path cannot leave the project folder", () => {
  const p = core.createProject({ title: "Paths" });
  assert.ok(core.resolveInProject(p.id, "inputs/a.png").startsWith(core.projectDir(p.id)));
  assert.throws(() => core.resolveInProject(p.id, "../other/secret"));
  assert.throws(() => core.resolveInProject(p.id, "/etc/passwd"));
  assert.throws(() => core.resolveInProject(p.id, "inputs/../../x"));
  assert.throws(() => core.projectDir("../x"));
});

test("inputs: saved under the project with a safe name and a guessed kind", () => {
  const p = core.createProject({ title: "Inputs" });
  const input = core.saveInput(p.id, { filename: "../../Ground floor (final).IFC", mime: "application/x-step", bytes: new TextEncoder().encode("ISO-10303") });
  assert.equal(input.kind, "model_3d");
  assert.match(input.relPath, /^inputs\/[0-9a-f]{8}-[\w.\-]+$/);
  assert.equal(readFileSync(core.resolveInProject(p.id, input.relPath), "utf8"), "ISO-10303");
  assert.equal(core.guessInputKind("plan.pdf"), "floor_plan");
  assert.equal(core.guessInputKind("site.dwg"), "cad");
  assert.equal(core.setInputKind(input.id, "reference").kind, "reference");
  core.deleteInput(input.id);
  assert.equal(core.listInputs(p.id).length, 0);
  assert.ok(!existsSync(core.resolveInProject(p.id, input.relPath)));
});

test("jobs: run in lane order, report progress, events, failure and cancel", async () => {
  const p = core.createProject({ title: "Jobs" });
  const events: string[] = [];
  const off = core.subscribe(p.id, (e) => e.type === "job.updated" && events.push(`${e.job.type}:${e.job.status}`));
  const order: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  core.registerJobHandler("t.slow", async (job, ctx) => {
    order.push("slow:start");
    ctx.progress(0.5, "halfway");
    await gate;
    order.push("slow:end");
    return { echo: (job.payload as any).n };
  });
  core.registerJobHandler("t.fast", async () => { order.push("fast"); return 2; });
  core.registerJobHandler("t.bad", async () => { throw new Error("boom"); });
  core.registerJobHandler("t.wait", (_job, ctx) => new Promise((_, reject) => ctx.signal.addEventListener("abort", () => reject(new Error("aborted")))));

  const slow = core.enqueueJob({ projectId: p.id, type: "t.slow", payload: { n: 7 } });
  const fast = core.enqueueJob({ projectId: p.id, type: "t.fast" });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(core.getJob(slow.id)!.status, "running");
  assert.equal(core.getJob(slow.id)!.message, "halfway");
  assert.equal(core.getJob(fast.id)!.status, "queued");
  release();
  assert.deepEqual((await core.waitForJob(slow.id)).result, { echo: 7 });
  assert.equal((await core.waitForJob(fast.id)).result, 2);
  assert.deepEqual(order, ["slow:start", "slow:end", "fast"]);

  await assert.rejects(core.runJob({ projectId: p.id, type: "t.bad" }), /boom/);
  assert.throws(() => core.enqueueJob({ projectId: p.id, type: "t.unknown" }), /no handler/);

  const waiting = core.enqueueJob({ projectId: p.id, type: "t.wait" });
  const queued = core.enqueueJob({ projectId: p.id, type: "t.fast" });
  await new Promise((r) => setTimeout(r, 20));
  core.cancelJob(queued.id);
  core.cancelJob(waiting.id);
  assert.equal((await core.waitForJob(waiting.id)).status, "canceled");
  assert.equal(core.getJob(queued.id)!.status, "canceled");
  off();
  assert.ok(events.includes("t.slow:running") && events.includes("t.slow:succeeded") && events.includes("t.bad:failed"));
});

test("cost ledger and budget check", () => {
  const p = core.createProject({ title: "Cost" });
  core.updateProject(p.id, { budgetUsd: 1 });
  assert.deepEqual(core.costSummary(p.id), { spentUsd: 0, budgetUsd: 1, remainingUsd: 1 });
  core.addCost(p.id, { provider: "anthropic", kind: "agent_turn", amountUsd: 0.4 });
  core.addCost(p.id, { provider: "gemini", kind: "render_2k", amountUsd: 0.35 });
  const s = core.costSummary(p.id);
  assert.ok(Math.abs(s.spentUsd - 0.75) < 1e-9 && Math.abs(s.remainingUsd - 0.25) < 1e-9);
  assert.equal(core.checkBudget(p.id, 0.2).allowed, true);
  const no = core.checkBudget(p.id, 0.5);
  assert.equal(no.allowed, false);
  assert.match((no as any).reason, /\$0\.50.*\$0\.25/);
  assert.throws(() => core.addCost(p.id, { provider: "gemini", kind: "x", amountUsd: -1 }));
});

test("approvals: wait, answer once, cancel by signal", async () => {
  const p = core.createProject({ title: "Approvals" });
  const a = core.createApproval({ projectId: p.id, title: "Approve the model?" });
  const pending = core.waitForApproval(a.id);
  core.resolveApproval(a.id, "approved", "looks right");
  assert.equal((await pending).status, "approved");
  assert.throws(() => core.resolveApproval(a.id, "rejected"), /already approved/);

  const b = core.createApproval({ projectId: p.id, title: "Second" });
  const controller = new AbortController();
  const waiting = core.waitForApproval(b.id, controller.signal);
  controller.abort();
  assert.equal((await waiting).status, "canceled");
});

test("messages and artifacts round-trip their JSON", () => {
  const p = core.createProject({ title: "Chat" });
  const m = core.addMessage({ projectId: p.id, role: "tool", kind: "tool", data: { name: "blender_preview", status: "running" } });
  core.updateMessage(m.id, { status: "done", images: ["previews/a.png"] });
  const [stored] = core.listMessages(p.id);
  assert.deepEqual(stored!.data, { name: "blender_preview", status: "done", images: ["previews/a.png"] });
  core.addArtifact({ projectId: p.id, kind: "preview", relPath: "previews/a.png", meta: { lens: 20 } });
  assert.equal(core.listArtifacts(p.id)[0]!.meta.lens, 20);
  core.setAgentSessionId(p.id, "s1");
  core.setAgentSessionId(p.id, "s2");
  assert.equal(core.getAgentSessionId(p.id), "s2");
});

test("restart recovery: open jobs fail and pending approvals expire", () => {
  const p = core.createProject({ title: "Restart" });
  core.registerJobHandler("t.never", () => new Promise(() => {}));
  const job = core.enqueueJob({ projectId: p.id, type: "t.never", lane: "restart" });
  const approval = core.createApproval({ projectId: p.id, title: "Pending" });
  core.closeDb();
  assert.equal(core.getJob(job.id)!.status, "failed");
  assert.match(core.getJob(job.id)!.error!, /restarted/);
  assert.equal(core.getApproval(approval.id)!.status, "expired");
});
