import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Graphics } from 'pixi.js';
import {
  LiveMatchSession,
  createDefaultTactic,
  generateStarterWorld,
  type MatchTickFrame,
} from '@fm-web/engine';
import {
  MatchControlsBar,
  MatchDayPage,
  buildMatchWsUrl,
  type MatchClubMeta,
  type MatchServerMessage,
} from '../pages/MatchDayPage.js';
import {
  computePitchMetrics,
  drawStaticPitch,
  interpolateMatchFrame,
  PitchCanvas,
  resolveTeamKitColors,
} from '../components/match/PitchCanvas.js';
import { remapLiveTacticFormation } from '../components/match/MatchPanels.js';
import { apiClient } from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readonly url: string;
  readyState = 0; // CONNECTING
  sent: Array<Record<string, unknown>> = [];
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  open(): void {
    this.readyState = 1; // OPEN
    this.onopen?.(new Event('open'));
  }

  emitServer(msg: MatchServerMessage): void {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(msg) }));
  }

  dropConnection(): void {
    this.readyState = 3; // CLOSED
    this.onclose?.(new CloseEvent('close', { code: 1006 }));
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(): void {
    this.readyState = 3;
  }
}

function buildTestMatchFixture() {
  const world = generateStarterWorld(14, 2025);
  const homeClub = world.clubs[0];
  const awayClub = world.clubs[1];
  const homeSquad = world.players.filter((p) => p.clubId === homeClub.id);
  const awaySquad = world.players.filter((p) => p.clubId === awayClub.id);
  const homeTactic = createDefaultTactic(homeClub.id, homeSquad, '4-3-3');
  const awayTactic = createDefaultTactic(awayClub.id, awaySquad, '4-2-3-1');

  const session = new LiveMatchSession({
    fixtureId: 'fix-test-1',
    seed: 101,
    homeClub,
    awayClub,
    homeSquad,
    awaySquad,
    homeTactic,
    awayTactic,
    isDerby: true,
  });

  const toMeta = (p: (typeof homeSquad)[number]) => ({
    id: p.id,
    name: p.name,
    shortName: p.shortName,
    shirtNumber: p.shirtNumber,
    primaryPosition: p.primaryPosition,
    condition: p.condition,
    sharpness: p.sharpness,
    morale: p.morale,
    form: p.form,
    injuryDaysRemaining: p.injuryDaysRemaining,
    suspendedMatches: p.suspendedMatches,
  });

  const clubMeta: MatchClubMeta = {
    fixtureId: 'fix-test-1',
    saveId: 'save-test-1',
    userClubId: homeClub.id,
    userSide: 'home',
    date: '2025-08-16',
    leagueId: homeClub.leagueId,
    isDerby: true,
    homeClub: {
      id: homeClub.id,
      name: homeClub.name,
      shortName: homeClub.shortName,
      primaryColor: homeClub.primaryColor,
      secondaryColor: homeClub.secondaryColor,
      stadiumName: homeClub.stadiumName,
    },
    awayClub: {
      id: awayClub.id,
      name: awayClub.name,
      shortName: awayClub.shortName,
      primaryColor: awayClub.primaryColor,
      secondaryColor: awayClub.secondaryColor,
      stadiumName: awayClub.stadiumName,
    },
    homePlayers: homeSquad.map(toMeta),
    awayPlayers: awaySquad.map(toMeta),
  };

  return { session, clubMeta, homeTactic };
}

describe('MatchControlsBar', () => {
  it('emits play/pause, speed, highlight mode, shout, and instantResult commands', () => {
    const onCommand = vi.fn();
    render(
      <MatchControlsBar
        isPlaying={false}
        speed={1}
        highlightMode="key"
        subsRemaining={5}
        windowsRemaining={3}
        onCommand={onCommand}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /play/i }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'play' });

    fireEvent.click(screen.getByRole('button', { name: '4x' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'speed', speed: 4 });

    fireEvent.click(screen.getByRole('button', { name: /instant result/i }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'instantResult' });
  });

  it('toggles pause, switches watch modes, toggles sound, and displays sub allowances', () => {
    const onCommand = vi.fn();
    const onToggleSound = vi.fn();
    render(
      <MatchControlsBar
        isPlaying={true}
        speed={2}
        highlightMode="extended"
        subsRemaining={3}
        windowsRemaining={2}
        soundMuted={true}
        onToggleSound={onToggleSound}
        onCommand={onCommand}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /pause/i }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'pause' });

    fireEvent.click(screen.getByRole('button', { name: 'Full' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'setHighlightMode', mode: 'full' });

    fireEvent.click(screen.getByRole('button', { name: 'Commentary' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'setHighlightMode', mode: 'commentary' });

    fireEvent.click(screen.getByRole('button', { name: /unmute stadium audio/i }));
    expect(onToggleSound).toHaveBeenCalledTimes(1);

    expect(screen.getByText(/subs/i).textContent).toContain('3');
    expect(screen.getByText(/win/i).textContent).toContain('2');
  });
});

describe('PitchCanvas helpers & fallback', () => {
  it('interpolates 10Hz frames smoothly and snaps on multi-tick jumps', () => {
    const { session } = buildTestMatchFixture();
    const f1: MatchTickFrame = session.stepTick();
    const f2: MatchTickFrame = session.stepTick();

    const p0 = f1.players[1];
    const f2Modified: MatchTickFrame = {
      ...f2,
      ball: { ...f2.ball, x: f1.ball.x + 10, y: f1.ball.y + 4, z: 2 },
      players: f2.players.map((p) =>
        p.playerId === p0.playerId ? { ...p, x: p0.x + 4, y: p0.y - 2 } : p,
      ),
    };

    const mid = interpolateMatchFrame(f1, f2Modified, 0.5);
    expect(mid.ball.x).toBeCloseTo(f1.ball.x + 5, 4);
    expect(mid.ball.y).toBeCloseTo(f1.ball.y + 2, 4);
    expect(mid.ball.z).toBeCloseTo((f1.ball.z + 2) / 2, 4);
    const midPlayer = mid.players.find((p) => p.playerId === p0.playerId)!;
    expect(midPlayer.x).toBeCloseTo(p0.x + 2, 4);
    expect(midPlayer.y).toBeCloseTo(p0.y - 1, 4);

    // Jump > 3 ticks snaps cleanly to nextFrame by default, but glides smoothly when allowTurboGlide=true
    const jumped = interpolateMatchFrame(f1, { ...f2Modified, tick: f1.tick + 12 }, 0.25);
    expect(jumped.ball.x).toBe(f2Modified.ball.x);
    const glided = interpolateMatchFrame(f1, { ...f2Modified, tick: f1.tick + 25 }, 0.5, true);
    expect(glided.ball.x).toBeCloseTo(f1.ball.x + 5, 4);
  });

  it('prevents kit color clashes between clubs with similar primary colors', () => {
    const kits = resolveTeamKitColors(
      { name: 'Blue A', shortName: 'BLA', primaryColor: '#034694', secondaryColor: '#FFFFFF' },
      { name: 'Blue B', shortName: 'BLB', primaryColor: '#054496', secondaryColor: '#FDE047' },
    );
    expect(kits.home.fill).toBe(0x034694);
    expect(kits.away.fill).toBe(0xfde047);
  });

  it('renders PitchCanvas cleanly in headless jsdom without crashing', async () => {
    const { session, clubMeta } = buildTestMatchFixture();
    const frame = session.stepTick();
    render(
      <PitchCanvas
        latestFrame={frame}
        homeClub={clubMeta.homeClub}
        awayClub={clubMeta.awayClub}
        events={frame.newEvents}
        isPlaying={false}
        speed={1}
        highlightMode="key"
        phase="FIRST_HALF"
      />,
    );
    expect(screen.getByTestId('pitch-canvas-container')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByTestId('pitch-fallback')).toBeTruthy();
    });
  });

  it('draws static pitch and stamina arcs with beginPath() so all arc paths and bounds stay finite (no NaN vertices)', () => {
    const pitchGfx = new Graphics();
    const netLeftGfx = new Graphics();
    const netRightGfx = new Graphics();
    const metrics = computePitchMetrics(1050, 680);

    drawStaticPitch(pitchGfx, netLeftGfx, netRightGfx, metrics);

    const assertGraphicsFinite = (gfx: Graphics, expectedArcPaths: number) => {
      const bounds = gfx.bounds;
      expect(Number.isFinite(bounds.minX)).toBe(true);
      expect(Number.isFinite(bounds.minY)).toBe(true);
      expect(Number.isFinite(bounds.maxX)).toBe(true);
      expect(Number.isFinite(bounds.maxY)).toBe(true);

      let arcPathCount = 0;
      for (const instr of gfx.context.instructions) {
        if (instr.action !== 'fill' && instr.action !== 'stroke') continue;
        const path = instr.data.path;
        const hasArc = path.instructions.some((p) => p.action === 'arc');
        if (hasArc) {
          arcPathCount++;
          // beginPath() ensures the path begins directly with 'arc' rather than stale moveTo(52.5, 68) or moveTo(undefined, undefined)
          expect(path.instructions[0]?.action).toBe('arc');
        }
        for (const step of path.instructions) {
          for (const val of step.data) {
            if (typeof val === 'number') {
              expect(Number.isFinite(val)).toBe(true);
            } else if (step.action === 'moveTo' || step.action === 'lineTo') {
              throw new Error(`Unexpected non-numeric coordinate in ${step.action}: ${String(val)}`);
            }
          }
        }
        for (const prim of path.shapePath.shapePrimitives) {
          const pts = (prim.shape as { points?: number[] }).points;
          if (pts) {
            for (const coord of pts) {
              expect(Number.isFinite(coord)).toBe(true);
            }
          }
        }
      }
      expect(arcPathCount).toBe(expectedArcPaths);
    };

    // 2 penalty D arcs + 4 corner arcs = 6 independent arc paths
    assertGraphicsFinite(pitchGfx, 6);
    assertGraphicsFinite(netLeftGfx, 0);
    assertGraphicsFinite(netRightGfx, 0);

    // Also verify repeated stamina arc redraws begin cleanly without NaN points
    const staminaGfx = new Graphics();
    staminaGfx.beginPath().arc(0, 0, 12, -Math.PI / 2, Math.PI).stroke({ width: 1.8, color: 0x34d399 });
    staminaGfx.clear();
    staminaGfx.beginPath().arc(0, 0, 12, -Math.PI / 2, Math.PI * 0.5).stroke({ width: 1.8, color: 0xfbbf24 });
    assertGraphicsFinite(staminaGfx, 1);

    pitchGfx.destroy(true);
    netLeftGfx.destroy(true);
    netRightGfx.destroy(true);
    staminaGfx.destroy(true);
  });
});

describe('MatchDayPage Live WebSocket Lifecycle', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('builds protocol-aware WebSocket URLs and handles live match commands, reconnect, and Return to Inbox', async () => {
    const { session, clubMeta, homeTactic } = buildTestMatchFixture();
    const snapshot = session.getSnapshot();

    useGameStore.setState({
      activeSaveId: 'save-test-1',
      activeTab: 'match',
    });

    const dashSpy = vi.spyOn(apiClient, 'getDashboard').mockResolvedValue({} as never);
    const inboxSpy = vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });
    const squadSpy = vi.spyOn(apiClient, 'getSquad').mockResolvedValue({
      clubId: clubMeta.homeClub.id,
      club: {} as never,
      players: [],
      tactic: homeTactic,
    });
    const compSpy = vi.spyOn(apiClient, 'getCompetitions').mockResolvedValue({
      nations: [],
      leagues: [],
      userClubId: clubMeta.homeClub.id,
      userLeagueId: clubMeta.leagueId,
    });

    expect(buildMatchWsUrl('save-test-1', 'fix-test-1')).toContain('/ws/match/save-test-1/fix-test-1');

    render(
      <MatchDayPage
        saveId="save-test-1"
        fixtureId="fix-test-1"
        wsFactory={(url) => new MockWebSocket(url) as unknown as WebSocket}
      />,
    );

    expect(MockWebSocket.instances).toHaveLength(1);
    const ws1 = MockWebSocket.instances[0];

    act(() => {
      ws1.open();
      ws1.emitServer({
        type: 'snapshot',
        snapshot,
        clubMeta,
        isPlaying: false,
        speed: 1,
        highlightMode: 'key',
      });
    });

    expect(screen.getByText(clubMeta.homeClub.name)).toBeTruthy();
    expect(screen.getByText(clubMeta.awayClub.name)).toBeTruthy();
    expect(screen.getByTestId('team-talk-panel')).toBeTruthy();
    expect(screen.getByTestId('momentum-chart')).toBeTruthy();
    expect(screen.getByTestId('match-stats-panel')).toBeTruthy();

    // Pre-match team talk
    fireEvent.click(screen.getByRole('button', { name: /encourage cal/i }));
    expect(ws1.sent).toContainEqual({
      type: 'teamTalk',
      side: 'home',
      phase: 'PRE_MATCH',
      tone: 'ENCOURAGE',
    });

    act(() => {
      ws1.emitServer({ type: 'commandResult', commandType: 'teamTalk', ok: true });
    });
    expect(screen.queryByTestId('team-talk-panel')).toBeNull();

    // Touchline shout
    fireEvent.click(screen.getByRole('button', { name: 'Demand More' }));
    expect(ws1.sent).toContainEqual({
      type: 'shout',
      side: 'home',
      shout: 'DEMAND_MORE',
    });

    // Advance simulation and emit pulse with stoppage time + goal headline
    const f1 = session.stepTick();
    act(() => {
      ws1.emitServer({
        type: 'pulse',
        tick: f1.tick,
        minute: 45,
        addedTime: 2,
        phase: 'FIRST_HALF',
        homeGoals: 2,
        awayGoals: 1,
        stats: {
          home: { ...f1.stats.home, xg: 1.65, shotsOnTarget: 5 },
          away: { ...f1.stats.away, xg: 0.72, shotsOnTarget: 2 },
        },
        homeMomentum: 38,
        newEvents: [
          {
            id: 'ev-goal-1',
            minute: 45,
            addedTime: 2,
            tick: f1.tick,
            side: 'home',
            type: 'GOAL',
            highlightLevel: 'key',
            playerId: homeTactic.slots[9].playerId,
            xg: 0.44,
            text: 'Clinical low finish into the far corner!',
          },
        ],
        playerRatings: snapshot.playerRatings,
      });
    });

    expect(screen.getAllByText("45+2'").length).toBeGreaterThan(0);
    expect(screen.getByTestId('pinned-headline').textContent).toContain(
      'Clinical low finish into the far corner!',
    );
    expect(screen.getAllByText(/0\.44\s*xg/i).length).toBeGreaterThan(0);

    // Switch to Ratings tab
    fireEvent.click(screen.getByRole('button', { name: /ratings/i }));
    expect(screen.getByTestId('match-ratings-panel')).toBeTruthy();

    // Switch to Subs & Tactics tab, perform substitution + live formation switch
    fireEvent.click(screen.getByRole('button', { name: /subs & tactics/i }));
    expect(screen.getByTestId('match-tactics-subs-panel')).toBeTruthy();

    const outMeta = clubMeta.homePlayers.find((p) => p.id === homeTactic.slots[1].playerId)!;
    const inMeta = clubMeta.homePlayers.find((p) => p.id === homeTactic.benchIds[0])!;
    fireEvent.click(screen.getByTestId(`sub-out-${outMeta.id}`));
    fireEvent.click(screen.getByTestId(`sub-in-${inMeta.id}`));
    fireEvent.click(screen.getByRole('button', { name: /make substitution/i }));

    expect(ws1.sent).toContainEqual({
      type: 'substitute',
      side: 'home',
      outPlayerId: outMeta.id,
      inPlayerId: inMeta.id,
    });

    // Live formation change preserves 11 active playerIds and 1 GK
    fireEvent.change(screen.getByLabelText(/formation/i), { target: { value: '4-2-3-1' } });
    const updateTacticCmd = ws1.sent.find((c) => c.type === 'updateTactic') as {
      type: string;
      tactic: typeof homeTactic;
    };
    expect(updateTacticCmd).toBeDefined();
    expect(updateTacticCmd.tactic.formation).toBe('4-2-3-1');
    expect(updateTacticCmd.tactic.slots).toHaveLength(11);
    expect(updateTacticCmd.tactic.slots.filter((s) => s.position === 'GK')).toHaveLength(1);
    const remapped = remapLiveTacticFormation(homeTactic, '3-5-2');
    expect(new Set(remapped.slots.map((s) => s.playerId))).toEqual(
      new Set(homeTactic.slots.map((s) => s.playerId)),
    );

    // Server error feedback on rejected command
    act(() => {
      ws1.emitServer({
        type: 'commandResult',
        commandType: 'substitute',
        ok: false,
        error: 'Maximum 3 substitution windows already used',
      });
    });
    expect(screen.getByRole('alert').textContent).toContain(
      'Maximum 3 substitution windows already used',
    );

    // Simulate unexpected drop -> reconnect -> snapshot hydration
    vi.useFakeTimers();
    act(() => {
      ws1.dropConnection();
    });
    expect(screen.getByText(/reconnecting and re-hydrating/i)).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    expect(MockWebSocket.instances).toHaveLength(2);
    const ws2 = MockWebSocket.instances[1];
    act(() => {
      ws2.open();
      ws2.emitServer({
        type: 'snapshot',
        snapshot: { ...snapshot, homeGoals: 2, awayGoals: 1, minute: 72, subsUsed: { home: 5, away: 1 } },
        clubMeta,
        isPlaying: false,
        speed: 4,
        highlightMode: 'extended',
      });
    });

    // Exhausted 5/5 subs blocks further subs in UI
    expect(screen.getByText(/all 5 substitutions have been used/i)).toBeTruthy();

    // Full-time report & Return to Inbox
    const report = session.runToFullTime();
    act(() => {
      ws2.emitServer({
        type: 'fullTime',
        report,
        clubMeta,
      });
    });

    expect(screen.getByTestId('full-time-summary')).toBeTruthy();
    expect(screen.getByText(/man of the match/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /return to inbox/i }));

    await waitFor(() => {
      expect(useGameStore.getState().activeTab).toBe('inbox');
      expect(dashSpy).toHaveBeenCalledWith('save-test-1');
      expect(inboxSpy).toHaveBeenCalled();
      expect(squadSpy).toHaveBeenCalled();
      expect(compSpy).toHaveBeenCalled();
    });
  });

  it('does not dismiss the team-talk panel or transmit when WebSocket is disconnected', async () => {
    const { session, clubMeta } = buildTestMatchFixture();
    const snapshot = session.getSnapshot();

    render(
      <MatchDayPage
        saveId="save-test-1"
        fixtureId="fix-test-1"
        wsFactory={(url) => new MockWebSocket(url) as unknown as WebSocket}
      />,
    );

    const ws1 = MockWebSocket.instances[0];
    act(() => {
      ws1.open();
      ws1.emitServer({
        type: 'snapshot',
        snapshot,
        clubMeta,
        isPlaying: false,
        speed: 1,
        highlightMode: 'key',
      });
    });

    expect(screen.getByTestId('team-talk-panel')).toBeTruthy();

    // Drop WebSocket before user clicks team talk
    vi.useFakeTimers();
    act(() => {
      ws1.dropConnection();
    });

    fireEvent.click(screen.getByRole('button', { name: /keep calm/i }));

    // Command is NOT sent and panel stays open with connection error
    expect(ws1.sent.filter((c) => c.type === 'teamTalk')).toHaveLength(0);
    expect(screen.getByTestId('team-talk-panel')).toBeTruthy();
    expect(screen.getByText(/not connected to live match session/i)).toBeTruthy();

    // After reconnecting, sending team talk waits for commandResult { ok: true } before dismissing
    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    const ws2 = MockWebSocket.instances[1];
    act(() => {
      ws2.open();
      ws2.emitServer({
        type: 'snapshot',
        snapshot,
        clubMeta,
        isPlaying: false,
        speed: 1,
        highlightMode: 'key',
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /keep calm/i }));
    expect(ws2.sent).toContainEqual({
      type: 'teamTalk',
      side: 'home',
      phase: 'PRE_MATCH',
      tone: 'CALM',
    });
    // Still open until server acknowledges ok: true
    expect(screen.getByTestId('team-talk-panel')).toBeTruthy();

    act(() => {
      ws2.emitServer({ type: 'commandResult', commandType: 'teamTalk', ok: true });
    });
    expect(screen.queryByTestId('team-talk-panel')).toBeNull();
  });
});
