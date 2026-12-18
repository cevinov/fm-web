import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { buildApp } from '../app.js';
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

  it('prefers mens_players.csv over womens_players.csv and rejects encrypted entries', () => {
    const zip = buildTestZip([
      { name: 'womens_players.csv', content: 'name,club\nSam Kerr,Chelsea\n'.repeat(20), method: 8 },
      { name: 'mens_players.csv', content: 'name,club\nCole Palmer,Chelsea\n', method: 8 },
    ]);
    const picked = extractCsvFromZip(zip);
    expect(picked.fileName).toBe('mens_players.csv');

    // Flip general purpose bit 0 (encrypted) in Central Directory entry
    const encZip = Buffer.from(buildTestZip([{ name: 'players.csv', content: 'a,b\n1,2\n', method: 0 }]));
    const cdPos = encZip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    encZip.writeUInt16LE(0x0001, cdPos + 8);
    expect(() => extractCsvFromZip(encZip)).toThrow(/encrypted/i);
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
    await expect(assertSafeRemoteUrl('https://localhost./a.csv', publicLookup)).rejects.toThrow(
      /private|blocked|local/i,
    );
  });

  it('blocks IPv6 loopback, ULA, link-local, NAT64, and hex-normalized IPv4-mapped IPv6 addresses', async () => {
    const blockedUrls = [
      'https://[::1]/a.csv',
      'https://[::ffff:127.0.0.1]/a.csv',
      'https://[::ffff:169.254.169.254]/latest',
      'https://[::ffff:10.0.0.1]/a.csv',
      'https://[64:ff9b::127.0.0.1]/a.csv',
      'https://[fe80::1]/a.csv',
      'https://[fc00::1]/a.csv',
    ];
    for (const url of blockedUrls) {
      await expect(assertSafeRemoteUrl(url, publicLookup)).rejects.toThrow(
        /private|blocked|local/i,
      );
    }
    await expect(
      assertSafeRemoteUrl('https://ipv6-loopback.example/a.csv', async () => [
        { address: '0:0:0:0:0:0:0:1', family: 6 },
      ]),
    ).rejects.toThrow(/private|blocked|local/i);

    // Public IPv6 and non-ULA 00fc::1 should be allowed
    await expect(assertSafeRemoteUrl('https://[2606:4700:4700::1111]/a.csv', publicLookup)).resolves.toBeInstanceOf(URL);
    await expect(assertSafeRemoteUrl('https://[fc::1]/a.csv', publicLookup)).resolves.toBeInstanceOf(URL);
  });

  it('handles malformed redirect Location and keeps direct-URL 401 errors generic', async () => {
    const badLocFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'http://[::1' },
      });
    await expect(
      fetchSafeRemoteBuffer('https://example.com/pack.csv', {
        fetchFn: badLocFetch,
        lookupFn: publicLookup,
      }),
    ).rejects.toThrow(/invalid Location/i);

    const deniedFetch: typeof fetch = async () => new Response('nope', { status: 403 });
    await expect(
      fetchSafeRemoteBuffer('https://example.com/private.csv', {
        fetchFn: deniedFetch,
        lookupFn: publicLookup,
      }),
    ).rejects.not.toThrow(/kaggle/i);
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

describe('Kaggle Credentials & 1-Click Pack Sync REST API', () => {
  let tmpDir: string;
  const publicLookup = async () => [{ address: '35.244.233.98', family: 4 }];
  const fc27Csv = [
    'id,common_name,first_name,last_name,overall,position,other_positions,club,league,country,gender,foot,birthdate,pace,shooting,passing,dribbling,defending,physicality,finishing,gk_reflexes',
    '257534,,Cole,Palmer,87,CAM,"RW ST",Chelsea,Premier League,England,Men\'s Football,Left,2002-05-06,82,86,87,89,52,70,88,',
    '227125,,Sam,Kerr,90,ST,"LW",Chelsea,Premier League,Australia,Women\'s Football,Right,1993-09-10,85,90,78,88,45,84,92,',
    '235883,,Robert,Sanchez,81,GK,"",Chelsea,Premier League,Spain,Men\'s Football,Right,1997-11-18,,,,,,,12,85',
  ].join('\n');

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-kaggle-sync-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('stores Kaggle credentials safely in meta.db without ever echoing the API key', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'boss', password: 'strong-password-123' },
    });
    const cookie = setup.headers['set-cookie'] as string;

    // Unauthenticated rejected
    const unauth = await app.inject({ method: 'GET', url: '/api/settings/kaggle' });
    expect(unauth.statusCode).toBe(401);

    const initial = await app.inject({
      method: 'GET',
      url: '/api/settings/kaggle',
      headers: { cookie },
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toEqual({ configured: false, source: 'none', username: null });

    const secretKey = 'super_secret_kaggle_key_999';
    const putJson = await app.inject({
      method: 'PUT',
      url: '/api/settings/kaggle',
      headers: { cookie },
      payload: { kaggleJson: JSON.stringify({ username: 'alice', key: secretKey }) },
    });
    expect(putJson.statusCode).toBe(200);
    expect(putJson.body).not.toContain(secretKey);
    expect(putJson.json()).toEqual({ configured: true, source: 'db', username: 'alice' });

    const after = await app.inject({
      method: 'GET',
      url: '/api/settings/kaggle',
      headers: { cookie },
    });
    expect(after.statusCode).toBe(200);
    expect(after.body).not.toContain(secretKey);
    expect(after.json()).toEqual({ configured: true, source: 'db', username: 'alice' });

    const del = await app.inject({
      method: 'DELETE',
      url: '/api/settings/kaggle',
      headers: { cookie },
    });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual({ configured: false, source: 'none', username: null });

    // Reject ':' in username or control characters in kaggleJson
    const badColon = await app.inject({
      method: 'PUT',
      url: '/api/settings/kaggle',
      headers: { cookie },
      payload: { kaggleJson: JSON.stringify({ username: 'bad:user', key: 'valid_key' }) },
    });
    expect(badColon.statusCode).toBe(400);

    const badNewline = await app.inject({
      method: 'PUT',
      url: '/api/settings/kaggle',
      headers: { cookie },
      payload: { username: 'alice', key: 'secret\r\nX-Injected: 1' },
    });
    expect(badNewline.statusCode).toBe(400);

    await app.close();
  });

  it('pulls and unzips FC 27 ZIP from Kaggle API with Basic Auth and imports Chelsea cleanly', async () => {
    const zipBuf = buildTestZip([{ name: 'fc27_players.csv', content: fc27Csv, method: 8 }]);
    let capturedUrl = '';
    let capturedAuth = '';
    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = typeof input === 'string' ? input : input.toString();
      capturedAuth = new Headers(init?.headers).get('authorization') ?? '';
      return new Response(new Uint8Array(zipBuf), {
        status: 200,
        headers: { 'content-type': 'application/zip' },
      });
    };

    const app = await buildApp(
      { port: 0, dataDir: tmpDir },
      { remoteFetchFn: mockFetch, remoteLookupFn: publicLookup },
    );
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'boss', password: 'strong-password-123' },
    });
    const cookie = setup.headers['set-cookie'] as string;

    // Missing credentials returns 400
    const noCreds = await app.inject({
      method: 'POST',
      url: '/api/packs/sync/kaggle',
      headers: { cookie },
      payload: { datasetSlug: 'mikedpad/ea-sports-fc27-player-ratings' },
    });
    expect(noCreds.statusCode).toBe(400);

    // Save creds & test invalid slug
    await app.inject({
      method: 'PUT',
      url: '/api/settings/kaggle',
      headers: { cookie },
      payload: { username: 'alice', key: 'k-secret-42' },
    });
    const badSlug = await app.inject({
      method: 'POST',
      url: '/api/packs/sync/kaggle',
      headers: { cookie },
      payload: { datasetSlug: '../evil/slug' },
    });
    expect(badSlug.statusCode).toBe(400);

    // Pull FC 27 dataset
    const synced = await app.inject({
      method: 'POST',
      url: '/api/packs/sync/kaggle',
      headers: { cookie },
      payload: {
        datasetSlug: 'mikedpad/ea-sports-fc27-player-ratings',
        name: 'EA SPORTS FC 27',
        seasonYear: 2026,
      },
    });
    expect(synced.statusCode).toBe(201);
    expect(capturedUrl).toBe(
      'https://www.kaggle.com/api/v1/datasets/download/mikedpad/ea-sports-fc27-player-ratings',
    );
    expect(capturedAuth).toBe(`Basic ${Buffer.from('alice:k-secret-42').toString('base64')}`);
    expect(synced.body).not.toContain('k-secret-42');

    const body = synced.json();
    expect(body.pack.name).toBe('EA SPORTS FC 27');
    expect(body.pack.clubCount).toBe(1);
    expect(body.pack.playerCount).toBe(2);
    expect(body.sourceFileName).toBe('fc27_players.csv');

    // Verify Chelsea is selectable in world clubs preview using the new pack
    const clubsRes = await app.inject({
      method: 'GET',
      url: `/api/world/clubs?packId=${body.packId}`,
      headers: { cookie },
    });
    expect(clubsRes.statusCode).toBe(200);
    expect(clubsRes.json().clubs.some((c: { name: string }) => c.name === 'Chelsea')).toBe(true);

    await app.close();
  });

  it('blocks unsafe direct URLs and imports valid HTTPS CSV packs via /api/packs/sync/url', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(fc27Csv, {
        status: 200,
        headers: { 'content-type': 'text/csv; charset=utf-8' },
      });

    const app = await buildApp(
      { port: 0, dataDir: tmpDir },
      { remoteFetchFn: mockFetch, remoteLookupFn: publicLookup },
    );
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'boss', password: 'strong-password-123' },
    });
    const cookie = setup.headers['set-cookie'] as string;

    const badHttp = await app.inject({
      method: 'POST',
      url: '/api/packs/sync/url',
      headers: { cookie },
      payload: { url: 'http://example.com/players.csv' },
    });
    expect(badHttp.statusCode).toBe(400);

    const badLoopback = await app.inject({
      method: 'POST',
      url: '/api/packs/sync/url',
      headers: { cookie },
      payload: { url: 'https://127.0.0.1/players.csv' },
    });
    expect(badLoopback.statusCode).toBe(400);

    const ok = await app.inject({
      method: 'POST',
      url: '/api/packs/sync/url',
      headers: { cookie },
      payload: {
        url: 'https://cdn.example.com/fc27_players.csv',
        name: 'Direct FC 27',
        seasonYear: 2026,
      },
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().pack.name).toBe('Direct FC 27');
    expect(ok.json().pack.playerCount).toBe(2);

    await app.close();
  });
});
