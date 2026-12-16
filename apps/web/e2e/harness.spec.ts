// Issue #45: the harness itself. A seeded run that goes wrong must fail at once with its cause,
// not after the 90-second wait with a message that hides what happened.
// Issue #131: waiting for a turn waits for the one the click started, and a lost connection of a
// test's own request does not fail the test, while a request that changes something is never repeated.
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { expect, openRequests, seedProject, startTurn, test, waitForRenders } from "./support/harness.ts";

test("harness: waiting for renders fails at once, with the failed call, when a view cannot be rendered", async ({ request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"] });
  // A text file with an image name: the upload accepts it as a view, but it cannot be rendered.
  const upload = await request.post(`/api/projects/${project.id}/inputs`, {
    multipart: { file: { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("this is not an image") }, kind: "snapshot" },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  const chat = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);

  const started = Date.now();
  const failure = await waitForRenders(request, project.id, 2).then(() => undefined, (error: Error) => error);

  expect(failure, "waiting must fail: one of the two views cannot be rendered").toBeInstanceOf(Error);
  expect(failure?.message).toMatch(/render_view: /);
  expect(Date.now() - started, "it fails as soon as the call has failed, not at the timeout").toBeLessThan(30_000);
});

test("harness: waiting for renders fails at once, with the count, when the turn ends with fewer renders than expected", async ({ request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"] });
  const { views } = (await (await request.get(`/api/projects/${project.id}/state`)).json()) as { views: { id: string }[] };
  const leftOut = await request.patch(`/api/views/${views[1]!.id}`, { data: { included: false } });
  expect(leftOut.status(), await leftOut.text()).toBe(200);
  const chat = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);

  const started = Date.now();
  const failure = await waitForRenders(request, project.id, 2).then(() => undefined, (error: Error) => error);

  expect(failure?.message).toContain("The scripted agent finished with 1 of 2 renders (calls: set_brief: done, render_view: done).");
  expect(Date.now() - started, "it fails as soon as the turn has ended, not at the timeout").toBeLessThan(30_000);
});

/** Look, open and answering, with its button that starts the renders. */
async function openLook(page: Page, url: string) {
  const live = page.waitForRequest((asked) => asked.url().endsWith("/events"));
  await page.goto(`${url}?phase=look`);
  await live; // a click before that does nothing
  return page.getByRole("main").getByRole("button", { name: /create renders/i });
}

test("harness: after a click that starts a turn, waiting for renders waits for that turn, also when the click reaches the server late", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"] });
  const start = await openLook(page, project.url);
  await page.route(`**/api/projects/${project.id}/chat`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.continue();
  });

  await startTurn(page, project.id, () => start.click());
  await waitForRenders(request, project.id, 1);
});

test.describe("harness: a refused turn", () => {
  test.use({ allowedConsoleErrors: [/Failed to load resource.*409.*\/chat/] });

  test("harness: a click whose turn the server refuses fails at once, with the server's answer", async ({ page, request }) => {
    const project = await seedProject(request, { views: ["street-side.jpg"] });
    const start = await openLook(page, project.url);
    await page.route(`**/api/projects/${project.id}/chat`, (route) => route.fulfill({ status: 409, json: { error: "The project budget is used up." } }));

    const failure = await startTurn(page, project.id, () => start.click()).then(() => undefined, (error: Error) => error);

    expect(failure?.message).toMatch(/not started: 409 .*The project budget is used up\./);
  });
});

/** A server on this machine that closes the connection of every request `lost` picks, unanswered. Returns what reached it. */
async function unreliableServer(lost: (request: IncomingMessage, count: number) => boolean) {
  const received: string[] = [];
  const server = createServer((request, response) => {
    received.push(request.method!);
    if (lost(request, received.length)) request.socket.resetAndDestroy();
    else response.end("answered");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { received, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

test("harness: a read whose connection is lost is tried again, three times in all", async ({ playwright }) => {
  const twice = await unreliableServer((_request, count) => count <= 2);
  const always = await unreliableServer(() => true);
  const [first, second] = [await openRequests(playwright.request, twice.url), await openRequests(playwright.request, always.url)];
  try {
    expect(await (await first.get("/state")).text()).toBe("answered");
    expect(twice.received).toEqual(["GET", "GET", "GET"]);

    await expect(second.get("/state")).rejects.toThrow(/ECONNRESET/);
    expect(always.received, "it gives up").toEqual(["GET", "GET", "GET"]);
  } finally {
    await Promise.all([first.dispose(), second.dispose()]);
    twice.close();
    always.close();
  }
});

test("harness: a request that changes something is never repeated", async ({ playwright }) => {
  const server = await unreliableServer(() => true);
  const requests = await openRequests(playwright.request, server.url);
  try {
    for (const method of ["post", "put", "patch", "delete"] as const) await expect(requests[method]("/state"), method).rejects.toThrow(/ECONNRESET/);
    expect(server.received).toEqual(["POST", "PUT", "PATCH", "DELETE"]);
  } finally {
    await requests.dispose();
    server.close();
  }
});

test("harness: a connection the server has given up after an answer is not used for the next request", async ({ playwright }) => {
  const used = new Set<unknown>();
  const server = await unreliableServer(({ socket }) => {
    const givenUp = used.has(socket);
    used.add(socket);
    return givenUp;
  });
  const requests = await openRequests(playwright.request, server.url);
  try {
    expect(await (await requests.get("/state")).text()).toBe("answered");
    expect(await (await requests.post("/chat")).text()).toBe("answered");
    expect(server.received, "each was sent once").toEqual(["GET", "POST"]);
  } finally {
    await requests.dispose();
    server.close();
  }
});
