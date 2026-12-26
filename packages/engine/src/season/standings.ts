import type { SeededRng } from '../prng.js';
import {
  computeClubWeeklyWageCommitUsd,
  computeRolloverPrizeAndBudgets,
} from '../finances/ledger.js';
import { createDefaultTactic } from '../tactics/roles.js';
import { resolveBackgroundMatch } from '../match/ai-resolver.js';
import { settleSeasonRolloverTransfersAndLoans } from '../transfers/executor.js';
import type {
  Club,
  Fixture,
  InboxMessage,
  League,
  Player,
  SeasonSummary,
  StandingRow,
  WorldSnapshot,
} from '../types/domain.js';
import type { Tactic } from '../types/tactics.js';
import { generateU21FixturesForLeague } from '../academy/academy.js';
import { generateStaffMarketPool } from '../staff/staff-manager.js';
import { FREE_AGENT_STAFF_CLUB_ID, type U21Fixture } from '../types/m3.js';
import { createInitialBoardExpectations } from '../world/generator.js';
import { TOP_FIVE_PYRAMIDS } from '../world/pyramids.js';
import { scheduleLeagueFixtures } from '../world/scheduler.js';

export interface LeagueTableOptions {
  clubs?: readonly Club[];
  league?: League;
}

export interface SeasonClubTransfer {
  clubId: string;
  fromLeagueId: string;
  toLeagueId: string;
}

export interface SeasonRolloverResult {
  world: WorldSnapshot;
  promotions: SeasonClubTransfer[];
  relegations: SeasonClubTransfer[];
}

function findLeagueZoneRules(
  leagueId: string,
  explicitLeague?: League,
): {
  promotionSpots: number;
  promotionPlayoffSpots: number;
  relegationSpots: number;
  relegationPlayoffSpots: number;
} | null {
  if (explicitLeague) {
    return explicitLeague;
  }
  for (const nation of TOP_FIVE_PYRAMIDS) {
    for (const lg of nation.leagues) {
      if (lg.id === leagueId) {
        return lg;
      }
    }
  }
  return null;
}

function classifyZone(
  position: number,
  totalTeams: number,
  rules: {
    promotionSpots: number;
    promotionPlayoffSpots: number;
    relegationSpots: number;
    relegationPlayoffSpots: number;
  } | null,
): StandingRow['zone'] {
  if (!rules || totalTeams <= 0) return 'NONE';
  if (rules.promotionSpots > 0 && position <= rules.promotionSpots) {
    return 'PROMOTION';
  }
  if (
    rules.promotionPlayoffSpots > 0 &&
    position <= rules.promotionSpots + rules.promotionPlayoffSpots
  ) {
    return 'PLAYOFF';
  }
  if (rules.relegationSpots > 0 && position > totalTeams - rules.relegationSpots) {
    return 'RELEGATION';
  }
  if (
    rules.relegationPlayoffSpots > 0 &&
    position > totalTeams - rules.relegationSpots - rules.relegationPlayoffSpots
  ) {
    return 'RELEGATION_PLAYOFF';
  }
  return 'NONE';
}

/**
 * Computes a league's standings table using 3/1/0 points, goal difference,
 * goals scored, and club name/id tiebreakers, including last-5 form and zone tags.
 */
export function computeLeagueTable(
  leagueId: string,
  clubIds: string[],
  fixtures: Fixture[],
  options?: LeagueTableOptions,
): StandingRow[] {
  const clubNameById = new Map<string, string>();
  if (options?.clubs) {
    for (const c of options.clubs) {
      clubNameById.set(c.id, c.name);
    }
  }

  const rowsById = new Map<string, StandingRow>();
  for (const clubId of clubIds) {
    rowsById.set(clubId, {
      position: 0,
      clubId,
      clubName: clubNameById.get(clubId),
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDifference: 0,
      points: 0,
      form: [],
      zone: 'NONE',
    });
  }

  const playedFixtures = fixtures
    .filter(
      (f) =>
        f.leagueId === leagueId &&
        f.status === 'PLAYED' &&
        f.homeGoals !== null &&
        f.awayGoals !== null,
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.round - b.round || a.id.localeCompare(b.id));

  for (const f of playedFixtures) {
    const hg = f.homeGoals!;
    const ag = f.awayGoals!;
    const homeRow = rowsById.get(f.homeClubId);
    const awayRow = rowsById.get(f.awayClubId);

    if (homeRow) {
      homeRow.played++;
      homeRow.goalsFor += hg;
      homeRow.goalsAgainst += ag;
      homeRow.goalDifference = homeRow.goalsFor - homeRow.goalsAgainst;
      if (hg > ag) {
        homeRow.won++;
        homeRow.points += 3;
        homeRow.form!.push('W');
      } else if (hg === ag) {
        homeRow.drawn++;
        homeRow.points += 1;
        homeRow.form!.push('D');
      } else {
        homeRow.lost++;
        homeRow.form!.push('L');
      }
      if (homeRow.form!.length > 5) {
        homeRow.form!.shift();
      }
    }

    if (awayRow) {
      awayRow.played++;
      awayRow.goalsFor += ag;
      awayRow.goalsAgainst += hg;
      awayRow.goalDifference = awayRow.goalsFor - awayRow.goalsAgainst;
      if (ag > hg) {
        awayRow.won++;
        awayRow.points += 3;
        awayRow.form!.push('W');
      } else if (ag === hg) {
        awayRow.drawn++;
        awayRow.points += 1;
        awayRow.form!.push('D');
      } else {
        awayRow.lost++;
        awayRow.form!.push('L');
      }
      if (awayRow.form!.length > 5) {
        awayRow.form!.shift();
      }
    }
  }

  const rows = Array.from(rowsById.values());
  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.goalDifference !== a.goalDifference) return b.goalDifference - a.goalDifference;
    if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
    const nameA = a.clubName ?? a.clubId;
    const nameB = b.clubName ?? b.clubId;
    const nameCmp = nameA.localeCompare(nameB);
    if (nameCmp !== 0) return nameCmp;
    return a.clubId.localeCompare(b.clubId);
  });

  const rules = findLeagueZoneRules(leagueId, options?.league);
  const totalTeams = rows.length;
  for (let i = 0; i < totalTeams; i++) {
    rows[i].position = i + 1;
    rows[i].zone = classifyZone(i + 1, totalTeams, rules);
  }

  return rows;
}

export function resolveEligibleMatchTactic(
  club: Club,
  squad: Player[],
  tactics: Record<string, Tactic>,
): Tactic {
  const firstTeam = squad.filter((p) => p.squadTier !== 'U21');
  const pool = firstTeam.length >= 11 ? firstTeam : squad;
  const existing = tactics[club.id];
  if (existing && existing.slots.length === 11) {
    const byId = new Map(pool.map((p) => [p.id, p]));
    const allEligible = existing.slots.every((s) => {
      const p = byId.get(s.playerId);
      return p && p.injuryDaysRemaining <= 0 && p.suspendedMatches <= 0;
    });
    if (allEligible) return existing;
  }
  return createDefaultTactic(club.id, pool);
}

function resolvePenaltyShootoutWinner(
  clubAId: string,
  clubBId: string,
  squadA: readonly Player[],
  squadB: readonly Player[],
  rng: SeededRng,
): string {
  const penScore = (squad: readonly Player[]): number => {
    const takers = [...squad]
      .filter((p) => p.primaryPosition !== 'GK')
      .sort(
        (a, b) =>
          b.technical.penaltyTaking + b.mental.composure - (a.technical.penaltyTaking + a.mental.composure),
      )
      .slice(0, 5);
    const avgTaker =
      takers.length > 0
        ? takers.reduce((s, p) => s + p.technical.penaltyTaking * 0.65 + p.mental.composure * 0.35, 0) / takers.length
        : 10;
    const gk = [...squad].sort((a, b) => b.goalkeeping.reflexes - a.goalkeeping.reflexes)[0];
    const gkSkill = gk ? gk.goalkeeping.reflexes * 0.6 + gk.goalkeeping.oneOnOnes * 0.4 : 10;
    return avgTaker * 0.7 - gkSkill * 0.35;
  };

  const edge = (penScore(squadA) - penScore(squadB)) * 0.03;
  const probA = Math.max(0.55, Math.min(0.88, 0.75 + edge));
  const probB = Math.max(0.55, Math.min(0.88, 0.75 - edge));
  let scoreA = 0;
  let scoreB = 0;
  for (let round = 0; round < 5; round++) {
    if (rng.next() < probA) scoreA++;
    if (rng.next() < probB) scoreB++;
  }
  while (scoreA === scoreB) {
    const aHit = rng.next() < probA;
    const bHit = rng.next() < probB;
    if (aHit && !bHit) return clubAId;
    if (bHit && !aHit) return clubBId;
  }
  return scoreA > scoreB ? clubAId : clubBId;
}

function playKnockoutTie(
  tieId: string,
  higherSeedId: string,
  lowerSeedId: string,
  twoLegged: boolean,
  clubsById: Map<string, Club>,
  playersByClub: Map<string, Player[]>,
  tactics: Record<string, Tactic>,
  rng: SeededRng,
): string {
  const higherClub = clubsById.get(higherSeedId)!;
  const lowerClub = clubsById.get(lowerSeedId)!;
  const higherSquad = playersByClub.get(higherSeedId) ?? [];
  const lowerSquad = playersByClub.get(lowerSeedId) ?? [];
  const higherTactic = resolveEligibleMatchTactic(higherClub, higherSquad, tactics);
  const lowerTactic = resolveEligibleMatchTactic(lowerClub, lowerSquad, tactics);

  let higherAgg = 0;
  let lowerAgg = 0;

  if (twoLegged) {
    const leg1 = resolveBackgroundMatch({
      fixtureId: `${tieId}-leg1`,
      seed: rng.int(1, 1e9),
      homeClub: lowerClub,
      awayClub: higherClub,
      homeSquad: lowerSquad,
      awaySquad: higherSquad,
      homeTactic: lowerTactic,
      awayTactic: higherTactic,
      isBigMatch: true,
    });
    lowerAgg += leg1.homeGoals;
    higherAgg += leg1.awayGoals;
  }

  const leg2 = resolveBackgroundMatch({
    fixtureId: `${tieId}-${twoLegged ? 'leg2' : 'single'}`,
    seed: rng.int(1, 1e9),
    homeClub: higherClub,
    awayClub: lowerClub,
    homeSquad: higherSquad,
    awaySquad: lowerSquad,
    homeTactic: higherTactic,
    awayTactic: lowerTactic,
    isBigMatch: true,
  });
  higherAgg += leg2.homeGoals;
  lowerAgg += leg2.awayGoals;

  if (higherAgg > lowerAgg) return higherSeedId;
  if (lowerAgg > higherAgg) return lowerSeedId;
  return resolvePenaltyShootoutWinner(higherSeedId, lowerSeedId, higherSquad, lowerSquad, rng);
}

function resolveTier2PromotionPlayoffWinner(
  nationCode: string,
  contenderIds: readonly string[],
  clubsById: Map<string, Club>,
  playersByClub: Map<string, Player[]>,
  tactics: Record<string, Tactic>,
  rng: SeededRng,
): string {
  if (contenderIds.length === 1) {
    return contenderIds[0];
  }
  if (contenderIds.length === 3) {
    // France Ligue 2 format: 4th vs 5th, winner visits 3rd
    const r1Winner = playKnockoutTie(
      `po-${nationCode}-r1`,
      contenderIds[1],
      contenderIds[2],
      false,
      clubsById,
      playersByClub,
      tactics,
      rng,
    );
    return playKnockoutTie(
      `po-${nationCode}-r2`,
      contenderIds[0],
      r1Winner,
      false,
      clubsById,
      playersByClub,
      tactics,
      rng,
    );
  }
  if (contenderIds.length === 4) {
    // England / Spain format: 3rd vs 6th, 4th vs 5th (two-legged SFs) -> single Final
    const sf1 = playKnockoutTie(
      `po-${nationCode}-sf1`,
      contenderIds[0],
      contenderIds[3],
      true,
      clubsById,
      playersByClub,
      tactics,
      rng,
    );
    const sf2 = playKnockoutTie(
      `po-${nationCode}-sf2`,
      contenderIds[1],
      contenderIds[2],
      true,
      clubsById,
      playersByClub,
      tactics,
      rng,
    );
    const higherIdx = contenderIds.indexOf(sf1) <= contenderIds.indexOf(sf2) ? sf1 : sf2;
    const lowerIdx = higherIdx === sf1 ? sf2 : sf1;
    return playKnockoutTie(
      `po-${nationCode}-final`,
      higherIdx,
      lowerIdx,
      false,
      clubsById,
      playersByClub,
      tactics,
      rng,
    );
  }
  if (contenderIds.length === 6) {
    // Italy Serie B format: 5th vs 8th, 6th vs 7th -> SFs (3rd vs 6/7, 4th vs 5/8) -> Final
    const p1 = playKnockoutTie(
      `po-${nationCode}-p1`,
      contenderIds[2],
      contenderIds[5],
      false,
      clubsById,
      playersByClub,
      tactics,
      rng,
    );
    const p2 = playKnockoutTie(
      `po-${nationCode}-p2`,
      contenderIds[3],
      contenderIds[4],
      false,
      clubsById,
      playersByClub,
      tactics,
      rng,
    );
    const sf1 = playKnockoutTie(
      `po-${nationCode}-sf1`,
      contenderIds[0],
      p2,
      true,
      clubsById,
      playersByClub,
      tactics,
      rng,
    );
    const sf2 = playKnockoutTie(
      `po-${nationCode}-sf2`,
      contenderIds[1],
      p1,
      true,
      clubsById,
      playersByClub,
      tactics,
      rng,
    );
    const higherSeed = contenderIds.indexOf(sf1) <= contenderIds.indexOf(sf2) ? sf1 : sf2;
    const lowerSeed = higherSeed === sf1 ? sf2 : sf1;
    return playKnockoutTie(
      `po-${nationCode}-final`,
      higherSeed,
      lowerSeed,
      true,
      clubsById,
      playersByClub,
      tactics,
      rng,
    );
  }

  // Generic seeded bracket fallback
  let pool = [...contenderIds];
  let round = 1;
  while (pool.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < Math.floor(pool.length / 2); i++) {
      const winner = playKnockoutTie(
        `po-${nationCode}-g${round}-${i}`,
        pool[i],
        pool[pool.length - 1 - i],
        false,
        clubsById,
        playersByClub,
        tactics,
        rng,
      );
      next.push(winner);
    }
    if (pool.length % 2 === 1) {
      next.push(pool[Math.floor(pool.length / 2)]);
    }
    pool = next;
    round++;
  }
  return pool[0];
}

function hashNationSalt(code: string, nationIndex: number, phaseOffset: number): number {
  let h = (2166136261 ^ phaseOffset ^ Math.imul(nationIndex + 1, 2654435761)) >>> 0;
  for (let i = 0; i < code.length; i++) {
    h ^= code.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h & 0x7fffffff;
}

/**
 * Executes end-of-season promotion/relegation rules (including playoffs via `resolveBackgroundMatch`),
 * swaps `club.leagueId`, archives season summaries, ages players +1 year, resets seasonal stats,
 * and schedules next season's double round-robin fixtures across all 10 playable leagues.
 */
export function rolloverSeason(world: WorldSnapshot, rng: SeededRng): SeasonRolloverResult {
  const nextSeasonYear = world.seasonYear + 1;
  const clubs = world.clubs.map((c) => ({
    ...c,
    facilities: { ...c.facilities },
    staffSummary: { ...c.staffSummary },
    rivalClubIds: c.rivalClubIds ? [...c.rivalClubIds] : undefined,
    boardConfidence: c.isOuterWorld ? c.boardConfidence : 75,
  }));
  const clubsById = new Map<string, Club>(clubs.map((c) => [c.id, c]));

  const playersByClub = new Map<string, Player[]>();
  for (const p of world.players) {
    const list = playersByClub.get(p.clubId) ?? [];
    list.push(p);
    playersByClub.set(p.clubId, list);
  }

  const promotions: SeasonClubTransfer[] = [];
  const relegations: SeasonClubTransfer[] = [];
  const leagueWinners: Record<string, string> = {};
  const standingsByLeague = new Map<string, StandingRow[]>();

  for (let nationIdx = 0; nationIdx < world.nations.length; nationIdx++) {
    const nation = world.nations[nationIdx];
    const t1 = world.leagues.find((l) => l.nationId === nation.id && l.tier === 1);
    const t2 = world.leagues.find((l) => l.nationId === nation.id && l.tier === 2);
    if (!t1 || !t2) continue;

    const t1Ids = clubs.filter((c) => c.leagueId === t1.id && !c.isOuterWorld).map((c) => c.id);
    const t2Ids = clubs.filter((c) => c.leagueId === t2.id && !c.isOuterWorld).map((c) => c.id);

    const t1Table = computeLeagueTable(t1.id, t1Ids, world.fixtures, { clubs, league: t1 });
    const t2Table = computeLeagueTable(t2.id, t2Ids, world.fixtures, { clubs, league: t2 });
    standingsByLeague.set(t1.id, t1Table);
    standingsByLeague.set(t2.id, t2Table);

    if (t1Table.length > 0) leagueWinners[t1.id] = t1Table[0].clubId;
    if (t2Table.length > 0) leagueWinners[t2.id] = t2Table[0].clubId;

    const directRel = t1Table.slice(Math.max(0, t1Table.length - t1.relegationSpots)).map((r) => r.clubId);
    const directProm = t2Table.slice(0, t2.promotionSpots).map((r) => r.clubId);

    const promotedSet = new Set<string>(directProm);
    const relegatedSet = new Set<string>(directRel);

    const t2PoContenders = t2Table
      .slice(t2.promotionSpots, t2.promotionSpots + t2.promotionPlayoffSpots)
      .map((r) => r.clubId);

    if (t1.relegationPlayoffSpots === 0 && t2PoContenders.length > 0) {
      const poWinner = resolveTier2PromotionPlayoffWinner(
        nation.code,
        t2PoContenders,
        clubsById,
        playersByClub,
        world.tactics,
        rng.fork(hashNationSalt(nation.code, nationIdx, 100)),
      );
      promotedSet.add(poWinner);
    } else if (t1.relegationPlayoffSpots >= 1 && t2PoContenders.length > 0) {
      const t1PoIdx = t1Table.length - t1.relegationSpots - 1;
      const t1DefenderId = t1PoIdx >= 0 ? t1Table[t1PoIdx].clubId : null;
      const t2ChallengerId = resolveTier2PromotionPlayoffWinner(
        nation.code,
        t2PoContenders,
        clubsById,
        playersByClub,
        world.tactics,
        rng.fork(hashNationSalt(nation.code, nationIdx, 200)),
      );
      if (t1DefenderId && t2ChallengerId) {
        const tieWinner = playKnockoutTie(
          `relpo-${nation.code}`,
          t1DefenderId,
          t2ChallengerId,
          true,
          clubsById,
          playersByClub,
          world.tactics,
          rng.fork(hashNationSalt(nation.code, nationIdx, 300)),
        );
        if (tieWinner === t2ChallengerId) {
          promotedSet.add(t2ChallengerId);
          relegatedSet.add(t1DefenderId);
        }
      }
    }

    for (const clubId of promotedSet) {
      const club = clubsById.get(clubId);
      if (club) {
        club.leagueId = t1.id;
        promotions.push({ clubId, fromLeagueId: t2.id, toLeagueId: t1.id });
      }
    }
    for (const clubId of relegatedSet) {
      const club = clubsById.get(clubId);
      if (club) {
        club.leagueId = t2.id;
        relegations.push({ clubId, fromLeagueId: t1.id, toLeagueId: t2.id });
      }
    }
  }

  const players: Player[] = world.players.map((p) => {
    const prevCareer = p.careerStats ?? { appearances: 0, goals: 0, assists: 0, avgRating: 0 };
    const totalApps = prevCareer.appearances + p.seasonStats.appearances;
    const careerAvg =
      totalApps > 0
        ? Math.round(
            ((prevCareer.avgRating * prevCareer.appearances +
              p.seasonStats.avgRating * p.seasonStats.appearances) /
              totalApps) *
              100,
          ) / 100
        : 0;

    return {
      ...p,
      age: p.age + 1,
      condition: rng.int(92, 100),
      sharpness: rng.int(70, 82),
      fatigue: 0,
      morale: Math.max(55, Math.min(85, Math.round(p.morale * 0.4 + 42))),
      form: 6.85,
      knockSeverity: 0,
      injuryDaysRemaining: 0,
      injuryType: null,
      suspendedMatches: 0,
      recentRatings: [],
      seasonStats: {
        appearances: 0,
        goals: 0,
        assists: 0,
        yellowCards: 0,
        redCards: 0,
        avgRating: 0,
        minutes: 0,
      },
      careerStats: {
        appearances: totalApps,
        goals: prevCareer.goals + p.seasonStats.goals,
        assists: prevCareer.assists + p.seasonStats.assists,
        avgRating: careerAvg,
      },
    };
  });

  const staff = world.staff.map((s) => ({ ...s, age: s.age + 1 }));

  const nextFixtures: Fixture[] = [];
  for (let i = 0; i < world.leagues.length; i++) {
    const league = world.leagues[i];
    const leagueClubIds = clubs
      .filter((c) => c.leagueId === league.id && !c.isOuterWorld)
      .map((c) => c.id);
    const leagueFixtures = scheduleLeagueFixtures(
      league,
      leagueClubIds,
      nextSeasonYear,
      rng.fork(5000 + i),
    );
    for (const f of leagueFixtures) {
      const home = clubsById.get(f.homeClubId);
      const away = clubsById.get(f.awayClubId);
      if (
        home?.rivalClubIds?.includes(f.awayClubId) ||
        away?.rivalClubIds?.includes(f.homeClubId)
      ) {
        f.isDerby = true;
      }
    }
    nextFixtures.push(...leagueFixtures);
  }

  const summary: SeasonSummary = {
    seasonYear: world.seasonYear,
    leagueWinners,
    promotions,
    relegations,
  };

  const rolloverDate = `${nextSeasonYear}-07-01`;
  const rolloverMsg: InboxMessage = {
    id: `inbox-rollover-${nextSeasonYear}`,
    date: rolloverDate,
    category: 'LEAGUE',
    subject: `${nextSeasonYear}/${String(nextSeasonYear + 1).slice(-2)} Season Schedule Announced`,
    body: `The ${world.seasonYear}/${String(world.seasonYear + 1).slice(-2)} campaign has concluded with ${promotions.length} clubs promoted and ${relegations.length} clubs relegated. The Summer transfer window and ${nextSeasonYear}/${String(nextSeasonYear + 1).slice(-2)} fixtures are now live.`,
    sender: 'League Competitions Committee',
    read: false,
  };

  const cleanedPrevInbox = world.inbox.map((m) =>
    m.id.startsWith('inbox-season-complete-') ? { ...m, read: true, mandatoryAction: false } : m,
  );

  const clonedTactics: Record<string, Tactic> = {};
  for (const [clubId, tac] of Object.entries(world.tactics)) {
    clonedTactics[clubId] = {
      ...tac,
      slots: tac.slots.map((s) => ({ ...s })),
      benchIds: [...tac.benchIds],
      instructions: { ...tac.instructions },
    };
  }

  const nextManagerState = world.managerState
    ? world.managerState.status === 'ACTIVE'
      ? {
          ...world.managerState,
          performanceScore: 75,
          grade: 'A' as const,
          lossStreak: 0,
          winStreak: 0,
          ultimatum: null,
          lastWarningDate: null,
          careerRecord: { ...world.managerState.careerRecord },
        }
      : {
          ...world.managerState,
          careerRecord: { ...world.managerState.careerRecord },
          ultimatum: world.managerState.ultimatum ? { ...world.managerState.ultimatum } : null,
        }
    : undefined;

  const nextWorld: WorldSnapshot = {
    ...world,
    seasonYear: nextSeasonYear,
    currentDate: rolloverDate,
    clubs,
    players,
    staff,
    tactics: clonedTactics,
    fixtures: nextFixtures,
    inbox: [rolloverMsg, ...cleanedPrevInbox],
    matchReports: {},
    seasonHistory: [...(world.seasonHistory ?? []), summary],
    transferOffers: (world.transferOffers ?? []).map((o) => ({
      ...o,
      installments: o.installments ? { ...o.installments } : null,
      bonuses: { ...o.bonuses },
      negotiationLog: o.negotiationLog.map((e) => ({ ...e })),
    })),
    contractNegotiations: (world.contractNegotiations ?? []).map((n) => ({
      ...n,
      currentDemand: { ...n.currentDemand },
      lastOffer: n.lastOffer ? { ...n.lastOffer } : null,
      negotiationLog: n.negotiationLog.map((e) => ({ ...e })),
    })),
    activeLoans: (world.activeLoans ?? []).map((l) => ({
      ...l,
      preAgreedContract: l.preAgreedContract ? { ...l.preAgreedContract } : null,
    })),
    pendingTransfers: (world.pendingTransfers ?? []).map((pt) => ({
      ...pt,
      bonuses: { ...pt.bonuses },
      contractTerms: pt.contractTerms ? { ...pt.contractTerms } : null,
      loanTerms: pt.loanTerms ? { ...pt.loanTerms } : null,
    })),
    installmentSchedules: (world.installmentSchedules ?? []).map((s) => ({ ...s })),
    transferClauses: (world.transferClauses ?? []).map((c) => ({ ...c })),
    transferHistory: [...(world.transferHistory ?? [])],
    shortlist: [...(world.shortlist ?? [])],
    financeLedger: [...(world.financeLedger ?? [])],
    managerState: nextManagerState,
    boardExpectations: createInitialBoardExpectations(world.leagues, clubs, nextSeasonYear),
  };

  // Award league finish prize money and refresh next-season transfer & wage budgets
  computeRolloverPrizeAndBudgets(nextWorld, standingsByLeague);

  // Settle expired loans/mandatory buyouts, July 1 Bosman/pending arrivals, and expiring contracts
  settleSeasonRolloverTransfersAndLoans(nextWorld, nextSeasonYear, rng.fork(9100));

  // Refresh U21 league fixtures for next season and lightly top up the staff market pool
  const nextU21Fixtures: U21Fixture[] = [];
  let u21SaltOffset = 0;
  for (const league of nextWorld.leagues) {
    const leagueClubIds = nextWorld.clubs
      .filter((c) => c.leagueId === league.id && !c.isOuterWorld)
      .map((c) => c.id);
    if (leagueClubIds.length >= 2) {
      nextU21Fixtures.push(
        ...generateU21FixturesForLeague(
          league.id,
          leagueClubIds,
          nextSeasonYear,
          rng.fork(9400 + u21SaltOffset++),
        ),
      );
    }
  }
  nextWorld.u21Fixtures = nextU21Fixtures;

  const currentStaffMarket = nextWorld.staff.filter((s) => s.clubId === FREE_AGENT_STAFF_CLUB_ID);
  if (currentStaffMarket.length < 45) {
    const topUp = generateStaffMarketPool(nextSeasonYear, rng.fork(9450), 60 - currentStaffMarket.length);
    nextWorld.staff.push(...topUp);
  }

  // Recompute next-season wageBudgetWeeklyUsd from the post-settlement roster so returning loanees
  // and July 1 Bosman arrivals are covered while released Free Agents do not artificially inflate budgets
  const leagueTierById = new Map(nextWorld.leagues.map((l) => [l.id, l.tier]));
  for (const club of nextWorld.clubs) {
    if (club.isOuterWorld) continue;
    const tier = leagueTierById.get(club.leagueId) ?? (club.reputation >= 7000 ? 1 : 2);
    const repNorm = Math.max(0, Math.min(1, (club.reputation - 4000) / 5200));
    const committedWages = computeClubWeeklyWageCommitUsd(nextWorld, club.id);
    const baseWageRaw =
      tier === 1
        ? Math.max(450_000, 400_000 + Math.pow(repNorm, 1.85) * 3_200_000)
        : Math.max(100_000, 90_000 + Math.pow(repNorm, 1.6) * 450_000);
    const baseWageBudget = Math.round(baseWageRaw / 1_000) * 1_000;
    const headroomMult = club.balanceUsd >= 0 ? (tier === 1 ? 1.15 : 1.08) : 1.02;
    const headroomWageBudget = Math.round((committedWages * headroomMult) / 1_000) * 1_000;
    club.wageBudgetWeeklyUsd = Math.max(committedWages, baseWageBudget, headroomWageBudget);
  }

  return {
    world: nextWorld,
    promotions,
    relegations,
  };
}
