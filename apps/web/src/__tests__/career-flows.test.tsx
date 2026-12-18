import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DEFAULT_TEAM_INSTRUCTIONS } from '@fm-web/engine';
import { App } from '../App.js';
import { InboxPage } from '../pages/InboxPage.js';
import { SaveManagerPage } from '../pages/SaveManagerPage.js';
import { PackManagerPanel } from '../components/saves/PackManagerPanel.js';
import { useGameStore } from '../store/gameStore.js';
import { apiClient, type DashboardPayload, type PackMeta, type SaveSummary } from '../api/client.js';

function makeSave(overrides: Partial<SaveSummary> = {}): SaveSummary {
  return {
    id: 'save-eng1',
    name: 'Blues Career',
    managerName: 'Enzo',
    userClubId: 'club-eng-t1-01',
    clubName: 'West London Blues',
    seasonYear: 2025,
    currentDate: '2025-08-12',
    packId: null,
    packName: null,
    createdAt: Date.now() - 10_000,
    updatedAt: Date.now() - 5_000,
    lastPlayedAt: Date.now() - 1_000,
    ...overrides,
  };
}

function makeDashboard(overrides: Partial<DashboardPayload> = {}): DashboardPayload {
  return {
    saveId: 'save-eng1',
    managerName: 'Enzo',
    seasonYear: 2025,
    currentDate: '2025-08-12',
    currency: 'USD',
    language: 'EN',
    club: {
      id: 'club-eng-t1-01',
      slotKey: 'eng-t1-01',
      name: 'West London Blues',
      shortName: 'WLB',
      nationId: 'nat-eng',
      leagueId: 'league-eng-t1',
      isOuterWorld: false,
      primaryColor: '#034694',
      secondaryColor: '#FFFFFF',
      reputation: 88,
      stadiumName: 'Bridge Arena',
      stadiumCapacity: 40300,
      balanceUsd: 160_000_000,
      transferBudgetUsd: 110_000_000,
      wageBudgetWeeklyUsd: 3_000_000,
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
        scouting: 16,
        youthDev: 17,
      },
    },
    nextFixture: {
      id: 'fix-1',
      leagueId: 'league-eng-t1',
      seasonYear: 2025,
      round: 1,
      date: '2025-08-16',
      homeClubId: 'club-eng-t1-01',
      awayClubId: 'club-eng-t1-02',
      homeClubName: 'West London Blues',
      awayClubName: 'North London Red',
      homeShortName: 'WLB',
      awayShortName: 'NLR',
      status: 'SCHEDULED',
      homeGoals: null,
      awayGoals: null,
    },
    standingSummary: null,
    unreadInboxCount: 1,
    unreadMandatoryCount: 0,
    seasonComplete: false,
    squadSummary: { total: 26, available: 25, injured: 1, suspended: 0 },
    tactic: {
      id: 'tac-1',
      clubId: 'club-eng-t1-01',
      name: '4-2-3-1 Control',
      formation: '4-2-3-1',
      mentality: 'POSITIVE',
      instructions: { ...DEFAULT_TEAM_INSTRUCTIONS },
      slots: [],
      benchIds: [],
      familiarity: 80,
    },
    ...overrides,
  };
}

describe('Career Creation, Checkpoints & App Shell Flow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
  });

  it('filters clubs by nation & division and launches a new career save', async () => {
    useGameStore.setState({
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
      saves: [],
      packs: [],
    });

    vi.spyOn(apiClient, 'getWorldClubs').mockResolvedValue({
      packId: null,
      packName: null,
      seasonYear: 2025,
      nations: [
        { id: 'nat-eng', code: 'ENG', name: 'England', reputation: 95 },
        { id: 'nat-esp', code: 'ESP', name: 'Spain', reputation: 92 },
      ],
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
        {
          id: 'league-esp-t2',
          slotKey: 'esp-t2',
          nationId: 'nat-esp',
          name: 'Spanish Segunda',
          tier: 2,
          teamCount: 22,
          promotionSpots: 2,
          promotionPlayoffSpots: 4,
          relegationSpots: 4,
          relegationPlayoffSpots: 0,
          reputation: 74,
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
          transferBudgetUsd: 120_000_000,
          wageBudgetWeeklyUsd: 3_000_000,
          squadSize: 26,
        },
        {
          id: 'club-esp-t2-01',
          slotKey: 'esp-t2-01',
          name: 'Granada Red',
          shortName: 'GRN',
          nationId: 'nat-esp',
          leagueId: 'league-esp-t2',
          primaryColor: '#C8102E',
          secondaryColor: '#FFFFFF',
          reputation: 72,
          stadiumName: 'Los Carmenes',
          stadiumCapacity: 19336,
          transferBudgetUsd: 6_500_000,
          wageBudgetWeeklyUsd: 210_000,
          squadSize: 25,
        },
      ],
    });

    const newSave = makeSave({
      id: 'save-esp2',
      name: 'Granada Promotion Run',
      managerName: 'Carlos',
      clubName: 'Granada Red',
      userClubId: 'club-esp-t2-01',
    });
    const createSpy = vi.spyOn(apiClient, 'createSave').mockResolvedValue({
      saveId: newSave.id,
      save: newSave,
    });
    vi.spyOn(apiClient, 'listSaves').mockResolvedValue({ saves: [newSave] });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [] });
    vi.spyOn(apiClient, 'getDashboard').mockResolvedValue(
      makeDashboard({ saveId: newSave.id, managerName: 'Carlos' }),
    );
    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });

    render(<SaveManagerPage />);

    await waitFor(() => {
      expect(screen.getByText('West London Blues')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Spain' }));
    fireEvent.click(screen.getByRole('button', { name: '2nd Division' }));

    await waitFor(() => {
      expect(screen.getAllByText('Granada Red').length).toBeGreaterThan(0);
      expect(screen.getByText('$6.5M')).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText(/manager name/i), { target: { value: 'Carlos' } });
    fireEvent.change(screen.getByLabelText(/save name/i), {
      target: { value: 'Granada Promotion Run' },
    });
    fireEvent.click(screen.getByRole('button', { name: /launch career/i }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({
        name: 'Granada Promotion Run',
        managerName: 'Carlos',
        clubSlotKey: 'esp-t2-01',
        packId: null,
        seasonYear: 2025,
      });
    });
  });

  it('creates & restores checkpoints and deletes saves after confirmation', async () => {
    const save = makeSave();
    useGameStore.setState({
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
      saves: [save],
      packs: [],
    });

    vi.spyOn(apiClient, 'getWorldClubs').mockResolvedValue({
      packId: null,
      packName: null,
      seasonYear: 2025,
      nations: [],
      leagues: [],
      clubs: [],
    });
    vi.spyOn(apiClient, 'listCheckpoints').mockResolvedValue({
      checkpoints: [
        {
          id: 'manual-1',
          saveId: save.id,
          label: 'Before Derby',
          kind: 'manual',
          createdAt: '2025-08-12T10:00:00Z',
          seq: 1,
          sizeBytes: 245_760,
        },
      ],
    });
    const createCpSpy = vi.spyOn(apiClient, 'createCheckpoint').mockResolvedValue({
      checkpoint: {
        id: 'manual-2',
        saveId: save.id,
        label: 'Test Snapshot',
        kind: 'manual',
        createdAt: '2025-08-12T10:05:00Z',
        seq: 2,
        sizeBytes: 246_000,
      },
    });
    const restoreSpy = vi.spyOn(apiClient, 'restoreCheckpoint').mockResolvedValue({
      ok: true,
      saveId: save.id,
      checkpointId: 'manual-1',
      currentDate: '2025-08-10',
      seasonYear: 2025,
    });
    vi.spyOn(apiClient, 'listSaves').mockResolvedValue({ saves: [save] });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [] });
    const deleteSaveSpy = vi.spyOn(apiClient, 'deleteSave').mockResolvedValue({
      ok: true,
      saveId: save.id,
    });

    render(<SaveManagerPage />);

    fireEvent.click(screen.getByRole('button', { name: /checkpoints/i }));
    await waitFor(() => {
      expect(screen.getByText('Before Derby')).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText(/checkpoint label/i), {
      target: { value: 'Test Snapshot' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create checkpoint/i }));
    await waitFor(() => {
      expect(createCpSpy).toHaveBeenCalledWith(save.id, {
        label: 'Test Snapshot',
        kind: 'manual',
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /restore/i }));
    await waitFor(() => {
      expect(restoreSpy).toHaveBeenCalledWith(save.id, 'manual-1');
    });

    fireEvent.click(screen.getByRole('button', { name: /delete save blues career/i }));
    fireEvent.click(screen.getByRole('button', { name: /^confirm$/i }));
    await waitFor(() => {
      expect(deleteSaveSpy).toHaveBeenCalledWith(save.id);
    });
  });

  it('advances via App Continue button and switches to Go to Match on matchday', async () => {
    const save = makeSave();
    const matchdayDash = makeDashboard({
      currentDate: '2025-08-16',
      nextFixture: {
        id: 'fix-1',
        leagueId: 'league-eng-t1',
        seasonYear: 2025,
        round: 1,
        date: '2025-08-16',
        homeClubId: 'club-eng-t1-01',
        awayClubId: 'club-eng-t1-02',
        homeClubName: 'West London Blues',
        awayClubName: 'North London Red',
        homeShortName: 'WLB',
        awayShortName: 'NLR',
        status: 'SCHEDULED',
        homeGoals: null,
        awayGoals: null,
      },
    });

    vi.spyOn(apiClient, 'getAuthStatus').mockResolvedValue({
      needsSetup: false,
      authenticated: true,
      username: 'boss',
      currency: 'USD',
      language: 'EN',
    });
    vi.spyOn(apiClient, 'listSaves').mockResolvedValue({ saves: [save] });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [] });
    vi.spyOn(apiClient, 'getWorldClubs').mockResolvedValue({
      packId: null,
      packName: null,
      seasonYear: 2025,
      nations: [],
      leagues: [],
      clubs: [],
    });
    const dashSpy = vi
      .spyOn(apiClient, 'getDashboard')
      .mockResolvedValueOnce(makeDashboard())
      .mockResolvedValueOnce(matchdayDash);
    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });
    const continueSpy = vi.spyOn(apiClient, 'continueGame').mockResolvedValue({
      currentDate: '2025-08-16',
      seasonYear: 2025,
      daysAdvanced: 4,
      stopReason: 'USER_MATCH',
      rolledOver: false,
      resolvedFixturesCount: 9,
      resolvedFixtures: [],
      newInboxItems: [],
      nextFixture: matchdayDash.nextFixture,
      unreadInboxCount: 0,
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Blues Career')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /resume/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^continue$/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));

    await waitFor(() => {
      expect(continueSpy).toHaveBeenCalledWith(save.id, 7);
      expect(dashSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('button', { name: /go to match/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /go to match/i }));
    await waitFor(() => {
      expect(screen.getByText(/matchday broadcast center/i)).toBeTruthy();
    });
  });

  it('keeps the selected message readable in InboxPage when unread-only filter is enabled', async () => {
    const unreadMsg = {
      id: 'msg-unread-1',
      date: '2025-08-12',
      category: 'BOARD' as const,
      subject: 'Transfer Budget Approved',
      body: 'The board has cleared additional USD transfer funds for the upcoming window.',
      sender: 'Club Chairman',
      read: false,
      mandatoryAction: true,
    };

    useGameStore.setState({
      activeSaveId: 'save-eng1',
      dashboard: makeDashboard(),
      inboxMessages: [unreadMsg],
      unreadInboxCount: 1,
      unreadMandatoryCount: 1,
    });

    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [unreadMsg],
      unreadCount: 1,
      unreadMandatoryCount: 1,
    });
    const readSpy = vi.spyOn(apiClient, 'markInboxRead').mockResolvedValue({
      ok: true,
      message: { ...unreadMsg, read: true },
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });

    render(<InboxPage />);

    fireEvent.click(screen.getByLabelText(/unread only/i));
    await waitFor(() => {
      expect(screen.getByText('Transfer Budget Approved')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('Transfer Budget Approved'));

    await waitFor(() => {
      expect(readSpy).toHaveBeenCalledWith('save-eng1', 'msg-unread-1');
      expect(
        screen.getByText(/cleared additional usd transfer funds for the upcoming window/i),
      ).toBeTruthy();
      expect(screen.getByText(/no inbox items match the selected filter/i)).toBeTruthy();
    });
  });

  it('resets selectedPackId and reloads Starter World when the active pack is deleted', async () => {
    const customPack = {
      id: 'pack-custom',
      name: 'Custom Real Pack',
      format: 'fm-pack-v1',
      version: '1.0.0',
      seasonYear: 2025,
      clubCount: 1,
      playerCount: 25,
      warningsCount: 0,
      fileName: 'pack-custom.json',
      createdAt: Date.now(),
    };

    useGameStore.setState({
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
      saves: [],
      packs: [customPack],
    });

    const engNation = { id: 'nat-eng', code: 'ENG', name: 'England', reputation: 95 };
    const engLeague = {
      id: 'league-eng-t1',
      slotKey: 'eng-t1',
      nationId: 'nat-eng',
      name: 'English Premier Division',
      tier: 1 as const,
      teamCount: 20,
      promotionSpots: 0,
      promotionPlayoffSpots: 0,
      relegationSpots: 3,
      relegationPlayoffSpots: 0,
      reputation: 95,
    };

    const worldClubsSpy = vi
      .spyOn(apiClient, 'getWorldClubs')
      .mockImplementation(async (packId) => {
        if (packId === 'pack-custom') {
          return {
            packId: 'pack-custom',
            packName: 'Custom Real Pack',
            seasonYear: 2025,
            nations: [engNation],
            leagues: [engLeague],
            clubs: [
              {
                id: 'club-eng-t1-01',
                slotKey: 'eng-t1-01',
                name: 'Real Chelsea FC',
                shortName: 'CHE',
                nationId: 'nat-eng',
                leagueId: 'league-eng-t1',
                primaryColor: '#034694',
                secondaryColor: '#FFFFFF',
                reputation: 90,
                stadiumName: 'Stamford Bridge',
                stadiumCapacity: 40343,
                transferBudgetUsd: 135_000_000,
                wageBudgetWeeklyUsd: 3_400_000,
                squadSize: 26,
              },
            ],
          };
        }
        return {
          packId: null,
          packName: null,
          seasonYear: 2025,
          nations: [engNation],
          leagues: [engLeague],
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
              transferBudgetUsd: 120_000_000,
              wageBudgetWeeklyUsd: 3_000_000,
              squadSize: 26,
            },
          ],
        };
      });

    const deletePackSpy = vi.spyOn(apiClient, 'deletePack').mockResolvedValue({
      ok: true,
      packId: 'pack-custom',
    });
    const createdSave = makeSave({ id: 'save-starter', name: 'Starter Reset' });
    const createSaveSpy = vi.spyOn(apiClient, 'createSave').mockResolvedValue({
      saveId: createdSave.id,
      save: createdSave,
    });
    vi.spyOn(apiClient, 'listSaves').mockResolvedValue({ saves: [createdSave] });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [] });
    vi.spyOn(apiClient, 'getDashboard').mockResolvedValue(makeDashboard({ saveId: createdSave.id }));
    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });

    render(<SaveManagerPage />);

    await waitFor(() => {
      expect(screen.getAllByText('West London Blues').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: /use in new career/i }));
    await waitFor(() => {
      expect(screen.getAllByText('Real Chelsea FC').length).toBeGreaterThan(0);
      expect((screen.getByLabelText(/database:/i) as HTMLSelectElement).value).toBe('pack-custom');
    });

    fireEvent.click(screen.getByRole('button', { name: /delete pack custom real pack/i }));

    await waitFor(() => {
      expect(deletePackSpy).toHaveBeenCalledWith('pack-custom');
      expect(worldClubsSpy).toHaveBeenLastCalledWith(null);
      expect((screen.getByLabelText(/database:/i) as HTMLSelectElement).value).toBe('');
      expect(screen.getAllByText('West London Blues').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: /launch career/i }));
    await waitFor(() => {
      expect(createSaveSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          packId: null,
          clubSlotKey: 'eng-t1-01',
        }),
      );
    });
  });

  it('saves Kaggle credentials and pulls EA SPORTS FC 27 preset in PackManagerPanel', async () => {
    const getStatusSpy = vi.spyOn(apiClient, 'getKaggleStatus').mockResolvedValue({
      configured: false,
      source: 'none',
      username: null,
    });
    const saveCredsSpy = vi.spyOn(apiClient, 'saveKaggleCredentials').mockResolvedValue({
      configured: true,
      source: 'db',
      username: 'alice',
    });
    const syncedPack: PackMeta = {
      id: 'pack-fc27',
      name: 'EA SPORTS FC 27',
      format: 'eafc-csv',
      version: 'fm-pack-v1',
      seasonYear: 2026,
      clubCount: 198,
      playerCount: 5400,
      warningsCount: 1,
      fileName: 'pack-fc27.json',
      createdAt: Date.now(),
    };
    const syncKaggleSpy = vi.spyOn(apiClient, 'syncKagglePack').mockResolvedValue({
      packId: 'pack-fc27',
      pack: syncedPack,
      warnings: ["Skipped 1400 women's football row(s)."],
      stats: { clubsParsed: 198, playersParsed: 5400, rowsSkipped: 1400 },
      sourceFileName: 'fc27_players.csv',
      availableCsvFiles: ['fc27_players.csv'],
    });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [syncedPack] });
    const onSelect = vi.fn();

    render(
      <PackManagerPanel
        packs={[]}
        selectedPackId={null}
        onSelectPackForNewCareer={onSelect}
      />,
    );

    await waitFor(() => {
      expect(getStatusSpy).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: /kaggle auto-sync/i }));
    fireEvent.change(screen.getByLabelText(/kaggle username/i), { target: { value: 'alice' } });
    fireEvent.change(screen.getByLabelText(/kaggle api key/i), { target: { value: 'k-secret-123' } });
    fireEvent.click(screen.getByRole('button', { name: /save kaggle key/i }));

    await waitFor(() => {
      expect(saveCredsSpy).toHaveBeenCalledWith({ username: 'alice', key: 'k-secret-123' });
      expect(screen.getByText(/connected as/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /ea sports fc 27/i }));
    fireEvent.click(screen.getByRole('button', { name: /pull & import from kaggle/i }));

    await waitFor(() => {
      expect(syncKaggleSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          datasetSlug: 'mikedpad/ea-sports-fc27-player-ratings',
          seasonYear: 2026,
        }),
      );
      expect(onSelect).toHaveBeenCalledWith('pack-fc27');
      expect(screen.getByText(/imported ea sports fc 27/i)).toBeTruthy();
    });
  });
});
