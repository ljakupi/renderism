# Speed of the project screen

The budget of issue #55, how it is checked, and what was measured on 2026-12-15 on an Apple M2 (8 cores).

## Run the check

```
corepack pnpm --filter @renderism/web test:perf
```

It builds the app, makes the heavy project in a temporary folder, visits it five times and ends with a failing exit code when an item is over its budget. It takes a couple of minutes and costs nothing: both stand-ins are on, the keys are empty, the network guard of the browser tests is loaded, and an attempt to reach a paid service fails the check. `--runs <n>` sets the number of visits, `--no-build` measures the build that is already there, `RENDERISM_PERF_PORT` changes the port (3455). It needs the browser of the browser tests.

Stop any other copy of the app running in the same folder first (`next dev`, `next start` or the browser tests): the check builds into `apps/web/.next`, which they use too.

It is run by hand, before and after a change to the gallery, the viewer, the compare slider or the chat. It is not part of `corepack pnpm test`.

The heavy project comes from `RENDERISM_DATA_DIR=<a folder> node evals/seed-heavy.ts`: 20 views with 6 versions each (drawn pictures with grain, browser copies of about 320 KB), ten 4K files, 300 chat messages and 200 tool events, 100 of them with a picture.

## Before and after

Twelve visits each, production build, taken in turns in groups of four (before, after, before, ...). The load average was 6 to 24 for "before" and 6 to 36 for "after": the Mac was never quite idle, and "after" had slightly more to compete with. Times are the middle figure with the range; the other items are the worst of all visits.

| Item | Budget | Before | After |
|---|---|---|---|
| Gallery usable after opening the project | 2,000 ms | 534 ms (406 to 699) | 514 ms (303 to 1,046) |
| Longest task while scrolling the gallery | 50 ms | none over 50 ms | none over 50 ms |
| Longest task while dragging the compare slider | 50 ms | none over 50 ms | none over 50 ms |
| First image in the viewer | 150 ms | **399 ms** (380 to 447) | 66 ms (64 to 82) |
| Layout shift when the sharper image comes in | 0 | 0 (there was one image only) | 0 |
| Layout shift while the gallery loads | 0 | 0 | 0 |
| Components rendered again outside the assistant's column, by the 25 events of a turn | 0 | **875** | 0 |
| Components rendered again outside the parts that show progress, by 14 progress events | 0 | **616** | 0 |
| Widest file of a gallery image, against its box | 2 times | 1.79 times | 1.79 times |

Every item is met. Three were not before; the gallery's own items already were, because its thumbnails and reserved boxes came with the Render phase (#59).

Also measured, without a budget:

| | Before | After |
|---|---|---|
| Image files loaded while the page opens | 32.5 MB | 0.37 MB |
| Gallery usable on a second opening | 350 ms | 282 ms |
| Render at working size in the viewer | 414 ms | 98 ms |
| Components rendered again in the assistant's column, per chat event | 1,514 | 3 |
| Work of the page for one word of an answer | 22 ms | 2.6 ms |

**On a very busy Mac the gallery goes over its budget.** Two runs of five visits, taken while other work pushed the load average to 27 to 179 and to 287 to 313, failed: the middle figure for the gallery was 2,007 and 2,609 ms, and the slowest visit took 10.9 seconds. The middle figure for the first image in the viewer was 116 and 111 ms, but one visit took 821. The budget was not changed for that; measure again when the Mac is calmer.

The table was measured before the last change to the code, which lets `views.updated` replace the shot list as it comes. Three visits after it (load 10 to 15) were within the budget on every item: gallery 311 ms, first image 67 ms, nothing rendered again outside.

## What each change moved

Except for the last row, these come from runs of three visits made between the changes, while other test suites ran (load 10 to 69). They say which change did it; the table above says how much.

| Change | Figure it moved |
|---|---|
| The live state is kept outside React and each part of the screen reads its own piece (`lib/live.ts`); a reset keeps what did not change (`lib/store.ts`); a message that did not change is not drawn again | Chat events 875 to 0, progress events 616 to 0, one word of an answer 22 to about 3 ms |
| One view's code is fetched while the page rests in Render (`components/one-view-on-demand.tsx`). Loaded on the click, React held back the view for 300 ms after showing its placeholder | First image about 360 to about 97 ms |
| One view starts with the tile's small file and swaps in the browser copy once it is decoded (`lib/viewer-files.ts`) | The first image comes about 30 ms before the sharp one |
| Pictures in the transcript load when they are scrolled to, as thumbnails | 32.5 to 0.37 MB on opening |
| Messages out of sight are not laid out (`content-visibility`) | At a load of 2 to 5, leaving out the first visit after the server started: gallery 366 to 501 ms without, 321 to 342 ms with; second opening 267 to 382 ms without, 231 to 250 ms with |

Not done, because nothing would have moved: the strip of versions (six per view) and the tiles (20) are not windowed, and no message is left out of the page.

## How it is measured

- **Browser**: Chromium as Chrome runs it (Playwright's, new headless mode), 1440 x 900 at two pixels per CSS pixel, with an empty profile for every visit.
- **Gallery usable**: from the start of the navigation until every tile in sight shows its picture. A tile asks for its picture only once the app has taken over the page, so it then also answers a click. **The thumbnails did not exist**: they are deleted before every visit, so the server makes them while the gallery waits. "A second opening" is with thumbnails made and in the browser's cache. The first visit after the server started is the slowest, up to about 2 seconds at a load of 14.
- **Longest task**: the browser's own report (`longtask`), which says nothing below 50 ms. The gallery is scrolled with the wheel to its end and back; the divider is dragged to both sides and back.
- **First image**: from the click on a tile until the frame after the picture is decoded, on a page whose viewer has not been opened before and that has been at rest for a second. A click within that first moment still has to wait for the viewer's code.
- **Layout shift**: every shift the browser reports, also those right after a click. For the swap in the viewer, a change of the picture's own box counts as well.
- **Components rendered again, in a production build**: React reports every commit to the hook its developer tools use, also in production. The check puts its own function there before the app starts, walks the tree of that commit and counts each component that did its work again and had been there before. Names are lost in a production build, so a component belongs to the part of the page its first element is in. The component that holds the whole screen counts as outside. The events are handed to the page's event stream as the server would send them; the render's first event, which changes the tile's state, is not counted.
- **Widest file**: the file's real width against the width of the `<img>` at the moment it loaded, for every file the gallery loaded.

## That the check fails when it should

Deliberate regression: the tiles load the browser copy instead of the thumbnail. Three visits, load 6 to 8, exit code 1:

```
  ok   galleryUsableMs            290.9 (at most 2000)
  ok   scrollLongestTaskMs        0 (at most 50)
  ok   compareLongestTaskMs       0 (at most 50)
  ok   viewerFirstImageMs         97.3 (at most 150)
  ok   viewerSwapShift            0 (at most 0)
  ok   galleryLayoutShift         0 (at most 0)
  ok   chatEventStrayRenders      0 (at most 0)
  ok   progressEventStrayRenders  0 (at most 0)
  OVER galleryImages              6.3661 (at most 2)
The app is over its performance budget.
```

Without it, five visits, load 6 to 27, exit code 0:

```
  ok   galleryUsableMs            505 (at most 2000)
  ok   scrollLongestTaskMs        0 (at most 50)
  ok   compareLongestTaskMs       0 (at most 50)
  ok   viewerFirstImageMs         72.8 (at most 150)
  ok   viewerSwapShift            0 (at most 0)
  ok   galleryLayoutShift         0 (at most 0)
  ok   chatEventStrayRenders      0 (at most 0)
  ok   progressEventStrayRenders  0 (at most 0)
  ok   galleryImages              1.7857 (at most 2)
The app is within its performance budget.
```
