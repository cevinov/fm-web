import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDefaultTactic,
  generateStarterWorld,
  resolveBackgroundMatch,
  type AwardRecord,
  type CupCompetition,
  type CupTie,
  type EuropeanStandingRow,
  type InternationalCapRecord,
  type InternationalTournamentSummary,
  type TrophyRecord,
} from '@fm-web/engine';
import { buildApp } from '../app.js';
import { listCheckpoints } from '../db/checkpoints.js';
import {
  closeSaveDbHandles,
  createSaveDb,
  getSaveMetaState,
  loadWorldSnapshot,
  openSaveDb,
  persistWorldChanges,
} from '../db/save-db.js';
import { saveSchema } from '../db/save-schema.js';
import { sanitizeSvg } from '../routes/packs.js';

function extractCookiePair(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  expect(first).toBeTruthy();
  return first!.split(';')[0];
}

async function setupAuthedSave(tmpDir: string, seed = 505) {
  const app = await buildApp({ port: 0, dataDir: tmpDir });
  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { username: 'manager', password: 'strong-password-123' },
  });
  expect(setup.statusCode).toBe(201);
  const cookie = extractCookiePair(setup.headers['set-cookie']);

  const created = await app.inject({
    method: 'POST',
    url: '/api/saves',
    headers: { cookie },
    payload: {
      name: 'M5 Career',
      managerName: 'Boss M5',
      clubSlotKey: 'eng-t1-01',
      seed,
    },
  });
  expect(created.statusCode).toBe(201);
  const { saveId, save } = created.json();
  return { app, cookie, saveId: saveId as string, userClubId: save.userClubId as string };
}

describe('Milestone 5: SQLite Schema v5, Migration, M5 REST APIs & Pack Preview/Assets', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-m5-server-'));
  });

  afterEach(() => {
    closeSaveDbHandles();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('idempotently migrates an existing v4 SQLite save DB to v5 with zero data loss', () => {
    const saveId = 'legacy-v4-save';
    const world = generateStarterWorld(501, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const playerCount = world.players.length;
    createSaveDb(tmpDir, saveId, world, club.id, 'Legacy M4 Boss');

    // Simulate a genuine v4 database by dropping all 7 M5 tables and downgrading schema_version = 4
    const dbPath = path.join(tmpDir, 'saves', `${saveId}.db`);
    const raw = new Database(dbPath);
    raw.exec(`
      DROP TABLE IF EXISTS cup_competitions;
      DROP TABLE IF EXISTS cup_ties;
      DROP TABLE IF EXISTS european_standings;
      DROP TABLE IF EXISTS awards_history;
      DROP TABLE IF EXISTS trophies;
      DROP TABLE IF EXISTS international_stats;
      DROP TABLE IF EXISTS international_tournaments;
      UPDATE meta_state SET schema_version = 4;
    `);
    raw.close();

    // First open migrates v4 -> v5
    const conn1 = openSaveDb(tmpDir, saveId);
    const tableNames = new Set(
      (
        conn1.sqlite
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as Array<{ name: string }>
      ).map((t) => t.name),
    );
    for (const table of [
      'cup_competitions',
      'cup_ties',
      'european_standings',
      'awards_history',
      'trophies',
      'international_stats',
      'international_tournaments',
    ]) {
      expect(tableNames.has(table)).toBe(true);
    }

    const vRow = conn1.sqlite
      .prepare('SELECT schema_version FROM meta_state WHERE id = 1')
      .get() as { schema_version: number };
    expect(vRow.schema_version).toBe(5);
    conn1.close();

    // Second open is 100% idempotent and preserves all existing data
    const conn2 = openSaveDb(tmpDir, saveId);
    expect(conn2.db.select().from(saveSchema.players).all().length).toBe(playerCount);
    conn2.close();

    const loaded = loadWorldSnapshot(tmpDir, saveId);
    expect(loaded.players.length).toBe(playerCount);
    expect(loaded.cupCompetitions).toEqual([]);
    expect(loaded.cupTies).toEqual([]);
    expect(loaded.europeanStandings).toEqual([]);
    expect(loaded.awardsHistory).toEqual([]);
    expect(loaded.trophies).toEqual([]);
    expect(loaded.internationalStats).toEqual([]);
    expect(loaded.internationalTournaments).toEqual([]);
  });

  it('persists and hydrates all 7 Milestone 5 tables cleanly with full fidelity', () => {
    const saveId = 'm5-roundtrip';
    const world = generateStarterWorld(502, 2025);
    const clubA = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const clubB = world.clubs.find((c) => c.slotKey === 'eng-t1-02')!;
    const playerA = world.players.find((p) => p.clubId === clubA.id)!;

    const customComp: CupCompetition = {
      id: 'cup-test-eng-2025',
      kind: 'DOMESTIC_CUP',
      name: 'FA Challenge Cup',
      nationId: clubA.nationId,
      seasonYear: 2025,
      currentRound: 6,
      totalRounds: 6,
      status: 'COMPLETED',
      winnerClubId: clubA.id,
      runnerUpClubId: clubB.id,
    };

    const customTie: CupTie = {
      id: 'tie-test-final-1',
      competitionId: customComp.id,
      kind: 'DOMESTIC_CUP',
      seasonYear: 2025,
      roundNumber: 6,
      roundName: 'Final',
      leg: 1,
      date: '2026-05-16',
      homeClubId: clubA.id,
      awayClubId: clubB.id,
      status: 'PLAYED',
      homeGoals: 2,
      awayGoals: 2,
      extraTime: true,
      etHomeGoals: 2,
      etAwayGoals: 2,
      penHomeGoals: 5,
      penAwayGoals: 4,
      winnerClubId: clubA.id,
      prizeUsd: 8_000_000,
    };

    const customStanding: EuropeanStandingRow = {
      competitionId: 'euro-champions-2025',
      seasonYear: 2025,
      clubId: clubA.id,
      played: 8,
      won: 6,
      drawn: 1,
      lost: 1,
      goalsFor: 18,
      goalsAgainst: 6,
      goalDifference: 12,
      points: 19,
      qualifiedZone: 'AUTO_R16',
    };

    const customAward: AwardRecord = {
      id: 'award-2025-eng-gb',
      seasonYear: 2025,
      competitionId: clubA.leagueId,
      competitionName: 'Premier League',
      awardType: 'GOLDEN_BOOT',
      winnerId: playerA.id,
      winnerName: playerA.name,
      clubId: clubA.id,
      clubName: clubA.name,
      statLine: '27 goals (36 apps, 27G, 6A, 7.62 avg)',
    };

    const customTrophy: TrophyRecord = {
      id: 'trophy-2025-facup',
      clubId: clubA.id,
      managerName: 'Boss M5',
      competitionId: customComp.id,
      competitionName: customComp.name,
      kind: 'DOMESTIC_CUP',
      seasonYear: 2025,
      date: '2026-05-16',
    };

    const customIntlStat: InternationalCapRecord = {
      playerId: playerA.id,
      caps: 14,
      goals: 5,
      lastCalledUpDate: '2025-11-15',
    };

    const customTournament: InternationalTournamentSummary = {
      id: 'intl-wc-2026',
      seasonYear: 2026,
      name: 'World Cup 2026',
      winnerNation: 'England',
      runnerUpNation: 'France',
      goldenBootPlayerName: playerA.name,
      goldenBootGoals: 7,
      summary: 'England lifted the 2026 World Cup with a 2-1 win over France.',
      date: '2026-06-28',
    };

    world.cupCompetitions = [customComp];
    world.cupTies = [customTie];
    world.europeanStandings = [customStanding];
    world.awardsHistory = [customAward];
    world.trophies = [customTrophy];
    world.internationalStats = [customIntlStat];
    world.internationalTournaments = [customTournament];

    createSaveDb(tmpDir, saveId, world, clubA.id, 'Boss M5');
    const meta = getSaveMetaState(tmpDir, saveId);
    expect(meta.schemaVersion).toBe(5);

    const loaded = loadWorldSnapshot(tmpDir, saveId);
    expect(loaded.cupCompetitions).toEqual([customComp]);
    expect(loaded.cupTies).toEqual([customTie]);
    expect(loaded.europeanStandings).toEqual([customStanding]);
    expect(loaded.awardsHistory).toEqual([customAward]);
    expect(loaded.trophies).toEqual([customTrophy]);
    expect(loaded.internationalStats).toEqual([customIntlStat]);
    expect(loaded.internationalTournaments).toEqual([customTournament]);

    // Verify persistWorldChanges also updates M5 tables cleanly
    loaded.internationalStats = [{ ...customIntlStat, caps: 15, goals: 6 }];
    persistWorldChanges(tmpDir, saveId, loaded);
    const reloaded = loadWorldSnapshot(tmpDir, saveId);
    expect(reloaded.internationalStats).toEqual([{ ...customIntlStat, caps: 15, goals: 6 }]);
  });

  it('serves GET /cups, GET /europe, GET /awards, and GET /matches/:fixtureId/analytics', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, 510);

    try {
      // Unauthenticated requests are rejected
      const unauth = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/cups`,
      });
      expect(unauth.statusCode).toBe(401);

      // 1. GET /cups
      const cupsRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/cups`,
        headers: { cookie },
      });
      expect(cupsRes.statusCode).toBe(200);
      const cupsBody = cupsRes.json();
      expect(cupsBody.seasonYear).toBe(2025);
      expect(cupsBody.nations.length).toBe(5);
      expect(cupsBody.competitions.length).toBe(5);
      expect(cupsBody.competitions[0].nationName).toBeTruthy();
      expect(cupsBody.ties.length).toBeGreaterThan(0);
      expect(cupsBody.ties[0].homeClubName).toBeTruthy();
      expect(cupsBody.ties[0].homeShortName).toBeTruthy();
      expect(cupsBody.ties[0].homePrimaryColor).toMatch(/^#/);

      // 2. GET /europe
      const europeRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/europe`,
        headers: { cookie },
      });
      expect(europeRes.statusCode).toBe(200);
      const europeBody = europeRes.json();
      expect(europeBody.seasonYear).toBe(2025);
      expect(europeBody.competitions.length).toBe(2);
      for (const comp of europeBody.competitions as Array<{ id: string }>) {
        const rows = europeBody.standingsByComp[comp.id];
        expect(rows).toBeDefined();
        expect(rows.length).toBe(36);
        expect(rows[0].position).toBe(1);
        expect(rows[0].clubName).toBeTruthy();
        expect(rows[0].shortName).toBeTruthy();
        expect(rows[0].primaryColor).toMatch(/^#/);
        const compTies = europeBody.tiesByComp[comp.id];
        expect(compTies.length).toBeGreaterThan(0);
        expect(compTies[0].homeClubName).toBeTruthy();
      }

      // 3. Seed awards, trophies, international stats & a match report, then query /awards & /analytics
      const world = loadWorldSnapshot(tmpDir, saveId);
      const userClub = world.clubs.find((c) => c.id === userClubId)!;
      const starPlayer = world.players.find((p) => p.clubId === userClubId)!;
      const firstUserFixture = world.fixtures.find(
        (f) => f.homeClubId === userClubId || f.awayClubId === userClubId,
      )!;
      const homeClub = world.clubs.find((c) => c.id === firstUserFixture.homeClubId)!;
      const awayClub = world.clubs.find((c) => c.id === firstUserFixture.awayClubId)!;
      const homeSquad = world.players.filter((p) => p.clubId === homeClub.id);
      const awaySquad = world.players.filter((p) => p.clubId === awayClub.id);

      const report = resolveBackgroundMatch({
        fixtureId: firstUserFixture.id,
        seed: 5555,
        homeClub,
        awayClub,
        homeSquad,
        awaySquad,
        homeTactic: world.tactics[homeClub.id] ?? createDefaultTactic(homeClub.id, homeSquad),
        awayTactic: world.tactics[awayClub.id] ?? createDefaultTactic(awayClub.id, awaySquad),
      });
      world.matchReports = { ...(world.matchReports ?? {}), [firstUserFixture.id]: report };
      world.awardsHistory = [
        {
          id: 'award-test-1',
          seasonYear: 2025,
          competitionId: userClub.leagueId,
          competitionName: 'Premier League',
          awardType: 'PLAYER_OF_THE_SEASON',
          winnerId: starPlayer.id,
          winnerName: starPlayer.name,
          clubId: userClub.id,
          clubName: userClub.name,
          statLine: '34 apps, 18G, 11A, 7.55 avg',
        },
      ];
      world.trophies = [
        {
          id: 'trophy-test-1',
          clubId: userClub.id,
          managerName: 'Boss M5',
          competitionId: 'cup-eng-2025',
          competitionName: 'FA Challenge Cup',
          kind: 'DOMESTIC_CUP',
          seasonYear: 2025,
          date: '2026-05-16',
        },
      ];
      world.internationalStats = [
        {
          playerId: starPlayer.id,
          caps: 22,
          goals: 9,
          lastCalledUpDate: '2025-10-14',
        },
      ];
      world.internationalTournaments = [
        {
          id: 'intl-test-1',
          seasonYear: 2026,
          name: 'World Cup 2026',
          winnerNation: 'Spain',
          runnerUpNation: 'England',
          goldenBootPlayerName: starPlayer.name,
          goldenBootGoals: 6,
          summary: 'Spain claimed the title.',
          date: '2026-06-28',
        },
      ];
      persistWorldChanges(tmpDir, saveId, world);

      const awardsRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/awards`,
        headers: { cookie },
      });
      expect(awardsRes.statusCode).toBe(200);
      const awardsBody = awardsRes.json();
      expect(awardsBody.seasonYear).toBe(2025);
      expect(awardsBody.awardsHistory).toHaveLength(1);
      expect(awardsBody.trophies).toHaveLength(1);
      expect(awardsBody.trophies[0].clubName).toBe(userClub.name);
      expect(awardsBody.internationalTournaments).toHaveLength(1);
      expect(awardsBody.hallOfFame.managerName).toBe('Boss M5');
      expect(awardsBody.hallOfFame.trophiesWon).toBe(1);
      expect(awardsBody.topCappedPlayers).toHaveLength(1);
      expect(awardsBody.topCappedPlayers[0].playerName).toBe(starPlayer.name);
      expect(awardsBody.topCappedPlayers[0].clubName).toBe(userClub.name);
      expect(awardsBody.topCappedPlayers[0].caps).toBe(22);

      // 4. GET /matches/:fixtureId/analytics (200 for existing report, 404 for missing)
      const analyticsRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/matches/${firstUserFixture.id}/analytics`,
        headers: { cookie },
      });
      expect(analyticsRes.statusCode).toBe(200);
      const analyticsBody = analyticsRes.json();
      expect(analyticsBody.fixtureId).toBe(firstUserFixture.id);
      expect(analyticsBody.report.fixtureId).toBe(firstUserFixture.id);
      expect(analyticsBody.analytics.fixtureId).toBe(firstUserFixture.id);
      expect(analyticsBody.analytics.heatGrid).toHaveLength(24);
      expect(Array.isArray(analyticsBody.analytics.shots)).toBe(true);
      expect(analyticsBody.homeClub.name).toBe(homeClub.name);
      expect(analyticsBody.awayClub.name).toBe(awayClub.name);
      expect(analyticsBody.competitionName).toBeTruthy();
      expect(analyticsBody.roundName).toBe(`Matchday ${firstUserFixture.round}`);
      expect(analyticsBody.date).toBe(firstUserFixture.date);

      const missingAnalytics = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/matches/nonexistent-fixture-id/analytics`,
        headers: { cookie },
      });
      expect(missingAnalytics.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('surfaces an upcoming Cup/European tie in Dashboard nextFixture and pauses POST /continue on cup matchdays', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, 545);

    try {
      const world = loadWorldSnapshot(tmpDir, saveId);
      const userEuroTie = (world.cupTies ?? [])
        .filter(
          (t) =>
            t.kind === 'CHAMPIONS_CUP' &&
            t.status === 'SCHEDULED' &&
            (t.homeClubId === userClubId || t.awayClubId === userClubId),
        )
        .sort((a, b) => a.date.localeCompare(b.date))[0]!;
      expect(userEuroTie).toBeDefined();

      // Mark all league fixtures up through the European tie date as PLAYED and jump 1 day before
      const dayBefore = new Date(`${userEuroTie.date}T00:00:00Z`);
      dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
      world.currentDate = dayBefore.toISOString().slice(0, 10);
      world.fixtures = world.fixtures.map((f) =>
        f.date <= userEuroTie.date
          ? { ...f, status: 'PLAYED', homeGoals: 2, awayGoals: 0 }
          : f,
      );
      persistWorldChanges(tmpDir, saveId, world);

      // 1. Dashboard nextFixture surfaces the European tie with competition metadata
      const dashRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dashboard`,
        headers: { cookie },
      });
      expect(dashRes.statusCode).toBe(200);
      const dash = dashRes.json();
      expect(dash.nextFixture).toBeTruthy();
      expect(dash.nextFixture.id).toBe(userEuroTie.id);
      expect(dash.nextFixture.competitionKind).toBe('CHAMPIONS_CUP');
      expect(dash.nextFixture.competitionName).toBe('European Champions Cup');
      expect(dash.nextFixture.roundName).toBe(userEuroTie.roundName);

      // 2. POST /continue advances 1 day onto the European tie date and stops with USER_MATCH
      const contRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/continue`,
        headers: { cookie },
        payload: { maxDays: 7 },
      });
      expect(contRes.statusCode).toBe(200);
      const cont = contRes.json();
      expect(cont.stopReason).toBe('USER_MATCH');
      expect(cont.currentDate).toBe(userEuroTie.date);
      expect(cont.nextFixture?.id).toBe(userEuroTie.id);
      expect(cont.nextFixture?.competitionKind).toBe('CHAMPIONS_CUP');
    } finally {
      await app.close();
    }
  });

  it('runs POST /holiday (1_WEEK & NEXT_MATCH), validates input, and creates autosave checkpoints', async () => {
    const { app, cookie, saveId } = await setupAuthedSave(tmpDir, 520);

    try {
      // Invalid UNTIL_DATE without untilDate -> 400
      const invalidRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/holiday`,
        headers: { cookie },
        payload: { mode: 'UNTIL_DATE' },
      });
      expect(invalidRes.statusCode).toBe(400);

      // 1_WEEK holiday
      const metaBefore = getSaveMetaState(tmpDir, saveId);
      const weekRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/holiday`,
        headers: { cookie },
        payload: {
          mode: '1_WEEK',
          stopOnUltimatumOrSacked: true,
        },
      });
      expect(weekRes.statusCode).toBe(200);
      const weekBody = weekRes.json();
      expect(weekBody.ok).toBe(true);
      expect(weekBody.daysAdvanced).toBe(7);
      expect(weekBody.stoppedReason).toBe('TARGET_REACHED');
      expect(weekBody.currentDate).toBe(weekBody.stopDate);
      expect(weekBody.currentDate > metaBefore.currentDate).toBe(true);
      expect(typeof weekBody.seasonComplete).toBe('boolean');

      // Verify autosave checkpoint created with expected label
      const checkpointsAfterWeek = listCheckpoints(tmpDir, saveId);
      expect(
        checkpointsAfterWeek.some(
          (cp) =>
            cp.kind === 'autosave' &&
            cp.label === `Holiday: ${metaBefore.currentDate} -> ${weekBody.stopDate}`,
        ),
      ).toBe(true);

      // Verify metaDb save row was updated
      const savesRes = await app.inject({
        method: 'GET',
        url: '/api/saves',
        headers: { cookie },
      });
      const saveRow = savesRes.json().saves.find((s: { id: string }) => s.id === saveId);
      expect(saveRow.currentDate).toBe(weekBody.currentDate);

      // NEXT_MATCH holiday advances until user's first matchday without simulating user's match
      const nextMatchRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/holiday`,
        headers: { cookie },
        payload: { mode: 'NEXT_MATCH' },
      });
      expect(nextMatchRes.statusCode).toBe(200);
      const nextMatchBody = nextMatchRes.json();
      expect(nextMatchBody.ok).toBe(true);
      expect(nextMatchBody.stoppedReason).toBe('NEXT_MATCH');
      expect(nextMatchBody.daysAdvanced).toBeGreaterThan(0);
      expect(nextMatchBody.matchesPlayed).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('previews valid & invalid packs without persisting and safely serves pack crest assets', async () => {
    const { app, cookie } = await setupAuthedSave(tmpDir, 530);

    try {
      // 1. Valid JSON pack preview via { format: 'json', content }
      const validPackJson = {
        schemaVersion: 'fm-pack-v1',
        name: 'Preview League Pack',
        seasonYear: 2026,
        source: 'json-override',
        clubs: [],
        players: [],
        clubOverrides: [
          { slotKey: 'eng-t1-01', leagueSlotKey: 'eng-t1', name: 'London Blues FC', shortName: 'BLU' },
          { slotKey: 'esp-t1-01', leagueSlotKey: 'esp-t1', name: 'Madrid Royals', shortName: 'MAD' },
        ],
      };

      const previewJsonRes = await app.inject({
        method: 'POST',
        url: '/api/packs/preview',
        headers: { cookie },
        payload: {
          format: 'json',
          content: JSON.stringify(validPackJson),
        },
      });
      expect(previewJsonRes.statusCode).toBe(200);
      const previewJson = previewJsonRes.json();
      expect(previewJson.ok).toBe(true);
      expect(previewJson.valid).toBe(true);
      expect(previewJson.clubCount).toBe(2);
      expect(previewJson.nations).toEqual(['ENG', 'ESP']);
      expect(previewJson.errors).toEqual([]);
      expect(previewJson.sampleClubs).toHaveLength(2);

      // 2. Valid CSV pack preview via { format: 'csv', content }
      const sampleCsv = [
        'short_name,long_name,club_name,league_name,nationality_name,age,overall,potential,player_positions,value_eur,wage_eur',
        'J. Striker,John Striker,Arsenal,Premier League,England,24,84,88,ST,55000000,180000',
        'A. Keeper,Alex Keeper,Arsenal,Premier League,England,26,82,84,GK,30000000,120000',
      ].join('\n');

      const previewCsvRes = await app.inject({
        method: 'POST',
        url: '/api/packs/preview',
        headers: { cookie },
        payload: {
          format: 'csv',
          name: 'Mini EA FC CSV',
          content: sampleCsv,
        },
      });
      expect(previewCsvRes.statusCode).toBe(200);
      const previewCsv = previewCsvRes.json();
      expect(previewCsv.ok).toBe(true);
      expect(previewCsv.valid).toBe(true);
      expect(previewCsv.clubCount).toBe(1);
      expect(previewCsv.playerCount).toBe(2);
      expect(previewCsv.errors).toEqual([]);
      expect(previewCsv.sampleClubs.length).toBeGreaterThanOrEqual(1);

      // 3. Invalid pack preview returns structured errors without crashing
      const invalidPreviewRes = await app.inject({
        method: 'POST',
        url: '/api/packs/preview',
        headers: { cookie },
        payload: {
          format: 'json',
          content: JSON.stringify({ schemaVersion: 'wrong-v99' }),
        },
      });
      expect(invalidPreviewRes.statusCode).toBe(200);
      const invalidPreview = invalidPreviewRes.json();
      expect(invalidPreview.ok).toBe(false);
      expect(invalidPreview.valid).toBe(false);
      expect(invalidPreview.errors.length).toBeGreaterThan(0);

      // Verify ZERO packs were persisted to DB or disk by preview calls
      const listPacksRes = await app.inject({
        method: 'GET',
        url: '/api/packs',
        headers: { cookie },
      });
      expect(listPacksRes.json().packs).toEqual([]);

      // 4. Safe Pack Asset Serving (PNG, WebP, sanitized SVG, traversal & extension rejection)
      const packId = 'pack-asset-test1';
      const assetsDir = path.join(tmpDir, 'packs', packId, 'assets');
      fs.mkdirSync(assetsDir, { recursive: true });

      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      fs.writeFileSync(path.join(assetsDir, 'crest-01.png'), pngBytes);

      const webpBytes = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'binary');
      fs.writeFileSync(path.join(assetsDir, 'crest-02.webp'), webpBytes);

      const maliciousSvg = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
        <script>alert('xss')</script>
        <a xlink:href="javascript:alert(2)" onclick="evil()">
          <circle cx="16" cy="16" r="14" fill="#1d4ed8" />
        </a>
        <foreignObject><div>bad</div></foreignObject>
      </svg>`;
      fs.writeFileSync(path.join(assetsDir, 'badge.svg'), maliciousSvg, 'utf8');
      fs.writeFileSync(path.join(tmpDir, 'packs', 'secret.png'), pngBytes);

      // Valid PNG
      const pngRes = await app.inject({
        method: 'GET',
        url: `/api/packs/${packId}/assets/crest-01.png`,
        headers: { cookie },
      });
      expect(pngRes.statusCode).toBe(200);
      expect(pngRes.headers['content-type']).toBe('image/png');
      expect(pngRes.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.compare(pngRes.rawPayload, pngBytes)).toBe(0);

      // Valid WebP
      const webpRes = await app.inject({
        method: 'GET',
        url: `/api/packs/${packId}/assets/crest-02.webp`,
        headers: { cookie },
      });
      expect(webpRes.statusCode).toBe(200);
      expect(webpRes.headers['content-type']).toBe('image/webp');
      expect(webpRes.headers['x-content-type-options']).toBe('nosniff');

      // Sanitized SVG
      const svgRes = await app.inject({
        method: 'GET',
        url: `/api/packs/${packId}/assets/badge.svg`,
        headers: { cookie },
      });
      expect(svgRes.statusCode).toBe(200);
      expect(svgRes.headers['content-type']).toContain('image/svg+xml');
      expect(svgRes.headers['x-content-type-options']).toBe('nosniff');
      expect(svgRes.body).toContain('<circle');
      expect(svgRes.body.toLowerCase()).not.toContain('<script');
      expect(svgRes.body.toLowerCase()).not.toContain('onload=');
      expect(svgRes.body.toLowerCase()).not.toContain('onclick=');
      expect(svgRes.body.toLowerCase()).not.toContain('javascript:');
      expect(svgRes.body.toLowerCase()).not.toContain('foreignobject');

      // Direct unit test for HTML-entity obfuscated javascript: URI in sanitizeSvg
      const entitySvg = sanitizeSvg(
        '<svg><a href="&#x6A;avascript:alert(1)" onerror="x()"><rect width="10" height="10"/></a></svg>',
      );
      expect(entitySvg).not.toContain('avascript');
      expect(entitySvg).not.toContain('onerror');
      expect(entitySvg).toContain('<rect');

      // Path traversal via URL-encoded ..%2F -> 400
      const traversalRes1 = await app.inject({
        method: 'GET',
        url: `/api/packs/${packId}/assets/..%2F..%2Fsecret.png`,
        headers: { cookie },
      });
      expect([400, 404]).toContain(traversalRes1.statusCode);

      // Path traversal via double-dot filename -> 400
      const traversalRes2 = await app.inject({
        method: 'GET',
        url: `/api/packs/${packId}/assets/..secret.png`,
        headers: { cookie },
      });
      expect(traversalRes2.statusCode).toBe(400);

      // Disallowed file extension (.js / .html) -> 400
      const badExtRes = await app.inject({
        method: 'GET',
        url: `/api/packs/${packId}/assets/exploit.html`,
        headers: { cookie },
      });
      expect(badExtRes.statusCode).toBe(400);

      // Invalid packId -> 400
      const badPackIdRes = await app.inject({
        method: 'GET',
        url: `/api/packs/BAD_PACK_ID!/assets/crest-01.png`,
        headers: { cookie },
      });
      expect(badPackIdRes.statusCode).toBe(400);

      // Missing asset -> 404
      const missingRes = await app.inject({
        method: 'GET',
        url: `/api/packs/${packId}/assets/does-not-exist.png`,
        headers: { cookie },
      });
      expect(missingRes.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});
