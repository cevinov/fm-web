import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  PLAYER_CHAT_COOLDOWN_DAYS,
  TEAM_MEETING_COOLDOWN_DAYS,
  computeLockerRoomHierarchy,
  conductPlayerChat,
  createRng,
  diffIsoDays,
  getPlayerChatOptions,
  holdTeamMeeting,
  type DynamicsEvent,
  type Player,
  type PlayerChatTopic,
  type TeamMeetingTone,
  type WorldSnapshot,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';

const CHAT_TOPICS = [
  'PLAYING_TIME',
  'NEW_CONTRACT',
  'MORALE_BOOST',
  'PRAISE_FORM',
  'CRITICISE_FORM',
  'REQUEST_TRANSFER',
  'FUTURE_PROMISE',
] as const;

const MEETING_TONES = [
  'MOTIVATE',
  'PRAISE_RUN',
  'DEMAND_BETTER',
  'TAKE_PRESSURE_OFF',
] as const;

const playerChatBodySchema = z.object({
  topic: z.enum(CHAT_TOPICS),
  optionId: z.string().trim().min(1).max(120),
});

const teamMeetingBodySchema = z.object({
  tone: z.enum(MEETING_TONES),
});

const promiseActionBodySchema = z.object({
  action: z.enum(['RETRACT', 'TRANSFER_LIST']),
});

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getClubRecentForm(world: WorldSnapshot, clubId: string): Array<'W' | 'D' | 'L'> {
  return world.fixtures
    .filter(
      (f) => f.status === 'PLAYED' && (f.homeClubId === clubId || f.awayClubId === clubId),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.round - a.round)
    .slice(0, 5)
    .reverse()
    .map((f) => {
      const isHome = f.homeClubId === clubId;
      const gf = isHome ? (f.homeGoals ?? 0) : (f.awayGoals ?? 0);
      const ga = isHome ? (f.awayGoals ?? 0) : (f.homeGoals ?? 0);
      return gf > ga ? 'W' : gf < ga ? 'L' : 'D';
    });
}

function computeChatCooldownDays(
  events: DynamicsEvent[],
  clubId: string,
  playerId: string,
  topic: PlayerChatTopic,
  currentDate: string,
): number {
  const tag = `[${topic}]`;
  let maxRemaining = 0;
  for (const e of events) {
    if (
      e.clubId === clubId &&
      e.eventType === 'PLAYER_CHAT' &&
      e.actorId === playerId &&
      e.summary.includes(tag)
    ) {
      const elapsed = diffIsoDays(e.date, currentDate);
      if (elapsed >= 0 && elapsed < PLAYER_CHAT_COOLDOWN_DAYS) {
        maxRemaining = Math.max(maxRemaining, PLAYER_CHAT_COOLDOWN_DAYS - elapsed);
      }
    }
  }
  return maxRemaining;
}

function computeMeetingCooldownDays(
  lastTeamMeetingDate: string | null | undefined,
  currentDate: string,
): number {
  if (!lastTeamMeetingDate) return 0;
  const elapsed = diffIsoDays(lastTeamMeetingDate, currentDate);
  if (elapsed >= 0 && elapsed < TEAM_MEETING_COOLDOWN_DAYS) {
    return TEAM_MEETING_COOLDOWN_DAYS - elapsed;
  }
  return 0;
}

function buildDynamicsResponse(world: WorldSnapshot, clubId: string) {
  const club = world.clubs.find((c) => c.id === clubId)!;
  const recentForm = getClubRecentForm(world, clubId);
  const summary = computeLockerRoomHierarchy(club, world.players, recentForm);
  const playerNameMap = new Map<string, string>(
    world.players.filter((p) => p.clubId === clubId).map((p) => [p.id, p.name]),
  );

  const concerns = (world.playerConcerns ?? [])
    .filter((c) => c.clubId === clubId)
    .sort((a, b) => b.createdDate.localeCompare(a.createdDate))
    .map((c) => ({
      ...c,
      playerName: playerNameMap.get(c.playerId) ?? c.playerId,
    }));

  const promises = (world.playerPromises ?? [])
    .filter((p) => p.clubId === clubId)
    .sort((a, b) => b.createdDate.localeCompare(a.createdDate))
    .map((p) => ({
      ...p,
      playerName: playerNameMap.get(p.playerId) ?? p.playerId,
    }));

  const log = (world.dynamicsLog ?? [])
    .filter((e) => e.clubId === clubId)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 50);

  const lastTeamMeetingDate = world.lastTeamMeetingDate ?? null;
  const teamMeetingCooldownDays = computeMeetingCooldownDays(lastTeamMeetingDate, world.currentDate);

  return {
    clubId,
    currentDate: world.currentDate,
    teamCohesion: summary.teamCohesion,
    dressingRoomAtmosphere: summary.dressingRoomAtmosphere,
    managerialSupport: summary.managerialSupport,
    tierCounts: summary.tierCounts,
    hierarchy: summary.hierarchy,
    concerns,
    promises,
    log,
    lastTeamMeetingDate,
    teamMeetingCooldownDays,
  };
}

/**
 * Registers Milestone 4 Squad Dynamics, Player Chats, Team Meetings & Promises REST routes.
 */
export function registerDynamicsRoutes(
  app: FastifyInstance,
  _metaDb: MetaDb,
  config: ServerConfig,
): void {
  app.get('/api/saves/:saveId/dynamics', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const club = world.clubs.find((c) => c.id === meta.userClubId);
    if (!club) {
      return reply.code(404).send({ error: 'Club not found' });
    }

    return buildDynamicsResponse(world, club.id);
  });

  app.get('/api/saves/:saveId/dynamics/players/:playerId/chat-options', async (req, reply) => {
    const { saveId, playerId } = req.params as { saveId: string; playerId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const query = req.query as { topic?: string } | undefined;
    const rawTopic = (query?.topic ?? 'MORALE_BOOST').toUpperCase();
    const parsedTopic = z.enum(CHAT_TOPICS).safeParse(rawTopic);
    if (!parsedTopic.success) {
      return reply.code(400).send({ error: `Invalid chat topic: ${rawTopic}` });
    }
    const topic: PlayerChatTopic = parsedTopic.data;

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const player = world.players.find((p) => p.id === playerId && p.clubId === meta.userClubId);
    if (!player) {
      return reply.code(404).send({ error: 'Player not found at your club' });
    }

    const concerns = (world.playerConcerns ?? []).filter(
      (c) => c.clubId === meta.userClubId && c.playerId === player.id,
    );
    const options = getPlayerChatOptions(player, topic, world.currentDate, concerns);
    const cooldownRemainingDays = computeChatCooldownDays(
      world.dynamicsLog ?? [],
      meta.userClubId,
      player.id,
      topic,
      world.currentDate,
    );

    return {
      playerId: player.id,
      playerName: player.name,
      topic,
      options,
      cooldownRemainingDays,
      canChat: cooldownRemainingDays === 0,
    };
  });

  app.post('/api/saves/:saveId/dynamics/players/:playerId/chat', async (req, reply) => {
    const { saveId, playerId } = req.params as { saveId: string; playerId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = playerChatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid chat payload',
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const club = world.clubs.find((c) => c.id === meta.userClubId);
      const player = world.players.find((p) => p.id === playerId && p.clubId === meta.userClubId);
      if (!club || !player) {
        return reply.code(404).send({ error: 'Player not found at your club' });
      }

      world.playerConcerns ??= [];
      world.playerPromises ??= [];
      world.dynamicsLog ??= [];

      const preSummary = computeLockerRoomHierarchy(
        club,
        world.players,
        getClubRecentForm(world, club.id),
      );
      const daySalt = Math.max(0, diffIsoDays(`${world.seasonYear}-01-01`, world.currentDate));
      const rng = createRng(world.seed + daySalt * 17 + world.dynamicsLog.length * 31 + player.id.length);

      const result = conductPlayerChat(
        club,
        player,
        parsed.data.topic,
        parsed.data.optionId,
        world.currentDate,
        {
          concerns: world.playerConcerns,
          promises: world.playerPromises,
          events: world.dynamicsLog,
          managerialSupport: preSummary.managerialSupport,
          boardConfidence: club.boardConfidence ?? 70,
        },
        rng,
      );

      if (!result.accepted) {
        return reply.code(400).send({
          accepted: false,
          error: result.error ?? 'Chat could not be completed.',
        });
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);
      const dynamics = buildDynamicsResponse(world, club.id);

      return {
        ...result,
        summary: {
          teamCohesion: dynamics.teamCohesion,
          dressingRoomAtmosphere: dynamics.dressingRoomAtmosphere,
          managerialSupport: dynamics.managerialSupport,
        },
      };
    });
  });

  app.post('/api/saves/:saveId/dynamics/team-meeting', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = teamMeetingBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid team meeting payload',
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const club = world.clubs.find((c) => c.id === meta.userClubId);
      if (!club) {
        return reply.code(404).send({ error: 'Club not found' });
      }

      world.dynamicsLog ??= [];
      const daySalt = Math.max(0, diffIsoDays(`${world.seasonYear}-01-01`, world.currentDate));
      const rng = createRng(world.seed + daySalt * 29 + 7001);

      const result = holdTeamMeeting(
        club,
        world.players,
        parsed.data.tone as TeamMeetingTone,
        world.currentDate,
        world.lastTeamMeetingDate ?? null,
        rng,
      );

      if (!result.accepted) {
        return reply.code(400).send({
          accepted: false,
          error: result.error ?? 'Team meeting could not be held.',
        });
      }

      world.lastTeamMeetingDate = world.currentDate;
      if (result.event) {
        world.dynamicsLog.push(result.event);
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);
      const dynamics = buildDynamicsResponse(world, club.id);

      return {
        ...result,
        lastTeamMeetingDate: world.lastTeamMeetingDate,
        teamMeetingCooldownDays: TEAM_MEETING_COOLDOWN_DAYS,
        summaryMetrics: {
          teamCohesion: dynamics.teamCohesion,
          dressingRoomAtmosphere: dynamics.dressingRoomAtmosphere,
          managerialSupport: dynamics.managerialSupport,
        },
      };
    });
  });

  app.post('/api/saves/:saveId/dynamics/promises/:promiseId/action', async (req, reply) => {
    const { saveId, promiseId } = req.params as { saveId: string; promiseId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = promiseActionBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid promise action payload',
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const club = world.clubs.find((c) => c.id === meta.userClubId);
      if (!club) {
        return reply.code(404).send({ error: 'Club not found' });
      }

      world.playerPromises ??= [];
      world.playerConcerns ??= [];
      world.dynamicsLog ??= [];

      const promise = world.playerPromises.find(
        (p) => p.id === promiseId && p.clubId === meta.userClubId,
      );
      if (!promise) {
        return reply.code(404).send({ error: 'Promise not found at your club' });
      }
      if (promise.status !== 'ACTIVE') {
        return reply.code(400).send({ error: 'Only active promises can be acted upon.' });
      }

      const player: Player | undefined = world.players.find(
        (p) => p.id === promise.playerId && p.clubId === meta.userClubId,
      );
      if (!player) {
        return reply.code(404).send({ error: 'Player for this promise is no longer at your club' });
      }

      let moraleDelta = 0;
      let atmosphereDelta = 0;
      let summary = '';
      let eventType: DynamicsEvent['eventType'] = 'PROMISE_FULFILLED';

      if (parsed.data.action === 'TRANSFER_LIST') {
        player.transferStatus = 'TRANSFER_LISTED';
        promise.status = 'FULFILLED';
        promise.updatedAt = Date.now();
        moraleDelta = 4;
        atmosphereDelta = 0;
        player.morale = clamp(Math.round(player.morale + moraleDelta), 10, 100);
        player.happiness = clamp(Math.round((player.happiness ?? player.morale) + 4), 10, 100);
        for (const c of world.playerConcerns) {
          if (
            c.clubId === meta.userClubId &&
            c.playerId === player.id &&
            c.status !== 'RESOLVED' &&
            (c.concernType === 'TRANSFER_REQUEST' || c.concernType === 'PLAYING_TIME')
          ) {
            c.status = 'RESOLVED';
          }
        }
        eventType = 'PROMISE_FULFILLED';
        summary = `Transfer-listed ${player.shortName} in response to their promise.`;
      } else {
        promise.status = 'WITHDRAWN';
        promise.updatedAt = Date.now();
        moraleDelta = -10;
        atmosphereDelta = -1;
        player.morale = clamp(Math.round(player.morale + moraleDelta), 10, 100);
        player.happiness = clamp(Math.round((player.happiness ?? player.morale) - 12), 10, 100);
        eventType = 'PROMISE_BROKEN';
        summary = `Retracted promise to ${player.shortName} (${promise.promiseType}).`;
      }

      const event: DynamicsEvent = {
        id: `dyn-prom-act-${world.currentDate}-${promise.id}-${world.dynamicsLog.length + 1}`,
        clubId: meta.userClubId,
        date: world.currentDate,
        eventType,
        actorId: player.id,
        summary,
        moraleDelta,
        atmosphereDelta,
      };
      world.dynamicsLog.push(event);

      persistWorldChanges(config.dataDir, safeSaveId, world);
      const dynamics = buildDynamicsResponse(world, club.id);

      return {
        ok: true,
        promise,
        event,
        player: {
          id: player.id,
          name: player.name,
          morale: player.morale,
          happiness: player.happiness,
          transferStatus: player.transferStatus,
        },
        summary: {
          teamCohesion: dynamics.teamCohesion,
          dressingRoomAtmosphere: dynamics.dressingRoomAtmosphere,
          managerialSupport: dynamics.managerialSupport,
        },
      };
    });
  });
}
