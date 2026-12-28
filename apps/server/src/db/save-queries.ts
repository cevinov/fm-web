import fs from 'node:fs';
import {
  assessPlayerInjuryRisk,
  computeFfpStatus,
  computeLeagueTable,
  createDefaultManagerState,
  createDefaultTactic,
  findAvailableTakeoverClubs,
  getTransferWindowStatus,
  type BoardExpectationStatus,
  type Club,
  type CupCompetition,
  type CupTie,
  type FfpSummary,
  type Fixture,
  type InboxMessage,
  type League,
  type ManagerPerformanceState,
  type Nation,
  type Player,
  type StandingRow,
  type Tactic,
  type TrainingIntensity,
  type TransferWindowStatus,
  type WorldSnapshot,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import { assertSafeId, getSaveDbPath } from './paths.js';
import { openSaveDb } from './save-db.js';
import {
  mapActiveLoanRow,
  mapBoardExpectationRow,
  mapClubRow,
  mapCupCompetitionRow,
  mapCupTieRow,
  mapFinanceLedgerRow,
  mapFixtureRow,
  mapInboxRow,
  mapLeagueRow,
  mapNationRow,
  mapPlayerRow,
  mapStaffRow,
  mapTacticRow,
  type ActiveLoanRowRecord,
  type BoardExpectationRowRecord,
  type ClubRowRecord,
  type CupCompetitionRowRecord,
  type CupTieRowRecord,
  type FinanceLedgerRowRecord,
  type FixtureRowRecord,
  type InboxRowRecord,
  type LeagueRowRecord,
  type NationRowRecord,
  type PlayerRowRecord,
  type StaffRowRecord,
  type TacticRowRecord,
} from './save-mappers.js';

const saveOpLocks = new Map<string, Promise<void>>();

/**
 * Serializes mutating operations on the same save database to prevent read-modify-write races.
 */
export async function withSaveLock<T>(
  dataDir: string,
  saveId: string,
  task: () => Promise<T>,
): Promise<T> {
  const key = getSaveDbPath(dataDir, saveId);
  const prev = saveOpLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  saveOpLocks.set(key, chained);

  await prev;
  try {
    return await task();
  } finally {
    release();
    if (saveOpLocks.get(key) === chained) {
      saveOpLocks.delete(key);
    }
  }
}

export function saveDbExists(dataDir: string, saveId: string): boolean {
  const dbPath = getSaveDbPath(dataDir, saveId);
  return fs.existsSync(dbPath);
}

export interface EnrichedFixture extends Fixture {
  homeClubName: string;
  awayClubName: string;
  homeShortName: string;
  awayShortName: string;
  competitionName?: string;
  roundName?: string;
  competitionKind?: 'LEAGUE' | 'DOMESTIC_CUP' | 'CHAMPIONS_CUP' | 'EUROPA_CUP';
}

function enrichCupTieAsFixture(
  tie: CupTie,
  clubMap: Map<string, Club>,
  comp: CupCompetition | undefined,
): EnrichedFixture {
  const home = clubMap.get(tie.homeClubId);
  const away = clubMap.get(tie.awayClubId);
  return {
    id: tie.id,
    leagueId: tie.competitionId,
    seasonYear: tie.seasonYear,
    round: tie.roundNumber,
    date: tie.date,
    homeClubId: tie.homeClubId,
    awayClubId: tie.awayClubId,
    status: tie.status,
    homeGoals: tie.homeGoals ?? null,
    awayGoals: tie.awayGoals ?? null,
    isDerby: false,
    homeClubName: home?.name ?? tie.homeClubId,
    awayClubName: away?.name ?? tie.awayClubId,
    homeShortName: home?.shortName ?? tie.homeClubId.slice(0, 3).toUpperCase(),
    awayShortName: away?.shortName ?? tie.awayClubId.slice(0, 3).toUpperCase(),
    competitionName:
      comp?.name ?? (tie.kind === 'DOMESTIC_CUP' ? 'Domestic Cup' : 'European Competition'),
    roundName: tie.roundName,
    competitionKind: tie.kind,
  };
}

/**
 * Finds the chronologically earliest scheduled match for `userClubId` across BOTH
 * League fixtures (`world.fixtures`) and Domestic Cup / European ties (`world.cupTies`).
 * On an exact date clash, League fixture takes priority (matching `advanceOneDay`).
 */
export function findNextUserMatch(
  world: WorldSnapshot,
  userClubId: string,
): EnrichedFixture | null {
  const scheduledLeague = world.fixtures
    .filter(
      (f: Fixture) =>
        f.status === 'SCHEDULED' && (f.homeClubId === userClubId || f.awayClubId === userClubId),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.round - b.round || a.id.localeCompare(b.id));

  const scheduledCup = (world.cupTies ?? [])
    .filter(
      (t: CupTie) =>
        t.status === 'SCHEDULED' && (t.homeClubId === userClubId || t.awayClubId === userClubId),
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.roundNumber - b.roundNumber ||
        a.id.localeCompare(b.id),
    );

  const nextLeague = scheduledLeague[0] ?? null;
  const nextCup = scheduledCup[0] ?? null;
  if (!nextLeague && !nextCup) return null;

  const clubMap = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));

  if (nextCup && (!nextLeague || nextCup.date < nextLeague.date)) {
    const comp = (world.cupCompetitions ?? []).find((c) => c.id === nextCup.competitionId);
    return enrichCupTieAsFixture(nextCup, clubMap, comp);
  }

  const f = nextLeague!;
  const league = world.leagues.find((l) => l.id === f.leagueId);
  return {
    ...enrichFixture(f, clubMap),
    competitionName: league?.name ?? f.leagueId,
    roundName: `Matchday ${f.round}`,
    competitionKind: 'LEAGUE',
  };
}

export interface ManagerPerformanceSummary extends ManagerPerformanceState {
  boardConfidence: number;
  boardTarget: string;
  boardTargetMaxPosition: number | null;
  expectationStatus: BoardExpectationStatus;
  currentLeaguePosition: number | null;
}

export interface DashboardPayload {
  saveId: string;
  managerName: string;
  seasonYear: number;
  currentDate: string;
  currency: ServerConfig['currency'];
  language: ServerConfig['language'];
  club: Club;
  nextFixture: EnrichedFixture | null;
  standingSummary:
    | (StandingRow & {
        leagueId: string;
        leagueName: string;
        leagueSlotKey: string;
        tier: number;
        totalTeams: number;
      })
    | null;
  unreadInboxCount: number;
  unreadMandatoryCount: number;
  seasonComplete: boolean;
  squadSummary: {
    total: number;
    available: number;
    injured: number;
    suspended: number;
  };
  tactic: Tactic;
  transferWindow: TransferWindowStatus;
  activeTransferAlertsCount: number;
  ffpStatus: FfpSummary;
  managerPerformance: ManagerPerformanceSummary;
  availableTakeoverClubs: Club[];
  pendingIntakeCount: number;
  criticalMedicalCount: number;
  openConcerns: number;
  pendingConferences: number;
  openJobs: number;
  revealAttributes: boolean;
}

interface MetaStateRow {
  seed: number;
  season_year: number;
  current_date: string;
  user_club_id: string;
  manager_name: string;
  manager_state_json: string | null;
  reveal_attributes?: number;
}

function readMetaRow(sqlite: ReturnType<typeof openSaveDb>['sqlite'], saveId: string): MetaStateRow {
  const row = sqlite
    .prepare(
      `SELECT seed, season_year, "current_date", user_club_id, manager_name, manager_state_json, reveal_attributes
       FROM meta_state WHERE id = 1`,
    )
    .get() as MetaStateRow | undefined;
  if (!row) {
    throw new Error(`Missing meta_state in save database: ${saveId}`);
  }
  return row;
}

function enrichFixture(fixture: Fixture, clubMap: Map<string, Club>): EnrichedFixture {
  const home = clubMap.get(fixture.homeClubId);
  const away = clubMap.get(fixture.awayClubId);
  return {
    ...fixture,
    homeClubName: home?.name ?? fixture.homeClubId,
    awayClubName: away?.name ?? fixture.awayClubId,
    homeShortName: home?.shortName ?? fixture.homeClubId.slice(0, 3).toUpperCase(),
    awayShortName: away?.shortName ?? fixture.awayClubId.slice(0, 3).toUpperCase(),
  };
}

export function getDashboardData(
  dataDir: string,
  saveId: string,
  config: ServerConfig,
): DashboardPayload {
  const safeSaveId = assertSafeId(saveId);
  const saveDb = openSaveDb(dataDir, safeSaveId);
  try {
    const sqlite = saveDb.sqlite;
    const meta = readMetaRow(sqlite, safeSaveId);

    const clubRow = sqlite
      .prepare(
        `SELECT id, slot_key, name, short_name, nation_id, league_id, is_outer_world,
                primary_color, secondary_color, reputation, stadium_name, stadium_capacity,
                balance_usd, transfer_budget_usd, wage_budget_weekly_usd,
                facilities_json, staff_summary_json, tactical_cohesion,
                rival_club_ids_json, board_confidence
         FROM clubs WHERE id = ?`,
      )
      .get(meta.user_club_id) as ClubRowRecord | undefined;
    if (!clubRow) {
      throw new Error(`User club not found in save: ${meta.user_club_id}`);
    }
    const club = mapClubRow(clubRow);

    const leagueRow = sqlite
      .prepare(
        `SELECT id, slot_key, nation_id, name, tier, team_count,
                promotion_spots, promotion_playoff_spots,
                relegation_spots, relegation_playoff_spots, reputation
         FROM leagues WHERE id = ?`,
      )
      .get(club.leagueId) as LeagueRowRecord | undefined;
    const league = leagueRow ? mapLeagueRow(leagueRow) : null;

    const leagueClubRows = sqlite
      .prepare(
        `SELECT id, slot_key, name, short_name, nation_id, league_id, is_outer_world,
                primary_color, secondary_color, reputation, stadium_name, stadium_capacity,
                balance_usd, transfer_budget_usd, wage_budget_weekly_usd,
                facilities_json, staff_summary_json, tactical_cohesion,
                rival_club_ids_json, board_confidence
         FROM clubs WHERE league_id = ? AND is_outer_world = 0 ORDER BY sort_order ASC`,
      )
      .all(club.leagueId) as ClubRowRecord[];
    const leagueClubs = leagueClubRows.map(mapClubRow);
    const leagueClubMap = new Map(leagueClubs.map((c) => [c.id, c]));
    if (!leagueClubMap.has(club.id)) {
      leagueClubMap.set(club.id, club);
    }

    const leagueFixtureRows = sqlite
      .prepare(
        `SELECT id, league_id, season_year, round, date, home_club_id, away_club_id,
                status, home_goals, away_goals, is_derby, attendance
         FROM fixtures WHERE league_id = ? ORDER BY date ASC, round ASC, sort_order ASC`,
      )
      .all(club.leagueId) as FixtureRowRecord[];
    const leagueFixtures = leagueFixtureRows.map(mapFixtureRow);

    let standingSummary: DashboardPayload['standingSummary'] = null;
    if (league) {
      const table = computeLeagueTable(
        league.id,
        leagueClubs.map((c) => c.id),
        leagueFixtures,
        { clubs: leagueClubs, league },
      );
      const userRow = table.find((r) => r.clubId === club.id);
      if (userRow) {
        standingSummary = {
          ...userRow,
          leagueId: league.id,
          leagueName: league.name,
          leagueSlotKey: league.slotKey,
          tier: league.tier,
          totalTeams: table.length,
        };
      }
    }

    const nextFixtureRow = sqlite
      .prepare(
        `SELECT id, league_id, season_year, round, date, home_club_id, away_club_id,
                status, home_goals, away_goals, is_derby, attendance
         FROM fixtures
         WHERE status = 'SCHEDULED' AND (home_club_id = ? OR away_club_id = ?)
         ORDER BY date ASC, round ASC, sort_order ASC
         LIMIT 1`,
      )
      .get(club.id, club.id) as FixtureRowRecord | undefined;

    const nextCupTieRow = sqlite
      .prepare(
        `SELECT id, competition_id, kind, season_year, round_number, round_name, leg, date,
                home_club_id, away_club_id, status, home_goals, away_goals, extra_time,
                et_home_goals, et_away_goals, pen_home_goals, pen_away_goals, winner_club_id, prize_usd
         FROM cup_ties
         WHERE status = 'SCHEDULED' AND (home_club_id = ? OR away_club_id = ?)
         ORDER BY date ASC, round_number ASC, id ASC
         LIMIT 1`,
      )
      .get(club.id, club.id) as CupTieRowRecord | undefined;

    const ensureClubsInMap = (clubIds: string[]): void => {
      for (const cid of clubIds) {
        if (!leagueClubMap.has(cid)) {
          const extraClub = sqlite
            .prepare(
              `SELECT id, slot_key, name, short_name, nation_id, league_id, is_outer_world,
                      primary_color, secondary_color, reputation, stadium_name, stadium_capacity,
                      balance_usd, transfer_budget_usd, wage_budget_weekly_usd,
                      facilities_json, staff_summary_json, tactical_cohesion,
                      rival_club_ids_json, board_confidence
               FROM clubs WHERE id = ?`,
            )
            .get(cid) as ClubRowRecord | undefined;
          if (extraClub) {
            leagueClubMap.set(cid, mapClubRow(extraClub));
          }
        }
      }
    };

    let nextFixture: EnrichedFixture | null = null;
    if (nextCupTieRow && (!nextFixtureRow || nextCupTieRow.date < nextFixtureRow.date)) {
      const tie = mapCupTieRow(nextCupTieRow);
      ensureClubsInMap([tie.homeClubId, tie.awayClubId]);
      const compRow = sqlite
        .prepare(
          `SELECT id, kind, name, nation_id, season_year, current_round, total_rounds,
                  status, winner_club_id, runner_up_club_id
           FROM cup_competitions WHERE id = ?`,
        )
        .get(tie.competitionId) as CupCompetitionRowRecord | undefined;
      nextFixture = enrichCupTieAsFixture(
        tie,
        leagueClubMap,
        compRow ? mapCupCompetitionRow(compRow) : undefined,
      );
    } else if (nextFixtureRow) {
      const rawNext = mapFixtureRow(nextFixtureRow);
      ensureClubsInMap([rawNext.homeClubId, rawNext.awayClubId]);
      let compName = league?.name ?? rawNext.leagueId;
      if (rawNext.leagueId !== league?.id) {
        const fxLeagueRow = sqlite
          .prepare('SELECT name FROM leagues WHERE id = ?')
          .get(rawNext.leagueId) as { name: string } | undefined;
        if (fxLeagueRow) compName = fxLeagueRow.name;
      }
      nextFixture = {
        ...enrichFixture(rawNext, leagueClubMap),
        competitionName: compName,
        roundName: `Matchday ${rawNext.round}`,
        competitionKind: 'LEAGUE',
      };
    }

    const squadRows = sqlite
      .prepare(
        `SELECT id, club_id, name, short_name, nationality, age, date_of_birth,
                preferred_foot, primary_position, positions_json, attributes_json,
                condition, sharpness, fatigue, morale, form,
                knock_severity, injury_days_remaining, injury_type, suspended_matches,
                shirt_number, market_value_usd, wage, contract_expiry,
                agreed_playing_time, season_stats_json, extras_json
         FROM players WHERE club_id = ? ORDER BY sort_order ASC`,
      )
      .all(club.id) as PlayerRowRecord[];
    const allClubPlayers = squadRows.map(mapPlayerRow);
    const userSquad = allClubPlayers.filter((p) => p.squadTier !== 'U21');
    const injured = userSquad.filter((p) => p.injuryDaysRemaining > 0).length;
    const suspended = userSquad.filter((p) => p.suspendedMatches > 0).length;
    const available = userSquad.filter(
      (p) => p.injuryDaysRemaining <= 0 && p.suspendedMatches <= 0,
    ).length;

    const tpRow = sqlite
      .prepare('SELECT intensity FROM training_plans WHERE club_id = ?')
      .get(club.id) as { intensity: string } | undefined;
    const trainIntensity = (tpRow?.intensity ?? 'NORMAL') as TrainingIntensity;
    const criticalMedicalCount = allClubPlayers.filter(
      (p) =>
        p.injuryDaysRemaining > 0 ||
        assessPlayerInjuryRisk(club, p, trainIntensity).riskLevel === 'CRITICAL',
    ).length;

    const pendingIntakeRow = sqlite
      .prepare(`SELECT COUNT(*) AS cnt FROM youth_intakes WHERE club_id = ? AND status = 'PENDING'`)
      .get(club.id) as { cnt: number };
    const pendingIntakeCount = pendingIntakeRow?.cnt ?? 0;

    const openConcernsRow = sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt FROM player_concerns WHERE club_id = ? AND status IN ('OPEN', 'ESCALATED')`,
      )
      .get(club.id) as { cnt: number };
    const openConcerns = openConcernsRow?.cnt ?? 0;

    const pendingConferencesRow = sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt FROM press_conferences WHERE club_id = ? AND status = 'PENDING'`,
      )
      .get(club.id) as { cnt: number };
    const pendingConferences = pendingConferencesRow?.cnt ?? 0;

    const openJobsRow = sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt FROM job_vacancies WHERE status IN ('OPEN', 'APPLIED', 'INTERVIEWING', 'OFFERED')`,
      )
      .get() as { cnt: number };
    const openJobs = openJobsRow?.cnt ?? 0;

    const tacticRow = sqlite
      .prepare(
        `SELECT tactic_key, id, club_id, name, formation, mentality,
                instructions_json, slots_json, bench_ids_json, familiarity
         FROM tactics WHERE tactic_key = ?`,
      )
      .get(club.id) as TacticRowRecord | undefined;
    const tactic = tacticRow ? mapTacticRow(tacticRow) : createDefaultTactic(club.id, userSquad);

    const inboxCounts = sqlite
      .prepare(
        `SELECT
           COUNT(*) AS unread_count,
           COALESCE(SUM(CASE WHEN mandatory_action = 1 THEN 1 ELSE 0 END), 0) AS mandatory_count
         FROM inbox_messages WHERE read = 0`,
      )
      .get() as { unread_count: number; mandatory_count: number };

    const fixtureTotals = sqlite
      .prepare(
        `SELECT
           COUNT(*) AS total_count,
           COALESCE(SUM(CASE WHEN status = 'SCHEDULED' THEN 1 ELSE 0 END), 0) AS scheduled_count
         FROM fixtures`,
      )
      .get() as { total_count: number; scheduled_count: number };

    // Milestone 2 dashboard summaries: transfer window, active transfer alerts, FFP, manager performance & takeover clubs
    const nationRow = sqlite
      .prepare('SELECT id, code, name, reputation FROM nations WHERE id = ?')
      .get(club.nationId) as NationRowRecord | undefined;
    const nationCode =
      nationRow?.code ??
      (club.nationId.replace(/^nation-/i, '').toUpperCase().length === 3
        ? club.nationId.replace(/^nation-/i, '').toUpperCase()
        : 'ENG');
    const transferWindow = getTransferWindowStatus(nationCode, meta.current_date, meta.season_year);

    const activeOfferAlertsRow = sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt FROM transfer_offers
         WHERE (to_club_id = ? AND status IN ('NEGOTIATING', 'COUNTERED'))
            OR (from_club_id = ? AND status IN ('COUNTERED', 'CONTRACT_STAGE'))`,
      )
      .get(club.id, club.id) as { cnt: number };
    const activeNegAlertsRow = sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt FROM contract_negotiations
         WHERE club_id = ? AND status IN ('OPEN', 'COUNTERED')`,
      )
      .get(club.id) as { cnt: number };
    const activeTransferAlertsCount =
      (activeOfferAlertsRow?.cnt ?? 0) + (activeNegAlertsRow?.cnt ?? 0);

    const staffRows = sqlite
      .prepare(
        `SELECT id, club_id, name, nationality, age, role,
                attributes_json, wage_weekly_usd, contract_expiry, reputation
         FROM staff WHERE club_id = ?`,
      )
      .all(club.id) as StaffRowRecord[];
    const userStaff = staffRows.map(mapStaffRow);

    const activeLoanRows = sqlite
      .prepare(
        `SELECT id, player_id, parent_club_id, borrowing_club_id, start_date, end_date,
                wage_split_pct, monthly_fee_usd, optional_buy_fee_usd, mandatory_buy_fee_usd,
                recallable, pre_agreed_contract_json, status
         FROM active_loans
         WHERE status = 'ACTIVE' AND (parent_club_id = ? OR borrowing_club_id = ?)`,
      )
      .all(club.id, club.id) as ActiveLoanRowRecord[];
    const userLoans = activeLoanRows.map(mapActiveLoanRow);

    const loanedOutPlayerIds = userLoans
      .filter((l) => l.parentClubId === club.id && l.borrowingClubId !== club.id)
      .map((l) => l.playerId);
    const loanedOutPlayers: Player[] = [];
    if (loanedOutPlayerIds.length > 0) {
      const placeholders = loanedOutPlayerIds.map(() => '?').join(', ');
      const loRows = sqlite
        .prepare(
          `SELECT id, club_id, name, short_name, nationality, age, date_of_birth,
                  preferred_foot, primary_position, positions_json, attributes_json,
                  condition, sharpness, fatigue, morale, form,
                  knock_severity, injury_days_remaining, injury_type, suspended_matches,
                  shirt_number, market_value_usd, wage, contract_expiry,
                  agreed_playing_time, season_stats_json, extras_json
           FROM players WHERE id IN (${placeholders})`,
        )
        .all(...loanedOutPlayerIds) as PlayerRowRecord[];
      for (const r of loRows) {
        loanedOutPlayers.push(mapPlayerRow(r));
      }
    }

    const ledgerRows = sqlite
      .prepare(
        `SELECT id, club_id, season_year, month, date, category, amount_usd, description
         FROM finance_ledger WHERE club_id = ? AND season_year = ?`,
      )
      .all(club.id, meta.season_year) as FinanceLedgerRowRecord[];
    const userLedger = ledgerRows.map(mapFinanceLedgerRow);

    const ffpStubWorld: WorldSnapshot = {
      seed: meta.seed,
      seasonYear: meta.season_year,
      currentDate: meta.current_date,
      nations: nationRow ? [mapNationRow(nationRow)] : [],
      leagues: league ? [league] : [],
      clubs: [club],
      players: [...userSquad, ...loanedOutPlayers],
      staff: userStaff,
      tactics: {},
      fixtures: [],
      inbox: [],
      activeLoans: userLoans,
      financeLedger: userLedger,
    };
    const ffpStatus = computeFfpStatus(ffpStubWorld, club.id);

    const managerState =
      meta.manager_state_json !== null
        ? (JSON.parse(meta.manager_state_json) as ManagerPerformanceState)
        : createDefaultManagerState();

    const expRow = sqlite
      .prepare(
        `SELECT id, club_id, season_year, competition_id, expectation_type,
                target_value, target_max_position, importance, board_confidence,
                status, updated_at
         FROM board_expectations WHERE club_id = ? AND season_year = ? LIMIT 1`,
      )
      .get(club.id, meta.season_year) as BoardExpectationRowRecord | undefined;
    const expectation = expRow ? mapBoardExpectationRow(expRow) : null;

    const managerPerformance: ManagerPerformanceSummary = {
      ...managerState,
      boardConfidence: club.boardConfidence ?? 70,
      boardTarget: expectation?.targetValue ?? 'Mid-Table Finish',
      boardTargetMaxPosition: expectation?.targetMaxPosition ?? null,
      expectationStatus: expectation?.status ?? 'ON_TRACK',
      currentLeaguePosition: standingSummary?.position ?? null,
    };

    let availableTakeoverClubs: Club[] = [];
    if (managerState.status === 'SACKED') {
      const allPlayableRows = sqlite
        .prepare(
          `SELECT id, slot_key, name, short_name, nation_id, league_id, is_outer_world,
                  primary_color, secondary_color, reputation, stadium_name, stadium_capacity,
                  balance_usd, transfer_budget_usd, wage_budget_weekly_usd,
                  facilities_json, staff_summary_json, tactical_cohesion,
                  rival_club_ids_json, board_confidence
           FROM clubs WHERE is_outer_world = 0 ORDER BY sort_order ASC`,
        )
        .all() as ClubRowRecord[];
      availableTakeoverClubs = findAvailableTakeoverClubs(
        { ...ffpStubWorld, clubs: allPlayableRows.map(mapClubRow) },
        club.id,
      );
    }

    return {
      saveId: safeSaveId,
      managerName: meta.manager_name,
      seasonYear: meta.season_year,
      currentDate: meta.current_date,
      currency: config.currency,
      language: config.language,
      club,
      nextFixture,
      standingSummary,
      unreadInboxCount: inboxCounts.unread_count,
      unreadMandatoryCount: inboxCounts.mandatory_count,
      seasonComplete: fixtureTotals.total_count > 0 && fixtureTotals.scheduled_count === 0,
      squadSummary: {
        total: userSquad.length,
        available,
        injured,
        suspended,
      },
      tactic,
      transferWindow,
      activeTransferAlertsCount,
      ffpStatus,
      managerPerformance,
      availableTakeoverClubs,
      pendingIntakeCount,
      criticalMedicalCount,
      openConcerns,
      pendingConferences,
      openJobs,
      revealAttributes: meta.reveal_attributes === 1,
    };
  } finally {
    saveDb.close();
  }
}

export function getSquadData(
  dataDir: string,
  saveId: string,
  requestedClubId?: string,
): { clubId: string; club: Club; players: Player[]; tactic: Tactic } | null {
  const safeSaveId = assertSafeId(saveId);
  const saveDb = openSaveDb(dataDir, safeSaveId);
  try {
    const sqlite = saveDb.sqlite;
    const meta = readMetaRow(sqlite, safeSaveId);
    const clubId = requestedClubId?.trim() || meta.user_club_id;

    const clubRow = sqlite
      .prepare(
        `SELECT id, slot_key, name, short_name, nation_id, league_id, is_outer_world,
                primary_color, secondary_color, reputation, stadium_name, stadium_capacity,
                balance_usd, transfer_budget_usd, wage_budget_weekly_usd,
                facilities_json, staff_summary_json, tactical_cohesion,
                rival_club_ids_json, board_confidence
         FROM clubs WHERE id = ?`,
      )
      .get(clubId) as ClubRowRecord | undefined;
    if (!clubRow) {
      return null;
    }
    const club = mapClubRow(clubRow);

    const playerRows = sqlite
      .prepare(
        `SELECT id, club_id, name, short_name, nationality, age, date_of_birth,
                preferred_foot, primary_position, positions_json, attributes_json,
                condition, sharpness, fatigue, morale, form,
                knock_severity, injury_days_remaining, injury_type, suspended_matches,
                shirt_number, market_value_usd, wage, contract_expiry,
                agreed_playing_time, season_stats_json, extras_json
         FROM players WHERE club_id = ? ORDER BY sort_order ASC`,
      )
      .all(clubId) as PlayerRowRecord[];
    const players = playerRows.map(mapPlayerRow);

    const tacticRow = sqlite
      .prepare(
        `SELECT tactic_key, id, club_id, name, formation, mentality,
                instructions_json, slots_json, bench_ids_json, familiarity
         FROM tactics WHERE tactic_key = ?`,
      )
      .get(clubId) as TacticRowRecord | undefined;
    const tactic = tacticRow ? mapTacticRow(tacticRow) : createDefaultTactic(clubId, players);

    return { clubId, club, players, tactic };
  } finally {
    saveDb.close();
  }
}

export function getPlayerProfileData(
  dataDir: string,
  saveId: string,
  playerId: string,
): { player: Player; club: Club | null } | null {
  const safeSaveId = assertSafeId(saveId);
  const saveDb = openSaveDb(dataDir, safeSaveId);
  try {
    const sqlite = saveDb.sqlite;
    const playerRow = sqlite
      .prepare(
        `SELECT id, club_id, name, short_name, nationality, age, date_of_birth,
                preferred_foot, primary_position, positions_json, attributes_json,
                condition, sharpness, fatigue, morale, form,
                knock_severity, injury_days_remaining, injury_type, suspended_matches,
                shirt_number, market_value_usd, wage, contract_expiry,
                agreed_playing_time, season_stats_json, extras_json
         FROM players WHERE id = ?`,
      )
      .get(playerId) as PlayerRowRecord | undefined;
    if (!playerRow) {
      return null;
    }
    const player = mapPlayerRow(playerRow);

    const clubRow = sqlite
      .prepare(
        `SELECT id, slot_key, name, short_name, nation_id, league_id, is_outer_world,
                primary_color, secondary_color, reputation, stadium_name, stadium_capacity,
                balance_usd, transfer_budget_usd, wage_budget_weekly_usd,
                facilities_json, staff_summary_json, tactical_cohesion,
                rival_club_ids_json, board_confidence
         FROM clubs WHERE id = ?`,
      )
      .get(player.clubId) as ClubRowRecord | undefined;

    return {
      player,
      club: clubRow ? mapClubRow(clubRow) : null,
    };
  } finally {
    saveDb.close();
  }
}

export function saveUserClubTactic(
  dataDir: string,
  saveId: string,
  input: Omit<Tactic, 'id' | 'clubId' | 'familiarity'> & {
    id?: string;
    clubId?: string;
    familiarity?: number;
  },
): { ok: true; tactic: Tactic } | { ok: false; error: string } {
  const safeSaveId = assertSafeId(saveId);
  const saveDb = openSaveDb(dataDir, safeSaveId);
  try {
    const sqlite = saveDb.sqlite;
    const meta = readMetaRow(sqlite, safeSaveId);
    const userClubId = meta.user_club_id;

    if (input.clubId && input.clubId !== userClubId) {
      return { ok: false, error: 'Cannot modify tactics for another club.' };
    }

    const clubPlayerIds = new Set(
      (
        sqlite.prepare('SELECT id FROM players WHERE club_id = ?').all(userClubId) as Array<{
          id: string;
        }>
      ).map((r) => r.id),
    );

    const seenPlayers = new Set<string>();
    const seenSlotIndices = new Set<number>();
    let gkCount = 0;
    for (const slot of input.slots) {
      if (
        !Number.isInteger(slot.slotIndex) ||
        slot.slotIndex < 0 ||
        slot.slotIndex > 10 ||
        seenSlotIndices.has(slot.slotIndex)
      ) {
        return { ok: false, error: `Invalid or duplicate slotIndex ${slot.slotIndex} in lineup.` };
      }
      seenSlotIndices.add(slot.slotIndex);
      if (slot.position === 'GK') {
        gkCount++;
      }
      if (!clubPlayerIds.has(slot.playerId)) {
        return { ok: false, error: `Player ${slot.playerId} does not belong to user club.` };
      }
      if (seenPlayers.has(slot.playerId)) {
        return { ok: false, error: `Duplicate starter player ${slot.playerId} in lineup.` };
      }
      seenPlayers.add(slot.playerId);
    }
    if (gkCount !== 1) {
      return { ok: false, error: `Tactic must contain exactly 1 GK slot (found ${gkCount}).` };
    }

    for (const benchId of input.benchIds) {
      if (!clubPlayerIds.has(benchId)) {
        return { ok: false, error: `Bench player ${benchId} does not belong to user club.` };
      }
      if (seenPlayers.has(benchId)) {
        return { ok: false, error: `Player ${benchId} appears multiple times across XI/bench.` };
      }
      seenPlayers.add(benchId);
    }

    const existingRow = sqlite
      .prepare('SELECT id, familiarity FROM tactics WHERE tactic_key = ?')
      .get(userClubId) as { id: string; familiarity: number } | undefined;

    const rawFamiliarity = existingRow?.familiarity ?? 75;
    const serverFamiliarity = Number.isFinite(rawFamiliarity)
      ? Math.max(0, Math.min(100, rawFamiliarity))
      : 75;

    const savedTactic: Tactic = {
      id: input.id || existingRow?.id || `tactic-${userClubId}-default`,
      clubId: userClubId,
      name: input.name,
      formation: input.formation,
      mentality: input.mentality,
      instructions: input.instructions,
      slots: input.slots,
      benchIds: input.benchIds,
      familiarity: serverFamiliarity,
    };

    const tx = sqlite.transaction(() => {
      sqlite
        .prepare(
          `INSERT INTO tactics (
             tactic_key, id, club_id, name, formation, mentality,
             instructions_json, slots_json, bench_ids_json, familiarity
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tactic_key) DO UPDATE SET
             id = excluded.id,
             club_id = excluded.club_id,
             name = excluded.name,
             formation = excluded.formation,
             mentality = excluded.mentality,
             instructions_json = excluded.instructions_json,
             slots_json = excluded.slots_json,
             bench_ids_json = excluded.bench_ids_json,
             familiarity = excluded.familiarity`,
        )
        .run(
          userClubId,
          savedTactic.id,
          savedTactic.clubId,
          savedTactic.name,
          savedTactic.formation,
          savedTactic.mentality,
          JSON.stringify(savedTactic.instructions),
          JSON.stringify(savedTactic.slots),
          JSON.stringify(savedTactic.benchIds),
          savedTactic.familiarity,
        );
      sqlite.prepare('UPDATE meta_state SET updated_at = ? WHERE id = 1').run(Date.now());
    });
    tx.immediate();

    return { ok: true, tactic: savedTactic };
  } finally {
    saveDb.close();
  }
}

export function getCompetitionsList(
  dataDir: string,
  saveId: string,
): {
  nations: Nation[];
  leagues: League[];
  userClubId: string;
  userLeagueId: string | null;
} {
  const safeSaveId = assertSafeId(saveId);
  const saveDb = openSaveDb(dataDir, safeSaveId);
  try {
    const sqlite = saveDb.sqlite;
    const meta = readMetaRow(sqlite, safeSaveId);
    const userClub = sqlite
      .prepare('SELECT league_id FROM clubs WHERE id = ?')
      .get(meta.user_club_id) as { league_id: string } | undefined;

    const nationRows = sqlite
      .prepare('SELECT id, code, name, reputation FROM nations ORDER BY sort_order ASC')
      .all() as NationRowRecord[];
    const leagueRows = sqlite
      .prepare(
        `SELECT id, slot_key, nation_id, name, tier, team_count,
                promotion_spots, promotion_playoff_spots,
                relegation_spots, relegation_playoff_spots, reputation
         FROM leagues ORDER BY sort_order ASC`,
      )
      .all() as LeagueRowRecord[];

    return {
      nations: nationRows.map(mapNationRow),
      leagues: leagueRows.map(mapLeagueRow),
      userClubId: meta.user_club_id,
      userLeagueId: userClub?.league_id ?? null,
    };
  } finally {
    saveDb.close();
  }
}

export function getCompetitionDetails(
  dataDir: string,
  saveId: string,
  leagueIdOrSlotKey: string,
): {
  league: League;
  standings: StandingRow[];
  fixtures: EnrichedFixture[];
  clubs: Club[];
  seasonYear: number;
  currentDate: string;
  userClubId: string;
} | null {
  const safeSaveId = assertSafeId(saveId);
  const saveDb = openSaveDb(dataDir, safeSaveId);
  try {
    const sqlite = saveDb.sqlite;
    const meta = readMetaRow(sqlite, safeSaveId);

    const leagueRow = sqlite
      .prepare(
        `SELECT id, slot_key, nation_id, name, tier, team_count,
                promotion_spots, promotion_playoff_spots,
                relegation_spots, relegation_playoff_spots, reputation
         FROM leagues WHERE id = ? OR slot_key = ? LIMIT 1`,
      )
      .get(leagueIdOrSlotKey, leagueIdOrSlotKey) as LeagueRowRecord | undefined;
    if (!leagueRow) {
      return null;
    }
    const league = mapLeagueRow(leagueRow);

    const clubRows = sqlite
      .prepare(
        `SELECT id, slot_key, name, short_name, nation_id, league_id, is_outer_world,
                primary_color, secondary_color, reputation, stadium_name, stadium_capacity,
                balance_usd, transfer_budget_usd, wage_budget_weekly_usd,
                facilities_json, staff_summary_json, tactical_cohesion,
                rival_club_ids_json, board_confidence
         FROM clubs WHERE league_id = ? AND is_outer_world = 0 ORDER BY sort_order ASC`,
      )
      .all(league.id) as ClubRowRecord[];
    const clubs = clubRows.map(mapClubRow);
    const clubMap = new Map(clubs.map((c) => [c.id, c]));

    const fixtureRows = sqlite
      .prepare(
        `SELECT id, league_id, season_year, round, date, home_club_id, away_club_id,
                status, home_goals, away_goals, is_derby, attendance
         FROM fixtures WHERE league_id = ? ORDER BY round ASC, date ASC, sort_order ASC`,
      )
      .all(league.id) as FixtureRowRecord[];
    const rawFixtures = fixtureRows.map(mapFixtureRow);
    const fixtures = rawFixtures.map((f) => enrichFixture(f, clubMap));

    const standings = computeLeagueTable(
      league.id,
      clubs.map((c) => c.id),
      rawFixtures,
      { clubs, league },
    );

    return {
      league,
      standings,
      fixtures,
      clubs,
      seasonYear: meta.season_year,
      currentDate: meta.current_date,
      userClubId: meta.user_club_id,
    };
  } finally {
    saveDb.close();
  }
}

export function getInboxData(
  dataDir: string,
  saveId: string,
  filter?: { category?: string; unreadOnly?: boolean },
): {
  messages: InboxMessage[];
  unreadCount: number;
  unreadMandatoryCount: number;
} {
  const safeSaveId = assertSafeId(saveId);
  const saveDb = openSaveDb(dataDir, safeSaveId);
  try {
    const rows = saveDb.sqlite
      .prepare(
        `SELECT id, date, category, subject, body, sender, read,
                mandatory_action, related_fixture_id, related_club_id, related_player_id,
                related_offer_id
         FROM inbox_messages ORDER BY date DESC, sort_order ASC`,
      )
      .all() as InboxRowRecord[];
    const allMessages = rows.map(mapInboxRow);
    const unreadCount = allMessages.filter((m) => !m.read).length;
    const unreadMandatoryCount = allMessages.filter((m) => !m.read && m.mandatoryAction).length;

    let messages = allMessages;
    if (filter?.category) {
      const cat = filter.category.toUpperCase();
      messages = messages.filter((m) => m.category === cat);
    }
    if (filter?.unreadOnly) {
      messages = messages.filter((m) => !m.read);
    }

    return {
      messages,
      unreadCount,
      unreadMandatoryCount,
    };
  } finally {
    saveDb.close();
  }
}

export function markInboxMessageRead(
  dataDir: string,
  saveId: string,
  msgId: string,
): {
  message: InboxMessage;
  unreadCount: number;
  unreadMandatoryCount: number;
} | null {
  const safeSaveId = assertSafeId(saveId);
  const saveDb = openSaveDb(dataDir, safeSaveId);
  try {
    const sqlite = saveDb.sqlite;
    const res = sqlite.prepare('UPDATE inbox_messages SET read = 1 WHERE id = ?').run(msgId);
    if (res.changes === 0) {
      return null;
    }

    const row = sqlite
      .prepare(
        `SELECT id, date, category, subject, body, sender, read,
                mandatory_action, related_fixture_id, related_club_id, related_player_id,
                related_offer_id
         FROM inbox_messages WHERE id = ?`,
      )
      .get(msgId) as InboxRowRecord | undefined;
    if (!row) {
      return null;
    }

    const counts = sqlite
      .prepare(
        `SELECT
           COUNT(*) AS unread_count,
           COALESCE(SUM(CASE WHEN mandatory_action = 1 THEN 1 ELSE 0 END), 0) AS mandatory_count
         FROM inbox_messages WHERE read = 0`,
      )
      .get() as { unread_count: number; mandatory_count: number };

    return {
      message: mapInboxRow(row),
      unreadCount: counts.unread_count,
      unreadMandatoryCount: counts.mandatory_count,
    };
  } finally {
    saveDb.close();
  }
}

export function getRestoredSaveSummary(
  dataDir: string,
  saveId: string,
): {
  seasonYear: number;
  currentDate: string;
  userClubId: string;
  clubName: string;
  managerName: string;
} {
  const safeSaveId = assertSafeId(saveId);
  const saveDb = openSaveDb(dataDir, safeSaveId);
  try {
    const meta = readMetaRow(saveDb.sqlite, safeSaveId);
    const club = saveDb.sqlite
      .prepare('SELECT name FROM clubs WHERE id = ?')
      .get(meta.user_club_id) as { name: string } | undefined;
    return {
      seasonYear: meta.season_year,
      currentDate: meta.current_date,
      userClubId: meta.user_club_id,
      clubName: club?.name ?? '',
      managerName: meta.manager_name,
    };
  } finally {
    saveDb.close();
  }
}
