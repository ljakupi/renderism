// Issue #112 (C9 · Check every render against its source, area by area): the check and the choice.
//
// The contract, beside the areas and crops of packages/render/test/check-tiles.test.ts.
//   DIFFERENCE_KINDS (from ../src/index.ts): Record<kind, wording>, the fixed list, with the keys
//     added, missing, moved, count, opening, solid-open, material, object, camera, light.
//   check_render { render }: a tool of the assistant, paid (PAID_TOOLS). It takes nothing else, so the
//     assistant cannot tell the checker what to overlook. One call of the Messages API with MODEL
//     (support/checker-service.ts has the answer's shape): the pairs of checkPairs (source, then
//     render, pair after pair), the wordings of all kinds, the brief's scene and look, and the user's
//     own messages word for word. Not the assistant's words: its replies, view notes, view map.
//   The render's meta.check = { findings: Finding[] }, absent while it is not checked.
//   Finding = { id, area: Box (of the source), kind, sourceShows, renderShows, confidence, importance }.
//     The tool's text gives every finding with its id. A checked render is not checked again: the
//     stored findings come back without a call, so a second try cannot make one disappear.
//   The ledger row: provider "anthropic", kind "check", with the view and the turn, at MODEL's prices.
//   A render whose camera moved is refused until it has been made again, that is: the rejected attempt,
//     and one for which no second attempt was made. The second attempt is checked, lined up.
//   set_final_render { render, caveats, notes?: { finding: id, note }[] } needs a checked render and a
//     note for each of its important findings. A corrected render answers for itself, by its own check.
//     On the render, meta.caveats is the assistant's caveats alone, and meta.notes the notes, apart:
//     { finding, note }[], in the order given, without blank ones. Choosing the render again replaces
//     both. Everything that shows a render's notes reads them with renderNotes(render): string[] of
//     @renderism/core/chosen-render (packages/core/test/render-notes.test.ts).
//   The user's own choice (setFinalRender, "Use this version") is not bound by the check.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { enlarged, sampleView, shifted, whiteRoom } from "../../verification/test/support/camera-images.ts";
import { answerChecks, CHECK_USD, type Reported } from "./support/checker-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-check-render-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
const sharp = createRequire(new URL("../../render/package.json", import.meta.url))("sharp") as typeof import("../../render/node_modules/sharp");
const core = await import("@renderism/core");
const renderPackage = await import("@renderism/render");
const { registerRenderJobs, renderView, setFinalRender } = renderPackage;
const { checkAreas } = (await import("@renderism/verification")) as unknown as { checkAreas: (size: { width: number; height: number }) => number[][] };
const agent = await import("../src/index.ts");
const { budgetGuard, PAID_TOOLS, SYSTEM_PROMPT, TOOL_NAMES } = agent;
const { MODEL } = await import("@renderism/ai");
const { DIFFERENCE_KINDS } = agent as unknown as { DIFFERENCE_KINDS: Record<string, string> };
const { projectTools } = await import("../src/tools.ts");
const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const KINDS = ["added", "missing", "moved", "count", "opening", "solid-open", "material", "object", "camera", "light"];
type Finding = { id: string; area: number[]; kind: string; sourceShows: string; renderShows: string; confidence: string; importance: string };
const important = (pair: number, n: number): Reported => ({ pair, kind: "missing", source_shows: `source detail ${n}`, render_shows: `render detail ${n}`, confidence: "high", importance: "important" });
const minor: Reported = { pair: 1, kind: "material", source_shows: "a ribbed surface", render_shows: "a smooth surface", confidence: "low", importance: "minor" };

let files = 0;
/** A project with one view and a brief, and renders of that view that are darker copies of it. */
async function project(view = sampleView("street-side.jpg")) {
  const { id } = core.createProject({ title: "Checked" });
  core.updateProject(id, { briefScene: "BRIEF-SCENE walls of pale lime plaster", briefLook: "BRIEF-LOOK low evening sun from the entrance side", briefViews: "BRIEF-MAP camera one" });
  const source = core.saveInput(id, { filename: "view-one.jpg", mime: "image/jpeg", bytes: view, kind: "snapshot", size: { width: 1480, height: 740 } }).relPath;
  core.ensureProjectDirs(id);
  const png = await sharp(view).resize({ width: 1426 }).removeAlpha().linear(0.5, 0).png({ compressionLevel: 1 }).toBuffer();
  const addRender = (meta: Record<string, unknown> = {}, bytes = png, jobId?: string) => {
    const relPath = `renders/${(files += 1).toString(16).padStart(8, "0")}.png`;
    writeFileSync(core.resolveInProject(id, relPath), bytes);
    core.addArtifact({ projectId: id, kind: "render", relPath, jobId, meta: { source, width: 1426, height: 713, camera: { moved: false, scale: 1, shiftX: 0, shiftY: 0 }, viewNotes: "VIEW-NOTES the assistant's own reading", ...meta } });
    return relPath;
  };
  return { id, source, addRender, render: addRender() };
}

async function call(projectId: string, name: "check_render" | "set_final_render", input: Record<string, unknown>, turnId?: string): Promise<{ text: string; failed: boolean }> {
  const tools = projectTools(projectId, new AbortController().signal, turnId) as unknown as Record<string, { handler: (input: unknown, extra: unknown) => Promise<{ isError?: boolean; content: { type: string; text?: string }[] }> } | undefined>;
  const tool = tools[name];
  assert.ok(tool, `the assistant has the tool ${name}`);
  const result = await tool.handler(name === "set_final_render" ? { caveats: "", notes: [], ...input } : input, {});
  return { text: result.content.map((part) => part.text ?? "").join("\n"), failed: result.isError === true };
}
async function check(projectId: string, render: string, turnId?: string) {
  const result = await call(projectId, "check_render", { render }, turnId);
  assert.equal(result.failed, false, result.text);
  return result.text;
}
const meta = (projectId: string, render: string) => core.getArtifactByPath(projectId, render)!.meta;
const findings = (projectId: string, render: string) => (meta(projectId, render).check as { findings: Finding[] } | undefined)?.findings;
const checkRows = (projectId: string) => core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === projectId && row.kind === "check");
const near = (actual: number, expected: number, within: number, what: string) => assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, not ${expected}`);
const brightness = async (image: Buffer) => (await sharp(image).greyscale().stats()).channels[0]!.mean;

// --- The request -------------------------------------------------------------------------------

test("the request to the checker holds every pair, the source's crop and then the render's, and goes to the assistant's model", async () => {
  const requests = answerChecks([]);
  const { id, render } = await project();
  await check(id, render);

  assert.equal(requests.length, 1, "a single model call");
  const [{ images, model }] = requests as [(typeof requests)[0]];
  assert.equal(model, MODEL);
  assert.equal(images.length, 2 * checkAreas({ width: 1480, height: 740 }).length);
  for (let i = 0; i < images.length; i += 2) {
    const [source, dark] = [await brightness(images[i]!), await brightness(images[i + 1]!)];
    near(dark / source, 0.5, 0.08, `pair ${i / 2 + 1}: the second is the darker render's crop of the same area`);
  }
});

test("the request to the checker holds the fixed list of kinds of difference, for an exterior and an interior alike", async () => {
  assert.deepEqual(Object.keys(DIFFERENCE_KINDS ?? {}).sort(), [...KINDS].sort());
  for (const view of [sampleView("street-side.jpg"), await whiteRoom()]) {
    const requests = answerChecks([]);
    const { id, render } = await project(view);
    await check(id, render);
    for (const [kind, wording] of Object.entries(DIFFERENCE_KINDS)) {
      assert.ok(wording.trim().length > 10, `${kind} is described`);
      assert.ok(requests[0]!.text.includes(wording), `the request names ${kind}`);
    }
  }
});

test("the request to the checker holds what the user asked for, word for word, and what the brief decides, but none of the assistant's reasoning", async () => {
  const requests = answerChecks([]);
  const { id, render } = await project();
  const asked = ["USER-ONE Render my view, please.", "USER-TWO Put a round window above the entrance and take the bench away."];
  for (const text of asked) core.addMessage({ projectId: id, role: "user", kind: "text", data: { text } });
  core.addMessage({ projectId: id, role: "assistant", kind: "text", data: { text: "ASSISTANT-REPLY The render is right in every detail." } });
  await check(id, render);

  const { text } = requests[0]!;
  for (const part of [...asked, "BRIEF-SCENE walls of pale lime plaster", "BRIEF-LOOK low evening sun from the entrance side"]) assert.ok(text.includes(part), `the request holds "${part}"`);
  for (const part of ["ASSISTANT-REPLY", "VIEW-NOTES", "BRIEF-MAP"]) assert.ok(!text.includes(part), `the request does not hold ${part}`);
});

test("what the user wrote when answering an approval reaches the checker like their messages, but not the assistant's question or the app's own note", async () => {
  const requests = answerChecks([]);
  const { id, render } = await project();
  const ask = (n: number) => core.createApproval({ projectId: id, title: `QUESTION-${n} May I go on?`, detail: `DETAIL-${n} The render is right.` }).id;
  core.resolveApproval(ask(1), "approved", "NOTE-ONE Yes, but leave the bench out.");
  core.resolveApproval(ask(2), "rejected", "NOTE-TWO The stairs should be of oak.");
  const stopped = new AbortController();
  const waiting = core.waitForApproval(ask(3), stopped.signal);
  stopped.abort();
  const { note: ofTheApp } = await waiting;
  assert.ok(ofTheApp, "the app closes a question left open with a note of its own");
  await check(id, render);

  const { text } = requests[0]!;
  for (const part of ["NOTE-ONE Yes, but leave the bench out.", "NOTE-TWO The stairs should be of oak."]) assert.ok(text.includes(part), `the request holds "${part}"`);
  for (const part of ["QUESTION-", "DETAIL-", ofTheApp]) assert.ok(!text.includes(part), `the request does not hold "${part}"`);
});

// --- No wording of one project -------------------------------------------------------------------

const words = (text: string) => text.toLowerCase().match(/[\p{L}\d']+/gu) ?? [];
/** Every run of `n` words of a text. */
const phrases = (text: string, n: number) => new Set(words(text).map((_, i, all) => all.slice(i, i + n).join(" ")).filter((phrase) => phrase.split(" ").length === n));
/** The brief of the committed test project, without its file's own explanation. */
const { about: _about, ...projectBrief } = JSON.parse(readFileSync(fileURLToPath(new URL("../../../evals/briefs/sample-building-exterior.json", import.meta.url)), "utf8"));
const ofTheTestProject = phrases(JSON.stringify(projectBrief).replaceAll("\\n", " "), 6);
const FIXTURES = /sample[ -]building|modern[ -]house/i;

test("the request to the checker holds no project-specific text from the instructions, and none of a test project", async () => {
  const requests = answerChecks([]);
  const { id, render } = await project();
  await check(id, render);
  const { text } = requests[0]!;
  const examples = [...SYSTEM_PROMPT.matchAll(/"([^"\n]{12,200})"/g)].map((match) => match[1]!);
  assert.ok(examples.length > 5, "the instructions' examples are found");
  assert.deepEqual(examples.filter((example) => text.includes(example)), []);
  assert.deepEqual([...phrases(text, 6)].filter((phrase) => ofTheTestProject.has(phrase)), []);
  assert.doesNotMatch(text, FIXTURES);
  assert.doesNotMatch(text, /garage|driveway|neighbouring (building|wall|house)/i, "elements that only some designs have");
});

test("regression guard: the assistant's instructions and the request text of a render hold no wording of a test project", () => {
  const request = renderPackage.buildRenderText({ scene: "", look: "", viewNotes: "", styleReferences: 2, samples: ["a"], fixProblems: "b", cameraMoved: "c" });
  for (const text of [SYSTEM_PROMPT, Object.values(request).join("\n")]) {
    assert.deepEqual([...phrases(text, 6)].filter((phrase) => ofTheTestProject.has(phrase)), []);
    assert.doesNotMatch(text, FIXTURES);
  }
});

// --- The findings --------------------------------------------------------------------------------

test("each finding is stored on the render with its area, kind, what both show, how sure it is and how much it matters, and the assistant is told all of them", async () => {
  answerChecks([important(2, 1), minor]);
  const { id, render } = await project();
  const told = await check(id, render);

  const areas = checkAreas({ width: 1480, height: 740 });
  const stored = findings(id, render)!;
  assert.deepEqual(stored.map(({ id: _id, ...finding }) => finding), [
    { area: areas[1], kind: "missing", sourceShows: "source detail 1", renderShows: "render detail 1", confidence: "high", importance: "important" },
    { area: areas[0], kind: "material", sourceShows: "a ribbed surface", renderShows: "a smooth surface", confidence: "low", importance: "minor" },
  ]);
  assert.equal(new Set(stored.map((finding) => finding.id)).size, 2, "each has an id of its own");
  for (const finding of stored) {
    for (const part of [finding.id, finding.sourceShows, finding.renderShows]) assert.ok(told.includes(part), `the assistant is told ${part}`);
  }
});

test("a render that was checked is not checked again: the same findings come back without another call or charge", async () => {
  const { id, render } = await project();
  answerChecks([important(1, 1)]);
  await check(id, render);
  const before = findings(id, render);
  const again = answerChecks([]);
  const told = await check(id, render);
  assert.equal(again.length, 0, "calls to the checker");
  assert.deepEqual(findings(id, render), before);
  assert.ok(told.includes("render detail 1"));
  assert.equal(checkRows(id).length, 1);
});

test("an answer that cannot be read is charged, and the render stays unchecked", async () => {
  for (const answer of [{ verdict: "fine" }, { findings: [{ ...minor, kind: "ugly" }] }, { findings: [{ ...minor, pair: 999 }] }, { findings: [{ ...minor, pair: 0 }] }]) {
    answerChecks([], { answer });
    const { id, render } = await project();
    const result = await call(id, "check_render", { render });
    assert.equal(result.failed, true, JSON.stringify(answer));
    assert.equal(meta(id, render).check, undefined, "nothing is stored");
    assert.equal(checkRows(id).length, 1, "the call was billed");
  }
});

test("two checks of the same render at the same time make one call and one charge, and both get the same findings", async () => {
  const requests = answerChecks([important(1, 1), minor]);
  const { id, render } = await project();
  const [one, two] = await Promise.all([check(id, render), check(id, render)]);
  assert.equal(requests.length, 1, "calls to the checker");
  assert.equal(checkRows(id).length, 1, "charges");
  const stored = findings(id, render)!;
  assert.equal(stored.length, 2);
  for (const told of [one, two]) for (const finding of stored) assert.ok(told!.includes(finding.id) && told!.includes(finding.renderShows), `told of ${finding.id}`);
});

const ledgerMeta = (projectId: string) => checkRows(projectId).map((row) => ({ usd: Number(row.amountUsd.toFixed(6)), estimated: JSON.parse(row.meta).estimated === true }));

test("an answer cut off at its length limit is charged for what it used, and the render stays unchecked, also when some findings could be read", async () => {
  answerChecks([important(1, 1), important(2, 2), minor], { cutOff: true });
  const { id, render } = await project();
  const result = await call(id, "check_render", { render });
  assert.equal(result.failed, true);
  assert.equal(meta(id, render).check, undefined);
  assert.deepEqual(ledgerMeta(id), [{ usd: CHECK_USD, estimated: false }]);
  assert.equal((await call(id, "set_final_render", { render })).failed, true, "it cannot be chosen");
});

test("an answer that does not say what it used is charged at the estimate, marked as one; its findings count when they can be read in full, not when they are cut off", async () => {
  for (const cutOff of [false, true]) {
    answerChecks([important(1, 1)], { usage: null, cutOff });
    const { id, render } = await project();
    const result = await call(id, "check_render", { render });
    assert.equal(result.failed, cutOff, result.text);
    assert.equal(findings(id, render)?.length, cutOff ? undefined : 1);
    assert.deepEqual(ledgerMeta(id), [{ usd: PAID_TOOLS.check_render!({ render }), estimated: true }]);
  }
});

test("a check that the service refuses is an error, costs nothing, and the render stays unchecked", async () => {
  const requests = answerChecks([], { status: 400 });
  const { id, render } = await project();
  const result = await call(id, "check_render", { render });
  assert.equal(result.failed, true);
  assert.ok(requests.length > 0, "the service was asked");
  assert.equal(meta(id, render).check, undefined);
  assert.equal(checkRows(id).length, 0);
});

test("a file that is not a render of the project is refused without a call", async () => {
  const requests = answerChecks([]);
  const { id, source } = await project();
  for (const file of ["renders/nothing.png", source]) {
    const result = await call(id, "check_render", { render: file });
    assert.equal(result.failed, true, file);
    assert.match(result.text, /not a render/);
  }
  assert.equal(requests.length, 0);
});

// --- A render whose camera moved -------------------------------------------------------------------

/** A view with magenta marks far from its centre, where a crop that is not lined up shows them elsewhere. */
function markedView(): Promise<Buffer> {
  const marks = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1480" height="740">${[[220, 130], [1260, 130], [220, 610], [1260, 610]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="13" fill="#ff00ff"/>`).join("")}</svg>`);
  return sharp(sampleView("street-side.jpg")).composite([{ input: marks }]).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
}
/** The middle of the marks in a crop, as fractions of it. */
const marksIn = async (image: Buffer) => {
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let n = 0, x = 0, y = 0;
  for (let i = 0; i < info.width * info.height; i++) {
    if (data[i * 3]! > 170 && data[i * 3 + 1]! < 110 && data[i * 3 + 2]! > 170) { n++; x += i % info.width; y += Math.floor(i / info.width); }
  }
  return { share: n / (info.width * info.height), x: x / n / info.width, y: y / n / info.height };
};
/** The marks of the view are at the same place in both crops of every pair that shows them whole. */
async function assertLinedUp(images: Buffer[]) {
  let compared = 0;
  for (let i = 0; i < images.length; i += 2) {
    const [inSource, inRender] = [await marksIn(images[i]!), await marksIn(images[i + 1]!)];
    // A crop whose edge cuts through a mark has no middle to compare; the same marks whole cover about the same share.
    if (inSource.share < 0.0005 || Math.abs(inRender.share / inSource.share - 1) > 0.15) continue;
    compared++;
    near(inRender.x, inSource.x, 0.04, `pair ${i / 2 + 1}, across`);
    near(inRender.y, inSource.y, 0.04, `pair ${i / 2 + 1}, down`);
  }
  assert.ok(compared >= 2, `pairs with a mark to compare: ${compared}`);
}

const MOVED = { moved: true, scale: 1.17, shiftX: 0, shiftY: 0 };

test("a render whose camera moved is not checked until it has been made again: the assistant is told to render it again, and nothing is paid", async () => {
  const requests = answerChecks([]);
  const { id, addRender } = await project();
  for (const made of [{ camera: MOVED, rejected: true }, { camera: MOVED }]) { // the rejected attempt, and one without a second attempt
    const render = addRender(made);
    const result = await call(id, "check_render", { render });
    assert.equal(result.failed, true);
    assert.match(result.text, /camera moved/i);
    assert.match(result.text, /again|second attempt/i);
    assert.equal(meta(id, render).check, undefined);
  }
  assert.equal(requests.length, 0);
});

test("the second attempt of a render whose camera moved twice is checked, with its crops lined up with the source's", async () => {
  const { id } = core.createProject({ title: "Moved twice" });
  const view = await markedView();
  const source = core.saveInput(id, { filename: "marked.jpg", mime: "image/jpeg", bytes: view, kind: "snapshot", size: { width: 1480, height: 740 } }).relPath;
  registerRenderJobs({ generate: async () => ({ png: await sharp(await enlarged(view, 1.15)).resize({ width: 1426 }).png().toBuffer(), seconds: 1, usage: null }) });
  const made = await renderView(id, { source });
  assert.equal(made.camera.moved, true, "the second attempt moved too");
  assert.ok(made.rejectedAttempt);

  const requests = answerChecks([]);
  await check(id, made.relPath);
  const { images } = requests[0]!;
  await assertLinedUp(images);
});

test("a render from before its framing was stored is checked, lined up by measuring it", async () => {
  const view = await markedView();
  const { id, addRender } = await project(view);
  // 3 % of the width away: the camera did not move, but crops that are not lined up show it.
  const render = addRender({ camera: undefined }, await sharp(await shifted(view, 0.03)).resize({ width: 1426 }).png().toBuffer());
  assert.equal(meta(id, render).camera, undefined);
  const requests = answerChecks([]);
  await check(id, render);
  assert.deepEqual(findings(id, render), []);
  await assertLinedUp(requests[0]!.images);
});

test("an area that lies wholly outside the render does not break the check: its crop shows nothing of the render, and the checker is told why", async () => {
  const { id, addRender } = await project();
  // Everything sits so far right and down that only the top left of the source is still in the frame.
  const camera = { moved: true, scale: 1, shiftX: 0.7, shiftY: 0.35 };
  addRender({ camera, rejected: true }, undefined, "job-1");
  const render = addRender({ camera }, undefined, "job-1"); // the second attempt, which is checked
  const areas = checkAreas({ width: 1480, height: 740 });
  const outside = areas.flatMap(([left, top], i) => (left! >= 0.31 || top! >= 0.31 ? [i] : []));
  assert.ok(outside.length > 0 && outside.length < areas.length);

  const requests = answerChecks([important(outside[0]! + 1, 1)]);
  await check(id, render);
  const { images, text } = requests[0]!;
  assert.equal(images.length, 2 * areas.length, "every area is still sent");
  for (const i of outside) {
    const { channels } = await sharp(images[2 * i + 1]!).stats();
    assert.ok(channels.every((channel) => channel.stdev < 2), `pair ${i + 1}: the render's crop is one plain colour`);
  }
  assert.match(text, /outside the render|render does not (show|reach)/i);
  assert.deepEqual(findings(id, render)?.map((finding) => finding.area), [areas[outside[0]!]]);
});

// --- Budget and ledger -------------------------------------------------------------------------------

test("a check that does not fit the budget is refused like any other paid tool, and one that fits is let through", async () => {
  const { id, render } = await project();
  const estimateUsd = PAID_TOOLS.check_render?.({ render }) ?? 0;
  assert.ok(estimateUsd >= 0.05 && estimateUsd <= 0.3, `the estimate is near the $0.10 to $0.15 expected: ${estimateUsd}`);
  const decision = async (budgetUsd: number) => {
    core.updateProject(id, { budgetUsd });
    const answer = await budgetGuard(id)(
      { hook_event_name: "PreToolUse", tool_name: "mcp__renderism__check_render", tool_input: { render }, tool_use_id: "t1", session_id: "s", transcript_path: "", cwd: "" } as never,
      "t1", { signal: new AbortController().signal },
    ) as { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } };
    return answer.hookSpecificOutput;
  };
  const refused = await decision(estimateUsd - 0.01);
  assert.equal(refused?.permissionDecision, "deny");
  assert.match(refused?.permissionDecisionReason ?? "", /estimated at \$\d.*budget/);
  assert.notEqual((await decision(estimateUsd + 0.01))?.permissionDecision, "deny");
});

test("a check is written to the ledger: what its tokens cost, with its view and its request, as the assistant's work and not as an image", async () => {
  answerChecks([]);
  const { id, source, render } = await project();
  const { id: turnId } = core.addMessage({ projectId: id, role: "user", kind: "text", data: { text: "Render my view" } });
  await check(id, render, turnId);

  const rows = checkRows(id);
  assert.equal(rows.length, 1);
  near(rows[0]!.amountUsd, CHECK_USD, 1e-9, "the charge");
  assert.deepEqual([rows[0]!.provider, rows[0]!.view, rows[0]!.turnId], ["anthropic", source, turnId]);
  const spent = core.turnSpending(id, turnId);
  near(spent.assistantUsd, CHECK_USD, 1e-9, "the request's assistant part");
  assert.equal(spent.images, 0);
});

// --- Choosing a render -------------------------------------------------------------------------------

test("the assistant has the check among its tools, and its instructions name it", () => {
  assert.ok((TOOL_NAMES as readonly string[]).includes("check_render"));
  assert.match(SYSTEM_PROMPT, /check_render/);
});

test("choosing an unchecked render is refused with a message that names the check and the render, and nothing is chosen", async () => {
  const { id, render } = await project();
  const result = await call(id, "set_final_render", { render, caveats: "Looks right to me." });
  assert.equal(result.failed, true);
  assert.match(result.text, /check_render/);
  assert.ok(result.text.includes(render));
  assert.notEqual(meta(id, render).final, true);
  assert.equal(meta(id, render).caveats, undefined);
});

test("a checked render without findings, or with minor ones only, is accepted", async () => {
  for (const reported of [[], [minor]]) {
    answerChecks(reported);
    const { id, render } = await project();
    await check(id, render);
    const result = await call(id, "set_final_render", { render, caveats: "The sky is invented." });
    assert.equal(result.failed, false, result.text);
    assert.equal(meta(id, render).final, true);
    assert.match(String(meta(id, render).caveats), /The sky is invented\./);
  }
});

test("an important finding that is neither corrected nor noted is refused, and the message names each one that is open", async () => {
  answerChecks([important(1, 1), important(2, 2), minor]);
  const { id, render } = await project();
  await check(id, render);
  const [first, second, third] = findings(id, render)! as [Finding, Finding, Finding];

  const without = await call(id, "set_final_render", { render, caveats: "Two details differ." });
  assert.equal(without.failed, true);
  for (const part of [first.id, first.renderShows, second.id, second.renderShows]) assert.ok(without.text.includes(part), `names ${part}`);
  assert.ok(!without.text.includes(third.renderShows), "a minor one needs no note");

  for (const note of ["", "   "]) {
    const oneOpen = await call(id, "set_final_render", { render, notes: [{ finding: first.id, note: "The round window is missing." }, { finding: second.id, note }] });
    assert.equal(oneOpen.failed, true, "an empty note is no note");
    assert.ok(oneOpen.text.includes(second.renderShows) && !oneOpen.text.includes(first.renderShows), oneOpen.text);
  }
  assert.notEqual(meta(id, render).final, true);
  assert.equal(meta(id, render).caveats, undefined);
});

test("a checked render whose important findings are all noted is accepted, and the notes are on the render one by one, beside the caveats", async () => {
  answerChecks([important(1, 1), important(2, 2)]);
  const { id, render } = await project();
  await check(id, render);
  const [first, second] = findings(id, render)! as [Finding, Finding];
  const result = await call(id, "set_final_render", {
    render, caveats: "The sky is invented.",
    notes: [{ finding: first.id, note: "The round window is missing." }, { finding: second.id, note: "The railing has one bar more." }],
  });
  assert.equal(result.failed, false, result.text);
  assert.equal(meta(id, render).final, true);
  assert.equal(meta(id, render).caveats, "The sky is invented.");
  assert.deepEqual(meta(id, render).notes, [{ finding: first.id, note: "The round window is missing." }, { finding: second.id, note: "The railing has one bar more." }]);

  const again = await call(id, "set_final_render", { render, notes: [{ finding: second.id, note: "One bar too many. " }, { finding: first.id, note: "No round window." }] });
  assert.equal(again.failed, false, again.text);
  assert.equal(meta(id, render).caveats, "");
  assert.deepEqual(meta(id, render).notes, [{ finding: second.id, note: "One bar too many." }, { finding: first.id, note: "No round window." }], "choosing it again replaces them");

  setFinalRender(id, render);
  assert.equal((meta(id, render).notes as unknown[]).length, 2, "the user's own choice of the version keeps them");
});

test("a blank note on a minor finding is left out of the render's notes", async () => {
  answerChecks([important(1, 1), minor]);
  const { id, render } = await project();
  await check(id, render);
  const [first, second] = findings(id, render)! as [Finding, Finding];
  const result = await call(id, "set_final_render", { render, notes: [{ finding: second.id, note: "  " }, { finding: first.id, note: "The round window is missing." }] });
  assert.equal(result.failed, false, result.text);
  assert.deepEqual(meta(id, render).notes, [{ finding: first.id, note: "The round window is missing." }]);
});

test("a note on a finding that the render does not have is refused, with that id and the render's own ones, and nothing is chosen", async () => {
  answerChecks([important(1, 1)]);
  const { id, render, addRender } = await project();
  await check(id, render);
  const [own] = findings(id, render)! as [Finding];
  const result = await call(id, "set_final_render", { render, notes: [{ finding: own.id, note: "The round window is missing." }, { finding: "no-such-id", note: "The railing differs." }] });
  assert.equal(result.failed, true);
  for (const part of ["no-such-id", own.id]) assert.ok(result.text.includes(part), `names ${part}: ${result.text}`);
  assert.notEqual(meta(id, render).final, true);
  assert.equal(meta(id, render).caveats, undefined);

  answerChecks([]);
  const other = addRender();
  await check(id, other);
  const strayed = await call(id, "set_final_render", { render: other, notes: [{ finding: own.id, note: "The round window is missing." }] });
  assert.equal(strayed.failed, true, "a finding of another render");
  assert.ok(strayed.text.includes(own.id));
  assert.notEqual(meta(id, other).final, true);
});

test("a corrected render needs a check of its own, is then accepted without notes, and leaves the earlier one refused", async () => {
  const { id, render: earlier, addRender } = await project();
  answerChecks([important(1, 1)]);
  await check(id, earlier);
  const corrected = addRender({ fixOf: earlier });
  assert.equal((await call(id, "set_final_render", { render: corrected })).failed, true, "not checked yet");
  answerChecks([]);
  await check(id, corrected);
  assert.equal((await call(id, "set_final_render", { render: earlier })).failed, true, "its finding is still open");
  const result = await call(id, "set_final_render", { render: corrected });
  assert.equal(result.failed, false, result.text);
  assert.equal(meta(id, corrected).final, true);
});

test("regression guard: the user may still choose a render that was not checked", async () => {
  const { id, render } = await project();
  setFinalRender(id, render);
  assert.equal(meta(id, render).final, true);
});
