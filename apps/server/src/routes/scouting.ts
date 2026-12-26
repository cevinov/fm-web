import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  POSITION_CODES,
  buildPlayerComparison,
  getBaselineKnowledgePct,
  getKnowledgeForPlayer,
  type PositionCode,
  type ScoutingAssignment,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';
import { stripAndMaskPlayerForApi } from './masking.js';

const positionSchema = z.enum(POSITION_CODES as unknown as [PositionCode, ...PositionCode[]]);

const createAssignmentSchema = z.object({
  scoutStaffId: z.string().trim().min(1).max(160),
  targetType: z.enum(['PLAYER', 'LEAGUE', 'NATION', 'FOCUS']),
  targetId: z.string().trim().min(1).max(160),
  focusPosition: positionSchema.nullable().optional(),
  focusMaxAge: z.number().int().min(15).max(40).nullable().optional(),
});

const settingsSchema = z.object({
  revealAttributes: z.boolean(),
});

/**
 * Registers Milestone 3 Scouting Hub, Fog-of-War Settings & Player Comparison REST routes.
 */
export function registerScoutingRoutes(
  app: FastifyInstance,
  _metaDb: MetaDb,
  config: ServerConfig,
): void {
  app.get('/api/saves/:saveId/scouting', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const clubId = meta.userClubId;

    const scouts = world.staff.filter(
      (s) => s.clubId === clubId && (s.role === 'CHIEF_SCOUT' || s.role === 'SCOUT'),
    );
    const clubMap = new Map(world.clubs.map((c) => [c.id, c]));
    const playerMap = new Map(world.players.map((p) => [p.id, p]));
    const leagueMap = new Map(world.leagues.map((l) => [l.id, l]));

    const assignments = (world.scoutingAssignments ?? [])
      .filter((a) => a.clubId === clubId)
      .map((a) => {
        const scout = scouts.find((s) => s.id === a.scoutStaffId);
        let targetLabel = a.targetId;
        if (a.targetType === 'PLAYER') {
          targetLabel = playerMap.get(a.targetId)?.name ?? a.targetId;
        } else if (a.targetType === 'LEAGUE') {
          targetLabel = leagueMap.get(a.targetId)?.name ?? a.targetId;
        } else if (a.targetType === 'FOCUS') {
          targetLabel = `${a.focusPosition ?? 'Any Pos'} ≤ ${a.focusMaxAge ?? 35}y`;
        }
        return {
          ...a,
          scoutName: scout?.name ?? a.scoutStaffId,
          targetLabel,
        };
      });

    // Known external player reports sorted by knowledge % descending
    const knowledgeEntries = (world.scoutingKnowledge ?? [])
      .filter((k) => k.clubId === clubId)
      .sort((a, b) => b.knowledgePct - a.knowledgePct)
      .slice(0, 60);

    const reports = knowledgeEntries
      .map((k) => {
        const p = playerMap.get(k.playerId);
        if (!p || p.clubId === clubId) return null;
        const view = stripAndMaskPlayerForApi(world, clubId, p);
        const club = clubMap.get(p.clubId);
        return {
          ...view,
          clubName: club?.name ?? 'Free Agent',
          updatedDate: k.updatedDate,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    return {
      clubId,
      revealAttributes: Boolean(world.revealAttributes),
      scouts,
      assignments,
      reports,
      leagues: world.leagues.map((l) => ({ id: l.id, name: l.name, tier: l.tier })),
      nations: world.nations.map((n) => ({ id: n.id, code: n.code, name: n.name })),
    };
  });

  app.post('/api/saves/:saveId/scouting/assignments', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    const parsed = createAssignmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid scouting assignment' });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const input = parsed.data;

      const scout = world.staff.find(
        (s) =>
          s.id === input.scoutStaffId &&
          s.clubId === meta.userClubId &&
          (s.role === 'CHIEF_SCOUT' || s.role === 'SCOUT'),
      );
      if (!scout) {
        return reply.code(400).send({ error: 'Scout not found at your club.' });
      }

      let initialPct = 0;
      if (input.targetType === 'PLAYER') {
        const target = world.players.find((p) => p.id === input.targetId);
        if (!target) {
          return reply.code(404).send({ error: 'Target player not found.' });
        }
        if (target.clubId === meta.userClubId) {
          return reply.code(400).send({ error: 'Your own squad players are already 100% scouted.' });
        }
        initialPct = getKnowledgeForPlayer(world, meta.userClubId, target) || getBaselineKnowledgePct(world, meta.userClubId, target);
      }

      world.scoutingAssignments ??= [];
      // Cancel any previous ACTIVE assignment held by this same scout so scouts stay 1:1
      for (const a of world.scoutingAssignments) {
        if (a.clubId === meta.userClubId && a.scoutStaffId === scout.id && a.status === 'ACTIVE') {
          a.status = 'CANCELLED';
        }
      }

      const assignment: ScoutingAssignment = {
        id: `scout-${crypto.randomBytes(6).toString('hex')}`,
        clubId: meta.userClubId,
        scoutStaffId: scout.id,
        targetType: input.targetType,
        targetId: input.targetId,
        focusPosition: input.focusPosition ?? null,
        focusMaxAge: input.focusMaxAge ?? null,
        knowledgePct: initialPct,
        status: 'ACTIVE',
        startedDate: world.currentDate,
        updatedAt: Date.now(),
      };
      world.scoutingAssignments.push(assignment);

      persistWorldChanges(config.dataDir, safeSaveId, world);
      return reply.code(201).send({ ok: true, assignment });
    });
  });

  app.delete('/api/saves/:saveId/scouting/assignments/:assignmentId', async (req, reply) => {
    const { saveId, assignmentId } = req.params as { saveId: string; assignmentId: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const target = (world.scoutingAssignments ?? []).find(
        (a) => a.id === assignmentId && a.clubId === meta.userClubId,
      );
      if (!target) {
        return reply.code(404).send({ error: 'Scouting assignment not found.' });
      }
      target.status = 'CANCELLED';
      target.updatedAt = Date.now();
      persistWorldChanges(config.dataDir, safeSaveId, world);
      return { ok: true, assignment: target };
    });
  });

  app.put('/api/saves/:saveId/scouting/settings', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid settings payload' });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      world.revealAttributes = parsed.data.revealAttributes;
      persistWorldChanges(config.dataDir, safeSaveId, world);
      return { ok: true, revealAttributes: world.revealAttributes };
    });
  });

  app.get('/api/saves/:saveId/scouting/compare', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const query = req.query as { playerA?: string; playerB?: string } | undefined;
    if (!query?.playerA || !query?.playerB) {
      return reply.code(400).send({ error: 'Both playerA and playerB query parameters are required.' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const comparison = buildPlayerComparison(world, meta.userClubId, query.playerA, query.playerB);
    if (!comparison) {
      return reply.code(404).send({ error: 'One or both players were not found.' });
    }
    return {
      revealAttributes: Boolean(world.revealAttributes),
      ...comparison,
    };
  });
}
