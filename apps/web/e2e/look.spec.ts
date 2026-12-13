// Issue #58: the Look phase. References, the look in one line with the full brief in a dialog, the
// renders to judge the look on, the action that starts the first renders, and nothing yet of what
// later issues bring (choices, approving a look, outside and inside).
//
// What these tests rely on in the page (the contract of the Look canvas):
// - the canvas is the page's main region; its page title "Look" stays a heading;
// - the reference photos are a list named "References" (for example labelled by the section heading
//   "References"); every reference photo, and every file being added as one, is one of its list
//   items. A reference photo's item holds its image and a remove button named with "Remove" and the
//   file name. While a file uploads its item holds the file name and a progressbar. A file that
//   cannot be used keeps its item, with the file name, one plain sentence on what is wrong, the `bad`
//   colour, and a button that dismisses it (as on the Model canvas, #57);
// - near the references, a line says that only the look is taken from them;
// - "Add a photo" is a button in the canvas with that accessible name; it opens the file chooser;
// - dropping files anywhere on the Look canvas adds them as reference photos (the drop is dispatched
//   on whatever element is under a point in the canvas's lower right corner);
// - when a look exists, the canvas shows `lookSummary(project.briefLook)` from apps/web/lib/look.ts
//   and a button (or link) named "Read the brief", which opens a dialog (role "dialog") holding the
//   whole brief: the building, site and materials, the look, the views and shared elements. There the
//   look is a text box named with "Look" (after an "Edit" button when the dialog opens for reading
//   first, as the brief did before), saved with a button named "Save ...";
// - each render to judge the look on is a link or a button in the canvas, named with the view's name
//   (for example "street-side" or "Street side"), holding the chosen version's image and the words
//   "Version <n>"; opening it goes to ?phase=render&view=<the view's id>;
// - the start action is the button "Create renders", with its cost in dollars on the button;
// - the primary button is the one filled with the `accent` colour; the rail's tools are buttons in
//   the page's one toolbar, named after the tool (apps/web/lib/phases.ts).
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, SAMPLE_VIEWS, sampleViewPath, seedProject, test, waitForRenders } from "./support/harness.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");
const referencePath = (name: string) => join(repoRoot, "evals", "fixtures", "sample-building", "references", name);
const REFERENCES = ["board-warm.jpg", "board-cool.jpg"] as const;

/** The pure functions of the Look phase, loaded in each test so that a missing module fails the tests, not the file. */
const look = () => import("../lib/look.ts");
const shell = () => import("../lib/phases.ts");

type FileSpec = { name: string; mimeType: string; buffer: Buffer };
type StateInput = { id: string; kind: string; filename: string; relPath: string };
type StateArtifact = { id: string; kind: string; relPath: string; meta: { source?: string; attempt?: number } };
type StateProject = { briefScene: string; briefLook: string; briefViews: string };
type State = { project: StateProject; inputs: StateInput[]; artifacts: StateArtifact[] };

const STREET = readFileSync(sampleViewPath("street-side.jpg"));
const ABOVE = readFileSync(sampleViewPath("from-above.jpg"));
const jpeg = (name: string, buffer: Buffer): FileSpec => ({ name, mimeType: "image/jpeg", buffer });
const reference = (name: (typeof REFERENCES)[number]) => jpeg(name, readFileSync(referencePath(name)));
const solid = (width: number, height: number, background: string) => sharp({ create: { width, height, channels: 3, background } });

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normal = (text: string) => text.replace(/\s+/g, " ").trim();
const canvas = (page: Page) => page.getByRole("main");
const rail = (page: Page) => page.getByRole("toolbar");
const refList = (page: Page) => canvas(page).getByRole("list", { name: /^references?\b/i });
const refItems = (page: Page) => refList(page).getByRole("listitem");
const removeButton = (scope: Locator | Page, name: string) => scope.getByRole("button", { name: new RegExp(`(?=.*remove)(?=.*${escape(name)})`, "i") });
/** A reference photo's item (found by its remove button), or the item of a file on its way or refused (found by its name). */
const refItem = (page: Page, name: string) => refItems(page).filter({ has: removeButton(page, name) }).or(refItems(page).filter({ hasText: name }));
const photoItems = (page: Page) => refItems(page).filter({ has: page.locator("img") });
const addPhoto = (page: Page) => canvas(page).getByRole("button", { name: /add a photo/i });
const readBrief = (page: Page) => canvas(page).getByRole("button", { name: /read the brief/i }).or(canvas(page).getByRole("link", { name: /read the brief/i }));
const renderCard = (page: Page, view: RegExp) =>
  canvas(page).getByRole("link", { name: view }).or(canvas(page).getByRole("button", { name: view })).filter({ has: page.locator("img") });
const startAction = (page: Page) => canvas(page).getByRole("button", { name: /create renders/i });
const STREET_NAME = /street.side/i;
const ABOVE_NAME = /from.above/i;
const GARDEN_NAME = /garden.side/i;
const DOLLARS = /\$\s?\d+(\.\d{1,2})?/;

async function upload(request: APIRequestContext, projectId: string, file: FileSpec, kind: string) {
  const response = await request.post(`/api/projects/${projectId}/inputs`, { multipart: { file, kind } });
  expect(response.status(), await response.text()).toBe(201);
  const { inputs } = (await response.json()) as { inputs: StateInput[] };
  return inputs[0]!;
}
async function stateOf(request: APIRequestContext, projectId: string): Promise<State> {
  return (await (await request.get(`/api/projects/${projectId}/state`)).json()) as State;
}
async function patchProject(request: APIRequestContext, projectId: string, data: Partial<StateProject>) {
  const response = await request.patch(`/api/projects/${projectId}`, { data });
  expect(response.ok(), await response.text()).toBe(true);
}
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

/** Counts the EventSources the page creates, so a test can wait until the page is live. */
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
async function openLook(page: Page, url: string) {
  await trackEventStreams(page);
  await page.goto(`${url}?phase=look`);
  await expect(canvas(page).getByRole("heading", { name: "Look", exact: true })).toBeVisible();
  await ready(page);
}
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

/** Controls in an element filled with the `accent` colour: the page's primary buttons. */
async function primaryControls(scope: Locator): Promise<string[]> {
  return scope.evaluate((root) => {
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--color-accent)";
    document.body.append(probe);
    const accent = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...root.querySelectorAll("button, a, label, [role=button]")]
      .filter((element) => element.checkVisibility() && getComputedStyle(element).backgroundColor === accent)
      .map((element) => `${element.getAttribute("aria-label") ?? ""} ${element.textContent ?? ""}`.trim());
  });
}

/**
 * Every word in the page's document, shown or not: its text (scripts, styles and templates aside),
 * the values of its fields, and its accessible names and tooltips. Whitespace is collapsed.
 */
async function pageText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const parts: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.parentElement?.closest("script, style, template, noscript") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    while (walker.nextNode()) parts.push(walker.currentNode.nodeValue ?? "");
    for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) parts.push(field.value);
    for (const element of document.querySelectorAll("[aria-label], [title], [alt], [placeholder]")) {
      for (const name of ["aria-label", "title", "alt", "placeholder"]) parts.push(element.getAttribute(name) ?? "");
    }
    return parts.join(" ").replace(/\s+/g, " ");
  });
}
/** The words of an element: its text and the values of its fields. Whitespace is collapsed. */
const wordsOf = (scope: Locator) =>
  scope.evaluate((root) => [root.textContent ?? "", ...[...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].map((field) => field.value)].join(" ").replace(/\s+/g, " "));

/** Everything the screen shows in words: its visible text and the names, tooltips and alt texts of visible elements. */
async function screenWords(scope: Locator): Promise<string> {
  return scope.evaluate((root) => {
    const parts = [(root as HTMLElement).innerText];
    for (const element of root.querySelectorAll("[aria-label], [title], [alt], [placeholder]")) {
      if (!element.checkVisibility()) continue;
      for (const name of ["aria-label", "title", "alt", "placeholder"]) parts.push(element.getAttribute(name) ?? "");
    }
    return parts.join("\n");
  });
}

/** Whether an element, or anything in it, is shown in the `bad` colour. */
const inBadColour = (item: Locator) =>
  item.evaluate((root) => {
    const resolve = (token: string) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${token})`;
      document.body.append(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    };
    const colours = [resolve("--color-bad"), resolve("--color-bad-soft")];
    return [root, ...root.querySelectorAll("*")].some((element) => {
      const style = getComputedStyle(element);
      return element.checkVisibility() && [style.color, style.borderTopColor, style.backgroundColor, style.outlineColor].some((colour) => colours.includes(colour));
    });
  });
const PROGRAM_WORDS = /\b(500|502|503|413|internal server error|request failed|failed to fetch|networkerror|xhr|undefined|null|stack|exception|status)\b/i;
/** The words of an item other than the file's name: what it says about the file. */
const saysOf = async (item: Locator, name: string) => (await item.innerText()).replace(name, "").trim();

async function expectPlainSentence(item: Locator, name: string) {
  const says = await saysOf(item, name);
  expect(says, "the item says what is wrong in a sentence").toMatch(/^[A-Z][\s\S]*[.!]$/);
  expect(says.match(/[.!](\s|$)/g)?.length ?? 0, `"${says}" is one sentence, or two at most`).toBeLessThanOrEqual(2);
  expect(says, `"${says}" is in plain words, not the program's`).not.toMatch(PROGRAM_WORDS);
}

async function inputsOf(request: APIRequestContext, projectId: string) {
  return (await stateOf(request, projectId)).inputs;
}
const referenceNames = async (request: APIRequestContext, projectId: string) =>
  (await inputsOf(request, projectId)).filter((input) => input.kind === "reference").map((input) => input.filename).sort();

// ---------------------------------------------------------------------------------------------
// The seeded sample building
// ---------------------------------------------------------------------------------------------

test("sample building: the Look canvas shows the two reference photos, the look's summary and the renders of both views, with at most one primary button; the full brief is not in the page", async ({ page, request }) => {
  const { lookSummary } = await look();
  const project = await seedSampleBuilding(request, "Sample building");
  const { project: stored } = await stateOf(request, project.id);
  expect(stored.briefLook.length, "the stand-in agent wrote a look").toBeGreaterThan(0);
  await openLook(page, project.url);

  await expect(photoItems(page), "the two reference photos").toHaveCount(2);
  for (const name of REFERENCES) {
    await expect(refItem(page, name), name).toHaveCount(1);
    await imageLoaded(refItem(page, name).locator("img").first());
  }
  await expect(canvas(page), "a line says that only the look is taken from the references").toContainText(/only\b[^.]*\blook\b/i);
  await expect(addPhoto(page), 'the "Add a photo" card').toBeVisible();

  const summary = lookSummary(stored.briefLook);
  expect(summary.length).toBeGreaterThan(0);
  expect(normal(await canvas(page).innerText()), "the canvas shows the look's summary").toContain(normal(summary));
  await expect(readBrief(page), '"Read the brief"').toBeVisible();

  for (const view of [STREET_NAME, ABOVE_NAME]) {
    await expect(renderCard(page, view), `the render of ${view}`).toHaveCount(1);
    await imageLoaded(renderCard(page, view).locator("img").first());
  }

  expect((await primaryControls(canvas(page))).length, "one primary button on the canvas, or none").toBeLessThanOrEqual(1);

  const text = await pageText(page);
  expect(text, "the building, site and materials of the brief are not in the page").not.toContain(normal(stored.briefScene));
  expect(text, "the views and shared elements of the brief are not in the page").not.toContain(normal(stored.briefViews));
});

// ---------------------------------------------------------------------------------------------
// The look in one line, and the brief in a dialog
// ---------------------------------------------------------------------------------------------

const LONG_LOOK = [
  "Low winter sun from the south-west rakes across the brick facade and throws long, soft-edged shadows over the forecourt.",
  "The sky is a clear, pale blue that deepens towards the top of the frame, with a thin band of haze above the rooftops.",
  "The brick is a warm, slightly irregular red, darker at the base where rain splashes back from the paving.",
  "Window glass reflects the sky and the bare plane trees opposite, never a flat grey.",
  "A cyclist passes the entrance, slightly blurred, and two cars are parked at the kerb in muted colours.",
].join(" ");
const LAST_SENTENCE = "A cyclist passes the entrance, slightly blurred, and two cars are parked at the kerb in muted colours.";

test('look: a long look shows only its summary; the rest of the brief is not in the page until "Read the brief" opens it in a dialog, which holds the whole brief', async ({ page, request }) => {
  const { lookSummary } = await look();
  const project = await seedSampleBuilding(request, "Long look");
  await patchProject(request, project.id, { briefLook: LONG_LOOK });
  const { project: stored } = await stateOf(request, project.id);
  const summary = lookSummary(LONG_LOOK);
  expect(summary.length, "fixture: the summary is shorter than the look").toBeLessThan(LONG_LOOK.length);
  expect(summary, "fixture: the last sentence is past the summary").not.toContain(LAST_SENTENCE);
  await openLook(page, project.url);

  expect(normal(await canvas(page).innerText()), "the canvas shows the summary").toContain(normal(summary));
  const before = await pageText(page);
  expect(before, "the look past its summary is not in the page").not.toContain(LAST_SENTENCE);
  expect(before, "the building, site and materials are not in the page").not.toContain(normal(stored.briefScene));
  expect(before, "the views and shared elements are not in the page").not.toContain(normal(stored.briefViews));

  await readBrief(page).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const inDialog = await wordsOf(dialog);
  expect(inDialog, "the dialog holds the whole look").toContain(normal(LONG_LOOK));
  expect(inDialog, "the dialog holds the building, site and materials").toContain(normal(stored.briefScene));
  expect(inDialog, "the dialog holds the views and shared elements").toContain(normal(stored.briefViews));
});

/** Focus is in the open dialog, or has left the page for the browser's own controls; never on the page behind it. */
const focusTrapped = (page: Page) =>
  page.evaluate(() => {
    const dialog = [...document.querySelectorAll("dialog[open], [role=dialog], [role=alertdialog]")].find((element) => element.checkVisibility());
    if (!dialog) return "no dialog is open";
    if (!document.hasFocus() || dialog.contains(document.activeElement)) return "trapped";
    const element = document.activeElement as HTMLElement | null;
    return `focus is outside the dialog, on ${element?.tagName ?? "nothing"} "${(element?.getAttribute("aria-label") ?? element?.textContent ?? "").trim().slice(0, 40)}"`;
  });
const focusInDialog = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    return document.hasFocus() && active !== null && active.closest("dialog, [role=dialog], [role=alertdialog]") !== null;
  });

test('read the brief: the dialog traps focus, closes on Escape and returns focus to "Read the brief"', async ({ page, request }) => {
  const project = await seedSampleBuilding(request, "Brief dialog");
  await openLook(page, project.url);
  const opener = readBrief(page);
  await expect(opener).toBeVisible();
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect.poll(() => focusInDialog(page), { message: "the dialog takes the focus when it opens" }).toBe(true);

  let inside = 0;
  for (let press = 0; press < 25; press++) {
    await page.keyboard.press("Tab");
    expect(await focusTrapped(page), `after Tab ${press + 1}`).toBe("trapped");
    if (await focusInDialog(page)) inside++;
  }
  for (let press = 0; press < 25; press++) {
    await page.keyboard.press("Shift+Tab");
    expect(await focusTrapped(page), `after Shift+Tab ${press + 1}`).toBe("trapped");
    if (await focusInDialog(page)) inside++;
  }
  expect(inside, "Tab moves through the dialog's own controls").toBeGreaterThan(15);

  await page.keyboard.press("Escape");
  await expect(dialog, "Escape closes the dialog").toBeHidden();
  await expect(opener, 'the focus is back on "Read the brief"').toBeFocused();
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
  // The brief used to open for reading, with an "Edit" button; a dialog that opens on the form needs none.
  const edit = dialog.getByRole("button", { name: /^edit\b/i });
  if (await edit.count()) await edit.click();
  await dialog.getByRole("textbox", { name: /\blook\b/i }).fill(NEW_LOOK);
  await dialog.getByRole("button", { name: /^save\b/i }).click();

  await expect.poll(async () => (await stateOf(request, project.id)).project.briefLook, { message: "the stored look is the edited one" }).toBe(NEW_LOOK);
  const { project: after } = await stateOf(request, project.id);
  expect(after.briefScene, "the building, site and materials are as they were").toBe(before.briefScene);
  expect(after.briefViews, "the views and shared elements are as they were").toBe(before.briefViews);

  await expect.poll(async () => normal(await canvas(page).innerText()), { message: "the summary follows the edited look" }).toContain(normal(newSummary));
  expect(normal(await canvas(page).innerText()), "the old summary is gone").not.toContain(normal(oldSummary));
  expect(await sameDocument(page), "the page was not reloaded").toBe(true);
});

// ---------------------------------------------------------------------------------------------
// References: adding by the card, by dropping, by the rail; files that cannot be used; removing
// ---------------------------------------------------------------------------------------------

test('references: "Add a photo" opens the file chooser; the chosen photo shows its progress on its own card, then becomes a reference photo', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Add by the card", views: ["street-side.jpg"] });
  await openLook(page, project.url);
  await expect(photoItems(page), "no reference photos yet").toHaveCount(0);
  const uploads = await watchUploads(page, project.id, true);

  await expect(addPhoto(page), 'the "Add a photo" card is there with no references yet').toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await addPhoto(page).click();
  await (await chooser).setFiles(referencePath("board-warm.jpg"));

  await expect(refItem(page, "board-warm.jpg"), "the file has its card at once").toBeVisible();
  await expect(refItem(page, "board-warm.jpg").getByRole("progressbar"), "the card shows how far the upload is").toBeVisible();
  uploads.release();
  await expect(refItem(page, "board-warm.jpg").getByRole("progressbar"), "the upload has finished").toHaveCount(0);
  await imageLoaded(refItem(page, "board-warm.jpg").locator("img").first());
  await expect(photoItems(page)).toHaveCount(1);
  expect(await referenceNames(request, project.id), "it is stored as a reference photo").toEqual(["board-warm.jpg"]);
  expect((await inputsOf(request, project.id)).filter((input) => input.kind === "snapshot").map((input) => input.filename), "the views are as they were").toEqual(["street-side.jpg"]);
});

test("references: dropping images anywhere on the Look canvas adds them as reference photos, each with its own progress; none becomes a view", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Add by dropping", views: ["street-side.jpg"], renders: true });
  await openLook(page, project.url);
  const uploads = await watchUploads(page, project.id, true);
  await dropFiles(page, [reference("board-warm.jpg"), reference("board-cool.jpg")]);

  for (const name of REFERENCES) {
    await expect(refItem(page, name), `a card appears at once for ${name}`).toBeVisible();
    await expect(refItem(page, name).getByRole("progressbar"), `${name} shows how far its upload is`).toBeVisible();
  }
  uploads.release();
  for (const name of REFERENCES) {
    await expect(refItem(page, name).getByRole("progressbar"), `${name} has finished uploading`).toHaveCount(0);
    await imageLoaded(refItem(page, name).locator("img").first());
  }
  await expect(photoItems(page)).toHaveCount(2);
  expect(await referenceNames(request, project.id)).toEqual(["board-cool.jpg", "board-warm.jpg"]);
  expect((await inputsOf(request, project.id)).filter((input) => input.kind === "snapshot").map((input) => input.filename), "no dropped file became a view").toEqual(["street-side.jpg"]);
});

test("references: a file that cannot be used keeps its card with one plain sentence, in the bad colour, is never sent, and can be dismissed; the good file is added", async ({ page, request }) => {
  const project = await seedProject(request, { title: "A file that cannot be used", views: ["street-side.jpg"] });
  await openLook(page, project.url);
  const uploads = await watchUploads(page, project.id, false);
  const heic = { name: "facade-mood.heic", mimeType: "image/heic", buffer: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(2048, 7)]) };
  await dropFiles(page, [heic, reference("board-warm.jpg")]);

  await imageLoaded(refItem(page, "board-warm.jpg").locator("img").first());
  const bad = refItem(page, heic.name);
  await expect(bad, "the file that cannot be used keeps its card").toBeVisible();
  await expect(bad.locator("img"), "it shows no image").toHaveCount(0);
  await expect(bad.getByRole("progressbar"), "it shows no progress").toHaveCount(0);
  expect(await inBadColour(bad), "the card is shown in the bad colour").toBe(true);
  await expectPlainSentence(bad, heic.name);
  expect(uploads.bodies.some((body) => body.includes(heic.name)), "the file is never sent").toBe(false);
  expect(await referenceNames(request, project.id)).toEqual(["board-warm.jpg"]);

  await bad.getByRole("button", { name: /dismiss|close|remove|clear/i }).click();
  await expect(bad, "dismissing removes the card").toHaveCount(0);
  await expect(refItem(page, "board-warm.jpg")).toBeVisible();
});

test.describe("files the server refuses", () => {
  // The browser reports the refused upload request in the console; that is the refusal under test.
  test.use({ allowedConsoleErrors: [/Failed to load resource: .*\/api\/projects\/[^/]+\/inputs/] });

  test("references: a file the server refuses with a reason in words keeps its card with that reason, in the bad colour", async ({ page, request }) => {
    const project = await seedProject(request, { title: "Refused by the server", views: ["street-side.jpg"] });
    await openLook(page, project.url);
    const REFUSED = "too-large-for-the-server.jpg";
    const REASON = "This file is larger than the app can take. Export a smaller image and add it again.";
    await page.route((url) => url.pathname === `/api/projects/${project.id}/inputs`, async (route) => {
      const body = route.request().postDataBuffer()?.toString("latin1") ?? "";
      if (route.request().method() === "POST" && body.includes(REFUSED)) {
        await route.fulfill({ status: 413, contentType: "application/json", body: JSON.stringify({ error: REASON }) });
        return;
      }
      await route.continue();
    });
    await dropFiles(page, [jpeg(REFUSED, STREET), reference("board-cool.jpg")]);

    await imageLoaded(refItem(page, "board-cool.jpg").locator("img").first());
    const refused = refItem(page, REFUSED);
    await expect(refused).toContainText(REASON);
    await expect(refused.locator("img")).toHaveCount(0);
    expect(await inBadColour(refused)).toBe(true);
    expect(await referenceNames(request, project.id)).toEqual(["board-cool.jpg"]);
  });
});

test("references: removing a reference photo takes it off the canvas and out of the project, without a reload", async ({ page, request }) => {
  const project = await seedSampleBuilding(request, "Remove a reference", { renders: false });
  await openLook(page, project.url);
  await expect(photoItems(page)).toHaveCount(2);
  await markDocument(page);

  await removeButton(refItem(page, "board-warm.jpg"), "board-warm.jpg").click();
  await expect(refItem(page, "board-warm.jpg"), "the photo leaves the canvas").toHaveCount(0);
  await expect(refItem(page, "board-cool.jpg"), "the other photo stays").toBeVisible();
  await expect(photoItems(page)).toHaveCount(1);
  await expect.poll(() => referenceNames(request, project.id), { message: "the photo is no longer in the project" }).toEqual(["board-cool.jpg"]);
  expect(await sameDocument(page), "the page was not reloaded").toBe(true);
});

test("rail: the Look tools are Select and Add a reference photo; Add a reference photo, by click and by its key, opens the file chooser and adds what was chosen as a reference photo", async ({ page, request }) => {
  const { phaseTools } = await shell();
  const tools = phaseTools("look");
  expect(tools.map((tool) => tool.name)).toEqual(["Select", "Add a reference photo"]);
  const add = tools[1]!;
  const project = await seedProject(request, { title: "Rail", views: ["street-side.jpg"] });
  await openLook(page, project.url);
  const button = rail(page).getByRole("button", { name: new RegExp(`^${escape(add.name)}`) });
  await expect(button).toBeVisible();

  const byClick = page.waitForEvent("filechooser");
  await button.click();
  await (await byClick).setFiles(referencePath("board-warm.jpg"));
  await expect(refItem(page, "board-warm.jpg").locator("img").first()).toBeVisible();

  const byKey = page.waitForEvent("filechooser");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(add.shortcut);
  await (await byKey).setFiles(referencePath("board-cool.jpg"));
  await expect(refItem(page, "board-cool.jpg").locator("img").first()).toBeVisible();
  await expect.poll(() => referenceNames(request, project.id)).toEqual(["board-cool.jpg", "board-warm.jpg"]);
});

test("references are shown as photographs: no shadow, no filter and full opacity on the photo or around it", async ({ page, request }) => {
  const project = await seedSampleBuilding(request, "Photographs", { renders: false });
  await openLook(page, project.url);
  await imageLoaded(refItem(page, "board-warm.jpg").locator("img").first());
  const treated = await refList(page).evaluate((list) => {
    const found: string[] = [];
    for (const image of list.querySelectorAll("img")) {
      for (let element: Element | null = image; element && element !== list; element = element.parentElement) {
        const style = getComputedStyle(element);
        if (style.boxShadow !== "none") found.push(`${element.tagName} has a shadow (${style.boxShadow})`);
        if (style.filter !== "none") found.push(`${element.tagName} has a filter (${style.filter})`);
        if (style.mixBlendMode !== "normal") found.push(`${element.tagName} is blended (${style.mixBlendMode})`);
        if (Number(style.opacity) < 1) found.push(`${element.tagName} is not fully opaque (${style.opacity})`);
      }
    }
    return found;
  });
  expect(treated).toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// Renders to judge the look on
// ---------------------------------------------------------------------------------------------

/** The chosen version's file, by the unique stem of its name ("renders/1a2b3c4d"), as an image's address carries it. */
const stem = (relPath: string) => relPath.replace(/\.[^/]+$/, "");
const shownImage = (card: Locator) => card.locator("img").first().evaluate((img: HTMLImageElement) => decodeURIComponent(img.currentSrc || img.src));

test("renders: the first two views that have a render are shown, each with its chosen version, the view's name and the version's number", async ({ page, request }) => {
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
  await expect(streetCard).not.toContainText(/\bversion\s*2\b/i);
  expect(await shownImage(streetCard), "street-side shows its chosen version").toContain(stem(street[0]!.relPath));
  expect(await shownImage(streetCard)).not.toContain(stem(street[1]!.relPath));

  await expect(aboveCard, "the newest version's number").toContainText(/\bversion\s*2\b/i);
  expect(await shownImage(aboveCard), "from-above shows its newest version").toContain(stem(above[1]!.relPath));
  expect(await shownImage(aboveCard)).not.toContain(stem(above[0]!.relPath));
});

test("renders: opening one goes to that view in Render", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Open a render", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const above = (await inputsOf(request, project.id)).find((input) => input.filename === "from-above.jpg")!;
  await openLook(page, project.url);
  await expect(renderCard(page, ABOVE_NAME)).toHaveCount(1);
  await renderCard(page, ABOVE_NAME).click();
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get("phase")).toBe("render");
  expect(new URL(page.url()).searchParams.get("view"), "the view is selected in the address").toBe(above.id);
});

test("renders: a project with one rendered view shows that one render", async ({ page, request }) => {
  const project = await seedProject(request, { title: "One view", views: ["from-above.jpg"], renders: true });
  await openLook(page, project.url);
  await expect(renderCard(page, ABOVE_NAME)).toHaveCount(1);
  await imageLoaded(renderCard(page, ABOVE_NAME).locator("img").first());
  await expect(renderCard(page, STREET_NAME)).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------
// Starting, and a project with no views
// ---------------------------------------------------------------------------------------------

test("start: a project with views and no look shows the start action with its cost on the button, as the canvas's one primary button; no summary and no \"Read the brief\"", async ({ page, request }) => {
  const project = await seedSampleBuilding(request, "Ready to start", { renders: false });
  await openLook(page, project.url);
  await expect(startAction(page)).toHaveCount(1);
  await expect(startAction(page)).toBeEnabled();
  await expect(startAction(page), "the cost is stated on the button").toContainText(DOLLARS);
  const primary = await primaryControls(canvas(page));
  expect(primary.length, `the canvas's primary buttons: ${JSON.stringify(primary)}`).toBe(1);
  expect(primary[0], "the one primary button is the start action").toMatch(/create renders/i);
  await expect(readBrief(page), "no look yet, so no brief to read").toHaveCount(0);
  await expect(photoItems(page), "the reference photos are there before the first renders").toHaveCount(2);
});

test("start: a project with no views says what Look will hold and leads to Model; there is no start action", async ({ page, request }) => {
  const project = await seedProject(request, { title: "No views yet" });
  await openLook(page, project.url);
  await expect(startAction(page), "no start action").toHaveCount(0);
  expect((await primaryControls(canvas(page))).filter((name) => /create renders|render/i.test(name)), "no primary button starts renders").toEqual([]);
  const said = normal((await canvas(page).innerText()).replace(/^\s*Look\s*$/m, ""));
  expect(said, "the canvas says in a sentence what Look will hold").toMatch(/[A-Z][^.]{15,}\./);
  const toModel = canvas(page).getByRole("link", { name: /model|add views/i }).or(canvas(page).getByRole("button", { name: /model|add views/i }));
  await expect(toModel.first()).toBeVisible();
  await toModel.first().click();
  await expect(canvas(page).getByRole("heading", { name: "Model", exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("phase")).toBe("model");
});

// ---------------------------------------------------------------------------------------------
// What later issues bring is not there yet
// ---------------------------------------------------------------------------------------------

async function expectNothingOfLaterIssues(page: Page, when: string) {
  const words = await screenWords(page.locator("body"));
  expect(words.match(/\bchoices\b/i)?.[0], `${when}: "Choices"`).toBeUndefined();
  expect(words.match(/approve this look/i)?.[0], `${when}: "Approve this look"`).toBeUndefined();
  expect(words.match(/try again/i)?.[0], `${when}: "Try again"`).toBeUndefined();
  for (const role of ["button", "tab", "radio", "switch", "checkbox", "link", "option"] as const) {
    await expect(page.getByRole(role, { name: /^\s*(outside|inside)\b/i }), `${when}: an Outside or Inside ${role}`).toHaveCount(0);
  }
  await expect(canvas(page).getByText(/^\s*(outside|inside)\s*$/i), `${when}: an Outside or Inside label on the canvas`).toHaveCount(0);
}

test("not built yet: no Choices, no Approve this look, no Try again and no Outside or Inside switch, before and after the first renders", async ({ page, request }) => {
  const project = await seedSampleBuilding(request, "Later issues", { renders: false });
  await openLook(page, project.url);
  await expect(startAction(page)).toBeVisible();
  await expectNothingOfLaterIssues(page, "before the first renders");

  await runRenders(request, project.id, SAMPLE_VIEWS.length);
  await page.reload();
  await expect(renderCard(page, STREET_NAME)).toHaveCount(1);
  await expect(readBrief(page)).toBeVisible();
  await expectNothingOfLaterIssues(page, "after the first renders");
});

// ---------------------------------------------------------------------------------------------
// Model gives up reference photos
// ---------------------------------------------------------------------------------------------

test("model (regression guard): nothing in Model adds reference photos, and nothing visible in Model mentions them, with reference photos in the project", async ({ page, request }) => {
  const project = await seedSampleBuilding(request, "Model guard", { renders: false });
  await trackEventStreams(page);
  await page.goto(`${project.url}?phase=model`);
  await expect(canvas(page).getByRole("heading", { name: "Model", exact: true })).toBeVisible();
  await ready(page);
  await expect(rail(page).getByRole("button", { name: /reference/i }), "no rail tool for reference photos in Model").toHaveCount(0);
  await expect(page.getByRole("button", { name: /add a photo|^add\b.*reference/i }), "no control in Model adds reference photos").toHaveCount(0);
  for (const name of REFERENCES) await expect(canvas(page).getByText(name), `${name} is not shown in Model`).toHaveCount(0);
  // The assistant's column is the chat, whose transcript may quote the user; the rest of the screen is Model's.
  const shown = await page.evaluate(() => [...document.querySelectorAll("header, [role=banner], main, [role=toolbar], nav, section, aside")]
    .filter((element) => element.getAttribute("aria-label") !== "Assistant" && !element.closest("[aria-label=Assistant]"))
    .map((element) => (element as HTMLElement).innerText)
    .join("\n"));
  expect(shown.match(/\breferences?\b|style photos?/i)?.[0], "the Model screen mentions reference photos").toBeUndefined();
});

// ---------------------------------------------------------------------------------------------
// Layout: 1280 px and 1024 px, the worst cases, and nothing moving while it loads
// ---------------------------------------------------------------------------------------------

async function trackLayoutShift(page: Page) {
  await page.addInitScript(() => {
    const shifts: number[] = [];
    (window as unknown as { __shifts: number[] }).__shifts = shifts;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!entry.hadRecentInput) shifts.push(entry.value);
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

/** A look of about 4 000 characters, in whole sentences. */
const HUGE_LOOK = (() => {
  const sentences = [
    "Soft, even daylight under a high overcast sky, with no hard shadows on any facade.",
    "Warm red brick with lighter mortar, slightly weathered at the base and under the sills.",
    "Pale limestone copings, clean but not new, with a faint grey bloom where water runs off.",
    "Dark bronze window frames; the glass shows the sky and the trees opposite, never a flat grey.",
    "Grey concrete paving, damp in the joints after a morning shower, with a few fallen leaves.",
    "Plane trees in early spring along the street, the first leaves just out and still pale.",
    "Two cars parked at the kerb in muted colours, and a cyclist passing the entrance.",
  ];
  const parts: string[] = [];
  for (let index = 0; parts.join(" ").length < 3_950; index++) parts.push(sentences[index % sentences.length]!);
  return parts.join(" ");
})();

for (const width of [1280, 1024]) {
  test(`layout: at ${width} px, with 12 reference photos (a portrait and a panorama among them), a look of 4 000 characters and two renders, nothing overlaps or is cut off, and loading moves nothing (layout shift under 0.02)`, async ({ page, request }) => {
    const { lookSummary } = await look();
    const project = await seedProject(request, { title: `Look layout ${width}`, views: [...SAMPLE_VIEWS], renders: true });
    await upload(request, project.id, jpeg("portrait-reference.jpg", await solid(800, 1200, "#7a8a72").jpeg().toBuffer()), "reference");
    await upload(request, project.id, jpeg("panorama-reference.jpg", await solid(3000, 600, "#72808a").jpeg().toBuffer()), "reference");
    for (let index = 1; index <= 10; index++) {
      const name = REFERENCES[index % 2]!;
      await upload(request, project.id, jpeg(`reference-${String(index).padStart(2, "0")}-${name}`, readFileSync(referencePath(name))), "reference");
    }
    expect(HUGE_LOOK.length, "fixture").toBeGreaterThanOrEqual(3_950);
    await patchProject(request, project.id, { briefLook: HUGE_LOOK });
    const summary = lookSummary(HUGE_LOOK);

    await page.setViewportSize({ width, height: 800 });
    await trackLayoutShift(page);
    await openLook(page, project.url);
    await expect(photoItems(page)).toHaveCount(12);
    await expect(renderCard(page, STREET_NAME)).toHaveCount(1);
    await expect(renderCard(page, ABOVE_NAME)).toHaveCount(1);

    // Scroll through the whole canvas so every image loads.
    const scrollHeight = await canvas(page).evaluate((element) => element.scrollHeight);
    for (let top = 0; top <= scrollHeight; top += 300) {
      await canvas(page).evaluate((element, y) => element.scrollTo(0, y), top);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }
    await expect
      .poll(() => canvas(page).evaluate((main) => [...main.querySelectorAll("img")].filter((img) => !(img.complete && img.naturalWidth > 0)).length), {
        message: "every image on the canvas has loaded",
      })
      .toBe(0);
    await canvas(page).evaluate((element) => element.scrollTo(0, 0));

    const shift = await page.evaluate(() => (window as unknown as { __shifts: number[] }).__shifts.reduce((sum, value) => sum + value, 0));
    expect(shift, "layout shift while the Look canvas loads").toBeLessThan(0.02);

    expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page scrolls sideways").toBeLessThanOrEqual(width);
    const main = await canvas(page).evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
    expect(main.scrollWidth, `the canvas is wider than its column (${main.scrollWidth} against ${main.clientWidth})`).toBeLessThanOrEqual(main.clientWidth + 1);

    const problems = await canvas(page).evaluate((root, { summaryStart }) => {
      const column = root.getBoundingClientRect();
      const labelOf = (element: Element) => element.getAttribute("aria-label") ?? document.getElementById(element.getAttribute("aria-labelledby") ?? "")?.textContent ?? "";
      const list = [...root.querySelectorAll("ul, ol, [role=list]")].find((element) => /^references?\b/i.test(labelOf(element).trim()));
      if (!list) return ["no list of reference photos found"];
      const references = [...list.querySelectorAll(":scope > li, :scope > [role=listitem]")];
      const renders = [...root.querySelectorAll("a, button")].filter(
        (element) => element.querySelector("img") && /street.side|from.above/i.test(`${element.getAttribute("aria-label") ?? ""} ${element.textContent ?? ""}`) && !list.contains(element),
      );
      const summaryHolder = [...root.querySelectorAll("*")].filter((element) => (element.textContent ?? "").replace(/\s+/g, " ").includes(summaryStart)).pop();
      const controls = [...root.querySelectorAll("button, a")].filter((element) => /read the brief|add a photo/i.test(`${element.getAttribute("aria-label") ?? ""} ${element.textContent ?? ""}`));
      const headings = [...root.querySelectorAll("h1, h2, h3")];
      const parts: [string, Element][] = [
        ...references.map((element, index): [string, Element] => [`reference ${index + 1}`, element]),
        ...renders.map((element, index): [string, Element] => [`render ${index + 1}`, element]),
        ...controls.map((element): [string, Element] => [`"${(element.textContent ?? "").trim()}"`, element]),
        ...headings.map((element): [string, Element] => [`heading "${(element.textContent ?? "").trim()}"`, element]),
      ];
      if (summaryHolder) parts.push(["the summary", summaryHolder]);
      const found: string[] = [];
      if (!summaryHolder) found.push("the summary is not on the canvas");
      if (renders.length !== 2) found.push(`${renders.length} render cards found, not 2`);
      for (const [name, element] of parts) {
        const box = element.getBoundingClientRect();
        if (box.left < column.left - 0.5 || box.right > column.right + 0.5) found.push(`${name} is cut off: ${Math.round(box.left)} to ${Math.round(box.right)}, canvas ${Math.round(column.left)} to ${Math.round(column.right)}`);
      }
      for (let i = 0; i < parts.length; i++) {
        for (let j = i + 1; j < parts.length; j++) {
          const [nameA, elementA] = parts[i]!;
          const [nameB, elementB] = parts[j]!;
          if (elementA.contains(elementB) || elementB.contains(elementA)) continue;
          const a = elementA.getBoundingClientRect();
          const b = elementB.getBoundingClientRect();
          if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) found.push(`${nameA} and ${nameB} overlap`);
        }
      }
      for (const [name, element] of parts.filter(([, element]) => element.querySelector("img"))) {
        const box = element.getBoundingClientRect();
        for (const image of element.querySelectorAll("img")) {
          const inner = image.getBoundingClientRect();
          if (inner.left < box.left - 0.5 || inner.right > box.right + 0.5 || inner.top < box.top - 0.5 || inner.bottom > box.bottom + 0.5) found.push(`the image of ${name} reaches outside it`);
        }
      }
      // The summary is shown whole: nothing between it and the canvas clips it.
      for (let element: Element | null = summaryHolder ?? null; element && element !== root; element = element.parentElement) {
        const style = getComputedStyle(element);
        const clipsX = ["hidden", "clip"].includes(style.overflowX) && element.scrollWidth > element.clientWidth + 1;
        const clipsY = ["hidden", "clip"].includes(style.overflowY) && element.scrollHeight > element.clientHeight + 1;
        if (clipsX || clipsY) found.push(`the summary is cut off by ${element.tagName}.${(element as HTMLElement).className}`);
      }
      return found;
    }, { summaryStart: normal(summary).slice(0, 60) });
    expect(problems, `at ${width} px`).toEqual([]);
  });
}
