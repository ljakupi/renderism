// Issue #61: Deliver, each view's chosen render and its downloads. The decisions behind the page
// that need no browser are pure functions, tested here:
//
//   downloadNames(rows: readonly { title: string; version: number }[]): string[]      (lib/deliver.ts)
//
//     The file name a working-size download is saved under, for each row of the list, in the same
//     order: made from the view's name and the version number, lower case, words joined by
//     hyphens, no character a file system refuses, never empty, ending in "-v<version>.jpg".
//     "Street side", version 3 gives "street-side-v3.jpg". A name of only symbols (or nothing)
//     gives a usable fallback that still carries the version. Two rows whose names would give the
//     same file name get different file names; a row whose name is unique gets the plain name.
//
//   The Deliver tools in the rail (lib/phases.ts): Select, and one Download tool that saves the
//   selected row's file. Its use in the page is tested in e2e/deliver.spec.ts.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

// Nothing here needs the database, but should a module under test load @renderism/core, it must
// not open the real data folder.
const dir = mkdtempSync(join(tmpdir(), "renderism-deliver-"));
process.env.RENDERISM_DATA_DIR = dir;
// Loaded per test, so that while the module is missing each test fails on its own instead of the file not loading.
const deliver = import("../lib/deliver.ts");
deliver.catch(() => {});
const phases = import("../lib/phases.ts");
phases.catch(() => {});
after(() => rmSync(dir, { recursive: true, force: true }));

/** Characters Windows, macOS or Linux refuse in a file name, and control characters. */
const REFUSED = /[/\\:*?"<>|\u0000-\u001f\u007f]/;

/** A file name a person can keep: no refused character, no space, lower case, not hidden, and the version at the end. */
function assertUsable(name: string, version: number, what: string) {
  assert.equal(typeof name, "string", `${what}: a name`);
  assert.doesNotMatch(name, REFUSED, `${what}: "${name}" has a character a file system refuses`);
  assert.doesNotMatch(name, /\s/, `${what}: "${name}" has a space`);
  assert.equal(name, name.toLowerCase(), `${what}: "${name}" is not lower case`);
  assert.doesNotMatch(name, /^[.-]/, `${what}: "${name}" starts with a dot or a hyphen`);
  assert.match(name, new RegExp(`^[^-].*-v${version}\\.jpg$`), `${what}: "${name}" does not end in -v${version}.jpg after a name`);
}

const one = async (title: string, version: number) => {
  const { downloadNames } = await deliver;
  const names = downloadNames([{ title, version }]);
  assert.equal(names.length, 1, `one name for one row: ${JSON.stringify(names)}`);
  return names[0]!;
};

// ---------------------------------------------------------------------------------------------
// Criterion: a pure function gives the download name: "Street side", version 3 gives
// street-side-v3.jpg; a name of only symbols gives a usable fallback; two views with the same name
// get different file names.
// ---------------------------------------------------------------------------------------------

test('download name: "Street side", version 3, gives street-side-v3.jpg', async () => {
  assert.equal(await one("Street side", 3), "street-side-v3.jpg");
});

test("download name: the version number is the row's own, also past 9", async () => {
  assert.equal(await one("Street side", 1), "street-side-v1.jpg");
  assert.equal(await one("Street side", 12), "street-side-v12.jpg");
});

test("download name: capitals, spaces and punctuation become lower-case words joined by single hyphens", async () => {
  const name = await one("  Street side — North (dusk)!  ", 2);
  assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*-v2\.jpg$/, `"${name}" is lower-case words joined by single hyphens`);
  assert.match(name, /^street-side-north-dusk-v2\.jpg$/, `"${name}" keeps the words of the name, in order`);
});

test("download name: a name of only symbols gives a usable fallback that keeps the version", async () => {
  for (const title of ["!!! ???", "***", "///", "  ", "", "—", ".."]) {
    const name = await one(title, 4);
    assertUsable(name, 4, JSON.stringify(title));
    assert.ok(name.length > "-v4.jpg".length, `${JSON.stringify(title)}: "${name}" has a name before the version`);
  }
});

test("download name: a name that looks like a path or carries refused characters gives a plain file name", async () => {
  for (const title of ["../../etc/passwd", "Street: side", 'A "quoted" <view>', "back\\slash|pipe", "tab\tand\nnewline", ".hidden view"]) {
    assertUsable(await one(title, 1), 1, JSON.stringify(title));
  }
});

test("download name: a name in another script or with accents gives a usable name that keeps its words", async () => {
  const name = await one("Wohnzimmer Süd", 1);
  assertUsable(name, 1, "Wohnzimmer Süd");
  assert.ok(name.startsWith("wohnzimmer-"), `"${name}" keeps the first word`);
});

test("download names: one name per row, in the order of the rows", async () => {
  const { downloadNames } = await deliver;
  assert.deepEqual(
    downloadNames([{ title: "Street side", version: 3 }, { title: "From above", version: 1 }, { title: "Garden side", version: 2 }]),
    ["street-side-v3.jpg", "from-above-v1.jpg", "garden-side-v2.jpg"],
  );
  assert.deepEqual(downloadNames([]), []);
});

test("download names: two views with the same name and the same version get different file names, both usable", async () => {
  const { downloadNames } = await deliver;
  const names = downloadNames([{ title: "Street side", version: 3 }, { title: "Street side", version: 3 }]);
  assert.equal(names.length, 2);
  assert.notEqual(names[0], names[1], `two views named "Street side" share ${names[0]}`);
  for (const name of names) {
    assertUsable(name, 3, name);
    assert.ok(name.startsWith("street-side"), `"${name}" follows the view's name`);
  }
});

test("download names: names that differ only in case or punctuation, which would give the same file name, get different file names", async () => {
  const { downloadNames } = await deliver;
  const titles = ["Street side", "street side", "Street-side", "Street side!", "STREET  SIDE", "Street side"];
  const names = downloadNames(titles.map((title) => ({ title, version: 1 })));
  assert.equal(names.length, titles.length);
  assert.equal(new Set(names).size, names.length, `the names are not all different: ${names.join(", ")}`);
  for (const name of names) {
    assertUsable(name, 1, name);
    assert.ok(name.startsWith("street-side"), `"${name}" follows the view's name`);
  }
});

test("download names: a made-up difference never collides with another view's own name", async () => {
  const { downloadNames } = await deliver;
  // However duplicates are told apart, the result must not land on a name another row already has.
  const rows = [
    { title: "Street side", version: 1 }, { title: "Street side", version: 1 }, { title: "Street side", version: 1 },
    { title: "Street side 2", version: 1 }, { title: "Street side v1", version: 1 }, { title: "Street side 3", version: 1 },
  ];
  const names = downloadNames(rows);
  assert.equal(new Set(names).size, names.length, `the names are not all different: ${names.join(", ")}`);
});

test("download names: a name used once keeps its plain file name when other views share a name", async () => {
  const { downloadNames } = await deliver;
  const names = downloadNames([{ title: "Street side", version: 2 }, { title: "From above", version: 1 }, { title: "Street side", version: 2 }]);
  assert.equal(names[1], "from-above-v1.jpg");
  assert.equal(new Set(names).size, 3, names.join(", "));
});

test("download names: twenty views of one name, a 60-character name among them, all get different usable names", async () => {
  const { downloadNames } = await deliver;
  const long = "North-east corner seen from the far side of the canal by day"; // 60 characters
  assert.equal(long.length, 60);
  const rows = [...Array.from({ length: 19 }, () => ({ title: "View", version: 1 })), { title: long, version: 7 }];
  const names = downloadNames(rows);
  assert.equal(names.length, 20);
  assert.equal(new Set(names).size, 20, names.join(", "));
  names.slice(0, 19).forEach((name, i) => assertUsable(name, 1, `row ${i + 1}`));
  assertUsable(names[19]!, 7, "the 60-character name");
  assert.ok(names[19]!.startsWith("north-east-corner"), `"${names[19]}" follows the long name`);
});

test("download names: the same rows always give the same names (a pure function)", async () => {
  const { downloadNames } = await deliver;
  const rows = [{ title: "Street side", version: 3 }, { title: "Street side", version: 3 }, { title: "???", version: 1 }];
  assert.deepEqual(downloadNames(rows), downloadNames(rows.map((row) => ({ ...row }))));
});

// ---------------------------------------------------------------------------------------------
// Scope: the Deliver tools in the rail are Select and Download (the selected row).
// ---------------------------------------------------------------------------------------------

test("rail: Deliver has Select and exactly one Download tool, and the Download tool's key stands for it", async () => {
  const { phaseTools, toolForKey } = await phases;
  const tools = phaseTools("deliver");
  const names = tools.map((tool) => tool.name);
  assert.equal(names.filter((name) => /^select\b/i.test(name)).length, 1, `one Select tool in Deliver: ${names.join(", ")}`);
  const downloads = tools.filter((tool) => /^download\b/i.test(tool.name));
  assert.equal(downloads.length, 1, `one Download tool in Deliver: ${names.join(", ")}`);
  const download = downloads[0]!;
  assert.equal(download.kind, "action", "Download does its job once; it is not a mode");
  assert.doesNotMatch(download.name, /4k/i, "the rail's Download is not a way to make a 4K file (CLAUDE.md rule 2)");
  assert.equal(toolForKey("deliver", download.shortcut)?.id, download.id, `the key "${download.shortcut}" stands for ${download.name}`);
});
