// Issue #113 (W23 · Spending overview): what was spent, on what, and what the next step costs. Every
// figure comes from the cost ledger through these functions of @renderism/core.
//
// The contract.
//   addCost(projectId, { ..., turnId?, view? })   turnId: the id of the user's message that started the
//       request (turn); view: the image of the view, as in a render's meta.source. Both optional.
//       Stored in two new nullable columns of cost_ledger, turn_id and view.
//   spendingOverview(projectId) -> {
//       spentUsd, budgetUsd, remainingUsd,        the figures of costSummary
//       estimatedUsd,                             the part of spentUsd that is only an estimate (meta.estimated)
//       assistantUsd, imagesUsd,                  by service; imagesUsd includes the 4K versions
//       requests: RequestSpending[],
//       other: { assistantUsd, images, imagesUsd, totalUsd },   not part of a request: 4K clicks, older rows
//       views: { view, name, images, totalUsd }[],              4K versions included
//       withoutViewUsd,                                         the assistant, and images of no recorded view
//       fourK: { count, usd } }                                 a part of imagesUsd, not added to it
//   RequestSpending = { turnId, text, at, assistantUsd, images, imagesUsd, totalUsd, estimatedUsd, running }
//   turnSpending(projectId, turnId) -> RequestSpending          the same figures for one request
//   totalSpentUsd() -> number                                   all projects together
// What the next step costs is in spending-estimate.test.ts.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-spending-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** Equal to the hundredth of a cent. */
const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 0.00005, `${what}: ${actual}, not ${expected}`);
const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + amount, 0);

const newProject = () => core.createProject({ title: "Spending" }).id;
/** A view of the design; returns its image, which charges name it by. */
const addView = (projectId: string, filename: string) =>
  core.saveInput(projectId, { filename, mime: "image/png", bytes: Buffer.from("not read here"), kind: "snapshot" }).relPath;
/** A request of the user, as a turn stores it; returns the id its charges carry. */
const ask = (projectId: string, text: string) => core.addMessage({ projectId, role: "user", kind: "text", data: { text } }).id;
const assistant = (projectId: string, amountUsd: number, turnId?: string, meta: Record<string, unknown> = { subtype: "success" }) =>
  core.addCost(projectId, { provider: "anthropic", kind: "agent_turn", amountUsd, turnId, meta });
const image = (projectId: string, amountUsd: number, at: { turnId?: string; view?: string; kind?: "render" | "upscale"; meta?: Record<string, unknown> }) =>
  core.addCost(projectId, { provider: "gemini", kind: at.kind ?? "render", amountUsd, turnId: at.turnId, view: at.view, meta: at.meta });

/** Two requests on two views, a 4K version, and rows from before requests and views were recorded. */
function mixedProject() {
  const id = newProject();
  const [front, garden] = [addView(id, "front.png"), addView(id, "garden.png")];
  const first = ask(id, "Render my views");
  image(id, 0.052119, { turnId: first, view: front });
  image(id, 0.0608775, { turnId: first, view: garden });
  assistant(id, 1.23456789, first);
  const second = ask(id, "Make the door white");
  image(id, 0.03369, { turnId: second, view: front, meta: { estimated: true } });
  assistant(id, 0.6111111, second);
  image(id, 0.11508, { view: garden, kind: "upscale" });
  image(id, 0.03, {});
  assistant(id, 0.2099999);
  return { id, front, garden, first, second, totalUsd: 2.34744539 };
}

test("the totals by request, by view, by service and for the project all add up to the same sum", () => {
  const { id, totalUsd } = mixedProject();
  const overview = core.spendingOverview(id);
  near(overview.spentUsd, totalUsd, "the project");
  near(core.costSummary(id).spentUsd, totalUsd, "the top bar's figure");
  near(overview.assistantUsd + overview.imagesUsd, totalUsd, "by service");
  near(sum(overview.requests.map((request) => request.totalUsd)) + overview.other.totalUsd, totalUsd, "by request");
  near(sum(overview.views.map((view) => view.totalUsd)) + overview.withoutViewUsd, totalUsd, "by view");
});

test("the split between the assistant and images, and the 4K versions as a part of the images", () => {
  const { id } = mixedProject();
  const overview = core.spendingOverview(id);
  near(overview.assistantUsd, 2.05567889, "the assistant");
  near(overview.imagesUsd, 0.2917665, "images, the 4K version included");
  assert.equal(overview.fourK.count, 1);
  near(overview.fourK.usd, 0.11508, "4K versions");
});

test("each request gives what was asked, when, the assistant's cost, the number of images, their cost and the total", () => {
  const { id, first, second } = mixedProject();
  const { requests, other } = core.spendingOverview(id);
  assert.deepEqual(requests.map((request) => request.turnId).sort(), [first, second].sort());
  const request = requests.find((entry) => entry.turnId === first)!;
  assert.equal(request.text, "Render my views");
  assert.equal(request.at, core.listMessages(id).find((message) => message.id === first)?.createdAt);
  near(request.assistantUsd, 1.23456789, "the assistant");
  assert.equal(request.images, 2);
  near(request.imagesUsd, 0.1129965, "images");
  near(request.totalUsd, 1.34756439, "the request");
  assert.equal(request.running, false);
  assert.equal(requests.find((entry) => entry.turnId === second)?.images, 1);
  near(other.assistantUsd, 0.2099999, "the assistant, outside a request");
  assert.equal(other.images, 2);
  near(other.imagesUsd, 0.14508, "images outside a request");
});

test("each view gives its name in the shot list, its images and what they cost, its 4K version included", () => {
  const { id, front, garden } = mixedProject();
  core.updateView(core.viewOfSource(id, front)!.id, { name: "Street side" });
  const { views, withoutViewUsd } = core.spendingOverview(id);
  assert.deepEqual(views.map((view) => view.view).sort(), [front, garden].sort());
  const street = views.find((view) => view.view === front)!;
  assert.equal(street.name, "Street side");
  assert.equal(street.images, 2);
  near(street.totalUsd, 0.085809, "the street side");
  near(views.find((view) => view.view === garden)!.totalUsd, 0.1759575, "the garden, with its 4K version");
  near(withoutViewUsd, 2.08567889, "the assistant and the image of no recorded view");
});

test("what a view cost still counts, under a readable name, after the view was removed from the project", () => {
  const { id, front, totalUsd } = mixedProject();
  core.deleteInput(core.listInputs(id).find((input) => input.relPath === front)!.id);
  const overview = core.spendingOverview(id);
  const removed = overview.views.find((view) => view.view === front);
  assert.ok(removed, "the removed view is in the overview");
  near(removed.totalUsd, 0.085809, "the removed view");
  assert.ok(removed.name.trim(), "it has a name");
  assert.ok(!removed.name.includes("inputs/"), `its name is not a path: ${removed.name}`);
  near(sum(overview.views.map((view) => view.totalUsd)) + overview.withoutViewUsd, totalUsd, "by view");
});

test("the part of the spending that is only an estimate is told apart, for the project and for a request", () => {
  const { id, first, second } = mixedProject();
  const { estimatedUsd, requests } = core.spendingOverview(id);
  near(estimatedUsd, 0.03369, "the project");
  near(requests.find((request) => request.turnId === second)!.estimatedUsd, 0.03369, "the request with an estimated image");
  near(requests.find((request) => request.turnId === first)!.estimatedUsd, 0, "the request without one");
});

test("the overview gives the budget and what is left, as the top bar does", () => {
  const { id } = mixedProject();
  core.updateProject(id, { budgetUsd: 10 });
  const { spentUsd, budgetUsd, remainingUsd } = core.spendingOverview(id);
  assert.deepEqual({ spentUsd, budgetUsd, remainingUsd }, core.costSummary(id));
  assert.equal(budgetUsd, 10);
  near(remainingUsd, 7.65255461, "what is left");
});

test("a project with nothing spent has an overview of zeros, and an unknown project is refused", () => {
  const overview = core.spendingOverview(newProject());
  assert.deepEqual([overview.spentUsd, overview.assistantUsd, overview.imagesUsd, overview.estimatedUsd, overview.other.totalUsd, overview.withoutViewUsd], [0, 0, 0, 0, 0, 0]);
  assert.deepEqual([overview.requests, overview.views, overview.fourK], [[], [], { count: 0, usd: 0 }]);
  assert.throws(() => core.spendingOverview("no-such-project"), /not found/);
});

test("one request's figures are those of the overview; with no new images they still hold the assistant's cost", () => {
  const { id, first } = mixedProject();
  assert.deepEqual(core.turnSpending(id, first), core.spendingOverview(id).requests.find((request) => request.turnId === first));
  const words = ask(id, "What light would you use?");
  assistant(id, 0.61, words);
  const spending = core.turnSpending(id, words);
  assert.deepEqual([spending.images, spending.imagesUsd], [0, 0]);
  near(spending.assistantUsd, 0.61, "the assistant");
  near(spending.totalUsd, 0.61, "the total");
});

test("all projects together is the sum of what each project spent, and one project's overview leaves the others out", () => {
  const before = core.totalSpentUsd();
  const [one, two] = [mixedProject(), mixedProject()];
  assistant(two.id, 1, two.first);
  near(core.totalSpentUsd() - before, one.totalUsd + two.totalUsd + 1, "both projects");
  near(core.totalSpentUsd(), sum(core.listProjects().map((project) => core.costSummary(project.id).spentUsd)), "every project");
  near(core.spendingOverview(one.id).spentUsd, one.totalUsd, "the first project alone");
});
