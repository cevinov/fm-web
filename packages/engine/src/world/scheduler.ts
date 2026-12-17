import type { SeededRng } from '../prng.js';
import type { Fixture, League } from '../types/domain.js';

export interface FifaBreakRange {
  start: string;
  end: string;
  label: string;
}

function makeUtcDate(year: number, month1Based: number, day: number): Date {
  return new Date(Date.UTC(year, month1Based - 1, day));
}

function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addUtcDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function firstWeekdayOnOrAfter(
  year: number,
  month1Based: number,
  day: number,
  targetWeekday: number,
): Date {
  const start = makeUtcDate(year, month1Based, day);
  const diff = (targetWeekday - start.getUTCDay() + 7) % 7;
  return addUtcDays(start, diff);
}

function isInFifaBreak(isoDate: string, breaks: readonly FifaBreakRange[]): boolean {
  return breaks.some((b) => isoDate >= b.start && isoDate <= b.end);
}

/**
 * Returns the 4 FIFA international break windows across a European football season:
 * early September, mid October, mid November, and late March.
 */
export function getFifaBreakRanges(seasonStartYear: number): FifaBreakRange[] {
  const windows: Array<{ year: number; month: number; day: number; label: string }> = [
    { year: seasonStartYear, month: 9, day: 1, label: 'Early September International Break' },
    { year: seasonStartYear, month: 10, day: 6, label: 'October International Break' },
    { year: seasonStartYear, month: 11, day: 10, label: 'November International Break' },
    { year: seasonStartYear + 1, month: 3, day: 21, label: 'March International Break' },
  ];

  return windows.map(({ year, month, day, label }) => {
    const monday = firstWeekdayOnOrAfter(year, month, day, 1);
    const tuesdayNextWeek = addUtcDays(monday, 8);
    return {
      start: formatIsoDate(monday),
      end: formatIsoDate(tuesdayNextWeek),
      label,
    };
  });
}

function allocateMatchDates(totalRounds: number, seasonStartYear: number): string[] {
  if (totalRounds <= 0) {
    return [];
  }

  const breaks = getFifaBreakRanges(seasonStartYear);
  // Anchor opening weekend on the Saturday on or after August 15 (2025-08-16 for 2025)
  const firstSat = firstWeekdayOnOrAfter(seasonStartYear, 8, 15, 6);
  const seasonEnd = makeUtcDate(seasonStartYear + 1, 5, 24);

  const saturdays: Date[] = [];
  for (let d = firstSat; d.getTime() <= seasonEnd.getTime(); d = addUtcDays(d, 7)) {
    const iso = formatIsoDate(d);
    if (!isInFifaBreak(iso, breaks)) {
      saturdays.push(d);
    }
  }

  if (totalRounds <= saturdays.length) {
    if (totalRounds < 26) {
      return saturdays.slice(0, totalRounds).map(formatIsoDate);
    }
    // Spread 18-team (34-round) seasons across the calendar while preserving opening & closing dates
    const selected: string[] = [];
    for (let k = 0; k < totalRounds; k++) {
      const idx = Math.round((k * (saturdays.length - 1)) / (totalRounds - 1));
      selected.push(formatIsoDate(saturdays[idx]));
    }
    return selected;
  }

  // Need midweek matchdays (e.g., 20/22/24-team leagues with 38/42/46 rounds)
  const wedCandidates: Date[] = [];
  for (let i = 0; i < saturdays.length - 1; i++) {
    const wed = addUtcDays(saturdays[i], 4);
    if (!isInFifaBreak(formatIsoDate(wed), breaks)) {
      wedCandidates.push(wed);
    }
  }

  const chosen = [...saturdays];
  const midweeksNeeded = totalRounds - chosen.length;

  if (midweeksNeeded <= wedCandidates.length) {
    for (let k = 0; k < midweeksNeeded; k++) {
      const idx = Math.floor(((k + 0.5) * wedCandidates.length) / midweeksNeeded);
      chosen.push(wedCandidates[idx]);
    }
  } else {
    chosen.push(...wedCandidates);
    // Fallback for unusually large synthetic leagues: add non-FIFA Tuesdays then extend into summer
    for (let i = 0; i < saturdays.length - 1 && chosen.length < totalRounds; i++) {
      const tue = addUtcDays(saturdays[i], 3);
      if (!isInFifaBreak(formatIsoDate(tue), breaks)) {
        chosen.push(tue);
      }
    }
    let extraSat = addUtcDays(saturdays[saturdays.length - 1], 7);
    while (chosen.length < totalRounds) {
      const iso = formatIsoDate(extraSat);
      if (!isInFifaBreak(iso, breaks)) {
        chosen.push(extraSat);
      }
      extraSat = addUtcDays(extraSat, 7);
    }
  }

  return chosen.map(formatIsoDate).sort();
}

/**
 * Generates a Berger-circle double round-robin league schedule starting mid-August
 * and skipping all FIFA international break windows.
 */
export function scheduleLeagueFixtures(
  league: League,
  clubIds: string[],
  seasonStartYear: number,
  rng: SeededRng,
): Fixture[] {
  if (clubIds.length < 2) {
    return [];
  }

  const shuffled: Array<string | null> = rng.shuffle(clubIds);
  if (shuffled.length % 2 !== 0) {
    shuffled.push(null);
  }

  const teamCount = shuffled.length;
  const halfRounds = teamCount - 1;
  const totalRounds = halfRounds * 2;
  const roundDates = allocateMatchDates(totalRounds, seasonStartYear);

  const fixed = shuffled[0];
  const ring = shuffled.slice(1);
  const firstHalfRounds: Array<Array<{ homeClubId: string; awayClubId: string }>> = [];

  for (let roundIdx = 0; roundIdx < halfRounds; roundIdx++) {
    const order = [fixed, ...ring];
    const pairings: Array<{ homeClubId: string; awayClubId: string }> = [];

    for (let i = 0; i < teamCount / 2; i++) {
      const a = order[i];
      const b = order[teamCount - 1 - i];
      if (a === null || b === null) {
        continue;
      }

      const flip = i === 0 ? roundIdx % 2 === 1 : (roundIdx + i) % 2 === 0;
      pairings.push(flip ? { homeClubId: b, awayClubId: a } : { homeClubId: a, awayClubId: b });
    }

    firstHalfRounds.push(pairings);
    // Rotate ring clockwise by moving the last item to index 0
    const last = ring.pop()!;
    ring.unshift(last);
  }

  const fixtures: Fixture[] = [];
  for (let roundNum = 1; roundNum <= totalRounds; roundNum++) {
    const date = roundDates[roundNum - 1];
    const isSecondHalf = roundNum > halfRounds;
    const basePairings = firstHalfRounds[(roundNum - 1) % halfRounds];

    basePairings.forEach((pair, matchIdx) => {
      const homeClubId = isSecondHalf ? pair.awayClubId : pair.homeClubId;
      const awayClubId = isSecondHalf ? pair.homeClubId : pair.awayClubId;
      fixtures.push({
        id: `${league.id}-s${seasonStartYear}-r${String(roundNum).padStart(2, '0')}-m${String(matchIdx + 1).padStart(2, '0')}`,
        leagueId: league.id,
        seasonYear: seasonStartYear,
        round: roundNum,
        date,
        homeClubId,
        awayClubId,
        status: 'SCHEDULED',
        homeGoals: null,
        awayGoals: null,
      });
    });
  }

  return fixtures;
}
