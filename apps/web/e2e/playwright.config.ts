// The browser test of the whole flow (issue #45): `corepack pnpm --filter @renderism/web test:e2e`.
// It starts the app on its own port, with a temporary data folder, the image model and the agent
// replaced by stubs, no API keys, and every outside connection of its Node code refused and logged
// (support/harness.ts says what that covers).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const e2eDir = dirname(fileURLToPath(import.meta.url));
const webDir = resolve(e2eDir, "..");

// Playwright loads this file in its runner and again in each worker; the runner makes the folder
// and the workers inherit it through the environment.
const given = process.env.RENDERISM_E2E_DIR;
const runDir = given || mkdtempSync(join(tmpdir(), "renderism-e2e-"));
if (!given) {
  process.env.RENDERISM_E2E_DIR = runDir;
  mkdirSync(join(runDir, "data"), { recursive: true });
  writeFileSync(join(runDir, "network.log"), "");
}
const port = Number(process.env.RENDERISM_E2E_PORT ?? 3245);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: e2eDir,
  testMatch: /.*\.spec\.ts$/,
  outputDir: join(runDir, "results"),
  // One app, one database: tests run one after another. Each makes its own project, so order does not matter.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 30_000 },
  // A folder made here is removed after a passing run and kept after a failure; one that was given is left alone.
  reporter: [["list"], ...(given ? [] : [["./support/run-folder.ts", { dir: runDir }] as [string, unknown]])],
  use: {
    baseURL,
    acceptDownloads: true,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `node ./node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port ${port}`,
    cwd: webDir,
    url: `${baseURL}/`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      RENDERISM_DATA_DIR: join(runDir, "data"),
      RENDERISM_STUB_IMAGE_MODEL: "1",
      RENDERISM_STUB_AGENT: "1",
      // Empty, not absent: an empty value is kept when the app loads .env.local, so real keys never
      // reach the app under test, whatever the shell or .env.local holds.
      ANTHROPIC_API_KEY: "",
      GEMINI_API_KEY: "",
      GOOGLE_API_KEY: "",
      // No Blender: an added SketchUp file would start one (issue #32). Tests with a real one are in packages/blender/test.
      BLENDER_BIN: join(runDir, "no-blender"),
      // Should a real agent start by mistake, it has nowhere to connect to and no login.
      ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
      CLAUDE_CONFIG_DIR: join(runDir, "claude-config"),
      NEXT_TELEMETRY_DISABLED: "1",
      RENDERISM_E2E_NET_LOG: join(runDir, "network.log"),
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${join(e2eDir, "support", "offline.mjs")}`.trim(),
    },
  },
});
