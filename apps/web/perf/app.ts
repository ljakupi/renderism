// The app under measurement: a production build started as the browser tests start theirs
// (e2e/playwright.config.ts), with both stand-ins on, no keys, a temporary data folder and every
// outside connection of its Node code refused and logged. Nothing here can cost money.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(webDir, "../..");
const next = join(webDir, "node_modules/next/dist/bin/next");
const guard = pathToFileURL(join(webDir, "e2e/support/offline.mjs")).href;

/** How long the app may take to answer after it was started; a busy Mac needs a while. */
const START_LIMIT_MS = 120_000;

export type Workplace = { dir: string; dataDir: string; networkLog: string; env: NodeJS.ProcessEnv };

/** A temporary folder for the project's data, and the environment everything runs in. */
export function prepareWorkplace(): Workplace {
  const dir = mkdtempSync(join(tmpdir(), "renderism-perf-"));
  const dataDir = join(dir, "data");
  mkdirSync(dataDir);
  const networkLog = join(dir, "network.log");
  return {
    dir, dataDir, networkLog,
    env: {
      ...process.env,
      RENDERISM_DATA_DIR: dataDir,
      RENDERISM_STUB_IMAGE_MODEL: "1",
      RENDERISM_STUB_AGENT: "1",
      // Empty, not absent: an empty value is kept when the app loads .env.local.
      ANTHROPIC_API_KEY: "",
      GEMINI_API_KEY: "",
      GOOGLE_API_KEY: "",
      ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
      CLAUDE_CONFIG_DIR: join(dir, "claude-config"),
      NEXT_TELEMETRY_DISABLED: "1",
      RENDERISM_E2E_NET_LOG: networkLog,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${guard}`.trim(),
    },
  };
}

/** Runs a script to its end and returns what it printed; its own output explains a failure. */
function run(what: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): string {
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
  if (status !== 0) throw new Error(`${what} failed:\n${stdout}${stderr}`);
  return stdout;
}

export const buildApp = ({ env }: Workplace) => void run("The production build", [next, "build"], webDir, env);

export function seedHeavyProject({ env }: Workplace): string {
  const output = run("The seed script", [join(repoRoot, "evals/seed-heavy.ts")], repoRoot, env);
  const id = /^project ([a-z0-9-]+)$/m.exec(output)?.[1];
  if (!id) throw new Error(`The seed script named no project:\n${output}`);
  return id;
}

/** Starts the built app and waits until it answers. `stop` ends the process started here, and no other. */
export async function startApp({ env }: Workplace, port: number): Promise<{ url: string; stop: () => Promise<void> }> {
  const url = `http://127.0.0.1:${port}`;
  const app = spawn(process.execPath, [next, "start", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: webDir, env, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const stream of [app.stdout, app.stderr]) stream.on("data", (chunk: Buffer) => (said += chunk.toString()));
  const ended = new Promise<void>((done) => app.once("exit", () => done()));
  const stop = async () => {
    app.kill();
    await ended;
  };

  const deadline = Date.now() + START_LIMIT_MS;
  // "Ready" comes from this process, so another app on the port cannot be taken for it.
  while (!/Ready in/.test(said) || !(await answers(url))) {
    // A process ended by a signal has no exit code.
    if (app.exitCode !== null || app.signalCode !== null) throw new Error(`The app did not start (is port ${port} free?):\n${said}`);
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`The app did not answer on ${url} within ${START_LIMIT_MS / 1000} s:\n${said}`);
    }
    await new Promise((wait) => setTimeout(wait, 200));
  }
  return { url, stop };
}

const answers = (url: string) => fetch(url).then((response) => response.ok, () => false);

/** Hosts of the paid services (as in e2e/support/harness.ts). */
const PAID_SERVICE = /(^|\.)(anthropic\.com|claude\.ai|claude\.com|googleapis\.com|google\.com)$/i;
export const isPaidService = (host: string) => PAID_SERVICE.test(host);

/** The hosts outside this machine that the app, its build or the seed script tried to reach; all of them were refused. */
export function outsideConnections({ networkLog }: Workplace): string[] {
  const lines = existsSync(networkLog) ? readFileSync(networkLog, "utf8").split("\n") : [];
  if (!lines.some((line) => line.startsWith("loaded "))) throw new Error("The network guard was not loaded, so the check cannot say that nothing was paid for.");
  return [...new Set(lines.filter((line) => line.startsWith("connect ")).map((line) => line.slice("connect ".length)))];
}

/** Removes the small copies made so far, so that the next visit has to wait for them to be made again. */
export function removeThumbnails({ dataDir }: Workplace, projectId: string) {
  rmSync(join(dataDir, "projects", projectId, "thumbs"), { recursive: true, force: true });
}
