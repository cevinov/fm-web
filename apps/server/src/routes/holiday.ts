import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { createRng, runHolidayMode } from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import { createCheckpoint } from '../db/checkpoints.js';
import type { MetaDb } from '../db/meta-db.js';
import { metaSchema } from '../db/meta-schema.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';

export interface RegisterHolidayRoutesOptions {
  onSaveMutated?: (saveId: string) => void;
}

const holidayBodySchema = z
  .object({
    mode: z.enum(['NEXT_MATCH', '1_WEEK', '1_MONTH', 'END_OF_SEASON', 'UNTIL_DATE']),
    untilDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'untilDate must be formatted as YYYY-MM-DD')
      .optional(),
    stopOnTransferOffer: z.boolean().optional().default(false),
    stopOnCriticalInjury: z.boolean().optional().default(false),
    stopOnUltimatumOrSacked: z.boolean().optional().default(true),
  })
  .refine((data) => data.mode !== 'UNTIL_DATE' || Boolean(data.untilDate), {
    message: 'untilDate is required when mode is UNTIL_DATE',
    path: ['untilDate'],
  });

function hashSeedKey(seed: number, key: string): number {
  let h = (2166136261 ^ (seed >>> 0)) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h === 0 ? 1 : h;
}

/**
 * Registers Milestone 5 Holiday Mode REST route (`POST /api/saves/:saveId/holiday`).
 */
export function registerHolidayRoutes(
  app: FastifyInstance,
  metaDb: MetaDb,
  config: ServerConfig,
  options: RegisterHolidayRoutesOptions = {},
): void {
  app.post('/api/saves/:saveId/holiday', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = holidayBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid holiday mode payload',
        issues: parsed.error.issues,
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const startDate = world.currentDate;

      const rngSeed = hashSeedKey(
        world.seed,
        `holiday:${startDate}:${parsed.data.mode}:${parsed.data.untilDate ?? ''}`,
      );
      const result = runHolidayMode(
        world,
        {
          mode: parsed.data.mode,
          userClubId: meta.userClubId,
          untilDate: parsed.data.untilDate,
          stopOnTransferOffer: parsed.data.stopOnTransferOffer,
          stopOnCriticalInjury: parsed.data.stopOnCriticalInjury,
          stopOnUltimatumOrSacked: parsed.data.stopOnUltimatumOrSacked,
        },
        createRng(rngSeed),
      );

      persistWorldChanges(config.dataDir, safeSaveId, result.world);

      const now = Date.now();
      metaDb.db
        .update(metaSchema.saves)
        .set({
          seasonYear: result.world.seasonYear,
          currentDate: result.world.currentDate,
          updatedAt: now,
          lastPlayedAt: now,
        })
        .where(eq(metaSchema.saves.id, safeSaveId))
        .run();

      await createCheckpoint(
        config.dataDir,
        safeSaveId,
        `Holiday: ${startDate} -> ${result.stopDate}`,
        'autosave',
      );

      options.onSaveMutated?.(safeSaveId);

      const seasonComplete =
        result.stoppedReason === 'SEASON_COMPLETE' ||
        (result.world.fixtures.length > 0 &&
          result.world.fixtures.every((f) => f.status === 'PLAYED'));

      return {
        ok: true,
        daysAdvanced: result.daysAdvanced,
        matchesPlayed: result.matchesPlayed,
        won: result.won,
        drawn: result.drawn,
        lost: result.lost,
        stoppedReason: result.stoppedReason,
        stopDate: result.stopDate,
        currentDate: result.world.currentDate,
        seasonComplete,
      };
    });
  });
}
