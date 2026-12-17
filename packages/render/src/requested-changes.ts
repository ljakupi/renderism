// What the marks a user drew on the views become in a render (issue #114): the text that names each
// requested change and where it goes, and the guide, a copy of the view with the marks drawn on it.
//
// Both are sent because of a test on 2026-12-16 (docs/STATUS.md): with the text alone, separate
// points landed in the wrong place in 4 of 4 renders; with the guide, 2 of 4 were exact.
import { changesIn, FailureWithReason, listMarks, requestedChanges, type Place, type RequestedChange } from "@renderism/core";
import sharp from "sharp";
import type { EncodedImage } from "@renderism/images";

/** A position as the request gives it: to a thousandth, a pixel or two of what is sent. */
const at = ([x, y]: readonly [number, number]) => `(${x.toFixed(3)}, ${y.toFixed(3)})`;

/** Points of a drawn line named between its start and its end: enough for its course, few enough to read. */
const POINTS_BETWEEN = 3;

/** Some of the points between the first and the last, evenly picked. */
function between<T>(points: readonly T[]): T[] {
  const inner = points.slice(1, -1);
  if (inner.length <= POINTS_BETWEEN) return inner;
  return Array.from({ length: POINTS_BETWEEN }, (_, i) => inner[Math.round(((i + 1) * (inner.length + 1)) / (POINTS_BETWEEN + 1)) - 1]).filter((point) => point !== undefined);
}

/** A box or a loop by its left, top, right and bottom. */
function bounds(points: Place["points"]) {
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/** Where a place is in its view, in words with fractions of the frame. */
export function placeText({ shape, points }: Pick<Place, "shape" | "points">): string {
  const [first, last] = [points[0], points.at(-1)];
  if (!first || !last) return "";
  if (shape === "point") return `at ${at(first)}`;
  if (shape === "line") {
    const through = between(points).map(at);
    return `along the line from ${at(first)}${through.length ? ` through ${through.join(", ")}` : ""} to ${at(last)}`;
  }
  const { left, top, right, bottom } = bounds(points);
  return `inside the ${shape} with left ${left.toFixed(3)}, top ${top.toFixed(3)}, right ${right.toFixed(3)}, bottom ${bottom.toFixed(3)}`;
}

/** One change on one line: its kind, what it is, and each of its places. */
export const changeLine = ({ kind, what, places }: Pick<RequestedChange, "kind" | "what" | "places">): string =>
  `${kind.toUpperCase()} ${what.replace(/[.\s]+$/, "")}: ${places.map(placeText).join("; ")}.`;

/** What the request and the guide call the changes of one view: A to Z, then AA, AB and so on. */
const letter = (index: number): string => (index < 26 ? "" : letter(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));

/** The block of the main text that lists the changes asked for in this view. */
export const changesText = (changes: readonly RequestedChange[]): string => `THE REQUESTED CHANGES
The architect asked for the changes listed here. They are the one exception to the rule that nothing is added, removed or changed: only these may differ from IMAGE 1, and everything else stays as IMAGE 1 shows it. Positions are fractions of the frame: x from the left edge, y from the top edge.
${changes.map((change, i) => `${letter(i)}. ${changeLine(change)}`).join("\n")}
Each added thing follows the perspective and scale of IMAGE 1 at its place, stands behind whatever is in front of it, and has the same light and shadow direction as the rest of the photograph. Where something is removed, show what is behind it.`;

const SHAPE_NAMES = { line: ["line", "lines"], loop: ["loop", "loops"], box: ["box", "boxes"], point: ["cross", "crosses"] } as const;
const MEANINGS = { add: "where to add", remove: "what is removed:", change: "what is changed:" } as const;

/** "line A" or "crosses B": a change by its marks in the guide, each kind of shape once. */
function marksOf({ places }: RequestedChange, name: string): string {
  const shapes = [...new Set(places.map(({ shape }) => shape))];
  return shapes.map((shape) => `${SHAPE_NAMES[shape][places.filter((place) => place.shape === shape).length > 1 ? 1 : 0]} ${name}`).join(" and ");
}

/** The text before the guide: what each mark in it means, and that none of them is part of the scene. */
export const guideText = (changes: readonly RequestedChange[]): string =>
  `The next image is a GUIDE: a copy of IMAGE 1 with the requested changes marked on it in magenta. ${changes.map((change, i) => `Marked with the ${marksOf(change, letter(i))}: ${MEANINGS[change.kind]} ${change.what.replace(/[.\s]+$/, "")}.`).join(" ")} Use it only to see where each change goes. The marks and letters are instructions, not things in the scene: no line, cross, box, loop or letter may appear in the output. IMAGE 1 stays the only source of geometry.`;

/** A colour that buildings and gardens do not have. */
const MARK_COLOUR = "#ff00ff";
/** Sizes of the marks on a view 1581 px wide, the one they were tried on; others in proportion. */
const TRIED_WIDTH = 1581;
const STROKE = 5;
const CROSS = 12;
const LETTER = 30;

type Size = { width: number; height: number };

/** One place as SVG: its outline, or a cross for a point, and the letter beside it, inside the picture. */
function markSvg({ shape, points }: Place, name: string, { width, height }: Size): string {
  const scale = width / TRIED_WIDTH;
  const stroke = Math.max(2, STROKE * scale), cross = Math.max(6, CROSS * scale), size = Math.max(14, LETTER * scale);
  const pixels = points.map(([x, y]) => [x * width, y * height] as const);
  const { left, top, right, bottom } = bounds(points);
  const [x0, y0, x1, y1] = [left * width, top * height, right * width, bottom * height];

  const outline = `M${pixels.map((pixel) => pixel.join(",")).join("L")}`;
  const path = {
    line: outline,
    loop: `${outline}Z`,
    box: `M${x0},${y0}H${x1}V${y1}H${x0}Z`,
    point: `M${x0 - cross},${y0 - cross}L${x0 + cross},${y0 + cross}M${x0 + cross},${y0 - cross}L${x0 - cross},${y0 + cross}`,
  }[shape];
  // A line has its letter at its middle, everything else at its top right.
  const [x, y] = (shape === "line" ? pixels[Math.floor(pixels.length / 2)] : undefined) ?? [x1, y0];
  const gap = shape === "point" ? cross : stroke;
  const letterX = Math.max(0, Math.min(x + gap + 2, width - size * 0.75 * name.length));
  const letterY = Math.min(height - 2, Math.max(size, y - gap));
  return `<path d="${path}" fill="none" stroke="${MARK_COLOUR}" stroke-width="${stroke}" stroke-linejoin="round" stroke-linecap="round"/>` +
    `<text x="${letterX}" y="${letterY}" font-family="Helvetica, Arial, sans-serif" font-weight="bold" font-size="${size}" fill="${MARK_COLOUR}">${name}</text>`;
}

/** The guide: the view as it is sent, with each change's places in it and its letter drawn on. It is sent and kept nowhere. */
export async function drawGuide(view: EncodedImage, changes: readonly RequestedChange[]): Promise<EncodedImage> {
  const { width, height } = view;
  const marks = changes.flatMap(({ places }, i) => places.map((place) => markSvg(place, letter(i), view))).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${marks}</svg>`;
  const drawn = await sharp(Buffer.from(view.data, "base64")).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 95 }).toBuffer();
  return { data: drawn.toString("base64"), mimeType: "image/jpeg", width, height };
}

/**
 * The changes to make in a render of `source`, from the list the user confirmed; none in a project
 * without marks. While there are marks that are not in a confirmed list nothing is rendered, of any
 * view: which views a mark concerns is only known from the list.
 */
export function confirmedChanges(projectId: string, source: string): RequestedChange[] {
  if (!listMarks(projectId).length) return [];
  const list = requestedChanges(projectId);
  if (!list?.confirmed) {
    throw new FailureWithReason(
      "The user drew changes on the views, and there is no confirmed list of them yet, so nothing is rendered. Make the list from the marks with set_requested_changes, which shows it to the user to confirm, then render.",
      "You drew changes on your views, and the list of them has to be confirmed before anything is rendered. Ask the assistant to show you the list, then approve it.",
    );
  }
  return changesIn(list.changes, source);
}
