---
paths:
  - "apps/web/**"
---

# The web app

Next.js 16 (App Router), React 19, Tailwind 4, no component or animation library. It is a working tool that architects keep open for hours, and it is going to hold a lot: 12 to 20 views, several versions of each, large images, a compare slider, a zoomable viewer, a chat that streams, live progress. **Speed in the browser is a requirement, not a polish step.**

## Structure
- Pages and layouts are server components. A file gets `"use client"` only when it needs state, effects or browser APIs, and as low in the tree as possible.
- Server-only helpers live in `lib/server.ts` and are never imported by a client file. Browser helpers live in `lib/client.ts`.
- Shared primitives are in `components/ui.tsx` (`Button`, `Modal`, `Badge`, `cx`, ...). Use them; add a primitive there when a pattern appears a second time. Colours, fonts and radii come from the tokens in `app/globals.css`, not literal values in components. What each token is for, the logo, the icons and the layout of a project screen are in `brand.md`; the page `/brand` shows them.
- A component file holds one feature. Split when a file passes about 300 lines or a component takes more than about seven props.
- API routes validate their input with `zod`, return `{ error }` with a plain sentence on failure, and never trust a path from the request.

## Performance: what to do by default
State and rendering
- Live project state arrives as events and is reduced in `lib/store.ts`. **An event must re-render only what it changed.** A streaming chat token must not re-render the gallery; a render's progress must not re-render the chat. Pass components the slice they need (or subscribe with a selector), keep object and array identities stable in the reducer when their content did not change, and never derive a new array inline in a parent's render to hand to a heavy child.
- Compute expensive derived data (grouping renders, sorting versions) once per change of its inputs.
- Text that streams is appended in its own small component; the rest of the message list does not re-render per token.
- Pointer-driven interaction (the compare slider, drawing a box, panning and zooming) does not go through React state on every move. Write a CSS variable or a transform on a ref inside `requestAnimationFrame`, and commit to state when the gesture ends.
- Lists that can grow without bound (chat, activity, versions) are windowed or paged once they pass about 100 rows; `content-visibility: auto` with `contain-intrinsic-size` is the first tool to try.
- Urgent updates (typing, dragging) stay urgent; wrap the non-urgent ones in `startTransition` or `useDeferredValue`.

Images (the heaviest thing on the page)
- Never load a larger file than the box needs: thumbnails in grids, the browser copy in the viewer, the 4K file only when the user zooms past what the browser copy can show.
- Every `<img>` has `width` and `height` (or an `aspect-ratio` box) from stored dimensions, so nothing moves when it loads. `loading="lazy"` and `decoding="async"` below the fold; the first visible images load eagerly.
- Files are served with long-lived immutable caching, so a changed image must have a new path, never the same path with new content.
- No CSS `filter`, `backdrop-filter`, large `box-shadow` or animated `clip-path` over a large image without measuring; they repaint the whole bitmap.
- Decode off the main thread (`img.decode()`) before swapping a visible image, so the swap does not jank.

Loading and bundle
- Code that most visits do not need (the viewer, the markup tool, the sign-off page) is loaded with `next/dynamic` when first opened.
- Import icons by name from `lucide-react`; no whole-library imports. No new client dependency without a reason and its size in the pull request.
- One `EventSource` per open project; it is closed on unmount and reconnects with a full state reset.

Motion
- Animate only `transform` and `opacity`. Short (150 to 250 ms) and only where it shows what changed. Nothing animates on a keyboard action or on something the user does dozens of times a session. Respect `prefers-reduced-motion`.

## Performance: how to know
- Do not optimise by feel. Measure in the production build (`corepack pnpm --filter @renderism/web build`, then `start`), on a heavy project, before and after: long tasks, layout shift, re-render counts (React Profiler), image bytes transferred.
- The `ui-performance` skill has the procedure. Issue #55 defines the budget and the heavy project.

## Accessibility and behaviour
- Everything works from the keyboard, with a visible focus ring. Dialogs trap focus, close on Escape and return focus to what opened them. Icon-only buttons have an accessible name.
- Every state is designed: loading, empty, error, partial, too much. Worst-case content is tried before a pull request (`break-ui`): very long file names, 20 views, 12 versions, a failed image, a panorama, a portrait image.
- No dead ends: a control that cannot work yet is absent or says why.

## Tests
- Logic that decides something (state, grouping, sorting, formatting, validation) lives in plain modules under `lib/` and is tested there, without a browser.
- A flow a user goes through gets one browser test that asserts on what happened. Nothing tests how a screen looks or how its HTML and CSS are built: no assertions on styles, sizes, positions, classes, attributes or the wording of labels (`testing.md`, "Tests cover what the app does, not how it looks").
- That makes the look a matter of building it right and reviewing it: follow `brand.md` exactly, look at the result in the running app, and expect the interface reviewer to block a departure from it.

## Wording
- For architects, in plain sentence-case English: "view", "render", "version", "look", "original". No internal names (job, artifact, structure score, token), no model or vendor names except where the user must act on them.
- A button says what happens ("Download 4K · about $0.11"). Anything that costs money says so before the click. Errors say what happened and what to do next.

## Design skills: which one when
An agent without the Skill tool (the implementer) reads `.claude/skills/<name>/SKILL.md` in the main checkout or its worktree and follows it by hand; `impeccable <word>` is `.claude/skills/impeccable/reference/<word>.md`.

| Situation | Use |
|---|---|
| A new screen or a visibly new component | `brand.md` and `/brand` for the look; `frontend-design` for composition and wording inside it; then `impeccable` (`craft-floor`, `layout`, `typeset`) |
| Reviewing or refining an existing screen | `impeccable critique`, `audit`, `polish`, `harden`, `clarify` |
| Adding or changing motion | `animate`; check with `review-animations` and `interrupt-ui` |
| Something feels slow or janky | `ui-performance` first, then `animation-performance`, `remove-animations` |
| Content jumps while loading | `fix-layout-shift` |
| Before any interface pull request | `break-ui` on the changed component, then `impeccable polish` |
| Interaction polish (press and hover states, popovers, the compare slider) | `emil-design-eng` |

These skills come from elsewhere (`.claude/THIRD_PARTY.md`). **Where they disagree with this file or `CLAUDE.md`, this project wins**, in particular:
- They assume phones first; this app is used on desktop screens. Check 1280 px and wider first, then narrower.
- Some name libraries (Motion, Base UI, Sonner, Playwright) or tell you to run `npm` or `npx`. Add nothing without the owner's agreement, and use `corepack pnpm`.
- Some push for more motion and bolder styling. This app is calm and image-first: the renders are the content, and the interface must not compete with or tint them.
- Some tell you to choose a fresh visual direction (palette, typefaces, layout) for each screen. The direction is already set, in `brand.md`; use those skills for craft inside it, not to change it.
- Some write files of their own (`DESIGN.md`, `PRODUCT.md`, plans, demo toggles). Write only what the issue asks for, and remove any test toggle before the pull request.
