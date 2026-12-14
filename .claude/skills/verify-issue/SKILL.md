---
name: verify-issue
description: "Check an issue's branch or pull request independently of whoever implemented it: acceptance criteria one by one, security and code quality, the interface if it changed, and that the tests were not altered after they were written. Use before merging, after changes to a pull request, or when asked whether an issue is really done."
argument-hint: "<issue number or id> [branch]"
effort: medium
---

# Verify an issue

Issue (and optionally branch): **$ARGUMENTS**

1. Resolve the issue number (ids such as `G5` are the first word of the title: `gh issue list --state all --limit 200 --json number,title`). Find its branch: the second argument, or `git branch -a --list "*issue-<n>-*"`, or the head of its pull request (`gh pr list --state all --search "head:issue-<n>-"`). The base is the pull request's base, or `main`.
2. The branch must be checked out somewhere to be run. `git worktree list` shows whether a worktree already has it (normally `.claude/worktrees/issue-<n>`). If none has, add one without disturbing the main checkout: `git worktree add .claude/worktrees/verify-<n> <branch>` (remove it again at the end with `git worktree remove`, only if you created it and it is clean).
3. Find the RED commit: the last commit on the branch that touches only test files (`git log --format=%H --name-only <base>..<branch>`). Run the gate from the main checkout: `node .claude/skills/implement-issue/scripts/tdd-gate.mjs green <worktree> <red commit>`. It shows whether tests were changed after they were written and whether the type check and all tests pass. If the change touches `apps/web`, run the whole browser suite once yourself as well, before the reviewers start and with no copy of the app running in that worktree: `cd <worktree> && RENDERISM_E2E_PORT=<3500+n> corepack pnpm --filter @renderism/web test:e2e`. The reviewers do not run it. If the branch has no test-only commit, say so: the issue was not built test-first.
4. Start, in one message, as new agents given facts only (issue number, branch, base, RED commit, worktree path, port): `issue-verifier` (port `3300 + n`), `code-reviewer`, and, if the change touches `apps/web`, `ui-reviewer` (port `3400 + n`). Only one copy of the app can run in a worktree at a time, so when the `ui-reviewer` runs, the criteria to be shown in the app are its to check: say so in the verifier's brief, and that it starts no app. Do not tell them what you expect to find, and do not pass a model or an effort of your own: each agent's file under `.claude/agents/` sets them, and a value passed with the call would override it.
5. Relay the result: the gate's verdict, each acceptance criterion with its status and evidence, then blocking findings by reviewer. Do not fix anything here; `/implement-issue <n>` continues the issue.
6. If the owner asks for it, post the result as a comment on the pull request (`gh pr comment`). Not otherwise.

No paid calls are made by this skill. Criteria that need one are reported as "needs a paid run" with the cost the issue states.
