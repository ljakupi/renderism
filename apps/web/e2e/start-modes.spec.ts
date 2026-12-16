// Issue #47 (W9 · Focus the start screen on what works): a project that started from scratch, before
// that choice was put off, still opens and works. How the start screen looks and what it says is
// reviewed in the running app; what the app refuses is in apps/web/test/start-modes.test.ts.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, sampleViewPath, seedProject, startTurn, test, waitForRenders } from "./support/harness.ts";

test("regression guard: an existing project in scratch mode opens, takes a view, answers in the assistant and renders, and keeps its mode", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Old scratch" });
  const database = new DatabaseSync(join(process.env.RENDERISM_E2E_DIR ?? "", "data", "renderism.sqlite"));
  try {
    database.prepare("UPDATE projects SET start_mode = 'scratch' WHERE id = ?").run(project.id);
  } finally {
    database.close();
  }
  const state = async () => (await request.get(`/api/projects/${project.id}/state`)).json();

  await page.goto(project.url);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Model", exact: true })).toBeVisible();

  // On a cold dev server the button can be clicked before React has hydrated it: click until the chooser opens.
  await expect(async () => {
    const chooser = page.waitForEvent("filechooser", { timeout: 2_000 });
    chooser.catch(() => {});
    await main.getByRole("button", { name: /images of your design|add views/i }).click();
    await (await chooser).setFiles(sampleViewPath("street-side.jpg"));
  }).toPass({ timeout: 60_000 });
  await expect.poll(async () => (await state()).inputs.map((input: { kind: string }) => input.kind)).toEqual(["snapshot"]);

  const message = page.getByRole("textbox", { name: "Message to the assistant" });
  if (!(await message.isVisible())) await page.getByRole("toolbar").getByRole("button", { name: /^Assistant/ }).click();
  await message.fill("Make a photoreal render of my view.");
  await startTurn(page, project.id, () => page.getByRole("button", { name: "Send", exact: true }).click());
  await expect.poll(async () => (await state()).messages.length).toBeGreaterThan(0);
  await waitForRenders(request, project.id, 1);
  expect((await state()).project.startMode).toBe("scratch");
});
