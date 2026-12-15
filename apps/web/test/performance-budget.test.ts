// Issue #55 (W10 · Keep the app fast with many renders): "A budget, measured on that project ..." and
// the criterion "The performance check passes locally and fails when a deliberate regression is
// introduced (for example loading full-size images in gallery cards)".
//
// The measuring needs a production build and a browser and is run by hand; its judgement is a plain
// function, tested here. Contract, in apps/web/perf/budget.ts (no imports Node cannot run):
//
//   type Measured = {
//     galleryUsableMs: number;          // opening the project until the gallery is usable; at most 2000
//     scrollLongestTaskMs: number;      // longest task while scrolling the gallery (0 without one); at most 50
//     compareLongestTaskMs: number;     // the same while dragging the compare slider; at most 50
//     viewerFirstImageMs: number;       // opening the viewer until it shows a first image; at most 150
//     viewerSwapShift: number;          // layout shift while the sharper image is swapped in; 0
//     galleryLayoutShift: number;       // layout shift while the gallery loads; 0
//     chatEventStrayRenders: number;    // re-renders outside the assistant's column caused by chat events; 0
//     progressEventStrayRenders: number;// re-renders outside the parts that show a render's progress, caused by it; 0
//     galleryImages: { fileWidth: number; boxWidth: number }[];
//         // every image the gallery loaded: its file's width, and the width it is shown at, in CSS px.
//         // None may be wider than twice its box (what THUMBNAIL_SIZES promises).
//   }
//   judge(measured: Measured): { passed: boolean; items: { item: keyof Measured; passed: boolean }[] }
//       One entry per item, in any order (it may carry more, such as the figure and the budget);
//       `passed` is whether all of them passed. An item that was not measured (missing, NaN, no
//       images at all) fails: a check that measured nothing must not pass.
//
// The check itself ends with a failing exit code when `passed` is false.
import assert from "node:assert/strict";
import { test } from "node:test";

type Image = { fileWidth: number; boxWidth: number };
type Measured = {
  galleryUsableMs: number; scrollLongestTaskMs: number; compareLongestTaskMs: number; viewerFirstImageMs: number;
  viewerSwapShift: number; galleryLayoutShift: number; chatEventStrayRenders: number; progressEventStrayRenders: number;
  galleryImages: Image[];
};
type Verdict = { passed: boolean; items: { item: keyof Measured; passed: boolean }[] };
// Loaded per test, so that while the module is missing each test fails on its own instead of the file not loading.
const budget = import("../perf/budget.ts" as string) as Promise<{ judge: (measured: Measured) => Verdict }>;
budget.catch(() => {});

/** Every item exactly at its limit. */
const AT_THE_LIMIT: Measured = {
  galleryUsableMs: 2000, scrollLongestTaskMs: 50, compareLongestTaskMs: 50, viewerFirstImageMs: 150,
  viewerSwapShift: 0, galleryLayoutShift: 0, chatEventStrayRenders: 0, progressEventStrayRenders: 0,
  galleryImages: [{ fileWidth: 600, boxWidth: 300 }, { fileWidth: 400, boxWidth: 206 }],
};
const ITEMS = Object.keys(AT_THE_LIMIT).sort();
const failedItems = (verdict: Verdict) => verdict.items.filter((item) => !item.passed).map((item) => item.item);

async function assertOnlyFails(item: keyof Measured, value: unknown) {
  const { judge } = await budget;
  const verdict = judge({ ...AT_THE_LIMIT, [item]: value });
  assert.deepEqual(failedItems(verdict), [item], `${item} = ${JSON.stringify(value)}`);
  assert.equal(verdict.passed, false, `the check as a whole fails with ${item} = ${JSON.stringify(value)}`);
}

test("budget: the check passes when every item is exactly at its limit, and says so for each item", async () => {
  const { judge } = await budget;
  const verdict = judge(AT_THE_LIMIT);
  assert.deepEqual(verdict.items.map((item) => item.item).sort(), ITEMS);
  assert.deepEqual(failedItems(verdict), []);
  assert.equal(verdict.passed, true);
});

test("budget: the gallery usable after more than 2 seconds fails the check, on that item only", () => assertOnlyFails("galleryUsableMs", 2001));

test("budget: a task longer than 50 ms while scrolling the gallery fails the check, on that item only", () => assertOnlyFails("scrollLongestTaskMs", 51));

test("budget: a task longer than 50 ms while dragging the compare slider fails the check, on that item only", () => assertOnlyFails("compareLongestTaskMs", 51));

test("budget: a first image in the viewer after more than 150 ms fails the check, on that item only", () => assertOnlyFails("viewerFirstImageMs", 151));

test("budget: any jump when the viewer swaps in the sharper image fails the check, on that item only", () => assertOnlyFails("viewerSwapShift", 0.001));

test("budget: any layout shift while the gallery loads fails the check, on that item only", () => assertOnlyFails("galleryLayoutShift", 0.001));

test("budget: a chat event that re-renders another part fails the check, on that item only", () => assertOnlyFails("chatEventStrayRenders", 1));

test("budget: a progress event that re-renders another part fails the check, on that item only", () => assertOnlyFails("progressEventStrayRenders", 1));

test("budget: full-size images in gallery cards fail the check, on that item only", () =>
  assertOnlyFails("galleryImages", [{ fileWidth: 1376, boxWidth: 300 }, { fileWidth: 1376, boxWidth: 300 }]));

test("budget: one image file more than twice as wide as its box fails the check; among images that fit it is not averaged away", () =>
  assertOnlyFails("galleryImages", [...AT_THE_LIMIT.galleryImages, { fileWidth: 601, boxWidth: 300 }]));

test("budget: an item that was not measured fails the check, on that item only", async () => {
  for (const item of Object.keys(AT_THE_LIMIT) as (keyof Measured)[]) {
    await assertOnlyFails(item, undefined);
    await assertOnlyFails(item, item === "galleryImages" ? [] : Number.NaN);
  }
});
