// SketchUp files with geometry for the tests of issue #32, written while a test runs. OpenSKP, which reads
// the files for the app, can write them too; what it cannot write is put in afterwards here.
import { buildBlankVff, createVff, type VffBuilder } from "openskp";
import { openContainer } from "../../src/container.ts";
import { zip, type Entry } from "./skp-files.ts";

export type Point = [number, number, number];
/** Metres as the inches SketchUp keeps. */
export const m = (x: number, y: number, z: number): Point => [x / 0.0254, y / 0.0254, z / 0.0254];

type FaceOptions = Parameters<VffBuilder["addFace"]>[1];
type Target = { addFace(points: Point[], options?: FaceOptions): void };

export const newModel = () => createVff(buildBlankVff(), { guidSeed: 32, saveTime: 1_765_000_000, definitionTime: 1_765_000_000 });

/** The faces of a box in metres, with one corner at `at`. */
export function box(target: Target, size: Point, options?: FaceOptions, at: Point = [0, 0, 0]) {
  const p = (a: number, b: number, c: number) => m(at[0] + a * size[0], at[1] + b * size[1], at[2] + c * size[2]);
  for (const face of [
    [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)],
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
    [p(1, 1, 0), p(0, 1, 0), p(0, 1, 1), p(1, 1, 1)],
    [p(0, 1, 0), p(0, 0, 0), p(0, 0, 1), p(0, 1, 1)],
  ]) target.addFace(face, options);
}

/** One record of model.dat, with the records in it. OpenSKP does not export its type. */
type VffRecord = { tag: number; payload: Uint8Array; children: VffRecord[] | null; child(tag: number): VffRecord | null };

/** What a scene keeps, as SketchUp has it in a scene's properties. */
export const KEEPS = { camera: 0x001, tags: 0x020, sectionPlanes: 0x040, hiddenGeometry: 0x080, hiddenObjects: 0x100 };
// The parts of a saved scene in model.dat, by OpenSKP's reader; the last two by skppy's.
const [SCENE, HEAD, NAME, PROPERTIES, HIDDEN_ENTITIES] = [29_000, 28_500, 28_501, 29_001, 29_003];
const [ACTIVE_SECTION_PLANES, ANGLE_IS_OVER_HEIGHT] = [29_009, 13_510];

/** A list of ids as a scene has it: the length of each id in bytes, then the id, its lowest byte first. */
const idList = (ids: number[]) => Uint8Array.from(ids.flatMap((id) => {
  const bytes: number[] = [];
  for (let rest = id; rest > 0; rest = Math.floor(rest / 256)) bytes.push(rest % 256);
  return [bytes.length, ...bytes];
}));

export type SceneChange = {
  /** What the scene keeps (KEEPS). */
  keeps: number;
  /** The single objects it hides, by their ids. */
  hides?: number[];
  /** The section planes it has switched on, by their ids. */
  cuts?: number[];
  /** Its angle is measured over the width of the picture. */
  angleOverWidth?: boolean;
};

/** Change what the scene called `name` keeps, hides and cuts, and how its angle is measured. OpenSKP writes none of it. */
export function changeScene(model: VffBuilder, name: string, { keeps, hides = [], cuts = [], angleOverWidth = false }: SceneChange) {
  const template = model._template as unknown as { buildPages(): void; sections: Map<number, VffRecord> };
  const build = template.buildPages.bind(template);
  template.buildPages = () => {
    build();
    const within = (record: VffRecord): VffRecord[] => [record, ...(record.children ?? []).flatMap(within)];
    const all = [...template.sections.values()].flatMap(within);
    const scene = all.find((record) => record.tag === SCENE && Buffer.from(record.child(HEAD)?.child(NAME)?.payload ?? []).toString() === name);
    const [properties, hidden, active] = [scene?.child(PROPERTIES), scene?.child(HIDDEN_ENTITIES), scene?.child(ACTIVE_SECTION_PLANES)];
    const angle = scene && within(scene).find((record) => record.tag === ANGLE_IS_OVER_HEIGHT);
    if (!properties || !hidden || !active || !angle) throw new Error(`no scene "${name}" in the file`);
    const flags = Buffer.alloc(4);
    flags.writeUInt32LE(keeps);
    properties.payload = new Uint8Array(flags);
    hidden.payload = idList(hides);
    active.payload = idList(cuts);
    angle.payload = Uint8Array.of(angleOverWidth ? 0 : 1);
  };
}

// The sun settings in model.dat, by skppy's reader: a block of records, each a tag, the length and the value.
const SUN_SETTINGS = 0x204;
const [LONGITUDE, LATITUDE, NORTH] = [0x6595, 0x6596, 0x6598];

/** Give the model a location of its own, as File > Geo-location does. `north` points to north, in the model's axes. */
export function geoReference(model: VffBuilder, { latitude, longitude, north }: { latitude: number; longitude: number; north: Point }) {
  model.setModelAttributes({ UsesGeoReferencing: true, Latitude: latitude, Longitude: longitude }, "GeoReference");
  const block = (model._template as unknown as { sections: Map<number, VffRecord> }).sections.get(SUN_SETTINGS);
  if (!block) throw new Error("no sun settings in the file");
  const bytes = Buffer.from(block.payload);
  const write = (tag: number, values: number[]) => {
    const head = Buffer.alloc(6);
    head.writeUInt16LE(tag);
    head.writeUInt32LE(values.length * 8, 2);
    const at = bytes.indexOf(head);
    if (at < 0) throw new Error(`no setting ${tag} in the file`);
    values.forEach((value, i) => bytes.writeDoubleLE(value, at + head.length + i * 8));
  };
  write(LATITUDE, [latitude]);
  write(LONGITUDE, [longitude]);
  write(NORTH, north);
  block.payload = new Uint8Array(bytes);
}

/** The same file with its archive written anew, each entry as `change` returns it. */
export async function rewrite(file: Uint8Array, change: (entry: Entry) => Entry): Promise<Buffer> {
  const bytes = Buffer.from(file);
  const entries: Entry[] = [];
  for (const [name, entry] of (await openContainer(bytes)).entries) {
    const chunks: Buffer[] = [];
    for await (const chunk of entry.chunks()) chunks.push(chunk);
    entries.push(change({ name, data: Buffer.concat(chunks) }));
  }
  return Buffer.concat([bytes.subarray(0, bytes.indexOf("PK\x03\x04", 0, "latin1")), zip(entries)]);
}

/** A .skp with one box and one saved scene of this name. */
export function houseWithScene(scene: string): Uint8Array {
  const model = newModel();
  model.addGroup("House", (group) => box(group, [4, 4, 3], { material: model.addMaterial("Oak", [150, 111, 51]) }));
  model.addScene(scene, m(2, -8, 1.6), m(2, 0, 0.5), { fov: 40 });
  return model.toBytes();
}
