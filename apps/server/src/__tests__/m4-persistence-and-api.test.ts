import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createRng,
  generatePressConference,
  generateStarterWorld,
  type BoardRequest,
  type DynamicsEvent,
  type JobVacancy,
  type ManagerHistoryEntry,
  type PlayerConcern,
  type PlayerPromise,
  type PressConference,
} from '@fm-web/engine';
import { buildApp } from '../app.js';
import {
  closeSaveDbHandles,
  createSaveDb,
  getSaveMetaState,
  loadWorldSnapshot,
  openSaveDb,
  persistWorldChanges,
} from '../db/save-db.js';
import { saveSchema } from '../db/save-schema.js';

function extractCookiePair(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  expect(first).toBeTruthy();
  return first!.split(';')[0];
}

async function setupAuthedSave(tmpDir: string, seed = 404) {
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
      name: 'M4 Career',
      managerName: 'Boss M4',
      clubSlotKey: 'eng-t1-01',
      seed,
    },
  });
  expect(created.statusCode).toBe(201);
  const { saveId, save } = created.json();
  return { app, cookie, saveId: saveId as string, userClubId: save.userClubId as string };
}

describe('Milestone 4: SQLite Schema v4, Migration & REST APIs', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-m4-server-'));
  });

  afterEach(() => {
    closeSaveDbHandles();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('idempotently migrates an existing v3 SQLite save DB to v4 with zero data loss', () => {
    const saveId = 'legacy-v3';
    const world = generateStarterWorld(123, 2025);
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const playerCount = world.players.length;
    createSaveDb(tmpDir, saveId, world, chelsea.id, 'Legacy Boss');

    // Simulate a genuine v3 database by dropping M4 tables & columns and setting schema_version = 3
    const dbPath = path.join(tmpDir, 'saves', `${saveId}.db`);
    const raw = new Database(dbPath);
    raw.exec(`
      DROP TABLE IF EXISTS player_concerns;
      DROP TABLE IF EXISTS dynamics_log;
      DROP TABLE IF EXISTS press_conferences;
      DROP TABLE IF EXISTS board_requests;
      DROP TABLE IF EXISTS job_vacancies;
      DROP TABLE IF EXISTS manager_history;
      UPDATE meta_state SET schema_version = 3;
    `);
    // Recreate club_delegation without delegate_press column
    raw.exec(`
      CREATE TABLE club_delegation_v3 (
        club_id TEXT PRIMARY KEY,
        delegate_training INTEGER NOT NULL DEFAULT 0,
        delegate_scouting INTEGER NOT NULL DEFAULT 0,
        delegate_u21 INTEGER NOT NULL DEFAULT 1
      );
      INSERT INTO club_delegation_v3 SELECT club_id, delegate_training, delegate_scouting, delegate_u21 FROM club_delegation;
      DROP TABLE club_delegation;
      ALTER TABLE club_delegation_v3 RENAME TO club_delegation;
    `);
    raw.close();

    // First open migrates v3 -> v4
    const conn1 = openSaveDb(tmpDir, saveId);
    const tableNames = new Set(
      (
        conn1.sqlite
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as Array<{ name: string }>
      ).map((t) => t.name),
    );
    for (const table of [
      'player_concerns',
      'dynamics_log',
      'press_conferences',
      'board_requests',
      'job_vacancies',
      'manager_history',
    ]) {
      expect(tableNames.has(table)).toBe(true);
    }

    const delCols = new Set(
      (conn1.sqlite.pragma('table_info(club_delegation)') as Array<{ name: string }>).map(
        (c) => c.name,
      ),
    );
    expect(delCols.has('delegate_press')).toBe(true);

    const metaCols = new Set(
      (conn1.sqlite.pragma('table_info(meta_state)') as Array<{ name: string }>).map((c) => c.name),
    );
    expect(metaCols.has('media_heat')).toBe(true);
    expect(metaCols.has('last_team_meeting_date')).toBe(true);

    const vRow = conn1.sqlite
      .prepare('SELECT schema_version FROM meta_state WHERE id = 1')
      .get() as { schema_version: number };
    expect(vRow.schema_version).toBe(5);
    conn1.close();

    // Second open is 100% idempotent and preserves all rows
    const conn2 = openSaveDb(tmpDir, saveId);
    expect(conn2.db.select().from(saveSchema.players).all().length).toBe(playerCount);
    conn2.close();

    const loaded = loadWorldSnapshot(tmpDir, saveId);
    expect(loaded.players.length).toBe(playerCount);
    expect(loaded.playerConcerns).toEqual([]);
    expect(loaded.dynamicsLog).toEqual([]);
    expect(loaded.pressConferences).toEqual([]);
    expect(loaded.boardRequests).toEqual([]);
    expect(loaded.jobVacancies).toEqual([]);
    expect(loaded.managerHistory).toEqual([]);
    expect(loaded.mediaHeat).toBe(20);
    expect(loaded.lastTeamMeetingDate).toBeNull();
  });

  it('round-trips all M4 tables, meta fields, and clubDelegation.delegatePress losslessly', () => {
    const saveId = 'm4-roundtrip';
    const world = generateStarterWorld(202, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const opp = world.clubs.find((c) => c.leagueId === club.leagueId && c.id !== club.id)!;
    const player = world.players.find((p) => p.clubId === club.id)!;
    const fixture = world.fixtures.find(
      (f) => f.homeClubId === club.id || f.awayClubId === club.id,
    )!;

    const concern: PlayerConcern = {
      id: 'c-1',
      clubId: club.id,
      playerId: player.id,
      concernType: 'PLAYING_TIME',
      severity: 'HIGH',
      summary: 'Wants more starts',
      createdDate: world.currentDate,
      status: 'OPEN',
      lastChatDate: null,
      updatedAt: 1001,
    };
    const promise: PlayerPromise = {
      id: 'pr-1',
      clubId: club.id,
      playerId: player.id,
      promiseType: 'PLAYING_TIME',
      description: 'Will start more games',
      targetDate: '2025-10-01',
      status: 'ACTIVE',
      createdDate: world.currentDate,
      updatedAt: 1002,
    };
    const event: DynamicsEvent = {
      id: 'ev-1',
      clubId: club.id,
      date: world.currentDate,
      eventType: 'PLAYER_CHAT',
      actorId: player.id,
      summary: '[PLAYING_TIME] Spoke with player',
      moraleDelta: 6,
      atmosphereDelta: 1,
    };
    const conf: PressConference = generatePressConference(
      fixture,
      'PRE_MATCH',
      club,
      opp,
      world.managerState,
      world.currentDate,
      createRng(99),
    );
    const boardReq: BoardRequest = {
      id: 'br-1',
      clubId: club.id,
      requestType: 'UPGRADE_TRAINING',
      status: 'IN_PROGRESS',
      costUsd: 1_500_000,
      amountUsd: null,
      payloadJson: JSON.stringify({ targetLevel: 15 }),
      rationale: 'Raise development rate',
      responseMessage: 'Approved!',
      persuaded: false,
      requestedDate: world.currentDate,
      targetDate: '2025-11-15',
      completedDate: null,
    };
    const vacancy: JobVacancy = {
      id: 'vac-1',
      clubId: opp.id,
      leagueId: opp.leagueId,
      tier: 1,
      minReputation: 5000,
      reason: 'Manager dismissed',
      postedDate: world.currentDate,
      status: 'INTERVIEWING',
      interviewQuestions: [
        {
          id: 'q1',
          topic: 'STYLE',
          prompt: 'Style?',
          options: [
            { id: 'o1', label: 'Attack', style: 'ATTACKING', scoreDelta: 30, feedback: 'Great' },
          ],
        },
      ],
      interviewScore: 78,
      offerDate: null,
      offerExpiresDate: null,
    };
    const history: ManagerHistoryEntry = {
      id: 'hist-1',
      clubId: club.id,
      clubName: club.name,
      leagueId: club.leagueId,
      startDate: '2025-07-01',
      endDate: null,
      reason: 'HIRED',
      played: 5,
      won: 3,
      drawn: 1,
      lost: 1,
    };

    world.playerConcerns = [concern];
    world.playerPromises = [promise];
    world.dynamicsLog = [event];
    world.pressConferences = [conf];
    world.boardRequests = [boardReq];
    world.jobVacancies = [vacancy];
    world.managerHistory = [history];
    world.mediaHeat = 63;
    world.lastTeamMeetingDate = '2025-07-10';
    world.clubDelegation = [
      {
        clubId: club.id,
        delegateTraining: false,
        delegateScouting: true,
        delegateU21: true,
        delegatePress: true,
      },
    ];

    createSaveDb(tmpDir, saveId, world, club.id, 'Boss');
    const meta = getSaveMetaState(tmpDir, saveId);
    expect(meta.schemaVersion).toBe(5);
    expect(meta.mediaHeat).toBe(63);
    expect(meta.lastTeamMeetingDate).toBe('2025-07-10');

    const loaded = loadWorldSnapshot(tmpDir, saveId);
    expect(loaded.playerConcerns).toEqual([concern]);
    expect(loaded.playerPromises).toEqual([promise]);
    expect(loaded.dynamicsLog).toEqual([event]);
    expect(loaded.pressConferences).toEqual([conf]);
    expect(loaded.boardRequests).toEqual([boardReq]);
    expect(loaded.jobVacancies).toEqual([vacancy]);
    expect(loaded.managerHistory).toEqual([history]);
    expect(loaded.mediaHeat).toBe(63);
    expect(loaded.lastTeamMeetingDate).toBe('2025-07-10');
    expect(loaded.clubDelegation?.[0]?.delegatePress).toBe(true);
  });

  it('enforces auth (401) and cross-club ownership guards across M4 routes', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir);
    try {
      for (const url of [
        `/api/saves/${saveId}/dynamics`,
        `/api/saves/${saveId}/media/conferences`,
        `/api/saves/${saveId}/board`,
        `/api/saves/${saveId}/jobs`,
      ]) {
        const unauth = await app.inject({ method: 'GET', url });
        expect(unauth.statusCode).toBe(401);
      }

      const world = loadWorldSnapshot(tmpDir, saveId);
      const otherClub = world.clubs.find((c) => !c.isOuterWorld && c.id !== userClubId)!;
      const otherPlayer = world.players.find((p) => p.clubId === otherClub.id)!;
      const otherFx = world.fixtures.find(
        (f) => f.homeClubId === otherClub.id || f.awayClubId === otherClub.id,
      )!;
      world.playerPromises = [
        {
          id: 'other-promise',
          clubId: otherClub.id,
          playerId: otherPlayer.id,
          promiseType: 'PLAYING_TIME',
          description: 'Other club promise',
          targetDate: '2025-12-01',
          status: 'ACTIVE',
          createdDate: world.currentDate,
        },
      ];
      world.pressConferences = [
        generatePressConference(
          otherFx,
          'PRE_MATCH',
          otherClub,
          world.clubs.find((c) => c.id === userClubId)!,
          undefined,
          world.currentDate,
          createRng(7),
        ),
      ];
      world.boardRequests = [
        {
          id: 'other-board-req',
          clubId: otherClub.id,
          requestType: 'UPGRADE_TRAINING',
          status: 'REJECTED',
          costUsd: 500_000,
          rationale: 'x',
          responseMessage: 'no',
          persuaded: false,
          requestedDate: world.currentDate,
          targetDate: null,
          completedDate: null,
        },
      ];
      persistWorldChanges(tmpDir, saveId, world);

      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/saves/${saveId}/dynamics/players/${otherPlayer.id}/chat`,
            headers: { cookie },
            payload: { topic: 'MORALE_BOOST', optionId: 'mb_back_player' },
          })
        ).statusCode,
      ).toBe(404);

      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/saves/${saveId}/dynamics/promises/other-promise/action`,
            headers: { cookie },
            payload: { action: 'RETRACT' },
          })
        ).statusCode,
      ).toBe(404);

      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/saves/${saveId}/media/conferences/${world.pressConferences[0].id}/answer`,
            headers: { cookie },
            payload: { answers: {} },
          })
        ).statusCode,
      ).toBe(404);

      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/saves/${saveId}/board/requests/other-board-req/persuade`,
            headers: { cookie },
          })
        ).statusCode,
      ).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('exercises Dynamics, Media, Board, Jobs & Dashboard badges end-to-end', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, 707);
    try {
      // Seed 1 open concern, 1 pending press conference, and ensure club has rich reserves + confidence
      const world = loadWorldSnapshot(tmpDir, saveId);
      const userClub = world.clubs.find((c) => c.id === userClubId)!;
      const oppClub = world.clubs.find((c) => c.leagueId === userClub.leagueId && c.id !== userClubId)!;
      const ownPlayer = world.players.find((p) => p.clubId === userClubId && p.squadTier !== 'U21')!;
      const nextFx = world.fixtures.find(
        (f) => f.status === 'SCHEDULED' && (f.homeClubId === userClubId || f.awayClubId === userClubId),
      )!;

      userClub.boardConfidence = 80;
      userClub.balanceUsd = 150_000_000;
      userClub.facilities.training = 12;
      world.playerConcerns = [
        {
          id: 'open-concern-1',
          clubId: userClubId,
          playerId: ownPlayer.id,
          concernType: 'PLAYING_TIME',
          severity: 'MEDIUM',
          summary: 'Wants more starts',
          createdDate: world.currentDate,
          status: 'OPEN',
          lastChatDate: null,
        },
      ];
      const preConf = generatePressConference(
        nextFx,
        'PRE_MATCH',
        userClub,
        oppClub,
        world.managerState,
        world.currentDate,
        createRng(55),
      );
      const postConf = generatePressConference(
        nextFx,
        'POST_MATCH',
        userClub,
        oppClub,
        world.managerState,
        world.currentDate,
        createRng(56),
      );
      world.pressConferences = [preConf, postConf];
      persistWorldChanges(tmpDir, saveId, world);

      // Dashboard badges reflect openConcerns + pendingConferences + openJobs
      const dash1 = (
        await app.inject({ method: 'GET', url: `/api/saves/${saveId}/dashboard`, headers: { cookie } })
      ).json();
      expect(dash1.openConcerns).toBe(1);
      expect(dash1.pendingConferences).toBe(2);
      expect(dash1.openJobs).toBe(0);

      // Player profile includes own-club concerns
      const profRes = (
        await app.inject({
          method: 'GET',
          url: `/api/saves/${saveId}/players/${ownPlayer.id}`,
          headers: { cookie },
        })
      ).json();
      expect(profRes.concerns).toHaveLength(1);

      // --- DYNAMICS ---
      const dynRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dynamics`,
        headers: { cookie },
      });
      expect(dynRes.statusCode).toBe(200);
      const dyn = dynRes.json();
      expect(dyn.hierarchy.length).toBeGreaterThan(10);
      expect(dyn.teamCohesion).toBeGreaterThanOrEqual(0);
      expect(dyn.dressingRoomAtmosphere).toBeGreaterThanOrEqual(0);
      expect(dyn.managerialSupport).toBeGreaterThanOrEqual(0);

      const optsRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dynamics/players/${ownPlayer.id}/chat-options?topic=PLAYING_TIME`,
        headers: { cookie },
      });
      expect(optsRes.statusCode).toBe(200);
      expect(optsRes.json().canChat).toBe(true);
      expect(optsRes.json().options.length).toBeGreaterThan(0);

      // Conduct chat that creates a PLAYING_TIME promise
      const chatRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/dynamics/players/${ownPlayer.id}/chat`,
        headers: { cookie },
        payload: { topic: 'PLAYING_TIME', optionId: 'pt_promise_starts' },
      });
      expect(chatRes.statusCode).toBe(200);
      expect(chatRes.json().accepted).toBe(true);
      const createdPromiseId = chatRes.json().promiseCreated.id as string;
      expect(createdPromiseId).toBeTruthy();

      // Immediate repeat on same topic is blocked by 14-day cooldown
      const chatRepeat = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/dynamics/players/${ownPlayer.id}/chat`,
        headers: { cookie },
        payload: { topic: 'PLAYING_TIME', optionId: 'pt_compete' },
      });
      expect(chatRepeat.statusCode).toBe(400);

      // Team meeting succeeds, repeat blocked by 21-day cooldown
      const meetRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/dynamics/team-meeting`,
        headers: { cookie },
        payload: { tone: 'MOTIVATE' },
      });
      expect(meetRes.statusCode).toBe(200);
      expect(meetRes.json().accepted).toBe(true);
      expect(meetRes.json().teamMeetingCooldownDays).toBe(21);

      const meetRepeat = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/dynamics/team-meeting`,
        headers: { cookie },
        payload: { tone: 'DEMAND_BETTER' },
      });
      expect(meetRepeat.statusCode).toBe(400);

      // Promise action: TRANSFER_LIST
      const promAct = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/dynamics/promises/${createdPromiseId}/action`,
        headers: { cookie },
        payload: { action: 'TRANSFER_LIST' },
      });
      expect(promAct.statusCode).toBe(200);
      expect(promAct.json().promise.status).toBe('FULFILLED');
      expect(promAct.json().player.transferStatus).toBe('TRANSFER_LISTED');

      // --- MEDIA ---
      const mediaList = (
        await app.inject({
          method: 'GET',
          url: `/api/saves/${saveId}/media/conferences`,
          headers: { cookie },
        })
      ).json();
      expect(mediaList.conferences).toHaveLength(2);
      expect(mediaList.pendingCount).toBe(2);

      // Answer pre-match press conference
      const ansMap: Record<string, string> = {};
      for (const q of preConf.questions) {
        ansMap[q.id] = q.options[0].id;
      }
      const ansRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/media/conferences/${preConf.id}/answer`,
        headers: { cookie },
        payload: { answers: ansMap },
      });
      expect(ansRes.statusCode).toBe(200);
      expect(ansRes.json().conference.status).toBe('COMPLETED');

      // Delegate post-match press conference
      const delConfRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/media/conferences/${postConf.id}/delegate`,
        headers: { cookie },
      });
      expect(delConfRes.statusCode).toBe(200);
      expect(delConfRes.json().conference.status).toBe('DELEGATED');
      expect(delConfRes.json().conference.delegated).toBe(true);

      // Toggle press delegation preference
      const delToggle = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/media/delegation`,
        headers: { cookie },
        payload: { delegatePress: true },
      });
      expect(delToggle.statusCode).toBe(200);
      expect(delToggle.json().delegation.delegatePress).toBe(true);

      const mediaAfter = (
        await app.inject({
          method: 'GET',
          url: `/api/saves/${saveId}/media/conferences`,
          headers: { cookie },
        })
      ).json();
      expect(mediaAfter.pendingCount).toBe(0);
      expect(mediaAfter.delegatePress).toBe(true);

      // --- BOARD ---
      const boardRes = (
        await app.inject({ method: 'GET', url: `/api/saves/${saveId}/board`, headers: { cookie } })
      ).json();
      expect(boardRes.costs.UPGRADE_TRAINING).toBeGreaterThan(0);
      expect(boardRes.ffp).toBeTruthy();

      // Approve training facility upgrade
      const trainReq = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/board/requests`,
        headers: { cookie },
        payload: { requestType: 'UPGRADE_TRAINING', rationale: 'Better youth & senior dev' },
      });
      expect(trainReq.statusCode).toBe(200);
      expect(trainReq.json().approved).toBe(true);
      expect(trainReq.json().request.status).toBe('IN_PROGRESS');

      // Lower board confidence to force a soft-rejected request, then persuade it
      const worldLow = loadWorldSnapshot(tmpDir, saveId);
      worldLow.clubs.find((c) => c.id === userClubId)!.boardConfidence = 42;
      persistWorldChanges(tmpDir, saveId, worldLow);

      const rejReq = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/board/requests`,
        headers: { cookie },
        payload: { requestType: 'UPGRADE_MEDICAL' },
      });
      expect(rejReq.statusCode).toBe(200);
      expect(rejReq.json().approved).toBe(false);
      const rejId = rejReq.json().request.id as string;

      const persuadeRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/board/requests/${rejId}/persuade`,
        headers: { cookie },
      });
      expect(persuadeRes.statusCode).toBe(200);
      expect(persuadeRes.json().request.persuaded).toBe(true);

      // Second persuade attempt rejected
      const persuadeAgain = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/board/requests/${rejId}/persuade`,
        headers: { cookie },
      });
      expect(persuadeAgain.statusCode).toBe(400);

      // --- JOBS ---
      const resignRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/jobs/resign`,
        headers: { cookie },
      });
      expect(resignRes.statusCode).toBe(200);
      expect(resignRes.json().managerState.status).toBe('SACKED');
      expect(resignRes.json().managerState.sackReason).toBe('RESIGNED');
      expect(resignRes.json().vacancies.length).toBeGreaterThanOrEqual(5);

      const jobsList = (
        await app.inject({ method: 'GET', url: `/api/saves/${saveId}/jobs`, headers: { cookie } })
      ).json();
      expect(jobsList.vacancies.length).toBeGreaterThanOrEqual(5);
      expect(jobsList.managerHistory.some((h: ManagerHistoryEntry) => h.reason === 'RESIGNED')).toBe(
        true,
      );

      // Filter check
      const sampleVac = jobsList.vacancies[0];
      const filteredJobs = (
        await app.inject({
          method: 'GET',
          url: `/api/saves/${saveId}/jobs?nationId=${encodeURIComponent(sampleVac.nationId)}&tier=${sampleVac.tier}`,
          headers: { cookie },
        })
      ).json();
      expect(filteredJobs.vacancies.length).toBeGreaterThanOrEqual(1);
      expect(
        filteredJobs.vacancies.every(
          (v: { nationId: string; tier: number }) =>
            v.nationId === sampleVac.nationId && v.tier === sampleVac.tier,
        ),
      ).toBe(true);

      // Apply -> Interview (choose highest-scoring options so we definitely get an offer) -> Accept
      const applyRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/jobs/${sampleVac.id}/apply`,
        headers: { cookie },
      });
      expect(applyRes.statusCode).toBe(200);
      const questions = applyRes.json().questions as Array<{
        id: string;
        options: Array<{ id: string; scoreDelta: number }>;
      }>;
      expect(questions).toHaveLength(3);

      const interviewAnswers: Record<string, string> = {};
      for (const q of questions) {
        const best = [...q.options].sort((a, b) => b.scoreDelta - a.scoreDelta)[0];
        interviewAnswers[q.id] = best.id;
      }

      const intRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/jobs/${sampleVac.id}/interview`,
        headers: { cookie },
        payload: { answers: interviewAnswers },
      });
      expect(intRes.statusCode).toBe(200);
      expect(intRes.json().passed).toBe(true);
      expect(intRes.json().vacancy.status).toBe('OFFERED');

      const acceptRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/jobs/${sampleVac.id}/accept`,
        headers: { cookie },
      });
      expect(acceptRes.statusCode).toBe(200);
      expect(acceptRes.json().userClubId).toBe(sampleVac.clubId);
      expect(acceptRes.json().userClubId).not.toBe(userClubId);
      expect(acceptRes.json().managerState.status).toBe('ACTIVE');

      // Verify meta.db save summary updated & checkpoint created
      const savesList = (
        await app.inject({ method: 'GET', url: '/api/saves', headers: { cookie } })
      ).json();
      const updatedSave = savesList.saves.find((s: { id: string }) => s.id === saveId);
      expect(updatedSave.userClubId).toBe(sampleVac.clubId);

      const checkpointsRes = (
        await app.inject({
          method: 'GET',
          url: `/api/saves/${saveId}/checkpoints`,
          headers: { cookie },
        })
      ).json();
      expect(
        checkpointsRes.checkpoints.some((c: { label: string }) =>
          c.label.startsWith('Joined '),
        ),
      ).toBe(true);

      // Dashboard now reflects new club & updated badges
      const dash2 = (
        await app.inject({ method: 'GET', url: `/api/saves/${saveId}/dashboard`, headers: { cookie } })
      ).json();
      expect(dash2.club.id).toBe(sampleVac.clubId);
      expect(dash2.openConcerns).toBe(0);
      expect(dash2.pendingConferences).toBe(0);
      expect(dash2.openJobs).toBe(jobsList.vacancies.length - 1);
    } finally {
      await app.close();
    }
  }, 45_000);
});
