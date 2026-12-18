import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import {
  extractCsvFromZip,
  isZipBuffer,
  listZipEntries,
} from '../packs/zip-extract.js';
import {
  assertSafeRemoteUrl,
  fetchSafeRemoteBuffer,
} from '../packs/remote-fetch.js';

/**
 * Minimal standard ZIP builder for unit tests (supports method 0 STORED and 8 DEFLATED).
 */
function buildTestZip(
  entries: Array<{ name: string; content: string | Buffer; method?: 0 | 8 }>,
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = typeof entry.content === 'string' ? Buffer.from(entry.content, 'utf8') : entry.content;
    const method = entry.method ?? 8;
    const compressedBuf = method === 8 ? deflateRawSync(rawBuf) : rawBuf;

    // Local File Header (30 bytes + name + compressed data)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0, 6); // flags
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10); // mod time
    lfh.writeUInt16LE(0, 12); // mod date
    lfh.writeUInt32LE(0, 14); // crc32 (unused by reader)
    lfh.writeUInt32LE(compressedBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    localParts.push(lfh, nameBuf, compressedBuf);

    // Central Directory Header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(0, 16);
    cdh.writeUInt32LE(compressedBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressedBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

describe('Zero-dependency ZIP CSV extractor', () => {
  it('extracts DEFLATED and STORED ZIPs, auto-selects Men CSV over Women CSV, and honors preferredFileName', () => {
    const zip = buildTestZip([
      { name: '__MACOSX/._EAFC26-Men.csv', content: 'junk', method: 0 },
      { name: '../traversal.csv', content: 'evil', method: 0 },
      { name: 'EAFC26-Women.csv', content: 'name,club\nSam Kerr,Chelsea\n'.repeat(20), method: 8 },
      { name: 'EAFC26-Men.csv', content: 'name,club\nCole Palmer,Chelsea\n', method: 8 },
      { name: 'extra.csv', content: 'name,club\nStored Player,Chelsea\n', method: 0 },
    ]);

    expect(isZipBuffer(zip)).toBe(true);
    expect(isZipBuffer(Buffer.from('name,club\nCole,Chelsea'))).toBe(false);

    const entries = listZipEntries(zip);
    expect(entries.some((e) => e.name === 'EAFC26-Men.csv')).toBe(true);
    expect(entries.some((e) => e.name.includes('..'))).toBe(false);

    const autoPicked = extractCsvFromZip(zip);
    expect(autoPicked.fileName).toBe('EAFC26-Men.csv');
    expect(autoPicked.csvText).toContain('Cole Palmer');
    expect(autoPicked.availableCsvFiles).toContain('EAFC26-Men.csv');
    expect(autoPicked.availableCsvFiles).toContain('extra.csv');

    const explicit = extractCsvFromZip(zip, 'extra.csv');
    expect(explicit.fileName).toBe('extra.csv');
    expect(explicit.csvText).toContain('Stored Player');
  });

  it('rejects zip-bomb entries exceeding maxUncompressedBytes', () => {
    const bigCsv = 'a,b,c\n' + '1,2,3\n'.repeat(2000);
    const zip = buildTestZip([{ name: 'players.csv', content: bigCsv, method: 8 }]);
    expect(() => extractCsvFromZip(zip, undefined, 1024)).toThrow(/size limit|exceeds/i);
  });
});

describe('SSRF-safe HTTPS remote fetcher', () => {
  const publicLookup = async () => [{ address: '35.244.233.98', family: 4 }];

  it('blocks non-HTTPS, loopback, private, link-local, localhost, and private DNS resolutions', async () => {
    await expect(assertSafeRemoteUrl('http://www.kaggle.com/a.csv', publicLookup)).rejects.toThrow(
      /https/i,
    );
    await expect(assertSafeRemoteUrl('https://127.0.0.1/a.csv', publicLookup)).rejects.toThrow(
      /private|blocked|local/i,
    );
    await expect(assertSafeRemoteUrl('https://169.254.169.254/latest', publicLookup)).rejects.toThrow(
      /private|blocked|local/i,
    );
    await expect(assertSafeRemoteUrl('https://10.0.0.1/a.csv', publicLookup)).rejects.toThrow(
      /private|blocked|local/i,
    );
    await expect(assertSafeRemoteUrl('https://localhost/a.csv', publicLookup)).rejects.toThrow(
      /private|blocked|local/i,
    );
    await expect(
      assertSafeRemoteUrl('https://evil.example/a.csv', async () => [
        { address: '192.168.1.10', family: 4 },
      ]),
    ).rejects.toThrow(/private|blocked|local/i);
  });

  it('strips Authorization on cross-origin redirect and blocks redirects to private hosts', async () => {
    const seenHeaders: Array<Record<string, string>> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const hdrs: Record<string, string> = {};
      if (init?.headers) {
        new Headers(init.headers).forEach((v, k) => {
          hdrs[k.toLowerCase()] = v;
        });
      }
      seenHeaders.push(hdrs);

      if (url.startsWith('https://www.kaggle.com/')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://storage.googleapis.com/kaggle-bucket/fc27.zip' },
        });
      }
      return new Response('name,club\nCole Palmer,Chelsea', {
        status: 200,
        headers: { 'content-type': 'text/csv' },
      });
    };

    const res = await fetchSafeRemoteBuffer(
      'https://www.kaggle.com/api/v1/datasets/download/mikedpad/ea-sports-fc27-player-ratings',
      {
        headers: { Authorization: 'Basic secret-token' },
        fetchFn: mockFetch,
        lookupFn: publicLookup,
      },
    );
    expect(res.finalUrl).toBe('https://storage.googleapis.com/kaggle-bucket/fc27.zip');
    expect(res.buffer.toString('utf8')).toContain('Cole Palmer');
    expect(seenHeaders[0].authorization).toBe('Basic secret-token');
    expect(seenHeaders[1].authorization).toBeUndefined();

    // Redirect to loopback must be blocked
    const evilRedirectFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://127.0.0.1:7779/api/saves' },
      });
    await expect(
      fetchSafeRemoteBuffer('https://example.com/pack.csv', {
        fetchFn: evilRedirectFetch,
        lookupFn: publicLookup,
      }),
    ).rejects.toThrow(/private|blocked|local/i);
  });

  it('enforces maxBytes download cap', async () => {
    const bigFetch: typeof fetch = async () =>
      new Response(Buffer.alloc(4096, 65), { status: 200 });
    await expect(
      fetchSafeRemoteBuffer('https://example.com/huge.csv', {
        maxBytes: 1024,
        fetchFn: bigFetch,
        lookupFn: publicLookup,
      }),
    ).rejects.toThrow(/size limit|exceeds/i);
  });
});
