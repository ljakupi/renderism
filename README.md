# Renderify

A single-user tool that turns a building design into consistent photoreal renders, and later short videos and an interactive tour. A project starts either from an existing design (views exported from ArchiCAD, SketchUp, Revit and the like, rendered directly) or from scratch (the agent builds a Blender scene first). Style reference images set the look. Renders are made at a small working size (about 1400 px wide) while the agent iterates; the 4K version of a render is made only when you press "Download 4K" on it. An agent (Claude Agent SDK, `claude-opus-5-5`) does the work; images come from Nano Banana 3.

- Plan and phases: [docs/PLAN.md](docs/PLAN.md)
- What the Phase 0 spikes found: [docs/phase0-findings.md](docs/phase0-findings.md)
- Status: [docs/STATUS.md](docs/STATUS.md)

## Run it

Needs Node 24+, Blender 5.x, an Anthropic API key and a Gemini API key (paid tier).

1. `corepack pnpm install`
2. Copy `.env.example` to `.env.local` and fill in the keys.
3. `corepack pnpm dev`, then open http://localhost:3100

The app listens on localhost only and has no login. Project data (database, uploads, scenes, previews) lives in `data/`, which is not in git.

## Layout

| Path | What it is |
|---|---|
| `apps/web` | Next.js app: UI, API routes, server-sent events |
| `packages/core` | SQLite schema, projects, uploads, job queue, events, approvals, cost ledger |
| `packages/render` | Photoreal rendering: image handling, Nano Banana 3 client, render prompt, structure check, render jobs |
| `packages/blender` | Persistent headless Blender worker (`worker/server.py`), its client and job types |
| `packages/agent` | Agent harness: system prompt, project tools, hooks, session runner |
| `spikes` | Phase 0 throwaway scripts |

## Checks

- `corepack pnpm test` runs the package tests (the Blender ones start a real Blender).
- `corepack pnpm typecheck` type-checks every package and the web app.
- `node --env-file-if-exists=../../.env.local scripts/try-turn.ts "<message>"` in `packages/agent` runs one real agent turn from the terminal (spends a few cents).
- `node --env-file-if-exists=../../.env.local scripts/try-existing.ts <folder>` in `packages/agent` runs the existing-design path on a folder of `view*.jpg` and `style*.*` images (spends about a dollar).
