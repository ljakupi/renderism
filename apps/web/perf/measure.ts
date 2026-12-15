// One visit to the heavy project in a fresh browser profile, measured item by item (check.ts judges it).
import { chromium, type Browser, type Page } from "@playwright/test";
import type { ChatMessage, Job, View } from "@renderism/core";
import type { Figure, GalleryImage } from "./budget.ts";
import { installProbe, type Part, type Renders } from "./probe.ts";

/** What is measured besides the budget, because it explains the figures. */
export type Extra = {
  /** Until a view opened on its own shows the render at working size. */
  viewerSharpMs: number;
  /** The longest task while the page opens. */
  openingLongestTaskMs: number;
  /** The same opening a second time: the small pictures are made and in the browser by then. */
  galleryAgainMs: number;
  /** Image files loaded while the page opens, before anything is scrolled, in megabytes. */
  openingImagesMb: number;
  /** The components a chat event renders again in the assistant's column, and the work of the page for one word of an answer. */
  chatRendersPerEvent: number;
  chatMsPerWord: number;
};
export type Visit = { figures: Record<Figure, number>; images: GalleryImage[]; extra: Extra; strays: Record<string, number>; shifted: string[] };

/** The owner's screen: a sharp one (two pixels per CSS pixel), at the width the app is designed for. */
const SCREEN = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
/** How long the page is left alone before something is measured, so that what came before has ended. */
const SETTLE_MS = 1000;
const CHAT_WORDS = 20;
const PROGRESS_STEPS = 14;

/** Chromium as Chrome runs it, not the reduced build that Playwright uses for tests by default. */
export const openBrowser = () => chromium.launch({ channel: "chromium" });

/** The longest task that began at or after `since`, in milliseconds; 0 when none was long enough to be reported (50 ms). */
const longestTask = (page: Page, since: number) =>
  page.evaluate((from) => Math.max(0, ...window.perfProbe.longTasks.filter((task) => task.at >= from).map((task) => Math.round(task.duration))), since);
const pageTime = (page: Page) => page.evaluate(() => performance.now());
const settle = (page: Page) => page.waitForTimeout(SETTLE_MS);

export async function visit(browser: Browser, projectUrl: string): Promise<Visit> {
  const context = await browser.newContext(SCREEN);
  // The browser stays on this machine too.
  await context.route((url) => url.hostname !== "127.0.0.1", (route) => route.abort("blockedbyclient"));
  await context.addInitScript(installProbe);
  const page = await context.newPage();
  try {
    const opened = await openGallery(page, projectUrl);
    const scrollLongestTaskMs = await scrollGallery(page);
    const gallery = await page.evaluate(() => ({
      shift: window.perfProbe.shifts.reduce((sum, shift) => sum + shift.value, 0),
      shifted: window.perfProbe.shifts.flatMap((shift) => shift.moved),
    }));
    const images = await galleryImages(page);
    const chat = await chatEvents(page);
    const progress = await progressEvents(page);

    // Opened afresh, so that the viewer's code has not been loaded yet, as on a first visit.
    const again = await openGallery(page, projectUrl);
    const viewer = await openViewer(page);
    const compareLongestTaskMs = await dragDivider(page);

    return {
      figures: {
        galleryUsableMs: opened.usableMs,
        scrollLongestTaskMs,
        compareLongestTaskMs,
        viewerFirstImageMs: viewer.firstMs,
        viewerSwapShift: viewer.swapShift,
        galleryLayoutShift: gallery.shift,
        chatEventStrayRenders: chat.renders.outside,
        progressEventStrayRenders: progress.outside,
      },
      images,
      extra: {
        viewerSharpMs: viewer.sharpMs,
        openingLongestTaskMs: opened.longestTaskMs,
        galleryAgainMs: again.usableMs,
        openingImagesMb: opened.imagesMb,
        chatRendersPerEvent: chat.renders.inside / chat.events,
        chatMsPerWord: chat.msPerWord,
      },
      strays: { ...prefixed("chat", chat.renders.where), ...prefixed("progress", progress.where) },
      shifted: gallery.shifted,
    };
  } finally {
    await context.close();
  }
}

const prefixed = (what: string, counts: Record<string, number>) => Object.fromEntries(Object.entries(counts).map(([place, count]) => [`${what}: ${place}`, count]));

/** Opens the project in Render and waits until every tile in sight shows its picture: the app has then taken over the page and answers a click. */
async function openGallery(page: Page, projectUrl: string) {
  const connected = page.waitForResponse((response) => response.url().endsWith("/state"));
  await page.goto(`${projectUrl}?phase=render`, { waitUntil: "commit" });
  const usableMs = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const check = () => {
          const tiles = [...document.querySelectorAll("main li button[aria-label^='Open ']")].filter((tile) => {
            const { top, bottom } = tile.getBoundingClientRect();
            return bottom > 0 && top < window.innerHeight;
          });
          const shown = tiles.every((tile) => {
            const image = tile.querySelector("img");
            return image !== null && image.currentSrc !== "" && image.complete && image.naturalWidth > 0;
          });
          if (tiles.length === 0 || !shown) return void requestAnimationFrame(check);
          // One frame later they are on the screen.
          requestAnimationFrame(() => resolve(performance.now()));
        };
        check();
      }),
  );
  await connected; // the full state the page reads once its event stream is open
  await settle(page);
  const imagesMb = await page.evaluate(() => {
    const files = performance.getEntriesByType("resource").filter((entry): entry is PerformanceResourceTiming => /\/(files|thumbs)\//.test(entry.name));
    return files.reduce((sum, file) => sum + file.encodedBodySize, 0) / 1e6;
  });
  return { usableMs, imagesMb, longestTaskMs: await longestTask(page, 0) };
}

/** Scrolls the gallery to its end and back with the wheel, as fast as a hand does. */
async function scrollGallery(page: Page): Promise<number> {
  await page.mouse.move(700, 600);
  const since = await pageTime(page);
  for (const step of [120, -120]) {
    for (let i = 0; i < 25; i++) {
      await page.mouse.wheel(0, step);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(300);
  }
  // Every lazy picture is scrolled into sight at least once, however many rows there are.
  const tiles = page.locator("main li");
  for (let i = 0; i < (await tiles.count()); i++) await tiles.nth(i).scrollIntoViewIfNeeded();
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>("main li img")].every((image) => image.complete));
  await settle(page);
  return longestTask(page, since);
}

/** Every file an image of the gallery loaded, with the width of the file itself (`naturalWidth` of an image with a `srcset` is not it). */
function galleryImages(page: Page): Promise<GalleryImage[]> {
  return page.evaluate(() =>
    Promise.all(
      window.perfProbe.galleryImages.map(async ({ url, boxWidth }) => {
        const file = new Image();
        file.src = url;
        await file.decode();
        return { fileWidth: file.naturalWidth, boxWidth };
      }),
    ),
  );
}

/** Counts the components rendered again while `events` arrive one by one, each with time to be drawn. */
async function countRenders(page: Page, part: Part, events: readonly unknown[]): Promise<Renders> {
  return page.evaluate(
    async ({ part, events }) => {
      const drawn = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
      window.perfProbe.countRenders(part);
      for (const event of events) {
        window.perfProbe.send(event);
        await drawn();
      }
      return window.perfProbe.stopCounting();
    },
    { part, events },
  );
}

const message = (id: string, role: ChatMessage["role"], kind: ChatMessage["kind"], data: ChatMessage["data"]): ChatMessage => ({ id, projectId: "", role, kind, data, createdAt: Date.now() });
const RUNNING_TOOL = message("perf-tool", "tool", "tool", { name: "look_at", summary: "Looking at Street side 1", status: "running" });

/** A turn of the assistant as its events arrive: it starts, calls a tool, writes its answer word by word and ends. */
async function chatEvents(page: Page) {
  const events = [
    { type: "agent.status", running: true, activity: "Looking at Street side 1" },
    { type: "message.created", message: RUNNING_TOOL },
    { type: "message.updated", message: { ...RUNNING_TOOL, data: { ...RUNNING_TOOL.data, status: "done", output: "1426 x 712 px" } } },
    ...words("perf-reply"),
    { type: "message.created", message: message("perf-reply", "assistant", "text", { text: "The roof is darker now." }) },
    { type: "agent.status", running: false },
  ];
  const renders = await countRenders(page, "chat", events);
  return { renders, events: events.length, msPerWord: await wordCost(page) };
}

const words = (messageId: string) => Array.from({ length: CHAT_WORDS }, (_, i) => ({ type: "assistant.delta", messageId, text: `word ${i} ` }));

/** The time the page works for each word of an answer, with nothing counted meanwhile: what its tasks take together. */
async function wordCost(page: Page): Promise<number> {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Performance.enable");
  const worked = async () => ((await devtools.send("Performance.getMetrics")).metrics.find((metric) => metric.name === "TaskDuration")?.value ?? Number.NaN) * 1000;
  await settle(page);
  const before = await worked();
  await page.evaluate(async (events) => {
    for (const event of events) {
      window.perfProbe.send(event);
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
    }
  }, words("perf-cost"));
  const cost = ((await worked()) - before) / CHAT_WORDS;
  await devtools.detach();
  return cost;
}

/** A render moving on, while the assistant waits for it: only its progress and its line of text change. */
async function progressEvents(page: Page): Promise<Renders> {
  const view = await page.evaluate(async () => {
    const state: { views: View[] } = await (await fetch(location.pathname.replace("/projects/", "/api/projects/") + "/state")).json();
    return state.views[1];
  });
  if (!view) throw new Error("the heavy project has no second view to render");
  const job = (progress: number, text: string): Job => ({
    id: "perf-job", projectId: view.projectId, type: "render.view", status: "running", progress, message: text,
    payload: { source: view.relPath, styleReferences: [] }, result: null, error: null, reason: null, createdAt: Date.now(), startedAt: Date.now(), finishedAt: null,
  });
  // The render starts: that changes what the tile, the filters and the view's line say, so it is not counted.
  await countRenders(page, "progress", [
    { type: "agent.status", running: true, activity: "Rendering" },
    { type: "message.created", message: { ...RUNNING_TOOL, id: "perf-render" } },
    { type: "job.updated", job: job(0.05, "Preparing images") },
  ]);
  await page.locator("main li").getByRole("progressbar").waitFor();
  await settle(page);
  const steps = Array.from({ length: PROGRESS_STEPS }, (_, i) => ({
    type: "job.updated",
    job: { ...job(0.15 + i * 0.05, i < PROGRESS_STEPS / 2 ? "Rendering (about 20 seconds)" : "Checking the result against the source"), createdAt: 0, startedAt: 0 },
  }));
  return countRenders(page, "progress", steps);
}

/** Chooses the first view and watches its picture: when the first one is on the screen, when the sharp one is, and whether anything moved between them. */
async function openViewer(page: Page) {
  const watched = page.evaluate(
    () =>
      new Promise<{ firstMs: number; sharpMs: number; swapShift: number }>((resolve) => {
        const picture = () => document.querySelector<HTMLImageElement>("main img[alt^='Render:'][draggable='false']");
        const painted = () => new Promise<number>((done) => requestAnimationFrame(() => setTimeout(() => done(performance.now()))));
        const until = async (ready: (image: HTMLImageElement) => boolean) => {
          for (;;) {
            const image = picture();
            if (image && image.complete && image.naturalWidth > 0 && ready(image)) {
              await image.decode();
              return { at: await painted(), box: image.getBoundingClientRect() };
            }
            await new Promise((frame) => requestAnimationFrame(frame));
          }
        };
        document.addEventListener(
          "click",
          async ({ timeStamp }) => {
            const first = await until(() => true);
            const sharp = await until((image) => image.src.includes("/files/"));
            await new Promise((wait) => setTimeout(wait, 500)); // a shift is reported after the frame it happened in
            const reported = window.perfProbe.shifts.filter((shift) => shift.at >= first.at).reduce((sum, shift) => sum + shift.value, 0);
            // The browser does not report an image that only changed size: the part of the window its edges crossed counts as well.
            const moved = Math.abs(sharp.box.x - first.box.x) + Math.abs(sharp.box.y - first.box.y) + Math.abs(sharp.box.width - first.box.width) + Math.abs(sharp.box.height - first.box.height);
            resolve({ firstMs: first.at - timeStamp, sharpMs: sharp.at - timeStamp, swapShift: reported + moved / window.innerWidth });
          },
          { capture: true, once: true },
        );
      }),
  );
  await page.locator("main li button[aria-label^='Open ']").first().click();
  return watched;
}

/** Turns comparing on and drags the divider across the picture and back. */
async function dragDivider(page: Page): Promise<number> {
  await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Compare with the original" }).click();
  const divider = page.getByRole("slider");
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>("main img[draggable='false']")].every((image) => image.complete));
  await settle(page);
  const box = await divider.boundingBox();
  if (!box) throw new Error("the divider is not on the screen");
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const since = await pageTime(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 0; i <= 120; i++) {
    await page.mouse.move(x + Math.sin((i / 120) * 2 * Math.PI) * 200, y);
    await page.waitForTimeout(8);
  }
  await page.mouse.up();
  await settle(page);
  return longestTask(page, since);
}
