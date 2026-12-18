import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { eq, gte, and } from 'drizzle-orm';
import { createDefaultTactic, generateStarterWorld } from '@fm-web/engine';
import { DEFAULT_CURRENCY, DEFAULT_LANGUAGE, DEFAULT_PORT, loadConfig } from '../config.js';
import { openMetaDb, metaSchema } from '../db/meta-db.js';
import {
  closeSaveDbHandles,
  createSaveDb,
  deleteSaveFiles,
  getSaveMetaState,
  loadWorldSnapshot,
  openSaveDb,
  persistWorldChanges,
  saveSchema,
} from '../db/save-db.js';
import {
  InvalidIdError,
  assertSafeId,
  createCheckpoint,
  deleteCheckpoint,
  listCheckpoints,
  restoreCheckpoint,
} from '../db/checkpoints.js';
import { resolveWithinDir } from '../db/paths.js';

describe('Server Config & Meta DB', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-meta-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('defaults PORT to 7779, currency to USD, and language to EN', () => {
    expect(DEFAULT_PORT).toBe(7779);
    expect(DEFAULT_CURRENCY).toBe('USD');
    expect(DEFAULT_LANGUAGE).toBe('EN');

    const prevPort = process.env.PORT;
    delete process.env.PORT;
    try {
      const cfg = loadConfig({ dataDir: tmpDir });
      expect(cfg.port).toBe(7779);
      expect(cfg.currency).toBe('USD');
      expect(cfg.language).toBe('EN');
      expect(cfg.dataDir).toBe(path.resolve(tmpDir));
    } finally {
      if (prevPort !== undefined) {
        process.env.PORT = prevPort;
      }
    }
  });

  it('resolves default dataDir to <repo>/data regardless of process.cwd() while honoring DATA_DIR and overrides', () => {
    const prevCwd = process.cwd();
    const prevDataDir = process.env.DATA_DIR;
    const expectedRepoDataDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../../data',
    );
    delete process.env.DATA_DIR;
    try {
      const fromRepo = loadConfig();
      expect(fromRepo.dataDir).toBe(expectedRepoDataDir);

      process.chdir(tmpDir);
      const fromOtherCwd = loadConfig();
      expect(fromOtherCwd.dataDir).toBe(expectedRepoDataDir);

      process.env.DATA_DIR = path.join(tmpDir, 'env-data');
      expect(loadConfig().dataDir).toBe(path.resolve(tmpDir, 'env-data'));
      expect(loadConfig({ dataDir: path.join(tmpDir, 'override-data') }).dataDir).toBe(
        path.resolve(tmpDir, 'override-data'),
      );
    } finally {
      process.chdir(prevCwd);
      if (prevDataDir !== undefined) {
        process.env.DATA_DIR = prevDataDir;
      } else {
        delete process.env.DATA_DIR;
      }
    }
  });

  it('initializes meta.db with WAL mode, foreign keys, and Drizzle tables', () => {
    const meta = openMetaDb(tmpDir);
    try {
      expect(meta.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
      expect(meta.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);

      const now = Date.now();
      meta.db
        .insert(metaSchema.users)
        .values({
          id: 'user-owner',
          username: 'gaffer',
          passwordHash: 'salt:hash',
          createdAt: now,
        })
        .run();

      meta.db
        .insert(metaSchema.sessions)
        .values({
          token: 'tok-123',
          userId: 'user-owner',
          expiresAt: now + 86_400_000,
          createdAt: now,
        })
        .run();

      const users = meta.db.select().from(metaSchema.users).all();
      const sessions = meta.db.select().from(metaSchema.sessions).all();
      expect(users).toHaveLength(1);
      expect(sessions).toHaveLength(1);
    } finally {
      meta.close();
    }
  });
});

describe('Per-save SQLite persistence and checkpoints', () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-db-'));
  });
  afterEach(() => {
    closeSaveDbHandles();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects path-traversal and malformed save IDs', () => {
    expect(() => assertSafeId('../meta')).toThrow(InvalidIdError);
    expect(() => assertSafeId('save/../../etc/passwd')).toThrow(InvalidIdError);
    expect(() => assertSafeId('short')).toThrow(InvalidIdError);
    expect(() => assertSafeId('a'.repeat(65))).toThrow(InvalidIdError);
    expect(() => assertSafeId('save-1234\n')).toThrow(InvalidIdError);
    expect(() => assertSafeId('UPPERCASE-1234')).toThrow(InvalidIdError);
    expect(() => assertSafeId('bad_underscore_1')).toThrow(InvalidIdError);
    expect(assertSafeId('save-12345678')).toBe('save-12345678');
    expect(assertSafeId('a'.repeat(64))).toBe('a'.repeat(64));

    expect(() => resolveWithinDir(tmpDir, '../escape')).toThrow(InvalidIdError);
    expect(() => resolveWithinDir(tmpDir, '')).toThrow(InvalidIdError);
    expect(() => loadWorldSnapshot(tmpDir, '../meta')).toThrow(InvalidIdError);
    expect(() =>
      createSaveDb(tmpDir, '../escape-attempt', generateStarterWorld(1, 2025), 'club-eng-t1-01', 'Boss'),
    ).toThrow(InvalidIdError);
    expect(() => deleteSaveFiles(tmpDir, '../meta')).toThrow(InvalidIdError);
  });

  it('round-trips a full 5-nation WorldSnapshot and restores checkpoints while capping autosaves at 3', async () => {
    const world = generateStarterWorld(12, 2025);
    const saveId = 'save-test-0001';
    const clubId = world.clubs[0].id;

    // Populate tactics, inbox, matchReports, and seasonHistory to verify full lossless persistence
    const clubSquad = world.players.filter((p) => p.clubId === clubId);
    world.tactics[clubId] = createDefaultTactic(clubId, clubSquad);
    const sampleFixture = world.fixtures[0];
    sampleFixture.status = 'PLAYED';
    sampleFixture.homeGoals = 2;
    sampleFixture.awayGoals = 1;
    world.matchReports = {
      [sampleFixture.id]: {
        fixtureId: sampleFixture.id,
        homeClubId: sampleFixture.homeClubId,
        awayClubId: sampleFixture.awayClubId,
        homeGoals: 2,
        awayGoals: 1,
        stats: {
          home: {
            possession: 55,
            shots: 14,
            shotsOnTarget: 6,
            bigChances: 2,
            xg: 1.9,
            passesAttempted: 450,
            passesCompleted: 390,
            passAccuracy: 87,
            tackles: 16,
            fouls: 9,
            corners: 5,
            saves: 3,
            yellowCards: 1,
            redCards: 0,
            offsides: 2,
          },
          away: {
            possession: 45,
            shots: 9,
            shotsOnTarget: 4,
            bigChances: 1,
            xg: 1.1,
            passesAttempted: 360,
            passesCompleted: 295,
            passAccuracy: 82,
            tackles: 14,
            fouls: 11,
            corners: 3,
            saves: 4,
            yellowCards: 2,
            redCards: 0,
            offsides: 1,
          },
        },
        playerRatings: { [clubSquad[0].id]: 7.4 },
        events: [],
        momentumTimeline: [{ minute: 45, homeMomentum: 58 }],
        injuries: [],
        fatigueDelta: { [clubSquad[0].id]: 6.5 },
      },
    };
    world.inbox = [
      {
        id: 'msg-welcome-1',
        date: world.currentDate,
        category: 'BOARD',
        subject: 'Welcome to the Club',
        body: 'Board expects a top-half finish.',
        sender: 'Chairman',
        read: false,
        mandatoryAction: true,
        relatedClubId: clubId,
      },
    ];

    createSaveDb(tmpDir, saveId, world, clubId, 'Test Manager');

    // Verify outer-world clubs are persisted cleanly with WAL + foreign_keys ON
    const saveConn = openSaveDb(tmpDir, saveId);
    try {
      expect(saveConn.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
      expect(saveConn.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);

      const indexes = saveConn.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'players'")
        .all() as Array<{ name: string }>;
      expect(indexes.length).toBeGreaterThanOrEqual(9);

      const tables = saveConn.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      const tableNames = new Set(tables.map((t) => t.name));
      for (const expectedTable of [
        'meta_state',
        'nations',
        'leagues',
        'clubs',
        'players',
        'staff',
        'tactics',
        'fixtures',
        'match_reports',
        'inbox_messages',
        'transfer_offers',
        'scouting_assignments',
        'player_promises',
        'board_expectations',
      ]) {
        expect(tableNames.has(expectedTable)).toBe(true);
      }
    } finally {
      saveConn.close();
    }

    const metaState = getSaveMetaState(tmpDir, saveId);
    expect(metaState.userClubId).toBe(clubId);
    expect(metaState.managerName).toBe('Test Manager');

    const loaded = loadWorldSnapshot(tmpDir, saveId);
    expect(loaded.clubs).toHaveLength(world.clubs.length);
    expect(loaded.players).toHaveLength(world.players.length);
    expect(loaded.staff).toHaveLength(world.staff.length);
    expect(loaded.fixtures).toHaveLength(world.fixtures.length);
    expect(loaded.clubs.some((c) => c.isOuterWorld)).toBe(true);
    expect(loaded.tactics[clubId]).toEqual(world.tactics[clubId]);
    expect(loaded.matchReports?.[sampleFixture.id]).toEqual(world.matchReports[sampleFixture.id]);
    expect(loaded.inbox).toEqual(world.inbox);
    expect(loaded.players[0]).toEqual(world.players[0]);

    const cp = await createCheckpoint(tmpDir, saveId, 'Before Final', 'manual');
    loaded.currentDate = '2026-05-01';
    persistWorldChanges(tmpDir, saveId, loaded);
    expect(loadWorldSnapshot(tmpDir, saveId).currentDate).toBe('2026-05-01');

    // Simulate an open handle + stale WAL/SHM sidecars before restoring checkpoint
    const openBeforeRestore = openSaveDb(tmpDir, saveId);
    expect(openBeforeRestore.sqlite.open).toBe(true);
    const dbPath = path.join(tmpDir, 'saves', `${saveId}.db`);
    fs.writeFileSync(`${dbPath}-wal`, Buffer.from('stale-wal-bytes'));
    fs.writeFileSync(`${dbPath}-shm`, Buffer.from('stale-shm-bytes'));

    await restoreCheckpoint(tmpDir, saveId, cp.id);
    expect(openBeforeRestore.sqlite.open).toBe(false);
    expect(fs.existsSync(`${dbPath}-wal`)).toBe(false);
    expect(fs.existsSync(`${dbPath}-shm`)).toBe(false);
    expect(loadWorldSnapshot(tmpDir, saveId).currentDate).toBe(world.currentDate);

    // Checkpoints remain reusable and autosaves are capped at 3
    for (let i = 0; i < 5; i++) {
      await createCheckpoint(tmpDir, saveId, `Auto ${i}`, 'autosave');
    }
    const autoFiles = fs
      .readdirSync(path.join(tmpDir, 'saves', `${saveId}.checkpoints`))
      .filter((f) => f.startsWith('auto-'));
    expect(autoFiles).toHaveLength(3);

    const listed = listCheckpoints(tmpDir, saveId);
    expect(listed.filter((c) => c.kind === 'autosave')).toHaveLength(3);
    expect(listed.filter((c) => c.kind === 'manual')).toHaveLength(1);

    // Ensure checkpoint files are valid SQLite backups
    const verifyCp = new Database(path.join(tmpDir, 'saves', `${saveId}.checkpoints`, `${cp.id}.db`), {
      readonly: true,
    });
    expect(verifyCp.prepare('SELECT "current_date" FROM meta_state WHERE id = 1').get()).toEqual({
      current_date: world.currentDate,
    });
    verifyCp.close();

    // Verify Drizzle queries, seasonHistory persistence, live-handle checkpointing, and deletion
    const activeConn = openSaveDb(tmpDir, saveId);
    try {
      const metaRows = activeConn.db.select().from(saveSchema.metaState).all();
      expect(metaRows).toHaveLength(1);
      expect(metaRows[0].currentDate).toBe(world.currentDate);

      const squadRows = activeConn.db
        .select()
        .from(saveSchema.players)
        .where(and(eq(saveSchema.players.clubId, clubId), gte(saveSchema.players.ca, 1)))
        .all();
      expect(squadRows).toHaveLength(clubSquad.length);

      const liveCp = await createCheckpoint(tmpDir, saveId, 'While Handle Open', 'manual');
      expect(liveCp.sizeBytes).toBeGreaterThan(0);

      deleteCheckpoint(tmpDir, saveId, liveCp.id);
      expect(listCheckpoints(tmpDir, saveId).some((c) => c.id === liveCp.id)).toBe(false);
    } finally {
      activeConn.close();
    }

    const rolled = loadWorldSnapshot(tmpDir, saveId);
    rolled.seasonYear = 2026;
    rolled.currentDate = '2026-08-01';
    rolled.matchReports = {};
    rolled.fixtures = rolled.fixtures.slice(0, 10);
    rolled.seasonHistory = [
      {
        seasonYear: 2025,
        leagueWinners: { 'eng-t1': clubId },
        promotions: [],
        relegations: [],
      },
    ];
    persistWorldChanges(tmpDir, saveId, rolled);
    const reloadedRolled = loadWorldSnapshot(tmpDir, saveId);
    expect(reloadedRolled.seasonHistory).toEqual(rolled.seasonHistory);
    expect(reloadedRolled.matchReports).toEqual({});
    expect(reloadedRolled.fixtures).toHaveLength(10);

    deleteSaveFiles(tmpDir, saveId);
    expect(fs.existsSync(path.join(tmpDir, 'saves', `${saveId}.db`))).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, 'saves', `${saveId}.checkpoints`))).toBe(false);
  });

  it('serializes concurrent createCheckpoint calls without losing manifest entries or auto files', async () => {
    const world = generateStarterWorld(7, 2025);
    const saveId = 'save-conc-0001';
    createSaveDb(tmpDir, saveId, world, world.clubs[0].id, 'Concurrent Boss');

    const [cpAuto1, cpManual, cpAuto2, cpAuto3] = await Promise.all([
      createCheckpoint(tmpDir, saveId, 'Concurrent Auto 1', 'autosave'),
      createCheckpoint(tmpDir, saveId, 'Concurrent Manual', 'manual'),
      createCheckpoint(tmpDir, saveId, 'Concurrent Auto 2', 'autosave'),
      createCheckpoint(tmpDir, saveId, 'Concurrent Auto 3', 'autosave'),
    ]);

    const listed = listCheckpoints(tmpDir, saveId);
    expect(listed).toHaveLength(4);
    const listedIds = new Set(listed.map((c) => c.id));
    expect(listedIds.has(cpAuto1.id)).toBe(true);
    expect(listedIds.has(cpManual.id)).toBe(true);
    expect(listedIds.has(cpAuto2.id)).toBe(true);
    expect(listedIds.has(cpAuto3.id)).toBe(true);

    const cpDir = path.join(tmpDir, 'saves', `${saveId}.checkpoints`);
    const diskDbFiles = fs.readdirSync(cpDir).filter((f) => f.endsWith('.db'));
    expect(diskDbFiles).toHaveLength(4);
    expect(diskDbFiles.filter((f) => f.startsWith('auto-'))).toHaveLength(3);
  });
});
