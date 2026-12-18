import { describe, it, expect } from 'vitest';
import {
  generateStarterWorld,
  createDefaultTactic,
  resolveBackgroundMatch,
  computeLeagueTable,
  rolloverSeason,
  advanceOneDay,
  applyMatchReportToWorld,
  getFifaBreakRanges,
  createRng,
  type Fixture,
  type Tactic,
} from '../index.js';

describe('AI Match Resolver Calibration & Season Promotion/Relegation', () => {
  it('hits realistic football goal distribution and rewards fit/happy/well-staffed clubs', () => {
    const world = generateStarterWorld(2025, 2025);
    const clubs = world.clubs.filter((c) => c.leagueId === world.leagues[0].id);
    const rng = createRng(4242);
    let totalGoals = 0;
    let homeWins = 0;
    let awayWins = 0;
    const N = 120;
    for (let i = 0; i < N; i++) {
      const home = clubs[i % clubs.length];
      const away = clubs[(i + 5) % clubs.length];
      const hs = world.players.filter((p) => p.clubId === home.id);
      const as = world.players.filter((p) => p.clubId === away.id);
      const rep = resolveBackgroundMatch({
        fixtureId: `cal-${i}`,
        seed: rng.int(1, 1e9),
        homeClub: home,
        awayClub: away,
        homeSquad: hs,
        awaySquad: as,
        homeTactic: createDefaultTactic(home.id, hs),
        awayTactic: createDefaultTactic(away.id, as),
      });
      totalGoals += rep.homeGoals + rep.awayGoals;
      if (rep.homeGoals > rep.awayGoals) homeWins++;
      else if (rep.awayGoals > rep.homeGoals) awayWins++;

      expect(rep.stats.home.possession + rep.stats.away.possession).toBeCloseTo(100, 1);
      expect(rep.stats.home.xg).toBeGreaterThanOrEqual(0);
      expect(rep.stats.away.xg).toBeGreaterThanOrEqual(0);
      expect(Object.keys(rep.playerRatings).length).toBeGreaterThanOrEqual(22);
      for (const rating of Object.values(rep.playerRatings)) {
        expect(rating).toBeGreaterThanOrEqual(1.0);
        expect(rating).toBeLessThanOrEqual(10.0);
      }
      for (const delta of Object.values(rep.fatigueDelta)) {
        expect(delta).toBeGreaterThanOrEqual(0);
      }
    }
    const avgGoals = totalGoals / N;
    expect(avgGoals).toBeGreaterThanOrEqual(2.1);
    expect(avgGoals).toBeLessThanOrEqual(3.3);
    expect(homeWins).toBeGreaterThan(awayWins);

    // Holistic realism: identical squads, one fit/happy/elite staff vs fatigued/unhappy/poor staff
    const baseClub = clubs[0];
    const baseSquad = world.players.filter((p) => p.clubId === baseClub.id);
    const strongClub = {
      ...baseClub,
      tacticalCohesion: 92,
      facilities: { ...baseClub.facilities, training: 19, medical: 19 },
      staffSummary: { ...baseClub.staffSummary, coaching: 19, tacticalPrep: 19, medical: 19, sportsScience: 19 },
    };
    const weakClub = {
      ...baseClub,
      id: 'weak-clone',
      tacticalCohesion: 40,
      facilities: { ...baseClub.facilities, training: 5, medical: 5 },
      staffSummary: { ...baseClub.staffSummary, coaching: 5, tacticalPrep: 5, medical: 5, sportsScience: 5 },
    };
    const fitSquad = baseSquad.map((p) => ({
      ...p,
      condition: 98,
      sharpness: 95,
      morale: 92,
      happiness: 92,
      form: 7.8,
      knockSeverity: 0 as const,
    }));
    const tiredSquad = baseSquad.map((p) => ({
      ...p,
      clubId: 'weak-clone',
      condition: 68,
      sharpness: 55,
      morale: 25,
      happiness: 25,
      form: 5.8,
      knockSeverity: 1 as const,
    }));
    let strongPts = 0;
    let weakPts = 0;
    let strongInjuries = 0;
    let weakInjuries = 0;
    for (let i = 0; i < 60; i++) {
      const strongIsHome = i % 2 === 0;
      const rep = resolveBackgroundMatch({
        fixtureId: `hol-${i}`,
        seed: 5000 + i,
        homeClub: strongIsHome ? strongClub : weakClub,
        awayClub: strongIsHome ? weakClub : strongClub,
        homeSquad: strongIsHome ? fitSquad : tiredSquad,
        awaySquad: strongIsHome ? tiredSquad : fitSquad,
        homeTactic: createDefaultTactic(strongIsHome ? strongClub.id : weakClub.id, strongIsHome ? fitSquad : tiredSquad),
        awayTactic: createDefaultTactic(strongIsHome ? weakClub.id : strongClub.id, strongIsHome ? tiredSquad : fitSquad),
      });
      const sg = strongIsHome ? rep.homeGoals : rep.awayGoals;
      const wg = strongIsHome ? rep.awayGoals : rep.homeGoals;
      if (sg > wg) strongPts += 3;
      else if (wg > sg) weakPts += 3;
      else {
        strongPts++;
        weakPts++;
      }

      strongInjuries += rep.injuries.filter((inj) =>
        (strongIsHome ? rep.events : []).some((e) => e.type === 'INJURY' && e.side === 'home' && e.playerId === inj.playerId) ||
        (!strongIsHome ? rep.events : []).some((e) => e.type === 'INJURY' && e.side === 'away' && e.playerId === inj.playerId),
      ).length;
      weakInjuries += rep.injuries.filter((inj) =>
        (strongIsHome ? rep.events : []).some((e) => e.type === 'INJURY' && e.side === 'away' && e.playerId === inj.playerId) ||
        (!strongIsHome ? rep.events : []).some((e) => e.type === 'INJURY' && e.side === 'home' && e.playerId === inj.playerId),
      ).length;
    }
    expect(strongPts).toBeGreaterThan(weakPts + 35);
    expect(weakInjuries).toBeGreaterThanOrEqual(strongInjuries);
  });

  it('is strictly deterministic for identical seeds and penalizes out-of-position lineups', () => {
    const world = generateStarterWorld(101, 2025);
    const [home, away] = world.clubs.filter((c) => c.leagueId === world.leagues[0].id);
    const hs = world.players.filter((p) => p.clubId === home.id);
    const as = world.players.filter((p) => p.clubId === away.id);
    const ht = createDefaultTactic(home.id, hs);
    const at = createDefaultTactic(away.id, as);

    const repA = resolveBackgroundMatch({
      fixtureId: 'det-1',
      seed: 98765,
      homeClub: home,
      awayClub: away,
      homeSquad: hs,
      awaySquad: as,
      homeTactic: ht,
      awayTactic: at,
    });
    const repB = resolveBackgroundMatch({
      fixtureId: 'det-1',
      seed: 98765,
      homeClub: home,
      awayClub: away,
      homeSquad: hs,
      awaySquad: as,
      homeTactic: ht,
      awayTactic: at,
    });
    expect(repA).toEqual(repB);

    // Out-of-position lineup (put outfielder in GK and invert outfielders) should fare poorly vs proper XI
    const badSlots: Tactic['slots'] = ht.slots.map((slot, idx) => {
      const shiftedIdx = (idx + 5) % ht.slots.length;
      return { ...slot, playerId: ht.slots[shiftedIdx].playerId };
    });
    const oopTactic: Tactic = { ...ht, slots: badSlots };
    let properPts = 0;
    let oopPts = 0;
    for (let i = 0; i < 30; i++) {
      const r = resolveBackgroundMatch({
        fixtureId: `oop-${i}`,
        seed: 7000 + i,
        homeClub: home,
        awayClub: away,
        homeSquad: hs,
        awaySquad: as,
        homeTactic: ht,
        awayTactic: oopTactic,
      });
      if (r.homeGoals > r.awayGoals) properPts += 3;
      else if (r.awayGoals > r.homeGoals) oopPts += 3;
      else {
        properPts++;
        oopPts++;
      }
    }
    expect(properPts).toBeGreaterThan(oopPts + 25);
  });

  it('computes league tables with GD, GF, club name tiebreakers, form, and zone tags', () => {
    const world = generateStarterWorld(15, 2025);
    const engT1 = world.leagues.find((l) => l.slotKey === 'eng-t1')!;
    const engClubs = world.clubs.filter((c) => c.leagueId === engT1.id);
    const [c0, c1, c2, c3] = engClubs;
    const fixtures: Fixture[] = [
      { id: 't-1', leagueId: engT1.id, seasonYear: 2025, round: 1, date: '2025-08-16', homeClubId: c0.id, awayClubId: c1.id, status: 'PLAYED', homeGoals: 3, awayGoals: 1 },
      { id: 't-2', leagueId: engT1.id, seasonYear: 2025, round: 1, date: '2025-08-16', homeClubId: c2.id, awayClubId: c3.id, status: 'PLAYED', homeGoals: 2, awayGoals: 0 },
      { id: 't-3', leagueId: engT1.id, seasonYear: 2025, round: 2, date: '2025-08-23', homeClubId: c2.id, awayClubId: c0.id, status: 'PLAYED', homeGoals: 1, awayGoals: 1 },
    ];
    // c0: 4 pts, GF 4, GA 2, GD +2
    // c2: 4 pts, GF 3, GA 1, GD +2 -> same pts & GD as c0, fewer GF -> c0 ranks above c2!
    const table = computeLeagueTable(
      engT1.id,
      engClubs.map((c) => c.id),
      fixtures,
      { clubs: engClubs, league: engT1 },
    );
    expect(table).toHaveLength(20);
    expect(table[0].clubId).toBe(c0.id);
    expect(table[0].points).toBe(4);
    expect(table[0].goalDifference).toBe(2);
    expect(table[0].form).toEqual(['W', 'D']);
    expect(table[1].clubId).toBe(c2.id);
    expect(table[19].zone).toBe('RELEGATION');
    expect(table[17].zone).toBe('RELEGATION');
    expect(table[16].zone).toBe('NONE');
  });

  it('relegates bottom clubs to Division 2 and promotes Division 2 winners to Division 1 across all 5 nations on rollover', () => {
    const world = generateStarterWorld(77, 2025);
    const rng = createRng(88);
    // Resolve all league fixtures
    for (const f of world.fixtures) {
      const hc = world.clubs.find((c) => c.id === f.homeClubId)!;
      const ac = world.clubs.find((c) => c.id === f.awayClubId)!;
      const hs = world.players.filter((p) => p.clubId === hc.id);
      const as = world.players.filter((p) => p.clubId === ac.id);
      const rep = resolveBackgroundMatch({
        fixtureId: f.id,
        seed: rng.int(1, 1e9),
        homeClub: hc,
        awayClub: ac,
        homeSquad: hs,
        awaySquad: as,
        homeTactic: createDefaultTactic(hc.id, hs),
        awayTactic: createDefaultTactic(ac.id, as),
      });
      f.status = 'PLAYED';
      f.homeGoals = rep.homeGoals;
      f.awayGoals = rep.awayGoals;
    }

    const engT1 = world.leagues.find((l) => l.slotKey === 'eng-t1')!;
    const engT2 = world.leagues.find((l) => l.slotKey === 'eng-t2')!;
    const tableT1Before = computeLeagueTable(
      engT1.id,
      world.clubs.filter((c) => c.leagueId === engT1.id).map((c) => c.id),
      world.fixtures,
    );
    const tableT2Before = computeLeagueTable(
      engT2.id,
      world.clubs.filter((c) => c.leagueId === engT2.id).map((c) => c.id),
      world.fixtures,
    );
    const relegatedIds = tableT1Before.slice(-3).map((r) => r.clubId);
    const autoPromotedIds = tableT2Before.slice(0, 2).map((r) => r.clubId);

    const samplePlayerBefore = world.players.find((p) => !p.clubId.startsWith('club-outer'))!;
    samplePlayerBefore.seasonStats.goals = 12;
    samplePlayerBefore.seasonStats.appearances = 30;
    samplePlayerBefore.seasonStats.avgRating = 7.4;

    const rolled = rolloverSeason(world, createRng(99));
    expect(rolled.world.seasonYear).toBe(2026);
    expect(rolled.world.currentDate).toBe('2026-08-01');
    for (const id of relegatedIds) {
      expect(rolled.world.clubs.find((c) => c.id === id)!.leagueId).toBe(engT2.id);
    }
    for (const id of autoPromotedIds) {
      expect(rolled.world.clubs.find((c) => c.id === id)!.leagueId).toBe(engT1.id);
    }

    // Verify exact division sizes preserved across all 10 leagues
    const expectedCounts: Record<string, number> = {
      'eng-t1': 20,
      'eng-t2': 24,
      'esp-t1': 20,
      'esp-t2': 22,
      'fra-t1': 18,
      'fra-t2': 18,
      'ita-t1': 20,
      'ita-t2': 20,
      'ger-t1': 18,
      'ger-t2': 18,
    };
    for (const [slotKey, count] of Object.entries(expectedCounts)) {
      const lg = rolled.world.leagues.find((l) => l.slotKey === slotKey)!;
      expect(rolled.world.clubs.filter((c) => c.leagueId === lg.id)).toHaveLength(count);
    }

    // Promotions and relegations match per nation and seasonHistory records winners
    expect(rolled.promotions.length).toBeGreaterThanOrEqual(13);
    expect(rolled.relegations.length).toBe(rolled.promotions.length);
    expect(rolled.world.seasonHistory).toHaveLength(1);
    expect(rolled.world.seasonHistory![0].seasonYear).toBe(2025);
    expect(rolled.world.seasonHistory![0].leagueWinners[engT1.id]).toBe(tableT1Before[0].clubId);

    // Players aged +1, seasonStats reset, careerStats accumulated
    const samplePlayerAfter = rolled.world.players.find((p) => p.id === samplePlayerBefore.id)!;
    expect(samplePlayerAfter.age).toBe(samplePlayerBefore.age + 1);
    expect(samplePlayerAfter.seasonStats.goals).toBe(0);
    expect(samplePlayerAfter.seasonStats.appearances).toBe(0);
    expect(samplePlayerAfter.careerStats?.goals).toBe(12);
    expect(samplePlayerAfter.careerStats?.appearances).toBe(30);

    // Next season fixtures scheduled cleanly without FIFA breaks
    const breaks2026 = getFifaBreakRanges(2026);
    expect(rolled.world.fixtures.every((f) => f.seasonYear === 2026 && f.status === 'SCHEDULED')).toBe(true);
    for (const f of rolled.world.fixtures) {
      expect(breaks2026.some((b) => f.date >= b.start && f.date <= b.end)).toBe(false);
    }
  });

  it('advances days, recovers fitness/injuries scaled by medical quality, resolves AI matches, and stops on user matchday or season completion', () => {
    const world = generateStarterWorld(55, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const userPlayers = world.players.filter((p) => p.clubId === userClub.id);

    // Set up an injured & fatigued player on a high-medical club vs low-medical club
    const highMedClub = world.clubs.find((c) => c.slotKey === 'eng-t1-02')!;
    const lowMedClub = world.clubs.find((c) => c.slotKey === 'eng-t2-24')!;
    highMedClub.facilities.medical = 20;
    highMedClub.staffSummary.medical = 20;
    highMedClub.staffSummary.sportsScience = 20;
    lowMedClub.facilities.medical = 3;
    lowMedClub.staffSummary.medical = 3;
    lowMedClub.staffSummary.sportsScience = 3;

    const highMedPlayer = world.players.find((p) => p.clubId === highMedClub.id)!;
    const lowMedPlayer = world.players.find((p) => p.clubId === lowMedClub.id)!;
    highMedPlayer.condition = 70;
    lowMedPlayer.condition = 70;
    highMedPlayer.injuryDaysRemaining = 60;
    lowMedPlayer.injuryDaysRemaining = 60;

    // Also tire a user player to check recovery
    userPlayers[0].condition = 75;

    // Current date is 2025-07-01; first matchday is 2025-08-16 (46 days later)
    let state = world;
    const rng = createRng(101);
    let reachedUserMatch = false;
    let totalResolved = 0;

    for (let step = 0; step < 50; step++) {
      const res = advanceOneDay(state, userClub.id, rng);
      state = res.world;
      totalResolved += res.resolvedFixtures.length;
      if (res.stopReason === 'USER_MATCH') {
        reachedUserMatch = true;
        expect(state.currentDate).toBe('2025-08-16');
        // AI matches on 2025-08-16 resolved, user fixture still SCHEDULED
        const userFix = state.fixtures.find(
          (f) => f.date === '2025-08-16' && (f.homeClubId === userClub.id || f.awayClubId === userClub.id),
        )!;
        expect(userFix.status).toBe('SCHEDULED');
        expect(res.resolvedFixtures.length).toBeGreaterThan(50);
        expect(res.newInboxItems.some((m) => m.relatedFixtureId === userFix.id)).toBe(true);
        break;
      }
      expect(res.stopReason).toBe('NONE');
    }

    expect(reachedUserMatch).toBe(true);
    expect(totalResolved).toBeGreaterThan(50);

    const highAfter = state.players.find((p) => p.id === highMedPlayer.id)!;
    const lowAfter = state.players.find((p) => p.id === lowMedPlayer.id)!;
    expect(highAfter.injuryDaysRemaining).toBeLessThanOrEqual(lowAfter.injuryDaysRemaining);

    // Non-injured user player recovered condition
    const userAfter = state.players.find((p) => p.id === userPlayers[0].id)!;
    expect(userAfter.condition).toBeGreaterThan(85);

    // Verify AI match outcomes updated AI player seasonStats and morale/form
    const engT1AiFixture = state.fixtures.find(
      (f) => f.leagueId === 'league-eng-t1' && f.status === 'PLAYED',
    )!;
    expect(engT1AiFixture).toBeDefined();
    const participants = state.players.filter(
      (p) => p.clubId === engT1AiFixture.homeClubId && p.seasonStats.appearances > 0,
    );
    expect(participants.length).toBeGreaterThanOrEqual(11);

    // Test SEASON_COMPLETE stopReason when all fixtures are PLAYED
    const doneWorld = {
      ...state,
      fixtures: state.fixtures.map((f) => ({ ...f, status: 'PLAYED' as const, homeGoals: 1, awayGoals: 1 })),
    };
    const endRes = advanceOneDay(doneWorld, userClub.id, rng);
    expect(endRes.stopReason).toBe('SEASON_COMPLETE');

    // Test MANDATORY_INBOX stopReason when an unread mandatory message is pending
    const inboxWorld = {
      ...state,
      fixtures: state.fixtures.map((f) => ({ ...f, date: '2026-01-01' })),
      inbox: [
        {
          id: 'mand-1',
          date: state.currentDate,
          category: 'BOARD' as const,
          subject: 'Board Review',
          body: 'Please respond to board targets.',
          sender: 'Board',
          read: false,
          mandatoryAction: true,
        },
      ],
    };
    const mandRes = advanceOneDay(inboxWorld, userClub.id, rng);
    expect(mandRes.stopReason).toBe('MANDATORY_INBOX');
  });

  it('independently rewards higher morale, fitness, and staff/facilities and applies match reports cleanly via applyMatchReportToWorld', () => {
    const world = generateStarterWorld(314, 2025);
    const baseClub = world.clubs.find((c) => c.slotKey === 'eng-t1-05')!;
    const baseSquad = world.players.filter((p) => p.clubId === baseClub.id);

    const runHeadToHead = (
      clubA: typeof baseClub,
      squadA: typeof baseSquad,
      clubB: typeof baseClub,
      squadB: typeof baseSquad,
      seedBase: number,
    ): { ptsA: number; ptsB: number; injA: number; injB: number } => {
      const tacA = createDefaultTactic(clubA.id, squadA);
      const tacB = createDefaultTactic(clubB.id, squadB);
      let ptsA = 0;
      let ptsB = 0;
      let injA = 0;
      let injB = 0;
      for (let i = 0; i < 40; i++) {
        const aHome = i % 2 === 0;
        const rep = resolveBackgroundMatch({
          fixtureId: `h2h-${seedBase}-${i}`,
          seed: seedBase + i,
          homeClub: aHome ? clubA : clubB,
          awayClub: aHome ? clubB : clubA,
          homeSquad: aHome ? squadA : squadB,
          awaySquad: aHome ? squadB : squadA,
          homeTactic: aHome ? tacA : tacB,
          awayTactic: aHome ? tacB : tacA,
        });
        const ga = aHome ? rep.homeGoals : rep.awayGoals;
        const gb = aHome ? rep.awayGoals : rep.homeGoals;
        if (ga > gb) ptsA += 3;
        else if (gb > ga) ptsB += 3;
        else {
          ptsA++;
          ptsB++;
        }
        const aIds = new Set(squadA.map((p) => p.id));
        for (const inj of rep.injuries) {
          if (aIds.has(inj.playerId)) injA++;
          else injB++;
        }
      }
      return { ptsA, ptsB, injA, injB };
    };

    const cloneB = { ...baseClub, id: 'clone-b' };
    const makeSquadB = (mutator: (p: (typeof baseSquad)[number]) => (typeof baseSquad)[number]) =>
      baseSquad.map((p) => mutator({ ...p, id: `b-${p.id}`, clubId: 'clone-b' }));

    // 1. Morale + Happiness alone
    const happySquad = baseSquad.map((p) => ({ ...p, morale: 95, happiness: 95 }));
    const unhappySquad = makeSquadB((p) => ({ ...p, morale: 18, happiness: 18 }));
    const moraleRes = runHeadToHead(baseClub, happySquad, cloneB, unhappySquad, 10_000);
    expect(moraleRes.ptsA).toBeGreaterThan(moraleRes.ptsB + 12);

    // 2. Fitness + Knocks alone
    const freshSquad = baseSquad.map((p) => ({ ...p, condition: 98, sharpness: 94, knockSeverity: 0 as const }));
    const exhaustedSquad = makeSquadB((p) => ({ ...p, condition: 66, sharpness: 52, knockSeverity: 1 as const }));
    const fitRes = runHeadToHead(baseClub, freshSquad, cloneB, exhaustedSquad, 20_000);
    expect(fitRes.ptsA).toBeGreaterThan(fitRes.ptsB + 20);
    expect(fitRes.injB).toBeGreaterThanOrEqual(fitRes.injA);

    // 3. Coaching & Medical Staff + Facilities alone
    const eliteStaffClub = {
      ...baseClub,
      tacticalCohesion: 92,
      facilities: { ...baseClub.facilities, training: 20, medical: 20 },
      staffSummary: { ...baseClub.staffSummary, coaching: 20, tacticalPrep: 20, medical: 20, sportsScience: 20 },
    };
    const poorStaffClub = {
      ...cloneB,
      tacticalCohesion: 42,
      facilities: { ...baseClub.facilities, training: 3, medical: 3 },
      staffSummary: { ...baseClub.staffSummary, coaching: 3, tacticalPrep: 3, medical: 3, sportsScience: 3 },
    };
    const staffRes = runHeadToHead(
      eliteStaffClub,
      baseSquad,
      poorStaffClub,
      makeSquadB((p) => p),
      30_000,
    );
    expect(staffRes.ptsA).toBeGreaterThan(staffRes.ptsB + 12);

    // 4. applyMatchReportToWorld updates fixture status, matchReports, stats, fatigue, and suspensions
    const firstFixture = world.fixtures.find((f) => f.homeClubId === baseClub.id)!;
    const awayClub = world.clubs.find((c) => c.id === firstFixture.awayClubId)!;
    const awaySquad = world.players.filter((p) => p.clubId === awayClub.id);
    const rep = resolveBackgroundMatch({
      fixtureId: firstFixture.id,
      seed: 777,
      homeClub: baseClub,
      awayClub,
      homeSquad: baseSquad,
      awaySquad,
      homeTactic: createDefaultTactic(baseClub.id, baseSquad),
      awayTactic: createDefaultTactic(awayClub.id, awaySquad),
    });
    const applied = applyMatchReportToWorld(world, firstFixture.id, rep, baseClub.id);
    const updatedFix = applied.world.fixtures.find((f) => f.id === firstFixture.id)!;
    expect(updatedFix.status).toBe('PLAYED');
    expect(updatedFix.homeGoals).toBe(rep.homeGoals);
    expect(updatedFix.awayGoals).toBe(rep.awayGoals);
    expect(applied.world.matchReports?.[firstFixture.id]).toEqual(rep);
  });

  it('takes un-substituted injured players off the pitch without duplicate injuries and uses outfielder-in-goal fallback when no bench GK exists', () => {
    const world = generateStarterWorld(404, 2025);
    const [home, away] = world.clubs.filter((c) => c.leagueId === world.leagues[0].id);
    const homeSquadBase = world.players.filter((p) => p.clubId === home.id);
    const awaySquad = world.players.filter((p) => p.clubId === away.id);

    const poorMedHome = {
      ...home,
      facilities: { ...home.facilities, medical: 1 },
      staffSummary: { ...home.staffSummary, medical: 1, sportsScience: 1 },
    };

    // High-risk home squad with empty bench so any injury is un-substitutable
    const fragileHomeSquad = homeSquadBase.map((p) => ({
      ...p,
      condition: 35,
      fatigue: 85,
      knockSeverity: 2 as const,
      hidden: { ...p.hidden, injuryProneness: 20 },
    }));
    const baseHomeTactic = createDefaultTactic(home.id, fragileHomeSquad);
    const emptyBenchTactic: Tactic = { ...baseHomeTactic, benchIds: [] };
    const awayTactic = createDefaultTactic(away.id, awaySquad);

    let sawUnSubbedInjury = false;
    for (let s = 1; s <= 40; s++) {
      const rep = resolveBackgroundMatch({
        fixtureId: `inj-empty-${s}`,
        seed: 80000 + s,
        homeClub: poorMedHome,
        awayClub: away,
        homeSquad: fragileHomeSquad,
        awaySquad,
        homeTactic: emptyBenchTactic,
        awayTactic,
      });

      const homeInjuries = rep.events.filter((e) => e.type === 'INJURY' && e.side === 'home');
      // No player can appear more than once in report.injuries
      const injIds = rep.injuries.map((inj) => inj.playerId);
      expect(new Set(injIds).size).toBe(injIds.length);

      for (const ev of homeInjuries) {
        if (ev.minute < 89 && ev.playerId) {
          sawUnSubbedInjury = true;
          const pStat = rep.playerStats?.[ev.playerId];
          expect(pStat).toBeDefined();
          // Player left the pitch upon injury and stopped accumulating minutes
          expect(pStat!.minutes).toBeLessThanOrEqual(ev.minute);
        }
      }
    }
    expect(sawUnSubbedInjury).toBe(true);

    // Outfielder-in-goal fallback when the starting GK is injured and bench has only outfielders
    const fragileGkSquad = homeSquadBase.map((p) =>
      p.id === baseHomeTactic.slots[0].playerId
        ? {
            ...p,
            condition: 20,
            fatigue: 95,
            knockSeverity: 2 as const,
            hidden: { ...p.hidden, injuryProneness: 20 },
          }
        : p,
    );
    const outfieldOnlyBenchIds = baseHomeTactic.benchIds.filter((id) => {
      const player = fragileGkSquad.find((p) => p.id === id);
      return player && player.positions.GK < 14;
    });
    expect(outfieldOnlyBenchIds.length).toBeGreaterThan(0);
    const noGkBenchTactic: Tactic = { ...baseHomeTactic, benchIds: outfieldOnlyBenchIds };
    const startingGkId = baseHomeTactic.slots[0].playerId;

    let sawGkFallbackSub = false;
    for (let s = 1; s <= 120; s++) {
      const rep = resolveBackgroundMatch({
        fixtureId: `inj-gk-${s}`,
        seed: 90000 + s,
        homeClub: poorMedHome,
        awayClub: away,
        homeSquad: fragileGkSquad,
        awaySquad,
        homeTactic: noGkBenchTactic,
        awayTactic,
      });
      const gkInj = rep.events.find(
        (e) => e.type === 'INJURY' && e.side === 'home' && e.playerId === startingGkId,
      );
      if (gkInj) {
        const subEv = rep.events.find(
          (e) =>
            e.type === 'SUBSTITUTION' &&
            e.side === 'home' &&
            e.secondaryPlayerId === startingGkId,
        );
        expect(subEv).toBeDefined();
        expect(outfieldOnlyBenchIds).toContain(subEv!.playerId);
        sawGkFallbackSub = true;
        break;
      }
    }
    expect(sawGkFallbackSub).toBe(true);
  });

  it('uses distinct playoff RNG fork salts for ENG and ESP and halts advanceOneDay on overdue user fixtures', () => {
    const world = generateStarterWorld(88, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;

    // 1. Overdue user fixture must halt with USER_MATCH and remain SCHEDULED (never AI-simulated)
    const firstUserFix = world.fixtures
      .filter((f) => f.homeClubId === userClub.id || f.awayClubId === userClub.id)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
    const overdueWorld = {
      ...world,
      currentDate: '2025-08-20',
      fixtures: world.fixtures.map((f) =>
        f.id === firstUserFix.id ? { ...f, date: '2025-08-16', status: 'SCHEDULED' as const } : f,
      ),
    };
    const dayRes = advanceOneDay(overdueWorld, userClub.id, createRng(55));
    expect(dayRes.stopReason).toBe('USER_MATCH');
    const userFixAfter = dayRes.world.fixtures.find((f) => f.id === firstUserFix.id)!;
    expect(userFixAfter.status).toBe('SCHEDULED');

    // 2. rolloverSeason forks distinct RNG salts for ENG vs ESP (and all other nations)
    const playedWorld = {
      ...world,
      fixtures: world.fixtures.map((f, idx) => ({
        ...f,
        status: 'PLAYED' as const,
        homeGoals: (idx % 3) + 1,
        awayGoals: idx % 2,
      })),
    };
    const baseRng = createRng(12345);
    const forkSalts: number[] = [];
    const spyingRng = {
      ...baseRng,
      fork(salt: number) {
        forkSalts.push(salt);
        return baseRng.fork(salt);
      },
    };
    rolloverSeason(playedWorld, spyingRng);
    // All forked salts (nation playoffs + league scheduling) must be unique (no ENG/ESP collision)
    expect(forkSalts.length).toBeGreaterThanOrEqual(15);
    expect(new Set(forkSalts).size).toBe(forkSalts.length);
  });
});
