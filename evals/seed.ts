// Creates a local project from a fixture folder, at no API cost:
//   node evals/seed.ts <fixture name>        (for example: sample-building, modern-house)
// Fixtures are folders under evals/fixtures (in git) or evals/local (the owner's own files, never in git).
// Prints the project id and its address in the app.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createProject, INPUT_KINDS, saveInput, START_MODES, updateProject, type InputKind, type StartMode } from "@renderism/core";

type Fixture = { title: string; startMode: StartMode; inputs: { file: string; kind: InputKind }[] };

const here = dirname(fileURLToPath(import.meta.url));
const fixtureDirs = [resolve(here, "fixtures"), resolve(here, "local")];
const available = () => fixtureDirs.filter((d) => existsSync(d)).flatMap((d) => readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name));

export function readFixture(name: string): { dir: string; fixture: Fixture } {
  const safe = /^[a-z0-9-]+$/.test(name);
  const dir = (safe && fixtureDirs.map((d) => resolve(d, name)).find((d) => existsSync(resolve(d, "fixture.json")))) || resolve(fixtureDirs[0]!, name);
  const manifest = resolve(dir, "fixture.json");
  if (!safe || !existsSync(manifest)) throw new Error(`unknown fixture "${name}"; available: ${available().join(", ")}`);
  const fixture = JSON.parse(readFileSync(manifest, "utf8")) as Fixture;
  if (!fixture.title || !START_MODES.includes(fixture.startMode)) throw new Error(`${manifest}: needs a title and a valid startMode`);
  for (const input of fixture.inputs) {
    if (!INPUT_KINDS.includes(input.kind)) throw new Error(`${manifest}: unknown input kind "${input.kind}"`);
    if (!existsSync(resolve(dir, input.file))) throw new Error(`${manifest}: missing file ${input.file}`);
  }
  return { dir, fixture };
}

export function seedFixture(name: string): string {
  const { dir, fixture } = readFixture(name);
  const project = createProject({ title: `${fixture.title} (fixture)` });
  updateProject(project.id, { startMode: fixture.startMode });
  for (const input of fixture.inputs) {
    saveInput(project.id, { filename: input.file.split("/").pop()!, mime: "", bytes: readFileSync(resolve(dir, input.file)), kind: input.kind });
  }
  return project.id;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const name = process.argv[2];
  if (!name) {
    console.error(`usage: node evals/seed.ts <fixture>\navailable: ${available().join(", ")}`);
    process.exit(1);
  }
  const id = seedFixture(name);
  console.log(`project ${id}\nhttp://localhost:3100/projects/${id}`);
  process.exit(0);
}
