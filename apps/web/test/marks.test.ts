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
//   drawnShape(shape, stroke, { width, height }): Point[] | null   the points of the mark a gesture drew on a
//     picture shown at this size in pixels; null when the gesture was no drawing.
//   startEditing(marks), edit(editing, marks), undo(editing): the marks of a view while they are edited.
//     `.marks` are the marks now; each undo takes the last edit back, and with none left changes nothing.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { mark, marksOf, type MarkInput, type Point, type Shape } from "../../../packages/core/test/support/marks.ts";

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
  drawnShape(shape: Shape, stroke: Point[], frame: { width: number; height: number }): Point[] | null;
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

// --- From a gesture to a mark ---------------------------------------------------------------------

const SHOWN = { width: 1000, height: 500 };
const SHAPES: Shape[] = ["line", "loop", "box", "point"];
/** A drag from one place to another, as the pointer reports it: a place every few pixels. */
const drag = (from: Point, to: Point, steps = 20): Point[] => Array.from({ length: steps + 1 }, (_, i) => [from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]);
/** Saves what was drawn as the server does; a shape it refuses throws. */
function store(shape: Shape, points: Point[]) {
  const { id } = core.createProject({ title: "Drawn" });
  core.saveInput(id, { filename: "view.jpg", mime: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), kind: "snapshot" });
  return marksOf(core).setViewMarks(core.listViews(id)[0]!.id, [mark("drawn", shape, points)]);
}

test("a box dragged in any direction has the corners of the area dragged over", async () => {
  const { drawnShape } = await lib();
  const [left, top, right, bottom] = [0.2, 0.3, 0.6, 0.7];
  for (const [from, to] of [[[left, top], [right, bottom]], [[right, bottom], [left, top]], [[right, top], [left, bottom]], [[left, bottom], [right, top]]] as [Point, Point][]) {
    const box = drawnShape("box", drag(from, to), SHOWN);
    assert.equal(box?.length, 2, `from ${from} to ${to}`);
    const [xs, ys] = [box!.map(([x]) => x).sort(), box!.map(([, y]) => y).sort()];
    assertNear([xs[0]!, ys[0]!, xs[1]!, ys[1]!], [left, top, right, bottom], `from ${from} to ${to}`);
    store("box", box!);
  }
});

test("a press without a drag is a point with the point tool, and nothing with the others", async () => {
  const { drawnShape } = await lib();
  for (const stroke of [[[0.4, 0.6]], [[0.4, 0.6], [0.4, 0.6]], [[0.4, 0.6], [0.4005, 0.6], [0.4, 0.601]]] as Point[][]) {
    const point = drawnShape("point", stroke, SHOWN);
    assert.equal(point?.length, 1);
    assert.ok(Math.abs(point![0]![0] - 0.4) < 0.002 && Math.abs(point![0]![1] - 0.6) < 0.002, `${point}`);
    store("point", point!);
    for (const shape of ["line", "loop", "box"] as const) assert.equal(drawnShape(shape, stroke, SHOWN), null, `${shape} of ${stroke.length} places`);
  }
});

test("a line and a loop keep the way that was drawn, from its first place to its last", async () => {
  const { drawnShape } = await lib();
  const corner = [...drag([0.1, 0.8], [0.5, 0.8]), ...drag([0.5, 0.8], [0.5, 0.2])];
  for (const shape of ["line", "loop"] as const) {
    const points = drawnShape(shape, corner, SHOWN);
    assertNear(points![0]!, [0.1, 0.8]);
    assertNear(points!.at(-1)!, [0.5, 0.2]);
    assert.ok(points!.some(([x, y]) => Math.hypot(x - 0.5, y - 0.8) < 0.01), "the corner is still there");
  }
});

test("whatever a gesture becomes, the server takes it: short, straight, flat, along the edge, very long and scribbled, on a small and a large picture", async () => {
  const { drawnShape } = await lib();
  const scribble: Point[] = Array.from({ length: 8000 }, (_, i) => [0.5 + 0.5 * Math.sin(i * 0.37), 0.5 + 0.5 * Math.cos(i * 0.53)]);
  const gestures: Record<string, Point[]> = {
    "a short stroke": drag([0.5, 0.5], [0.51, 0.51], 3), "a straight stroke": drag([0.1, 0.1], [0.9, 0.9], 400), "a level stroke": drag([0.1, 0.5], [0.9, 0.5]),
    "an upright stroke": drag([0.5, 0.9], [0.5, 0.1]), "a stroke along the edge": drag([0, 1], [1, 1]), "there and back": [...drag([0.2, 0.2], [0.8, 0.2]), ...drag([0.8, 0.2], [0.2, 0.2])], "a scribble": scribble,
  };
  let stored = 0;
  for (const [what, stroke] of Object.entries(gestures)) {
    for (const shape of SHAPES) {
      for (const frame of [{ width: 240, height: 120 }, SHOWN, { width: 5920, height: 2960 }]) {
        const points = drawnShape(shape, stroke, frame);
        if (points === null) continue; // nothing is stored
        assert.doesNotThrow(() => store(shape, points), `${shape}, ${what}, ${frame.width} px wide`);
        stored += 1;
      }
    }
  }
  assert.ok(stored > 40, `most of them are drawings: ${stored}`);
});

test("an area hatched to and fro with more turns than a mark may have points is still a mark over that area", async () => {
  const { drawnShape } = await lib();
  const turns: Point[] = Array.from({ length: 141 }, (_, i) => [0.3 + (0.3 * i) / 140, i % 2 ? 0.6 : 0.4]);
  const hatching = turns.slice(1).flatMap((turn, i) => drag(turns[i]!, turn, 10));
  for (const shape of ["line", "loop"] as const) {
    const points = drawnShape(shape, hatching, SHOWN);
    assert.ok(points, `it is a ${shape}`);
    store(shape, points);
    const ys = points.map(([, y]) => y);
    assert.ok(Math.min(...ys) < 0.42 && Math.max(...ys) > 0.58, `the ${shape} reaches from ${Math.min(...ys)} to ${Math.max(...ys)} of the height, drawn from 0.4 to 0.6`);
  }
});
