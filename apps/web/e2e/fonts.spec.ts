// Issue #45 review: the app serves its own font (Archivo) instead of fetching it from Google, and
// that font must still draw the letters architects' names and places use beyond basic Latin
// (brand.md: one family, no second typeface). Checked by asking Chromium which fonts it actually
// used to draw a heading: a declared file that is missing, or a file without these glyphs, makes
// the browser fall back to a system font, which this test sees.
import { expect, seedProject, test } from "./support/harness.ts";

const TITLE = "Dvořák pavilion, Łódź – Şişli, Győr, Čačak, Žilina, Ștefan, Ağaçlı";

type PlatformFont = { familyName: string; postScriptName?: string; isCustomFont: boolean; glyphCount: number };

test("fonts: a title with letters beyond basic Latin is drawn entirely in the app's own font", async ({ page, request }) => {
  const project = await seedProject(request, { title: TITLE });
  await page.goto(project.url);
  const heading = page.getByRole("heading", { level: 1, name: TITLE });
  await expect(heading).toBeVisible();
  await heading.evaluate((element) => element.setAttribute("data-font-probe", ""));

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const fontsUsed = async (): Promise<PlatformFont[]> => {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-font-probe]" });
    const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
    return fonts;
  };

  // Fonts with a unicode-range load on demand, so give the browser a moment to swap them in.
  await expect
    .poll(async () => (await fontsUsed()).filter((font) => !font.isCustomFont).map((font) => `${font.familyName} (${font.glyphCount} glyphs)`), {
      message: "system fonts used to draw the title",
      timeout: 15_000,
    })
    .toEqual([]);
  const used = await fontsUsed();
  expect(used.length, "the title is drawn with at least one font").toBeGreaterThan(0);
  expect(used.every((font) => /archivo/i.test(`${font.familyName} ${font.postScriptName ?? ""}`)), `only Archivo draws the title: ${JSON.stringify(used)}`).toBe(true);
});
