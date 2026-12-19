import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FREE_AGENT_CLUB_ID, generateStarterWorld, type Player } from '@fm-web/engine';
import { AppShell } from '../components/layout/AppShell.js';
import { LoginPage } from '../pages/LoginPage.js';
import { SaveManagerPage } from '../pages/SaveManagerPage.js';
import { InboxPage } from '../pages/InboxPage.js';
import { CompetitionsPage } from '../pages/CompetitionsPage.js';
import { DataGuidePage } from '../pages/DataGuidePage.js';
import { SquadPage } from '../pages/SquadPage.js';
import { PlayerProfilePage } from '../pages/PlayerProfilePage.js';
import { useGameStore } from '../store/gameStore.js';
import { apiClient, ApiError } from '../api/client.js';
import { formatUsd } from '../utils/format.js';

describe('AppShell', () => {
  it('renders club header, navigation items, date, and triggers Continue callback', () => {
    const onContinue = vi.fn();
    render(
      <AppShell
        clubName="Chelsea"
        primaryColor="#034694"
        currentDate="2025-08-16"
        unreadCount={3}
        activeTab="inbox"
        onSelectTab={() => {}}
        onContinue={onContinue}
        continueLabel="Continue"
      >
        <div>Body Content</div>
      </AppShell>,
    );
    expect(screen.getByText('Chelsea')).toBeTruthy();
    expect(screen.getByText('2025-08-16')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('toggles mobile navigation drawer and shows Match tab on matchday', () => {
    const onSelectTab = vi.fn();
    render(
      <AppShell
        clubName="Chelsea"
        primaryColor="#034694"
        secondaryColor="#FFFFFF"
        currentDate="2025-08-16"
        unreadCount={0}
        activeTab="inbox"
        isMatchday={true}
        onSelectTab={onSelectTab}
        onContinue={() => {}}
        continueLabel="Go to Match"
      >
        <div>Matchday Ready</div>
      </AppShell>,
    );

    expect(screen.getByRole('button', { name: /go to match/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^match$/i })).toBeTruthy();

    const menuButton = screen.getByRole('button', { name: /open navigation menu/i });
    fireEvent.click(menuButton);
    const drawerCompetitions = screen.getAllByRole('button', { name: /competitions/i });
    fireEvent.click(drawerCompetitions[drawerCompetitions.length - 1]);
    expect(onSelectTab).toHaveBeenCalledWith('competitions');
  });
});

describe('LoginPage Auth Gate', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
  });

  it('renders First-Run setup when needsSetup is true and creates account', async () => {
    vi.spyOn(apiClient, 'getAuthStatus').mockResolvedValue({
      needsSetup: true,
      authenticated: false,
      username: null,
      currency: 'USD',
      language: 'EN',
    });
    const setupSpy = vi.spyOn(apiClient, 'setupAccount').mockResolvedValue({
      authenticated: true,
      username: 'gaffer',
      expiresAt: Date.now() + 86400_000,
    });
    vi.spyOn(apiClient, 'listSaves').mockResolvedValue({ saves: [] });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [] });

    await useGameStore.getState().checkAuth();
    render(<LoginPage />);

    expect(screen.getByText(/create manager account/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'gaffer' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'super-secret-pass' },
    });
    fireEvent.click(screen.getByLabelText(/remember this device/i));
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(setupSpy).toHaveBeenCalledWith({
        username: 'gaffer',
        password: 'super-secret-pass',
        rememberMe: true,
      });
    });
  });

  it('displays clear rate-limit feedback when login receives 429', async () => {
    vi.spyOn(apiClient, 'getAuthStatus').mockResolvedValue({
      needsSetup: false,
      authenticated: false,
      username: null,
      currency: 'USD',
      language: 'EN',
    });
    vi.spyOn(apiClient, 'login').mockRejectedValue(
      new ApiError(429, 'Too many failed login attempts. Please wait and try again.', {
        retryAfterSeconds: 45,
      }),
    );

    await useGameStore.getState().checkAuth();
    render(<LoginPage />);

    expect(screen.getByText(/personal manager login/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'gaffer' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'wrong-pass' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(screen.getByText(/too many failed login attempts/i)).toBeTruthy();
      expect(screen.getByText(/45s/i)).toBeTruthy();
    });
  });
});

describe('SaveManagerPage Pack Upload & New Career', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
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
      saves: [],
      packs: [],
    });
  });

  it('uploads an EA FC CSV pack and displays club/player counts and row warnings', async () => {
    vi.spyOn(apiClient, 'listSaves').mockResolvedValue({ saves: [] });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [] });
    vi.spyOn(apiClient, 'getWorldClubs').mockResolvedValue({
      packId: null,
      packName: null,
      seasonYear: 2025,
      nations: [{ id: 'nat-eng', code: 'ENG', name: 'England', reputation: 95 }],
      leagues: [
        {
          id: 'league-eng-t1',
          slotKey: 'eng-t1',
          nationId: 'nat-eng',
          name: 'English Premier Division',
          tier: 1,
          teamCount: 20,
          promotionSpots: 0,
          promotionPlayoffSpots: 0,
          relegationSpots: 3,
          relegationPlayoffSpots: 0,
          reputation: 95,
        },
      ],
      clubs: [
        {
          id: 'club-eng-t1-01',
          slotKey: 'eng-t1-01',
          name: 'West London Blues',
          shortName: 'WLB',
          nationId: 'nat-eng',
          leagueId: 'league-eng-t1',
          primaryColor: '#034694',
          secondaryColor: '#FFFFFF',
          reputation: 88,
          stadiumName: 'Bridge Arena',
          stadiumCapacity: 40300,
          transferBudgetUsd: 125_000_000,
          wageBudgetWeeklyUsd: 3_200_000,
          squadSize: 26,
        },
      ],
    });
    const uploadSpy = vi.spyOn(apiClient, 'uploadPack').mockResolvedValue({
      packId: 'pack-eafc1234',
      pack: {
        id: 'pack-eafc1234',
        name: 'EA FC 26 Real Pack',
        format: 'eafc-csv',
        version: '1.0.0',
        seasonYear: 2025,
        clubCount: 20,
        playerCount: 512,
        warningsCount: 2,
        fileName: 'pack-eafc1234.json',
        createdAt: Date.now(),
      },
      warnings: ['Row 14 skipped: unknown club Free Agents', 'Row 88: defaulted wage'],
      stats: { clubsParsed: 20, playersParsed: 512, rowsSkipped: 1 },
    });

    render(<SaveManagerPage />);

    await waitFor(() => {
      expect(screen.getByText('West London Blues')).toBeTruthy();
      expect(screen.getByText('$125.0M')).toBeTruthy();
    });

    const fileInput = screen.getByLabelText(/upload pack file/i) as HTMLInputElement;
    const csvFile = new File(['long_name,club_name\nCole Palmer,Chelsea'], 'eafc26.csv', {
      type: 'text/csv',
    });
    fireEvent.change(fileInput, { target: { files: [csvFile] } });
    fireEvent.click(screen.getByRole('button', { name: /import pack/i }));

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/imported ea fc 26 real pack/i)).toBeTruthy();
      expect(screen.getAllByText(/20 clubs/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/512 players/i).length).toBeGreaterThan(0);
      expect(screen.getByText(/Row 14 skipped: unknown club Free Agents/i)).toBeTruthy();
    });
  });
});

describe('InboxPage & CompetitionsPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
  });

  it('marks unread inbox message as read on selection and renders USD overview', async () => {
    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard: {
        saveId: 'save-1',
        managerName: 'Enzo',
        seasonYear: 2025,
        currentDate: '2025-08-10',
        currency: 'USD',
        language: 'EN',
        club: {
          id: 'club-1',
          slotKey: 'eng-t1-01',
          name: 'Chelsea FC',
          shortName: 'CHE',
          nationId: 'nat-eng',
          leagueId: 'league-eng-t1',
          isOuterWorld: false,
          primaryColor: '#034694',
          secondaryColor: '#FFFFFF',
          reputation: 88,
          stadiumName: 'Stamford Bridge',
          stadiumCapacity: 40343,
          balanceUsd: 180_000_000,
          transferBudgetUsd: 125_000_000,
          wageBudgetWeeklyUsd: 3_100_000,
          facilities: {
            training: 17,
            youth: 18,
            medical: 16,
            youthRecruitment: 17,
            juniorCoaching: 17,
          },
          staffSummary: {
            coaching: 16,
            tacticalPrep: 16,
            medical: 15,
            sportsScience: 15,
            scouting: 17,
            youthDev: 17,
          },
        },
        nextFixture: null,
        standingSummary: {
          position: 2,
          clubId: 'club-1',
          clubName: 'Chelsea FC',
          played: 3,
          won: 2,
          drawn: 1,
          lost: 0,
          goalsFor: 6,
          goalsAgainst: 2,
          goalDifference: 4,
          points: 7,
          form: ['W', 'D', 'W'],
          zone: 'NONE',
          leagueId: 'league-eng-t1',
          leagueName: 'Premier League',
          leagueSlotKey: 'eng-t1',
          tier: 1,
          totalTeams: 20,
        },
        unreadInboxCount: 1,
        unreadMandatoryCount: 0,
        seasonComplete: false,
        squadSummary: { total: 26, available: 24, injured: 2, suspended: 0 },
        tactic: {} as never,
      },
      inboxMessages: [
        {
          id: 'msg-welcome',
          date: '2025-08-10',
          category: 'BOARD',
          subject: 'Welcome to Chelsea FC',
          body: 'The board expects a top-four challenge this season.',
          sender: 'Board of Directors',
          read: false,
        },
      ],
      unreadInboxCount: 1,
      unreadMandatoryCount: 0,
    });

    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: useGameStore.getState().inboxMessages,
      unreadCount: 1,
      unreadMandatoryCount: 0,
    });
    const readSpy = vi.spyOn(apiClient, 'markInboxRead').mockResolvedValue({
      ok: true,
      message: {
        id: 'msg-welcome',
        date: '2025-08-10',
        category: 'BOARD',
        subject: 'Welcome to Chelsea FC',
        body: 'The board expects a top-four challenge this season.',
        sender: 'Board of Directors',
        read: true,
      },
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });

    render(<InboxPage />);
    expect(screen.getByText('$125.0M')).toBeTruthy();
    fireEvent.click(screen.getByText('Welcome to Chelsea FC'));

    await waitFor(() => {
      expect(readSpy).toHaveBeenCalledWith('save-1', 'msg-welcome');
      expect(screen.getByText(/top-four challenge/i)).toBeTruthy();
    });
  });

  it('renders standings with promotion, playoff, and relegation zone markers', async () => {
    useGameStore.setState({ activeSaveId: 'save-1' });
    vi.spyOn(apiClient, 'getCompetitions').mockResolvedValue({
      nations: [{ id: 'nat-eng', code: 'ENG', name: 'England', reputation: 95 }],
      leagues: [
        {
          id: 'league-eng-t2',
          slotKey: 'eng-t2',
          nationId: 'nat-eng',
          name: 'English Championship',
          tier: 2,
          teamCount: 24,
          promotionSpots: 2,
          promotionPlayoffSpots: 4,
          relegationSpots: 3,
          relegationPlayoffSpots: 0,
          reputation: 78,
        },
      ],
      userClubId: 'club-a',
      userLeagueId: 'league-eng-t2',
    });
    vi.spyOn(apiClient, 'getCompetitionDetails').mockResolvedValue({
      league: {
        id: 'league-eng-t2',
        slotKey: 'eng-t2',
        nationId: 'nat-eng',
        name: 'English Championship',
        tier: 2,
        teamCount: 24,
        promotionSpots: 2,
        promotionPlayoffSpots: 4,
        relegationSpots: 3,
        relegationPlayoffSpots: 0,
        reputation: 78,
      },
      standings: [
        {
          position: 1,
          clubId: 'club-a',
          clubName: 'Leeds United',
          played: 10,
          won: 8,
          drawn: 1,
          lost: 1,
          goalsFor: 22,
          goalsAgainst: 8,
          goalDifference: 14,
          points: 25,
          form: ['W', 'W', 'D', 'W', 'W'],
          zone: 'PROMOTION',
        },
        {
          position: 4,
          clubId: 'club-b',
          clubName: 'Middlesbrough',
          played: 10,
          won: 6,
          drawn: 2,
          lost: 2,
          goalsFor: 16,
          goalsAgainst: 10,
          goalDifference: 6,
          points: 20,
          form: ['W', 'D', 'L', 'W', 'W'],
          zone: 'PLAYOFF',
        },
        {
          position: 22,
          clubId: 'club-c',
          clubName: 'Portsmouth',
          played: 10,
          won: 1,
          drawn: 3,
          lost: 6,
          goalsFor: 7,
          goalsAgainst: 19,
          goalDifference: -12,
          points: 6,
          form: ['L', 'L', 'D', 'L', 'L'],
          zone: 'RELEGATION',
        },
      ],
      fixtures: [
        {
          id: 'fix-1',
          leagueId: 'league-eng-t2',
          seasonYear: 2025,
          round: 11,
          date: '2025-10-18',
          homeClubId: 'club-a',
          awayClubId: 'club-b',
          homeClubName: 'Leeds United',
          awayClubName: 'Middlesbrough',
          homeShortName: 'LEE',
          awayShortName: 'MID',
          status: 'SCHEDULED',
          homeGoals: null,
          awayGoals: null,
        },
      ],
      clubs: [],
      seasonYear: 2025,
      currentDate: '2025-10-15',
      userClubId: 'club-a',
    });

    render(<CompetitionsPage />);

    await waitFor(() => {
      expect(screen.getAllByText('Leeds United').length).toBeGreaterThan(0);
      expect(screen.getByTestId('zone-row-club-a')).toHaveAttribute('data-zone', 'PROMOTION');
      expect(screen.getByTestId('zone-row-club-b')).toHaveAttribute('data-zone', 'PLAYOFF');
      expect(screen.getByTestId('zone-row-club-c')).toHaveAttribute('data-zone', 'RELEGATION');
    });
  });

  it('formats USD rounding boundaries cleanly without producing $1000K', () => {
    expect(formatUsd(999_600)).toBe('$1.0M');
    expect(formatUsd(999_500)).toBe('$1.0M');
    expect(formatUsd(999_499)).toBe('$999K');
    expect(formatUsd(-999_600)).toBe('-$1.0M');
  });

  it('exposes Data Packs Guide in AppShell navigation and renders real-world download links', () => {
    const onSelectTab = vi.fn();
    render(
      <AppShell
        clubName="Chelsea"
        primaryColor="#034694"
        currentDate="2025-08-16"
        unreadCount={0}
        activeTab="data-guide"
        onSelectTab={onSelectTab}
        onContinue={() => {}}
      >
        <DataGuidePage onOpenPackManager={() => {}} />
      </AppShell>,
    );

    const guideBtn = screen.getByRole('button', { name: /data packs guide/i });
    fireEvent.click(guideBtn);
    expect(onSelectTab).toHaveBeenCalledWith('data-guide');
    expect(screen.getByText(/FC 26 \(FIFA 26\) Player Data/i)).toBeTruthy();
    expect(screen.getByText(/EAFC26 Player Database/i)).toBeTruthy();
    expect(screen.getByText(/https:\/\/sofifa\.com\//i)).toBeTruthy();
  });
});

describe('Milestone 2 Shell, Inbox, Squad & Profile Integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
  });

  it('renders Transfers (with alert badge) & Finances nav items, Manager Grade pill, and Deadline Day banner', () => {
    const onSelectTab = vi.fn();
    render(
      <AppShell
        clubName="Chelsea"
        primaryColor="#034694"
        currentDate="2025-08-31"
        unreadCount={1}
        activeTransferAlertsCount={4}
        managerPerformance={{
          performanceScore: 72,
          grade: 'B',
          lossStreak: 0,
          winStreak: 2,
          ultimatum: null,
          status: 'ACTIVE',
          sackReason: null,
          careerRecord: { played: 5, won: 3, drawn: 1, lost: 1, goalsFor: 9, goalsAgainst: 5 },
          boardConfidence: 70,
          boardTarget: 'Top 4 Finish',
          boardTargetMaxPosition: 4,
          expectationStatus: 'ON_TRACK',
          currentLeaguePosition: 3,
        }}
        transferWindow={{
          nationCode: 'ENG',
          isOpen: true,
          windowName: 'SUMMER',
          openDate: '2025-07-01',
          closeDate: '2025-08-31',
          nextOpenDate: '2026-01-01',
          daysRemaining: 0,
          isDeadlineDay: true,
        }}
        activeTab="inbox"
        onSelectTab={onSelectTab}
        onContinue={() => {}}
      >
        <div>Shell Body</div>
      </AppShell>,
    );

    const transfersBtn = screen.getByRole('button', { name: /transfers/i });
    expect(transfersBtn).toBeTruthy();
    expect(transfersBtn.textContent).toContain('4');
    fireEvent.click(transfersBtn);
    expect(onSelectTab).toHaveBeenCalledWith('transfers');

    const financesBtn = screen.getByRole('button', { name: /finances/i });
    expect(financesBtn).toBeTruthy();
    fireEvent.click(financesBtn);
    expect(onSelectTab).toHaveBeenCalledWith('finances');

    const gradePill = screen.getByTestId('manager-confidence-pill');
    expect(gradePill.textContent).toMatch(/Grade B/i);
    expect(gradePill.textContent).toContain('70%');
    expect(gradePill).toHaveAttribute('data-severity', 'healthy');

    const deadlineBanner = screen.getByTestId('deadline-day-banner');
    expect(deadlineBanner.textContent).toMatch(/transfer deadline day/i);
  });

  it('switches Manager Grade pill to danger severity when Board Ultimatum is active or confidence < 40', () => {
    render(
      <AppShell
        clubName="Chelsea"
        primaryColor="#034694"
        currentDate="2025-11-12"
        unreadCount={0}
        managerPerformance={{
          performanceScore: 36,
          grade: 'D',
          lossStreak: 4,
          winStreak: 0,
          ultimatum: {
            issuedDate: '2025-11-10',
            matchesRequired: 5,
            matchesPlayed: 1,
            pointsRequired: 8,
            pointsEarned: 1,
            description: 'Earn 8 points in the next 5 matches.',
          },
          status: 'ACTIVE',
          sackReason: null,
          careerRecord: { played: 12, won: 3, drawn: 3, lost: 6, goalsFor: 12, goalsAgainst: 19 },
          boardConfidence: 35,
          boardTarget: 'Top 4 Finish',
          boardTargetMaxPosition: 4,
          expectationStatus: 'FAILED',
          currentLeaguePosition: 14,
        }}
        activeTab="inbox"
        onSelectTab={() => {}}
        onContinue={() => {}}
      >
        <div>Danger Mode</div>
      </AppShell>,
    );

    const gradePill = screen.getByTestId('manager-confidence-pill');
    expect(gradePill).toHaveAttribute('data-severity', 'danger');
    expect(gradePill.textContent).toMatch(/ultimatum/i);
    expect(screen.queryByTestId('deadline-day-banner')).toBeNull();
  });

  it('renders inline Accept / Negotiate / Reject / Defer buttons on TRANSFER inbox messages with relatedOfferId', async () => {
    const world = generateStarterWorld(10, 2025);
    const club = world.clubs[0];
    const offerMessage = {
      id: 'msg-offer-1',
      date: '2025-08-18',
      category: 'TRANSFER' as const,
      subject: 'Incoming Bid: Cole Palmer',
      body: 'Real Madrid have submitted a $85.0M transfer bid for Cole Palmer.',
      sender: 'Director of Football',
      read: false,
      mandatoryAction: true,
      relatedPlayerId: 'player-1',
      relatedOfferId: 'offer-123',
    };

    useGameStore.setState({
      activeSaveId: 'save-1',
      inboxMessages: [offerMessage],
      unreadInboxCount: 1,
      unreadMandatoryCount: 1,
    });

    const getInboxSpy = vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [offerMessage],
      unreadCount: 1,
      unreadMandatoryCount: 1,
    });
    vi.spyOn(apiClient, 'markInboxRead').mockResolvedValue({
      ok: true,
      message: { ...offerMessage, read: true },
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });
    const respondSpy = vi.spyOn(apiClient, 'respondTransferOffer').mockResolvedValue({
      offer: {
        id: 'offer-123',
        fromClubId: 'club-buyer',
        toClubId: club.id,
        playerId: 'player-1',
        offerType: 'PERMANENT',
        upfrontFeeUsd: 85_000_000,
        installments: null,
        bonuses: {},
        sellOnPct: 0,
        loanWageSplitPct: null,
        monthlyLoanFeeUsd: null,
        optionalBuyFeeUsd: null,
        mandatoryBuyFeeUsd: null,
        loanEndDate: null,
        status: 'ACCEPTED',
        round: 1,
        patience: 3,
        lastActor: 'USER',
        negotiationLog: [],
        expiresDate: '2025-08-25',
        createdDate: '2025-08-18',
      },
      immediateLoanAccepted: false,
      completedTransfer: null,
      completedLoan: null,
      pendingTransfer: null,
      ffp: {
        status: 'COMPLIANT',
        seasonIncomeUsd: 50_000_000,
        seasonExpenseUsd: 20_000_000,
        seasonNetUsd: 30_000_000,
        maxAllowedLossUsd: 35_000_000,
        projectedBreachUsd: 0,
        wageToRevenueRatio: 0.4,
        balanceUsd: 180_000_000,
        summaryMessage: 'FFP Compliant',
      },
    });
    const getDashboardSpy = vi.spyOn(apiClient, 'getDashboard').mockResolvedValue({
      saveId: 'save-1',
      managerName: 'Enzo',
      seasonYear: 2025,
      currentDate: '2025-08-18',
      currency: 'USD',
      language: 'EN',
      club,
      nextFixture: null,
      standingSummary: null,
      unreadInboxCount: 0,
      unreadMandatoryCount: 0,
      seasonComplete: false,
      squadSummary: { total: 26, available: 26, injured: 0, suspended: 0 },
      tactic: {} as never,
    });
    const getHubSpy = vi.spyOn(apiClient, 'getTransfersHub').mockResolvedValue({
      userClubId: club.id,
      seasonYear: 2025,
      currentDate: '2025-08-18',
      transferWindow: {
        nationCode: 'ENG',
        isOpen: true,
        windowName: 'SUMMER',
        openDate: '2025-07-01',
        closeDate: '2025-08-31',
        nextOpenDate: '2026-01-01',
        daysRemaining: 13,
        isDeadlineDay: false,
      },
      ffp: {
        status: 'COMPLIANT',
        seasonIncomeUsd: 50_000_000,
        seasonExpenseUsd: 20_000_000,
        seasonNetUsd: 30_000_000,
        maxAllowedLossUsd: 35_000_000,
        projectedBreachUsd: 0,
        wageToRevenueRatio: 0.4,
        balanceUsd: 180_000_000,
        summaryMessage: 'FFP Compliant',
      },
      finances: {
        balanceUsd: 180_000_000,
        transferBudgetUsd: 120_000_000,
        reservedTransferBudgetUsd: 0,
        availableTransferBudgetUsd: 120_000_000,
        wageBudgetWeeklyUsd: 3_000_000,
        committedWeeklyWagesUsd: 2_000_000,
        availableWeeklyWagesUsd: 1_000_000,
      },
      outgoingOffers: [],
      incomingOffers: [],
      contractNegotiations: [],
      activeLoans: [],
      pendingTransfers: [],
      shortlist: [],
      transferHistory: [],
      expiringSquadPlayers: [],
      activeTransferAlertsCount: 0,
    });

    render(<InboxPage />);

    fireEvent.click(screen.getByText('Incoming Bid: Cole Palmer'));

    expect(screen.getByRole('button', { name: /^accept$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^negotiate$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^reject$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^defer$/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^negotiate$/i }));
    expect(useGameStore.getState().transferModalTarget).toEqual(
      expect.objectContaining({ offerId: 'offer-123', playerId: 'player-1' }),
    );

    fireEvent.click(screen.getByRole('button', { name: /^accept$/i }));
    await waitFor(() => {
      expect(respondSpy).toHaveBeenCalledWith('save-1', 'offer-123', { action: 'ACCEPT' });
      expect(getDashboardSpy).toHaveBeenCalledWith('save-1');
      expect(getHubSpy).toHaveBeenCalledWith('save-1');
      expect(getInboxSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('displays LOAN IN, LOAN OUT, and Expiring <= 6m badges in SquadPage', () => {
    const world = generateStarterWorld(11, 2025);
    const club = world.clubs[0];
    const otherClub = world.clubs[1];
    const baseSquad = world.players.filter((p) => p.clubId === club.id).slice(0, 3);

    const loanInPlayer: Player = {
      ...baseSquad[0],
      contractExpiry: '2028-06-30',
      loanInfo: {
        parentClubId: otherClub.id,
        startDate: '2025-07-01',
        endDate: '2026-06-30',
        wageSplitPct: 100,
        monthlyFeeUsd: 100_000,
        optionalBuyFeeUsd: 20_000_000,
        mandatoryBuyFeeUsd: null,
        recallable: false,
      },
    };
    const loanOutPlayer: Player = {
      ...baseSquad[1],
      clubId: otherClub.id,
      contractExpiry: '2028-06-30',
      loanInfo: {
        parentClubId: club.id,
        startDate: '2025-07-01',
        endDate: '2026-06-30',
        wageSplitPct: 80,
        monthlyFeeUsd: 50_000,
        optionalBuyFeeUsd: null,
        mandatoryBuyFeeUsd: null,
        recallable: true,
      },
    };
    const expiringPlayer: Player = {
      ...baseSquad[2],
      contractExpiry: '2026-06-30',
      loanInfo: null,
    };

    render(
      <SquadPage
        players={[loanInPlayer, loanOutPlayer, expiringPlayer]}
        club={club}
        currentDate="2026-01-15"
      />,
    );

    expect(screen.getByText('LOAN IN')).toBeTruthy();
    expect(screen.getByText('LOAN OUT')).toBeTruthy();
    expect(screen.getByText('Expiring ≤ 6m')).toBeTruthy();
  });

  it('renders PlayerProfilePage transfer/contract/shortlist actions for external, free agent, and own players', async () => {
    const world = generateStarterWorld(12, 2025);
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const ownPlayer = world.players.find((p) => p.clubId === userClub.id)!;
    const rivalPlayer: Player = {
      ...world.players.find((p) => p.clubId === rivalClub.id)!,
      contractExpiry: '2026-06-30',
    };
    const freeAgent: Player = {
      ...rivalPlayer,
      id: 'fa-player-1',
      name: 'Alex Free',
      shortName: 'A. Free',
      clubId: FREE_AGENT_CLUB_ID,
      contractExpiry: '',
    };

    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard: {
        saveId: 'save-1',
        managerName: 'Gaffer',
        seasonYear: 2025,
        currentDate: '2026-01-15',
        currency: 'USD',
        language: 'EN',
        club: userClub,
        nextFixture: null,
        standingSummary: null,
        unreadInboxCount: 0,
        unreadMandatoryCount: 0,
        seasonComplete: false,
        squadSummary: { total: 26, available: 26, injured: 0, suspended: 0 },
        tactic: {} as never,
      },
      shortlistIds: [],
    });

    const addShortlistSpy = vi.spyOn(apiClient, 'addShortlist').mockResolvedValue({
      ok: true,
      entry: { clubId: userClub.id, playerId: rivalPlayer.id, addedDate: '2026-01-15' },
      shortlistCount: 1,
    });
    const updateStatusSpy = vi.spyOn(apiClient, 'updatePlayerTransferStatus').mockResolvedValue({
      player: { ...ownPlayer, transferStatus: 'TRANSFER_LISTED' },
      generatedOffers: [],
      inboxItems: [],
    });

    // 1. Rival player (Bosman-eligible): Make Transfer / Loan Offer + Approach to Sign + Shortlist
    const { rerender } = render(<PlayerProfilePage player={rivalPlayer} club={rivalClub} />);

    fireEvent.click(screen.getByRole('button', { name: /make transfer \/ loan offer/i }));
    expect(useGameStore.getState().transferModalTarget?.player?.id).toBe(rivalPlayer.id);

    fireEvent.click(screen.getByRole('button', { name: /approach to sign/i }));
    expect(useGameStore.getState().contractModalTarget).toEqual(
      expect.objectContaining({ playerId: rivalPlayer.id, negotiationType: 'BOSMAN' }),
    );

    fireEvent.click(screen.getByRole('button', { name: /shortlist/i }));
    await waitFor(() => {
      expect(addShortlistSpy).toHaveBeenCalledWith('save-1', rivalPlayer.id);
    });

    // 2. Free Agent: Approach to Sign (FREE_AGENT) + Shortlist
    rerender(<PlayerProfilePage player={freeAgent} club={null} />);
    fireEvent.click(screen.getByRole('button', { name: /approach to sign/i }));
    expect(useGameStore.getState().contractModalTarget).toEqual(
      expect.objectContaining({ playerId: freeAgent.id, negotiationType: 'FREE_AGENT' }),
    );

    // 3. Own permanent squad player: Offer New Contract + Transfer Status dropdown
    rerender(<PlayerProfilePage player={ownPlayer} club={userClub} />);
    fireEvent.click(screen.getByRole('button', { name: /offer new contract/i }));
    expect(useGameStore.getState().contractModalTarget).toEqual(
      expect.objectContaining({ playerId: ownPlayer.id, negotiationType: 'RENEWAL' }),
    );

    fireEvent.change(screen.getByLabelText(/transfer status/i), {
      target: { value: 'TRANSFER_LISTED' },
    });
    await waitFor(() => {
      expect(updateStatusSpy).toHaveBeenCalledWith('save-1', ownPlayer.id, {
        transferStatus: 'TRANSFER_LISTED',
      });
    });
  });

  it('lazily hydrates transfersHub in InboxPage to render Open Contract Talks for CONTRACT_STAGE offers', async () => {
    const world = generateStarterWorld(15, 2025);
    const club = world.clubs[0];
    const contractStageMsg = {
      id: 'msg-offer-contract',
      date: '2025-08-20',
      category: 'TRANSFER' as const,
      subject: 'Offer Accepted: Target Striker',
      body: 'Selling club accepted your bid. Proceed to personal terms.',
      sender: 'Director of Football',
      read: true,
      relatedPlayerId: 'player-target',
      relatedOfferId: 'offer-stage-1',
    };

    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard: {
        saveId: 'save-1',
        managerName: 'Enzo',
        seasonYear: 2025,
        currentDate: '2025-08-20',
        currency: 'USD',
        language: 'EN',
        club,
        nextFixture: null,
        standingSummary: null,
        unreadInboxCount: 0,
        unreadMandatoryCount: 0,
        seasonComplete: false,
        squadSummary: { total: 26, available: 26, injured: 0, suspended: 0 },
        tactic: {} as never,
      },
      inboxMessages: [contractStageMsg],
      transfersHub: null,
    });

    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [contractStageMsg],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });
    const getHubSpy = vi.spyOn(apiClient, 'getTransfersHub').mockResolvedValue({
      userClubId: club.id,
      seasonYear: 2025,
      currentDate: '2025-08-20',
      transferWindow: {
        nationCode: 'ENG',
        isOpen: true,
        windowName: 'SUMMER',
        openDate: '2025-07-01',
        closeDate: '2025-08-31',
        nextOpenDate: '2026-01-01',
        daysRemaining: 11,
        isDeadlineDay: false,
      },
      ffp: {
        status: 'COMPLIANT',
        seasonIncomeUsd: 50_000_000,
        seasonExpenseUsd: 20_000_000,
        seasonNetUsd: 30_000_000,
        maxAllowedLossUsd: 35_000_000,
        projectedBreachUsd: 0,
        wageToRevenueRatio: 0.4,
        balanceUsd: 180_000_000,
        summaryMessage: 'FFP Compliant',
      },
      finances: {
        balanceUsd: 180_000_000,
        transferBudgetUsd: 120_000_000,
        reservedTransferBudgetUsd: 25_000_000,
        availableTransferBudgetUsd: 95_000_000,
        wageBudgetWeeklyUsd: 3_000_000,
        committedWeeklyWagesUsd: 2_000_000,
        availableWeeklyWagesUsd: 1_000_000,
      },
      outgoingOffers: [
        {
          id: 'offer-stage-1',
          fromClubId: club.id,
          toClubId: 'club-seller',
          playerId: 'player-target',
          playerName: 'Target Striker',
          playerShortName: 'T. Striker',
          playerPosition: 'ST',
          playerAge: 23,
          playerCa: 155,
          fromClubName: club.name,
          toClubName: 'Seller FC',
          offerType: 'PERMANENT',
          upfrontFeeUsd: 25_000_000,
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
          patience: 3,
          lastActor: 'AI',
          negotiationLog: [],
          expiresDate: '2025-08-27',
          createdDate: '2025-08-19',
        },
      ],
      incomingOffers: [],
      contractNegotiations: [],
      activeLoans: [],
      pendingTransfers: [],
      shortlist: [],
      transferHistory: [],
      expiringSquadPlayers: [],
      activeTransferAlertsCount: 1,
    });

    render(<InboxPage />);
    fireEvent.click(screen.getByText('Offer Accepted: Target Striker'));

    await waitFor(() => {
      expect(getHubSpy).toHaveBeenCalledWith('save-1');
      expect(screen.getByRole('button', { name: /open contract talks/i })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^accept$/i })).toBeNull();
    });
  });

  it('lazily hydrates shortlistIds in PlayerProfilePage and reverts localTransferStatus on API failure', async () => {
    const world = generateStarterWorld(16, 2025);
    const userClub = world.clubs[0];
    const rivalClub = world.clubs[1];
    const ownPlayer: Player = {
      ...world.players.find((p) => p.clubId === userClub.id)!,
      transferStatus: 'NONE',
    };
    const rivalPlayer = world.players.find((p) => p.clubId === rivalClub.id)!;

    useGameStore.setState({
      activeSaveId: 'save-1',
      dashboard: {
        saveId: 'save-1',
        managerName: 'Gaffer',
        seasonYear: 2025,
        currentDate: '2025-08-20',
        currency: 'USD',
        language: 'EN',
        club: userClub,
        nextFixture: null,
        standingSummary: null,
        unreadInboxCount: 0,
        unreadMandatoryCount: 0,
        seasonComplete: false,
        squadSummary: { total: 26, available: 26, injured: 0, suspended: 0 },
        tactic: {} as never,
      },
      transfersHub: null,
      shortlistIds: [],
    });

    const getHubSpy = vi.spyOn(apiClient, 'getTransfersHub').mockResolvedValue({
      userClubId: userClub.id,
      seasonYear: 2025,
      currentDate: '2025-08-20',
      transferWindow: {
        nationCode: 'ENG',
        isOpen: true,
        windowName: 'SUMMER',
        openDate: '2025-07-01',
        closeDate: '2025-08-31',
        nextOpenDate: '2026-01-01',
        daysRemaining: 11,
        isDeadlineDay: false,
      },
      ffp: {
        status: 'COMPLIANT',
        seasonIncomeUsd: 50_000_000,
        seasonExpenseUsd: 20_000_000,
        seasonNetUsd: 30_000_000,
        maxAllowedLossUsd: 35_000_000,
        projectedBreachUsd: 0,
        wageToRevenueRatio: 0.4,
        balanceUsd: 180_000_000,
        summaryMessage: 'FFP Compliant',
      },
      finances: {
        balanceUsd: 180_000_000,
        transferBudgetUsd: 120_000_000,
        reservedTransferBudgetUsd: 0,
        availableTransferBudgetUsd: 120_000_000,
        wageBudgetWeeklyUsd: 3_000_000,
        committedWeeklyWagesUsd: 2_000_000,
        availableWeeklyWagesUsd: 1_000_000,
      },
      outgoingOffers: [],
      incomingOffers: [],
      contractNegotiations: [],
      activeLoans: [],
      pendingTransfers: [],
      shortlist: [
        {
          clubId: userClub.id,
          playerId: rivalPlayer.id,
          addedDate: '2025-08-18',
          player: rivalPlayer,
          clubName: rivalClub.name,
          isFreeAgent: false,
          isBosmanEligible: false,
          valuation: null,
        },
      ],
      transferHistory: [],
      expiringSquadPlayers: [],
      activeTransferAlertsCount: 0,
    });

    const { rerender } = render(<PlayerProfilePage player={rivalPlayer} club={rivalClub} />);

    await waitFor(() => {
      expect(getHubSpy).toHaveBeenCalledWith('save-1');
      const shortlistBtn = screen.getByRole('button', { name: /shortlisted/i });
      expect(shortlistBtn).toHaveAttribute('aria-pressed', 'true');
    });

    vi.spyOn(apiClient, 'updatePlayerTransferStatus').mockRejectedValue(
      new ApiError(400, 'Cannot update transfer status right now.'),
    );

    rerender(<PlayerProfilePage player={ownPlayer} club={userClub} />);
    const statusSelect = screen.getByLabelText(/transfer status/i) as HTMLSelectElement;
    expect(statusSelect.value).toBe('NONE');

    fireEvent.change(statusSelect, { target: { value: 'TRANSFER_LISTED' } });
    await waitFor(() => {
      expect(statusSelect.value).toBe('NONE');
    });

    fireEvent.click(screen.getByRole('button', { name: /offer to clubs/i }));
    await waitFor(() => {
      expect(statusSelect.value).toBe('NONE');
    });
  });

  it('invalidates cached transfersHub/financesSummary on continue & match completion and resets M2 state on checkpoint restore', async () => {
    const world = generateStarterWorld(17, 2025);
    const club = world.clubs[0];
    const fakeHub = {
      userClubId: club.id,
      shortlist: [],
    } as never;
    const fakeFinances = {
      clubId: club.id,
    } as never;
    const fakeDashboard = {
      saveId: 'save-1',
      managerName: 'Gaffer',
      seasonYear: 2025,
      currentDate: '2025-08-15',
      currency: 'USD' as const,
      language: 'EN' as const,
      club,
      nextFixture: null,
      standingSummary: null,
      unreadInboxCount: 0,
      unreadMandatoryCount: 0,
      seasonComplete: false,
      squadSummary: { total: 26, available: 26, injured: 0, suspended: 0 },
      tactic: {} as never,
    };

    vi.spyOn(apiClient, 'continueGame').mockResolvedValue({
      currentDate: '2025-08-18',
      seasonYear: 2025,
      daysAdvanced: 3,
      stopReason: 'NONE',
      rolledOver: false,
      resolvedFixturesCount: 0,
      resolvedFixtures: [],
      newInboxItems: [],
      nextFixture: null,
      unreadInboxCount: 0,
    });
    vi.spyOn(apiClient, 'getDashboard').mockResolvedValue(fakeDashboard);
    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });
    vi.spyOn(apiClient, 'getSquad').mockResolvedValue({
      clubId: club.id,
      club,
      players: [],
      tactic: {} as never,
    });
    vi.spyOn(apiClient, 'getCompetitions').mockResolvedValue({
      nations: [],
      leagues: [],
      userClubId: club.id,
      userLeagueId: null,
    });
    vi.spyOn(apiClient, 'restoreCheckpoint').mockResolvedValue({
      ok: true,
      saveId: 'save-1',
      checkpointId: 'cp-1',
      currentDate: '2025-08-10',
      seasonYear: 2025,
    });
    vi.spyOn(apiClient, 'listSaves').mockResolvedValue({ saves: [] });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [] });

    // 1. continueGame on inbox invalidates transfersHub & financesSummary
    useGameStore.setState({
      activeSaveId: 'save-1',
      activeTab: 'inbox',
      dashboard: fakeDashboard,
      transfersHub: fakeHub,
      financesSummary: fakeFinances,
    });
    await useGameStore.getState().continueGame();
    expect(useGameStore.getState().transfersHub).toBeNull();
    expect(useGameStore.getState().financesSummary).toBeNull();

    // 2. completeMatchAndReturnToInbox invalidates transfersHub & financesSummary
    useGameStore.setState({
      activeSaveId: 'save-1',
      activeTab: 'match',
      transfersHub: fakeHub,
      financesSummary: fakeFinances,
    });
    await useGameStore.getState().completeMatchAndReturnToInbox();
    expect(useGameStore.getState().transfersHub).toBeNull();
    expect(useGameStore.getState().financesSummary).toBeNull();

    // 3. restoreCheckpointAndRefresh clears shortlistIds & open modals in addition to hub/finances
    useGameStore.setState({
      activeSaveId: 'save-1',
      activeTab: 'inbox',
      transfersHub: fakeHub,
      financesSummary: fakeFinances,
      shortlistIds: ['player-99'],
      transferModalTarget: { playerId: 'player-99' },
      contractModalTarget: { playerId: 'player-99', negotiationType: 'RENEWAL' },
    });
    await useGameStore.getState().restoreCheckpointAndRefresh('save-1', 'cp-1');
    expect(useGameStore.getState().transfersHub).toBeNull();
    expect(useGameStore.getState().financesSummary).toBeNull();
    expect(useGameStore.getState().shortlistIds).toEqual([]);
    expect(useGameStore.getState().transferModalTarget).toBeNull();
    expect(useGameStore.getState().contractModalTarget).toBeNull();
  });
});
