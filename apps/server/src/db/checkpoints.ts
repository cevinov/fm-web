import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  InvalidIdError,
  assertSafeId,
  getCheckpointDbPath,
  getCheckpointsDir,
  getSaveDbPath,
  getSavesDir,
  openConfiguredSqlite,
  removeSqliteSidecars,
  resolveWithinDir,
} from './paths.js';
import { closeSaveDbHandles } from './save-db.js';

export { InvalidIdError, assertSafeId };

export type CheckpointKind = 'manual' | 'autosave';

export interface CheckpointMeta {
  id: string;
  saveId: string;
  label: string;
  kind: CheckpointKind;
  createdAt: string;
  seq: number;
  sizeBytes: number;
}

const MAX_AUTOSAVES = 3;
const MANIFEST_FILENAME = 'manifest.json';

let monotonicSeq = 0;
const saveCheckpointLocks = new Map<string, Promise<void>>();

async function withCheckpointLock<T>(
  saveDbPath: string,
  task: () => Promise<T>,
): Promise<T> {
  const prev = saveCheckpointLocks.get(saveDbPath) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  saveCheckpointLocks.set(saveDbPath, chained);

  await prev;
  try {
    return await task();
  } finally {
    release();
    if (saveCheckpointLocks.get(saveDbPath) === chained) {
      saveCheckpointLocks.delete(saveDbPath);
    }
  }
}

function readManifest(checkpointsDir: string): CheckpointMeta[] {
  const manifestPath = resolveWithinDir(checkpointsDir, MANIFEST_FILENAME);
  if (!fs.existsSync(manifestPath)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CheckpointMeta[]) : [];
  } catch {
    return [];
  }
}

function writeManifestAtomic(checkpointsDir: string, entries: CheckpointMeta[]): void {
  const manifestPath = resolveWithinDir(checkpointsDir, MANIFEST_FILENAME);
  const tmpPath = resolveWithinDir(
    checkpointsDir,
    `${MANIFEST_FILENAME}.tmp-${crypto.randomBytes(4).toString('hex')}`,
  );
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(entries, null, 2), 'utf8');
    fs.renameSync(tmpPath, manifestPath);
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    throw err;
  }
}

function nextCheckpointId(kind: CheckpointKind, existing: CheckpointMeta[]): { id: string; seq: number } {
  const maxExistingSeq = existing.reduce((max, item) => (item.seq > max ? item.seq : max), 0);
  monotonicSeq = Math.max(monotonicSeq + 1, maxExistingSeq + 1);
  const seq = monotonicSeq;
  const prefix = kind === 'autosave' ? 'auto' : 'manual';
  const ts = String(Date.now()).padStart(13, '0');
  const seqPart = String(seq).padStart(4, '0');
  const rand = crypto.randomBytes(3).toString('hex');
  const id = assertSafeId(`${prefix}-${ts}-${seqPart}-${rand}`);
  return { id, seq };
}

function pruneExcessAutosaves(
  dataDir: string,
  saveId: string,
  checkpointsDir: string,
  entries: CheckpointMeta[],
): CheckpointMeta[] {
  const autosaves = entries
    .filter((e) => e.kind === 'autosave')
    .sort((a, b) => a.seq - b.seq || a.id.localeCompare(b.id));

  const excessCount = Math.max(0, autosaves.length - MAX_AUTOSAVES);
  const toDelete = autosaves.slice(0, excessCount);
  const deletedIds = new Set(toDelete.map((e) => e.id));

  for (const item of toDelete) {
    const filePath = getCheckpointDbPath(dataDir, saveId, item.id);
    fs.rmSync(filePath, { force: true });
    removeSqliteSidecars(filePath);
  }

  // Also reconcile any orphaned `auto-*.db` files not present in manifest
  const keptManifestIds = new Set(
    entries.filter((e) => e.kind === 'autosave' && !deletedIds.has(e.id)).map((e) => e.id),
  );
  const diskAutoFiles = fs
    .readdirSync(checkpointsDir)
    .filter((f) => f.startsWith('auto-') && f.endsWith('.db'))
    .sort();
  for (const fileName of diskAutoFiles) {
    const id = fileName.slice(0, -3);
    if (!keptManifestIds.has(id)) {
      const orphanPath = resolveWithinDir(checkpointsDir, fileName);
      fs.rmSync(orphanPath, { force: true });
      removeSqliteSidecars(orphanPath);
    }
  }

  return entries.filter((e) => !deletedIds.has(e.id));
}

/**
 * Creates a point-in-time SQLite online backup checkpoint (`manual` or `autosave`)
 * and caps rolling `autosave` snapshots at the most recent 3.
 */
export async function createCheckpoint(
  dataDir: string,
  saveId: string,
  label: string,
  kind: CheckpointKind,
): Promise<CheckpointMeta> {
  const safeSaveId = assertSafeId(saveId);
  const saveDbPath = getSaveDbPath(dataDir, safeSaveId);

  return withCheckpointLock(saveDbPath, async () => {
    if (!fs.existsSync(saveDbPath)) {
      throw new Error(`Save database not found: ${safeSaveId}`);
    }

    const checkpointsDir = getCheckpointsDir(dataDir, safeSaveId);
    fs.mkdirSync(checkpointsDir, { recursive: true });

    const existingBeforeBackup = readManifest(checkpointsDir);
    const { id: checkpointId, seq } = nextCheckpointId(kind, existingBeforeBackup);
    const targetPath = getCheckpointDbPath(dataDir, safeSaveId, checkpointId);

    const sqlite = openConfiguredSqlite(saveDbPath, { fileMustExist: true });
    try {
      try {
        sqlite.pragma('wal_checkpoint(PASSIVE)');
      } catch {
        // Passive checkpoint is best-effort; sqlite.backup() captures consistent WAL state
      }
      await sqlite.backup(targetPath);
    } finally {
      if (sqlite.open) {
        sqlite.close();
      }
    }
    removeSqliteSidecars(targetPath);

    const stat = fs.statSync(targetPath);
    const meta: CheckpointMeta = {
      id: checkpointId,
      saveId: safeSaveId,
      label,
      kind,
      createdAt: new Date().toISOString(),
      seq,
      sizeBytes: stat.size,
    };

    const latestManifest = readManifest(checkpointsDir);
    let nextEntries = [...latestManifest, meta];
    if (kind === 'autosave') {
      nextEntries = pruneExcessAutosaves(dataDir, safeSaveId, checkpointsDir, nextEntries);
    }
    writeManifestAtomic(checkpointsDir, nextEntries);

    return meta;
  });
}

/**
 * Lists recorded checkpoints for a save sorted newest-first.
 */
export function listCheckpoints(dataDir: string, saveId: string): CheckpointMeta[] {
  const safeSaveId = assertSafeId(saveId);
  const checkpointsDir = getCheckpointsDir(dataDir, safeSaveId);
  if (!fs.existsSync(checkpointsDir)) {
    return [];
  }
  return readManifest(checkpointsDir)
    .filter((entry) => {
      try {
        return fs.existsSync(getCheckpointDbPath(dataDir, safeSaveId, entry.id));
      } catch {
        return false;
      }
    })
    .sort((a, b) => b.seq - a.seq || b.id.localeCompare(a.id));
}

/**
 * Atomically restores a save database from a checkpoint after closing open handles
 * and removing stale WAL/SHM sidecar files.
 */
export async function restoreCheckpoint(
  dataDir: string,
  saveId: string,
  checkpointId: string,
): Promise<void> {
  const safeSaveId = assertSafeId(saveId);
  const safeCheckpointId = assertSafeId(checkpointId);
  const saveDbPath = getSaveDbPath(dataDir, safeSaveId);
  const checkpointPath = getCheckpointDbPath(dataDir, safeSaveId, safeCheckpointId);

  return withCheckpointLock(saveDbPath, async () => {
    if (!fs.existsSync(checkpointPath)) {
      throw new Error(`Checkpoint not found: ${safeCheckpointId}`);
    }

    closeSaveDbHandles(dataDir, safeSaveId);

    const savesDir = getSavesDir(dataDir);
    fs.mkdirSync(savesDir, { recursive: true });
    const tempRestorePath = resolveWithinDir(
      savesDir,
      `${safeSaveId}.db.restore-${crypto.randomBytes(4).toString('hex')}`,
    );

    try {
      fs.copyFileSync(checkpointPath, tempRestorePath);
      removeSqliteSidecars(saveDbPath);
      fs.renameSync(tempRestorePath, saveDbPath);
      removeSqliteSidecars(saveDbPath);
    } catch (err) {
      fs.rmSync(tempRestorePath, { force: true });
      throw err;
    }
  });
}

/**
 * Deletes a checkpoint database file and removes it from the checkpoint manifest.
 */
export function deleteCheckpoint(
  dataDir: string,
  saveId: string,
  checkpointId: string,
): void {
  const safeSaveId = assertSafeId(saveId);
  const safeCheckpointId = assertSafeId(checkpointId);
  const checkpointsDir = getCheckpointsDir(dataDir, safeSaveId);
  const checkpointPath = getCheckpointDbPath(dataDir, safeSaveId, safeCheckpointId);

  fs.rmSync(checkpointPath, { force: true });
  removeSqliteSidecars(checkpointPath);

  if (fs.existsSync(checkpointsDir)) {
    const existing = readManifest(checkpointsDir);
    const filtered = existing.filter((entry) => entry.id !== safeCheckpointId);
    writeManifestAtomic(checkpointsDir, filtered);
  }
}
