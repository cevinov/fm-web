import { describe, it, expect } from 'vitest';
import {
  advanceOneDay,
  createRng,
  decideYouthIntakeCandidate,
  generateAnnualYouthIntake,
  generateStarterWorld,
  generateU21FixturesForLeague,
  resolveEligibleMatchTactic,
  rolloverSeason,
  setPlayerSquadTier,
  simulateU21FixturesForDate,
} from '../index.js';

describe('Task 4: Youth Academy, U21 League, March 15 Intake & Day-Tick Wiring', () => {
  it('isolates U21 players from first-team tactics and allows promote/demote cleanly', () => {
    const world = generateStarterWorld(101, 2025);
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const squad = world.players.filter((p) => p.clubId === chelsea.id);

    const u21Players = squad.filter((p) => p.squadTier === 'U21');
    expect(u21Players.length).toBeGreaterThanOrEqual(4);

    // Tactics eligibility excludes U21 players
    const tactic = resolveEligibleMatchTactic(chelsea, squad, world.tactics);
    const u21Ids = new Set(u21Players.map((p) => p.id));
    for (const slot of tactic.slots) {
      expect(u21Ids.has(slot.playerId)).toBe(false);
    }

    // Promote a U21 prospect -> eligible for first team
    const prospect = u21Players[0];
    const promoted = setPlayerSquadTier(world, chelsea.id, prospect.id, 'FIRST_TEAM');
    expect(promoted.error).toBeUndefined();
    expect(prospect.squadTier).toBe('FIRST_TEAM');

    // Cannot demote a 24+ player to U21
    const senior = squad.find((p) => p.age >= 24 && p.squadTier !== 'U21')!;
    const badDemote = setPlayerSquadTier(world, chelsea.id, senior.id, 'U21');
    expect(badDemote.error).toMatch(/21|age/i);
  });

  it('generates and simulates weekly U21 league fixtures awarding sharpness, ratings, and devXp', () => {
    const world = generateStarterWorld(202, 2025);
    const engT1 = world.leagues.find((l) => l.slotKey === 'eng-t1')!;
    const engClubs = world.clubs.filter((c) => c.leagueId === engT1.id);
    const fixtures = generateU21FixturesForLeague(
      engT1.id,
      engClubs.map((c) => c.id),
      2025,
      createRng(444),
    );
    expect(fixtures.length).toBeGreaterThan(100);
    world.u21Fixtures = fixtures;

    const firstDate = fixtures[0].date;
    const sampleClub = engClubs[0];
    const sampleU21 = world.players.find(
      (p) => p.clubId === sampleClub.id && p.squadTier === 'U21',
    )!;
    const xpBefore = sampleU21.devXp ?? 0;

    const played = simulateU21FixturesForDate(world, firstDate, createRng(555));
    expect(played.length).toBeGreaterThan(0);
    expect(played.every((f) => f.status === 'PLAYED')).toBe(true);
    expect(played.every((f) => f.homeGoals !== null && f.awayGoals !== null)).toBe(true);

    // At least one U21 player in the league gained devXp and season appearances
    const allU21 = world.players.filter(
      (p) => engClubs.some((c) => c.id === p.clubId) && p.squadTier === 'U21',
    );
    expect(allU21.some((p) => (p.devXp ?? 0) > xpBefore || p.seasonStats.appearances > 0)).toBe(
      true,
    );
  });

  it('generates March 15 Youth Intake weighted by facilities & Head of Youth and handles Sign/Promote/Release', () => {
    const world = generateStarterWorld(303, 2025);
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    chelsea.facilities.youth = 20;
    chelsea.facilities.youthRecruitment = 20;
    chelsea.facilities.juniorCoaching = 20;

    const candidates = generateAnnualYouthIntake(
      world,
      chelsea.id,
      '2026-03-15',
      createRng(777),
    );
    expect(candidates.length).toBeGreaterThanOrEqual(6);
    expect(candidates.length).toBeLessThanOrEqual(8);
    expect(candidates.every((c) => c.player.age >= 15 && c.player.age <= 17)).toBe(true);
    expect(candidates.every((c) => c.status === 'PENDING')).toBe(true);

    // SIGN_U21 adds player to U21 squad on low youth contract
    const c1 = candidates[0];
    const signRes = decideYouthIntakeCandidate(world, chelsea.id, c1.id, 'SIGN_U21');
    expect(signRes.error).toBeUndefined();
    expect(c1.status).toBe('SIGNED_U21');
    const signedPlayer = world.players.find((p) => p.id === c1.player.id)!;
    expect(signedPlayer.squadTier).toBe('U21');
    expect(signedPlayer.isYouthContract).toBe(true);
    expect(signedPlayer.wageWeeklyUsd).toBeLessThanOrEqual(5_000);

    // PROMOTE adds player straight to FIRST_TEAM
    const c2 = candidates[1];
    const promoteRes = decideYouthIntakeCandidate(world, chelsea.id, c2.id, 'PROMOTE');
    expect(promoteRes.error).toBeUndefined();
    expect(c2.status).toBe('PROMOTED');
    expect(world.players.find((p) => p.id === c2.player.id)!.squadTier).toBe('FIRST_TEAM');

    // RELEASE leaves player out of club
    const c3 = candidates[2];
    const releaseRes = decideYouthIntakeCandidate(world, chelsea.id, c3.id, 'RELEASE');
    expect(releaseRes.error).toBeUndefined();
    expect(c3.status).toBe('RELEASED');
    expect(world.players.some((p) => p.id === c3.player.id)).toBe(false);
  });

  it('wires daily scouting, rest-day decay, Monday training, March 15 youth intake, and rollover U21 refresh', () => {
    const world = generateStarterWorld(404, 2025);
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const realMadrid = world.clubs.find((c) => c.slotKey === 'esp-t1-01')!;
    const target = world.players.find((p) => p.clubId === realMadrid.id)!;
    const scout = world.staff.find((s) => s.clubId === chelsea.id && s.role === 'CHIEF_SCOUT')!;

    world.scoutingAssignments = [
      {
        id: 'assign-day-tick',
        clubId: chelsea.id,
        scoutStaffId: scout.id,
        targetType: 'PLAYER',
        targetId: target.id,
        knowledgePct: 10,
        status: 'ACTIVE',
        startedDate: world.currentDate,
      },
    ];

    const resting = world.players.find((p) => p.clubId === chelsea.id)!;
    resting.restDaysRemaining = 2;

    // 2025-07-06 (Sunday) -> 2025-07-07 (Monday) triggers weekly training tick
    world.currentDate = '2025-07-06';
    const monTick = advanceOneDay(world, chelsea.id, createRng(808));
    expect(monTick.world.currentDate).toBe('2025-07-07');
    expect(monTick.world.players.find((p) => p.id === resting.id)!.restDaysRemaining).toBe(1);
    expect(monTick.world.scoutingAssignments![0].knowledgePct).toBeGreaterThan(10);

    // 2026-03-14 -> 2026-03-15 triggers Annual Youth Intake + Inbox alert
    monTick.world.currentDate = '2026-03-14';
    const intakeTick = advanceOneDay(monTick.world, chelsea.id, createRng(909));
    expect(intakeTick.world.currentDate).toBe('2026-03-15');
    expect(
      (intakeTick.world.youthIntakes ?? []).filter((y) => y.clubId === chelsea.id).length,
    ).toBeGreaterThanOrEqual(6);
    expect(
      intakeTick.world.inbox.some((m) => m.subject.toLowerCase().includes('youth intake')),
    ).toBe(true);

    // Season rollover refreshes U21 fixtures for the next season
    const rolled = rolloverSeason(intakeTick.world, createRng(1010));
    expect(
      (rolled.world.u21Fixtures ?? []).some((f) => f.seasonYear === 2026),
    ).toBe(true);
  });
});