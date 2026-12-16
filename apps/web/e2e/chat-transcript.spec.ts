// Issue #55 (W10 · Keep the app fast with many renders): what makes the long chat fast must not cost
// the reader their place, and a picture in it is a small one. Nothing below the browser can show
// either: the place is kept by the browser's scrolling, and the browser asks for the picture's file.
// The image model and the assistant are stubbed. Their stand-in does not write its answers word by
// word, so those events are handed to the page as the server sends them.
import { readFileSync } from "node:fs";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, sampleViewPath, seedProject, test } from "./support/harness.ts";

type Sources = { __eventSources?: EventSource[] };

/** Keeps the page's event stream at hand, so the test can hand it an event. */
async function watchEvents(page: Page) {
  await page.addInitScript(() => {
    const Original = window.EventSource;
    const sources: EventSource[] = [];
    (window as unknown as Sources).__eventSources = sources;
    window.EventSource = class extends Original {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        sources.push(this);
      }
    } as typeof EventSource;
  });
}

/** An answer being written: a piece of text at a time, the last one a paragraph of its own. */
async function writeAnswer(page: Page, lastParagraph: string) {
  const pieces = [...Array.from({ length: 40 }, (_, index) => `A sentence of the answer, number ${index}.\n\n`), lastParagraph];
  await page.evaluate(async (texts) => {
    const source = (window as unknown as Sources).__eventSources!.find((candidate) => candidate.readyState === EventSource.OPEN)!;
    for (const text of texts) {
      source.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "assistant.delta", messageId: "answer-being-written", text }) }));
      await new Promise((done) => requestAnimationFrame(done));
    }
  }, pieces);
}

/** Ask through the app's API and wait for the whole answer. */
async function ask(request: APIRequestContext, projectId: string, text: string) {
  const asked = await request.post(`/api/projects/${projectId}/chat`, { data: { text } });
  expect(asked.status(), await asked.text()).toBe(202);
  await expect
    .poll(async () => ((await (await request.get(`/api/projects/${projectId}/state`)).json()) as { agent: { running: boolean } }).agent.running, { timeout: 90_000 })
    .toBe(false);
}

test("chat: a render's picture loads a small file; the transcript stays at its end while an answer is written, and where the user reads further up", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Long conversation" });
  for (let number = 1; number <= 20; number++) await ask(request, project.id, `Question number ${number}`); // answered at once: there are no views yet

  const loaded: string[] = [];
  page.on("request", (asked) => loaded.push(new URL(asked.url()).pathname));
  await watchEvents(page);
  const stateRead = page.waitForResponse((response) => response.url().endsWith(`/api/projects/${project.id}/state`));
  await page.goto(`${project.url}?phase=model`);
  await stateRead;
  const assistant = page.getByRole("complementary", { name: "Assistant" });
  await expect(assistant.getByText("Question number 20", { exact: true }), "a long conversation opens at its end").toBeInViewport();
  await expect(assistant.getByText("Question number 3", { exact: true }), "it is longer than its column").not.toBeInViewport();

  // A render arrives in the conversation with its picture.
  const upload = await request.post(`/api/projects/${project.id}/inputs`, {
    multipart: { file: { name: "street-side.jpg", mimeType: "image/jpeg", buffer: readFileSync(sampleViewPath("street-side.jpg")) }, kind: "snapshot" },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  await ask(request, project.id, "Make a photoreal render of my view.");
  const picture = assistant.getByRole("img", { name: /Street side/i });
  await expect(picture, "the conversation followed the new messages").toBeInViewport();
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth), { message: "the picture has loaded" }).toBeGreaterThan(0);
  // In Model nothing else shows a render at full size, so a request for its file would be this picture's.
  expect(loaded.filter((path) => path.includes("/files/renders/")), "the render's full-size file or its copy of the same size was loaded").toEqual([]);

  await writeAnswer(page, "The roof is darker now.");
  await expect(assistant.getByText("The roof is darker now.", { exact: true }), "the end of the answer stays in sight while it is written").toBeInViewport();

  // Further up, the reader keeps their place.
  const read = assistant.getByText("Question number 10", { exact: true });
  await assistant.getByText("The roof is darker now.", { exact: true }).hover();
  await expect(async () => {
    await page.mouse.wheel(0, -300);
    await expect(read).toBeInViewport({ timeout: 300 });
  }).toPass();
  await writeAnswer(page, "The windows are larger now.");
  await ask(request, project.id, "And the door?");
  await expect(assistant.getByText("And the door?", { exact: true })).toBeAttached();
  await expect(read, "what the user was reading is still in sight").toBeInViewport();
  await expect(assistant.getByText("And the door?", { exact: true }), "the new message waits at the end").not.toBeInViewport();
});

// Issue #124: the transcript lost its end when a piece of the answer arrived between the moment the
// transcript was moved to its end and the moment the page heard of that move. The server's events
// arrive at any time, so these tests hand the page its pieces at exactly that moment, every time.

const paragraph = (number: number) => `Paragraph ${number} of the answer. ${"The roof, the walls and the windows are described here at some length. ".repeat(6)}`;

/**
 * Events of the project, each arriving between two frames. With `mouseMoves`, the browser also looks up
 * what is under the mouse before it draws the next frame, as it does whenever the mouse moves: it then
 * works out where everything is while the transcript is only half-way to its new height.
 */
async function handBetweenFrames(page: Page, events: object[], mouseMoves = false) {
  await page.evaluate(async ({ all, mouseMoves }) => {
    const source = (window as unknown as Sources).__eventSources!.find((candidate) => candidate.readyState === EventSource.OPEN)!;
    for (const event of all) {
      await new Promise((done) => requestAnimationFrame(done));
      await new Promise((done) => {
        const afterTheFrame = new MessageChannel();
        afterTheFrame.port1.onmessage = done;
        afterTheFrame.port2.postMessage(null);
      });
      source.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(event) }));
      if (mouseMoves) {
        await new Promise((done) => {
          const afterTheChange = new MessageChannel();
          afterTheChange.port1.onmessage = done;
          afterTheChange.port2.postMessage(null);
        });
        document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      }
    }
  }, { all: events, mouseMoves });
}

/** Pieces of one answer, each a paragraph of its own. */
const writeBetweenFrames = (page: Page, pieces: string[]) =>
  handBetweenFrames(page, pieces.map((text) => ({ type: "assistant.delta", messageId: "answer-being-written", text: `${text}\n\n` })));

/** The server's word that the answer is complete: it is now a message like the others, followed by the line that closes the turn. */
async function finishAnswer(page: Page, projectId: string, pieces: string[], mouseMoves = false) {
  const message = (id: string, role: string, kind: string, data: object) => ({ type: "message.created", message: { id, projectId, role, kind, data, createdAt: 1_900_000_000_000 } });
  await handBetweenFrames(page, [
    message("answer-being-written", "assistant", "text", { text: pieces.join("\n\n") }),
    message("end-of-the-turn", "system", "result", { note: "That was the whole answer." }),
  ], mouseMoves);
}

/** A conversation longer than its column, open at its end. */
async function openLongConversation(page: Page, request: APIRequestContext) {
  const project = await seedProject(request, { title: "Long conversation" });
  for (let number = 1; number <= 20; number++) await ask(request, project.id, `Question number ${number}`);
  await watchEvents(page);
  const stateRead = page.waitForResponse((response) => response.url().endsWith(`/api/projects/${project.id}/state`));
  await page.goto(`${project.url}?phase=model`);
  await stateRead;
  const assistant = page.getByRole("complementary", { name: "Assistant" });
  await expect(assistant.getByText("Question number 20", { exact: true }), "a long conversation opens at its end").toBeInViewport();
  return { project, assistant };
}

/** Turn the mouse wheel over the transcript until `target` is in sight. */
async function scrollUntilInSight(page: Page, assistant: Locator, target: Locator, step: number) {
  await assistant.hover();
  await expect(async () => {
    await page.mouse.wheel(0, step);
    await expect(target).toBeInViewport({ timeout: 300 });
  }).toPass({ timeout: 60_000 });
}

test("chat: the end of an answer stays in sight when its pieces arrive between two frames, and when the answer is complete", async ({ page, request }) => {
  const { project, assistant } = await openLongConversation(page, request);
  const pieces = [...Array.from({ length: 12 }, (_, index) => paragraph(index + 1)), "The roof is darker now."];

  await writeBetweenFrames(page, pieces);
  await expect(assistant.getByText("The roof is darker now.", { exact: true }), "the end of the answer stays in sight while it is written").toBeInViewport({ timeout: 5_000 });

  await finishAnswer(page, project.id, pieces);
  await expect(assistant.getByText("That was the whole answer."), "the line that closes the turn is in sight").toBeInViewport({ timeout: 5_000 });
  await expect(assistant.getByText("The roof is darker now.", { exact: true }), "so is the end of the answer").toBeInViewport({ timeout: 5_000 });
});

test("chat: a reader who scrolls up while an answer is being written keeps their place (regression guard)", async ({ page, request }) => {
  const { assistant } = await openLongConversation(page, request);
  // Not the very first message: a piece written in the same frame as the turn of the wheel can leave the reader a line or two below the top.
  const read = assistant.getByText("Question number 6", { exact: true });
  await assistant.hover();

  // The answer goes on until the reader is at the top, however long that takes; one turn of the wheel brings them there.
  let written = 0;
  let reading = false;
  const writing = (async () => {
    while (!reading) await writeBetweenFrames(page, [`A sentence of the answer, number ${++written}.`]);
  })();
  await expect(assistant.getByText("A sentence of the answer, number 3.", { exact: true }), "the answer is being written").toBeAttached();
  await page.mouse.wheel(0, -1_000_000);
  await expect(read, "the reader has scrolled up").toBeInViewport();
  reading = true;
  await writing;
  await writeBetweenFrames(page, [paragraph(1), paragraph(2), "The windows are larger now."]);

  await expect(assistant.getByText("The windows are larger now.", { exact: true }), "the answer was written to its end").toBeAttached();
  await expect(read, "what the user was reading is still in sight").toBeInViewport();
  await expect(assistant.getByText("The windows are larger now.", { exact: true }), "the end of the answer waits further down").not.toBeInViewport();
});

test("chat: a reader who has scrolled up inside a long answer keeps their place when it is complete and the next one begins", async ({ page, request }) => {
  const { project, assistant } = await openLongConversation(page, request);
  const pieces = [...Array.from({ length: 12 }, (_, index) => paragraph(index + 1)), "The roof is darker now."];
  await writeBetweenFrames(page, pieces);
  await expect(assistant.getByText("The roof is darker now.", { exact: true })).toBeInViewport();
  const read = assistant.getByText(/^Paragraph 6 of the answer/);
  await assistant.hover();
  await page.mouse.wheel(0, -900);
  await expect(read, "the reader has scrolled up to the middle of the answer").toBeInViewport();

  await finishAnswer(page, project.id, pieces, true);
  await handBetweenFrames(page, [1, 2, 3].map((number) => ({ type: "assistant.delta", messageId: "next-answer", text: `A sentence of the next answer, number ${number}.\n\n` })));
  await expect(assistant.getByText("A sentence of the next answer, number 3.", { exact: true }), "the next answer is being written").toBeAttached();
  await expect(read, "what the user was reading is still in sight").toBeInViewport({ timeout: 5_000 });
  await expect(assistant.getByText("That was the whole answer."), "the line that closes the turn waits further down").not.toBeInViewport({ timeout: 5_000 });
});

test("chat: a reader who scrolls back to the end is followed again while the answer is written", async ({ page, request }) => {
  const { assistant } = await openLongConversation(page, request);
  await scrollUntilInSight(page, assistant, assistant.getByText("Question number 10", { exact: true }), -300);
  await writeBetweenFrames(page, [paragraph(1), paragraph(2), "The door is wider now."]);
  const end = assistant.getByText("The door is wider now.", { exact: true });
  await expect(end, "the reader is further up").not.toBeInViewport();

  await scrollUntilInSight(page, assistant, end, 5_000);
  await writeBetweenFrames(page, [...Array.from({ length: 12 }, (_, index) => paragraph(index + 3)), "The roof is darker now."]);
  await expect(assistant.getByText("The roof is darker now.", { exact: true }), "the end of the answer stays in sight again").toBeInViewport({ timeout: 5_000 });
});

test("chat: the end of an answer stays in sight while the user types a message of several lines", async ({ page, request }) => {
  const { assistant } = await openLongConversation(page, request);
  await writeBetweenFrames(page, ["The roof is darker now."]);
  const end = assistant.getByText("The roof is darker now.", { exact: true });
  await expect(end).toBeInViewport();

  await assistant.getByRole("textbox", { name: "Message to the assistant" }).fill(["Make the door", "wider,", "the windows", "larger", "and the walls", "white."].join("\n"));
  await expect(end, "the message box took its room from further up").toBeInViewport({ timeout: 5_000 });
});
