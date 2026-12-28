import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import type WebSocket from 'ws';
import { z } from 'zod';
import {
  applyLiveCupOrEuroMatchReport,
  applyMatchReportToWorld,
  buildEphemeralSquad,
  createDefaultTactic,
  createRng,
  LiveMatchSession,
  resolveEligibleMatchTactic,
  type Club,
  type HighlightMode,
  type LiveMatchSnapshot,
  type MatchEvent,
  type MatchPhase,
  type MatchReport,
  type MatchSide,
  type MatchTickFrame,
  type Player,
  type PositionCode,
  type Tactic,
  type TeamMatchStats,
} from '@fm-web/engine';
import { verifySessionRequest } from '../auth/routes.js';
import type { ServerConfig } from '../config.js';
import { createCheckpoint } from '../db/checkpoints.js';
import type { MetaDb } from '../db/meta-db.js';
import { metaSchema } from '../db/meta-schema.js';
import { assertSafeId, InvalidIdError } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';
import { updateTacticSchema } from '../routes/tactic-schema.js';

const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const FIXTURE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export interface MatchPlayerMeta {
  id: string;
  name: string;
  shortName: string;
  shirtNumber: number;
  primaryPosition: PositionCode;
  condition: number;
  sharpness: number;
  morale: number;
  form: number;
  injuryDaysRemaining: number;
  suspendedMatches: number;
}

export interface MatchClubSummary {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  stadiumName: string;
}

export interface MatchClubMeta {
  fixtureId: string;
  saveId: string;
  userClubId: string;
  userSide: MatchSide;
  date: string;
  leagueId: string;
  isDerby: boolean;
  competitionName?: string;
  roundName?: string;
  competitionKind?: 'LEAGUE' | 'DOMESTIC_CUP' | 'CHAMPIONS_CUP' | 'EUROPA_CUP';
  homeClub: MatchClubSummary;
  awayClub: MatchClubSummary;
  homePlayers: MatchPlayerMeta[];
  awayPlayers: MatchPlayerMeta[];
}

export type MatchServerMessage =
  | {
      type: 'snapshot';
      snapshot: LiveMatchSnapshot;
      clubMeta: MatchClubMeta;
      isPlaying: boolean;
      speed: 1 | 2 | 4 | 8;
      highlightMode: HighlightMode;
    }
  | {
      type: 'state';
      isPlaying: boolean;
      speed: 1 | 2 | 4 | 8;
      highlightMode: HighlightMode;
      phase: MatchPhase;
      highlightActive: boolean;
    }
  | {
      type: 'frame';
      frame: MatchTickFrame;
      replay?: boolean;
      highlight?: boolean;
    }
  | {
      type: 'pulse';
      tick: number;
      minute: number;
      addedTime: number;
      phase: MatchPhase;
      homeGoals: number;
      awayGoals: number;
      stats: { home: TeamMatchStats; away: TeamMatchStats };
      homeMomentum: number;
      newEvents: MatchEvent[];
      playerRatings: Record<string, number>;
      frame?: MatchTickFrame;
    }
  | {
      type: 'commandResult';
      commandType: string;
      ok: boolean;
      error?: string;
    }
  | {
      type: 'fullTime';
      report: MatchReport;
      clubMeta: MatchClubMeta;
    }
  | {
      type: 'error';
      error: string;
      code?: string;
    };

const clientCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('play') }),
  z.object({ type: z.literal('pause') }),
  z.object({
    type: z.literal('speed'),
    speed: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]),
  }),
  z.object({
    type: z.literal('setHighlightMode'),
    mode: z.enum(['full', 'extended', 'key', 'commentary', 'instant']),
  }),
  z.object({ type: z.literal('instantResult') }),
  z.object({
    type: z.literal('updateTactic'),
    side: z.enum(['home', 'away']).optional(),
    tactic: updateTacticSchema,
  }),
  z.object({
    type: z.literal('substitute'),
    side: z.enum(['home', 'away']).optional(),
    outPlayerId: z.string().min(1).max(128),
    inPlayerId: z.string().min(1).max(128),
  }),
  z.object({
    type: z.literal('shout'),
    side: z.enum(['home', 'away']).optional(),
    shout: z.enum(['ENCOURAGE', 'DEMAND_MORE', 'FOCUS', 'CALM_DOWN', 'PRAISE', 'FIRE_UP']),
  }),
  z.object({
    type: z.literal('teamTalk'),
    side: z.enum(['home', 'away']).optional(),
    phase: z.enum(['PRE_MATCH', 'HALF_TIME', 'FULL_TIME']),
    tone: z.enum(['ENCOURAGE', 'CALM', 'DEMAND_MORE', 'PRAISE', 'THRASH']),
  }),
]);

interface MatchHubEntry {
  key: string;
  saveId: string;
  fixtureId: string;
  isCupTie: boolean;
  userClubId: string;
  userSide: MatchSide;
  attendanceRatio: number;
  clubMeta: MatchClubMeta;
  session: LiveMatchSession;
  clients: Set<WebSocket>;
  isPlaying: boolean;
  speed: 1 | 2 | 4 | 8;
  highlightMode: HighlightMode;
  replayQueue: MatchTickFrame[];
  liveHighlightTicksRemaining: number;
  liveHighlightCapRemaining: number;
  lastStreamedFrameTick: number;
  lastPulsedTick: number;
  loopTimer: ReturnType<typeof setTimeout> | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  committed: boolean;
  committedReport: MatchReport | null;
  commitPromise: Promise<MatchReport | null> | null;
  disposed: boolean;
}

type PreparedConnection =
  | { kind: 'active'; entry: MatchHubEntry }
  | { kind: 'alreadyPlayed'; report: MatchReport; clubMeta: MatchClubMeta }
  | { kind: 'error'; statusCode: number; error: string };

declare module 'fastify' {
  interface FastifyRequest {
    matchWsTarget?: PreparedConnection;
  }
}

function hashSeedAndKey(seed: number, key: string): number {
  let h = (2166136261 ^ (seed >>> 0)) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h === 0 ? 1 : h;
}

function clampNumber(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function toClubSummary(club: Club): MatchClubSummary {
  return {
    id: club.id,
    name: club.name,
    shortName: club.shortName,
    primaryColor: club.primaryColor,
    secondaryColor: club.secondaryColor,
    stadiumName: club.stadiumName,
  };
}

function toPlayerMeta(player: Player): MatchPlayerMeta {
  return {
    id: player.id,
    name: player.name,
    shortName: player.shortName,
    shirtNumber: player.shirtNumber,
    primaryPosition: player.primaryPosition,
    condition: player.condition,
    sharpness: player.sharpness,
    morale: player.morale,
    form: player.form,
    injuryDaysRemaining: player.injuryDaysRemaining,
    suspendedMatches: player.suspendedMatches,
  };
}

function resolveSafeMatchTactic(
  club: Club,
  squad: Player[],
  tactics: Record<string, Tactic>,
): Tactic {
  const candidate = resolveEligibleMatchTactic(club, squad, tactics);
  const squadIds = new Set(squad.map((p) => p.id));

  const gkCount = candidate.slots.filter((s) => s.position === 'GK').length;
  const starterIds = new Set<string>();
  let validStarters = candidate.slots.length === 11 && gkCount === 1;
  if (validStarters) {
    for (const slot of candidate.slots) {
      if (!squadIds.has(slot.playerId) || starterIds.has(slot.playerId)) {
        validStarters = false;
        break;
      }
      starterIds.add(slot.playerId);
    }
  }

  let validBench = true;
  const benchIds = new Set<string>();
  for (const benchId of candidate.benchIds) {
    if (!squadIds.has(benchId) || starterIds.has(benchId) || benchIds.has(benchId)) {
      validBench = false;
      break;
    }
    benchIds.add(benchId);
  }

  if (validStarters && validBench) {
    return candidate;
  }
  return createDefaultTactic(club.id, squad);
}

function doesFrameTriggerHighlight(frame: MatchTickFrame, mode: HighlightMode): boolean {
  if (mode === 'key') {
    return frame.newEvents.some((e) => e.highlightLevel === 'key');
  }
  if (mode === 'extended') {
    return frame.newEvents.some((e) => e.highlightLevel === 'key' || e.highlightLevel === 'extended');
  }
  return false;
}

function getTurboChunkConfig(speed: 1 | 2 | 4 | 8, mode: HighlightMode): { ticks: number; delayMs: number } {
  if (mode === 'commentary') {
    switch (speed) {
      case 1:
        return { ticks: 20, delayMs: 50 };
      case 2:
        return { ticks: 35, delayMs: 40 };
      case 4:
        return { ticks: 60, delayMs: 30 };
      case 8:
        return { ticks: 100, delayMs: 25 };
    }
  }
  switch (speed) {
    case 1:
      return { ticks: 20, delayMs: 50 };
    case 2:
      return { ticks: 30, delayMs: 35 };
    case 4:
      return { ticks: 40, delayMs: 25 };
    case 8:
      return { ticks: 45, delayMs: 15 };
  }
}

function getFrameDelayMs(speed: 1 | 2 | 4 | 8): number {
  return Math.max(12, Math.floor(100 / speed));
}

function getHighlightFrameDelayMs(speed: 1 | 2 | 4 | 8): number {
  return Math.max(45, Math.floor(100 / Math.min(speed, 2)));
}

function sendJson(socket: WebSocket, payload: MatchServerMessage): void {
  if (socket.readyState === 1) {
    socket.send(JSON.stringify(payload));
  }
}

/**
 * Coordinates active in-memory `LiveMatchSession` instances across devices,
 * event-driven highlight streaming, reconnect hydration, and idempotent SQLite commits.
 */
export class MatchHub {
  private readonly entries = new Map<string, MatchHubEntry>();
  private readonly pendingCreations = new Map<string, Promise<PreparedConnection>>();
  private readonly idleTimeoutMs: number;
  private hubDisposed = false;

  constructor(
    private readonly metaDb: MetaDb,
    private readonly config: ServerConfig,
    options: { idleTimeoutMs?: number } = {},
  ) {
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  }

  public hasSession(saveId: string, fixtureId: string): boolean {
    return this.entries.has(`${saveId}:${fixtureId}`);
  }

  public evictSave(saveId: string): void {
    for (const entry of Array.from(this.entries.values())) {
      if (entry.saveId !== saveId) continue;
      entry.disposed = true;
      entry.isPlaying = false;
      this.clearLoopTimer(entry);
      this.clearIdleTimer(entry);
      for (const client of entry.clients) {
        try {
          client.close(1001, 'Save modified or deleted');
        } catch {
          // Best-effort socket shutdown
        }
      }
      entry.clients.clear();
      this.entries.delete(entry.key);
    }
  }

  public async prepareConnection(saveId: string, fixtureId: string): Promise<PreparedConnection> {
    if (this.hubDisposed) {
      return { kind: 'error', statusCode: 503, error: 'Server shutting down' };
    }
    const key = `${saveId}:${fixtureId}`;
    const existing = this.entries.get(key);
    if (existing && !existing.disposed) {
      this.clearIdleTimer(existing);
      if (existing.committed) {
        const report = existing.committedReport ?? existing.session.getReport();
        if (report) {
          return { kind: 'alreadyPlayed', report, clubMeta: existing.clubMeta };
        }
      }
      return { kind: 'active', entry: existing };
    }

    const pending = this.pendingCreations.get(key);
    if (pending) {
      return pending;
    }

    const creation = this.createEntryLocked(key, saveId, fixtureId).finally(() => {
      this.pendingCreations.delete(key);
    });
    this.pendingCreations.set(key, creation);
    return creation;
  }

  private async createEntryLocked(
    key: string,
    saveId: string,
    fixtureId: string,
  ): Promise<PreparedConnection> {
    if (this.hubDisposed) {
      return { kind: 'error', statusCode: 503, error: 'Server shutting down' };
    }
    return withSaveLock(this.config.dataDir, saveId, async (): Promise<PreparedConnection> => {
      if (this.hubDisposed) {
        return { kind: 'error', statusCode: 503, error: 'Server shutting down' };
      }
      const existing = this.entries.get(key);
      if (existing && !existing.disposed) {
        this.clearIdleTimer(existing);
        return { kind: 'active', entry: existing };
      }

      if (!saveDbExists(this.config.dataDir, saveId)) {
        return { kind: 'error', statusCode: 404, error: 'Save not found' };
      }

      const meta = getSaveMetaState(this.config.dataDir, saveId);
      const world = loadWorldSnapshot(this.config.dataDir, saveId);

      const fixture = world.fixtures.find((f) => f.id === fixtureId);
      const cupTie = fixture ? undefined : (world.cupTies ?? []).find((t) => t.id === fixtureId);
      if (!fixture && !cupTie) {
        return { kind: 'error', statusCode: 404, error: `Fixture not found: ${fixtureId}` };
      }

      const isCupTie = Boolean(cupTie);
      const homeClubId = fixture ? fixture.homeClubId : cupTie!.homeClubId;
      const awayClubId = fixture ? fixture.awayClubId : cupTie!.awayClubId;
      const matchDate = fixture ? fixture.date : cupTie!.date;
      const matchLeagueId = fixture ? fixture.leagueId : cupTie!.competitionId;
      const matchStatus = fixture ? fixture.status : cupTie!.status;

      if (homeClubId !== meta.userClubId && awayClubId !== meta.userClubId) {
        return {
          kind: 'error',
          statusCode: 403,
          error: 'Fixture does not involve the active user club',
        };
      }

      const homeClub = world.clubs.find((c) => c.id === homeClubId);
      const awayClub = world.clubs.find((c) => c.id === awayClubId);
      if (!homeClub || !awayClub) {
        return { kind: 'error', statusCode: 404, error: 'Match clubs not found in save' };
      }

      const rawHomeSquad = world.players.filter((p) => p.clubId === homeClub.id);
      const rawAwaySquad = world.players.filter((p) => p.clubId === awayClub.id);
      const homeIsEphemeral = isCupTie && rawHomeSquad.length < 11;
      const awayIsEphemeral = isCupTie && rawAwaySquad.length < 11;
      const homeSquad = homeIsEphemeral
        ? buildEphemeralSquad(homeClub, world.seasonYear)
        : rawHomeSquad;
      const awaySquad = awayIsEphemeral
        ? buildEphemeralSquad(awayClub, world.seasonYear)
        : rawAwaySquad;

      const userSide: MatchSide = homeClubId === meta.userClubId ? 'home' : 'away';
      const isDerby =
        (fixture?.isDerby ?? false) ||
        Boolean(
          homeClub.rivalClubIds?.includes(awayClub.id) ||
            awayClub.rivalClubIds?.includes(homeClub.id),
        );

      let competitionName: string;
      let roundName: string;
      let competitionKind: MatchClubMeta['competitionKind'];
      if (cupTie) {
        const comp = (world.cupCompetitions ?? []).find((c) => c.id === cupTie.competitionId);
        competitionName =
          comp?.name ?? (cupTie.kind === 'DOMESTIC_CUP' ? 'Domestic Cup' : 'European Competition');
        roundName = cupTie.roundName;
        competitionKind = cupTie.kind;
      } else {
        const league = world.leagues.find((l) => l.id === fixture!.leagueId);
        competitionName = league?.name ?? fixture!.leagueId;
        roundName = `Matchday ${fixture!.round}`;
        competitionKind = 'LEAGUE';
      }

      const clubMeta: MatchClubMeta = {
        fixtureId,
        saveId,
        userClubId: meta.userClubId,
        userSide,
        date: matchDate,
        leagueId: matchLeagueId,
        isDerby,
        competitionName,
        roundName,
        competitionKind,
        homeClub: toClubSummary(homeClub),
        awayClub: toClubSummary(awayClub),
        homePlayers: homeSquad.map(toPlayerMeta),
        awayPlayers: awaySquad.map(toPlayerMeta),
      };

      if (matchStatus === 'PLAYED') {
        const report = world.matchReports?.[fixtureId];
        if (report) {
          return { kind: 'alreadyPlayed', report, clubMeta };
        }
        return {
          kind: 'error',
          statusCode: 409,
          error: `Fixture ${fixtureId} has already been played`,
        };
      }

      const homeTactic = homeIsEphemeral
        ? createDefaultTactic(homeClub.id, homeSquad)
        : resolveSafeMatchTactic(homeClub, homeSquad, world.tactics);
      const awayTactic = awayIsEphemeral
        ? createDefaultTactic(awayClub.id, awaySquad)
        : resolveSafeMatchTactic(awayClub, awaySquad, world.tactics);
      const attendanceRatio = clampNumber(
        0.68 + (homeClub.reputation - 4000) / 14000,
        0.52,
        0.99,
      );
      const isBigMatch =
        isDerby ||
        (cupTie !== undefined &&
          (cupTie.kind !== 'DOMESTIC_CUP' || cupTie.roundNumber >= 4)) ||
        (homeClub.reputation >= 8200 && awayClub.reputation >= 8200);

      const session = new LiveMatchSession({
        fixtureId,
        seed: hashSeedAndKey(world.seed, fixtureId),
        homeClub,
        awayClub,
        homeSquad,
        awaySquad,
        homeTactic,
        awayTactic,
        isDerby,
        isBigMatch,
        attendanceRatio,
      });

      const entry: MatchHubEntry = {
        key,
        saveId,
        fixtureId,
        isCupTie,
        userClubId: meta.userClubId,
        userSide,
        attendanceRatio,
        clubMeta,
        session,
        clients: new Set(),
        isPlaying: false,
        speed: 1,
        highlightMode: 'key',
        replayQueue: [],
        liveHighlightTicksRemaining: 0,
        liveHighlightCapRemaining: 0,
        lastStreamedFrameTick: 0,
        lastPulsedTick: 0,
        loopTimer: null,
        idleTimer: null,
        committed: false,
        committedReport: null,
        commitPromise: null,
        disposed: false,
      };

      if (this.hubDisposed) {
        return { kind: 'error', statusCode: 503, error: 'Server shutting down' };
      }
      this.entries.set(key, entry);
      return { kind: 'active', entry };
    });
  }

  public attachSocket(entry: MatchHubEntry, socket: WebSocket): void {
    this.clearIdleTimer(entry);
    entry.clients.add(socket);

    socket.on('message', (raw) => {
      void this.handleClientMessage(entry, socket, raw).catch((err) => {
        const message = err instanceof Error ? err.message : 'Unexpected WebSocket message error';
        sendJson(socket, { type: 'error', error: message, code: 'INTERNAL_ERROR' });
      });
    });

    socket.on('close', () => {
      this.detachSocket(entry, socket);
    });

    socket.on('error', () => {
      this.detachSocket(entry, socket);
    });

    if (entry.committed) {
      const report = entry.committedReport ?? entry.session.getReport();
      if (report) {
        sendJson(socket, { type: 'fullTime', report, clubMeta: entry.clubMeta });
      }
      return;
    }

    sendJson(socket, this.buildSnapshotMessage(entry));
  }

  private detachSocket(entry: MatchHubEntry, socket: WebSocket): void {
    entry.clients.delete(socket);
    if (entry.clients.size === 0 && !entry.committed && !entry.disposed) {
      entry.isPlaying = false;
      this.clearLoopTimer(entry);
      this.startIdleTimer(entry);
    }
  }

  private buildSnapshotMessage(entry: MatchHubEntry): MatchServerMessage {
    return {
      type: 'snapshot',
      snapshot: entry.session.getSnapshot(),
      clubMeta: entry.clubMeta,
      isPlaying: entry.isPlaying,
      speed: entry.speed,
      highlightMode: entry.highlightMode,
    };
  }

  private broadcast(entry: MatchHubEntry, message: MatchServerMessage): void {
    if (entry.clients.size === 0) return;
    const payload = JSON.stringify(message);
    for (const client of entry.clients) {
      if (client.readyState === 1) {
        client.send(payload);
      }
    }
  }

  private broadcastState(entry: MatchHubEntry, highlightActive = false): void {
    this.broadcast(entry, {
      type: 'state',
      isPlaying: entry.isPlaying,
      speed: entry.speed,
      highlightMode: entry.highlightMode,
      phase: entry.session.getSnapshot().phase,
      highlightActive,
    });
  }

  private clearLoopTimer(entry: MatchHubEntry): void {
    if (entry.loopTimer !== null) {
      clearTimeout(entry.loopTimer);
      entry.loopTimer = null;
    }
  }

  private clearIdleTimer(entry: MatchHubEntry): void {
    if (entry.idleTimer !== null) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
  }

  private startIdleTimer(entry: MatchHubEntry): void {
    this.clearIdleTimer(entry);
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null;
      if (entry.clients.size === 0) {
        this.evictEntry(entry);
      }
    }, this.idleTimeoutMs);
    entry.idleTimer.unref?.();
  }

  private evictEntry(entry: MatchHubEntry): void {
    entry.disposed = true;
    entry.isPlaying = false;
    this.clearLoopTimer(entry);
    this.clearIdleTimer(entry);
    if (this.entries.get(entry.key) === entry) {
      this.entries.delete(entry.key);
    }
  }

  private async handleClientMessage(
    entry: MatchHubEntry,
    socket: WebSocket,
    raw: WebSocket.RawData,
  ): Promise<void> {
    if (entry.disposed) return;

    let decoded: unknown;
    try {
      decoded = JSON.parse(raw.toString());
    } catch {
      sendJson(socket, { type: 'error', error: 'Invalid JSON payload', code: 'BAD_JSON' });
      return;
    }

    const parsed = clientCommandSchema.safeParse(decoded);
    if (!parsed.success) {
      sendJson(socket, {
        type: 'error',
        error: parsed.error.issues[0]?.message ?? 'Invalid match command',
        code: 'INVALID_COMMAND',
      });
      return;
    }

    const cmd = parsed.data;

    if (entry.committed) {
      const report = entry.committedReport ?? entry.session.getReport();
      if (report) {
        sendJson(socket, { type: 'fullTime', report, clubMeta: entry.clubMeta });
      }
      return;
    }

    switch (cmd.type) {
      case 'play': {
        if (entry.session.getSnapshot().phase === 'FULL_TIME') {
          await this.commitFullTime(entry);
          return;
        }
        entry.isPlaying = true;
        this.broadcastState(
          entry,
          entry.replayQueue.length > 0 || entry.liveHighlightTicksRemaining > 0,
        );
        this.scheduleNextStep(entry, 0);
        return;
      }

      case 'pause': {
        entry.isPlaying = false;
        this.clearLoopTimer(entry);
        this.broadcastState(
          entry,
          entry.replayQueue.length > 0 || entry.liveHighlightTicksRemaining > 0,
        );
        return;
      }

      case 'speed': {
        entry.speed = cmd.speed;
        this.broadcastState(
          entry,
          entry.replayQueue.length > 0 || entry.liveHighlightTicksRemaining > 0,
        );
        if (entry.isPlaying) {
          this.scheduleNextStep(entry, 0);
        }
        return;
      }

      case 'setHighlightMode': {
        if (cmd.mode === 'instant') {
          await this.handleInstantResult(entry);
          return;
        }
        const hadPendingReplay =
          entry.replayQueue.length > 0 || entry.liveHighlightTicksRemaining > 0;
        entry.highlightMode = cmd.mode;
        if (cmd.mode === 'full' || cmd.mode === 'commentary') {
          entry.replayQueue = [];
          entry.liveHighlightTicksRemaining = 0;
          entry.liveHighlightCapRemaining = 0;
          if (hadPendingReplay) {
            const snap = entry.session.getSnapshot();
            entry.lastStreamedFrameTick = snap.tick;
            entry.lastPulsedTick = snap.tick;
            this.broadcast(entry, this.buildSnapshotMessage(entry));
          }
        }
        this.broadcastState(
          entry,
          entry.replayQueue.length > 0 || entry.liveHighlightTicksRemaining > 0,
        );
        if (entry.isPlaying) {
          this.scheduleNextStep(entry, 0);
        }
        return;
      }

      case 'instantResult': {
        await this.handleInstantResult(entry);
        return;
      }

      case 'updateTactic': {
        const targetSide = this.resolveAuthorizedSide(entry, socket, 'updateTactic', cmd.side);
        if (!targetSide) return;
        const snap = entry.session.getSnapshot();
        const currentTactic = targetSide === 'home' ? snap.homeTactic : snap.awayTactic;
        const fullTactic: Tactic = {
          id: cmd.tactic.id || currentTactic.id,
          clubId: cmd.tactic.clubId || currentTactic.clubId,
          name: cmd.tactic.name,
          formation: cmd.tactic.formation,
          mentality: cmd.tactic.mentality,
          instructions: cmd.tactic.instructions,
          slots: cmd.tactic.slots,
          benchIds: cmd.tactic.benchIds,
          familiarity: currentTactic.familiarity,
        };
        const res = entry.session.applyCommand({
          type: 'updateTactic',
          side: targetSide,
          tactic: fullTactic,
        });
        sendJson(socket, { type: 'commandResult', commandType: 'updateTactic', ...res });
        if (res.ok) {
          this.broadcast(entry, this.buildSnapshotMessage(entry));
        }
        return;
      }

      case 'substitute': {
        const targetSide = this.resolveAuthorizedSide(entry, socket, 'substitute', cmd.side);
        if (!targetSide) return;
        const res = entry.session.applyCommand({
          type: 'substitute',
          side: targetSide,
          outPlayerId: cmd.outPlayerId,
          inPlayerId: cmd.inPlayerId,
        });
        sendJson(socket, { type: 'commandResult', commandType: 'substitute', ...res });
        if (res.ok) {
          this.broadcast(entry, this.buildSnapshotMessage(entry));
        }
        return;
      }

      case 'shout': {
        const targetSide = this.resolveAuthorizedSide(entry, socket, 'shout', cmd.side);
        if (!targetSide) return;
        const res = entry.session.applyCommand({
          type: 'shout',
          side: targetSide,
          shout: cmd.shout,
        });
        sendJson(socket, { type: 'commandResult', commandType: 'shout', ...res });
        if (res.ok) {
          this.broadcast(entry, this.buildSnapshotMessage(entry));
        }
        return;
      }

      case 'teamTalk': {
        const targetSide = this.resolveAuthorizedSide(entry, socket, 'teamTalk', cmd.side);
        if (!targetSide) return;
        const res = entry.session.applyCommand({
          type: 'teamTalk',
          side: targetSide,
          phase: cmd.phase,
          tone: cmd.tone,
        });
        sendJson(socket, { type: 'commandResult', commandType: 'teamTalk', ...res });
        return;
      }
    }
  }

  private resolveAuthorizedSide(
    entry: MatchHubEntry,
    socket: WebSocket,
    commandType: string,
    side?: MatchSide,
  ): MatchSide | null {
    const targetSide = side ?? entry.userSide;
    if (targetSide !== entry.userSide) {
      sendJson(socket, {
        type: 'commandResult',
        commandType,
        ok: false,
        error: `Cannot issue ${commandType} for opponent club`,
      });
      return null;
    }
    return targetSide;
  }

  private async handleInstantResult(entry: MatchHubEntry): Promise<void> {
    entry.isPlaying = false;
    entry.replayQueue = [];
    entry.liveHighlightTicksRemaining = 0;
    entry.liveHighlightCapRemaining = 0;
    this.clearLoopTimer(entry);
    entry.session.runToFullTime();
    await this.commitFullTime(entry);
  }

  private scheduleNextStep(entry: MatchHubEntry, delayMs: number): void {
    this.clearLoopTimer(entry);
    if (!entry.isPlaying || entry.disposed || entry.committed || entry.commitPromise) {
      return;
    }
    if (entry.clients.size === 0) {
      entry.isPlaying = false;
      return;
    }
    entry.loopTimer = setTimeout(() => {
      entry.loopTimer = null;
      void this.runPlaybackStep(entry).catch((err) => {
        entry.isPlaying = false;
        const message = err instanceof Error ? err.message : 'Playback error';
        this.broadcast(entry, { type: 'error', error: message, code: 'PLAYBACK_ERROR' });
      });
    }, delayMs);
    entry.loopTimer.unref?.();
  }

  private async runPlaybackStep(entry: MatchHubEntry): Promise<void> {
    if (!entry.isPlaying || entry.disposed || entry.committed || entry.commitPromise) {
      return;
    }
    if (entry.clients.size === 0) {
      entry.isPlaying = false;
      return;
    }

    if (entry.session.getSnapshot().phase === 'FULL_TIME') {
      entry.isPlaying = false;
      await this.commitFullTime(entry);
      return;
    }

    if (entry.highlightMode === 'full') {
      const frame = entry.session.stepTick();
      entry.lastStreamedFrameTick = frame.tick;
      entry.lastPulsedTick = frame.tick;
      this.broadcast(entry, {
        type: 'frame',
        frame,
        highlight: frame.highlightTag !== 'none',
      });

      if (frame.phase === 'HALF_TIME') {
        entry.isPlaying = false;
        this.broadcastState(entry, false);
        return;
      }
      if (frame.phase === 'FULL_TIME') {
        entry.isPlaying = false;
        await this.commitFullTime(entry);
        return;
      }

      this.scheduleNextStep(entry, getFrameDelayMs(entry.speed));
      return;
    }

    if (entry.highlightMode === 'commentary') {
      const { ticks, delayMs } = getTurboChunkConfig(entry.speed, 'commentary');
      await this.advanceTurboChunk(entry, ticks, false);
      if (entry.isPlaying && !entry.committed && !entry.commitPromise) {
        this.scheduleNextStep(entry, delayMs);
      }
      return;
    }

    // Highlight modes: 'key' | 'extended'
    if (entry.replayQueue.length > 0) {
      const replayFrame = entry.replayQueue.shift()!;
      entry.lastStreamedFrameTick = replayFrame.tick;
      entry.lastPulsedTick = Math.max(entry.lastPulsedTick, replayFrame.tick);
      this.broadcast(entry, {
        type: 'frame',
        frame: replayFrame,
        replay: true,
        highlight: true,
      });

      if (entry.replayQueue.length === 0 && entry.liveHighlightTicksRemaining === 0) {
        const phaseNow = entry.session.getSnapshot().phase;
        if (phaseNow === 'HALF_TIME') {
          entry.isPlaying = false;
          this.broadcastState(entry, false);
          return;
        }
        if (phaseNow === 'FULL_TIME') {
          entry.isPlaying = false;
          await this.commitFullTime(entry);
          return;
        }
        this.broadcastState(entry, false);
      }

      this.scheduleNextStep(entry, getHighlightFrameDelayMs(entry.speed));
      return;
    }

    if (entry.liveHighlightTicksRemaining > 0) {
      const frame = entry.session.stepTick();
      entry.liveHighlightTicksRemaining--;
      entry.liveHighlightCapRemaining--;
      entry.lastStreamedFrameTick = frame.tick;
      entry.lastPulsedTick = frame.tick;
      this.broadcast(entry, {
        type: 'frame',
        frame,
        highlight: true,
      });

      if (frame.phase === 'HALF_TIME') {
        entry.liveHighlightTicksRemaining = 0;
        entry.liveHighlightCapRemaining = 0;
        entry.isPlaying = false;
        this.broadcastState(entry, false);
        return;
      }
      if (frame.phase === 'FULL_TIME') {
        entry.liveHighlightTicksRemaining = 0;
        entry.liveHighlightCapRemaining = 0;
        entry.isPlaying = false;
        await this.commitFullTime(entry);
        return;
      }

      if (
        entry.liveHighlightCapRemaining > 0 &&
        (doesFrameTriggerHighlight(frame, entry.highlightMode) ||
          (entry.highlightMode === 'extended' && frame.highlightTag !== 'none'))
      ) {
        entry.liveHighlightTicksRemaining = Math.min(
          entry.liveHighlightCapRemaining,
          Math.max(entry.liveHighlightTicksRemaining, 25),
        );
      }

      if (entry.liveHighlightTicksRemaining === 0) {
        this.broadcastState(entry, false);
      }

      this.scheduleNextStep(entry, getHighlightFrameDelayMs(entry.speed));
      return;
    }

    const { ticks, delayMs } = getTurboChunkConfig(entry.speed, entry.highlightMode);
    const triggeredReplay = await this.advanceTurboChunk(entry, ticks, true);
    if (entry.isPlaying && !entry.committed && !entry.commitPromise) {
      this.scheduleNextStep(entry, triggeredReplay ? 0 : delayMs);
    }
  }

  private async advanceTurboChunk(
    entry: MatchHubEntry,
    maxTicks: number,
    detectHighlights: boolean,
  ): Promise<boolean> {
    const collectedEvents: MatchEvent[] = [];
    let latestFrame: MatchTickFrame | null = null;

    for (let i = 0; i < maxTicks; i++) {
      const frame = entry.session.stepTick();
      latestFrame = frame;

      if (detectHighlights && doesFrameTriggerHighlight(frame, entry.highlightMode)) {
        const minReplayTick = entry.lastStreamedFrameTick + 1;
        const buffered = entry.session
          .getHighlightBuffer()
          .filter((f) => f.tick >= minReplayTick);

        if (buffered.length > 0) {
          const firstReplayTick = buffered[0].tick;
          const preBufferEvents = collectedEvents.filter((ev) => ev.tick < firstReplayTick);
          if (preBufferEvents.length > 0) {
            this.broadcast(entry, {
              type: 'pulse',
              tick: firstReplayTick - 1,
              minute: frame.minute,
              addedTime: frame.addedTime,
              phase: frame.phase,
              homeGoals: frame.homeGoals,
              awayGoals: frame.awayGoals,
              stats: frame.stats,
              homeMomentum: frame.homeMomentum,
              newEvents: preBufferEvents,
              playerRatings: entry.session.getSnapshot().playerRatings,
            });
            entry.lastPulsedTick = firstReplayTick - 1;
          }

          entry.replayQueue = buffered;
          entry.liveHighlightTicksRemaining =
            frame.phase === 'HALF_TIME' || frame.phase === 'FULL_TIME' ? 0 : 25;
          entry.liveHighlightCapRemaining = 140;
          this.broadcastState(entry, true);
          return true;
        }
      }

      if (frame.newEvents.length > 0) {
        collectedEvents.push(...frame.newEvents);
      }

      if (frame.phase === 'HALF_TIME' || frame.phase === 'FULL_TIME') {
        break;
      }
    }

    if (latestFrame) {
      this.broadcast(entry, {
        type: 'pulse',
        tick: latestFrame.tick,
        minute: latestFrame.minute,
        addedTime: latestFrame.addedTime,
        phase: latestFrame.phase,
        homeGoals: latestFrame.homeGoals,
        awayGoals: latestFrame.awayGoals,
        stats: latestFrame.stats,
        homeMomentum: latestFrame.homeMomentum,
        newEvents: collectedEvents,
        playerRatings: entry.session.getSnapshot().playerRatings,
        frame: latestFrame,
      });
      entry.lastPulsedTick = latestFrame.tick;

      if (latestFrame.phase === 'HALF_TIME') {
        entry.isPlaying = false;
        this.broadcastState(entry, false);
      } else if (latestFrame.phase === 'FULL_TIME') {
        entry.isPlaying = false;
        await this.commitFullTime(entry);
      }
    }

    return false;
  }

  private commitFullTime(entry: MatchHubEntry): Promise<MatchReport | null> {
    if (entry.commitPromise) {
      return entry.commitPromise;
    }

    const reportFallback = entry.committedReport ?? entry.session.getReport();
    if (entry.committed && reportFallback) {
      return Promise.resolve(reportFallback);
    }

    const promise = (async (): Promise<MatchReport | null> => {
      try {
        entry.isPlaying = false;
        this.clearLoopTimer(entry);
        this.clearIdleTimer(entry);

        const finalReport = await withSaveLock(
          this.config.dataDir,
          entry.saveId,
          async (): Promise<MatchReport | null> => {
            if (entry.disposed || this.hubDisposed) {
              return null;
            }
            if (entry.committed) {
              return entry.committedReport ?? entry.session.getReport() ?? entry.session.runToFullTime();
            }
            if (!saveDbExists(this.config.dataDir, entry.saveId)) {
              throw new Error(`Save database missing during full-time commit: ${entry.saveId}`);
            }

            const world = loadWorldSnapshot(this.config.dataDir, entry.saveId);
            const existingReport = world.matchReports?.[entry.fixtureId];

            if (entry.isCupTie) {
              const existingTie = (world.cupTies ?? []).find((t) => t.id === entry.fixtureId);
              if (existingTie?.status === 'PLAYED' && existingReport) {
                entry.committed = true;
                entry.committedReport = existingReport;
                return existingReport;
              }

              const report = entry.session.runToFullTime();
              const applied = applyLiveCupOrEuroMatchReport(
                world,
                entry.fixtureId,
                report,
                entry.userClubId,
                createRng(hashSeedAndKey(world.seed, `cup-commit:${entry.fixtureId}`)),
              );

              persistWorldChanges(this.config.dataDir, entry.saveId, applied.world);

              const now = Date.now();
              this.metaDb.db
                .update(metaSchema.saves)
                .set({
                  seasonYear: applied.world.seasonYear,
                  currentDate: applied.world.currentDate,
                  updatedAt: now,
                  lastPlayedAt: now,
                })
                .where(eq(metaSchema.saves.id, entry.saveId))
                .run();

              const label = `Post-Match: ${entry.clubMeta.homeClub.shortName} ${applied.report.homeGoals}-${applied.report.awayGoals} ${entry.clubMeta.awayClub.shortName}`;
              await createCheckpoint(this.config.dataDir, entry.saveId, label, 'autosave');

              entry.committed = true;
              entry.committedReport = applied.report;
              return applied.report;
            }

            const existingFixture = world.fixtures.find((f) => f.id === entry.fixtureId);

            if (existingFixture?.status === 'PLAYED' && existingReport) {
              entry.committed = true;
              entry.committedReport = existingReport;
              return existingReport;
            }

            const report = entry.session.runToFullTime();
            const applied = applyMatchReportToWorld(
              world,
              entry.fixtureId,
              report,
              entry.userClubId,
            );

            const homeClub = applied.world.clubs.find((c) => c.id === report.homeClubId);
            if (homeClub) {
              applied.world.fixtures = applied.world.fixtures.map((f) =>
                f.id === entry.fixtureId && (f.attendance === undefined || f.attendance === null)
                  ? {
                      ...f,
                      attendance: Math.round(homeClub.stadiumCapacity * entry.attendanceRatio),
                    }
                  : f,
              );
            }

            persistWorldChanges(this.config.dataDir, entry.saveId, applied.world);

            const now = Date.now();
            this.metaDb.db
              .update(metaSchema.saves)
              .set({
                seasonYear: applied.world.seasonYear,
                currentDate: applied.world.currentDate,
                updatedAt: now,
                lastPlayedAt: now,
              })
              .where(eq(metaSchema.saves.id, entry.saveId))
              .run();

            const label = `Post-Match: ${entry.clubMeta.homeClub.shortName} ${report.homeGoals}-${report.awayGoals} ${entry.clubMeta.awayClub.shortName}`;
            await createCheckpoint(this.config.dataDir, entry.saveId, label, 'autosave');

            entry.committed = true;
            entry.committedReport = report;
            return report;
          },
        );

        if (!finalReport || entry.disposed || this.hubDisposed) {
          return finalReport;
        }

        this.broadcast(entry, {
          type: 'fullTime',
          report: finalReport,
          clubMeta: entry.clubMeta,
        });
        this.evictEntry(entry);
        return finalReport;
      } catch (err) {
        entry.commitPromise = null;
        const message = err instanceof Error ? err.message : 'Failed to commit match result';
        this.broadcast(entry, { type: 'error', error: message, code: 'COMMIT_FAILED' });
        return null;
      }
    })();

    entry.commitPromise = promise;
    return promise;
  }

  public stopTimersAndCloseSockets(): void {
    this.hubDisposed = true;
    for (const entry of Array.from(this.entries.values())) {
      entry.disposed = true;
      entry.isPlaying = false;
      this.clearLoopTimer(entry);
      this.clearIdleTimer(entry);
      for (const client of entry.clients) {
        try {
          client.close(1001, 'Server shutting down');
        } catch {
          // Best-effort socket shutdown
        }
      }
      entry.clients.clear();
    }
    this.entries.clear();
    this.pendingCreations.clear();
  }
}

/**
 * Registers the authenticated `/ws/match/:saveId/:fixtureId` WebSocket route
 * and attaches MatchHub lifecycle cleanup hooks on Fastify.
 */
export function registerMatchWsRoutes(
  app: FastifyInstance,
  metaDb: MetaDb,
  config: ServerConfig,
): { matchHub: MatchHub } {
  const matchHub = new MatchHub(metaDb, config);

  app.decorateRequest('matchWsTarget', undefined);

  app.addHook('preClose', async () => {
    matchHub.stopTimersAndCloseSockets();
  });

  app.addHook('onClose', async () => {
    matchHub.stopTimersAndCloseSockets();
  });

  app.get(
    '/ws/match/:saveId/:fixtureId',
    {
      websocket: true,
      preValidation: async (req, reply) => {
        const authUser = req.authUser ?? verifySessionRequest(req, metaDb);
        if (!authUser) {
          return reply.code(401).send({ error: 'Authentication required' });
        }

        const { saveId, fixtureId } = req.params as { saveId: string; fixtureId: string };
        let safeSaveId: string;
        try {
          safeSaveId = assertSafeId(saveId);
        } catch (err) {
          if (err instanceof InvalidIdError) {
            return reply.code(400).send({ error: err.message, code: 'INVALID_ID' });
          }
          throw err;
        }

        if (!fixtureId || !FIXTURE_ID_PATTERN.test(fixtureId)) {
          return reply.code(400).send({ error: 'Invalid fixture ID', code: 'INVALID_ID' });
        }

        const prepared = await matchHub.prepareConnection(safeSaveId, fixtureId);
        if (prepared.kind === 'error') {
          return reply.code(prepared.statusCode).send({ error: prepared.error });
        }
        req.matchWsTarget = prepared;
      },
    },
    (socket, req) => {
      const target = req.matchWsTarget;
      if (!target || target.kind === 'error') {
        socket.close(1008, 'Match connection unavailable');
        return;
      }

      if (target.kind === 'alreadyPlayed') {
        sendJson(socket, {
          type: 'fullTime',
          report: target.report,
          clubMeta: target.clubMeta,
        });
        return;
      }

      matchHub.attachSocket(target.entry, socket);
    },
  );

  return { matchHub };
}
