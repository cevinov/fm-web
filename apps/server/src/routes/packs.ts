import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  applyPackToWorld,
  generateStarterWorld,
  parseEaFcCsvToPack,
  validateFmPack,
  type Club,
  type FmPackV1,
  type League,
  type Nation,
  type WorldSnapshot,
} from '@fm-web/engine';
import { generateSafeId } from '../auth/crypto.js';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { metaSchema, type PackIndexRow } from '../db/meta-schema.js';
import { assertSafeId, getPackFilePath, getPacksDir, resolveWithinDir } from '../db/paths.js';

export interface PlayableClubSummary {
  id: string;
  slotKey: string;
  name: string;
  shortName: string;
  nationId: string;
  leagueId: string;
  primaryColor: string;
  secondaryColor: string;
  reputation: number;
  stadiumName: string;
  stadiumCapacity: number;
  transferBudgetUsd: number;
  wageBudgetWeeklyUsd: number;
  squadSize: number;
}

export interface WorldClubsPreview {
  nations: Nation[];
  leagues: League[];
  clubs: PlayableClubSummary[];
}

let cachedStarterPreview: WorldClubsPreview | null = null;

function buildPlayableClubsPreview(world: WorldSnapshot): WorldClubsPreview {
  const squadCounts = new Map<string, number>();
  for (const player of world.players) {
    squadCounts.set(player.clubId, (squadCounts.get(player.clubId) ?? 0) + 1);
  }

  const clubs: PlayableClubSummary[] = world.clubs
    .filter((c: Club) => !c.isOuterWorld)
    .map((c: Club) => ({
      id: c.id,
      slotKey: c.slotKey,
      name: c.name,
      shortName: c.shortName,
      nationId: c.nationId,
      leagueId: c.leagueId,
      primaryColor: c.primaryColor,
      secondaryColor: c.secondaryColor,
      reputation: c.reputation,
      stadiumName: c.stadiumName,
      stadiumCapacity: c.stadiumCapacity,
      transferBudgetUsd: c.transferBudgetUsd,
      wageBudgetWeeklyUsd: c.wageBudgetWeeklyUsd,
      squadSize: squadCounts.get(c.id) ?? 0,
    }));

  return {
    nations: world.nations,
    leagues: world.leagues,
    clubs,
  };
}

function getStarterWorldPreview(): WorldClubsPreview {
  if (!cachedStarterPreview) {
    cachedStarterPreview = buildPlayableClubsPreview(generateStarterWorld(1, 2025));
  }
  return cachedStarterPreview;
}

/**
 * Loads and validates a persisted pack file from `data/packs/` alongside its `meta.db` row.
 */
export function loadStoredPack(
  dataDir: string,
  metaDb: MetaDb,
  packId: string,
): { meta: PackIndexRow; pack: FmPackV1 } | null {
  const safePackId = assertSafeId(packId);
  const rows = metaDb.db
    .select()
    .from(metaSchema.packs)
    .where(eq(metaSchema.packs.id, safePackId))
    .limit(1)
    .all();

  if (rows.length === 0) {
    return null;
  }

  const packPath = getPackFilePath(dataDir, safePackId, 'json');
  if (!fs.existsSync(packPath)) {
    return null;
  }

  const raw = JSON.parse(fs.readFileSync(packPath, 'utf8')) as unknown;
  const validation = validateFmPack(raw);
  if (!validation.valid || !validation.pack) {
    throw new Error(`Stored pack ${safePackId} failed validation: ${validation.errors.join('; ')}`);
  }

  return {
    meta: rows[0],
    pack: validation.pack,
  };
}

function writePackFileAtomic(dataDir: string, packId: string, pack: FmPackV1): string {
  const targetPath = getPackFilePath(dataDir, packId, 'json');
  const packsDir = getPacksDir(dataDir);
  fs.mkdirSync(packsDir, { recursive: true });
  const tmpPath = resolveWithinDir(
    packsDir,
    `${packId}.tmp-${crypto.randomBytes(4).toString('hex')}.json`,
  );
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(pack), 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    throw err;
  }
  return path.basename(targetPath);
}

const jsonPackEnvelopeSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  seasonYear: z.coerce.number().int().min(1990).max(2100).optional(),
  format: z.enum(['auto', 'eafc-csv', 'fm-pack-v1']).optional(),
  csvText: z.string().optional(),
  pack: z.unknown().optional(),
});

interface ParsedUploadPayload {
  kind: 'csv' | 'json';
  rawText?: string;
  rawJson?: unknown;
  name?: string;
  seasonYear?: number;
  fileNameBase?: string;
}

async function extractUploadPayload(req: FastifyRequest): Promise<ParsedUploadPayload> {
  if (req.isMultipart()) {
    const fields: Record<string, string> = {};
    let fileBuffer: Buffer | null = null;
    let fileName = '';
    let mimeType = '';

    for await (const part of req.parts()) {
      if (part.type === 'file') {
        if (fileBuffer !== null) {
          part.file.resume();
          continue;
        }
        fileBuffer = await part.toBuffer();
        fileName = part.filename || '';
        mimeType = part.mimetype || '';
      } else {
        fields[part.fieldname] = String(part.value ?? '');
      }
    }

    const name = fields.name?.trim() || undefined;
    const seasonYearRaw = fields.seasonYear ? Number.parseInt(fields.seasonYear, 10) : undefined;
    const seasonYear =
      seasonYearRaw !== undefined && Number.isFinite(seasonYearRaw) ? seasonYearRaw : undefined;
    const requestedFormat = fields.format?.trim().toLowerCase();
    const fileNameBase = fileName ? path.basename(fileName, path.extname(fileName)) : undefined;

    if (fileBuffer !== null) {
      const text = fileBuffer.toString('utf8');
      const stripped = text.startsWith('\uFEFF') ? text.slice(1).trimStart() : text.trimStart();
      const looksCsv =
        requestedFormat === 'eafc-csv' ||
        (requestedFormat !== 'fm-pack-v1' &&
          (fileName.toLowerCase().endsWith('.csv') ||
            mimeType.includes('csv') ||
            (!fileName.toLowerCase().endsWith('.json') && !stripped.startsWith('{'))));

      if (looksCsv) {
        return { kind: 'csv', rawText: text, name, seasonYear, fileNameBase };
      }
      return { kind: 'json', rawText: text, name, seasonYear, fileNameBase };
    }

    if (typeof fields.csvText === 'string' && fields.csvText.trim()) {
      return { kind: 'csv', rawText: fields.csvText, name, seasonYear, fileNameBase };
    }
    if (typeof fields.pack === 'string' && fields.pack.trim()) {
      return { kind: 'json', rawText: fields.pack, name, seasonYear, fileNameBase };
    }
    throw new Error('Multipart upload must include a CSV or JSON pack file.');
  }

  if (typeof req.body === 'string') {
    const trimmed = req.body.startsWith('\uFEFF')
      ? req.body.slice(1).trimStart()
      : req.body.trimStart();
    return {
      kind: trimmed.startsWith('{') ? 'json' : 'csv',
      rawText: req.body,
    };
  }

  const bodyObj = req.body as Record<string, unknown> | undefined;
  if (bodyObj && typeof bodyObj === 'object' && !Array.isArray(bodyObj)) {
    if (bodyObj.schemaVersion === 'fm-pack-v1') {
      return {
        kind: 'json',
        rawJson: bodyObj,
      };
    }

    const parsed = jsonPackEnvelopeSchema.safeParse(bodyObj);
    if (parsed.success) {
      if (typeof parsed.data.csvText === 'string') {
        return {
          kind: 'csv',
          rawText: parsed.data.csvText,
          name: parsed.data.name,
          seasonYear: parsed.data.seasonYear,
        };
      }
      if (parsed.data.pack !== undefined) {
        return {
          kind: 'json',
          rawJson: parsed.data.pack,
          name: parsed.data.name,
          seasonYear: parsed.data.seasonYear,
        };
      }
    }

    return { kind: 'json', rawJson: bodyObj };
  }

  throw new Error('Unsupported pack upload payload.');
}

/**
 * Registers real-world data pack routes (`/api/packs/*` and `/api/world/clubs`).
 */
export function registerPackRoutes(
  app: FastifyInstance,
  metaDb: MetaDb,
  config: ServerConfig,
): void {
  app.get('/api/world/clubs', async (req, reply) => {
    const query = req.query as { packId?: string } | undefined;
    const rawPackId = typeof query?.packId === 'string' ? query.packId.trim() : '';

    if (!rawPackId) {
      return {
        packId: null,
        packName: null,
        seasonYear: 2025,
        ...getStarterWorldPreview(),
      };
    }

    const stored = loadStoredPack(config.dataDir, metaDb, rawPackId);
    if (!stored) {
      return reply.code(404).send({ error: `Pack not found: ${rawPackId}` });
    }

    const { world } = applyPackToWorld(stored.pack, 1);
    return {
      packId: stored.meta.id,
      packName: stored.meta.name,
      seasonYear: stored.pack.seasonYear,
      ...buildPlayableClubsPreview(world),
    };
  });

  app.get('/api/packs', async () => {
    const rows = metaDb.db
      .select()
      .from(metaSchema.packs)
      .orderBy(desc(metaSchema.packs.createdAt))
      .all();
    return { packs: rows };
  });

  app.get('/api/packs/:packId', async (req, reply) => {
    const { packId } = req.params as { packId: string };
    const stored = loadStoredPack(config.dataDir, metaDb, packId);
    if (!stored) {
      return reply.code(404).send({ error: 'Pack not found' });
    }
    return {
      pack: stored.meta,
      schemaVersion: stored.pack.schemaVersion,
      source: stored.pack.source,
      clubCount: stored.meta.clubCount,
      playerCount: stored.meta.playerCount,
    };
  });

  app.get('/api/packs/:packId/clubs', async (req, reply) => {
    const { packId } = req.params as { packId: string };
    const stored = loadStoredPack(config.dataDir, metaDb, packId);
    if (!stored) {
      return reply.code(404).send({ error: 'Pack not found' });
    }
    const { world, warnings } = applyPackToWorld(stored.pack, 1);
    return {
      pack: stored.meta,
      warnings,
      ...buildPlayableClubsPreview(world),
    };
  });

  app.post('/api/packs', async (req, reply) => {
    let payload: ParsedUploadPayload;
    try {
      payload = await extractUploadPayload(req);
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Invalid pack upload payload',
      });
    }

    let finalPack: FmPackV1;
    let warnings: string[] = [];
    let stats: { clubsParsed: number; playersParsed: number; rowsSkipped: number };

    if (payload.kind === 'csv') {
      const packName = payload.name || payload.fileNameBase || 'EA FC Real-World Pack';
      const seasonYear = payload.seasonYear ?? 2025;
      if (seasonYear < 1990 || seasonYear > 2100 || !Number.isInteger(seasonYear)) {
        return reply.code(400).send({
          error: 'seasonYear must be an integer between 1990 and 2100.',
        });
      }

      const imported = parseEaFcCsvToPack(payload.rawText ?? '', packName, seasonYear);
      if (!imported.pack || imported.errors.length > 0) {
        return reply.code(400).send({
          error: imported.errors.join('; ') || 'Failed to parse EA FC CSV pack.',
          errors: imported.errors,
          warnings: imported.warnings,
          stats: imported.stats,
        });
      }

      const validation = validateFmPack(imported.pack);
      if (!validation.valid || !validation.pack) {
        return reply.code(400).send({
          error: validation.errors.join('; '),
          errors: validation.errors,
          warnings: [...imported.warnings, ...validation.warnings],
          stats: imported.stats,
        });
      }

      finalPack = validation.pack;
      warnings = [...imported.warnings, ...validation.warnings];
      stats = imported.stats ?? {
        clubsParsed: finalPack.clubs.length,
        playersParsed: finalPack.players.length,
        rowsSkipped: 0,
      };
    } else {
      let parsedJson = payload.rawJson;
      if (parsedJson === undefined && payload.rawText !== undefined) {
        try {
          const cleanText = payload.rawText.startsWith('\uFEFF')
            ? payload.rawText.slice(1)
            : payload.rawText;
          parsedJson = JSON.parse(cleanText) as unknown;
        } catch {
          return reply.code(400).send({ error: 'Invalid JSON pack file.' });
        }
      }

      if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
        const cloned = { ...(parsedJson as Record<string, unknown>) };
        if (payload.name) cloned.name = payload.name;
        if (payload.seasonYear !== undefined) cloned.seasonYear = payload.seasonYear;
        parsedJson = cloned;
      }

      const validation = validateFmPack(parsedJson);
      if (!validation.valid || !validation.pack) {
        return reply.code(400).send({
          error: validation.errors.join('; ') || 'Invalid fm-pack-v1 payload.',
          errors: validation.errors,
          warnings: validation.warnings,
        });
      }

      finalPack = validation.pack;
      warnings = validation.warnings;
      stats = {
        clubsParsed: finalPack.clubs.length || (finalPack.clubOverrides?.length ?? 0),
        playersParsed: finalPack.players.length + (finalPack.sparsePlayers?.length ?? 0),
        rowsSkipped: 0,
      };
    }

    const packId = generateSafeId('pack');
    const packToPersist: FmPackV1 = { ...finalPack, id: packId };
    const fileName = writePackFileAtomic(config.dataDir, packId, packToPersist);
    const now = Date.now();

    const row: PackIndexRow = {
      id: packId,
      name: packToPersist.name,
      format: packToPersist.source,
      version: packToPersist.schemaVersion,
      seasonYear: packToPersist.seasonYear,
      clubCount: stats.clubsParsed,
      playerCount: stats.playersParsed,
      warningsCount: warnings.length,
      fileName,
      createdAt: now,
    };

    try {
      metaDb.db.insert(metaSchema.packs).values(row).run();
    } catch (err) {
      fs.rmSync(getPackFilePath(config.dataDir, packId, 'json'), { force: true });
      throw err;
    }

    return reply.code(201).send({
      packId,
      pack: row,
      warnings,
      stats,
    });
  });

  app.delete('/api/packs/:packId', async (req, reply) => {
    const { packId } = req.params as { packId: string };
    const safePackId = assertSafeId(packId);

    const existing = metaDb.db
      .select({ id: metaSchema.packs.id })
      .from(metaSchema.packs)
      .where(eq(metaSchema.packs.id, safePackId))
      .limit(1)
      .all();

    const filePath = getPackFilePath(config.dataDir, safePackId, 'json');
    if (existing.length === 0 && !fs.existsSync(filePath)) {
      return reply.code(404).send({ error: 'Pack not found' });
    }

    fs.rmSync(filePath, { force: true });
    metaDb.db.delete(metaSchema.packs).where(eq(metaSchema.packs.id, safePackId)).run();

    return { ok: true, packId: safePackId };
  });
}
