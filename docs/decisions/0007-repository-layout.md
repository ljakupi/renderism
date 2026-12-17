# 0007 · Repository layout: workers, generated contracts, verification and AI packages

**Status:** accepted, 2026-12-17

**Context.** The model route adds code in Python (Mitsuba, skppy) and Rust (ufbx), many new checks, and new AI calls. Today image helpers, the image-model client and the image comparisons live in `packages/render`, and one-off model calls live in `packages/agent`, which imports from `render`.

**Decision.**
- Processes in other languages go under `workers/` (`mitsuba`, `fbx`, `skp-metadata`), each with its own pinned environment; Rust crates are members of a root Cargo workspace. Their TypeScript clients stay in the package that uses them.
- `contracts/` holds JSON Schema generated from the zod schemas, never written by hand.
- `packages/images` (files and pixels), `packages/ai` (model clients) and `packages/verification` (all checks) are split out of `render` and `agent` (M21). Checks never import `render`, `ai` or `agent`.
- Not adopted: a `pipeline` package (orchestration stays in jobs and the agent), a separate GPU preview rasteriser, moving the SketchUp reader to `workers/`, empty sub-folders set up in advance, and a separate job runner app for now (worth its own issue once render times are measured).

**Consequences.** Full layout: `docs/architecture/model-route.md` §2. Folders inside a package appear when it grows, not before.
