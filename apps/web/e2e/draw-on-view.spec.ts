// Issue #114 (W24 · Draw on an uploaded view), the flows an architect goes through in the browser. The
// logic behind them is unit-tested (test/marks.test.ts, test/marks-route.test.ts, packages/*/test); how
// drawing looks, and that it works with mouse, pen and touch, is reviewed in the running app.
//
// What these tests find in the page:
// - The address of a view opened for drawing opens it again after a reload; with a view in it that is
//   not in the project it opens Model with the views.
// - Model has a control "Draw on <view's name>" for each view. It opens the view in the canvas (the
//   page's main region) as an image whose name holds the view's name, filled by the picture.
// - There, the tools "Line", "Loop", "Box" and "Point": a line and a loop are drawn by dragging. What was
//   drawn is selected, and the canvas has a "Note" field, the choices "Add", "Remove" and "Change", and
//   "Delete" for the selected mark. Each mark is a button with its note in its name, which selects it.
// - What is drawn or changed is saved by itself (the project's state has it in `marks`).
// - The list of changes is shown in the assistant's column with "Approve", as other questions are.
// - When a mark changed after its view was rendered, the canvas has a button "Render ... again", which
//   asks the assistant for the affected views by name.
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, seedProject, test, waitForRenders } from "./support/harness.ts";

type Mark = { id: string; viewId: string; shape: string; kind: string; note: string; points: [number, number][] };
type State = {
  views: { id: string; name: string }[]; marks?: Mark[]; renderAgain?: string[]; agent: { running: boolean };
  approvals: { id: string; status: string }[]; jobs: { type: string }[]; artifacts: { kind: string }[]; messages: { role: string; data: { text?: string } }[];
};
const stateOf = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}/state`)).json()) as State;
const main = (page: Page) => page.getByRole("main");
const control = (scope: Locator, name: RegExp | string) => {
  const options = { name, exact: typeof name === "string" };
  return scope.getByRole("button", options).or(scope.getByRole("radio", options)).or(scope.getByRole("link", options)).first();
};
const note = (page: Page) => main(page).getByRole("textbox", { name: /note/i }).first();
const pictureOf = (page: Page, name: RegExp) => main(page).getByRole("img", { name }).first();

/** Open a view for drawing, from Model. */
async function drawOn(page: Page, url: string, name: string) {
  await page.goto(`${url}?phase=model`);
  // On a cold dev server the control can be pressed before the page answers: press until the tools are there.
  await expect(async () => {
    await control(main(page), new RegExp(`^draw on ${name}`, "i")).click({ timeout: 5_000 });
    await expect(control(page.locator("body"), /^line\b/i)).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
}
/** Drag with a tool through places of the picture, given as fractions of it. */
async function drag(page: Page, tool: RegExp, places: [number, number][]) {
  await control(page.locator("body"), tool).click();
  const box = (await pictureOf(page, /street side/i).boundingBox())!;
  const [start, ...rest] = places.map(([x, y]) => [box.x + x * box.width, box.y + y * box.height] as const);
  await page.mouse.move(...start!);
  await page.mouse.down();
  for (const place of rest) await page.mouse.move(...place, { steps: 8 });
  await page.mouse.up();
}
async function writeNote(page: Page, text: string) {
  await note(page).fill(text);
  await note(page).press("Tab");
}
const saved = (request: APIRequestContext, id: string) => async () => ((await stateOf(request, id)).marks ?? []).map(({ shape, kind, note: text }) => `${shape}, ${kind}: ${text}`).sort();
const near = (actual: [number, number] | undefined, [x, y]: [number, number]) => {
  expect(Math.abs((actual?.[0] ?? -1) - x), `${actual} is at ${x}, ${y}`).toBeLessThan(0.02);
  expect(Math.abs((actual?.[1] ?? -1) - y), `${actual} is at ${x}, ${y}`).toBeLessThan(0.02);
};

test("draw on a view: a line and a loop with notes are there after a reload, one is edited and one deleted, and the render starts once the list is approved", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Draw on a view", views: ["street-side.jpg"] });
  await drawOn(page, project.url, "street side");

  await drag(page, /^line\b/i, [[0.3, 0.9], [0.4, 0.75], [0.55, 0.65]]);
  await writeNote(page, "a stone path");
  await expect.poll(saved(request, project.id)).toEqual(["line, add: a stone path"]);
  await drag(page, /^loop\b/i, [[0.7, 0.4], [0.85, 0.4], [0.85, 0.6], [0.7, 0.6], [0.7, 0.42]]);
  await writeNote(page, "the old shed");
  await control(main(page), "Remove").click();
  await expect.poll(saved(request, project.id)).toEqual(["line, add: a stone path", "loop, remove: the old shed"]);
  const line = (await stateOf(request, project.id)).marks!.find((mark) => mark.shape === "line")!;
  near(line.points[0], [0.3, 0.9]);
  near(line.points.at(-1), [0.55, 0.65]);

  await drawOn(page, project.url, "street side");
  await expect(control(main(page), /the old shed/)).toBeVisible();
  await control(main(page), /a stone path/).click();
  await expect(note(page)).toHaveValue("a stone path");
  await writeNote(page, "a gravel path");
  await expect.poll(saved(request, project.id)).toEqual(["line, add: a gravel path", "loop, remove: the old shed"]);
  await control(main(page), /the old shed/).click();
  await expect(note(page)).toHaveValue("the old shed");
  await control(main(page), /^delete\b/i).click();
  await expect.poll(saved(request, project.id)).toEqual(["line, add: a gravel path"]);

  await page.getByRole("navigation", { name: "Phases" }).getByRole("link", { name: "Look", exact: true }).click();
  await main(page).getByRole("button", { name: "Create renders" }).click();
  const assistant = page.getByRole("complementary", { name: "Assistant" });
  const approve = assistant.getByRole("button", { name: "Approve", exact: true });
  await expect(approve).toBeVisible();
  await expect(assistant.getByText(/a gravel path/).first()).toBeVisible();
  const waiting = await stateOf(request, project.id);
  expect([waiting.jobs.filter((job) => job.type === "render.view").length, waiting.artifacts.length], "nothing is rendered before the yes").toEqual([0, 0]);

  await approve.click();
  await waitForRenders(request, project.id, 1);
});

test("a mark changed after rendering: the app offers to render the affected view again, and asks the assistant for that view", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Change a mark", views: ["street-side.jpg", "from-above.jpg"] });
  const street = (await stateOf(request, project.id)).views.find((view) => /street side/i.test(view.name))!;
  const marks = [{ id: "path", shape: "line", kind: "add", points: [[0.3, 0.9], [0.55, 0.65]], note: "a stone path" }];
  const put = await request.put(`/api/views/${street.id}/marks`, { data: { marks } });
  expect(put.status(), "the mark is saved").toBe(200);
  await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  const pending = async () => (await stateOf(request, project.id)).approvals.find((approval) => approval.status === "pending")?.id;
  await expect.poll(pending).toBeTruthy();
  await request.post(`/api/approvals/${await pending()}`, { data: { decision: "approved" } });
  await waitForRenders(request, project.id, 2);

  await drawOn(page, project.url, "street side");
  const again = control(main(page), /^render\b.*\bagain\b/i);
  await expect(again, "nothing to render again yet").toHaveCount(0);
  await control(main(page), /a stone path/).click();
  await writeNote(page, "a gravel path");
  await again.click();

  await expect.poll(async () => (await stateOf(request, project.id)).messages.filter((message) => message.role === "user").length).toBe(2);
  const asked = (await stateOf(request, project.id)).messages.filter((message) => message.role === "user").at(-1)!.data.text ?? "";
  expect(asked).toMatch(/street side/i);
  expect(asked, "the other view is not affected").not.toMatch(/from above/i);
  await request.delete(`/api/projects/${project.id}/chat`);
});

test("the address of a drawing: a reload opens the same view for drawing, and for a view that is not there Model is shown as usual", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Address of a drawing", views: ["street-side.jpg", "from-above.jpg"] });
  await drawOn(page, project.url, "from above");
  const lineTool = control(page.locator("body"), /^line\b/i);
  await page.reload();
  await expect(lineTool).toBeVisible();
  await expect(pictureOf(page, /from above/i)).toBeVisible();

  const { inputs, views } = (await (await request.get(`/api/projects/${project.id}/state`)).json()) as { inputs: { id: string }[]; views: { id: string }[] };
  const gone = [...inputs, ...views].reduce((address, { id }) => address.replace(id, "00000000-0000-4000-8000-000000000000"), page.url());
  expect(gone, "the address names the view").not.toBe(page.url());
  await page.goto(gone);
  for (const name of [/^draw on street side/i, /^draw on from above/i]) await expect(control(main(page), name)).toBeVisible();
  await expect(lineTool).toHaveCount(0);
});
