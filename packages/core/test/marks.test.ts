// Issue #114 (W24 · Draw on an uploaded view to add, remove or change things): the marks on a view and
// the list of requested changes made from them. The contract is in support/marks.ts.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { drawn, mark, marksOf, type ChangeInput, type MarkInput, type Point } from "./support/marks.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-marks-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
const marks = marksOf(core);
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
function project() {
  const { id } = core.createProject({ title: "Marks" });
  const inputs = ["street-side.jpg", "from-above.jpg"].map((filename) => core.saveInput(id, { filename, mime: "image/jpeg", bytes: BYTES, kind: "snapshot" }));
  const [street, above] = core.listViews(id);
  return { id, inputs, street: street!, above: above! };
}
const PATH = mark("path", "line", [[0.31, 0.97], [0.36, 0.8], [0.52, 0.64]], { note: "a light stone path" });
const SHED = mark("shed", "loop", [[0.7, 0.5], [0.8, 0.5], [0.78, 0.66]], { kind: "remove", note: "the old shed" });
const LAMP = mark("lamp", "point", [[0.12, 0.88]], { note: "a garden light" });
const DOOR = mark("door", "box", [[0.4, 0.4], [0.5, 0.6]], { kind: "change", note: "make it oak" });
const stored = (projectId: string) => marks.listMarks(projectId).map((each) => [each.viewId, drawn(each)]);
/** The message an action is refused with. */
function refusal(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    assert.ok(!(error instanceof TypeError), `refused, not broken: ${error}`);
    return (error as Error).message;
  }
  return assert.fail("it was not refused");
}

// --- Marks -------------------------------------------------------------------------------------

test("marks are stored per view, in the order drawn, and are there when the database is opened again", () => {
  const { id, street, above } = project();
  const other = project();
  marks.setViewMarks(above.id, [LAMP]);
  const saved = marks.setViewMarks(street.id, [SHED, PATH, DOOR]);

  assert.deepEqual(saved.map(drawn), [SHED, PATH, DOOR]);
  core.closeDb();
  assert.deepEqual(stored(id), [[street.id, SHED], [street.id, PATH], [street.id, DOOR], [above.id, LAMP]]);
  assert.ok(marks.listMarks(id).every((each) => each.projectId === id));
  assert.deepEqual(stored(other.id), [], "another project has none");
});

test("marks are changed and deleted on one view, and the marks of another view stay as they are", () => {
  const { id, street, above } = project();
  marks.setViewMarks(street.id, [PATH, SHED]);
  marks.setViewMarks(above.id, [LAMP]);

  const edited: MarkInput = { ...SHED, kind: "change", note: "a greenhouse instead", points: [[0.6, 0.5], [0.7, 0.5], [0.68, 0.66]] };
  marks.setViewMarks(street.id, [PATH, edited]);
  assert.deepEqual(stored(id), [[street.id, PATH], [street.id, edited], [above.id, LAMP]]);

  marks.setViewMarks(street.id, [edited]);
  assert.deepEqual(stored(id), [[street.id, edited], [above.id, LAMP]]);
  marks.setViewMarks(street.id, [PATH, edited]);
  assert.deepEqual(stored(id), [[street.id, PATH], [street.id, edited], [above.id, LAMP]], "a deletion can be undone");
  marks.setViewMarks(street.id, []);
  assert.deepEqual(stored(id), [[above.id, LAMP]]);
});

test("the uploaded file is byte for byte unchanged by marks, and no file or view is added beside it", () => {
  const { id, inputs, street } = project();
  const files = () => readdirSync(core.resolveInProject(id, "inputs")).sort();
  const before = files();
  marks.setViewMarks(street.id, [PATH, SHED]);
  marks.setViewMarks(street.id, [SHED]);
  marks.setViewMarks(street.id, []);
  for (const input of inputs) assert.deepEqual(new Uint8Array(readFileSync(core.resolveInProject(id, input.relPath))), BYTES);
  assert.deepEqual(files(), before);
  assert.deepEqual(core.listInputs(id), inputs);
  assert.equal(core.listViews(id).length, 2);
});

test("marks at the limits are stored: the edges of the image, the longest line and note, the most marks, and no note", () => {
  const { id, street, above } = project();
  const longest: Point[] = Array.from({ length: marks.MAX_MARK_POINTS }, (_, i) => [i / (marks.MAX_MARK_POINTS - 1), 0.5]);
  const atLimits = [
    mark("line", "line", longest, { note: "n".repeat(marks.MAX_MARK_NOTE) }), mark("short", "line", [[0, 0], [1, 1]]),
    mark("loop", "loop", [[0, 0], [1, 0], [1, 1]]), mark("box", "box", [[0, 0], [1, 1]]), mark("i".repeat(64), "point", [[1, 0]]),
  ];
  marks.setViewMarks(street.id, atLimits);
  const most = Array.from({ length: marks.MAX_VIEW_MARKS }, (_, i) => mark(`point-${i}`, "point", [[0.5, 0.5]]));
  marks.setViewMarks(above.id, most);
  assert.deepEqual(marks.listMarks(id).map(drawn), [...atLimits, ...most]);
});

const tooMany = (n: number): Point[] => Array.from({ length: n }, () => [0.5, 0.5]);
const REFUSED: [string, () => unknown[]][] = [
  ["a position left of the image", () => [mark("new", "point", [[-0.01, 0.5]])]],
  ["a position below the image", () => [mark("new", "line", [[0.5, 0.5], [0.5, 1.01]])]],
  ["a position that is not a number", () => [mark("new", "point", [[Number.NaN, 0.5]])]],
  ["a line of one point", () => [mark("new", "line", [[0.5, 0.5]])]],
  ["a loop of two points", () => [mark("new", "loop", [[0.5, 0.5], [0.6, 0.6]])]],
  ["a box of one corner", () => [mark("new", "box", [[0.5, 0.5]])]],
  ["a box of three corners", () => [mark("new", "box", [[0.5, 0.5], [0.6, 0.6], [0.7, 0.7]])]],
  ["a point in two places", () => [mark("new", "point", [[0.5, 0.5], [0.6, 0.6]])]],
  ["a shape that does not exist", () => [{ ...LAMP, shape: "star" }]],
  ["a meaning that does not exist", () => [{ ...LAMP, kind: "approve" }]],
  ["a line with too many points", () => [mark("new", "line", tooMany(marks.MAX_MARK_POINTS + 1))]],
  ["a note that is too long", () => [{ ...LAMP, note: "n".repeat(marks.MAX_MARK_NOTE + 1) }]],
  ["too many marks", () => Array.from({ length: marks.MAX_VIEW_MARKS + 1 }, (_, i) => mark(`point-${i}`, "point", [[0.5, 0.5]]))],
  ["two marks with one id", () => [LAMP, { ...LAMP, note: "another" }]],
  ["a mark without an id", () => [{ ...LAMP, id: "" }]],
  ["a mark of another view", () => [SHED]],
];
for (const [what, input] of REFUSED) {
  test(`marks are refused with a message, and nothing is changed: ${what}`, () => {
    const { id, street, above } = project();
    marks.setViewMarks(street.id, [PATH]);
    marks.setViewMarks(above.id, [SHED]);
    const message = refusal(() => marks.setViewMarks(street.id, [PATH, ...input()] as MarkInput[]));
    assert.match(message, /^[A-Z"“][^\n{}[\]]+\.$/, "a sentence the user can read");
    assert.deepEqual(stored(id), [[street.id, PATH], [above.id, SHED]]);
  });
}

test("marks on a view that is not there are refused", () => {
  assert.match(refusal(() => marks.setViewMarks("no-such-view", [LAMP])), /not found/i);
});

test("open pages are told every mark of the project when one view's marks change", () => {
  const { id, street, above } = project();
  marks.setViewMarks(above.id, [LAMP]);
  const told: unknown[] = [];
  const stop = core.subscribe(id, (event) => void told.push(event));
  marks.setViewMarks(street.id, [PATH]);
  stop();
  const updates = told.filter((event) => (event as { type: string }).type === "marks.updated") as { marks: unknown[] }[];
  assert.deepEqual(updates.at(-1)?.marks, marks.listMarks(id));
  assert.equal(updates.at(-1)?.marks.length, 2);
});

test("the marks of a view go with it when it is removed, and all of them with the project", () => {
  const { id, inputs, street, above } = project();
  marks.setViewMarks(street.id, [PATH]);
  marks.setViewMarks(above.id, [LAMP]);
  core.deleteInput(inputs[0]!.id);
  assert.deepEqual(stored(id), [[above.id, LAMP]]);
  core.deleteProject(id);
  assert.deepEqual(marks.listMarks(id), []);
});

// --- The list of requested changes --------------------------------------------------------------

/** A project with a path and a shed marked on one view and a lamp on the other. */
function markedProject() {
  const made = project();
  marks.setViewMarks(made.street.id, [PATH, SHED]);
  marks.setViewMarks(made.above.id, [LAMP]);
  const pathAbove = { view: made.above.relPath, shape: "line" as const, points: [[0.2, 0.9], [0.45, 0.55]] as Point[] };
  const list: ChangeInput[] = [
    { marks: ["path"], what: "a light stone path, about 1.2 m wide", alsoIn: [pathAbove] },
    { marks: ["shed"], what: "the timber shed by the hedge" },
    { marks: ["lamp"], what: "a low garden light, about 60 cm high" },
  ];
  return { ...made, list, pathAbove };
}

test("the list of requested changes says what each is, what the user means by it and where it is in each view that can see it", () => {
  const { id, street, above, list, pathAbove } = markedProject();
  assert.equal(marks.requestedChanges(id), null, "no list yet");
  marks.setRequestedChanges(id, list);
  core.closeDb();

  const made = marks.requestedChanges(id);
  assert.equal(made?.confirmed, false, "a new list is not confirmed");
  assert.deepEqual(made?.changes.map(({ kind, what, marks: of }) => ({ kind, what, of })), [
    { kind: "add", what: list[0]!.what, of: ["path"] }, { kind: "remove", what: list[1]!.what, of: ["shed"] }, { kind: "add", what: list[2]!.what, of: ["lamp"] },
  ]);
  assert.deepEqual(made?.changes.map((change) => change.places), [
    [{ view: street.relPath, shape: "line", points: PATH.points }, pathAbove],
    [{ view: street.relPath, shape: "loop", points: SHED.points }],
    [{ view: above.relPath, shape: "point", points: LAMP.points }],
  ]);
});

test("several marks can be one change, with a place for each of them", () => {
  const { id, street } = project();
  marks.setViewMarks(street.id, [LAMP, { ...LAMP, id: "lamp-2", points: [[0.3, 0.9]] }]);
  const { changes } = marks.setRequestedChanges(id, [{ marks: ["lamp", "lamp-2"], what: "two garden lights" }]);
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0]!.places.map((place) => place.points), [[[0.12, 0.88]], [[0.3, 0.9]]]);
});

test("a list is refused, and the one before kept, when it leaves a mark out, naming that mark", () => {
  const { id, list } = markedProject();
  const { id: listId } = marks.setRequestedChanges(id, list);
  const message = refusal(() => marks.setRequestedChanges(id, list.slice(0, 2)));
  assert.ok(message.includes("lamp") || message.includes(LAMP.note), message);
  assert.equal(marks.requestedChanges(id)?.id, listId);
});

test("a list is refused when it names a mark or a view that is not there, mixes meanings in one change, says nothing or places a change outside the image", () => {
  const { id, list, above } = markedProject();
  const [path, shed, lamp] = list as [ChangeInput, ChangeInput, ChangeInput];
  const at = (view: string, points: Point[]) => [{ view, shape: "point" as const, points }];
  const wrong: [string, ChangeInput[], RegExp][] = [
    ["unknown mark", [path, shed, { ...lamp, marks: ["lamp", "ghost"] }], /ghost/],
    ["no mark", [...list, { marks: [], what: "a fountain" }], /mark/i],
    ["unknown view", [path, shed, { ...lamp, alsoIn: at("inputs/ghost.jpg", [[0.5, 0.5]]) }], /ghost\.jpg/],
    ["add and remove in one", [{ marks: ["path", "shed"], what: "a path in place of the shed" }, lamp], /./],
    ["no words", [path, shed, { ...lamp, what: "  " }], /./],
    ["outside the image", [path, shed, { ...lamp, alsoIn: at(above.relPath, [[0.5, 1.2]]) }], /./],
  ];
  for (const [what, changes, pattern] of wrong) assert.match(refusal(() => marks.setRequestedChanges(id, changes)), pattern, what);
  assert.equal(marks.requestedChanges(id), null);
});

test("confirming holds for the list that was shown: once it is replaced, the old one cannot be confirmed any more", () => {
  const { id, list } = markedProject();
  const shown = marks.setRequestedChanges(id, list);
  const next = marks.setRequestedChanges(id, [{ ...list[0]!, what: "a gravel path" }, ...list.slice(1)]);
  refusal(() => marks.confirmRequestedChanges(shown.id));
  assert.equal(marks.requestedChanges(id)?.confirmed, false);

  assert.equal(marks.confirmRequestedChanges(next.id).confirmed, true);
  assert.equal(marks.requestedChanges(id)?.confirmed, true);
  marks.setRequestedChanges(id, list);
  assert.equal(marks.requestedChanges(id)?.confirmed, false, "a corrected list has to be confirmed again");
});

for (const [what, change] of [
  ["moved", (view: string) => marks.setViewMarks(view, [{ ...PATH, points: [[0.1, 0.9], [0.5, 0.6]] }, SHED])],
  ["given another note", (view: string) => marks.setViewMarks(view, [{ ...PATH, note: "a gravel path" }, SHED])],
  ["given another meaning", (view: string) => marks.setViewMarks(view, [PATH, { ...SHED, kind: "change" }])],
  ["added", (view: string) => marks.setViewMarks(view, [PATH, SHED, DOOR])],
  ["deleted", (view: string) => marks.setViewMarks(view, [PATH])],
] as [string, (view: string) => unknown][]) {
  test(`a confirmed list is not confirmed any more once a mark is ${what}, and the old list cannot be confirmed again`, () => {
    const { id, street, list } = markedProject();
    const { id: listId } = marks.setRequestedChanges(id, list);
    marks.confirmRequestedChanges(listId);
    change(street.id);
    assert.equal(marks.requestedChanges(id)?.confirmed, false);
    refusal(() => marks.confirmRequestedChanges(listId));
    assert.equal(marks.requestedChanges(id)?.confirmed, false);
  });
}

test("undone to exactly the marks that were confirmed, the confirmed list holds again; a list that was never confirmed, or was replaced meanwhile, does not", () => {
  const { id, street, above, list } = markedProject();
  const confirmed = () => marks.requestedChanges(id)?.confirmed;
  const { id: listId } = marks.setRequestedChanges(id, list);
  marks.setViewMarks(street.id, [PATH]);
  marks.setViewMarks(street.id, [PATH, SHED]);
  assert.equal(confirmed(), false, "no yes was given yet");

  marks.confirmRequestedChanges(listId);
  for (const other of [[{ ...PATH, note: "gravel" }, SHED], [SHED], [PATH, SHED, DOOR], []]) {
    marks.setViewMarks(street.id, other);
    assert.equal(confirmed(), false);
    marks.setViewMarks(street.id, [PATH, SHED]);
    assert.equal(confirmed(), true, "everything the user said yes to is as it was");
  }
  marks.setViewMarks(street.id, [PATH, { ...SHED, points: [[0.7, 0.5], [0.8, 0.5], [0.78, 0.67]] }]);
  assert.equal(confirmed(), false, "almost back is not back");
  marks.setViewMarks(street.id, [PATH, SHED]);
  marks.setViewMarks(above.id, [{ ...LAMP, kind: "remove" }]);
  assert.equal(confirmed(), false, "a mark of another view counts as well");

  marks.setRequestedChanges(id, list);
  marks.setViewMarks(above.id, [LAMP]);
  assert.equal(confirmed(), false, "the yes was to the list before");
});

test("with the last mark deleted there is no list any more", () => {
  const { id, street, above, list } = markedProject();
  marks.confirmRequestedChanges(marks.setRequestedChanges(id, list).id);
  marks.setViewMarks(street.id, []);
  marks.setViewMarks(above.id, []);
  assert.equal(marks.requestedChanges(id), null);
});
