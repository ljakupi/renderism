// Shared helpers for the benchmark tests. No paid call anywhere: the image model and the agent are stubs.
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const evalsDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const repoRoot = resolve(evalsDir, "..");

// sharp is a dependency of @renderism/render; the evals package does not depend on it directly.
export const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");

/** A fixed clock for the run folder's date. */
export const NOW = new Date("2026-12-12T12:00:00Z");

// The temporary folders of this test file: removed when it passed, kept for inspection when it failed.
const madeFolders: string[] = [];
process.once("exit", (code) => {
  if (code === 0) for (const dir of madeFolders) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** A fresh temporary folder, removed when the test file has passed. */
export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  madeFolders.push(dir);
  return dir;
}

/**
 * Points the data folder at a fresh temporary directory, points the owner's local folder (in place of
 * evals/local) at an empty temporary one, removes any API key, and lets no test here start Blender (tests that
 * do are in packages/blender/test). Call before importing @renderism/core or anything under evals/.
 */
export function isolate(prefix: string): string {
  const dir = tempDir(prefix);
  process.env.RENDERISM_DATA_DIR = dir;
  process.env.RENDERISM_EVALS_LOCAL = tempDir(`${prefix}local-`);
  delete process.env.GEMINI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  process.env.BLENDER_BIN = join(dir, "no-blender");
  return dir;
}

export type StubImage = { data: string; mimeType: string; width: number; height: number };
export type StubCall = { texts: string[]; images: StubImage[]; size: string | undefined };

/**
 * A stand-in for the image model client (`generateImage(parts, opts)`): records every call and
 * answers with the PNG that `paint` makes for it.
 */
export function stubImageModel(paint: (call: StubCall, index: number) => Promise<Buffer>, onCall?: () => void) {
  const calls: StubCall[] = [];
  const generate = async (parts: any[], opts: { size?: string } = {}) => {
    onCall?.();
    const call: StubCall = {
      texts: parts.filter((p) => "text" in p).map((p) => p.text),
      images: parts.filter((p) => "image" in p).map((p) => p.image),
      size: opts.size,
    };
    calls.push(call);
    return { png: await paint(call, calls.length - 1), seconds: 12.5, usage: { stub: true } };
  };
  return { generate, calls };
}

/** Width of the stubbed renders: wider than the 1600 px limit for output images. */
export const STUB_WIDTH = 1700;

const aspectOf = (call: StubCall) => call.images[0]!.width / call.images[0]!.height;

/** A flat render in one colour, with the aspect ratio of the first image sent (the source view). */
export const solid = (call: StubCall, colour: string): Promise<Buffer> =>
  sharp({ create: { width: STUB_WIDTH, height: Math.round(STUB_WIDTH / aspectOf(call)), channels: 3, background: colour } }).png().toBuffer();

/** A render that is the source view itself, enlarged: a perfect structure match. */
export const copyOfSource = (call: StubCall): Promise<Buffer> =>
  sharp(Buffer.from(call.images[0]!.data, "base64")).resize({ width: STUB_WIDTH }).png().toBuffer();

/** Mean red, green and blue of an image (a path or a buffer). */
export async function meanColour(image: string | Buffer): Promise<[number, number, number]> {
  const stats = await sharp(image).stats();
  return [stats.channels[0].mean, stats.channels[1].mean, stats.channels[2].mean];
}
export const isRed = ([r, g, b]: number[]) => r! > 180 && g! < 80 && b! < 80;
export const isGreen = ([r, g, b]: number[]) => g! > 120 && r! < 80 && b! < 80;

export async function imageInfo(image: string | Buffer): Promise<{ width: number; height: number; format: string }> {
  const meta = await sharp(image).metadata();
  return { width: meta.width, height: meta.height, format: meta.format };
}

/** The `src` of every <img> in a page. */
export const imgSrcs = (html: string) => [...html.matchAll(/<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]!);

/** A page without its <script> elements: what the viewer can see or find in the markup. */
export const withoutScripts = (html: string) => html.replace(/<script\b[\s\S]*?<\/script>/gi, "");

/** The image an <img src> points at: decoded bytes for a data URI, else the file it names relative to `base`. */
export function imageFromSrc(src: string, base: string): { path?: string; bytes?: Buffer } {
  if (src.startsWith("data:")) return { bytes: Buffer.from(src.slice(src.indexOf(",") + 1), "base64") };
  return { path: resolve(base, decodeURI(src.split(/[?#]/)[0]!)) };
}

/** Every file under `dir`, relative path to contents. */
export function snapshot(dir: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else files.set(relative(dir, full), readFileSync(full));
    }
  };
  walk(dir);
  return files;
}

export const readRun = (dir: string) => JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
export const readIndex = (dir: string) => readFileSync(join(dir, "index.html"), "utf8");
export const headCommit = () => execFileSync("git", ["rev-parse", "HEAD"], { cwd: evalsDir, encoding: "utf8" }).trim();
export { existsSync };

/** A small seeded random source (mulberry32), so a shuffle can be repeated. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const approx = (actual: unknown, expected: number, what: string) => {
  if (typeof actual !== "number" || Math.abs(actual - expected) > 1e-9) throw new Error(`${what}: expected ${expected}, got ${JSON.stringify(actual)}`);
};

/**
 * Fills a folder that stands in for evals/local (the owner's views): the fixture `owner-house`, a copy of the
 * sample building (with `extraViews`, two more snapshots, so the fixture has four views), a brief and a list of
 * two views, `owner-street` (hero) and `owner-above`.
 */
export function ownerFolder(local: string, opts: { extraViews?: boolean } = {}): void {
  const fixture = join(local, "owner-house");
  cpSync(join(evalsDir, "fixtures", "sample-building"), fixture, { recursive: true });
  if (opts.extraViews) {
    copyFileSync(join(fixture, "views", "street-side.jpg"), join(fixture, "views", "garden-side.jpg"));
    copyFileSync(join(fixture, "views", "from-above.jpg"), join(fixture, "views", "courtyard.jpg"));
    const manifest = JSON.parse(readFileSync(join(fixture, "fixture.json"), "utf8"));
    manifest.inputs.push({ file: "views/garden-side.jpg", kind: "snapshot" }, { file: "views/courtyard.jpg", kind: "snapshot" });
    writeFileSync(join(fixture, "fixture.json"), JSON.stringify(manifest, null, 2));
  }
  mkdirSync(join(local, "briefs"), { recursive: true });
  writeFileSync(join(local, "briefs", "owner-house-exterior.json"), JSON.stringify({
    scene: "OWNER SCENE: a two-storey house in pale lime render with a dark zinc roof and oak window frames.",
    look: "OWNER LOOK: late afternoon, low sun from the left, soft shadows, natural colours.",
    views: {
      "owner-street": { viewNotes: "OWNER STREET NOTES: eye level from the street; the boundary wall runs across the foreground.", crops: [] },
      "owner-above": {
        viewNotes: "OWNER ABOVE NOTES: seen from above; the wing lies to the right of the main volume.",
        crops: [{ box: [0, 0.4, 0.5, 1], what: "boundary wall in grey brick with a flat coping, lower left of this frame" }],
      },
    },
  }, null, 2));
  writeFileSync(join(local, "benchmark.json"), JSON.stringify({
    views: [
      { id: "owner-street", fixture: "owner-house", source: "views/street-side.jpg", kind: "exterior", hero: true, brief: "owner-house-exterior.json" },
      { id: "owner-above", fixture: "owner-house", source: "views/from-above.jpg", kind: "exterior", hero: false, brief: "owner-house-exterior.json" },
    ],
  }, null, 2));
}
