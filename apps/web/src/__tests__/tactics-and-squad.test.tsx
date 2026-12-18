import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { generateStarterWorld, createDefaultTactic, POSITION_CODES, type Player } from '@fm-web/engine';
import { TacticsPage } from '../pages/TacticsPage.js';
import { SquadPage } from '../pages/SquadPage.js';
import { PlayerProfilePage } from '../pages/PlayerProfilePage.js';
import { App } from '../App.js';
import { apiClient, type DashboardPayload, type SaveSummary } from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';

function getClubFixtureData() {
  const world = generateStarterWorld(9, 2025);
  const club = world.clubs[0];
  const squad = world.players.filter((p) => p.clubId === club.id);
  const tactic = createDefaultTactic(club.id, squad, '4-3-3');
  return { world, club, squad, tactic };
}

describe('TacticsPage', () => {
  it('allows switching formation preset and mentality and saves updated tactic', () => {
    const { squad, tactic } = getClubFixtureData();
    const onSave = vi.fn();

    render(<TacticsPage squad={squad} initialTactic={tactic} onSaveTactic={onSave} />);
    fireEvent.change(screen.getByLabelText(/formation/i), { target: { value: '4-2-3-1' } });
    fireEvent.change(screen.getByLabelText(/mentality/i), { target: { value: 'ATTACKING' } });
    fireEvent.click(screen.getByRole('button', { name: /save tactics/i }));

    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0];
    expect(saved.formation).toBe('4-2-3-1');
    expect(saved.mentality).toBe('ATTACKING');
    expect(saved.slots).toHaveLength(11);
    const slotIndices = saved.slots.map((s: { slotIndex: number }) => s.slotIndex);
    expect(new Set(slotIndices).size).toBe(11);
    const allPickedIds = [...saved.slots.map((s: { playerId: string }) => s.playerId), ...saved.benchIds];
    expect(new Set(allPickedIds).size).toBe(allPickedIds.length);
  });

  it('swaps starter with bench player, updates role/duty & team instructions, and warns on injured starter', () => {
    const { squad, tactic } = getClubFixtureData();
    const injuredSquad: Player[] = squad.map((p) =>
      p.id === tactic.slots[9].playerId
        ? { ...p, injuryDaysRemaining: 14, injuryType: 'Hamstring Strain' }
        : p,
    );
    const onSave = vi.fn();

    render(<TacticsPage squad={injuredSquad} initialTactic={tactic} onSaveTactic={onSave} />);

    // Warning shown for injured player in starting XI
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/unavailable|injured/i);

    // Click Auto-Pick Best Fit XI to resolve unavailable starter
    fireEvent.click(screen.getByRole('button', { name: /auto-pick best fit xi/i }));
    expect(screen.queryByRole('alert')).toBeNull();

    // Swap slot 9 with bench slot 0 via click-to-swap
    const starterSlot9 = screen.getByTestId('pitch-slot-9');
    const starterBeforeId = starterSlot9.getAttribute('data-player-id');
    const benchSlot0 = screen.getByTestId('bench-slot-0');
    const benchBeforeId = benchSlot0.getAttribute('data-player-id');

    fireEvent.click(starterSlot9);
    fireEvent.click(benchSlot0);

    expect(screen.getByTestId('pitch-slot-9').getAttribute('data-player-id')).toBe(benchBeforeId);
    expect(screen.getByTestId('bench-slot-0').getAttribute('data-player-id')).toBe(starterBeforeId);

    // Select pitch slot 6 (MC) and adjust role & duty
    fireEvent.click(screen.getByTestId('inspect-slot-6'));
    fireEvent.change(screen.getByLabelText(/slot role/i), { target: { value: 'MEZZALA' } });
    fireEvent.change(screen.getByLabelText(/slot duty/i), { target: { value: 'ATTACK' } });

    // Adjust team instruction in In-Possession & Out-of-Possession tabs
    fireEvent.change(screen.getByLabelText(/passing directness/i), { target: { value: 'SHORTER' } });
    fireEvent.click(screen.getByRole('button', { name: /out of possession/i }));
    fireEvent.change(screen.getByLabelText(/pressing intensity/i), {
      target: { value: 'MORE_OFTEN' },
    });

    // Drag-and-drop swap between two pitch slots (slot 2 and slot 3)
    const slot2 = screen.getByTestId('pitch-slot-2');
    const slot3 = screen.getByTestId('pitch-slot-3');
    const slot2IdBefore = slot2.getAttribute('data-player-id');
    const slot3IdBefore = slot3.getAttribute('data-player-id');
    fireEvent.dragStart(slot2);
    fireEvent.dragOver(slot3);
    fireEvent.drop(slot3);
    expect(screen.getByTestId('pitch-slot-2').getAttribute('data-player-id')).toBe(slot3IdBefore);
    expect(screen.getByTestId('pitch-slot-3').getAttribute('data-player-id')).toBe(slot2IdBefore);

    fireEvent.click(screen.getByRole('button', { name: /save tactics/i }));
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0];
    expect(saved.slots[9].playerId).toBe(benchBeforeId);
    expect(saved.benchIds[0]).toBe(starterBeforeId);
    expect(saved.slots[2].playerId).toBe(slot3IdBefore);
    expect(saved.slots[3].playerId).toBe(slot2IdBefore);
    expect(saved.slots[6].role).toBe('MEZZALA');
    expect(saved.slots[6].duty).toBe('ATTACK');
    expect(saved.instructions.passingDirectness).toBe('SHORTER');
    expect(saved.instructions.pressingIntensity).toBe('MORE_OFTEN');
  });

  it('cycles through all 6 formation presets cleanly without duplicate slotIndex values', () => {
    const { squad, tactic } = getClubFixtureData();
    const onSave = vi.fn();
    render(<TacticsPage squad={squad} initialTactic={tactic} onSaveTactic={onSave} />);

    const formations = ['4-2-3-1', '4-4-2', '3-5-2', '3-4-2-1', '5-3-2', '4-3-3'] as const;
    for (const f of formations) {
      fireEvent.change(screen.getByLabelText(/formation/i), { target: { value: f } });
    }
    fireEvent.click(screen.getByRole('button', { name: /save tactics/i }));
    const saved = onSave.mock.calls[0][0];
    expect(saved.slots.map((s: { slotIndex: number }) => s.slotIndex)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });
});

describe('SquadPage', () => {
  it('renders squad table with preset views, position filters, search, and sorting', () => {
    const { club, squad, tactic } = getClubFixtureData();
    const onSelectPlayer = vi.fn();

    render(
      <SquadPage
        players={squad}
        tactic={tactic}
        club={club}
        onSelectPlayer={onSelectPlayer}
      />,
    );

    // All 26 players render cleanly even in jsdom
    const firstPlayer = squad[0];
    expect(screen.getByText(firstPlayer.name)).toBeTruthy();

    // Switch preset views
    fireEvent.click(screen.getByRole('button', { name: /fitness & morale/i }));
    expect(screen.getByText(/fatigue/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /key attributes/i }));
    expect(screen.getByText(/pas/i)).toBeTruthy();
    expect(screen.getByText(/vis/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /season stats/i }));
    expect(screen.getByText(/avg rtg/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    // Filter by GK
    fireEvent.click(screen.getByRole('button', { name: /^gk$/i }));
    const gks = squad.filter((p) => p.primaryPosition === 'GK');
    const strikers = squad.filter((p) => p.primaryPosition === 'ST');
    expect(screen.getByText(gks[0].name)).toBeTruthy();
    expect(screen.queryByText(strikers[0].name)).toBeNull();

    // Reset to All and search by name
    fireEvent.click(screen.getByRole('button', { name: /^all$/i }));
    fireEvent.change(screen.getByLabelText(/search squad/i), {
      target: { value: strikers[0].name },
    });
    expect(screen.getByText(strikers[0].name)).toBeTruthy();
    expect(screen.queryByText(gks[0].name)).toBeNull();

    // Clear search and test sorting by Age header (descending first, then ascending)
    fireEvent.change(screen.getByLabelText(/search squad/i), { target: { value: '' } });
    const ageHeader = screen.getByRole('button', { name: /sort by age/i });
    fireEvent.click(ageHeader);
    const rowsDesc = screen.getAllByTestId(/^squad-row-/);
    expect(Number(rowsDesc[0].getAttribute('data-age'))).toBeGreaterThanOrEqual(
      Number(rowsDesc[rowsDesc.length - 1].getAttribute('data-age')),
    );
    fireEvent.click(ageHeader);
    const rowsAsc = screen.getAllByTestId(/^squad-row-/);
    expect(Number(rowsAsc[0].getAttribute('data-age'))).toBeLessThanOrEqual(
      Number(rowsAsc[rowsAsc.length - 1].getAttribute('data-age')),
    );

    // Clicking a player triggers onSelectPlayer
    fireEvent.click(screen.getByRole('button', { name: new RegExp(firstPlayer.name, 'i') }));
    expect(onSelectPlayer).toHaveBeenCalledWith(expect.objectContaining({ id: firstPlayer.id }));
  });
});

describe('PlayerProfilePage', () => {
  it('renders all 46 attributes with FM tier colors, role key highlighting, and 14-position pitch diagram', () => {
    const { club, squad } = getClubFixtureData();
    const striker: Player = {
      ...squad.find((p) => p.primaryPosition === 'ST')!,
      injuryDaysRemaining: 9,
      injuryType: 'Ankle Sprain',
      technical: {
        ...squad[0].technical,
        finishing: 18,
        dribbling: 14,
        corners: 8,
        longThrows: 3,
      },
    };
    const onBack = vi.fn();

    render(<PlayerProfilePage player={striker} club={club} onBack={onBack} />);

    expect(screen.getByText(striker.name)).toBeTruthy();
    expect(screen.getByText(/ankle sprain/i)).toBeTruthy();

    // All 46 visible attribute cells rendered
    const attrNodes = screen.getAllByTestId(/^attr-/);
    expect(attrNodes).toHaveLength(46);

    // Exact FM tier classes verified
    expect(screen.getByTestId('attr-technical-finishing')).toHaveClass('fm-attr-elite');
    expect(screen.getByTestId('attr-technical-dribbling')).toHaveClass('fm-attr-good');
    expect(screen.getByTestId('attr-technical-corners')).toHaveClass('fm-attr-mid');
    expect(screen.getByTestId('attr-technical-longThrows')).toHaveClass('fm-attr-low');

    // Role highlighting dropdown
    fireEvent.change(screen.getByLabelText(/highlight role/i), {
      target: { value: 'ADVANCED_FORWARD' },
    });
    expect(screen.getByTestId('attribute-row-technical-finishing')).toHaveAttribute(
      'data-role-highlight',
      'key',
    );
    expect(screen.getByTestId('attribute-row-technical-heading')).toHaveAttribute(
      'data-role-highlight',
      'secondary',
    );

    // 14-position familiarity diagram
    const posContainer = screen.getByTestId('position-pitch-diagram');
    for (const pos of POSITION_CODES) {
      expect(within(posContainer).getByTestId(`pos-badge-${pos}`)).toBeTruthy();
    }

    fireEvent.click(screen.getByRole('button', { name: /back to squad/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('defaults GK profiles to Sweeper Keeper highlighting with Goalkeeping primary card and 46 total attributes', () => {
    const { club, squad } = getClubFixtureData();
    const gk = squad.find((p) => p.primaryPosition === 'GK')!;

    render(<PlayerProfilePage player={gk} club={club} />);
    expect(screen.getAllByTestId(/^attr-/)).toHaveLength(46);
    expect(screen.getByTestId('attribute-row-gk-reflexes')).toHaveAttribute(
      'data-role-highlight',
      'key',
    );
    expect(screen.getByTestId('attribute-row-gk-handling')).toHaveAttribute(
      'data-role-highlight',
      'key',
    );
  });
});

describe('App Squad & Tactics Navigation Integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
  });

  it('loads squad in App, opens PlayerProfilePage on click, and saves tactics via PUT endpoint', async () => {
    const { club, squad, tactic } = getClubFixtureData();
    const saveSummary: SaveSummary = {
      id: 'save-fm1',
      name: 'Career One',
      managerName: 'Gaffer',
      userClubId: club.id,
      clubName: club.name,
      seasonYear: 2025,
      currentDate: '2025-08-10',
      packId: null,
      packName: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      lastPlayedAt: Date.now(),
    };
    const dashboard: DashboardPayload = {
      saveId: 'save-fm1',
      managerName: 'Gaffer',
      seasonYear: 2025,
      currentDate: '2025-08-10',
      currency: 'USD',
      language: 'EN',
      club,
      nextFixture: null,
      standingSummary: null,
      unreadInboxCount: 0,
      unreadMandatoryCount: 0,
      seasonComplete: false,
      squadSummary: { total: squad.length, available: squad.length, injured: 0, suspended: 0 },
      tactic,
    };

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
      saves: [saveSummary],
      activeSaveId: 'save-fm1',
      showSaveManager: false,
      activeTab: 'inbox',
      dashboard,
      inboxMessages: [],
    });

    vi.spyOn(apiClient, 'getAuthStatus').mockResolvedValue({
      needsSetup: false,
      authenticated: true,
      username: 'gaffer',
      currency: 'USD',
      language: 'EN',
    });
    vi.spyOn(apiClient, 'listSaves').mockResolvedValue({ saves: [saveSummary] });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [] });
    vi.spyOn(apiClient, 'getWorldClubs').mockResolvedValue({
      packId: null,
      packName: null,
      seasonYear: 2025,
      nations: [],
      leagues: [],
      clubs: [],
    });
    vi.spyOn(apiClient, 'getDashboard').mockResolvedValue(dashboard);
    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });
    const getSquadSpy = vi.spyOn(apiClient, 'getSquad').mockResolvedValue({
      clubId: club.id,
      club,
      players: squad,
      tactic,
    });
    const saveTacticsSpy = vi
      .spyOn(apiClient, 'saveTactics')
      .mockImplementation(async (_saveId, payload) => ({ tactic: payload }));

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Career One')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /resume/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^squad$/i })).toBeTruthy();
    });

    // Open Squad tab
    fireEvent.click(screen.getByRole('button', { name: /^squad$/i }));
    await waitFor(() => {
      expect(getSquadSpy).toHaveBeenCalledWith('save-fm1', undefined);
      expect(screen.getByText(squad[0].name)).toBeTruthy();
    });

    // Click player to open PlayerProfilePage
    fireEvent.click(screen.getByRole('button', { name: new RegExp(squad[0].name, 'i') }));
    await waitFor(() => {
      expect(screen.getByTestId('position-pitch-diagram')).toBeTruthy();
    });

    // Switch to Tactics tab and save updated tactic
    fireEvent.click(screen.getByRole('button', { name: /^tactics$/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/formation/i)).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText(/formation/i), { target: { value: '4-4-2' } });
    fireEvent.click(screen.getByRole('button', { name: /save tactics/i }));

    await waitFor(() => {
      expect(saveTacticsSpy).toHaveBeenCalledWith(
        'save-fm1',
        expect.objectContaining({ formation: '4-4-2' }),
      );
    });
  });
});
