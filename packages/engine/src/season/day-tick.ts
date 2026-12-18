import type { SeededRng } from '../prng.js';
import { resolveEligibleMatchTactic } from './standings.js';
import { resolveBackgroundMatch } from '../match/ai-resolver.js';
import type {
  Club,
  Fixture,
  InboxMessage,
  Player,
  WorldSnapshot,
} from '../types/domain.js';
import type { MatchReport } from '../types/match.js';

export type DayTickStopReason = 'USER_MATCH' | 'MANDATORY_INBOX' | 'SEASON_COMPLETE' | 'NONE';

export interface DayTickResult {
  world: WorldSnapshot;
  resolvedFixtures: Fixture[];
  newInboxItems: InboxMessage[];
  stopReason: DayTickStopReason;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function addUtcDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function applyMatchReportEffects(
  playerMap: Map<string, Player>,
  clubMap: Map<string, Club>,
  squadByClub: Map<string, Player[]>,
  fixture: Fixture,
  report: MatchReport,
  date: string,
  userClubId: string,
  newInboxItems: InboxMessage[],
): void {
  const homeWon = report.homeGoals > report.awayGoals;
  const awayWon = report.awayGoals > report.homeGoals;
  const isDraw = report.homeGoals === report.awayGoals;

  const participantIds = new Set<string>([
    ...Object.keys(report.playerRatings),
    ...Object.keys(report.playerStats ?? {}),
  ]);

  // Tick down active suspensions for both clubs before applying new red cards
  for (const clubId of [fixture.homeClubId, fixture.awayClubId]) {
    const clubSquad = squadByClub.get(clubId) ?? [];
    for (const member of clubSquad) {
      const cur = playerMap.get(member.id);
      if (cur && cur.suspendedMatches > 0 && !participantIds.has(cur.id)) {
        cur.suspendedMatches = Math.max(0, cur.suspendedMatches - 1);
      }
    }
  }

  for (const playerId of participantIds) {
    const p = playerMap.get(playerId);
    if (!p) continue;

    const summary = report.playerStats?.[playerId];
    const rating = summary?.rating ?? report.playerRatings[playerId] ?? 6.5;
    const fatigueDrop = report.fatigueDelta[playerId] ?? 0;

    p.condition = clamp(round1(p.condition - fatigueDrop), 15, 100);
    p.fatigue = clamp(round1(p.fatigue + fatigueDrop * 0.45), 0, 100);
    const minutes = summary?.minutes ?? 90;
    p.sharpness = clamp(round1(p.sharpness + Math.min(8, (minutes / 90) * 6)), 0, 100);

    const prevApps = p.seasonStats.appearances;
    const nextApps = prevApps + 1;
    const nextAvg =
      nextApps > 0
        ? round2((p.seasonStats.avgRating * prevApps + rating) / nextApps)
        : rating;

    p.seasonStats = {
      appearances: nextApps,
      minutes: p.seasonStats.minutes + minutes,
      goals: p.seasonStats.goals + (summary?.goals ?? 0),
      assists: p.seasonStats.assists + (summary?.assists ?? 0),
      yellowCards: p.seasonStats.yellowCards + (summary?.yellowCards ?? 0),
      redCards: p.seasonStats.redCards + (summary?.redCards ?? 0),
      avgRating: nextAvg,
    };

    const recent = [...(p.recentRatings ?? []), rating].slice(-5);
    p.recentRatings = recent;
    p.form = clamp(
      round2(recent.reduce((sum, r) => sum + r, 0) / recent.length),
      4.0,
      10.0,
    );

    const isHome = p.clubId === fixture.homeClubId;
    const teamWon = isHome ? homeWon : awayWon;
    const resultMorale = teamWon ? 4.5 : isDraw ? 0.5 : -4.0;
    const ratingMorale = (rating - 6.7) * 2.2;
    p.morale = clamp(Math.round(p.morale + resultMorale + ratingMorale), 10, 100);

    if ((summary?.redCards ?? 0) > 0) {
      p.suspendedMatches += 1;
    }
  }

  for (const inj of report.injuries) {
    const p = playerMap.get(inj.playerId);
    if (!p) continue;
    p.injuryDaysRemaining = Math.max(p.injuryDaysRemaining, inj.days);
    p.injuryType = inj.type;
    p.knockSeverity = 2;

    if (p.clubId === userClubId) {
      newInboxItems.push({
        id: `inbox-inj-${fixture.id}-${p.id}`,
        date,
        category: 'INJURY',
        subject: `Injury Update: ${p.shortName}`,
        body: `${p.name} suffered a ${inj.type} during the match and is expected to miss around ${inj.days} days.`,
        sender: 'Head Physio',
        read: false,
        relatedFixtureId: fixture.id,
        relatedClubId: p.clubId,
        relatedPlayerId: p.id,
      });
    }
  }

  for (const [clubId, won] of [
    [fixture.homeClubId, homeWon],
    [fixture.awayClubId, awayWon],
  ] as const) {
    const club = clubMap.get(clubId);
    if (club) {
      const current = club.tacticalCohesion ?? 72;
      club.tacticalCohesion = clamp(round1(current + (won ? 0.25 : isDraw ? 0.12 : 0.04)), 20, 100);
    }
  }
}

/**
 * Pure helper applying a completed MatchReport (e.g. from LiveMatchSession) onto a WorldSnapshot,
 * updating fixture scoreline, matchReports, player condition/fatigue/stats/form/morale/injuries, and inbox alerts.
 */
export function applyMatchReportToWorld(
  world: WorldSnapshot,
  fixtureId: string,
  report: MatchReport,
  userClubId: string,
): { world: WorldSnapshot; newInboxItems: InboxMessage[] } {
  const clubMap = new Map<string, Club>();
  for (const c of world.clubs) {
    clubMap.set(c.id, { ...c, facilities: { ...c.facilities }, staffSummary: { ...c.staffSummary } });
  }

  const playerMap = new Map<string, Player>();
  const squadByClub = new Map<string, Player[]>();
  for (const p of world.players) {
    const copy: Player = {
      ...p,
      seasonStats: { ...p.seasonStats },
      recentRatings: p.recentRatings ? [...p.recentRatings] : [],
    };
    playerMap.set(copy.id, copy);
    const list = squadByClub.get(copy.clubId) ?? [];
    list.push(copy);
    squadByClub.set(copy.clubId, list);
  }

  const newInboxItems: InboxMessage[] = [];
  let targetFixture: Fixture | null = null;
  const fixtures = world.fixtures.map((f) => {
    if (f.id !== fixtureId) return f;
    targetFixture = {
      ...f,
      status: 'PLAYED',
      homeGoals: report.homeGoals,
      awayGoals: report.awayGoals,
    };
    return targetFixture;
  });

  if (targetFixture) {
    applyMatchReportEffects(
      playerMap,
      clubMap,
      squadByClub,
      targetFixture,
      report,
      world.currentDate,
      userClubId,
      newInboxItems,
    );
  }

  return {
    world: {
      ...world,
      clubs: Array.from(clubMap.values()),
      players: Array.from(playerMap.values()),
      fixtures,
      matchReports: {
        ...(world.matchReports ?? {}),
        [fixtureId]: report,
      },
      inbox: [...newInboxItems, ...world.inbox],
    },
    newInboxItems,
  };
}

/**
 * Advances the career world by one UTC calendar day:
 * - Recovers player condition/fatigue and ticks down injuries scaled by club medical staff + facilities.
 * - Resolves non-user fixtures scheduled on that day via `resolveBackgroundMatch`.
 * - Updates player season stats, recent form, morale, fatigue, suspensions, and injuries.
 * - Generates inbox notifications and returns a clean `stopReason`.
 */
export function advanceOneDay(
  world: WorldSnapshot,
  userClubId: string,
  rng: SeededRng,
): DayTickResult {
  const nextDate = addUtcDaysIso(world.currentDate, 1);

  const clubMap = new Map<string, Club>();
  for (const c of world.clubs) {
    clubMap.set(c.id, {
      ...c,
      facilities: { ...c.facilities },
      staffSummary: { ...c.staffSummary },
      rivalClubIds: c.rivalClubIds ? [...c.rivalClubIds] : undefined,
    });
  }

  const newInboxItems: InboxMessage[] = [];
  const players: Player[] = [];
  const playerMap = new Map<string, Player>();
  const squadByClub = new Map<string, Player[]>();

  // 1. Daily recovery & injury rehab countdown scaled by club medical staff + facilities
  for (const rawPlayer of world.players) {
    const p: Player = {
      ...rawPlayer,
      seasonStats: { ...rawPlayer.seasonStats },
      recentRatings: rawPlayer.recentRatings ? [...rawPlayer.recentRatings] : [],
    };
    const club = clubMap.get(p.clubId);
    const medFac = club ? clamp(club.facilities.medical, 1, 20) : 10;
    const medStaff = club ? clamp(club.staffSummary.medical, 1, 20) : 10;
    const sciStaff = club ? clamp(club.staffSummary.sportsScience, 1, 20) : 10;
    const trainFac = club ? clamp(club.facilities.training, 1, 20) : 10;

    const medicalComposite = medFac * 0.35 + medStaff * 0.4 + sciStaff * 0.25;
    const medicalDelta = (medicalComposite - 10) / 10;
    const natFitDelta = (clamp(p.physical.naturalFitness, 1, 20) - 10) / 10;

    if (p.injuryDaysRemaining > 0) {
      let rehabTick = 1;
      if (p.injuryDaysRemaining >= 3 && medicalComposite >= 13.5) {
        const bonusChance = clamp((medicalComposite - 13) * 0.06, 0, 0.42);
        if (rng.next() < bonusChance) {
          rehabTick += 1;
        }
      }
      p.injuryDaysRemaining = Math.max(0, p.injuryDaysRemaining - rehabTick);
      if (p.injuryDaysRemaining === 0) {
        const recoveredFrom = p.injuryType ?? 'injury';
        p.injuryType = null;
        p.knockSeverity = 0;
        p.condition = clamp(Math.max(p.condition, 78), 70, 88);
        p.sharpness = clamp(round1(p.sharpness - 4), 42, 100);

        if (p.clubId === userClubId) {
          newInboxItems.push({
            id: `inbox-recovered-${nextDate}-${p.id}`,
            date: nextDate,
            category: 'INJURY',
            subject: `${p.shortName} Returns to Training`,
            body: `${p.name} has recovered from ${recoveredFrom} and is available for selection again.`,
            sender: 'Head Physio',
            read: false,
            relatedClubId: p.clubId,
            relatedPlayerId: p.id,
          });
        }
      }
    } else {
      if (p.knockSeverity > 0) {
        p.knockSeverity = Math.max(0, p.knockSeverity - 1) as 0 | 1 | 2;
      }

      const condRec = 7.2 * (1 + medicalDelta * 0.28 + natFitDelta * 0.14);
      p.condition = clamp(round1(p.condition + condRec), 15, 100);

      const fatigueDecay = 5.4 * (1 + medicalDelta * 0.3 + natFitDelta * 0.12);
      p.fatigue = clamp(round1(p.fatigue - fatigueDecay), 0, 100);

      const sharpnessTarget = 64 + trainFac * 0.9;
      if (p.sharpness < sharpnessTarget) {
        p.sharpness = clamp(round1(p.sharpness + 1.2 + (trainFac - 10) * 0.08), 0, 100);
      } else if (p.sharpness > sharpnessTarget + 8) {
        p.sharpness = clamp(round1(p.sharpness - 0.35), 0, 100);
      }

      if (p.morale < 70) {
        p.morale = clamp(round1(p.morale + 0.25), 10, 100);
      } else if (p.morale > 76) {
        p.morale = clamp(round1(p.morale - 0.2), 10, 100);
      }
    }

    players.push(p);
    playerMap.set(p.id, p);
    const list = squadByClub.get(p.clubId) ?? [];
    list.push(p);
    squadByClub.set(p.clubId, list);
  }

  // 2. Partition scheduled fixtures up to nextDate
  let userFixtureToday: Fixture | null = null;
  const resolvedFixtures: Fixture[] = [];
  const nextMatchReports: Record<string, MatchReport> = { ...(world.matchReports ?? {}) };

  const fixtures = world.fixtures.map((rawFix) => {
    if (rawFix.status !== 'SCHEDULED' || rawFix.date > nextDate) {
      return rawFix;
    }

    const isUserMatch = rawFix.homeClubId === userClubId || rawFix.awayClubId === userClubId;
    if (rawFix.date <= nextDate && isUserMatch) {
      if (!userFixtureToday || rawFix.date < userFixtureToday.date) {
        userFixtureToday = rawFix;
      }
      return rawFix;
    }

    const homeClub = clubMap.get(rawFix.homeClubId);
    const awayClub = clubMap.get(rawFix.awayClubId);
    if (!homeClub || !awayClub) return rawFix;

    const homeSquad = squadByClub.get(homeClub.id) ?? [];
    const awaySquad = squadByClub.get(awayClub.id) ?? [];
    const homeTactic = resolveEligibleMatchTactic(homeClub, homeSquad, world.tactics);
    const awayTactic = resolveEligibleMatchTactic(awayClub, awaySquad, world.tactics);

    const matchSeed = rng.int(1, 0x7fffffff);
    const report = resolveBackgroundMatch({
      fixtureId: rawFix.id,
      seed: matchSeed,
      homeClub,
      awayClub,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
      isDerby: rawFix.isDerby,
    });

    const updatedFixture: Fixture = {
      ...rawFix,
      status: 'PLAYED',
      homeGoals: report.homeGoals,
      awayGoals: report.awayGoals,
      attendance: Math.round(homeClub.stadiumCapacity * clamp(0.68 + (homeClub.reputation - 4000) / 14000, 0.52, 0.99)),
    };

    nextMatchReports[updatedFixture.id] = report;
    resolvedFixtures.push(updatedFixture);

    applyMatchReportEffects(
      playerMap,
      clubMap,
      squadByClub,
      updatedFixture,
      report,
      nextDate,
      userClubId,
      newInboxItems,
    );

    return updatedFixture;
  });

  // 3. Determine stopReason & user matchday / season-end inbox alerts
  const existingInboxIds = new Set(world.inbox.map((m) => m.id));
  const allInboxBeforeCheck = [...newInboxItems, ...world.inbox];

  let stopReason: DayTickStopReason = 'NONE';
  if (userFixtureToday !== null) {
    const uFix = userFixtureToday as Fixture;
    const previewId = `inbox-preview-${uFix.id}`;
    if (!existingInboxIds.has(previewId)) {
      const home = clubMap.get(uFix.homeClubId);
      const away = clubMap.get(uFix.awayClubId);
      const userSquad = squadByClub.get(userClubId) ?? [];
      const unavailable = userSquad.filter((p) => p.injuryDaysRemaining > 0 || p.suspendedMatches > 0).length;
      newInboxItems.push({
        id: previewId,
        date: nextDate,
        category: 'MATCH',
        subject: `Matchday: ${home?.name ?? uFix.homeClubId} vs ${away?.name ?? uFix.awayClubId}`,
        body: `Your fixture against ${uFix.homeClubId === userClubId ? (away?.name ?? 'opponent') : (home?.name ?? 'opponent')} kicks off today (${uFix.homeClubId === userClubId ? 'Home' : 'Away'}). ${unavailable} squad member(s) are currently unavailable.`,
        sender: 'Assistant Manager',
        read: false,
        relatedFixtureId: uFix.id,
        relatedClubId: userClubId,
      });
    }
    stopReason = 'USER_MATCH';
  } else if (fixtures.length > 0 && fixtures.every((f) => f.status === 'PLAYED')) {
    const endId = `inbox-season-complete-${world.seasonYear}`;
    if (!existingInboxIds.has(endId)) {
      newInboxItems.push({
        id: endId,
        date: nextDate,
        category: 'LEAGUE',
        subject: `${world.seasonYear}/${String(world.seasonYear + 1).slice(-2)} Season Complete`,
        body: 'All league fixtures have concluded. Review final standings and proceed to the end-of-season rollover.',
        sender: 'League Competitions Committee',
        read: false,
        mandatoryAction: true,
      });
    }
    stopReason = 'SEASON_COMPLETE';
  } else if (allInboxBeforeCheck.some((m) => !m.read && m.mandatoryAction)) {
    stopReason = 'MANDATORY_INBOX';
  }

  return {
    world: {
      ...world,
      currentDate: nextDate,
      clubs: Array.from(clubMap.values()),
      players,
      fixtures,
      matchReports: nextMatchReports,
      inbox: [...newInboxItems, ...world.inbox],
    },
    resolvedFixtures,
    newInboxItems,
    stopReason,
  };
}
