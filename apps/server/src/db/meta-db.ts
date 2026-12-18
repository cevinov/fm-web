import type Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { metaSchema } from './meta-schema.js';
import { getMetaDbPath, openConfiguredSqlite } from './paths.js';

export { metaSchema };

export interface MetaDb {
  sqlite: Database.Database;
  db: BetterSQLite3Database<typeof metaSchema>;
  close: () => void;
}

const META_DDL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS saves (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  manager_name TEXT NOT NULL,
  user_club_id TEXT NOT NULL,
  club_name TEXT NOT NULL DEFAULT '',
  season_year INTEGER NOT NULL,
  "current_date" TEXT NOT NULL,
  pack_id TEXT,
  pack_name TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_played_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_saves_last_played_at ON saves(last_played_at);

CREATE TABLE IF NOT EXISTS packs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  format TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '1.0.0',
  season_year INTEGER NOT NULL,
  club_count INTEGER NOT NULL DEFAULT 0,
  player_count INTEGER NOT NULL DEFAULT 0,
  warnings_count INTEGER NOT NULL DEFAULT 0,
  file_name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_packs_created_at ON packs(created_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

/**
 * Opens (and initializes if needed) the global `meta.db` database under `dataDir`.
 */
export function openMetaDb(dataDir: string): MetaDb {
  const dbPath = getMetaDbPath(dataDir);
  const sqlite = openConfiguredSqlite(dbPath);
  sqlite.exec(META_DDL);
  const db = drizzle(sqlite, { schema: metaSchema });

  return {
    sqlite,
    db,
    close: () => {
      if (sqlite.open) {
        sqlite.close();
      }
    },
  };
}
