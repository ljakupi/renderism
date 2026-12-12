---
name: ui-performance
description: "Find out why the web app is slow or heavy in the browser and fix it with measurements (unnecessary re-renders, work per pointer move, oversized images, layout shift, long tasks, bundle weight). Use when a screen feels slow, before and after any change to the gallery, viewer, compare slider or chat, and for any interface pull request that adds a list or images."
argument-hint: "[screen or component]"
---

# Interface performance in this app

Target: **$ARGUMENTS** (if empty: the project page with its gallery, viewer and chat).

The standard is `.claude/rules/web-ui.md`. This skill is the procedure. The one rule above all: **measure, change one thing, measure again.** A change that does not move a number is reverted.

## 1. Set up something worth measuring
- Use the production build; development mode is several times slower and misleads: `corepack pnpm --filter @renderism/web build`, then `corepack pnpm --filter @renderism/web exec next start --hostname 127.0.0.1 --port <a free port, not 3100>`.
- Use a heavy project. If the seed script from issue #55 exists, use it (20 views, 6 versions each, long chat). Until then, `node evals/seed.ts sample-building` plus what you can add at no cost. Point `RENDERISM_DATA_DIR` at a scratch folder so the owner's projects are untouched. Make no paid call to get test data.
- Open the page in the browser pane at 1440 px wide.

## 2. Measure
Run these in the page (browser pane's JavaScript tool) and write the numbers down before changing anything.

- **Long tasks and layout shift** while you load, scroll the gallery, drag the compare slider, open the viewer:
  ```js
  window.__perf = { long: [], cls: 0 };
  new PerformanceObserver(l => l.getEntries().forEach(e => __perf.long.push(Math.round(e.duration)))).observe({ type: "longtask", buffered: true });
  new PerformanceObserver(l => l.getEntries().forEach(e => { if (!e.hadRecentInput) __perf.cls += e.value; })).observe({ type: "layout-shift", buffered: true });
  ```
  then read `__perf` after the interaction. Budget: no task over 50 ms during scroll or drag; layout shift 0.
- **Image weight versus need**:
  ```js
  [...document.images].map(i => ({ src: i.currentSrc.split("/").pop(), natural: i.naturalWidth, shown: Math.round(i.getBoundingClientRect().width * devicePixelRatio), ratio: +(i.naturalWidth / (i.getBoundingClientRect().width * devicePixelRatio)).toFixed(1) })).filter(x => x.ratio > 1.5)
  ```
  Anything listed is loading more pixels than it shows. Add `performance.getEntriesByType("resource")` for bytes transferred.
- **Re-renders**: with the React Profiler where available; otherwise put a temporary `console.count("<Component>")` in the suspected component, trigger an unrelated event (a chat token, a job progress update) and read the browser console. A heavy component that counts up on an event it does not show is the finding. Remove the counters afterwards.
- **Time to usable**: `performance.getEntriesByType("navigation")[0]` and the time until the first row of images has loaded.
- **Bundle**: the build output lists first-load JavaScript per route; note it before and after.

## 3. The usual causes here, in the order worth checking
1. **One reducer state for the whole project page** (`apps/web/lib/store.ts`, used in `components/workspace.tsx`): every event produces a new state object, and whatever takes the whole state re-renders. Pass slices, keep identities stable for unchanged parts, memoise the heavy children (gallery, viewer) on those slices, and keep streaming text in its own component.
2. **Derived data rebuilt on every render** (`groupRenders` in `components/renders.tsx`): compute it once per change of `artifacts` and `inputs`.
3. **Images larger than their box**: gallery cards and version strips showing the 2048 px browser copy. Add a thumbnail size next to `writeWebCopy` (`packages/render/src/images.ts`) and use it in grids.
4. **Missing dimensions** on images, so the page moves as they load: reserve the box from stored width and height. See the `fix-layout-shift` skill for the full catalogue of causes.
5. **Per-move React state** in the compare slider and any drag: move to a CSS variable or transform written in `requestAnimationFrame`, commit on release.
6. **Effects over large bitmaps** (`filter`, `backdrop-filter`, animated `clip-path`, big shadows): measure with and without; see the `animation-performance` skill.
7. **Unbounded lists** (chat, activity): `content-visibility: auto` first, windowing if that is not enough.
8. **Everything loaded up front**: the viewer and tools that open on demand belong behind `next/dynamic`.
9. **Event handling**: one `EventSource`, closed on unmount; events for other projects ignored; bursts of progress events coalesced to one update per frame.

## 4. Report
A small table: measure, before, after, budget. What was changed and which number each change moved. What is still over budget and why. If nothing needed changing, say that.

Do not add a dependency (a virtual list, a state library, a profiler) without the owner's agreement; the platform covers most of the above.
