# Phase 0 spikes

Throwaway scripts that answer the four risk questions in `docs/PLAN.md` before any product code is written. All output goes to `spikes/out/` (git-ignored).

## Setup

1. `corepack pnpm install` (repo root)
2. Copy `.env.example` to `.env.local` and fill in the keys.

## Run (from the repo root)

| # | Command | Needs | Question it answers |
|---|---|---|---|
| 0 | `corepack pnpm spike:blender` | Blender | Headless Blender builds a scene and renders base images, passes, a 360° equirect image and six cube faces |
| 1 | `corepack pnpm spike:render` | `GEMINI_API_KEY`, spike 0 | Does Nano Banana 3 keep geometry when finishing a base render? Does a reference image keep a second view consistent? 4K upscale |
| 1b | `cd spikes && node --env-file-if-exists=../.env.local 01b-reference-roles.ts A` (or `B`) | `GEMINI_API_KEY`, spike 1 | How to pass the approved hero as a reference: A = full frame with explicit roles (fails), B = material swatches (works). B also writes the `swatch_*.png` files spike 2 uses |
| 2 | `corepack pnpm spike:pano` | `GEMINI_API_KEY`, spikes 0 and 1b | Equirect vs cube faces for 360° nodes: seams, consistency |
| 3 | `corepack pnpm spike:video` | `HIGGSFIELD_API_KEY` (combined `KEY_ID:KEY_SECRET`, or key ID plus `HIGGSFIELD_API_SECRET`); uses spike 1 frames if present, else the Blender base frames | Start + end frame video: does the architecture stay stable? |
| 4 | `corepack pnpm spike:agent` | `ANTHROPIC_API_KEY`, spike 0 | Agent SDK custom tool → Blender → image back to Claude, in a loop |

| 5 | `cd spikes && node --env-file-if-exists=../.env.local 05-snapshot-style.ts AB` | `GEMINI_API_KEY`, your own images in `spikes/out/snap/` (`view1.jpg`, `view2.jpg`, `style1.webp`, `style2.jpg`) | A modelling-app screenshot straight to a render: A = written style only, B = style reference images passed whole; `C` renders the second view with material crops from the first |

Spikes 1–3 and 5 call paid APIs (a handful of images, one 5 s clip). Spike 4 is capped at $2.

The first Cycles render on a Mac compiles Metal kernels once (several minutes); later runs start immediately.

Results and go/no-go per spike: `docs/phase0-findings.md`.
