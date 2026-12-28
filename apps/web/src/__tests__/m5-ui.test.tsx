import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_TEAM_INSTRUCTIONS, buildMatchAnalytics, type MatchReport } from '@fm-web/engine';
import {
  ApiError,
  apiClient,
  type AwardsResponse,
  type CupsResponse,
  type DashboardPayload,
  type EnrichedEuropeanRow,
  type EuropeResponse,
} from '../api/client.js';
import { HolidayModal } from '../components/holiday/HolidayModal.js';
import { MatchAnalyticsMaps } from '../components/match/MatchAnalyticsMaps.js';
import { FullTimeSummary } from '../components/match/MatchPanels.js';
import type { MatchClubMeta } from '../components/match/matchTypes.js';
import { CompetitionsPage } from '../pages/CompetitionsPage.js';
import { InboxPage } from '../pages/InboxPage.js';
import { SaveManagerPage } from '../pages/SaveManagerPage.js';
import { useGameStore } from '../store/gameStore.js';

function makeSampleMatchReport(): MatchReport {
  return {
    fixtureId: 'fix-m5-01',
    homeClubId: 'club-home',
    awayClubId: 'club-away',
    homeGoals: 2,
    awayGoals: 1,
    stats: {
      home: {
        possession: 58.2,
        shots: 3,
        shotsOnTarget: 2,
        xg: 1.42,
        bigChances: 2,
        passesAttempted: 490,
        passesCompleted: 420,
        passAccuracy: 85.7,
        tackles: 16,
        fouls: 9,
        corners: 6,
        offsides: 2,
        yellowCards: 1,
        redCards: 0,
        saves: 2,
      },
      away: {
        possession: 41.8,
        shots: 2,
        shotsOnTarget: 1,
        xg: 0.78,
        bigChances: 1,
        passesAttempted: 360,
        passesCompleted: 295,
        passAccuracy: 81.9,
        tackles: 14,
        fouls: 11,
        corners: 3,
        offsides: 1,
        yellowCards: 2,
        redCards: 0,
        saves: 1,
      },
    },
    events: [
      {
        id: 'ev-goal-home',
        tick: 1200,
        minute: 22,
        type: 'GOAL',
        highlightLevel: 'key',
        side: 'home',
        playerId: 'p-home-9',
        x: 96,
        y: 33,
        xg: 0.42,
        text: 'Clinical low finish from inside the box!',
      },
      {
        id: 'ev-off-home',
        tick: 2400,
        minute: 41,
        type: 'SHOT_OFF_TARGET',
        highlightLevel: 'extended',
        side: 'home',
        playerId: 'p-home-9',
        x: 86,
        y: 25,
        xg: 0.11,
        text: 'Curled effort drifts just wide of the far post.',
      },
      {
        id: 'ev-goal-away',
        tick: 3800,
        minute: 64,
        type: 'GOAL',
        highlightLevel: 'key',
        side: 'away',
        playerId: 'p-away-10',
        x: 9,
        y: 36,
        xg: 0.34,
        text: 'Equalizer rifled into the roof of the net!',
      },
      {
        id: 'ev-wood-home',
        tick: 4600,
        minute: 79,
        type: 'WOODWORK',
        highlightLevel: 'key',
        side: 'home',
        playerId: 'p-home-9',
        x: 92,
        y: 40,
        xg: 0.28,
        text: 'Thunderous drive rattles the crossbar!',
      },
      {
        id: 'ev-save-away',
        tick: 5100,
        minute: 85,
        type: 'SAVE',
        highlightLevel: 'extended',
        side: 'home', // home GK saves away shot -> shooter side is 'away'
        playerId: 'p-home-1',
        secondaryPlayerId: 'p-away-10',
        xg: 0.19,
        text: 'Acrobatic fingertip save denies the away striker.',
      },
    ],
    playerRatings: {
      'p-home-1': 7.4,
      'p-home-9': 8.5,
      'p-away-10': 7.6,
    },
    playerStats: {
      'p-home-9': {
        minutes: 90,
        goals: 1,
        assists: 0,
        yellowCards: 0,
        redCards: 0,
        rating: 8.5,
      },
    },
    injuries: [],
    fatigueDelta: {},
    momentumTimeline: [
      { minute: 15, homeMomentum: 56 },
      { minute: 45, homeMomentum: 61 },
      { minute: 75, homeMomentum: 52 },
      { minute: 90, homeMomentum: 64 },
    ],
  };
}

function makeSampleClubMeta(): MatchClubMeta {
  return {
    fixtureId: 'fix-m5-01',
    saveId: 'save-m5-ui',
    userClubId: 'club-home',
    userSide: 'home',
    date: '2025-11-08',
    leagueId: 'league-eng-t1',
    isDerby: false,
    homeClub: {
      id: 'club-home',
      name: 'West London Blues',
      shortName: 'WLB',
      primaryColor: '#034694',
      secondaryColor: '#ffffff',
      stadiumName: 'Bridge Arena',
    },
    awayClub: {
      id: 'club-away',
      name: 'North London Red',
      shortName: 'NLR',
      primaryColor: '#dc2626',
      secondaryColor: '#ffffff',
      stadiumName: 'Holloway Park',
    },
    homePlayers: [
      {
        id: 'p-home-1',
        name: 'Robert Keeper',
        shortName: 'R. Keeper',
        shirtNumber: 1,
        primaryPosition: 'GK',
        condition: 90,
        sharpness: 88,
        morale: 75,
        form: 7.2,
        injuryDaysRemaining: 0,
        suspendedMatches: 0,
      },
      {
        id: 'p-home-9',
        name: 'Cole Striker',
        shortName: 'C. Striker',
        shirtNumber: 9,
        primaryPosition: 'ST',
        condition: 82,
        sharpness: 92,
        morale: 84,
        form: 7.8,
        injuryDaysRemaining: 0,
        suspendedMatches: 0,
      },
    ],
    awayPlayers: [
      {
        id: 'p-away-10',
        name: 'Bukayo Wing',
        shortName: 'B. Wing',
        shirtNumber: 10,
        primaryPosition: 'AMR',
        condition: 84,
        sharpness: 90,
        morale: 72,
        form: 7.4,
        injuryDaysRemaining: 0,
        suspendedMatches: 0,
      },
    ],
  };
}

describe('Milestone 5 Web UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
    useGameStore.setState({ activeSaveId: 'save-m5-ui' });
  });

  it('renders MatchAnalyticsMaps with shot filters, click detail strip, 6x4 heat grid, and embeds in FullTimeSummary', () => {
    const report = makeSampleMatchReport();

    const { unmount } = render(
      <MatchAnalyticsMaps
        report={report}
        homeClubName="West London Blues"
        awayClubName="North London Red"
        homeColor="#034694"
        awayColor="#dc2626"
      />,
    );

    // 5 total shot events (3 home + 2 away)
    expect(screen.getByTestId('shot-point-ev-goal-home')).toBeTruthy();
    expect(screen.getByTestId('shot-point-ev-off-home')).toBeTruthy();
    expect(screen.getByTestId('shot-point-ev-wood-home')).toBeTruthy();
    expect(screen.getByTestId('shot-point-ev-goal-away')).toBeTruthy();
    expect(screen.getByTestId('shot-point-ev-save-away')).toBeTruthy();

    // Filter to Away only
    fireEvent.click(screen.getByTestId('shot-filter-away'));
    expect(screen.queryByTestId('shot-point-ev-goal-home')).toBeNull();
    expect(screen.getByTestId('shot-point-ev-goal-away')).toBeTruthy();
    expect(screen.getByTestId('shot-point-ev-save-away')).toBeTruthy();

    // Click away goal marker -> detail strip updates
    fireEvent.click(screen.getByTestId('shot-point-ev-goal-away'));
    const detail = screen.getByTestId('shot-detail-strip');
    expect(detail.textContent).toContain("Min 64'");
    expect(detail.textContent).toContain('xG 0.34');
    expect(detail.textContent).toContain('GOAL');
    expect(detail.textContent).toContain('Equalizer rifled into the roof of the net!');

    // Filter to Home only
    fireEvent.click(screen.getByTestId('shot-filter-home'));
    expect(screen.getByTestId('shot-point-ev-goal-home')).toBeTruthy();
    expect(screen.queryByTestId('shot-point-ev-goal-away')).toBeNull();

    // 6x4 territorial heat grid renders all 24 cells
    for (let col = 0; col < 6; col++) {
      for (let row = 0; row < 4; row++) {
        expect(screen.getByTestId(`heat-cell-${col}-${row}`)).toBeTruthy();
      }
    }

    fireEvent.click(screen.getByTestId('heat-filter-home'));
    expect(screen.getByTestId('heat-filter-home').getAttribute('aria-pressed')).toBe('true');

    unmount();

    // Verify embedded inside FullTimeSummary without breaking existing props
    render(
      <FullTimeSummary
        report={report}
        clubMeta={makeSampleClubMeta()}
        onReturnToInbox={vi.fn()}
      />,
    );
    expect(screen.getByTestId('full-time-summary')).toBeTruthy();
    expect(screen.getByTestId('match-analytics-maps')).toBeTruthy();
    expect(screen.getByTestId('shot-map-svg')).toBeTruthy();
    expect(screen.getByTestId('heat-map-svg')).toBeTruthy();
  });

  it('submits selected duration and stop flags in HolidayModal and renders W-D-L summary card', async () => {
    const onClose = vi.fn();
    const onCompleted = vi.fn();
    const holidaySpy = vi.spyOn(apiClient, 'goOnHoliday').mockResolvedValue({
      ok: true,
      daysAdvanced: 30,
      matchesPlayed: 5,
      won: 3,
      drawn: 1,
      lost: 1,
      stoppedReason: 'TRANSFER_OFFER',
      stopDate: '2025-10-10',
      currentDate: '2025-10-10',
      seasonComplete: false,
    });

    render(
      <HolidayModal
        saveId="save-m5-ui"
        currentDate="2025-09-10"
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    );

    // Choose 1 Month duration
    fireEvent.click(screen.getByTestId('holiday-mode-1_MONTH'));

    // Toggle transfer offer & critical injury stop checkboxes (ultimatum starts checked)
    fireEvent.click(screen.getByLabelText(/stop on incoming transfer offer/i));
    fireEvent.click(screen.getByLabelText(/stop on critical injury/i));

    fireEvent.click(screen.getByRole('button', { name: /go on holiday/i }));

    await waitFor(() => {
      expect(holidaySpy).toHaveBeenCalledWith('save-m5-ui', {
        mode: '1_MONTH',
        stopOnTransferOffer: true,
        stopOnCriticalInjury: true,
        stopOnUltimatumOrSacked: true,
      });
    });

    const summary = await screen.findByTestId('holiday-summary');
    expect(summary.textContent).toContain('30');
    expect(summary.textContent).toContain('5');
    expect(summary.textContent).toContain('3-1-1');
    expect(summary.textContent).toContain('Incoming Transfer Offer');
    expect(summary.textContent).toContain('2025-10-10');

    fireEvent.click(screen.getByRole('button', { name: /return to club/i }));
    await waitFor(() => {
      expect(onCompleted).toHaveBeenCalledTimes(1);
    });
  });

  it('switches CompetitionsPage between Leagues, Domestic Cups, Europe, and Awards & Hall of Fame', async () => {
    // Seed Leagues tab state so loadCompetitions doesn't fail
    vi.spyOn(apiClient, 'getCompetitions').mockResolvedValue({
      nations: [{ id: 'nat-eng', code: 'ENG', name: 'England', reputation: 95 }],
      leagues: [
        {
          id: 'league-eng-t1',
          slotKey: 'eng-t1',
          nationId: 'nat-eng',
          name: 'Premier Division',
          tier: 1,
          teamCount: 20,
          promotionSpots: 0,
          promotionPlayoffSpots: 0,
          relegationSpots: 3,
          relegationPlayoffSpots: 0,
          reputation: 95,
        },
      ],
      userClubId: 'club-user',
      userLeagueId: 'league-eng-t1',
    });
    vi.spyOn(apiClient, 'getCompetitionDetails').mockResolvedValue({
      league: {
        id: 'league-eng-t1',
        slotKey: 'eng-t1',
        nationId: 'nat-eng',
        name: 'Premier Division',
        tier: 1,
        teamCount: 20,
        promotionSpots: 0,
        promotionPlayoffSpots: 0,
        relegationSpots: 3,
        relegationPlayoffSpots: 0,
        reputation: 95,
      },
      standings: [
        {
          position: 1,
          clubId: 'club-user',
          clubName: 'West London Blues',
          played: 10,
          won: 8,
          drawn: 1,
          lost: 1,
          goalsFor: 24,
          goalsAgainst: 7,
          goalDifference: 17,
          points: 25,
          form: ['W', 'W', 'D', 'W', 'W'],
          zone: 'NONE',
        },
      ],
      fixtures: [],
      clubs: [],
      seasonYear: 2025,
      currentDate: '2025-11-01',
      userClubId: 'club-user',
    });

    const cupsPayload: CupsResponse = {
      seasonYear: 2025,
      userClubId: 'club-user',
      nations: [{ id: 'nat-eng', code: 'ENG', name: 'England', reputation: 95 }],
      competitions: [
        {
          id: 'cup-eng-2025',
          kind: 'DOMESTIC_CUP',
          name: 'FA Challenge Cup',
          nationId: 'nat-eng',
          nationName: 'England',
          nationCode: 'ENG',
          seasonYear: 2025,
          currentRound: 5,
          totalRounds: 5,
          status: 'COMPLETED',
          winnerClubId: 'club-user',
          winnerClubName: 'West London Blues',
          runnerUpClubId: 'club-rival',
          runnerUpClubName: 'Merseyside Red',
        },
      ],
      ties: [
        {
          id: 'tie-final',
          competitionId: 'cup-eng-2025',
          kind: 'DOMESTIC_CUP',
          seasonYear: 2025,
          roundNumber: 5,
          roundName: 'Final',
          leg: 1,
          date: '2026-05-16',
          homeClubId: 'club-user',
          awayClubId: 'club-rival',
          status: 'PLAYED',
          homeGoals: 1,
          awayGoals: 1,
          extraTime: true,
          etHomeGoals: 2,
          etAwayGoals: 2,
          penHomeGoals: 5,
          penAwayGoals: 4,
          winnerClubId: 'club-user',
          prizeUsd: 4_500_000,
          homeClubName: 'West London Blues',
          homeShortName: 'WLB',
          homePrimaryColor: '#034694',
          homeSecondaryColor: '#ffffff',
          awayClubName: 'Merseyside Red',
          awayShortName: 'MER',
          awayPrimaryColor: '#dc2626',
          awaySecondaryColor: '#ffffff',
          winnerClubName: 'West London Blues',
        },
      ],
    };
    const cupsSpy = vi.spyOn(apiClient, 'getCups').mockResolvedValue(cupsPayload);

    const euroRows: EnrichedEuropeanRow[] = Array.from({ length: 36 }, (_, idx) => {
      const pos = idx + 1;
      const qualifiedZone =
        pos <= 8 ? 'AUTO_R16' : pos <= 24 ? 'PLAYOFF' : 'ELIMINATED';
      return {
        competitionId: 'euro-ucl-2025',
        seasonYear: 2025,
        clubId: pos === 1 ? 'club-user' : `club-eu-${pos}`,
        played: 8,
        won: Math.max(0, 8 - Math.floor(idx / 4)),
        drawn: 1,
        lost: Math.floor(idx / 5),
        goalsFor: 20 - Math.floor(idx / 3),
        goalsAgainst: 6 + Math.floor(idx / 3),
        goalDifference: 14 - idx,
        points: Math.max(1, 24 - Math.floor(idx * 0.6)),
        qualifiedZone,
        position: pos,
        clubName: pos === 1 ? 'West London Blues' : `Euro Club ${pos}`,
        shortName: pos === 1 ? 'WLB' : `E${pos}`,
        primaryColor: '#034694',
        secondaryColor: '#ffffff',
        leagueId: 'league-eng-t1',
        nationId: 'nat-eng',
        isOuterWorld: pos > 20,
      };
    });

    const europePayload: EuropeResponse = {
      seasonYear: 2025,
      userClubId: 'club-user',
      competitions: [
        {
          id: 'euro-ucl-2025',
          kind: 'CHAMPIONS_CUP',
          name: 'Champions Cup',
          seasonYear: 2025,
          currentRound: 2,
          totalRounds: 5,
          status: 'ACTIVE',
        },
        {
          id: 'euro-uel-2025',
          kind: 'EUROPA_CUP',
          name: 'Europa Cup',
          seasonYear: 2025,
          currentRound: 1,
          totalRounds: 5,
          status: 'ACTIVE',
        },
      ],
      standingsByComp: {
        'euro-ucl-2025': euroRows,
        'euro-uel-2025': [],
      },
      tiesByComp: {
        'euro-ucl-2025': [
          {
            id: 'tie-ucl-r16-1',
            competitionId: 'euro-ucl-2025',
            kind: 'CHAMPIONS_CUP',
            seasonYear: 2025,
            roundNumber: 2,
            roundName: 'Round of 16',
            leg: 1,
            date: '2026-03-04',
            homeClubId: 'club-user',
            awayClubId: 'club-eu-9',
            status: 'PLAYED',
            homeGoals: 3,
            awayGoals: 1,
            winnerClubId: 'club-user',
            homeClubName: 'West London Blues',
            homeShortName: 'WLB',
            homePrimaryColor: '#034694',
            homeSecondaryColor: '#ffffff',
            awayClubName: 'Euro Club 9',
            awayShortName: 'E9',
            awayPrimaryColor: '#64748b',
            awaySecondaryColor: '#ffffff',
            winnerClubName: 'West London Blues',
          },
        ],
        'euro-uel-2025': [],
      },
    };
    const europeSpy = vi.spyOn(apiClient, 'getEurope').mockResolvedValue(europePayload);

    const awardsPayload: AwardsResponse = {
      seasonYear: 2025,
      userClubId: 'club-user',
      awardsHistory: [
        {
          id: 'aw-gb-1',
          seasonYear: 2025,
          competitionId: 'league-eng-t1',
          competitionName: 'Premier Division',
          awardType: 'GOLDEN_BOOT',
          winnerId: 'p-9',
          winnerName: 'Cole Striker',
          clubId: 'club-user',
          clubName: 'West London Blues',
          statLine: '27 Goals',
        },
        {
          id: 'aw-xi-1',
          seasonYear: 2025,
          competitionId: 'euro-ucl-2025',
          competitionName: 'European Best XI',
          awardType: 'EUROPEAN_BEST_XI',
          winnerId: 'p-9',
          winnerName: 'Cole Striker',
          clubId: 'club-user',
          clubName: 'West London Blues',
          statLine: 'ST · 7.92 Avg',
        },
      ],
      trophies: [
        {
          id: 'tr-1',
          clubId: 'club-user',
          managerName: 'Enzo Boss',
          competitionId: 'cup-eng-2025',
          competitionName: 'FA Challenge Cup',
          kind: 'DOMESTIC_CUP',
          seasonYear: 2025,
          date: '2026-05-16',
          clubName: 'West London Blues',
          clubShortName: 'WLB',
          primaryColor: '#034694',
          secondaryColor: '#ffffff',
        },
      ],
      internationalTournaments: [
        {
          id: 'intl-1',
          seasonYear: 2026,
          name: 'World Cup 2026',
          winnerNation: 'Spain',
          runnerUpNation: 'Argentina',
          goldenBootPlayerName: 'Lamine Star',
          goldenBootGoals: 7,
          summary: 'Spain edge Argentina in a dramatic final.',
          date: '2026-07-19',
        },
      ],
      hallOfFame: {
        managerName: 'Enzo Boss',
        totalMatches: 54,
        totalWins: 38,
        totalDraws: 9,
        totalLosses: 7,
        winRatePct: 70.4,
        pointsPerGame: 2.28,
        trophiesWon: 1,
        awardsWon: 1,
        biggestTransferIn: {
          playerName: 'Victor Forward',
          fromClubName: 'Naples Azzurri',
          toClubName: 'West London Blues',
          feeUsd: 95_000_000,
          date: '2025-08-20',
        },
        trophies: [],
        recentAwards: [],
      },
      topCappedPlayers: [
        {
          playerId: 'p-9',
          caps: 42,
          goals: 19,
          playerName: 'Cole Striker',
          shortName: 'C. Striker',
          nationality: 'England',
          primaryPosition: 'ST',
          age: 23,
          clubId: 'club-user',
          clubName: 'West London Blues',
          clubShortName: 'WLB',
          primaryColor: '#034694',
        },
      ],
    };
    const awardsSpy = vi.spyOn(apiClient, 'getAwards').mockResolvedValue(awardsPayload);

    render(<CompetitionsPage />);

    // Default Leagues tab
    await waitFor(() => {
      expect(screen.getByText('Premier Division')).toBeTruthy();
    });

    // Switch to Domestic Cups
    fireEvent.click(screen.getByTestId('tab-domestic-cups'));
    await waitFor(() => {
      expect(cupsSpy).toHaveBeenCalledWith('save-m5-ui');
    });
    expect(await screen.findByTestId('winner-banner-cup-eng-2025')).toBeTruthy();
    const tieCard = screen.getByTestId('cup-tie-tie-final');
    expect(tieCard.textContent).toContain('2 - 2');
    expect(tieCard.textContent).toContain('(AET)');
    expect(tieCard.textContent).toContain('(P 5-4)');

    // Switch to Europe
    fireEvent.click(screen.getByTestId('tab-europe'));
    await waitFor(() => {
      expect(europeSpy).toHaveBeenCalledWith('save-m5-ui');
    });
    expect(await screen.findByText(/Swiss League Phase Standings \(36 Clubs\)/i)).toBeTruthy();
    expect(screen.getByTestId('euro-row-club-user').getAttribute('data-euro-zone')).toBe('AUTO_R16');
    expect(screen.getByTestId('euro-row-club-eu-12').getAttribute('data-euro-zone')).toBe('PLAYOFF');
    expect(screen.getByTestId('euro-row-club-eu-30').getAttribute('data-euro-zone')).toBe('ELIMINATED');
    expect(screen.getByTestId('cup-tie-tie-ucl-r16-1').textContent).toContain('3 - 1');

    // Switch to Awards & Hall of Fame
    fireEvent.click(screen.getByTestId('tab-awards'));
    await waitFor(() => {
      expect(awardsSpy).toHaveBeenCalledWith('save-m5-ui');
    });
    const hofCard = await screen.findByTestId('hall-of-fame-card');
    expect(hofCard.textContent).toContain('Enzo Boss');
    expect(hofCard.textContent).toContain('70.4%');
    expect(hofCard.textContent).toContain('$95.0M');
    expect(screen.getByTestId('trophy-cabinet').textContent).toContain('FA Challenge Cup');
    expect(screen.getByTestId('seasonal-awards').textContent).toContain('Cole Striker');
    expect(screen.getByTestId('seasonal-awards').textContent).toContain('27 Goals');
    expect(screen.getByTestId('internationals-section').textContent).toContain('World Cup 2026');
  });

  it('previews a selected pack file in SaveManagerPage and displays counts, sample clubs, and warnings before import', async () => {
    useGameStore.setState({
      auth: {
        loading: false,
        needsSetup: false,
        authenticated: true,
        username: 'manager',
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
      nations: [{ id: 'nat-eng', code: 'ENG', name: 'England', reputation: 95 }],
      leagues: [
        {
          id: 'league-eng-t1',
          slotKey: 'eng-t1',
          nationId: 'nat-eng',
          name: 'Premier Division',
          tier: 1,
          teamCount: 20,
          promotionSpots: 0,
          promotionPlayoffSpots: 0,
          relegationSpots: 3,
          relegationPlayoffSpots: 0,
          reputation: 95,
        },
      ],
      clubs: [],
    });
    vi.spyOn(apiClient, 'getKaggleStatus').mockResolvedValue({
      configured: false,
      source: 'none',
      username: null,
    });

    const previewSpy = vi.spyOn(apiClient, 'previewPack').mockResolvedValue({
      ok: true,
      valid: true,
      clubCount: 98,
      playerCount: 2450,
      nations: ['ENG', 'ESP', 'GER'],
      errors: [],
      warnings: ['Skipped 3 women’s league rows automatically'],
      sampleClubs: [
        { name: 'Real Madrid', shortName: 'RMA', slotKey: 'esp-t1-01', playerCount: 26 },
        { name: 'Chelsea', shortName: 'CHE', slotKey: 'eng-t1-01', playerCount: 28 },
      ],
    });

    render(<SaveManagerPage />);

    const fileInput = screen.getByLabelText(/upload pack file/i);
    const csvFile = new File(['short_name,club_name,overall\nTest,Chelsea,85'], 'fc27-pack.csv', {
      type: 'text/csv',
    });
    fireEvent.change(fileInput, { target: { files: [csvFile] } });

    const previewBtn = screen.getByRole('button', { name: /preview pack/i });
    expect((previewBtn as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(previewBtn);

    await waitFor(() => {
      expect(previewSpy).toHaveBeenCalledTimes(1);
    });
    expect(previewSpy.mock.calls[0]?.[0]).toBe(csvFile);

    const card = await screen.findByTestId('pack-preview-card');
    expect(card.textContent).toContain('Valid Pack');
    expect(card.textContent).toContain('98 clubs');
    expect(card.textContent).toContain('2450 players');
    expect(card.textContent).toContain('ENG, ESP, GER');
    expect(card.textContent).toContain('Real Madrid');
    expect(card.textContent).toContain('Chelsea');
    expect(card.textContent).toContain('Skipped 3 women’s league rows automatically');
  });

  it('opens MatchReportModal from CompetitionsPage played fixtures, renders analytics, and handles 404 gracefully', async () => {
    const report = makeSampleMatchReport();
    const analytics = buildMatchAnalytics(report);

    vi.spyOn(apiClient, 'getCompetitions').mockResolvedValue({
      nations: [{ id: 'nat-eng', code: 'ENG', name: 'England', reputation: 95 }],
      leagues: [
        {
          id: 'league-eng-t1',
          slotKey: 'eng-t1',
          nationId: 'nat-eng',
          name: 'Premier Division',
          tier: 1,
          teamCount: 20,
          promotionSpots: 0,
          promotionPlayoffSpots: 0,
          relegationSpots: 3,
          relegationPlayoffSpots: 0,
          reputation: 95,
        },
      ],
      userClubId: 'club-home',
      userLeagueId: 'league-eng-t1',
    });

    vi.spyOn(apiClient, 'getCompetitionDetails').mockResolvedValue({
      league: {
        id: 'league-eng-t1',
        slotKey: 'eng-t1',
        nationId: 'nat-eng',
        name: 'Premier Division',
        tier: 1,
        teamCount: 20,
        promotionSpots: 0,
        promotionPlayoffSpots: 0,
        relegationSpots: 3,
        relegationPlayoffSpots: 0,
        reputation: 95,
      },
      standings: [],
      fixtures: [
        {
          id: 'fix-m5-01',
          leagueId: 'league-eng-t1',
          seasonYear: 2025,
          round: 11,
          date: '2025-11-08',
          homeClubId: 'club-home',
          awayClubId: 'club-away',
          status: 'PLAYED',
          homeGoals: 2,
          awayGoals: 1,
          isDerby: true,
          homeClubName: 'West London Blues',
          awayClubName: 'North London Red',
          homeShortName: 'WLB',
          awayShortName: 'NLR',
        },
        {
          id: 'fix-quick-sim',
          leagueId: 'league-eng-t1',
          seasonYear: 2025,
          round: 10,
          date: '2025-11-01',
          homeClubId: 'club-other-a',
          awayClubId: 'club-other-b',
          status: 'PLAYED',
          homeGoals: 1,
          awayGoals: 0,
          isDerby: false,
          homeClubName: 'Merseyside Red',
          awayClubName: 'Manchester Sky',
          homeShortName: 'MER',
          awayShortName: 'MSY',
        },
      ],
      clubs: [],
      seasonYear: 2025,
      currentDate: '2025-11-10',
      userClubId: 'club-home',
    });

    const analyticsSpy = vi
      .spyOn(apiClient, 'getMatchAnalytics')
      .mockImplementation(async (_saveId, fixtureId) => {
        if (fixtureId === 'fix-m5-01') {
          return {
            fixtureId: 'fix-m5-01',
            report,
            analytics,
            competitionName: 'Premier Division',
            roundName: 'Matchday 11',
            date: '2025-11-08',
            homeClub: {
              id: 'club-home',
              name: 'West London Blues',
              shortName: 'WLB',
              primaryColor: '#034694',
              secondaryColor: '#ffffff',
              leagueId: 'league-eng-t1',
            },
            awayClub: {
              id: 'club-away',
              name: 'North London Red',
              shortName: 'NLR',
              primaryColor: '#dc2626',
              secondaryColor: '#ffffff',
              leagueId: 'league-eng-t1',
            },
          };
        }
        throw new ApiError(404, 'Match report not found');
      });

    render(<CompetitionsPage />);

    // Switch schedule to Results tab and open detailed report
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /results \(2\)/i })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /results \(2\)/i }));

    fireEvent.click(screen.getByTestId('fixture-report-btn-fix-m5-01'));

    await waitFor(() => {
      expect(analyticsSpy).toHaveBeenCalledWith('save-m5-ui', 'fix-m5-01');
    });

    const scoreboard = await screen.findByTestId('match-report-scoreboard');
    expect(scoreboard.textContent).toContain('West London Blues');
    expect(scoreboard.textContent).toContain('North London Red');
    expect(scoreboard.textContent).toContain('2 - 1');
    expect(screen.getByTestId('match-report-competition-badge').textContent).toContain(
      'Premier Division · Matchday 11',
    );
    expect(screen.getByTestId('match-report-stats-strip').textContent).toContain('58%');
    expect(screen.getByTestId('match-report-stats-strip').textContent).toContain('1.42');
    expect(screen.getByTestId('match-analytics-maps')).toBeTruthy();
    expect(screen.getByTestId('shot-map-svg')).toBeTruthy();

    // Close modal via close button
    fireEvent.click(screen.getByLabelText(/close match report/i));
    expect(screen.queryByTestId('match-report-modal')).toBeNull();

    // Open a quick-simmed fixture -> graceful 404 message
    fireEvent.click(screen.getByTestId('fixture-report-btn-fix-quick-sim'));
    const errorBox = await screen.findByTestId('match-report-error');
    expect(errorBox.textContent).toContain(
      'Detailed match report & shot map are not stored for this quick-simulated fixture.',
    );
  });

  it('renders FullTimeSummary cupOutcome competition/round badge with AET and Penalty Shootout readout', () => {
    const baseReport = makeSampleMatchReport();
    const cupReport: MatchReport = {
      ...baseReport,
      homeGoals: 1,
      awayGoals: 1,
      cupOutcome: {
        competitionId: 'cup-eng-2025',
        competitionName: 'FA Challenge Cup',
        kind: 'DOMESTIC_CUP',
        roundName: 'Quarter-Finals',
        leg: 1,
        extraTime: true,
        etHomeGoals: 1,
        etAwayGoals: 1,
        penHomeGoals: 5,
        penAwayGoals: 4,
        winnerClubId: 'club-home',
      },
    };

    render(
      <FullTimeSummary
        report={cupReport}
        clubMeta={{
          ...makeSampleClubMeta(),
          competitionName: 'FA Challenge Cup',
          roundName: 'Quarter-Finals',
          competitionKind: 'DOMESTIC_CUP',
        }}
        onReturnToInbox={vi.fn()}
      />,
    );

    expect(screen.getByTestId('fulltime-competition-badge').textContent).toContain(
      'FA Challenge Cup · Quarter-Finals',
    );
    expect(screen.getByTestId('fulltime-aet-badge').textContent).toContain('AET 2–2');
    expect(screen.getByTestId('fulltime-pens-badge').textContent).toContain('Pens 5–4');
    expect(screen.getByTestId('full-time-summary').textContent).toContain('VICTORY');
  });

  it('displays nextFixture competitionName & roundName badge on Dashboard/Inbox Next Fixture card for Domestic Cup and Champions Cup', () => {
    vi.spyOn(apiClient, 'getInbox').mockResolvedValue({
      messages: [],
      unreadCount: 0,
      unreadMandatoryCount: 0,
    });

    const baseDashboard: DashboardPayload = {
      saveId: 'save-m5-ui',
      managerName: 'Enzo Boss',
      seasonYear: 2025,
      currentDate: '2025-11-05',
      currency: 'USD',
      language: 'EN',
      club: {
        id: 'club-home',
        slotKey: 'eng-t1-01',
        name: 'West London Blues',
        shortName: 'WLB',
        nationId: 'nat-eng',
        leagueId: 'league-eng-t1',
        isOuterWorld: false,
        primaryColor: '#034694',
        secondaryColor: '#ffffff',
        reputation: 90,
        stadiumName: 'Bridge Arena',
        stadiumCapacity: 42000,
        balanceUsd: 120_000_000,
        transferBudgetUsd: 55_000_000,
        wageBudgetWeeklyUsd: 3_200_000,
        facilities: {
          training: 18,
          youth: 19,
          medical: 17,
          youthRecruitment: 18,
          juniorCoaching: 18,
        },
        staffSummary: {
          coaching: 17,
          tacticalPrep: 18,
          scouting: 16,
          medical: 17,
          sportsScience: 16,
          youthDev: 17,
        },
        boardConfidence: 78,
        tacticalCohesion: 80,
      },
      nextFixture: {
        id: 'tie-fa-r32',
        leagueId: 'cup-eng-2025',
        seasonYear: 2025,
        round: 2,
        date: '2025-11-08',
        homeClubId: 'club-home',
        awayClubId: 'club-away',
        status: 'SCHEDULED',
        homeGoals: null,
        awayGoals: null,
        isDerby: false,
        homeClubName: 'West London Blues',
        awayClubName: 'North London Red',
        homeShortName: 'WLB',
        awayShortName: 'NLR',
        competitionName: 'FA Challenge Cup',
        roundName: 'Round of 32',
        competitionKind: 'DOMESTIC_CUP',
      },
      standingSummary: null,
      unreadInboxCount: 0,
      unreadMandatoryCount: 0,
      seasonComplete: false,
      squadSummary: { total: 25, available: 24, injured: 1, suspended: 0 },
      tactic: {
        id: 'tac-1',
        clubId: 'club-home',
        name: 'Default 4-3-3',
        formation: '4-3-3',
        mentality: 'POSITIVE',
        slots: [],
        benchIds: [],
        familiarity: 80,
        instructions: { ...DEFAULT_TEAM_INSTRUCTIONS },
      },
    };

    useGameStore.setState({ activeSaveId: 'save-m5-ui', dashboard: baseDashboard });
    const { rerender } = render(<InboxPage />);

    const domesticBadge = screen.getByTestId('next-fixture-competition-badge');
    expect(domesticBadge.textContent).toBe('FA Challenge Cup · Round of 32');
    expect(domesticBadge.getAttribute('data-competition-kind')).toBe('DOMESTIC_CUP');

    useGameStore.setState({
      dashboard: {
        ...baseDashboard,
        nextFixture: {
          ...baseDashboard.nextFixture!,
          id: 'tie-ucl-md1',
          competitionName: 'Champions Cup',
          roundName: 'League Phase MD 1',
          competitionKind: 'CHAMPIONS_CUP',
        },
      },
    });
    rerender(<InboxPage />);

    const euroBadge = screen.getByTestId('next-fixture-competition-badge');
    expect(euroBadge.textContent).toBe('Champions Cup · League Phase MD 1');
    expect(euroBadge.getAttribute('data-competition-kind')).toBe('CHAMPIONS_CUP');
  });
});
