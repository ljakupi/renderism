// What every browser test imports instead of "@playwright/test".
//
// The app under test runs with the image model and the agent stubbed (see playwright.config.ts):
// a render is a tinted copy of its view, and "Create renders" runs a fixed sequence of tool calls
// (write the brief, render each view). Nothing costs money and nothing leaves this machine.
//
// Adding a test for a new interface criterion takes a few lines:
//
//   import { expect, seedProject, test } from "./support/harness.ts";
//
//   test("viewer: the chosen version is marked", async ({ page, request }) => {
//     const project = await seedProject(request, { views: ["car-park.jpg"], renders: true });
//     await page.goto(project.url);
//     ...
//   });
//
// Every test also checks, when it ends, that the app made no connection to Anthropic or Google.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base, expect, type APIRequestContext } from "@playwright/test";

export { expect };

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
/** The café fixture's two views (evals/fixtures/cafe/views). */
export const CAFE_VIEWS = ["car-park.jpg", "aerial.jpg"] as const;
export type CafeView = (typeof CAFE_VIEWS)[number];
export const cafeViewPath = (name: CafeView) => join(repoRoot, "evals", "fixtures", "cafe", "views", name);

const runDir = () => {
  const dir = process.env.RENDERISM_E2E_DIR;
  if (!dir) throw new Error("RENDERISM_E2E_DIR is not set: run the browser tests with `corepack pnpm --filter @renderism/web test:e2e`.");
  return dir;
};

/** Hosts of the paid services. A connection attempt to any of them fails the test. */
const PAID_SERVICE = /(^|\.)(anthropic\.com|claude\.ai|claude\.com|googleapis\.com|google\.com)$/i;

/** What the app's processes tried to reach outside this machine (all of it was refused). */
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
  /** Café views to upload as views of the design. Default: none. */
  views?: CafeView[];
  /** Run "Create renders" (the scripted agent) and wait until every view has its render. */
  renders?: boolean;
};
export type SeededProject = { id: string; url: string; title: string };

/**
 * Make a project through the app's own API, as the interface would: an existing design, with the
 * given café views uploaded, and optionally rendered by the scripted agent.
 */
export async function seedProject(request: APIRequestContext, options: SeedOptions = {}): Promise<SeededProject> {
  const title = options.title ?? `Café ${Date.now().toString(36)}`;
  const created = await request.post("/api/projects", { data: { title } });
  expect(created.status(), await created.text()).toBe(201);
  const { project } = (await created.json()) as { project: { id: string } };

  const mode = await request.patch(`/api/projects/${project.id}`, { data: { startMode: "existing" } });
  expect(mode.ok(), await mode.text()).toBe(true);

  for (const name of options.views ?? []) {
    const upload = await request.post(`/api/projects/${project.id}/inputs`, {
      multipart: { file: { name, mimeType: "image/jpeg", buffer: readFileSync(cafeViewPath(name)) }, kind: "snapshot" },
    });
    expect(upload.status(), await upload.text()).toBe(201);
  }

  if (options.renders) {
    const views = options.views ?? [];
    if (!views.length) throw new Error("seedProject: renders need at least one view");
    const chat = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
    expect(chat.status(), await chat.text()).toBe(202);
    await expect
      .poll(async () => {
        const state = (await (await request.get(`/api/projects/${project.id}/state`)).json()) as ProjectStateLike;
        const error = state.messages.find((m) => m.kind === "error");
        if (error) throw new Error(`The scripted agent failed: ${JSON.stringify(error.data)}`);
        const renders = state.artifacts.filter((a) => a.kind === "render").length;
        return !state.agent.running && renders >= views.length;
      }, { timeout: 90_000, message: "the scripted agent renders every view" })
      .toBe(true);
  }

  return { id: project.id, url: `/projects/${project.id}`, title };
}

type ProjectStateLike = {
  messages: { kind: string; data: unknown }[];
  artifacts: { kind: string }[];
  agent: { running: boolean };
};

/** Width and height of a PNG, read from its header. */
export function pngSize(bytes: Buffer): { width: number; height: number } {
  const signature = "89504e470d0a1a0a";
  if (bytes.length < 24 || bytes.subarray(0, 8).toString("hex") !== signature || bytes.subarray(12, 16).toString("latin1") !== "IHDR") {
    throw new Error("not a PNG file");
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const isLocal = (url: URL) => ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.protocol === "data:" || url.protocol === "blob:";

export const test = base.extend<{ staysOffline: void }>({
  staysOffline: [
    async ({ context }, use) => {
      // The browser stays on this machine too.
      await context.route((url) => !isLocal(url), (route) => route.abort("blockedbyclient"));
      await use();
      const seen = outsideConnections();
      expect(seen.guardLoaded, "the network guard is loaded into the app under test").toBe(true);
      expect(seen.hosts.filter((host) => PAID_SERVICE.test(host)), "the app tried to reach Anthropic or Google").toEqual([]);
    },
    { auto: true },
  ],
});
