import { inflateRawSync } from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

export const DEFAULT_MAX_UNCOMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MB

export interface ZipEntryMeta {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  method: number;
  localHeaderOffset: number;
}

export interface ExtractedCsvResult {
  fileName: string;
  csvText: string;
  availableCsvFiles: string[];
}

export class ZipExtractError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ZipExtractError';
    this.statusCode = statusCode;
  }
}

export function isZipBuffer(buf: Buffer): boolean {
  return buf.length >= 4 && buf.readUInt32LE(0) === LFH_SIG;
}

function isSafeEntryPath(name: string): boolean {
  if (!name || name.includes('\0') || name.includes('\\')) return false;
  if (name.startsWith('/') || name.endsWith('/')) return false;
  const parts = name.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return false;
  if (parts[0] === '__MACOSX') return false;
  const base = parts[parts.length - 1];
  if (base.startsWith('._')) return false;
  return true;
}

function findEocdOffset(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65_557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG && i + 22 + buf.readUInt16LE(i + 20) === buf.length) {
      return i;
    }
  }
  return -1;
}

/**
 * Lists safe file entries from a standard ZIP archive's Central Directory.
 */
export function listZipEntries(buf: Buffer): ZipEntryMeta[] {
  if (buf.length < 22) {
    throw new ZipExtractError('Invalid ZIP archive: buffer too small.');
  }
  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset < 0) {
    throw new ZipExtractError('Invalid ZIP archive: End of Central Directory record not found.');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (cdOffset === 0xffffffff || cdSize === 0xffffffff || totalEntries === 0xffff) {
    throw new ZipExtractError('ZIP64 archives are not supported; please upload the extracted CSV.');
  }
  if (cdOffset + cdSize > buf.length) {
    throw new ZipExtractError('Invalid ZIP archive: Central Directory exceeds buffer bounds.');
  }

  const entries: ZipEntryMeta[] = [];
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < totalEntries && cursor + 46 <= cdEnd; i++) {
    if (buf.readUInt32LE(cursor) !== CD_SIG) {
      throw new ZipExtractError('Invalid ZIP archive: corrupt Central Directory signature.');
    }
    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > cdEnd) {
      throw new ZipExtractError('Invalid ZIP archive: truncated entry filename.');
    }

    const name = buf.subarray(nameStart, nameEnd).toString('utf8');
    if (isSafeEntryPath(name)) {
      if ((flags & 0x0001) !== 0) {
        throw new ZipExtractError(`Encrypted ZIP entries are not supported ("${name}").`);
      }
      if (
        compressedSize === 0xffffffff ||
        uncompressedSize === 0xffffffff ||
        localHeaderOffset === 0xffffffff
      ) {
        throw new ZipExtractError(
          `ZIP64 entry "${name}" is not supported; please upload the extracted CSV.`,
        );
      }
      entries.push({
        name,
        compressedSize,
        uncompressedSize,
        method,
        localHeaderOffset,
      });
    }

    cursor = nameEnd + extraLen + commentLen;
  }

  return entries;
}

function scoreCsvCandidate(entry: ZipEntryMeta): number {
  const lower = entry.name.toLowerCase();
  let score = 0;
  if (/(^|[^a-z])(womens?|woman|females?)([^a-z]|$)/i.test(lower)) score -= 100;
  if (/(^|[^a-z])(mens?|males?)([^a-z]|$)/i.test(lower)) score += 50;
  if (/player|rating|fc2|fifa|sofifa/i.test(lower)) score += 25;
  if (/team|club|coach|manager|nation/i.test(lower) && !/player/i.test(lower)) score -= 20;
  return score;
}

function readEntryData(buf: Buffer, entry: ZipEntryMeta, maxUncompressedBytes: number): Buffer {
  if (entry.uncompressedSize > maxUncompressedBytes) {
    throw new ZipExtractError(
      `ZIP entry "${entry.name}" exceeds maximum uncompressed size limit (${maxUncompressedBytes} bytes).`,
    );
  }
  const lfh = entry.localHeaderOffset;
  if (lfh + 30 > buf.length || buf.readUInt32LE(lfh) !== LFH_SIG) {
    throw new ZipExtractError(`Invalid ZIP archive: corrupt local file header for "${entry.name}".`);
  }
  const nameLen = buf.readUInt16LE(lfh + 26);
  const extraLen = buf.readUInt16LE(lfh + 28);
  const dataStart = lfh + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    throw new ZipExtractError(`Invalid ZIP archive: truncated data for "${entry.name}".`);
  }

  const compressed = buf.subarray(dataStart, dataEnd);
  if (entry.method === 0) {
    if (compressed.length > maxUncompressedBytes) {
      throw new ZipExtractError(
        `ZIP entry "${entry.name}" exceeds maximum uncompressed size limit (${maxUncompressedBytes} bytes).`,
      );
    }
    return compressed;
  }
  if (entry.method === 8) {
    try {
      const inflated = inflateRawSync(compressed, { maxOutputLength: maxUncompressedBytes });
      if (inflated.length > maxUncompressedBytes) {
        throw new ZipExtractError(
          `ZIP entry "${entry.name}" exceeds maximum uncompressed size limit (${maxUncompressedBytes} bytes).`,
        );
      }
      return inflated;
    } catch (err) {
      if (err instanceof ZipExtractError) throw err;
      const code = (err as { code?: string })?.code;
      if (code === 'ERR_BUFFER_TOO_LARGE' || /cannot create a buffer larger|maxOutputLength/i.test(String(err))) {
        throw new ZipExtractError(
          `ZIP entry "${entry.name}" exceeds maximum uncompressed size limit (${maxUncompressedBytes} bytes).`,
        );
      }
      throw new ZipExtractError(
        `Failed to decompress ZIP entry "${entry.name}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  throw new ZipExtractError(
    `Unsupported ZIP compression method (${entry.method}) for "${entry.name}".`,
  );
}

/**
 * Extracts the best men's player CSV (or explicit `preferredFileName`) from a ZIP archive
 * using Node's built-in `zlib` with zip-slip and zip-bomb protection.
 */
export function extractCsvFromZip(
  buf: Buffer,
  preferredFileName?: string,
  maxUncompressedBytes = DEFAULT_MAX_UNCOMPRESSED_BYTES,
): ExtractedCsvResult {
  const entries = listZipEntries(buf);
  const csvEntries = entries.filter((e) => e.name.toLowerCase().endsWith('.csv'));
  if (csvEntries.length === 0) {
    throw new ZipExtractError('No .csv files were found inside the ZIP archive.');
  }

  const availableCsvFiles = csvEntries.map((e) => e.name);
  let target: ZipEntryMeta | undefined;

  if (preferredFileName && preferredFileName.trim()) {
    const wanted = preferredFileName.trim().toLowerCase();
    target =
      csvEntries.find((e) => e.name.toLowerCase() === wanted) ??
      csvEntries.find((e) => e.name.toLowerCase().endsWith(`/${wanted}`));
    if (!target) {
      throw new ZipExtractError(
        `Requested CSV "${preferredFileName}" not found in ZIP. Available: ${availableCsvFiles.join(', ')}`,
      );
    }
  } else {
    target = [...csvEntries].sort((a, b) => {
      const scoreDiff = scoreCsvCandidate(b) - scoreCsvCandidate(a);
      if (scoreDiff !== 0) return scoreDiff;
      return b.uncompressedSize - a.uncompressedSize;
    })[0];
  }

  const raw = readEntryData(buf, target, maxUncompressedBytes);
  return {
    fileName: target.name,
    csvText: raw.toString('utf8'),
    availableCsvFiles,
  };
}
