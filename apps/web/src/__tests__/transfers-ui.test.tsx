import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  FREE_AGENT_CLUB_ID,
  generateStarterWorld,
  type Club,
  type ContractNegotiation,
  type Player,
  type TransferOffer,
} from '@fm-web/engine';
import {
  apiClient,
  type DashboardPayload,
  type EnrichedActiveLoan,
  type EnrichedContractNegotiation,
  type EnrichedPendingTransfer,
  type EnrichedTransferOffer,
  type TransfersHubResponse,
  type TransferSearchPlayer,
  type TransferSearchResponse,
} from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';
import { TransfersPage } from '../pages/TransfersPage.js';
import { TransferNegotiationModal } from '../components/transfers/TransferNegotiationModal.js';
import { ContractNegotiationModal } from '../components/transfers/ContractNegotiationModal.js';
import { App } from '../App.js';

function buildDashboard(club: Club, overrides: Partial<DashboardPayload> = {}): DashboardPayload {
  return {
    saveId: 'save-1',
    managerName: 'Enzo Maresca',
    seasonYear: 2025,
    currentDate: '2026-01-31',
    currency: 'USD',
    language: 'EN',
    club: {
      ...club,
      balanceUsd: 185_000_000,
      transferBudgetUsd: 80_000_000,
      wageBudgetWeeklyUsd: 2_500_000,
    },
    nextFixture: null,
    standingSummary: null,
    unreadInboxCount: 0,
    unreadMandatoryCount: 0,
    seasonComplete: false,
    squadSummary: { total: 24, available: 24, injured: 0, suspended: 0 },
    tactic: {} as never,
    transferWindow: {
      nationCode: 'ENG',
      isOpen: true,
      windowName: 'WINTER',
      openDate: '2026-01-01',
      closeDate: '2026-01-31',
      nextOpenDate: '2026-07-01',
      daysRemaining: 0,
      isDeadlineDay: true,
    },
    activeTransferAlertsCount: 2,
    ffpStatus: {
      status: 'COMPLIANT',
      seasonIncomeUsd: 150_000_000,
      seasonExpenseUsd: 110_000_000,
      seasonNetUsd: 40_000_000,
      maxAllowedLossUsd: 35_000_000,
      projectedBreachUsd: 0,
      wageToRevenueRatio: 0.52,
      balanceUsd: 185_000_000,
      summaryMessage: 'FFP Compliant',
    },
    ...overrides,
  };
}

function buildHub(
  userClub: Club,
  rivalClub: Club,
  targetPlayer: Player,
  loanInPlayer: Player,
  loanOutPlayer: Player,
  overrides: Partial<TransfersHubResponse> = {},
): TransfersHubResponse {
  const incomingOffer: EnrichedTransferOffer = {
    id: 'offer-in-1',
    fromClubId: rivalClub.id,
    toClubId: userClub.id,
    playerId: loanOutPlayer.id,
    playerName: loanOutPlayer.name,
    playerShortName: loanOutPlayer.shortName,
    playerPosition: loanOutPlayer.primaryPosition,
    playerAge: loanOutPlayer.age,
    playerCa: loanOutPlayer.hidden.ca,
    fromClubName: rivalClub.name,
    toClubName: userClub.name,
    offerType: 'PERMANENT',
    upfrontFeeUsd: 22_000_000,
    installments: null,
    bonuses: {},
    sellOnPct: 10,
    loanWageSplitPct: null,
    monthlyLoanFeeUsd: null,
    optionalBuyFeeUsd: null,
    mandatoryBuyFeeUsd: null,
    loanEndDate: null,
    status: 'NEGOTIATING',
    round: 1,
    patience: 85,
    lastActor: 'AI',
    negotiationLog: [
      {
        round: 1,
        actor: 'AI',
        action: 'OPEN',
        summary: `${rivalClub.name} bid $22.0M upfront.`,
      },
    ],
    expiresDate: '2026-02-07',
    createdDate: '2026-01-31',
  };

  const outgoingOffer: EnrichedTransferOffer = {
    id: 'offer-out-1',
    fromClubId: userClub.id,
    toClubId: rivalClub.id,
    playerId: targetPlayer.id,
    playerName: targetPlayer.name,
    playerShortName: targetPlayer.shortName,
    playerPosition: targetPlayer.primaryPosition,
    playerAge: targetPlayer.age,
    playerCa: targetPlayer.hidden.ca,
    fromClubName: userClub.name,
    toClubName: rivalClub.name,
    offerType: 'PERMANENT',
    upfrontFeeUsd: 35_000_000,
    installments: null,
    bonuses: {},
    sellOnPct: 0,
    loanWageSplitPct: null,
    monthlyLoanFeeUsd: null,
    optionalBuyFeeUsd: null,
    mandatoryBuyFeeUsd: null,
    loanEndDate: null,
    status: 'CONTRACT_STAGE',
    round: 2,
    patience: 75,
    lastActor: 'AI',
    negotiationLog: [
      {
        round: 2,
        actor: 'AI',
        action: 'ACCEPT',
        summary: `${rivalClub.name} accepted $35.0M upfront.`,
      },
    ],
    expiresDate: '2026-02-07',
    createdDate: '2026-01-30',
  };

  const activeNeg: EnrichedContractNegotiation = {
    id: 'neg-1',
    playerId: targetPlayer.id,
    clubId: userClub.id,
    linkedOfferId: 'offer-out-1',
    negotiationType: 'TRANSFER',
    status: 'OPEN',
    round: 1,
    patience: 90,
    currentDemand: {
      wageWeeklyUsd: 185_000,
      contractYears: 4,
      agreedPlayingTime: 'REGULAR_STARTER',
      appearanceBonusUsd: 5_000,
      goalBonusUsd: 10_000,
      cleanSheetBonusUsd: 0,
      releaseClauseUsd: 90_000_000,
      signingBonusUsd: 2_000_000,
    },
    lastOffer: null,
    negotiationLog: [
      {
        round: 1,
        actor: 'AI',
        action: 'OPEN',
        summary: 'Agent opened demands at $185K/wk for 4 years.',
      },
    ],
    createdDate: '2026-01-31',
    playerName: targetPlayer.name,
    playerShortName: targetPlayer.shortName,
    playerPosition: targetPlayer.primaryPosition,
    playerClubName: rivalClub.name,
  };

  const loanIn: EnrichedActiveLoan = {
    id: 'loan-in-1',
    direction: 'IN',
    playerId: loanInPlayer.id,
    parentClubId: rivalClub.id,
    borrowingClubId: userClub.id,
    startDate: '2025-07-01',
    endDate: '2026-06-30',
    wageSplitPct: 100,
    monthlyFeeUsd: 150_000,
    optionalBuyFeeUsd: 24_000_000,
    mandatoryBuyFeeUsd: null,
    recallable: false,
    preAgreedContract: null,
    status: 'ACTIVE',
    playerName: loanInPlayer.name,
    playerShortName: loanInPlayer.shortName,
    playerPosition: loanInPlayer.primaryPosition,
    playerAge: loanInPlayer.age,
    playerCa: loanInPlayer.hidden.ca,
    parentClubName: rivalClub.name,
    borrowingClubName: userClub.name,
  };

  const loanOut: EnrichedActiveLoan = {
    id: 'loan-out-1',
    direction: 'OUT',
    playerId: loanOutPlayer.id,
    parentClubId: userClub.id,
    borrowingClubId: rivalClub.id,
    startDate: '2025-07-01',
    endDate: '2026-06-30',
    wageSplitPct: 80,
    monthlyFeeUsd: 50_000,
    optionalBuyFeeUsd: null,
    mandatoryBuyFeeUsd: null,
    recallable: true,
    preAgreedContract: null,
    status: 'ACTIVE',
    playerName: loanOutPlayer.name,
    playerShortName: loanOutPlayer.shortName,
    playerPosition: loanOutPlayer.primaryPosition,
    playerAge: loanOutPlayer.age,
    playerCa: loanOutPlayer.hidden.ca,
    parentClubName: userClub.name,
    borrowingClubName: rivalClub.name,
  };

  const pendingTransfer: EnrichedPendingTransfer = {
    id: 'pending-1',
    direction: 'IN',
    playerId: targetPlayer.id,
    fromClubId: rivalClub.id,
    toClubId: userClub.id,
    transferType: 'BOSMAN',
    effectiveDate: '2026-07-01',
    feeUsd: 0,
    installmentAmountUsd: 0,
    installmentMonths: 0,
    bonuses: {},
    sellOnPct: 0,
    contractTerms: null,
    loanTerms: null,
    status: 'PENDING',
    playerName: 'Lucas Bosman',
    playerShortName: 'L. Bosman',
    playerPosition: 'MC',
    fromClubName: rivalClub.name,
    toClubName: userClub.name,
  };

  return {
    userClubId: userClub.id,
    seasonYear: 2025,
    currentDate: '2026-01-31',
    transferWindow: {
      nationCode: 'ENG',
      isOpen: true,
      windowName: 'WINTER',
      openDate: '2026-01-01',
      closeDate: '2026-01-31',
      nextOpenDate: '2026-07-01',
      daysRemaining: 0,
      isDeadlineDay: true,
    },
    ffp: {
      status: 'COMPLIANT',
      seasonIncomeUsd: 150_000_000,
      seasonExpenseUsd: 110_000_000,
      seasonNetUsd: 40_000_000,
      maxAllowedLossUsd: 35_000_000,
      projectedBreachUsd: 0,
      wageToRevenueRatio: 0.52,
      balanceUsd: 185_000_000,
      summaryMessage: 'FFP Compliant',
    },
    finances: {
      balanceUsd: 185_000_000,
      transferBudgetUsd: 80_000_000,
      reservedTransferBudgetUsd: 15_000_000,
      availableTransferBudgetUsd: 65_000_000,
      wageBudgetWeeklyUsd: 2_500_000,
      committedWeeklyWagesUsd: 2_000_000,
      availableWeeklyWagesUsd: 500_000,
    },
    outgoingOffers: [outgoingOffer],
    incomingOffers: [incomingOffer],
    contractNegotiations: [activeNeg],
    activeLoans: [loanIn, loanOut],
    pendingTransfers: [pendingTransfer],
    shortlist: [
      {
        clubId: userClub.id,
        playerId: targetPlayer.id,
        addedDate: '2026-01-20',
        player: targetPlayer,
        clubName: rivalClub.name,
        isFreeAgent: false,
        isBosmanEligible: false,
        valuation: {
          marketValueUsd: targetPlayer.marketValueUsd,
          askingPriceUsd: targetPlayer.marketValueUsd * 1.15,
          minAcceptableUsd: targetPlayer.marketValueUsd * 0.9,
        },
      },
    ],
    transferHistory: [
      {
        id: 'hist-1',
        seasonYear: 2025,
        date: '2026-01-12',
        playerId: 'hist-player-1',
        playerName: 'Marco Verratti',
        fromClubId: rivalClub.id,
        fromClubName: rivalClub.name,
        toClubId: userClub.id,
        toClubName: userClub.name,
        transferType: 'PERMANENT',
        feeUsd: 45_000_000,
      },
    ],
    expiringSquadPlayers: [],
    activeTransferAlertsCount: 2,
    ...overrides,
  };
}

function makeSearchPlayer(
  base: Player,
  overrides: Partial<TransferSearchPlayer> = {},
): TransferSearchPlayer {
  return {
    ...base,
    clubName: 'Rival FC',
    clubShortName: 'RIV',
    leagueId: 'league-eng-t1',
    leagueName: 'English Premier Division',
    nationCode: 'ENG',
    valuation: {
      marketValueUsd: base.marketValueUsd,
      askingPriceUsd: Math.round(base.marketValueUsd * 1.15),
      minAcceptableUsd: Math.round(base.marketValueUsd * 0.9),
    },
    isFreeAgent: base.clubId === FREE_AGENT_CLUB_ID,
    isBosmanEligible: false,
    isShortlisted: false,
    hasPendingTransfer: false,
    ...overrides,
  };
}

describe('TransfersPage Hub', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
  });

  it('searches players, toggles shortlist star, filters Free Agents & Bosman players, and shows active loans with Recall and Exercise Buy Option', async () => {
    const world = generateStarterWorld(21, 2025);
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const ownSquad = world.players.filter((p) => p.clubId === userClub.id).slice(0, 3);
    const rivalPlayers = world.players.filter((p) => p.clubId === rivalClub.id).slice(0, 4);

    const targetPlayer: Player = {
      ...rivalPlayers[0],
      name: 'Julian Alvarez',
      shortName: 'J. Alvarez',
      marketValueUsd: 45_000_000,
      wageWeeklyUsd: 165_000,
      contractExpiry: '2029-06-30',
      releaseClauseUsd: 65_000_000,
    };
    const freeAgentPlayer: Player = {
      ...rivalPlayers[1],
      id: 'fa-1',
      name: 'Adrien Rabiot',
      shortName: 'A. Rabiot',
      clubId: FREE_AGENT_CLUB_ID,
      marketValueUsd: 18_000_000,
      wageWeeklyUsd: 0,
      contractExpiry: '',
    };
    const bosmanPlayer: Player = {
      ...rivalPlayers[2],
      id: 'bosman-1',
      name: 'Trent Alexander',
      shortName: 'T. Alexander',
      marketValueUsd: 52_000_000,
      wageWeeklyUsd: 210_000,
      contractExpiry: '2026-06-30',
    };
    const loanInPlayer: Player = {
      ...rivalPlayers[3],
      name: 'Joao Felix',
      shortName: 'J. Felix',
    };
    const loanOutPlayer: Player = {
      ...ownSquad[1],
      name: 'Andrey Santos',
      shortName: 'A. Santos',
    };
    const expiringOwnPlayer: Player = {
      ...ownSquad[0],
      name: 'Ben Chilwell',
      shortName: 'B. Chilwell',
      contractExpiry: '2026-06-30',
      transferStatus: 'NONE',
    };

    const hub = buildHub(userClub, rivalClub, targetPlayer, loanInPlayer, loanOutPlayer, {
      shortlist: [],
      ffp: {
        status: 'EMBARGO',
        seasonIncomeUsd: 80_000_000,
        seasonExpenseUsd: 155_000_000,
        seasonNetUsd: -75_000_000,
        maxAllowedLossUsd: 35_000_000,
        projectedBreachUsd: 40_000_000,
        wageToRevenueRatio: 0.92,
        balanceUsd: 185_000_000,
        summaryMessage: 'FFP Transfer Embargo active — permanent cash signings blocked.',
      },
    });
    const dashboard = buildDashboard(userClub, { ffpStatus: hub.ffp });

    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard,
      shortlistIds: [],
    });

    vi.spyOn(apiClient, 'getTransfersHub').mockResolvedValue(hub);
    vi.spyOn(apiClient, 'getDashboard').mockResolvedValue(dashboard);
    vi.spyOn(apiClient, 'getSquad').mockResolvedValue({
      clubId: userClub.id,
      club: userClub,
      players: [expiringOwnPlayer],
      tactic: {} as never,
    });

    const allSearchResp: TransferSearchResponse = {
      players: [makeSearchPlayer(targetPlayer, { clubName: rivalClub.name })],
      total: 1,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      currentDate: '2026-01-31',
    };
    const freeAgentSearchResp: TransferSearchResponse = {
      players: [
        makeSearchPlayer(freeAgentPlayer, {
          clubName: 'Free Agent',
          clubShortName: 'FA',
          isFreeAgent: true,
        }),
      ],
      total: 1,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      currentDate: '2026-01-31',
    };
    const bosmanSearchResp: TransferSearchResponse = {
      players: [
        makeSearchPlayer(bosmanPlayer, {
          clubName: rivalClub.name,
          isBosmanEligible: true,
        }),
      ],
      total: 1,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      currentDate: '2026-01-31',
    };

    const searchSpy = vi
      .spyOn(apiClient, 'searchTransferPlayers')
      .mockImplementation(async (_saveId, params) => {
        if (params?.filter === 'FREE_AGENTS') return freeAgentSearchResp;
        if (params?.filter === 'BOSMAN') return bosmanSearchResp;
        return allSearchResp;
      });

    const addShortlistSpy = vi.spyOn(apiClient, 'addShortlist').mockResolvedValue({
      ok: true,
      entry: { clubId: userClub.id, playerId: targetPlayer.id, addedDate: '2026-01-31' },
      shortlistCount: 1,
    });
    const recallSpy = vi.spyOn(apiClient, 'recallLoan').mockResolvedValue({
      ok: true,
      loan: { ...hub.activeLoans[1], status: 'COMPLETED' },
    });
    const exerciseBuySpy = vi.spyOn(apiClient, 'exerciseLoanBuyOption').mockResolvedValue({
      loan: hub.activeLoans[0],
      negotiation: {
        id: 'neg-loan-buy',
        playerId: loanInPlayer.id,
        clubId: userClub.id,
        linkedOfferId: null,
        negotiationType: 'TRANSFER',
        status: 'OPEN',
        round: 1,
        patience: 85,
        currentDemand: {
          wageWeeklyUsd: 160_000,
          contractYears: 4,
          agreedPlayingTime: 'REGULAR_STARTER',
          appearanceBonusUsd: 0,
          goalBonusUsd: 0,
          cleanSheetBonusUsd: 0,
          releaseClauseUsd: null,
          signingBonusUsd: 1_000_000,
        },
        lastOffer: null,
        negotiationLog: [],
        createdDate: '2026-01-31',
      },
    });
    const updateStatusSpy = vi.spyOn(apiClient, 'updatePlayerTransferStatus').mockResolvedValue({
      player: { ...expiringOwnPlayer, transferStatus: 'TRANSFER_LISTED' },
      generatedOffers: [],
      inboxItems: [],
    });

    render(<TransfersPage />);

    // Top status bar: Deadline Day alert, FFP Embargo banner, USD budgets
    await waitFor(() => {
      expect(screen.getByText(/transfer deadline day/i)).toBeTruthy();
      expect(screen.getByText(/ffp transfer embargo/i)).toBeTruthy();
      expect(screen.getByText('$65.0M')).toBeTruthy();
      expect(screen.getByText('Julian Alvarez')).toBeTruthy();
    });

    // Toggle shortlist star
    const starBtn = screen.getByRole('button', { name: /shortlist julian alvarez/i });
    fireEvent.click(starBtn);
    await waitFor(() => {
      expect(addShortlistSpy).toHaveBeenCalledWith('save-1', targetPlayer.id);
    });

    // Filter Free Agents
    fireEvent.click(screen.getByRole('button', { name: /^free agents$/i }));
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        'save-1',
        expect.objectContaining({ filter: 'FREE_AGENTS' }),
      );
      expect(screen.getByText('Adrien Rabiot')).toBeTruthy();
      expect(screen.getByRole('button', { name: /approach to sign/i })).toBeTruthy();
    });

    // Filter Bosman-eligible (Expiring <= 6m)
    fireEvent.click(screen.getByRole('button', { name: /expiring ≤ 6m/i }));
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        'save-1',
        expect.objectContaining({ filter: 'BOSMAN' }),
      );
      expect(screen.getByText('Trent Alexander')).toBeTruthy();
    });

    // Switch to Active Deals & Loans tab
    fireEvent.click(screen.getByRole('tab', { name: /active deals & loans/i }));
    await waitFor(() => {
      expect(screen.getByText('Joao Felix')).toBeTruthy();
      expect(screen.getAllByText('Andrey Santos').length).toBeGreaterThan(0);
      expect(screen.getByText('LOAN IN')).toBeTruthy();
      expect(screen.getByText('LOAN OUT')).toBeTruthy();
      expect(screen.getByText('Lucas Bosman')).toBeTruthy();
    });

    // Trigger Recall on LOAN OUT
    fireEvent.click(screen.getByRole('button', { name: /^recall$/i }));
    await waitFor(() => {
      expect(recallSpy).toHaveBeenCalledWith('save-1', 'loan-out-1');
    });

    // Trigger Exercise Buy Option on LOAN IN
    fireEvent.click(screen.getByRole('button', { name: /exercise buy option/i }));
    await waitFor(() => {
      expect(exerciseBuySpy).toHaveBeenCalledWith('save-1', 'loan-in-1', undefined);
      expect(useGameStore.getState().contractModalTarget?.linkedLoanId).toBe('loan-in-1');
    });

    // Switch to Squad Status tab & verify Expiring <= 6m + Offer to Clubs
    fireEvent.click(screen.getByRole('tab', { name: /squad status/i }));
    await waitFor(() => {
      expect(screen.getByText('Ben Chilwell')).toBeTruthy();
      expect(screen.getByText('Expiring ≤ 6m')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /offer to clubs/i }));
    await waitFor(() => {
      expect(updateStatusSpy).toHaveBeenCalledWith(
        'save-1',
        expiringOwnPlayer.id,
        expect.objectContaining({ transferStatus: 'TRANSFER_LISTED', offerToClubs: true }),
      );
    });

    // Switch to Transfer History tab
    fireEvent.click(screen.getByRole('tab', { name: /transfer history/i }));
    await waitFor(() => {
      expect(screen.getByText('Marco Verratti')).toBeTruthy();
      expect(screen.getByText('$45.0M')).toBeTruthy();
    });
  });

  it('renders Shortlist tab entries with Make Offer and remove star action', async () => {
    const world = generateStarterWorld(25, 2025);
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const targetPlayer: Player = {
      ...world.players.find((p) => p.clubId === rivalClub.id)!,
      name: 'Florian Wirtz',
      shortName: 'F. Wirtz',
      marketValueUsd: 95_000_000,
    };
    const dashboard = buildDashboard(userClub);
    const hub = buildHub(userClub, rivalClub, targetPlayer, targetPlayer, targetPlayer);

    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard,
      shortlistIds: [targetPlayer.id],
    });

    vi.spyOn(apiClient, 'getTransfersHub').mockResolvedValue(hub);
    vi.spyOn(apiClient, 'searchTransferPlayers').mockResolvedValue({
      players: [],
      total: 0,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      currentDate: '2026-01-31',
    });
    const removeSpy = vi.spyOn(apiClient, 'removeShortlist').mockResolvedValue({
      ok: true,
      removed: true,
      shortlistCount: 0,
    });

    render(<TransfersPage />);
    fireEvent.click(screen.getByRole('tab', { name: /shortlist/i }));

    await waitFor(() => {
      expect(screen.getByText('Florian Wirtz')).toBeTruthy();
      expect(screen.getByText('$95.0M')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /make offer/i }));
    expect(useGameStore.getState().transferModalTarget?.player?.id).toBe(targetPlayer.id);

    fireEvent.click(screen.getByRole('button', { name: /remove florian wirtz from shortlist/i }));
    await waitFor(() => {
      expect(removeSpy).toHaveBeenCalledWith('save-1', targetPlayer.id);
    });
  });
});

describe('TransferNegotiationModal live club room', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
  });

  it('submits initial bid, shows AI counter-offer & patience bar, accepts to CONTRACT_STAGE, and transitions to ContractNegotiationModal', async () => {
    const world = generateStarterWorld(22, 2025);
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const targetPlayer: Player = {
      ...world.players.find((p) => p.clubId === rivalClub.id)!,
      name: 'Victor Osimhen',
      shortName: 'V. Osimhen',
      marketValueUsd: 55_000_000,
      wageWeeklyUsd: 210_000,
      releaseClauseUsd: 75_000_000,
    };

    const dashboard = buildDashboard(userClub);
    const hub = buildHub(userClub, rivalClub, targetPlayer, targetPlayer, targetPlayer, {
      outgoingOffers: [],
      incomingOffers: [],
      contractNegotiations: [],
      activeLoans: [],
      pendingTransfers: [],
      finances: {
        balanceUsd: 185_000_000,
        transferBudgetUsd: 80_000_000,
        reservedTransferBudgetUsd: 0,
        availableTransferBudgetUsd: 80_000_000,
        wageBudgetWeeklyUsd: 2_500_000,
        committedWeeklyWagesUsd: 2_000_000,
        availableWeeklyWagesUsd: 500_000,
      },
    });

    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard,
      transfersHub: hub,
      transferModalTarget: { player: targetPlayer, playerId: targetPlayer.id },
    });

    const counteredOffer: TransferOffer = {
      id: 'offer-live-1',
      fromClubId: userClub.id,
      toClubId: rivalClub.id,
      playerId: targetPlayer.id,
      offerType: 'PERMANENT',
      upfrontFeeUsd: 62_000_000,
      installments: { amountUsd: 8_000_000, months: 24 },
      bonuses: {},
      sellOnPct: 10,
      loanWageSplitPct: null,
      monthlyLoanFeeUsd: null,
      optionalBuyFeeUsd: null,
      mandatoryBuyFeeUsd: null,
      loanEndDate: null,
      status: 'COUNTERED',
      round: 1,
      patience: 72,
      lastActor: 'AI',
      negotiationLog: [
        {
          round: 1,
          actor: 'USER',
          action: 'OPEN',
          summary: 'Submitted opening offer of $50.0M upfront.',
        },
        {
          round: 1,
          actor: 'AI',
          action: 'COUNTER',
          summary: `${rivalClub.name} countered at $62.0M upfront + $8.0M over 24m (patience 72%).`,
        },
      ],
      expiresDate: '2026-02-07',
      createdDate: '2026-01-31',
    };

    const acceptedOffer: TransferOffer = {
      ...counteredOffer,
      status: 'CONTRACT_STAGE',
      round: 2,
      patience: 72,
      lastActor: 'USER',
      negotiationLog: [
        ...counteredOffer.negotiationLog,
        {
          round: 2,
          actor: 'USER',
          action: 'ACCEPT',
          summary: 'Accepted selling club counter-offer. Proceeding to personal terms.',
        },
      ],
    };

    const createOfferSpy = vi.spyOn(apiClient, 'createTransferOffer').mockResolvedValue({
      offer: counteredOffer,
      immediateLoanAccepted: false,
      completedLoan: null,
      pendingTransfer: null,
    });
    const respondOfferSpy = vi.spyOn(apiClient, 'respondTransferOffer').mockResolvedValue({
      offer: acceptedOffer,
      immediateLoanAccepted: false,
      completedTransfer: null,
      completedLoan: null,
      pendingTransfer: null,
      ffp: hub.ffp,
    });
    vi.spyOn(apiClient, 'getDashboard').mockResolvedValue(dashboard);
    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });
    vi.spyOn(apiClient, 'getTransfersHub').mockResolvedValue(hub);

    render(<TransferNegotiationModal />);

    expect(screen.getByText('Victor Osimhen')).toBeTruthy();
    // Release clause quick-fill button should be visible
    expect(screen.getByRole('button', { name: /meet release clause/i })).toBeTruthy();

    // Update upfront fee and submit opening bid
    const upfrontInput = screen.getByLabelText(/upfront fee/i);
    fireEvent.change(upfrontInput, { target: { value: '50000000' } });
    fireEvent.click(screen.getByRole('button', { name: /submit offer/i }));

    await waitFor(() => {
      expect(createOfferSpy).toHaveBeenCalledWith(
        'save-1',
        expect.objectContaining({
          playerId: targetPlayer.id,
          offerType: 'PERMANENT',
          upfrontFeeUsd: 50_000_000,
        }),
      );
      expect(screen.getByText(/countered at \$62\.0M upfront/i)).toBeTruthy();
      expect(screen.getByText('72%')).toBeTruthy();
      expect(screen.getByText(/round 1 \/ 5/i)).toBeTruthy();
    });

    // Accept counter-offer to reach CONTRACT_STAGE
    fireEvent.click(screen.getByRole('button', { name: /accept counter-offer/i }));
    await waitFor(() => {
      expect(respondOfferSpy).toHaveBeenCalledWith('save-1', 'offer-live-1', {
        action: 'ACCEPT',
      });
      expect(screen.getByRole('button', { name: /proceed to contract talks/i })).toBeTruthy();
    });

    // Transition seamlessly to ContractNegotiationModal
    fireEvent.click(screen.getByRole('button', { name: /proceed to contract talks/i }));
    expect(useGameStore.getState().transferModalTarget).toBeNull();
    expect(useGameStore.getState().contractModalTarget).toEqual(
      expect.objectContaining({
        playerId: targetPlayer.id,
        negotiationType: 'TRANSFER',
        linkedOfferId: 'offer-live-1',
      }),
    );
  });
});

describe('ContractNegotiationModal live agent room', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
  });

  it('displays agent opening demands, submits offer, shows completion banner on signature, and refreshes squad/budgets', async () => {
    const world = generateStarterWorld(23, 2025);
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const targetPlayer: Player = {
      ...world.players.find((p) => p.clubId === rivalClub.id)!,
      name: 'Bruno Guimaraes',
      shortName: 'B. Guimaraes',
      marketValueUsd: 60_000_000,
      wageWeeklyUsd: 160_000,
    };

    const dashboard = buildDashboard(userClub);
    const hub = buildHub(userClub, rivalClub, targetPlayer, targetPlayer, targetPlayer, {
      finances: {
        balanceUsd: 185_000_000,
        transferBudgetUsd: 80_000_000,
        reservedTransferBudgetUsd: 0,
        availableTransferBudgetUsd: 80_000_000,
        wageBudgetWeeklyUsd: 2_500_000,
        committedWeeklyWagesUsd: 2_250_000,
        availableWeeklyWagesUsd: 250_000,
      },
    });

    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard,
      transfersHub: hub,
      squadPlayers: world.players.filter((p) => p.clubId === userClub.id).slice(0, 2),
      contractModalTarget: {
        playerId: targetPlayer.id,
        player: targetPlayer,
        negotiationType: 'TRANSFER',
        linkedOfferId: 'offer-live-1',
      },
    });

    const openedNegotiation: ContractNegotiation = {
      id: 'neg-live-1',
      playerId: targetPlayer.id,
      clubId: userClub.id,
      linkedOfferId: 'offer-live-1',
      negotiationType: 'TRANSFER',
      status: 'OPEN',
      round: 1,
      patience: 90,
      currentDemand: {
        wageWeeklyUsd: 185_000,
        contractYears: 4,
        agreedPlayingTime: 'IMPORTANT_PLAYER',
        appearanceBonusUsd: 5_000,
        goalBonusUsd: 12_000,
        cleanSheetBonusUsd: 0,
        releaseClauseUsd: 110_000_000,
        signingBonusUsd: 2_500_000,
      },
      lastOffer: null,
      negotiationLog: [
        {
          round: 1,
          actor: 'AI',
          action: 'OPEN',
          summary: 'Agent opened talks requesting $185K/wk over 4 years.',
        },
      ],
      createdDate: '2026-01-31',
    };

    const signedNegotiation: ContractNegotiation = {
      ...openedNegotiation,
      status: 'ACCEPTED',
      round: 2,
      patience: 90,
      lastOffer: openedNegotiation.currentDemand,
      negotiationLog: [
        ...openedNegotiation.negotiationLog,
        {
          round: 2,
          actor: 'USER',
          action: 'OFFER',
          summary: 'Offered $185K/wk for 4 years.',
        },
        {
          round: 2,
          actor: 'AI',
          action: 'ACCEPT',
          summary: 'Bruno Guimaraes accepted the contract and signed!',
        },
      ],
    };

    const startSpy = vi.spyOn(apiClient, 'startContractNegotiation').mockResolvedValue({
      negotiation: openedNegotiation,
    });
    const submitSpy = vi.spyOn(apiClient, 'submitContractOffer').mockResolvedValue({
      negotiation: signedNegotiation,
      signed: true,
      completedTransfer: {
        id: 'hist-signed-1',
        seasonYear: 2025,
        date: '2026-01-31',
        playerId: targetPlayer.id,
        playerName: targetPlayer.name,
        fromClubId: rivalClub.id,
        fromClubName: rivalClub.name,
        toClubId: userClub.id,
        toClubName: userClub.name,
        transferType: 'PERMANENT',
        feeUsd: 62_000_000,
      },
      pendingTransfer: null,
      player: { ...targetPlayer, clubId: userClub.id, wageWeeklyUsd: 185_000 },
    });
    const dashSpy = vi.spyOn(apiClient, 'getDashboard').mockResolvedValue(dashboard);
    const inboxSpy = vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });
    const hubSpy = vi.spyOn(apiClient, 'getTransfersHub').mockResolvedValue(hub);
    const squadSpy = vi.spyOn(apiClient, 'getSquad').mockResolvedValue({
      clubId: userClub.id,
      club: userClub,
      players: [{ ...targetPlayer, clubId: userClub.id, wageWeeklyUsd: 185_000 }],
      tactic: {} as never,
    });

    render(<ContractNegotiationModal />);

    await waitFor(() => {
      expect(startSpy).toHaveBeenCalledWith('save-1', {
        playerId: targetPlayer.id,
        negotiationType: 'TRANSFER',
        linkedOfferId: 'offer-live-1',
        linkedLoanId: undefined,
      });
      expect(screen.getByText('Bruno Guimaraes')).toBeTruthy();
      expect(screen.getAllByText('$185K/wk').length).toBeGreaterThan(0);
      expect(screen.getByText('90%')).toBeTruthy();
      expect(screen.getByText(/agent opened talks requesting/i)).toBeTruthy();
    });

    // Wage cap warning when exceeding $250K/wk available wage budget
    const wageInput = screen.getByLabelText(/weekly wage/i);
    fireEvent.change(wageInput, { target: { value: '300000' } });
    expect(screen.getByText(/exceeds available weekly wage budget/i)).toBeTruthy();

    // Match agent demands and submit offer
    fireEvent.click(screen.getByRole('button', { name: /match agent demands/i }));
    fireEvent.click(screen.getByRole('button', { name: /submit contract offer/i }));

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledWith(
        'save-1',
        'neg-live-1',
        expect.objectContaining({
          wageWeeklyUsd: 185_000,
          contractYears: 4,
          agreedPlayingTime: 'IMPORTANT_PLAYER',
        }),
      );
      expect(screen.getByText(/contract signed/i)).toBeTruthy();
      expect(dashSpy).toHaveBeenCalledWith('save-1');
      expect(hubSpy).toHaveBeenCalledWith('save-1');
      expect(squadSpy).toHaveBeenCalled();
      expect(inboxSpy).toHaveBeenCalled();
    });
  });

  it('mounts TransfersPage and global negotiation modals inside App', async () => {
    const world = generateStarterWorld(24, 2025);
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const targetPlayer = world.players.find((p) => p.clubId === rivalClub.id)!;
    const dashboard = buildDashboard(userClub);
    const hub = buildHub(userClub, rivalClub, targetPlayer, targetPlayer, targetPlayer);

    vi.spyOn(apiClient, 'getAuthStatus').mockResolvedValue({
      needsSetup: false,
      authenticated: true,
      username: 'gaffer',
      currency: 'USD',
      language: 'EN',
    });
    vi.spyOn(apiClient, 'listSaves').mockResolvedValue({ saves: [] });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [] });
    vi.spyOn(apiClient, 'getTransfersHub').mockResolvedValue(hub);
    vi.spyOn(apiClient, 'searchTransferPlayers').mockResolvedValue({
      players: [makeSearchPlayer(targetPlayer, { clubName: rivalClub.name })],
      total: 1,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      currentDate: '2026-01-31',
    });

    useGameStore.setState({
      auth: {
        loading: false,
        needsSetup: false,
        authenticated: true,
        username: 'gaffer',
        currency: 'USD',
        language: 'EN',
        error: null,
        retryAfterSeconds: null,
      },
      activeSaveId: 'save-1',
      showSaveManager: false,
      activeTab: 'transfers',
      dashboard,
      transfersHub: hub,
      transferModalTarget: { player: targetPlayer, playerId: targetPlayer.id },
      checkAuth: vi.fn().mockResolvedValue(undefined),
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /player search/i })).toBeTruthy();
      expect(screen.getByRole('dialog', { name: /transfer negotiation/i })).toBeTruthy();
    });
  });
});

describe('Fix Round 1 regression guards', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
  });

  it('1. preserves ContractNegotiationModal signed state and form edits when transfersHub updates', async () => {
    const world = generateStarterWorld(31, 2025);
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const targetPlayer: Player = {
      ...world.players.find((p) => p.clubId === rivalClub.id)!,
      name: 'Nicolo Barella',
      shortName: 'N. Barella',
      wageWeeklyUsd: 150_000,
    };

    const initialNeg: ContractNegotiation = {
      id: 'neg-preserve-1',
      playerId: targetPlayer.id,
      clubId: userClub.id,
      linkedOfferId: null,
      negotiationType: 'TRANSFER',
      status: 'OPEN',
      round: 1,
      patience: 85,
      currentDemand: {
        wageWeeklyUsd: 175_000,
        contractYears: 4,
        agreedPlayingTime: 'IMPORTANT_PLAYER',
        appearanceBonusUsd: 0,
        goalBonusUsd: 0,
        cleanSheetBonusUsd: 0,
        releaseClauseUsd: null,
        signingBonusUsd: 1_000_000,
      },
      lastOffer: null,
      negotiationLog: [
        { round: 1, actor: 'AI', action: 'OPEN', summary: 'Opened at $175K/wk.' },
      ],
      createdDate: '2026-01-31',
    };

    const signedNeg: ContractNegotiation = {
      ...initialNeg,
      status: 'ACCEPTED',
      round: 2,
      lastOffer: { ...initialNeg.currentDemand, wageWeeklyUsd: 190_000 },
      negotiationLog: [
        ...initialNeg.negotiationLog,
        { round: 2, actor: 'AI', action: 'ACCEPT', summary: 'Signed!' },
      ],
    };

    const dashboard = buildDashboard(userClub);
    const hub = buildHub(userClub, rivalClub, targetPlayer, targetPlayer, targetPlayer, {
      contractNegotiations: [],
    });

    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard,
      transfersHub: hub,
      contractModalTarget: {
        playerId: targetPlayer.id,
        player: targetPlayer,
        negotiationType: 'TRANSFER',
        linkedLoanId: 'loan-in-1',
        negotiationId: initialNeg.id,
        negotiation: initialNeg,
      },
    });

    vi.spyOn(apiClient, 'submitContractOffer').mockResolvedValue({
      negotiation: signedNeg,
      signed: true,
      completedTransfer: null,
      pendingTransfer: null,
      player: { ...targetPlayer, clubId: userClub.id, wageWeeklyUsd: 190_000 },
    });
    vi.spyOn(apiClient, 'getDashboard').mockResolvedValue(dashboard);
    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });
    vi.spyOn(apiClient, 'getTransfersHub').mockResolvedValue({
      ...hub,
      contractNegotiations: [],
    });

    render(<ContractNegotiationModal />);

    // User edits weekly wage before hub refresh
    const wageInput = screen.getByLabelText(/weekly wage/i) as HTMLInputElement;
    fireEvent.change(wageInput, { target: { value: '190000' } });
    expect(wageInput.value).toBe('190000');

    // Simulate background transfersHub refresh (e.g., after Exercise Buy Option)
    useGameStore.setState({
      transfersHub: { ...hub, activeTransferAlertsCount: 3 },
    });
    expect((screen.getByLabelText(/weekly wage/i) as HTMLInputElement).value).toBe('190000');

    // Submit offer -> signed, then submitContractOffer triggers loadTransfersHub which updates transfersHub
    fireEvent.click(screen.getByRole('button', { name: /submit contract offer/i }));

    await waitFor(() => {
      expect(screen.getByText(/contract signed/i)).toBeTruthy();
    });
  });

  it('2. avoids infinite loadTransfersHub retry loops in both modals when getTransfersHub fails', async () => {
    const world = generateStarterWorld(32, 2025);
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const targetPlayer = world.players.find((p) => p.clubId === rivalClub.id)!;
    const dashboard = buildDashboard(userClub);

    const getHubSpy = vi
      .spyOn(apiClient, 'getTransfersHub')
      .mockRejectedValue(new Error('Network unavailable'));
    vi.spyOn(apiClient, 'getPlayerProfile').mockResolvedValue({
      player: targetPlayer,
      club: rivalClub,
    });

    // Test TransferNegotiationModal with offerId & null transfersHub
    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard,
      transfersHub: null,
      transferModalTarget: { offerId: 'offer-missing-1', playerId: targetPlayer.id },
    });

    const { unmount } = render(<TransferNegotiationModal />);

    await waitFor(() => {
      expect(getHubSpy).toHaveBeenCalledTimes(1);
    });
    await new Promise((r) => setTimeout(r, 60));
    expect(getHubSpy).toHaveBeenCalledTimes(1);
    unmount();

    // Test ContractNegotiationModal with negotiationId & null transfersHub
    getHubSpy.mockClear();
    const startSpy = vi.spyOn(apiClient, 'startContractNegotiation');
    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard,
      transfersHub: null,
      transferModalTarget: null,
      contractModalTarget: {
        playerId: targetPlayer.id,
        player: targetPlayer,
        negotiationType: 'TRANSFER',
        negotiationId: 'neg-missing-1',
      },
    });

    render(<ContractNegotiationModal />);

    await waitFor(() => {
      expect(getHubSpy).toHaveBeenCalledTimes(1);
    });
    await new Promise((r) => setTimeout(r, 60));
    expect(getHubSpy).toHaveBeenCalledTimes(1);
    expect(startSpy).not.toHaveBeenCalled();
  });

  it('3. preserves user-edited counter-offer inputs in TransferNegotiationModal when getPlayerProfile resolves', async () => {
    const world = generateStarterWorld(33, 2025);
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const targetPlayer: Player = {
      ...world.players.find((p) => p.clubId === userClub.id)!,
      name: 'Reece James',
      shortName: 'R. James',
      marketValueUsd: 40_000_000,
    };

    const incomingOffer: EnrichedTransferOffer = {
      id: 'offer-async-profile-1',
      fromClubId: rivalClub.id,
      toClubId: userClub.id,
      playerId: targetPlayer.id,
      playerName: targetPlayer.name,
      playerShortName: targetPlayer.shortName,
      playerPosition: targetPlayer.primaryPosition,
      playerAge: targetPlayer.age,
      playerCa: targetPlayer.hidden.ca,
      fromClubName: rivalClub.name,
      toClubName: userClub.name,
      offerType: 'PERMANENT',
      upfrontFeeUsd: 28_000_000,
      installments: null,
      bonuses: {},
      sellOnPct: 0,
      loanWageSplitPct: null,
      monthlyLoanFeeUsd: null,
      optionalBuyFeeUsd: null,
      mandatoryBuyFeeUsd: null,
      loanEndDate: null,
      status: 'NEGOTIATING',
      round: 1,
      patience: 85,
      lastActor: 'AI',
      negotiationLog: [
        { round: 1, actor: 'AI', action: 'OPEN', summary: 'Opening bid $28.0M.' },
      ],
      expiresDate: '2026-02-07',
      createdDate: '2026-01-31',
    };

    let resolveProfile!: (val: { player: Player; club: Club | null }) => void;
    const profilePromise = new Promise<{ player: Player; club: Club | null }>((resolve) => {
      resolveProfile = resolve;
    });
    vi.spyOn(apiClient, 'getPlayerProfile').mockReturnValue(profilePromise);

    const dashboard = buildDashboard(userClub);
    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard,
      transfersHub: buildHub(userClub, rivalClub, targetPlayer, targetPlayer, targetPlayer, {
        incomingOffers: [incomingOffer],
      }),
      transferModalTarget: {
        offerId: incomingOffer.id,
        offer: incomingOffer,
        playerId: targetPlayer.id,
      },
    });

    render(<TransferNegotiationModal />);

    const upfrontInput = screen.getByLabelText(/upfront fee/i) as HTMLInputElement;
    expect(upfrontInput.value).toBe('28000000');

    // User edits counter-offer upfront fee BEFORE getPlayerProfile resolves
    fireEvent.change(upfrontInput, { target: { value: '45000000' } });
    expect(upfrontInput.value).toBe('45000000');

    // Now resolve getPlayerProfile asynchronously
    resolveProfile({ player: targetPlayer, club: userClub });

    await waitFor(() => {
      // Market value readout appears once profile resolves
      expect(screen.getByText(/value \$40\.0M/i)).toBeTruthy();
    });

    // User's edited counter-offer must NOT be overwritten back to 28000000
    expect((screen.getByLabelText(/upfront fee/i) as HTMLInputElement).value).toBe('45000000');
  });

  it('4. displays Squad Status expiring-contracts badge count on initial load from transfersHub before squadPlayers is loaded', async () => {
    const world = generateStarterWorld(34, 2025);
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const ownSquad = world.players.filter((p) => p.clubId === userClub.id).slice(0, 2);
    const targetPlayer = world.players.find((p) => p.clubId === rivalClub.id)!;

    const dashboard = buildDashboard(userClub);
    const hub = buildHub(userClub, rivalClub, targetPlayer, targetPlayer, targetPlayer, {
      expiringSquadPlayers: ownSquad,
    });

    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard,
      squadPlayers: [],
      squadClub: null,
    });

    vi.spyOn(apiClient, 'getTransfersHub').mockResolvedValue(hub);
    vi.spyOn(apiClient, 'searchTransferPlayers').mockResolvedValue({
      players: [],
      total: 0,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      currentDate: '2026-01-31',
    });

    render(<TransfersPage />);

    await waitFor(() => {
      const squadTab = screen.getByRole('tab', { name: /squad status/i });
      expect(squadTab.textContent).toContain('2');
    });
  });

  it('5. enables Submit Offer when opening TransferNegotiationModal with a fog-of-war masked player (no technical/hidden fields) and submits cleanly', async () => {
    const world = generateStarterWorld(44, 2025);
    const userClub = { ...world.clubs[0], transferBudgetUsd: 50_000_000 };
    const rivalClub = world.clubs[1];
    const rawTarget = world.players.find((p) => p.clubId === rivalClub.id)!;

    // Simulate server stripAndMaskPlayerForApi removing attribute groups & hidden
    const {
      technical: _t,
      mental: _m,
      physical: _p,
      goalkeeping: _g,
      hidden: _h,
      ...maskedPlayer
    } = {
      ...rawTarget,
      name: 'Masked Target Star',
      shortName: 'M. Star',
      marketValueUsd: 25_000_000,
    };

    const createOfferSpy = vi.spyOn(apiClient, 'createTransferOffer').mockResolvedValue({
      offer: {
        id: 'offer-masked-1',
        fromClubId: userClub.id,
        toClubId: rivalClub.id,
        playerId: maskedPlayer.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 22_000_000,
        installments: null,
        bonuses: {},
        sellOnPct: 0,
        loanWageSplitPct: null,
        monthlyLoanFeeUsd: null,
        optionalBuyFeeUsd: null,
        mandatoryBuyFeeUsd: null,
        loanEndDate: null,
        status: 'CONTRACT_STAGE',
        round: 1,
        patience: 100,
        lastActor: 'AI',
        negotiationLog: [
          { round: 1, actor: 'USER', action: 'INITIAL_OFFER', summary: 'Bid $22M.', date: '2025-07-01' },
          { round: 1, actor: 'AI', action: 'ACCEPT', summary: 'Accepted.', date: '2025-07-01' },
        ],
        expiresDate: '2025-07-08',
        createdDate: '2025-07-01',
      },
      immediateLoanAccepted: false,
      completedLoan: null,
      pendingTransfer: null,
    });
    vi.spyOn(apiClient, 'getDashboard').mockResolvedValue(buildDashboard(userClub));
    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({ messages: [], unreadCount: 0, unreadMandatoryCount: 0 });
    vi.spyOn(apiClient, 'getTransfersHub').mockResolvedValue(
      buildHub(userClub, rivalClub, rawTarget, rawTarget, rawTarget),
    );

    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard: buildDashboard(userClub),
      transfersHub: buildHub(userClub, rivalClub, rawTarget, rawTarget, rawTarget),
    });

    // Open using the masked player directly (exact PlayerProfilePage flow!)
    useGameStore.getState().openTransferModal(maskedPlayer as unknown as Player);

    const stateAfterOpen = useGameStore.getState().transferModalTarget;
    expect(stateAfterOpen?.playerId).toBe(maskedPlayer.id);
    expect(stateAfterOpen?.player?.id).toBe(maskedPlayer.id);

    render(<TransferNegotiationModal />);

    expect(screen.getByText('Masked Target Star')).toBeInTheDocument();
    const submitBtn = screen.getByRole('button', { name: /submit offer/i });
    expect(submitBtn).not.toBeDisabled();

    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(createOfferSpy).toHaveBeenCalledWith(
        'save-1',
        expect.objectContaining({
          playerId: maskedPlayer.id,
          offerType: 'PERMANENT',
          upfrontFeeUsd: 25_000_000,
        }),
      );
    });
    expect(await screen.findByText(/transfer fee agreed/i)).toBeInTheDocument();
  });

  it('6. disables Accept Counter-Offer when an AI counter exceeds available transfer budget', () => {
    const world = generateStarterWorld(55, 2025);
    const userClub = { ...world.clubs[0], transferBudgetUsd: 50_000_000 };
    const rivalClub = world.clubs[1];
    const targetPlayer = world.players.find((p) => p.clubId === rivalClub.id)!;

    const expensiveCounter: EnrichedTransferOffer = {
      id: 'offer-counter-too-high',
      fromClubId: userClub.id,
      toClubId: rivalClub.id,
      playerId: targetPlayer.id,
      playerName: targetPlayer.name,
      playerShortName: targetPlayer.shortName,
      playerPosition: targetPlayer.primaryPosition,
      playerAge: targetPlayer.age,
      playerCa: targetPlayer.hidden.ca,
      fromClubName: userClub.name,
      toClubName: rivalClub.name,
      offerType: 'PERMANENT',
      upfrontFeeUsd: 107_000_000,
      installments: null,
      bonuses: {},
      sellOnPct: 0,
      loanWageSplitPct: null,
      monthlyLoanFeeUsd: null,
      optionalBuyFeeUsd: null,
      mandatoryBuyFeeUsd: null,
      loanEndDate: null,
      status: 'COUNTERED',
      round: 1,
      patience: 75,
      lastActor: 'AI',
      negotiationLog: [],
      expiresDate: '2025-07-08',
      createdDate: '2025-07-01',
    };

    const hub = buildHub(userClub, rivalClub, targetPlayer, targetPlayer, targetPlayer, {
      outgoingOffers: [expensiveCounter],
      finances: {
        balanceUsd: 100_000_000,
        transferBudgetUsd: 50_000_000,
        reservedTransferBudgetUsd: 0,
        availableTransferBudgetUsd: 50_000_000,
        wageBudgetWeeklyUsd: 2_000_000,
        committedWeeklyWagesUsd: 1_000_000,
        availableWeeklyWagesUsd: 1_000_000,
      },
    });

    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard: buildDashboard(userClub),
      transfersHub: hub,
      transferModalTarget: {
        offerId: expensiveCounter.id,
        offer: expensiveCounter,
        playerId: targetPlayer.id,
      },
    });

    render(<TransferNegotiationModal />);

    expect(screen.getByText(/exceeds your available transfer budget/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /accept counter-offer/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /submit revised offer/i })).not.toBeDisabled();
  });
});
