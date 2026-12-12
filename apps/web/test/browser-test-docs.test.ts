// Issue #45: CLAUDE.md names the browser test command and says when to run it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const claudeMd = readFileSync(new URL("../../../CLAUDE.md", import.meta.url), "utf8");
const COMMAND = "corepack pnpm --filter @renderism/web test:e2e";

test("CLAUDE.md names the command of the browser test", () => {
  assert.ok(claudeMd.includes(COMMAND), `CLAUDE.md should contain \`${COMMAND}\``);
});

test("CLAUDE.md says when to run it: before a pull request that touches apps/web", () => {
  const lines = claudeMd.split("\n").filter((line) => line.includes("test:e2e"));
  assert.ok(
    lines.some((line) => /pull request/i.test(line) && line.includes("apps/web")),
    `one line that names test:e2e should say it runs before a pull request that touches apps/web; lines naming it:\n${lines.join("\n") || "(none)"}`,
  );
});
