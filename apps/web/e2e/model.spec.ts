// Issue #57: the Model phase. Views as a contact sheet, the model file as one card, a new project's
// two ways in, files that report on their own tiles, and each view's size stored when it is added.
//
// One browser test per flow (issue #82): they find things by role and name, act, and check what
// happened (what the server stored, what the page shows of it, which uploads were sent). How Model
// looks (the start screen, colours, sizes, the drag indication, the layout at a width) is reviewed
// in the running app (.claude/rules/testing.md, "Tests cover what the app does, not how it looks").
//
// What these tests find in the page:
// - the canvas is the page's main region; its page title "Model" stays a heading;
// - an empty project shows two ways in, each a button that opens the file chooser: one named with
//   "Images of your design" or "Add views", one with "A SketchUp file" or "Add a model file";
// - the contact sheet is a list named "Views"; every view, and every file being added, is one of its
//   list items, whose text holds the file name, or once it is a view the view's name in the shot
//   list (issue #39: "street-side.jpg" is "Street side"; `shown()` matches either). While a file
//   uploads its item holds a progressbar; once it is a view, the item holds its image, its name and
//   its size in pixels ("1480 × 740");
// - a refused file keeps its item, with its reason in words and a button that dismisses it;
// - a tile's remove button and the model file card's remove button are named with "Remove" and the
//   file name (a view's tile: or its name in the shot list); a tile's image opens large with a button
//   named with "Open";
// - the last tile, "Drop images here, or choose files", is a button with that name;
// - dropping files anywhere on the canvas adds them (the drop is dispatched on whatever element is
//   under a point in the canvas's empty lower right corner).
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

type FileSpec = { name: string; mimeType: string; buffer: Buffer };
type StateInput = { id: string; kind: string; filename: string; relPath: string; width?: number | null; height?: number | null };

const STREET = readFileSync(sampleViewPath("street-side.jpg"));
const ABOVE = readFileSync(sampleViewPath("from-above.jpg"));
const jpeg = (name: string, buffer: Buffer): FileSpec => ({ name, mimeType: "image/jpeg", buffer });
const SIZE_1480 = /1480\s*[×x]\s*740/;
const FILE_SIZE = /\d+(\.\d+)?\s?(kB|KB|MB|GB)\b/;
const DROP_TILE = /drop images here|choose files/i;

const solid = (width: number, height: number, background = "#8a7f72") => sharp({ create: { width, height, channels: 3, background } });

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const canvas = (page: Page) => page.getByRole("main");
const sheet = (page: Page) => canvas(page).getByRole("list", { name: /^Views\b/i });
/**
 * A file's name as the page may show it: the file name, or, once the file is a view, its name in the
 * shot list (issue #39), made from the file name without its extension, with hyphens and underscores
 * as spaces: "street-side.jpg" is shown as "street-side.jpg" or "Street side".
 */
const shown = (file: string) => new RegExp(file.replace(/\.[^.]+$/, "").split(/[-_ ]+/).map(escape).join("[-_ ]+"), "i");
const tile = (page: Page, name: string) => sheet(page).getByRole("listitem").filter({ hasText: shown(name) });
const removeButton = (scope: Locator | Page, name: string) => scope.getByRole("button", { name: new RegExp(`(?=.*remove)(?=.*${shown(name).source})`, "i") });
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
const dismissButton = (item: Locator) => item.getByRole("button", { name: /dismiss|close|remove|clear/i });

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
const skp = (): FileSpec => ({ name: SKP_NAME, mimeType: "application/octet-stream", buffer: readFileSync(SKP_PATH) });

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

async function tabTo(page: Page, target: Locator, maxPresses = 150) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let presses = 0; presses < maxPresses; presses++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return;
  }
  throw new Error(`Tab did not reach the control within ${maxPresses} presses`);
}

/** Where the keyboard focus is: lost to the page, or on an element, and whether that element is on the canvas. */
const focusNow = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    const lost = !active || active === document.body || active === document.documentElement;
    return { lost, onCanvas: !lost && Boolean(document.querySelector("main")?.contains(active)) };
  });

// ---------------------------------------------------------------------------------------------
// A new project: its two ways in
// ---------------------------------------------------------------------------------------------

test('empty project: "Images of your design" opens the file chooser, and the chosen images become views', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Images way" });
  await openModel(page, project.url);
  const chooser = page.waitForEvent("filechooser");
  await imagesWay(page).click();
  await (await chooser).setFiles([sampleViewPath("street-side.jpg"), sampleViewPath("from-above.jpg")]);
  for (const name of ["street-side.jpg", "from-above.jpg"]) {
    await imageLoaded(tile(page, name).locator("img").first());
    await expect(tile(page, name)).toContainText(SIZE_1480);
  }
  await expect.poll(async () => (await inputsOf(request, project.id)).filter((input) => input.kind === "snapshot").length).toBe(2);
});

test('empty project: "A SketchUp file" opens the file chooser, and the chosen file becomes the model file card', async ({ page, request }) => {
  const project = await seedProject(request, { title: "SketchUp way" });
  await openModel(page, project.url);
  const chooser = page.waitForEvent("filechooser");
  await sketchUpWay(page).click();
  await (await chooser).setFiles(SKP_PATH);
  await expect(modelCard(page, SKP_NAME)).toBeVisible();
  await expect.poll(async () => (await inputsOf(request, project.id)).map((input) => `${input.filename}:${input.kind}`)).toEqual([`${SKP_NAME}:model_3d`]);
});

// ---------------------------------------------------------------------------------------------
// Adding views by dropping them, and from the rail
// ---------------------------------------------------------------------------------------------

test("drop: dropping three images anywhere on the Model canvas adds three views; each shows its own progress and then its image, name and size; the views panel shows the same three in the same order", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Three dropped" });
  await openModel(page, project.url);
  const uploads = await watchUploads(page, project.id, true);
  const names = ["street-side.jpg", "from-above.jpg", "garden-side.jpg"];
  await dropFiles(page, [jpeg(names[0]!, STREET), jpeg(names[1]!, ABOVE), jpeg(names[2]!, STREET)]);

  // While the uploads are held, a tile is there for every file, each with its own progress.
  for (const name of names) {
    await expect(tile(page, name).getByRole("progressbar"), `${name} shows how far its upload is`).toBeVisible();
  }

  uploads.release();
  for (const name of names) {
    await expect(tile(page, name).getByRole("progressbar"), `${name} has finished uploading`).toHaveCount(0);
    await imageLoaded(tile(page, name).locator("img").first());
    await expect(tile(page, name)).toContainText(SIZE_1480);
  }
  expect((await inputsOf(request, project.id)).filter((input) => input.kind === "snapshot")).toHaveLength(3);

  // A view's file name, or its name in the shot list (issue #39), as `shown()` matches either.
  const order = (texts: string[]) => texts.map((text) => names.find((name) => shown(name).test(text))).filter((name): name is string => name !== undefined);
  const onCanvas = order(await sheet(page).getByRole("listitem").allTextContents());
  const inPanel = order(await viewsPanel(page).getByRole("link").allTextContents());
  expect(onCanvas.slice().sort(), "the canvas shows the three views").toEqual(names.slice().sort());
  expect(inPanel, "the views panel shows the same three views in the same order as the canvas").toEqual(onCanvas);
});

test("drop: dropping two good files and one bad one adds two views and leaves one tile with its reason; the bad file is never sent; dismissing it removes the tile; a reload shows the two views only", async ({ page, request }) => {
  const project = await seedProject(request, { title: "One bad file" });
  await openModel(page, project.url);
  const uploads = await watchUploads(page, project.id, false);
  const heic = { name: "terrace.heic", mimeType: "image/heic", buffer: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(2048, 7)]) };
  await dropFiles(page, [jpeg("street-side.jpg", STREET), heic, jpeg("from-above.jpg", ABOVE)]);

  for (const name of ["street-side.jpg", "from-above.jpg"]) await imageLoaded(tile(page, name).locator("img").first());
  const bad = tile(page, "terrace.heic");
  await expect(bad, "the bad file keeps its tile, with what is wrong and what to do").toContainText(/JPEG|PNG/);
  expect(uploads.bodies.some((body) => body.includes("terrace.heic")), "the refused file is never uploaded").toBe(false);
  expect((await inputsOf(request, project.id)).map((input) => input.filename).sort()).toEqual(["from-above.jpg", "street-side.jpg"]);

  await dismissButton(bad).click();
  await expect(bad, "dismissing removes the tile").toHaveCount(0);
  await expect(tile(page, "street-side.jpg")).toBeVisible();
  await expect(tile(page, "from-above.jpg")).toBeVisible();

  await page.reload();
  await expect(tile(page, "street-side.jpg")).toBeVisible();
  await expect(tile(page, "from-above.jpg")).toBeVisible();
  await expect(tile(page, "terrace.heic")).toHaveCount(0);
});

test.describe("files the server refuses or fails on", () => {
  // The browser reports the failed upload requests in the console; that is the failure under test.
  test.use({ allowedConsoleErrors: [/Failed to load resource: .*\/api\/projects\/[^/]+\/inputs/] });

  test("upload: a file the server fails on, one whose connection breaks and one the server refuses with a reason each keep their tile with what happened and can be dismissed; the other files carry on", async ({ page, request }) => {
    const project = await seedProject(request, { title: "Uploads that fail" });
    await openModel(page, project.url);
    const SERVER_FAILS = "terrace-view.jpg";
    const CONNECTION_BREAKS = "courtyard-view.jpg";
    const REFUSED = "too-large-for-the-server.jpg";
    const REASON = "This file is larger than the app can take. Export a smaller image and add it again.";
    await page.route((url) => url.pathname === `/api/projects/${project.id}/inputs`, async (route) => {
      const body = route.request().postDataBuffer()?.toString("latin1") ?? "";
      if (route.request().method() === "POST" && body.includes(SERVER_FAILS)) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "SqliteError: disk I/O error at inputs.ts:42" }) });
      } else if (route.request().method() === "POST" && body.includes(CONNECTION_BREAKS)) {
        await route.abort("connectionreset");
      } else if (route.request().method() === "POST" && body.includes(REFUSED)) {
        await route.fulfill({ status: 413, contentType: "application/json", body: JSON.stringify({ error: REASON }) });
      } else {
        await route.continue();
      }
    });
    await dropFiles(page, [jpeg("street-side.jpg", STREET), jpeg(SERVER_FAILS, ABOVE), jpeg(CONNECTION_BREAKS, ABOVE), jpeg(REFUSED, STREET), jpeg("from-above.jpg", ABOVE)]);

    for (const name of ["street-side.jpg", "from-above.jpg"]) await imageLoaded(tile(page, name).locator("img").first());
    await expect(tile(page, REFUSED), "the server's reason in words is passed on").toContainText(REASON);
    for (const name of [SERVER_FAILS, CONNECTION_BREAKS]) {
      const failed = tile(page, name);
      await expect(failed, `${name} keeps its tile`).toBeVisible();
      await expect(failed.getByRole("progressbar"), `${name} no longer shows progress`).toHaveCount(0);
      const says = (await failed.innerText()).replace(name, "").trim();
      expect(says, `${name}: the tile says what went wrong`).toMatch(/[a-z]{3,}/i);
      expect(says, `"${says}" passes on the server's own fault text`).not.toMatch(/sqlite|i\/o|inputs\.ts|internal server error|failed to fetch|networkerror/i);
    }
    expect((await inputsOf(request, project.id)).map((input) => input.filename).sort(), "the other files were added").toEqual(["from-above.jpg", "street-side.jpg"]);

    for (const name of [SERVER_FAILS, CONNECTION_BREAKS, REFUSED]) {
      await dismissButton(tile(page, name)).click();
      await expect(tile(page, name), `dismissing removes ${name}`).toHaveCount(0);
    }
    await expect(tile(page, "street-side.jpg")).toBeVisible();
    await expect(tile(page, "from-above.jpg")).toBeVisible();
  });
});

test('rail: "Add views" and "Add a model file" each open the file chooser and add what was chosen', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Rail", views: ["street-side.jpg"] });
  await openModel(page, project.url);
  let chooser = page.waitForEvent("filechooser");
  await rail(page).getByRole("button", { name: /^Add views/ }).click();
  await (await chooser).setFiles({ name: "from-above.jpg", mimeType: "image/jpeg", buffer: ABOVE });
  await imageLoaded(tile(page, "from-above.jpg").locator("img").first());

  chooser = page.waitForEvent("filechooser");
  await rail(page).getByRole("button", { name: /^Add a model file/ }).click();
  await (await chooser).setFiles(SKP_PATH);
  await expect(modelCard(page, SKP_NAME)).toBeVisible();
  await expect.poll(async () => (await inputsOf(request, project.id)).map((input) => `${input.filename}:${input.kind}`).sort())
    .toEqual(["from-above.jpg:snapshot", `${SKP_NAME}:model_3d`, "street-side.jpg:snapshot"]);
});

// ---------------------------------------------------------------------------------------------
// Removing a view; the model file card; a view turned into a reference photo; previews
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

test("model file: a SketchUp file dropped on the canvas becomes the model file card, not a view, and is removed without a reload", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Model file", views: ["street-side.jpg"] });
  await openModel(page, project.url);
  await dropFiles(page, [skp()]);

  const card = modelCard(page, SKP_NAME);
  await expect(card, "one card with the file's name, its size and a way to remove it").toBeVisible();
  await expect(sheet(page).getByText(SKP_NAME), "the file is not a tile of the contact sheet").toHaveCount(0);
  await expect(viewItem(page, SKP_NAME), "the file is not listed as a view").toHaveCount(0);
  await expect.poll(async () => (await inputsOf(request, project.id)).find((input) => input.filename === SKP_NAME)?.kind, { message: "stored as a model file" }).toBe("model_3d");

  await removeButton(card, SKP_NAME).click();
  await expect(canvas(page).getByText(SKP_NAME, { exact: true }), "removed without a reload").toHaveCount(0);
  await expect(tile(page, "street-side.jpg")).toBeVisible();
  await expect.poll(async () => (await inputsOf(request, project.id)).map((input) => input.filename)).toEqual(["street-side.jpg"]);
});

test("reference: a tile's control turns its view into a reference photo; it leaves the canvas and the views panel, and appears in Look", async ({ page, request }) => {
  const project = await seedProject(request, { title: "To reference", views: ["street-side.jpg", "from-above.jpg"] });
  await openModel(page, project.url);
  await tile(page, "street-side.jpg").getByRole("button", { name: /reference/i }).click();

  await expect(tile(page, "street-side.jpg"), "gone from the contact sheet").toHaveCount(0);
  await expect(viewItem(page, "Street side"), "gone from the views panel").toHaveCount(0);
  await expect(tile(page, "from-above.jpg")).toBeVisible();
  await expect
    .poll(async () => (await inputsOf(request, project.id)).map((input) => `${input.filename}:${input.kind}`).sort())
    .toEqual(["from-above.jpg:snapshot", "street-side.jpg:reference"]);

  await page.getByRole("navigation", { name: "Phases" }).getByRole("link", { name: "Look", exact: true }).click();
  await expect(canvas(page).getByRole("heading", { name: "Look", exact: true })).toBeVisible();
  await expect(canvas(page).getByRole("img", { name: /street-side/i }).or(canvas(page).getByText(/street-side/i)).first(), "the photo is in Look").toBeVisible();
});

test("previews: a project with Blender model previews still shows them with the model file card", async ({ page, request }) => {
  const project = await seedProject(request, { title: "With previews" });
  await upload(request, project.id, skp());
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
  await expect(modelCard(page, SKP_NAME)).toBeVisible();
  const preview = canvas(page).getByRole("img", { name: "Living room from the door" });
  await expect(preview, "the preview is shown on the Model canvas").toBeVisible();
  await imageLoaded(preview);
});

// ---------------------------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------------------------

test("keyboard: adding files, opening a view, removing the model file and removing views all work from the keyboard; the focus stays on the canvas, also when the last view goes; on the empty canvas the images way works with Enter", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Keyboard", views: ["street-side.jpg", "from-above.jpg"] });
  await upload(request, project.id, skp());
  await openModel(page, project.url);

  // Adding files: the drop tile is reached with Tab and opens the file chooser with Enter.
  await tabTo(page, canvas(page).getByRole("button", { name: DROP_TILE }));
  let chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (await chooser).setFiles({ name: "garden-side.jpg", mimeType: "image/jpeg", buffer: STREET });
  await imageLoaded(tile(page, "garden-side.jpg").locator("img").first());

  // Opening a view large, and closing it with Escape.
  await tabTo(page, tile(page, "from-above.jpg").getByRole("button", { name: /\bopen\b/i }).first());
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("img").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Removing the model file.
  await tabTo(page, removeButton(canvas(page), SKP_NAME));
  await page.keyboard.press("Enter");
  await expect(canvas(page).getByText(SKP_NAME, { exact: true })).toHaveCount(0);

  // Removing every view: the focus is not lost to the page, also when the last view goes.
  for (const name of ["street-side.jpg", "from-above.jpg", "garden-side.jpg"]) {
    await tabTo(page, removeButton(tile(page, name), name));
    await page.keyboard.press("Enter");
    await expect(tile(page, name)).toHaveCount(0);
    await expect
      .poll(() => focusNow(page), { message: `after removing ${name}, the focus is on the canvas, not lost to the page` })
      .toEqual({ lost: false, onCanvas: true });
  }
  await expect.poll(async () => (await inputsOf(request, project.id)).length, { message: "everything was removed" }).toBe(0);

  // The canvas is empty again: its way in with images is reached with Tab and works with Enter.
  await tabTo(page, imagesWay(page));
  chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (await chooser).setFiles(sampleViewPath("street-side.jpg"));
  await imageLoaded(tile(page, "street-side.jpg").locator("img").first());
});

test("keyboard: after the last view is removed while a model file remains, the focus stays on the canvas", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Last view, model file stays", views: ["street-side.jpg"] });
  await upload(request, project.id, skp());
  await openModel(page, project.url);

  await tabTo(page, removeButton(tile(page, "street-side.jpg"), "street-side.jpg"));
  await page.keyboard.press("Enter");
  await expect(tile(page, "street-side.jpg")).toHaveCount(0);
  await expect(modelCard(page, SKP_NAME), "the model file is still there").toBeVisible();
  await expect
    .poll(() => focusNow(page), { message: "the focus is on the canvas, not lost to the page" })
    .toEqual({ lost: false, onCanvas: true });
  expect((await inputsOf(request, project.id)).map((input) => input.filename), "only the view was removed").toEqual([SKP_NAME]);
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
  const model = await upload(request, project.id, skp());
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
