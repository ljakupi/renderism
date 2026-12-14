// Issue #41 (W3 · Per-view review state), the flows an architect goes through in the browser. The
// decisions behind them are unit-tested (test/review-state.test.ts, test/needs-changes.test.ts,
// packages/core/test/review-state.test.ts); these tests check that the flows work from end to end
// and assert on what happened: what the server stored, which requests were made, the file saved,
// the address. How the states, the count and the buttons look and are worded is reviewed in the
// running app (.claude/rules/testing.md).
//
// What these tests find in the page:
// - One view (#60) has an "Approve" button and a "Needs changes" button (names starting with those
//   words) in the canvas, the page's main region.
// - "Needs changes" puts the focus in a text field for the note; typing the note and pressing
//   Enter sends it, through the chat route (POST /api/projects/<id>/chat), as the composer does.
// - Render's filters (#59) are buttons or links in the canvas named "<state> <count>"; the
//   approved state's filter starts with "Approved".
// - "Download 4K" (a control whose name says download and 4K) on a view that is not approved asks
//   first, in a dialog (role dialog or alertdialog) that closes with Escape and makes nothing; its
//   button whose name says download or 4K makes the 4K file and saves it. On an approved view
//   "Download 4K" makes and saves the file at once, without a question.
// - The project's state (GET /api/projects/<id>/state) holds `views`, each with `review`
//   ("approved" | "needs-changes" | null).
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, pngSize, seedProject, test } from "./support/harness.ts";
import { readFileSync } from "node:fs";

type StateView = { id: string; relPath: string; name: string; review?: string | null };
type StateArtifact = { kind: string; relPath: string; createdAt: number; meta: Record<string, unknown> };
type StateJob = { type: string; status: string };
type StateMessage = { role: string; data: { text?: string } };
type ProjectState = { views: StateView[]; artifacts: StateArtifact[]; jobs: StateJob[]; messages: StateMessage[]; agent: { running: boolean } };

const STREET = /street.side/i;
const ABOVE = /from.above/i;
const DOWNLOAD_4K = /download.*4k/i;
const DOWNLOAD = /download(?!.*4k)/i;
const NOTE = "The neighbouring wall should be plain grey, with no joints.";

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const canvas = (page: Page) => page.getByRole("main");
const control = (scope: Locator | Page, name: RegExp) => scope.getByRole("link", { name }).or(scope.getByRole("button", { name }));
const grid = (page: Page) => canvas(page).getByRole("list", { name: /\bviews\b/i });
const tiles = (page: Page) => grid(page).getByRole("listitem");
const tile = (page: Page, name: RegExp) => tiles(page).filter({ hasText: name });
const filterName = (label: string, count: number) => new RegExp(`^${escape(label)}\\b\\D*\\b${count}\\b`);
const filter = (page: Page, label: string, count: number) => control(canvas(page), filterName(label, count));
const approveButton = (page: Page) => canvas(page).getByRole("button", { name: /^Approve\b/i }).first();
const needsChangesButton = (page: Page) => canvas(page).getByRole("button", { name: /^Needs changes\b/i }).first();
const question = (page: Page) => page.getByRole("dialog").or(page.getByRole("alertdialog"));
/** Deliver's entries that name the view and have a working-size Download. */
const deliverRow = (page: Page, name: RegExp) =>
  canvas(page).getByRole("row").or(canvas(page).getByRole("listitem")).filter({ hasText: name }).filter({ has: control(page, DOWNLOAD) }).first();

async function stateOf(request: APIRequestContext, projectId: string): Promise<ProjectState> {
  return (await (await request.get(`/api/projects/${projectId}/state`)).json()) as ProjectState;
}
const viewNamed = (state: ProjectState, name: RegExp) => {
  const view = state.views.find((candidate) => name.test(candidate.name));
  if (!view) throw new Error(`no view named ${name} in the project`);
  return view;
};
const rendersOf = (state: ProjectState, view: StateView) => state.artifacts.filter((a) => a.kind === "render" && a.meta.source === view.relPath).length;
const upscales = (state: ProjectState) => state.jobs.filter((job) => job.type === "render.upscale").length;
/** Approve a view as "Approve" does, naming its chosen render (marked final, else the newest). */
async function approve(request: APIRequestContext, projectId: string, viewId: string) {
  const state = await stateOf(request, projectId);
  const view = state.views.find((candidate) => candidate.id === viewId);
  const renders = state.artifacts.filter((a) => a.kind === "render" && a.meta.source === view?.relPath).sort((a, b) => a.createdAt - b.createdAt);
  const chosen = renders.find((a) => a.meta.final) ?? renders.at(-1);
  expect(chosen, "the view has a render to approve").toBeTruthy();
  const response = await request.patch(`/api/views/${viewId}`, { data: { review: "approved", render: chosen!.relPath } });
  expect(response.ok(), await response.text()).toBe(true);
}

/** Wait until the page has hydrated and its one event stream is open. */
async function openLive(page: Page, address: string) {
  await page.addInitScript(() => {
    const Original = window.EventSource;
    const sources: EventSource[] = [];
    (window as unknown as { __eventSources: EventSource[] }).__eventSources = sources;
    window.EventSource = class extends Original {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        sources.push(this);
      }
    } as typeof EventSource;
  });
  await page.goto(address);
  await expect
    .poll(() => page.evaluate(() => ((window as unknown as { __eventSources?: EventSource[] }).__eventSources ?? []).filter((s) => s.readyState === EventSource.OPEN).length), {
      message: "the project's event stream is open",
      timeout: 60_000,
    })
    .toBe(1);
  await page.waitForTimeout(300);
}
/** Open Render on All views and choose the view's tile: One view of that view. */
async function openOneView(page: Page, url: string, name: RegExp) {
  await openLive(page, `${url}?phase=render`);
  await control(tile(page, name), name).first().click();
  await expect(page).toHaveURL(/[?&]view=/);
  await expect(canvas(page).getByRole("heading", { name }).first()).toBeVisible();
}
type Sent = { method: string; url: string; body: string };
function requestLog(page: Page): Sent[] {
  const log: Sent[] = [];
  page.on("request", (sent) => log.push({ method: sent.method(), url: decodeURIComponent(sent.url()), body: sent.postData() ?? "" }));
  return log;
}
/** Requests that make a 4K file (the only non-GET request to the renders route that does). */
const fourKMade = (log: Sent[], projectId: string) => log.filter((sent) => sent.method === "POST" && sent.url.includes(`/api/projects/${projectId}/renders`));

// =============================================================================================
// Criterion: setting a state survives a reload and shows in the gallery with the count.
// (The count's arithmetic is unit-tested; how it reads is reviewed in the app.)
// =============================================================================================

test("approve: Approve in One view is stored, survives a reload, and Render's Approved filter shows that view alone", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Approve a view", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  await openOneView(page, project.url, STREET);
  await approveButton(page).click();
  await expect
    .poll(async () => (await stateOf(request, project.id)).views.map((view) => [view.name, view.review ?? null]), { message: "the server stored the street side as approved" })
    .toEqual([["Street side", "approved"], ["From above", null]]);

  // Opened again: a reload of Render, All views.
  await openLive(page, `${project.url}?phase=render`);
  await filter(page, "Approved", 1).first().click();
  await expect(page).toHaveURL(/[?&]phase=render(&|$)/);
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page).first()).toContainText(STREET);
});

// =============================================================================================
// Criterion: "Needs changes" with a note starts an agent turn that renders only that view; when
// the new render is delivered the view is back to review.
// =============================================================================================

test("needs changes: the note goes to the assistant through the chat, which renders that view alone; the view is then back to review and the other keeps its approval", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Needs changes", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const seeded = await stateOf(request, project.id);
  const street = viewNamed(seeded, STREET);
  const above = viewNamed(seeded, ABOVE);
  await approve(request, project.id, above.id);
  const log = requestLog(page);

  await openOneView(page, project.url, STREET);
  await needsChangesButton(page).click();
  await page.keyboard.type(NOTE);
  await page.keyboard.press("Enter");

  await expect
    .poll(() => log.filter((sent) => sent.method === "POST" && sent.url.includes(`/api/projects/${project.id}/chat`) && sent.body.includes(NOTE)).length, { message: "the note was sent through the chat route" })
    .toBe(1);
  await expect
    .poll(async () => {
      const state = await stateOf(request, project.id);
      return { running: state.agent.running, street: rendersOf(state, street) };
    }, { message: "the assistant delivered a new render of the street side", timeout: 90_000 })
    .toEqual({ running: false, street: 2 });

  const after = await stateOf(request, project.id);
  expect(rendersOf(after, above), "the view from above was not rendered").toBe(1);
  expect(after.views.map((view) => [view.name, view.review ?? null]), "the street side is back to review; the view from above is still approved").toEqual([["Street side", null], ["From above", "approved"]]);
  expect(after.messages.filter((m) => m.role === "user").some((m) => (m.data.text ?? "").includes(NOTE)), "the note is in the conversation").toBe(true);
});

// =============================================================================================
// Criterion: "Download 4K" on a view that is not approved asks first. Scope: it is offered on
// approved views (without a question).
// =============================================================================================

test("4K: in One view, Download 4K of a view that is not approved asks first; closing the question makes nothing; confirming makes and saves the 4K file", async ({ page, request }) => {
  const project = await seedProject(request, { title: "4K asks first", views: ["street-side.jpg"], renders: true });
  const log = requestLog(page);
  await openOneView(page, project.url, STREET);

  await control(canvas(page), DOWNLOAD_4K).first().click();
  await expect(question(page), "a question is asked before the 4K file is made").toBeVisible();
  await page.waitForTimeout(800);
  expect(fourKMade(log, project.id), "nothing is made while the question is open").toEqual([]);

  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  await page.waitForTimeout(800);
  expect(fourKMade(log, project.id), "closing the question makes nothing").toEqual([]);
  expect(upscales(await stateOf(request, project.id)), "no 4K file was made").toBe(0);

  await control(canvas(page), DOWNLOAD_4K).first().click();
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await question(page).getByRole("button", { name: /download|4k/i }).first().click();
  const size = pngSize(readFileSync(await (await download).path()));
  expect(Math.max(size.width, size.height), `the 4K file is ${size.width} x ${size.height}`).toBeGreaterThanOrEqual(5000);
  expect(fourKMade(log, project.id).length, "one request made the 4K file").toBe(1);
});

test("4K: in Deliver, Download 4K of an approved view makes and saves the file without a question; on a view that is not approved it asks first", async ({ page, request }) => {
  const project = await seedProject(request, { title: "4K of an approved view", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  await approve(request, project.id, viewNamed(await stateOf(request, project.id), STREET).id);
  const log = requestLog(page);
  await openLive(page, `${project.url}?phase=deliver`);

  const download = page.waitForEvent("download", { timeout: 60_000 });
  await control(deliverRow(page, STREET), DOWNLOAD_4K).first().click();
  const size = pngSize(readFileSync(await (await download).path()));
  expect(Math.max(size.width, size.height), `the 4K file is ${size.width} x ${size.height}`).toBeGreaterThanOrEqual(5000);
  await expect(question(page), "no question for an approved view").toHaveCount(0);
  expect(fourKMade(log, project.id).length).toBe(1);

  await control(deliverRow(page, ABOVE), DOWNLOAD_4K).first().click();
  await expect(question(page), "the view from above is not approved: a question first").toBeVisible();
  await page.waitForTimeout(800);
  expect(fourKMade(log, project.id).length, "nothing more is made while the question is open").toBe(1);
  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  expect(upscales(await stateOf(request, project.id)), "one 4K file in all").toBe(1);
});
