// Issue #55 (W10 · Keep the app fast with many renders): "an incoming chat or progress event re-renders
// only the part it belongs to". What shows a list or a record re-renders when it is handed another
// object, so the live state (lib/store.ts, reduce) has to keep every list and record whose content
// did not change the very same object. Contract:
//   - a "reset" (the full state the page reads each time it connects, so also right after it opened)
//     takes over the fresh content, and keeps the list, and within a changed list each record, whose
//     content is the same, nested data included;
//   - an event that brings a record again with the same content changes nothing.
// Everything here comes over the wire, so equal content never arrives as the same object.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Job } from "@renderism/core";
import type { Action, ViewState } from "../lib/store.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-live-state-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { projectState } = await import("../lib/state.ts");
const { reduce } = await import("../lib/store.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
/** As it would arrive from the server: the same content, every object a new one. */
const overTheWire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const job = (id: string, projectId: string, source: string): Job => ({
  id, projectId, type: "render.view", status: "running", progress: 0.15, message: "Rendering (about 20 seconds)", payload: { source, styleReferences: [] },
  result: null, error: null, reason: null, createdAt: 1_800_000_000_000, startedAt: 1_800_000_001_000, finishedAt: null,
});

/** The state of an open page: three views, a render of each, a conversation and two renders under way. */
function openPage(): ViewState {
  const project = core.createProject({ title: "Live state" });
  const inputs = ["street-side.jpg", "from-above.jpg", "garden-side.jpg"].map((filename) =>
    core.saveInput(project.id, { filename, mime: "image/jpeg", bytes: JPEG, kind: "snapshot", size: { width: 1480, height: 740 } }));
  for (const [index, input] of inputs.entries()) {
    core.addArtifact({
      projectId: project.id, kind: "render", relPath: `renders/render-${index}.png`,
      meta: { source: input.relPath, width: 1376, height: 688, web: `renders/render-${index}.web.jpg`, regions: [{ where: "top far left", structure: 0.5, note: "outlines differ" }] },
    });
  }
  core.addMessage({ projectId: project.id, role: "user", kind: "text", data: { text: "Make photoreal renders of my views." } });
  core.addMessage({ projectId: project.id, role: "tool", kind: "tool", data: { name: "render_view", summary: "Render street side", status: "done", images: ["renders/render-0.png"] } });
  const jobs = [job("job-2", project.id, inputs[1]!.relPath), job("job-1", project.id, inputs[0]!.relPath)];
  return overTheWire({ ...projectState(core.requireProject(project.id)), jobs, agent: { running: true }, streaming: {}, connected: true });
}

const LISTS = ["inputs", "views", "messages", "approvals", "artifacts", "jobs"] as const;
/** What the server would answer now: the page's state without what only the page holds. */
const freshOf = ({ streaming: _streaming, connected: _connected, ...state }: ViewState) => overTheWire(state);

test("connecting: the full state read again with nothing changed leaves every list, the project and the cost the same objects", () => {
  const before = openPage();
  const next = reduce(before, { type: "reset", state: freshOf(before) });
  for (const key of [...LISTS, "project", "cost"] as const) {
    assert.ok(next[key] === before[key], `${key} is another object although nothing in it changed`);
  }
});

test("connecting: the full state read again takes over what changed, and keeps every record that did not", () => {
  const before = openPage();
  const fresh = freshOf(before);
  // While the stream was down: a render was chosen, a message was written, a view was removed, the views were put in another order.
  fresh.artifacts[1]!.meta = { ...fresh.artifacts[1]!.meta, final: true };
  fresh.messages.push({ ...fresh.messages[0]!, id: "message-new", data: { text: "Make the roof darker." } });
  fresh.inputs.splice(0, 1);
  fresh.views.reverse();
  const expected = overTheWire(fresh);

  const next = reduce(before, { type: "reset", state: fresh });

  for (const key of LISTS) assert.deepEqual(next[key], expected[key], `${key} holds what the server answered, in its order`);
  assert.ok(next.artifacts[0] === before.artifacts[0] && next.artifacts[2] === before.artifacts[2], "the other renders keep their records");
  assert.ok(next.artifacts[1] !== before.artifacts[1], "the render that changed is a new record");
  assert.ok(next.messages[0] === before.messages[0] && next.messages[1] === before.messages[1], "the messages already shown keep their records");
  assert.ok(next.inputs[0] === before.inputs[1] && next.inputs[1] === before.inputs[2], "the uploads that are left keep their records");
  assert.ok(next.views[0] === before.views[2] && next.views[2] === before.views[0], "a view that only moved keeps its record");
  assert.ok(next.jobs === before.jobs, "the jobs, where nothing changed, are the same list");
});

test("events: a record that arrives again with the same content, nested data included, changes nothing", () => {
  const before = openPage();
  const again: [keyof ViewState, Action][] = [
    ["jobs", { type: "job.updated", job: overTheWire(before.jobs[1]!) }],
    ["artifacts", { type: "artifact.created", artifact: overTheWire(before.artifacts[1]!) }],
    ["messages", { type: "message.updated", message: overTheWire(before.messages[1]!) }],
  ];
  for (const [key, action] of again) {
    assert.ok(reduce(before, action)[key] === before[key], `${action.type}: ${key} is another list although nothing in it changed`);
  }
});

// ---------------------------------------------------------------------------------------------
// Regression guards: true before this issue, and to stay true.
// ---------------------------------------------------------------------------------------------

test("guard: a change deep inside a record is not taken for the same content", () => {
  const before = openPage();
  const changed = overTheWire(before.artifacts[1]!);
  (changed.meta.regions as { structure: number }[])[0]!.structure = 0.9;
  const next = reduce(before, { type: "artifact.created", artifact: changed });
  assert.deepEqual(next.artifacts[1], changed);
  assert.ok(next.artifacts[0] === before.artifacts[0] && next.artifacts[2] === before.artifacts[2], "the other renders keep their records");
});

test("guard: a chat token changes only the text being written", () => {
  const before = openPage();
  const next = reduce(before, { type: "assistant.delta", messageId: "reply-1", text: "The roof" });
  assert.deepEqual(next.streaming, { "reply-1": "The roof" });
  for (const key of [...LISTS, "project", "cost", "agent"] as const) assert.ok(next[key] === before[key], `${key} changed with a chat token`);
});

test("guard: a render's progress changes only that job", () => {
  const before = openPage();
  const next = reduce(before, { type: "job.updated", job: { ...overTheWire(before.jobs[1]!), progress: 0.6 } });
  assert.deepEqual(next.jobs.map((item) => item.progress), [0.15, 0.6]);
  assert.ok(next.jobs[0] === before.jobs[0], "the other render's job keeps its record");
  for (const key of ["inputs", "views", "messages", "approvals", "artifacts", "project", "cost", "agent", "streaming"] as const) {
    assert.ok(next[key] === before[key], `${key} changed with a render's progress`);
  }
});

// Undoing an order of the views the server refused asks whether the list on the page is still the
// very one the move put there (`move` in components/workspace.tsx).
test("guard: the list of views of an event is taken over as the very array it came in, also when it says the same as the one before", () => {
  const before = openPage();
  for (const views of [[...before.views].reverse(), [...before.views], overTheWire(before.views)]) {
    const next = reduce(before, { type: "views.updated", views });
    assert.ok(next.views === views, "the page holds another array than the event's");
  }
});
