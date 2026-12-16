// What a SketchUp file says about its surfaces, read without SketchUp, Blender or the geometry: the
// version, the thumbnail of the model, the materials with their texture images, and the tag colours.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { openContainer, type ContainerEntry, type Limits } from "./container.ts";
import { parseMaterial, type Color, type MaterialDescription, type PbrValues } from "./material-xml.ts";
import { damaged, tooLarge } from "./refusals.ts";

export type SkpMaterial = {
  /** As SketchUp shows it. */
  name: string;
  color: Color;
  /** 0 to 1; 1 is opaque. */
  opacity: number;
  /** The image and the real size of one repeat of it, in metres. */
  texture: { file: string; widthM: number; heightM: number } | null;
  pbr: PbrValues | null;
};
export type SkpContents = {
  version: string;
  thumbnail: string | null;
  materials: SkpMaterial[];
  /** The colour of each tag; the file keeps them among the materials, though no surface is made of them. */
  tags: { name: string; color: Color }[];
};
export type ExtractOptions = { limits?: Partial<Limits>; signal?: AbortSignal };

const THUMBNAIL = "meta/model_thumbnail.png";
const MATERIAL_XML = /^materials\/([^/]+)\/material\.xml$/;
const TAG_PREFIX = "Layer_";
/** A material.xml is read into memory whole. The largest in the sample model, with a renderer's settings in it, has 23 KB. */
const MAX_MATERIAL_XML_BYTES = 16 * 1024 * 1024;

/**
 * Read the .skp at `file` and write its thumbnail and textures under `outDir`, which is made when it is
 * missing. Files are named relative to `outDir`, with names that are safe on any disk. Nothing is
 * written before the whole list of contents has been checked and every material has been read.
 */
export async function extractSkp(file: string, outDir: string, { limits, signal }: ExtractOptions = {}): Promise<SkpContents> {
  const { version, entries } = await openContainer(await readFile(file, { signal }), limits);

  const surfaces: { entryName: string; description: MaterialDescription }[] = [];
  const tags: SkpContents["tags"] = [];
  for (const [entryName, entry] of entries) {
    const folder = MATERIAL_XML.exec(entryName)?.[1];
    if (!folder) continue;
    signal?.throwIfAborted();
    const description = await readMaterial(entryName, entry);
    if (folder.startsWith(TAG_PREFIX)) tags.push({ name: tagName(description.name), color: description.color });
    else surfaces.push({ entryName, description });
  }

  const write = async (entry: ContainerEntry, name: string) => {
    const path = join(outDir, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, entry.chunks(), { signal });
    return name;
  };
  await mkdir(outDir, { recursive: true });
  const thumbnail = entries.get(THUMBNAIL);
  const contents: SkpContents = { version, thumbnail: thumbnail ? await write(thumbnail, "thumbnail.png") : null, materials: [], tags };

  /** The file each image was written to: materials can share one. */
  const written = new Map<string, string>();
  const writeTexture = async (imageName: string): Promise<string | null> => {
    const image = entries.get(imageName);
    if (!image) return null;
    const file = written.get(imageName) ?? (await write(image, `textures/${written.size + 1}-${safeName(imageName)}`));
    written.set(imageName, file);
    return file;
  };
  for (const { entryName, description: { name, color, opacity, texture, pbr } } of surfaces) {
    const file = texture && (await writeTexture(textureEntryName(entryName, texture.path)));
    contents.materials.push({
      name: shownName(name), color, opacity,
      texture: texture && file ? { file, widthM: texture.widthM, heightM: texture.heightM } : null,
      pbr,
    });
  }
  return contents;
}

async function readMaterial(name: string, entry: ContainerEntry): Promise<MaterialDescription> {
  if (entry.size > MAX_MATERIAL_XML_BYTES) throw tooLarge(`"${name}" has ${entry.size} bytes`);
  const chunks: Buffer[] = [];
  for await (const chunk of entry.chunks()) chunks.push(chunk);
  const xml = Buffer.concat(chunks).toString("utf8");
  try {
    return parseMaterial(xml);
  } catch (error) {
    throw damaged(`"${name}" does not describe a material: ${error instanceof Error ? error.message : String(error)}`, error);
  }
}

/** The name in the archive of an image that a material.xml points to. It is only ever looked up among the entries, never on the disk. */
function textureEntryName(materialXml: string, path: string): string {
  const inArchive = path.replace(/\\/g, "/");
  return posix.normalize(inArchive.startsWith("./") ? `${posix.dirname(materialXml)}/${inArchive}` : inArchive);
}

/** SketchUp puts the names of its own library in brackets ("[Oak]", and "[Oak]1" for a copy) and shows them without. */
export const shownName = (name: string) => name.replace(/^\[([^\]]+)\]/, "$1");
const tagName = (name: string) => (name.startsWith(TAG_PREFIX) ? name.slice(TAG_PREFIX.length) : name);
const safeName = (entryName: string) => posix.basename(entryName).replace(/[^\w.-]+/g, "_").slice(-80);
