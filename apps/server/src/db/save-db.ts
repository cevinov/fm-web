import fs from 'node:fs';
import type Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type {
  AgreedPlayingTime,
  Club,
  ClubFacilities,
  ClubStaffSummary,
  Fixture,
  InboxCategory,
  InboxMessage,
  KnockSeverity,
  League,
  MatchReport,
  Nation,
  Player,
  PlayerCareerStats,
  PlayerGkAttrs,
  PlayerHiddenAttrs,
  PlayerMentalAttrs,
  PlayerPhysicalAttrs,
  PlayerSeasonStats,
  PlayerTechnicalAttrs,
  PositionCode,
  PreferredFoot,
  SeasonSummary,
  StaffAttributes,
  StaffProfile,
  StaffRole,
  Tactic,
  WorldSnapshot,
} from '@fm-web/engine';
import {
  getCheckpointsDir,
  getSaveDbPath,
  openConfiguredSqlite,
  removeSqliteSidecars,
} from './paths.js';
import { saveSchema } from './save-schema.js';

export { saveSchema };

export interface SaveDb {
  sqlite: Database.Database;
  db: BetterSQLite3Database<typeof saveSchema>;
  close: () => void;
}

export interface SaveMetaState {
  schemaVersion: number;
  seed: number;
  seasonYear: number;
  currentDate: string;
  userClubId: string;
  managerName: string;
  seasonHistory?: SeasonSummary[];
  updatedAt: number;
}

const SAVE_DDL = `
CREATE TABLE IF NOT EXISTS meta_state (
  id INTEGER PRIMARY KEY,
  schema_version INTEGER NOT NULL DEFAULT 1,
  seed INTEGER NOT NULL,
  season_year INTEGER NOT NULL,
  "current_date" TEXT NOT NULL,
  user_club_id TEXT NOT NULL,
  manager_name TEXT NOT NULL,
  season_history_json TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS nations (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  reputation INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS leagues (
  id TEXT PRIMARY KEY,
  slot_key TEXT NOT NULL,
  nation_id TEXT NOT NULL REFERENCES nations(id),
  name TEXT NOT NULL,
  tier INTEGER NOT NULL,
  team_count INTEGER NOT NULL,
  promotion_spots INTEGER NOT NULL,
  promotion_playoff_spots INTEGER NOT NULL,
  relegation_spots INTEGER NOT NULL,
  relegation_playoff_spots INTEGER NOT NULL,
  reputation INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_leagues_nation_id ON leagues(nation_id);

CREATE TABLE IF NOT EXISTS clubs (
  id TEXT PRIMARY KEY,
  slot_key TEXT NOT NULL,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  nation_id TEXT NOT NULL,
  league_id TEXT NOT NULL,
  is_outer_world INTEGER NOT NULL DEFAULT 0,
  primary_color TEXT NOT NULL,
  secondary_color TEXT NOT NULL,
  reputation INTEGER NOT NULL,
  stadium_name TEXT NOT NULL,
  stadium_capacity INTEGER NOT NULL,
  balance_usd INTEGER NOT NULL,
  transfer_budget_usd INTEGER NOT NULL,
  wage_budget_weekly_usd INTEGER NOT NULL,
  facilities_json TEXT NOT NULL,
  staff_summary_json TEXT NOT NULL,
  tactical_cohesion REAL,
  rival_club_ids_json TEXT,
  board_confidence INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_clubs_league_id ON clubs(league_id);
CREATE INDEX IF NOT EXISTS idx_clubs_nation_id ON clubs(nation_id);
CREATE INDEX IF NOT EXISTS idx_clubs_slot_key ON clubs(slot_key);

CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  nationality TEXT NOT NULL,
  age INTEGER NOT NULL,
  date_of_birth TEXT NOT NULL,
  preferred_foot TEXT NOT NULL,
  primary_position TEXT NOT NULL,
  positions_json TEXT NOT NULL,
  attributes_json TEXT NOT NULL,
  ca INTEGER NOT NULL,
  pa INTEGER NOT NULL,
  condition REAL NOT NULL,
  sharpness REAL NOT NULL,
  fatigue REAL NOT NULL,
  morale REAL NOT NULL,
  form REAL NOT NULL,
  knock_severity INTEGER NOT NULL,
  injury_days_remaining INTEGER NOT NULL,
  injury_type TEXT,
  suspended_matches INTEGER NOT NULL,
  shirt_number INTEGER NOT NULL,
  market_value_usd INTEGER NOT NULL,
  wage INTEGER NOT NULL,
  contract_expiry TEXT NOT NULL,
  agreed_playing_time TEXT NOT NULL,
  season_stats_json TEXT NOT NULL,
  extras_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_players_club_id ON players(club_id);
CREATE INDEX IF NOT EXISTS idx_players_ca ON players(ca);
CREATE INDEX IF NOT EXISTS idx_players_pa ON players(pa);
CREATE INDEX IF NOT EXISTS idx_players_age ON players(age);
CREATE INDEX IF NOT EXISTS idx_players_primary_position ON players(primary_position);
CREATE INDEX IF NOT EXISTS idx_players_morale ON players(morale);
CREATE INDEX IF NOT EXISTS idx_players_condition ON players(condition);
CREATE INDEX IF NOT EXISTS idx_players_contract_expiry ON players(contract_expiry);
CREATE INDEX IF NOT EXISTS idx_players_wage ON players(wage);

CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  name TEXT NOT NULL,
  nationality TEXT NOT NULL,
  age INTEGER NOT NULL,
  role TEXT NOT NULL,
  attributes_json TEXT NOT NULL,
  wage_weekly_usd INTEGER NOT NULL,
  contract_expiry TEXT NOT NULL,
  reputation INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_staff_club_id ON staff(club_id);
CREATE INDEX IF NOT EXISTS idx_staff_role ON staff(role);

CREATE TABLE IF NOT EXISTS tactics (
  tactic_key TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  club_id TEXT NOT NULL,
  name TEXT NOT NULL,
  formation TEXT NOT NULL,
  mentality TEXT NOT NULL,
  instructions_json TEXT NOT NULL,
  slots_json TEXT NOT NULL,
  bench_ids_json TEXT NOT NULL,
  familiarity REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tactics_club_id ON tactics(club_id);

CREATE TABLE IF NOT EXISTS fixtures (
  id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  season_year INTEGER NOT NULL,
  round INTEGER NOT NULL,
  date TEXT NOT NULL,
  home_club_id TEXT NOT NULL,
  away_club_id TEXT NOT NULL,
  status TEXT NOT NULL,
  home_goals INTEGER,
  away_goals INTEGER,
  is_derby INTEGER,
  attendance INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_fixtures_league_id ON fixtures(league_id);
CREATE INDEX IF NOT EXISTS idx_fixtures_date ON fixtures(date);
CREATE INDEX IF NOT EXISTS idx_fixtures_status ON fixtures(status);
CREATE INDEX IF NOT EXISTS idx_fixtures_home_club_id ON fixtures(home_club_id);
CREATE INDEX IF NOT EXISTS idx_fixtures_away_club_id ON fixtures(away_club_id);

CREATE TABLE IF NOT EXISTS match_reports (
  fixture_id TEXT PRIMARY KEY REFERENCES fixtures(id) ON DELETE CASCADE,
  home_club_id TEXT NOT NULL,
  away_club_id TEXT NOT NULL,
  home_goals INTEGER NOT NULL,
  away_goals INTEGER NOT NULL,
  report_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inbox_messages (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  category TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  sender TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  mandatory_action INTEGER,
  related_fixture_id TEXT,
  related_club_id TEXT,
  related_player_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_inbox_date ON inbox_messages(date);
CREATE INDEX IF NOT EXISTS idx_inbox_read ON inbox_messages(read);
CREATE INDEX IF NOT EXISTS idx_inbox_category ON inbox_messages(category);

CREATE TABLE IF NOT EXISTS transfer_offers (
  id TEXT PRIMARY KEY,
  from_club_id TEXT NOT NULL,
  to_club_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  offer_type TEXT NOT NULL,
  upfront_fee_usd INTEGER NOT NULL,
  installments_json TEXT NOT NULL,
  bonuses_json TEXT NOT NULL,
  sell_on_pct INTEGER NOT NULL DEFAULT 0,
  loan_wage_split_pct INTEGER,
  optional_buy_fee_usd INTEGER,
  mandatory_buy_fee_usd INTEGER,
  status TEXT NOT NULL,
  expires_date TEXT NOT NULL,
  created_date TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transfer_offers_player_id ON transfer_offers(player_id);
CREATE INDEX IF NOT EXISTS idx_transfer_offers_status ON transfer_offers(status);

CREATE TABLE IF NOT EXISTS scouting_assignments (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  scout_staff_id TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  knowledge_pct INTEGER NOT NULL DEFAULT 0,
  report_json TEXT,
  status TEXT NOT NULL,
  started_date TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scouting_club_id ON scouting_assignments(club_id);
CREATE INDEX IF NOT EXISTS idx_scouting_target_id ON scouting_assignments(target_id);

CREATE TABLE IF NOT EXISTS player_promises (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  promise_type TEXT NOT NULL,
  description TEXT NOT NULL,
  target_date TEXT NOT NULL,
  status TEXT NOT NULL,
  created_date TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_player_promises_player_id ON player_promises(player_id);
CREATE INDEX IF NOT EXISTS idx_player_promises_club_id ON player_promises(club_id);

CREATE TABLE IF NOT EXISTS board_expectations (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  season_year INTEGER NOT NULL,
  competition_id TEXT NOT NULL,
  expectation_type TEXT NOT NULL,
  target_value TEXT NOT NULL,
  importance TEXT NOT NULL,
  board_confidence INTEGER NOT NULL,
  status TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_board_expectations_club_id ON board_expectations(club_id);
`;

const activeHandles = new Map<string, Set<Database.Database>>();

function trackHandle(dbPath: string, sqlite: Database.Database): void {
  let set = activeHandles.get(dbPath);
  if (!set) {
    set = new Set();
    activeHandles.set(dbPath, set);
  }
  set.add(sqlite);
}

function untrackHandle(dbPath: string, sqlite: Database.Database): void {
  const set = activeHandles.get(dbPath);
  if (!set) return;
  set.delete(sqlite);
  if (set.size === 0) {
    activeHandles.delete(dbPath);
  }
}

function closeTrackedHandlesForPath(dbPath: string): void {
  const set = activeHandles.get(dbPath);
  if (!set) return;
  for (const sqlite of Array.from(set)) {
    if (sqlite.open) {
      try {
        sqlite.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        // Best-effort flush before closing
      }
      sqlite.close();
    }
    set.delete(sqlite);
  }
  activeHandles.delete(dbPath);
}

/**
 * Closes open SQLite handles for a specific save (or all tracked saves when omitted).
 */
export function closeSaveDbHandles(dataDir?: string, saveId?: string): void {
  if (dataDir !== undefined && saveId !== undefined) {
    const dbPath = getSaveDbPath(dataDir, saveId);
    closeTrackedHandlesForPath(dbPath);
    return;
  }
  for (const dbPath of Array.from(activeHandles.keys())) {
    closeTrackedHandlesForPath(dbPath);
  }
}

/**
 * Opens an existing per-save SQLite database with WAL mode, foreign keys, and Drizzle bindings.
 */
export function openSaveDb(dataDir: string, saveId: string): SaveDb {
  const dbPath = getSaveDbPath(dataDir, saveId);
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Save database not found: ${saveId}`);
  }
  const sqlite = openConfiguredSqlite(dbPath, { fileMustExist: true });
  trackHandle(dbPath, sqlite);
  const db = drizzle(sqlite, { schema: saveSchema });

  return {
    sqlite,
    db,
    close: () => {
      if (sqlite.open) {
        sqlite.close();
      }
      untrackHandle(dbPath, sqlite);
    },
  };
}

interface PlayerExtras {
  recentRatings?: number[];
  happiness?: number;
  concerns?: string[];
  internationalCaps?: number;
  internationalGoals?: number;
  releaseClauseUsd?: number | null;
  sellOnPct?: number;
  appearanceBonusUsd?: number;
  goalBonusUsd?: number;
  cleanSheetBonusUsd?: number;
  careerStats?: PlayerCareerStats;
}

interface PlayerAttrsPayload {
  technical: PlayerTechnicalAttrs;
  mental: PlayerMentalAttrs;
  physical: PlayerPhysicalAttrs;
  goalkeeping: PlayerGkAttrs;
  hidden: PlayerHiddenAttrs;
}

function serializePlayerExtras(p: Player): string {
  const extras: PlayerExtras = {};
  if (p.recentRatings !== undefined) extras.recentRatings = p.recentRatings;
  if (p.happiness !== undefined) extras.happiness = p.happiness;
  if (p.concerns !== undefined) extras.concerns = p.concerns;
  if (p.internationalCaps !== undefined) extras.internationalCaps = p.internationalCaps;
  if (p.internationalGoals !== undefined) extras.internationalGoals = p.internationalGoals;
  if (p.releaseClauseUsd !== undefined) extras.releaseClauseUsd = p.releaseClauseUsd;
  if (p.sellOnPct !== undefined) extras.sellOnPct = p.sellOnPct;
  if (p.appearanceBonusUsd !== undefined) extras.appearanceBonusUsd = p.appearanceBonusUsd;
  if (p.goalBonusUsd !== undefined) extras.goalBonusUsd = p.goalBonusUsd;
  if (p.cleanSheetBonusUsd !== undefined) extras.cleanSheetBonusUsd = p.cleanSheetBonusUsd;
  if (p.careerStats !== undefined) extras.careerStats = p.careerStats;
  return JSON.stringify(extras);
}

function writeWorldEntities(sqlite: Database.Database, snapshot: WorldSnapshot): void {
  // Delete in child-to-parent order to satisfy foreign keys
  sqlite.exec(`
    DELETE FROM match_reports;
    DELETE FROM inbox_messages;
    DELETE FROM fixtures;
    DELETE FROM tactics;
    DELETE FROM staff;
    DELETE FROM players;
    DELETE FROM clubs;
    DELETE FROM leagues;
    DELETE FROM nations;
  `);

  const insertNation = sqlite.prepare(`
    INSERT INTO nations (id, code, name, reputation, sort_order)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (let i = 0; i < snapshot.nations.length; i++) {
    const n = snapshot.nations[i];
    insertNation.run(n.id, n.code, n.name, n.reputation ?? null, i);
  }

  const insertLeague = sqlite.prepare(`
    INSERT INTO leagues (
      id, slot_key, nation_id, name, tier, team_count,
      promotion_spots, promotion_playoff_spots,
      relegation_spots, relegation_playoff_spots,
      reputation, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (let i = 0; i < snapshot.leagues.length; i++) {
    const l = snapshot.leagues[i];
    insertLeague.run(
      l.id,
      l.slotKey,
      l.nationId,
      l.name,
      l.tier,
      l.teamCount,
      l.promotionSpots,
      l.promotionPlayoffSpots,
      l.relegationSpots,
      l.relegationPlayoffSpots,
      l.reputation,
      i,
    );
  }

  const insertClub = sqlite.prepare(`
    INSERT INTO clubs (
      id, slot_key, name, short_name, nation_id, league_id, is_outer_world,
      primary_color, secondary_color, reputation, stadium_name, stadium_capacity,
      balance_usd, transfer_budget_usd, wage_budget_weekly_usd,
      facilities_json, staff_summary_json, tactical_cohesion,
      rival_club_ids_json, board_confidence, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (let i = 0; i < snapshot.clubs.length; i++) {
    const c = snapshot.clubs[i];
    insertClub.run(
      c.id,
      c.slotKey,
      c.name,
      c.shortName,
      c.nationId,
      c.leagueId,
      c.isOuterWorld ? 1 : 0,
      c.primaryColor,
      c.secondaryColor,
      c.reputation,
      c.stadiumName,
      c.stadiumCapacity,
      c.balanceUsd,
      c.transferBudgetUsd,
      c.wageBudgetWeeklyUsd,
      JSON.stringify(c.facilities),
      JSON.stringify(c.staffSummary),
      c.tacticalCohesion ?? null,
      c.rivalClubIds !== undefined ? JSON.stringify(c.rivalClubIds) : null,
      c.boardConfidence ?? null,
      i,
    );
  }

  const insertPlayer = sqlite.prepare(`
    INSERT INTO players (
      id, club_id, name, short_name, nationality, age, date_of_birth,
      preferred_foot, primary_position, positions_json, attributes_json,
      ca, pa, condition, sharpness, fatigue, morale, form,
      knock_severity, injury_days_remaining, injury_type, suspended_matches,
      shirt_number, market_value_usd, wage, contract_expiry,
      agreed_playing_time, season_stats_json, extras_json, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (let i = 0; i < snapshot.players.length; i++) {
    const p = snapshot.players[i];
    const attrsPayload: PlayerAttrsPayload = {
      technical: p.technical,
      mental: p.mental,
      physical: p.physical,
      goalkeeping: p.goalkeeping,
      hidden: p.hidden,
    };
    insertPlayer.run(
      p.id,
      p.clubId,
      p.name,
      p.shortName,
      p.nationality,
      p.age,
      p.dateOfBirth,
      p.preferredFoot,
      p.primaryPosition,
      JSON.stringify(p.positions),
      JSON.stringify(attrsPayload),
      p.hidden.ca,
      p.hidden.pa,
      p.condition,
      p.sharpness,
      p.fatigue,
      p.morale,
      p.form,
      p.knockSeverity,
      p.injuryDaysRemaining,
      p.injuryType,
      p.suspendedMatches,
      p.shirtNumber,
      p.marketValueUsd,
      p.wageWeeklyUsd,
      p.contractExpiry,
      p.agreedPlayingTime,
      JSON.stringify(p.seasonStats),
      serializePlayerExtras(p),
      i,
    );
  }

  const insertStaff = sqlite.prepare(`
    INSERT INTO staff (
      id, club_id, name, nationality, age, role,
      attributes_json, wage_weekly_usd, contract_expiry, reputation, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (let i = 0; i < snapshot.staff.length; i++) {
    const s = snapshot.staff[i];
    insertStaff.run(
      s.id,
      s.clubId,
      s.name,
      s.nationality,
      s.age,
      s.role,
      JSON.stringify(s.attributes),
      s.wageWeeklyUsd,
      s.contractExpiry,
      s.reputation ?? null,
      i,
    );
  }

  const insertTactic = sqlite.prepare(`
    INSERT INTO tactics (
      tactic_key, id, club_id, name, formation, mentality,
      instructions_json, slots_json, bench_ids_json, familiarity
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const [tacticKey, t] of Object.entries(snapshot.tactics)) {
    insertTactic.run(
      tacticKey,
      t.id,
      t.clubId,
      t.name,
      t.formation,
      t.mentality,
      JSON.stringify(t.instructions),
      JSON.stringify(t.slots),
      JSON.stringify(t.benchIds),
      t.familiarity,
    );
  }

  const insertFixture = sqlite.prepare(`
    INSERT INTO fixtures (
      id, league_id, season_year, round, date, home_club_id, away_club_id,
      status, home_goals, away_goals, is_derby, attendance, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (let i = 0; i < snapshot.fixtures.length; i++) {
    const f = snapshot.fixtures[i];
    insertFixture.run(
      f.id,
      f.leagueId,
      f.seasonYear,
      f.round,
      f.date,
      f.homeClubId,
      f.awayClubId,
      f.status,
      f.homeGoals,
      f.awayGoals,
      f.isDerby !== undefined ? (f.isDerby ? 1 : 0) : null,
      f.attendance ?? null,
      i,
    );
  }

  const insertReport = sqlite.prepare(`
    INSERT INTO match_reports (
      fixture_id, home_club_id, away_club_id, home_goals, away_goals, report_json
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);
  if (snapshot.matchReports) {
    for (const [fixtureId, report] of Object.entries(snapshot.matchReports)) {
      insertReport.run(
        fixtureId,
        report.homeClubId,
        report.awayClubId,
        report.homeGoals,
        report.awayGoals,
        JSON.stringify(report),
      );
    }
  }

  const insertInbox = sqlite.prepare(`
    INSERT INTO inbox_messages (
      id, date, category, subject, body, sender, read,
      mandatory_action, related_fixture_id, related_club_id, related_player_id, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (let i = 0; i < snapshot.inbox.length; i++) {
    const m = snapshot.inbox[i];
    insertInbox.run(
      m.id,
      m.date,
      m.category,
      m.subject,
      m.body,
      m.sender,
      m.read ? 1 : 0,
      m.mandatoryAction !== undefined ? (m.mandatoryAction ? 1 : 0) : null,
      m.relatedFixtureId ?? null,
      m.relatedClubId ?? null,
      m.relatedPlayerId ?? null,
      i,
    );
  }
}

/**
 * Creates a brand-new per-save SQLite database initialized with `snapshot`.
 */
export function createSaveDb(
  dataDir: string,
  saveId: string,
  snapshot: WorldSnapshot,
  userClubId: string,
  managerName: string,
): void {
  const dbPath = getSaveDbPath(dataDir, saveId);
  closeTrackedHandlesForPath(dbPath);
  fs.rmSync(dbPath, { force: true });
  removeSqliteSidecars(dbPath);

  const sqlite = openConfiguredSqlite(dbPath);
  try {
    sqlite.exec(SAVE_DDL);
    const now = Date.now();
    const tx = sqlite.transaction(() => {
      sqlite
        .prepare(
          `INSERT INTO meta_state (
            id, schema_version, seed, season_year, "current_date",
            user_club_id, manager_name, season_history_json, updated_at
          ) VALUES (1, 1, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          snapshot.seed,
          snapshot.seasonYear,
          snapshot.currentDate,
          userClubId,
          managerName,
          snapshot.seasonHistory !== undefined ? JSON.stringify(snapshot.seasonHistory) : null,
          now,
        );
      writeWorldEntities(sqlite, snapshot);
    });
    tx();
  } finally {
    if (sqlite.open) {
      sqlite.close();
    }
  }
}

/**
 * Reads save metadata (`userClubId`, `managerName`, date, seed, season history) from a save DB.
 */
export function getSaveMetaState(dataDir: string, saveId: string): SaveMetaState {
  const saveDb = openSaveDb(dataDir, saveId);
  try {
    const row = saveDb.sqlite
      .prepare(
        `SELECT schema_version, seed, season_year, "current_date", user_club_id, manager_name, season_history_json, updated_at
         FROM meta_state WHERE id = 1`,
      )
      .get() as
      | {
          schema_version: number;
          seed: number;
          season_year: number;
          current_date: string;
          user_club_id: string;
          manager_name: string;
          season_history_json: string | null;
          updated_at: number;
        }
      | undefined;

    if (!row) {
      throw new Error(`Missing meta_state in save database: ${saveId}`);
    }

    return {
      schemaVersion: row.schema_version,
      seed: row.seed,
      seasonYear: row.season_year,
      currentDate: row.current_date,
      userClubId: row.user_club_id,
      managerName: row.manager_name,
      ...(row.season_history_json !== null
        ? { seasonHistory: JSON.parse(row.season_history_json) as SeasonSummary[] }
        : {}),
      updatedAt: row.updated_at,
    };
  } finally {
    saveDb.close();
  }
}

/**
 * Hydrates a complete `WorldSnapshot` from a per-save SQLite database.
 */
export function loadWorldSnapshot(dataDir: string, saveId: string): WorldSnapshot {
  const saveDb = openSaveDb(dataDir, saveId);
  try {
    const sqlite = saveDb.sqlite;
    const readTx = sqlite.transaction((): WorldSnapshot => {
      const metaRow = sqlite
        .prepare(
          `SELECT seed, season_year, "current_date", season_history_json FROM meta_state WHERE id = 1`,
        )
        .get() as
        | {
            seed: number;
            season_year: number;
            current_date: string;
            season_history_json: string | null;
          }
        | undefined;

      if (!metaRow) {
        throw new Error(`Missing meta_state in save database: ${saveId}`);
      }

      const nationRows = sqlite
        .prepare('SELECT id, code, name, reputation FROM nations ORDER BY sort_order ASC')
        .all() as Array<{ id: string; code: string; name: string; reputation: number | null }>;
      const nations: Nation[] = nationRows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        ...(r.reputation !== null ? { reputation: r.reputation } : {}),
      }));

      const leagueRows = sqlite
        .prepare(
          `SELECT id, slot_key, nation_id, name, tier, team_count,
                  promotion_spots, promotion_playoff_spots,
                  relegation_spots, relegation_playoff_spots, reputation
           FROM leagues ORDER BY sort_order ASC`,
        )
        .all() as Array<{
        id: string;
        slot_key: string;
        nation_id: string;
        name: string;
        tier: number;
        team_count: number;
        promotion_spots: number;
        promotion_playoff_spots: number;
        relegation_spots: number;
        relegation_playoff_spots: number;
        reputation: number;
      }>;
      const leagues: League[] = leagueRows.map((r) => ({
        id: r.id,
        slotKey: r.slot_key,
        nationId: r.nation_id,
        name: r.name,
        tier: r.tier as 1 | 2,
        teamCount: r.team_count,
        promotionSpots: r.promotion_spots,
        promotionPlayoffSpots: r.promotion_playoff_spots,
        relegationSpots: r.relegation_spots,
        relegationPlayoffSpots: r.relegation_playoff_spots,
        reputation: r.reputation,
      }));

      const clubRows = sqlite
        .prepare(
          `SELECT id, slot_key, name, short_name, nation_id, league_id, is_outer_world,
                  primary_color, secondary_color, reputation, stadium_name, stadium_capacity,
                  balance_usd, transfer_budget_usd, wage_budget_weekly_usd,
                  facilities_json, staff_summary_json, tactical_cohesion,
                  rival_club_ids_json, board_confidence
           FROM clubs ORDER BY sort_order ASC`,
        )
        .all() as Array<{
        id: string;
        slot_key: string;
        name: string;
        short_name: string;
        nation_id: string;
        league_id: string;
        is_outer_world: number;
        primary_color: string;
        secondary_color: string;
        reputation: number;
        stadium_name: string;
        stadium_capacity: number;
        balance_usd: number;
        transfer_budget_usd: number;
        wage_budget_weekly_usd: number;
        facilities_json: string;
        staff_summary_json: string;
        tactical_cohesion: number | null;
        rival_club_ids_json: string | null;
        board_confidence: number | null;
      }>;
      const clubs: Club[] = clubRows.map((r) => ({
        id: r.id,
        slotKey: r.slot_key,
        name: r.name,
        shortName: r.short_name,
        nationId: r.nation_id,
        leagueId: r.league_id,
        isOuterWorld: r.is_outer_world === 1,
        primaryColor: r.primary_color,
        secondaryColor: r.secondary_color,
        reputation: r.reputation,
        stadiumName: r.stadium_name,
        stadiumCapacity: r.stadium_capacity,
        balanceUsd: r.balance_usd,
        transferBudgetUsd: r.transfer_budget_usd,
        wageBudgetWeeklyUsd: r.wage_budget_weekly_usd,
        facilities: JSON.parse(r.facilities_json) as ClubFacilities,
        staffSummary: JSON.parse(r.staff_summary_json) as ClubStaffSummary,
        ...(r.tactical_cohesion !== null ? { tacticalCohesion: r.tactical_cohesion } : {}),
        ...(r.rival_club_ids_json !== null
          ? { rivalClubIds: JSON.parse(r.rival_club_ids_json) as string[] }
          : {}),
        ...(r.board_confidence !== null ? { boardConfidence: r.board_confidence } : {}),
      }));

      const playerRows = sqlite
        .prepare(
          `SELECT id, club_id, name, short_name, nationality, age, date_of_birth,
                  preferred_foot, primary_position, positions_json, attributes_json,
                  condition, sharpness, fatigue, morale, form,
                  knock_severity, injury_days_remaining, injury_type, suspended_matches,
                  shirt_number, market_value_usd, wage, contract_expiry,
                  agreed_playing_time, season_stats_json, extras_json
           FROM players ORDER BY sort_order ASC`,
        )
        .all() as Array<{
        id: string;
        club_id: string;
        name: string;
        short_name: string;
        nationality: string;
        age: number;
        date_of_birth: string;
        preferred_foot: string;
        primary_position: string;
        positions_json: string;
        attributes_json: string;
        condition: number;
        sharpness: number;
        fatigue: number;
        morale: number;
        form: number;
        knock_severity: number;
        injury_days_remaining: number;
        injury_type: string | null;
        suspended_matches: number;
        shirt_number: number;
        market_value_usd: number;
        wage: number;
        contract_expiry: string;
        agreed_playing_time: string;
        season_stats_json: string;
        extras_json: string;
      }>;
      const players: Player[] = playerRows.map((r) => {
        const attrs = JSON.parse(r.attributes_json) as PlayerAttrsPayload;
        const extras = JSON.parse(r.extras_json) as PlayerExtras;
        return {
          id: r.id,
          clubId: r.club_id,
          name: r.name,
          shortName: r.short_name,
          nationality: r.nationality,
          age: r.age,
          dateOfBirth: r.date_of_birth,
          preferredFoot: r.preferred_foot as PreferredFoot,
          positions: JSON.parse(r.positions_json) as Record<PositionCode, number>,
          primaryPosition: r.primary_position as PositionCode,
          technical: attrs.technical,
          mental: attrs.mental,
          physical: attrs.physical,
          goalkeeping: attrs.goalkeeping,
          hidden: attrs.hidden,
          condition: r.condition,
          sharpness: r.sharpness,
          fatigue: r.fatigue,
          morale: r.morale,
          form: r.form,
          knockSeverity: r.knock_severity as KnockSeverity,
          injuryDaysRemaining: r.injury_days_remaining,
          injuryType: r.injury_type,
          suspendedMatches: r.suspended_matches,
          shirtNumber: r.shirt_number,
          marketValueUsd: r.market_value_usd,
          wageWeeklyUsd: r.wage,
          contractExpiry: r.contract_expiry,
          agreedPlayingTime: r.agreed_playing_time as AgreedPlayingTime,
          seasonStats: JSON.parse(r.season_stats_json) as PlayerSeasonStats,
          ...extras,
        };
      });

      const staffRows = sqlite
        .prepare(
          `SELECT id, club_id, name, nationality, age, role,
                  attributes_json, wage_weekly_usd, contract_expiry, reputation
           FROM staff ORDER BY sort_order ASC`,
        )
        .all() as Array<{
        id: string;
        club_id: string;
        name: string;
        nationality: string;
        age: number;
        role: string;
        attributes_json: string;
        wage_weekly_usd: number;
        contract_expiry: string;
        reputation: number | null;
      }>;
      const staff: StaffProfile[] = staffRows.map((r) => ({
        id: r.id,
        clubId: r.club_id,
        name: r.name,
        nationality: r.nationality,
        age: r.age,
        role: r.role as StaffRole,
        attributes: JSON.parse(r.attributes_json) as StaffAttributes,
        wageWeeklyUsd: r.wage_weekly_usd,
        contractExpiry: r.contract_expiry,
        ...(r.reputation !== null ? { reputation: r.reputation } : {}),
      }));

      const tacticRows = sqlite
        .prepare(
          `SELECT tactic_key, id, club_id, name, formation, mentality,
                  instructions_json, slots_json, bench_ids_json, familiarity
           FROM tactics`,
        )
        .all() as Array<{
        tactic_key: string;
        id: string;
        club_id: string;
        name: string;
        formation: string;
        mentality: string;
        instructions_json: string;
        slots_json: string;
        bench_ids_json: string;
        familiarity: number;
      }>;
      const tactics: Record<string, Tactic> = {};
      for (const r of tacticRows) {
        tactics[r.tactic_key] = {
          id: r.id,
          clubId: r.club_id,
          name: r.name,
          formation: r.formation as Tactic['formation'],
          mentality: r.mentality as Tactic['mentality'],
          instructions: JSON.parse(r.instructions_json) as Tactic['instructions'],
          slots: JSON.parse(r.slots_json) as Tactic['slots'],
          benchIds: JSON.parse(r.bench_ids_json) as string[],
          familiarity: r.familiarity,
        };
      }

      const fixtureRows = sqlite
        .prepare(
          `SELECT id, league_id, season_year, round, date, home_club_id, away_club_id,
                  status, home_goals, away_goals, is_derby, attendance
           FROM fixtures ORDER BY sort_order ASC`,
        )
        .all() as Array<{
        id: string;
        league_id: string;
        season_year: number;
        round: number;
        date: string;
        home_club_id: string;
        away_club_id: string;
        status: string;
        home_goals: number | null;
        away_goals: number | null;
        is_derby: number | null;
        attendance: number | null;
      }>;
      const fixtures: Fixture[] = fixtureRows.map((r) => ({
        id: r.id,
        leagueId: r.league_id,
        seasonYear: r.season_year,
        round: r.round,
        date: r.date,
        homeClubId: r.home_club_id,
        awayClubId: r.away_club_id,
        status: r.status as Fixture['status'],
        homeGoals: r.home_goals,
        awayGoals: r.away_goals,
        ...(r.is_derby !== null ? { isDerby: r.is_derby === 1 } : {}),
        ...(r.attendance !== null ? { attendance: r.attendance } : {}),
      }));

      const reportRows = sqlite
        .prepare('SELECT fixture_id, report_json FROM match_reports')
        .all() as Array<{ fixture_id: string; report_json: string }>;
      const matchReports: Record<string, MatchReport> = {};
      for (const r of reportRows) {
        matchReports[r.fixture_id] = JSON.parse(r.report_json) as MatchReport;
      }

      const inboxRows = sqlite
        .prepare(
          `SELECT id, date, category, subject, body, sender, read,
                  mandatory_action, related_fixture_id, related_club_id, related_player_id
           FROM inbox_messages ORDER BY sort_order ASC`,
        )
        .all() as Array<{
        id: string;
        date: string;
        category: string;
        subject: string;
        body: string;
        sender: string;
        read: number;
        mandatory_action: number | null;
        related_fixture_id: string | null;
        related_club_id: string | null;
        related_player_id: string | null;
      }>;
      const inbox: InboxMessage[] = inboxRows.map((r) => ({
        id: r.id,
        date: r.date,
        category: r.category as InboxCategory,
        subject: r.subject,
        body: r.body,
        sender: r.sender,
        read: r.read === 1,
        ...(r.mandatory_action !== null ? { mandatoryAction: r.mandatory_action === 1 } : {}),
        ...(r.related_fixture_id !== null ? { relatedFixtureId: r.related_fixture_id } : {}),
        ...(r.related_club_id !== null ? { relatedClubId: r.related_club_id } : {}),
        ...(r.related_player_id !== null ? { relatedPlayerId: r.related_player_id } : {}),
      }));

      return {
        seed: metaRow.seed,
        seasonYear: metaRow.season_year,
        currentDate: metaRow.current_date,
        nations,
        leagues,
        clubs,
        players,
        staff,
        tactics,
        fixtures,
        inbox,
        matchReports,
        ...(metaRow.season_history_json !== null
          ? { seasonHistory: JSON.parse(metaRow.season_history_json) as SeasonSummary[] }
          : {}),
      };
    });

    return readTx();
  } finally {
    saveDb.close();
  }
}

/**
 * Atomically persists an updated `WorldSnapshot` to an existing per-save SQLite database.
 */
export function persistWorldChanges(
  dataDir: string,
  saveId: string,
  snapshot: WorldSnapshot,
): void {
  const saveDb = openSaveDb(dataDir, saveId);
  try {
    const now = Date.now();
    const tx = saveDb.sqlite.transaction(() => {
      const result = saveDb.sqlite
        .prepare(
          `UPDATE meta_state
           SET seed = ?, season_year = ?, "current_date" = ?, season_history_json = ?, updated_at = ?
           WHERE id = 1`,
        )
        .run(
          snapshot.seed,
          snapshot.seasonYear,
          snapshot.currentDate,
          snapshot.seasonHistory !== undefined ? JSON.stringify(snapshot.seasonHistory) : null,
          now,
        );
      if (result.changes === 0) {
        throw new Error(`Missing meta_state in save database: ${saveId}`);
      }
      writeWorldEntities(saveDb.sqlite, snapshot);
    });
    tx.immediate();
  } finally {
    saveDb.close();
  }
}

/**
 * Closes open handles and deletes the save database, SQLite sidecars, and checkpoint directory.
 */
export function deleteSaveFiles(dataDir: string, saveId: string): void {
  const dbPath = getSaveDbPath(dataDir, saveId);
  const checkpointsDir = getCheckpointsDir(dataDir, saveId);
  closeTrackedHandlesForPath(dbPath);
  fs.rmSync(dbPath, { force: true });
  removeSqliteSidecars(dbPath);
  fs.rmSync(checkpointsDir, { recursive: true, force: true });
}
