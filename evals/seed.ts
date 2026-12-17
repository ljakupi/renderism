// Creates a local project from a fixture folder, at no API cost:
//   node evals/seed.ts <fixture name>        (for example: sample-building, modern-house)
// Fixtures are folders under evals/fixtures (in git) or evals/local (the owner's own files, never in git).
// Prints the project id and its address in the app.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { blenderWorker, registerBlenderJobs, startSkpImport } from "@renderism/blender";
import { createProject, INPUT_KINDS, saveInput, waitForJob, type InputKind } from "@renderism/core";
import { measureImage } from "@renderism/render";
import { registerSkpJobs, startSkpMaterials } from "@renderism/skp";

type Fixture = { title: string; startMode: "existing"; inputs: { file: string; kind: InputKind }[] };

const here = dirname(fileURLToPath(import.meta.url));
/** The owner's own folder, never in git. RENDERISM_EVALS_LOCAL replaces it (tests point it at a temporary folder). */
export const localDir = () => process.env.RENDERISM_EVALS_LOCAL ?? resolve(here, "local");
const fixtureDirs = () => [resolve(here, "fixtures"), localDir()];
const available = () => fixtureDirs().filter((d) => existsSync(d)).flatMap((d) => readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(resolve(d, e.name, "fixture.json"))).map((e) => e.name));

/**
 * The folder of a fixture: under evals/fixtures or under the owner's local folder. A name found in both is
 * refused: which images are meant, a committed sample or a real design, must never be a guess.
 */
export function fixtureDir(name: string): string {
  const found = /^[a-z0-9-]+$/.test(name) ? fixtureDirs().map((d) => resolve(d, name)).filter((d) => existsSync(resolve(d, "fixture.json"))) : [];
  if (found.length > 1) throw new Error(`the fixture name "${name}" exists both in evals/fixtures and in the owner's local folder (${localDir()}); rename the local one`);
  const [dir] = found;
  if (!dir) throw new Error(`unknown fixture "${name}"; available: ${available().join(", ")}`);
  return dir;
}

/** Whether a fixture's files are in the owner's local folder (a real design, never in git). */
export const isLocalFixture = (name: string) => fixtureDir(name).startsWith(resolve(localDir()) + sep);

export function readFixture(name: string): { dir: string; fixture: Fixture } {
  const dir = fixtureDir(name);
  const manifest = resolve(dir, "fixture.json");
  const fixture = JSON.parse(readFileSync(manifest, "utf8")) as Fixture;
  if (!fixture.title || fixture.startMode !== "existing") throw new Error(`${manifest}: needs a title and the startMode "existing", the only way a new project starts`);
  for (const input of fixture.inputs) {
    if (!INPUT_KINDS.includes(input.kind)) throw new Error(`${manifest}: unknown input kind "${input.kind}"`);
    if (!existsSync(resolve(dir, input.file))) throw new Error(`${manifest}: missing file ${input.file}`);
  }
  return { dir, fixture };
}

export async function seedFixture(name: string): Promise<string> {
  const { dir, fixture } = readFixture(name);
  const project = createProject({ title: `${fixture.title} (fixture)` });
  registerSkpJobs();
  registerBlenderJobs();
  for (const input of fixture.inputs) {
    const bytes = readFileSync(resolve(dir, input.file));
    const saved = saveInput(project.id, { filename: input.file.split("/").pop()!, mime: "", bytes, kind: input.kind, size: await measureImage(bytes) });
    // Read as in the app when a SketchUp file is added, but waited for, so that everything is there when
    // the command ends. As there, a file that cannot be read stays in the project.
    for (const started of [startSkpMaterials(saved), startSkpImport(saved)]) {
      const job = started && await waitForJob(started.id);
      if (job?.status === "failed") console.warn(`${input.file}: ${job.reason}`);
    }
  }
  await blenderWorker().stop(); // it would keep the command running
  return project.id;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const name = process.argv[2];
  if (!name) {
    console.error(`usage: node evals/seed.ts <fixture>\navailable: ${available().join(", ")}`);
    process.exit(1);
  }
  const id = await seedFixture(name);
  console.log(`project ${id}\nhttp://localhost:3100/projects/${id}`);
  process.exit(0);
}
