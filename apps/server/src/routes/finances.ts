import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  applyBudgetSplit,
  computeClubFinancesSummary,
  computeLeagueTable,
  createDefaultManagerState,
  createDefaultTactic,
  findAvailableTakeoverClubs,
  takeOverClubAfterSacking,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { metaSchema } from '../db/meta-schema.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';

const budgetSplitSchema = z.object({
  transferBudgetUsd: z.number().finite().min(0).max(10_000_000_000),
});

const takeJobSchema = z.object({
  clubId: z.string().trim().min(1, 'Target clubId is required').max(128),
});

export interface RegisterFinanceRoutesOptions {
  onSaveMutated?: (saveId: string) => void;
}

/**
 * Registers Milestone 2 Finances, Budget Slider, and Manager Sacking Takeover REST routes.
 */
export function registerFinanceRoutes(
  app: FastifyInstance,
  metaDb: MetaDb,
  config: ServerConfig,
  options: RegisterFinanceRoutesOptions = {},
): void {
  // 1. Club Finances, P&L, FFP & Board / Manager Performance Summary
  app.get('/api/saves/:saveId/finances', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const userClubId = meta.userClubId;
    const userClub = world.clubs.find((c) => c.id === userClubId);
    if (!userClub) {
      return reply.code(404).send({ error: 'User club not found in save' });
    }

    const summary = computeClubFinancesSummary(world, userClubId);
    const clubMap = new Map(world.clubs.map((c) => [c.id, c]));
    const playerMap = new Map(world.players.map((p) => [p.id, p]));

    let currentLeaguePosition: number | null = null;
    const league = world.leagues.find((l) => l.id === userClub.leagueId);
    if (league) {
      const leagueClubs = world.clubs.filter(
        (c) => c.leagueId === league.id && !c.isOuterWorld,
      );
      const table = computeLeagueTable(
        league.id,
        leagueClubs.map((c) => c.id),
        world.fixtures.filter((f) => f.leagueId === league.id),
        { clubs: leagueClubs, league },
      );
      currentLeaguePosition = table.find((r) => r.clubId === userClubId)?.position ?? null;
    }

    const boardExpectation =
      (world.boardExpectations ?? []).find(
        (e) => e.clubId === userClubId && e.seasonYear === world.seasonYear,
      ) ?? null;

    const managerState = world.managerState ?? createDefaultManagerState();
    const managerPerformance = {
      ...managerState,
      boardConfidence: userClub.boardConfidence ?? 70,
      boardTarget: boardExpectation?.targetValue ?? 'Mid-Table Finish',
      boardTargetMaxPosition: boardExpectation?.targetMaxPosition ?? null,
      expectationStatus: boardExpectation?.status ?? 'ON_TRACK',
      currentLeaguePosition,
    };

    const availableTakeoverClubs =
      managerState.status === 'SACKED' ? findAvailableTakeoverClubs(world, userClubId) : [];

    const enrichInstallment = (s: (typeof summary.upcomingInstallmentsOut)[number]) => ({
      ...s,
      playerName: playerMap.get(s.playerId)?.name ?? s.playerId,
      fromClubName: clubMap.get(s.fromClubId)?.name ?? s.fromClubId,
      toClubName: clubMap.get(s.toClubId)?.name ?? s.toClubId,
    });

    const enrichClause = (c: (typeof summary.activeClauses)[number]) => ({
      ...c,
      playerName: playerMap.get(c.playerId)?.name ?? c.playerId,
      fromClubName: clubMap.get(c.fromClubId)?.name ?? c.fromClubId,
      toClubName: clubMap.get(c.toClubId)?.name ?? c.toClubId,
    });

    return {
      ...summary,
      upcomingInstallmentsOut: summary.upcomingInstallmentsOut.map(enrichInstallment),
      upcomingInstallmentsIn: summary.upcomingInstallmentsIn.map(enrichInstallment),
      activeClauses: summary.activeClauses.map(enrichClause),
      clubName: userClub.name,
      currentDate: world.currentDate,
      managerPerformance,
      boardExpectation,
      availableTakeoverClubs,
    };
  });

  // 2. Live Transfer <-> Wage Budget Slider Update
  app.put('/api/saves/:saveId/finances/budget-split', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = budgetSplitSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid budget split payload',
        issues: parsed.error.issues,
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const userClubId = meta.userClubId;

      if (world.managerState?.status === 'SACKED') {
        return reply.code(400).send({
          error: 'You cannot adjust club budgets while dismissed by the Board.',
        });
      }

      const res = applyBudgetSplit(world, userClubId, parsed.data.transferBudgetUsd);
      if (res.error) {
        return reply.code(400).send({ error: res.error });
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);
      const finances = computeClubFinancesSummary(world, userClubId);

      return {
        club: res.club,
        finances,
      };
    });
  });

  // 3. Manager Takeover After Sacking
  app.post('/api/saves/:saveId/manager/take-job', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = takeJobSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid take-job payload',
        issues: parsed.error.issues,
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const prevClubId = meta.userClubId;

      if (!world.managerState || world.managerState.status !== 'SACKED') {
        return reply.code(400).send({
          error:
            'You can only take over a new club via sacking recovery after being dismissed by the Board.',
        });
      }

      if (parsed.data.clubId === prevClubId) {
        return reply.code(400).send({
          error: 'Cannot immediately take back over the club that just dismissed you.',
        });
      }

      const availableClubs = findAvailableTakeoverClubs(world, prevClubId);
      if (!availableClubs.some((c) => c.id === parsed.data.clubId)) {
        return reply.code(400).send({
          error: 'Selected club is not currently available for takeover.',
        });
      }

      const res = takeOverClubAfterSacking(world, parsed.data.clubId);
      if (res.error || !res.club) {
        return reply.code(400).send({
          error: res.error ?? 'Selected club is not available for takeover.',
        });
      }

      if (!world.tactics[res.club.id]) {
        const clubSquad = world.players.filter((p) => p.clubId === res.club!.id);
        world.tactics[res.club.id] = createDefaultTactic(res.club.id, clubSquad);
      }

      // Atomically persist world snapshot + meta_state.user_club_id
      persistWorldChanges(config.dataDir, safeSaveId, world, { userClubId: res.club.id });

      // Sync global meta.db saves summary row
      const now = Date.now();
      metaDb.db
        .update(metaSchema.saves)
        .set({
          userClubId: res.club.id,
          clubName: res.club.name,
          seasonYear: world.seasonYear,
          currentDate: world.currentDate,
          updatedAt: now,
          lastPlayedAt: now,
        })
        .where(eq(metaSchema.saves.id, safeSaveId))
        .run();

      options.onSaveMutated?.(safeSaveId);

      return {
        ok: true,
        userClubId: res.club.id,
        clubSlotKey: res.club.slotKey,
        club: res.club,
        managerState: world.managerState,
      };
    });
  });
}
