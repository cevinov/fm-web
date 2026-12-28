import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  FREE_AGENT_CLUB_ID,
  createDefaultManagerState,
  createInitialBoardExpectations,
  createRng,
  generateFreeAgentPool,
  generateStarterWorld,
  type ActiveLoan,
  type BoardExpectation,
  type ContractNegotiation,
  type FinanceLedgerEntry,
  type InstallmentSchedule,
  type ManagerPerformanceState,
  type PendingTransfer,
  type ShortlistEntry,
  type TransferClause,
  type TransferHistoryEntry,
  type TransferOffer,
} from '@fm-web/engine';
import {
  closeSaveDbHandles,
  createSaveDb,
  getSaveMetaState,
  loadWorldSnapshot,
  openSaveDb,
  persistWorldChanges,
  saveSchema,
} from '../db/save-db.js';
import { serializePlayerAttributes, serializePlayerExtras } from '../db/save-mappers.js';

const LEGACY_M1_DDL = `
CREATE TABLE meta_state (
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

CREATE TABLE nations (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  reputation INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE leagues (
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

CREATE TABLE clubs (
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

CREATE TABLE players (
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

CREATE TABLE staff (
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

CREATE TABLE tactics (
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

CREATE TABLE fixtures (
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

CREATE TABLE match_reports (
  fixture_id TEXT PRIMARY KEY REFERENCES fixtures(id) ON DELETE CASCADE,
  home_club_id TEXT NOT NULL,
  away_club_id TEXT NOT NULL,
  home_goals INTEGER NOT NULL,
  away_goals INTEGER NOT NULL,
  report_json TEXT NOT NULL
);

CREATE TABLE inbox_messages (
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

CREATE TABLE transfer_offers (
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

CREATE TABLE scouting_assignments (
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

CREATE TABLE player_promises (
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

CREATE TABLE board_expectations (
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
`;

describe('Milestone 2 per-save SQLite persistence & Milestone 1 auto-migration', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-m2-db-'));
  });

  afterEach(() => {
    closeSaveDbHandles();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('round-trips all Milestone 2 tables, Player extras, InboxMessage.relatedOfferId, and ManagerPerformanceState with exact equality', () => {
    const world = generateStarterWorld(42, 2025);
    const saveId = 'save-m2-roundtrip';
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const thirdClub = world.clubs[2];

    const userPlayer = world.players.find((p) => p.clubId === userClub.id)!;
    const targetPlayer = world.players.find((p) => p.clubId === rivalClub.id)!;
    const loanPlayer = world.players.find((p) => p.clubId === thirdClub.id)!;
    const freeAgent = world.players.find((p) => p.clubId === FREE_AGENT_CLUB_ID)!;

    // Populate Milestone 2 optional Player fields stored in players.extras_json
    userPlayer.transferStatus = 'TRANSFER_LISTED';
    userPlayer.askingPriceUsd = 38_500_000;
    userPlayer.sellOnClubId = rivalClub.id;
    userPlayer.sellOnPct = 15;

    loanPlayer.transferStatus = 'NONE';
    loanPlayer.askingPriceUsd = null;
    loanPlayer.sellOnClubId = null;
    loanPlayer.loanInfo = {
      parentClubId: thirdClub.id,
      startDate: '2025-07-05',
      endDate: '2026-06-30',
      wageSplitPct: 75,
      monthlyFeeUsd: 120_000,
      optionalBuyFeeUsd: 14_000_000,
      mandatoryBuyFeeUsd: null,
      recallable: true,
    };

    const transferOffers: TransferOffer[] = [
      {
        id: 'offer-perm-1',
        fromClubId: userClub.id,
        toClubId: rivalClub.id,
        playerId: targetPlayer.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 22_000_000,
        installments: { amountUsd: 12_000_000, months: 24 },
        bonuses: {
          afterAppearances: { count: 30, amountUsd: 3_000_000 },
          afterGoals: { count: 15, amountUsd: 2_500_000 },
        },
        sellOnPct: 15,
        loanWageSplitPct: null,
        monthlyLoanFeeUsd: null,
        optionalBuyFeeUsd: null,
        mandatoryBuyFeeUsd: null,
        loanEndDate: null,
        status: 'COUNTERED',
        round: 2,
        patience: 74,
        lastActor: 'AI',
        negotiationLog: [
          {
            round: 1,
            actor: 'USER',
            action: 'OFFER',
            summary: 'Initial bid of $22M + $12M installments',
            date: '2025-07-04',
          },
          {
            round: 2,
            actor: 'AI',
            action: 'COUNTER',
            summary: 'Countered with $25M upfront',
            date: '2025-07-04',
          },
        ],
        askingPriceUsd: 37_000_000,
        expiresDate: '2025-07-11',
        createdDate: '2025-07-04',
        updatedAt: 1_750_000_123_456,
      },
      {
        id: 'offer-loan-1',
        fromClubId: rivalClub.id,
        toClubId: userClub.id,
        playerId: userPlayer.id,
        offerType: 'LOAN',
        upfrontFeeUsd: 0,
        installments: null,
        bonuses: {},
        sellOnPct: 0,
        loanWageSplitPct: 80,
        monthlyLoanFeeUsd: 200_000,
        optionalBuyFeeUsd: 18_000_000,
        mandatoryBuyFeeUsd: null,
        loanEndDate: '2026-06-30',
        status: 'NEGOTIATING',
        round: 1,
        patience: 90,
        lastActor: 'AI',
        negotiationLog: [
          {
            round: 1,
            actor: 'AI',
            action: 'INCOMING_BID',
            summary: 'Loan approach with $18M buy option',
            date: '2025-07-05',
          },
        ],
        askingPriceUsd: null,
        expiresDate: '2025-07-12',
        createdDate: '2025-07-05',
      },
    ];

    const contractNegotiations: ContractNegotiation[] = [
      {
        id: 'cneg-1',
        playerId: targetPlayer.id,
        clubId: userClub.id,
        linkedOfferId: 'offer-perm-1',
        negotiationType: 'TRANSFER',
        status: 'COUNTERED',
        round: 2,
        patience: 68,
        currentDemand: {
          wageWeeklyUsd: 135_000,
          contractYears: 4,
          agreedPlayingTime: 'IMPORTANT_PLAYER',
          appearanceBonusUsd: 8_000,
          goalBonusUsd: 12_000,
          cleanSheetBonusUsd: 0,
          releaseClauseUsd: 85_000_000,
          signingBonusUsd: 1_500_000,
        },
        lastOffer: {
          wageWeeklyUsd: 120_000,
          contractYears: 5,
          agreedPlayingTime: 'REGULAR_STARTER',
          appearanceBonusUsd: 6_000,
          goalBonusUsd: 10_000,
          cleanSheetBonusUsd: 0,
          releaseClauseUsd: null,
          signingBonusUsd: 1_000_000,
        },
        negotiationLog: [
          { round: 1, actor: 'AI', action: 'DEMAND', summary: 'Agent opened at $145k/wk', date: '2025-07-05' },
          { round: 2, actor: 'USER', action: 'OFFER', summary: 'Club offered $120k/wk', date: '2025-07-05' },
        ],
        createdDate: '2025-07-05',
        updatedAt: 1_750_000_999_000,
      },
      {
        id: 'cneg-fa-1',
        playerId: freeAgent.id,
        clubId: userClub.id,
        linkedOfferId: null,
        negotiationType: 'FREE_AGENT',
        status: 'OPEN',
        round: 1,
        patience: 100,
        currentDemand: {
          wageWeeklyUsd: 45_000,
          contractYears: 2,
          agreedPlayingTime: 'SQUAD_PLAYER',
          appearanceBonusUsd: 2_500,
          goalBonusUsd: 3_000,
          cleanSheetBonusUsd: 1_500,
          releaseClauseUsd: null,
          signingBonusUsd: 250_000,
        },
        lastOffer: null,
        negotiationLog: [],
        createdDate: '2025-07-06',
      },
    ];

    const activeLoans: ActiveLoan[] = [
      {
        id: 'loan-1',
        playerId: loanPlayer.id,
        parentClubId: thirdClub.id,
        borrowingClubId: userClub.id,
        startDate: '2025-07-05',
        endDate: '2026-06-30',
        wageSplitPct: 75,
        monthlyFeeUsd: 120_000,
        optionalBuyFeeUsd: 14_000_000,
        mandatoryBuyFeeUsd: null,
        recallable: true,
        preAgreedContract: {
          wageWeeklyUsd: 65_000,
          contractYears: 4,
          agreedPlayingTime: 'REGULAR_STARTER',
          appearanceBonusUsd: 3_000,
          goalBonusUsd: 5_000,
          cleanSheetBonusUsd: 0,
          releaseClauseUsd: 45_000_000,
          signingBonusUsd: 400_000,
        },
        status: 'ACTIVE',
      },
      {
        id: 'loan-2',
        playerId: userPlayer.id,
        parentClubId: userClub.id,
        borrowingClubId: thirdClub.id,
        startDate: '2025-07-02',
        endDate: '2026-06-30',
        wageSplitPct: 100,
        monthlyFeeUsd: 0,
        optionalBuyFeeUsd: null,
        mandatoryBuyFeeUsd: 9_500_000,
        recallable: false,
        preAgreedContract: null,
        status: 'ACTIVE',
      },
    ];

    const pendingTransfers: PendingTransfer[] = [
      {
        id: 'pend-perm-1',
        playerId: targetPlayer.id,
        fromClubId: rivalClub.id,
        toClubId: userClub.id,
        transferType: 'PERMANENT',
        effectiveDate: '2026-01-01',
        feeUsd: 20_000_000,
        installmentAmountUsd: 12_000_000,
        installmentMonths: 24,
        bonuses: { afterAppearances: { count: 25, amountUsd: 2_000_000 } },
        sellOnPct: 10,
        contractTerms: {
          wageWeeklyUsd: 110_000,
          contractYears: 4,
          agreedPlayingTime: 'STAR_PLAYER',
          appearanceBonusUsd: 5_000,
          goalBonusUsd: 8_000,
          cleanSheetBonusUsd: 0,
          releaseClauseUsd: 90_000_000,
          signingBonusUsd: 1_200_000,
        },
        loanTerms: null,
        status: 'PENDING',
      },
      {
        id: 'pend-loan-1',
        playerId: loanPlayer.id,
        fromClubId: thirdClub.id,
        toClubId: rivalClub.id,
        transferType: 'LOAN',
        effectiveDate: '2026-01-01',
        feeUsd: 0,
        installmentAmountUsd: 0,
        installmentMonths: 0,
        bonuses: {},
        sellOnPct: 0,
        contractTerms: null,
        loanTerms: {
          endDate: '2026-06-30',
          wageSplitPct: 60,
          monthlyFeeUsd: 80_000,
          optionalBuyFeeUsd: 10_000_000,
          mandatoryBuyFeeUsd: null,
          recallable: true,
          preAgreedContract: null,
        },
        status: 'PENDING',
      },
    ];

    const installmentSchedules: InstallmentSchedule[] = [
      {
        id: 'inst-1',
        fromClubId: userClub.id,
        toClubId: rivalClub.id,
        playerId: targetPlayer.id,
        monthlyAmountUsd: 500_000,
        remainingMonths: 24,
        nextDueDate: '2025-08-01',
      },
    ];

    const transferClauses: TransferClause[] = [
      {
        id: 'clause-1',
        fromClubId: userClub.id,
        toClubId: rivalClub.id,
        playerId: targetPlayer.id,
        clauseType: 'AFTER_APPEARANCES',
        threshold: 30,
        currentProgress: 4,
        payoutUsd: 3_000_000,
        status: 'ACTIVE',
      },
      {
        id: 'clause-2',
        fromClubId: userClub.id,
        toClubId: rivalClub.id,
        playerId: targetPlayer.id,
        clauseType: 'AFTER_GOALS',
        threshold: 15,
        currentProgress: 15,
        payoutUsd: 2_500_000,
        status: 'PAID',
      },
    ];

    const transferHistory: TransferHistoryEntry[] = [
      {
        id: 'hist-1',
        seasonYear: 2025,
        date: '2025-07-03',
        playerId: freeAgent.id,
        playerName: freeAgent.name,
        fromClubId: FREE_AGENT_CLUB_ID,
        fromClubName: 'Free Agent',
        toClubId: userClub.id,
        toClubName: userClub.name,
        transferType: 'FREE_AGENT',
        feeUsd: 0,
      },
    ];

    const shortlist: ShortlistEntry[] = [
      {
        clubId: userClub.id,
        playerId: targetPlayer.id,
        addedDate: '2025-07-02',
      },
      {
        clubId: userClub.id,
        playerId: freeAgent.id,
        addedDate: '2025-07-03',
      },
    ];

    const financeLedger: FinanceLedgerEntry[] = [
      {
        id: 'fin-1',
        clubId: userClub.id,
        seasonYear: 2025,
        month: '2025-07',
        date: '2025-07-01',
        category: 'TV_BROADCAST',
        amountUsd: 6_500_000,
        description: 'Monthly broadcast revenue installment',
      },
      {
        id: 'fin-2',
        clubId: userClub.id,
        seasonYear: 2025,
        month: '2025-07',
        date: '2025-07-04',
        category: 'TRANSFER_OUT',
        amountUsd: -22_000_000,
        description: `Upfront fee for ${targetPlayer.name}`,
      },
    ];

    const boardExpectations: BoardExpectation[] = [
      {
        id: `exp-${userClub.id}-2025`,
        clubId: userClub.id,
        seasonYear: 2025,
        competitionId: userClub.leagueId,
        expectationType: 'LEAGUE_FINISH',
        targetValue: 'TOP_4',
        targetMaxPosition: 5,
        importance: 'REQUIRED',
        boardConfidence: 64,
        status: 'ON_TRACK',
        updatedAt: 1_750_000_200_000,
      },
      {
        id: `exp-${rivalClub.id}-2025`,
        clubId: rivalClub.id,
        seasonYear: 2025,
        competitionId: rivalClub.leagueId,
        expectationType: 'LEAGUE_FINISH',
        targetValue: 'TITLE_CHALLENGE',
        targetMaxPosition: 3,
        importance: 'REQUIRED',
        boardConfidence: 72,
        status: 'AT_RISK',
      },
    ];

    const managerState: ManagerPerformanceState = {
      performanceScore: 34,
      grade: 'D',
      lossStreak: 3,
      winStreak: 0,
      ultimatum: {
        issuedDate: '2025-11-12',
        matchesRequired: 3,
        matchesPlayed: 1,
        pointsRequired: 4,
        pointsEarned: 1,
        description: 'Collect at least 4 points from your next 3 league matches or face dismissal.',
      },
      status: 'ACTIVE',
      sackReason: null,
      careerRecord: {
        played: 12,
        won: 4,
        drawn: 3,
        lost: 5,
        goalsFor: 16,
        goalsAgainst: 19,
      },
      lastWarningDate: '2025-11-12',
    };

    world.transferOffers = transferOffers;
    world.contractNegotiations = contractNegotiations;
    world.activeLoans = activeLoans;
    world.pendingTransfers = pendingTransfers;
    world.installmentSchedules = installmentSchedules;
    world.transferClauses = transferClauses;
    world.transferHistory = transferHistory;
    world.shortlist = shortlist;
    world.financeLedger = financeLedger;
    world.boardExpectations = boardExpectations;
    world.managerState = managerState;
    world.inbox = [
      {
        id: 'msg-offer-incoming-1',
        date: '2025-07-05',
        category: 'TRANSFER',
        subject: `Loan bid received for ${userPlayer.name}`,
        body: `${rivalClub.name} have submitted a loan offer.`,
        sender: 'Director of Football',
        read: false,
        mandatoryAction: true,
        relatedClubId: rivalClub.id,
        relatedPlayerId: userPlayer.id,
        relatedOfferId: 'offer-loan-1',
      },
    ];

    createSaveDb(tmpDir, saveId, world, userClub.id, 'M2 Gaffer');

    const meta = getSaveMetaState(tmpDir, saveId);
    expect(meta.schemaVersion).toBe(5);
    expect(meta.managerState).toEqual(managerState);

    const loaded = loadWorldSnapshot(tmpDir, saveId);
    expect(loaded.transferOffers).toEqual(transferOffers);
    expect(loaded.contractNegotiations).toEqual(contractNegotiations);
    expect(loaded.activeLoans).toEqual(activeLoans);
    expect(loaded.pendingTransfers).toEqual(pendingTransfers);
    expect(loaded.installmentSchedules).toEqual(installmentSchedules);
    expect(loaded.transferClauses).toEqual(transferClauses);
    expect(loaded.transferHistory).toEqual(transferHistory);
    expect(loaded.shortlist).toEqual(shortlist);
    expect(loaded.financeLedger).toEqual(financeLedger);
    expect(loaded.boardExpectations).toEqual(boardExpectations);
    expect(loaded.managerState).toEqual(managerState);
    expect(loaded.inbox).toEqual(world.inbox);

    const loadedUserPlayer = loaded.players.find((p) => p.id === userPlayer.id)!;
    expect(loadedUserPlayer.transferStatus).toBe('TRANSFER_LISTED');
    expect(loadedUserPlayer.askingPriceUsd).toBe(38_500_000);
    expect(loadedUserPlayer.sellOnClubId).toBe(rivalClub.id);
    expect(loadedUserPlayer.sellOnPct).toBe(15);

    const loadedLoanPlayer = loaded.players.find((p) => p.id === loanPlayer.id)!;
    expect(loadedLoanPlayer.loanInfo).toEqual(loanPlayer.loanInfo);

    // Verify Drizzle table bindings work on all new Milestone 2 tables
    const conn = openSaveDb(tmpDir, saveId);
    try {
      expect(conn.db.select().from(saveSchema.transferOffers).all()).toHaveLength(2);
      expect(conn.db.select().from(saveSchema.contractNegotiations).all()).toHaveLength(2);
      expect(conn.db.select().from(saveSchema.activeLoans).all()).toHaveLength(2);
      expect(conn.db.select().from(saveSchema.pendingTransfers).all()).toHaveLength(2);
      expect(conn.db.select().from(saveSchema.installmentSchedules).all()).toHaveLength(1);
      expect(conn.db.select().from(saveSchema.transferClauses).all()).toHaveLength(2);
      expect(conn.db.select().from(saveSchema.transferHistory).all()).toHaveLength(1);
      expect(conn.db.select().from(saveSchema.shortlist).all()).toHaveLength(2);
      expect(conn.db.select().from(saveSchema.financeLedger).all()).toHaveLength(2);
      expect(conn.db.select().from(saveSchema.boardExpectations).all()).toHaveLength(2);
    } finally {
      conn.close();
    }

    // Verify atomic update via persistWorldChanges mutates all Milestone 2 tables cleanly
    loaded.transferOffers![0].status = 'CONTRACT_STAGE';
    loaded.shortlist = [shortlist[0]];
    loaded.financeLedger!.push({
      id: 'fin-3',
      clubId: userClub.id,
      seasonYear: 2025,
      month: '2025-07',
      date: '2025-07-06',
      category: 'SPONSORSHIP',
      amountUsd: 1_800_000,
      description: 'Monthly kit sponsor installment',
    });
    loaded.managerState = {
      ...loaded.managerState!,
      status: 'SACKED',
      sackReason: 'Failed board ultimatum after 4 consecutive defeats.',
      performanceScore: 14,
      grade: 'F',
    };

    persistWorldChanges(tmpDir, saveId, loaded);

    const reloaded = loadWorldSnapshot(tmpDir, saveId);
    expect(reloaded.transferOffers![0].status).toBe('CONTRACT_STAGE');
    expect(reloaded.shortlist).toEqual([shortlist[0]]);
    expect(reloaded.financeLedger).toHaveLength(3);
    expect(reloaded.financeLedger![2].id).toBe('fin-3');
    expect(reloaded.managerState).toEqual(loaded.managerState);
  });

  it('auto-migrates a raw Milestone 1 SQLite save (schema v1, 0 Free Agents, 0 board_expectations) cleanly without data loss', () => {
    const saveId = 'save-legacy-m1';
    const savesDir = path.join(tmpDir, 'saves');
    fs.mkdirSync(savesDir, { recursive: true });
    const dbPath = path.join(savesDir, `${saveId}.db`);

    const seed = 77;
    const seasonYear = 2025;
    const baseWorld = generateStarterWorld(seed, seasonYear);
    // Strip Free Agents to simulate a genuine Milestone 1 save with 0 Free Agents
    const legacyPlayers = baseWorld.players.filter((p) => p.clubId !== FREE_AGENT_CLUB_ID);
    const userClub = baseWorld.clubs[0];
    const rivalClub = baseWorld.clubs[1];
    const samplePlayer = legacyPlayers.find((p) => p.clubId === rivalClub.id)!;

    // Build a raw Milestone 1 SQLite database using ONLY M1 DDL (schema_version = 1)
    const raw = new Database(dbPath);
    raw.pragma('journal_mode = WAL');
    raw.pragma('foreign_keys = ON');
    raw.exec(LEGACY_M1_DDL);

    const now = Date.now();
    raw
      .prepare(
        `INSERT INTO meta_state (
          id, schema_version, seed, season_year, "current_date",
          user_club_id, manager_name, season_history_json, updated_at
        ) VALUES (1, 1, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(seed, seasonYear, '2025-08-15', userClub.id, 'Legacy Boss', now);

    const insNation = raw.prepare(
      'INSERT INTO nations (id, code, name, reputation, sort_order) VALUES (?, ?, ?, ?, ?)',
    );
    baseWorld.nations.forEach((n, i) => insNation.run(n.id, n.code, n.name, n.reputation ?? null, i));

    const insLeague = raw.prepare(
      `INSERT INTO leagues (
        id, slot_key, nation_id, name, tier, team_count,
        promotion_spots, promotion_playoff_spots,
        relegation_spots, relegation_playoff_spots, reputation, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    baseWorld.leagues.forEach((l, i) =>
      insLeague.run(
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
      ),
    );

    const insClub = raw.prepare(
      `INSERT INTO clubs (
        id, slot_key, name, short_name, nation_id, league_id, is_outer_world,
        primary_color, secondary_color, reputation, stadium_name, stadium_capacity,
        balance_usd, transfer_budget_usd, wage_budget_weekly_usd,
        facilities_json, staff_summary_json, tactical_cohesion,
        rival_club_ids_json, board_confidence, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    baseWorld.clubs.forEach((c, i) =>
      insClub.run(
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
      ),
    );

    const insPlayer = raw.prepare(
      `INSERT INTO players (
        id, club_id, name, short_name, nationality, age, date_of_birth,
        preferred_foot, primary_position, positions_json, attributes_json,
        ca, pa, condition, sharpness, fatigue, morale, form,
        knock_severity, injury_days_remaining, injury_type, suspended_matches,
        shirt_number, market_value_usd, wage, contract_expiry,
        agreed_playing_time, season_stats_json, extras_json, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    // Insert a representative subset (all user & rival club players + first 200 players) to keep test fast while testing preservation
    const persistedLegacyPlayers = legacyPlayers.slice(0, 300);
    persistedLegacyPlayers.forEach((p, i) =>
      insPlayer.run(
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
        i,
      ),
    );

    raw
      .prepare(
        `INSERT INTO inbox_messages (
          id, date, category, subject, body, sender, read,
          mandatory_action, related_fixture_id, related_club_id, related_player_id, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'legacy-msg-1',
        '2025-08-15',
        'BOARD',
        'Welcome Legacy Manager',
        'Good luck this season.',
        'Board',
        0,
        0,
        null,
        userClub.id,
        null,
        0,
      );

    // Also include a legacy M1 transfer_offers row to confirm ALTER TABLE preserves existing rows
    raw
      .prepare(
        `INSERT INTO transfer_offers (
          id, from_club_id, to_club_id, player_id, offer_type,
          upfront_fee_usd, installments_json, bonuses_json, sell_on_pct,
          loan_wage_split_pct, optional_buy_fee_usd, mandatory_buy_fee_usd,
          status, expires_date, created_date, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'legacy-offer-1',
        userClub.id,
        rivalClub.id,
        samplePlayer.id,
        'PERMANENT',
        10_000_000,
        'null',
        '{}',
        0,
        null,
        null,
        null,
        'NEGOTIATING',
        '2025-08-22',
        '2025-08-15',
        now,
      );

    raw.close();

    // Open migrated DB via openSaveDb — should auto-migrate schema idempotently
    const migratedConn = openSaveDb(tmpDir, saveId);
    try {
      const tableNames = new Set(
        (
          migratedConn.sqlite
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .all() as Array<{ name: string }>
        ).map((t) => t.name),
      );
      for (const m2Table of [
        'contract_negotiations',
        'active_loans',
        'pending_transfers',
        'installment_schedules',
        'transfer_clauses',
        'transfer_history',
        'shortlist',
        'finance_ledger',
      ]) {
        expect(tableNames.has(m2Table)).toBe(true);
      }

      const metaCols = new Set(
        (migratedConn.sqlite.pragma('table_info(meta_state)') as Array<{ name: string }>).map(
          (c) => c.name,
        ),
      );
      expect(metaCols.has('manager_state_json')).toBe(true);

      const inboxCols = new Set(
        (migratedConn.sqlite.pragma('table_info(inbox_messages)') as Array<{ name: string }>).map(
          (c) => c.name,
        ),
      );
      expect(inboxCols.has('related_offer_id')).toBe(true);

      const offerCols = new Set(
        (migratedConn.sqlite.pragma('table_info(transfer_offers)') as Array<{ name: string }>).map(
          (c) => c.name,
        ),
      );
      for (const col of [
        'monthly_loan_fee_usd',
        'loan_end_date',
        'round',
        'patience',
        'last_actor',
        'negotiation_log_json',
        'asking_price_usd',
      ]) {
        expect(offerCols.has(col)).toBe(true);
      }

      const expCols = new Set(
        (
          migratedConn.sqlite.pragma('table_info(board_expectations)') as Array<{ name: string }>
        ).map((c) => c.name),
      );
      expect(expCols.has('target_max_position')).toBe(true);
    } finally {
      migratedConn.close();
    }

    // Re-opening a second time must be 100% idempotent
    const secondConn = openSaveDb(tmpDir, saveId);
    secondConn.close();

    // Schema version bumped to current version
    const metaAfter = getSaveMetaState(tmpDir, saveId);
    expect(metaAfter.schemaVersion).toBe(5);
    expect(metaAfter.managerName).toBe('Legacy Boss');
    expect(metaAfter.currentDate).toBe('2025-08-15');

    // Hydrate via loadWorldSnapshot and verify preservation + one-time M2 backfills
    const loaded = loadWorldSnapshot(tmpDir, saveId);
    expect(loaded.clubs).toHaveLength(baseWorld.clubs.length);
    expect(loaded.leagues).toHaveLength(baseWorld.leagues.length);
    expect(loaded.nations).toHaveLength(baseWorld.nations.length);
    expect(loaded.inbox).toHaveLength(1);
    expect(loaded.inbox[0].id).toBe('legacy-msg-1');

    // All existing club players preserved
    const loadedClubPlayers = loaded.players.filter((p) => p.clubId !== FREE_AGENT_CLUB_ID);
    expect(loadedClubPlayers).toHaveLength(persistedLegacyPlayers.length);

    // Deterministic Free Agent pool backfilled
    const expectedFreeAgents = generateFreeAgentPool(seasonYear, createRng(seed).fork(900_001));
    const loadedFreeAgents = loaded.players.filter((p) => p.clubId === FREE_AGENT_CLUB_ID);
    expect(loadedFreeAgents).toEqual(expectedFreeAgents);

    // Board expectations backfilled
    const expectedBoardExpectations = createInitialBoardExpectations(
      loaded.leagues,
      loaded.clubs,
      seasonYear,
    );
    expect(loaded.boardExpectations).toEqual(expectedBoardExpectations);

    // Default managerState initialized
    expect(loaded.managerState).toEqual(createDefaultManagerState());

    // Legacy transfer_offer row preserved with M2 defaults
    expect(loaded.transferOffers).toHaveLength(1);
    expect(loaded.transferOffers![0].id).toBe('legacy-offer-1');
    expect(loaded.transferOffers![0].round).toBe(1);
    expect(loaded.transferOffers![0].patience).toBe(100);
    expect(loaded.transferOffers![0].lastActor).toBe('USER');
    expect(loaded.transferOffers![0].negotiationLog).toEqual([]);

    // Empty M2 collections initialized cleanly
    expect(loaded.contractNegotiations).toEqual([]);
    expect(loaded.activeLoans).toEqual([]);
    expect(loaded.pendingTransfers).toEqual([]);
    expect(loaded.installmentSchedules).toEqual([]);
    expect(loaded.transferClauses).toEqual([]);
    expect(loaded.transferHistory).toEqual([]);
    expect(loaded.shortlist).toEqual([]);
    expect(loaded.financeLedger).toEqual([]);

    // Loading a second time must not duplicate Free Agents or board expectations
    const loadedAgain = loadWorldSnapshot(tmpDir, saveId);
    expect(loadedAgain.players).toHaveLength(loaded.players.length);
    expect(loadedAgain.boardExpectations).toHaveLength(loaded.boardExpectations!.length);

    // Saving back to the migrated DB must succeed cleanly
    loadedAgain.currentDate = '2025-08-16';
    persistWorldChanges(tmpDir, saveId, loadedAgain);
    expect(loadWorldSnapshot(tmpDir, saveId).currentDate).toBe('2025-08-16');
  });
});
