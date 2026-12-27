import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  createDefaultManagerState,
  generateStarterWorld,
  type BoardRequest,
  type JobInterviewQuestion,
} from '@fm-web/engine';
import { apiClient, type EnrichedVacancy } from '../api/client.js';
import { PlayerChatModal } from '../components/dynamics/PlayerChatModal.js';
import { AppShell } from '../components/layout/AppShell.js';
import { BoardPage } from '../pages/BoardPage.js';
import { DynamicsPage } from '../pages/DynamicsPage.js';
import { JobsPage } from '../pages/JobsPage.js';
import { PlayerProfilePage } from '../pages/PlayerProfilePage.js';
import { useGameStore } from '../store/gameStore.js';

describe('Milestone 4 Web UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
    useGameStore.setState({ activeSaveId: 'save-m4-ui' });
  });

  it('renders M4 nav tabs, badges, ultimatum dot, and sacked recovery banner in AppShell', () => {
    const onSelectTab = vi.fn();
    const onOpenPress = vi.fn();

    render(
      <AppShell
        clubName="Chelsea"
        primaryColor="#034694"
        currentDate="2025-09-10"
        unreadCount={1}
        openConcerns={4}
        pendingConferences={2}
        openJobs={5}
        hasUltimatum={true}
        onOpenPress={onOpenPress}
        managerPerformance={{
          ...createDefaultManagerState(),
          status: 'SACKED',
          sackReason: 'RESIGNED',
          boardConfidence: 30,
          boardTarget: 'Top 4',
          boardTargetMaxPosition: 4,
          expectationStatus: 'AT_RISK',
          currentLeaguePosition: 14,
        }}
        activeTab="inbox"
        onSelectTab={onSelectTab}
        onContinue={() => {}}
      >
        <div>Body</div>
      </AppShell>,
    );

    expect(screen.getByRole('button', { name: /^dynamics/i }).textContent).toContain('4');
    expect(screen.getByRole('button', { name: /^board/i }).textContent).toContain('2');
    expect(screen.getByRole('button', { name: /^jobs/i }).textContent).toContain('5');
    expect(screen.getByTestId('board-ultimatum-dot')).toBeTruthy();

    const banner = screen.getByTestId('unemployed-recovery-banner');
    expect(banner.textContent).toMatch(/resigned/i);

    fireEvent.click(screen.getByRole('button', { name: /browse open jobs/i }));
    expect(onSelectTab).toHaveBeenCalledWith('jobs');

    fireEvent.click(screen.getByRole('button', { name: /^press 2$/i }));
    expect(onOpenPress).toHaveBeenCalledTimes(1);
  });

  it('renders DynamicsPage gauges, hierarchy, team meeting modal, and Press Conference delegation', async () => {
    const world = generateStarterWorld(202, 2025);
    const club = world.clubs[0];
    const player = world.players.find((p) => p.clubId === club.id)!;

    vi.spyOn(apiClient, 'getDynamics').mockResolvedValue({
      clubId: club.id,
      currentDate: '2025-09-10',
      teamCohesion: 78,
      dressingRoomAtmosphere: 66,
      managerialSupport: 72,
      tierCounts: { TEAM_LEADER: 1, HIGHLY_INFLUENTIAL: 0, INFLUENTIAL: 0, OTHER: 0 },
      hierarchy: [
        {
          playerId: player.id,
          playerName: player.name,
          primaryPosition: player.primaryPosition,
          age: player.age,
          ca: 145,
          leadership: 16,
          morale: 62,
          happiness: 58,
          agreedPlayingTime: player.agreedPlayingTime,
          tier: 'TEAM_LEADER',
          influenceScore: 88,
        },
      ],
      concerns: [
        {
          id: 'con-1',
          clubId: club.id,
          playerId: player.id,
          playerName: player.name,
          concernType: 'PLAYING_TIME',
          severity: 'MEDIUM',
          summary: 'Wants more starts in the league.',
          createdDate: '2025-09-05',
          status: 'OPEN',
        },
      ],
      promises: [
        {
          id: 'prom-1',
          clubId: club.id,
          playerId: player.id,
          playerName: player.name,
          promiseType: 'PLAYING_TIME',
          description: 'Give regular starts over next 60 days',
          targetDate: '2025-11-05',
          status: 'ACTIVE',
          createdDate: '2025-09-06',
        },
      ],
      log: [],
      lastTeamMeetingDate: null,
      teamMeetingCooldownDays: 0,
    });

    vi.spyOn(apiClient, 'getMediaConferences').mockResolvedValue({
      clubId: club.id,
      mediaHeat: 35,
      pendingCount: 1,
      delegatePress: false,
      conferences: [
        {
          id: 'pc-1',
          clubId: club.id,
          fixtureId: 'fx-1',
          kind: 'PRE_MATCH',
          status: 'PENDING',
          questions: [
            {
              id: 'q1',
              category: 'OPPONENT',
              prompt: 'How do you rate tomorrow’s opponent?',
              options: [
                {
                  id: 'o1',
                  label: 'We respect them and feel ready.',
                  tone: 'POSITIVE',
                  moraleDelta: 3,
                  atmosphereDelta: 1,
                  mediaHeatDelta: 2,
                  boardConfidenceDelta: 1,
                  responseQuote: 'Ready for the challenge.',
                },
              ],
            },
          ],
          answers: {},
          delegated: false,
          summary: null,
          createdDate: '2025-09-10',
          completedDate: null,
          fixtureDate: '2025-09-11',
          opponentName: 'Arsenal',
          opponentShortName: 'ARS',
          isHome: true,
          homeGoals: null,
          awayGoals: null,
        },
      ],
    });

    const meetingSpy = vi.spyOn(apiClient, 'holdTeamMeeting').mockResolvedValue({
      accepted: true,
      tone: 'MOTIVATE',
      summary: 'The squad responded positively to your rallying cry.',
      avgMoraleDelta: 4,
      atmosphereDelta: 3,
      supportDelta: 2,
      affectedPlayers: 24,
      lastTeamMeetingDate: '2025-09-10',
      teamMeetingCooldownDays: 21,
      summaryMetrics: {
        teamCohesion: 80,
        dressingRoomAtmosphere: 69,
        managerialSupport: 74,
      },
    });

    const delegatePressSpy = vi.spyOn(apiClient, 'delegatePressConference').mockResolvedValue({
      ok: true,
      conference: {
        id: 'pc-1',
        clubId: club.id,
        fixtureId: 'fx-1',
        kind: 'PRE_MATCH',
        status: 'DELEGATED',
        questions: [],
        answers: {},
        delegated: true,
        summary: 'Assistant Manager kept the press briefing calm.',
        createdDate: '2025-09-10',
        completedDate: '2025-09-10',
      },
      moraleDelta: 2,
      atmosphereDelta: 1,
      mediaHeatDelta: -1,
      boardConfidenceDelta: 0,
      mediaHeat: 34,
      boardConfidence: 70,
      inboxMessage: {
        id: 'msg-1',
        date: '2025-09-10',
        category: 'NEWS',
        subject: 'Press Recap',
        body: 'Handled calmly.',
        sender: 'Assistant Manager',
        read: false,
        mandatoryAction: false,
      },
      event: {
        id: 'ev-1',
        clubId: club.id,
        date: '2025-09-10',
        eventType: 'PRESS_EFFECT',
        summary: 'Delegated press conference.',
        moraleDelta: 2,
        atmosphereDelta: 1,
      },
    });

    const promiseSpy = vi.spyOn(apiClient, 'actOnPromise').mockResolvedValue({
      ok: true,
      promise: {
        id: 'prom-1',
        clubId: club.id,
        playerId: player.id,
        promiseType: 'PLAYING_TIME',
        description: 'Give regular starts over next 60 days',
        targetDate: '2025-11-05',
        status: 'WITHDRAWN',
        createdDate: '2025-09-06',
      },
      event: {
        id: 'ev-2',
        clubId: club.id,
        date: '2025-09-10',
        eventType: 'PROMISE_BROKEN',
        summary: 'Retracted promise.',
        moraleDelta: -10,
        atmosphereDelta: -1,
      },
      player: {
        id: player.id,
        name: player.name,
        morale: 52,
        happiness: 46,
        transferStatus: 'NONE',
      },
      summary: { teamCohesion: 77, dressingRoomAtmosphere: 65, managerialSupport: 71 },
    });

    render(<DynamicsPage />);

    await waitFor(() => {
      expect(screen.getByTestId('dynamics-gauge-cohesion').textContent).toContain('78%');
      expect(screen.getByTestId('dynamics-gauge-atmosphere').textContent).toContain('66%');
      expect(screen.getByTestId('dynamics-gauge-support').textContent).toContain('72%');
      expect(screen.getAllByText(player.name).length).toBeGreaterThan(0);
    });

    // Retract promise
    fireEvent.click(screen.getByRole('button', { name: /^retract$/i }));
    await waitFor(() => expect(promiseSpy).toHaveBeenCalledWith('save-m4-ui', 'prom-1', 'RETRACT'));

    // Hold Team Meeting
    fireEvent.click(screen.getByRole('button', { name: /hold team meeting/i }));
    expect(screen.getByRole('dialog', { name: /hold team meeting/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /address squad/i }));
    await waitFor(() => expect(meetingSpy).toHaveBeenCalledWith('save-m4-ui', 'MOTIVATE'));

    // Open Press Conference modal & delegate to Assistant Manager
    fireEvent.click(screen.getByRole('button', { name: /attend press conference/i }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /send assistant manager/i })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole('button', { name: /send assistant manager/i }));
    await waitFor(() => {
      expect(delegatePressSpy).toHaveBeenCalledWith('save-m4-ui', 'pc-1');
      expect(screen.getByTestId('press-conference-result').textContent).toContain(
        'Assistant Manager kept the press briefing calm.',
      );
    });
  });

  it('loads chat options and submits response inside PlayerChatModal', async () => {
    const world = generateStarterWorld(202, 2025);
    const player = world.players[0];

    const optsSpy = vi.spyOn(apiClient, 'getPlayerChatOptions').mockResolvedValue({
      playerId: player.id,
      playerName: player.name,
      topic: 'MORALE_BOOST',
      canChat: true,
      cooldownRemainingDays: 0,
      options: [
        {
          id: 'opt-support',
          label: 'Back him warmly in training',
          tone: 'SUPPORTIVE',
          description: 'Reassure him of his value to the squad.',
          expectedMoraleDeltaRange: [4, 8],
        },
      ],
    });
    const chatSpy = vi.spyOn(apiClient, 'conductPlayerChat').mockResolvedValue({
      accepted: true,
      player,
      reactionText: 'Thanks boss, that really lifts me.',
      moraleDelta: 6,
      happinessDelta: 5,
      atmosphereDelta: 1,
      summary: { teamCohesion: 80, dressingRoomAtmosphere: 70, managerialSupport: 75 },
    });

    render(
      <PlayerChatModal
        playerId={player.id}
        playerName={player.name}
        onClose={() => {}}
      />,
    );

    await waitFor(() => {
      expect(optsSpy).toHaveBeenCalledWith('save-m4-ui', player.id, 'MORALE_BOOST');
      expect(screen.getByText(/back him warmly in training/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /say it/i }));
    await waitFor(() => {
      expect(chatSpy).toHaveBeenCalledWith('save-m4-ui', player.id, {
        topic: 'MORALE_BOOST',
        optionId: 'opt-support',
      });
      expect(screen.getByTestId('player-chat-result').textContent).toContain(
        'Thanks boss, that really lifts me.',
      );
    });
  });

  it('renders BoardPage ultimatum, submits a request, and triggers persuasion on rejected request', async () => {
    const world = generateStarterWorld(202, 2025);
    const club = world.clubs[0];

    const rejectedReq: BoardRequest = {
      id: 'br-1',
      clubId: club.id,
      requestType: 'UPGRADE_YOUTH',
      status: 'REJECTED',
      costUsd: 8_000_000,
      rationale: 'Build for the future',
      responseMessage: 'Now is not the right time financially.',
      persuaded: false,
      requestedDate: '2025-09-01',
      targetDate: null,
      completedDate: null,
    };

    vi.spyOn(apiClient, 'getBoardHub').mockResolvedValue({
      clubId: club.id,
      currentDate: '2025-09-10',
      club,
      boardConfidence: 64,
      managerState: {
        ...createDefaultManagerState(),
        ultimatum: {
          issuedDate: '2025-09-08',
          matchesRequired: 3,
          matchesPlayed: 1,
          pointsRequired: 4,
          pointsEarned: 1,
          description: 'Earn 4 points from the next 3 matches.',
        },
      },
      expectations: [
        {
          id: 'exp-1',
          clubId: club.id,
          seasonYear: 2025,
          competitionId: club.leagueId,
          expectationType: 'LEAGUE_FINISH',
          targetValue: 'Top 4 Finish',
          targetMaxPosition: 4,
          importance: 'REQUIRED',
          boardConfidence: 64,
          status: 'ON_TRACK',
        },
      ],
      ffp: {
        status: 'COMPLIANT',
        seasonIncomeUsd: 50_000_000,
        seasonExpenseUsd: 30_000_000,
        seasonNetUsd: 20_000_000,
        maxAllowedLossUsd: 105_000_000,
        projectedBreachUsd: 0,
        wageToRevenueRatio: 0.45,
        balanceUsd: club.balanceUsd,
        summaryMessage: 'Club finances are within FFP thresholds.',
      },
      requests: [rejectedReq],
      costs: {
        INCREASE_TRANSFER_BUDGET: 10_000_000,
        INCREASE_WAGE_BUDGET: 5_000_000,
        UPGRADE_TRAINING: 6_000_000,
        UPGRADE_MEDICAL: 5_000_000,
        UPGRADE_YOUTH: 8_000_000,
        EXPAND_STADIUM: 40_000_000,
      },
    });

    const createReqSpy = vi.spyOn(apiClient, 'createBoardRequest').mockResolvedValue({
      ok: true,
      approved: true,
      costUsd: 6_000_000,
      balanceDeltaUsd: -6_000_000,
      club,
      boardConfidence: 66,
      request: {
        id: 'br-2',
        clubId: club.id,
        requestType: 'UPGRADE_TRAINING',
        status: 'IN_PROGRESS',
        costUsd: 6_000_000,
        rationale: '',
        responseMessage: 'Approved. Construction begins immediately.',
        requestedDate: '2025-09-10',
        targetDate: '2025-12-10',
        completedDate: null,
      },
    });

    const persuadeSpy = vi.spyOn(apiClient, 'persuadeBoardRequest').mockResolvedValue({
      ok: true,
      approved: true,
      costUsd: 8_000_000,
      balanceDeltaUsd: -8_000_000,
      club,
      boardConfidence: 68,
      request: {
        ...rejectedReq,
        status: 'IN_PROGRESS',
        persuaded: true,
        responseMessage: 'You convinced the board to invest in youth.',
      },
    });

    render(<BoardPage />);

    await waitFor(() => {
      expect(screen.getByTestId('board-ultimatum-banner')).toBeTruthy();
      expect(screen.getByText('Top 4 Finish')).toBeTruthy();
    });

    const trainingCard = screen.getByTestId('board-request-card-UPGRADE_TRAINING');
    const submitBtn = trainingCard.querySelector('button')!;
    fireEvent.click(submitBtn);
    await waitFor(() =>
      expect(createReqSpy).toHaveBeenCalledWith('save-m4-ui', {
        requestType: 'UPGRADE_TRAINING',
        rationale: undefined,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /try to persuade/i }));
    await waitFor(() => expect(persuadeSpy).toHaveBeenCalledWith('save-m4-ui', 'br-1'));
  });

  it('handles JobsPage filtering, Apply -> Interview -> Accept, and Resign confirmation', async () => {
    const world = generateStarterWorld(202, 2025);
    const club = world.clubs[1];
    const nation = world.nations[0];

    const vacancy: EnrichedVacancy = {
      id: 'vac-1',
      clubId: club.id,
      leagueId: club.leagueId,
      tier: 1,
      minReputation: 6000,
      reason: 'Manager departed after poor run.',
      postedDate: '2025-09-09',
      status: 'OPEN',
      clubName: club.name,
      clubShortName: club.shortName,
      primaryColor: club.primaryColor,
      secondaryColor: club.secondaryColor,
      clubReputation: club.reputation,
      stadiumCapacity: club.stadiumCapacity,
      balanceUsd: club.balanceUsd,
      transferBudgetUsd: 25_000_000,
      wageBudgetWeeklyUsd: 800_000,
      boardConfidence: 55,
      leagueName: 'Premier League',
      nationId: nation.id,
      nationCode: nation.code,
      nationName: nation.name,
      isCurrentClub: false,
      reputationMatch: 'STRONG',
    };

    const questions: JobInterviewQuestion[] = [
      {
        id: 'iq1',
        topic: 'STYLE',
        prompt: 'What football philosophy will you bring?',
        options: [
          {
            id: 'io1',
            label: 'Balanced attacking football',
            style: 'BALANCED',
            scoreDelta: 30,
            feedback: 'Sounds sensible.',
          },
        ],
      },
    ];

    const getJobsSpy = vi.spyOn(apiClient, 'getJobsHub').mockResolvedValue({
      userClubId: world.clubs[0].id,
      currentDate: '2025-09-10',
      managerState: createDefaultManagerState(),
      managerReputationEstimate: 6800,
      vacancies: [vacancy],
      managerHistory: [],
      nations: world.nations,
      leagues: world.leagues,
    });

    const applySpy = vi.spyOn(apiClient, 'applyForJob').mockResolvedValue({
      ok: true,
      vacancy: { ...vacancy, status: 'INTERVIEWING' },
      questions,
    });
    const interviewSpy = vi.spyOn(apiClient, 'submitJobInterview').mockResolvedValue({
      ok: true,
      score: 84,
      passed: true,
      feedback: 'The board were impressed with your vision.',
      vacancy: { ...vacancy, status: 'OFFERED' },
    });
    const acceptSpy = vi.spyOn(apiClient, 'acceptJobOffer').mockResolvedValue({
      ok: true,
      userClubId: club.id,
      clubSlotKey: club.slotKey,
      club,
      managerState: createDefaultManagerState(),
      historyEntry: null,
    });
    const resignSpy = vi.spyOn(apiClient, 'resignFromClub').mockResolvedValue({
      ok: true,
      managerState: { ...createDefaultManagerState(), status: 'SACKED', sackReason: 'RESIGNED' },
      vacancies: [vacancy],
    });
    vi.spyOn(apiClient, 'listSaves').mockResolvedValue({ saves: [] });
    vi.spyOn(apiClient, 'listPacks').mockResolvedValue({ packs: [] });
    vi.spyOn(apiClient, 'getDashboard').mockRejectedValue(new Error('skip'));
    vi.spyOn(apiClient, 'getInbox').mockRejectedValue(new Error('skip'));

    render(<JobsPage />);

    await waitFor(() => expect(screen.getByText(club.name)).toBeTruthy());
    expect(screen.getByText('STRONG')).toBeTruthy();

    // Filter by nation
    fireEvent.change(screen.getByLabelText(/filter by nation/i), {
      target: { value: nation.id },
    });
    await waitFor(() =>
      expect(getJobsSpy).toHaveBeenCalledWith('save-m4-ui', { nationId: nation.id, tier: undefined }),
    );

    // Apply -> Interview -> Accept
    fireEvent.click(screen.getByRole('button', { name: /apply & interview/i }));
    await waitFor(() => {
      expect(applySpy).toHaveBeenCalledWith('save-m4-ui', 'vac-1');
      expect(screen.getByText(/balanced attacking football/i)).toBeTruthy();
    });
    fireEvent.click(screen.getByText(/balanced attacking football/i));
    fireEvent.click(screen.getByRole('button', { name: /submit interview/i }));
    await waitFor(() => {
      expect(interviewSpy).toHaveBeenCalledWith('save-m4-ui', 'vac-1', { iq1: 'io1' });
      expect(screen.getByTestId('job-interview-result').textContent).toContain('Score 84/100');
    });
    fireEvent.click(screen.getByRole('button', { name: /^accept offer$/i }));
    await waitFor(() => expect(acceptSpy).toHaveBeenCalledWith('save-m4-ui', 'vac-1'));

    // Resign flow
    fireEvent.click(screen.getByRole('button', { name: /resign from club/i }));
    expect(screen.getByRole('dialog', { name: /confirm resignation/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /confirm resign/i }));
    await waitFor(() => expect(resignSpy).toHaveBeenCalledWith('save-m4-ui'));
  });

  it('shows 1-on-1 Chat button and active concerns/promises pills on own-club PlayerProfilePage', () => {
    const world = generateStarterWorld(202, 2025);
    const club = world.clubs[0];
    const player = world.players.find((p) => p.clubId === club.id)!;

    useGameStore.setState({
      dashboard: {
        saveId: 'save-m4-ui',
        managerName: 'Coach',
        seasonYear: 2025,
        currentDate: '2025-09-10',
        currency: 'USD',
        language: 'EN',
        club,
        nextFixture: null,
        standingSummary: null,
        unreadInboxCount: 0,
        unreadMandatoryCount: 0,
        seasonComplete: false,
        squadSummary: { total: 25, available: 25, injured: 0, suspended: 0 },
        tactic: world.tactics[club.id],
      },
    });

    render(
      <PlayerProfilePage
        player={player}
        club={club}
        activeConcerns={[
          {
            id: 'c1',
            clubId: club.id,
            playerId: player.id,
            concernType: 'PLAYING_TIME',
            severity: 'MEDIUM',
            summary: 'Wants more league minutes',
            createdDate: '2025-09-01',
            status: 'OPEN',
          },
        ]}
        activePromises={[
          {
            id: 'p1',
            clubId: club.id,
            playerId: player.id,
            promiseType: 'NEW_CONTRACT',
            description: 'Offer new deal',
            targetDate: '2025-11-01',
            status: 'ACTIVE',
            createdDate: '2025-09-02',
          },
        ]}
      />,
    );

    expect(screen.getByRole('button', { name: /1-on-1 chat/i })).toBeTruthy();
    const pills = screen.getByTestId('player-dynamics-pills');
    expect(pills.textContent).toContain('Wants more league minutes');
    expect(pills.textContent).toContain('Offer new deal');
  });
});