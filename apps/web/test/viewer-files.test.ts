// Issue #55 (W10 · Keep the app fast with many renders): "opening the viewer shows a first image
// within 150 ms and swaps in the sharper one without a jump", "the 4K file loaded only when the user
// zooms in". How fast it is, is measured by the performance check; which files it asks for is decided
// by a plain function, tested here. Contract, in apps/web/lib/viewer-files.ts:
//
//   viewerFiles(projectId: string, render: Artifact): { first: string; working: string; fourK: string | null }
//
//     Addresses in the app, in the order the viewer needs them:
//       first    a small file shown at once: the thumbnail of the render's browser copy, as its card
//                in the gallery loads it, in a size that keeps the render's own proportions (a
//                cropped one, such as "panel", would jump when the sharper one takes its place);
//       working  the render's browser copy, swapped in once it is decoded;
//       fourK    its 4K file, for when the user zooms in; null when it has none.
//
// That opening, zooming and comparing ask for the 4K file only once zoomed in stays with
// e2e/one-view.spec.ts ("4K: ...").
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Artifact } from "@renderism/core";
import { THUMBNAIL_SIZES } from "@renderism/render";

type Files = { first: string; working: string; fourK: string | null };
// Loaded per test, so that while the module is missing each test fails on its own instead of the file not loading.
const viewer = import("../lib/viewer-files.ts" as string) as Promise<{ viewerFiles: (projectId: string, render: Artifact) => Files }>;
viewer.catch(() => {});

const PROJECT = "project-0001";
const render = (meta: Record<string, unknown>): Artifact => ({
  id: "render-1", projectId: PROJECT, kind: "render", relPath: "renders/ab12cd34.png", label: "", jobId: null, createdAt: 1_800_000_000_000,
  meta: { source: "inputs/street-side.jpg", width: 1376, height: 768, ...meta },
});
const HIRES = { relPath: "renders/ab12cd34.4k.png", size: "4K", width: 5504, height: 3072 };

test("viewer: the first image is the gallery's small file of the render, at the render's own proportions", async () => {
  const { viewerFiles } = await viewer;
  const { first } = viewerFiles(PROJECT, render({ web: "renders/ab12cd34.web.jpg", hires: HIRES }));
  const [, size, path] = /^\/api\/projects\/project-0001\/thumbs\/([^/]+)\/(.+)$/.exec(first) ?? [];
  assert.equal(path, "renders/ab12cd34.web.jpg", `a thumbnail of the browser copy, not ${first}`);
  const uncropped = Object.entries(THUMBNAIL_SIZES).filter(([, box]) => "fit" in box && box.fit === "inside").map(([name]) => name);
  assert.ok(size && uncropped.includes(size), `"${size}" is not one of the sizes that keep the proportions: ${uncropped.join(", ")}`);
});

test("viewer: the sharper image is the render's browser copy, never its full-size PNG", async () => {
  const { viewerFiles } = await viewer;
  const expected = "/api/projects/project-0001/files/renders/ab12cd34.web.jpg";
  assert.equal(viewerFiles(PROJECT, render({ web: "renders/ab12cd34.web.jpg" })).working, expected);
  assert.equal(viewerFiles(PROJECT, render({ web: "renders/ab12cd34.web.jpg", hires: HIRES })).working, expected, "also when there is a 4K file");
  assert.equal(viewerFiles(PROJECT, render({})).working, expected, "also for an older render that does not name its browser copy");
});

test("viewer: the 4K file is a step of its own, and none is named for a version without one", async () => {
  const { viewerFiles } = await viewer;
  assert.equal(viewerFiles(PROJECT, render({ hires: HIRES })).fourK, "/api/projects/project-0001/files/renders/ab12cd34.4k.png");
  assert.equal(viewerFiles(PROJECT, render({})).fourK, null);
});
