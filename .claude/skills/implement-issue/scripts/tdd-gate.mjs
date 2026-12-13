#!/usr/bin/env node
// The mechanical gates of the test-first workflow. The orchestrator runs these itself and reads the
// result; it does not take an agent's word for RED, for untouched tests, or for GREEN.
//
//   node tdd-gate.mjs red   <worktree> <base>          after the test writer
//   node tdd-gate.mjs lock  <worktree> <red-commit>    any time after RED
//   node tdd-gate.mjs green <worktree> <red-commit>    after the implementer
//
// Exit 0 = gate passed, 1 = gate failed, 2 = wrong usage. Output is plain text for a person to read.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { isTestPath } = await import(join(here, "../../../hooks/test-paths.mjs"));

const [mode, worktreeArg, ref] = process.argv.slice(2);
if (!["red", "lock", "green"].includes(mode) || !worktreeArg || !ref) {
  console.error("usage: tdd-gate.mjs red <worktree> <base> | lock <worktree> <red-commit> | green <worktree> <red-commit>");
  process.exit(2);
}
const worktree = resolve(worktreeArg);
const git = (...args) => execFileSync("git", ["-C", worktree, ...args], { encoding: "utf8" }).trim();
const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);
const problems = [];
const fail = (message) => problems.push(message);

/** Files that differ between `from` and the working tree, including uncommitted and untracked ones. */
function changedSince(from) {
  const committed = lines(git("diff", "--name-only", `${from}...HEAD`));
  // Porcelain lines are "XY path": two status letters and a space, so the path starts at column 3.
  const status = execFileSync("git", ["-C", worktree, "status", "--porcelain"], { encoding: "utf8" });
  const uncommitted = status.split("\n").filter(Boolean).map((l) => l.slice(3).split(" -> ").pop());
  return { committed, uncommitted, all: [...new Set([...committed, ...uncommitted])] };
}

/** Every package folder that has a `test` script, with the test files in it. */
function testPackages() {
  // Package folders, relative to the worktree: everything under packages/ and apps/, plus top-level evals/.
  const rels = ["evals"];
  for (const group of ["packages", "apps"]) {
    const base = join(worktree, group);
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base)) rels.push(`${group}/${name}`);
  }
  const found = [];
  for (const rel of rels) {
    const dir = join(worktree, rel);
    const manifest = join(dir, "package.json");
    if (!existsSync(manifest)) continue;
    const script = JSON.parse(readFileSync(manifest, "utf8")).scripts?.test;
    const testDir = join(dir, "test");
    if (!script || !existsSync(testDir)) continue;
    const timeout = /--test-timeout=\d+/.exec(script)?.[0];
    const files = readdirSync(testDir).filter((f) => /\.test\.[cm]?[jt]s$/.test(f)).map((f) => `${rel}/test/${f}`);
    found.push({ dir, timeout, files });
  }
  return found;
}

/** Runs one test file and returns the names of its passing and failing top-level tests. */
function runFile(pkg, file) {
  const args = ["--test", "--test-reporter=tap", ...(pkg.timeout ? [pkg.timeout] : []), join(worktree, file)];
  const run = spawnSync("node", args, { cwd: pkg.dir, encoding: "utf8", env: { ...process.env, NODE_NO_WARNINGS: "1" } });
  const out = `${run.stdout ?? ""}`;
  const passed = [], failed = [];
  for (const line of out.split("\n")) {
    const m = /^(not ok|ok) \d+ - (.*?)(?: # (SKIP|TODO).*)?$/.exec(line);
    if (!m || m[3]) continue;
    (m[1] === "ok" ? passed : failed).push(m[2]);
  }
  // A file that does not even load reports nothing useful: count it as one failure, and say why.
  const loadError = run.status !== 0 && failed.length === 0 ? (run.stderr || out).trim().split("\n").slice(-6).join("\n") : "";
  return { passed, failed, loadError, status: run.status };
}

function checkLock(redCommit) {
  const { all } = changedSince(redCommit);
  const touched = all.filter(isTestPath);
  if (touched.length) fail(`Test files changed since RED (${redCommit.slice(0, 9)}); the implementer may not change tests:\n  ${touched.join("\n  ")}`);
  else console.log(`Tests unchanged since RED (${redCommit.slice(0, 9)}).`);
}

if (mode === "red") {
  const { committed, uncommitted } = changedSince(ref);
  if (uncommitted.length) fail(`Uncommitted changes; the test writer commits its tests before RED is checked:\n  ${uncommitted.join("\n  ")}`);
  if (!committed.length) fail("No changes since the base: no tests were written.");
  const notTests = committed.filter((f) => !isTestPath(f) && !/(^|\/)package\.json$/.test(f) && f !== "pnpm-lock.yaml");
  if (notTests.length) fail(`The RED commit contains files that are not tests; the test writer writes no implementation:\n  ${notTests.join("\n  ")}`);
  const manifests = committed.filter((f) => /(^|\/)package\.json$/.test(f) || f === "pnpm-lock.yaml");
  if (manifests.length) console.log(`Look at these by hand (only a test script or a test-only dependency is acceptable):\n  ${manifests.join("\n  ")}`);

  const changedTests = new Set(committed.filter(isTestPath));
  let newFailures = 0;
  for (const pkg of testPackages()) {
    for (const file of pkg.files) {
      const result = runFile(pkg, file);
      if (changedTests.has(file)) {
        console.log(`\n${file} (written or changed for this issue)`);
        for (const name of result.failed) console.log(`  RED   ${name}`);
        for (const name of result.passed) console.log(`  pass  ${name}   <- passes already: must be a named regression guard`);
        if (result.loadError) console.log(`  The file does not run at all:\n${result.loadError.replace(/^/gm, "    ")}`);
        if (result.loadError) fail(`${file} fails to load instead of failing its assertions. A test must fail because the behaviour is missing, not because the file cannot run.`);
        newFailures += result.failed.length;
      } else if (result.status !== 0) {
        fail(`${file} was not changed but now fails (${result.failed.join("; ") || "does not run"}). The new tests broke existing ones.`);
      }
    }
  }
  const outside = [...changedTests].filter((f) => /\.test\.[cm]?[jt]sx?$/.test(f) && !testPackages().some((p) => p.files.includes(f)));
  if (outside.length) fail(`These test files are not picked up by any package's test script, so nothing would ever run them:\n  ${outside.join("\n  ")}`);
  if (newFailures === 0) fail("No new test fails. RED needs at least one test that fails because the feature does not exist yet.");
  console.log(`\nRED commit: ${git("rev-parse", "HEAD")}`);
}

if (mode === "lock") checkLock(ref);

if (mode === "green") {
  checkLock(ref);
  if (lines(git("status", "--porcelain")).length) fail("Uncommitted changes; commit before GREEN is checked.");
  for (const [label, args] of [["type check", ["pnpm", "typecheck"]], ["tests", ["pnpm", "test"]]]) {
    const run = spawnSync("corepack", args, { cwd: worktree, encoding: "utf8" });
    const output = `${run.stdout ?? ""}${run.stderr ?? ""}`.trim().split("\n");
    // The lines that name what failed, then the end of the output for context.
    const named = output.filter((l) => /✖|not ok|error TS|AssertionError|ℹ fail [1-9]/.test(l)).slice(0, 25);
    if (run.status !== 0) fail(`The ${label} did not pass:\n${[...named, "...", ...output.slice(-6)].join("\n")}`);
    else console.log(`The ${label} passed.`);
  }
}

if (problems.length) {
  console.log(`\nGATE FAILED (${mode}):`);
  for (const p of problems) console.log(`- ${p}`);
  process.exit(1);
}
console.log(`\nGATE PASSED (${mode}).`);
