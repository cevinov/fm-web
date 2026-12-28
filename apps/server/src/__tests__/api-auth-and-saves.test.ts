import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import type WebSocket from 'ws';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openMetaDb } from '../db/meta-db.js';
import { closeSaveDbHandles, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { MatchHub } from '../ws/match-ws.js';

const SAMPLE_EAFC_CSV = [
  'long_name,short_name,player_positions,overall,potential,age,club_name,league_name,nationality_name,value_eur,wage_eur,club_jersey_number,pace,shooting,passing,dribbling,defending,physic',
  'Cole Palmer,C. Palmer,"CAM, RW",85,90,23,Chelsea,Premier League,England,€68M,€130K,20,76,82,86,88,48,68',
  'Moises Caicedo,M. Caicedo,"CDM, CM",85,89,23,Chelsea,Premier League,Ecuador,€62M,€125K,25,74,68,81,82,83,84',
  'Robert Sanchez,R. Sanchez,GK,79,82,27,Chelsea,Premier League,Spain,€18M,€65K,1,78,76,74,80,50,79',
].join('\n');

function extractCookiePair(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  expect(first).toBeTruthy();
  return first!.split(';')[0];
}

function buildMultipartBody(
  boundary: string,
  fields: Record<string, string>,
  file: { fieldName: string; fileName: string; contentType: string; content: string | Buffer },
): Buffer {
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
        'utf8',
      ),
    );
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldName}"; filename="${file.fileName}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
      'utf8',
    ),
  );
  parts.push(Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content, 'utf8'));
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return Buffer.concat(parts);
}

describe('Personal Auth, Rate Limiting & Game REST API', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-api-'));
  });

  afterEach(() => {
    closeSaveDbHandles();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces one-time setup, blocks unauthenticated access, and rate-limits bad logins after 5 attempts', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const statusBefore = await app.inject({ method: 'GET', url: '/api/auth/status' });
      expect(statusBefore.statusCode).toBe(200);
      expect(statusBefore.json()).toMatchObject({
        needsSetup: true,
        authenticated: false,
        currency: 'USD',
        language: 'EN',
      });

      const unauth = await app.inject({ method: 'GET', url: '/api/saves' });
      expect(unauth.statusCode).toBe(401);

      const unauthWs = await app.inject({ method: 'GET', url: '/ws/match/save-12345678/fix-1' });
      expect(unauthWs.statusCode).toBe(401);

      const setup = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'boss', password: 'strong-password-123' },
      });
      expect(setup.statusCode).toBe(201);
      const setCookie = String(setup.headers['set-cookie']);
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).toContain('Max-Age=86400');

      const secondSetup = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'hacker', password: 'strong-password-123' },
      });
      expect(secondSetup.statusCode).toBe(403);

      for (let i = 0; i < 5; i++) {
        const bad = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { username: 'boss', password: 'wrong' },
        });
        expect(bad.statusCode).toBe(401);
      }
      const limited = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'boss', password: 'strong-password-123' },
      });
      expect(limited.statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });

  it('supports FM_ADMIN_USER/FM_ADMIN_PASS bootstrap, rememberMe 30d cookies, Secure behind proxy, and logout', async () => {
    const app = await buildApp({
      port: 0,
      dataDir: tmpDir,
      adminUser: 'owner',
      adminPass: 'super-secret-pass-99',
      trustProxy: true,
    });
    try {
      const status = await app.inject({ method: 'GET', url: '/api/auth/status' });
      expect(status.statusCode).toBe(200);
      expect(status.json().needsSetup).toBe(false);
      expect(status.json().authenticated).toBe(false);

      const setupBlocked = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'other', password: 'strong-password-123' },
      });
      expect(setupBlocked.statusCode).toBe(403);

      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-forwarded-proto': 'https' },
        payload: { username: 'owner', password: 'super-secret-pass-99', rememberMe: true },
      });
      expect(loginRes.statusCode).toBe(200);
      const setCookie = String(loginRes.headers['set-cookie']);
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('Secure');
      expect(setCookie).toContain('Max-Age=2592000');

      const cookie = extractCookiePair(loginRes.headers['set-cookie']);
      const authedStatus = await app.inject({
        method: 'GET',
        url: '/api/auth/status',
        headers: { cookie },
      });
      expect(authedStatus.json().authenticated).toBe(true);
      expect(authedStatus.json().username).toBe('owner');

      const logoutRes = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie },
      });
      expect(logoutRes.statusCode).toBe(200);

      const afterLogout = await app.inject({
        method: 'GET',
        url: '/api/saves',
        headers: { cookie },
      });
      expect(afterLogout.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('creates a save, loads dashboard/squad/tactics/competitions/inbox, and advances days via /continue', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const setup = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'boss', password: 'strong-password-123', rememberMe: true },
      });
      const cookie = extractCookiePair(setup.headers['set-cookie']);

      const created = await app.inject({
        method: 'POST',
        url: '/api/saves',
        headers: { cookie },
        payload: { name: 'Blues Career', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 42 },
      });
      expect(created.statusCode).toBe(201);
      const { saveId } = created.json();

      // Traversal / unsafe IDs rejected with 400
      const badSave = await app.inject({
        method: 'GET',
        url: '/api/saves/..%2Fmeta/dashboard',
        headers: { cookie },
      });
      expect(badSave.statusCode).toBe(400);

      const badCp = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/checkpoints/..%2Fbad/restore`,
        headers: { cookie },
      });
      expect(badCp.statusCode).toBe(400);

      const badContinue = await app.inject({
        method: 'POST',
        url: '/api/saves/..%2Fmeta/continue',
        headers: { cookie },
      });
      expect(badContinue.statusCode).toBe(400);

      const badDeleteSave = await app.inject({
        method: 'DELETE',
        url: '/api/saves/..%2Fmeta',
        headers: { cookie },
      });
      expect(badDeleteSave.statusCode).toBe(400);

      const badWorldPack = await app.inject({
        method: 'GET',
        url: '/api/world/clubs?packId=..%2Fmeta',
        headers: { cookie },
      });
      expect(badWorldPack.statusCode).toBe(400);

      const dash = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dashboard`,
        headers: { cookie },
      });
      expect(dash.statusCode).toBe(200);
      expect(dash.json().club.slotKey).toBe('eng-t1-01');
      expect(dash.json().managerName).toBe('Alex');
      expect(dash.json().nextFixture).toBeTruthy();

      // Squad + Player Profile (default FIRST_TEAM excludes U21 reserves; tier=ALL returns full club roster)
      const squadRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/squad`,
        headers: { cookie },
      });
      expect(squadRes.statusCode).toBe(200);
      const { players, tactic } = squadRes.json();
      expect(players.length).toBeGreaterThanOrEqual(22);
      expect(tactic.slots).toHaveLength(11);

      const allSquadRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/squad?tier=ALL`,
        headers: { cookie },
      });
      expect(allSquadRes.statusCode).toBe(200);
      expect(allSquadRes.json().players.length).toBeGreaterThanOrEqual(26);

      const playerRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/players/${players[0].id}`,
        headers: { cookie },
      });
      expect(playerRes.statusCode).toBe(200);
      expect(playerRes.json().player.id).toBe(players[0].id);

      // Update tactics
      const updatedTactic = {
        ...tactic,
        mentality: 'ATTACKING',
      };
      const putTac = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/tactics`,
        headers: { cookie },
        payload: updatedTactic,
      });
      expect(putTac.statusCode).toBe(200);
      expect(putTac.json().tactic.mentality).toBe('ATTACKING');

      // Foreign/invalid player rejected in tactics
      const badTactic = {
        ...tactic,
        slots: tactic.slots.map((s: Record<string, unknown>, idx: number) =>
          idx === 0 ? { ...s, playerId: 'non-existent-player' } : s,
        ),
      };
      const badTacRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/tactics`,
        headers: { cookie },
        payload: badTactic,
      });
      expect(badTacRes.statusCode).toBe(400);

      // Competitions
      const compsList = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/competitions`,
        headers: { cookie },
      });
      expect(compsList.statusCode).toBe(200);
      expect(compsList.json().leagues).toHaveLength(13);

      const compRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/competitions/league-eng-t1`,
        headers: { cookie },
      });
      expect(compRes.statusCode).toBe(200);
      expect(compRes.json().standings).toHaveLength(20);
      expect(compRes.json().standings[19].zone).toBe('RELEGATION');

      // Continue advances days
      const cont = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/continue`,
        headers: { cookie },
      });
      expect(cont.statusCode).toBe(200);
      expect(cont.json().currentDate).not.toBe(dash.json().currentDate);
      expect(cont.json().daysAdvanced).toBeGreaterThan(0);

      // Advance until hitting USER_MATCH (46 days from July 1 to Aug 16 = ~7 continue calls)
      let hitMatch = cont.json().stopReason === 'USER_MATCH';
      for (let step = 0; step < 10 && !hitMatch; step++) {
        const nextCont = await app.inject({
          method: 'POST',
          url: `/api/saves/${saveId}/continue`,
          headers: { cookie },
        });
        expect(nextCont.statusCode).toBe(200);
        if (nextCont.json().stopReason === 'USER_MATCH') {
          hitMatch = true;
        }
      }
      expect(hitMatch).toBe(true);

      // Inbox list + mark read
      const inboxRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/inbox`,
        headers: { cookie },
      });
      expect(inboxRes.statusCode).toBe(200);
      const msgs = inboxRes.json().messages;
      expect(msgs.length).toBeGreaterThan(0);
      const firstUnread = msgs.find((m: { read: boolean }) => !m.read);
      expect(firstUnread).toBeTruthy();

      const readRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/inbox/${firstUnread.id}/read`,
        headers: { cookie },
      });
      expect(readRes.statusCode).toBe(200);
      expect(readRes.json().message.read).toBe(true);

      // Checkpoints create, restore, and DB download
      const cpRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/checkpoints`,
        headers: { cookie },
        payload: { label: 'Before Opening Match' },
      });
      expect(cpRes.statusCode).toBe(201);
      const cpId = cpRes.json().checkpoint.id;

      const downloadRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/download`,
        headers: { cookie },
      });
      expect(downloadRes.statusCode).toBe(200);
      expect(downloadRes.rawPayload.subarray(0, 15).toString('utf8')).toBe('SQLite format 3');

      const restoreRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/checkpoints/${cpId}/restore`,
        headers: { cookie },
      });
      expect(restoreRes.statusCode).toBe(200);

      // Delete save
      const delSave = await app.inject({
        method: 'DELETE',
        url: `/api/saves/${saveId}`,
        headers: { cookie },
      });
      expect(delSave.statusCode).toBe(200);

      const listAfterDel = await app.inject({
        method: 'GET',
        url: '/api/saves',
        headers: { cookie },
      });
      expect(listAfterDel.json().saves).toHaveLength(0);

      // Import (.db) backup: rejects invalid non-SQLite payload, then imports downloaded .db cleanly
      const badBoundary = '----FmWebImportBad123';
      const badImportBody = buildMultipartBody(
        badBoundary,
        { name: 'Corrupt Save' },
        {
          fieldName: 'file',
          fileName: 'corrupt.db',
          contentType: 'application/octet-stream',
          content: 'not-a-valid-sqlite-database-header-at-all-1234567890-abcdef-1234567890-abcdef-1234567890-abcdef-1234567890',
        },
      );
      const badImportRes = await app.inject({
        method: 'POST',
        url: '/api/saves/import',
        headers: {
          cookie,
          'content-type': `multipart/form-data; boundary=${badBoundary}`,
        },
        payload: badImportBody,
      });
      expect(badImportRes.statusCode).toBe(400);

      const okBoundary = '----FmWebImportOk456';
      const okImportBody = buildMultipartBody(
        okBoundary,
        { name: 'Restored Chelsea Backup' },
        {
          fieldName: 'file',
          fileName: `${saveId}.db`,
          contentType: 'application/x-sqlite3',
          content: downloadRes.rawPayload,
        },
      );
      const okImportRes = await app.inject({
        method: 'POST',
        url: '/api/saves/import',
        headers: {
          cookie,
          'content-type': `multipart/form-data; boundary=${okBoundary}`,
        },
        payload: okImportBody,
      });
      expect(okImportRes.statusCode).toBe(201);
      const importedSaveId = okImportRes.json().saveId as string;
      expect(okImportRes.json().save.name).toBe('Restored Chelsea Backup');

      const importedDash = await app.inject({
        method: 'GET',
        url: `/api/saves/${importedSaveId}/dashboard`,
        headers: { cookie },
      });
      expect(importedDash.statusCode).toBe(200);
      expect(importedDash.json().club.slotKey).toBe('eng-t1-01');
    } finally {
      await app.close();
    }
  });

  it('imports EA FC CSV (multipart) and fm-pack-v1 JSON packs, previews clubs, applies to save, and deletes packs safely', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const setup = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'boss', password: 'strong-password-123' },
      });
      const cookie = extractCookiePair(setup.headers['set-cookie']);

      // 1. Multipart EA FC CSV upload
      const boundary = '----FmWebTestBoundary987654';
      const body = buildMultipartBody(
        boundary,
        { name: 'EA FC 26 Test', seasonYear: '2025' },
        {
          fieldName: 'file',
          fileName: 'eafc26.csv',
          contentType: 'text/csv',
          content: SAMPLE_EAFC_CSV,
        },
      );
      const csvUpload = await app.inject({
        method: 'POST',
        url: '/api/packs',
        headers: {
          cookie,
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload: body,
      });
      expect(csvUpload.statusCode).toBe(201);
      const { packId: csvPackId, pack: csvPackMeta } = csvUpload.json();
      expect(csvPackMeta.format).toBe('eafc-csv');
      expect(csvPackMeta.clubCount).toBe(1);
      expect(csvPackMeta.playerCount).toBe(3);

      // 2. fm-pack-v1 JSON override upload
      const jsonUpload = await app.inject({
        method: 'POST',
        url: '/api/packs',
        headers: { cookie },
        payload: {
          schemaVersion: 'fm-pack-v1',
          name: 'Chelsea Override Pack',
          seasonYear: 2025,
          source: 'json-override',
          clubs: [],
          players: [],
          clubOverrides: [
            {
              slotKey: 'eng-t1-01',
              name: 'Chelsea FC',
              shortName: 'CHE',
              stadiumName: 'Stamford Bridge',
            },
          ],
        },
      });
      expect(jsonUpload.statusCode).toBe(201);
      const { packId: jsonPackId } = jsonUpload.json();

      // List packs & preview clubs
      const packsList = await app.inject({
        method: 'GET',
        url: '/api/packs',
        headers: { cookie },
      });
      expect(packsList.statusCode).toBe(200);
      expect(packsList.json().packs).toHaveLength(2);

      const worldClubs = await app.inject({
        method: 'GET',
        url: `/api/world/clubs?packId=${jsonPackId}`,
        headers: { cookie },
      });
      expect(worldClubs.statusCode).toBe(200);
      expect(worldClubs.json().leagues).toHaveLength(13);
      expect(worldClubs.json().clubs).toHaveLength(266);
      const chelseaClub = worldClubs.json().clubs.find((c: { slotKey: string }) => c.slotKey === 'eng-t1-01');
      expect(chelseaClub.name).toBe('Chelsea FC');

      // Create save from CSV pack and verify real player names exist
      const saveFromPack = await app.inject({
        method: 'POST',
        url: '/api/saves',
        headers: { cookie },
        payload: {
          name: 'Real Chelsea',
          managerName: 'Enzo',
          clubSlotKey: 'eng-t1-01',
          packId: csvPackId,
          seed: 7,
        },
      });
      expect(saveFromPack.statusCode).toBe(201);
      const { saveId } = saveFromPack.json();

      const packSquad = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/squad`,
        headers: { cookie },
      });
      expect(packSquad.statusCode).toBe(200);
      const names = packSquad.json().players.map((p: { name: string }) => p.name);
      expect(names).toContain('Cole Palmer');
      expect(names).toContain('Moises Caicedo');
      // Padded to at least 18 with >= 2 GKs
      expect(packSquad.json().players.length).toBeGreaterThanOrEqual(18);

      // Traversal rejected on pack delete
      const badPackDel = await app.inject({
        method: 'DELETE',
        url: '/api/packs/..%2Fmeta',
        headers: { cookie },
      });
      expect(badPackDel.statusCode).toBe(400);

      // Delete both packs
      expect((await app.inject({ method: 'DELETE', url: `/api/packs/${csvPackId}`, headers: { cookie } })).statusCode).toBe(200);
      expect((await app.inject({ method: 'DELETE', url: `/api/packs/${jsonPackId}`, headers: { cookie } })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/api/packs', headers: { cookie } })).json().packs).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it('detects season completion and rolls over to the next season cleanly', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const setup = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'boss', password: 'strong-password-123' },
      });
      const cookie = extractCookiePair(setup.headers['set-cookie']);

      const created = await app.inject({
        method: 'POST',
        url: '/api/saves',
        headers: { cookie },
        payload: { name: 'Rollover Test', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 15 },
      });
      const { saveId } = created.json();

      // Mark all fixtures played directly in snapshot to simulate end-of-season
      const snapshot = loadWorldSnapshot(tmpDir, saveId);
      snapshot.fixtures = snapshot.fixtures.map((f, idx) => ({
        ...f,
        status: 'PLAYED',
        homeGoals: (idx % 3) + 1,
        awayGoals: idx % 2,
      }));
      snapshot.currentDate = '2026-05-24';
      persistWorldChanges(tmpDir, saveId, snapshot);

      const contComplete = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/continue`,
        headers: { cookie },
      });
      expect(contComplete.statusCode).toBe(200);
      expect(contComplete.json().seasonYear).toBe(2026);
      expect(contComplete.json().currentDate).toBe('2026-07-01');
      expect(contComplete.json().rolledOver).toBe(true);

      // Verify save db check via direct SQLite read
      const db = new Database(path.join(tmpDir, 'saves', `${saveId}.db`), { readonly: true });
      const row = db.prepare('SELECT season_year, "current_date" FROM meta_state WHERE id = 1').get() as {
        season_year: number;
        current_date: string;
      };
      db.close();
      expect(row.season_year).toBe(2026);
      expect(row.current_date).toBe('2026-07-01');
    } finally {
      await app.close();
    }
  });

  it('normalizes dot-segments in auth guard, validates tactic slotIndex/GK/familiarity, and evicts MatchHub sessions on save mutation', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      // Dot-segment normalization: /api/auth/../saves must never bypass auth
      const dotBypass = await app.inject({ method: 'GET', url: '/api/auth/../saves' });
      expect([401, 404]).toContain(dotBypass.statusCode);
      expect(dotBypass.statusCode).toBe(401);

      const doubleSlashApi = await app.inject({ method: 'GET', url: '//api/saves' });
      expect(doubleSlashApi.statusCode).toBe(401);

      const setup = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'boss', password: 'strong-password-123' },
      });
      const cookie = extractCookiePair(setup.headers['set-cookie']);

      const created = await app.inject({
        method: 'POST',
        url: '/api/saves',
        headers: { cookie },
        payload: { name: 'Validation Test', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 19 },
      });
      expect(created.statusCode).toBe(201);
      const { saveId } = created.json();

      const squadRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/squad`,
        headers: { cookie },
      });
      const { tactic } = squadRes.json();

      // Reject duplicate slotIndex
      const dupSlotIdxTactic = {
        ...tactic,
        slots: tactic.slots.map((s: Record<string, unknown>, idx: number) =>
          idx === 1 ? { ...s, slotIndex: 0 } : s,
        ),
      };
      const dupRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/tactics`,
        headers: { cookie },
        payload: dupSlotIdxTactic,
      });
      expect(dupRes.statusCode).toBe(400);

      // Reject 0 GKs
      const noGkTactic = {
        ...tactic,
        slots: tactic.slots.map((s: Record<string, unknown>) =>
          s.position === 'GK' ? { ...s, position: 'DC', role: 'CENTRAL_DEFENDER' } : s,
        ),
      };
      const noGkRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/tactics`,
        headers: { cookie },
        payload: noGkTactic,
      });
      expect(noGkRes.statusCode).toBe(400);

      // Reject 2 GKs
      const twoGkTactic = {
        ...tactic,
        slots: tactic.slots.map((s: Record<string, unknown>, idx: number) =>
          idx === 1 ? { ...s, position: 'GK', role: 'SWEEPER_KEEPER' } : s,
        ),
      };
      const twoGkRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/tactics`,
        headers: { cookie },
        payload: twoGkTactic,
      });
      expect(twoGkRes.statusCode).toBe(400);

      // Server preserves server-owned familiarity instead of trusting arbitrary client override
      const spoofedFamiliarityRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/tactics`,
        headers: { cookie },
        payload: { ...tactic, familiarity: 100 },
      });
      expect(spoofedFamiliarityRes.statusCode).toBe(200);
      expect(spoofedFamiliarityRes.json().tactic.familiarity).toBe(tactic.familiarity);

      // Direct MatchHub.evictSave & stopTimersAndCloseSockets verification (non-loopback)
      const dash = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dashboard`,
        headers: { cookie },
      });
      const fixtureId = dash.json().nextFixture.id as string;

      const metaDb = openMetaDb(tmpDir);
      try {
        const hub = new MatchHub(metaDb, loadConfig({ dataDir: tmpDir }));
        const prepared = await hub.prepareConnection(saveId, fixtureId);
        expect(prepared.kind).toBe('active');
        if (prepared.kind !== 'active') return;

        const closedCalls: Array<{ code: number; reason: string }> = [];
        const mockSocket = {
          readyState: 1,
          on: () => {},
          send: () => {},
          close: (code: number, reason: string) => {
            closedCalls.push({ code, reason });
          },
        } as unknown as WebSocket;

        hub.attachSocket(prepared.entry, mockSocket);
        expect(hub.hasSession(saveId, fixtureId)).toBe(true);

        hub.evictSave(saveId);
        expect(hub.hasSession(saveId, fixtureId)).toBe(false);
        expect(closedCalls).toHaveLength(1);
        expect(closedCalls[0].code).toBe(1001);

        hub.stopTimersAndCloseSockets();
        const afterDispose = await hub.prepareConnection(saveId, fixtureId);
        expect(afterDispose).toMatchObject({ kind: 'error', statusCode: 503 });
      } finally {
        metaDb.close();
      }
    } finally {
      await app.close();
    }
  });
});
