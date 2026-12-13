// Issue #58, added after review, from apps/web's rules ("every state is designed: ... a failed
// image"; "a control that cannot work yet is absent or says why"; dialogs behave as dialogs) and the
// issue's "the brief ... can be read and edited as today":
// - a reference photo or a render whose file cannot be loaded says so, with no broken image;
// - while the assistant works, the start card and the brief's Save say why they cannot be used;
// - an unsaved edit of the brief is not lost when its dialog is closed;
// - a text selection that ends over the backdrop does not close the dialog.
//
// The contract of the Look canvas is the one written at the top of look.spec.ts.
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, SAMPLE_VIEWS, seedProject, test } from "./support/harness.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const referencePath = (name: string) => join(repoRoot, "evals", "fixtures", "sample-building", "references", name);

type StateInput = { id: string; kind: string; filename: string; relPath: string };
type StateArtifact = { id: string; kind: string; relPath: string; meta: { source?: string; web?: string; width?: number; height?: number } };
type State = { project: { briefScene: string; briefLook: string; briefViews: string }; inputs: StateInput[]; artifacts: StateArtifact[] };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const canvas = (page: Page) => page.getByRole("main");
const refItems = (page: Page) => canvas(page).getByRole("list", { name: /^references?\b/i }).getByRole("listitem");
const removeButton = (scope: Locator | Page, name: string) => scope.getByRole("button", { name: new RegExp(`(?=.*remove)(?=.*${escape(name)})`, "i") });
const refItem = (page: Page, name: string) => refItems(page).filter({ has: removeButton(page, name) });
const readBrief = (page: Page) => canvas(page).getByRole("button", { name: /read the brief/i }).or(canvas(page).getByRole("link", { name: /read the brief/i }));
const renderCard = (page: Page, view: RegExp) => canvas(page).getByRole("link", { name: view }).or(canvas(page).getByRole("button", { name: view }));
const startAction = (page: Page) => canvas(page).getByRole("button", { name: /create renders/i });
/** A sentence that an image cannot be shown or loaded. */
// No word boundary after the verb: the card's text runs on into the file or view name ("…can't be shownboard-warm.jpg").
const CANNOT_SHOW = /\b(can(no|’|')t|could ?n[o’']t|could not)\b[^.]*\b(shown|show|loaded|load|opened|open|read)/i;
const ASSISTANT_WORKING = /assistant[^.]*\b(working|busy)\b/i;

const projectFolder = (projectId: string) => join(process.env.RENDERISM_E2E_DIR ?? "", "data", "projects", projectId);
async function stateOf(request: APIRequestContext, projectId: string): Promise<State> {
  return (await (await request.get(`/api/projects/${projectId}/state`)).json()) as State;
}
/** Make an image of the project unreadable, as a file lost from disk: the file, its browser copy and every thumbnail of it go. */
function loseFile(projectId: string, relPaths: string[]) {
  const folder = projectFolder(projectId);
  for (const relPath of relPaths) rmSync(join(folder, relPath), { force: true });
  const thumbs = join(folder, "thumbs");
  for (const size of (() => { try { return readdirSync(thumbs); } catch { return []; } })()) {
    for (const relPath of relPaths) rmSync(join(thumbs, size, `${relPath}.jpg`), { force: true });
  }
}

async function trackEventStreams(page: Page) {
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
}
async function ready(page: Page) {
  await expect
    .poll(() => page.evaluate(() => ((window as unknown as { __eventSources?: EventSource[] }).__eventSources ?? []).filter((s) => s.readyState === EventSource.OPEN).length), {
      message: "the project's event stream is open",
      timeout: 60_000,
    })
    .toBe(1);
}
/** The server's event that the assistant started or stopped working, delivered to the page's open stream. */
const announceAssistant = (page: Page, running: boolean) =>
  page.evaluate((running) => {
    const source = ((window as unknown as { __eventSources: EventSource[] }).__eventSources ?? []).find((s) => s.readyState === EventSource.OPEN);
    if (!source) throw new Error("no open event stream");
    const event = running ? { type: "agent.status", running: true, activity: "Rendering: street-side" } : { type: "agent.status", running: false };
    source.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(event) }));
  }, running);
async function openLook(page: Page, url: string) {
  await trackEventStreams(page);
  await page.goto(`${url}?phase=look`);
  await expect(canvas(page).getByRole("heading", { name: "Look", exact: true })).toBeVisible();
  await ready(page);
}

/** Visible images in an element that finished loading without a picture: what the browser shows as a broken image. */
const brokenImages = (scope: Locator) =>
  scope.evaluate((root) => [...root.querySelectorAll("img")].filter((img) => img.checkVisibility() && img.complete && img.naturalWidth === 0 && (img.currentSrc || img.src)).map((img) => img.currentSrc || img.src));

// ---------------------------------------------------------------------------------------------
// Images that cannot be loaded
// ---------------------------------------------------------------------------------------------

test.describe("files that cannot be loaded", () => {
  // The browser reports each image it could not fetch in the console; that is the situation under test.
  test.use({ allowedConsoleErrors: [/Failed to load resource: .*\/api\/projects\/[^/]+\/(thumbs|files)\//] });

  test("references: a reference photo whose file cannot be read says it cannot be shown, with no broken image, on a page loaded fresh", async ({ page, request }) => {
    const project = await seedProject(request, { title: "Lost reference", views: ["street-side.jpg"] });
    for (const name of ["board-warm.jpg", "board-cool.jpg"]) {
      const response = await request.post(`/api/projects/${project.id}/inputs`, { multipart: { file: { name, mimeType: "image/jpeg", buffer: readFileSync(referencePath(name)) }, kind: "reference" } });
      expect(response.status(), await response.text()).toBe(201);
    }
    const lost = (await stateOf(request, project.id)).inputs.find((input) => input.filename === "board-warm.jpg")!;
    loseFile(project.id, [lost.relPath]);

    await openLook(page, project.url);
    const card = refItem(page, "board-warm.jpg");
    await expect(card, "the photo keeps its card").toHaveCount(1);
    await expect(card, "the card says the photo cannot be shown").toContainText(CANNOT_SHOW);
    await expect.poll(() => brokenImages(card), { message: "no broken image on the card" }).toEqual([]);
    await expect(removeButton(card, "board-warm.jpg"), "it can still be removed").toBeVisible();

    const good = refItem(page, "board-cool.jpg");
    await expect.poll(() => good.locator("img").first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: "the other photo loads" }).toBe(true);
    await expect(good, "the other photo says nothing of the kind").not.toContainText(CANNOT_SHOW);
  });

  test("renders: a chosen render whose file cannot be loaded says it cannot be shown, with no broken image, in a box with the render's proportions", async ({ page, request }) => {
    const project = await seedProject(request, { title: "Lost render", views: [...SAMPLE_VIEWS], renders: true });
    const state = await stateOf(request, project.id);
    const street = state.inputs.find((input) => input.filename === "street-side.jpg")!;
    const render = state.artifacts.find((artifact) => artifact.kind === "render" && artifact.meta.source === street.relPath)!;
    const { width, height } = render.meta;
    expect(width && height, "the render's size is stored").toBeTruthy();
    loseFile(project.id, [render.relPath, render.meta.web ?? render.relPath.replace(/\.png$/, ".web.jpg")]);

    await openLook(page, project.url);
    const card = renderCard(page, /street.side/i);
    await expect(card).toHaveCount(1);
    await expect(card, "the card says the render cannot be shown").toContainText(CANNOT_SHOW);
    await expect.poll(() => brokenImages(card), { message: "no broken image on the card" }).toEqual([]);
    const box = await card.evaluate((root) => {
      const parts = [...root.querySelectorAll("*")].filter((element) => element.checkVisibility()).map((element) => element.getBoundingClientRect());
      const largest = parts.sort((a, b) => b.width * b.height - a.width * a.height)[0];
      return largest ? { width: largest.width, height: largest.height } : null;
    });
    expect(box, "the card keeps a box where the render was").not.toBeNull();
    const ratio = box!.width / box!.height;
    expect(Math.abs(ratio - width! / height!) / (width! / height!), `the box is ${Math.round(box!.width)} × ${Math.round(box!.height)}, the render ${width} × ${height}`).toBeLessThan(0.03);

    await expect(renderCard(page, /from.above/i), "the other render is shown").not.toContainText(CANNOT_SHOW);
  });
});

// ---------------------------------------------------------------------------------------------
// While the assistant works
// ---------------------------------------------------------------------------------------------

test("start: while the assistant works on a project with views and no look, the start card says so instead of offering a button that cannot work; once it has finished, the start action works", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Start while working", views: ["street-side.jpg"] });
  await openLook(page, project.url);
  await expect(startAction(page)).toBeEnabled();

  await announceAssistant(page, true);
  await expect(canvas(page), "the start card says the assistant is working").toContainText(ASSISTANT_WORKING);
  if (await startAction(page).count()) await expect(startAction(page), "the start action cannot be used meanwhile").toBeDisabled();

  await announceAssistant(page, false);
  await expect(startAction(page), "the start action is offered again").toBeEnabled();
  await expect(canvas(page)).not.toContainText(ASSISTANT_WORKING);
});

async function editTheLook(page: Page) {
  await readBrief(page).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^edit\b/i }).click();
  return dialog;
}

test("read the brief: while the assistant works, Save cannot be used and the dialog says why; once it has finished, Save works", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Save while working", views: ["street-side.jpg"], renders: true });
  await openLook(page, project.url);
  const dialog = await editTheLook(page);
  await dialog.getByRole("textbox", { name: /\blook\b/i }).fill("Overcast morning light. Wet paving.");
  const save = dialog.getByRole("button", { name: /^save\b/i });
  await expect(save).toBeEnabled();

  await announceAssistant(page, true);
  await expect(dialog, "the dialog says the assistant is working").toContainText(ASSISTANT_WORKING);
  if (await save.count()) await expect(save, "Save cannot be used while the assistant works").toBeDisabled();
  await expect(dialog.getByRole("textbox", { name: /\blook\b/i }), "the edit is still there").toHaveValue("Overcast morning light. Wet paving.");

  await announceAssistant(page, false);
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(async () => (await stateOf(request, project.id)).project.briefLook).toBe("Overcast morning light. Wet paving.");
});

// ---------------------------------------------------------------------------------------------
// An unsaved edit, and selecting text
// ---------------------------------------------------------------------------------------------

const DRAFT = "Golden hour from the west, long warm shadows across the forecourt. Brick glows.";

for (const how of ["Escape", "the Close button"] as const) {
  test(`read the brief: an unsaved edit is not lost when the dialog is closed with ${how}: the user is asked, or reopening shows the edit; nothing is saved`, async ({ page, request }) => {
    const project = await seedProject(request, { title: `Draft kept (${how})`, views: ["street-side.jpg"], renders: true });
    const before = (await stateOf(request, project.id)).project.briefLook;
    await openLook(page, project.url);
    const dialog = await editTheLook(page);
    await dialog.getByRole("textbox", { name: /\blook\b/i }).fill(DRAFT);

    if (how === "Escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: /^close$/i }).click();

    const asking = page.getByRole("alertdialog").or(page.getByRole("dialog").filter({ hasText: /\?/ }));
    if (await asking.count()) {
      // The user is asked before the edit goes.
      await expect(asking.first()).toBeVisible();
    } else {
      await expect(dialog, "the dialog closes").toBeHidden();
      await readBrief(page).click();
      await expect(page.getByRole("dialog").getByRole("textbox", { name: /\blook\b/i }), "reopening shows the unsaved edit").toHaveValue(DRAFT);
    }
    expect((await stateOf(request, project.id)).project.briefLook, "closing saved nothing").toBe(before);
  });
}

test("read the brief: pressing inside the dialog and releasing over the backdrop (selecting text) does not close it", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Select text", views: ["street-side.jpg"], renders: true });
  const scene = (await stateOf(request, project.id)).project.briefScene;
  await openLook(page, project.url);
  await readBrief(page).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  const text = dialog.getByText(scene.slice(0, 40), { exact: false }).first();
  const from = (await text.boundingBox())!;
  const frame = (await dialog.boundingBox())!;
  expect(frame.x, "fixture: there is backdrop to the left of the dialog").toBeGreaterThan(20);
  await page.mouse.move(from.x + 4, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(frame.x - 10, frame.y + frame.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(dialog, "the dialog stays open").toBeVisible();
  await page.waitForTimeout(300);
  await expect(dialog, "the dialog is still open a moment later").toBeVisible();
});
