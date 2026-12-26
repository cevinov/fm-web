import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  POSITION_CODES,
  applyMedicalAction,
  assessPlayerInjuryRisk,
  computeClubRecoveryMultiplier,
  computeCoachingMatrix,
  getDefaultCoachingAssignments,
  getOrDefaultClubTrainingPlan,
  type PositionCode,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';

const positionSchema = z.enum(POSITION_CODES as unknown as [PositionCode, ...PositionCode[]]);

const teamPlanSchema = z.object({
  focus: z.enum(['BALANCED', 'ATTACKING', 'DEFENDING', 'POSSESSION', 'PHYSICAL', 'MATCH_PREP']),
  intensity: z.enum(['LIGHT', 'NORMAL', 'HEAVY']),
});

const playerFocusSchema = z.object({
  focusArea: z.enum([
    'NONE',
    'FINISHING_ATTACK',
    'PASSING_VISION',
    'DEFENDING_TACKLING',
    'PHYSICAL_PACE',
    'GK_SHOT_STOPPING',
    'MENTAL_COMPOSURE',
    'POSITION_RETRAIN',
  ]),
  targetPosition: positionSchema.nullable().optional(),
});

const medicalActionSchema = z.object({
  action: z.enum(['REST_DAYS', 'LIGHT_REHAB', 'CLEAR_KNOCK_OVERRIDE']),
  days: z.number().int().min(0).max(14).optional(),
  enabled: z.boolean().optional(),
});

/**
 * Registers Milestone 3 Training Hub & Medical Centre REST routes.
 */
export function registerTrainingMedicalRoutes(
  app: FastifyInstance,
  _metaDb: MetaDb,
  config: ServerConfig,
): void {
  app.get('/api/saves/:saveId/training', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const club = world.clubs.find((c) => c.id === meta.userClubId);
    if (!club) return reply.code(404).send({ error: 'Club not found' });

    const teamPlan = getOrDefaultClubTrainingPlan(world, club.id);
    const clubStaff = world.staff.filter((s) => s.clubId === club.id);
    const rawAssign = (world.staffCoachingAssignments ?? []).filter((a) => a.clubId === club.id);
    const coachingMatrix = computeCoachingMatrix(
      clubStaff,
      rawAssign.length > 0 ? rawAssign : getDefaultCoachingAssignments(club.id, clubStaff),
      world.players.filter((p) => p.clubId === club.id && p.squadTier !== 'U21').length,
    );

    const focusMap = new Map(
      (world.playerTrainingFocus ?? [])
        .filter((f) => f.clubId === club.id)
        .map((f) => [f.playerId, f]),
    );

    const squad = world.players
      .filter((p) => p.clubId === club.id)
      .map((p) => ({
        id: p.id,
        name: p.name,
        shortName: p.shortName,
        age: p.age,
        primaryPosition: p.primaryPosition,
        squadTier: p.squadTier ?? 'FIRST_TEAM',
        condition: p.condition,
        fatigue: p.fatigue,
        sharpness: p.sharpness,
        ca: p.hidden.ca,
        pa: p.hidden.pa,
        devXp: p.devXp ?? 0,
        focus: focusMap.get(p.id) ?? null,
      }));

    const playerNameMap = new Map(squad.map((p) => [p.id, p.name]));
    const developmentLog = (world.developmentLog ?? [])
      .filter((d) => d.clubId === club.id)
      .slice(-80)
      .reverse()
      .map((d) => ({
        ...d,
        playerName: playerNameMap.get(d.playerId) ?? d.playerId,
      }));

    return {
      clubId: club.id,
      trainingFacility: club.facilities.training,
      teamPlan,
      coachingMatrix,
      players: squad,
      developmentLog,
    };
  });

  app.put('/api/saves/:saveId/training/team', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    const parsed = teamPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid training plan' });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      world.trainingPlans ??= [];
      let plan = world.trainingPlans.find((t) => t.clubId === meta.userClubId);
      if (plan) {
        plan.focus = parsed.data.focus;
        plan.intensity = parsed.data.intensity;
        plan.updatedDate = world.currentDate;
      } else {
        plan = {
          clubId: meta.userClubId,
          focus: parsed.data.focus,
          intensity: parsed.data.intensity,
          updatedDate: world.currentDate,
        };
        world.trainingPlans.push(plan);
      }
      persistWorldChanges(config.dataDir, safeSaveId, world);
      return { ok: true, teamPlan: plan };
    });
  });

  app.put('/api/saves/:saveId/training/players/:playerId', async (req, reply) => {
    const { saveId, playerId } = req.params as { saveId: string; playerId: string };
    const safeSaveId = assertSafeId(saveId);
    const parsed = playerFocusSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid player focus' });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const player = world.players.find((p) => p.id === playerId && p.clubId === meta.userClubId);
      if (!player) {
        return reply.code(404).send({ error: 'Player not found at your club.' });
      }

      world.playerTrainingFocus ??= [];
      let entry = world.playerTrainingFocus.find((f) => f.playerId === playerId);
      if (entry) {
        entry.focusArea = parsed.data.focusArea;
        entry.targetPosition = parsed.data.targetPosition ?? null;
        entry.updatedDate = world.currentDate;
      } else {
        entry = {
          playerId,
          clubId: meta.userClubId,
          focusArea: parsed.data.focusArea,
          targetPosition: parsed.data.targetPosition ?? null,
          updatedDate: world.currentDate,
        };
        world.playerTrainingFocus.push(entry);
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);
      return { ok: true, focus: entry };
    });
  });

  app.get('/api/saves/:saveId/medical', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const club = world.clubs.find((c) => c.id === meta.userClubId);
    if (!club) return reply.code(404).send({ error: 'Club not found' });

    const plan = getOrDefaultClubTrainingPlan(world, club.id);
    const reports = world.players
      .filter((p) => p.clubId === club.id)
      .map((p) => assessPlayerInjuryRisk(club, p, plan.intensity))
      .sort((a, b) => b.riskScore - a.riskScore || b.injuryDaysRemaining - a.injuryDaysRemaining);

    const medicalStaff = world.staff.filter(
      (s) => s.clubId === club.id && (s.role === 'CHIEF_PHYSIO' || s.role === 'PHYSIO' || s.role === 'FITNESS_COACH'),
    );

    return {
      clubId: club.id,
      medicalFacility: club.facilities.medical,
      staffMedical: club.staffSummary.medical,
      staffSportsScience: club.staffSummary.sportsScience,
      recoveryMultiplier: computeClubRecoveryMultiplier(club),
      trainingIntensity: plan.intensity,
      medicalStaff,
      players: reports,
      criticalCount: reports.filter((r) => r.riskLevel === 'CRITICAL').length,
      injuredCount: reports.filter((r) => r.injuryDaysRemaining > 0 || r.knockSeverity === 2).length,
    };
  });

  app.post('/api/saves/:saveId/medical/players/:playerId/action', async (req, reply) => {
    const { saveId, playerId } = req.params as { saveId: string; playerId: string };
    const safeSaveId = assertSafeId(saveId);
    const parsed = medicalActionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid medical action' });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const res = applyMedicalAction(world, meta.userClubId, playerId, parsed.data.action, {
        days: parsed.data.days,
        enabled: parsed.data.enabled,
      });
      if (res.error) {
        return reply.code(400).send({ error: res.error });
      }
      persistWorldChanges(config.dataDir, safeSaveId, world);
      return { ok: true, report: res.report };
    });
  });
}
