import { describe, it, expect } from 'vitest';
import {
  advanceCupRound,
  advanceOneDay,
  applyLiveCupOrEuroMatchReport,
  buildEphemeralSquad,
  computeEuropeanStandings,
  computeHallOfFame,
  computeSeasonAwards,
  createDefaultTactic,
  createRng,
  generateDomesticCups,
  generateEuropeanCompetitions,
  generateStarterWorld,
  getFifaBreakRanges,
  processDomesticCupDay,
  processEuropeanMatchday,
  processInternationalBreak,
  resolveBackgroundMatch,
  resolveCupTie,
  rolloverSeason,
  type CupTie,
} from '../index.js';

describe('Milestone 5: Domestic Cups, 36-Team Europe, Internationals, Awards & Hall of Fame', () => {
  it('generates 5 seeded domestic cups where lower tiers enter Round 1, resolves ties with ET/pens & prize money, and crowns champions with TrophyRecords', () => {
    const world = generateStarterWorld(5001, 2025);
    const domesticComps = (world.cupCompetitions ?? []).filter((c) => c.kind === 'DOMESTIC_CUP');
    expect(domesticComps).toHaveLength(5);

    const leagueTierById = new Map(world.leagues.map((l) => [l.id, l.tier]));
    const clubById = new Map(world.clubs.map((c) => [c.id, c]));

    // Verify lower-tier clubs enter Round 1 while top-flight clubs enter in a later round
    for (const comp of domesticComps) {
      const r1Ties = (world.cupTies ?? []).filter(
        (t) => t.competitionId === comp.id && t.roundNumber === 1,
      );
      expect(r1Ties.length).toBeGreaterThan(0);
      for (const tie of r1Ties) {
        const homeTier = leagueTierById.get(clubById.get(tie.homeClubId)!.leagueId) ?? 2;
        const awayTier = leagueTierById.get(clubById.get(tie.awayClubId)!.leagueId) ?? 2;
        expect(homeTier).toBeGreaterThan(1);
        expect(awayTier).toBeGreaterThan(1);
      }
    }

    // Play out all 5 domestic cups to completion across all round dates
    const rng = createRng(9001);
    let sawExtraTime = false;
    let sawPenalties = false;
    let safety = 0;

    while (
      (world.cupCompetitions ?? []).some((c) => c.kind === 'DOMESTIC_CUP' && c.status === 'ACTIVE') &&
      safety < 20
    ) {
      safety++;
      const nextDate = (world.cupTies ?? [])
        .filter((t) => t.kind === 'DOMESTIC_CUP' && t.status === 'SCHEDULED')
        .map((t) => t.date)
        .sort()[0];
      if (!nextDate) break;

      const res = processDomesticCupDay(world, nextDate, rng.fork(safety), 'club-eng-t1-01');
      expect(res.resolvedTies.length).toBeGreaterThan(0);
      for (const t of res.resolvedTies) {
        expect(t.status).toBe('PLAYED');
        expect(t.winnerClubId).toBeTruthy();
        if (t.extraTime) sawExtraTime = true;
        if (t.penHomeGoals !== undefined && t.penAwayGoals !== undefined) {
          sawPenalties = true;
          expect(t.penHomeGoals).not.toBe(t.penAwayGoals);
        }
      }
    }

    // All 5 domestic cups completed, each with a TrophyRecord & prize money in financeLedger
    for (const comp of domesticComps) {
      expect(comp.status).toBe('COMPLETED');
      expect(comp.winnerClubId).toBeTruthy();
      expect(comp.runnerUpClubId).toBeTruthy();
      expect(comp.winnerClubId).not.toBe(comp.runnerUpClubId);

      // Verify top-flight clubs participated in the cup
      const compTies = (world.cupTies ?? []).filter((t) => t.competitionId === comp.id);
      const entrants = new Set(compTies.flatMap((t) => [t.homeClubId, t.awayClubId]));
      const nationClubs = world.clubs.filter((c) => !c.isOuterWorld && c.nationId === comp.nationId);
      expect(entrants.size).toBe(nationClubs.length);

      const trophy = (world.trophies ?? []).find((t) => t.competitionId === comp.id);
      expect(trophy).toBeDefined();
      expect(trophy!.clubId).toBe(comp.winnerClubId);
      expect(trophy!.kind).toBe('DOMESTIC_CUP');
    }

    expect(sawExtraTime).toBe(true);
    expect(sawPenalties).toBe(true);
    expect((world.financeLedger ?? []).some((e) => e.category === 'PRIZE_MONEY')).toBe(true);

    // Direct resolveCupTie + advanceCupRound determinism check
    const worldA = generateStarterWorld(777, 2025);
    const worldB = generateStarterWorld(777, 2025);
    const tieA = (worldA.cupTies ?? []).find((t) => t.kind === 'DOMESTIC_CUP')!;
    const tieB = (worldB.cupTies ?? []).find((t) => t.kind === 'DOMESTIC_CUP')!;
    resolveCupTie(worldA, tieA, createRng(123));
    resolveCupTie(worldB, tieB, createRng(123));
    expect(tieA).toEqual(tieB);

    // Standalone generateDomesticCups helper returns 5 cups
    const standalone = generateDomesticCups(worldA, 2026, createRng(444));
    expect(standalone.competitions).toHaveLength(5);
    expect(advanceCupRound(worldA, standalone.competitions[0].id, '2026-09-20', createRng(5)).newTies).toEqual([]);
  });

  it('runs 36-team Champions Cup and Europa Cup with exact 4H/4A Swiss schedule, qualification zones, two-legged knockouts, Finals, and minimal-outer-squad resilience', () => {
    const world = generateStarterWorld(5002, 2025);
    const euroComps = (world.cupCompetitions ?? []).filter(
      (c) => c.kind === 'CHAMPIONS_CUP' || c.kind === 'EUROPA_CUP',
    );
    expect(euroComps).toHaveLength(2);

    const clComp = euroComps.find((c) => c.kind === 'CHAMPIONS_CUP')!;
    const elComp = euroComps.find((c) => c.kind === 'EUROPA_CUP')!;

    const clStandingsInit = (world.europeanStandings ?? []).filter((r) => r.competitionId === clComp.id);
    const elStandingsInit = (world.europeanStandings ?? []).filter((r) => r.competitionId === elComp.id);
    expect(clStandingsInit).toHaveLength(36);
    expect(elStandingsInit).toHaveLength(36);

    // Zero overlap between Champions Cup and Europa Cup entrants
    const clClubs = new Set(clStandingsInit.map((r) => r.clubId));
    const elClubs = new Set(elStandingsInit.map((r) => r.clubId));
    for (const id of clClubs) {
      expect(elClubs.has(id)).toBe(false);
    }

    // Verify exact 8 matches per club (4 Home, 4 Away) and 8 distinct opponents in Swiss League Phase
    for (const comp of [clComp, elComp]) {
      const lpTies = (world.cupTies ?? []).filter(
        (t) => t.competitionId === comp.id && t.roundNumber <= 8,
      );
      expect(lpTies).toHaveLength(36 * 4); // 144 ties = 36 clubs * 8 matches / 2

      const homeCount = new Map<string, number>();
      const awayCount = new Map<string, number>();
      const oppsByClub = new Map<string, Set<string>>();

      for (const tie of lpTies) {
        homeCount.set(tie.homeClubId, (homeCount.get(tie.homeClubId) ?? 0) + 1);
        awayCount.set(tie.awayClubId, (awayCount.get(tie.awayClubId) ?? 0) + 1);
        const hSet = oppsByClub.get(tie.homeClubId) ?? new Set<string>();
        const aSet = oppsByClub.get(tie.awayClubId) ?? new Set<string>();
        hSet.add(tie.awayClubId);
        aSet.add(tie.homeClubId);
        oppsByClub.set(tie.homeClubId, hSet);
        oppsByClub.set(tie.awayClubId, aSet);
      }

      const expectedClubs = comp.id === clComp.id ? clClubs : elClubs;
      for (const cid of expectedClubs) {
        expect(homeCount.get(cid)).toBe(4);
        expect(awayCount.get(cid)).toBe(4);
        expect(oppsByClub.get(cid)?.size).toBe(8);
      }
    }

    // Strip players from all outer-world clubs to verify ephemeral squad fallback works cleanly!
    const outerClubIds = new Set(world.clubs.filter((c) => c.isOuterWorld).map((c) => c.id));
    world.players = world.players.filter((p) => !outerClubIds.has(p.clubId));
    expect(world.players.some((p) => outerClubIds.has(p.clubId))).toBe(false);

    // Play out the entire Champions Cup & Europa Cup season (Swiss MD 1..8 + Playoff + R16 + QF + SF + Final)
    const rng = createRng(8888);
    let safety = 0;
    while (
      (world.cupCompetitions ?? []).some(
        (c) => (c.kind === 'CHAMPIONS_CUP' || c.kind === 'EUROPA_CUP') && c.status === 'ACTIVE',
      ) &&
      safety < 40
    ) {
      safety++;
      const nextDate = (world.cupTies ?? [])
        .filter(
          (t) =>
            (t.kind === 'CHAMPIONS_CUP' || t.kind === 'EUROPA_CUP') &&
            t.status === 'SCHEDULED',
        )
        .map((t) => t.date)
        .sort()[0];
      if (!nextDate) break;
      processEuropeanMatchday(world, nextDate, rng.fork(safety), 'club-eng-t1-01');
    }

    for (const comp of [clComp, elComp]) {
      expect(comp.status).toBe('COMPLETED');
      expect(comp.winnerClubId).toBeTruthy();
      expect(comp.runnerUpClubId).toBeTruthy();

      const table = computeEuropeanStandings(
        comp.id,
        comp.seasonYear,
        Array.from(comp.id === clComp.id ? clClubs : elClubs),
        world.cupTies ?? [],
      );
      expect(table).toHaveLength(36);
      expect(table.every((r) => r.played === 8)).toBe(true);
      expect(table.filter((r) => r.qualifiedZone === 'AUTO_R16')).toHaveLength(8);
      expect(table.filter((r) => r.qualifiedZone === 'PLAYOFF')).toHaveLength(16);
      expect(table.filter((r) => r.qualifiedZone === 'ELIMINATED')).toHaveLength(12);

      // Standings sorted by points -> GD -> GF
      for (let i = 1; i < table.length; i++) {
        const prev = table[i - 1];
        const curr = table[i];
        const ok =
          prev.points > curr.points ||
          (prev.points === curr.points && prev.goalDifference > curr.goalDifference) ||
          (prev.points === curr.points &&
            prev.goalDifference === curr.goalDifference &&
            prev.goalsFor >= curr.goalsFor);
        expect(ok).toBe(true);
      }

      // Knockout phases generated cleanly (Playoff 16 ties, R16 16 ties, QF 8, SF 4, Final 1)
      const compTies = (world.cupTies ?? []).filter((t) => t.competitionId === comp.id);
      expect(compTies.filter((t) => t.roundNumber === 9)).toHaveLength(16);
      expect(compTies.filter((t) => t.roundNumber === 10)).toHaveLength(16);
      expect(compTies.filter((t) => t.roundNumber === 11)).toHaveLength(8);
      expect(compTies.filter((t) => t.roundNumber === 12)).toHaveLength(4);
      expect(compTies.filter((t) => t.roundNumber === 13)).toHaveLength(1);

      const trophy = (world.trophies ?? []).find((t) => t.competitionId === comp.id);
      expect(trophy).toBeDefined();
      expect(trophy!.clubId).toBe(comp.winnerClubId);
    }

    // Standalone generateEuropeanCompetitions returns 2 competitions + 72 standing rows
    const genEuro = generateEuropeanCompetitions(world, 2026, createRng(321));
    expect(genEuro.competitions).toHaveLength(2);
    expect(genEuro.standings).toHaveLength(72);
  });

  it('processes FIFA international breaks (caps, goals, fatigue) and even-year summer major tournaments', () => {
    const world = generateStarterWorld(5003, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const breaks = getFifaBreakRanges(2025);
    expect(breaks).toHaveLength(4);

    // Non-break date does nothing
    const noop = processInternationalBreak(world, '2025-08-20', createRng(11), userClub.id);
    expect(noop.calledUpPlayerIds).toHaveLength(0);
    expect(noop.tournament).toBeUndefined();

    // First FIFA break opening day awards caps, goals, and fatigue
    const breakRes = processInternationalBreak(world, breaks[0].start, createRng(22), userClub.id);
    expect(breakRes.calledUpPlayerIds.length).toBeGreaterThan(50);
    expect((world.internationalStats ?? []).length).toBe(breakRes.calledUpPlayerIds.length);
    const sampleCalled = world.players.find((p) => p.id === breakRes.calledUpPlayerIds[0])!;
    expect(sampleCalled.internationalCaps).toBeGreaterThanOrEqual(1);
    expect(sampleCalled.fatigue).toBeGreaterThan(0);
    expect(breakRes.inboxItems.some((m) => m.category === 'NEWS')).toBe(true);

    // Even-year summer tournament on 2026-06-20 (World Cup 2026)
    const tourneyRes = processInternationalBreak(world, '2026-06-20', createRng(33), userClub.id);
    expect(tourneyRes.tournament).toBeDefined();
    expect(tourneyRes.tournament!.name).toBe('World Cup 2026');
    expect(tourneyRes.tournament!.winnerNation).not.toBe(tourneyRes.tournament!.runnerUpNation);
    expect(tourneyRes.tournament!.goldenBootGoals).toBeGreaterThanOrEqual(1);
    expect(world.internationalTournaments).toHaveLength(1);
    expect(tourneyRes.inboxItems.some((m) => m.subject.includes('World Cup 2026'))).toBe(true);

    // Odd-year June 20 (2027-06-20) does NOT trigger a summer tournament
    const oddRes = processInternationalBreak(world, '2027-06-20', createRng(44), userClub.id);
    expect(oddRes.tournament).toBeUndefined();
  });

  it('computes seasonal awards, archives trophies & awards during rolloverSeason, regenerates next-season cups/Europe, and builds HallOfFameSummary', () => {
    const world = generateStarterWorld(5004, 2025);
    const engT1 = world.leagues.find((l) => l.slotKey === 'eng-t1')!;
    const engClubs = world.clubs.filter((c) => c.leagueId === engT1.id);
    const starClub = engClubs[0];

    // Populate realistic stats for players across top-flight clubs
    const engPlayers = world.players.filter((p) => p.clubId === starClub.id);
    const striker = engPlayers.find((p) => p.primaryPosition === 'ST')!;
    const playmaker = engPlayers.find((p) => p.primaryPosition === 'MC' || p.primaryPosition === 'AMC')!;
    const wonderkid = engPlayers.find((p) => p.age <= 21) ?? engPlayers[engPlayers.length - 1];
    wonderkid.age = 19;

    striker.seasonStats = { appearances: 35, goals: 29, assists: 6, yellowCards: 2, redCards: 0, avgRating: 8.15, minutes: 3050 };
    playmaker.seasonStats = { appearances: 34, goals: 8, assists: 19, yellowCards: 4, redCards: 0, avgRating: 7.9, minutes: 2980 };
    wonderkid.seasonStats = { appearances: 26, goals: 11, assists: 8, yellowCards: 1, redCards: 0, avgRating: 7.75, minutes: 2100 };

    const awards = computeSeasonAwards(world, 2025);
    // 5 top-flight leagues * 5 awards + 1 European POTY + 11 European Best XI = 37 awards
    expect(awards.length).toBeGreaterThanOrEqual(37);
    expect(
      awards.find((a) => a.competitionId === engT1.id && a.awardType === 'GOLDEN_BOOT')?.winnerId,
    ).toBe(striker.id);
    expect(
      awards.find((a) => a.competitionId === engT1.id && a.awardType === 'TOP_ASSISTER')?.winnerId,
    ).toBe(playmaker.id);
    expect(
      awards.find((a) => a.competitionId === engT1.id && a.awardType === 'YOUNG_PLAYER_OF_THE_SEASON')?.winnerId,
    ).toBe(wonderkid.id);
    expect(awards.filter((a) => a.awardType === 'EUROPEAN_BEST_XI')).toHaveLength(11);
    expect(awards.filter((a) => a.awardType === 'EUROPEAN_PLAYER_OF_THE_YEAR')).toHaveLength(1);

    // Mark fixtures played and run rolloverSeason
    for (let i = 0; i < world.fixtures.length; i++) {
      world.fixtures[i].status = 'PLAYED';
      world.fixtures[i].homeGoals = i % 3;
      world.fixtures[i].awayGoals = i % 2;
    }
    world.managerState!.careerRecord = { played: 38, won: 26, drawn: 7, lost: 5, goalsFor: 78, goalsAgainst: 31 };
    world.transferHistory = [
      {
        id: 'tx-big-1',
        seasonYear: 2025,
        date: '2025-07-20',
        playerId: striker.id,
        playerName: striker.name,
        fromClubId: engClubs[1].id,
        fromClubName: engClubs[1].name,
        toClubId: starClub.id,
        toClubName: starClub.name,
        transferType: 'PERMANENT',
        feeUsd: 65_000_000,
      },
    ];

    const rolled = rolloverSeason(world, createRng(707));
    expect((rolled.world.awardsHistory ?? []).length).toBeGreaterThanOrEqual(37);
    expect((rolled.world.trophies ?? []).filter((t) => t.kind === 'LEAGUE')).toHaveLength(5);

    // Next-season 2026 domestic cups & European competitions freshly generated
    const nextComps = rolled.world.cupCompetitions ?? [];
    expect(nextComps.filter((c) => c.kind === 'DOMESTIC_CUP' && c.seasonYear === 2026)).toHaveLength(5);
    expect(nextComps.filter((c) => c.kind === 'CHAMPIONS_CUP' && c.seasonYear === 2026)).toHaveLength(1);
    expect(nextComps.filter((c) => c.kind === 'EUROPA_CUP' && c.seasonYear === 2026)).toHaveLength(1);
    expect((rolled.world.europeanStandings ?? []).filter((r) => r.seasonYear === 2026)).toHaveLength(72);

    // Hall of Fame summary
    const hof = computeHallOfFame(rolled.world, 'Club Manager');
    expect(hof.totalMatches).toBe(38);
    expect(hof.totalWins).toBe(26);
    expect(hof.winRatePct).toBeCloseTo(68.4, 1);
    expect(hof.pointsPerGame).toBeCloseTo(2.24, 2);
    expect(hof.trophies.length).toBeGreaterThanOrEqual(5);
    expect(hof.recentAwards.length).toBeGreaterThan(0);
    expect(hof.biggestTransferIn?.feeUsd).toBe(65_000_000);
  });

  it('pauses advanceOneDay on user Champions Cup & Domestic Cup matchdays, defers only the user tie, and applies live reports deterministically with ET/penalties & round advancement', () => {
    const world = generateStarterWorld(5009, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;

    // Find user's first Champions Cup League Phase tie
    const userEuroTie = (world.cupTies ?? [])
      .filter(
        (t) =>
          t.kind === 'CHAMPIONS_CUP' &&
          t.status === 'SCHEDULED' &&
          (t.homeClubId === userClub.id || t.awayClubId === userClub.id),
      )
      .sort((a, b) => a.date.localeCompare(b.date))[0]!;
    expect(userEuroTie).toBeDefined();

    // Advance one day onto the Champions Cup matchday (ensure no earlier user league fixtures interfere)
    const preEuroDate = new Date(`${userEuroTie.date}T00:00:00Z`);
    preEuroDate.setUTCDate(preEuroDate.getUTCDate() - 1);
    const dayBeforeEuro = preEuroDate.toISOString().slice(0, 10);

    const worldBeforeEuro = {
      ...world,
      currentDate: dayBeforeEuro,
      fixtures: world.fixtures.map((f) =>
        f.date <= userEuroTie.date
          ? { ...f, status: 'PLAYED' as const, homeGoals: 1, awayGoals: 0 }
          : f,
      ),
    };

    const tickRes = advanceOneDay(worldBeforeEuro, userClub.id, createRng(7001));
    expect(tickRes.stopReason).toBe('USER_MATCH');
    expect(tickRes.world.currentDate).toBe(userEuroTie.date);

    // User's tie stays SCHEDULED while AI Champions Cup ties on that date were resolved!
    const userTieAfterTick = tickRes.world.cupTies!.find((t) => t.id === userEuroTie.id)!;
    expect(userTieAfterTick.status).toBe('SCHEDULED');
    const sameDayAiEuroTies = tickRes.world.cupTies!.filter(
      (t) =>
        t.competitionId === userEuroTie.competitionId &&
        t.date === userEuroTie.date &&
        t.id !== userEuroTie.id,
    );
    expect(sameDayAiEuroTies.length).toBeGreaterThan(0);
    expect(sameDayAiEuroTies.every((t) => t.status === 'PLAYED')).toBe(true);

    // Preview inbox message was created with relatedFixtureId = userEuroTie.id
    const previewMsg = tickRes.newInboxItems.find((m) => m.id === `inbox-preview-${userEuroTie.id}`);
    expect(previewMsg).toBeDefined();
    expect(previewMsg!.category).toBe('MATCH');
    expect(previewMsg!.relatedFixtureId).toBe(userEuroTie.id);

    // Apply a live European match report (with an ephemeral opponent squad if outer-world)
    const euroHome = tickRes.world.clubs.find((c) => c.id === userEuroTie.homeClubId)!;
    const euroAway = tickRes.world.clubs.find((c) => c.id === userEuroTie.awayClubId)!;
    const rawHomeSq = tickRes.world.players.filter((p) => p.clubId === euroHome.id);
    const rawAwaySq = tickRes.world.players.filter((p) => p.clubId === euroAway.id);
    const euroHomeSq = rawHomeSq.length >= 11 ? rawHomeSq : buildEphemeralSquad(euroHome, 2025);
    const euroAwaySq = rawAwaySq.length >= 11 ? rawAwaySq : buildEphemeralSquad(euroAway, 2025);
    const euroReport = resolveBackgroundMatch({
      fixtureId: userEuroTie.id,
      seed: 112233,
      homeClub: euroHome,
      awayClub: euroAway,
      homeSquad: euroHomeSq,
      awaySquad: euroAwaySq,
      homeTactic: createDefaultTactic(euroHome.id, euroHomeSq),
      awayTactic: createDefaultTactic(euroAway.id, euroAwaySq),
    });

    const appliedEuro = applyLiveCupOrEuroMatchReport(
      tickRes.world,
      userEuroTie.id,
      euroReport,
      userClub.id,
      createRng(4242),
    );
    expect(appliedEuro.tie.status).toBe('PLAYED');
    expect(appliedEuro.report.cupOutcome).toBeDefined();
    expect(appliedEuro.report.cupOutcome!.kind).toBe('CHAMPIONS_CUP');
    expect(appliedEuro.world.matchReports?.[userEuroTie.id]).toEqual(appliedEuro.report);
    const userEuroStanding = appliedEuro.world.europeanStandings!.find(
      (r) => r.competitionId === userEuroTie.competitionId && r.clubId === userClub.id,
    )!;
    expect(userEuroStanding.played).toBe(1);

    // Now test a drawn Domestic Cup tie resolved via applyLiveCupOrEuroMatchReport -> ET/pens + round advance + determinism
    const cupWorld = generateStarterWorld(5010, 2025);
    const engCupComp = cupWorld.cupCompetitions!.find(
      (c) => c.kind === 'DOMESTIC_CUP' && c.id.includes('eng'),
    )!;
    const r1Ties = cupWorld.cupTies!.filter(
      (t) => t.competitionId === engCupComp.id && t.roundNumber === 1,
    );
    const targetCupTie = r1Ties[0];
    const cupUserClubId = targetCupTie.homeClubId;
    const cupHome = cupWorld.clubs.find((c) => c.id === targetCupTie.homeClubId)!;
    const cupAway = cupWorld.clubs.find((c) => c.id === targetCupTie.awayClubId)!;

    // Resolve all OTHER R1 ties first via processDomesticCupDay with deferUserTieId
    const deferRes = processDomesticCupDay(
      cupWorld,
      targetCupTie.date,
      createRng(8080),
      cupUserClubId,
      targetCupTie.id,
    );
    expect(
      deferRes.newTies.filter((t) => t.competitionId === engCupComp.id),
    ).toHaveLength(0); // Round 2 for user's cup not drawn yet while user tie is deferred
    expect(cupWorld.cupTies!.find((t) => t.id === targetCupTie.id)!.status).toBe('SCHEDULED');

    // Construct a 1-1 draw MatchReport (including a synthetic ephemeral ID to ensure clean skip)
    const homeSq = cupWorld.players.filter((p) => p.clubId === cupHome.id);
    const awaySq = cupWorld.players.filter((p) => p.clubId === cupAway.id);
    const baseReport = resolveBackgroundMatch({
      fixtureId: targetCupTie.id,
      seed: 999,
      homeClub: cupHome,
      awayClub: cupAway,
      homeSquad: homeSq,
      awaySquad: awaySq,
      homeTactic: createDefaultTactic(cupHome.id, homeSq),
      awayTactic: createDefaultTactic(cupAway.id, awaySq),
    });
    const drawnReport = {
      ...baseReport,
      homeGoals: 1,
      awayGoals: 1,
      playerRatings: { ...baseReport.playerRatings, 'eph-outer-1': 7.1 },
    };

    const resA = applyLiveCupOrEuroMatchReport(
      cupWorld,
      targetCupTie.id,
      drawnReport,
      cupUserClubId,
      createRng(31415),
    );
    const resB = applyLiveCupOrEuroMatchReport(
      cupWorld,
      targetCupTie.id,
      drawnReport,
      cupUserClubId,
      createRng(31415),
    );

    expect(resA.tie).toEqual(resB.tie);
    expect(resA.report.cupOutcome).toEqual(resB.report.cupOutcome);
    expect(resA.tie.status).toBe('PLAYED');
    expect(resA.tie.extraTime).toBe(true);
    expect(resA.tie.winnerClubId).toBeTruthy();
    expect(resA.report.cupOutcome?.extraTime).toBe(true);
    expect(resA.report.cupOutcome?.winnerClubId).toBe(resA.tie.winnerClubId);
    expect(resA.report.events.some((e) => e.id === `${targetCupTie.id}-et-summary`)).toBe(true);
    expect(resA.world.matchReports?.[targetCupTie.id]).toEqual(resA.report);

    // Completing the last R1 tie automatically drew Round 2!
    const r2Ties = resA.world.cupTies!.filter(
      (t) => t.competitionId === engCupComp.id && t.roundNumber === 2,
    );
    expect(r2Ties.length).toBeGreaterThan(0);

    // Idempotent re-application does not duplicate inbox or mutate tie
    const resIdem = applyLiveCupOrEuroMatchReport(
      resA.world,
      targetCupTie.id,
      drawnReport,
      cupUserClubId,
      createRng(99999),
    );
    expect(resIdem.inboxItems).toHaveLength(0);
    expect(resIdem.tie).toEqual(resA.tie);
  });
});
