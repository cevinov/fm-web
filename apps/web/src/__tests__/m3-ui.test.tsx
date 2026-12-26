import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  generateStarterWorld,
  maskPlayerForClub,
  type StaffProfile,
} from '@fm-web/engine';
import { AppShell } from '../components/layout/AppShell.js';
import { AcademyPage } from '../pages/AcademyPage.js';
import { MedicalPage } from '../pages/MedicalPage.js';
import { PlayerProfilePage } from '../pages/PlayerProfilePage.js';
import { ScoutingPage } from '../pages/ScoutingPage.js';
import { StaffPage } from '../pages/StaffPage.js';
import { TrainingPage } from '../pages/TrainingPage.js';
import { apiClient } from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';

describe('Milestone 3 Web UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useGameStore.getState().resetForTests();
    useGameStore.setState({ activeSaveId: 'save-m3-ui' });
  });

  it('renders new M3 nav tabs with badges and Global Search dropdown in AppShell', async () => {
    const onSelectPlayer = vi.fn();
    const globalSearch = vi.fn().mockResolvedValue({
      players: [
        {
          id: 'p-1',
          name: 'Cole Palmer',
          shortName: 'C. Palmer',
          primaryPosition: 'AMC',
          age: 23,
          clubId: 'c-1',
          clubName: 'Chelsea',
          isOwnPlayer: true,
          knowledgePct: 100,
          isMasked: false,
        },
      ],
      clubs: [],
      staff: [],
    });

    render(
      <AppShell
        clubName="Chelsea"
        primaryColor="#034694"
        currentDate="2025-08-16"
        unreadCount={2}
        criticalMedicalCount={3}
        pendingIntakeCount={7}
        activeTab="inbox"
        onSelectTab={() => {}}
        onContinue={() => {}}
        onGlobalSearch={globalSearch}
        onSelectSearchPlayer={onSelectPlayer}
      >
        <div>Body</div>
      </AppShell>,
    );

    expect(screen.getByRole('button', { name: /staff/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /scouting/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /training/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /medical/i }).textContent).toContain('3');
    expect(screen.getByRole('button', { name: /academy/i }).textContent).toContain('7');

    const input = screen.getByLabelText(/global search/i);
    fireEvent.change(input, { target: { value: 'cole' } });

    await waitFor(() => {
      expect(globalSearch).toHaveBeenCalledWith('cole');
      expect(screen.getByText(/Cole Palmer/)).toBeTruthy();
    });

    fireEvent.mouseDown(screen.getByText(/Cole Palmer/));
    expect(onSelectPlayer).toHaveBeenCalledWith('p-1');
  });

  it('displays masked attribute ranges and Assign Scout action on PlayerProfilePage', () => {
    const world = generateStarterWorld(101, 2025);
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const realMadrid = world.clubs.find((c) => c.slotKey === 'esp-t1-01')!;
    const target = world.players.find((p) => p.clubId === realMadrid.id)!;
    const masked = maskPlayerForClub(world, chelsea.id, target, 15);

    const { technical: _t, mental: _m, physical: _p, goalkeeping: _g, hidden: _h, ...rest } = target;
    render(
      <PlayerProfilePage
        player={{ ...rest, scouting: masked } as unknown as typeof target}
        club={realMadrid}
      />,
    );

    expect(screen.getAllByText(/Knowledge 15%/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /assign scout/i })).toBeTruthy();
    expect(screen.getByText(/Scouted Attribute Ranges/i)).toBeTruthy();
  });

  it('renders StaffPage coaching matrix, delegation toggles, and category assignment', async () => {
    const coach: StaffProfile = {
      id: 'st-1',
      clubId: 'c-1',
      name: 'Pep Helper',
      nationality: 'Spain',
      age: 42,
      role: 'COACH',
      wageWeeklyUsd: 12000,
      contractExpiry: '2028-06-30',
      attributes: {
        attacking: 17,
        defending: 14,
        tactical: 16,
        technical: 18,
        mental: 15,
        fitness: 12,
        goalkeeping: 5,
        workingWithYoungsters: 14,
        judgingPlayerAbility: 13,
        judgingPlayerPotential: 13,
        tacticalKnowledge: 16,
        physiotherapy: 4,
        sportsScience: 8,
        motivating: 16,
        determination: 16,
        levelOfDiscipline: 15,
      },
    };

    vi.spyOn(apiClient, 'getStaffHub').mockResolvedValue({
      clubId: 'c-1',
      staff: [coach],
      roleCaps: {
        ASSISTANT_MANAGER: 1,
        DIRECTOR_OF_FOOTBALL: 1,
        HEAD_OF_YOUTH: 1,
        CHIEF_SCOUT: 1,
        CHIEF_PHYSIO: 1,
        COACH: 5,
        GK_COACH: 2,
        FITNESS_COACH: 2,
        SCOUT: 6,
        PHYSIO: 4,
      },
      staffSummary: {
        coaching: 16,
        tacticalPrep: 15,
        medical: 12,
        sportsScience: 12,
        scouting: 13,
        youthDev: 14,
      },
      coachingMatrix: [
        { category: 'ATTACKING', stars: 4.5, workload: 'LIGHT', assignedStaffIds: ['st-1'], playersPerCoach: 11 },
        { category: 'DEFENDING', stars: 3.5, workload: 'AVERAGE', assignedStaffIds: ['st-1'], playersPerCoach: 18 },
        { category: 'TACTICAL', stars: 4.0, workload: 'AVERAGE', assignedStaffIds: ['st-1'], playersPerCoach: 18 },
        { category: 'TECHNICAL', stars: 4.5, workload: 'LIGHT', assignedStaffIds: ['st-1'], playersPerCoach: 11 },
        { category: 'FITNESS', stars: 2.0, workload: 'HEAVY', assignedStaffIds: [], playersPerCoach: 24 },
        { category: 'GOALKEEPING', stars: 1.0, workload: 'HEAVY', assignedStaffIds: [], playersPerCoach: 4 },
      ],
      coachingAssignments: [{ clubId: 'c-1', staffId: 'st-1', category: 'ATTACKING' }],
      delegation: { clubId: 'c-1', delegateTraining: false, delegateScouting: false, delegateU21: true },
      market: [],
      wageBudgetWeeklyUsd: 2_000_000,
      committedWagesWeeklyUsd: 1_500_000,
      wageHeadroomWeeklyUsd: 500_000,
      clubBalanceUsd: 50_000_000,
    });
    const delSpy = vi.spyOn(apiClient, 'updateDelegation').mockResolvedValue({
      ok: true,
      delegation: { clubId: 'c-1', delegateTraining: true, delegateScouting: false, delegateU21: true },
    });
    const assignSpy = vi.spyOn(apiClient, 'updateStaffAssignments').mockResolvedValue({
      ok: true,
      coachingAssignments: [
        { clubId: 'c-1', staffId: 'st-1', category: 'ATTACKING' },
        { clubId: 'c-1', staffId: 'st-1', category: 'DEFENDING' },
      ],
      coachingMatrix: [],
    });

    render(<StaffPage />);
    await waitFor(() => expect(screen.getByText('Pep Helper')).toBeTruthy());

    fireEvent.click(screen.getByLabelText(/Auto-Manage Training/i));
    await waitFor(() => expect(delSpy).toHaveBeenCalledWith('save-m3-ui', { delegateTraining: true }));

    fireEvent.click(screen.getByRole('button', { name: /Coaching Matrix/i }));
    await waitFor(() => expect(screen.getByLabelText(/Assign Pep Helper to DEFENDING/i)).toBeTruthy());
    fireEvent.click(screen.getByLabelText(/Assign Pep Helper to DEFENDING/i));
    await waitFor(() => expect(assignSpy).toHaveBeenCalled());
  });

  it('renders ScoutingPage, toggles Reveal Attributes, and switches Training/Medical/Academy hubs cleanly', async () => {
    vi.spyOn(apiClient, 'getScoutingHub').mockResolvedValue({
      clubId: 'c-1',
      revealAttributes: false,
      scouts: [],
      assignments: [],
      reports: [],
      leagues: [],
      nations: [],
    });
    const toggleSpy = vi.spyOn(apiClient, 'updateScoutingSettings').mockResolvedValue({
      ok: true,
      revealAttributes: true,
    });
    vi.spyOn(apiClient, 'getDashboard').mockRejectedValue(new Error('skip'));

    const { unmount } = render(<ScoutingPage />);
    await waitFor(() => expect(screen.getByText(/Fog-of-War ON/i)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Fog-of-War ON/i }));
    await waitFor(() => expect(toggleSpy).toHaveBeenCalledWith('save-m3-ui', true));
    unmount();

    // TrainingPage
    vi.spyOn(apiClient, 'getTrainingHub').mockResolvedValue({
      clubId: 'c-1',
      trainingFacility: 17,
      teamPlan: { clubId: 'c-1', focus: 'BALANCED', intensity: 'NORMAL', updatedDate: '2025-07-01' },
      coachingMatrix: [],
      players: [],
      developmentLog: [
        {
          id: 'd1',
          clubId: 'c-1',
          playerId: 'p1',
          playerName: 'Young Star',
          date: '2025-07-07',
          seasonYear: 2025,
          attributeKey: 'finishing',
          oldValue: 11,
          newValue: 12,
          delta: 1,
          reason: 'ATTACKING training (NORMAL)',
        },
      ],
    });
    const trainSpy = vi.spyOn(apiClient, 'updateTeamTraining').mockResolvedValue({
      ok: true,
      teamPlan: { clubId: 'c-1', focus: 'ATTACKING', intensity: 'NORMAL', updatedDate: '2025-07-01' },
    });
    const trView = render(<TrainingPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Attacking$/i })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /^Attacking$/i }));
    await waitFor(() => expect(trainSpy).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /Development Log/i }));
    await waitFor(() => expect(screen.getByText(/Young Star/)).toBeTruthy());
    trView.unmount();

    // MedicalPage
    vi.spyOn(apiClient, 'getMedicalHub').mockResolvedValue({
      clubId: 'c-1',
      medicalFacility: 16,
      staffMedical: 15,
      staffSportsScience: 14,
      recoveryMultiplier: 1.2,
      trainingIntensity: 'NORMAL',
      medicalStaff: [],
      criticalCount: 1,
      injuredCount: 0,
      players: [
        {
          playerId: 'p1',
          playerName: 'Tired Striker',
          primaryPosition: 'ST',
          age: 31,
          condition: 70,
          fatigue: 65,
          sharpness: 60,
          knockSeverity: 1,
          injuryDaysRemaining: 0,
          injuryType: null,
          restDaysRemaining: 0,
          lightRehab: false,
          playThroughKnock: false,
          riskScore: 78,
          riskLevel: 'CRITICAL',
          riskFactors: ['Heavy accumulated fatigue'],
        },
      ],
    });
    const medSpy = vi.spyOn(apiClient, 'applyMedicalAction').mockResolvedValue({
      ok: true,
      report: {
        playerId: 'p1',
        playerName: 'Tired Striker',
        primaryPosition: 'ST',
        age: 31,
        condition: 74,
        fatigue: 58,
        sharpness: 60,
        knockSeverity: 1,
        injuryDaysRemaining: 0,
        injuryType: null,
        restDaysRemaining: 0,
        lightRehab: false,
        playThroughKnock: true,
        riskScore: 88,
        riskLevel: 'CRITICAL',
        riskFactors: ['Playing through knock (2.5x re-injury risk)'],
      },
    });
    const medView = render(<MedicalPage />);
    await waitFor(() => expect(screen.getByText('Tired Striker')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Play w\/ Knock/i }));
    await waitFor(() =>
      expect(medSpy).toHaveBeenCalledWith('save-m3-ui', 'p1', {
        action: 'CLEAR_KNOCK_OVERRIDE',
        enabled: true,
      }),
    );
    medView.unmount();

    // AcademyPage
    const world = generateStarterWorld(101, 2025);
    const prospect = world.players.find((p) => p.squadTier === 'U21')!;
    vi.spyOn(apiClient, 'getAcademyHub').mockResolvedValue({
      clubId: 'c-1',
      facilities: { youth: 17, youthRecruitment: 16, juniorCoaching: 16 },
      headOfYouth: null,
      u21Squad: [prospect],
      eligibleToDemote: [],
      u21Table: [],
      u21Fixtures: [],
      youthIntakes: [
        {
          id: 'in-1',
          clubId: 'c-1',
          seasonYear: 2025,
          intakeDate: '2026-03-15',
          player: { ...prospect, id: 'p-new', name: 'Leo Wonderkid', age: 16 },
          status: 'PENDING',
        },
      ],
      pendingIntakeCount: 1,
    });
    const tierSpy = vi.spyOn(apiClient, 'setPlayerSquadTier').mockResolvedValue({
      ok: true,
      player: prospect,
    });
    const intakeSpy = vi.spyOn(apiClient, 'decideYouthIntake').mockResolvedValue({
      ok: true,
      status: 'SIGNED_U21',
      player: prospect,
    });
    render(<AcademyPage />);
    await waitFor(() => expect(screen.getByText(prospect.name)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Promote/i }));
    await waitFor(() => expect(tierSpy).toHaveBeenCalledWith('save-m3-ui', prospect.id, 'FIRST_TEAM'));

    fireEvent.click(screen.getByRole('button', { name: /Youth Intake/i }));
    await waitFor(() => expect(screen.getByText('Leo Wonderkid')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Sign U21/i }));
    await waitFor(() => expect(intakeSpy).toHaveBeenCalledWith('save-m3-ui', 'in-1', 'SIGN_U21'));
  });
});
