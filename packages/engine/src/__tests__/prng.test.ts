import { describe, it, expect } from 'vitest';
import {
  createRng,
  clampAttr,
  POSITION_CODES,
  type PlayerTechnicalAttrs,
  type PlayerMentalAttrs,
  type PlayerPhysicalAttrs,
  type PlayerGkAttrs,
  type PlayerHiddenAttrs,
  type Club,
  type Player,
  type Tactic,
  type Fixture,
  type MatchReport,
  type WorldSnapshot,
} from '../index.js';

describe('createRng', () => {
  it('produces identical sequences for the same seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    expect(Array.from({ length: 10 }, () => a.next())).toEqual(
      Array.from({ length: 10 }, () => b.next()),
    );
  });

  it('bounds int(min, max) inclusively and clamps FM attributes to 1..20', () => {
    const rng = createRng(99);
    const rolls = Array.from({ length: 200 }, () => rng.int(1, 20));
    expect(Math.min(...rolls)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...rolls)).toBeLessThanOrEqual(20);
    expect(clampAttr(0)).toBe(1);
    expect(clampAttr(25)).toBe(20);
    expect(clampAttr(NaN)).toBe(10);
    expect(clampAttr(Infinity)).toBe(10);
    expect(clampAttr(-Infinity)).toBe(10);
    expect(clampAttr(14.6)).toBe(15);
  });

  it('supports float, gaussian, pick, shuffle, and deterministic fork', () => {
    const rng = createRng(777);
    const floats = Array.from({ length: 100 }, () => rng.float(-5, 5));
    for (const f of floats) {
      expect(f).toBeGreaterThanOrEqual(-5);
      expect(f).toBeLessThan(5);
    }

    const samples = Array.from({ length: 200 }, () => rng.gaussian(10, 2));
    const mean = samples.reduce((acc, v) => acc + v, 0) / samples.length;
    expect(mean).toBeGreaterThan(8.5);
    expect(mean).toBeLessThan(11.5);

    const items = ['a', 'b', 'c', 'd'] as const;
    const picked = rng.pick(items);
    expect(items).toContain(picked);
    expect(() => rng.pick([])).toThrow();

    const shuffled = rng.shuffle(items);
    expect(shuffled).toHaveLength(items.length);
    expect([...shuffled].sort()).toEqual([...items].sort());
    expect(items).toEqual(['a', 'b', 'c', 'd']);

    const forkA1 = createRng(100).fork(7);
    const forkA2 = createRng(100).fork(7);
    const forkB = createRng(100).fork(8);
    expect(Array.from({ length: 5 }, () => forkA1.next())).toEqual(
      Array.from({ length: 5 }, () => forkA2.next()),
    );
    expect(Array.from({ length: 5 }, () => forkA1.next())).not.toEqual(
      Array.from({ length: 5 }, () => forkB.next()),
    );
  });
});

describe('FM domain type invariants', () => {
  it('exposes all 14 canonical FM position codes and full 46+10 attribute structure', () => {
    expect(POSITION_CODES).toEqual([
      'GK',
      'DL',
      'DC',
      'DR',
      'WBL',
      'DM',
      'WBR',
      'ML',
      'MC',
      'MR',
      'AML',
      'AMC',
      'AMR',
      'ST',
    ]);

    const technical: PlayerTechnicalAttrs = {
      corners: 12,
      crossing: 13,
      dribbling: 15,
      finishing: 16,
      firstTouch: 16,
      freeKickTaking: 14,
      heading: 10,
      longShots: 14,
      longThrows: 8,
      marking: 7,
      passing: 16,
      penaltyTaking: 15,
      tackling: 8,
      technique: 17,
    };
    const mental: PlayerMentalAttrs = {
      aggression: 10,
      anticipation: 15,
      bravery: 11,
      composure: 16,
      concentration: 14,
      decisions: 15,
      determination: 16,
      flair: 17,
      leadership: 12,
      offTheBall: 16,
      positioning: 9,
      teamwork: 14,
      vision: 17,
      workRate: 14,
    };
    const physical: PlayerPhysicalAttrs = {
      acceleration: 15,
      agility: 16,
      balance: 15,
      jumpingReach: 10,
      naturalFitness: 15,
      pace: 14,
      stamina: 15,
      strength: 11,
    };
    const goalkeeping: PlayerGkAttrs = {
      aerialReach: 2,
      commandOfArea: 2,
      communication: 3,
      eccentricity: 4,
      firstTouch: 15,
      handling: 2,
      kicking: 3,
      oneOnOnes: 2,
      reflexes: 2,
      rushingOut: 2,
    };
    const hidden: PlayerHiddenAttrs = {
      ca: 165,
      pa: 180,
      consistency: 15,
      importantMatches: 16,
      injuryProneness: 6,
      professionalism: 16,
      ambition: 17,
      loyalty: 12,
      temperament: 14,
      adaptability: 14,
    };

    expect(Object.keys(technical)).toHaveLength(14);
    expect(Object.keys(mental)).toHaveLength(14);
    expect(Object.keys(physical)).toHaveLength(8);
    expect(Object.keys(goalkeeping)).toHaveLength(10);
    expect(Object.keys(hidden)).toHaveLength(10);

    const positions = Object.fromEntries(
      POSITION_CODES.map((code) => [code, code === 'AMC' ? 20 : 1]),
    ) as Player['positions'];

    const club: Club = {
      id: 'club-1',
      slotKey: 'eng-t1-01',
      name: 'West London Blues',
      shortName: 'WLB',
      nationId: 'nation-eng',
      leagueId: 'league-eng-t1',
      isOuterWorld: false,
      primaryColor: '#034694',
      secondaryColor: '#FFFFFF',
      reputation: 8800,
      stadiumName: 'Bridge Arena',
      stadiumCapacity: 40343,
      balanceUsd: 120_000_000,
      transferBudgetUsd: 65_000_000,
      wageBudgetWeeklyUsd: 3_500_000,
      facilities: {
        training: 18,
        youth: 18,
        medical: 17,
        youthRecruitment: 18,
        juniorCoaching: 17,
      },
      staffSummary: {
        coaching: 17,
        tacticalPrep: 17,
        medical: 17,
        sportsScience: 16,
        scouting: 17,
        youthDev: 18,
      },
    };

    const player: Player = {
      id: 'player-1',
      clubId: club.id,
      name: 'Test Playmaker',
      shortName: 'Playmaker',
      nationality: 'England',
      age: 23,
      dateOfBirth: '2002-05-06',
      preferredFoot: 'LEFT',
      positions,
      primaryPosition: 'AMC',
      technical,
      mental,
      physical,
      goalkeeping,
      hidden,
      condition: 98,
      sharpness: 90,
      fatigue: 5,
      morale: 85,
      form: 7.4,
      knockSeverity: 0,
      injuryDaysRemaining: 0,
      injuryType: null,
      suspendedMatches: 0,
      shirtNumber: 20,
      marketValueUsd: 95_000_000,
      wageWeeklyUsd: 180_000,
      contractExpiry: '2031-06-30',
      agreedPlayingTime: 'STAR_PLAYER',
      seasonStats: {
        appearances: 0,
        goals: 0,
        assists: 0,
        yellowCards: 0,
        redCards: 0,
        avgRating: 0,
        minutes: 0,
      },
    };

    const tactic: Tactic = {
      id: 'tactic-1',
      clubId: club.id,
      name: 'Control 4-2-3-1',
      formation: '4-2-3-1',
      mentality: 'POSITIVE',
      instructions: {
        passingDirectness: 'SHORTER',
        tempo: 'HIGHER',
        width: 'STANDARD',
        playOutOfDefence: true,
        boxApproach: 'WORK_BALL_INTO_BOX',
        focusPlay: 'BALANCED',
        whenPossessionLost: 'COUNTER_PRESS',
        whenPossessionWon: 'COUNTER',
        gkDistribution: 'SHORT_ROLL',
        defensiveLine: 'HIGHER',
        lineOfEngagement: 'HIGH_PRESS',
        pressingIntensity: 'MORE_OFTEN',
        preventShortGkDistribution: true,
        tacklingIntensity: 'STANDARD',
      },
      slots: [
        {
          slotIndex: 0,
          position: 'AMC',
          role: 'ATTACKING_MIDFIELDER',
          duty: 'SUPPORT',
          playerId: player.id,
          x: 0.5,
          y: 0.68,
        },
      ],
      benchIds: [],
      familiarity: 80,
    };

    const fixture: Fixture = {
      id: 'fix-1',
      leagueId: club.leagueId,
      seasonYear: 2025,
      round: 1,
      date: '2025-08-16',
      homeClubId: club.id,
      awayClubId: 'club-2',
      status: 'SCHEDULED',
      homeGoals: null,
      awayGoals: null,
    };

    const world: WorldSnapshot = {
      seed: 42,
      seasonYear: 2025,
      currentDate: '2025-08-01',
      nations: [{ id: 'nation-eng', code: 'ENG', name: 'England' }],
      leagues: [
        {
          id: 'league-eng-t1',
          slotKey: 'eng-t1',
          nationId: 'nation-eng',
          name: 'Premier Tier',
          tier: 1,
          teamCount: 20,
          promotionSpots: 0,
          promotionPlayoffSpots: 0,
          relegationSpots: 3,
          relegationPlayoffSpots: 0,
          reputation: 9200,
        },
      ],
      clubs: [club],
      players: [player],
      staff: [],
      tactics: { [club.id]: tactic },
      fixtures: [fixture],
      inbox: [],
    };

    const report: MatchReport = {
      fixtureId: fixture.id,
      homeClubId: club.id,
      awayClubId: 'club-2',
      homeGoals: 2,
      awayGoals: 1,
      stats: {
        home: {
          possession: 58,
          shots: 14,
          shotsOnTarget: 6,
          bigChances: 3,
          xg: 1.95,
          passesAttempted: 520,
          passesCompleted: 455,
          passAccuracy: 87.5,
          tackles: 18,
          fouls: 9,
          corners: 7,
          saves: 3,
          yellowCards: 1,
          redCards: 0,
          offsides: 2,
        },
        away: {
          possession: 42,
          shots: 8,
          shotsOnTarget: 4,
          bigChances: 1,
          xg: 0.85,
          passesAttempted: 370,
          passesCompleted: 300,
          passAccuracy: 81.1,
          tackles: 21,
          fouls: 12,
          corners: 3,
          saves: 4,
          yellowCards: 2,
          redCards: 0,
          offsides: 1,
        },
      },
      playerRatings: { [player.id]: 8.1 },
      events: [],
      momentumTimeline: [{ minute: 1, homeMomentum: 10 }],
      injuries: [],
      fatigueDelta: { [player.id]: 12 },
    };

    expect(world.clubs[0].slotKey).toBe('eng-t1-01');
    expect(report.homeGoals).toBe(2);
  });
});
