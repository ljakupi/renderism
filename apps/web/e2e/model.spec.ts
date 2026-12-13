// Issue #57: the Model phase. Views as a contact sheet, the model file as one card, a new project's
// two ways in, files that report on their own tiles, and each view's size stored when it is added.
//
// What these tests rely on in the page (the contract of the Model canvas):
// - the canvas is the page's main region; its page title "Model" stays a heading;
// - an empty project shows a heading "Start with your design" and two ways in, "Images of your
//   design" and "A SketchUp file", each with a control (a button) that opens the file chooser: the
//   first is named with "Images of your design" or "Add views", the second with "A SketchUp file"
//   or "Add a model file". The primary button is the one filled with the `accent` colour;
// - the contact sheet is a list named "Views" (for example labelled by the section heading
//   "Views"); every view, and every file being added, is one of its list items, whose text holds
//   the file name. While a file uploads its item holds a progressbar; once it is a view, the item
//   holds its image, its name and its size in pixels ("1480 × 740");
// - a refused file keeps its item, in the `bad` colour, with its reason in words and a button that
//   dismisses it;
// - a tile's remove button and the model file card's remove button are named with "Remove" and the
//   file name; a tile's image opens large with a button named with "Open";
// - the last tile, "Drop images here, or choose files", is a button with that accessible name;
// - dropping files anywhere on the canvas adds them (the drop is dispatched on whatever element is
//   under a point in the canvas's empty lower right corner);
// - the summary of the page heading ("2 views", "1 model file") is set in `figures`.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, sampleViewPath, seedProject, test } from "./support/harness.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");
const SKP_PATH = join(repoRoot, "evals", "fixtures", "modern-house", "modern-house-furnished.skp");
const SKP_NAME = "modern-house-furnished.skp";
const REFERENCE_PATH = join(repoRoot, "evals", "fixtures", "sample-building", "references", "board-warm.jpg");

type FileSpec = { name: string; mimeType: string; buffer: Buffer };
type StateInput = { id: string; kind: string; filename: string; relPath: string; width?: number | null; height?: number | null };

const STREET = readFileSync(sampleViewPath("street-side.jpg"));
const ABOVE = readFileSync(sampleViewPath("from-above.jpg"));
const jpeg = (name: string, buffer: Buffer): FileSpec => ({ name, mimeType: "image/jpeg", buffer });
const SIZE_1480 = /1480\s*[×x]\s*740/;
const FILE_SIZE = /\d+(\.\d+)?\s?(kB|KB|MB|GB)\b/;
const DROP_TILE = /drop images here|choose files/i;

const solid = (width: number, height: number, background = "#8a7f72") => sharp({ create: { width, height, channels: 3, background } });
const portraitJpeg = async (): Promise<Buffer> => solid(800, 1200, "#7a8a72").jpeg().toBuffer();
const panoramaJpeg = async (): Promise<Buffer> => solid(3000, 600, "#72808a").jpeg().toBuffer();

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const canvas = (page: Page) => page.getByRole("main");
const sheet = (page: Page) => canvas(page).getByRole("list", { name: /^Views\b/i });
const tile = (page: Page, name: string) => sheet(page).getByRole("listitem").filter({ hasText: name });
const removeButton = (scope: Locator | Page, name: string) => scope.getByRole("button", { name: new RegExp(`(?=.*remove)(?=.*${escape(name)})`, "i") });
const viewsPanel = (page: Page) => page.getByRole("region", { name: /^Views/ }).or(page.getByRole("complementary", { name: /^Views/ }));
/**
 * A view's own entry in the panel: a link or button named with the view's name, but not one of the
 * shot list's controls beside it (issue #39: "Rename …", "Move … down", "Leave out …", "Include …").
 */
const notAControl = (name: RegExp) => new RegExp(`^(?!.*\\b(?:rename|move|leave|exclude|include)\\b)(?=.*(?:${name.source}))`, name.flags.includes("i") ? name.flags : `${name.flags}i`);
const viewItem = (page: Page, name: string) => viewsPanel(page).getByRole("link", { name: notAControl(new RegExp(escape(name))) }).or(viewsPanel(page).getByRole("button", { name: notAControl(new RegExp(escape(name))) }));
const rail = (page: Page) => page.getByRole("toolbar");
const imagesWay = (page: Page) => canvas(page).getByRole("button", { name: /images of your design|add views/i });
const sketchUpWay = (page: Page) => canvas(page).getByRole("button", { name: /a sketchup file|add a model file/i });

/** The model file card: the innermost element of the canvas holding the file's name, its size and its remove button. */
const modelCard = (page: Page, name: string) =>
  canvas(page).locator("*").filter({ has: removeButton(page, name) }).filter({ hasText: name }).filter({ hasText: FILE_SIZE }).last();

async function upload(request: APIRequestContext, projectId: string, file: FileSpec, kind?: string) {
  const multipart: Record<string, string | { name: string; mimeType: string; buffer: Buffer }> = { file };
  if (kind) multipart.kind = kind;
  const response = await request.post(`/api/projects/${projectId}/inputs`, { multipart });
  expect(response.status(), await response.text()).toBe(201);
  const { inputs } = (await response.json()) as { inputs: StateInput[] };
  return inputs[0]!;
}

async function inputsOf(request: APIRequestContext, projectId: string): Promise<StateInput[]> {
  const state = (await (await request.get(`/api/projects/${projectId}/state`)).json()) as { inputs: StateInput[] };
  return state.inputs;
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
/** The page has hydrated and its one event stream is connected. */
async function ready(page: Page) {
  await expect
    .poll(() => page.evaluate(() => ((window as unknown as { __eventSources?: EventSource[] }).__eventSources ?? []).filter((s) => s.readyState === EventSource.OPEN).length), {
      message: "the project's event stream is open",
      timeout: 60_000,
    })
    .toBe(1);
}
async function openModel(page: Page, url: string) {
  await trackEventStreams(page);
  await page.goto(`${url}?phase=model`);
  await expect(canvas(page).getByRole("heading", { name: "Model", exact: true })).toBeVisible();
  await ready(page);
}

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

/** Everything the screen shows in words: its visible text and the names, tooltips and alt texts of visible elements. */
async function screenWords(page: Page): Promise<string> {
  return page.evaluate(() => {
    const parts = [document.body.innerText];
    for (const element of document.querySelectorAll("[aria-label], [title], [alt], [placeholder]")) {
      if (!element.checkVisibility()) continue;
      for (const name of ["aria-label", "title", "alt", "placeholder"]) parts.push(element.getAttribute(name) ?? "");
    }
    return parts.join("\n");
  });
}
const PARKED_OR_MOVED = /\breferences?\b|style photos?|\bvideos?\b|\btours?\b/i;

/** Whether an element, or anything in it, shows the drafting grid (a gradient background). */
const showsGrid = (scope: Locator) =>
  scope.evaluate((root) => [root, ...root.querySelectorAll("*")].some((element) => getComputedStyle(element).backgroundImage.includes("gradient")));

async function tabTo(page: Page, target: Locator, maxPresses = 150) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let presses = 0; presses < maxPresses; presses++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return;
  }
  throw new Error(`Tab did not reach the control within ${maxPresses} presses`);
}

// ---------------------------------------------------------------------------------------------
// A new project: "Start with your design"
// ---------------------------------------------------------------------------------------------

async function expectStartScreen(page: Page, what: string) {
  const main = canvas(page);
  await expect(main.getByRole("heading", { name: "Start with your design" }), `${what}: the title`).toBeVisible();
  await expect(main.getByText("Images of your design", { exact: false }).first(), `${what}: the first way in`).toBeVisible();
  await expect(main.getByText("A SketchUp file", { exact: false }).first(), `${what}: the second way in`).toBeVisible();
  await expect(imagesWay(page), `${what}: the control of "Images of your design"`).toHaveCount(1);
  await expect(sketchUpWay(page), `${what}: the control of "A SketchUp file"`).toHaveCount(1);
  const primaries = await primaryControls(main);
  expect(primaries, `${what}: exactly one primary button on the canvas`).toHaveLength(1);
  expect(primaries[0], `${what}: the primary button is the way in with images`).toMatch(/images of your design|views?/i);
  expect(primaries[0]).not.toMatch(/sketchup|model file/i);
  const words = await screenWords(page);
  expect(words.match(PARKED_OR_MOVED)?.[0], `${what}: the screen mentions reference photos, video or tour`).toBeUndefined();
}

test("empty project: the Model canvas shows the title, both ways in and exactly one primary button; nothing on the screen mentions reference photos, video or tour", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Nothing added" });
  await openModel(page, project.url);
  await expectStartScreen(page, "a project with nothing added");
});

test("empty project: a project just created, before anything is chosen, opens on the same start screen", async ({ page, request }) => {
  const created = await request.post("/api/projects", { data: { title: "Just created" } });
  expect(created.status(), await created.text()).toBe(201);
  const { project } = (await created.json()) as { project: { id: string } };
  await trackEventStreams(page);
  await page.goto(`/projects/${project.id}`);
  await expect(canvas(page).getByRole("heading", { name: "Model", exact: true })).toBeVisible();
  await ready(page);
  await expectStartScreen(page, "a project just created");
});

test('empty project: "Images of your design" opens the file chooser, and the chosen images become views', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Images way" });
  await openModel(page, project.url);
  await expect(canvas(page).getByRole("heading", { name: "Start with your design" })).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await imagesWay(page).click();
  await (await chooser).setFiles([sampleViewPath("street-side.jpg"), sampleViewPath("from-above.jpg")]);
  for (const name of ["street-side.jpg", "from-above.jpg"]) {
    await expect(tile(page, name)).toBeVisible();
    await imageLoaded(tile(page, name).locator("img").first());
    await expect(tile(page, name)).toContainText(SIZE_1480);
  }
});

test('empty project: "A SketchUp file" opens the file chooser, and the chosen file becomes the model file card', async ({ page, request }) => {
  const project = await seedProject(request, { title: "SketchUp way" });
  await openModel(page, project.url);
  await expect(canvas(page).getByRole("heading", { name: "Start with your design" })).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await sketchUpWay(page).click();
  await (await chooser).setFiles(SKP_PATH);
  await expect(modelCard(page, SKP_NAME)).toBeVisible();
});

test("empty project: the drafting grid shows while the canvas is empty, and not once it holds a view", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Grid" });
  await openModel(page, project.url);
  expect(await showsGrid(canvas(page)), "the empty canvas shows the drafting grid").toBe(true);
  await upload(request, project.id, jpeg("street-side.jpg", STREET), "snapshot");
  await expect(tile(page, "street-side.jpg")).toBeVisible();
  expect(await showsGrid(canvas(page)), "the drafting grid is never behind an image").toBe(false);
});

// ---------------------------------------------------------------------------------------------
// Adding views by dropping them
// ---------------------------------------------------------------------------------------------

test("drop: dropping three images anywhere on the Model canvas adds three views; each shows its own progress and then its image, name and size; the views panel shows the same three in the same order", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Three dropped" });
  await openModel(page, project.url);
  const uploads = await watchUploads(page, project.id, true);
  const names = ["street-side.jpg", "from-above.jpg", "garden-side.jpg"];
  await dropFiles(page, [jpeg(names[0]!, STREET), jpeg(names[1]!, ABOVE), jpeg(names[2]!, STREET)]);

  // While the uploads are held, a tile is there for every file, each with its own progress.
  for (const name of names) {
    await expect(tile(page, name), `a tile appears at once for ${name}`).toBeVisible();
    await expect(tile(page, name).getByRole("progressbar"), `${name} shows how far its upload is`).toBeVisible();
  }

  uploads.release();
  for (const name of names) {
    await expect(tile(page, name).getByRole("progressbar"), `${name} has finished uploading`).toHaveCount(0);
    await imageLoaded(tile(page, name).locator("img").first());
    await expect(tile(page, name)).toContainText(name);
    await expect(tile(page, name)).toContainText(SIZE_1480);
  }
  await expect(sheet(page).getByRole("listitem").filter({ has: page.locator("img") })).toHaveCount(3);
  expect((await inputsOf(request, project.id)).filter((input) => input.kind === "snapshot")).toHaveLength(3);

  // A view is found by its file name on the canvas, and by its name in the shot list in the panel
  // ("street-side.jpg" is "Street side", issue #39): either matches.
  const shown = (name: string) => new RegExp(name.replace(/\.jpg$/, "").replace(/-/g, "[-_ ]"), "i");
  const order = (texts: string[]) => texts.map((text) => names.find((name) => shown(name).test(text))).filter((name): name is string => name !== undefined);
  const onCanvas = order(await sheet(page).getByRole("listitem").allTextContents());
  const inPanel = order(await viewsPanel(page).getByRole("link").allTextContents());
  expect(onCanvas.slice().sort(), "the canvas shows the three views").toEqual(names.slice().sort());
  expect(inPanel, "the views panel shows the same three views in the same order as the canvas").toEqual(onCanvas);
});

test("drop: dropping two good files and one bad one adds two views and leaves one tile with its reason; dismissing it removes the tile; a reload shows the two views only", async ({ page, request }) => {
  const project = await seedProject(request, { title: "One bad file" });
  await openModel(page, project.url);
  const uploads = await watchUploads(page, project.id, false);
  const heic = { name: "terrace.heic", mimeType: "image/heic", buffer: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(2048, 7)]) };
  await dropFiles(page, [jpeg("street-side.jpg", STREET), heic, jpeg("from-above.jpg", ABOVE)]);

  for (const name of ["street-side.jpg", "from-above.jpg"]) {
    await imageLoaded(tile(page, name).locator("img").first());
    await expect(tile(page, name)).toContainText(SIZE_1480);
  }
  const bad = tile(page, "terrace.heic");
  await expect(bad, "the bad file keeps its tile").toBeVisible();
  await expect(bad, "with one sentence on what is wrong and what to do").toContainText(/JPEG|PNG/);
  await expect(bad.locator("img"), "a refused file shows no image").toHaveCount(0);
  const inBadColour = await bad.evaluate((root) => {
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
  expect(inBadColour, "the refused tile is shown in the bad colour").toBe(true);
  expect(uploads.bodies.some((body) => body.includes("terrace.heic")), "the refused file is never uploaded").toBe(false);
  expect((await inputsOf(request, project.id)).map((input) => input.filename).sort()).toEqual(["from-above.jpg", "street-side.jpg"]);

  await bad.getByRole("button", { name: /dismiss|close|remove|clear/i }).click();
  await expect(bad, "dismissing removes the tile").toHaveCount(0);
  await expect(tile(page, "street-side.jpg")).toBeVisible();
  await expect(tile(page, "from-above.jpg")).toBeVisible();

  await page.reload();
  await expect(tile(page, "street-side.jpg")).toBeVisible();
  await expect(tile(page, "from-above.jpg")).toBeVisible();
  await expect(tile(page, "terrace.heic")).toHaveCount(0);
  await expect(sheet(page).getByRole("listitem").filter({ has: page.locator("img") })).toHaveCount(2);
});

// ---------------------------------------------------------------------------------------------
// Removing a view; the model file card; the summary
// ---------------------------------------------------------------------------------------------

test("remove: removing a view asks nothing more than today, and the view disappears from the canvas and the views panel without a reload", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Remove", views: ["street-side.jpg", "from-above.jpg"] });
  await openModel(page, project.url);
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void dialog.dismiss();
  });
  await page.evaluate(() => ((window as unknown as { __notReloaded: boolean }).__notReloaded = true));
  await expect(viewItem(page, "Street side")).toBeVisible();

  await removeButton(tile(page, "street-side.jpg"), "street-side.jpg").click();
  await expect(tile(page, "street-side.jpg"), "gone from the canvas").toHaveCount(0);
  await expect(viewItem(page, "Street side"), "gone from the views panel").toHaveCount(0);
  await expect(tile(page, "from-above.jpg")).toBeVisible();
  await expect(viewItem(page, "From above")).toBeVisible();
  expect(asked, "no confirmation was asked").toEqual([]);
  await expect(page.getByRole("dialog").or(page.getByRole("alertdialog")), "no question was asked").toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __notReloaded?: boolean }).__notReloaded), "the page was not reloaded").toBe(true);
  expect((await inputsOf(request, project.id)).map((input) => input.filename)).toEqual(["from-above.jpg"]);
});

test("model file: a SketchUp file appears as one card with its name and size, not as a view tile; it shows no materials, no scene count and no button for scenes", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Model file", views: ["street-side.jpg"] });
  await openModel(page, project.url);
  await dropFiles(page, [{ name: SKP_NAME, mimeType: "application/octet-stream", buffer: readFileSync(SKP_PATH) }]);

  const card = modelCard(page, SKP_NAME);
  await expect(card, "one card with the file's name, its size and a way to remove it").toBeVisible();
  await expect(canvas(page).getByText(SKP_NAME, { exact: true }), "the file is shown once").toHaveCount(1);
  await expect(card.locator("img"), "the card is not an image tile").toHaveCount(0);
  await expect(sheet(page).getByText(SKP_NAME), "the file is not a tile of the contact sheet").toHaveCount(0);
  await expect(viewItem(page, SKP_NAME), "the file is not listed as a view").toHaveCount(0);
  await expect(card).not.toContainText(/material|scene/i);
  await expect(canvas(page).getByRole("button", { name: /scenes/i }), "no button for scenes until #33").toHaveCount(0);
  const [model] = (await inputsOf(request, project.id)).filter((input) => input.filename === SKP_NAME);
  expect(model?.kind, "stored as a model file").toBe("model_3d");

  await removeButton(card, SKP_NAME).click();
  await expect(canvas(page).getByText(SKP_NAME, { exact: true }), "removed without a reload").toHaveCount(0);
  await expect(tile(page, "street-side.jpg")).toBeVisible();
});

test("summary: the page heading gives the number of views and of model files, in figures", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Summary", views: ["street-side.jpg", "from-above.jpg"] });
  await upload(request, project.id, { name: SKP_NAME, mimeType: "application/octet-stream", buffer: readFileSync(SKP_PATH) });
  await openModel(page, project.url);
  for (const text of [/\b2 views\b/, /\b1 model file\b/]) {
    const summary = canvas(page).getByText(text).first();
    await expect(summary).toBeVisible();
    expect(await summary.evaluate((element) => getComputedStyle(element).fontVariantNumeric), `"${text.source}" is set in figures`).toContain("tabular-nums");
  }
});

// ---------------------------------------------------------------------------------------------
// Tiles: their boxes, their images, 20 views
// ---------------------------------------------------------------------------------------------

test("contact sheet: each tile's image box has its view's proportions before the image has loaded (a 2:1 view and a portrait view)", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Proportions", views: ["street-side.jpg"] });
  await upload(request, project.id, jpeg("portrait.jpg", await portraitJpeg()), "snapshot");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route((url) => url.pathname.startsWith(`/api/projects/${project.id}/thumbs/`), async (route) => {
    await held;
    await route.continue().catch(() => {});
  });
  // The page's load event waits for its images, which are held: wait for the document only.
  await page.goto(`${project.url}?phase=model`, { waitUntil: "domcontentloaded" });
  try {
    for (const [name, ratio] of [["street-side.jpg", 2], ["portrait.jpg", 800 / 1200]] as const) {
      const image = tile(page, name).locator("img").first();
      await expect(image).toBeAttached();
      const box = await image.boundingBox();
      expect(box, `${name}: the image has its box before it loads`).not.toBeNull();
      expect(box!.width / box!.height, `${name}: a ${Math.round(box!.width)} x ${Math.round(box!.height)} box for a view of proportions ${ratio.toFixed(2)}`).toBeCloseTo(ratio, 1);
    }
  } finally {
    release();
  }
  await imageLoaded(tile(page, "portrait.jpg").locator("img").first());
});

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

/** Width in pixels of an image file as fetched, read from its own header (orientation applied). */
async function fileWidth(bytes: Buffer): Promise<number> {
  const meta = (await sharp(bytes).metadata()) as { width?: number; height?: number; orientation?: number };
  const width = (meta.orientation ?? 1) >= 5 ? meta.height : meta.width;
  if (!width) throw new Error("the fetched file is not a readable image");
  return width;
}

// `naturalWidth` is divided by the density a srcset candidate claims, so it cannot tell which file was
// fetched. The check reads the pixel width of the file the browser actually fetched for each tile
// (its currentSrc), and compares it with twice the tile's width in CSS pixels, on ordinary and on
// sharp (2x) screens.
for (const deviceScaleFactor of [1, 2]) {
  test.describe(`at device scale factor ${deviceScaleFactor}`, () => {
    test.use({ deviceScaleFactor });

    test(`contact sheet: with 20 views it loads without any image moving another (layout shift under 0.02), and no image file loaded for a tile is wider than twice the tile (device scale factor ${deviceScaleFactor})`, async ({ page, request }) => {
      const project = await seedProject(request, { title: `Twenty views at ${deviceScaleFactor}x` });
      for (let index = 1; index <= 20; index++) {
        await upload(request, project.id, jpeg(`view-${String(index).padStart(2, "0")}.jpg`, index % 2 ? STREET : ABOVE), "snapshot");
      }
      const fetched = new Map<string, Promise<Buffer>>();
      page.on("response", (response) => {
        if (response.request().resourceType() === "image" && response.ok()) fetched.set(response.url(), response.body());
      });
      await trackLayoutShift(page);
      await openModel(page, project.url);
      const tiles = sheet(page).getByRole("listitem").filter({ has: page.locator("img") });
      await expect(tiles).toHaveCount(20);

      // Scroll through the whole canvas so every tile's image loads.
      const scrollHeight = await canvas(page).evaluate((element) => element.scrollHeight);
      for (let top = 0; top <= scrollHeight; top += 300) {
        await canvas(page).evaluate((element, y) => element.scrollTo(0, y), top);
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      }
      await expect
        .poll(() => sheet(page).evaluate((list) => [...list.querySelectorAll("img")].filter((img) => !(img.complete && img.naturalWidth > 0)).length), {
          message: "every tile's image has loaded",
        })
        .toBe(0);

      const shift = await page.evaluate(() => (window as unknown as { __shifts: number[] }).__shifts.reduce((sum, value) => sum + value, 0));
      expect(shift, "layout shift while the contact sheet loads").toBeLessThan(0.02);

      const shown = await sheet(page).evaluate((list) => [...list.querySelectorAll("img")].map((img) => ({ url: img.currentSrc, box: img.getBoundingClientRect().width })));
      expect(shown.length).toBeGreaterThanOrEqual(20);
      for (const { url, box } of shown) {
        const body = fetched.get(url);
        expect(body, `the file shown in a tile (${url}) was fetched by this page`).toBeDefined();
        const width = await fileWidth(await body!);
        expect(width, `${url}: a ${width} px wide file for a ${Math.round(box)} px wide tile`).toBeLessThanOrEqual(2 * box);
      }
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------------------------

test("keyboard: the drop tile has an accessible name; adding files, opening a view, removing a view and removing the model file all work from the keyboard", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Keyboard", views: ["street-side.jpg", "from-above.jpg"] });
  await upload(request, project.id, { name: SKP_NAME, mimeType: "application/octet-stream", buffer: readFileSync(SKP_PATH) });
  await openModel(page, project.url);

  // Adding files: the drop tile is reached with Tab and opens the file chooser with Enter.
  const dropTile = canvas(page).getByRole("button", { name: DROP_TILE });
  await expect(dropTile).toHaveCount(1);
  await expect(dropTile).toHaveAccessibleName(DROP_TILE);
  await tabTo(page, dropTile);
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (await chooser).setFiles({ name: "garden-side.jpg", mimeType: "image/jpeg", buffer: STREET });
  await imageLoaded(tile(page, "garden-side.jpg").locator("img").first());

  // Opening a view large, and closing it with Escape.
  const open = tile(page, "from-above.jpg").getByRole("button", { name: /\bopen\b/i }).first();
  await tabTo(page, open);
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("img").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Removing a view: its quiet remove button is reached with Tab, is visible when focused, and works with Enter.
  const remove = removeButton(tile(page, "street-side.jpg"), "street-side.jpg");
  await tabTo(page, remove);
  await expect(remove, "the remove button shows when it has the focus").toBeVisible();
  await page.keyboard.press("Enter");
  await expect(tile(page, "street-side.jpg")).toHaveCount(0);

  // Removing the model file.
  const removeModel = removeButton(canvas(page), SKP_NAME);
  await tabTo(page, removeModel);
  await page.keyboard.press("Enter");
  await expect(canvas(page).getByText(SKP_NAME, { exact: true })).toHaveCount(0);
});

/** Where the keyboard focus is: on the page itself (lost), or on an element, and whether that element is on the canvas. */
const focusNow = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    const lost = !active || active === document.body || active === document.documentElement;
    return { lost, onCanvas: !lost && Boolean(document.querySelector("main")?.contains(active)), visible: !lost && (active as Element).checkVisibility() };
  });

for (const withModelFile of [false, true]) {
  test(`keyboard: after a view is removed with the keyboard the focus stays on the canvas, also when the last view goes (${withModelFile ? "with" : "without"} a model file)`, async ({ page, request }) => {
    const project = await seedProject(request, { title: "Keyboard focus", views: ["street-side.jpg", "from-above.jpg"] });
    if (withModelFile) await upload(request, project.id, { name: SKP_NAME, mimeType: "application/octet-stream", buffer: readFileSync(SKP_PATH) });
    await openModel(page, project.url);

    for (const name of ["street-side.jpg", "from-above.jpg"]) {
      const remove = removeButton(tile(page, name), name);
      await tabTo(page, remove);
      await page.keyboard.press("Enter");
      await expect(tile(page, name)).toHaveCount(0);
      await expect
        .poll(() => focusNow(page), { message: `after removing ${name}, the focus is on a visible control of the canvas, not lost to the page` })
        .toEqual({ lost: false, onCanvas: true, visible: true });
    }
  });
}

test('keyboard: on an empty project, "Images of your design" is reached with Tab and opens the file chooser with Enter', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Keyboard start" });
  await openModel(page, project.url);
  await tabTo(page, imagesWay(page));
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (await chooser).setFiles(sampleViewPath("street-side.jpg"));
  await imageLoaded(tile(page, "street-side.jpg").locator("img").first());
});

test('rail: "Add views" and "Add a model file" each open the file chooser and add what was chosen', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Rail", views: ["street-side.jpg"] });
  await openModel(page, project.url);
  const addViews = rail(page).getByRole("button", { name: /^Add views/ });
  const addModel = rail(page).getByRole("button", { name: /^Add a model file/ });
  await expect(addViews).toBeVisible();
  await expect(addModel).toBeVisible();

  let chooser = page.waitForEvent("filechooser");
  await addViews.click();
  await (await chooser).setFiles({ name: "from-above.jpg", mimeType: "image/jpeg", buffer: ABOVE });
  await imageLoaded(tile(page, "from-above.jpg").locator("img").first());

  chooser = page.waitForEvent("filechooser");
  await addModel.click();
  await (await chooser).setFiles(SKP_PATH);
  await expect(modelCard(page, SKP_NAME)).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Narrow screens and long names
// ---------------------------------------------------------------------------------------------

/** A file name of exactly 120 characters, as modelling programs export them: long and without a space. */
const LONG_NAME = (() => {
  const base = "Strassenansicht_Nordwest_Hauptfassade_mit_Vordach_und_Eingangsbereich_Variante_B_final_2026-12-13_freigegeben";
  const name = `${base}_${"x".repeat(120 - base.length - 1 - 4)}.jpg`;
  if (name.length !== 120) throw new Error(`the long name has ${name.length} characters`);
  return name;
})();

for (const width of [1280, 1024]) {
  test(`layout: at ${width} px nothing overlaps or is cut off; a 120-character file name is shortened with its full name available`, async ({ page, request }) => {
    const project = await seedProject(request, { title: `Layout ${width}` });
    await upload(request, project.id, jpeg(LONG_NAME, STREET), "snapshot");
    await upload(request, project.id, jpeg("from-above.jpg", ABOVE), "snapshot");
    await upload(request, project.id, jpeg("portrait.jpg", await portraitJpeg()), "snapshot");
    await upload(request, project.id, jpeg("panorama.jpg", await panoramaJpeg()), "snapshot");
    await upload(request, project.id, { name: SKP_NAME, mimeType: "application/octet-stream", buffer: readFileSync(SKP_PATH) });
    await page.setViewportSize({ width, height: 800 });
    await openModel(page, project.url);
    const tiles = sheet(page).getByRole("listitem").filter({ has: page.locator("img") });
    await expect(tiles).toHaveCount(4);
    for (const image of await sheet(page).locator("img").all()) await image.scrollIntoViewIfNeeded().then(() => imageLoaded(image));

    expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page scrolls sideways").toBeLessThanOrEqual(width);
    const main = await canvas(page).evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
    expect(main.scrollWidth, `the canvas is wider than its column (${main.scrollWidth} against ${main.clientWidth})`).toBeLessThanOrEqual(main.clientWidth + 1);

    const problems = await canvas(page).evaluate((root, cardName) => {
      const column = root.getBoundingClientRect();
      const list = [...root.querySelectorAll("ul, ol, [role=list]")].find((element) => /^views\b/i.test(element.getAttribute("aria-label") ?? document.getElementById(element.getAttribute("aria-labelledby") ?? "")?.textContent ?? ""));
      if (!list) return ["no contact sheet found"];
      const items = [...list.querySelectorAll(":scope > li, :scope > [role=listitem]")];
      const card = [...root.querySelectorAll("*")].filter((element) => element.textContent?.includes(cardName) && element.querySelector("button")).pop();
      const parts: [string, DOMRect][] = items.map((item, index) => [`tile ${index + 1}`, item.getBoundingClientRect()]);
      if (card) parts.push(["the model file card", card.getBoundingClientRect()]);
      const found: string[] = [];
      for (const [name, box] of parts) {
        if (box.left < column.left - 0.5 || box.right > column.right + 0.5) found.push(`${name} is cut off: ${Math.round(box.left)} to ${Math.round(box.right)}, canvas ${Math.round(column.left)} to ${Math.round(column.right)}`);
      }
      for (let i = 0; i < parts.length; i++) {
        for (let j = i + 1; j < parts.length; j++) {
          const [nameA, a] = parts[i]!;
          const [nameB, b] = parts[j]!;
          if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) found.push(`${nameA} and ${nameB} overlap`);
        }
      }
      for (const [index, item] of items.entries()) {
        const box = item.getBoundingClientRect();
        for (const image of item.querySelectorAll("img")) {
          const inner = image.getBoundingClientRect();
          if (inner.left < box.left - 0.5 || inner.right > box.right + 0.5 || inner.top < box.top - 0.5 || inner.bottom > box.bottom + 0.5) found.push(`the image of tile ${index + 1} reaches outside its tile`);
        }
      }
      return found;
    }, SKP_NAME);
    expect(problems, `at ${width} px`).toEqual([]);

    const longTile = tile(page, LONG_NAME.slice(0, 24));
    await expect(longTile).toHaveCount(1);
    const naming = await longTile.evaluate((item, full) => {
      const elements = [item, ...item.querySelectorAll("*")];
      const available = elements.some((element) => element.getAttribute("title") === full || (element.getAttribute("aria-label") ?? "").includes(full));
      const holder = elements.find((element) => element.children.length === 0 && element.textContent?.trim() === full);
      let shortened = !holder && !(item as HTMLElement).innerText.includes(full);
      for (let element: Element | null = holder ?? null; element && !shortened; element = element === item ? null : element.parentElement) {
        const style = getComputedStyle(element);
        const clamp = style.getPropertyValue("-webkit-line-clamp");
        if (style.textOverflow === "ellipsis" && element.scrollWidth > element.clientWidth + 1) shortened = true;
        if (clamp && clamp !== "none" && element.scrollHeight > element.clientHeight + 1) shortened = true;
      }
      return { available, shortened };
    }, LONG_NAME);
    expect(naming.shortened, "the 120-character name is shortened on its tile").toBe(true);
    expect(naming.available, "the full name is available (as a tooltip or in the tile's accessible name)").toBe(true);
  });
}

// ---------------------------------------------------------------------------------------------
// Reference photos leave Model; they are added in Look
// ---------------------------------------------------------------------------------------------

test("references: the Model canvas no longer offers adding reference photos, and its visible text does not mention them", async ({ page, request }) => {
  const project = await seedProject(request, { title: "No references in Model", views: ["street-side.jpg"] });
  await upload(request, project.id, jpeg("board-warm.jpg", readFileSync(REFERENCE_PATH)), "reference");
  await openModel(page, project.url);
  await expect(tile(page, "street-side.jpg")).toBeVisible();
  const text = await canvas(page).innerText();
  expect(text.match(/\breferences?\b|style photos?/i)?.[0], "the Model canvas mentions reference photos").toBeUndefined();
  await expect(canvas(page).getByText("board-warm.jpg"), "a reference photo is not shown in Model").toHaveCount(0);
});

test('references: reference photos are added in the Look canvas, by its "Add a photo" card (#58)', async ({ page, request }) => {
  const project = await seedProject(request, { title: "References in Look", views: ["street-side.jpg"] });
  await trackEventStreams(page);
  await page.goto(`${project.url}?phase=look`);
  await expect(canvas(page).getByRole("heading", { name: "Look", exact: true })).toBeVisible();
  await ready(page);
  const addReference = canvas(page).getByRole("button", { name: /add a photo/i });
  await expect(addReference).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await addReference.click();
  await (await chooser).setFiles(REFERENCE_PATH);
  await expect
    .poll(async () => (await inputsOf(request, project.id)).filter((input) => input.kind === "reference").map((input) => input.filename))
    .toEqual(["board-warm.jpg"]);
  await expect(canvas(page).getByRole("img", { name: /board-warm/i }).or(canvas(page).getByText(/board-warm/i)).first()).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// A view's size, stored when it is added (through the app's own upload route)
// ---------------------------------------------------------------------------------------------

/** The project's event stream, read from this test process. */
async function eventStream(baseURL: string, projectId: string) {
  const controller = new AbortController();
  const response = await fetch(`${baseURL}/api/projects/${projectId}/events`, { signal: controller.signal, headers: { accept: "text/event-stream" } });
  expect(response.ok).toBe(true);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const message = async (): Promise<string | null> => {
    for (;;) {
      const end = buffer.indexOf("\n\n");
      if (end >= 0) {
        const text = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        return text;
      }
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
  };
  expect(await message(), "the stream is open").toMatch(/^retry:/);
  return {
    /** The next event that `match` accepts, or an error after the timeout. */
    async next(match: (event: { type: string; input?: StateInput }) => boolean, timeoutMs = 30_000) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const left = deadline - Date.now();
        if (left <= 0) throw new Error("the expected event did not arrive");
        const text = await Promise.race([message(), new Promise<null>((resolve) => setTimeout(() => resolve(null), left))]);
        if (text === null) continue;
        const data = text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
        if (!data) continue;
        const event = JSON.parse(data) as { type: string; input?: StateInput };
        if (match(event)) return event;
      }
    },
    close: () => controller.abort(),
  };
}

test("view size: a view added by upload has its width and height stored, and the event that announces it already carries them", async ({ request, baseURL }) => {
  const project = await seedProject(request, { title: "Upload size" });
  const events = await eventStream(baseURL!, project.id);
  try {
    const saved = await upload(request, project.id, jpeg("street-side.jpg", STREET), "snapshot");
    expect({ width: saved.width, height: saved.height }, "the upload answers with the stored size").toEqual({ width: 1480, height: 740 });
    const announced = await events.next((event) => event.type === "input.created" && event.input?.id === saved.id);
    expect({ width: announced.input?.width, height: announced.input?.height }, "the event that announces the view carries its size").toEqual({ width: 1480, height: 740 });
  } finally {
    events.close();
  }
  const [stored] = await inputsOf(request, project.id);
  expect({ width: stored?.width, height: stored?.height }).toEqual({ width: 1480, height: 740 });
});

test("view size: a photo stored rotated has the size it is displayed at; a model file and an unreadable image have none", async ({ request }) => {
  const project = await seedProject(request, { title: "Upload sizes" });
  const rotated: Buffer = await solid(300, 200).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const photo = await upload(request, project.id, jpeg("phone-photo.jpg", rotated), "snapshot");
  const model = await upload(request, project.id, { name: SKP_NAME, mimeType: "application/octet-stream", buffer: readFileSync(SKP_PATH) });
  const broken = await upload(request, project.id, jpeg("broken.jpg", Buffer.from("this is not an image")), "snapshot");
  expect({ width: photo.width, height: photo.height }, "a photo stored on its side is measured as it is displayed").toEqual({ width: 200, height: 300 });
  expect(model.width, "a model file has no width").toBeNull();
  expect(model.height, "a model file has no height").toBeNull();
  expect(broken.width, "an unreadable image has no width").toBeNull();
  expect(broken.height, "an unreadable image has no height").toBeNull();
  const stored = new Map((await inputsOf(request, project.id)).map((input) => [input.filename, input]));
  expect({ width: stored.get("phone-photo.jpg")?.width, height: stored.get("phone-photo.jpg")?.height }).toEqual({ width: 200, height: 300 });
});

test("view size: a view saved before this issue gets its size the first time its project's state is read", async ({ request }) => {
  const project = await seedProject(request, { title: "Saved earlier", views: ["street-side.jpg"] });
  const [view] = await inputsOf(request, project.id);
  // Make the view as a view saved before this issue is: no size stored.
  const database = new DatabaseSync(join(process.env.RENDERISM_E2E_DIR ?? "", "data", "renderism.sqlite"));
  try {
    database.prepare("UPDATE inputs SET width = NULL, height = NULL WHERE id = ?").run(view!.id);
  } finally {
    database.close();
  }
  const [measured] = await inputsOf(request, project.id);
  expect({ width: measured?.width, height: measured?.height }, "the state route measured the view before answering").toEqual({ width: 1480, height: 740 });
});

// ---------------------------------------------------------------------------------------------
// Added after the implementation, from the issue's text: the drag indication, files the server
// refuses or fails on, turning a view into a reference photo, and Blender previews under the card.
// ---------------------------------------------------------------------------------------------

/**
 * What the canvas looks like at this moment: the visible elements anywhere on the page whose box
 * covers at least 90 % of the canvas's visible box in both directions, and the canvas's own outline,
 * border and background.
 */
async function canvasLook(page: Page): Promise<string> {
  return page.evaluate(() => {
    const main = document.querySelector("main");
    if (!main) throw new Error("no main region");
    const box = main.getBoundingClientRect();
    const seen = { left: Math.max(0, box.left), top: Math.max(0, box.top), right: Math.min(window.innerWidth, box.right), bottom: Math.min(window.innerHeight, box.bottom) };
    const width = seen.right - seen.left;
    const height = seen.bottom - seen.top;
    const covering = [...document.querySelectorAll("body *")].filter((element) => {
      if (element === main || !element.checkVisibility()) return false;
      const r = element.getBoundingClientRect();
      const across = Math.min(r.right, seen.right) - Math.max(r.left, seen.left);
      const down = Math.min(r.bottom, seen.bottom) - Math.max(r.top, seen.top);
      return across >= 0.9 * width && down >= 0.9 * height && element.contains(main) === false;
    });
    const style = getComputedStyle(main);
    return JSON.stringify({
      covering: covering.map((element) => {
        const s = getComputedStyle(element);
        return `${element.tagName}|${s.outlineStyle}|${s.outlineColor}|${s.borderTopStyle}|${s.borderTopColor}|${s.backgroundColor}|${s.opacity}`;
      }),
      main: [style.outlineStyle, style.outlineColor, style.borderTopStyle, style.borderTopColor, style.backgroundColor, style.boxShadow],
    });
  });
}

/** Start dragging a file over the canvas, as a browser does: dragenter, then dragover every 50 ms until stopped. */
async function startDraggingFile(page: Page) {
  await page.evaluate(() => {
    const main = document.querySelector("main");
    if (!main) throw new Error("no main region");
    const box = main.getBoundingClientRect();
    const at = document.elementFromPoint(box.left + box.width / 2, Math.min(box.bottom, window.innerHeight) - 60) ?? main;
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "garden-side.jpg", { type: "image/jpeg" }));
    const fire = (type: string) => at.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    fire("dragenter");
    fire("dragover");
    const timer = setInterval(() => fire("dragover"), 50);
    (window as unknown as { __stopDrag: () => void }).__stopDrag = () => {
      clearInterval(timer);
      fire("dragleave");
    };
  });
}
const stopDragging = (page: Page) => page.evaluate(() => (window as unknown as { __stopDrag: () => void }).__stopDrag());

test("drag: while files are dragged over the page the whole Model canvas shows that it will take them, and stops showing it when they leave; nothing is added", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Dragging", views: ["street-side.jpg"] });
  await openModel(page, project.url);
  await imageLoaded(tile(page, "street-side.jpg").locator("img").first());
  const atRest = await canvasLook(page);

  await startDraggingFile(page);
  try {
    await expect.poll(() => canvasLook(page), { message: "the whole canvas shows that it will take the files", timeout: 5_000 }).not.toBe(atRest);
  } finally {
    await stopDragging(page);
  }
  await expect.poll(() => canvasLook(page), { message: "the canvas goes back to how it was once the files have left", timeout: 5_000 }).toBe(atRest);
  expect((await inputsOf(request, project.id)).map((input) => input.filename), "dragging over the page adds nothing").toEqual(["street-side.jpg"]);
});

test("drag: an empty project's canvas also shows that it will take dragged files", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Dragging on empty" });
  await openModel(page, project.url);
  await expect(canvas(page).getByRole("heading", { name: "Start with your design" })).toBeVisible();
  const atRest = await canvasLook(page);
  await startDraggingFile(page);
  try {
    await expect.poll(() => canvasLook(page), { message: "the whole canvas shows that it will take the files", timeout: 5_000 }).not.toBe(atRest);
  } finally {
    await stopDragging(page);
  }
  await expect.poll(() => canvasLook(page), { timeout: 5_000 }).toBe(atRest);
});

/** Whether a tile, or anything in it, is shown in the `bad` colour. */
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

/** The words of a tile other than the file's name: what it says about the file. */
const saysOf = async (item: Locator, name: string) => (await item.innerText()).replace(name, "").trim();
const PROGRAM_WORDS = /\b(500|502|503|internal server error|request failed|failed to fetch|networkerror|xhr|undefined|null|stack|exception|status)\b/i;

test.describe("files the server refuses or fails on", () => {
  // The browser reports the failed upload request in the console; that is the failure under test.
  test.use({ allowedConsoleErrors: [/Failed to load resource: .*\/api\/projects\/[^/]+\/inputs/] });

  for (const failure of ["the server fails", "the connection breaks"] as const) {
    test(`upload: when ${failure} on one file, its tile stays in the bad colour with one plain sentence and can be dismissed; the other files carry on`, async ({ page, request }) => {
      const project = await seedProject(request, { title: `Upload fails: ${failure}` });
      await openModel(page, project.url);
      const FAILING = "terrace-view.jpg";
      await page.route((url) => url.pathname === `/api/projects/${project.id}/inputs`, async (route) => {
        const body = route.request().postDataBuffer()?.toString("latin1") ?? "";
        if (route.request().method() === "POST" && body.includes(FAILING)) {
          if (failure === "the server fails") await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "SqliteError: disk I/O error at inputs.ts:42" }) });
          else await route.abort("connectionreset");
          return;
        }
        await route.continue();
      });
      await dropFiles(page, [jpeg("street-side.jpg", STREET), jpeg(FAILING, ABOVE), jpeg("from-above.jpg", ABOVE)]);

      for (const name of ["street-side.jpg", "from-above.jpg"]) {
        await imageLoaded(tile(page, name).locator("img").first());
        await expect(tile(page, name)).toContainText(SIZE_1480);
      }
      const failed = tile(page, FAILING);
      await expect(failed, "the file that failed keeps its tile").toBeVisible();
      await expect(failed.getByRole("progressbar"), "it no longer shows progress").toHaveCount(0);
      await expect(failed.locator("img"), "it shows no image").toHaveCount(0);
      expect(await inBadColour(failed), "the tile is shown in the bad colour").toBe(true);
      const says = await saysOf(failed, FAILING);
      expect(says, "the tile says what went wrong in a sentence").toMatch(/^[A-Z][\s\S]*[.!]$/);
      expect(says.match(/[.!](\s|$)/g)?.length ?? 0, `"${says}" is one sentence, or two at most`).toBeLessThanOrEqual(2);
      expect(says, `"${says}" is in plain words, not the program's`).not.toMatch(PROGRAM_WORDS);
      expect(says, `"${says}" passes on the server's own fault text`).not.toMatch(/sqlite|i\/o|inputs\.ts/i);
      expect((await inputsOf(request, project.id)).map((input) => input.filename).sort(), "the other files were added").toEqual(["from-above.jpg", "street-side.jpg"]);

      await failed.getByRole("button", { name: /dismiss|close|remove|clear/i }).click();
      await expect(failed, "dismissing removes the tile").toHaveCount(0);
      await expect(tile(page, "street-side.jpg")).toBeVisible();
      await expect(tile(page, "from-above.jpg")).toBeVisible();
    });
  }

  test("upload: a file the server refuses with a reason in words keeps its tile with that reason, in the bad colour", async ({ page, request }) => {
    const project = await seedProject(request, { title: "Upload refused" });
    await openModel(page, project.url);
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
    await dropFiles(page, [jpeg(REFUSED, STREET), jpeg("from-above.jpg", ABOVE)]);
    await imageLoaded(tile(page, "from-above.jpg").locator("img").first());
    const refused = tile(page, REFUSED);
    await expect(refused).toContainText(REASON);
    expect(await inBadColour(refused)).toBe(true);
    await refused.getByRole("button", { name: /dismiss|close|remove|clear/i }).click();
    await expect(refused).toHaveCount(0);
  });
});

test("reference: a tile's control turns its view into a reference photo; it leaves the canvas and the views panel, and appears in Look, not in Model", async ({ page, request }) => {
  const project = await seedProject(request, { title: "To reference", views: ["street-side.jpg", "from-above.jpg"] });
  await openModel(page, project.url);
  const control = tile(page, "street-side.jpg").getByRole("button", { name: /reference/i });
  await expect(control).toHaveCount(1);
  await control.click();

  await expect(tile(page, "street-side.jpg"), "gone from the contact sheet").toHaveCount(0);
  await expect(viewItem(page, "Street side"), "gone from the views panel").toHaveCount(0);
  await expect(canvas(page).getByText("street-side.jpg"), "not shown anywhere in Model").toHaveCount(0);
  await expect(tile(page, "from-above.jpg")).toBeVisible();
  await expect
    .poll(async () => (await inputsOf(request, project.id)).map((input) => `${input.filename}:${input.kind}`).sort())
    .toEqual(["from-above.jpg:snapshot", "street-side.jpg:reference"]);

  await page.getByRole("navigation", { name: "Phases" }).getByRole("link", { name: "Look", exact: true }).click();
  await expect(canvas(page).getByRole("heading", { name: "Look", exact: true })).toBeVisible();
  await expect(canvas(page).getByRole("img", { name: /street-side/i }).or(canvas(page).getByText(/street-side/i)).first(), "the photo is in Look").toBeVisible();
});

test("previews: a project with Blender model previews still shows them under the model file card", async ({ page, request }) => {
  const project = await seedProject(request, { title: "With previews" });
  await upload(request, project.id, { name: SKP_NAME, mimeType: "application/octet-stream", buffer: readFileSync(SKP_PATH) });
  // A preview as the Blender worker leaves one: a PNG under previews/ and an artifact of kind "preview".
  const relPath = "previews/preview-living-room.png";
  const folder = join(process.env.RENDERISM_E2E_DIR ?? "", "data", "projects", project.id);
  await solid(640, 360, "#9aa4ad").png().toFile(join(folder, relPath));
  const database = new DatabaseSync(join(process.env.RENDERISM_E2E_DIR ?? "", "data", "renderism.sqlite"));
  try {
    database
      .prepare("INSERT INTO artifacts (id, project_id, kind, rel_path, label, meta, job_id, created_at) VALUES (?, ?, 'preview', ?, ?, '{}', NULL, ?)")
      .run(`preview-${project.id.slice(0, 8)}`, project.id, relPath, "Living room from the door", Date.now());
  } finally {
    database.close();
  }

  await openModel(page, project.url);
  const card = modelCard(page, SKP_NAME);
  await expect(card).toBeVisible();
  const preview = canvas(page).getByRole("img", { name: "Living room from the door" });
  await expect(preview, "the preview is shown on the Model canvas").toBeVisible();
  await imageLoaded(preview);
  const cardBox = (await card.boundingBox())!;
  const previewBox = (await preview.boundingBox())!;
  expect(previewBox.y, "the preview sits under the model file card").toBeGreaterThanOrEqual(cardBox.y + cardBox.height - 0.5);
});
