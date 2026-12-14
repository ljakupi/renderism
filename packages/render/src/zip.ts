// A zip file written as a stream: entries are stored, not compressed (renders are PNG and JPEG,
// which do not shrink), and each file is read in chunks, so a zip of 4K files never sits in memory.
// The CRC-32 and sizes of an entry follow its data in a data descriptor; the central directory at
// the end has them too, with the zip64 records once the archive passes 4 GB.
import { createReadStream } from "node:fs";
import { crc32 } from "node:zlib";

/** One entry: a file on disk, or a few bytes made in memory (the notes file). */
export type ZipSource = { name: string; path: string } | { name: string; data: Uint8Array };

const MAX_32 = 0xffffffff;
/** Bit 3: sizes and CRC in a data descriptor after the data; bit 11: the name is UTF-8. */
const FLAGS = 0x0808;
const STORED = 0;
const VERSION = 20;
const VERSION_ZIP64 = 45;

type Written = { name: Buffer; crc: number; size: number; offset: number };

/** The date and time of now, in the MS-DOS form zip headers carry. */
function dosTime(date: Date): { time: number; day: number } {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

async function* chunksOf(source: ZipSource): AsyncGenerator<Uint8Array> {
  if ("data" in source) {
    yield source.data;
    return;
  }
  for await (const chunk of createReadStream(source.path, { highWaterMark: 1 << 20 })) {
    if (!(chunk instanceof Uint8Array)) throw new Error(`${source.name} could not be read as bytes`);
    yield chunk;
  }
}

/** The zip of `sources`, in their order, as a stream of bytes. */
export async function* zipStream(sources: readonly ZipSource[]): AsyncGenerator<Uint8Array> {
  const { time, day } = dosTime(new Date());
  const written: Written[] = [];
  let offset = 0;

  for (const source of sources) {
    const name = Buffer.from(source.name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(VERSION, 4);
    local.writeUInt16LE(FLAGS, 6);
    local.writeUInt16LE(STORED, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt16LE(name.length, 26);
    yield local;
    yield name;

    let crc = 0;
    let size = 0;
    for await (const chunk of chunksOf(source)) {
      crc = crc32(chunk, crc);
      size += chunk.byteLength;
      yield chunk;
    }
    // One file of 4 GB would need zip64 sizes in its local header too; no render comes near it.
    if (size >= MAX_32) throw new Error(`${source.name} is larger than 4 GB and cannot be put in the zip`);
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc, 4);
    descriptor.writeUInt32LE(size, 8);
    descriptor.writeUInt32LE(size, 12);
    yield descriptor;

    written.push({ name, crc, size, offset });
    offset += local.length + name.length + size + descriptor.length;
  }

  const directoryStart = offset;
  for (const entry of written) {
    const far = entry.offset >= MAX_32;
    const extra = Buffer.alloc(far ? 12 : 0);
    if (far) {
      extra.writeUInt16LE(0x0001, 0);
      extra.writeUInt16LE(8, 2);
      extra.writeBigUInt64LE(BigInt(entry.offset), 4);
    }
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(far ? VERSION_ZIP64 : VERSION, 4);
    central.writeUInt16LE(far ? VERSION_ZIP64 : VERSION, 6);
    central.writeUInt16LE(FLAGS, 8);
    central.writeUInt16LE(STORED, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(entry.crc, 16);
    central.writeUInt32LE(entry.size, 20);
    central.writeUInt32LE(entry.size, 24);
    central.writeUInt16LE(entry.name.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt32LE(far ? MAX_32 : entry.offset, 42);
    yield central;
    yield entry.name;
    if (far) yield extra;
    offset += central.length + entry.name.length + extra.length;
  }
  const directorySize = offset - directoryStart;

  const zip64 = directoryStart >= MAX_32 || directorySize >= MAX_32 || written.length >= 0xffff;
  if (zip64) {
    const record = Buffer.alloc(56);
    record.writeUInt32LE(0x06064b50, 0);
    record.writeBigUInt64LE(44n, 4);
    record.writeUInt16LE(VERSION_ZIP64, 12);
    record.writeUInt16LE(VERSION_ZIP64, 14);
    record.writeBigUInt64LE(BigInt(written.length), 24);
    record.writeBigUInt64LE(BigInt(written.length), 32);
    record.writeBigUInt64LE(BigInt(directorySize), 40);
    record.writeBigUInt64LE(BigInt(directoryStart), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(offset), 8);
    locator.writeUInt32LE(1, 16);
    yield record;
    yield locator;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Math.min(written.length, 0xffff), 8);
  end.writeUInt16LE(Math.min(written.length, 0xffff), 10);
  end.writeUInt32LE(Math.min(directorySize, MAX_32), 12);
  end.writeUInt32LE(Math.min(directoryStart, MAX_32), 16);
  yield end;
}
