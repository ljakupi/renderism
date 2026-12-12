# Renderify

A single-user, local tool that turns a building design into photographs of it: an agent (Claude Agent SDK, `claude-opus-5-5`) drives an image model (Nano Banana 3) and checks the results. Inputs are views exported from a modelling program (images) and SketchUp files.

**Current focus: static renders only.** They must be indistinguishable from photographs and consistent across views. Video, the tour website, floor-plan reading and other file formats are parked; do not build towards them. Roadmap: `docs/PLAN.md`. What exists and what was measured: `docs/STATUS.md`.

## Commands

pnpm is not on the PATH; always go through corepack. Node 24 runs `.ts` files directly, and imports carry the `.ts` extension.

| Task | Command |
|---|---|
| Install | `corepack pnpm install` |
| Type check everything | `corepack pnpm typecheck` |
| Unit tests | `corepack pnpm test` (the `packages/blender` tests start a real Blender) |
| One package's tests | `corepack pnpm --filter @renderify/render test` |
| Production build of the app | `corepack pnpm --filter @renderify/web build` |
| Run the app | `corepack pnpm dev`, then http://localhost:3100 (launch config `renderify-web` in `.claude/launch.json`) |
| Project from a fixture, free | `node evals/seed.ts cafe` or `node evals/seed.ts modern-house` |
| One real agent turn, paid | in `packages/agent`: `node --env-file-if-exists=../../.env.local scripts/try-turn.ts "<message>"` |

## Layout

| Path | Holds |
|---|---|
| `apps/web` | Next.js app: pages, API routes, server-sent events. Components in `components/`, server helpers in `lib/` |
| `packages/core` | SQLite schema and migrations, projects, inputs, artifacts, job queue, approvals, cost ledger, events |
| `packages/render` | Image handling (`images.ts`), image model client (`nano-banana.ts`), render prompt (`prompt.ts`), render jobs and the 4K delivery (`jobs.ts`) |
| `packages/agent` | The agent: instructions (`prompt.ts`), tools (`tools.ts`), budget and audit hooks (`hooks.ts`), turn runner and cost accounting (`session.ts`) |
| `packages/blender` | Persistent headless Blender worker and its client |
| `evals` | Fixtures (`fixtures/`), the seed script, and (as they are built) the benchmark runner, judge and results |
| `spikes` | Throwaway scripts from the first experiments; not maintained |
| `data/` | Local database, uploads and renders. Not in git |

## Rules

1. **Secrets.** Keys live in `.env.local`. Never read it aloud, print its values, or commit it. The owner enters keys themselves.
2. **Working size only.** Every render the code or the agent makes is `WORKING_SIZE` (1K, about 1400 px wide). The 4K version is made only by the user's "Download 4K" click (`deliveryVersion` in `packages/render/src/jobs.ts`). No tool, test, script or agent instruction may produce 4K on its own. Benchmark and research issues that need 4K say so explicitly and state the cost.
3. **Paid calls are stated before they run.** Anything that calls the image model or runs an agent turn costs money. Say what it will cost first, use the fixtures, and record what was spent in the pull request. Unit tests and CI never make paid calls: stub the image model.
4. **Geometry comes from the source view or the model file, never from the image model.** The image model may only change how surfaces, light and stand-in objects look. A whole render of another view is never passed as a reference (the model copies its camera); pass crops.
5. **Same thing, same look, in every view.** Any new rendering feature has to keep the view map, the scene brief and reference crops working, or replace them with something stricter.
6. **No look-alike claims without the benchmark.** A change that is meant to make renders more photographic is judged on the benchmark set and signed off by the owner, not by one nice image.
7. **Report what was not achieved.** If an acceptance criterion is not met, say so in the pull request with the evidence. Do not weaken a criterion to pass it.
8. **The user-facing text of the app is for architects, not programmers.** Plain words, no internal names.

## Working on an issue

One issue, one branch, one pull request. The issue body is the specification.

1. Read the issue fully, and the issues it depends on. If the specification is wrong or incomplete, say so in the issue before writing code.
2. Read the files named under "Design notes" before changing them.
3. Branch from `main` as `issue-<number>-<short-name>`.
4. Write tests for the acceptance criteria first where they can be tested without paid calls.
5. Implement. Keep the change inside the issue's scope; note anything else you find as a new issue.
6. Verify every acceptance criterion, in the app where it has a user-visible part. Run `corepack pnpm typecheck` and `corepack pnpm test`.
7. Update `docs/STATUS.md` (what exists now, what was measured, known limits). Update `docs/PLAN.md` only if the issue changed the plan.
8. Open the pull request with the template: each acceptance criterion ticked or explained, what was spent on paid calls, and `Closes #<number>`. The owner merges.

Research issues end in a written decision under `docs/`, with the evidence, instead of a feature.

## Things that bite

- **Migrations** are an in-code array in `packages/core/src/db/client.ts`, tracked with `PRAGMA user_version`. After adding one, restart the dev server; a running server keeps the old database handle.
- **Tests** point the data folder at a temporary directory with `RENDERIFY_DATA_DIR`. Do the same for any script that should not touch the real `data/`.
- **Agent cost** is computed in `session.ts` from token usage per reply, merged from the stream's start and end events. The SDK's `total_cost_usd` is a running total for the whole conversation, not the turn's cost.
- **Reference crops** under 100 px on a side are refused, and small ones are enlarged before they are sent.
- **The output's aspect ratio** follows the first image sent to the image model, which must be the source view.
- **Fully transparent glass** in a source view is easy for the image model to misplace.
- **Blender** is 5.3 with Python 3.13. Anything that must run inside it has to be pure Python or built for that version.
- **Third-party code** (parsers, add-ons) is pinned to an exact version and read before it is installed.
