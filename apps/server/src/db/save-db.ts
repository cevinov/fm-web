import fs from 'node:fs';
import type Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import {
  FREE_AGENT_CLUB_ID,
  FREE_AGENT_STAFF_CLUB_ID,
  createDefaultClubDelegation,
  createDefaultManagerState,
  createInitialBoardExpectations,
  createRng,
  generateFreeAgentPool,
  generateStaffMarketPool,
  generateU21FixturesForLeague,
  getDefaultCoachingAssignments,
  type ActiveLoan,
  type AwardRecord,
  type BoardExpectation,
  type BoardRequest,
  type ClubDelegationSettings,
  type ClubTrainingPlan,
  type ContractNegotiation,
  type CupCompetition,
  type CupTie,
  type DevelopmentLogEntry,
  type DynamicsEvent,
  type EuropeanStandingRow,
  type FinanceLedgerEntry,
  type Fixture,
  type InboxMessage,
  type InstallmentSchedule,
  type InternationalCapRecord,
  type InternationalTournamentSummary,
  type JobVacancy,
  type League,
  type ManagerHistoryEntry,
  type ManagerPerformanceState,
  type MatchReport,
  type Nation,
  type PendingTransfer,
  type Player,
  type PlayerConcern,
  type PlayerPromise,
  type PlayerTrainingFocus,
  type PressConference,
  type ScoutingAssignment,
  type ScoutingKnowledgeEntry,
  type SeasonSummary,
  type ShortlistEntry,
  type StaffCoachingAssignment,
  type StaffProfile,
  type Tactic,
  type TransferClause,
  type TransferHistoryEntry,
  type TransferOffer,
  type TrophyRecord,
  type U21Fixture,
  type WorldSnapshot,
  type YouthIntakeCandidate,
} from '@fm-web/engine';
import {
  mapActiveLoanRow,
  mapAwardHistoryRow,
  mapBoardExpectationRow,
  mapBoardRequestRow,
  mapClubDelegationRow,
  mapClubRow,
  mapContractNegotiationRow,
  mapCupCompetitionRow,
  mapCupTieRow,
  mapDevelopmentLogRow,
  mapDynamicsLogRow,
  mapEuropeanStandingRow,
  mapFinanceLedgerRow,
  mapFixtureRow,
  mapInboxRow,
  mapInstallmentScheduleRow,
  mapInternationalStatRow,
  mapInternationalTournamentRow,
  mapJobVacancyRow,
  mapLeagueRow,
  mapManagerHistoryRow,
  mapNationRow,
  mapPendingTransferRow,
  mapPlayerConcernRow,
  mapPlayerPromiseRow,
  mapPlayerRow,
  mapPlayerTrainingFocusRow,
  mapPressConferenceRow,
  mapScoutingAssignmentRow,
  mapScoutingKnowledgeRow,
  mapShortlistRow,
  mapStaffCoachingAssignmentRow,
  mapStaffRow,
  mapTacticRow,
  mapTrainingPlanRow,
  mapTransferClauseRow,
  mapTransferHistoryRow,
  mapTransferOfferRow,
  mapTrophyRow,
  mapU21FixtureRow,
  mapYouthIntakeRow,
  serializeJobInterviewJson,
  serializePlayerAttributes,
  serializePlayerExtras,
  type ActiveLoanRowRecord,
  type AwardHistoryRowRecord,
  type BoardExpectationRowRecord,
  type BoardRequestRowRecord,
  type ClubDelegationRowRecord,
  type ClubRowRecord,
  type ContractNegotiationRowRecord,
  type CupCompetitionRowRecord,
  type CupTieRowRecord,
  type DevelopmentLogRowRecord,
  type DynamicsLogRowRecord,
  type EuropeanStandingRowRecord,
  type FinanceLedgerRowRecord,
  type FixtureRowRecord,
  type InboxRowRecord,
  type InstallmentScheduleRowRecord,
  type InternationalStatRowRecord,
  type InternationalTournamentRowRecord,
  type JobVacancyRowRecord,
  type LeagueRowRecord,
  type ManagerHistoryRowRecord,
  type NationRowRecord,
  type PendingTransferRowRecord,
  type PlayerConcernRowRecord,
  type PlayerPromiseRowRecord,
  type PlayerRowRecord,
  type PlayerTrainingFocusRowRecord,
  type PressConferenceRowRecord,
  type ScoutingAssignmentRowRecord,
  type ScoutingKnowledgeRowRecord,
  type ShortlistRowRecord,
  type StaffCoachingAssignmentRowRecord,
  type StaffRowRecord,
  type TacticRowRecord,
  type TrainingPlanRowRecord,
  type TransferClauseRowRecord,
  type TransferHistoryRowRecord,
  type TransferOfferRowRecord,
  type TrophyRowRecord,
  type U21FixtureRowRecord,
  type YouthIntakeRowRecord,
} from './save-mappers.js';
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
  managerState?: ManagerPerformanceState;
  revealAttributes: boolean;
  mediaHeat: number;
  lastTeamMeetingDate: string | null;
  updatedAt: number;
}

const CURRENT_SCHEMA_VERSION = 5;

const MILESTONE_5_TABLES_DDL = `
CREATE TABLE IF NOT EXISTS cup_competitions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  nation_id TEXT,
  season_year INTEGER NOT NULL,
  current_round INTEGER NOT NULL,
  total_rounds INTEGER NOT NULL,
  status TEXT NOT NULL,
  winner_club_id TEXT,
  runner_up_club_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_cup_competitions_season_year ON cup_competitions(season_year);
CREATE INDEX IF NOT EXISTS idx_cup_competitions_kind ON cup_competitions(kind);

CREATE TABLE IF NOT EXISTS cup_ties (
  id TEXT PRIMARY KEY,
  competition_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  season_year INTEGER NOT NULL,
  round_number INTEGER NOT NULL,
  round_name TEXT NOT NULL,
  leg INTEGER NOT NULL DEFAULT 1,
  date TEXT NOT NULL,
  home_club_id TEXT NOT NULL,
  away_club_id TEXT NOT NULL,
  status TEXT NOT NULL,
  home_goals INTEGER,
  away_goals INTEGER,
  extra_time INTEGER,
  et_home_goals INTEGER,
  et_away_goals INTEGER,
  pen_home_goals INTEGER,
  pen_away_goals INTEGER,
  winner_club_id TEXT,
  prize_usd INTEGER
);
CREATE INDEX IF NOT EXISTS idx_cup_ties_competition_id ON cup_ties(competition_id);
CREATE INDEX IF NOT EXISTS idx_cup_ties_date ON cup_ties(date);
CREATE INDEX IF NOT EXISTS idx_cup_ties_status ON cup_ties(status);
CREATE INDEX IF NOT EXISTS idx_cup_ties_season_year ON cup_ties(season_year);

CREATE TABLE IF NOT EXISTS european_standings (
  competition_id TEXT NOT NULL,
  season_year INTEGER NOT NULL,
  club_id TEXT NOT NULL,
  played INTEGER NOT NULL DEFAULT 0,
  won INTEGER NOT NULL DEFAULT 0,
  drawn INTEGER NOT NULL DEFAULT 0,
  lost INTEGER NOT NULL DEFAULT 0,
  goals_for INTEGER NOT NULL DEFAULT 0,
  goals_against INTEGER NOT NULL DEFAULT 0,
  goal_difference INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  qualified_zone TEXT NOT NULL,
  PRIMARY KEY (competition_id, season_year, club_id)
);
CREATE INDEX IF NOT EXISTS idx_european_standings_comp_season ON european_standings(competition_id, season_year);

CREATE TABLE IF NOT EXISTS awards_history (
  id TEXT PRIMARY KEY,
  season_year INTEGER NOT NULL,
  competition_id TEXT NOT NULL,
  competition_name TEXT NOT NULL,
  award_type TEXT NOT NULL,
  winner_id TEXT NOT NULL,
  winner_name TEXT NOT NULL,
  club_id TEXT NOT NULL,
  club_name TEXT NOT NULL,
  stat_line TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_awards_history_season_year ON awards_history(season_year);
CREATE INDEX IF NOT EXISTS idx_awards_history_award_type ON awards_history(award_type);

CREATE TABLE IF NOT EXISTS trophies (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  manager_name TEXT NOT NULL,
  competition_id TEXT NOT NULL,
  competition_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  season_year INTEGER NOT NULL,
  date TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trophies_club_id ON trophies(club_id);
CREATE INDEX IF NOT EXISTS idx_trophies_season_year ON trophies(season_year);

CREATE TABLE IF NOT EXISTS international_stats (
  player_id TEXT PRIMARY KEY,
  caps INTEGER NOT NULL DEFAULT 0,
  goals INTEGER NOT NULL DEFAULT 0,
  last_called_up_date TEXT
);
CREATE INDEX IF NOT EXISTS idx_international_stats_caps ON international_stats(caps);

CREATE TABLE IF NOT EXISTS international_tournaments (
  id TEXT PRIMARY KEY,
  season_year INTEGER NOT NULL,
  name TEXT NOT NULL,
  winner_nation TEXT NOT NULL,
  runner_up_nation TEXT NOT NULL,
  golden_boot_player_name TEXT NOT NULL,
  golden_boot_goals INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL,
  date TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_international_tournaments_season_year ON international_tournaments(season_year);
`;

const MILESTONE_4_TABLES_DDL = `
CREATE TABLE IF NOT EXISTS player_concerns (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  concern_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_date TEXT NOT NULL,
  status TEXT NOT NULL,
  last_chat_date TEXT,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_player_concerns_club_id ON player_concerns(club_id);
CREATE INDEX IF NOT EXISTS idx_player_concerns_player_id ON player_concerns(player_id);
CREATE INDEX IF NOT EXISTS idx_player_concerns_status ON player_concerns(status);

CREATE TABLE IF NOT EXISTS dynamics_log (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  date TEXT NOT NULL,
  event_type TEXT NOT NULL,
  actor_id TEXT,
  summary TEXT NOT NULL,
  morale_delta REAL NOT NULL DEFAULT 0,
  atmosphere_delta REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_dynamics_log_club_id ON dynamics_log(club_id);
CREATE INDEX IF NOT EXISTS idx_dynamics_log_date ON dynamics_log(date);

CREATE TABLE IF NOT EXISTS press_conferences (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  fixture_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  questions_json TEXT NOT NULL,
  answers_json TEXT NOT NULL,
  delegated INTEGER NOT NULL DEFAULT 0,
  summary TEXT,
  created_date TEXT NOT NULL,
  completed_date TEXT
);
CREATE INDEX IF NOT EXISTS idx_press_conferences_club_id ON press_conferences(club_id);
CREATE INDEX IF NOT EXISTS idx_press_conferences_status ON press_conferences(status);
CREATE INDEX IF NOT EXISTS idx_press_conferences_fixture_id ON press_conferences(fixture_id);

CREATE TABLE IF NOT EXISTS board_requests (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  request_type TEXT NOT NULL,
  status TEXT NOT NULL,
  cost_usd INTEGER NOT NULL,
  amount_usd INTEGER,
  payload_json TEXT,
  rationale TEXT NOT NULL,
  response_message TEXT NOT NULL,
  persuaded INTEGER NOT NULL DEFAULT 0,
  requested_date TEXT NOT NULL,
  target_date TEXT,
  completed_date TEXT
);
CREATE INDEX IF NOT EXISTS idx_board_requests_club_id ON board_requests(club_id);
CREATE INDEX IF NOT EXISTS idx_board_requests_status ON board_requests(status);

CREATE TABLE IF NOT EXISTS job_vacancies (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  league_id TEXT NOT NULL,
  tier INTEGER NOT NULL,
  min_reputation INTEGER NOT NULL,
  reason TEXT NOT NULL,
  posted_date TEXT NOT NULL,
  status TEXT NOT NULL,
  interview_json TEXT,
  offer_date TEXT,
  offer_expires_date TEXT
);
CREATE INDEX IF NOT EXISTS idx_job_vacancies_club_id ON job_vacancies(club_id);
CREATE INDEX IF NOT EXISTS idx_job_vacancies_status ON job_vacancies(status);

CREATE TABLE IF NOT EXISTS manager_history (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  club_name TEXT NOT NULL,
  league_id TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT,
  reason TEXT NOT NULL,
  played INTEGER NOT NULL DEFAULT 0,
  won INTEGER NOT NULL DEFAULT 0,
  drawn INTEGER NOT NULL DEFAULT 0,
  lost INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_manager_history_club_id ON manager_history(club_id);
`;

const MILESTONE_3_TABLES_DDL = `
CREATE TABLE IF NOT EXISTS scouting_knowledge (
  club_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  knowledge_pct INTEGER NOT NULL DEFAULT 0,
  updated_date TEXT NOT NULL,
  PRIMARY KEY (club_id, player_id)
);
CREATE INDEX IF NOT EXISTS idx_scouting_knowledge_club_id ON scouting_knowledge(club_id);

CREATE TABLE IF NOT EXISTS training_plans (
  club_id TEXT PRIMARY KEY,
  focus TEXT NOT NULL,
  intensity TEXT NOT NULL,
  updated_date TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS player_training_focus (
  player_id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  focus_area TEXT NOT NULL,
  target_position TEXT,
  updated_date TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_player_training_focus_club_id ON player_training_focus(club_id);

CREATE TABLE IF NOT EXISTS development_log (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  date TEXT NOT NULL,
  season_year INTEGER NOT NULL,
  attribute_key TEXT NOT NULL,
  old_value INTEGER NOT NULL,
  new_value INTEGER NOT NULL,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dev_log_club_id ON development_log(club_id);
CREATE INDEX IF NOT EXISTS idx_dev_log_player_id ON development_log(player_id);

CREATE TABLE IF NOT EXISTS u21_fixtures (
  id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  season_year INTEGER NOT NULL,
  round INTEGER NOT NULL,
  date TEXT NOT NULL,
  home_club_id TEXT NOT NULL,
  away_club_id TEXT NOT NULL,
  status TEXT NOT NULL,
  home_goals INTEGER,
  away_goals INTEGER
);
CREATE INDEX IF NOT EXISTS idx_u21_fixtures_league_id ON u21_fixtures(league_id);
CREATE INDEX IF NOT EXISTS idx_u21_fixtures_date ON u21_fixtures(date);

CREATE TABLE IF NOT EXISTS youth_intakes (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  season_year INTEGER NOT NULL,
  intake_date TEXT NOT NULL,
  player_json TEXT NOT NULL,
  status TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_youth_intakes_club_id ON youth_intakes(club_id);

CREATE TABLE IF NOT EXISTS staff_coaching_assignments (
  club_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  category TEXT NOT NULL,
  PRIMARY KEY (club_id, staff_id, category)
);
CREATE INDEX IF NOT EXISTS idx_staff_coaching_club_id ON staff_coaching_assignments(club_id);

CREATE TABLE IF NOT EXISTS club_delegation (
  club_id TEXT PRIMARY KEY,
  delegate_training INTEGER NOT NULL DEFAULT 0,
  delegate_scouting INTEGER NOT NULL DEFAULT 0,
  delegate_u21 INTEGER NOT NULL DEFAULT 1
);
`;

const MILESTONE_2_TABLES_DDL = `
CREATE TABLE IF NOT EXISTS contract_negotiations (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL,
  club_id TEXT NOT NULL,
  linked_offer_id TEXT,
  negotiation_type TEXT NOT NULL,
  status TEXT NOT NULL,
  round INTEGER NOT NULL DEFAULT 1,
  patience INTEGER NOT NULL DEFAULT 100,
  current_demand_json TEXT NOT NULL,
  last_offer_json TEXT,
  negotiation_log_json TEXT NOT NULL DEFAULT '[]',
  created_date TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contract_negotiations_player_id ON contract_negotiations(player_id);
CREATE INDEX IF NOT EXISTS idx_contract_negotiations_club_id ON contract_negotiations(club_id);
CREATE INDEX IF NOT EXISTS idx_contract_negotiations_status ON contract_negotiations(status);

CREATE TABLE IF NOT EXISTS active_loans (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL,
  parent_club_id TEXT NOT NULL,
  borrowing_club_id TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  wage_split_pct INTEGER NOT NULL,
  monthly_fee_usd INTEGER NOT NULL,
  optional_buy_fee_usd INTEGER,
  mandatory_buy_fee_usd INTEGER,
  recallable INTEGER,
  pre_agreed_contract_json TEXT,
  status TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_active_loans_player_id ON active_loans(player_id);
CREATE INDEX IF NOT EXISTS idx_active_loans_parent_club_id ON active_loans(parent_club_id);
CREATE INDEX IF NOT EXISTS idx_active_loans_borrowing_club_id ON active_loans(borrowing_club_id);
CREATE INDEX IF NOT EXISTS idx_active_loans_status ON active_loans(status);

CREATE TABLE IF NOT EXISTS pending_transfers (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL,
  from_club_id TEXT NOT NULL,
  to_club_id TEXT NOT NULL,
  transfer_type TEXT NOT NULL,
  effective_date TEXT NOT NULL,
  fee_usd INTEGER NOT NULL,
  installment_amount_usd INTEGER NOT NULL DEFAULT 0,
  installment_months INTEGER NOT NULL DEFAULT 0,
  bonuses_json TEXT NOT NULL DEFAULT '{}',
  sell_on_pct INTEGER NOT NULL DEFAULT 0,
  contract_terms_json TEXT,
  loan_terms_json TEXT,
  status TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pending_transfers_effective_date ON pending_transfers(effective_date);
CREATE INDEX IF NOT EXISTS idx_pending_transfers_status ON pending_transfers(status);
CREATE INDEX IF NOT EXISTS idx_pending_transfers_player_id ON pending_transfers(player_id);

CREATE TABLE IF NOT EXISTS installment_schedules (
  id TEXT PRIMARY KEY,
  from_club_id TEXT NOT NULL,
  to_club_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  monthly_amount_usd INTEGER NOT NULL,
  remaining_months INTEGER NOT NULL,
  next_due_date TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_installment_schedules_from_club_id ON installment_schedules(from_club_id);
CREATE INDEX IF NOT EXISTS idx_installment_schedules_to_club_id ON installment_schedules(to_club_id);
CREATE INDEX IF NOT EXISTS idx_installment_schedules_next_due_date ON installment_schedules(next_due_date);

CREATE TABLE IF NOT EXISTS transfer_clauses (
  id TEXT PRIMARY KEY,
  from_club_id TEXT NOT NULL,
  to_club_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  clause_type TEXT NOT NULL,
  threshold INTEGER NOT NULL,
  current_progress INTEGER NOT NULL DEFAULT 0,
  payout_usd INTEGER NOT NULL,
  status TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transfer_clauses_player_id ON transfer_clauses(player_id);
CREATE INDEX IF NOT EXISTS idx_transfer_clauses_status ON transfer_clauses(status);

CREATE TABLE IF NOT EXISTS transfer_history (
  id TEXT PRIMARY KEY,
  season_year INTEGER NOT NULL,
  date TEXT NOT NULL,
  player_id TEXT NOT NULL,
  player_name TEXT NOT NULL,
  from_club_id TEXT NOT NULL,
  from_club_name TEXT NOT NULL,
  to_club_id TEXT NOT NULL,
  to_club_name TEXT NOT NULL,
  transfer_type TEXT NOT NULL,
  fee_usd INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transfer_history_season_year ON transfer_history(season_year);
CREATE INDEX IF NOT EXISTS idx_transfer_history_date ON transfer_history(date);
CREATE INDEX IF NOT EXISTS idx_transfer_history_player_id ON transfer_history(player_id);

CREATE TABLE IF NOT EXISTS shortlist (
  club_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  added_date TEXT NOT NULL,
  PRIMARY KEY (club_id, player_id)
);
CREATE INDEX IF NOT EXISTS idx_shortlist_club_id ON shortlist(club_id);

CREATE TABLE IF NOT EXISTS finance_ledger (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  season_year INTEGER NOT NULL,
  month TEXT NOT NULL,
  date TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_usd INTEGER NOT NULL,
  description TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_finance_ledger_club_id ON finance_ledger(club_id);
CREATE INDEX IF NOT EXISTS idx_finance_ledger_season_year ON finance_ledger(season_year);
CREATE INDEX IF NOT EXISTS idx_finance_ledger_month ON finance_ledger(month);
`;

const SAVE_DDL = `
CREATE TABLE IF NOT EXISTS meta_state (
  id INTEGER PRIMARY KEY,
  schema_version INTEGER NOT NULL DEFAULT 2,
  seed INTEGER NOT NULL,
  season_year INTEGER NOT NULL,
  "current_date" TEXT NOT NULL,
  user_club_id TEXT NOT NULL,
  manager_name TEXT NOT NULL,
  season_history_json TEXT,
  manager_state_json TEXT,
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
  fixture_id TEXT PRIMARY KEY,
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
  related_offer_id TEXT,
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
  monthly_loan_fee_usd INTEGER,
  optional_buy_fee_usd INTEGER,
  mandatory_buy_fee_usd INTEGER,
  loan_end_date TEXT,
  status TEXT NOT NULL,
  round INTEGER NOT NULL DEFAULT 1,
  patience INTEGER NOT NULL DEFAULT 100,
  last_actor TEXT NOT NULL DEFAULT 'USER',
  negotiation_log_json TEXT NOT NULL DEFAULT '[]',
  asking_price_usd INTEGER,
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
  target_max_position INTEGER,
  importance TEXT NOT NULL,
  board_confidence INTEGER NOT NULL,
  status TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_board_expectations_club_id ON board_expectations(club_id);
${MILESTONE_2_TABLES_DDL}
${MILESTONE_3_TABLES_DDL}
${MILESTONE_4_TABLES_DDL}
${MILESTONE_5_TABLES_DDL}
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

function ensureColumnsExist(
  sqlite: Database.Database,
  tableName: string,
  columns: ReadonlyArray<{ name: string; definition: string }>,
): void {
  const existing = new Set(
    (sqlite.pragma(`table_info(${tableName})`) as Array<{ name: string }>).map((c) => c.name),
  );
  if (existing.size === 0) {
    return;
  }
  for (const col of columns) {
    if (!existing.has(col.name)) {
      sqlite.exec(`ALTER TABLE ${tableName} ADD COLUMN ${col.name} ${col.definition}`);
    }
  }
}

/**
 * Idempotently migrates an existing Milestone 1 save database to the Milestone 2 schema (v2).
 * Safe to invoke on every `openSaveDb` call.
 */
export function ensureMilestone2Schema(sqlite: Database.Database): void {
  sqlite.exec(MILESTONE_2_TABLES_DDL);

  ensureColumnsExist(sqlite, 'meta_state', [
    { name: 'manager_state_json', definition: 'TEXT' },
  ]);

  ensureColumnsExist(sqlite, 'inbox_messages', [
    { name: 'related_offer_id', definition: 'TEXT' },
  ]);

  ensureColumnsExist(sqlite, 'transfer_offers', [
    { name: 'monthly_loan_fee_usd', definition: 'INTEGER' },
    { name: 'loan_end_date', definition: 'TEXT' },
    { name: 'round', definition: 'INTEGER NOT NULL DEFAULT 1' },
    { name: 'patience', definition: 'INTEGER NOT NULL DEFAULT 100' },
    { name: 'last_actor', definition: "TEXT NOT NULL DEFAULT 'USER'" },
    { name: 'negotiation_log_json', definition: "TEXT NOT NULL DEFAULT '[]'" },
    { name: 'asking_price_usd', definition: 'INTEGER' },
  ]);

  ensureColumnsExist(sqlite, 'board_expectations', [
    { name: 'target_max_position', definition: 'INTEGER' },
  ]);

  const metaRow = sqlite
    .prepare('SELECT schema_version FROM meta_state WHERE id = 1')
    .get() as { schema_version: number } | undefined;
  if (metaRow && metaRow.schema_version < 2) {
    sqlite
      .prepare('UPDATE meta_state SET schema_version = 2 WHERE id = 1 AND schema_version < 2')
      .run();
  }
}

/**
 * Idempotently migrates an existing Milestone 1/2 save database to Milestone 3 schema (v3).
 * Safe to invoke on every `openSaveDb` call.
 */
export function ensureMilestone3Schema(sqlite: Database.Database): void {
  sqlite.exec(MILESTONE_3_TABLES_DDL);

  ensureColumnsExist(sqlite, 'meta_state', [
    { name: 'reveal_attributes', definition: 'INTEGER NOT NULL DEFAULT 0' },
  ]);

  ensureColumnsExist(sqlite, 'scouting_assignments', [
    { name: 'focus_position', definition: 'TEXT' },
    { name: 'focus_max_age', definition: 'INTEGER' },
  ]);

  const metaRow = sqlite
    .prepare('SELECT schema_version FROM meta_state WHERE id = 1')
    .get() as { schema_version: number } | undefined;
  if (metaRow && metaRow.schema_version < 3) {
    sqlite
      .prepare('UPDATE meta_state SET schema_version = 3 WHERE id = 1 AND schema_version < 3')
      .run();
  }
}

/**
 * Idempotently migrates an existing Milestone 1/2/3 save database to Milestone 4 schema (v4).
 * Safe to invoke on every `openSaveDb` call with zero data loss.
 */
export function ensureMilestone4Schema(sqlite: Database.Database): void {
  sqlite.exec(MILESTONE_4_TABLES_DDL);

  ensureColumnsExist(sqlite, 'club_delegation', [
    { name: 'delegate_press', definition: 'INTEGER NOT NULL DEFAULT 0' },
  ]);

  ensureColumnsExist(sqlite, 'meta_state', [
    { name: 'media_heat', definition: 'REAL NOT NULL DEFAULT 20' },
    { name: 'last_team_meeting_date', definition: 'TEXT' },
  ]);

  const metaRow = sqlite
    .prepare('SELECT schema_version FROM meta_state WHERE id = 1')
    .get() as { schema_version: number } | undefined;
  if (metaRow && metaRow.schema_version < 4) {
    sqlite
      .prepare('UPDATE meta_state SET schema_version = 4 WHERE id = 1 AND schema_version < 4')
      .run();
  }
}

/**
 * Idempotently migrates an existing Milestone 1/2/3/4 save database to Milestone 5 schema (v5).
 * Safe to invoke on every `openSaveDb` call with zero data loss.
 */
export function ensureMilestone5Schema(sqlite: Database.Database): void {
  sqlite.exec(MILESTONE_5_TABLES_DDL);

  // Drop legacy FK constraint on match_reports(fixture_id -> fixtures.id) so Cup/European ties can store reports
  const matchReportFks = sqlite.pragma('foreign_key_list(match_reports)') as Array<unknown>;
  if (matchReportFks.length > 0) {
    const migrateReports = sqlite.transaction(() => {
      sqlite.exec(`
        CREATE TABLE match_reports_v5 (
          fixture_id TEXT PRIMARY KEY,
          home_club_id TEXT NOT NULL,
          away_club_id TEXT NOT NULL,
          home_goals INTEGER NOT NULL,
          away_goals INTEGER NOT NULL,
          report_json TEXT NOT NULL
        );
        INSERT INTO match_reports_v5 (fixture_id, home_club_id, away_club_id, home_goals, away_goals, report_json)
        SELECT fixture_id, home_club_id, away_club_id, home_goals, away_goals, report_json FROM match_reports;
        DROP TABLE match_reports;
        ALTER TABLE match_reports_v5 RENAME TO match_reports;
      `);
    });
    migrateReports();
  }

  const metaRow = sqlite
    .prepare('SELECT schema_version FROM meta_state WHERE id = 1')
    .get() as { schema_version: number } | undefined;
  if (metaRow && metaRow.schema_version < CURRENT_SCHEMA_VERSION) {
    sqlite
      .prepare('UPDATE meta_state SET schema_version = ? WHERE id = 1 AND schema_version < ?')
      .run(CURRENT_SCHEMA_VERSION, CURRENT_SCHEMA_VERSION);
  }
}

/**
 * Opens an existing per-save SQLite database with WAL mode, foreign keys, auto-migration, and Drizzle bindings.
 */
export function openSaveDb(dataDir: string, saveId: string): SaveDb {
  const dbPath = getSaveDbPath(dataDir, saveId);
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Save database not found: ${saveId}`);
  }
  const sqlite = openConfiguredSqlite(dbPath, { fileMustExist: true });
  trackHandle(dbPath, sqlite);
  ensureMilestone2Schema(sqlite);
  ensureMilestone3Schema(sqlite);
  ensureMilestone4Schema(sqlite);
  ensureMilestone5Schema(sqlite);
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

function insertPlayerRows(
  sqlite: Database.Database,
  playerList: Player[],
  startSortOrder = 0,
): void {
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
  for (let i = 0; i < playerList.length; i++) {
    const p = playerList[i];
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
      serializePlayerAttributes(p),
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
      startSortOrder + i,
    );
  }
}

function insertBoardExpectationRows(
  sqlite: Database.Database,
  expectations: BoardExpectation[],
): void {
  const insertExp = sqlite.prepare(`
    INSERT INTO board_expectations (
      id, club_id, season_year, competition_id, expectation_type,
      target_value, target_max_position, importance, board_confidence,
      status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const exp of expectations) {
    insertExp.run(
      exp.id,
      exp.clubId,
      exp.seasonYear,
      exp.competitionId,
      exp.expectationType,
      exp.targetValue,
      exp.targetMaxPosition ?? null,
      exp.importance,
      exp.boardConfidence,
      exp.status,
      exp.updatedAt ?? 0,
    );
  }
}

function writeWorldEntities(sqlite: Database.Database, snapshot: WorldSnapshot): void {
  // Delete in child-to-parent order to satisfy foreign keys
  sqlite.exec(`
    DELETE FROM international_tournaments;
    DELETE FROM international_stats;
    DELETE FROM trophies;
    DELETE FROM awards_history;
    DELETE FROM european_standings;
    DELETE FROM cup_ties;
    DELETE FROM cup_competitions;
    DELETE FROM manager_history;
    DELETE FROM job_vacancies;
    DELETE FROM board_requests;
    DELETE FROM press_conferences;
    DELETE FROM dynamics_log;
    DELETE FROM player_concerns;
    DELETE FROM player_promises;
    DELETE FROM club_delegation;
    DELETE FROM staff_coaching_assignments;
    DELETE FROM youth_intakes;
    DELETE FROM u21_fixtures;
    DELETE FROM development_log;
    DELETE FROM player_training_focus;
    DELETE FROM training_plans;
    DELETE FROM scouting_knowledge;
    DELETE FROM scouting_assignments;
    DELETE FROM finance_ledger;
    DELETE FROM shortlist;
    DELETE FROM transfer_history;
    DELETE FROM transfer_clauses;
    DELETE FROM installment_schedules;
    DELETE FROM pending_transfers;
    DELETE FROM active_loans;
    DELETE FROM contract_negotiations;
    DELETE FROM transfer_offers;
    DELETE FROM board_expectations;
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

  insertPlayerRows(sqlite, snapshot.players, 0);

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
      mandatory_action, related_fixture_id, related_club_id, related_player_id,
      related_offer_id, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      m.relatedOfferId ?? null,
      i,
    );
  }

  const insertOffer = sqlite.prepare(`
    INSERT INTO transfer_offers (
      id, from_club_id, to_club_id, player_id, offer_type, upfront_fee_usd,
      installments_json, bonuses_json, sell_on_pct, loan_wage_split_pct,
      monthly_loan_fee_usd, optional_buy_fee_usd, mandatory_buy_fee_usd,
      loan_end_date, status, round, patience, last_actor,
      negotiation_log_json, asking_price_usd, expires_date, created_date, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const offer of snapshot.transferOffers ?? []) {
    insertOffer.run(
      offer.id,
      offer.fromClubId,
      offer.toClubId,
      offer.playerId,
      offer.offerType,
      offer.upfrontFeeUsd,
      JSON.stringify(offer.installments),
      JSON.stringify(offer.bonuses),
      offer.sellOnPct,
      offer.loanWageSplitPct,
      offer.monthlyLoanFeeUsd,
      offer.optionalBuyFeeUsd,
      offer.mandatoryBuyFeeUsd,
      offer.loanEndDate,
      offer.status,
      offer.round,
      offer.patience,
      offer.lastActor,
      JSON.stringify(offer.negotiationLog),
      offer.askingPriceUsd ?? null,
      offer.expiresDate,
      offer.createdDate,
      offer.updatedAt ?? 0,
    );
  }

  const insertContractNeg = sqlite.prepare(`
    INSERT INTO contract_negotiations (
      id, player_id, club_id, linked_offer_id, negotiation_type, status,
      round, patience, current_demand_json, last_offer_json,
      negotiation_log_json, created_date, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const neg of snapshot.contractNegotiations ?? []) {
    insertContractNeg.run(
      neg.id,
      neg.playerId,
      neg.clubId,
      neg.linkedOfferId,
      neg.negotiationType,
      neg.status,
      neg.round,
      neg.patience,
      JSON.stringify(neg.currentDemand),
      neg.lastOffer !== null ? JSON.stringify(neg.lastOffer) : null,
      JSON.stringify(neg.negotiationLog),
      neg.createdDate,
      neg.updatedAt ?? 0,
    );
  }

  const insertLoan = sqlite.prepare(`
    INSERT INTO active_loans (
      id, player_id, parent_club_id, borrowing_club_id, start_date, end_date,
      wage_split_pct, monthly_fee_usd, optional_buy_fee_usd, mandatory_buy_fee_usd,
      recallable, pre_agreed_contract_json, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const loan of snapshot.activeLoans ?? []) {
    insertLoan.run(
      loan.id,
      loan.playerId,
      loan.parentClubId,
      loan.borrowingClubId,
      loan.startDate,
      loan.endDate,
      loan.wageSplitPct,
      loan.monthlyFeeUsd,
      loan.optionalBuyFeeUsd,
      loan.mandatoryBuyFeeUsd,
      loan.recallable !== undefined ? (loan.recallable ? 1 : 0) : null,
      loan.preAgreedContract !== null ? JSON.stringify(loan.preAgreedContract) : null,
      loan.status,
    );
  }

  const insertPending = sqlite.prepare(`
    INSERT INTO pending_transfers (
      id, player_id, from_club_id, to_club_id, transfer_type, effective_date,
      fee_usd, installment_amount_usd, installment_months, bonuses_json,
      sell_on_pct, contract_terms_json, loan_terms_json, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const pt of snapshot.pendingTransfers ?? []) {
    insertPending.run(
      pt.id,
      pt.playerId,
      pt.fromClubId,
      pt.toClubId,
      pt.transferType,
      pt.effectiveDate,
      pt.feeUsd,
      pt.installmentAmountUsd,
      pt.installmentMonths,
      JSON.stringify(pt.bonuses),
      pt.sellOnPct,
      pt.contractTerms !== null ? JSON.stringify(pt.contractTerms) : null,
      pt.loanTerms !== null ? JSON.stringify(pt.loanTerms) : null,
      pt.status,
    );
  }

  const insertInstallment = sqlite.prepare(`
    INSERT INTO installment_schedules (
      id, from_club_id, to_club_id, player_id,
      monthly_amount_usd, remaining_months, next_due_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const inst of snapshot.installmentSchedules ?? []) {
    insertInstallment.run(
      inst.id,
      inst.fromClubId,
      inst.toClubId,
      inst.playerId,
      inst.monthlyAmountUsd,
      inst.remainingMonths,
      inst.nextDueDate,
    );
  }

  const insertClause = sqlite.prepare(`
    INSERT INTO transfer_clauses (
      id, from_club_id, to_club_id, player_id, clause_type,
      threshold, current_progress, payout_usd, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const clause of snapshot.transferClauses ?? []) {
    insertClause.run(
      clause.id,
      clause.fromClubId,
      clause.toClubId,
      clause.playerId,
      clause.clauseType,
      clause.threshold,
      clause.currentProgress,
      clause.payoutUsd,
      clause.status,
    );
  }

  const insertHistory = sqlite.prepare(`
    INSERT INTO transfer_history (
      id, season_year, date, player_id, player_name,
      from_club_id, from_club_name, to_club_id, to_club_name,
      transfer_type, fee_usd
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const entry of snapshot.transferHistory ?? []) {
    insertHistory.run(
      entry.id,
      entry.seasonYear,
      entry.date,
      entry.playerId,
      entry.playerName,
      entry.fromClubId,
      entry.fromClubName,
      entry.toClubId,
      entry.toClubName,
      entry.transferType,
      entry.feeUsd,
    );
  }

  const insertShortlist = sqlite.prepare(`
    INSERT INTO shortlist (club_id, player_id, added_date)
    VALUES (?, ?, ?)
  `);
  for (const item of snapshot.shortlist ?? []) {
    insertShortlist.run(item.clubId, item.playerId, item.addedDate);
  }

  const insertLedger = sqlite.prepare(`
    INSERT INTO finance_ledger (
      id, club_id, season_year, month, date, category, amount_usd, description
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const entry of snapshot.financeLedger ?? []) {
    insertLedger.run(
      entry.id,
      entry.clubId,
      entry.seasonYear,
      entry.month,
      entry.date,
      entry.category,
      entry.amountUsd,
      entry.description,
    );
  }

  insertBoardExpectationRows(sqlite, snapshot.boardExpectations ?? []);

  const insertScoutAssign = sqlite.prepare(`
    INSERT INTO scouting_assignments (
      id, club_id, scout_staff_id, target_type, target_id, focus_position, focus_max_age,
      knowledge_pct, report_json, status, started_date, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const sa of snapshot.scoutingAssignments ?? []) {
    insertScoutAssign.run(
      sa.id,
      sa.clubId,
      sa.scoutStaffId,
      sa.targetType,
      sa.targetId,
      sa.focusPosition ?? null,
      sa.focusMaxAge ?? null,
      sa.knowledgePct,
      sa.reportJson ?? null,
      sa.status,
      sa.startedDate,
      sa.updatedAt ?? 0,
    );
  }

  const insertKnowledge = sqlite.prepare(`
    INSERT INTO scouting_knowledge (club_id, player_id, knowledge_pct, updated_date)
    VALUES (?, ?, ?, ?)
  `);
  for (const k of snapshot.scoutingKnowledge ?? []) {
    insertKnowledge.run(k.clubId, k.playerId, k.knowledgePct, k.updatedDate);
  }

  const insertTrainPlan = sqlite.prepare(`
    INSERT INTO training_plans (club_id, focus, intensity, updated_date)
    VALUES (?, ?, ?, ?)
  `);
  for (const tp of snapshot.trainingPlans ?? []) {
    insertTrainPlan.run(tp.clubId, tp.focus, tp.intensity, tp.updatedDate);
  }

  const insertPlayerFocus = sqlite.prepare(`
    INSERT INTO player_training_focus (player_id, club_id, focus_area, target_position, updated_date)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const pf of snapshot.playerTrainingFocus ?? []) {
    insertPlayerFocus.run(
      pf.playerId,
      pf.clubId,
      pf.focusArea,
      pf.targetPosition ?? null,
      pf.updatedDate,
    );
  }

  const insertDevLog = sqlite.prepare(`
    INSERT INTO development_log (
      id, club_id, player_id, date, season_year, attribute_key,
      old_value, new_value, delta, reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const d of snapshot.developmentLog ?? []) {
    insertDevLog.run(
      d.id,
      d.clubId,
      d.playerId,
      d.date,
      d.seasonYear,
      d.attributeKey,
      d.oldValue,
      d.newValue,
      d.delta,
      d.reason,
    );
  }

  const insertU21 = sqlite.prepare(`
    INSERT INTO u21_fixtures (
      id, league_id, season_year, round, date, home_club_id, away_club_id,
      status, home_goals, away_goals
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const fx of snapshot.u21Fixtures ?? []) {
    insertU21.run(
      fx.id,
      fx.leagueId,
      fx.seasonYear,
      fx.round,
      fx.date,
      fx.homeClubId,
      fx.awayClubId,
      fx.status,
      fx.homeGoals,
      fx.awayGoals,
    );
  }

  const insertIntake = sqlite.prepare(`
    INSERT INTO youth_intakes (id, club_id, season_year, intake_date, player_json, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const y of snapshot.youthIntakes ?? []) {
    insertIntake.run(
      y.id,
      y.clubId,
      y.seasonYear,
      y.intakeDate,
      JSON.stringify(y.player),
      y.status,
    );
  }

  const insertCoachAssign = sqlite.prepare(`
    INSERT OR IGNORE INTO staff_coaching_assignments (club_id, staff_id, category)
    VALUES (?, ?, ?)
  `);
  for (const a of snapshot.staffCoachingAssignments ?? []) {
    insertCoachAssign.run(a.clubId, a.staffId, a.category);
  }

  const insertDelegation = sqlite.prepare(`
    INSERT INTO club_delegation (
      club_id, delegate_training, delegate_scouting, delegate_u21, delegate_press
    ) VALUES (?, ?, ?, ?, ?)
  `);
  for (const d of snapshot.clubDelegation ?? []) {
    insertDelegation.run(
      d.clubId,
      d.delegateTraining ? 1 : 0,
      d.delegateScouting ? 1 : 0,
      d.delegateU21 ? 1 : 0,
      d.delegatePress ? 1 : 0,
    );
  }

  const insertPromise = sqlite.prepare(`
    INSERT INTO player_promises (
      id, club_id, player_id, promise_type, description,
      target_date, status, created_date, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const pr of snapshot.playerPromises ?? []) {
    insertPromise.run(
      pr.id,
      pr.clubId,
      pr.playerId,
      pr.promiseType,
      pr.description,
      pr.targetDate,
      pr.status,
      pr.createdDate,
      pr.updatedAt ?? 0,
    );
  }

  const insertConcern = sqlite.prepare(`
    INSERT INTO player_concerns (
      id, club_id, player_id, concern_type, severity, summary,
      created_date, status, last_chat_date, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const c of snapshot.playerConcerns ?? []) {
    insertConcern.run(
      c.id,
      c.clubId,
      c.playerId,
      c.concernType,
      c.severity,
      c.summary,
      c.createdDate,
      c.status,
      c.lastChatDate ?? null,
      c.updatedAt ?? 0,
    );
  }

  const insertDynamicsLog = sqlite.prepare(`
    INSERT INTO dynamics_log (
      id, club_id, date, event_type, actor_id, summary, morale_delta, atmosphere_delta
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const ev of snapshot.dynamicsLog ?? []) {
    insertDynamicsLog.run(
      ev.id,
      ev.clubId,
      ev.date,
      ev.eventType,
      ev.actorId ?? null,
      ev.summary,
      ev.moraleDelta,
      ev.atmosphereDelta,
    );
  }

  const insertPress = sqlite.prepare(`
    INSERT INTO press_conferences (
      id, club_id, fixture_id, kind, status, questions_json,
      answers_json, delegated, summary, created_date, completed_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const pc of snapshot.pressConferences ?? []) {
    insertPress.run(
      pc.id,
      pc.clubId,
      pc.fixtureId,
      pc.kind,
      pc.status,
      JSON.stringify(pc.questions),
      JSON.stringify(pc.answers),
      pc.delegated ? 1 : 0,
      pc.summary,
      pc.createdDate,
      pc.completedDate,
    );
  }

  const insertBoardRequest = sqlite.prepare(`
    INSERT INTO board_requests (
      id, club_id, request_type, status, cost_usd, amount_usd,
      payload_json, rationale, response_message, persuaded,
      requested_date, target_date, completed_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const br of snapshot.boardRequests ?? []) {
    insertBoardRequest.run(
      br.id,
      br.clubId,
      br.requestType,
      br.status,
      br.costUsd,
      br.amountUsd ?? null,
      br.payloadJson ?? null,
      br.rationale,
      br.responseMessage,
      br.persuaded ? 1 : 0,
      br.requestedDate,
      br.targetDate,
      br.completedDate,
    );
  }

  const insertVacancy = sqlite.prepare(`
    INSERT INTO job_vacancies (
      id, club_id, league_id, tier, min_reputation, reason,
      posted_date, status, interview_json, offer_date, offer_expires_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const v of snapshot.jobVacancies ?? []) {
    insertVacancy.run(
      v.id,
      v.clubId,
      v.leagueId,
      v.tier,
      v.minReputation,
      v.reason,
      v.postedDate,
      v.status,
      serializeJobInterviewJson(v.interviewQuestions, v.interviewScore),
      v.offerDate ?? null,
      v.offerExpiresDate ?? null,
    );
  }

  const insertManagerHistory = sqlite.prepare(`
    INSERT INTO manager_history (
      id, club_id, club_name, league_id, start_date, end_date,
      reason, played, won, drawn, lost
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const h of snapshot.managerHistory ?? []) {
    insertManagerHistory.run(
      h.id,
      h.clubId,
      h.clubName,
      h.leagueId,
      h.startDate,
      h.endDate,
      h.reason,
      h.played,
      h.won,
      h.drawn,
      h.lost,
    );
  }

  const insertCupComp = sqlite.prepare(`
    INSERT INTO cup_competitions (
      id, kind, name, nation_id, season_year, current_round, total_rounds,
      status, winner_club_id, runner_up_club_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const c of snapshot.cupCompetitions ?? []) {
    insertCupComp.run(
      c.id,
      c.kind,
      c.name,
      c.nationId ?? null,
      c.seasonYear,
      c.currentRound,
      c.totalRounds,
      c.status,
      c.winnerClubId ?? null,
      c.runnerUpClubId ?? null,
    );
  }

  const insertCupTie = sqlite.prepare(`
    INSERT INTO cup_ties (
      id, competition_id, kind, season_year, round_number, round_name, leg, date,
      home_club_id, away_club_id, status, home_goals, away_goals, extra_time,
      et_home_goals, et_away_goals, pen_home_goals, pen_away_goals,
      winner_club_id, prize_usd
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const t of snapshot.cupTies ?? []) {
    insertCupTie.run(
      t.id,
      t.competitionId,
      t.kind,
      t.seasonYear,
      t.roundNumber,
      t.roundName,
      t.leg,
      t.date,
      t.homeClubId,
      t.awayClubId,
      t.status,
      t.homeGoals ?? null,
      t.awayGoals ?? null,
      t.extraTime !== undefined ? (t.extraTime ? 1 : 0) : null,
      t.etHomeGoals ?? null,
      t.etAwayGoals ?? null,
      t.penHomeGoals ?? null,
      t.penAwayGoals ?? null,
      t.winnerClubId ?? null,
      t.prizeUsd ?? null,
    );
  }

  const insertEuroStanding = sqlite.prepare(`
    INSERT OR REPLACE INTO european_standings (
      competition_id, season_year, club_id, played, won, drawn, lost,
      goals_for, goals_against, goal_difference, points, qualified_zone
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const row of snapshot.europeanStandings ?? []) {
    insertEuroStanding.run(
      row.competitionId,
      row.seasonYear,
      row.clubId,
      row.played,
      row.won,
      row.drawn,
      row.lost,
      row.goalsFor,
      row.goalsAgainst,
      row.goalDifference,
      row.points,
      row.qualifiedZone,
    );
  }

  const insertAward = sqlite.prepare(`
    INSERT INTO awards_history (
      id, season_year, competition_id, competition_name, award_type,
      winner_id, winner_name, club_id, club_name, stat_line
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const a of snapshot.awardsHistory ?? []) {
    insertAward.run(
      a.id,
      a.seasonYear,
      a.competitionId,
      a.competitionName,
      a.awardType,
      a.winnerId,
      a.winnerName,
      a.clubId,
      a.clubName,
      a.statLine,
    );
  }

  const insertTrophy = sqlite.prepare(`
    INSERT INTO trophies (
      id, club_id, manager_name, competition_id, competition_name,
      kind, season_year, date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const tr of snapshot.trophies ?? []) {
    insertTrophy.run(
      tr.id,
      tr.clubId,
      tr.managerName,
      tr.competitionId,
      tr.competitionName,
      tr.kind,
      tr.seasonYear,
      tr.date,
    );
  }

  const insertIntlStat = sqlite.prepare(`
    INSERT OR REPLACE INTO international_stats (
      player_id, caps, goals, last_called_up_date
    ) VALUES (?, ?, ?, ?)
  `);
  for (const st of snapshot.internationalStats ?? []) {
    insertIntlStat.run(st.playerId, st.caps, st.goals, st.lastCalledUpDate ?? null);
  }

  const insertIntlTournament = sqlite.prepare(`
    INSERT INTO international_tournaments (
      id, season_year, name, winner_nation, runner_up_nation,
      golden_boot_player_name, golden_boot_goals, summary, date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const tour of snapshot.internationalTournaments ?? []) {
    insertIntlTournament.run(
      tour.id,
      tour.seasonYear,
      tour.name,
      tour.winnerNation,
      tour.runnerUpNation,
      tour.goldenBootPlayerName,
      tour.goldenBootGoals,
      tour.summary,
      tour.date,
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
    ensureMilestone3Schema(sqlite);
    ensureMilestone4Schema(sqlite);
    ensureMilestone5Schema(sqlite);
    const now = Date.now();
    const tx = sqlite.transaction(() => {
      sqlite
        .prepare(
          `INSERT INTO meta_state (
            id, schema_version, seed, season_year, "current_date",
            user_club_id, manager_name, season_history_json, manager_state_json,
            reveal_attributes, media_heat, last_team_meeting_date, updated_at
          ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          CURRENT_SCHEMA_VERSION,
          snapshot.seed,
          snapshot.seasonYear,
          snapshot.currentDate,
          userClubId,
          managerName,
          snapshot.seasonHistory !== undefined ? JSON.stringify(snapshot.seasonHistory) : null,
          snapshot.managerState !== undefined ? JSON.stringify(snapshot.managerState) : null,
          snapshot.revealAttributes ? 1 : 0,
          snapshot.mediaHeat ?? 20,
          snapshot.lastTeamMeetingDate ?? null,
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
 * Reads save metadata (`userClubId`, `managerName`, date, seed, season history, manager state) from a save DB.
 */
export function getSaveMetaState(dataDir: string, saveId: string): SaveMetaState {
  const saveDb = openSaveDb(dataDir, saveId);
  try {
    const row = saveDb.sqlite
      .prepare(
        `SELECT schema_version, seed, season_year, "current_date", user_club_id, manager_name,
                season_history_json, manager_state_json, reveal_attributes,
                media_heat, last_team_meeting_date, updated_at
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
          manager_state_json: string | null;
          reveal_attributes: number;
          media_heat: number;
          last_team_meeting_date: string | null;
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
      ...(row.manager_state_json !== null
        ? { managerState: JSON.parse(row.manager_state_json) as ManagerPerformanceState }
        : {}),
      revealAttributes: row.reveal_attributes === 1,
      mediaHeat: row.media_heat ?? 20,
      lastTeamMeetingDate: row.last_team_meeting_date ?? null,
      updatedAt: row.updated_at,
    };
  } finally {
    saveDb.close();
  }
}

/**
 * Hydrates a complete `WorldSnapshot` from a per-save SQLite database.
 * Automatically performs one-time Milestone 1 -> Milestone 2 backfills
 * (Free Agent pool, board expectations, default manager state) when absent.
 */
export function loadWorldSnapshot(dataDir: string, saveId: string): WorldSnapshot {
  const saveDb = openSaveDb(dataDir, saveId);
  try {
    const sqlite = saveDb.sqlite;
    const readTx = sqlite.transaction((): WorldSnapshot => {
      const metaRow = sqlite
        .prepare(
          `SELECT seed, season_year, "current_date", season_history_json, manager_state_json,
                  reveal_attributes, media_heat, last_team_meeting_date
           FROM meta_state WHERE id = 1`,
        )
        .get() as
        | {
            seed: number;
            season_year: number;
            current_date: string;
            season_history_json: string | null;
            manager_state_json: string | null;
            reveal_attributes: number;
            media_heat: number;
            last_team_meeting_date: string | null;
          }
        | undefined;

      if (!metaRow) {
        throw new Error(`Missing meta_state in save database: ${saveId}`);
      }

      const nationRows = sqlite
        .prepare('SELECT id, code, name, reputation FROM nations ORDER BY sort_order ASC')
        .all() as NationRowRecord[];
      const nations: Nation[] = nationRows.map(mapNationRow);

      const leagueRows = sqlite
        .prepare(
          `SELECT id, slot_key, nation_id, name, tier, team_count,
                  promotion_spots, promotion_playoff_spots,
                  relegation_spots, relegation_playoff_spots, reputation
           FROM leagues ORDER BY sort_order ASC`,
        )
        .all() as LeagueRowRecord[];
      const leagues: League[] = leagueRows.map(mapLeagueRow);

      const clubRows = sqlite
        .prepare(
          `SELECT id, slot_key, name, short_name, nation_id, league_id, is_outer_world,
                  primary_color, secondary_color, reputation, stadium_name, stadium_capacity,
                  balance_usd, transfer_budget_usd, wage_budget_weekly_usd,
                  facilities_json, staff_summary_json, tactical_cohesion,
                  rival_club_ids_json, board_confidence
           FROM clubs ORDER BY sort_order ASC`,
        )
        .all() as ClubRowRecord[];
      const clubs = clubRows.map(mapClubRow);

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
        .all() as PlayerRowRecord[];
      const players: Player[] = playerRows.map(mapPlayerRow);

      const staffRows = sqlite
        .prepare(
          `SELECT id, club_id, name, nationality, age, role,
                  attributes_json, wage_weekly_usd, contract_expiry, reputation
           FROM staff ORDER BY sort_order ASC`,
        )
        .all() as StaffRowRecord[];
      const staff: StaffProfile[] = staffRows.map(mapStaffRow);

      const tacticRows = sqlite
        .prepare(
          `SELECT tactic_key, id, club_id, name, formation, mentality,
                  instructions_json, slots_json, bench_ids_json, familiarity
           FROM tactics`,
        )
        .all() as TacticRowRecord[];
      const tactics: Record<string, Tactic> = {};
      for (const r of tacticRows) {
        tactics[r.tactic_key] = mapTacticRow(r);
      }

      const fixtureRows = sqlite
        .prepare(
          `SELECT id, league_id, season_year, round, date, home_club_id, away_club_id,
                  status, home_goals, away_goals, is_derby, attendance
           FROM fixtures ORDER BY sort_order ASC`,
        )
        .all() as FixtureRowRecord[];
      const fixtures: Fixture[] = fixtureRows.map(mapFixtureRow);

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
                  mandatory_action, related_fixture_id, related_club_id, related_player_id,
                  related_offer_id
           FROM inbox_messages ORDER BY sort_order ASC`,
        )
        .all() as InboxRowRecord[];
      const inbox: InboxMessage[] = inboxRows.map(mapInboxRow);

      const transferOfferRows = sqlite
        .prepare(
          `SELECT id, from_club_id, to_club_id, player_id, offer_type, upfront_fee_usd,
                  installments_json, bonuses_json, sell_on_pct, loan_wage_split_pct,
                  monthly_loan_fee_usd, optional_buy_fee_usd, mandatory_buy_fee_usd,
                  loan_end_date, status, round, patience, last_actor,
                  negotiation_log_json, asking_price_usd, expires_date, created_date, updated_at
           FROM transfer_offers ORDER BY rowid ASC`,
        )
        .all() as TransferOfferRowRecord[];
      const transferOffers: TransferOffer[] = transferOfferRows.map(mapTransferOfferRow);

      const contractNegRows = sqlite
        .prepare(
          `SELECT id, player_id, club_id, linked_offer_id, negotiation_type, status,
                  round, patience, current_demand_json, last_offer_json,
                  negotiation_log_json, created_date, updated_at
           FROM contract_negotiations ORDER BY rowid ASC`,
        )
        .all() as ContractNegotiationRowRecord[];
      const contractNegotiations: ContractNegotiation[] =
        contractNegRows.map(mapContractNegotiationRow);

      const activeLoanRows = sqlite
        .prepare(
          `SELECT id, player_id, parent_club_id, borrowing_club_id, start_date, end_date,
                  wage_split_pct, monthly_fee_usd, optional_buy_fee_usd, mandatory_buy_fee_usd,
                  recallable, pre_agreed_contract_json, status
           FROM active_loans ORDER BY rowid ASC`,
        )
        .all() as ActiveLoanRowRecord[];
      const activeLoans: ActiveLoan[] = activeLoanRows.map(mapActiveLoanRow);

      const pendingTransferRows = sqlite
        .prepare(
          `SELECT id, player_id, from_club_id, to_club_id, transfer_type, effective_date,
                  fee_usd, installment_amount_usd, installment_months, bonuses_json,
                  sell_on_pct, contract_terms_json, loan_terms_json, status
           FROM pending_transfers ORDER BY rowid ASC`,
        )
        .all() as PendingTransferRowRecord[];
      const pendingTransfers: PendingTransfer[] = pendingTransferRows.map(mapPendingTransferRow);

      const installmentRows = sqlite
        .prepare(
          `SELECT id, from_club_id, to_club_id, player_id,
                  monthly_amount_usd, remaining_months, next_due_date
           FROM installment_schedules ORDER BY rowid ASC`,
        )
        .all() as InstallmentScheduleRowRecord[];
      const installmentSchedules: InstallmentSchedule[] =
        installmentRows.map(mapInstallmentScheduleRow);

      const transferClauseRows = sqlite
        .prepare(
          `SELECT id, from_club_id, to_club_id, player_id, clause_type,
                  threshold, current_progress, payout_usd, status
           FROM transfer_clauses ORDER BY rowid ASC`,
        )
        .all() as TransferClauseRowRecord[];
      const transferClauses: TransferClause[] = transferClauseRows.map(mapTransferClauseRow);

      const transferHistoryRows = sqlite
        .prepare(
          `SELECT id, season_year, date, player_id, player_name,
                  from_club_id, from_club_name, to_club_id, to_club_name,
                  transfer_type, fee_usd
           FROM transfer_history ORDER BY rowid ASC`,
        )
        .all() as TransferHistoryRowRecord[];
      const transferHistory: TransferHistoryEntry[] = transferHistoryRows.map(mapTransferHistoryRow);

      const shortlistRows = sqlite
        .prepare(
          `SELECT club_id, player_id, added_date
           FROM shortlist ORDER BY rowid ASC`,
        )
        .all() as ShortlistRowRecord[];
      const shortlist: ShortlistEntry[] = shortlistRows.map(mapShortlistRow);

      const financeLedgerRows = sqlite
        .prepare(
          `SELECT id, club_id, season_year, month, date, category, amount_usd, description
           FROM finance_ledger ORDER BY rowid ASC`,
        )
        .all() as FinanceLedgerRowRecord[];
      const financeLedger: FinanceLedgerEntry[] = financeLedgerRows.map(mapFinanceLedgerRow);

      const boardExpectationRows = sqlite
        .prepare(
          `SELECT id, club_id, season_year, competition_id, expectation_type,
                  target_value, target_max_position, importance, board_confidence,
                  status, updated_at
           FROM board_expectations ORDER BY rowid ASC`,
        )
        .all() as BoardExpectationRowRecord[];
      let boardExpectations: BoardExpectation[] = boardExpectationRows.map(mapBoardExpectationRow);

      // One-time legacy Milestone 1 -> Milestone 2 backfills
      if (clubs.length > 0 && !players.some((p) => p.clubId === FREE_AGENT_CLUB_ID)) {
        const existingIds = new Set(players.map((p) => p.id));
        const freeAgents = generateFreeAgentPool(
          metaRow.season_year,
          createRng(metaRow.seed).fork(900_001),
        ).filter((p) => !existingIds.has(p.id));
        if (freeAgents.length > 0) {
          insertPlayerRows(sqlite, freeAgents, players.length);
          players.push(...freeAgents);
        }
      }

      if (boardExpectations.length === 0 && leagues.length > 0 && clubs.length > 0) {
        boardExpectations = createInitialBoardExpectations(leagues, clubs, metaRow.season_year);
        if (boardExpectations.length > 0) {
          insertBoardExpectationRows(sqlite, boardExpectations);
        }
      }

      let managerState: ManagerPerformanceState;
      if (metaRow.manager_state_json !== null) {
        managerState = JSON.parse(metaRow.manager_state_json) as ManagerPerformanceState;
      } else {
        managerState = createDefaultManagerState();
        sqlite
          .prepare('UPDATE meta_state SET manager_state_json = ? WHERE id = 1')
          .run(JSON.stringify(managerState));
      }

      const scoutingAssignments: ScoutingAssignment[] = (
        sqlite
          .prepare(
            `SELECT id, club_id, scout_staff_id, target_type, target_id, focus_position, focus_max_age,
                    knowledge_pct, report_json, status, started_date, updated_at
             FROM scouting_assignments ORDER BY rowid ASC`,
          )
          .all() as ScoutingAssignmentRowRecord[]
      ).map(mapScoutingAssignmentRow);

      const scoutingKnowledge: ScoutingKnowledgeEntry[] = (
        sqlite
          .prepare('SELECT club_id, player_id, knowledge_pct, updated_date FROM scouting_knowledge')
          .all() as ScoutingKnowledgeRowRecord[]
      ).map(mapScoutingKnowledgeRow);

      const trainingPlans: ClubTrainingPlan[] = (
        sqlite
          .prepare('SELECT club_id, focus, intensity, updated_date FROM training_plans')
          .all() as TrainingPlanRowRecord[]
      ).map(mapTrainingPlanRow);

      const playerTrainingFocus: PlayerTrainingFocus[] = (
        sqlite
          .prepare('SELECT player_id, club_id, focus_area, target_position, updated_date FROM player_training_focus')
          .all() as PlayerTrainingFocusRowRecord[]
      ).map(mapPlayerTrainingFocusRow);

      const developmentLog: DevelopmentLogEntry[] = (
        sqlite
          .prepare(
            `SELECT id, club_id, player_id, date, season_year, attribute_key,
                    old_value, new_value, delta, reason
             FROM development_log ORDER BY rowid ASC`,
          )
          .all() as DevelopmentLogRowRecord[]
      ).map(mapDevelopmentLogRow);

      let u21Fixtures: U21Fixture[] = (
        sqlite
          .prepare(
            `SELECT id, league_id, season_year, round, date, home_club_id, away_club_id,
                    status, home_goals, away_goals
             FROM u21_fixtures ORDER BY rowid ASC`,
          )
          .all() as U21FixtureRowRecord[]
      ).map(mapU21FixtureRow);

      const youthIntakes: YouthIntakeCandidate[] = (
        sqlite
          .prepare('SELECT id, club_id, season_year, intake_date, player_json, status FROM youth_intakes ORDER BY rowid ASC')
          .all() as YouthIntakeRowRecord[]
      ).map(mapYouthIntakeRow);

      let staffCoachingAssignments: StaffCoachingAssignment[] = (
        sqlite
          .prepare('SELECT club_id, staff_id, category FROM staff_coaching_assignments')
          .all() as StaffCoachingAssignmentRowRecord[]
      ).map(mapStaffCoachingAssignmentRow);

      let clubDelegation: ClubDelegationSettings[] = (
        sqlite
          .prepare(
            'SELECT club_id, delegate_training, delegate_scouting, delegate_u21, delegate_press FROM club_delegation',
          )
          .all() as ClubDelegationRowRecord[]
      ).map(mapClubDelegationRow);

      const playerPromises: PlayerPromise[] = (
        sqlite
          .prepare(
            `SELECT id, club_id, player_id, promise_type, description,
                    target_date, status, created_date, updated_at
             FROM player_promises ORDER BY rowid ASC`,
          )
          .all() as PlayerPromiseRowRecord[]
      ).map(mapPlayerPromiseRow);

      const playerConcerns: PlayerConcern[] = (
        sqlite
          .prepare(
            `SELECT id, club_id, player_id, concern_type, severity, summary,
                    created_date, status, last_chat_date, updated_at
             FROM player_concerns ORDER BY rowid ASC`,
          )
          .all() as PlayerConcernRowRecord[]
      ).map(mapPlayerConcernRow);

      const dynamicsLog: DynamicsEvent[] = (
        sqlite
          .prepare(
            `SELECT id, club_id, date, event_type, actor_id, summary, morale_delta, atmosphere_delta
             FROM dynamics_log ORDER BY rowid ASC`,
          )
          .all() as DynamicsLogRowRecord[]
      ).map(mapDynamicsLogRow);

      const pressConferences: PressConference[] = (
        sqlite
          .prepare(
            `SELECT id, club_id, fixture_id, kind, status, questions_json,
                    answers_json, delegated, summary, created_date, completed_date
             FROM press_conferences ORDER BY rowid ASC`,
          )
          .all() as PressConferenceRowRecord[]
      ).map(mapPressConferenceRow);

      const boardRequests: BoardRequest[] = (
        sqlite
          .prepare(
            `SELECT id, club_id, request_type, status, cost_usd, amount_usd,
                    payload_json, rationale, response_message, persuaded,
                    requested_date, target_date, completed_date
             FROM board_requests ORDER BY rowid ASC`,
          )
          .all() as BoardRequestRowRecord[]
      ).map(mapBoardRequestRow);

      const jobVacancies: JobVacancy[] = (
        sqlite
          .prepare(
            `SELECT id, club_id, league_id, tier, min_reputation, reason,
                    posted_date, status, interview_json, offer_date, offer_expires_date
             FROM job_vacancies ORDER BY rowid ASC`,
          )
          .all() as JobVacancyRowRecord[]
      ).map(mapJobVacancyRow);

      const managerHistory: ManagerHistoryEntry[] = (
        sqlite
          .prepare(
            `SELECT id, club_id, club_name, league_id, start_date, end_date,
                    reason, played, won, drawn, lost
             FROM manager_history ORDER BY rowid ASC`,
          )
          .all() as ManagerHistoryRowRecord[]
      ).map(mapManagerHistoryRow);

      const cupCompetitions: CupCompetition[] = (
        sqlite
          .prepare(
            `SELECT id, kind, name, nation_id, season_year, current_round, total_rounds,
                    status, winner_club_id, runner_up_club_id
             FROM cup_competitions ORDER BY rowid ASC`,
          )
          .all() as CupCompetitionRowRecord[]
      ).map(mapCupCompetitionRow);

      const cupTies: CupTie[] = (
        sqlite
          .prepare(
            `SELECT id, competition_id, kind, season_year, round_number, round_name, leg, date,
                    home_club_id, away_club_id, status, home_goals, away_goals, extra_time,
                    et_home_goals, et_away_goals, pen_home_goals, pen_away_goals,
                    winner_club_id, prize_usd
             FROM cup_ties ORDER BY rowid ASC`,
          )
          .all() as CupTieRowRecord[]
      ).map(mapCupTieRow);

      const europeanStandings: EuropeanStandingRow[] = (
        sqlite
          .prepare(
            `SELECT competition_id, season_year, club_id, played, won, drawn, lost,
                    goals_for, goals_against, goal_difference, points, qualified_zone
             FROM european_standings ORDER BY rowid ASC`,
          )
          .all() as EuropeanStandingRowRecord[]
      ).map(mapEuropeanStandingRow);

      const awardsHistory: AwardRecord[] = (
        sqlite
          .prepare(
            `SELECT id, season_year, competition_id, competition_name, award_type,
                    winner_id, winner_name, club_id, club_name, stat_line
             FROM awards_history ORDER BY rowid ASC`,
          )
          .all() as AwardHistoryRowRecord[]
      ).map(mapAwardHistoryRow);

      const trophies: TrophyRecord[] = (
        sqlite
          .prepare(
            `SELECT id, club_id, manager_name, competition_id, competition_name,
                    kind, season_year, date
             FROM trophies ORDER BY rowid ASC`,
          )
          .all() as TrophyRowRecord[]
      ).map(mapTrophyRow);

      const internationalStats: InternationalCapRecord[] = (
        sqlite
          .prepare(
            `SELECT player_id, caps, goals, last_called_up_date
             FROM international_stats ORDER BY rowid ASC`,
          )
          .all() as InternationalStatRowRecord[]
      ).map(mapInternationalStatRow);

      const internationalTournaments: InternationalTournamentSummary[] = (
        sqlite
          .prepare(
            `SELECT id, season_year, name, winner_nation, runner_up_nation,
                    golden_boot_player_name, golden_boot_goals, summary, date
             FROM international_tournaments ORDER BY rowid ASC`,
          )
          .all() as InternationalTournamentRowRecord[]
      ).map(mapInternationalTournamentRow);

      // One-time idempotent Milestone 2 -> Milestone 3 backfills
      if (clubs.length > 0 && !staff.some((s) => s.clubId === FREE_AGENT_STAFF_CLUB_ID)) {
        const existingStaffIds = new Set(staff.map((s) => s.id));
        const market = generateStaffMarketPool(
          metaRow.season_year,
          createRng(metaRow.seed).fork(910_001),
          60,
        ).filter((s) => !existingStaffIds.has(s.id));
        if (market.length > 0) {
          const ins = sqlite.prepare(`
            INSERT INTO staff (
              id, club_id, name, nationality, age, role,
              attributes_json, wage_weekly_usd, contract_expiry, reputation, sort_order
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          market.forEach((s, i) => {
            ins.run(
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
              staff.length + i,
            );
          });
          staff.push(...market);
        }
      }

      if (clubs.length > 0 && staffCoachingAssignments.length === 0) {
        const ins = sqlite.prepare(
          'INSERT OR IGNORE INTO staff_coaching_assignments (club_id, staff_id, category) VALUES (?, ?, ?)',
        );
        const generated: StaffCoachingAssignment[] = [];
        for (const c of clubs) {
          if (c.isOuterWorld) continue;
          const defaults = getDefaultCoachingAssignments(
            c.id,
            staff.filter((s) => s.clubId === c.id),
          );
          for (const a of defaults) {
            ins.run(a.clubId, a.staffId, a.category);
            generated.push(a);
          }
        }
        staffCoachingAssignments = generated;
      }

      if (clubs.length > 0 && clubDelegation.length === 0) {
        const ins = sqlite.prepare(
          'INSERT OR IGNORE INTO club_delegation (club_id, delegate_training, delegate_scouting, delegate_u21) VALUES (?, ?, ?, ?)',
        );
        const generated: ClubDelegationSettings[] = [];
        for (const c of clubs) {
          if (c.isOuterWorld) continue;
          const def = createDefaultClubDelegation(c.id);
          ins.run(def.clubId, def.delegateTraining ? 1 : 0, def.delegateScouting ? 1 : 0, def.delegateU21 ? 1 : 0);
          generated.push(def);
        }
        clubDelegation = generated;
      }

      if (leagues.length > 0 && clubs.length > 0 && u21Fixtures.length === 0) {
        const rootRng = createRng(metaRow.seed);
        const ins = sqlite.prepare(`
          INSERT OR IGNORE INTO u21_fixtures (
            id, league_id, season_year, round, date, home_club_id, away_club_id,
            status, home_goals, away_goals
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const generated: U21Fixture[] = [];
        let salt = 0;
        for (const lg of leagues) {
          const ids = clubs.filter((c) => c.leagueId === lg.id && !c.isOuterWorld).map((c) => c.id);
          if (ids.length >= 2) {
            const list = generateU21FixturesForLeague(lg.id, ids, metaRow.season_year, rootRng.fork(930_001 + salt++));
            for (const fx of list) {
              ins.run(fx.id, fx.leagueId, fx.seasonYear, fx.round, fx.date, fx.homeClubId, fx.awayClubId, fx.status, fx.homeGoals, fx.awayGoals);
              generated.push(fx);
            }
          }
        }
        u21Fixtures = generated;
      }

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
        transferOffers,
        contractNegotiations,
        activeLoans,
        pendingTransfers,
        installmentSchedules,
        transferClauses,
        transferHistory,
        shortlist,
        financeLedger,
        managerState,
        boardExpectations,
        revealAttributes: metaRow.reveal_attributes === 1,
        scoutingAssignments,
        scoutingKnowledge,
        trainingPlans,
        playerTrainingFocus,
        developmentLog,
        u21Fixtures,
        youthIntakes,
        staffCoachingAssignments,
        clubDelegation,
        playerPromises,
        playerConcerns,
        dynamicsLog,
        pressConferences,
        boardRequests,
        jobVacancies,
        managerHistory,
        mediaHeat: metaRow.media_heat ?? 20,
        lastTeamMeetingDate: metaRow.last_team_meeting_date ?? null,
        cupCompetitions,
        cupTies,
        europeanStandings,
        awardsHistory,
        trophies,
        internationalStats,
        internationalTournaments,
      };
    });

    return readTx();
  } finally {
    saveDb.close();
  }
}

export interface PersistWorldOptions {
  userClubId?: string;
}

/**
 * Atomically persists an updated `WorldSnapshot` to an existing per-save SQLite database.
 * Optionally updates `meta_state.user_club_id` inside the same transaction (e.g., on manager club takeover).
 */
export function persistWorldChanges(
  dataDir: string,
  saveId: string,
  snapshot: WorldSnapshot,
  options?: PersistWorldOptions,
): void {
  const saveDb = openSaveDb(dataDir, saveId);
  try {
    const now = Date.now();
    const tx = saveDb.sqlite.transaction(() => {
      const result = options?.userClubId
        ? saveDb.sqlite
            .prepare(
              `UPDATE meta_state
               SET schema_version = ?, seed = ?, season_year = ?, "current_date" = ?,
                   user_club_id = ?, season_history_json = ?, manager_state_json = ?,
                   reveal_attributes = ?, media_heat = ?, last_team_meeting_date = ?, updated_at = ?
               WHERE id = 1`,
            )
            .run(
              CURRENT_SCHEMA_VERSION,
              snapshot.seed,
              snapshot.seasonYear,
              snapshot.currentDate,
              options.userClubId,
              snapshot.seasonHistory !== undefined ? JSON.stringify(snapshot.seasonHistory) : null,
              snapshot.managerState !== undefined ? JSON.stringify(snapshot.managerState) : null,
              snapshot.revealAttributes ? 1 : 0,
              snapshot.mediaHeat ?? 20,
              snapshot.lastTeamMeetingDate ?? null,
              now,
            )
        : saveDb.sqlite
            .prepare(
              `UPDATE meta_state
               SET schema_version = ?, seed = ?, season_year = ?, "current_date" = ?,
                   season_history_json = ?, manager_state_json = ?,
                   reveal_attributes = ?, media_heat = ?, last_team_meeting_date = ?, updated_at = ?
               WHERE id = 1`,
            )
            .run(
              CURRENT_SCHEMA_VERSION,
              snapshot.seed,
              snapshot.seasonYear,
              snapshot.currentDate,
              snapshot.seasonHistory !== undefined ? JSON.stringify(snapshot.seasonHistory) : null,
              snapshot.managerState !== undefined ? JSON.stringify(snapshot.managerState) : null,
              snapshot.revealAttributes ? 1 : 0,
              snapshot.mediaHeat ?? 20,
              snapshot.lastTeamMeetingDate ?? null,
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

/** Alias for `persistWorldChanges` for Milestone 2 persistence call sites. */
export const saveWorldSnapshot = persistWorldChanges;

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
