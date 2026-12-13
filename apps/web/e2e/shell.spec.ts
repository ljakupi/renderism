// Issue #56: the app shell. Top bar with the phases and the running indicator, the tool rail, the
// views panel with its thumbnails, the canvas and the assistant column. The phases, the tools and
// their keys come from apps/web/lib/phases.ts, so these tests follow whatever that module decides.
//
// What these tests rely on in the page (the contract of the shell):
// - the top bar is the page's banner; the phases are links in a navigation named "Phases", the
//   current one with aria-current="page", and the phase is kept in the address as ?phase=<key>;
// - the canvas is the page's main region, with a heading named for the phase;
// - the tool rail is the page's one toolbar; each tool is a button whose accessible name starts with
//   the tool's name, with a tooltip (title or role=tooltip) that shows its key; a tool that can be
//   selected says so with aria-pressed;
// - the views panel is a region (or complementary) whose name starts with "Views", with a heading
//   "Views <count>"; each view is a link or button named with the view's name; the selected view is
//   marked with aria-current (or aria-selected / aria-pressed) and kept in the address as ?view=<id>;
//   the panel collapses with a button named with "views" that carries aria-expanded;
// - the assistant column holds the chat's "Message to the agent" box;
// - thumbnails are served from /api/projects/<id>/thumbs/<size>/<path in the project>.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, sampleViewPath, seedProject, test, waitForRenders } from "./support/harness.ts";

/** The shell's decisions, loaded in each test so that a missing module fails the tests, not the file. */
const shell = () => import("../lib/phases.ts");

type StateInput = { id: string; filename: string; relPath: string };
type StateJob = { id: string; status: string; error: string | null } & Record<string, unknown>;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const projectFolder = (projectId: string) => join(process.env.RENDERISM_E2E_DIR ?? "", "data", "projects", projectId);
function filesUnder(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(folder, entry.name)) : [join(folder, entry.name)]));
}

async function inputsOf(request: Page["request"], projectId: string): Promise<StateInput[]> {
  const state = (await (await request.get(`/api/projects/${projectId}/state`)).json()) as { inputs: StateInput[] };
  return state.inputs;
}

/** Counts the EventSources the page creates, so a test can see how many streams are open. */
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
const streams = (page: Page) =>
  page.evaluate(() => {
    const sources = (window as unknown as { __eventSources?: EventSource[] }).__eventSources ?? [];
    return { created: sources.length, open: sources.filter((source) => source.readyState === EventSource.OPEN).length };
  });
/** The page has hydrated and its one event stream is connected. */
async function ready(page: Page) {
  await expect.poll(async () => (await streams(page)).open, { message: "the project's event stream is open", timeout: 60_000 }).toBe(1);
}

const banner = (page: Page) => page.getByRole("banner");
const phaseNav = (page: Page) => page.getByRole("navigation", { name: "Phases" });
const phaseLink = (page: Page, label: string) => phaseNav(page).getByRole("link", { name: label, exact: true });
const canvas = (page: Page) => page.getByRole("main");
const rail = (page: Page) => page.getByRole("toolbar");
const toolButton = (page: Page, name: string) => rail(page).getByRole("button", { name: new RegExp(`^${escape(name)}`) });
const viewsPanel = (page: Page) => page.getByRole("region", { name: /^Views/ }).or(page.getByRole("complementary", { name: /^Views/ }));
/**
 * A view's own entry in the panel: a link or button named with the view's name, but not one of the
 * shot list's controls beside it (issue #39: "Rename …", "Move … down", "Leave out …", "Include …").
 */
const notAControl = (name: RegExp) => new RegExp(`^(?!.*\\b(?:rename|move|leave|exclude|include)\\b)(?=.*(?:${name.source}))`, name.flags.includes("i") ? name.flags : `${name.flags}i`);
const viewItem = (page: Page, name: RegExp) => viewsPanel(page).getByRole("link", { name: notAControl(name) }).or(viewsPanel(page).getByRole("button", { name: notAControl(name) }));
const messageBox = (page: Page) => page.getByRole("textbox", { name: "Message to the agent" });
const STREET = /street.side/i;
const ABOVE = /from.above/i;

async function isMarked(item: Locator): Promise<boolean> {
  return item.evaluate((element) => {
    const current = element.getAttribute("aria-current");
    return (current !== null && current !== "false") || element.getAttribute("aria-selected") === "true" || element.getAttribute("aria-pressed") === "true";
  });
}
/** Press a single key with nothing focused, as a user does when they are not typing in a field. */
async function pressOutsideFields(page: Page, key: string) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(key);
}
async function openAssistant(page: Page) {
  const { ASSISTANT_TOOL } = await shell();
  if (!(await messageBox(page).isVisible())) await toolButton(page, ASSISTANT_TOOL.name).click();
  await expect(messageBox(page)).toBeVisible();
}
async function imagesSettled(page: Page) {
  await expect
    .poll(() => page.evaluate(() => [...document.images].every((img) => img.complete)), { message: "every image on the page has loaded" })
    .toBe(true);
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
}

// ---------------------------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------------------------

test("top bar: the mark, the project's name, the four phases with the current one marked, the spend and the settings button", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Top bar", views: ["street-side.jpg"] });
  await page.goto(project.url);
  const top = banner(page);
  await expect(top.getByRole("link", { name: "All projects" })).toHaveAttribute("href", "/");
  await expect(top.getByRole("heading", { level: 1, name: "Top bar" })).toBeVisible();
  await expect(phaseNav(page).getByRole("link")).toHaveText(["Model", "Look", "Render", "Deliver"]);
  // Views but no brief and no renders: the project opens in Look.
  await expect(phaseLink(page, "Look")).toHaveAttribute("aria-current", "page");
  for (const other of ["Model", "Render", "Deliver"]) await expect(phaseLink(page, other)).not.toHaveAttribute("aria-current", "page");
  await expect(top).toContainText(/\$\d+\.\d{2} of \$\d+\.\d{2}/);
  await expect(top.getByRole("button", { name: "Project settings" })).toBeVisible();
});

test("top bar: Video and Tour appear nowhere", async ({ page, request }) => {
  const { PHASES } = await shell();
  const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  for (const phase of PHASES) {
    await page.goto(`${project.url}?phase=${phase.key}`);
    await expect(canvas(page).getByRole("heading", { name: phase.label, exact: true })).toBeVisible();
    await expect(page.getByText(/^(Videos?|Tour)$/), `${phase.label}: a "Video" or "Tour" label`).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^(videos?|tour)$/i }), `${phase.label}: a Video or Tour link`).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^(videos?|tour)$/i }), `${phase.label}: a Video or Tour button`).toHaveCount(0);
  }
});

test('page: "Render brief" and "Activity" appear nowhere as section headings, in any phase', async ({ page, request }) => {
  const { PHASES } = await shell();
  // With renders, the project has a brief and finished render jobs: what those sections used to show.
  const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  for (const phase of PHASES) {
    await page.goto(`${project.url}?phase=${phase.key}`);
    await expect(canvas(page).getByRole("heading", { name: phase.label, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: /render brief/i }), `${phase.label}: a "Render brief" heading`).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /^activity$/i }), `${phase.label}: an "Activity" heading`).toHaveCount(0);
  }
});

// ---------------------------------------------------------------------------------------------
// Phases
// ---------------------------------------------------------------------------------------------

test("phases: choosing a phase changes the address and the canvas; reloading keeps the phase; the back button returns to the previous phase", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"] });
  await trackEventStreams(page);
  await page.goto(project.url);
  await ready(page);
  await expect(canvas(page).getByRole("heading", { name: "Look", exact: true })).toBeVisible();

  await phaseLink(page, "Render").click();
  await expect(page).toHaveURL(/[?&]phase=render(&|$)/);
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
  await expect(canvas(page).getByRole("heading", { name: "Look", exact: true })).toHaveCount(0);
  await expect(phaseLink(page, "Render")).toHaveAttribute("aria-current", "page");

  await page.reload();
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
  await expect(phaseLink(page, "Render")).toHaveAttribute("aria-current", "page");

  await ready(page);
  await phaseLink(page, "Deliver").click();
  await expect(page).toHaveURL(/[?&]phase=deliver(&|$)/);
  await expect(canvas(page).getByRole("heading", { name: "Deliver", exact: true })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/[?&]phase=render(&|$)/);
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
  await expect(phaseLink(page, "Render")).toHaveAttribute("aria-current", "page");
});

test("phases: an empty phase says what it will hold and what to do next, with no control that does nothing", async ({ page, request }) => {
  const { PHASES } = await shell();
  const project = await seedProject(request, { title: "Nothing added yet" });
  for (const phase of PHASES) {
    await page.goto(`${project.url}?phase=${phase.key}`);
    const main = canvas(page);
    await expect(main.getByRole("heading", { name: phase.label, exact: true })).toBeVisible();
    await expect(main.locator("button:disabled, [aria-disabled='true']"), `${phase.label}: controls that cannot be used`).toHaveCount(0);
    const text = await main.evaluate((element) => {
      const copy = element.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((heading) => heading.remove());
      return copy.innerText;
    });
    expect((text.match(/[.!?](\s|$)/g) ?? []).length, `${phase.label} should say in sentences what it will hold and what to do next:\n${text}`).toBeGreaterThanOrEqual(2);
    expect(text, `${phase.label} assumes outside or inside views`).not.toMatch(/outside|inside|exterior|interior/i);
  }
});

// ---------------------------------------------------------------------------------------------
// Views panel and thumbnails
// ---------------------------------------------------------------------------------------------

test("views panel: lists every view in every phase, in the same order and place, each with a thumbnail no larger than twice its box", async ({ page, request }) => {
  const { PHASES } = await shell();
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"] });
  await page.goto(project.url);
  let first: { street: number; above: number } | undefined;
  for (const phase of PHASES) {
    await phaseLink(page, phase.label).click();
    await expect(canvas(page).getByRole("heading", { name: phase.label, exact: true })).toBeVisible();
    await expect(viewsPanel(page).getByRole("heading", { name: /^Views\D*2\b/ })).toBeVisible();
    const street = viewItem(page, STREET);
    const above = viewItem(page, ABOVE);
    await expect(street).toBeVisible();
    await expect(above).toBeVisible();
    for (const item of [street, above]) {
      const image = item.locator("img");
      await expect(image).toHaveCount(1);
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: `${phase.label}: the thumbnail loads` }).toBe(true);
      const size = await image.evaluate((img: HTMLImageElement) => ({ natural: [img.naturalWidth, img.naturalHeight], box: [img.clientWidth, img.clientHeight] }));
      expect(size.natural[0]!, `${phase.label}: thumbnail ${size.natural.join(" x ")} for a ${size.box.join(" x ")} box`).toBeLessThanOrEqual(2 * size.box[0]!);
      expect(size.natural[1]!, `${phase.label}: thumbnail ${size.natural.join(" x ")} for a ${size.box.join(" x ")} box`).toBeLessThanOrEqual(2 * size.box[1]!);
      await expect(image).toHaveAttribute("src", /\/thumbs\//);
    }
    const place = { street: (await street.boundingBox())!.y, above: (await above.boundingBox())!.y };
    expect(place.street, `${phase.label}: the views keep their order`).toBeLessThan(place.above);
    first ??= place;
    expect(place, `${phase.label}: the views stay in the same place`).toEqual(first);
  }
});

test('views panel: each view has one line of state, "Not rendered" before its render and "Version 1 of 1" after', async ({ page, request }) => {
  const unrendered = await seedProject(request, { views: ["street-side.jpg"] });
  await page.goto(unrendered.url);
  await expect(viewItem(page, STREET)).toContainText("Not rendered");

  const rendered = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  await page.goto(rendered.url);
  await expect(viewItem(page, STREET)).toContainText("Version 1 of 1");
  await expect(viewItem(page, STREET)).not.toContainText("Not rendered");
});

test('views panel: a view whose render is running says "Rendering"', async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"] });
  const street = (await inputsOf(request, project.id)).find((input) => input.filename === "street-side.jpg")!;
  // The stubbed image model answers at once, so the page is given, when it loads the project's
  // state, one render of the street-side view still running.
  await page.route(`**/api/projects/${project.id}/state`, async (route) => {
    const response = await route.fetch();
    const state = (await response.json()) as { jobs: StateJob[] };
    const at = Date.now();
    state.jobs = [{
      id: "job-running", projectId: project.id, type: "render.view", status: "running", progress: 0.3, message: "",
      payload: { source: street.relPath, label: "street-side" }, result: null, error: null, createdAt: at, startedAt: at, finishedAt: null,
    }, ...state.jobs];
    await route.fulfill({ response, json: state });
  });
  await trackEventStreams(page);
  await page.goto(project.url);
  await ready(page);
  await expect(viewItem(page, STREET)).toContainText("Rendering");
  await expect(viewItem(page, STREET)).not.toContainText("Not rendered");
  await expect(viewItem(page, ABOVE)).toContainText("Not rendered");
});

test("views panel: choosing a view marks it and puts it in the address; it stays marked after changing phase and after a reload", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"] });
  const street = (await inputsOf(request, project.id)).find((input) => input.filename === "street-side.jpg")!;
  await trackEventStreams(page);
  await page.goto(project.url);
  await ready(page);

  await expect(viewItem(page, STREET)).toBeVisible();
  await viewItem(page, STREET).click();
  await expect(page).toHaveURL(new RegExp(`[?&]view=${street.id}(&|$)`));
  await expect.poll(() => isMarked(viewItem(page, STREET))).toBe(true);
  expect(await isMarked(viewItem(page, ABOVE)), "the other view is not marked").toBe(false);

  await phaseLink(page, "Deliver").click();
  await expect(page).toHaveURL(/[?&]phase=deliver(&|$)/);
  await expect(page).toHaveURL(new RegExp(`[?&]view=${street.id}(&|$)`));
  await expect.poll(() => isMarked(viewItem(page, STREET))).toBe(true);

  await page.reload();
  await expect(viewItem(page, STREET)).toBeVisible();
  await expect.poll(() => isMarked(viewItem(page, STREET))).toBe(true);
  expect(await isMarked(viewItem(page, ABOVE)), "the other view is not marked after the reload").toBe(false);
});

test('views panel: the "Add views" row at its foot opens the Model phase', async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  await trackEventStreams(page);
  await page.goto(`${project.url}?phase=render`);
  await ready(page);
  const addViews = viewsPanel(page).getByRole("link", { name: "Add views" }).or(viewsPanel(page).getByRole("button", { name: "Add views" }));
  await expect(addViews).toBeVisible();
  await addViews.click();
  await expect(page).toHaveURL(/[?&]phase=model(&|$)/);
  await expect(canvas(page).getByRole("heading", { name: "Model", exact: true })).toBeVisible();
});

test("views panel: it can be collapsed, and stays collapsed after a reload", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"] });
  await trackEventStreams(page);
  await page.goto(project.url);
  await ready(page);
  await expect(viewItem(page, STREET)).toBeVisible();

  await page.getByRole("button", { name: /views/i, expanded: true }).click();
  await expect(viewItem(page, STREET)).toBeHidden();

  await page.reload();
  await ready(page);
  await expect(page.getByRole("button", { name: /views/i, expanded: false })).toBeVisible();
  await expect(viewItem(page, STREET)).toBeHidden();

  await page.getByRole("button", { name: /views/i, expanded: false }).click();
  await expect(viewItem(page, STREET)).toBeVisible();
});

test.describe("a view that is not a readable image", () => {
  // Its thumbnail is refused with a 404 by design; that request is the only console error allowed.
  test.use({ allowedConsoleErrors: [/Failed to load resource.*404.*\/thumbs\//] });

  test("views panel: a view that is not a readable image shows the placeholder, not a broken image", async ({ page, request }) => {
    const project = await seedProject(request, { views: ["street-side.jpg"] });
    const upload = await request.post(`/api/projects/${project.id}/inputs`, {
      multipart: { file: { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("this is not an image") }, kind: "snapshot" },
    });
    expect(upload.status(), await upload.text()).toBe(201);
    await page.goto(project.url);

    const broken = viewItem(page, /broken/i);
    await expect(broken).toBeVisible();
    await expect
      .poll(() => broken.evaluate((element) => [...element.querySelectorAll("img")].filter((img) => !(img.complete && img.naturalWidth > 0)).length), {
        message: "no broken image in the view's row",
      })
      .toBe(0);
    await expect(broken.locator("svg").first(), "the placeholder shows the views icon").toBeVisible();
    // The readable view beside it still has its thumbnail.
    await expect.poll(() => viewItem(page, STREET).locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  });
});

test("thumbnails: served from their own address as a small JPEG with long-lived caching, made once; other sizes, other folders and unreadable files are refused; removed with their view", async ({ request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"] });
  const [street] = await inputsOf(request, project.id);
  const thumbs = join(projectFolder(project.id), "thumbs");
  const url = (size: string, relPath: string) => `/api/projects/${project.id}/thumbs/${size}/${relPath}`;

  const first = await request.get(url("panel", street!.relPath));
  expect(first.status(), await first.text()).toBe(200);
  expect(first.headers()["content-type"]).toBe("image/jpeg");
  expect(first.headers()["cache-control"]).toMatch(/max-age=31536000/);
  expect(first.headers()["cache-control"]).toMatch(/immutable/);
  const body = await first.body();
  expect(body.subarray(0, 3).toString("hex"), "a JPEG file").toBe("ffd8ff");
  expect(body.length, "under 20 KB").toBeLessThan(20_000);

  const written = filesUnder(thumbs);
  expect(written, "one thumbnail kept under thumbs/").toHaveLength(1);
  const past = new Date("2026-01-01T00:00:00Z");
  utimesSync(written[0]!, past, past);
  const second = await request.get(url("panel", street!.relPath));
  expect(second.status()).toBe(200);
  expect(statSync(written[0]!).mtimeMs, "asking again does not write the file again").toBe(past.getTime());

  expect((await request.get(url("huge", street!.relPath))).status(), "a size that is not on the list").toBe(404);
  expect((await request.get(url("panel", "inputs/no-such-file.jpg"))).status(), "a file that does not exist").toBe(404);

  // An image in another folder of the project: the files route serves it, the thumbnail route does not.
  mkdirSync(join(projectFolder(project.id), "scene"), { recursive: true });
  copyFileSync(sampleViewPath("street-side.jpg"), join(projectFolder(project.id), "scene", "street-side.jpg"));
  expect((await request.get(`/api/projects/${project.id}/files/scene/street-side.jpg`)).status()).toBe(200);
  expect((await request.get(url("panel", "scene/street-side.jpg"))).status(), "an image outside inputs/ and renders/").toBe(404);

  const upload = await request.post(`/api/projects/${project.id}/inputs`, {
    multipart: { file: { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("this is not an image") }, kind: "snapshot" },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  const { inputs: [broken] } = (await upload.json()) as { inputs: StateInput[] };
  expect(broken, "the upload answers with the view it saved").toBeDefined();
  expect((await request.get(url("panel", broken!.relPath))).status(), "a file that is not a readable image").toBe(404);

  const removed = await request.delete(`/api/inputs/${street!.id}`);
  expect(removed.ok(), await removed.text()).toBe(true);
  expect(filesUnder(thumbs), "removing the view removes its thumbnail").toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// Running indicator
// ---------------------------------------------------------------------------------------------

test("running indicator: absent when nothing runs", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  await trackEventStreams(page);
  await page.goto(project.url);
  await ready(page);
  await expect(banner(page).getByText(/Rendering/)).toHaveCount(0);
  await expect(banner(page).getByRole("button", { name: /Rendering/ })).toHaveCount(0);
});

test("running indicator: while renders run it shows the count, and opens a list of what runs, waits and failed, each failure with its reason", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"] });
  const [street, above] = await inputsOf(request, project.id);
  const REASON = "The view could not be read. Export it as JPEG or PNG and add it again.";
  // The stubbed image model answers at once, so a running render is shown by giving the page, when
  // it loads the project's state, one render running, one waiting and one that failed just now.
  await page.route(`**/api/projects/${project.id}/state`, async (route) => {
    const response = await route.fetch();
    const state = (await response.json()) as { jobs: StateJob[] };
    const at = Date.now() + 1_000;
    const job = (id: string, status: string, source: StateInput, extra: Partial<StateJob> = {}): StateJob => ({
      id, projectId: project.id, type: "render.view", status, progress: status === "running" ? 0.3 : 0, message: "",
      payload: { source: source.relPath, label: source.filename.replace(/\.jpg$/, "") }, result: null, error: null,
      createdAt: at, startedAt: status === "queued" ? null : at, finishedAt: status === "failed" ? at : null, ...extra,
    });
    state.jobs = [
      job("job-waiting", "queued", above!), job("job-running", "running", street!), job("job-failed", "failed", above!, { error: REASON }), ...state.jobs,
    ];
    await route.fulfill({ response, json: state });
  });
  await trackEventStreams(page);
  await page.goto(project.url);
  await ready(page);

  const indicator = banner(page).getByRole("button", { name: /Rendering 1 of 2/ });
  await expect(indicator).toBeVisible();
  await indicator.click();
  await expect(page.getByText(REASON)).toBeVisible();
  await expect(page.getByText(/render\.view/), "no internal names").toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------
// Tool rail
// ---------------------------------------------------------------------------------------------

async function tooltipOf(page: Page, button: Locator): Promise<string> {
  const title = await button.getAttribute("title");
  if (title) return title;
  await button.hover();
  const tip = page.getByRole("tooltip");
  await expect(tip, "a tooltip appears").toBeVisible();
  return tip.innerText();
}
const mentionsKey = (text: string, key: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(key)}($|[^\\p{L}\\p{N}])`, "iu").test(text);

test("tool rail: each tool has an accessible name and a tooltip with its key, in every phase, with the assistant's button at the foot", async ({ page, request }) => {
  const { ASSISTANT_TOOL, PHASES, phaseTools } = await shell();
  const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  for (const phase of PHASES) {
    await page.goto(`${project.url}?phase=${phase.key}`);
    await expect(canvas(page).getByRole("heading", { name: phase.label, exact: true })).toBeVisible();
    const tools = [...phaseTools(phase.key), ASSISTANT_TOOL];
    await expect(rail(page).getByRole("button"), `${phase.label}: the rail holds the phase's tools and the assistant`).toHaveCount(tools.length);
    for (const tool of tools) {
      const button = toolButton(page, tool.name);
      await expect(button, `${phase.label}: ${tool.name}`).toBeVisible();
      const tooltip = await tooltipOf(page, button);
      expect(mentionsKey(tooltip, tool.shortcut), `${phase.label}: the tooltip of ${tool.name} ("${tooltip}") shows its key ${tool.shortcut}`).toBe(true);
    }
    await expect(rail(page).getByRole("button").last(), `${phase.label}: the assistant's button is at the foot of the rail`).toHaveAccessibleName(new RegExp(`^${escape(ASSISTANT_TOOL.name)}`));
  }
});

test("tool rail: the tools are reached and used with the keyboard, and the selected tool is announced as pressed", async ({ page, request }) => {
  const { PHASES, phaseTools } = await shell();
  const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  await trackEventStreams(page);
  for (const phase of PHASES) {
    await page.goto(`${project.url}?phase=${phase.key}`);
    await ready(page);

    // Reached: Tab from the top of the page arrives in the rail.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    let reached = false;
    for (let presses = 0; presses < 60 && !reached; presses++) {
      await page.keyboard.press("Tab");
      reached = await rail(page).evaluate((element) => element.contains(document.activeElement));
    }
    expect(reached, `${phase.label}: Tab reaches the tool rail`).toBe(true);

    // Used: a tool that can be selected is selected by its key and by Enter, and announced as pressed.
    const selectable: { name: string; shortcut: string; button: Locator }[] = [];
    for (const tool of phaseTools(phase.key)) {
      const button = toolButton(page, tool.name);
      if ((await button.getAttribute("aria-pressed")) !== null) selectable.push({ ...tool, button });
    }
    for (const tool of selectable) {
      await pressOutsideFields(page, tool.shortcut);
      await expect(tool.button, `${phase.label}: ${tool.name} after its key`).toHaveAttribute("aria-pressed", "true");
      for (const other of selectable.filter((t) => t !== tool)) await expect(other.button).toHaveAttribute("aria-pressed", "false");
    }
    for (const tool of [...selectable].reverse()) {
      await tool.button.focus();
      await page.keyboard.press("Enter");
      await expect(tool.button, `${phase.label}: ${tool.name} after Enter`).toHaveAttribute("aria-pressed", "true");
    }
  }
});

test("tool rail: keys do nothing while the user is typing in a field", async ({ page, request }) => {
  const { ASSISTANT_TOOL, phaseTools } = await shell();
  const project = await seedProject(request, { views: ["street-side.jpg"] });
  await trackEventStreams(page);
  await page.goto(project.url);
  await ready(page);
  await openAssistant(page);
  const keys = [ASSISTANT_TOOL.shortcut, ...phaseTools("look").map((tool) => tool.shortcut)].join("");
  const address = page.url();
  await messageBox(page).click();
  await page.keyboard.type(keys);
  await expect(messageBox(page)).toBeVisible();
  await expect(messageBox(page)).toHaveValue(keys);
  expect(page.url(), "typing changed nothing on the page").toBe(address);
});

// ---------------------------------------------------------------------------------------------
// Assistant column
// ---------------------------------------------------------------------------------------------

test("assistant: opens and closes from the rail and with its key, keeps the message being typed, and stays as it was after a reload", async ({ page, request }) => {
  const { ASSISTANT_TOOL } = await shell();
  const project = await seedProject(request, { views: ["street-side.jpg"] });
  await trackEventStreams(page);
  await page.goto(project.url);
  await ready(page);
  await openAssistant(page);
  const assistantButton = toolButton(page, ASSISTANT_TOOL.name);

  /** The assistant's button says whether the column is open, as a toggle (aria-pressed) or a disclosure (aria-expanded). */
  const announced = () => assistantButton.evaluate((button) => button.getAttribute("aria-pressed") ?? button.getAttribute("aria-expanded"));
  await expect.poll(announced, { message: "the assistant's button announces the column as open" }).toBe("true");

  await messageBox(page).fill("Make the brick a little darker");
  await assistantButton.click();
  await expect(messageBox(page)).toBeHidden();
  await expect.poll(announced, { message: "the assistant's button announces the column as closed" }).toBe("false");
  await pressOutsideFields(page, ASSISTANT_TOOL.shortcut);
  await expect(messageBox(page)).toBeVisible();
  await expect(messageBox(page)).toHaveValue("Make the brick a little darker");

  await pressOutsideFields(page, ASSISTANT_TOOL.shortcut);
  await expect(messageBox(page)).toBeHidden();
  await page.reload();
  await ready(page);
  await expect(toolButton(page, ASSISTANT_TOOL.name)).toBeVisible();
  await expect(messageBox(page), "closed before the reload, closed after it").toBeHidden();

  await toolButton(page, ASSISTANT_TOOL.name).click();
  await expect(messageBox(page)).toBeVisible();
  await page.reload();
  await ready(page);
  await expect(messageBox(page), "open before the reload, open after it").toBeVisible();
});

test("assistant: toggling it, collapsing the views panel and switching phases ten times keeps exactly one event stream and never fetches the project's state again", async ({ page, request }) => {
  const { ASSISTANT_TOOL, PHASES } = await shell();
  const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  await trackEventStreams(page);
  const fetched: string[] = [];
  page.on("request", (req) => {
    const { pathname } = new URL(req.url());
    if (pathname === `/api/projects/${project.id}/state` || pathname === project.url || pathname === `/api/projects/${project.id}/events`) fetched.push(`${req.method()} ${req.url()}`);
  });
  await page.goto(project.url);
  await ready(page);
  await openAssistant(page);
  await messageBox(page).fill("Keep this message");
  await imagesSettled(page);
  const before = fetched.length;

  for (let round = 0; round < 10; round++) {
    const phase = PHASES[(round + 1) % PHASES.length]!;
    await phaseLink(page, phase.label).click();
    await expect(canvas(page).getByRole("heading", { name: phase.label, exact: true })).toBeVisible();
    await pressOutsideFields(page, ASSISTANT_TOOL.shortcut);
    await page.getByRole("button", { name: /views/i, expanded: round % 2 === 0 }).click();
  }
  await openAssistant(page);

  expect(await streams(page), "one event stream, created once and still open").toEqual({ created: 1, open: 1 });
  expect(fetched.slice(before), "requests for the project's state, page or stream after it was open").toEqual([]);
  await expect(messageBox(page)).toHaveValue("Keep this message");
});

// ---------------------------------------------------------------------------------------------
// Layout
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
const layoutShift = (page: Page) => page.evaluate(() => (window as unknown as { __shifts: number[] }).__shifts.reduce((sum, value) => sum + value, 0));

for (const width of [1440, 1280]) {
  test(`layout: on the sample building at ${width} px, loading the screen and switching phase move nothing already on screen (layout shift under 0.02)`, async ({ page, request }) => {
    const { PHASES } = await shell();
    const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"], renders: true });
    await page.setViewportSize({ width, height: 900 });
    await trackLayoutShift(page);
    await trackEventStreams(page);
    await page.goto(project.url);
    await ready(page);
    await imagesSettled(page);
    const onLoad = await layoutShift(page);
    expect(onLoad, "layout shift while the screen loads").toBeLessThan(0.02);

    for (const phase of PHASES) {
      await phaseLink(page, phase.label).click();
      await expect(canvas(page).getByRole("heading", { name: phase.label, exact: true })).toBeVisible();
      await imagesSettled(page);
    }
    expect((await layoutShift(page)) - onLoad, "layout shift while switching phases").toBeLessThan(0.02);
  });
}

test("layout: at 1024 px nothing overlaps or is cut off, in any phase", async ({ page, request }) => {
  const { PHASES } = await shell();
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"], renders: true });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(project.url);
  for (const phase of PHASES) {
    await phaseLink(page, phase.label).click();
    await expect(canvas(page).getByRole("heading", { name: phase.label, exact: true })).toBeVisible();
    await imagesSettled(page);

    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${phase.label}: the page scrolls sideways`).toBeLessThanOrEqual(1024);
    const parts: Record<string, Locator> = {
      "the mark": banner(page).getByRole("link", { name: "All projects" }),
      "the project's name": banner(page).getByRole("heading", { level: 1 }),
      "the phases": phaseNav(page),
      "the settings button": banner(page).getByRole("button", { name: "Project settings" }),
      "the tool rail": rail(page),
      "the views panel": viewsPanel(page),
      "the page title": canvas(page).getByRole("heading", { name: phase.label, exact: true }),
    };
    if (await messageBox(page).isVisible()) parts["the message box"] = messageBox(page);
    const boxes: [string, { x: number; y: number; width: number; height: number }][] = [];
    for (const [name, locator] of Object.entries(parts)) {
      const box = await locator.boundingBox();
      expect(box, `${phase.label}: ${name} is on screen`).not.toBeNull();
      expect(box!.x, `${phase.label}: ${name} is cut off on the left`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${phase.label}: ${name} is cut off on the right`).toBeLessThanOrEqual(1024 + 0.5);
      boxes.push([name, box!]);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [nameA, a] = boxes[i]!;
        const [nameB, b] = boxes[j]!;
        const overlap = a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
        expect(overlap, `${phase.label}: ${nameA} and ${nameB} overlap`).toBe(false);
      }
    }
  }
});

test("layout: at 1024 px, views with long unbroken file names push nothing out of the canvas or the views panel, in any phase", async ({ page, request }) => {
  const { PHASES } = await shell();
  const project = await seedProject(request, { title: "Long names" });
  // Names as modelling programs export them: long, and without a space to break at.
  const names = [
    "Strassenansicht_Nordwest_Hauptfassade_mit_Vordach_und_Eingangsbereich_Variante_B_final_2026-12-13.jpg",
    "Vogelperspektive_Gesamtanlage_mit_Gartenhof_Tiefgarageneinfahrt_und_Nachbarbebauung_Variante_B.jpg",
    "Gartenansicht_Suedost_Terrassengeschoss_mit_Pergola_Wasserbecken_und_Baumbestand_Variante_B_v12.jpg",
  ];
  for (const [index, name] of names.entries()) {
    const upload = await request.post(`/api/projects/${project.id}/inputs`, {
      multipart: { file: { name, mimeType: "image/jpeg", buffer: readFileSync(sampleViewPath(index % 2 ? "from-above.jpg" : "street-side.jpg")) }, kind: "snapshot" },
    });
    expect(upload.status(), await upload.text()).toBe(201);
  }
  const chat = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);
  await waitForRenders(request, project.id, names.length);

  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(project.url);
  for (const phase of PHASES) {
    await phaseLink(page, phase.label).click();
    await expect(canvas(page).getByRole("heading", { name: phase.label, exact: true })).toBeVisible();
    await imagesSettled(page);

    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${phase.label}: the page scrolls sideways`).toBeLessThanOrEqual(1024);
    const main = await canvas(page).evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
    expect(main.scrollWidth, `${phase.label}: the canvas is wider than its column (${main.scrollWidth} against ${main.clientWidth})`).toBeLessThanOrEqual(main.clientWidth + 1);
    const outside = await canvas(page).evaluate((element) => {
      const column = element.getBoundingClientRect();
      return [...element.querySelectorAll("img")]
        .map((img) => ({ alt: img.alt, box: img.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.left < column.left - 0.5 || box.right > column.right + 0.5))
        .map(({ alt, box }) => `${alt || "an image"}: ${Math.round(box.left)} to ${Math.round(box.right)}, canvas ${Math.round(column.left)} to ${Math.round(column.right)}`);
    });
    expect(outside, `${phase.label}: images reach outside the canvas, under the panels beside it`).toEqual([]);
    const panel = await viewsPanel(page).evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
    expect(panel.scrollWidth, `${phase.label}: the views panel is wider than its box (${panel.scrollWidth} against ${panel.clientWidth})`).toBeLessThanOrEqual(panel.clientWidth + 1);
  }
});
