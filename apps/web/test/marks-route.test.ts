// Issue #114 (W24 · Draw on an uploaded view): how the page saves marks and learns of them.
//
//   PUT /api/views/<view id>/marks   { marks: { id, shape, kind, points, note }[] }
//     200 { marks }: the marks of that view are now this list (setViewMarks of @renderism/core).
//     400 { error } for marks that are not valid, and nothing is stored; 404 { error } for a view that is gone.
//   The project's state (GET /api/projects/<id>/state) holds `marks`, every mark of the project, and
//   `renderAgain`, the ids of viewsToRenderAgain. An open page takes a "marks.updated" event's marks.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { drawn, mark, marksOf, type Mark } from "../../../packages/core/test/support/marks.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-marks-route-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
const sharp: any = createRequire(new URL("../../../packages/render/package.json", import.meta.url))("sharp");
const core = await import("@renderism/core");
const render = await import("@renderism/render");
const stateRoute = await import("../app/api/projects/[id]/state/route.ts");
const { projectState } = await import("../lib/state.ts");
const { reduce } = await import("../lib/store.ts");
const marks = marksOf(core);
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
const routeFile = "../app/api/views/[id]/marks/route.ts";
const url = "http://localhost:3100/api/views/x/marks";
async function put(viewId: string, body: unknown, headers: Record<string, string> = {}) {
  const { PUT } = (await import(routeFile)) as { PUT: Handler };
  const response = await PUT(new Request(url, { method: "PUT", body: JSON.stringify(body), headers: { host: "localhost:3100", ...headers } }), { params: Promise.resolve({ id: viewId }) });
  return { status: response.status, body: (await response.json()) as { marks?: Mark[]; error?: string } };
}
type State = { marks: Mark[]; renderAgain: string[] };
const stateOf = async (id: string) => (await (await stateRoute.GET(new Request("http://localhost:3100/"), { params: Promise.resolve({ id }) })).json()) as State;

const picture: Buffer = await sharp({ create: { width: 1480, height: 740, channels: 3, background: "#b8a999" } }).jpeg().toBuffer();
function project() {
  const { id } = core.createProject({ title: "Marks" });
  for (const filename of ["street-side.jpg", "from-above.jpg"]) core.saveInput(id, { filename, mime: "image/jpeg", bytes: picture, kind: "snapshot", size: { width: 1480, height: 740 } });
  const [street, above] = core.listViews(id);
  return { id, street: street!, above: above! };
}
const PATH = mark("path", "line", [[0.31, 0.97], [0.52, 0.64]], { note: "a stone path" });
const LAMP = mark("lamp", "point", [[0.12, 0.88]]);

test("saving a view's marks stores them, and the project's state holds the marks of every view", async () => {
  const { id, street, above } = project();
  assert.deepEqual((await stateOf(id)).marks, []);
  const saved = await put(street.id, { marks: [PATH] });
  assert.equal(saved.status, 200, saved.body.error);
  assert.deepEqual(saved.body.marks?.map(drawn), [PATH]);
  await put(above.id, { marks: [LAMP] });
  assert.deepEqual((await stateOf(id)).marks.map((each) => [each.viewId, drawn(each)]), [[street.id, PATH], [above.id, LAMP]]);
  await put(street.id, { marks: [] });
  assert.deepEqual((await stateOf(id)).marks.map(drawn), [LAMP]);
});

test("marks that are not valid are refused with a sentence, and the ones before stay", async () => {
  const { id, street } = project();
  await put(street.id, { marks: [PATH] });
  for (const body of [{ marks: [{ ...PATH, points: [[0.5, 1.5], [0.5, 0.5]] }] }, { marks: [{ ...LAMP, shape: "star" }] }, { marks: "none" }, {}]) {
    const { status, body: answer } = await put(street.id, body);
    assert.equal(status, 400, JSON.stringify(body));
    assert.ok(answer.error?.trim());
  }
  assert.deepEqual(marks.listMarks(id).map(drawn), [PATH]);
});

test("marks for a view that is not there are refused as not found, and another website cannot save any", async () => {
  const { id, street } = project();
  assert.equal((await put("no-such-view", { marks: [PATH] })).status, 404);
  assert.equal((await put(street.id, { marks: [PATH] }, { origin: "https://elsewhere.example" })).status, 403);
  assert.deepEqual(marks.listMarks(id), []);
});

test("the project's state names the views to render again after a mark changed", async () => {
  const { id, street, above } = project();
  render.registerRenderJobs({ generate: async () => ({ png: await sharp(picture).png().toBuffer(), seconds: 1, usage: null }) });
  for (const view of [street, above]) await render.renderView(id, { source: view.relPath });
  assert.deepEqual((await stateOf(id)).renderAgain, []);
  await put(street.id, { marks: [PATH] });
  assert.deepEqual((await stateOf(id)).renderAgain, [street.id]);
});

test("an open page takes the marks another page saved", async () => {
  const { id, street } = project();
  const page = { ...projectState(core.requireProject(id)), streaming: {}, connected: true };
  let state = page;
  const stop = core.subscribe(id, (event) => void (state = reduce(state, event) as typeof page));
  await put(street.id, { marks: [PATH] });
  stop();
  assert.deepEqual((state as unknown as State).marks.map(drawn), [PATH]);
});

test("an open page knows the views to render again from the events alone: after a mark changed, and after each affected view was rendered again", async () => {
  const { id, street, above } = project();
  render.registerRenderJobs({ generate: async () => ({ png: await sharp(picture).png().toBuffer(), seconds: 1, usage: null }) });
  for (const view of [street, above]) await render.renderView(id, { source: view.relPath });
  let page = JSON.parse(JSON.stringify({ ...projectState(core.requireProject(id)), streaming: {}, connected: true })) as ReturnType<typeof reduce>;
  const stop = core.subscribe(id, (event) => void (page = reduce(page, JSON.parse(JSON.stringify(event)) as typeof event)));
  const again = () => (page as unknown as State).renderAgain;
  const confirmList = () => {
    const alsoIn = [{ view: above.relPath, shape: "line" as const, points: [[0.17, 0.91], [0.46, 0.57]] as [number, number][] }];
    marks.confirmRequestedChanges(marks.setRequestedChanges(id, [{ marks: ["path"], what: "a stone path", alsoIn }]).id);
  };
  try {
    assert.deepEqual(again(), []);
    await put(street.id, { marks: [PATH] });
    assert.deepEqual(again(), [street.id], "a new mark: the view it is on");
    confirmList();
    assert.deepEqual(again(), [street.id, above.id], "the list places it in both");
    const { relPath: first } = await render.renderView(id, { source: street.relPath });
    assert.deepEqual(again(), [above.id], "the street side was rendered again");
    await render.renderView(id, { source: above.relPath });
    assert.deepEqual(again(), []);

    await put(street.id, { marks: [{ ...PATH, note: "gravel" }] });
    assert.deepEqual(again(), [street.id, above.id], "the mark changed");
    await put(street.id, { marks: [PATH] });
    assert.deepEqual(again(), [], "and was put back");
    const older = core.listArtifactsOfKind(id, "render").filter((each) => each.meta.source === street.relPath && each.relPath !== first)[0]!;
    render.setFinalRender(id, older.relPath);
    assert.deepEqual(again(), [street.id], "the version chosen instead was made without the path");
    assert.deepEqual(again(), (await stateOf(id)).renderAgain, "as a page opened now is told");
  } finally {
    stop();
  }
});
