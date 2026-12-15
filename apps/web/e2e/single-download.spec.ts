// Issue #87 (W19 · Readable file names on a single download). One browser download: a render saved
// from One view, at working size (the canvas's "Download" and the rail's Download tool) and in 4K,
// is saved under the view's name in the list and the render's version, the same words as in the
// zip of "Download all" (apps/web/test/single-download.test.ts specifies the route and the names);
// a renamed view is saved under its new name.
//
// It finds things by role and name, acts, and checks what the browser saved: the file's name and
// its bytes. How the downloads look is not tested (.claude/rules/testing.md).
//
// The stand-in agent names a view after its file ("from-above.jpg" gives a view whose file words
// are "from-above"). The image model is the stand-in, so the 4K file is free and immediate.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, sampleViewPath, seedProject, test } from "./support/harness.ts";

type StateInput = { id: string; filename: string; relPath: string };
type StateView = { id: string; inputId: string | null; relPath: string; name: string };
type StateArtifact = { kind: string; relPath: string; meta: Record<string, unknown>; createdAt: number };
type ProjectState = { inputs: StateInput[]; views: StateView[]; artifacts: StateArtifact[]; agent: { running: boolean } };

const ABOVE = /from.above/i;
const projectFolder = (projectId: string) => join(process.env.RENDERISM_E2E_DIR ?? "", "data", "projects", projectId);

const canvas = (page: Page) => page.getByRole("main");
const control = (page: Page, name: RegExp) => canvas(page).getByRole("link", { name }).or(canvas(page).getByRole("button", { name })).first();
const downloadWorking = (page: Page) => control(page, /^Download(?!.*4K)/i);
const download4k = (page: Page) => control(page, /^Download 4K/i);
const railTool = (page: Page, name: RegExp) => page.getByRole("toolbar").getByRole("button", { name });
const versionControl = (page: Page, n: number) => {
  const strip = canvas(page).getByRole("list", { name: /versions/i });
  const name = new RegExp(`\\bVersion ${n}\\b`);
  return strip.getByRole("button", { name }).or(strip.getByRole("link", { name })).first();
};

async function stateOf(request: APIRequestContext, projectId: string): Promise<ProjectState> {
  return (await (await request.get(`/api/projects/${projectId}/state`)).json()) as ProjectState;
}
async function agentIdle(request: APIRequestContext, projectId: string, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await stateOf(request, projectId);
    if (!state.agent.running) return state;
    if (Date.now() > deadline) throw new Error(`the stand-in agent did not finish within ${timeoutMs / 1000} s`);
    await new Promise((done) => setTimeout(done, 250));
  }
}
async function renderAll(request: APIRequestContext, projectId: string, renders: number) {
  const chat = await request.post(`/api/projects/${projectId}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);
  const state = await agentIdle(request, projectId);
  expect(state.artifacts.filter((a) => a.kind === "render").length, "renders when the stand-in agent finished").toBe(renders);
  return state;
}
/** What the browser saved when `click` ran: the name it was saved under and its bytes. */
async function saves(page: Page, click: () => Promise<void>) {
  const download = page.waitForEvent("download");
  await click();
  const saved = await download;
  return { name: saved.suggestedFilename(), bytes: readFileSync(await saved.path()) };
}

test("one render downloaded from One view is saved as <view name>-v<version>, at working size and in 4K, and under its new name once the view is renamed", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Readable single download" });
  const upload = await request.post(`/api/projects/${project.id}/inputs`, {
    multipart: { file: { name: "from-above.jpg", mimeType: "image/jpeg", buffer: readFileSync(sampleViewPath("from-above.jpg")) }, kind: "snapshot" },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  await renderAll(request, project.id, 1);
  const state = await renderAll(request, project.id, 2);
  const view = state.views.find((candidate) => ABOVE.test(candidate.name));
  expect(view, "the view from above is in the shot list").toBeTruthy();
  const [first, second] = state.artifacts.filter((a) => a.kind === "render" && a.meta.source === view!.relPath).sort((a, b) => a.createdAt - b.createdAt);
  // Approved, so that "Download 4K" saves at once instead of asking first (issue #41), and its 4K file made.
  const approved = await request.patch(`/api/views/${view!.id}`, { data: { review: "approved", render: second!.relPath } });
  expect(approved.ok(), await approved.text()).toBe(true);
  const made = await request.post(`/api/projects/${project.id}/renders`, { data: { render: second!.relPath } });
  expect(made.ok(), await made.text()).toBe(true);
  const fourKPath = ((await made.json()) as { hires: { relPath: string } }).hires.relPath;
  const secondBytes = readFileSync(join(projectFolder(project.id), second!.relPath));

  await page.goto(`${project.url}?phase=render&show=one&view=${view!.inputId}`);
  await expect(canvas(page).getByRole("heading", { name: ABOVE }).first()).toBeVisible();

  const fromCanvas = await saves(page, () => downloadWorking(page).click());
  expect(fromCanvas.name).toBe("from-above-v2.png");
  expect(fromCanvas.bytes.equals(secondBytes), "version 2's working-size file").toBe(true);

  const fromRail = await saves(page, () => railTool(page, /^Download\b/).click());
  expect(fromRail.name, "the rail's Download saves under the same name").toBe("from-above-v2.png");

  const fourK = await saves(page, () => download4k(page).click());
  expect(fourK.name).toBe("from-above-v2-4k.png");
  expect(fourK.bytes.equals(readFileSync(join(projectFolder(project.id), fourKPath))), "the 4K file").toBe(true);

  await versionControl(page, 1).click();
  const older = await saves(page, () => downloadWorking(page).click());
  expect(older.name, "the version shown, by its own number").toBe("from-above-v1.png");
  expect(older.bytes.equals(readFileSync(join(projectFolder(project.id), first!.relPath)))).toBe(true);

  const renamed = await request.patch(`/api/views/${view!.id}`, { data: { name: "North court" } });
  expect(renamed.ok(), await renamed.text()).toBe(true);
  await page.goto(`${project.url}?phase=render&show=one&view=${view!.inputId}`);
  await expect(canvas(page).getByRole("heading", { name: /north court/i }).first()).toBeVisible();
  await versionControl(page, 2).click();
  const afterRename = await saves(page, () => downloadWorking(page).click());
  expect(afterRename.name, "a renamed view downloads under its new name").toBe("north-court-v2.png");
});

// Added after GREEN, at the implementer's request: in All views, the rail's Download saves the
// selected view's chosen render, under the same readable name.
test("in All views, the rail's Download saves the selected view's chosen render as <view name>-v<version>", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Readable rail download" });
  const upload = await request.post(`/api/projects/${project.id}/inputs`, {
    multipart: { file: { name: "from-above.jpg", mimeType: "image/jpeg", buffer: readFileSync(sampleViewPath("from-above.jpg")) }, kind: "snapshot" },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  const state = await renderAll(request, project.id, 1);
  const view = state.views.find((candidate) => ABOVE.test(candidate.name));
  expect(view, "the view from above is in the shot list").toBeTruthy();
  const chosen = state.artifacts.find((a) => a.kind === "render" && a.meta.source === view!.relPath);
  expect(chosen, "the view has its render").toBeTruthy();

  await page.goto(`${project.url}?phase=render&view=${view!.inputId}`);
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();

  const saved = await saves(page, () => railTool(page, /^Download\b/).click());
  expect(saved.name).toBe("from-above-v1.png");
  expect(saved.bytes.equals(readFileSync(join(projectFolder(project.id), chosen!.relPath))), "the chosen render's working-size file").toBe(true);
});
