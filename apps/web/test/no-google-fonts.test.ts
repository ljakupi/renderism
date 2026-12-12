// Issue #45, criterion "makes no network call to Anthropic or Google": the app must not fetch its
// fonts from Google. next/font/google downloads the font files from fonts.googleapis.com and
// fonts.gstatic.com when the dev server compiles a page with an empty cache (measured: four
// connections from the e2e's `next dev` on a cold .next). Those connections come from native code,
// which the browser test's network guard cannot see, so this test reads the app's source instead.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const webDir = fileURLToPath(new URL("..", import.meta.url));
const SOURCE = /\.(tsx?|mjs|cjs|jsx?|css)$/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return SOURCE.test(name) ? [path] : [];
  });
}

test("the app loads no fonts from Google: no module imports next/font/google or points at Google's font servers", () => {
  const files = [...["app", "components", "lib"].flatMap((dir) => sourceFiles(join(webDir, dir))), join(webDir, "next.config.ts")];
  assert.ok(files.some((file) => file.endsWith(join("app", "layout.tsx"))), "the app's layout is among the files read");
  const offending = files
    .filter((file) => /next\/font\/google|fonts\.googleapis\.com|fonts\.gstatic\.com/.test(readFileSync(file, "utf8")))
    .map((file) => relative(webDir, file));
  assert.deepEqual(offending, [], "these files load fonts from Google; serve the font from the app itself instead");
});
