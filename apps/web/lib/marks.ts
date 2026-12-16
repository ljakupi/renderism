// Drawing on a picture, without the browser: positions as fractions of it, what a gesture becomes,
// moving a mark, and undo (issue #114). Used for the marks on a view; nothing here is about views,
// so marks on a render can use the same.
import { MAX_MARK_POINTS, type Mark, type MarkInput, type Point, type Shape } from "@renderism/core/drawn-changes";

type Size = { width: number; height: number };

const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** A place on the screen as fractions of a picture whose box on the screen is `frame`; outside it, the nearest edge. */
export const toFraction = ({ x, y }: { x: number; y: number }, frame: Size & { left: number; top: number }): Point =>
  [within((x - frame.left) / frame.width, 0, 1), within((y - frame.top) / frame.height, 0, 1)];

/** Where a point is in the picture shown at this size, in pixels from its top left. */
export const toFrame = ([x, y]: Point, { width, height }: Size) => ({ x: x * width, y: y * height });

/** A stored position is as fine as a tenth of a pixel on a large screen; more digits say nothing. */
const rounded = ([x, y]: Point): Point => [Number(x.toFixed(4)), Number(y.toFixed(4))];

/** A mark moved by fractions of the picture, in one piece: at an edge it stops. */
export function moveMark<M extends { points: Point[] }>(mark: M, [right, down]: Point): M {
  const [xs, ys] = [mark.points.map(([x]) => x), mark.points.map(([, y]) => y)];
  const dx = within(right, -Math.min(...xs), 1 - Math.max(...xs));
  const dy = within(down, -Math.min(...ys), 1 - Math.max(...ys));
  // Rounding also takes away the hair beyond the edge that adding fractions can end on.
  return { ...mark, points: mark.points.map(([x, y]) => rounded([x + dx, y + dy])) };
}

/** How far a point lies from the straight line between two others. */
function distance([x, y]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const along = length === 0 ? 0 : within(((x - ax) * dx + (y - ay) * dy) / length, 0, 1);
  return Math.hypot(x - ax - along * dx, y - ay - along * dy);
}

/** The points of a stroke that keep it within `tolerance` of what was drawn (Ramer, Douglas and Peucker). */
function simplified(points: readonly Point[], tolerance: number): Point[] {
  const keep = new Set([0, points.length - 1]);
  const open: [number, number][] = [[0, points.length - 1]];
  for (let part = open.pop(); part; part = open.pop()) {
    const [from, to] = part;
    const [start, end] = [points[from], points[to]];
    if (!start || !end) continue;
    let farthest = 0, at = -1;
    for (let i = from + 1; i < to; i++) {
      const off = distance(points[i] ?? start, start, end);
      if (off > farthest) [farthest, at] = [off, i];
    }
    if (farthest <= tolerance) continue;
    keep.add(at);
    open.push([from, at], [at, to]);
  }
  return points.filter((_, i) => keep.has(i));
}

/** Where simplifying starts: a thousandth of the picture, a pixel or two on the screen. */
const FINEST = 0.001;

/** A freehand stroke with no more points than a mark may have, from its first to its last, staying on the line that was drawn. */
export function simplifyStroke(points: Point[]): Point[] {
  let kept = simplified(points, FINEST);
  for (let tolerance = FINEST * 1.5; kept.length > MAX_MARK_POINTS; tolerance *= 1.5) kept = simplified(points, tolerance);
  return kept;
}

/** A drag shorter than this on the screen, in pixels, was a press and not a drawing. */
const LEAST_DRAG = 6;

/** The points of the mark a gesture drew on a picture shown at this size; null when it was too small to be one. */
export function drawnShape(shape: Shape, stroke: Point[], frame: Size): Point[] | null {
  const [first, last] = [stroke[0], stroke.at(-1)];
  if (!first || !last) return null;
  if (shape === "point") return [rounded(last)];
  if (shape === "box") {
    const tooSmall = Math.min(Math.abs(last[0] - first[0]) * frame.width, Math.abs(last[1] - first[1]) * frame.height) < LEAST_DRAG;
    return tooSmall ? null : [rounded(first), rounded(last)];
  }
  const places = stroke.map((point) => toFrame(point, frame));
  const span = (values: number[]) => Math.max(...values) - Math.min(...values);
  if (Math.max(span(places.map(({ x }) => x)), span(places.map(({ y }) => y))) < LEAST_DRAG) return null;
  const points = simplifyStroke(stroke).map(rounded);
  return points.length >= (shape === "loop" ? 3 : 2) ? points : null;
}

/** The mark that Enter puts in the middle of the picture, for drawing with the keyboard. */
export const MIDDLE: Record<Shape, Point[]> = {
  line: [[0.4, 0.5], [0.6, 0.5]],
  loop: [[0.5, 0.4], [0.6, 0.5], [0.5, 0.6], [0.4, 0.5]],
  box: [[0.4, 0.4], [0.6, 0.6]],
  point: [[0.5, 0.5]],
};

/** The marks of one picture while they are edited, and what they were before each edit. */
export type Editing = { marks: MarkInput[]; before: readonly MarkInput[][] };
export const startEditing = (marks: MarkInput[]): Editing => ({ marks, before: [] });
export const edit = ({ marks: now, before }: Editing, marks: MarkInput[]): Editing => ({ marks, before: [...before, now] });
/** Takes the last edit back; with none left nothing changes. */
export function undo(editing: Editing): Editing {
  const marks = editing.before.at(-1);
  return marks ? { marks, before: editing.before.slice(0, -1) } : editing;
}

/** What the page edits and saves of a stored mark. */
export const inputOf = ({ id, shape, kind, points, note }: MarkInput): MarkInput => ({ id, shape, kind, points, note });

/** Every mark of the project with those of one view replaced. */
export const withViewMarks = (all: readonly Mark[], view: { id: string; projectId: string }, marks: readonly MarkInput[]): Mark[] =>
  [...all.filter((mark) => mark.viewId !== view.id), ...marks.map((mark) => ({ ...mark, projectId: view.projectId, viewId: view.id }))];
