// Issue #58, added after the implementation from the issue's text and the rules for apps/web: the
// brief read and edited "as today" while the assistant works, removing reference photos from the
// keyboard, reference photos in a project with no views, and adding one leaving Model as it was.
//
// The contract of the Look canvas is the one written at the top of look.spec.ts. In addition:
// - while the assistant is working, the brief's dialog offers no way to edit it: no text box, and
//   its "Edit" button is absent or disabled, with a sentence that says the assistant is working;
// - after a reference photo is removed, the focus is still on the Look canvas (the main region).
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, SAMPLE_VIEWS, seedProject, test } from "./support/harness.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const referencePath = (name: string) => join(repoRoot, "evals", "fixtures", "sample-building", "references", name);
const REFERENCES = ["board-warm.jpg", "board-cool.jpg"] as const;
const shell = () => import("../lib/phases.ts");

type StateInput = { id: string; kind: string; filename: string };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const canvas = (page: Page) => page.getByRole("main");
const rail = (page: Page) => page.getByRole("toolbar");
const refItems = (page: Page) => canvas(page).getByRole("list", { name: /^references?\b/i }).getByRole("listitem");
const removeButton = (scope: Locator | Page, name: string) => scope.getByRole("button", { name: new RegExp(`(?=.*remove)(?=.*${escape(name)})`, "i") });
const refItem = (page: Page, name: string) => refItems(page).filter({ has: removeButton(page, name) });
const photoItems = (page: Page) => refItems(page).filter({ has: page.locator("img") });
const readBrief = (page: Page) => canvas(page).getByRole("button", { name: /read the brief/i }).or(canvas(page).getByRole("link", { name: /read the brief/i }));
const startAction = (page: Page) => canvas(page).getByRole("button", { name: /create renders/i });

async function upload(request: APIRequestContext, projectId: string, name: (typeof REFERENCES)[number]) {
  const response = await request.post(`/api/projects/${projectId}/inputs`, {
    multipart: { file: { name, mimeType: "image/jpeg", buffer: readFileSync(referencePath(name)) }, kind: "reference" },
  });
  expect(response.status(), await response.text()).toBe(201);
}
async function inputsOf(request: APIRequestContext, projectId: string): Promise<StateInput[]> {
  return ((await (await request.get(`/api/projects/${projectId}/state`)).json()) as { inputs: StateInput[] }).inputs;
}
const referenceNames = async (request: APIRequestContext, projectId: string) =>
  (await inputsOf(request, projectId)).filter((input) => input.kind === "reference").map((input) => input.filename).sort();

/** Keeps the EventSources the page creates, so a test can wait until the page is live and play an event into it. */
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
async function openPhase(page: Page, url: string, phase: "look" | "model", heading: string) {
  await trackEventStreams(page);
  await page.goto(`${url}?phase=${phase}`);
  await expect(canvas(page).getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await ready(page);
}
const focusOnCanvas = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    return { onCanvas: active !== null && active !== document.body && document.querySelector("main")?.contains(active) === true, tag: active?.tagName ?? "nothing" };
  });

// ---------------------------------------------------------------------------------------------
// The brief, read and edited "as today": not while the assistant is working
// ---------------------------------------------------------------------------------------------

test("read the brief: while the assistant is working the brief can be read but not edited, and the dialog says why; once it has finished, it can be edited", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Brief while working", views: [...SAMPLE_VIEWS], renders: true });
  await openPhase(page, project.url, "look", "Look");
  await announceAssistant(page, true);

  await readBrief(page).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const state = (await (await request.get(`/api/projects/${project.id}/state`)).json()) as { project: { briefScene: string } };
  await expect(dialog, "the brief can be read").toContainText(state.project.briefScene);
  await expect(dialog.getByRole("textbox"), "no text box to edit the brief while the assistant works").toHaveCount(0);
  const edit = dialog.getByRole("button", { name: /^edit\b/i });
  // The control that would edit is absent, or there and disabled with a sentence saying why.
  if (await edit.count()) {
    await expect(edit, '"Edit" is disabled while the assistant works').toBeDisabled();
    await expect(dialog, "the dialog says why the brief cannot be edited now").toContainText(/assistant[^.]*\b(working|busy|finished|done)\b/i);
  }

  await announceAssistant(page, false);
  await expect(edit, '"Edit" is offered again once the assistant has finished').toBeEnabled();
  await edit.click();
  await expect(dialog.getByRole("textbox", { name: /\blook\b/i })).toBeEditable();
});

// ---------------------------------------------------------------------------------------------
// Removing reference photos from the keyboard
// ---------------------------------------------------------------------------------------------

test("references: after a reference photo is removed with the keyboard the focus stays on the Look canvas, also when the last one goes", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Remove by keyboard", views: ["street-side.jpg"] });
  for (const name of REFERENCES) await upload(request, project.id, name);
  await openPhase(page, project.url, "look", "Look");
  await expect(photoItems(page)).toHaveCount(2);

  for (const [index, name] of REFERENCES.entries()) {
    await removeButton(refItem(page, name), name).focus();
    await page.keyboard.press("Enter");
    await expect(refItem(page, name), `${name} is removed`).toHaveCount(0);
    await expect(photoItems(page)).toHaveCount(REFERENCES.length - index - 1);
    await expect.poll(() => focusOnCanvas(page), { message: `after removing ${name} the focus is on the Look canvas, not the page` }).toMatchObject({ onCanvas: true });
  }
  await expect.poll(() => referenceNames(request, project.id)).toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// A project with reference photos and no views
// ---------------------------------------------------------------------------------------------

test("no views: a project with reference photos and no views still shows them and lets them be removed, says what Look will hold and leads to Model; there is no start action", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Photos, no views" });
  for (const name of REFERENCES) await upload(request, project.id, name);
  await openPhase(page, project.url, "look", "Look");

  await expect(photoItems(page), "the reference photos are shown").toHaveCount(2);
  await expect(startAction(page), "no start action").toHaveCount(0);
  const toModel = canvas(page).getByRole("link", { name: /model|add views/i }).or(canvas(page).getByRole("button", { name: /model|add views/i }));
  await expect(toModel.first(), "a way to Model").toBeVisible();
  expect((await canvas(page).innerText()).replace(/\s+/g, " "), "the canvas says in a sentence what Look will hold").toMatch(/[A-Z][^.]{15,}\./);

  await removeButton(refItem(page, "board-warm.jpg"), "board-warm.jpg").click();
  await expect(refItem(page, "board-warm.jpg")).toHaveCount(0);
  await expect(photoItems(page)).toHaveCount(1);
  await expect.poll(() => referenceNames(request, project.id)).toEqual(["board-cool.jpg"]);

  await toModel.first().click();
  await expect(canvas(page).getByRole("heading", { name: "Model", exact: true })).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Adding a reference photo leaves Model as it was
// ---------------------------------------------------------------------------------------------

test("references: adding a reference photo in Look adds no view and no model file, and Model still shows its start screen", async ({ page, request }) => {
  const { phaseTools } = await shell();
  const add = phaseTools("look").find((tool) => tool.name === "Add a reference photo");
  expect(add, "the Look rail has Add a reference photo").toBeDefined();
  const project = await seedProject(request, { title: "Nothing brought yet" });
  await openPhase(page, project.url, "look", "Look");

  const chooser = page.waitForEvent("filechooser");
  await rail(page).getByRole("button", { name: new RegExp(`^${escape(add!.name)}`) }).click();
  await (await chooser).setFiles(referencePath("board-warm.jpg"));
  await expect.poll(() => referenceNames(request, project.id), { message: "the photo is stored as a reference photo" }).toEqual(["board-warm.jpg"]);
  expect((await inputsOf(request, project.id)).map((input) => input.kind), "nothing else was added").toEqual(["reference"]);

  await page.getByRole("navigation", { name: "Phases" }).getByRole("link", { name: "Model", exact: true }).click();
  await expect(canvas(page).getByRole("heading", { name: "Start with your design" }), "Model still shows its start screen").toBeVisible();
  await expect(canvas(page).getByRole("list", { name: /^Views\b/i }), "no contact sheet in Model").toHaveCount(0);
  await expect(canvas(page).getByText("board-warm.jpg"), "the reference photo is not shown in Model").toHaveCount(0);
});

test("references: adding a reference photo to a project with views leaves Model's views as they were", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Views stay", views: ["street-side.jpg"] });
  await openPhase(page, project.url, "look", "Look");
  const chooser = page.waitForEvent("filechooser");
  await canvas(page).getByRole("button", { name: /add a photo/i }).click();
  await (await chooser).setFiles(referencePath("board-cool.jpg"));
  await expect.poll(() => referenceNames(request, project.id)).toEqual(["board-cool.jpg"]);

  await page.getByRole("navigation", { name: "Phases" }).getByRole("link", { name: "Model", exact: true }).click();
  const sheet = canvas(page).getByRole("list", { name: /^Views\b/i });
  await expect(sheet.getByRole("listitem").filter({ has: page.locator("img") }), "Model shows the one view").toHaveCount(1);
  // Its file name, or its name in the shot list (issue #39: "Street side").
  await expect(sheet.getByRole("listitem").filter({ hasText: /street[-_ ]side/i })).toHaveCount(1);
  await expect(canvas(page).getByText("board-cool.jpg"), "the reference photo is not shown in Model").toHaveCount(0);
  expect((await inputsOf(request, project.id)).filter((input) => input.kind === "snapshot").map((input) => input.filename)).toEqual(["street-side.jpg"]);
});

// ---------------------------------------------------------------------------------------------
// Renders whose view is gone: the right column never shows an empty list of renders
// ---------------------------------------------------------------------------------------------

/** The lists on the canvas, other than the reference photos (which may wait empty beside "Add a photo"), that hold no item, by their names. */
const emptyLists = (page: Page) =>
  canvas(page).evaluate((root) =>
    [...root.querySelectorAll("ul, ol, [role=list]")]
      .map((list) => ({ list, name: list.getAttribute("aria-label") ?? document.getElementById(list.getAttribute("aria-labelledby") ?? "")?.textContent ?? "" }))
      .filter(({ list, name }) => !/^references?\b/i.test(name.trim()) && list.checkVisibility() && list.querySelectorAll("li, [role=listitem]").length === 0)
      .map(({ list, name }) => name || list.outerHTML.slice(0, 80)),
  );

for (const how of ["removed", "turned into a reference photo"] as const) {
  test(`renders: when the only rendered view was ${how} and another view was added, Look shows no empty list of renders, but the start action or a way on`, async ({ page, request }) => {
    const project = await seedProject(request, { title: `Rendered view ${how}`, views: ["street-side.jpg"], renders: true });
    const street = (await inputsOf(request, project.id)).find((input) => input.filename === "street-side.jpg")!;
    const changed = how === "removed"
      ? await request.delete(`/api/inputs/${street.id}`)
      : await request.patch(`/api/inputs/${street.id}`, { data: { kind: "reference" } });
    expect(changed.ok(), await changed.text()).toBe(true);
    const added = await request.post(`/api/projects/${project.id}/inputs`, {
      multipart: { file: { name: "from-above.jpg", mimeType: "image/jpeg", buffer: readFileSync(join(repoRoot, "evals", "fixtures", "sample-building", "views", "from-above.jpg")) }, kind: "snapshot" },
    });
    expect(added.status(), await added.text()).toBe(201);

    await openPhase(page, project.url, "look", "Look");
    await expect(canvas(page).getByRole("link", { name: /street.side/i }).or(canvas(page).getByRole("button", { name: /street.side/i })).filter({ has: page.locator("img[src*='renders'], img[srcset*='renders']") }), "the render of a view that is gone is not shown").toHaveCount(0);
    expect(await emptyLists(page), "an empty list on the Look canvas").toEqual([]);
    await expect(canvas(page).getByRole("heading", { name: /^(sample\s+)?renders?\b/i }), "no heading over renders that are not there").toHaveCount(0);
    const wayOn = startAction(page).or(canvas(page).getByRole("link", { name: /render|model/i }));
    await expect(wayOn.first(), "the start action, or a link that leads on").toBeVisible();
  });
}
