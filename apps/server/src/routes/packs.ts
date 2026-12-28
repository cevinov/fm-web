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
import {
  fetchSafeRemoteBuffer,
  RemoteFetchError,
  type DnsLookupFn,
} from '../packs/remote-fetch.js';
import { extractCsvFromZip, isZipBuffer, ZipExtractError } from '../packs/zip-extract.js';

export interface RegisterPackRoutesDeps {
  remoteFetchFn?: typeof fetch;
  remoteLookupFn?: DnsLookupFn;
}

const KAGGLE_USER_SETTING_KEY = 'kaggle_username';
const KAGGLE_KEY_SETTING_KEY = 'kaggle_key';
const KAGGLE_SLUG_RE = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;

const kaggleCredentialsSchema = z.object({
  username: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .refine((v) => !/[:\r\n\0]/.test(v), 'Kaggle username cannot contain ":" or control characters.'),
  key: z
    .string()
    .trim()
    .min(1)
    .max(512)
    .refine((v) => !/[\r\n\0]/.test(v), 'Kaggle API key cannot contain control characters.'),
});

const putKaggleSettingsSchema = z.union([
  z.object({
    kaggleJson: z.string().min(2).max(16_384),
  }),
  kaggleCredentialsSchema,
]);

const syncKaggleSchema = z.object({
  datasetSlug: z.string().trim().min(3).max(200),
  name: z.string().trim().min(1).max(120).optional(),
  seasonYear: z.coerce.number().int().min(1990).max(2100).optional(),
  csvFileName: z.string().trim().min(1).max(255).optional(),
});

const syncUrlSchema = z.object({
  url: z.string().trim().min(8).max(2048),
  name: z.string().trim().min(1).max(120).optional(),
  seasonYear: z.coerce.number().int().min(1990).max(2100).optional(),
  csvFileName: z.string().trim().min(1).max(255).optional(),
});

function isValidKaggleSlug(slug: string): boolean {
  if (!KAGGLE_SLUG_RE.test(slug)) return false;
  const [owner, dataset] = slug.split('/');
  if (!owner || !dataset) return false;
  if (owner === '.' || owner === '..' || dataset === '.' || dataset === '..') return false;
  if (owner.includes('..') || dataset.includes('..')) return false;
  return true;
}

function readSetting(metaDb: MetaDb, key: string): string | null {
  const rows = metaDb.db
    .select({ value: metaSchema.settings.value })
    .from(metaSchema.settings)
    .where(eq(metaSchema.settings.key, key))
    .limit(1)
    .all();
  return rows[0]?.value ?? null;
}

function upsertSetting(metaDb: MetaDb, key: string, value: string): void {
  const now = Date.now();
  metaDb.sqlite
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .run(key, value, now);
}

function getKaggleCredentials(metaDb: MetaDb): {
  configured: boolean;
  source: 'db' | 'env' | 'none';
  username: string | null;
  key: string | null;
} {
  const dbUser = readSetting(metaDb, KAGGLE_USER_SETTING_KEY);
  const dbKey = readSetting(metaDb, KAGGLE_KEY_SETTING_KEY);
  if (dbUser && dbKey) {
    return { configured: true, source: 'db', username: dbUser, key: dbKey };
  }
  const envUser = process.env.KAGGLE_USERNAME?.trim() || null;
  const envKey = process.env.KAGGLE_KEY?.trim() || null;
  if (envUser && envKey) {
    return { configured: true, source: 'env', username: envUser, key: envKey };
  }
  return { configured: false, source: 'none', username: null, key: null };
}

function persistParsedPack(
  metaDb: MetaDb,
  dataDir: string,
  finalPack: FmPackV1,
  warnings: string[],
  stats: { clubsParsed: number; playersParsed: number; rowsSkipped: number },
): { packId: string; pack: PackIndexRow } {
  const packId = generateSafeId('pack');
  const packToPersist: FmPackV1 = { ...finalPack, id: packId };
  const fileName = writePackFileAtomic(dataDir, packId, packToPersist);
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
    fs.rmSync(getPackFilePath(dataDir, packId, 'json'), { force: true });
    throw err;
  }

  return { packId, pack: row };
}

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
  format: z.enum(['auto', 'eafc-csv', 'fm-pack-v1', 'csv', 'json']).optional(),
  csvText: z.string().optional(),
  content: z.string().optional(),
  pack: z.unknown().optional(),
});

const SAFE_ASSET_FILENAME_RE = /^[a-zA-Z0-9._-]+\.(png|webp|svg)$/i;

function decodeHtmlEntitiesForSchemeCheck(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);?/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function isDangerousUri(rawValue: string): boolean {
  const normalized = decodeHtmlEntitiesForSchemeCheck(rawValue)
    .replace(/[\u0000-\u0020]+/g, '')
    .toLowerCase();
  return (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:text/html') ||
    normalized.startsWith('data:application/')
  );
}

/**
 * Strips active scripting vectors (`<script>`, `<foreignObject>`, `<iframe>`, `<object>`,
 * `<embed>`, `on*=` event handlers, and `javascript:`/`vbscript:`/`data:text/html` URIs)
 * from SVG asset files before serving.
 */
export function sanitizeSvg(rawSvg: string): string {
  let clean = rawSvg;

  // Strip dangerous elements (paired and self-closing)
  const dangerousTags = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'applet'];
  for (const tag of dangerousTags) {
    const pairedRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    const singleRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    clean = clean.replace(pairedRe, '').replace(singleRe, '');
  }

  // Strip inline event handler attributes (onload=, onclick=, onerror=, etc.)
  clean = clean.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip dangerous href / xlink:href / src URIs
  clean = clean.replace(
    /\s+(?:xlink:)?(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (match, dQuote?: string, sQuote?: string, bare?: string) => {
      const val = dQuote ?? sQuote ?? bare ?? '';
      return isDangerousUri(val) ? '' : match;
    },
  );

  // Strip dangerous javascript: / vbscript: references inside style attributes or <style>
  clean = clean.replace(/javascript\s*:/gi, 'blocked:').replace(/vbscript\s*:/gi, 'blocked:');

  return clean;
}

function summarizePackForPreview(pack: FmPackV1): {
  clubCount: number;
  playerCount: number;
  nations: string[];
  sampleClubs: Array<{
    name: string;
    shortName?: string;
    leagueSlotKey?: string;
    slotKey?: string;
    playerCount: number;
  }>;
} {
  const clubPlayerCounts = new Map<string, number>();
  for (const p of pack.players) {
    const key = p.clubSlotKey || p.clubName;
    clubPlayerCounts.set(key, (clubPlayerCounts.get(key) ?? 0) + 1);
  }
  for (const sp of pack.sparsePlayers ?? []) {
    clubPlayerCounts.set(sp.clubId, (clubPlayerCounts.get(sp.clubId) ?? 0) + 1);
  }

  const nationSet = new Set<string>();
  const addNationFromKey = (key?: string): void => {
    if (!key) return;
    const prefix = key.split('-')[0]?.trim();
    if (prefix && /^[a-zA-Z]{2,4}$/.test(prefix)) {
      nationSet.add(prefix.toUpperCase());
    }
  };

  for (const c of pack.clubs) {
    addNationFromKey(c.leagueSlotKey);
    addNationFromKey(c.slotKey);
  }
  for (const ov of pack.clubOverrides ?? []) {
    addNationFromKey(ov.leagueSlotKey);
    addNationFromKey(ov.slotKey);
  }
  if (nationSet.size === 0) {
    for (const p of pack.players) {
      if (p.nationality?.trim()) {
        nationSet.add(p.nationality.trim());
      }
    }
  }

  const sampleClubs =
    pack.clubs.length > 0
      ? pack.clubs.slice(0, 10).map((c) => ({
          name: c.name,
          ...(c.shortName ? { shortName: c.shortName } : {}),
          leagueSlotKey: c.leagueSlotKey,
          ...(c.slotKey ? { slotKey: c.slotKey } : {}),
          playerCount:
            (c.slotKey ? clubPlayerCounts.get(c.slotKey) : undefined) ??
            clubPlayerCounts.get(c.name) ??
            0,
        }))
      : (pack.clubOverrides ?? []).slice(0, 10).map((ov) => ({
          name: ov.name ?? ov.slotKey,
          ...(ov.shortName ? { shortName: ov.shortName } : {}),
          ...(ov.leagueSlotKey ? { leagueSlotKey: ov.leagueSlotKey } : {}),
          slotKey: ov.slotKey,
          playerCount:
            clubPlayerCounts.get(ov.slotKey) ??
            (ov.name ? clubPlayerCounts.get(ov.name) ?? 0 : 0),
        }));

  return {
    clubCount: pack.clubs.length || (pack.clubOverrides?.length ?? 0),
    playerCount: pack.players.length + (pack.sparsePlayers?.length ?? 0),
    nations: Array.from(nationSet).sort(),
    sampleClubs,
  };
}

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
        requestedFormat === 'csv' ||
        (requestedFormat !== 'fm-pack-v1' &&
          requestedFormat !== 'json' &&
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
    if (typeof fields.content === 'string' && fields.content.trim()) {
      const stripped = fields.content.startsWith('\uFEFF')
        ? fields.content.slice(1).trimStart()
        : fields.content.trimStart();
      const isCsv =
        requestedFormat === 'csv' ||
        requestedFormat === 'eafc-csv' ||
        (requestedFormat !== 'json' && requestedFormat !== 'fm-pack-v1' && !stripped.startsWith('{'));
      return {
        kind: isCsv ? 'csv' : 'json',
        rawText: fields.content,
        name,
        seasonYear,
        fileNameBase,
      };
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
      if (typeof parsed.data.content === 'string') {
        const trimmed = parsed.data.content.startsWith('\uFEFF')
          ? parsed.data.content.slice(1).trimStart()
          : parsed.data.content.trimStart();
        const isCsv =
          parsed.data.format === 'csv' ||
          parsed.data.format === 'eafc-csv' ||
          (parsed.data.format !== 'json' &&
            parsed.data.format !== 'fm-pack-v1' &&
            !trimmed.startsWith('{'));
        return {
          kind: isCsv ? 'csv' : 'json',
          rawText: parsed.data.content,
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
  deps: RegisterPackRoutesDeps = {},
): void {
  app.get('/api/settings/kaggle', async () => {
    const creds = getKaggleCredentials(metaDb);
    return {
      configured: creds.configured,
      source: creds.source,
      username: creds.username,
    };
  });

  app.put('/api/settings/kaggle', async (req, reply) => {
    const parsed = putKaggleSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Provide either { username, key } or valid { kaggleJson }.',
      });
    }

    let username: string;
    let key: string;

    if ('kaggleJson' in parsed.data) {
      let rawObj: unknown;
      try {
        rawObj = JSON.parse(parsed.data.kaggleJson);
      } catch {
        return reply.code(400).send({ error: 'Invalid kaggle.json: must be valid JSON.' });
      }
      const checked = kaggleCredentialsSchema.safeParse(rawObj);
      if (!checked.success) {
        return reply.code(400).send({
          error:
            checked.error.issues[0]?.message ||
            'kaggle.json must contain valid non-empty "username" and "key" string fields.',
        });
      }
      username = checked.data.username;
      key = checked.data.key;
    } else {
      username = parsed.data.username;
      key = parsed.data.key;
    }

    const saveCredsTx = metaDb.sqlite.transaction(() => {
      upsertSetting(metaDb, KAGGLE_USER_SETTING_KEY, username);
      upsertSetting(metaDb, KAGGLE_KEY_SETTING_KEY, key);
    });
    saveCredsTx();

    return {
      configured: true,
      source: 'db' as const,
      username,
    };
  });

  app.delete('/api/settings/kaggle', async () => {
    const deleteCredsTx = metaDb.sqlite.transaction(() => {
      metaDb.db
        .delete(metaSchema.settings)
        .where(eq(metaSchema.settings.key, KAGGLE_USER_SETTING_KEY))
        .run();
      metaDb.db
        .delete(metaSchema.settings)
        .where(eq(metaSchema.settings.key, KAGGLE_KEY_SETTING_KEY))
        .run();
    });
    deleteCredsTx();

    const creds = getKaggleCredentials(metaDb);
    return {
      configured: creds.configured,
      source: creds.source,
      username: creds.username,
    };
  });

  app.post('/api/packs/sync/kaggle', async (req, reply) => {
    const parsed = syncKaggleSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid Kaggle sync request payload.' });
    }

    const { datasetSlug, csvFileName } = parsed.data;
    if (!isValidKaggleSlug(datasetSlug)) {
      return reply.code(400).send({
        error: 'Invalid Kaggle dataset slug. Expected format "owner/dataset-name".',
      });
    }

    const creds = getKaggleCredentials(metaDb);
    if (!creds.configured || !creds.username || !creds.key) {
      return reply.code(400).send({
        error: 'Kaggle API credentials are not configured. Save your Kaggle username & API key first.',
      });
    }

    const [owner, dataset] = datasetSlug.split('/');
    const downloadUrl = `https://www.kaggle.com/api/v1/datasets/download/${encodeURIComponent(owner)}/${encodeURIComponent(dataset)}`;
    const basicToken = Buffer.from(`${creds.username}:${creds.key}`, 'utf8').toString('base64');

    let fetched: { buffer: Buffer; contentType: string; finalUrl: string };
    try {
      fetched = await fetchSafeRemoteBuffer(downloadUrl, {
        headers: { Authorization: `Basic ${basicToken}` },
        fetchFn: deps.remoteFetchFn,
        lookupFn: deps.remoteLookupFn,
      });
    } catch (err) {
      if (err instanceof RemoteFetchError) {
        const msg =
          err.statusCode === 401
            ? `${err.message} Verify your Kaggle username & API key.`
            : err.message;
        return reply.code(err.statusCode).send({ error: msg });
      }
      throw err;
    }

    let csvText: string;
    let sourceFileName: string;
    let availableCsvFiles: string[] = [];

    try {
      if (isZipBuffer(fetched.buffer)) {
        const extracted = extractCsvFromZip(fetched.buffer, csvFileName);
        csvText = extracted.csvText;
        sourceFileName = extracted.fileName;
        availableCsvFiles = extracted.availableCsvFiles;
      } else {
        csvText = fetched.buffer.toString('utf8');
        sourceFileName = `${dataset}.csv`;
        availableCsvFiles = [sourceFileName];
      }
    } catch (err) {
      if (err instanceof ZipExtractError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }

    const seasonYear = parsed.data.seasonYear ?? 2026;
    const packName = parsed.data.name ?? datasetSlug;
    const imported = parseEaFcCsvToPack(csvText, packName, seasonYear);
    if (imported.errors.length > 0 || !imported.pack) {
      return reply.code(400).send({
        error: imported.errors.join('; ') || 'Failed to parse Kaggle CSV dataset.',
        errors: imported.errors,
        warnings: imported.warnings,
        sourceFileName,
        availableCsvFiles,
      });
    }

    const validation = validateFmPack(imported.pack);
    if (!validation.valid || !validation.pack) {
      return reply.code(400).send({
        error: validation.errors.join('; ') || 'Parsed Kaggle pack failed schema validation.',
        errors: validation.errors,
        warnings: [...imported.warnings, ...validation.warnings],
        sourceFileName,
        availableCsvFiles,
      });
    }

    const warnings = [...imported.warnings, ...validation.warnings];
    const stats = imported.stats ?? {
      clubsParsed: validation.pack.clubs.length,
      playersParsed: validation.pack.players.length,
      rowsSkipped: 0,
    };
    const { packId, pack } = persistParsedPack(
      metaDb,
      config.dataDir,
      validation.pack,
      warnings,
      stats,
    );

    return reply.code(201).send({
      packId,
      pack,
      warnings,
      stats,
      sourceFileName,
      availableCsvFiles,
    });
  });

  app.post('/api/packs/sync/url', async (req, reply) => {
    const parsed = syncUrlSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid URL sync request payload.' });
    }

    let fetched: { buffer: Buffer; contentType: string; finalUrl: string };
    try {
      fetched = await fetchSafeRemoteBuffer(parsed.data.url, {
        fetchFn: deps.remoteFetchFn,
        lookupFn: deps.remoteLookupFn,
      });
    } catch (err) {
      if (err instanceof RemoteFetchError) {
        const msg =
          err.statusCode === 401
            ? `${err.message} Verify your Kaggle username & API key.`
            : err.message;
        return reply.code(err.statusCode).send({ error: msg });
      }
      throw err;
    }

    const urlBaseName = path.posix.basename(new URL(fetched.finalUrl).pathname) || 'remote-pack.csv';
    let csvText: string | null = null;
    let jsonObj: unknown | null = null;
    let sourceFileName = urlBaseName;
    let availableCsvFiles: string[] = [];

    try {
      if (isZipBuffer(fetched.buffer)) {
        const extracted = extractCsvFromZip(fetched.buffer, parsed.data.csvFileName);
        csvText = extracted.csvText;
        sourceFileName = extracted.fileName;
        availableCsvFiles = extracted.availableCsvFiles;
      } else {
        const rawText = fetched.buffer.toString('utf8');
        const trimmed = rawText.replace(/^\uFEFF/, '').trimStart();
        if (
          fetched.contentType.toLowerCase().includes('json') ||
          urlBaseName.toLowerCase().endsWith('.json') ||
          trimmed.startsWith('{')
        ) {
          try {
            jsonObj = JSON.parse(trimmed) as unknown;
          } catch {
            return reply.code(400).send({ error: 'Remote JSON file is not valid JSON.' });
          }
        } else {
          csvText = rawText;
          availableCsvFiles = [sourceFileName];
        }
      }
    } catch (err) {
      if (err instanceof ZipExtractError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }

    const seasonYear = parsed.data.seasonYear ?? 2026;
    const packName = parsed.data.name ?? sourceFileName.replace(/\.(csv|json|zip)$/i, '');

    if (jsonObj !== null) {
      if (jsonObj && typeof jsonObj === 'object' && !Array.isArray(jsonObj)) {
        const cloned = { ...(jsonObj as Record<string, unknown>) };
        if (parsed.data.name) cloned.name = parsed.data.name;
        if (parsed.data.seasonYear !== undefined) cloned.seasonYear = parsed.data.seasonYear;
        jsonObj = cloned;
      }
      const validation = validateFmPack(jsonObj);
      if (!validation.valid || !validation.pack) {
        return reply.code(400).send({
          error: validation.errors.join('; ') || 'Invalid remote fm-pack-v1 JSON.',
          errors: validation.errors,
          warnings: validation.warnings,
        });
      }
      const stats = {
        clubsParsed: validation.pack.clubs.length || (validation.pack.clubOverrides?.length ?? 0),
        playersParsed: validation.pack.players.length + (validation.pack.sparsePlayers?.length ?? 0),
        rowsSkipped: 0,
      };
      const { packId, pack } = persistParsedPack(
        metaDb,
        config.dataDir,
        validation.pack,
        validation.warnings,
        stats,
      );
      return reply.code(201).send({
        packId,
        pack,
        warnings: validation.warnings,
        stats,
        sourceFileName,
        availableCsvFiles,
      });
    }

    const imported = parseEaFcCsvToPack(csvText ?? '', packName, seasonYear);
    if (imported.errors.length > 0 || !imported.pack) {
      return reply.code(400).send({
        error: imported.errors.join('; ') || 'Failed to parse remote CSV file.',
        errors: imported.errors,
        warnings: imported.warnings,
        sourceFileName,
        availableCsvFiles,
      });
    }

    const validation = validateFmPack(imported.pack);
    if (!validation.valid || !validation.pack) {
      return reply.code(400).send({
        error: validation.errors.join('; ') || 'Parsed remote CSV pack failed schema validation.',
        errors: validation.errors,
        warnings: [...imported.warnings, ...validation.warnings],
        sourceFileName,
        availableCsvFiles,
      });
    }

    const warnings = [...imported.warnings, ...validation.warnings];
    const stats = imported.stats ?? {
      clubsParsed: validation.pack.clubs.length,
      playersParsed: validation.pack.players.length,
      rowsSkipped: 0,
    };
    const { packId, pack } = persistParsedPack(
      metaDb,
      config.dataDir,
      validation.pack,
      warnings,
      stats,
    );

    return reply.code(201).send({
      packId,
      pack,
      warnings,
      stats,
      sourceFileName,
      availableCsvFiles,
    });
  });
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

  app.post('/api/packs/preview', async (req) => {
    let payload: ParsedUploadPayload;
    try {
      payload = await extractUploadPayload(req);
    } catch (err) {
      return {
        ok: false,
        valid: false,
        clubCount: 0,
        playerCount: 0,
        nations: [],
        errors: [err instanceof Error ? err.message : 'Invalid pack preview payload'],
        warnings: [],
        sampleClubs: [],
      };
    }

    if (payload.kind === 'csv') {
      const packName = payload.name || payload.fileNameBase || 'Preview Pack';
      const seasonYear = payload.seasonYear ?? 2025;
      if (seasonYear < 1990 || seasonYear > 2100 || !Number.isInteger(seasonYear)) {
        return {
          ok: false,
          valid: false,
          clubCount: 0,
          playerCount: 0,
          nations: [],
          errors: ['seasonYear must be an integer between 1990 and 2100.'],
          warnings: [],
          sampleClubs: [],
        };
      }

      const imported = parseEaFcCsvToPack(payload.rawText ?? '', packName, seasonYear);
      if (!imported.pack || imported.errors.length > 0) {
        return {
          ok: false,
          valid: false,
          clubCount: imported.stats?.clubsParsed ?? 0,
          playerCount: imported.stats?.playersParsed ?? 0,
          nations: [],
          errors:
            imported.errors.length > 0
              ? imported.errors
              : ['Failed to parse EA FC CSV pack.'],
          warnings: imported.warnings,
          sampleClubs: [],
        };
      }

      const validation = validateFmPack(imported.pack);
      const warnings = [...imported.warnings, ...validation.warnings];
      if (!validation.valid || !validation.pack) {
        return {
          ok: false,
          valid: false,
          clubCount: imported.stats?.clubsParsed ?? 0,
          playerCount: imported.stats?.playersParsed ?? 0,
          nations: [],
          errors: validation.errors,
          warnings,
          sampleClubs: [],
        };
      }

      const summary = summarizePackForPreview(validation.pack);
      return {
        ok: true,
        valid: true,
        clubCount: imported.stats?.clubsParsed ?? summary.clubCount,
        playerCount: imported.stats?.playersParsed ?? summary.playerCount,
        nations: summary.nations,
        errors: [],
        warnings,
        sampleClubs: summary.sampleClubs,
      };
    }

    let parsedJson = payload.rawJson;
    if (parsedJson === undefined && payload.rawText !== undefined) {
      try {
        const cleanText = payload.rawText.startsWith('\uFEFF')
          ? payload.rawText.slice(1)
          : payload.rawText;
        parsedJson = JSON.parse(cleanText) as unknown;
      } catch {
        return {
          ok: false,
          valid: false,
          clubCount: 0,
          playerCount: 0,
          nations: [],
          errors: ['Invalid JSON pack file.'],
          warnings: [],
          sampleClubs: [],
        };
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
      return {
        ok: false,
        valid: false,
        clubCount: 0,
        playerCount: 0,
        nations: [],
        errors:
          validation.errors.length > 0
            ? validation.errors
            : ['Invalid fm-pack-v1 payload.'],
        warnings: validation.warnings,
        sampleClubs: [],
      };
    }

    const summary = summarizePackForPreview(validation.pack);
    return {
      ok: true,
      valid: true,
      clubCount: summary.clubCount,
      playerCount: summary.playerCount,
      nations: summary.nations,
      errors: [],
      warnings: validation.warnings,
      sampleClubs: summary.sampleClubs,
    };
  });

  app.get('/api/packs/:packId/assets/:filename', async (req, reply) => {
    const { packId, filename } = req.params as { packId: string; filename: string };
    const safePackId = assertSafeId(packId);

    if (
      typeof filename !== 'string' ||
      filename.includes('..') ||
      filename.includes('/') ||
      filename.includes('\\') ||
      !SAFE_ASSET_FILENAME_RE.test(filename)
    ) {
      return reply.code(400).send({
        error: 'Invalid asset filename: must match ^[a-zA-Z0-9._-]+\\.(png|webp|svg)$',
      });
    }

    const assetsDir = resolveWithinDir(getPacksDir(config.dataDir), safePackId, 'assets');
    const filePath = resolveWithinDir(assetsDir, filename);

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return reply.code(404).send({ error: 'Pack asset not found' });
    }

    const ext = path.extname(filename).toLowerCase();
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'private, max-age=3600');

    if (ext === '.png') {
      reply.type('image/png');
      return reply.send(fs.readFileSync(filePath));
    }
    if (ext === '.webp') {
      reply.type('image/webp');
      return reply.send(fs.readFileSync(filePath));
    }
    // Sanitized SVG
    reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    reply.type('image/svg+xml; charset=utf-8');
    const rawSvg = fs.readFileSync(filePath, 'utf8');
    return reply.send(sanitizeSvg(rawSvg));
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

    const { packId, pack } = persistParsedPack(
      metaDb,
      config.dataDir,
      finalPack,
      warnings,
      stats,
    );

    return reply.code(201).send({
      packId,
      pack,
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
