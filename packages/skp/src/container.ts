// The container of a SketchUp file. Every .skp starts with two UTF-16 strings, "SketchUp Model" and the
// version in braces; since SketchUp 2021 a zip archive follows. The file comes from outside, so all of
// its contents are checked against the limits, and their names for paths, before any of them is unpacked.
import { crc32 } from "node:zlib";
import { fromBufferPromise, getFileNameLowLevel, validateFileName, type Entry, type ZipFile } from "yauzl";
import { damaged, notSketchUp, olderFormat, tooLarge, unsafeName } from "./refusals.ts";

export type Limits = {
  /** How many entries the archive may have. */
  maxEntries: number;
  /** What all entries together may take unpacked, in bytes. */
  maxUnpackedBytes: number;
};
/** Far above a large model (each component adds a thumbnail, each material a folder), far below what fills a disk. */
const DEFAULT_LIMITS: Limits = { maxEntries: 50_000, maxUnpackedBytes: 4 * 1024 ** 3 };

export type Container = {
  /** The version that saved the file, such as "26.2.0". */
  version: string;
  /** The archive's entries by name, with "/" between folders. */
  entries: Map<string, ContainerEntry>;
};
export type ContainerEntry = {
  size: number;
  /** The unpacked bytes. Fails when they are not the ones the archive promises: more, fewer or others. */
  chunks(): AsyncGenerator<Buffer>;
};

const FIRST_ZIP_VERSION = 21;
const ZIP_START = Buffer.from("PK\x03\x04", "latin1");
const STRING_MARK = Buffer.from([0xff, 0xfe, 0xff]);

/** A string of the header: a mark, its length in characters, and the characters in UTF-16. Null when there is none, or not all of it. */
function headerString(bytes: Buffer, start: number): { text: string; end: number } | null {
  const length = bytes[start + STRING_MARK.length];
  if (length === undefined || !bytes.subarray(start, start + STRING_MARK.length).equals(STRING_MARK)) return null;
  const from = start + STRING_MARK.length + 1;
  const end = from + length * 2;
  return end <= bytes.length ? { text: bytes.toString("utf16le", from, end), end } : null;
}

export async function openContainer(bytes: Buffer, limits: Partial<Limits> = {}): Promise<Container> {
  const magic = headerString(bytes, 0);
  if (magic?.text !== "SketchUp Model") throw notSketchUp();
  const versionString = headerString(bytes, magic.end);
  const version = /^\{(\d+(?:\.\d+)*)\}$/.exec(versionString?.text ?? "")?.[1];
  if (!versionString || !version) throw damaged("its header has no version");
  if (Number.parseInt(version, 10) < FIRST_ZIP_VERSION) throw olderFormat(version);

  const start = bytes.indexOf(ZIP_START, versionString.end);
  if (start < 0) throw damaged("nothing follows its header");
  return { version, entries: await readEntries(bytes.subarray(start), { ...DEFAULT_LIMITS, ...limits }) };
}

async function readEntries(archive: Buffer, { maxEntries, maxUnpackedBytes }: Limits): Promise<Map<string, ContainerEntry>> {
  // Names are decoded and checked below, where a bad one is told apart from a damaged archive.
  const zip = await orDamaged(fromBufferPromise(archive, { decodeStrings: false }));
  if (zip.entryCount > maxEntries) throw tooLarge(`${zip.entryCount} entries, at most ${maxEntries} are read`);

  const entries = new Map<string, ContainerEntry>();
  let unpacked = 0;
  const listed = zip.eachEntry();
  for (;;) {
    const { done, value: entry } = await orDamaged(listed.next());
    if (done) return entries;
    const name = getFileNameLowLevel(entry.generalPurposeBitFlag, entry.fileNameRaw, entry.extraFields, false);
    const unsafe = validateFileName(name);
    if (unsafe) throw unsafeName(unsafe);
    unpacked += entry.uncompressedSize;
    if (unpacked > maxUnpackedBytes) throw tooLarge(`it unpacks to more than ${maxUnpackedBytes} bytes`);
    entries.set(name, { size: entry.uncompressedSize, chunks: () => unpack(zip, entry, name) });
  }
}

async function* unpack(zip: ZipFile, entry: Entry, name: string): AsyncGenerator<Buffer> {
  let crc = 0;
  try {
    // The reader itself ends with an error when there are more or fewer bytes than the archive says.
    for await (const chunk of await zip.openReadStreamPromise(entry)) {
      if (!Buffer.isBuffer(chunk)) throw new Error("not read as bytes");
      crc = crc32(chunk, crc);
      yield chunk;
    }
  } catch (error) {
    throw damaged(`"${name}" cannot be unpacked: ${error instanceof Error ? error.message : String(error)}`, error);
  }
  if (crc !== entry.crc32) throw damaged(`the contents of "${name}" do not match their checksum`);
}

const orDamaged = <T>(reading: Promise<T>): Promise<T> =>
  reading.catch((error: unknown) => {
    throw damaged(error instanceof Error ? error.message : String(error), error);
  });
