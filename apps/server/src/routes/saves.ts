import crypto from 'node:crypto';
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  applyPackToWorld,
  createDefaultTactic,
  generateStarterWorld,
  type WorldSnapshot,
} from '@fm-web/engine';
import { generateSafeId } from '../auth/crypto.js';
import type { ServerConfig } from '../config.js';
import {
  createCheckpoint,
  deleteCheckpoint,
  listCheckpoints,
  restoreCheckpoint,
} from '../db/checkpoints.js';
import type { MetaDb } from '../db/meta-db.js';
import { metaSchema, type SaveIndexRow } from '../db/meta-schema.js';
import { assertSafeId, getSavesDir, removeSqliteSidecars, resolveWithinDir } from '../db/paths.js';
import { createSaveDb, deleteSaveFiles, openSaveDb } from '../db/save-db.js';
import { getRestoredSaveSummary, saveDbExists, withSaveLock } from '../db/save-queries.js';
import { loadStoredPack } from './packs.js';

const createSaveSchema = z
  .object({
    name: z.string().trim().min(1, 'Save name is required').max(80),
    managerName: z.string().trim().min(1, 'Manager name is required').max(80),
    clubSlotKey: z.string().trim().min(1).max(64).optional(),
    clubId: z.string().trim().min(1).max(80).optional(),
    packId: z.string().trim().min(1).max(64).optional().nullable(),
    seed: z.number().int().min(1).max(2_147_483_647).optional(),
    seasonYear: z.number().int().min(1990).max(2100).optional(),
    revealAttributes: z.boolean().optional().default(false),
  })
  .refine((v) => Boolean(v.clubSlotKey || v.clubId), {
    message: 'Either clubSlotKey or clubId is required',
  });

const createCheckpointSchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  kind: z.enum(['manual', 'autosave']).optional().default('manual'),
});

export interface RegisterSaveRoutesOptions {
  onSaveMutated?: (saveId: string) => void;
}

/**
 * Registers career save management and checkpoint REST routes (`/api/saves/*`).
 */
export function registerSaveRoutes(
  app: FastifyInstance,
  metaDb: MetaDb,
  config: ServerConfig,
  options: RegisterSaveRoutesOptions = {},
): void {
  app.get('/api/saves', async () => {
    const rows = metaDb.db
      .select()
      .from(metaSchema.saves)
      .orderBy(desc(metaSchema.saves.lastPlayedAt))
      .all();
    return { saves: rows };
  });

  app.post('/api/saves', async (req, reply) => {
    const parsed = createSaveSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid save creation payload',
        issues: parsed.error.issues,
      });
    }

    const input = parsed.data;
    const seed = input.seed ?? crypto.randomInt(1, 2_147_483_647);

    let world: WorldSnapshot;
    let packId: string | null = null;
    let packName: string | null = null;

    if (input.packId) {
      const stored = loadStoredPack(config.dataDir, metaDb, input.packId);
      if (!stored) {
        return reply.code(404).send({ error: `Pack not found: ${input.packId}` });
      }
      packId = stored.meta.id;
      packName = stored.meta.name;
      world = applyPackToWorld(stored.pack, seed).world;
    } else {
      world = generateStarterWorld(seed, input.seasonYear ?? 2025);
    }

    const club = world.clubs.find(
      (c) =>
        !c.isOuterWorld &&
        ((input.clubSlotKey && c.slotKey === input.clubSlotKey) ||
          (input.clubId && c.id === input.clubId)),
    );
    if (!club) {
      return reply.code(400).send({
        error: `Playable club not found for ${input.clubSlotKey ?? input.clubId}`,
      });
    }

    if (!world.tactics[club.id]) {
      const squad = world.players.filter((p) => p.clubId === club.id && p.squadTier !== 'U21');
      world.tactics[club.id] = createDefaultTactic(club.id, squad);
    }
    world.revealAttributes = Boolean(input.revealAttributes);

    const league = world.leagues.find((l) => l.id === club.leagueId);
    world.inbox = [
      {
        id: `inbox-welcome-${club.id}-${world.seasonYear}`,
        date: world.currentDate,
        category: 'BOARD',
        subject: `Welcome to ${club.name}`,
        body: `The board welcomes ${input.managerName} to ${club.name} ahead of the ${world.seasonYear}/${String(world.seasonYear + 1).slice(-2)} ${league?.name ?? 'league'} campaign.`,
        sender: 'Board of Directors',
        read: false,
        relatedClubId: club.id,
      },
      ...world.inbox,
    ];

    const saveId = generateSafeId('save');
    createSaveDb(config.dataDir, saveId, world, club.id, input.managerName);

    const now = Date.now();
    const saveRow: SaveIndexRow = {
      id: saveId,
      name: input.name,
      managerName: input.managerName,
      userClubId: club.id,
      clubName: club.name,
      seasonYear: world.seasonYear,
      currentDate: world.currentDate,
      packId,
      packName,
      createdAt: now,
      updatedAt: now,
      lastPlayedAt: now,
    };

    try {
      metaDb.db.insert(metaSchema.saves).values(saveRow).run();
    } catch (err) {
      deleteSaveFiles(config.dataDir, saveId);
      throw err;
    }

    return reply.code(201).send({
      saveId,
      save: saveRow,
    });
  });

  app.delete('/api/saves/:saveId', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      const existing = metaDb.db
        .select({ id: metaSchema.saves.id })
        .from(metaSchema.saves)
        .where(eq(metaSchema.saves.id, safeSaveId))
        .limit(1)
        .all();

      if (existing.length === 0 && !saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      options.onSaveMutated?.(safeSaveId);
      deleteSaveFiles(config.dataDir, safeSaveId);
      metaDb.db.delete(metaSchema.saves).where(eq(metaSchema.saves.id, safeSaveId)).run();

      return { ok: true, saveId: safeSaveId };
    });
  });

  app.get('/api/saves/:saveId/checkpoints', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }
    return {
      checkpoints: listCheckpoints(config.dataDir, safeSaveId),
    };
  });

  app.post('/api/saves/:saveId/checkpoints', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = createCheckpointSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid checkpoint payload',
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const label =
        parsed.data.label ?? `Manual Checkpoint (${new Date().toISOString().slice(0, 16)})`;
      const checkpoint = await createCheckpoint(
        config.dataDir,
        safeSaveId,
        label,
        parsed.data.kind,
      );

      return reply.code(201).send({ checkpoint });
    });
  });

  app.post('/api/saves/:saveId/checkpoints/:cpId/restore', async (req, reply) => {
    const { saveId, cpId } = req.params as { saveId: string; cpId: string };
    const safeSaveId = assertSafeId(saveId);
    const safeCpId = assertSafeId(cpId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const existingCheckpoints = listCheckpoints(config.dataDir, safeSaveId);
      if (!existingCheckpoints.some((c) => c.id === safeCpId)) {
        return reply.code(404).send({ error: 'Checkpoint not found' });
      }

      options.onSaveMutated?.(safeSaveId);
      await restoreCheckpoint(config.dataDir, safeSaveId, safeCpId);
      const summary = getRestoredSaveSummary(config.dataDir, safeSaveId);
      const now = Date.now();

      metaDb.db
        .update(metaSchema.saves)
        .set({
          seasonYear: summary.seasonYear,
          currentDate: summary.currentDate,
          userClubId: summary.userClubId,
          clubName: summary.clubName,
          managerName: summary.managerName,
          updatedAt: now,
          lastPlayedAt: now,
        })
        .where(eq(metaSchema.saves.id, safeSaveId))
        .run();

      return {
        ok: true,
        saveId: safeSaveId,
        checkpointId: safeCpId,
        currentDate: summary.currentDate,
        seasonYear: summary.seasonYear,
      };
    });
  });

  app.delete('/api/saves/:saveId/checkpoints/:cpId', async (req, reply) => {
    const { saveId, cpId } = req.params as { saveId: string; cpId: string };
    const safeSaveId = assertSafeId(saveId);
    const safeCpId = assertSafeId(cpId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const existingCheckpoints = listCheckpoints(config.dataDir, safeSaveId);
      if (!existingCheckpoints.some((c) => c.id === safeCpId)) {
        return reply.code(404).send({ error: 'Checkpoint not found' });
      }

      deleteCheckpoint(config.dataDir, safeSaveId, safeCpId);
      return { ok: true, saveId: safeSaveId, checkpointId: safeCpId };
    });
  });

  app.get('/api/saves/:saveId/download', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const savesDir = getSavesDir(config.dataDir);
      const tempPath = resolveWithinDir(
        savesDir,
        `${safeSaveId}.download-${crypto.randomBytes(4).toString('hex')}.db`,
      );

      try {
        const saveDb = openSaveDb(config.dataDir, safeSaveId);
        try {
          await saveDb.sqlite.backup(tempPath);
        } finally {
          saveDb.close();
        }
        const bytes = fs.readFileSync(tempPath);
        reply
          .header('Content-Type', 'application/x-sqlite3')
          .header('Content-Disposition', `attachment; filename="${safeSaveId}.db"`)
          .send(bytes);
        return reply;
      } finally {
        fs.rmSync(tempPath, { force: true });
        removeSqliteSidecars(tempPath);
      }
    });
  });
}
