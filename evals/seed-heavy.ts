// Makes a heavy project at no cost, to measure the app on (apps/web/perf, docs/ui-performance.md):
//   RENDERISM_DATA_DIR=<a folder> node evals/seed-heavy.ts
// 20 views with 6 versions each, some with a 4K file, 300 chat messages and 200 tool events. The
// pictures are drawn here (drawn-image.ts): no model is called. Prints the project id.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { addArtifact, addMessage, createProject, newId, resolveInProject, saveInput, type InputFile } from "@renderism/core";
import { DELIVERY_SIZE, WORKING_SIZE } from "@renderism/ai";
import { writeWebCopy } from "@renderism/images";
import { webCopyPath, type Hires } from "@renderism/render";
import { drawnPng } from "./drawn-image.ts";

const VIEWS = 20;
const VERSIONS = 6;
/** Every second view has a 4K file of its newest version. */
const FOUR_K_EVERY = 2;
const FOUR_K_SCALE = 4;
/** Each turn of the conversation: a question, two tool calls, and two messages in answer. */
const TURNS = 100;
/** Pictures drawn at the same time: a 4K one holds about 50 MB while it is drawn. */
const AT_ONCE = 4;

/** What the image model returns at 1K for a 2:1, a 16:9 and an upright view. */
const SIZES = [{ width: 1426, height: 712 }, { width: 1376, height: 768 }, { width: 896, height: 1200 }] as const;
/** Mostly wide views, as architects export them; every seventh is upright. */
const sizeOf = (view: number) => (view % 7 === 6 ? SIZES[2] : view % 2 === 0 ? SIZES[0] : SIZES[1]);

const PLACES = ["Street side", "Garden side", "From above", "Entrance", "Courtyard", "Terrace", "Stair", "Living room", "Kitchen", "Roof"];
const nameOf = (view: number) => `${PLACES[view % PLACES.length]} ${Math.floor(view / PLACES.length) + 1}`;

type Version = { view: number; version: number; source: InputFile; relPath: string; hires: Hires | null };

/** Runs `work` on every item, a few at a time. */
async function each<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const left = [...items];
  const worker = async () => {
    for (let item = left.shift(); item !== undefined; item = left.shift()) await work(item);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}

async function addViews(projectId: string): Promise<InputFile[]> {
  const views: InputFile[] = [];
  for (let view = 0; view < VIEWS; view++) {
    const size = sizeOf(view);
    const bytes = await drawnPng({ view, version: 0, ...size, grain: 0 });
    views.push(saveInput(projectId, { filename: `${nameOf(view)}.png`, mime: "image/png", bytes, kind: "snapshot", size }));
  }
  return views;
}

/** Writes the files of a version as a render job does: the PNG, its browser copy and, where it has one, its 4K file. */
async function drawVersion(projectId: string, { view, version, relPath, hires }: Version): Promise<void> {
  const drawing = { view, version, ...sizeOf(view), grain: 1 };
  const full = resolveInProject(projectId, relPath);
  writeFileSync(full, await drawnPng(drawing));
  await writeWebCopy(full, resolveInProject(projectId, webCopyPath(relPath)));
  if (hires) writeFileSync(resolveInProject(projectId, hires.relPath), await drawnPng({ ...drawing, scale: FOUR_K_SCALE }));
}

async function addRenders(projectId: string, sources: readonly InputFile[]): Promise<Version[]> {
  // Round by round, as the assistant works: the first version of every view, then the second.
  const versions = Array.from({ length: VERSIONS }, (_, version) =>
    sources.map((source, view): Version => {
      const relPath = `renders/${newId().slice(0, 8)}.png`;
      const { width, height } = sizeOf(view);
      const fourK = version === VERSIONS - 1 && view % FOUR_K_EVERY === 0;
      const hires = fourK
        ? { relPath: relPath.replace(/\.png$/, ".4k.png"), size: DELIVERY_SIZE, width: width * FOUR_K_SCALE, height: height * FOUR_K_SCALE }
        : null;
      return { view, version: version + 1, source, relPath, hires };
    }),
  ).flat();
  await each(versions, (version) => drawVersion(projectId, version));

  for (const { view, version, source, relPath, hires } of versions) {
    addArtifact({
      projectId, kind: "render", relPath,
      meta: {
        source: source.relPath, attempt: version, size: WORKING_SIZE, ...sizeOf(view), web: webCopyPath(relPath),
        structure: 0.82, regions: [{ where: "top far left", structure: 0.55, note: "outlines differ more here than elsewhere" }],
        aspectChanged: false, viewNotes: "Eye level, about 24 mm. The entrance is left of the middle; the boundary wall runs across the foreground.",
        seconds: 16, final: false, ...(hires ? { hires } : {}),
      },
    });
  }
  return versions;
}

function addConversation(projectId: string, versions: readonly Version[]): void {
  for (let turn = 0; turn < TURNS; turn++) {
    const shown = versions[turn % versions.length];
    if (!shown) throw new Error("the heavy project has no renders to talk about");
    const view = nameOf(shown.view);
    const say = (role: "user" | "assistant", text: string) => addMessage({ projectId, role, kind: "text", data: { text } });
    const did = (name: string, summary: string, output: string, images: string[]) =>
      addMessage({ projectId, role: "tool", kind: "tool", data: { name, summary, status: "done", output, images } });

    say("user", `Make the light in "${view}" a little warmer and keep the facade as it is. The joints in the brick should be lighter than in the last version.`);
    did("look_at", `Looking at ${view}`, `${shown.source.relPath}: ${shown.source.width} x ${shown.source.height} px`, []);
    say("assistant", `I will render **${view}** again with a lower sun from the left.\n\n- The facade, the windows and the roof stay as they are.\n- The brick gets a light, flush joint.\n- The trees keep their places.`);
    did("render_view", `Rendering: ${view}`, `Saved ${shown.relPath} (version ${shown.version}). Structure score 0.82. Compare it with the source before you accept it.`, [shown.relPath]);
    say("assistant", `Version ${shown.version} of **${view}** is ready. The light is warmer and the joints are lighter.\n\n1. The outlines match your original.\n2. The sky is *brighter* than in the other views; say so if you want it calmer.`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.RENDERISM_DATA_DIR) {
    console.error("Set RENDERISM_DATA_DIR to the folder the heavy project is made in, so that it does not land among your own projects by mistake.");
    process.exit(1);
  }
  const project = createProject({ title: "Heavy project (for measuring)" });
  const versions = await addRenders(project.id, await addViews(project.id));
  addConversation(project.id, versions);
  console.log(`project ${project.id}`);
  process.exit(0);
}
