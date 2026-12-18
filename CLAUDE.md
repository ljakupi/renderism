# Renderism

A single-user, local tool that turns a building design into photographs of it. An agent (Claude Agent SDK, `claude-opus-5-5`) runs two routes. The **model route** reads a SketchUp or Archicad FBX file into a 3D scene, has each view confirmed by the architect, renders it physically with Mitsuba 3, and lets an image model (Nano Banana 3) turn it into a photograph with the geometry locked. The **image route** renders from exported views and says what it cannot promise.

**Current focus: the model route, static renders only.** Accuracy first (geometry, camera, openings and materials the same in every view), then photographic realism. Phase 1 (milestone 5) makes accurate physical renders; Phase 2 (milestone 6) adds the AI photographic pass. No Blender on the model route; it is removed once nothing uses it. A project may be exteriors only, interiors only (one apartment in a building), or both; the two are independent and neither waits for the other. Video, the tour website, floor-plan reading, formats other than SketchUp and FBX, and the Archicad add-on are parked; do not build towards them. Roadmap: `docs/PLAN.md`. Layout and shared definitions of the model route: `docs/architecture/model-route.md`. Why: `docs/decisions/`. What exists and what was measured: `docs/STATUS.md`.

## Commands

pnpm is not on the PATH; always go through corepack. Node 24 runs `.ts` files directly, and imports carry the `.ts` extension.

| Task | Command |
|---|---|
| Install | `corepack pnpm install` |
| Install what reads a SketchUp file's sun and location, once per checkout | `cd workers/skp-metadata && uv sync --frozen` (without it imports go on and say it is missing) |
| Install the physical renderer, once | `cd workers/mitsuba && uv sync --frozen` (Mitsuba 3.9.1 in an environment of its own; without it the tests that start it skip themselves) |
| Type check everything | `corepack pnpm typecheck` |
| Unit tests | `corepack pnpm test` (the `packages/blender` tests start a real Blender) |
| Browser test of the whole flow | `corepack pnpm --filter @renderism/web test:e2e`: before every pull request that touches `apps/web`. It checks that the flows work, not how the screens look (rule 11). Free: image model and agent stubbed, no keys, temporary data folder; the app's own connections to outside hosts are refused and checked. It starts its own server on port 3245, so stop any `next dev` running in the same folder first. Once per machine, install its browser: `corepack pnpm --filter @renderism/web exec playwright install chromium` |
| One package's tests | `corepack pnpm --filter @renderism/render test` |
| Production build of the app | `corepack pnpm --filter @renderism/web build` |
| Run the app | `corepack pnpm dev`, then http://localhost:3100 (launch config `renderism-web` in `.claude/launch.json`) |
| Project from a fixture, free | `node evals/seed.ts sample-building` or `node evals/seed.ts modern-house` |
| Implement issues, test-first | `/implement-issue 5 29` or `/implement-issue G5 S1` (see "Working on an issue") |
| Check an issue's branch | `/verify-issue 5` |
| One real agent turn, paid | in `packages/agent`: `node --env-file-if-exists=../../.env.local scripts/try-turn.ts "<message>"` |

## Layout

| Path | Holds |
|---|---|
| `apps/web` | Next.js app: pages, API routes, server-sent events. Components in `components/`, server helpers in `lib/`, browser tests in `e2e/` (start from `e2e/support/harness.ts`) |
| `packages/core` | SQLite schema and migrations, projects, inputs, artifacts, job queue, approvals, cost ledger, events |
| `packages/images` | Image files and pixels with `sharp`: sizes, encoding, crops, web copies, thumbnails (`images.ts`, `pixels.ts`). Imports nothing of ours |
| `packages/ai` | Image model client (`nano-banana.ts`, its stand-in `image-model-stub.ts`), one-off model calls (`ask-model.ts`), the model id (`models.ts`) and what the model costs (`usage-cost.ts`) |
| `packages/verification` | Checks that compare images: moved camera (`camera.ts`, `framing.ts`), outlines and structure (`structure.ts`), colour across views (`consistency.ts`), check areas (`check-areas.ts`). Never imports `render` or `agent` |
| `packages/render` | Render prompt (`prompt.ts`), render jobs and the 4K delivery (`jobs.ts`), downloads and thumbnails |
| `packages/agent` | The agent: instructions (`prompt.ts`), tools (`tools.ts`), budget and audit hooks (`hooks.ts`), turn runner and cost accounting (`session.ts`) |
| `packages/blender` | Persistent headless Blender worker and its client; removed by M19, no new code depends on it |
| `packages/scene`, `fbx`, `physical`; `workers/`; `contracts/` | Added by the model-route issues; each one's place is fixed in `docs/architecture/model-route.md` §2. Put new code where that table says |
| `evals` | Fixtures (`fixtures/`), the seed script, and (as they are built) the benchmark runner, judge and results |
| `docs` | `PLAN.md`, `STATUS.md`, `architecture/` (layout and shared definitions), `decisions/` (why, one record per choice) |
| `.claude` | How Claude works here: coding standards by path (`rules/`), the agents of the test-first workflow (`agents/`), skills (`skills/`; third-party ones are listed in `THIRD_PARTY.md`), and the hook that keeps the implementer out of test files (`hooks/`) |
| `spikes` | Throwaway scripts from the first experiments; not maintained |
| `data/` | Local database, uploads and renders. Not in git |

## Rules

1. **Secrets.** Keys live in `.env.local`. Never read it aloud, print its values, or commit it. The owner enters keys themselves.
2. **Working size only.** Every render the code or the agent makes is `WORKING_SIZE` (1K, about 1400 px wide). The 4K version is made only by the user's "Download 4K" click (`deliveryVersion` in `packages/render/src/jobs.ts`). No tool, test, script or agent instruction may produce 4K on its own. Benchmark and research issues that need 4K say so explicitly and state the cost.
3. **Paid calls are stated before they run.** Anything that calls the image model or runs an agent turn costs money. Say what it will cost first, use the fixtures, and record what was spent in the pull request. Unit tests never make paid calls: stub the image model.
4. **Geometry comes from the source view or the model file, never from the image model.** The image model may only change how surfaces, light and stand-in objects look. A whole render of another view is never passed as a reference (the model copies its camera); pass crops.
5. **Same thing, same look, in every view.** Any new rendering feature has to keep the view map, the scene brief and reference crops working, or replace them with something stricter.
6. **No look-alike claims without the benchmark.** A change that is meant to make renders more photographic is judged on the benchmark set and signed off by the owner, not by one nice image.
7. **Report what was not achieved.** If an acceptance criterion is not met, say so in the pull request with the evidence. Do not weaken a criterion to pass it.
8. **The user-facing text of the app is for architects, not programmers.** Plain words, no internal names.
9. **Exterior and interior are independent.** No step, instruction, label or check may assume a project has exterior views, or interior ones. Each group has its own brief, look approval and renders.
10. **The tests run here, not on GitHub.** There are no checks on pull requests. `corepack pnpm typecheck` and `corepack pnpm test` must pass locally before a pull request is opened, and the pull request says so. A pull request that touches `apps/web` also needs `corepack pnpm --filter @renderism/web test:e2e` (the browser test of the whole flow) to pass.
11. **Tests cover what the app does, not how it looks.** Services, logic and functionality are tested. The look of the interface (colours, type, spacing, layout, icons, wording of labels) and its HTML and CSS are not tested by any kind of test. The look is still required: every interface change follows `.claude/rules/brand.md`, and the interface reviewer checks it in the running app before the pull request. The full rule is in `.claude/rules/testing.md`.

## Working on an issue

One issue, one branch, one pull request. The issue body is the specification. **All code is written test-first, and the tests and the code are written by different agents.** This is not optional.

The way to do it is **`/implement-issue <issues>`** (`.claude/skills/implement-issue`). It reads the issues, orders them by their "Depends on" sections, runs independent ones in parallel, each in its own worktree, and dependent or colliding ones one after the other. For each issue:

1. **RED.** A `test-writer` agent turns the acceptance criteria into tests, runs them and shows that they fail because the feature is missing. It writes no implementation. The tests are committed on their own.
2. **GREEN.** A different agent, `issue-implementer`, in a new session that has not seen the test writer's reasoning, implements the feature against those tests. It never changes a test: edits to test files are refused, and a gate compares them with the RED commit. A test it believes is wrong goes back to the test writer.
3. **Gates.** The orchestrator runs `tdd-gate.mjs` itself after each step: only tests in the RED commit and at least one failing for the right reason; then tests unchanged since RED, type check and every test passing.
4. **Review**, by agents that did not write the code and have not seen its authors' reasoning: `issue-verifier` (each acceptance criterion), `code-reviewer` (security and code quality, on every issue), and `ui-reviewer` for interface changes. Blocking findings are fixed and checked again, in three rounds at most; a critical finding still open after the third becomes a follow-up issue and the pull request is a draft.
5. **Pull request**, one per issue, with the record: acceptance criteria, RED and GREEN evidence, review verdicts, money spent. It asks before spending money.
6. **Merge and close out.** The open decisions are put to the owner interactively (`AskUserQuestion`), each with Claude's recommended answer first and why; then each ready pull request is merged (dependencies first), its issue closed, `main` updated, its worktree removed, and the follow-ups the owner accepted filed. A draft or a pull request waiting on a paid run or a sign-off is not merged.

Rules that hold for anyone working on an issue, by that command or by hand:

- Read the issue fully, and the issues it depends on. If the specification is wrong, incomplete or has criteria nobody could check, say so in the issue before anything is written.
- Read the files named under "Design notes" before changing them. The standards in `.claude/rules/` apply to the paths they name.
- Branch from `main` as `issue-<number>-<short-name>` (or from the branch of an unmerged issue it depends on).
- Never weaken a test or a criterion to pass it. What is not met is reported, with the evidence.
- Keep the change inside the issue's scope; anything else found becomes a proposed new issue.
- `corepack pnpm typecheck` and `corepack pnpm test` pass before the pull request; for a change to `apps/web`, `corepack pnpm --filter @renderism/web test:e2e` as well.
- Update `docs/STATUS.md` (what exists now, what was measured, known limits). Update `docs/PLAN.md` only if the issue changed the plan.

Research issues end in a written decision under `docs/`, with the evidence; they have nothing to write a failing test for, and are verified and reviewed instead. Code they leave behind is test-first like any other.

Interface work follows `.claude/rules/web-ui.md`, which also says which design skill to use when, and `.claude/rules/brand.md`, which sets how the app looks (colours, type, icons, logo, the layout of a project screen); the page `/brand` in the running app shows it. The app will hold many large images; speed in the browser is a requirement.

## Things that bite

- **Migrations** are an in-code array in `packages/core/src/db/client.ts`, tracked with `PRAGMA user_version`. After adding one, restart the dev server; a running server keeps the old database handle.
- **Tests** point the data folder at a temporary directory with `RENDERISM_DATA_DIR`. Do the same for any script that should not touch the real `data/`.
- **Agent cost** is computed in `session.ts` from token usage per reply, merged from the stream's start and end events. The SDK's `total_cost_usd` is a running total for the whole conversation, not the turn's cost.
- **Reference crops** under 100 px on a side are refused, and small ones are enlarged before they are sent.
- **The output's aspect ratio** follows the first image sent to the image model, which must be the source view.
- **Fully transparent glass** in a source view is easy for the image model to misplace.
- **Blender** is 5.3 with Python 3.13. Anything that must run inside it has to be pure Python or built for that version.
- **Mitsuba** is started by tests in `packages/physical/test` only. Everywhere else, switch on the stand-in with `RENDERISM_PHYSICAL_STUB=1`.
- **Third-party code** (parsers, add-ons) is pinned to an exact version and read before it is installed.
