import { tr } from '@atlas/core';
import type { Steps } from '@atlas/core';
import { Inflate, Zip, ZipDeflate, ZipPassThrough } from 'fflate';

/**
 * What an archive may ask of the device. A zip states sizes it need not keep to, and 1 MB of it
 * can expand to 1 GB, so the output is counted while it is written instead of trusted.
 */
export const ARCHIVE_LIMITS = {
  /**
   * Expanded size of the entry that is read. Only one ever is (`doc.kml`, or a backup's JSON),
   * so this is also the most an archive expands to. V8 cannot hold a longer string.
   */
  entryBytes: 512 * 1024 * 1024 - 1024,
  /** A backup holds one GPX per track beside its JSON. */
  entries: 65_535,
} as const;

/** Compressed bytes inflated between pauses. Deflate tops out near 1000:1, so 8 MB of output. */
const INFLATE_CHUNK = 8 * 1024;
const DEFLATE_CHUNK = 32 * 1024;
const DECODE_CHUNK = 64 * 1024;

const u16 = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number): number => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;

const corrupt = (): Error => new Error(tr('The archive is damaged or is not a zip file'));

interface DirectoryEntry {
  name: string;
  method: number;
  compressedBytes: number;
  bytes: number;
  /** Where the entry's local header starts. */
  offset: number;
}

/** The archive's own table of contents, which sits at its end. */
function readDirectory(bytes: Uint8Array, maxEntries: number): DirectoryEntry[] {
  // The end record is 22 bytes plus a comment of at most 64 KB.
  let end = bytes.length - 22;
  const earliest = Math.max(0, end - 0xffff);
  while (end >= earliest && u32(bytes, end) !== 0x06054b50) end--;
  if (end < earliest || end < 0) throw corrupt();
  const count = u16(bytes, end + 10);
  let at = u32(bytes, end + 16);
  if (count === 0xffff || at === 0xffffffff)
    throw new Error(tr('Zip64 archives are not supported'));
  if (count > maxEntries)
    throw new Error(tr('The archive holds more than {maxEntries} files', { maxEntries }));

  const names = new TextDecoder();
  const entries: DirectoryEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) throw corrupt();
    const nameLength = u16(bytes, at + 28);
    entries.push({
      name: names.decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      method: u16(bytes, at + 10),
      compressedBytes: u32(bytes, at + 20),
      bytes: u32(bytes, at + 24),
      offset: u32(bytes, at + 42),
    });
    at += 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
  }
  return entries;
}

/**
 * Read the one entry `pick` chooses from the archive's names, or null when it chooses none.
 * Everything else stays compressed.
 */
export function* unzipEntrySteps(
  bytes: Uint8Array,
  pick: (names: string[]) => string | undefined,
  limits: { entryBytes: number; entries: number } = ARCHIVE_LIMITS,
): Steps<Uint8Array | null> {
  const directory = readDirectory(bytes, limits.entries);
  const wanted = pick(directory.map((entry) => entry.name));
  const entry = directory.find(({ name }) => name === wanted);
  if (!entry) return null;

  const tooLarge = (): Error =>
    new Error(
      tr('“{name}” expands to more than {entryBytes} MB', {
        name: entry.name,
        entryBytes: Math.floor(limits.entryBytes / 1024 / 1024),
      }),
    );
  if (entry.bytes > limits.entryBytes) throw tooLarge();
  const { offset } = entry;
  if (offset + 30 > bytes.length || u32(bytes, offset) !== 0x04034b50) throw corrupt();
  const start = offset + 30 + u16(bytes, offset + 26) + u16(bytes, offset + 28);
  const packed = bytes.subarray(start, start + entry.compressedBytes);
  if (packed.length !== entry.compressedBytes) throw corrupt();
  if (entry.method === 0) return packed;
  if (entry.method !== 8) throw new Error(tr('The archive uses an unsupported compression method'));

  // Sized as declared; a stream that writes past its own declaration is not a real one.
  const out = new Uint8Array(entry.bytes);
  let written = 0;
  const inflate = new Inflate((chunk) => {
    if (written + chunk.length > entry.bytes) throw corrupt();
    out.set(chunk, written);
    written += chunk.length;
  });
  for (let at = 0; at < packed.length; at += INFLATE_CHUNK) {
    inflate.push(packed.subarray(at, at + INFLATE_CHUNK), at + INFLATE_CHUNK >= packed.length);
    yield Math.min(1, (at + INFLATE_CHUNK) / packed.length);
  }
  if (written !== entry.bytes) throw corrupt();
  return out;
}

export function* decodeUtf8Steps(bytes: Uint8Array): Steps<string> {
  const decoder = new TextDecoder();
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += DECODE_CHUNK) {
    parts.push(decoder.decode(bytes.subarray(at, at + DECODE_CHUNK), { stream: true }));
    yield at / bytes.length;
  }
  parts.push(decoder.decode());
  return parts.join('');
}

export interface ArchiveEntry {
  name: string;
  data: Uint8Array;
  /** Already compressed (a KMZ inside a backup): stored as it is. */
  stored?: boolean;
}

export function* zipSteps(entries: readonly ArchiveEntry[]): Steps<Uint8Array> {
  const total = entries.reduce((sum, { data }) => sum + data.length, 0) || 1;
  const chunks: Uint8Array[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failure ??= error;
    else chunks.push(chunk);
  });
  let done = 0;
  for (const { name, data, stored } of entries) {
    const file = stored ? new ZipPassThrough(name) : new ZipDeflate(name);
    zip.add(file);
    let at = 0;
    do {
      const next = at + DEFLATE_CHUNK;
      file.push(data.subarray(at, next), next >= data.length);
      if (failure) throw failure;
      yield Math.min(1, (done + Math.min(next, data.length)) / total);
      at = next;
    } while (at < data.length);
    done += data.length;
  }
  zip.end();
  if (failure) throw failure;
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
