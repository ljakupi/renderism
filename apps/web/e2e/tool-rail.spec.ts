// Issue #72: the tool rail from the keyboard. It is a toolbar: one tab stop, and the arrow keys (Home
// and End to the ends) move between its tools. Which tools there are comes from lib/phases.ts.
// The tooltip (that it shows, hides, fits and moves nothing) is reviewed in the running app
// (.claude/rules/testing.md, "Tests cover what the app does, not how it looks").
import type { Page } from "@playwright/test";
import { expect, seedProject, test } from "./support/harness.ts";

const phases = () => import("../lib/phases.ts");

const rail = (page: Page) => page.getByRole("toolbar");
const tool = (page: Page, name: string) => rail(page).getByRole("button", { name, exact: true });
const focusInRail = (page: Page) => rail(page).evaluate((element) => element.contains(document.activeElement));

/** Open an address of the project screen and wait until the page answers to keys (its event stream is open). */
async function open(page: Page, url: string) {
  const stream = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith("/events"));
  await page.goto(url);
  await stream;
  await expect(rail(page)).toBeVisible();
}
/** Press Tab until the focus is in the rail. */
async function tabToRail(page: Page) {
  for (let presses = 0; presses < 60 && !(await focusInRail(page)); presses++) await page.keyboard.press("Tab");
  expect(await focusInRail(page), "Tab reaches the tool rail").toBe(true);
}

test("tool rail: the arrow keys move through every tool, also one that cannot work yet, Home and End go to the ends, and the view shown in One view stays", async ({ page, request }) => {
  const { ASSISTANT_TOOL, phaseTools } = await phases();
  // No renders: Compare and Download cannot work yet. Two views: outside the rail, Up and Down go from one to the other.
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"] });
  const { inputs } = (await (await request.get(`/api/projects/${project.id}/state`)).json()) as { inputs: { id: string; filename: string }[] };
  const street = inputs.find((input) => input.filename === "street-side.jpg")!;
  await open(page, `${project.url}?phase=render&view=${street.id}&show=one`);
  await expect(page.getByRole("main").getByRole("heading", { name: /street.side/i }).first()).toBeVisible();
  const address = page.url();
  const names = [...phaseTools("render"), ASSISTANT_TOOL].map((each) => each.name);

  await tabToRail(page);
  await page.keyboard.press("End");
  await expect(tool(page, names.at(-1)!), "End goes to the last tool").toBeFocused();
  await page.keyboard.press("Home");
  await expect(tool(page, names[0]!), "Home goes to the first tool").toBeFocused();
  for (const name of names.slice(1)) {
    await page.keyboard.press("ArrowDown");
    await expect(tool(page, name), `Down reaches ${name}`).toBeFocused();
  }
  for (const name of names.slice(0, -1).reverse()) {
    await page.keyboard.press("ArrowUp");
    await expect(tool(page, name), `Up reaches ${name}`).toBeFocused();
  }
  expect(page.url(), "moving in the rail did not change the view").toBe(address);
});

test("tool rail: it is one tab stop, the tool reached with the arrow keys works with Enter, and Tab still reaches the rail after a change of phase", async ({ page, request }) => {
  const { phaseTools } = await phases();
  const project = await seedProject(request, { views: ["street-side.jpg"] });
  await open(page, `${project.url}?phase=model`);

  await tabToRail(page);
  await page.keyboard.press("Tab");
  expect(await focusInRail(page), "one Tab leaves the rail").toBe(false);
  await page.keyboard.press("Shift+Tab");
  expect(await focusInRail(page), "Shift+Tab comes back to it").toBe(true);
  await page.keyboard.press("Shift+Tab");
  expect(await focusInRail(page), "one more Shift+Tab leaves it").toBe(false);

  await tabToRail(page);
  await page.keyboard.press("Home");
  for (let i = 0; i < phaseTools("model").findIndex((each) => each.id === "add-views"); i++) await page.keyboard.press("ArrowDown");
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await chooser;

  // Leave the rail's place on a tool that Model does not have: there must still be a way in.
  const phaseLink = (name: string) => page.getByRole("navigation", { name: "Phases" }).getByRole("link", { name, exact: true });
  await phaseLink("Render").click();
  await expect(tool(page, "Fit to the canvas")).toBeVisible();
  await tabToRail(page);
  await page.keyboard.press("Home");
  for (let i = 0; i < phaseTools("render").findIndex((each) => each.id === "fit"); i++) await page.keyboard.press("ArrowDown");
  await expect(tool(page, "Fit to the canvas")).toBeFocused();
  await phaseLink("Model").click();
  await expect(tool(page, "Add a model file")).toBeVisible();
  await tabToRail(page);
});
