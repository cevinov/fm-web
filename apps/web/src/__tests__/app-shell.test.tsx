import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AppShell } from '../components/layout/AppShell.js';
import { LoginPage } from '../pages/LoginPage.js';
import { SaveManagerPage } from '../pages/SaveManagerPage.js';
import { InboxPage } from '../pages/InboxPage.js';
import { CompetitionsPage } from '../pages/CompetitionsPage.js';
import { DataGuidePage } from '../pages/DataGuidePage.js';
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
