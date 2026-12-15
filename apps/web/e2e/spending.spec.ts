// Issue #113 (W23 · Spending overview): the flows only a browser can show. The figures themselves are
// tested below the browser (packages/core, packages/agent and apps/web, test/spending.test.ts).
//
// Names used: in the top bar (role "banner"), a button whose name holds the amount spent opens the
// overview, a dialog; the project list shows what all projects spent together; "Create renders" states
// its price on the button; the note of "Needs changes" states its price beside the note.
import { pastRequestOfOneView, spend, spentInAll } from "./support/ledger.ts";
import { expect, seedProject, test } from "./support/harness.ts";

const dollars = (usd: number) => `$${usd.toFixed(2)}`;
/** The figures of a price as the page states it, lowest first. */
const figures = (text: string) => [...text.matchAll(/\$(\d+\.\d{2})/g)].map((match) => Number(match[1])).sort((a, b) => a - b);

test("a user opens the overview from the top bar and the total there equals the top bar's", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"] });
  spend(project.id, "assistant", 1.27);
  spend(project.id, "image", 3.05);
  await page.goto(project.url);
  const spent = page.getByRole("banner").getByRole("button", { name: "$4.32" });
  await expect(spent).toBeVisible();
  await spent.click();
  const overview = page.getByRole("dialog");
  for (const usd of ["$4.32", "$1.27", "$3.05"]) await expect(overview).toContainText(usd);
});

test("the project list shows what all projects spent together", async ({ page, request }) => {
  for (const usd of [1.13, 2.29]) spend((await seedProject(request)).id, "assistant", usd);
  await page.goto("/");
  await expect(page.getByRole("main")).toContainText(dollars(spentInAll()));
});

test("the price said before the first renders and before a change is the history's, the assistant's work included", async ({ page, request }) => {
  const past = await seedProject(request);
  for (let i = 0; i < 5; i++) pastRequestOfOneView(past.id, { assistant: 3.28, image: 0.05 });

  const project = await seedProject(request, { views: ["street-side.jpg"] });
  await page.goto(`${project.url}?phase=look`);
  const create = page.getByRole("main").getByRole("button", { name: "Create renders" });
  await expect(create).toContainText("$");
  const before = figures(await create.innerText());
  expect(before.at(0)).toBeLessThanOrEqual(3.33);
  expect(before.at(-1)).toBeGreaterThanOrEqual(3.33);

  const rendered = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  await page.goto(`${rendered.url}?phase=render`);
  const canvas = page.getByRole("main");
  await canvas.getByRole("listitem").filter({ hasText: /street[- ]side/i }).getByRole("button").or(canvas.getByRole("link", { name: /street[- ]side/i })).first().click();
  await canvas.getByRole("button", { name: /^Needs changes/ }).click();
  const note = canvas.getByText(/\$\d/).filter({ visible: true });
  await expect(note.first()).toBeVisible();
  const stated = figures((await note.allInnerTexts()).join(" "));
  expect(stated.at(-1), `stated: ${stated.join(", ")}`).toBeGreaterThanOrEqual(3.33);
});
