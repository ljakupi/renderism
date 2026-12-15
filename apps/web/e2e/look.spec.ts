// Issue #58: the Look phase. References, the look in one line with the full brief in a dialog, the
// renders to judge the look on, and the action that starts the first renders.
//
// One browser test per flow (issue #82; this file also holds what look-review.spec.ts and
// look-followups.spec.ts tested). They find things by role and name, act, and check what happened
// (what the server stored, which uploads were sent, the address). How Look looks (the primary
// button, shadows on photographs, what is not shown, the layout at a width) is reviewed in the
// running app (.claude/rules/testing.md, "Tests cover what the app does, not how it looks").
//
// What these tests find in the page:
// - the canvas is the page's main region; its page title "Look" stays a heading;
// - the reference photos are a list named "References"; every reference photo, and every file being
//   added as one, is one of its list items. A reference photo's item holds its image and a remove
//   button named with "Remove" and the file name. While a file uploads its item holds the file name
//   and a progressbar. A file that cannot be used keeps its item, with the file name, what is wrong,
//   and a button that dismisses it;
// - "Add a photo" is a button in the canvas; it opens the file chooser;
// - dropping files anywhere on the Look canvas adds them as reference photos;
// - when a look exists, the canvas shows `lookSummary(project.briefLook)` from apps/web/lib/look.ts
//   and a button (or link) "Read the brief", which opens a dialog holding the whole brief. There the
//   look is a text box named with "Look" (after an "Edit" button when the dialog opens for reading),
//   saved with a button named "Save ...", and the dialog closes with Escape or a "Close" button;
// - each render to judge the look on is a link or a button in the canvas, named with the view's name,
//   holding the chosen version's image and "Version <n>"; opening it goes to ?phase=render&view=<id>;
// - the start action is the button "Create renders", with its cost in dollars on the button.
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, SAMPLE_VIEWS, sampleViewPath, seedProject, test, waitForRenders } from "./support/harness.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const referencePath = (name: string) => join(repoRoot, "evals", "fixtures", "sample-building", "references", name);
const REFERENCES = ["board-warm.jpg", "board-cool.jpg"] as const;

/** The pure functions of the Look phase and the shell, loaded in each test so that a missing module fails the tests, not the file. */
const look = () => import("../lib/look.ts");
const shell = () => import("../lib/phases.ts");

type FileSpec = { name: string; mimeType: string; buffer: Buffer };
type StateInput = { id: string; kind: string; filename: string; relPath: string };
type StateArtifact = { id: string; kind: string; relPath: string; meta: { source?: string; attempt?: number; web?: string } };
type StateProject = { briefScene: string; briefLook: string; briefViews: string };
type State = { project: StateProject; inputs: StateInput[]; artifacts: StateArtifact[] };

const STREET = readFileSync(sampleViewPath("street-side.jpg"));
const jpeg = (name: string, buffer: Buffer): FileSpec => ({ name, mimeType: "image/jpeg", buffer });
const reference = (name: (typeof REFERENCES)[number]) => jpeg(name, readFileSync(referencePath(name)));

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normal = (text: string) => text.replace(/\s+/g, " ").trim();
const canvas = (page: Page) => page.getByRole("main");
const rail = (page: Page) => page.getByRole("toolbar");
const refItems = (page: Page) => canvas(page).getByRole("list", { name: /^references?\b/i }).getByRole("listitem");
const removeButton = (scope: Locator | Page, name: string) => scope.getByRole("button", { name: new RegExp(`(?=.*remove)(?=.*${escape(name)})`, "i") });
/** A reference photo's item (found by its remove button), or the item of a file on its way or refused (found by its name). */
const refItem = (page: Page, name: string) => refItems(page).filter({ has: removeButton(page, name) }).or(refItems(page).filter({ hasText: name }));
const photoItems = (page: Page) => refItems(page).filter({ has: page.locator("img") });
const addPhoto = (page: Page) => canvas(page).getByRole("button", { name: /add a photo/i });
const readBrief = (page: Page) => canvas(page).getByRole("button", { name: /read the brief/i }).or(canvas(page).getByRole("link", { name: /read the brief/i }));
const renderCard = (page: Page, view: RegExp) =>
  canvas(page).getByRole("link", { name: view }).or(canvas(page).getByRole("button", { name: view })).filter({ has: page.locator("img") });
const startAction = (page: Page) => canvas(page).getByRole("button", { name: /create renders/i });
const toModel = (page: Page) => canvas(page).getByRole("link", { name: /model|add views/i }).or(canvas(page).getByRole("button", { name: /model|add views/i })).first();
const STREET_NAME = /street.side/i;
const ABOVE_NAME = /from.above/i;
const GARDEN_NAME = /garden.side/i;
const DOLLARS = /\$\s?\d+(\.\d{1,2})?/;
/** A sentence that the assistant is at work, so what it stands in for has to wait. */
const WAITS_FOR_ASSISTANT = /\bassistant\b[^.]*\b(working|works|busy|finished|done)\b/i;
/** A sentence that an image cannot be shown or loaded. */
// No word boundary after the verb: the card's text runs on into the file or view name ("…can't be shownboard-warm.jpg").
const CANNOT_SHOW = /\b(can(no|’|')t|could ?n[o’']t|could not)\b[^.]*\b(shown|show|loaded|load|opened|open|read)/i;

const projectFolder = (projectId: string) => join(process.env.RENDERISM_E2E_DIR ?? "", "data", "projects", projectId);
async function upload(request: APIRequestContext, projectId: string, file: FileSpec, kind: string) {
  const response = await request.post(`/api/projects/${projectId}/inputs`, { multipart: { file, kind } });
  expect(response.status(), await response.text()).toBe(201);
  const { inputs } = (await response.json()) as { inputs: StateInput[] };
  return inputs[0]!;
}
async function stateOf(request: APIRequestContext, projectId: string): Promise<State> {
  return (await (await request.get(`/api/projects/${projectId}/state`)).json()) as State;
}
async function inputsOf(request: APIRequestContext, projectId: string) {
  return (await stateOf(request, projectId)).inputs;
}
const referenceNames = async (request: APIRequestContext, projectId: string) =>
  (await inputsOf(request, projectId)).filter((input) => input.kind === "reference").map((input) => input.filename).sort();
const viewNames = async (request: APIRequestContext, projectId: string) =>
  (await inputsOf(request, projectId)).filter((input) => input.kind === "snapshot").map((input) => input.filename).sort();
/** Ask the stand-in agent for renders, as "Create renders" does, and wait until `total` renders exist. */
async function runRenders(request: APIRequestContext, projectId: string, total: number) {
  const chat = await request.post(`/api/projects/${projectId}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);
  await waitForRenders(request, projectId, total);
}
/** The sample building as `node evals/seed.ts sample-building` makes it (two views, two reference photos), then rendered once. */
async function seedSampleBuilding(request: APIRequestContext, title: string, { renders = true } = {}) {
  const project = await seedProject(request, { title, views: [...SAMPLE_VIEWS] });
  for (const name of REFERENCES) await upload(request, project.id, reference(name), "reference");
  if (renders) await runRenders(request, project.id, SAMPLE_VIEWS.length);
  return project;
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

/** Counts the EventSources the page creates, so a test can wait until the page is live and hand it events. */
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
async function openLook(page: Page, url: string) {
  await trackEventStreams(page);
  await page.goto(`${url}?phase=look`);
  await expect(canvas(page).getByRole("heading", { name: "Look", exact: true })).toBeVisible();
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
/** Mark the document, so a test can tell later that the page was not reloaded. */
const markDocument = (page: Page) => page.evaluate(() => ((window as unknown as { __sameDocument: boolean }).__sameDocument = true));
const sameDocument = (page: Page) => page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true);

/** Drop files on whatever element of the canvas is under a point in its lower right corner, as a user dropping them anywhere on it. */
async function dropFiles(page: Page, files: FileSpec[]) {
  const payload = files.map((file) => ({ name: file.name, type: file.mimeType, b64: file.buffer.toString("base64") }));
  const target = await page.evaluate((files) => {
    const main = document.querySelector("main");
    if (!main) throw new Error("no main region");
    const box = main.getBoundingClientRect();
    const x = box.right - 40;
    const y = Math.min(box.bottom, window.innerHeight) - 40;
    const at = document.elementFromPoint(x, y);
    if (!at || !main.contains(at)) throw new Error(`the point ${x}, ${y} is not on the canvas`);
    const dataTransfer = new DataTransfer();
    for (const file of files) {
      const bytes = Uint8Array.from(atob(file.b64), (c) => c.charCodeAt(0));
      dataTransfer.items.add(new File([bytes], file.name, { type: file.type }));
    }
    for (const type of ["dragenter", "dragover", "drop"]) at.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    return at.tagName;
  }, payload);
  expect(target).toBeTruthy();
}

/** Watch the uploads of a project: the multipart bodies sent, and optionally hold them until released. */
async function watchUploads(page: Page, projectId: string, hold: boolean) {
  let release = () => {};
  const gate = hold ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
  const bodies: string[] = [];
  await page.route((url) => url.pathname === `/api/projects/${projectId}/inputs`, async (route) => {
    if (route.request().method() === "POST") {
      bodies.push(route.request().postDataBuffer()?.toString("latin1") ?? "");
      await gate;
    }
    await route.continue();
  });
  return { release: () => release(), bodies };
}

async function imageLoaded(image: Locator) {
  await expect(image, "the image is on the page").toBeAttached();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: "the image loads" }).toBe(true);
}

/** The text of an element and the values of its fields, whitespace collapsed. */
const wordsOf = (scope: Locator) =>
  scope.evaluate((root) => [root.textContent ?? "", ...[...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].map((field) => field.value)].join(" ").replace(/\s+/g, " "));

// ---------------------------------------------------------------------------------------------
// References: adding by the card, by dropping, by the rail; files that cannot be used; removing
// ---------------------------------------------------------------------------------------------

test('references: "Add a photo" opens the file chooser; the chosen photo shows its progress on its own card, then becomes a reference photo, not a view', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Add by the card", views: ["street-side.jpg"] });
  await openLook(page, project.url);
  await expect(photoItems(page), "no reference photos yet").toHaveCount(0);
  const uploads = await watchUploads(page, project.id, true);

  const chooser = page.waitForEvent("filechooser");
  await addPhoto(page).click();
  await (await chooser).setFiles(referencePath("board-warm.jpg"));

  await expect(refItem(page, "board-warm.jpg").getByRole("progressbar"), "the card shows how far the upload is").toBeVisible();
  uploads.release();
  await expect(refItem(page, "board-warm.jpg").getByRole("progressbar"), "the upload has finished").toHaveCount(0);
  await imageLoaded(refItem(page, "board-warm.jpg").locator("img").first());
  expect(await referenceNames(request, project.id), "it is stored as a reference photo").toEqual(["board-warm.jpg"]);
  expect(await viewNames(request, project.id), "the views are as they were").toEqual(["street-side.jpg"]);
});

test("references: dropping images anywhere on the Look canvas adds them as reference photos, each with its own progress; none becomes a view", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Add by dropping", views: ["street-side.jpg"], renders: true });
  await openLook(page, project.url);
  const uploads = await watchUploads(page, project.id, true);
  await dropFiles(page, [reference("board-warm.jpg"), reference("board-cool.jpg")]);

  for (const name of REFERENCES) {
    await expect(refItem(page, name).getByRole("progressbar"), `${name} shows how far its upload is`).toBeVisible();
  }
  uploads.release();
  for (const name of REFERENCES) {
    await expect(refItem(page, name).getByRole("progressbar"), `${name} has finished uploading`).toHaveCount(0);
    await imageLoaded(refItem(page, name).locator("img").first());
  }
  expect(await referenceNames(request, project.id)).toEqual(["board-cool.jpg", "board-warm.jpg"]);
  expect(await viewNames(request, project.id), "no dropped file became a view").toEqual(["street-side.jpg"]);
});

test.describe("files the server refuses", () => {
  // The browser reports the refused upload request in the console; that is the refusal under test.
  test.use({ allowedConsoleErrors: [/Failed to load resource: .*\/api\/projects\/[^/]+\/inputs/] });

  test("references: a file that cannot be used is never sent, and a file the server refuses is not added; each keeps its card with the reason and can be dismissed; the good file is added", async ({ page, request }) => {
    const project = await seedProject(request, { title: "Files that cannot be used", views: ["street-side.jpg"] });
    await openLook(page, project.url);
    const REFUSED = "too-large-for-the-server.jpg";
    const REASON = "This file is larger than the app can take. Export a smaller image and add it again.";
    const bodies: string[] = [];
    await page.route((url) => url.pathname === `/api/projects/${project.id}/inputs`, async (route) => {
      const body = route.request().postDataBuffer()?.toString("latin1") ?? "";
      if (route.request().method() === "POST") bodies.push(body);
      if (route.request().method() === "POST" && body.includes(REFUSED)) {
        await route.fulfill({ status: 413, contentType: "application/json", body: JSON.stringify({ error: REASON }) });
        return;
      }
      await route.continue();
    });
    const { planReferences } = await import("../lib/model-files.ts");
    const heic = { name: "facade-mood.heic", mimeType: "image/heic", buffer: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(2048, 7)]) };
    await dropFiles(page, [heic, jpeg(REFUSED, STREET), reference("board-warm.jpg")]);

    await imageLoaded(refItem(page, "board-warm.jpg").locator("img").first());
    const bad = refItem(page, heic.name);
    // The app refuses this one itself; what it decides to say reaches the card, and tells the user what to do.
    const [plan] = planReferences([{ name: heic.name, size: heic.buffer.length }]);
    const reason = plan?.becomes === "refused" ? plan.reason : "";
    expect(reason, "the reason names a file type that can be used").toMatch(/JPEG|PNG/);
    await expect(bad, "the file that cannot be used keeps its card").toBeVisible();
    await expect(bad.getByRole("progressbar"), "it shows no progress").toHaveCount(0);
    await expect(bad, "the card says why the file cannot be used").toContainText(reason);
    expect(bodies.some((body) => body.includes(heic.name)), "the file is never sent").toBe(false);
    await expect(refItem(page, REFUSED), "the server's reason in words is passed on").toContainText(REASON);
    expect(await referenceNames(request, project.id)).toEqual(["board-warm.jpg"]);

    for (const name of [heic.name, REFUSED]) {
      await refItem(page, name).getByRole("button", { name: /dismiss|close|remove|clear/i }).click();
      await expect(refItem(page, name), `dismissing removes ${name}`).toHaveCount(0);
    }
    await expect(refItem(page, "board-warm.jpg")).toBeVisible();
  });
});

test("references: removing a reference photo takes it off the canvas and out of the project without a reload; removed with the keyboard, the focus stays on the canvas, also when the last one goes", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Remove references", views: ["street-side.jpg"] });
  for (const name of REFERENCES) await upload(request, project.id, reference(name), "reference");
  await openLook(page, project.url);
  await expect(photoItems(page)).toHaveCount(2);
  await markDocument(page);

  await removeButton(refItem(page, "board-warm.jpg"), "board-warm.jpg").click();
  await expect(refItem(page, "board-warm.jpg"), "the photo leaves the canvas").toHaveCount(0);
  await expect(refItem(page, "board-cool.jpg"), "the other photo stays").toBeVisible();
  await expect.poll(() => referenceNames(request, project.id), { message: "the photo is no longer in the project" }).toEqual(["board-cool.jpg"]);
  expect(await sameDocument(page), "the page was not reloaded").toBe(true);

  await removeButton(refItem(page, "board-cool.jpg"), "board-cool.jpg").focus();
  await page.keyboard.press("Enter");
  await expect(refItem(page, "board-cool.jpg")).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => { const active = document.activeElement; return active !== null && active !== document.body && document.querySelector("main")?.contains(active) === true; }), {
      message: "after the last photo is removed the focus is on the Look canvas, not lost to the page",
    })
    .toBe(true);
  await expect.poll(() => referenceNames(request, project.id)).toEqual([]);
});

test("rail: Add a reference photo, by click and by its key, opens the file chooser and adds what was chosen as a reference photo", async ({ page, request }) => {
  const { phaseTools } = await shell();
  const add = phaseTools("look").find((tool) => tool.name === "Add a reference photo");
  expect(add, "the Look rail has Add a reference photo").toBeTruthy();
  const project = await seedProject(request, { title: "Rail", views: ["street-side.jpg"] });
  await openLook(page, project.url);

  const byClick = page.waitForEvent("filechooser");
  await rail(page).getByRole("button", { name: new RegExp(`^${escape(add!.name)}`) }).click();
  await (await byClick).setFiles(referencePath("board-warm.jpg"));
  await expect(refItem(page, "board-warm.jpg").locator("img").first()).toBeVisible();

  const byKey = page.waitForEvent("filechooser");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(add!.shortcut);
  await (await byKey).setFiles(referencePath("board-cool.jpg"));
  await expect(refItem(page, "board-cool.jpg").locator("img").first()).toBeVisible();
  await expect.poll(() => referenceNames(request, project.id)).toEqual(["board-cool.jpg", "board-warm.jpg"]);
  expect(await viewNames(request, project.id), "no reference photo became a view").toEqual(["street-side.jpg"]);
});

// ---------------------------------------------------------------------------------------------
// The brief
// ---------------------------------------------------------------------------------------------

test('read the brief: "Read the brief" opens a dialog that holds the whole brief', async ({ page, request }) => {
  const project = await seedSampleBuilding(request, "Read the brief");
  const { project: stored } = await stateOf(request, project.id);
  await openLook(page, project.url);
  await readBrief(page).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const inDialog = await wordsOf(dialog);
  expect(inDialog, "the dialog holds the whole look").toContain(normal(stored.briefLook));
  expect(inDialog, "the dialog holds the building, site and materials").toContain(normal(stored.briefScene));
  expect(inDialog, "the dialog holds the views and shared elements").toContain(normal(stored.briefViews));
});

const NEW_LOOK =
  "Overcast morning light, soft and even, with no hard shadows on any facade. The brick shows a few years of weather: darker at the base, lighter streaks under the sills. Wet paving after rain, with the entrance lights reflected in it. Bare trees and a pale sky.";

test("read the brief: editing the look in the dialog and saving it changes the stored look, leaves the rest of the brief as it was, and the summary follows without a reload", async ({ page, request }) => {
  const { lookSummary } = await look();
  const project = await seedSampleBuilding(request, "Edit the look");
  const { project: before } = await stateOf(request, project.id);
  const oldSummary = lookSummary(before.briefLook);
  const newSummary = lookSummary(NEW_LOOK);
  expect(normal(newSummary), "fixture").not.toBe(normal(oldSummary));
  await openLook(page, project.url);
  expect(normal(await canvas(page).innerText())).toContain(normal(oldSummary));
  await markDocument(page);

  await readBrief(page).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^edit\b/i }).click();
  await dialog.getByRole("textbox", { name: /\blook\b/i }).fill(NEW_LOOK);
  await dialog.getByRole("button", { name: /^save\b/i }).click();

  await expect.poll(async () => (await stateOf(request, project.id)).project.briefLook, { message: "the stored look is the edited one" }).toBe(NEW_LOOK);
  const { project: after } = await stateOf(request, project.id);
  expect(after.briefScene, "the building, site and materials are as they were").toBe(before.briefScene);
  expect(after.briefViews, "the views and shared elements are as they were").toBe(before.briefViews);

  await expect.poll(async () => normal(await canvas(page).innerText()), { message: "the summary follows the edited look" }).toContain(normal(newSummary));
  expect(await sameDocument(page), "the page was not reloaded").toBe(true);
});

test("read the brief: while the assistant works the brief can be read but not edited or saved, and an edit in progress is kept; once it has finished, it can be edited and saved", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Brief while working", views: [...SAMPLE_VIEWS], renders: true });
  const { project: stored } = await stateOf(request, project.id);
  await openLook(page, project.url);
  await announceAssistant(page, true);

  await readBrief(page).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog, "the brief can be read").toContainText(stored.briefScene);
  await expect(dialog.getByRole("textbox"), "no text box to edit the brief while the assistant works").toHaveCount(0);
  const edit = dialog.getByRole("button", { name: /^edit\b/i });
  await expect(edit, '"Edit" cannot be used while the assistant works').toBeDisabled();

  await announceAssistant(page, false);
  await edit.click();
  const lookBox = dialog.getByRole("textbox", { name: /\blook\b/i });
  await lookBox.fill("Overcast morning light. Wet paving.");
  const save = dialog.getByRole("button", { name: /^save\b/i });
  await expect(save).toBeEnabled();

  await announceAssistant(page, true);
  await expect(save, "Save cannot be used while the assistant works").toBeDisabled();
  await expect(lookBox, "the edit is still there").toHaveValue("Overcast morning light. Wet paving.");
  expect((await stateOf(request, project.id)).project.briefLook, "nothing was saved").toBe(stored.briefLook);

  await announceAssistant(page, false);
  await save.click();
  await expect.poll(async () => (await stateOf(request, project.id)).project.briefLook).toBe("Overcast morning light. Wet paving.");
});

const DRAFT = "Golden hour from the west, long warm shadows across the forecourt. Brick glows.";

test("read the brief: an unsaved edit is not lost when the dialog is closed with Escape or with the Close button: the user is asked, or reopening shows the edit; nothing is saved", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Draft kept", views: ["street-side.jpg"], renders: true });
  const before = (await stateOf(request, project.id)).project.briefLook;
  await openLook(page, project.url);
  await readBrief(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^edit\b/i }).click();
  await dialog.getByRole("textbox", { name: /\blook\b/i }).fill(DRAFT);

  for (const how of ["Escape", "the Close button"] as const) {
    if (how === "Escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: /^close$/i }).click();

    const asking = page.getByRole("alertdialog").or(page.getByRole("dialog").filter({ hasText: /\?/ }));
    if (await asking.count()) {
      // The user is asked before the edit goes: the edit is not lost.
      await expect(asking.first(), `${how}: the user is asked`).toBeVisible();
      break;
    }
    await expect(dialog, `${how}: the dialog closes`).toBeHidden();
    await readBrief(page).click();
    await expect(page.getByRole("dialog").getByRole("textbox", { name: /\blook\b/i }), `${how}: reopening shows the unsaved edit`).toHaveValue(DRAFT);
  }
  expect((await stateOf(request, project.id)).project.briefLook, "closing saved nothing").toBe(before);
});

test("read the brief: pressing inside the dialog and releasing over the backdrop (selecting text) does not close it", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Select text", views: ["street-side.jpg"], renders: true });
  const scene = (await stateOf(request, project.id)).project.briefScene;
  await openLook(page, project.url);
  await readBrief(page).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  // Positions are read only to press and release the mouse there.
  const text = dialog.getByText(scene.slice(0, 40), { exact: false }).first();
  const from = (await text.boundingBox())!;
  const frame = (await dialog.boundingBox())!;
  await page.mouse.move(from.x + 4, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(Math.max(2, frame.x - 10), frame.y + frame.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await expect(dialog, "the dialog is still open").toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Renders to judge the look on
// ---------------------------------------------------------------------------------------------

/** The chosen version's file, by the unique stem of its name ("renders/1a2b3c4d"), as an image's address carries it. */
const stem = (relPath: string) => relPath.replace(/\.[^/]+$/, "");
const shownImage = (card: Locator) => card.locator("img").first().evaluate((img: HTMLImageElement) => decodeURIComponent(img.currentSrc || img.src));

test("renders: the first two views that have a render are shown, each with its chosen version and the version's number; opening one goes to that view in Render", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Three views, two versions", views: ["street-side.jpg", "from-above.jpg"] });
  await upload(request, project.id, jpeg("garden-side.jpg", STREET), "snapshot");
  await runRenders(request, project.id, 3);
  await runRenders(request, project.id, 6);

  const state = await stateOf(request, project.id);
  const viewOf = (pattern: RegExp) => state.inputs.find((input) => input.kind === "snapshot" && pattern.test(input.filename))!;
  const versionsOf = (pattern: RegExp) =>
    state.artifacts.filter((artifact) => artifact.kind === "render" && artifact.meta.source === viewOf(pattern).relPath).sort((a, b) => (a.meta.attempt ?? 0) - (b.meta.attempt ?? 0));
  const street = versionsOf(STREET_NAME);
  const above = versionsOf(ABOVE_NAME);
  expect(street.length, "street-side has two versions").toBe(2);
  expect(above.length, "from-above has two versions").toBe(2);
  // Street side: the first version is chosen. From above: none is chosen, so the newest counts.
  const chosen = await request.patch(`/api/projects/${project.id}/renders`, { data: { render: street[0]!.relPath } });
  expect(chosen.ok(), await chosen.text()).toBe(true);

  await openLook(page, project.url);
  const streetCard = renderCard(page, STREET_NAME);
  const aboveCard = renderCard(page, ABOVE_NAME);
  await expect(streetCard).toHaveCount(1);
  await expect(aboveCard).toHaveCount(1);
  await expect(renderCard(page, GARDEN_NAME), "only the first two views with a render are shown").toHaveCount(0);
  await imageLoaded(streetCard.locator("img").first());
  await imageLoaded(aboveCard.locator("img").first());

  await expect(streetCard, "the chosen version's number").toContainText(/\bversion\s*1\b/i);
  expect(await shownImage(streetCard), "street-side shows its chosen version").toContain(stem(street[0]!.relPath));
  expect(await shownImage(streetCard)).not.toContain(stem(street[1]!.relPath));
  await expect(aboveCard, "the newest version's number").toContainText(/\bversion\s*2\b/i);
  expect(await shownImage(aboveCard), "from-above shows its newest version").toContain(stem(above[1]!.relPath));
  expect(await shownImage(aboveCard)).not.toContain(stem(above[0]!.relPath));

  await aboveCard.click();
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get("phase")).toBe("render");
  expect(new URL(page.url()).searchParams.get("view"), "the view is selected in the address").toBe(viewOf(ABOVE_NAME).id);
});

test.describe("files that cannot be loaded", () => {
  // The browser reports each image it could not fetch in the console; that is the situation under test.
  test.use({ allowedConsoleErrors: [/Failed to load resource: .*\/api\/projects\/[^/]+\/(thumbs|files)\//] });

  test("files: a reference photo and a chosen render whose files cannot be read each say they cannot be shown; the others are shown", async ({ page, request }) => {
    const project = await seedSampleBuilding(request, "Lost files");
    const state = await stateOf(request, project.id);
    const lostReference = state.inputs.find((input) => input.filename === "board-warm.jpg")!;
    const street = state.inputs.find((input) => input.filename === "street-side.jpg")!;
    const render = state.artifacts.find((artifact) => artifact.kind === "render" && artifact.meta.source === street.relPath)!;
    loseFile(project.id, [lostReference.relPath, render.relPath, render.meta.web ?? render.relPath.replace(/\.png$/, ".web.jpg")]);

    await openLook(page, project.url);
    const card = refItems(page).filter({ has: removeButton(page, "board-warm.jpg") });
    await expect(card, "the reference photo says it cannot be shown").toContainText(CANNOT_SHOW);
    await expect(removeButton(card, "board-warm.jpg"), "it can still be removed").toBeVisible();
    await expect(refItems(page).filter({ has: removeButton(page, "board-cool.jpg") }), "the other photo says nothing of the kind").not.toContainText(CANNOT_SHOW);

    const streetCard = canvas(page).getByRole("link", { name: STREET_NAME }).or(canvas(page).getByRole("button", { name: STREET_NAME }));
    await expect(streetCard, "the render says it cannot be shown").toContainText(CANNOT_SHOW);
    await expect(renderCard(page, ABOVE_NAME), "the other render is shown").not.toContainText(CANNOT_SHOW);
  });
});

// ---------------------------------------------------------------------------------------------
// Starting, and a project with no views
// ---------------------------------------------------------------------------------------------

test("start: a project with views and no look shows the start action with its cost; while the assistant works it cannot be used and its place says why; once it has finished, it starts the renders", async ({ page, request }) => {
  const project = await seedSampleBuilding(request, "Ready to start", { renders: false });
  await openLook(page, project.url);
  await expect(startAction(page), "the cost is stated on the button").toContainText(DOLLARS);
  await expect(startAction(page)).toBeEnabled();
  await expect(canvas(page)).not.toContainText(WAITS_FOR_ASSISTANT);

  await announceAssistant(page, true);
  await expect(canvas(page), "the canvas says the start waits for the assistant").toContainText(WAITS_FOR_ASSISTANT);
  await expect(canvas(page).getByRole("button", { name: /create renders/i, disabled: false }), "the start action cannot be used while the assistant works").toHaveCount(0);

  await announceAssistant(page, false);
  await expect(startAction(page), "the start action is offered again").toBeEnabled();
  const started = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/projects/${project.id}/chat`);
  await startAction(page).click();
  expect((await started).status(), "the run is started").toBe(202);
  await waitForRenders(request, project.id, SAMPLE_VIEWS.length);
});

test("no views: Look leads to Model and offers no start action; reference photos without views are still shown and can be removed", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Photos, no views" });
  for (const name of REFERENCES) await upload(request, project.id, reference(name), "reference");
  await openLook(page, project.url);

  await expect(photoItems(page), "the reference photos are shown").toHaveCount(2);
  await expect(startAction(page), "no start action").toHaveCount(0);
  await removeButton(refItem(page, "board-warm.jpg"), "board-warm.jpg").click();
  await expect(refItem(page, "board-warm.jpg")).toHaveCount(0);
  await expect.poll(() => referenceNames(request, project.id)).toEqual(["board-cool.jpg"]);

  await toModel(page).click();
  await expect(canvas(page).getByRole("heading", { name: "Model", exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("phase")).toBe("model");
});
