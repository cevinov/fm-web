import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  answerPressConference,
  createDefaultClubDelegation,
  createRng,
  delegatePressConference,
  diffIsoDays,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';

const answerPressSchema = z.object({
  answers: z.record(z.string(), z.string()),
});

const mediaDelegationSchema = z.object({
  delegatePress: z.boolean(),
});

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Registers Milestone 4 Media & Press Conference REST routes.
 */
export function registerMediaRoutes(
  app: FastifyInstance,
  _metaDb: MetaDb,
  config: ServerConfig,
): void {
  app.get('/api/saves/:saveId/media/conferences', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const clubMap = new Map(world.clubs.map((c) => [c.id, c]));
    const fixtureMap = new Map(world.fixtures.map((f) => [f.id, f]));

    const delegation = (world.clubDelegation ?? []).find((d) => d.clubId === meta.userClubId);

    const conferences = (world.pressConferences ?? [])
      .filter((pc) => pc.clubId === meta.userClubId)
      .sort((a, b) => {
        if (a.status === 'PENDING' && b.status !== 'PENDING') return -1;
        if (b.status === 'PENDING' && a.status !== 'PENDING') return 1;
        return b.createdDate.localeCompare(a.createdDate);
      })
      .map((pc) => {
        const fx = fixtureMap.get(pc.fixtureId);
        const oppId = fx
          ? fx.homeClubId === meta.userClubId
            ? fx.awayClubId
            : fx.homeClubId
          : null;
        const opp = oppId ? clubMap.get(oppId) : null;
        return {
          ...pc,
          fixtureDate: fx?.date ?? pc.createdDate,
          opponentName: opp?.name ?? oppId ?? null,
          opponentShortName: opp?.shortName ?? null,
          isHome: fx ? fx.homeClubId === meta.userClubId : null,
          homeGoals: fx?.homeGoals ?? null,
          awayGoals: fx?.awayGoals ?? null,
        };
      });

    return {
      clubId: meta.userClubId,
      conferences,
      pendingCount: conferences.filter((c) => c.status === 'PENDING').length,
      mediaHeat: Math.round(world.mediaHeat ?? 20),
      delegatePress: Boolean(delegation?.delegatePress),
    };
  });

  app.post('/api/saves/:saveId/media/conferences/:id/answer', async (req, reply) => {
    const { saveId, id } = req.params as { saveId: string; id: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = answerPressSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid answers payload',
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

      world.pressConferences ??= [];
      world.dynamicsLog ??= [];
      const idx = world.pressConferences.findIndex(
        (pc) => pc.id === id && pc.clubId === meta.userClubId,
      );
      if (idx === -1) {
        return reply.code(404).send({ error: 'Press conference not found' });
      }
      const conf = world.pressConferences[idx];
      if (conf.status !== 'PENDING') {
        return reply.code(400).send({ error: 'This press conference has already been completed.' });
      }

      const res = answerPressConference(
        conf,
        parsed.data.answers,
        club,
        world.players,
        world.managerState,
        world.currentDate,
      );

      world.pressConferences[idx] = res.conference;
      world.mediaHeat = clamp(Math.round((world.mediaHeat ?? 20) + res.mediaHeatDelta), 0, 100);
      if (!world.inbox.some((m) => m.id === res.inboxMessage.id)) {
        world.inbox.unshift(res.inboxMessage);
      }
      world.dynamicsLog.push(res.event);

      persistWorldChanges(config.dataDir, safeSaveId, world);

      return {
        ok: true,
        ...res,
        mediaHeat: world.mediaHeat,
        boardConfidence: club.boardConfidence ?? 70,
      };
    });
  });

  app.post('/api/saves/:saveId/media/conferences/:id/delegate', async (req, reply) => {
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

      world.pressConferences ??= [];
      world.dynamicsLog ??= [];
      const idx = world.pressConferences.findIndex(
        (pc) => pc.id === id && pc.clubId === meta.userClubId,
      );
      if (idx === -1) {
        return reply.code(404).send({ error: 'Press conference not found' });
      }
      const conf = world.pressConferences[idx];
      if (conf.status !== 'PENDING') {
        return reply.code(400).send({ error: 'This press conference has already been completed.' });
      }

      const daySalt = Math.max(0, diffIsoDays(`${world.seasonYear}-01-01`, world.currentDate));
      const rng = createRng(world.seed + daySalt * 23 + id.length * 13);
      const res = delegatePressConference(
        conf,
        club,
        world.players,
        world.staff,
        world.managerState,
        world.currentDate,
        rng,
      );

      world.pressConferences[idx] = res.conference;
      world.mediaHeat = clamp(Math.round((world.mediaHeat ?? 20) + res.mediaHeatDelta), 0, 100);
      if (!world.inbox.some((m) => m.id === res.inboxMessage.id)) {
        world.inbox.unshift(res.inboxMessage);
      }
      world.dynamicsLog.push(res.event);

      persistWorldChanges(config.dataDir, safeSaveId, world);

      return {
        ok: true,
        ...res,
        mediaHeat: world.mediaHeat,
        boardConfidence: club.boardConfidence ?? 70,
      };
    });
  });

  app.put('/api/saves/:saveId/media/delegation', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = mediaDelegationSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid delegation payload',
      });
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
      entry.delegatePress = parsed.data.delegatePress;

      persistWorldChanges(config.dataDir, safeSaveId, world);
      return {
        ok: true,
        delegation: {
          ...entry,
          delegatePress: Boolean(entry.delegatePress),
        },
      };
    });
  });
}
