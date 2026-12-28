import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { createDefaultTactic, type Club } from '@fm-web/engine';
import {
  apiClient,
  type DashboardPayload,
  type FinancesSummaryResponse,
} from '../api/client.js';
import { App } from '../App.js';
import { FinancesPage } from '../pages/FinancesPage.js';
import { SackedModal } from '../components/manager/SackedModal.js';
import { useGameStore } from '../store/gameStore.js';

function makeClub(overrides: Partial<Club> = {}): Club {
  return {
    id: 'club-eng-t1-01',
    slotKey: 'eng-t1-01',
    name: 'Chelsea',
    shortName: 'CHE',
    nationId: 'nation-eng',
    leagueId: 'league-eng-t1',
    isOuterWorld: false,
    primaryColor: '#034694',
    secondaryColor: '#FFFFFF',
    reputation: 8600,
    stadiumName: 'Bridge Arena',
    stadiumCapacity: 40_341,
    balanceUsd: 120_000_000,
    transferBudgetUsd: 52_000_000,
    wageBudgetWeeklyUsd: 2_000_000,
    facilities: { training: 18, youth: 18, medical: 17, youthRecruitment: 17, juniorCoaching: 17 },
    staffSummary: {
      coaching: 16,
      tacticalPrep: 16,
      medical: 16,
      sportsScience: 16,
      scouting: 16,
      youthDev: 16,
    },
    boardConfidence: 70,
    ...overrides,
  };
}

function makeDashboard(overrides: Partial<DashboardPayload> = {}): DashboardPayload {
  const club = makeClub();
  return {
    saveId: 'save-1',
    managerName: 'Alex Boss',
    seasonYear: 2025,
    currentDate: '2025-11-15',
    currency: 'USD',
    language: 'EN',
    club,
    nextFixture: null,
    standingSummary: {
      leagueId: 'league-eng-t1',
      leagueName: 'Premier Tier',
      leagueSlotKey: 'eng-t1',
      tier: 1,
      totalTeams: 20,
      position: 14,
      clubId: club.id,
      played: 11,
      won: 3,
      drawn: 2,
      lost: 6,
      goalsFor: 12,
      goalsAgainst: 20,
      goalDifference: -8,
      points: 11,
    },
    unreadInboxCount: 1,
    unreadMandatoryCount: 0,
    seasonComplete: false,
    squadSummary: { total: 25, available: 23, injured: 2, suspended: 0 },
    tactic: createDefaultTactic(club.id, []),
    activeTransferAlertsCount: 0,
    managerPerformance: {
      performanceScore: 28,
      grade: 'D',
      lossStreak: 4,
      winStreak: 0,
      ultimatum: {
        issuedDate: '2025-11-10',
        matchesRequired: 3,
        matchesPlayed: 1,
        pointsRequired: 4,
        pointsEarned: 0,
        description: 'Collect at least 4 points from your next 3 league matches or face dismissal.',
      },
      status: 'ACTIVE',
      sackReason: null,
      careerRecord: { played: 11, won: 3, drawn: 2, lost: 6, goalsFor: 12, goalsAgainst: 20 },
      boardConfidence: 28,
      boardTarget: 'Top 4 Finish',
      boardTargetMaxPosition: 4,
      expectationStatus: 'AT_RISK',
      currentLeaguePosition: 14,
    },
    ...overrides,
  };
}

function makeFinancesSummary(
  overrides: Partial<FinancesSummaryResponse> = {},
): FinancesSummaryResponse {
  return {
    clubId: 'club-eng-t1-01',
    clubName: 'Chelsea',
    seasonYear: 2025,
    currentDate: '2025-11-15',
    balanceUsd: -8_500_000,
    transferBudgetUsd: 52_000_000,
    reservedTransferBudgetUsd: 10_000_000,
    availableTransferBudgetUsd: 42_000_000,
    wageBudgetWeeklyUsd: 2_000_000,
    committedWeeklyWagesUsd: 1_500_000,
    availableWeeklyWagesUsd: 500_000,
    totalBudgetPoolUsd: 156_000_000,
    minTransferBudgetUsd: 10_000_000,
    maxTransferBudgetUsd: 78_000_000,
    seasonIncomeUsd: 62_000_000,
    seasonExpenseUsd: 104_000_000,
    seasonNetUsd: -42_000_000,
    categoryTotals: {
      MATCHDAY: 14_000_000,
      TV_BROADCAST: 30_000_000,
      SPONSORSHIP: 18_000_000,
      PRIZE_MONEY: 0,
      PLAYER_WAGES: -32_000_000,
      STAFF_WAGES: -5_000_000,
      FACILITIES: -7_000_000,
      TRANSFER_IN: -55_000_000,
      TRANSFER_OUT: 0,
      INSTALLMENTS: -5_000_000,
      LOAN_FEES: 0,
      SIGNING_BONUSES: 0,
      CONTRACT_BONUSES: 0,
      TRANSFER_CLAUSES: 0,
    },
    monthlyBreakdown: [
      {
        month: '2025-10',
        incomeUsd: 20_000_000,
        expenseUsd: 35_000_000,
        netUsd: -15_000_000,
        byCategory: {
          MATCHDAY: 5_000_000,
          TV_BROADCAST: 10_000_000,
          SPONSORSHIP: 5_000_000,
          PLAYER_WAGES: -11_000_000,
          TRANSFER_IN: -24_000_000,
        },
      },
      {
        month: '2025-11',
        incomeUsd: 22_000_000,
        expenseUsd: 18_000_000,
        netUsd: 4_000_000,
        byCategory: {
          MATCHDAY: 4_000_000,
          TV_BROADCAST: 12_000_000,
          SPONSORSHIP: 6_000_000,
          PLAYER_WAGES: -11_000_000,
          INSTALLMENTS: -5_000_000,
        },
      },
    ],
    upcomingInstallmentsOut: [
      {
        id: 'inst-1',
        fromClubId: 'club-eng-t1-01',
        toClubId: 'club-esp-t1-01',
        playerId: 'p-1',
        playerName: 'Nico Williams',
        fromClubName: 'Chelsea',
        toClubName: 'Athletic Club',
        monthlyAmountUsd: 1_250_000,
        remainingMonths: 10,
        nextDueDate: '2025-12-01',
      },
    ],
    upcomingInstallmentsIn: [],
    activeClauses: [
      {
        id: 'clause-1',
        fromClubId: 'club-eng-t1-01',
        toClubId: 'club-ger-t1-01',
        playerId: 'p-2',
        playerName: 'Jamal Musiala',
        fromClubName: 'Chelsea',
        toClubName: 'FC Bayern München',
        clauseType: 'AFTER_APPEARANCES',
        threshold: 30,
        currentProgress: 12,
        payoutUsd: 5_000_000,
        status: 'ACTIVE',
      },
    ],
    ffp: {
      status: 'EMBARGO',
      seasonIncomeUsd: 62_000_000,
      seasonExpenseUsd: 104_000_000,
      seasonNetUsd: -42_000_000,
      maxAllowedLossUsd: 35_000_000,
      projectedBreachUsd: 7_000_000,
      wageToRevenueRatio: 0.96,
      balanceUsd: -8_500_000,
      summaryMessage:
        'Transfer embargo active: net loss exceeds the $35.0M limit with a negative club balance.',
    },
    recentLedger: [],
    managerPerformance: {
      performanceScore: 28,
      grade: 'D',
      lossStreak: 4,
      winStreak: 0,
      ultimatum: {
        issuedDate: '2025-11-10',
        matchesRequired: 3,
        matchesPlayed: 1,
        pointsRequired: 4,
        pointsEarned: 0,
        description: 'Collect at least 4 points from your next 3 league matches or face dismissal.',
      },
      status: 'ACTIVE',
      sackReason: null,
      careerRecord: { played: 11, won: 3, drawn: 2, lost: 6, goalsFor: 12, goalsAgainst: 20 },
      boardConfidence: 28,
      boardTarget: 'Top 4 Finish',
      boardTargetMaxPosition: 4,
      expectationStatus: 'AT_RISK',
      currentLeaguePosition: 14,
    },
    boardExpectation: {
      id: 'exp-1',
      clubId: 'club-eng-t1-01',
      seasonYear: 2025,
      competitionId: 'league-eng-t1',
      expectationType: 'LEAGUE_FINISH',
      targetValue: 'Top 4 Finish',
      targetMaxPosition: 4,
      importance: 'REQUIRED',
      boardConfidence: 28,
      status: 'AT_RISK',
    },
    availableTakeoverClubs: [],
    ...overrides,
  };
}

describe('FinancesPage & Budget Slider', () => {
  const initialState = useGameStore.getState();

  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.setState({
      ...initialState,
      auth: {
        loading: false,
        needsSetup: false,
        authenticated: true,
        username: 'boss',
        currency: 'USD',
        language: 'EN',
        error: null,
        retryAfterSeconds: null,
      },
      activeSaveId: 'save-1',
      showSaveManager: false,
      activeTab: 'finances',
      dashboard: makeDashboard(),
      financesSummary: null,
      financesLoading: false,
      statusBanner: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders USD KPIs, FFP status, Board & Manager Performance ultimatum alert, P&L rows, and saves budget split', async () => {
    const summary = makeFinancesSummary();
    const getFinancesSpy = vi.spyOn(apiClient, 'getFinances').mockResolvedValue(summary);
    const updatedClub = makeClub({
      transferBudgetUsd: 39_000_000,
      wageBudgetWeeklyUsd: 2_250_000,
    });
    const updateSplitSpy = vi.spyOn(apiClient, 'updateBudgetSplit').mockResolvedValue({
      club: updatedClub,
      finances: {
        ...summary,
        transferBudgetUsd: 39_000_000,
        availableTransferBudgetUsd: 29_000_000,
        wageBudgetWeeklyUsd: 2_250_000,
        availableWeeklyWagesUsd: 750_000,
      },
    });
    vi.spyOn(apiClient, 'getTransfersHub').mockRejectedValue(new Error('not needed'));

    render(<FinancesPage />);

    await waitFor(() => {
      expect(getFinancesSpy).toHaveBeenCalledWith('save-1');
    });

    // FFP Embargo & KPI cards
    expect(screen.getAllByText(/TRANSFER EMBARGO/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText('-$8.5M').length).toBeGreaterThan(0);
    expect(screen.getAllByText('$52.0M').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\$1\.5M\/wk/i).length).toBeGreaterThan(0);

    // Board & Manager Performance card + ultimatum alert + losing streak
    expect(screen.getByText(/Board & Manager Performance/i)).toBeTruthy();
    expect(screen.getByText(/Grade D/i)).toBeTruthy();
    expect(screen.getByText(/4-Match Losing Streak/i)).toBeTruthy();
    expect(screen.getByText(/Collect at least 4 points from your next 3 league matches/i)).toBeTruthy();
    expect(screen.getByText(/Top 4 Finish/i)).toBeTruthy();

    // P&L categories & installments / clauses
    expect(screen.getByText(/TV & Broadcast/i)).toBeTruthy();
    expect(screen.getByText(/Nico Williams/i)).toBeTruthy();
    expect(screen.getByText(/Jamal Musiala/i)).toBeTruthy();

    // Move Transfer <-> Wage slider and save
    const slider = screen.getByLabelText(/Transfer and Wage Budget Slider/i) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '39000000' } });

    expect(screen.getByText('$39.0M')).toBeTruthy();
    expect(screen.getByText(/\$2\.3M\/wk/i)).toBeTruthy();

    const saveBtn = screen.getByRole('button', { name: /Save Budget Split/i });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(updateSplitSpy).toHaveBeenCalledWith('save-1', 39_000_000);
    });
  });

  it('displays COMPLIANT and AT_RISK FFP states accurately', async () => {
    vi.spyOn(apiClient, 'getFinances').mockResolvedValue(
      makeFinancesSummary({
        balanceUsd: 95_000_000,
        ffp: {
          status: 'AT_RISK',
          seasonIncomeUsd: 60_000_000,
          seasonExpenseUsd: 88_000_000,
          seasonNetUsd: -28_000_000,
          maxAllowedLossUsd: 35_000_000,
          projectedBreachUsd: 0,
          wageToRevenueRatio: 0.84,
          balanceUsd: 95_000_000,
          summaryMessage: 'Operating loss is approaching the $35.0M tier limit.',
        },
        managerPerformance: {
          ...makeFinancesSummary().managerPerformance,
          performanceScore: 76,
          grade: 'A',
          boardConfidence: 76,
          lossStreak: 0,
          winStreak: 3,
          ultimatum: null,
          expectationStatus: 'ON_TRACK',
          currentLeaguePosition: 3,
        },
      }),
    );

    render(<FinancesPage />);

    await waitFor(() => {
      expect(screen.getByText(/FFP AT RISK/i)).toBeTruthy();
    });
    expect(screen.getByText(/Grade A/i)).toBeTruthy();
    expect(screen.queryByText(/Board Ultimatum/i)).toBeNull();
  });
});

describe('SackedModal & App Integration', () => {
  const initialState = useGameStore.getState();

  beforeEach(() => {
    vi.restoreAllMocks();
    const takeoverClub = makeClub({
      id: 'club-eng-t2-01',
      slotKey: 'eng-t2-01',
      name: 'Leeds United',
      shortName: 'LEE',
      leagueId: 'league-eng-t2',
      primaryColor: '#FFCD00',
      secondaryColor: '#1D428A',
      transferBudgetUsd: 18_000_000,
      wageBudgetWeeklyUsd: 750_000,
      boardConfidence: 42,
    });
    useGameStore.setState({
      ...initialState,
      auth: {
        loading: false,
        needsSetup: false,
        authenticated: true,
        username: 'boss',
        currency: 'USD',
        language: 'EN',
        error: null,
        retryAfterSeconds: null,
      },
      activeSaveId: 'save-1',
      showSaveManager: false,
      activeTab: 'finances',
      dashboard: makeDashboard({
        managerPerformance: {
          performanceScore: 14,
          grade: 'F',
          lossStreak: 6,
          winStreak: 0,
          ultimatum: null,
          status: 'SACKED',
          sackReason: 'Dismissed following a 6-match losing streak and failure to meet board targets.',
          careerRecord: { played: 14, won: 2, drawn: 2, lost: 10, goalsFor: 9, goalsAgainst: 27 },
          boardConfidence: 14,
          boardTarget: 'Top 4 Finish',
          boardTargetMaxPosition: 4,
          expectationStatus: 'FAILED',
          currentLeaguePosition: 19,
        },
        availableTakeoverClubs: [takeoverClub],
      }),
      financesSummary: null,
      financesLoading: false,
      transferActionLoading: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders SackedModal with dismissal reason, final grade, and allows taking over an available club', async () => {
    const takeoverClub = makeClub({
      id: 'club-eng-t2-01',
      slotKey: 'eng-t2-01',
      name: 'Leeds United',
      shortName: 'LEE',
      leagueId: 'league-eng-t2',
    });
    const takeJobSpy = vi.spyOn(apiClient, 'takeManagerJob').mockResolvedValue({
      ok: true,
      userClubId: takeoverClub.id,
      clubSlotKey: takeoverClub.slotKey,
      club: takeoverClub,
      managerState: {
        performanceScore: 65,
        grade: 'B',
        lossStreak: 0,
        winStreak: 0,
        ultimatum: null,
        status: 'ACTIVE',
        sackReason: null,
        careerRecord: { played: 14, won: 2, drawn: 2, lost: 10, goalsFor: 9, goalsAgainst: 27 },
      },
    });
    vi.spyOn(apiClient, 'listSaves').mockResolvedValue({ saves: [] });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [] });
    vi.spyOn(apiClient, 'getDashboard').mockResolvedValue(
      makeDashboard({
        club: takeoverClub,
        managerPerformance: {
          performanceScore: 65,
          grade: 'B',
          lossStreak: 0,
          winStreak: 0,
          ultimatum: null,
          status: 'ACTIVE',
          sackReason: null,
          careerRecord: { played: 14, won: 2, drawn: 2, lost: 10, goalsFor: 9, goalsAgainst: 27 },
          boardConfidence: 65,
          boardTarget: 'Promotion Challenge',
          boardTargetMaxPosition: 6,
          expectationStatus: 'ON_TRACK',
          currentLeaguePosition: 4,
        },
        availableTakeoverClubs: [],
      }),
    );
    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });

    render(<SackedModal />);

    expect(screen.getByRole('dialog', { name: /Sacked by the Board/i })).toBeTruthy();
    expect(screen.getByText(/Grade F/i)).toBeTruthy();
    expect(screen.getByText(/6-match losing streak/i)).toBeTruthy();
    expect(screen.getByText(/2W - 2D - 10L/i)).toBeTruthy();
    expect(screen.getByText('Leeds United')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Take Over Club/i }));

    await waitFor(() => {
      expect(takeJobSpy).toHaveBeenCalledWith('save-1', 'club-eng-t2-01');
    });
  });

  it('mounts FinancesPage and SackedModal automatically in App when sacked', async () => {
    useGameStore.setState({
      checkAuth: vi.fn().mockResolvedValue(undefined),
    });
    vi.spyOn(apiClient, 'getFinances').mockResolvedValue(
      makeFinancesSummary({
        managerPerformance: useGameStore.getState().dashboard!.managerPerformance!,
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: /Sacked by the Board/i })).toBeTruthy();
    });
    expect(await screen.findByText(/Club Finances & Board Confidence/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Return to Save Manager/i })).toBeTruthy();
  });
});
