import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  computeBoardRequestCost,
  computeFfpStatus,
  createDefaultManagerState,
  createRng,
  diffIsoDays,
  evaluateBoardRequest,
  persuadeBoardRequest,
  type BoardRequestType,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';

const BOARD_REQUEST_TYPES: readonly BoardRequestType[] = [
  'INCREASE_TRANSFER_BUDGET',
  'INCREASE_WAGE_BUDGET',
  'UPGRADE_TRAINING',
  'UPGRADE_MEDICAL',
  'UPGRADE_YOUTH',
  'EXPAND_STADIUM',
];

const createRequestSchema = z.object({
  requestType: z.enum([
    'INCREASE_TRANSFER_BUDGET',
    'INCREASE_WAGE_BUDGET',
    'UPGRADE_TRAINING',
    'UPGRADE_MEDICAL',
    'UPGRADE_YOUTH',
    'EXPAND_STADIUM',
  ]),
  amountUsd: z.number().finite().positive().max(500_000_000).optional(),
  rationale: z.string().trim().max(400).optional(),
});

/**
 * Registers Milestone 4 Board Vision, Expectations & Requests REST routes.
 */
export function registerBoardRoutes(
  app: FastifyInstance,
  _metaDb: MetaDb,
  config: ServerConfig,
): void {
  app.get('/api/saves/:saveId/board', async (req, reply) => {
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

    const ffp = computeFfpStatus(world, club.id);
    const managerState = world.managerState ?? createDefaultManagerState();
    const expectations = (world.boardExpectations ?? []).filter(
      (e) => e.clubId === club.id && e.seasonYear === world.seasonYear,
    );
    const requests = (world.boardRequests ?? [])
      .filter((r) => r.clubId === club.id)
      .sort((a, b) => b.requestedDate.localeCompare(a.requestedDate));

    const costs: Record<BoardRequestType, number> = {
      INCREASE_TRANSFER_BUDGET: 0,
      INCREASE_WAGE_BUDGET: 0,
      UPGRADE_TRAINING: 0,
      UPGRADE_MEDICAL: 0,
      UPGRADE_YOUTH: 0,
      EXPAND_STADIUM: 0,
    };
    for (const reqType of BOARD_REQUEST_TYPES) {
      costs[reqType] = computeBoardRequestCost(club, reqType);
    }

    return {
      clubId: club.id,
      currentDate: world.currentDate,
      club,
      boardConfidence: club.boardConfidence ?? 70,
      managerState,
      expectations,
      ffp,
      requests,
      costs,
    };
  });

  app.post('/api/saves/:saveId/board/requests', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = createRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid board request payload',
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
      if (world.managerState?.status === 'SACKED') {
        return reply.code(400).send({ error: 'Cannot make board requests while unemployed.' });
      }

      world.boardRequests ??= [];
      world.financeLedger ??= [];

      const ffp = computeFfpStatus(world, club.id);
      const result = evaluateBoardRequest(
        club,
        parsed.data.requestType,
        ffp.status,
        club.boardConfidence ?? 70,
        world.currentDate,
        world.boardRequests,
        parsed.data.amountUsd,
        world.seasonYear,
        parsed.data.rationale,
      );

      world.boardRequests.push(result.request);
      if (result.ledgerEntry) {
        world.financeLedger.push(result.ledgerEntry);
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);

      return {
        ok: true,
        ...result,
        boardConfidence: club.boardConfidence ?? 70,
        club,
      };
    });
  });

  app.post('/api/saves/:saveId/board/requests/:id/persuade', async (req, reply) => {
    const { saveId, id } = req.params as { saveId: string; id: string };
    const safeSaveId = assertSafeId(saveId);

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

      world.boardRequests ??= [];
      world.financeLedger ??= [];

      const idx = world.boardRequests.findIndex(
        (r) => r.id === id && r.clubId === meta.userClubId,
      );
      if (idx === -1) {
        return reply.code(404).send({ error: 'Board request not found' });
      }
      const existing = world.boardRequests[idx];
      if (existing.status !== 'REJECTED') {
        return reply.code(400).send({ error: 'Only rejected requests can be persuaded.' });
      }
      if (existing.persuaded) {
        return reply.code(400).send({ error: 'You have already attempted to persuade the Board on this request.' });
      }

      const daySalt = Math.max(0, diffIsoDays(`${world.seasonYear}-01-01`, world.currentDate));
      const rng = createRng(world.seed + daySalt * 37 + id.length * 19 + idx);

      const result = persuadeBoardRequest(
        existing,
        club,
        club.boardConfidence ?? 70,
        world.currentDate,
        rng,
        world.seasonYear,
      );

      world.boardRequests[idx] = result.request;
      if (result.ledgerEntry) {
        world.financeLedger.push(result.ledgerEntry);
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);

      return {
        ok: true,
        ...result,
        boardConfidence: club.boardConfidence ?? 70,
        club,
      };
    });
  });
}
