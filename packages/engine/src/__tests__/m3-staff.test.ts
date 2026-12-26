import { describe, it, expect } from 'vitest';
import {
  COACHING_CATEGORIES,
  FREE_AGENT_STAFF_CLUB_ID,
  STAFF_ROLE_CAPS,
  computeCoachingMatrix,
  createRng,
  generateStaffMarketPool,
  generateStarterWorld,
  getDefaultCoachingAssignments,
  hireStaffFromMarket,
  recomputeClubStaffSummary,
  releaseStaffMember,
  renewStaffContract,
  type StaffProfile,
} from '../index.js';

describe('Task 1: Milestone 3 Staff Manager, Coaching Matrix & Market', () => {
  it('seeds a deterministic 60-person staff market pool covering all 10 roles, default coaching assignments, and default delegation', () => {
    const worldA = generateStarterWorld(101, 2025);
    const worldB = generateStarterWorld(101, 2025);

    const marketA = worldA.staff.filter((s) => s.clubId === FREE_AGENT_STAFF_CLUB_ID);
    const marketB = worldB.staff.filter((s) => s.clubId === FREE_AGENT_STAFF_CLUB_ID);

    expect(marketA.length).toBeGreaterThanOrEqual(60);
    expect(marketA).toEqual(marketB);

    const rolesCovered = new Set(marketA.map((s) => s.role));
    expect(rolesCovered.size).toBe(10);

    // Every playable club has default coaching assignments and default delegation (delegateU21: true)
    const chelsea = worldA.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const assignments = (worldA.staffCoachingAssignments ?? []).filter((a) => a.clubId === chelsea.id);
    expect(assignments.length).toBeGreaterThan(0);

    const delegation = (worldA.clubDelegation ?? []).find((d) => d.clubId === chelsea.id);
    expect(delegation).toBeDefined();
    expect(delegation!.delegateU21).toBe(true);
    expect(delegation!.delegateTraining).toBe(false);
    expect(delegation!.delegateScouting).toBe(false);

    // Helper determinism check
    const standaloneA = generateStaffMarketPool(2025, createRng(777), 60);
    const standaloneB = generateStaffMarketPool(2025, createRng(777), 60);
    expect(standaloneA).toEqual(standaloneB);
  });

  it('computes half-star coaching matrix ratings (0.5..5.0) and reflects explicit category assignment workload changes', () => {
    const world = generateStarterWorld(42, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const clubStaff = world.staff.filter((s) => s.clubId === club.id);
    const squadSize = world.players.filter(
      (p) => p.clubId === club.id && p.squadTier !== 'U21',
    ).length;

    const defaults = getDefaultCoachingAssignments(club.id, clubStaff);
    const matrix = computeCoachingMatrix(clubStaff, defaults, squadSize);

    expect(matrix).toHaveLength(COACHING_CATEGORIES.length);
    for (const entry of matrix) {
      expect(entry.stars).toBeGreaterThanOrEqual(0.5);
      expect(entry.stars).toBeLessThanOrEqual(5);
      expect(Math.round(entry.stars * 2)).toBeCloseTo(entry.stars * 2, 5);
      expect(['LIGHT', 'AVERAGE', 'HEAVY']).toContain(entry.workload);
    }

    // Assigning zero coaches to ATTACKING drops stars to 0.5 and workload to HEAVY
    const withoutAttacking = defaults.filter((a) => a.category !== 'ATTACKING');
    const unassignedMatrix = computeCoachingMatrix(clubStaff, withoutAttacking, squadSize);
    const atkUnassigned = unassignedMatrix.find((m) => m.category === 'ATTACKING')!;
    expect(atkUnassigned.stars).toBe(0.5);
    expect(atkUnassigned.workload).toBe('HEAVY');

    // Hiring an extra elite coach assigned to ATTACKING raises stars and reduces workload
    const eliteCoach: StaffProfile = {
      id: 'staff-elite-coach',
      clubId: club.id,
      name: 'Elite Coach',
      nationality: 'Spain',
      age: 45,
      role: 'COACH',
      wageWeeklyUsd: 25_000,
      contractExpiry: '2029-06-30',
      attributes: {
        attacking: 20,
        defending: 18,
        tactical: 19,
        technical: 20,
        mental: 19,
        fitness: 16,
        goalkeeping: 10,
        workingWithYoungsters: 18,
        judgingPlayerAbility: 17,
        judgingPlayerPotential: 17,
        tacticalKnowledge: 19,
        physiotherapy: 5,
        sportsScience: 12,
        motivating: 20,
        determination: 20,
        levelOfDiscipline: 20,
      },
    };
    const withMore = computeCoachingMatrix(
      [...clubStaff, eliteCoach],
      [
        ...defaults,
        { clubId: club.id, staffId: eliteCoach.id, category: 'ATTACKING' },
      ],
      squadSize,
    );
    const atkBefore = matrix.find((m) => m.category === 'ATTACKING')!;
    const atkAfter = withMore.find((m) => m.category === 'ATTACKING')!;
    expect(atkAfter.stars).toBeGreaterThanOrEqual(atkBefore.stars);
    expect(atkAfter.playersPerCoach).toBeLessThan(atkBefore.playersPerCoach);
  });

  it('enforces role caps, wage budget checks, 4-week severance on release, renewal, and live staffSummary recomputation', () => {
    const world = generateStarterWorld(88, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const market = world.staff.filter((s) => s.clubId === FREE_AGENT_STAFF_CLUB_ID);

    // Role cap: club already has 1 ASSISTANT_MANAGER
    const assMan = market.find((s) => s.role === 'ASSISTANT_MANAGER')!;
    expect(STAFF_ROLE_CAPS.ASSISTANT_MANAGER).toBe(1);
    const blockedRoleCap = hireStaffFromMarket(world, club.id, assMan.id, {
      wageWeeklyUsd: 10_000,
      contractYears: 2,
    });
    expect(blockedRoleCap.error).toMatch(/maximum|cap|limit/i);

    // Release existing assistant manager -> pays 4-week severance and updates finance_ledger
    const oldAssMan = world.staff.find(
      (s) => s.clubId === club.id && s.role === 'ASSISTANT_MANAGER',
    )!;
    const balanceBefore = club.balanceUsd;
    const rel = releaseStaffMember(world, club.id, oldAssMan.id);
    expect(rel.error).toBeUndefined();
    expect(rel.severanceUsd).toBe(oldAssMan.wageWeeklyUsd * 4);
    expect(club.balanceUsd).toBe(balanceBefore - oldAssMan.wageWeeklyUsd * 4);
    expect(world.staff.some((s) => s.id === oldAssMan.id)).toBe(false);
    expect(
      (world.financeLedger ?? []).some(
        (e) => e.clubId === club.id && e.category === 'STAFF_WAGES' && e.amountUsd === -rel.severanceUsd!,
      ),
    ).toBe(true);

    // Wage budget check when hiring replacement with absurd wage
    const tooExpensive = hireStaffFromMarket(world, club.id, assMan.id, {
      wageWeeklyUsd: club.wageBudgetWeeklyUsd + 500_000,
      contractYears: 2,
    });
    expect(tooExpensive.error).toMatch(/wage budget/i);

    // Valid hire succeeds and recomputes staffSummary immediately
    assMan.attributes.attacking = 20;
    assMan.attributes.defending = 20;
    assMan.attributes.tactical = 20;
    assMan.attributes.tacticalKnowledge = 20;
    assMan.attributes.levelOfDiscipline = 20;
    assMan.attributes.motivating = 20;
    const hired = hireStaffFromMarket(world, club.id, assMan.id, {
      wageWeeklyUsd: 15_000,
      contractYears: 3,
    });
    expect(hired.error).toBeUndefined();
    expect(hired.staff!.clubId).toBe(club.id);
    expect(hired.staff!.contractExpiry).toBe('2028-06-30');
    expect(club.staffSummary).toEqual(recomputeClubStaffSummary(club.reputation, world.staff.filter((s) => s.clubId === club.id)));

    // Renewal extends contract cleanly
    const renewed = renewStaffContract(world, club.id, assMan.id, {
      wageWeeklyUsd: 18_000,
      contractYears: 4,
    });
    expect(renewed.error).toBeUndefined();
    expect(renewed.staff!.wageWeeklyUsd).toBe(18_000);
    expect(renewed.staff!.contractExpiry).toBe('2029-06-30');
  });
});
