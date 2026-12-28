import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { HIGHLIGHT_RING_TICKS } from '@fm-web/engine';
import { buildApp } from '../app.js';
import { closeSaveDbHandles, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';

function extractCookiePair(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  expect(first).toBeTruthy();
  return first!.split(';')[0];
}

function waitForNextMessage<T = Record<string, unknown>>(ws: WebSocket): Promise<T> {
  return new Promise((resolve, reject) => {
    const onMessage = (data: WebSocket.RawData) => {
      cleanup();
      resolve(JSON.parse(data.toString()) as T);
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = (code: number) => {
      cleanup();
      reject(new Error(`Socket closed (${code}) before message arrived`));
    };
    const cleanup = () => {
      ws.off('message', onMessage);
      ws.off('error', onError);
      ws.off('close', onClose);
    };
    ws.on('message', onMessage);
    ws.on('error', onError);
    ws.on('close', onClose);
  });
}

function waitForMatchingMessage<T = Record<string, unknown>>(
  ws: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs = 10_000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for matching WS message`));
    }, timeoutMs);

    const onMessage = (data: WebSocket.RawData) => {
      const parsed = JSON.parse(data.toString()) as Record<string, unknown>;
      if (predicate(parsed)) {
        cleanup();
        resolve(parsed as T);
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = (code: number) => {
      cleanup();
      reject(new Error(`Socket closed (${code}) before matching message arrived`));
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.off('message', onMessage);
      ws.off('error', onError);
      ws.off('close', onClose);
    };

    ws.on('message', onMessage);
    ws.on('error', onError);
    ws.on('close', onClose);
  });
}

function expectUpgradeRejected(url: string, headers?: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, headers ? { headers } : undefined);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ws.terminate();
      reject(new Error('Expected WebSocket upgrade rejection, timed out'));
    }, 5000);

    ws.on('open', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ws.close();
      reject(new Error('Expected WebSocket upgrade to fail, but it opened'));
    });
    ws.on('unexpected-response', (_req, res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ws.terminate();
      resolve(res.statusCode ?? 0);
    });
    ws.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    ws.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(code);
    });
  });
}

function closeSocket(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.CLOSED) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    ws.once('close', () => resolve());
    ws.close();
  });
}

describe('Live Match WebSocket Host & Static SPA Hosting', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-ws-'));
  });

  afterEach(() => {
    closeSaveDbHandles();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects unauthenticated and unsafe WS upgrades, hydrates mid-match reconnects, and commits full-time result once', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const addr = await app.listen({ port: 0, host: '127.0.0.1' });
      const wsBase = addr.replace('http://', 'ws://');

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
        payload: { name: 'WS Test', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 12 },
      });
      const { saveId } = created.json();
      const dash = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dashboard`,
        headers: { cookie },
      });
      const fixtureId = dash.json().nextFixture.id as string;

      // 1. Unauthenticated connection rejected with 401
      const unauthStatus = await expectUpgradeRejected(`${wsBase}/ws/match/${saveId}/${fixtureId}`);
      expect(unauthStatus).toBe(401);

      // Malformed / traversal saveId rejected with 400
      const traversalStatus = await expectUpgradeRejected(
        `${wsBase}/ws/match/..%2Fmeta/${fixtureId}`,
        { cookie },
      );
      expect(traversalStatus).toBe(400);

      // Missing save or fixture rejected with 404
      const missingSaveStatus = await expectUpgradeRejected(
        `${wsBase}/ws/match/save-missing-9999/${fixtureId}`,
        { cookie },
      );
      expect(missingSaveStatus).toBe(404);

      const missingFixtureStatus = await expectUpgradeRejected(
        `${wsBase}/ws/match/${saveId}/nonexistent-fixture`,
        { cookie },
      );
      expect(missingFixtureStatus).toBe(404);

      // 2. Connect, advance via play briefly, disconnect, reconnect -> receives hydrated snapshot at > 0 ticks
      const ws1 = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`, { headers: { cookie } });
      const firstMsg = await waitForNextMessage<{
        type: string;
        isPlaying: boolean;
        speed: number;
        highlightMode: string;
        clubMeta: { userSide: 'home' | 'away'; userClubId: string };
        snapshot: { tick: number; fixtureId: string };
      }>(ws1);

      expect(firstMsg.type).toBe('snapshot');
      expect(firstMsg.isPlaying).toBe(false);
      expect(firstMsg.snapshot.fixtureId).toBe(fixtureId);
      expect(firstMsg.clubMeta.userClubId).toBe(dash.json().club.id);

      ws1.send(JSON.stringify({ type: 'speed', speed: 8 }));
      ws1.send(JSON.stringify({ type: 'play' }));
      await new Promise((r) => setTimeout(r, 250));
      await closeSocket(ws1);

      const ws2 = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`, { headers: { cookie } });
      const hydrated = await waitForNextMessage<{
        type: string;
        isPlaying: boolean;
        speed: number;
        snapshot: { tick: number };
      }>(ws2);

      expect(hydrated.type).toBe('snapshot');
      expect(hydrated.isPlaying).toBe(false); // paused automatically on disconnect
      expect(hydrated.speed).toBe(8);
      expect(hydrated.snapshot.tick).toBeGreaterThan(0);

      // 3. Instant result finishes and persists cleanly to SQLite once
      const ftPromise = waitForMatchingMessage<{
        type: string;
        report: { fixtureId: string; homeGoals: number; awayGoals: number };
      }>(ws2, (m) => m.type === 'fullTime');
      ws2.send(JSON.stringify({ type: 'instantResult' }));
      const ftMsg = await ftPromise;

      expect(ftMsg.report.fixtureId).toBe(fixtureId);
      await closeSocket(ws2);

      const afterDash = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dashboard`,
        headers: { cookie },
      });
      expect(afterDash.json().nextFixture?.id).not.toBe(fixtureId);

      // Checkpoints include post-match autosave
      const cpRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/checkpoints`,
        headers: { cookie },
      });
      expect(cpRes.statusCode).toBe(200);
      expect(
        cpRes.json().checkpoints.some((c: { kind: string }) => c.kind === 'autosave'),
      ).toBe(true);

      // Match report & player season stats persisted exactly once
      const world = loadWorldSnapshot(tmpDir, saveId);
      expect(world.matchReports?.[fixtureId]).toBeDefined();
      const playedFixture = world.fixtures.find((f) => f.id === fixtureId);
      expect(playedFixture?.status).toBe('PLAYED');
      expect(playedFixture?.homeGoals).toBe(ftMsg.report.homeGoals);
      expect(playedFixture?.awayGoals).toBe(ftMsg.report.awayGoals);
    } finally {
      await app.close();
    }
  });

  it('applies live tactic, sub, shout, and teamTalk commands across reconnects and guards against duplicate full-time commits', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const addr = await app.listen({ port: 0, host: '127.0.0.1' });
      const wsBase = addr.replace('http://', 'ws://');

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
        payload: { name: 'Commands Test', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 77 },
      });
      const { saveId } = created.json();
      const dash = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dashboard`,
        headers: { cookie },
      });
      const fixtureId = dash.json().nextFixture.id as string;

      const ws1 = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`, { headers: { cookie } });
      const initial = await waitForNextMessage<{
        type: string;
        clubMeta: { userSide: 'home' | 'away' };
        snapshot: {
          homeTactic: {
            mentality: string;
            slots: Array<{ playerId: string }>;
            benchIds: string[];
          };
          awayTactic: {
            mentality: string;
            slots: Array<{ playerId: string }>;
            benchIds: string[];
          };
        };
      }>(ws1);

      const userSide = initial.clubMeta.userSide;
      const oppSide = userSide === 'home' ? 'away' : 'home';
      const userTactic = userSide === 'home' ? initial.snapshot.homeTactic : initial.snapshot.awayTactic;

      // Reject opponent-side command
      const oppResPromise = waitForMatchingMessage<{ type: string; ok: boolean; error?: string }>(
        ws1,
        (m) => m.type === 'commandResult' && m.commandType === 'shout',
      );
      ws1.send(JSON.stringify({ type: 'shout', side: oppSide, shout: 'ENCOURAGE' }));
      const oppRes = await oppResPromise;
      expect(oppRes.ok).toBe(false);

      // Valid team talk + shout + tactic mentality update + substitution
      const talkPromise = waitForMatchingMessage<{ type: string; ok: boolean }>(
        ws1,
        (m) => m.type === 'commandResult' && m.commandType === 'teamTalk',
      );
      ws1.send(
        JSON.stringify({ type: 'teamTalk', side: userSide, phase: 'PRE_MATCH', tone: 'ENCOURAGE' }),
      );
      expect((await talkPromise).ok).toBe(true);

      const shoutPromise = waitForMatchingMessage<{ type: string; ok: boolean }>(
        ws1,
        (m) => m.type === 'commandResult' && m.commandType === 'shout',
      );
      ws1.send(JSON.stringify({ type: 'shout', side: userSide, shout: 'DEMAND_MORE' }));
      expect((await shoutPromise).ok).toBe(true);

      const tacPromise = waitForMatchingMessage<{ type: string; ok: boolean }>(
        ws1,
        (m) => m.type === 'commandResult' && m.commandType === 'updateTactic',
      );
      ws1.send(
        JSON.stringify({
          type: 'updateTactic',
          side: userSide,
          tactic: { ...userTactic, mentality: 'VERY_ATTACKING' },
        }),
      );
      expect((await tacPromise).ok).toBe(true);

      const outPlayerId = userTactic.slots[1].playerId;
      const inPlayerId = userTactic.benchIds[0];
      const subPromise = waitForMatchingMessage<{ type: string; ok: boolean }>(
        ws1,
        (m) => m.type === 'commandResult' && m.commandType === 'substitute',
      );
      ws1.send(
        JSON.stringify({ type: 'substitute', side: userSide, outPlayerId, inPlayerId }),
      );
      expect((await subPromise).ok).toBe(true);

      // Reject illegal repeat sub of already subbed-out player
      const badSubPromise = waitForMatchingMessage<{ type: string; ok: boolean }>(
        ws1,
        (m) => m.type === 'commandResult' && m.commandType === 'substitute',
      );
      ws1.send(
        JSON.stringify({
          type: 'substitute',
          side: userSide,
          outPlayerId,
          inPlayerId: userTactic.benchIds[1],
        }),
      );
      expect((await badSubPromise).ok).toBe(false);

      await closeSocket(ws1);

      // Reconnect on second client and verify live edits persisted in MatchHub snapshot
      const ws2 = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`, { headers: { cookie } });
      const hydrated = await waitForNextMessage<{
        type: string;
        snapshot: {
          homeTactic: { mentality: string };
          awayTactic: { mentality: string };
          subsUsed: { home: number; away: number };
          events: Array<{ type: string }>;
        };
      }>(ws2);

      const hydratedTactic =
        userSide === 'home' ? hydrated.snapshot.homeTactic : hydrated.snapshot.awayTactic;
      expect(hydratedTactic.mentality).toBe('VERY_ATTACKING');
      expect(hydrated.snapshot.subsUsed[userSide]).toBe(1);
      expect(hydrated.snapshot.events.some((e) => e.type === 'SHOUT')).toBe(true);
      expect(hydrated.snapshot.events.some((e) => e.type === 'SUBSTITUTION')).toBe(true);

      // Fire duplicate instantResult commands rapidly -> must still commit only once
      const ftPromise = waitForMatchingMessage<{ type: string; report: { fixtureId: string } }>(
        ws2,
        (m) => m.type === 'fullTime',
      );
      ws2.send(JSON.stringify({ type: 'instantResult' }));
      ws2.send(JSON.stringify({ type: 'instantResult' }));
      await ftPromise;
      await closeSocket(ws2);

      const world = loadWorldSnapshot(tmpDir, saveId);
      const subbedInPlayer = world.players.find((p) => p.id === inPlayerId);
      expect(subbedInPlayer?.seasonStats.appearances).toBe(1);

      // Reconnecting to an already-played fixture serves persisted report without re-committing
      const ws3 = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`, { headers: { cookie } });
      const postCommitMsg = await waitForNextMessage<{
        type: string;
        report: { fixtureId: string };
      }>(ws3);
      expect(postCommitMsg.type).toBe('fullTime');
      expect(postCommitMsg.report.fixtureId).toBe(fixtureId);
      await closeSocket(ws3);

      const worldAfter = loadWorldSnapshot(tmpDir, saveId);
      const subbedInAfter = worldAfter.players.find((p) => p.id === inPlayerId);
      expect(subbedInAfter?.seasonStats.appearances).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('integrates with /continue loop across matchday without orphaning same-day AI fixtures', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const addr = await app.listen({ port: 0, host: '127.0.0.1' });
      const wsBase = addr.replace('http://', 'ws://');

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
        payload: { name: 'Matchday Loop', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 33 },
      });
      const { saveId } = created.json();

      // Advance via /continue until hitting USER_MATCH (46 days from July 1 to Aug 16 = ~7 continue calls)
      let matchdayFixtureId: string | null = null;
      let matchdayDate: string | null = null;
      for (let step = 0; step < 10; step++) {
        const contRes = await app.inject({
          method: 'POST',
          url: `/api/saves/${saveId}/continue`,
          headers: { cookie },
        });
        expect(contRes.statusCode).toBe(200);
        const body = contRes.json();
        if (body.stopReason === 'USER_MATCH') {
          matchdayFixtureId = body.nextFixture.id;
          matchdayDate = body.nextFixture.date;
          break;
        }
      }
      expect(matchdayFixtureId).toBeTruthy();
      expect(matchdayDate).toBeTruthy();

      // Play user fixture via WS and finish via instantResult
      const ws = new WebSocket(`${wsBase}/ws/match/${saveId}/${matchdayFixtureId}`, {
        headers: { cookie },
      });
      await waitForNextMessage(ws);
      const ftPromise = waitForMatchingMessage<{ type: string }>(ws, (m) => m.type === 'fullTime');
      ws.send(JSON.stringify({ type: 'instantResult' }));
      await ftPromise;
      await closeSocket(ws);

      // Continue past matchday -> advances date and ensures zero SCHEDULED fixtures remain on/before matchdayDate
      const postMatchCont = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/continue`,
        headers: { cookie },
      });
      expect(postMatchCont.statusCode).toBe(200);
      expect(postMatchCont.json().daysAdvanced).toBeGreaterThan(0);
      expect(postMatchCont.json().currentDate > matchdayDate!).toBe(true);

      const world = loadWorldSnapshot(tmpDir, saveId);
      const orphaned = world.fixtures.filter(
        (f) => f.date <= matchdayDate! && f.status !== 'PLAYED',
      );
      expect(orphaned).toHaveLength(0);
    } finally {
      await app.close();
    }
  }, 45_000);

  it('streams frames in full mode, pulses in commentary mode, and replays 5s ring buffer in extended/key mode', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const addr = await app.listen({ port: 0, host: '127.0.0.1' });
      const wsBase = addr.replace('http://', 'ws://');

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
        payload: { name: 'Modes Test', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 25 },
      });
      const { saveId } = created.json();
      const dash = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dashboard`,
        headers: { cookie },
      });
      const fixtureId = dash.json().nextFixture.id as string;

      const ws = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`, { headers: { cookie } });
      await waitForNextMessage(ws);

      // 1. Full mode streams 10Hz 2D frame messages
      ws.send(JSON.stringify({ type: 'setHighlightMode', mode: 'full' }));
      ws.send(JSON.stringify({ type: 'speed', speed: 8 }));
      ws.send(JSON.stringify({ type: 'play' }));
      const fullFrame = await waitForMatchingMessage<{
        type: string;
        frame: { players: unknown[]; tick: number };
      }>(ws, (m) => m.type === 'frame');
      expect(fullFrame.frame.players).toHaveLength(22);
      expect(fullFrame.frame.tick).toBeGreaterThan(0);

      // 2. Commentary mode streams pulse messages (without 2D frame messages)
      ws.send(JSON.stringify({ type: 'setHighlightMode', mode: 'commentary' }));
      const pulseMsg = await waitForMatchingMessage<{
        type: string;
        tick: number;
        stats: { home: unknown; away: unknown };
        frame?: { players: unknown[]; tick: number };
      }>(ws, (m) => m.type === 'pulse');
      expect(pulseMsg.tick).toBeGreaterThan(fullFrame.frame.tick);
      expect(pulseMsg.stats.home).toBeDefined();
      expect(pulseMsg.frame?.players).toHaveLength(22);

      // 3. Extended mode advances via pulse then replays 5s buffered frames when incident occurs
      ws.send(JSON.stringify({ type: 'setHighlightMode', mode: 'extended' }));
      const replayFrame = await waitForMatchingMessage<{
        type: string;
        replay?: boolean;
        frame: { tick: number };
      }>(ws, (m) => m.type === 'frame' && m.replay === true, 12_000);
      expect(replayFrame.frame.tick).toBeGreaterThan(0);

      // Verify clean app.close() while playback is actively running
      await closeSocket(ws);
    } finally {
      await app.close();
    }
  });

  it('replays the full 5-second pre-incident highlight buffer in extended/key mode even after prior pulse updates', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const addr = await app.listen({ port: 0, host: '127.0.0.1' });
      const wsBase = addr.replace('http://', 'ws://');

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
        payload: { name: 'Highlight Replay Test', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 25 },
      });
      const { saveId } = created.json();
      const dash = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dashboard`,
        headers: { cookie },
      });
      const fixtureId = dash.json().nextFixture.id as string;

      const ws = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`, { headers: { cookie } });
      await waitForNextMessage(ws);

      const pulsesBeforeReplay: Array<{ tick: number }> = [];
      const replayFrames: Array<{
        tick: number;
        newEvents: Array<{ highlightLevel: string }>;
      }> = [];

      const replayComplete = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error('Timed out waiting for full 5s highlight replay'));
        }, 10_000);

        let capturingReplay = false;
        const onMessage = (data: WebSocket.RawData) => {
          const msg = JSON.parse(data.toString()) as {
            type: string;
            tick?: number;
            replay?: boolean;
            highlightActive?: boolean;
            frame?: { tick: number; newEvents: Array<{ highlightLevel: string }> };
          };

          if (msg.type === 'pulse' && typeof msg.tick === 'number' && !capturingReplay) {
            pulsesBeforeReplay.push({ tick: msg.tick });
          } else if (msg.type === 'frame' && msg.frame) {
            if (msg.replay) {
              capturingReplay = true;
              replayFrames.push(msg.frame);
            } else if (capturingReplay) {
              cleanup();
              resolve();
            }
          } else if (msg.type === 'state' && capturingReplay && msg.highlightActive === false) {
            cleanup();
            resolve();
          } else if (msg.type === 'fullTime' && capturingReplay) {
            cleanup();
            resolve();
          }
        };

        const onError = (err: Error) => {
          cleanup();
          reject(err);
        };

        const cleanup = () => {
          clearTimeout(timer);
          ws.off('message', onMessage);
          ws.off('error', onError);
        };

        ws.on('message', onMessage);
        ws.on('error', onError);
      });

      ws.send(JSON.stringify({ type: 'setHighlightMode', mode: 'extended' }));
      ws.send(JSON.stringify({ type: 'speed', speed: 8 }));
      ws.send(JSON.stringify({ type: 'play' }));

      await replayComplete;

      expect(pulsesBeforeReplay.length).toBeGreaterThanOrEqual(2);
      const lastPulseTick = pulsesBeforeReplay[pulsesBeforeReplay.length - 1].tick;
      expect(lastPulseTick).toBeGreaterThanOrEqual(HIGHLIGHT_RING_TICKS);

      // Full 5-second (50-tick) pre-incident lead-in preserved regardless of prior pulses
      expect(replayFrames).toHaveLength(HIGHLIGHT_RING_TICKS);
      expect(replayFrames[0].tick).toBeLessThanOrEqual(lastPulseTick);
      for (let i = 1; i < replayFrames.length; i++) {
        expect(replayFrames[i].tick).toBe(replayFrames[i - 1].tick + 1);
      }
      expect(
        replayFrames[replayFrames.length - 1].newEvents.some(
          (e) => e.highlightLevel === 'key' || e.highlightLevel === 'extended',
        ),
      ).toBe(true);

      await closeSocket(ws);
    } finally {
      await app.close();
    }
  });

  it('serves static SPA assets and index.html fallback when webDistDir exists without shadowing /api or /ws', async () => {
    const webDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-web-dist-'));
    try {
      fs.mkdirSync(path.join(webDistDir, 'assets'), { recursive: true });
      fs.writeFileSync(
        path.join(webDistDir, 'index.html'),
        '<!doctype html><html><body>FM-Web SPA</body></html>',
        'utf8',
      );
      fs.writeFileSync(
        path.join(webDistDir, 'assets', 'app.js'),
        'console.log("fm-web");',
        'utf8',
      );

      const app = await buildApp({ port: 0, dataDir: tmpDir, webDistDir });
      try {
        const rootRes = await app.inject({ method: 'GET', url: '/' });
        expect(rootRes.statusCode).toBe(200);
        expect(rootRes.headers['content-type']).toContain('text/html');
        expect(rootRes.body).toContain('FM-Web SPA');

        const assetRes = await app.inject({ method: 'GET', url: '/assets/app.js' });
        expect(assetRes.statusCode).toBe(200);
        expect(assetRes.body).toContain('console.log("fm-web")');

        // SPA fallback for client routes
        const spaRoute = await app.inject({ method: 'GET', url: '/competitions/league-eng-t1' });
        expect(spaRoute.statusCode).toBe(200);
        expect(spaRoute.body).toContain('FM-Web SPA');

        // API auth protection & JSON 404 preserved
        const unauthApi = await app.inject({ method: 'GET', url: '/api/saves' });
        expect(unauthApi.statusCode).toBe(401);

        const setup = await app.inject({
          method: 'POST',
          url: '/api/auth/setup',
          payload: { username: 'boss', password: 'strong-password-123' },
        });
        const cookie = extractCookiePair(setup.headers['set-cookie']);

        const missingApi = await app.inject({
          method: 'GET',
          url: '/api/does-not-exist',
          headers: { cookie },
        });
        expect(missingApi.statusCode).toBe(404);
        expect(missingApi.headers['content-type']).toContain('application/json');

        const missingWs = await app.inject({
          method: 'GET',
          url: '/ws/does-not-exist',
          headers: { cookie },
        });
        expect(missingWs.statusCode).toBe(404);
      } finally {
        await app.close();
      }
    } finally {
      fs.rmSync(webDistDir, { recursive: true, force: true });
    }
  });

  it('evicts live MatchHub sessions and closes active sockets with 1001 on checkpoint restore and save deletion', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const addr = await app.listen({ port: 0, host: '127.0.0.1' });
      const wsBase = addr.replace('http://', 'ws://');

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
        payload: { name: 'Evict Test', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 44 },
      });
      const { saveId } = created.json();
      const dash = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dashboard`,
        headers: { cookie },
      });
      const fixtureId = dash.json().nextFixture.id as string;

      const cpRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/checkpoints`,
        headers: { cookie },
        payload: { label: 'Before Kickoff' },
      });
      const cpId = cpRes.json().checkpoint.id as string;

      const ws1 = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`, { headers: { cookie } });
      await waitForNextMessage(ws1);
      ws1.send(JSON.stringify({ type: 'speed', speed: 8 }));
      ws1.send(JSON.stringify({ type: 'play' }));
      await new Promise((r) => setTimeout(r, 150));

      const closeCodeOnRestore = new Promise<number>((resolve) => {
        ws1.once('close', (code) => resolve(code));
      });
      const restoreRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/checkpoints/${cpId}/restore`,
        headers: { cookie },
      });
      expect(restoreRes.statusCode).toBe(200);
      expect(await closeCodeOnRestore).toBe(1001);

      // Reconnecting after restore yields a fresh tick-0 session
      const ws2 = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`, { headers: { cookie } });
      const freshSnap = await waitForNextMessage<{ type: string; snapshot: { tick: number } }>(ws2);
      expect(freshSnap.type).toBe('snapshot');
      expect(freshSnap.snapshot.tick).toBe(0);

      // Deleting save closes active socket with 1001
      const closeCodeOnDelete = new Promise<number>((resolve) => {
        ws2.once('close', (code) => resolve(code));
      });
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/saves/${saveId}`,
        headers: { cookie },
      });
      expect(delRes.statusCode).toBe(200);
      expect(await closeCodeOnDelete).toBe(1001);
    } finally {
      await app.close();
    }
  });

  it('hosts live WS matches for user European/Cup ties (including outer-world ephemeral squads), commits CupTie & matchReports, and serves analytics', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const addr = await app.listen({ port: 0, host: '127.0.0.1' });
      const wsBase = addr.replace('http://', 'ws://');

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
        payload: { name: 'Cup WS Test', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 77 },
      });
      const { saveId, save } = created.json();
      const userClubId = save.userClubId as string;

      // Pick a user Champions Cup tie against an outer-world club and strip outer-world players to test ephemeral squad fallback
      const world = loadWorldSnapshot(tmpDir, saveId);
      const outerIds = new Set(world.clubs.filter((c) => c.isOuterWorld).map((c) => c.id));
      const userEuroTie = (world.cupTies ?? []).find(
        (t) =>
          t.kind === 'CHAMPIONS_CUP' &&
          t.status === 'SCHEDULED' &&
          ((t.homeClubId === userClubId && outerIds.has(t.awayClubId)) ||
            (t.awayClubId === userClubId && outerIds.has(t.homeClubId))),
      ) ?? (world.cupTies ?? []).find(
        (t) =>
          t.kind === 'CHAMPIONS_CUP' &&
          t.status === 'SCHEDULED' &&
          (t.homeClubId === userClubId || t.awayClubId === userClubId),
      )!;
      expect(userEuroTie).toBeDefined();

      world.players = world.players.filter((p) => !outerIds.has(p.clubId));
      world.currentDate = userEuroTie.date;
      persistWorldChanges(tmpDir, saveId, world);

      const ws = new WebSocket(`${wsBase}/ws/match/${saveId}/${userEuroTie.id}`, {
        headers: { cookie },
      });
      const snapMsg = await waitForNextMessage<{
        type: string;
        clubMeta: {
          fixtureId: string;
          competitionName?: string;
          roundName?: string;
          competitionKind?: string;
          homePlayers: unknown[];
          awayPlayers: unknown[];
        };
      }>(ws);
      expect(snapMsg.type).toBe('snapshot');
      expect(snapMsg.clubMeta.fixtureId).toBe(userEuroTie.id);
      expect(snapMsg.clubMeta.competitionKind).toBe('CHAMPIONS_CUP');
      expect(snapMsg.clubMeta.competitionName).toBe('European Champions Cup');
      expect(snapMsg.clubMeta.roundName).toBe(userEuroTie.roundName);
      expect(snapMsg.clubMeta.homePlayers.length).toBeGreaterThanOrEqual(11);
      expect(snapMsg.clubMeta.awayPlayers.length).toBeGreaterThanOrEqual(11);

      const ftPromise = waitForMatchingMessage<{
        type: string;
        report: {
          fixtureId: string;
          homeGoals: number;
          awayGoals: number;
          cupOutcome?: { competitionId: string; kind: string; roundName: string };
        };
      }>(ws, (m) => m.type === 'fullTime');
      ws.send(JSON.stringify({ type: 'instantResult' }));
      const ftMsg = await ftPromise;

      expect(ftMsg.report.fixtureId).toBe(userEuroTie.id);
      expect(ftMsg.report.cupOutcome).toBeDefined();
      expect(ftMsg.report.cupOutcome?.kind).toBe('CHAMPIONS_CUP');
      await closeSocket(ws);

      // Verify SQLite persistence: CupTie status === 'PLAYED' and matchReports[tieId] exists
      const afterWorld = loadWorldSnapshot(tmpDir, saveId);
      const savedTie = afterWorld.cupTies!.find((t) => t.id === userEuroTie.id)!;
      expect(savedTie.status).toBe('PLAYED');
      expect(savedTie.homeGoals).toBe(ftMsg.report.homeGoals);
      expect(savedTie.awayGoals).toBe(ftMsg.report.awayGoals);
      expect(afterWorld.matchReports?.[userEuroTie.id]).toBeDefined();
      expect(afterWorld.matchReports?.[userEuroTie.id]?.cupOutcome?.kind).toBe('CHAMPIONS_CUP');

      // Verify GET /matches/:tieId/analytics returns 200 with valid analytics & cup metadata
      const analyticsRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/matches/${userEuroTie.id}/analytics`,
        headers: { cookie },
      });
      expect(analyticsRes.statusCode).toBe(200);
      const analyticsBody = analyticsRes.json();
      expect(analyticsBody.fixtureId).toBe(userEuroTie.id);
      expect(analyticsBody.analytics.heatGrid).toHaveLength(24);
      expect(analyticsBody.competitionName).toBe('European Champions Cup');
      expect(analyticsBody.roundName).toBe(userEuroTie.roundName);
      expect(analyticsBody.date).toBe(userEuroTie.date);
      expect(analyticsBody.cupOutcome?.kind).toBe('CHAMPIONS_CUP');

      // Reconnecting to the played tie returns fullTime immediately (alreadyPlayed path)
      const wsAfter = new WebSocket(`${wsBase}/ws/match/${saveId}/${userEuroTie.id}`, {
        headers: { cookie },
      });
      const replayFt = await waitForNextMessage<{
        type: string;
        report: { fixtureId: string; cupOutcome?: { kind: string } };
      }>(wsAfter);
      expect(replayFt.type).toBe('fullTime');
      expect(replayFt.report.fixtureId).toBe(userEuroTie.id);
      expect(replayFt.report.cupOutcome?.kind).toBe('CHAMPIONS_CUP');
      await closeSocket(wsAfter);
    } finally {
      await app.close();
    }
  });
});
