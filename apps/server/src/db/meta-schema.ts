import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    token: text('token').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_sessions_user_id').on(table.userId),
    index('idx_sessions_expires_at').on(table.expiresAt),
  ],
);

export const saves = sqliteTable(
  'saves',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    managerName: text('manager_name').notNull(),
    userClubId: text('user_club_id').notNull(),
    clubName: text('club_name').notNull().default(''),
    seasonYear: integer('season_year').notNull(),
    currentDate: text('current_date').notNull(),
    packId: text('pack_id'),
    packName: text('pack_name'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    lastPlayedAt: integer('last_played_at').notNull(),
  },
  (table) => [index('idx_saves_last_played_at').on(table.lastPlayedAt)],
);

export const packs = sqliteTable(
  'packs',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    format: text('format').notNull(),
    version: text('version').notNull().default('1.0.0'),
    seasonYear: integer('season_year').notNull(),
    clubCount: integer('club_count').notNull().default(0),
    playerCount: integer('player_count').notNull().default(0),
    warningsCount: integer('warnings_count').notNull().default(0),
    fileName: text('file_name').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_packs_created_at').on(table.createdAt)],
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const metaSchema = {
  users,
  sessions,
  saves,
  packs,
  settings,
};

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type SaveIndexRow = typeof saves.$inferSelect;
export type PackIndexRow = typeof packs.$inferSelect;
export type SettingRow = typeof settings.$inferSelect;
