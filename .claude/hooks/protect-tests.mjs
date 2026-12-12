#!/usr/bin/env node
// PreToolUse hook for the issue-implementer agent: refuses edits to test files.
// The implementer builds against tests written by someone else; changing a test to make it pass
// would defeat that. The gate script checks the same thing afterwards from git, so a change made
// some other way (a shell command) is still caught. Exit 2 blocks the call and shows the message.
import { isTestPath } from "./test-paths.mjs";

let raw = "";
for await (const chunk of process.stdin) raw += chunk;

let input;
try {
  input = JSON.parse(raw);
} catch {
  process.exit(0); // not a hook call we understand: do not get in the way
}

const tool = input?.tool_name ?? "";
const path = input?.tool_input?.file_path ?? input?.tool_input?.notebook_path ?? "";
if (!["Edit", "Write", "NotebookEdit", "MultiEdit"].includes(tool) || !path) process.exit(0);

if (isTestPath(path)) {
  console.error(
    `Blocked: ${path} is a test file, and the implementer does not change tests.\n` +
      "Make the code satisfy the test. If the test itself is wrong (it contradicts the issue, cannot pass for any " +
      "correct implementation, or tests something the issue does not ask for), stop and report `BLOCKED: test defect` " +
      "with the test name and your evidence; the test writer will correct it.",
  );
  process.exit(2);
}
process.exit(0);
