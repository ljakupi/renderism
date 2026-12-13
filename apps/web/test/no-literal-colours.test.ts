// Issue #56, criterion: no file under apps/web/app or apps/web/components other than globals.css
// and icon.svg contains a literal colour (hex, rgb(, hsl(). Colours come from the tokens in
// globals.css (brand.md: "Use the token, never a literal colour in a component").
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const webDir = fileURLToPath(new URL("..", import.meta.url));
/** Files that hold text (fonts are binary and are not read). */
const TEXT = /\.(tsx?|jsx?|mjs|cjs|css|svg|html|json|md|txt)$/;
const ALLOWED = new Set([join("app", "globals.css"), join("app", "icon.svg")]);
/** #rgb, #rgba, #rrggbb, #rrggbbaa (not an HTML entity such as &#123;), rgb(, rgba(, hsl(, hsla(. */
const LITERAL_COLOUR = /(?<![&\w])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|(?<![a-z])rgba?\(|(?<![a-z])hsla?\(/gi;

function textFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return textFiles(path);
    return TEXT.test(name) ? [path] : [];
  });
}

test("regression guard: the colour detector sees literal colours (those of globals.css and each written form) and nothing else", () => {
  const css = readFileSync(join(webDir, "app", "globals.css"), "utf8");
  assert.ok((css.match(LITERAL_COLOUR) ?? []).length > 0, "globals.css defines the tokens with literal colours; the detector must see them");
  for (const literal of ['fill="#fff"', "bg-[#1530E0]", "#17181Ccc", "shadow-[0_0_0_1px_rgba(0,0,0,0.25)]", "color: rgb(0 0 0)", "hsl(220 80% 50%)", "hsla(0, 0%, 0%, 0.5)"]) {
    assert.ok(new RegExp(LITERAL_COLOUR.source, "i").test(literal), `the detector should see the colour in ${literal}`);
  }
  for (const other of ["&#123;", "issue #56", "color-mix(in srgb, var(--color-ink) 20%, transparent)", "bg-accent text-ink-soft"]) {
    assert.ok(!new RegExp(LITERAL_COLOUR.source, "i").test(other), `the detector should not see a colour in ${other}`);
  }
});

test("no file under app/ or components/ other than globals.css and icon.svg contains a literal colour (hex, rgb(, hsl()", () => {
  const files = ["app", "components"].flatMap((dir) => textFiles(join(webDir, dir)));
  assert.ok(files.some((file) => file.endsWith(join("components", "workspace.tsx"))), "the components are among the files read");
  const offending = files
    .map((file) => ({ file: relative(webDir, file), found: readFileSync(file, "utf8").match(LITERAL_COLOUR) ?? [] }))
    .filter(({ file, found }) => !ALLOWED.has(file) && found.length > 0)
    .map(({ file, found }) => `${file}: ${[...new Set(found)].join(", ")}`);
  assert.deepEqual(offending, [], "use a token from globals.css instead of these literal colours");
});
