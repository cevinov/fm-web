import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  FREE_AGENT_CLUB_ID,
  findAvailableTakeoverClubs,
  type Club,
  type Fixture,
  type WorldSnapshot,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import { createCheckpoint } from '../db/checkpoints.js';
import type { MetaDb } from '../db/meta-db.js';
import { metaSchema } from '../db/meta-schema.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import {
  getCompetitionDetails,
  getCompetitionsList,
  getDashboardData,
  getInboxData,
  getPlayerProfileData,
  getSquadData,
  markInboxMessageRead,
  saveDbExists,
  saveUserClubTactic,
  withSaveLock,
  type EnrichedFixture,
} from '../db/save-queries.js';
import { runAdvanceBurst, runSeasonRollover } from '../worker/sim-worker.js';
import { stripAndMaskPlayerForApi } from './masking.js';
import { updateTacticSchema } from './tactic-schema.js';

const continueBodySchema = z.object({
  maxDays: z.number().int().min(1).max(7).optional().default(7),
});

function findNextUserFixture(world: WorldSnapshot, userClubId: string): EnrichedFixture | null {
  const scheduled = world.fixtures
    .filter(
      (f: Fixture) =>
        f.status === 'SCHEDULED' && (f.homeClubId === userClubId || f.awayClubId === userClubId),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.round - b.round || a.id.localeCompare(b.id));

  if (scheduled.length === 0) {
    return null;
  }
  const f = scheduled[0];
  const clubMap = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));
  const home = clubMap.get(f.homeClubId);
  const away = clubMap.get(f.awayClubId);
  return {
    ...f,
    homeClubName: home?.name ?? f.homeClubId,
    awayClubName: away?.name ?? f.awayClubId,
    homeShortName: home?.shortName ?? f.homeClubId.slice(0, 3).toUpperCase(),
    awayShortName: away?.shortName ?? f.awayClubId.slice(0, 3).toUpperCase(),
  };
}

function updateMetaSaveProgress(
  metaDb: MetaDb,
  saveId: string,
  world: WorldSnapshot,
): void {
  const now = Date.now();
  metaDb.db
    .update(metaSchema.saves)
    .set({
      seasonYear: world.seasonYear,
      currentDate: world.currentDate,
      updatedAt: now,
      lastPlayedAt: now,
    })
    .where(eq(metaSchema.saves.id, saveId))
    .run();
}

/**
 * Registers per-save gameplay REST routes (`/api/saves/:saveId/*`).
 */
export function registerGameRoutes(
  app: FastifyInstance,
  metaDb: MetaDb,
  config: ServerConfig,
): void {
  app.get('/api/saves/:saveId/dashboard', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }
    return getDashboardData(config.dataDir, safeSaveId, config);
  });

  app.get('/api/saves/:saveId/squad', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const query = req.query as { clubId?: string; tier?: string } | undefined;
    const data = getSquadData(config.dataDir, safeSaveId, query?.clubId);
    if (!data) {
      return reply.code(404).send({ error: 'Club not found in save' });
    }
    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const tier = query?.tier?.toUpperCase() ?? 'FIRST_TEAM';
    let filteredPlayers = data.players;
    if (tier === 'FIRST_TEAM') {
      filteredPlayers = data.players.filter((p) => p.squadTier !== 'U21');
    } else if (tier === 'U21') {
      filteredPlayers = data.players.filter((p) => p.squadTier === 'U21');
    }
    if (data.clubId !== meta.userClubId && !meta.revealAttributes) {
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      return {
        ...data,
        players: filteredPlayers.map((p) => stripAndMaskPlayerForApi(world, meta.userClubId, p)),
      };
    }
    return { ...data, players: filteredPlayers };
  });

  app.get('/api/saves/:saveId/players/:playerId', async (req, reply) => {
    const { saveId, playerId } = req.params as { saveId: string; playerId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }
    if (!playerId || playerId.length > 128) {
      return reply.code(400).send({ error: 'Invalid player ID' });
    }

    const profile = getPlayerProfileData(config.dataDir, safeSaveId, playerId);
    if (!profile) {
      return reply.code(404).send({ error: 'Player not found' });
    }
    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    return {
      player: stripAndMaskPlayerForApi(world, meta.userClubId, profile.player),
      club: profile.club,
      isOwnPlayer: profile.player.clubId === meta.userClubId,
      revealAttributes: Boolean(world.revealAttributes),
      concerns: (world.playerConcerns ?? []).filter(
        (c) => c.playerId === profile.player.id && c.clubId === meta.userClubId,
      ),
      promises: (world.playerPromises ?? []).filter(
        (p) => p.playerId === profile.player.id && p.clubId === meta.userClubId,
      ),
    };
  });

  app.get('/api/saves/:saveId/search', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }
    const query = req.query as { q?: string } | undefined;
    const term = (query?.q ?? '').trim().toLowerCase();
    if (term.length < 2) {
      return { players: [], clubs: [], staff: [] };
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const clubMap = new Map(world.clubs.map((c) => [c.id, c]));

    const players = world.players
      .filter(
        (p) =>
          p.name.toLowerCase().includes(term) ||
          p.shortName.toLowerCase().includes(term),
      )
      .slice(0, 8)
      .map((p) => {
        const masked = stripAndMaskPlayerForApi(world, meta.userClubId, p);
        return {
          id: p.id,
          name: p.name,
          shortName: p.shortName,
          primaryPosition: p.primaryPosition,
          age: p.age,
          clubId: p.clubId,
          clubName:
            p.clubId === FREE_AGENT_CLUB_ID ? 'Free Agent' : (clubMap.get(p.clubId)?.name ?? p.clubId),
          isOwnPlayer: p.clubId === meta.userClubId,
          knowledgePct: masked.scouting.knowledgePct,
          isMasked: masked.scouting.isMasked,
        };
      });

    const clubs = world.clubs
      .filter(
        (c) =>
          c.name.toLowerCase().includes(term) ||
          c.shortName.toLowerCase().includes(term),
      )
      .slice(0, 6)
      .map((c) => ({
        id: c.id,
        name: c.name,
        shortName: c.shortName,
        leagueId: c.leagueId,
        primaryColor: c.primaryColor,
        reputation: c.reputation,
      }));

    const staff = world.staff
      .filter((s) => s.name.toLowerCase().includes(term))
      .slice(0, 6)
      .map((s) => ({
        id: s.id,
        name: s.name,
        role: s.role,
        clubId: s.clubId,
        clubName: clubMap.get(s.clubId)?.name ?? 'Staff Market',
      }));

    return { players, clubs, staff };
  });

  app.get('/api/saves/:saveId/tactics', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }
    const data = getSquadData(config.dataDir, safeSaveId);
    if (!data) {
      return reply.code(404).send({ error: 'Club not found in save' });
    }
    return { tactic: data.tactic };
  });

  app.put('/api/saves/:saveId/tactics', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = updateTacticSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid tactic payload',
        issues: parsed.error.issues,
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const res = saveUserClubTactic(config.dataDir, safeSaveId, parsed.data);
      if (!res.ok) {
        return reply.code(400).send({ error: res.error });
      }
      return { tactic: res.tactic };
    });
  });

  app.get('/api/saves/:saveId/competitions', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }
    return getCompetitionsList(config.dataDir, safeSaveId);
  });

  app.get('/api/saves/:saveId/competitions/:leagueId', async (req, reply) => {
    const { saveId, leagueId } = req.params as { saveId: string; leagueId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }
    const details = getCompetitionDetails(config.dataDir, safeSaveId, leagueId);
    if (!details) {
      return reply.code(404).send({ error: `Competition not found: ${leagueId}` });
    }
    return details;
  });

  app.get('/api/saves/:saveId/inbox', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }
    const query = req.query as { category?: string; unreadOnly?: string } | undefined;
    return getInboxData(config.dataDir, safeSaveId, {
      category: query?.category,
      unreadOnly: query?.unreadOnly === 'true',
    });
  });

  app.post('/api/saves/:saveId/inbox/:msgId/read', async (req, reply) => {
    const { saveId, msgId } = req.params as { saveId: string; msgId: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const updated = markInboxMessageRead(config.dataDir, safeSaveId, msgId);
      if (!updated) {
        return reply.code(404).send({ error: 'Inbox message not found' });
      }
      return {
        ok: true,
        ...updated,
      };
    });
  });

  app.post('/api/saves/:saveId/continue', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = continueBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid continue options',
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);

      // 0. If the user manager has been sacked, stop immediately without advancing days
      if (world.managerState?.status === 'SACKED') {
        const nextBefore = findNextUserFixture(world, meta.userClubId);
        return {
          currentDate: world.currentDate,
          seasonYear: world.seasonYear,
          daysAdvanced: 0,
          stopReason: 'SACKED' as const,
          rolledOver: false,
          resolvedFixturesCount: 0,
          resolvedFixtures: [],
          newInboxItems: [],
          nextFixture: nextBefore,
          unreadInboxCount: world.inbox.filter((m) => !m.read).length,
          managerState: world.managerState,
          availableTakeoverClubs: findAvailableTakeoverClubs(world, meta.userClubId),
        };
      }

      // 1. If all season fixtures are already played, execute season rollover cleanly
      if (world.fixtures.length > 0 && world.fixtures.every((f) => f.status === 'PLAYED')) {
        const rolled = await runSeasonRollover(world);
        persistWorldChanges(config.dataDir, safeSaveId, rolled.world);
        updateMetaSaveProgress(metaDb, safeSaveId, rolled.world);
        await createCheckpoint(
          config.dataDir,
          safeSaveId,
          `Season ${rolled.world.seasonYear} Start`,
          'autosave',
        );

        const nextFixture = findNextUserFixture(rolled.world, meta.userClubId);
        return {
          currentDate: rolled.world.currentDate,
          seasonYear: rolled.world.seasonYear,
          daysAdvanced: 0,
          stopReason: 'NONE' as const,
          rolledOver: true,
          promotions: rolled.promotions,
          relegations: rolled.relegations,
          resolvedFixturesCount: 0,
          resolvedFixtures: [],
          newInboxItems: rolled.world.inbox.slice(0, 1),
          nextFixture,
          unreadInboxCount: rolled.world.inbox.filter((m) => !m.read).length,
        };
      }

      // 2. Do not skip past an unplayed user fixture on or before the current date
      const nextBefore = findNextUserFixture(world, meta.userClubId);
      if (nextBefore && nextBefore.date <= world.currentDate) {
        return {
          currentDate: world.currentDate,
          seasonYear: world.seasonYear,
          daysAdvanced: 0,
          stopReason: 'USER_MATCH' as const,
          rolledOver: false,
          resolvedFixturesCount: 0,
          resolvedFixtures: [],
          newInboxItems: [],
          nextFixture: nextBefore,
          unreadInboxCount: world.inbox.filter((m) => !m.read).length,
        };
      }

      // 3. Do not advance past an unread mandatory-action inbox message
      if (world.inbox.some((m) => !m.read && m.mandatoryAction)) {
        return {
          currentDate: world.currentDate,
          seasonYear: world.seasonYear,
          daysAdvanced: 0,
          stopReason: 'MANDATORY_INBOX' as const,
          rolledOver: false,
          resolvedFixturesCount: 0,
          resolvedFixtures: [],
          newInboxItems: [],
          nextFixture: nextBefore,
          unreadInboxCount: world.inbox.filter((m) => !m.read).length,
        };
      }

      // 4. Advance up to maxDays (default 7) via worker thread
      const burst = await runAdvanceBurst({
        world,
        userClubId: meta.userClubId,
        maxDays: parsed.data.maxDays,
      });

      persistWorldChanges(config.dataDir, safeSaveId, burst.world);
      updateMetaSaveProgress(metaDb, safeSaveId, burst.world);

      if (burst.stopReason === 'USER_MATCH' || burst.daysAdvanced >= 7) {
        await createCheckpoint(
          config.dataDir,
          safeSaveId,
          burst.stopReason === 'USER_MATCH'
            ? `Matchday ${burst.world.currentDate}`
            : `Weekly ${burst.world.currentDate}`,
          'autosave',
        );
      }

      const nextFixture = findNextUserFixture(burst.world, meta.userClubId);
      const isSacked = burst.stopReason === 'SACKED' || burst.world.managerState?.status === 'SACKED';
      return {
        currentDate: burst.world.currentDate,
        seasonYear: burst.world.seasonYear,
        daysAdvanced: burst.daysAdvanced,
        stopReason: burst.stopReason,
        rolledOver: false,
        resolvedFixturesCount: burst.resolvedFixtures.length,
        resolvedFixtures: burst.resolvedFixtures,
        newInboxItems: burst.newInboxItems,
        nextFixture,
        unreadInboxCount: burst.world.inbox.filter((m) => !m.read).length,
        managerState: burst.world.managerState,
        ...(isSacked
          ? { availableTakeoverClubs: findAvailableTakeoverClubs(burst.world, meta.userClubId) }
          : {}),
      };
    });
  });

  app.post('/api/saves/:saveId/season/rollover', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      if (world.fixtures.length === 0 || world.fixtures.some((f) => f.status !== 'PLAYED')) {
        return reply.code(400).send({
          error: 'Cannot rollover season while scheduled fixtures remain.',
        });
      }

      const rolled = await runSeasonRollover(world);
      persistWorldChanges(config.dataDir, safeSaveId, rolled.world);
      updateMetaSaveProgress(metaDb, safeSaveId, rolled.world);

      return {
        rolledOver: true,
        seasonYear: rolled.world.seasonYear,
        currentDate: rolled.world.currentDate,
        promotions: rolled.promotions,
        relegations: rolled.relegations,
      };
    });
  });
}
