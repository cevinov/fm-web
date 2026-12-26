import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  decideYouthIntakeCandidate,
  setPlayerSquadTier,
  type StandingRow,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';

const tierSchema = z.object({
  tier: z.enum(['FIRST_TEAM', 'U21']),
});

const intakeDecisionSchema = z.object({
  decision: z.enum(['SIGN_U21', 'PROMOTE', 'RELEASE']),
});

/**
 * Registers Milestone 3 Youth Academy, U21 Squad/League & Youth Intake REST routes.
 */
export function registerAcademyRoutes(
  app: FastifyInstance,
  _metaDb: MetaDb,
  config: ServerConfig,
): void {
  app.get('/api/saves/:saveId/academy', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const club = world.clubs.find((c) => c.id === meta.userClubId);
    if (!club) return reply.code(404).send({ error: 'Club not found' });

    const clubMap = new Map(world.clubs.map((c) => [c.id, c]));
    const u21Squad = world.players.filter((p) => p.clubId === club.id && p.squadTier === 'U21');
    const eligibleToDemote = world.players
      .filter((p) => p.clubId === club.id && p.squadTier !== 'U21' && p.age <= 21)
      .map((p) => ({ id: p.id, name: p.name, age: p.age, primaryPosition: p.primaryPosition }));

    const leagueFixtures = (world.u21Fixtures ?? [])
      .filter((fx) => fx.leagueId === club.leagueId && fx.seasonYear === world.seasonYear)
      .sort((a, b) => a.date.localeCompare(b.date) || a.round - b.round);

    // Lightweight U21 standings table
    const leagueClubIds = world.clubs
      .filter((c) => c.leagueId === club.leagueId && !c.isOuterWorld)
      .map((c) => c.id);
    const rowsById = new Map<string, StandingRow>();
    for (const cid of leagueClubIds) {
      rowsById.set(cid, {
        position: 0,
        clubId: cid,
        clubName: clubMap.get(cid)?.name ?? cid,
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        goalDifference: 0,
        points: 0,
      });
    }
    for (const fx of leagueFixtures) {
      if (fx.status !== 'PLAYED' || fx.homeGoals === null || fx.awayGoals === null) continue;
      const h = rowsById.get(fx.homeClubId);
      const a = rowsById.get(fx.awayClubId);
      if (h) {
        h.played += 1;
        h.goalsFor += fx.homeGoals;
        h.goalsAgainst += fx.awayGoals;
        h.goalDifference = h.goalsFor - h.goalsAgainst;
        if (fx.homeGoals > fx.awayGoals) {
          h.won += 1;
          h.points += 3;
        } else if (fx.homeGoals === fx.awayGoals) {
          h.drawn += 1;
          h.points += 1;
        } else {
          h.lost += 1;
        }
      }
      if (a) {
        a.played += 1;
        a.goalsFor += fx.awayGoals;
        a.goalsAgainst += fx.homeGoals;
        a.goalDifference = a.goalsFor - a.goalsAgainst;
        if (fx.awayGoals > fx.homeGoals) {
          a.won += 1;
          a.points += 3;
        } else if (fx.awayGoals === fx.homeGoals) {
          a.drawn += 1;
          a.points += 1;
        } else {
          a.lost += 1;
        }
      }
    }
    const u21Table = Array.from(rowsById.values())
      .sort(
        (a, b) =>
          b.points - a.points ||
          b.goalDifference - a.goalDifference ||
          b.goalsFor - a.goalsFor ||
          (a.clubName ?? a.clubId).localeCompare(b.clubName ?? b.clubId),
      )
      .map((row, idx) => ({ ...row, position: idx + 1 }));

    const myU21Fixtures = leagueFixtures
      .filter((fx) => fx.homeClubId === club.id || fx.awayClubId === club.id)
      .map((fx) => ({
        ...fx,
        homeClubName: clubMap.get(fx.homeClubId)?.name ?? fx.homeClubId,
        awayClubName: clubMap.get(fx.awayClubId)?.name ?? fx.awayClubId,
      }));

    const youthIntakes = (world.youthIntakes ?? [])
      .filter((y) => y.clubId === club.id)
      .sort((a, b) => b.intakeDate.localeCompare(a.intakeDate));

    const headOfYouth = world.staff.find(
      (s) => s.clubId === club.id && s.role === 'HEAD_OF_YOUTH',
    ) ?? null;

    return {
      clubId: club.id,
      facilities: {
        youth: club.facilities.youth,
        youthRecruitment: club.facilities.youthRecruitment,
        juniorCoaching: club.facilities.juniorCoaching,
      },
      headOfYouth,
      u21Squad,
      eligibleToDemote,
      u21Table,
      u21Fixtures: myU21Fixtures,
      youthIntakes,
      pendingIntakeCount: youthIntakes.filter((y) => y.status === 'PENDING').length,
    };
  });

  app.post('/api/saves/:saveId/academy/players/:playerId/tier', async (req, reply) => {
    const { saveId, playerId } = req.params as { saveId: string; playerId: string };
    const safeSaveId = assertSafeId(saveId);
    const parsed = tierSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid squad tier' });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const res = setPlayerSquadTier(world, meta.userClubId, playerId, parsed.data.tier);
      if (res.error) {
        return reply.code(400).send({ error: res.error });
      }
      persistWorldChanges(config.dataDir, safeSaveId, world);
      return { ok: true, player: res.player };
    });
  });

  app.post('/api/saves/:saveId/academy/intake/:intakeId/decision', async (req, reply) => {
    const { saveId, intakeId } = req.params as { saveId: string; intakeId: string };
    const safeSaveId = assertSafeId(saveId);
    const parsed = intakeDecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid intake decision' });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const res = decideYouthIntakeCandidate(world, meta.userClubId, intakeId, parsed.data.decision);
      if (res.error) {
        return reply.code(400).send({ error: res.error });
      }
      persistWorldChanges(config.dataDir, safeSaveId, world);
      return { ok: true, status: res.status, player: res.player ?? null };
    });
  });
}
