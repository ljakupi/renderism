// What every browser test imports instead of "@playwright/test".
//
// The app under test runs with the image model and the agent stubbed (see playwright.config.ts):
// a render is a tinted copy of its view, and "Create renders" runs a fixed sequence of tool calls
// (write the brief, render each view). Nothing costs money.
//
// What the network guard covers (support/offline.mjs, loaded into every Node process of the app):
// the connections the app's Node code opens. One to another host is refused and logged; Next's dev
// server tries registry.npmjs.org once per run, and is refused. What it does not cover: connections
// opened by native code (Turbopack, for example fetching web fonts), which it neither sees nor
// refuses; the unit test apps/web/test/no-google-fonts.test.ts covers the one the app is known to
// make. The browser's own requests to other hosts are refused separately, by the fixture below.
//
// Adding a test for a new interface criterion takes a few lines:
//
//   import { expect, seedProject, test } from "./support/harness.ts";
//
//   test("viewer: the chosen version is marked", async ({ page, request }) => {
//     const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
//     await page.goto(project.url);
//     ...
//   });
//
// Every test also fails on an uncaught error or a console error in the page, and checks, when it
// ends, that the guard saw no attempt to reach Anthropic or Google.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base, expect, type APIRequest, type APIRequestContext, type Page } from "@playwright/test";

export { expect };

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
/** The two views of the sample-building fixture (evals/fixtures/sample-building/views), 1480 x 740 each. */
export const SAMPLE_VIEWS = ["street-side.jpg", "from-above.jpg"] as const;
export type SampleView = (typeof SAMPLE_VIEWS)[number];
export const sampleViewPath = (name: SampleView) => join(repoRoot, "evals", "fixtures", "sample-building", "views", name);

const runDir = () => {
  const dir = process.env.RENDERISM_E2E_DIR;
  if (!dir) throw new Error("RENDERISM_E2E_DIR is not set: run the browser tests with `corepack pnpm --filter @renderism/web test:e2e`.");
  return dir;
};

/** Hosts of the paid services. A connection attempt to any of them fails the test. */
const PAID_SERVICE = /(^|\.)(anthropic\.com|claude\.ai|claude\.com|googleapis\.com|google\.com)$/i;

/** What the app's Node code tried to reach outside this machine (all of it was refused). Native code is not seen. */
export function outsideConnections(): { guardLoaded: boolean; hosts: string[] } {
  const file = join(runDir(), "network.log");
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
  return {
    guardLoaded: lines.some((line) => line.startsWith("loaded ")),
    hosts: lines.filter((line) => line.startsWith("connect ")).map((line) => line.slice("connect ".length)),
  };
}

export type SeedOptions = {
  title?: string;
  /** Sample-building views to upload as views of the design. Default: none. */
  views?: SampleView[];
  /** Run "Create renders" (the scripted agent) and wait until every view has its render. */
  renders?: boolean;
};
export type SeededProject = { id: string; url: string; title: string };

/**
 * Make a project through the app's own API, as the interface would: an existing design, with the
 * given sample-building views uploaded, and optionally rendered by the scripted agent.
 */
export async function seedProject(request: APIRequestContext, options: SeedOptions = {}): Promise<SeededProject> {
  const title = options.title ?? `Project ${Date.now().toString(36)}`;
  const created = await request.post("/api/projects", { data: { title } });
  expect(created.status(), await created.text()).toBe(201);
  const { project } = (await created.json()) as { project: { id: string } };

  const mode = await request.patch(`/api/projects/${project.id}`, { data: { startMode: "existing" } });
  expect(mode.ok(), await mode.text()).toBe(true);

  for (const name of options.views ?? []) {
    const upload = await request.post(`/api/projects/${project.id}/inputs`, {
      multipart: { file: { name, mimeType: "image/jpeg", buffer: readFileSync(sampleViewPath(name)) }, kind: "snapshot" },
    });
    expect(upload.status(), await upload.text()).toBe(201);
  }

  if (options.renders) {
    const views = options.views ?? [];
    if (!views.length) throw new Error("seedProject: renders need at least one view");
    const chat = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
    expect(chat.status(), await chat.text()).toBe(202);
    await waitForRenders(request, project.id, views.length);
  }

  return { id: project.id, url: `/projects/${project.id}`, title };
}

type ProjectStateLike = {
  messages: { role: string; kind: string; data: { name?: string; status?: string; output?: string; text?: string } }[];
  artifacts: { kind: string }[];
  agent: { running: boolean };
};

/**
 * Do what starts a turn of the assistant in the page (`start`, usually a click), and wait until the
 * server has started it. Only then does the project's state say whether that turn is still running:
 * asked right after a click, it may still speak of the turn before, or of none (issue #131). Fails,
 * with the server's answer, when the turn is refused. Returns the message the page sent.
 */
export async function startTurn(page: Page, projectId: string, start: () => Promise<unknown>): Promise<unknown> {
  const answered = page.waitForResponse(
    (response) => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/projects/${projectId}/chat`,
    { timeout: 60_000 },
  );
  answered.catch(() => {}); // when `start` itself fails, that is the error to show
  await start();
  const response = await answered;
  if (response.status() !== 202) throw new Error(`The assistant's turn was not started: ${response.status()} ${await response.text()}`);
  return response.request().postDataJSON();
}

/**
 * Wait until the scripted agent has rendered `count` views. Fails at once, with the cause, when a
 * call in the transcript failed or the turn ended short, instead of waiting for the timeout. Call it
 * once the turn has started: after the chat route answered 202, or after `startTurn` for a click.
 */
export async function waitForRenders(request: APIRequestContext, projectId: string, count: number, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = (await (await request.get(`/api/projects/${projectId}/state`)).json()) as ProjectStateLike;
    const failed = state.messages.filter((m) => m.kind === "error" || (m.role === "tool" && m.data.status === "error"));
    if (failed.length) {
      const causes = failed.map((m) => (m.kind === "error" ? m.data.text : `${m.data.name}: ${m.data.output}`)).join("\n");
      throw new Error(`The scripted agent failed:\n${causes}`);
    }
    const renders = state.artifacts.filter((a) => a.kind === "render").length;
    if (renders >= count && !state.agent.running) return;
    if (!state.agent.running && renders < count) {
      const calls = state.messages.filter((m) => m.role === "tool").map((m) => `${m.data.name}: ${m.data.status}`).join(", ");
      throw new Error(`The scripted agent finished with ${renders} of ${count} renders (calls: ${calls || "none"}).`);
    }
    if (Date.now() > deadline) throw new Error(`The scripted agent did not render ${count} views within ${timeoutMs / 1000} s (${renders} so far).`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Width and height of a PNG, read from its header. */
export function pngSize(bytes: Buffer): { width: number; height: number } {
  const signature = "89504e470d0a1a0a";
  if (bytes.length < 24 || bytes.subarray(0, 8).toString("hex") !== signature || bytes.subarray(12, 16).toString("latin1") !== "IHDR") {
    throw new Error("not a PNG file");
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** How often a read is tried when its connection is lost: once, and twice more. */
const READ_ATTEMPTS = 3;

/**
 * The tests' own requests to the app (the `request` of a test), made so that a lost connection does
 * not fail a test that has nothing to do with it (issue #131).
 *
 * The cause: connections were kept open and used again. The server closes one that has been idle for
 * about 5 seconds. When it is busy for longer than that (the dev server compiling a page), a request sent
 * meanwhile waits unread, and once the server is free again it closes the "idle" connection first:
 * `read ECONNRESET`. So every request gets a connection of its own, which the server never counts as idle.
 *
 * Should a connection be lost all the same, a read (GET) is tried again, READ_ATTEMPTS times in all;
 * Playwright does this for ECONNRESET and for no other failure. A request that changes something is
 * never repeated: it may have been carried out before the connection was lost.
 */
export async function openRequests(requests: APIRequest, baseURL: string | undefined): Promise<APIRequestContext> {
  const request = await requests.newContext({ baseURL, extraHTTPHeaders: { connection: "close" } });
  const get = request.get.bind(request);
  request.get = (url, options) => get(url, { maxRetries: READ_ATTEMPTS - 1, ...options });
  return request;
}

const isLocal = (url: URL) => ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.protocol === "data:" || url.protocol === "blob:";

export const test = base.extend<{ staysOffline: void; allowedConsoleErrors: RegExp[] }>({
  /**
   * Console errors a test expects and accepts, matched against "console: <text> (<url>)". Default
   * none. Use it only for an error the specification itself calls for, scoped with test.use() to
   * the tests that need it (issue #56: the thumbnail of a file that is not an image answers 404).
   */
  allowedConsoleErrors: [[], { option: true }],
  request: async ({ playwright, baseURL }, use) => {
    const request = await openRequests(playwright.request, baseURL);
    await use(request);
    await request.dispose();
  },
  staysOffline: [
    async ({ context, allowedConsoleErrors }, use) => {
      // The browser stays on this machine too.
      await context.route((url) => !isLocal(url), (route) => route.abort("blockedbyclient"));
      const pageErrors: string[] = [];
      context.on("weberror", (error) => pageErrors.push(`uncaught: ${error.error().message}`));
      context.on("console", (message) => {
        if (message.type() === "error") pageErrors.push(`console: ${message.text()} (${message.location().url})`);
      });
      await use();
      expect(pageErrors.filter((error) => !allowedConsoleErrors.some((allowed) => allowed.test(error))), "the page logged errors").toEqual([]);
      const seen = outsideConnections();
      expect(seen.guardLoaded, "the network guard is loaded into the app under test").toBe(true);
      expect(seen.hosts.filter((host) => PAID_SERVICE.test(host)), "the app tried to reach Anthropic or Google").toEqual([]);
    },
    { auto: true },
  ],
});
