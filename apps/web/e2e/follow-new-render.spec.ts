// Issue #86 (W18 · One view follows a new render), the flows in the browser, with the image model
// and the agent stubbed. The decision behind them is unit-tested (test/follow-new-render.test.ts);
// these tests check that the screen and the address follow (or keep) the version when a new render
// of the view arrives while One view is open. How One view looks is reviewed in the running app.
//
// What these tests find in the page (as e2e/one-view.spec.ts and e2e/review-state.spec.ts do):
// - One view opens from Render by choosing a view's tile; the address holds view=<id> and the
//   version shown as version=<n>.
// - The render shown is an img in the canvas whose accessible name starts with "Render", showing
//   the version's file (its working-size copy or a thumbnail of it).
// - The versions are a list named "...versions..." with a button or link "Version n" per version.
// - "Needs changes" puts the focus in a text field for the note; Enter sends it to the assistant,
//   whose stand-in renders that view again.
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, seedProject, test } from "./support/harness.ts";

type StateView = { id: string; relPath: string; name: string };
type StateArtifact = { kind: string; relPath: string; createdAt: number; meta: Record<string, unknown> };
type ProjectState = { views: StateView[]; artifacts: StateArtifact[]; agent: { running: boolean } };

const STREET = /street.side/i;
const NOTE = "The neighbouring wall should be plain grey, with no joints.";

const canvas = (page: Page) => page.getByRole("main");
const control = (scope: Locator, name: RegExp) => scope.getByRole("link", { name }).or(scope.getByRole("button", { name })).first();
const tile = (page: Page, name: RegExp) => canvas(page).getByRole("list", { name: /\bviews\b/i }).getByRole("listitem").filter({ hasText: name });
const renderImage = (page: Page) => canvas(page).getByRole("img", { name: /^Render\b/ }).filter({ visible: true }).first();
const strip = (page: Page) => canvas(page).getByRole("list", { name: /versions/i });
const versionControl = (page: Page, n: number) => control(strip(page), new RegExp(`\\bVersion ${n}\\b`));
const needsChangesButton = (page: Page) => canvas(page).getByRole("button", { name: /^Needs changes\b/i }).first();

const stem = (relPath: string) => relPath.replace(/\.[^./]+$/, "");
const atVersion = (n: number) => new RegExp(`[?&]version=${n}(&|$)`);
const fileOf = (image: Locator) => image.evaluate((img: HTMLImageElement) => decodeURIComponent(img.currentSrc || img.src));

async function stateOf(request: APIRequestContext, projectId: string): Promise<ProjectState> {
  return (await (await request.get(`/api/projects/${projectId}/state`)).json()) as ProjectState;
}
function streetRenders(state: ProjectState): StateArtifact[] {
  const view = state.views.find((candidate) => STREET.test(candidate.name));
  if (!view) throw new Error("no street side view in the project");
  return state.artifacts.filter((a) => a.kind === "render" && a.meta.source === view.relPath).sort((a, b) => a.createdAt - b.createdAt);
}
/** Wait until the stand-in agent has finished and the street side has `count` renders; returns them, oldest first. */
async function streetRendered(request: APIRequestContext, projectId: string, count: number): Promise<StateArtifact[]> {
  await expect
    .poll(async () => {
      const state = await stateOf(request, projectId);
      return { running: state.agent.running, renders: streetRenders(state).length };
    }, { message: `the street side has ${count} renders`, timeout: 90_000 })
    .toEqual({ running: false, renders: count });
  return streetRenders(await stateOf(request, projectId));
}
/** Ask the stand-in agent, through the chat route, to render the views again. */
async function renderAgain(request: APIRequestContext, projectId: string) {
  const chat = await request.post(`/api/projects/${projectId}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);
}

/** Open Render, wait for the page's one event stream, and choose the view's tile: One view of that view. */
async function openOneView(page: Page, url: string, name: RegExp) {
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
  await page.goto(`${url}?phase=render`);
  await expect
    .poll(() => page.evaluate(() => ((window as unknown as { __eventSources?: EventSource[] }).__eventSources ?? []).filter((s) => s.readyState === EventSource.OPEN).length), {
      message: "the project's event stream is open",
      timeout: 60_000,
    })
    .toBe(1);
  await page.waitForTimeout(300);
  await control(tile(page, name), name).click();
  await expect(canvas(page).getByRole("heading", { name }).first()).toBeVisible();
}
/** The render on the canvas shows this version's file. */
async function showsVersion(page: Page, render: StateArtifact) {
  await expect.poll(() => fileOf(renderImage(page)), { message: `the canvas shows ${render.relPath}` }).toContain(`${stem(render.relPath)}.`);
}

// =============================================================================================
// Criterion: looking at the chosen version, a new render of the view moves the screen and the
// address to the new version.
// =============================================================================================

test("follow: looking at the chosen version, the new render that Needs changes brings moves the screen and the address to it", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Follow a new render", views: ["street-side.jpg"], renders: true });
  const [first] = await streetRendered(request, project.id, 1);
  await openOneView(page, project.url, STREET);
  await expect(page).toHaveURL(atVersion(1));
  await showsVersion(page, first!);

  await needsChangesButton(page).click();
  await page.keyboard.type(NOTE);
  await page.keyboard.press("Enter");
  const [, second] = await streetRendered(request, project.id, 2);

  await expect(page, "the address moved to the new version").toHaveURL(atVersion(2));
  await showsVersion(page, second!);
  await page.reload();
  await expect(canvas(page).getByRole("heading", { name: STREET }).first()).toBeVisible();
  await showsVersion(page, second!);
});

// =============================================================================================
// Criterion: looking at an older version, a new render leaves the screen and the address on it.
// =============================================================================================

test("stay (regression guard): looking at an older version, a new render of the view leaves the screen and the address on that version", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Stay on an older version", views: ["street-side.jpg"], renders: true });
  await renderAgain(request, project.id);
  const [first] = await streetRendered(request, project.id, 2);
  await openOneView(page, project.url, STREET);
  await versionControl(page, 1).click();
  await expect(page).toHaveURL(atVersion(1));
  await showsVersion(page, first!);

  await renderAgain(request, project.id);
  await streetRendered(request, project.id, 3);
  // The page has the new render (the strip offers it) and still shows the version the user chose.
  await expect(versionControl(page, 3), "the page received the new render").toBeVisible();
  await page.waitForTimeout(500);
  await expect(page, "the address stays on version 1").toHaveURL(atVersion(1));
  await showsVersion(page, first!);
});
