---
paths:
  - "**/test/**"
  - "**/e2e/**"
  - "**/*.test.ts"
  - "evals/**"
---

# Tests

## Tests cover what the app does, not how it looks
This holds for every test in the repository, and it is the owner's decision.

**Tested**: services, logic and functionality. Functions that decide or compute something, API routes and what they refuse, what is stored, jobs, events, costs, files written, the request sent to the image model, the agent's tools and hooks. In the browser: only that a flow works from end to end (a view is added, a render is started and appears, a version is chosen, a file is downloaded).

**Not tested, by any kind of test**:
- colours, fonts, sizes, spacing, corners, shadows, icons;
- where something sits, how wide it is, what it lines up with, whether things overlap, how the page looks at a given width, whether something moves while loading;
- which HTML element, class name, style or attribute is used, including `aria-` attributes and tooltips;
- hover, focus and pressed looks, and motion;
- the exact wording of labels, headings and empty states;
- whether source files of the interface contain or avoid a particular class, colour or pattern.

**The look is not optional because it is not tested.** Following `.claude/rules/brand.md` and `.claude/rules/web-ui.md` is required of every interface change. The implementer builds to them, and the `ui-reviewer` checks the result in the running app; a departure from the brand is a blocking finding there. That review is the check, not a test.

How this is applied:
- **An acceptance criterion about the look, the layout or the markup is not turned into a test.** In the criteria map it is marked "reviewed in the app", and the interface reviewer and the verifier check it. This also holds where an issue written before this rule says "(browser)" beside such a criterion. It is not a weakened criterion: it is still checked, by review in the running app instead of an assertion.
- **A criterion with both parts is split.** "Choosing a phase changes the address and the canvas, and the current phase is marked" gives a test that the address and the content change; that it is marked is reviewed.
- **Logic behind the interface is tested as plain functions**, without a browser: reducers, grouping, sorting, formatting, validation, what state a view is in, what a file becomes when it is added.
- **Browser tests are few**: one per flow a user goes through that nothing below the browser can show, a handful per issue at most. They find things the way a user does (by role and name), act, and assert on what happened: the address, what the server stored, that the result is there. Never on style, size, position, attributes, or the number or kind of elements.
- **The whole browser suite is run once per issue**, before the pull request (`/implement-issue` does it). While working on an issue, run only the spec files of that issue: `RENDERISM_E2E_PORT=<port> corepack pnpm exec playwright test -c e2e/playwright.config.ts e2e/<file>.spec.ts` in `apps/web`. Each run needs its own port and no other copy of the app running in the same folder.
- **Existing tests of the excluded kinds** are left alone until an issue changes the screen they cover. The test writer of that issue then removes them instead of rewriting them, and lists each one removed in its report.
- A test that asserts on something in the "not tested" list is a finding for whoever reviews the tests, and goes back to the test writer to be removed.

## Tests come first, from a different hand
Every change to code is made test-first (`/implement-issue` runs it this way, and the same holds when working by hand):

1. **RED.** The tests are written from the issue's acceptance criteria before the feature exists, run, and seen to fail because the behaviour is missing, not because of a typo or a broken import. They are committed on their own, with no implementation in that commit.
2. **GREEN.** The implementation is written against those tests by someone who did not write them (a different agent in a new session). **Tests are not changed to make them pass.** A test believed to be wrong is reported and corrected by the test writer, judged against the issue, never against the implementation.
3. All tests and the type check pass, and the test files are identical to what they were at RED. `.claude/skills/implement-issue/scripts/tdd-gate.mjs` checks both steps from git.
4. The change is then reviewed for acceptance, security and code quality by reviewers who did not write it.

What counts as a test file is defined once, in `.claude/hooks/test-paths.mjs`: anything under a `test/` or `e2e/` folder, and `*.test.ts`.

## Writing them
- Runner: `node --test` with `node:assert/strict`. Tests for a new feature go in a new file named for the feature, `test/<feature>.test.ts`, in the package that owns it. Load the code under test with `await import(...)`, so a missing export gives a failing test rather than a file that cannot load.
- A good test would fail for a wrong implementation. Ask what wrong implementation would still pass it; if many would, tighten it. Test behaviour through the package's public surface and observable results, not internals; stub only at the boundary (image model, agent).
- Cover the boundaries, the refused cases and their messages, and that what must not change did not (a regression guard, named as one).
- Every test file points the data folder at a temporary directory **before** importing `@renderism/core`: `process.env.RENDERISM_DATA_DIR = mkdtempSync(...)`, then `await import(...)`. A test must never touch the real `data/`.
- **No paid call in any test.** The image model and the agent are stubbed. A test that needs a key is a script under `scripts/` or `evals/`, prints its cost first, and is not part of `corepack pnpm test`.
- Images for tests are generated in the test (`sharp` from an SVG, as in `packages/render/test/render.test.ts`) or are small committed fixtures under `test/fixtures/`. Known-good and known-bad real examples live in `evals/calibration/`; copy what a test needs, do not read from there at test time.
- Test the acceptance criterion, not the implementation: a criterion like "a third correction in a chain is refused" becomes one test with that name.
- A threshold or tolerance in the code has a test on each side of it, built from a real example where one exists.
- Tests that start Blender live in `packages/blender/test` only.
- A test that cannot run in some environment skips itself with a reason; it is not deleted.
- Seeds for anything random are fixed, so a failure can be repeated.
