import { describe, it, expect } from 'vitest';
import {
  TOP_FIVE_PYRAMIDS,
  createRng,
  generateStarterWorld,
  getFifaBreakRanges,
  scheduleLeagueFixtures,
  POSITION_CODES,
} from '../index.js';

const FORBIDDEN_REAL_CLUB_NAMES = [
  'Chelsea',
  'Arsenal',
  'Liverpool',
  'Manchester United',
  'Manchester City',
  'Real Madrid',
  'FC Barcelona',
  'Barcelona',
  'Bayern Munich',
  'Paris Saint-Germain',
  'Juventus',
  'AC Milan',
  'Inter Milan',
];

describe('TOP_FIVE_PYRAMIDS', () => {
  it('encodes all 5 nations and 10 leagues matching Spec Section 5.1', () => {
    expect(TOP_FIVE_PYRAMIDS).toHaveLength(5);

    const summary = TOP_FIVE_PYRAMIDS.flatMap((n) =>
      n.leagues.map((l) => ({
        slotKey: l.slotKey,
        teamCount: l.teamCount,
        promotionSpots: l.promotionSpots,
        promotionPlayoffSpots: l.promotionPlayoffSpots,
        relegationSpots: l.relegationSpots,
        relegationPlayoffSpots: l.relegationPlayoffSpots,
      })),
    );

    expect(summary).toEqual([
      { slotKey: 'eng-t1', teamCount: 20, promotionSpots: 0, promotionPlayoffSpots: 0, relegationSpots: 3, relegationPlayoffSpots: 0 },
      { slotKey: 'eng-t2', teamCount: 24, promotionSpots: 2, promotionPlayoffSpots: 4, relegationSpots: 3, relegationPlayoffSpots: 0 },
      { slotKey: 'eng-t3', teamCount: 24, promotionSpots: 2, promotionPlayoffSpots: 4, relegationSpots: 4, relegationPlayoffSpots: 0 },
      { slotKey: 'eng-t4', teamCount: 24, promotionSpots: 3, promotionPlayoffSpots: 4, relegationSpots: 0, relegationPlayoffSpots: 0 },
      { slotKey: 'esp-t1', teamCount: 20, promotionSpots: 0, promotionPlayoffSpots: 0, relegationSpots: 3, relegationPlayoffSpots: 0 },
      { slotKey: 'esp-t2', teamCount: 22, promotionSpots: 2, promotionPlayoffSpots: 4, relegationSpots: 3, relegationPlayoffSpots: 0 },
      { slotKey: 'fra-t1', teamCount: 18, promotionSpots: 0, promotionPlayoffSpots: 0, relegationSpots: 2, relegationPlayoffSpots: 1 },
      { slotKey: 'fra-t2', teamCount: 18, promotionSpots: 2, promotionPlayoffSpots: 3, relegationSpots: 2, relegationPlayoffSpots: 1 },
      { slotKey: 'ita-t1', teamCount: 20, promotionSpots: 0, promotionPlayoffSpots: 0, relegationSpots: 3, relegationPlayoffSpots: 0 },
      { slotKey: 'ita-t2', teamCount: 20, promotionSpots: 2, promotionPlayoffSpots: 6, relegationSpots: 3, relegationPlayoffSpots: 0 },
      { slotKey: 'ger-t1', teamCount: 18, promotionSpots: 0, promotionPlayoffSpots: 0, relegationSpots: 2, relegationPlayoffSpots: 1 },
      { slotKey: 'ger-t2', teamCount: 18, promotionPlayoffSpots: 1, promotionSpots: 2, relegationSpots: 2, relegationPlayoffSpots: 1 },
      { slotKey: 'ger-t3', teamCount: 20, promotionPlayoffSpots: 1, promotionSpots: 2, relegationSpots: 0, relegationPlayoffSpots: 0 },
    ]);
  });
});

describe('generateStarterWorld', () => {
  it('generates 5 nations, 13 leagues, 266 playable clubs, and valid squads/staff/facilities', () => {
    const world = generateStarterWorld(12345, 2025);
    expect(world.seed).toBe(12345);
    expect(world.seasonYear).toBe(2025);
    expect(world.currentDate).toBe('2025-07-01');
    expect(world.nations).toHaveLength(5);
    expect(world.leagues).toHaveLength(13);

    const playable = world.clubs.filter((c) => !c.isOuterWorld);
    expect(playable).toHaveLength(266);
    expect(world.clubs.filter((c) => c.isOuterWorld).length).toBeGreaterThanOrEqual(40);

    // Stable canonical slot keys & zero copyrighted real-world club names
    expect(playable.find((c) => c.slotKey === 'eng-t1-01')).toBeDefined();
    expect(playable.find((c) => c.slotKey === 'eng-t2-24')).toBeDefined();
    expect(playable.find((c) => c.slotKey === 'esp-t2-22')).toBeDefined();
    expect(playable.find((c) => c.slotKey === 'ger-t2-18')).toBeDefined();

    const clubNames = new Set<string>();
    const shortNames = new Set<string>();
    const slotKeys = new Set<string>();
    for (const club of world.clubs) {
      expect(clubNames.has(club.name)).toBe(false);
      expect(shortNames.has(club.shortName)).toBe(false);
      expect(slotKeys.has(club.slotKey)).toBe(false);
      clubNames.add(club.name);
      shortNames.add(club.shortName);
      slotKeys.add(club.slotKey);
      for (const forbidden of FORBIDDEN_REAL_CLUB_NAMES) {
        expect(club.name.toLowerCase()).not.toBe(forbidden.toLowerCase());
      }
    }

    // Every playable club has 25-28 players, >= 2 GKs, facilities 1..20, and staff quality 1..20
    const playersByClub = new Map<string, typeof world.players>();
    for (const p of world.players) {
      const list = playersByClub.get(p.clubId) ?? [];
      list.push(p);
      playersByClub.set(p.clubId, list);
    }
    const staffByClub = new Map<string, typeof world.staff>();
    for (const s of world.staff) {
      const list = staffByClub.get(s.clubId) ?? [];
      list.push(s);
      staffByClub.set(s.clubId, list);
    }

    const violations: string[] = [];
    for (const club of playable) {
      const squad = playersByClub.get(club.id) ?? [];
      const clubStaff = staffByClub.get(club.id) ?? [];
      expect(squad.length).toBeGreaterThanOrEqual(25);
      expect(squad.length).toBeLessThanOrEqual(28);
      expect(squad.filter((p) => p.positions.GK >= 15).length).toBeGreaterThanOrEqual(2);
      expect(clubStaff.length).toBeGreaterThanOrEqual(6);

      for (const [k, val] of Object.entries(club.facilities)) {
        if (val < 1 || val > 20) violations.push(`${club.slotKey} facility.${k}=${val}`);
      }
      for (const [k, val] of Object.entries(club.staffSummary)) {
        if (val < 1 || val > 20) violations.push(`${club.slotKey} staffSummary.${k}=${val}`);
      }

      const shirts = new Set(squad.map((p) => p.shirtNumber));
      if (shirts.size !== squad.length) {
        violations.push(`${club.slotKey} duplicate shirt numbers`);
      }
      const totalWages =
        squad.reduce((sum, p) => sum + p.wageWeeklyUsd, 0) +
        clubStaff.reduce((sum, s) => sum + s.wageWeeklyUsd, 0);
      if (club.wageBudgetWeeklyUsd < totalWages) {
        violations.push(`${club.slotKey} wageBudget ${club.wageBudgetWeeklyUsd} < ${totalWages}`);
      }

      for (const p of squad) {
        if (p.condition < 92 || p.condition > 100) violations.push(`${p.id} condition=${p.condition}`);
        if (p.sharpness < 70 || p.sharpness > 85) violations.push(`${p.id} sharpness=${p.sharpness}`);
        if (p.morale < 65 || p.morale > 80) violations.push(`${p.id} morale=${p.morale}`);
        if (p.form < 6.5 || p.form > 7.2) violations.push(`${p.id} form=${p.form}`);
        if (p.knockSeverity !== 0) violations.push(`${p.id} knockSeverity=${p.knockSeverity}`);
        if (p.injuryDaysRemaining !== 0) violations.push(`${p.id} injuryDays=${p.injuryDaysRemaining}`);
        if (p.suspendedMatches !== 0) violations.push(`${p.id} suspended=${p.suspendedMatches}`);
        if (p.marketValueUsd <= 0) violations.push(`${p.id} marketValueUsd=${p.marketValueUsd}`);
        if (p.wageWeeklyUsd <= 0) violations.push(`${p.id} wageWeeklyUsd=${p.wageWeeklyUsd}`);
        if (p.hidden.ca < 1 || p.hidden.ca > 200) violations.push(`${p.id} ca=${p.hidden.ca}`);
        if (p.hidden.pa < p.hidden.ca || p.hidden.pa > 200) violations.push(`${p.id} pa=${p.hidden.pa}`);
        for (const pos of POSITION_CODES) {
          const pv = p.positions[pos];
          if (pv < 1 || pv > 20) violations.push(`${p.id} pos.${pos}=${pv}`);
        }
        for (const attrVal of [
          ...Object.values(p.technical),
          ...Object.values(p.mental),
          ...Object.values(p.physical),
          ...Object.values(p.goalkeeping),
        ]) {
          if (attrVal < 1 || attrVal > 20) violations.push(`${p.id} attr=${attrVal}`);
        }
      }
    }
    expect(violations).toEqual([]);

    // Outer-world clubs also receive valid squads/GKs and staff for continental/scouting simulation
    for (const outer of world.clubs.filter((c) => c.isOuterWorld)) {
      const squad = playersByClub.get(outer.id) ?? [];
      expect(squad.length).toBeGreaterThanOrEqual(18);
      expect(squad.filter((p) => p.positions.GK >= 15).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('is completely deterministic for the same seed and varies across seeds', () => {
    const worldA = generateStarterWorld(12345, 2025);
    const worldB = generateStarterWorld(12345, 2025);
    const worldC = generateStarterWorld(54321, 2025);

    expect(worldA).toEqual(worldB);
    expect(worldA.players[0].name).not.toBe(worldC.players[0].name);
  });

  it('schedules full double round-robin fixtures across all 10 leagues while avoiding FIFA international break windows', () => {
    const world = generateStarterWorld(12345, 2025);
    const breaks = getFifaBreakRanges(2025);
    expect(breaks).toHaveLength(4);

    for (const league of world.leagues) {
      const leagueClubs = world.clubs.filter((c) => c.leagueId === league.id);
      expect(leagueClubs).toHaveLength(league.teamCount);

      const leagueFixtures = world.fixtures.filter((f) => f.leagueId === league.id);
      const expectedFixtureCount = league.teamCount * (league.teamCount - 1);
      expect(leagueFixtures).toHaveLength(expectedFixtureCount);

      const matchups = new Set<string>();
      const clubsByRound = new Map<number, Set<string>>();
      const datesByClub = new Map<string, Set<string>>();
      let prevRoundDate = '';

      const sortedByRound = [...leagueFixtures].sort((a, b) => a.round - b.round);
      for (const f of sortedByRound) {
        expect(f.homeClubId).not.toBe(f.awayClubId);
        expect(f.status).toBe('SCHEDULED');
        expect(f.homeGoals).toBeNull();
        expect(f.awayGoals).toBeNull();

        // No FIFA break overlap
        const inBreak = breaks.some((b) => f.date >= b.start && f.date <= b.end);
        expect(inBreak).toBe(false);

        // Unique directed matchup (home->away)
        const key = `${f.homeClubId}->${f.awayClubId}`;
        expect(matchups.has(key)).toBe(false);
        matchups.add(key);

        // At most one match per club per round and per date
        const roundSet = clubsByRound.get(f.round) ?? new Set<string>();
        expect(roundSet.has(f.homeClubId)).toBe(false);
        expect(roundSet.has(f.awayClubId)).toBe(false);
        roundSet.add(f.homeClubId);
        roundSet.add(f.awayClubId);
        clubsByRound.set(f.round, roundSet);

        const homeDates = datesByClub.get(f.homeClubId) ?? new Set<string>();
        const awayDates = datesByClub.get(f.awayClubId) ?? new Set<string>();
        expect(homeDates.has(f.date)).toBe(false);
        expect(awayDates.has(f.date)).toBe(false);
        homeDates.add(f.date);
        awayDates.add(f.date);
        datesByClub.set(f.homeClubId, homeDates);
        datesByClub.set(f.awayClubId, awayDates);

        expect(f.date >= prevRoundDate).toBe(true);
        prevRoundDate = f.date;
      }

      expect(matchups.size).toBe(expectedFixtureCount);
      expect(sortedByRound[0].date).toBe('2025-08-16');
      expect(sortedByRound[sortedByRound.length - 1].date <= '2026-05-24').toBe(true);
      expect(sortedByRound.some((f) => f.isDerby === true)).toBe(true);
    }
  });

  it('supports odd team counts in scheduleLeagueFixtures without self-play or missing pairings', () => {
    const world = generateStarterWorld(99, 2025);
    const league = world.leagues[0];
    const oddClubs = ['c1', 'c2', 'c3', 'c4', 'c5'];
    const fixtures = scheduleLeagueFixtures(league, oddClubs, 2026, createRng(7));
    expect(fixtures).toHaveLength(20);
    const pairs = new Set(fixtures.map((f) => `${f.homeClubId}->${f.awayClubId}`));
    expect(pairs.size).toBe(20);
  });
});
