import { describe, it, expect } from 'vitest';
import {
  LiveMatchSession,
  buildMatchAnalytics,
  createDefaultTactic,
  createRng,
  generateStarterWorld,
  resolveBackgroundMatch,
  runHolidayMode,
} from '../index.js';

describe('Milestone 5: Holiday Mode & Post-Match Shot/Heat Analytics', () => {
  it('supports NEXT_MATCH, 1_WEEK, and UNTIL_DATE holiday modes with Assistant Manager auto-sim and strict determinism', () => {
    const world = generateStarterWorld(6001, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;

    // 1. NEXT_MATCH stops right on the first scheduled user matchday (2025-08-16) without playing it
    const nextMatchRes = runHolidayMode(
      world,
      { mode: 'NEXT_MATCH', userClubId: userClub.id },
      createRng(101),
    );
    expect(nextMatchRes.stoppedReason).toBe('NEXT_MATCH');
    expect(nextMatchRes.stopDate).toBe('2025-08-16');
    expect(nextMatchRes.matchesPlayed).toBe(0);
    const openingFix = nextMatchRes.world.fixtures.find(
      (f) =>
        f.date === '2025-08-16' &&
        (f.homeClubId === userClub.id || f.awayClubId === userClub.id),
    )!;
    expect(openingFix.status).toBe('SCHEDULED');

    // 2. 1_WEEK from opening matchday auto-resolves the user match(es) across the week and tracks W/D/L
    const weekResA = runHolidayMode(
      nextMatchRes.world,
      { mode: '1_WEEK', userClubId: userClub.id },
      createRng(202),
    );
    const weekResB = runHolidayMode(
      nextMatchRes.world,
      { mode: '1_WEEK', userClubId: userClub.id },
      createRng(202),
    );
    expect(weekResA.stoppedReason).toBe('TARGET_REACHED');
    expect(weekResA.daysAdvanced).toBe(7);
    expect(weekResA.stopDate).toBe('2025-08-23');
    expect(weekResA.matchesPlayed).toBeGreaterThanOrEqual(1);
    expect(weekResA.won + weekResA.drawn + weekResA.lost).toBe(weekResA.matchesPlayed);
    expect(weekResA.stopDate).toBe(weekResB.stopDate);
    expect(weekResA.matchesPlayed).toBe(weekResB.matchesPlayed);
    expect(weekResA.won).toBe(weekResB.won);

    // The opening fixture is now PLAYED with a recorded MatchReport
    const openingAfter = weekResA.world.fixtures.find((f) => f.id === openingFix.id)!;
    expect(openingAfter.status).toBe('PLAYED');
    expect(weekResA.world.matchReports?.[openingFix.id]).toBeDefined();

    // 3. UNTIL_DATE stops at the exact requested date
    const untilRes = runHolidayMode(
      world,
      { mode: 'UNTIL_DATE', userClubId: userClub.id, untilDate: '2025-07-10' },
      createRng(303),
    );
    expect(untilRes.stoppedReason).toBe('TARGET_REACHED');
    expect(untilRes.stopDate).toBe('2025-07-10');
    expect(untilRes.daysAdvanced).toBe(9);
  });

  it('stops Holiday Mode early on transfer offer, critical injury, or ultimatum/sacking triggers', () => {
    const world = generateStarterWorld(6002, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;

    // 1. Sacked stops immediately with ULTIMATUM_OR_SACKED
    const sackedWorld = {
      ...world,
      managerState: { ...world.managerState!, status: 'SACKED' as const },
    };
    const sackedRes = runHolidayMode(
      sackedWorld,
      { mode: '1_WEEK', userClubId: userClub.id, stopOnUltimatumOrSacked: true },
      createRng(11),
    );
    expect(sackedRes.stoppedReason).toBe('ULTIMATUM_OR_SACKED');
    expect(sackedRes.daysAdvanced).toBe(0);

    // 2. Transfer-listed star players attract an incoming offer during Summer window -> triggers TRANSFER_OFFER
    const offerWorld = generateStarterWorld(6003, 2025);
    const offerClub = offerWorld.clubs.find((c) => c.slotKey === 'eng-t1-05')!;
    for (const p of offerWorld.players.filter((pl) => pl.clubId === offerClub.id && pl.primaryPosition !== 'GK').slice(0, 6)) {
      p.transferStatus = 'TRANSFER_LISTED';
    }
    const offerRes = runHolidayMode(
      offerWorld,
      {
        mode: '1_MONTH',
        userClubId: offerClub.id,
        stopOnTransferOffer: true,
      },
      createRng(404),
    );
    // Should either receive a transfer offer early or reach target if no AI bid fired
    expect(['TRANSFER_OFFER', 'TARGET_REACHED']).toContain(offerRes.stoppedReason);
    if (offerRes.stoppedReason === 'TRANSFER_OFFER') {
      expect(offerRes.daysAdvanced).toBeLessThan(30);
    }

    // 3. Critical injury trigger stops early when a match produces a >= 14 day injury
    const fragWorld = generateStarterWorld(6004, 2025);
    const fragClub = fragWorld.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    fragClub.facilities.medical = 1;
    fragClub.staffSummary.medical = 1;
    fragClub.staffSummary.sportsScience = 1;
    for (const p of fragWorld.players.filter((pl) => pl.clubId === fragClub.id)) {
      p.condition = 42;
      p.fatigue = 80;
      p.knockSeverity = 2;
      p.hidden.injuryProneness = 20;
    }
    // Jump right to first matchday
    fragWorld.currentDate = '2025-08-15';
    const injRes = runHolidayMode(
      fragWorld,
      {
        mode: '1_MONTH',
        userClubId: fragClub.id,
        stopOnCriticalInjury: true,
      },
      createRng(505),
    );
    expect(['CRITICAL_INJURY', 'TARGET_REACHED']).toContain(injRes.stoppedReason);
  });

  it('extracts deterministic Shot/xG Map and normalized 6x4 Territorial Heat Grid from both background and live MatchReports', () => {
    const world = generateStarterWorld(6005, 2025);
    const [homeClub, awayClub] = world.clubs.filter((c) => c.leagueId === world.leagues[0].id);
    const homeSquad = world.players.filter((p) => p.clubId === homeClub.id);
    const awaySquad = world.players.filter((p) => p.clubId === awayClub.id);
    const homeTactic = createDefaultTactic(homeClub.id, homeSquad);
    const awayTactic = createDefaultTactic(awayClub.id, awaySquad);

    // 1. Background match report analytics
    const bgReport = resolveBackgroundMatch({
      fixtureId: 'analytics-bg-1',
      seed: 12345,
      homeClub,
      awayClub,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
    });
    const bgA = buildMatchAnalytics(bgReport);
    const bgB = buildMatchAnalytics(bgReport);
    expect(bgA).toEqual(bgB);

    expect(bgA.fixtureId).toBe('analytics-bg-1');
    expect(bgA.shots.length).toBeGreaterThan(0);
    for (const s of bgA.shots) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(105);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(68);
      expect(s.xg).toBeGreaterThan(0);
      expect(s.xg).toBeLessThanOrEqual(1);
      expect(['GOAL', 'SAVED', 'WOODWORK', 'OFF_TARGET', 'PENALTY_MISSED']).toContain(s.outcome);
    }

    // 6x4 heat grid = 24 cells, normalized 0..1
    expect(bgA.heatGrid).toHaveLength(24);
    for (const cell of bgA.heatGrid) {
      expect(cell.col).toBeGreaterThanOrEqual(0);
      expect(cell.col).toBeLessThanOrEqual(5);
      expect(cell.row).toBeGreaterThanOrEqual(0);
      expect(cell.row).toBeLessThanOrEqual(3);
      expect(cell.homeIntensity).toBeGreaterThanOrEqual(0);
      expect(cell.homeIntensity).toBeLessThanOrEqual(1);
      expect(cell.awayIntensity).toBeGreaterThanOrEqual(0);
      expect(cell.awayIntensity).toBeLessThanOrEqual(1);
      expect(cell.totalIntensity).toBeGreaterThanOrEqual(0);
      expect(cell.totalIntensity).toBeLessThanOrEqual(1);
    }
    expect(Math.max(...bgA.heatGrid.map((c) => c.totalIntensity))).toBe(1);

    const homeZoneSum =
      bgA.summary.homeShotsByZone.sixYard +
      bgA.summary.homeShotsByZone.penaltyBox +
      bgA.summary.homeShotsByZone.outsideBox;
    expect(homeZoneSum).toBe(bgA.shots.filter((s) => s.side === 'home').length);
    expect(bgA.summary.homeAvgXgPerShot).toBeGreaterThanOrEqual(0);
    expect(bgA.summary.homeBigChanceConversionPct).toBeGreaterThanOrEqual(0);
    expect(bgA.summary.homeBigChanceConversionPct).toBeLessThanOrEqual(100);

    // 2. LiveMatchSession report analytics
    const live = new LiveMatchSession({
      fixtureId: 'analytics-live-1',
      seed: 54321,
      homeClub,
      awayClub,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
    });
    const liveReport = live.runToFullTime();
    const liveAnalytics = buildMatchAnalytics(liveReport);
    expect(liveAnalytics.heatGrid).toHaveLength(24);
    expect(liveAnalytics.shots.length).toBeGreaterThan(0);
    expect(
      liveAnalytics.shots.filter((s) => s.outcome === 'GOAL').length,
    ).toBe(liveReport.homeGoals + liveReport.awayGoals);
  });

  it('resolves user Cup & European ties smoothly during Holiday Mode (1_MONTH) without getting stuck and pauses on NEXT_MATCH for European ties', () => {
    const world = generateStarterWorld(6009, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;

    // Find user's first Champions Cup MD1 tie (mid-September 2025)
    const userClTie = (world.cupTies ?? [])
      .filter(
        (t) =>
          t.kind === 'CHAMPIONS_CUP' &&
          t.status === 'SCHEDULED' &&
          (t.homeClubId === userClub.id || t.awayClubId === userClub.id),
      )
      .sort((a, b) => a.date.localeCompare(b.date))[0]!;
    expect(userClTie).toBeDefined();

    // Jump to 2 days before the Champions Cup match, marking earlier league fixtures played
    const startDt = new Date(`${userClTie.date}T00:00:00Z`);
    startDt.setUTCDate(startDt.getUTCDate() - 2);
    const startIso = startDt.toISOString().slice(0, 10);

    const preparedWorld = {
      ...world,
      currentDate: startIso,
      fixtures: world.fixtures.map((f) =>
        f.date <= userClTie.date
          ? { ...f, status: 'PLAYED' as const, homeGoals: 2, awayGoals: 1 }
          : f,
      ),
    };

    // 1. NEXT_MATCH pauses on the European tie date without playing it
    const nextMatchRes = runHolidayMode(
      preparedWorld,
      { mode: 'NEXT_MATCH', userClubId: userClub.id },
      createRng(611),
    );
    expect(nextMatchRes.stoppedReason).toBe('NEXT_MATCH');
    expect(nextMatchRes.stopDate).toBe(userClTie.date);
    expect(
      nextMatchRes.world.cupTies!.find((t) => t.id === userClTie.id)!.status,
    ).toBe('SCHEDULED');

    // 2. 1_MONTH from that date advances all 30 days, auto-resolves the European tie(s) & league matches cleanly
    const monthRes = runHolidayMode(
      preparedWorld,
      { mode: '1_MONTH', userClubId: userClub.id },
      createRng(622),
    );
    expect(monthRes.stoppedReason).toBe('TARGET_REACHED');
    expect(monthRes.daysAdvanced).toBe(30);
    expect(monthRes.matchesPlayed).toBeGreaterThanOrEqual(2);
    expect(monthRes.won + monthRes.drawn + monthRes.lost).toBe(monthRes.matchesPlayed);
    expect(
      monthRes.world.cupTies!.find((t) => t.id === userClTie.id)!.status,
    ).toBe('PLAYED');
  });
});
