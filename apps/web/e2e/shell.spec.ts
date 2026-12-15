// Issue #56: the app shell. Top bar with the phases and the running indicator, the tool rail, the
// views panel with its thumbnails, the canvas and the assistant column. The phases, the tools and
// their keys come from apps/web/lib/phases.ts, so these tests follow whatever that module decides.
//
// One browser test per flow (issue #82): they find things by role and name, act, and check what
// happened (the address, what the server stored or served, which requests were made). How the shell
// looks (marks, tooltips, sizes, the layout at a width) is reviewed in the running app
// (.claude/rules/testing.md, "Tests cover what the app does, not how it looks").
//
// What these tests find in the page:
// - the top bar is the page's banner; the phases are links in a navigation named "Phases", and the
//   phase is kept in the address as ?phase=<key>;
// - the canvas is the page's main region, with a heading named for the phase;
// - the tool rail is the page's one toolbar; each tool is a button whose accessible name starts with
//   the tool's name;
// - the views panel is a region (or complementary) whose name starts with "Views"; each view is a
//   link or button named with the view's name, kept in the address as ?view=<id> when chosen; the
//   panel collapses and opens again with the button "List of views";
// - the assistant column holds the chat's "Message to the assistant" box;
// - thumbnails are served from /api/projects/<id>/thumbs/<size>/<path in the project>.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, sampleViewPath, seedProject, test } from "./support/harness.ts";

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
const phaseLink = (page: Page, label: string) => page.getByRole("navigation", { name: "Phases" }).getByRole("link", { name: label, exact: true });
const canvas = (page: Page) => page.getByRole("main");
const rail = (page: Page) => page.getByRole("toolbar");
const toolButton = (page: Page, name: string) => rail(page).getByRole("button", { name: new RegExp(`^${escape(name)}`) });
const viewsPanel = (page: Page) => page.getByRole("region", { name: /^Views/ }).or(page.getByRole("complementary", { name: /^Views/ }));
const panelToggle = (page: Page) => page.getByRole("button", { name: "List of views" });
/**
 * A view's own entry in the panel: a link or button named with the view's name, but not one of the
 * shot list's controls beside it (issue #39: "Rename …", "Move … down", "Leave out …", "Include …").
 */
const notAControl = (name: RegExp) => new RegExp(`^(?!.*\\b(?:rename|move|leave|exclude|include)\\b)(?=.*(?:${name.source}))`, name.flags.includes("i") ? name.flags : `${name.flags}i`);
const viewItem = (page: Page, name: RegExp) => viewsPanel(page).getByRole("link", { name: notAControl(name) }).or(viewsPanel(page).getByRole("button", { name: notAControl(name) }));
const messageBox = (page: Page) => page.getByRole("textbox", { name: "Message to the assistant" });
const STREET = /street.side/i;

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

  await page.reload();
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();

  await ready(page);
  await phaseLink(page, "Deliver").click();
  await expect(page).toHaveURL(/[?&]phase=deliver(&|$)/);
  await expect(canvas(page).getByRole("heading", { name: "Deliver", exact: true })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/[?&]phase=render(&|$)/);
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Views panel and thumbnails
// ---------------------------------------------------------------------------------------------

test("views panel: choosing a view puts it in the address; it stays chosen after changing phase and after a reload", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"] });
  const street = (await inputsOf(request, project.id)).find((input) => input.filename === "street-side.jpg")!;
  await trackEventStreams(page);
  await page.goto(project.url);
  await ready(page);

  await viewItem(page, STREET).click();
  await expect(page).toHaveURL(new RegExp(`[?&]view=${street.id}(&|$)`));

  await phaseLink(page, "Deliver").click();
  await expect(page).toHaveURL(/[?&]phase=deliver(&|$)/);
  await expect(page, "the view stays chosen in another phase").toHaveURL(new RegExp(`[?&]view=${street.id}(&|$)`));

  await page.reload();
  await expect(viewItem(page, STREET)).toBeVisible();
  await expect(page, "the view stays chosen after a reload").toHaveURL(new RegExp(`[?&]view=${street.id}(&|$)`));
});

test('views panel: the "Add views" row at its foot opens the Model phase', async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  await trackEventStreams(page);
  await page.goto(`${project.url}?phase=render`);
  await ready(page);
  const addViews = viewsPanel(page).getByRole("link", { name: "Add views" }).or(viewsPanel(page).getByRole("button", { name: "Add views" }));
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

  await panelToggle(page).click();
  await expect(viewItem(page, STREET)).toBeHidden();

  await page.reload();
  await ready(page);
  await expect(panelToggle(page)).toBeVisible();
  await expect(viewItem(page, STREET), "collapsed before the reload, collapsed after it").toBeHidden();

  await panelToggle(page).click();
  await expect(viewItem(page, STREET)).toBeVisible();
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

test("running indicator: while renders run it shows the count, and opens a list of what runs, waits and failed, each failure with its reason", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"] });
  const [street, above] = await inputsOf(request, project.id);
  const STEP = "Checking the result against the source";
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
      job("job-waiting", "queued", above!), job("job-running", "running", street!, { message: STEP }), job("job-failed", "failed", above!, { error: REASON }), ...state.jobs,
    ];
    await route.fulfill({ response, json: state });
  });
  await trackEventStreams(page);
  await page.goto(project.url);
  await ready(page);

  const indicator = banner(page).getByRole("button", { name: /Rendering 1 of 2/ });
  await expect(indicator).toBeVisible();
  await indicator.click();
  const listed = (view: string) => banner(page).getByRole("listitem").filter({ hasText: view });
  await expect(listed("street-side").filter({ hasText: STEP }), "the running render, with its step").toBeVisible();
  await expect(listed("from-above").filter({ hasText: /wait/i }), "the render waiting its turn").toBeVisible();
  await expect(listed("from-above").filter({ hasText: REASON }), "the failed render, with its reason").toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Tool rail
// ---------------------------------------------------------------------------------------------

test("tool rail: in every phase Tab reaches the tools; a tool works with Enter and with its key", async ({ page, request }) => {
  const { PHASES, phaseTools } = await shell();
  const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  await trackEventStreams(page);
  for (const phase of PHASES) {
    await page.goto(`${project.url}?phase=${phase.key}`);
    await ready(page);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    let reached = false;
    for (let presses = 0; presses < 60 && !reached; presses++) {
      await page.keyboard.press("Tab");
      reached = await rail(page).evaluate((element) => element.contains(document.activeElement));
    }
    expect(reached, `${phase.label}: Tab reaches the tool rail`).toBe(true);
  }

  // In Model, "Add a model file" and "Add views" open the file chooser: by Enter on the focused tool, and by the tool's key.
  await page.goto(`${project.url}?phase=model`);
  await ready(page);
  const [addViews, addModel] = ["Add views", "Add a model file"].map((name) => phaseTools("model").find((tool) => tool.name === name));
  expect(addViews && addModel, "Model's rail has Add views and Add a model file").toBeTruthy();
  await toolButton(page, addViews!.name).focus();
  let chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await chooser;
  chooser = page.waitForEvent("filechooser");
  await pressOutsideFields(page, addModel!.shortcut);
  await chooser;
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

  await messageBox(page).fill("Make the brick a little darker");
  await assistantButton.click();
  await expect(messageBox(page)).toBeHidden();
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
  const before = fetched.length;

  for (let round = 0; round < 10; round++) {
    const phase = PHASES[(round + 1) % PHASES.length]!;
    await phaseLink(page, phase.label).click();
    await expect(canvas(page).getByRole("heading", { name: phase.label, exact: true })).toBeVisible();
    await pressOutsideFields(page, ASSISTANT_TOOL.shortcut);
    await panelToggle(page).click();
  }
  await openAssistant(page);

  expect(await streams(page), "one event stream, created once and still open").toEqual({ created: 1, open: 1 });
  expect(fetched.slice(before), "requests for the project's state, page or stream after it was open").toEqual([]);
  await expect(messageBox(page)).toHaveValue("Keep this message");
});
