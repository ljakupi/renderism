// Issue #114 (W24 · Draw on an uploaded view): the logic behind drawing, without a browser. #42 (marks
// on a render) is to use the same. The shapes are those of packages/core/test/support/marks.ts.
//
//   apps/web/lib/marks.ts
//   toFraction({ x, y }, frame: { left, top, width, height }): Point   a place on the screen as fractions of
//     the picture, `frame` being the picture's box on the screen now; outside it, the nearest edge.
//   toFrame(point, { width, height }): { x, y }   where that is in a picture shown at this size, in pixels.
//   moveMark(mark, [right, down]): mark   moved by fractions of the picture, in one piece: at an edge it stops.
//   simplifyStroke(points): Point[]       a freehand stroke with no more points than a mark may have
//     (MAX_MARK_POINTS), from its first to its last, staying on the line that was drawn.
//   startEditing(marks), edit(editing, marks), undo(editing): the marks of a view while they are edited.
//     `.marks` are the marks now; each undo takes the last edit back, and with none left changes nothing.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { mark, marksOf, type MarkInput, type Point } from "../../../packages/core/test/support/marks.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-web-marks-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Editing = { marks: MarkInput[] };
type Marks = {
  toFraction(at: { x: number; y: number }, frame: { left: number; top: number; width: number; height: number }): Point;
  toFrame(point: Point, frame: { width: number; height: number }): { x: number; y: number };
  moveMark(mark: MarkInput, by: Point): MarkInput;
  simplifyStroke(points: Point[]): Point[];
  startEditing(marks: MarkInput[]): Editing;
  edit(editing: Editing, marks: MarkInput[]): Editing;
  undo(editing: Editing): Editing;
};
const file = "../lib/marks.ts";
const lib = () => import(file) as Promise<Marks>;
const assertNear = (actual: readonly number[], expected: readonly number[], what = "") => {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]!) < 1e-6, `${what} ${actual} is not ${expected}`));
};

test("positions hold at any display size: the same spot of the picture is the same fraction, however large and wherever it is shown", async () => {
  const { toFraction, toFrame } = await lib();
  for (const frame of [
    { left: 0, top: 0, width: 1480, height: 740 }, { left: 312.5, top: 96, width: 370, height: 185 }, { left: -900, top: -420, width: 5920, height: 2960 }, { left: 10, top: 20, width: 300, height: 900 },
  ]) {
    assertNear(toFraction({ x: frame.left + frame.width * 0.25, y: frame.top + frame.height * 0.8 }, frame), [0.25, 0.8]);
    const { x, y } = toFrame([0.25, 0.8], frame);
    assertNear([x, y], [frame.width * 0.25, frame.height * 0.8]);
    assertNear(toFraction({ x: frame.left + x, y: frame.top + y }, frame), [0.25, 0.8], "there and back");
  }
});

test("a pointer that leaves the picture draws along its edge", async () => {
  const { toFraction } = await lib();
  const frame = { left: 100, top: 50, width: 400, height: 200 };
  assertNear(toFraction({ x: 20, y: 150 }, frame), [0, 0.5]);
  assertNear(toFraction({ x: 900, y: 900 }, frame), [1, 1]);
  assertNear(toFraction({ x: 300, y: 0 }, frame), [0.5, 0]);
});

test("a mark is moved in one piece, keeps everything else, and stops at the edge without losing its shape", async () => {
  const { moveMark } = await lib();
  const path = mark("path", "line", [[0.2, 0.5], [0.4, 0.7]], { kind: "change", note: "gravel" });
  const moved = moveMark(path, [0.1, -0.2]);
  assertNear(moved.points.flat(), [0.3, 0.3, 0.5, 0.5]);
  assert.deepEqual({ ...moved, points: path.points }, path);
  assertNear(moveMark(path, [0.9, 0.9]).points.flat(), [0.8, 0.8, 1, 1], "at the right and bottom edges");
  assertNear(moveMark(path, [-0.5, 0]).points.flat(), [0, 0.5, 0.2, 0.7], "at the left edge");
  assert.deepEqual(path.points, [[0.2, 0.5], [0.4, 0.7]], "the mark given is not changed");
});

test("a long freehand stroke is stored with the points a mark may have, from its start to its end, and stays on the line drawn", async () => {
  const { simplifyStroke } = await lib();
  const curve = (t: number): Point => [0.1 + 0.8 * t, 0.5 + 0.3 * Math.sin(t * Math.PI * 2)];
  const stroke = Array.from({ length: 6000 }, (_, i) => curve(i / 5999));
  const kept = simplifyStroke(stroke);
  assert.ok(kept.length >= 2 && kept.length <= marksOf(core).MAX_MARK_POINTS, `${kept.length} points`);
  assert.deepEqual([kept[0], kept.at(-1)], [stroke[0], stroke.at(-1)]);
  for (let i = 1; i < kept.length; i++) {
    const middle = [(kept[i - 1]![0] + kept[i]![0]) / 2, (kept[i - 1]![1] + kept[i]![1]) / 2] as const;
    const off = Math.abs(middle[1] - curve((middle[0] - 0.1) / 0.8)[1]);
    assert.ok(off < 0.01, `between points ${i - 1} and ${i} it is ${off} of the height off the line drawn`);
  }
  assert.deepEqual(simplifyStroke([[0.1, 0.1], [0.9, 0.4]]), [[0.1, 0.1], [0.9, 0.4]], "a short one stays as it is");
});

test("adding, changing and deleting marks are undone one by one, and undoing further changes nothing", async () => {
  const { startEditing, edit, undo } = await lib();
  const path = mark("path", "line", [[0.2, 0.5], [0.4, 0.7]]);
  const lamp = mark("lamp", "point", [[0.5, 0.5]]);
  const opened = startEditing([path]);
  const added = edit(opened, [path, lamp]);
  const changed = edit(added, [{ ...path, note: "gravel" }, lamp]);
  const deleted = edit(changed, [lamp]);
  assert.deepEqual(deleted.marks, [lamp]);

  const steps = [undo(deleted)];
  while (steps.length < 4) steps.push(undo(steps.at(-1)!));
  assert.deepEqual(steps.map((step) => step.marks), [[{ ...path, note: "gravel" }, lamp], [path, lamp], [path], [path]]);
  assert.deepEqual(undo(edit(steps[1]!, [])).marks, [path, lamp], "an edit after an undo is undone to where it began");
});
