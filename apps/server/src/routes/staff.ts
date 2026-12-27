import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  COACHING_CATEGORIES,
  FREE_AGENT_STAFF_CLUB_ID,
  STAFF_ROLE_CAPS,
  computeClubWeeklyWageCommitUsd,
  computeCoachingMatrix,
  createDefaultClubDelegation,
  getDefaultCoachingAssignments,
  hireStaffFromMarket,
  isCoachAssignableRole,
  releaseStaffMember,
  renewStaffContract,
  type CoachingCategory,
  type StaffRole,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';

const hireStaffSchema = z.object({
  staffId: z.string().trim().min(1).max(160),
  wageWeeklyUsd: z.number().finite().min(500).max(500_000),
  contractYears: z.number().int().min(1).max(4).default(2),
});

const renewStaffSchema = z.object({
  wageWeeklyUsd: z.number().finite().min(500).max(500_000),
  contractYears: z.number().int().min(1).max(4).default(2),
});

const assignCategoriesSchema = z.object({
  categories: z
    .array(z.enum(COACHING_CATEGORIES as unknown as [CoachingCategory, ...CoachingCategory[]]))
    .max(COACHING_CATEGORIES.length),
});

const delegationSchema = z.object({
  delegateTraining: z.boolean().optional(),
  delegateScouting: z.boolean().optional(),
  delegateU21: z.boolean().optional(),
  delegatePress: z.boolean().optional(),
});

/**
 * Registers Milestone 3 Staff Hub, Coaching Matrix, Assignments, Market & Delegation REST routes.
 */
export function registerStaffRoutes(
  app: FastifyInstance,
  _metaDb: MetaDb,
  config: ServerConfig,
): void {
  app.get('/api/saves/:saveId/staff', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const query = req.query as { role?: string } | undefined;
    const roleFilter = query?.role ? query.role.toUpperCase() : undefined;

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const club = world.clubs.find((c) => c.id === meta.userClubId);
    if (!club) {
      return reply.code(404).send({ error: 'Club not found' });
    }

    const clubStaff = world.staff.filter((s) => s.clubId === club.id);
    const storedAssignments = (world.staffCoachingAssignments ?? []).filter(
      (a) => a.clubId === club.id,
    );
    const coachingAssignments =
      storedAssignments.length > 0
        ? storedAssignments
        : getDefaultCoachingAssignments(club.id, clubStaff);

    const firstTeamCount = world.players.filter(
      (p) => p.clubId === club.id && p.squadTier !== 'U21',
    ).length;
    const coachingMatrix = computeCoachingMatrix(clubStaff, coachingAssignments, firstTeamCount);

    const delegation =
      (world.clubDelegation ?? []).find((d) => d.clubId === club.id) ??
      createDefaultClubDelegation(club.id);

    let market = world.staff.filter((s) => s.clubId === FREE_AGENT_STAFF_CLUB_ID);
    if (roleFilter) {
      market = market.filter((s) => s.role === (roleFilter as StaffRole));
    }
    market.sort((a, b) => (b.reputation ?? 0) - (a.reputation ?? 0) || a.name.localeCompare(b.name));

    const committedWagesWeeklyUsd = computeClubWeeklyWageCommitUsd(world, club.id);
    const wageHeadroomWeeklyUsd = club.wageBudgetWeeklyUsd - committedWagesWeeklyUsd;

    return {
      clubId: club.id,
      staff: clubStaff,
      roleCaps: STAFF_ROLE_CAPS,
      staffSummary: club.staffSummary,
      coachingMatrix,
      coachingAssignments,
      delegation: {
        ...delegation,
        delegatePress: Boolean(delegation.delegatePress),
      },
      market,
      wageBudgetWeeklyUsd: club.wageBudgetWeeklyUsd,
      committedWagesWeeklyUsd,
      wageHeadroomWeeklyUsd,
      clubBalanceUsd: club.balanceUsd,
    };
  });

  app.put('/api/saves/:saveId/staff/:staffId/assignments', async (req, reply) => {
    const { saveId, staffId } = req.params as { saveId: string; staffId: string };
    const safeSaveId = assertSafeId(saveId);
    const parsed = assignCategoriesSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid categories' });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const club = world.clubs.find((c) => c.id === meta.userClubId);
      const member = world.staff.find((s) => s.id === staffId && s.clubId === meta.userClubId);
      if (!club || !member) {
        return reply.code(404).send({ error: 'Staff member not found at club' });
      }
      if (!isCoachAssignableRole(member.role)) {
        return reply.code(400).send({ error: 'This staff role cannot be assigned to coaching categories.' });
      }

      const uniqueCategories = Array.from(new Set(parsed.data.categories));
      world.staffCoachingAssignments = (world.staffCoachingAssignments ?? []).filter(
        (a) => !(a.clubId === club.id && a.staffId === staffId),
      );
      for (const category of uniqueCategories) {
        world.staffCoachingAssignments.push({ clubId: club.id, staffId, category });
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);

      const clubStaff = world.staff.filter((s) => s.clubId === club.id);
      const clubAssignments = world.staffCoachingAssignments.filter((a) => a.clubId === club.id);
      const firstTeamCount = world.players.filter(
        (p) => p.clubId === club.id && p.squadTier !== 'U21',
      ).length;

      return {
        ok: true,
        coachingAssignments: clubAssignments,
        coachingMatrix: computeCoachingMatrix(clubStaff, clubAssignments, firstTeamCount),
      };
    });
  });

  app.put('/api/saves/:saveId/staff/delegation', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    const parsed = delegationSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid delegation payload' });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      world.clubDelegation ??= [];
      let entry = world.clubDelegation.find((d) => d.clubId === meta.userClubId);
      if (!entry) {
        entry = createDefaultClubDelegation(meta.userClubId);
        world.clubDelegation.push(entry);
      }
      if (parsed.data.delegateTraining !== undefined) {
        entry.delegateTraining = parsed.data.delegateTraining;
      }
      if (parsed.data.delegateScouting !== undefined) {
        entry.delegateScouting = parsed.data.delegateScouting;
      }
      if (parsed.data.delegateU21 !== undefined) {
        entry.delegateU21 = parsed.data.delegateU21;
      }
      if (parsed.data.delegatePress !== undefined) {
        entry.delegatePress = parsed.data.delegatePress;
      }
      persistWorldChanges(config.dataDir, safeSaveId, world);
      return { ok: true, delegation: entry };
    });
  });

  app.post('/api/saves/:saveId/staff/hire', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    const parsed = hireStaffSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid hire payload' });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const res = hireStaffFromMarket(world, meta.userClubId, parsed.data.staffId, {
        wageWeeklyUsd: parsed.data.wageWeeklyUsd,
        contractYears: parsed.data.contractYears,
      });
      if (res.error) {
        return reply.code(400).send({ error: res.error });
      }
      persistWorldChanges(config.dataDir, safeSaveId, world);
      const club = world.clubs.find((c) => c.id === meta.userClubId)!;
      return reply.code(201).send({
        ok: true,
        staff: res.staff,
        staffSummary: club.staffSummary,
      });
    });
  });

  app.put('/api/saves/:saveId/staff/:staffId/renew', async (req, reply) => {
    const { saveId, staffId } = req.params as { saveId: string; staffId: string };
    const safeSaveId = assertSafeId(saveId);
    const parsed = renewStaffSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid renewal payload' });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const res = renewStaffContract(world, meta.userClubId, staffId, parsed.data);
      if (res.error) {
        return reply.code(400).send({ error: res.error });
      }
      persistWorldChanges(config.dataDir, safeSaveId, world);
      return { ok: true, staff: res.staff };
    });
  });

  app.delete('/api/saves/:saveId/staff/:staffId', async (req, reply) => {
    const { saveId, staffId } = req.params as { saveId: string; staffId: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const res = releaseStaffMember(world, meta.userClubId, staffId);
      if (res.error) {
        return reply.code(404).send({ error: res.error });
      }
      persistWorldChanges(config.dataDir, safeSaveId, world);
      const club = world.clubs.find((c) => c.id === meta.userClubId)!;
      return {
        ok: true,
        severanceUsd: res.severanceUsd,
        clubBalanceUsd: club.balanceUsd,
        staffSummary: club.staffSummary,
      };
    });
  });
}
