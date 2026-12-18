import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export const SAFE_ID_PATTERN = /^[a-z0-9-]{8,64}$/;

/** Error thrown when an identifier or resolved storage path violates safety constraints. */
export class InvalidIdError extends Error {
  readonly statusCode = 400;
  readonly id: string;

  constructor(id: string, message = 'Invalid identifier: must match ^[a-z0-9-]{8,64}$') {
    super(message);
    this.name = 'InvalidIdError';
    this.id = id;
  }
}

/** Validates save, checkpoint, and pack IDs against strict lowercase alphanumeric/hyphen bounds. */
export function assertSafeId(id: string): string {
  if (typeof id !== 'string' || !SAFE_ID_PATTERN.test(id)) {
    throw new InvalidIdError(String(id));
  }
  return id;
}

/** Resolves path segments under baseDir and rejects any directory escape or traversal. */
export function resolveWithinDir(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  const rel = path.relative(resolvedBase, resolvedTarget);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new InvalidIdError(segments.join('/'), 'Resolved path escapes allowed directory');
  }
  return resolvedTarget;
}

export function getMetaDbPath(dataDir: string): string {
  return resolveWithinDir(dataDir, 'meta.db');
}

export function getSavesDir(dataDir: string): string {
  return resolveWithinDir(dataDir, 'saves');
}

export function getSaveDbPath(dataDir: string, saveId: string): string {
  const safeSaveId = assertSafeId(saveId);
  const savesDir = getSavesDir(dataDir);
  const dbPath = resolveWithinDir(savesDir, `${safeSaveId}.db`);
  resolveWithinDir(dataDir, 'saves', `${safeSaveId}.db`);
  return dbPath;
}

export function getCheckpointsDir(dataDir: string, saveId: string): string {
  const safeSaveId = assertSafeId(saveId);
  const savesDir = getSavesDir(dataDir);
  const dirPath = resolveWithinDir(savesDir, `${safeSaveId}.checkpoints`);
  resolveWithinDir(dataDir, 'saves', `${safeSaveId}.checkpoints`);
  return dirPath;
}

export function getCheckpointDbPath(
  dataDir: string,
  saveId: string,
  checkpointId: string,
): string {
  const safeCheckpointId = assertSafeId(checkpointId);
  const checkpointsDir = getCheckpointsDir(dataDir, saveId);
  const filePath = resolveWithinDir(checkpointsDir, `${safeCheckpointId}.db`);
  resolveWithinDir(dataDir, 'saves', `${assertSafeId(saveId)}.checkpoints`, `${safeCheckpointId}.db`);
  return filePath;
}

export function getPacksDir(dataDir: string): string {
  return resolveWithinDir(dataDir, 'packs');
}

export function getPackFilePath(dataDir: string, packId: string, ext = 'json'): string {
  const safePackId = assertSafeId(packId);
  if (!/^[a-z0-9]{1,10}$/.test(ext)) {
    throw new InvalidIdError(ext, 'Invalid pack file extension');
  }
  const packsDir = getPacksDir(dataDir);
  return resolveWithinDir(packsDir, `${safePackId}.${ext}`);
}

/** Opens a SQLite database configured with WAL mode, foreign keys, and busy timeout. */
export function openConfiguredSqlite(
  dbPath: string,
  options: Database.Options = {},
): Database.Database {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath, options);
  if (!options.readonly) {
    sqlite.pragma('journal_mode = WAL');
  }
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  return sqlite;
}

/** Removes SQLite WAL/SHM/rollback-journal sidecar files if present. */
export function removeSqliteSidecars(dbPath: string): void {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    fs.rmSync(`${dbPath}${suffix}`, { force: true });
  }
}
