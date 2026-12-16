// SketchUp files for the tests of issue #30: the Modern House fixture, and small ones made here.
//
// A file saved by SketchUp 2021 or later is a 65-byte header (two UTF-16 strings, "SketchUp Model" and
// the version in braces, and 13 more bytes) followed by a zip. `skpFile` writes both as the fixture has them.
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

export const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../evals/fixtures/modern-house/modern-house-furnished.skp");

export type Entry = {
  name: string;
  data: string | Uint8Array;
  /** Compress it; entries are stored as they are otherwise. */
  deflate?: boolean;
  /** The unpacked size the archive claims, when it is not the real one. */
  claims?: number;
  /** The checksum the archive has for it, when it is not the real one. */
  checksum?: number;
};

const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe, 0xff, text.length]), Buffer.from(text, "utf16le")]);
/** The start of every SketchUp file, old and new. */
export const skpHeader = (version: string) =>
  Buffer.concat([utf16("SketchUp Model"), utf16(`{${version}}`), Buffer.from("564646080001001100010e073d", "hex")]);

export function zip(entries: Entry[]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const data = Buffer.from(entry.data);
    const packed = entry.deflate ? deflateRawSync(data) : data;
    const name = Buffer.from(entry.name, "utf8");
    // What the local header and the central directory say alike: flags (the name is UTF-8), method, time, date, CRC, sizes, lengths.
    const shared = Buffer.alloc(24);
    shared.writeUInt16LE(0x0800, 0);
    shared.writeUInt16LE(entry.deflate ? 8 : 0, 2);
    shared.writeUInt16LE(0x21, 6);
    shared.writeUInt32LE(entry.checksum ?? crc32(data), 8);
    shared.writeUInt32LE(packed.length, 12);
    shared.writeUInt32LE(entry.claims ?? data.length, 16);
    shared.writeUInt16LE(name.length, 20);
    local.push(Buffer.from("504b03041400", "hex"), shared, name, packed);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset, 10);
    central.push(Buffer.from("504b010214001400", "hex"), shared, rest, name);
    offset += 6 + shared.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

export const skpFile = (entries: Entry[], version = "26.2.0") => Buffer.concat([skpHeader(version), zip(entries)]);

const attr = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type MaterialSpec = {
  name: string;
  rgb?: [number, number, number];
  /** `path` as the file writes it: "./<file>" beside the material.xml, or from the root of the archive. */
  texture?: { path: string; xScale: number; yScale: number };
  pbr?: { metalness?: number; roughness?: number; normalScale?: number; occlusionStrength?: number };
};
/** A `material.xml` as SketchUp 2026 writes it. A physically based field that is not given is switched off, with its default value still there. */
export function materialXml({ name, rgb = [120, 110, 100], texture, pbr }: MaterialSpec): string {
  const file = texture ? attr(texture.path.split("/").pop() ?? "") : "";
  const scale = `xScale="${texture?.xScale ?? 1}" yScale="${texture?.yScale ?? 1}"`;
  const on = (value: number | undefined) => (value === undefined ? 0 : 1);
  return `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<materialDocument xmlns="http://sketchup.google.com/schemas/sketchup/1.0/material" xmlns:mat="http://sketchup.google.com/schemas/sketchup/1.0/material">
  <mat:material name="${attr(name)}" type="${texture ? 1 : 0}" workflow="${pbr ? 1 : 0}" colorRed="${rgb[0]}" colorGreen="${rgb[1]}" colorBlue="${rgb[2]}" colorizeType="0" trans="0" useTrans="0" pbrPromoState="0" hasTexture="${texture ? 1 : 0}">
${texture ? `    <mat:texture textureFilename="C:/Users/somebody/textures/${file}" ${scale} avgColor="4284646590">
      <mat:images>
        <mat:image id="1" path="${attr(texture.path)}" file_name="${file}"/>
      </mat:images>
    </mat:texture>
` : ""}    <mat:pbrMR ${scale}>
      <mat:enable_metalness>${on(pbr?.metalness)}</mat:enable_metalness>
      <mat:enable_roughness>${on(pbr?.roughness)}</mat:enable_roughness>
      <mat:roughness_texture_invert>0</mat:roughness_texture_invert>
      <mat:enable_normal>${on(pbr?.normalScale)}</mat:enable_normal>
      <mat:enable_occlusion>${on(pbr?.occlusionStrength)}</mat:enable_occlusion>
      <mat:metallicFactor>${pbr?.metalness ?? 1}</mat:metallicFactor>
      <mat:roughnessFactor>${pbr?.roughness ?? 1}</mat:roughnessFactor>
      <mat:normalMapStyle>1</mat:normalMapStyle>
      <mat:normalScale>${pbr?.normalScale ?? 1}</mat:normalScale>
      <mat:occlusionStrength>${pbr?.occlusionStrength ?? 1}</mat:occlusionStrength>
      <mat:baseColorFactor>4294967295</mat:baseColorFactor>
    </mat:pbrMR>
  </mat:material>
</materialDocument>
`;
}
export const materialEntry = (folder: string, spec: MaterialSpec): Entry => ({ name: `materials/${folder}/material.xml`, data: materialXml(spec) });

/** A complete small file with one plain material, and whatever else is given. */
export const smallSkp = (...more: Entry[]) => skpFile([materialEntry("[Oak]", { name: "[Oak]", rgb: [150, 111, 51] }), ...more]);

/** Files that cannot be read, each with what its message has to say. */
export const NOT_SKETCHUP = /\b(not|isn['’]t)\b.*SketchUp/i;
export const DAMAGED = /damaged|incomplete|not complete|cut (off|short)|corrupt/i;
/** The way out of the older format: save the file again as SketchUp 2021 or later. */
export const OLDER_FORMAT = /\b2021\b/;

/** Every file under `dir` with its bytes, except those under `except`. */
export function filesUnder(dir: string, except?: string): Map<string, string> {
  mkdirSync(dir, { recursive: true });
  const found = new Map<string, string>();
  for (const name of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    const full = join(dir, name);
    if (except && !relative(except, full).startsWith("..")) continue;
    if (statSync(full).isFile()) found.set(name, readFileSync(full).toString("base64"));
  }
  return found;
}
