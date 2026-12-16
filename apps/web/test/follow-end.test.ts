// Issue #124: whether the chat moves along with what is written at its end. A place is how far the
// transcript is scrolled (`top`) and how far it can be (`end`), in px; the reader is at the end when
// the two are the same.
import assert from "node:assert/strict";
import { test } from "node:test";

const { placeAfterScroll } = await import("../lib/follow-end.ts");

const atTheEnd = { following: true, top: 1000, end: 1000 };
const furtherUp = { following: false, top: 200, end: 1000 };

test("text that arrives before the scroll is reported does not stop the following, however much it is", () => {
  for (const written of [28, 59, 60, 168, 5000]) {
    assert.equal(placeAfterScroll(atTheEnd, { top: 1000, end: 1000 + written }).following, true, `${written} px written`);
  }
});

test("a small move up by the reader stops the following, also when text arrived with it", () => {
  for (const moved of [12, 59, 60, 300]) {
    assert.equal(placeAfterScroll(atTheEnd, { top: 1000 - moved, end: 1000 }).following, false, `${moved} px up`);
    assert.equal(placeAfterScroll(atTheEnd, { top: 1000 - moved, end: 1168 }).following, false, `${moved} px up while 168 px were written`);
  }
});

test("a reader who goes on up in small steps while text is written is not followed at any step", () => {
  let place = atTheEnd;
  for (const now of [{ top: 988, end: 1168 }, { top: 976, end: 1336 }, { top: 964, end: 1504 }]) {
    place = { ...placeAfterScroll(place, now), end: now.end };
    assert.equal(place.following, false, `at ${now.top} of ${now.end}`);
    assert.equal(place.top, now.top);
  }
});

test("a reader who comes back down is followed again from less than 60 px before the end", () => {
  assert.equal(placeAfterScroll(furtherUp, { top: 1000, end: 1000 }).following, true, "at the end");
  assert.equal(placeAfterScroll(furtherUp, { top: 941, end: 1000 }).following, true, "59 px before it");
  assert.equal(placeAfterScroll(furtherUp, { top: 940, end: 1000 }).following, false, "60 px before it");
  assert.equal(placeAfterScroll(furtherUp, { top: 500, end: 1000 }).following, false, "half-way");
});

test("a chat that became shorter keeps following a reader at its end, and not one who moved up from it", () => {
  assert.equal(placeAfterScroll(atTheEnd, { top: 400, end: 400 }).following, true, "moved by the browser to the new end");
  assert.equal(placeAfterScroll(atTheEnd, { top: 300, end: 400 }).following, false, "100 px above the new end");
});
