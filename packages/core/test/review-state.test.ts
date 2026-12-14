// Issue #41 (W3 · Per-view review state), the stored part. The state belongs to the view of the
// shot list (#39), not to a render file.
//
// The contract, exported from @renderism/core:
//
//   View gains two stored fields:
//     review: "approved" | "needs-changes" | null    the user's decision on the view's chosen render;
//                                                    null when there is none ("to review" once the
//                                                    view has a render, "not rendered" before)
//     reviewNote: string                             what needs changing; "" unless review is
//                                                    "needs-changes"
//
//   setViewReview(viewId: string, review: { review: "approved" } | { review: "needs-changes"; note: string }): View
//     Stores the decision and returns the view. The note is trimmed and must not be empty; a note
//     that is too long is refused with a message, never cut. Approving clears the note. A refused
//     change throws ShotListError with a sentence and changes nothing; so does an unknown view.
//     Every change emits { type: "views.updated", views } with the whole list, as #39's changes do,
//     so open pages update without a reload.
//
//   A new render of the view sets review back to null; that, and the routes and pure functions
//   that use these fields, are tested in apps/web (test/review-state.test.ts, test/needs-changes.test.ts).
//
// The migration that adds the stored fields is tested in migration-review-state.test.ts.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-review-state-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Review = "approved" | "needs-changes" | null;
type View = { id: string; projectId: string; relPath: string; name: string; included: boolean; review: Review; reviewNote: string };
type ReviewInput = { review: "approved" } | { review: "needs-changes"; note: string };
/** Typed here so that this file loads, and each test fails on its own, before the function exists. */
const reviewed = core as unknown as {
  listViews(projectId: string): View[];
  setViewReview?: (viewId: string, review: ReviewInput) => View;
  updateView(viewId: string, patch: { name?: string; included?: boolean }): View;
  reorderViews(projectId: string, viewIds: string[]): View[];
};
function setViewReview(viewId: string, review: ReviewInput): View {
  assert.equal(typeof reviewed.setViewReview, "function", "@renderism/core exports setViewReview");
  return reviewed.setViewReview!(viewId, review);
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const NOTE = "The neighbouring wall should be plain grey, with no joints.";
let renderCount = 0;

/** A project whose views each have one render, so each has a chosen render to decide on. */
function rendered(filenames = ["street-side.jpg", "from-above.jpg", "garden-side.jpg"]) {
  const projectId = core.createProject({ title: "Review state" }).id;
  for (const filename of filenames) core.saveInput(projectId, { filename, mime: "image/jpeg", bytes: JPEG, kind: "snapshot", size: { width: 1480, height: 740 } });
  const views = reviewed.listViews(projectId);
  for (const view of views) {
    renderCount += 1;
    core.addArtifact({ projectId, kind: "render", relPath: `renders/${renderCount.toString(16).padStart(8, "0")}.png`, label: view.name, meta: { source: view.relPath } });
  }
  return { projectId, views: () => reviewed.listViews(projectId) };
}
const byId = (views: View[], id: string) => views.find((view) => view.id === id)!;
const decisions = (views: View[]) => views.map((view) => [view.name, view.review, view.reviewNote]);

function eventsDuring(projectId: string, change: () => void): { type: string; views?: View[] }[] {
  const seen: { type: string; views?: View[] }[] = [];
  const stop = core.subscribe(projectId, (event) => seen.push(event as { type: string; views?: View[] }));
  try {
    change();
  } finally {
    stop();
  }
  return seen.filter((event) => event.type === "views.updated");
}

function assertRefused(change: () => unknown, what: string) {
  assert.throws(change, (error: unknown) => {
    assert.ok(error instanceof core.ShotListError, `${what}: refused with a ShotListError, not ${String(error)}`);
    assert.ok(error.message.trim().length > 10, `${what}: the refusal says why in a sentence`);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------
// Criterion: setting a state survives a reload.
// ---------------------------------------------------------------------------------------------

test("review: a rendered view nobody has decided on has no review and no note", () => {
  const { views } = rendered(["street-side.jpg", "from-above.jpg"]);
  assert.deepEqual(decisions(views()), [["Street side", null, ""], ["From above", null, ""]]);
});

test("review: approving a view stores it, returns the view, and survives a reload", () => {
  const { projectId, views } = rendered();
  const above = views()[1]!;
  const returned = setViewReview(above.id, { review: "approved" });
  assert.equal(returned.id, above.id);
  assert.equal(returned.review, "approved");
  assert.equal(returned.reviewNote, "");

  core.closeDb();
  assert.deepEqual(decisions(reviewed.listViews(projectId)), [["Street side", null, ""], ["From above", "approved", ""], ["Garden side", null, ""]], "only that view is approved, after a reload too");
});

test("review: needs changes is stored with its note, trimmed, and survives a reload", () => {
  const { projectId, views } = rendered();
  const street = views()[0]!;
  const returned = setViewReview(street.id, { review: "needs-changes", note: `  ${NOTE}\n` });
  assert.equal(returned.review, "needs-changes");
  assert.equal(returned.reviewNote, NOTE);

  core.closeDb();
  assert.deepEqual(decisions(reviewed.listViews(projectId)), [["Street side", "needs-changes", NOTE], ["From above", null, ""], ["Garden side", null, ""]]);
});

test("review: approving a view that needed changes clears its note; needs changes after approval replaces the approval", () => {
  const { views } = rendered();
  const street = views()[0]!;
  setViewReview(street.id, { review: "needs-changes", note: NOTE });
  setViewReview(street.id, { review: "approved" });
  assert.deepEqual(decisions([byId(views(), street.id)]), [["Street side", "approved", ""]]);

  setViewReview(street.id, { review: "needs-changes", note: "Make the garage door white, as in the model." });
  assert.deepEqual(decisions([byId(views(), street.id)]), [["Street side", "needs-changes", "Make the garage door white, as in the model."]]);
});

// ---------------------------------------------------------------------------------------------
// Scope: "needs changes" comes with a note. Refused changes change nothing (database.md: nothing
// is cut off silently).
// ---------------------------------------------------------------------------------------------

test("review: needs changes without a note, or with only spaces, is refused with a sentence and changes nothing", () => {
  const { views } = rendered();
  const street = views()[0]!;
  setViewReview(street.id, { review: "approved" });
  for (const note of ["", "   \n\t "]) {
    assertRefused(() => setViewReview(street.id, { review: "needs-changes", note }), `note ${JSON.stringify(note)}`);
    assert.deepEqual(decisions([byId(views(), street.id)]), [["Street side", "approved", ""]], `note ${JSON.stringify(note)}: the view is still approved`);
  }
});

test("review: a note too long to keep is refused, not cut; a long note within the limit is kept whole", () => {
  const { views } = rendered();
  const [street, above] = views() as [View, View];
  const long = `${"The render shows the wrong window frames on the second floor. ".repeat(32)}`.trim();
  assert.ok(long.length >= 1_900, "the long note is about two thousand characters");
  setViewReview(above.id, { review: "needs-changes", note: long });
  assert.equal(byId(views(), above.id).reviewNote, long, "a note of about two thousand characters is kept whole");

  assertRefused(() => setViewReview(street.id, { review: "needs-changes", note: "x".repeat(20_001) }), "a note of 20,001 characters");
  assert.deepEqual(decisions([byId(views(), street.id)]), [["Street side", null, ""]], "nothing was stored");
});

test("review: an unknown view is refused and nothing changes", () => {
  const { views } = rendered();
  const before = decisions(views());
  assertRefused(() => setViewReview("no-such-view-id", { review: "approved" }), "an unknown view");
  assert.deepEqual(decisions(views()), before);
});

// ---------------------------------------------------------------------------------------------
// State that the page shows changes through an event (database.md).
// ---------------------------------------------------------------------------------------------

test("review: approving and asking for changes each tell open pages the whole list, with the new decision", () => {
  const { projectId, views } = rendered();
  const above = views()[1]!;
  for (const [what, review] of [
    ["approved", { review: "approved" }],
    ["needs changes", { review: "needs-changes", note: NOTE }],
  ] as const) {
    const events = eventsDuring(projectId, () => setViewReview(above.id, review));
    assert.ok(events.length >= 1, `${what}: a views.updated event is emitted`);
    const sent = events.at(-1)!.views!;
    assert.deepEqual(sent.map((view) => view.id), views().map((view) => view.id), `${what}: the event holds the whole list, in its order`);
    assert.equal(byId(sent, above.id).review, review.review, `${what}: the event carries the decision`);
  }
});

// ---------------------------------------------------------------------------------------------
// Design note: the state belongs to the view (#39). It stays with the view whatever happens to
// the list around it.
// ---------------------------------------------------------------------------------------------

test("review: a view keeps its decision when it is renamed, moved, or left out and included again", () => {
  const { projectId, views } = rendered();
  const [street, above, garden] = views() as [View, View, View];
  setViewReview(street.id, { review: "approved" });
  setViewReview(garden.id, { review: "needs-changes", note: NOTE });

  reviewed.updateView(street.id, { name: "Main entrance" });
  reviewed.reorderViews(projectId, [garden.id, above.id, street.id]);
  reviewed.updateView(garden.id, { included: false });
  reviewed.updateView(garden.id, { included: true });

  assert.deepEqual(decisions(views()), [["Garden side", "needs-changes", NOTE], ["From above", null, ""], ["Main entrance", "approved", ""]]);
});
