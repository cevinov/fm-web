import { describe, expect, it } from 'vitest';
import {
  computeLockerRoomHierarchy,
  computeMatchReadiness,
  conductPlayerChat,
  createRng,
  evaluatePlayingTimeConcerns,
  generateStarterWorld,
  getPlayerChatOptions,
  holdTeamMeeting,
  resolveEligibleMatchTactic,
  type PlayerConcern,
  type PlayerPromise,
  type DynamicsEvent,
} from '../index.js';

function makeWorld(seed = 4201) {
  const world = generateStarterWorld(seed);
  const club = world.clubs.find((c) => !c.isOuterWorld)!;
  const players = world.players.filter((p) => p.clubId === club.id);
  const tactic = resolveEligibleMatchTactic(club, players, world.tactics);
  return { world, club, players, tactic };
}

describe('Milestone 4 — Locker Room Dynamics', () => {
  it('computes deterministic hierarchy tiers with capped Team Leaders and Highly Influential', () => {
    const { club, players } = makeWorld(4201);
    const a = computeLockerRoomHierarchy(club, players, ['W', 'W', 'D', 'W', 'W']);
    const b = computeLockerRoomHierarchy(club, players, ['W', 'W', 'D', 'W', 'W']);

    expect(a).toEqual(b);
    expect(a.tierCounts.TEAM_LEADER).toBeGreaterThanOrEqual(1);
    expect(a.tierCounts.TEAM_LEADER).toBeLessThanOrEqual(3);
    expect(a.tierCounts.HIGHLY_INFLUENTIAL).toBeLessThanOrEqual(5);
    expect(a.teamCohesion).toBeGreaterThanOrEqual(0);
    expect(a.teamCohesion).toBeLessThanOrEqual(100);
    expect(a.dressingRoomAtmosphere).toBeGreaterThanOrEqual(0);
    expect(a.managerialSupport).toBeGreaterThanOrEqual(0);

    // Recent losing run yields lower atmosphere than winning run
    const losing = computeLockerRoomHierarchy(club, players, ['L', 'L', 'L', 'L', 'L']);
    expect(losing.dressingRoomAtmosphere).toBeLessThan(a.dressingRoomAtmosphere);
  });

  it('opens playing-time concerns for starved stars, exempts YOUTH_PROSPECT, and resolves on minutes', () => {
    const { club, players } = makeWorld(4202);
    // Simulate 10 league matches played by teammate
    for (const p of players) {
      p.seasonStats = { ...p.seasonStats, appearances: 10, minutes: 900 };
      p.injuryDaysRemaining = 0;
      p.suspendedMatches = 0;
    }

    const star = players[0];
    star.agreedPlayingTime = 'STAR_PLAYER';
    star.seasonStats = { ...star.seasonStats, appearances: 2, minutes: 90 };

    const youth = players[players.length - 1];
    youth.agreedPlayingTime = 'YOUTH_PROSPECT';
    youth.seasonStats = { ...youth.seasonStats, appearances: 0, minutes: 0 };

    const res1 = evaluatePlayingTimeConcerns(
      club,
      players,
      [],
      [],
      '2025-10-06',
      createRng(100),
    );

    const starConcern = res1.concerns.find(
      (c) => c.playerId === star.id && c.concernType === 'PLAYING_TIME',
    );
    expect(starConcern).toBeDefined();
    expect(starConcern?.status).toBe('OPEN');
    expect(starConcern?.severity).toBe('HIGH');

    const youthConcern = res1.concerns.find(
      (c) => c.playerId === youth.id && c.concernType === 'PLAYING_TIME',
    );
    expect(youthConcern).toBeUndefined();

    // Give the star regular playing time and confirm resolution
    star.seasonStats = { ...star.seasonStats, appearances: 9, minutes: 810 };
    const res2 = evaluatePlayingTimeConcerns(
      club,
      players,
      res1.concerns,
      res1.promises,
      '2025-10-13',
      createRng(101),
    );

    const resolved = res2.concerns.find((c) => c.id === starConcern!.id);
    expect(resolved?.status).toBe('RESOLVED');
  });

  it('fulfills and breaks PlayerPromises with morale boosts, broken ripples, and cohesion updates', () => {
    const { club, players, tactic } = makeWorld(4203);
    const hierarchy = computeLockerRoomHierarchy(club, players);
    const leaderId = hierarchy.hierarchy.find((h) => h.tier === 'TEAM_LEADER')!.playerId;
    const leader = players.find((p) => p.id === leaderId)!;
    const teammate = players.find((p) => p.id !== leaderId)!;

    for (const p of players) {
      p.seasonStats = { ...p.seasonStats, appearances: 10, minutes: 900 };
      p.morale = 70;
      p.happiness = 70;
    }

    // 1. Broken promise triggers drop + transfer request concern + leader ripple
    leader.agreedPlayingTime = 'STAR_PLAYER';
    leader.seasonStats = { ...leader.seasonStats, appearances: 1, minutes: 90 };
    const brokenPromise: PlayerPromise = {
      id: 'prom-break-1',
      clubId: club.id,
      playerId: leader.id,
      promiseType: 'PLAYING_TIME',
      description: 'More starts promised',
      targetDate: '2025-10-20',
      status: 'ACTIVE',
      createdDate: '2025-08-20',
    };

    const mateBefore = teammate.morale;
    const cohesionBefore = club.tacticalCohesion ?? 72;
    const brokenRes = evaluatePlayingTimeConcerns(
      club,
      players,
      [],
      [brokenPromise],
      '2025-10-20',
      createRng(555),
    );

    expect(brokenRes.promises[0].status).toBe('BROKEN');
    expect(leader.morale).toBeLessThanOrEqual(52);
    expect(teammate.morale).toBeLessThan(mateBefore);
    expect(
      brokenRes.concerns.some(
        (c) => c.playerId === leader.id && c.concernType === 'TRANSFER_REQUEST',
      ),
    ).toBe(true);

    // Cohesion gradually feeds into computeMatchReadiness
    const readinessAfterDrop = computeMatchReadiness(
      club,
      players.slice(0, 11),
      tactic,
      { isHome: true, isDerby: false, isBigMatch: false },
      createRng(99),
    );
    expect(club.tacticalCohesion).toBeLessThanOrEqual(cohesionBefore);
    expect(readinessAfterDrop.cohesionMultiplier).toBeLessThan(1.06);

    // 2. Fulfilled promise raises morale/happiness strongly and resolves open concern
    leader.morale = 50;
    leader.happiness = 50;
    leader.seasonStats = { ...leader.seasonStats, appearances: 10, minutes: 850 };
    const fulfilledPromise: PlayerPromise = {
      id: 'prom-ok-1',
      clubId: club.id,
      playerId: leader.id,
      promiseType: 'PLAYING_TIME',
      description: 'Regular starts',
      targetDate: '2025-11-30',
      status: 'ACTIVE',
      createdDate: '2025-09-30',
    };
    const openConcern: PlayerConcern = {
      id: 'c-1',
      clubId: club.id,
      playerId: leader.id,
      concernType: 'PLAYING_TIME',
      severity: 'HIGH',
      summary: 'Wants minutes',
      createdDate: '2025-09-25',
      status: 'OPEN',
    };

    const okRes = evaluatePlayingTimeConcerns(
      club,
      players,
      [openConcern],
      [fulfilledPromise],
      '2025-10-27',
      createRng(556),
    );
    expect(okRes.promises[0].status).toBe('FULFILLED');
    expect(leader.morale).toBeGreaterThanOrEqual(62);
    expect(okRes.concerns[0].status).toBe('RESOLVED');
  });

  it('applies 14-day cooldown per topic for 1-on-1 chats and creates tracked promises', () => {
    const { club, players } = makeWorld(4204);
    const p = players[0];
    p.morale = 60;
    p.happiness = 60;

    const options = getPlayerChatOptions(p, 'PLAYING_TIME', '2025-09-01', []);
    expect(options.length).toBeGreaterThanOrEqual(3);

    const state: {
      concerns: PlayerConcern[];
      promises: PlayerPromise[];
      events: DynamicsEvent[];
    } = {
      concerns: [
        {
          id: 'c-pt-1',
          clubId: club.id,
          playerId: p.id,
          concernType: 'PLAYING_TIME',
          severity: 'HIGH',
          summary: 'Needs games',
          createdDate: '2025-08-25',
          status: 'OPEN',
        },
      ],
      promises: [],
      events: [],
    };

    const first = conductPlayerChat(
      club,
      p,
      'PLAYING_TIME',
      'pt_promise_starts',
      '2025-09-01',
      state,
      createRng(701),
    );
    expect(first.accepted).toBe(true);
    expect(first.promiseCreated?.promiseType).toBe('PLAYING_TIME');
    expect(first.concernUpdated?.status).toBe('RESOLVED');
    expect(state.promises).toHaveLength(1);
    expect(state.events).toHaveLength(1);

    // Same topic within 14 days is blocked
    const blocked = conductPlayerChat(
      club,
      p,
      'PLAYING_TIME',
      'pt_compete',
      '2025-09-10',
      state,
      createRng(702),
    );
    expect(blocked.accepted).toBe(false);
    expect(blocked.error).toMatch(/Wait 5 more day/);

    // Different topic is allowed immediately
    const otherTopic = conductPlayerChat(
      club,
      p,
      'PRAISE_FORM',
      'pf_delighted',
      '2025-09-10',
      state,
      createRng(703),
    );
    expect(otherTopic.accepted).toBe(true);

    // Same topic after 14 days is allowed again
    const allowedAgain = conductPlayerChat(
      club,
      p,
      'PLAYING_TIME',
      'pt_allow_loan_transfer',
      '2025-09-16',
      state,
      createRng(704),
    );
    expect(allowedAgain.accepted).toBe(true);
    expect(allowedAgain.transferListed).toBe(true);
    expect(p.transferStatus).toBe('TRANSFER_LISTED');
  });

  it('enforces 21-day cooldown on squad team meetings and boosts morale', () => {
    const { club, players } = makeWorld(4205);
    for (const p of players) {
      p.morale = 58;
      p.happiness = 58;
    }

    const res1 = holdTeamMeeting(
      club,
      players,
      'MOTIVATE',
      '2025-09-01',
      null,
      createRng(801),
    );
    expect(res1.accepted).toBe(true);
    expect(res1.affectedPlayers).toBeGreaterThan(0);
    expect(res1.avgMoraleDelta).toBeGreaterThan(0);
    expect(res1.event?.eventType).toBe('TEAM_MEETING');

    const blocked = holdTeamMeeting(
      club,
      players,
      'PRAISE_RUN',
      '2025-09-15',
      '2025-09-01',
      createRng(802),
    );
    expect(blocked.accepted).toBe(false);
    expect(blocked.error).toMatch(/7 more day/);

    const allowed = holdTeamMeeting(
      club,
      players,
      'TAKE_PRESSURE_OFF',
      '2025-09-23',
      '2025-09-01',
      createRng(803),
    );
    expect(allowed.accepted).toBe(true);
  });
});
