import type { SeededRng } from '../prng.js';
import type {
  Club,
  InboxMessage,
  StandingRow,
  WorldSnapshot,
} from '../types/domain.js';
import type {
  CompetitionKind,
  CupCompetition,
  CupTie,
  EuropeanQualificationZone,
  EuropeanStandingRow,
  TrophyRecord,
} from '../types/m5.js';
import { getFifaBreakRanges } from '../world/scheduler.js';
import {
  buildSquadByClubMap,
  creditCompetitionPrizeMoney,
  ensureOutsideFifaBreaks,
  simulateCupOrEuroMatch,
} from './cup-match-helper.js';

export const LEAGUE_PHASE_ROUNDS = 8;
const ROUND_PLAYOFF = 9;
const ROUND_R16 = 10;
const ROUND_QF = 11;
const ROUND_SF = 12;
export const ROUND_FINAL = 13;

interface EuroScheduleDates {
  leaguePhase: string[];
  playoff: [string, string];
  r16: [string, string];
  qf: [string, string];
  sf: [string, string];
  final: string;
}

function getEuroScheduleDates(kind: 'CHAMPIONS_CUP' | 'EUROPA_CUP', seasonYear: number): EuroScheduleDates {
  const breaks = getFifaBreakRanges(seasonYear);
  const safe = (d: string): string => ensureOutsideFifaBreaks(d, seasonYear, breaks);

  if (kind === 'CHAMPIONS_CUP') {
    return {
      leaguePhase: [
        safe(`${seasonYear}-09-16`),
        safe(`${seasonYear}-10-01`),
        safe(`${seasonYear}-10-22`),
        safe(`${seasonYear}-11-05`),
        safe(`${seasonYear}-11-26`),
        safe(`${seasonYear}-12-10`),
        safe(`${seasonYear + 1}-01-20`),
        safe(`${seasonYear + 1}-01-28`),
      ],
      playoff: [safe(`${seasonYear + 1}-02-11`), safe(`${seasonYear + 1}-02-18`)],
      r16: [safe(`${seasonYear + 1}-03-04`), safe(`${seasonYear + 1}-03-11`)],
      qf: [safe(`${seasonYear + 1}-04-07`), safe(`${seasonYear + 1}-04-14`)],
      sf: [safe(`${seasonYear + 1}-04-28`), safe(`${seasonYear + 1}-05-05`)],
      final: safe(`${seasonYear + 1}-05-23`),
    };
  }

  return {
    leaguePhase: [
      safe(`${seasonYear}-09-18`),
      safe(`${seasonYear}-10-02`),
      safe(`${seasonYear}-10-23`),
      safe(`${seasonYear}-11-06`),
      safe(`${seasonYear}-11-27`),
      safe(`${seasonYear}-12-11`),
      safe(`${seasonYear + 1}-01-22`),
      safe(`${seasonYear + 1}-01-29`),
    ],
    playoff: [safe(`${seasonYear + 1}-02-12`), safe(`${seasonYear + 1}-02-19`)],
    r16: [safe(`${seasonYear + 1}-03-05`), safe(`${seasonYear + 1}-03-12`)],
    qf: [safe(`${seasonYear + 1}-04-09`), safe(`${seasonYear + 1}-04-16`)],
    sf: [safe(`${seasonYear + 1}-04-30`), safe(`${seasonYear + 1}-05-07`)],
    final: safe(`${seasonYear + 1}-05-20`),
  };
}

/**
 * Generates an 8-matchday Swiss league-phase schedule for `n` clubs (default 36)
 * where EVERY club plays 8 distinct opponents (exactly 4 Home and 4 Away) via
 * 8 disjoint Berger-circle perfect matchings + Hierholzer Eulerian orientation.
 */
function buildSwissLeagueSchedule(
  clubIds: string[],
  matchdays: number,
  rng: SeededRng,
): Array<Array<{ homeClubId: string; awayClubId: string }>> {
  const n = clubIds.length % 2 === 0 ? clubIds.length : clubIds.length - 1;
  const teams = rng.shuffle(clubIds.slice(0, n));
  if (n < 2) return [];

  const totalMatchdays = Math.min(matchdays, n - 1);
  const fixed = teams[0];
  const ring = teams.slice(1);

  interface Edge {
    id: number;
    u: number;
    v: number;
    roundIdx: number;
    used: boolean;
    home: number;
    away: number;
  }

  const teamIdxById = new Map<string, number>();
  teams.forEach((id, idx) => teamIdxById.set(id, idx));

  const edges: Edge[] = [];
  const adj: number[][] = Array.from({ length: n }, () => []);

  // Build `totalMatchdays` disjoint perfect matchings (each team plays once per round, never twice against same opponent)
  for (let r = 0; r < totalMatchdays; r++) {
    const order = [fixed, ...ring];
    for (let i = 0; i < n / 2; i++) {
      const u = teamIdxById.get(order[i])!;
      const v = teamIdxById.get(order[n - 1 - i])!;
      const edgeId = edges.length;
      edges.push({ id: edgeId, u, v, roundIdx: r, used: false, home: u, away: v });
      adj[u].push(edgeId);
      adj[v].push(edgeId);
    }
    const last = ring.pop()!;
    ring.unshift(last);
  }

  // Orient edges along Eulerian circuits (every vertex has even degree = totalMatchdays)
  // so every club gets exact totalMatchdays/2 Home and totalMatchdays/2 Away matches!
  if (totalMatchdays % 2 === 0) {
    const adjPtr = new Array<number>(n).fill(0);
    for (let start = 0; start < n; start++) {
      // Advance pointer past used edges
      while (adjPtr[start] < adj[start].length && edges[adj[start][adjPtr[start]]].used) {
        adjPtr[start]++;
      }
      if (adjPtr[start] >= adj[start].length) continue;

      const vertexStack: number[] = [start];
      const edgeStack: number[] = [-1];
      const circuitEdges: Array<{ edgeId: number; from: number; to: number }> = [];

      while (vertexStack.length > 0) {
        const u = vertexStack[vertexStack.length - 1];
        while (adjPtr[u] < adj[u].length && edges[adj[u][adjPtr[u]]].used) {
          adjPtr[u]++;
        }
        if (adjPtr[u] < adj[u].length) {
          const eId = adj[u][adjPtr[u]++];
          const e = edges[eId];
          e.used = true;
          const next = e.u === u ? e.v : e.u;
          vertexStack.push(next);
          edgeStack.push(eId);
        } else {
          const v = vertexStack.pop()!;
          const incomingEdge = edgeStack.pop()!;
          if (incomingEdge !== -1) {
            const prev = vertexStack[vertexStack.length - 1];
            circuitEdges.push({ edgeId: incomingEdge, from: prev, to: v });
          }
        }
      }

      for (const step of circuitEdges) {
        edges[step.edgeId].home = step.from;
        edges[step.edgeId].away = step.to;
      }
    }
  }

  const rounds: Array<Array<{ homeClubId: string; awayClubId: string }>> = Array.from(
    { length: totalMatchdays },
    () => [],
  );
  for (const e of edges) {
    rounds[e.roundIdx].push({
      homeClubId: teams[e.home],
      awayClubId: teams[e.away],
    });
  }
  return rounds;
}

function selectEuropeanQualifiers(
  world: WorldSnapshot,
  standingsByLeague?: Map<string, StandingRow[]>,
): { championsIds: string[]; europaIds: string[] } {
  const tier1Leagues = world.leagues
    .filter((l) => l.tier === 1)
    .sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id));

  const rankedByLeague = new Map<string, string[]>();
  for (const lg of tier1Leagues) {
    const table = standingsByLeague?.get(lg.id);
    if (table && table.length > 0) {
      rankedByLeague.set(
        lg.id,
        table.map((r) => r.clubId),
      );
    } else {
      const clubs = world.clubs
        .filter((c) => !c.isOuterWorld && c.leagueId === lg.id)
        .sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id))
        .map((c) => c.id);
      rankedByLeague.set(lg.id, clubs);
    }
  }

  const outerSorted = world.clubs
    .filter((c) => c.isOuterWorld)
    .sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id))
    .map((c) => c.id);

  // Champions Cup: Top 4 from each of the 5 top-flight leagues (20) + Top 16 outer clubs = 36
  const championsSet = new Set<string>();
  for (const lg of tier1Leagues) {
    const ranked = rankedByLeague.get(lg.id) ?? [];
    for (const id of ranked.slice(0, 4)) {
      if (championsSet.size < 20) championsSet.add(id);
    }
  }
  for (const outerId of outerSorted) {
    if (championsSet.size >= 36) break;
    championsSet.add(outerId);
  }
  // Fallback if fewer outer clubs exist
  if (championsSet.size < 36) {
    for (const lg of tier1Leagues) {
      for (const id of rankedByLeague.get(lg.id) ?? []) {
        if (championsSet.size >= 36) break;
        championsSet.add(id);
      }
    }
  }

  // Europa Cup: Previous domestic cup winners (if not already in Champions Cup) + next Tier 1 clubs (up to 16 playable) + next 20 outer clubs = 36
  const europaSet = new Set<string>();
  const recentCupWinners = (world.trophies ?? [])
    .filter((t) => t.kind === 'DOMESTIC_CUP' && t.seasonYear === world.seasonYear - 1)
    .map((t) => t.clubId);
  for (const winnerId of recentCupWinners) {
    if (!championsSet.has(winnerId) && europaSet.size < 16) {
      europaSet.add(winnerId);
    }
  }
  for (const lg of tier1Leagues) {
    const ranked = rankedByLeague.get(lg.id) ?? [];
    let addedForLeague = 0;
    for (const id of ranked) {
      if (championsSet.has(id) || europaSet.has(id)) continue;
      europaSet.add(id);
      addedForLeague++;
      if (addedForLeague >= 4 || europaSet.size >= 16) break;
    }
  }
  for (const outerId of outerSorted) {
    if (europaSet.size >= 36) break;
    if (!championsSet.has(outerId)) {
      europaSet.add(outerId);
    }
  }
  if (europaSet.size < 36) {
    for (const lg of tier1Leagues) {
      for (const id of rankedByLeague.get(lg.id) ?? []) {
        if (europaSet.size >= 36) break;
        if (!championsSet.has(id)) europaSet.add(id);
      }
    }
  }

  return {
    championsIds: Array.from(championsSet),
    europaIds: Array.from(europaSet),
  };
}

/**
 * Computes the 36-team European Swiss league-phase standings table sorted by
 * Points -> Goal Difference -> Goals For -> Club ID, tagging qualification zones:
 * 1..8 AUTO_R16, 9..24 PLAYOFF, 25..36 ELIMINATED.
 */
export function computeEuropeanStandings(
  competitionId: string,
  seasonYear: number,
  clubIds: readonly string[],
  ties: readonly CupTie[],
): EuropeanStandingRow[] {
  const rowsById = new Map<string, EuropeanStandingRow>();
  for (const clubId of clubIds) {
    rowsById.set(clubId, {
      competitionId,
      seasonYear,
      clubId,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDifference: 0,
      points: 0,
      qualifiedZone: 'ELIMINATED',
    });
  }

  for (const tie of ties) {
    if (
      tie.competitionId !== competitionId ||
      tie.seasonYear !== seasonYear ||
      tie.roundNumber > LEAGUE_PHASE_ROUNDS ||
      tie.status !== 'PLAYED' ||
      tie.homeGoals === undefined ||
      tie.awayGoals === undefined
    ) {
      continue;
    }

    const home = rowsById.get(tie.homeClubId);
    const away = rowsById.get(tie.awayClubId);
    if (home) {
      home.played++;
      home.goalsFor += tie.homeGoals;
      home.goalsAgainst += tie.awayGoals;
      home.goalDifference = home.goalsFor - home.goalsAgainst;
      if (tie.homeGoals > tie.awayGoals) {
        home.won++;
        home.points += 3;
      } else if (tie.homeGoals === tie.awayGoals) {
        home.drawn++;
        home.points += 1;
      } else {
        home.lost++;
      }
    }
    if (away) {
      away.played++;
      away.goalsFor += tie.awayGoals;
      away.goalsAgainst += tie.homeGoals;
      away.goalDifference = away.goalsFor - away.goalsAgainst;
      if (tie.awayGoals > tie.homeGoals) {
        away.won++;
        away.points += 3;
      } else if (tie.awayGoals === tie.homeGoals) {
        away.drawn++;
        away.points += 1;
      } else {
        away.lost++;
      }
    }
  }

  const rows = Array.from(rowsById.values());
  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.goalDifference !== a.goalDifference) return b.goalDifference - a.goalDifference;
    if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
    return a.clubId.localeCompare(b.clubId);
  });

  for (let i = 0; i < rows.length; i++) {
    const rank = i + 1;
    let zone: EuropeanQualificationZone = 'ELIMINATED';
    if (rank <= 8) zone = 'AUTO_R16';
    else if (rank <= 24) zone = 'PLAYOFF';
    rows[i].qualifiedZone = zone;
  }

  return rows;
}

/**
 * Generates the 36-team Champions Cup and 36-team Europa Cup with 8 Swiss league-phase
 * matchdays (4H / 4A per club, Sept–Jan) and initial 36-team standings tables.
 */
export function generateEuropeanCompetitions(
  world: WorldSnapshot,
  seasonYear: number,
  rng: SeededRng,
  standingsByLeague?: Map<string, StandingRow[]>,
): {
  competitions: CupCompetition[];
  ties: CupTie[];
  standings: EuropeanStandingRow[];
} {
  const { championsIds, europaIds } = selectEuropeanQualifiers(world, standingsByLeague);
  const competitions: CupCompetition[] = [];
  const ties: CupTie[] = [];
  const standings: EuropeanStandingRow[] = [];

  const specs: Array<{
    id: string;
    kind: 'CHAMPIONS_CUP' | 'EUROPA_CUP';
    name: string;
    clubIds: string[];
    salt: number;
  }> = [
    {
      id: `euro-champions-${seasonYear}`,
      kind: 'CHAMPIONS_CUP',
      name: 'European Champions Cup',
      clubIds: championsIds,
      salt: 11,
    },
    {
      id: `euro-europa-${seasonYear}`,
      kind: 'EUROPA_CUP',
      name: 'European Europa Cup',
      clubIds: europaIds,
      salt: 22,
    },
  ];

  for (const spec of specs) {
    if (spec.clubIds.length < 4) continue;
    const comp: CupCompetition = {
      id: spec.id,
      kind: spec.kind,
      name: spec.name,
      seasonYear,
      currentRound: 1,
      totalRounds: ROUND_FINAL,
      status: 'ACTIVE',
    };
    competitions.push(comp);

    const scheduleDates = getEuroScheduleDates(spec.kind, seasonYear);
    const swissRounds = buildSwissLeagueSchedule(
      spec.clubIds,
      LEAGUE_PHASE_ROUNDS,
      rng.fork(spec.salt),
    );

    const compTies: CupTie[] = [];
    for (let md = 0; md < swissRounds.length; md++) {
      const roundNumber = md + 1;
      const date = scheduleDates.leaguePhase[md];
      swissRounds[md].forEach((pair, matchIdx) => {
        compTies.push({
          id: `${comp.id}-md${roundNumber}-m${String(matchIdx + 1).padStart(2, '0')}`,
          competitionId: comp.id,
          kind: spec.kind,
          seasonYear,
          roundNumber,
          roundName: `League Phase MD ${roundNumber}`,
          leg: 1,
          date,
          homeClubId: pair.homeClubId,
          awayClubId: pair.awayClubId,
          status: 'SCHEDULED',
        });
      });
    }

    ties.push(...compTies);
    standings.push(...computeEuropeanStandings(comp.id, seasonYear, spec.clubIds, compTies));
  }

  return { competitions, ties, standings };
}

export function getEuroPrizeMoney(
  kind: CompetitionKind,
  roundNumber: number,
): { winUsd: number; drawUsd: number; progressionUsd: number; runnerUpUsd: number } {
  const isCl = kind === 'CHAMPIONS_CUP';
  if (roundNumber <= LEAGUE_PHASE_ROUNDS) {
    return {
      winUsd: isCl ? 2_100_000 : 650_000,
      drawUsd: isCl ? 700_000 : 220_000,
      progressionUsd: 0,
      runnerUpUsd: 0,
    };
  }
  if (roundNumber === ROUND_PLAYOFF) {
    return { winUsd: 0, drawUsd: 0, progressionUsd: isCl ? 1_000_000 : 300_000, runnerUpUsd: 0 };
  }
  if (roundNumber === ROUND_R16) {
    return { winUsd: 0, drawUsd: 0, progressionUsd: isCl ? 11_000_000 : 1_750_000, runnerUpUsd: 0 };
  }
  if (roundNumber === ROUND_QF) {
    return { winUsd: 0, drawUsd: 0, progressionUsd: isCl ? 12_500_000 : 2_500_000, runnerUpUsd: 0 };
  }
  if (roundNumber === ROUND_SF) {
    return { winUsd: 0, drawUsd: 0, progressionUsd: isCl ? 15_000_000 : 4_200_000, runnerUpUsd: 0 };
  }
  return {
    winUsd: 0,
    drawUsd: 0,
    progressionUsd: isCl ? 25_000_000 : 13_000_000,
    runnerUpUsd: isCl ? 18_500_000 : 7_000_000,
  };
}

function createTwoLegTies(
  comp: CupCompetition,
  roundNumber: number,
  roundName: string,
  dates: [string, string],
  pairs: Array<{ leg1HomeId: string; leg2HomeId: string }>,
): CupTie[] {
  const created: CupTie[] = [];
  pairs.forEach((pair, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    created.push({
      id: `${comp.id}-r${roundNumber}-p${num}-l1`,
      competitionId: comp.id,
      kind: comp.kind,
      seasonYear: comp.seasonYear,
      roundNumber,
      roundName,
      leg: 1,
      date: dates[0],
      homeClubId: pair.leg1HomeId,
      awayClubId: pair.leg2HomeId,
      status: 'SCHEDULED',
    });
    created.push({
      id: `${comp.id}-r${roundNumber}-p${num}-l2`,
      competitionId: comp.id,
      kind: comp.kind,
      seasonYear: comp.seasonYear,
      roundNumber,
      roundName,
      leg: 2,
      date: dates[1],
      homeClubId: pair.leg2HomeId,
      awayClubId: pair.leg1HomeId,
      status: 'SCHEDULED',
    });
  });
  return created;
}

export function maybeAdvanceEuropeanPhase(
  world: WorldSnapshot,
  comp: CupCompetition,
  currentDate: string,
  rng: SeededRng,
  userClubId?: string,
): { newTies: CupTie[]; inboxItems: InboxMessage[] } {
  if (comp.status === 'COMPLETED') return { newTies: [], inboxItems: [] };
  if (comp.kind !== 'CHAMPIONS_CUP' && comp.kind !== 'EUROPA_CUP') {
    return { newTies: [], inboxItems: [] };
  }

  const allTies = (world.cupTies ?? []).filter((t) => t.competitionId === comp.id);
  const dates = getEuroScheduleDates(comp.kind, comp.seasonYear);

  // 1. After League Phase MD 8 completes -> Draw Round 9 Knockout Playoff (seeds 9..24)
  const lpTies = allTies.filter((t) => t.roundNumber <= LEAGUE_PHASE_ROUNDS);
  const hasPlayoff = allTies.some((t) => t.roundNumber === ROUND_PLAYOFF);
  if (lpTies.length > 0 && lpTies.every((t) => t.status === 'PLAYED') && !hasPlayoff) {
    const standings = (world.europeanStandings ?? []).filter(
      (r) => r.competitionId === comp.id && r.seasonYear === comp.seasonYear,
    );
    const playoffSeeds = standings.filter((r) => r.qualifiedZone === 'PLAYOFF').map((r) => r.clubId);
    const pairs: Array<{ leg1HomeId: string; leg2HomeId: string }> = [];
    const half = Math.floor(playoffSeeds.length / 2);
    for (let i = 0; i < half; i++) {
      // Seed 9..16 host Leg 2; seed 24..17 host Leg 1
      const higherSeed = playoffSeeds[i];
      const lowerSeed = playoffSeeds[playoffSeeds.length - 1 - i];
      pairs.push({ leg1HomeId: lowerSeed, leg2HomeId: higherSeed });
    }
    const newTies = createTwoLegTies(comp, ROUND_PLAYOFF, 'Knockout Playoff', dates.playoff, pairs);
    comp.currentRound = ROUND_PLAYOFF;
    if (!world.cupTies) world.cupTies = [];
    world.cupTies.push(...newTies);
    return { newTies, inboxItems: [] };
  }

  // 2. After Playoff Leg 2 completes -> Draw Round 10 (R16: Top 8 vs Playoff winners)
  const poLeg2 = allTies.filter((t) => t.roundNumber === ROUND_PLAYOFF && t.leg === 2);
  const hasR16 = allTies.some((t) => t.roundNumber === ROUND_R16);
  if (poLeg2.length > 0 && poLeg2.every((t) => t.status === 'PLAYED') && !hasR16) {
    const standings = (world.europeanStandings ?? []).filter(
      (r) => r.competitionId === comp.id && r.seasonYear === comp.seasonYear,
    );
    const autoSeeds = standings.filter((r) => r.qualifiedZone === 'AUTO_R16').map((r) => r.clubId);
    const poWinners = rng.shuffle(
      poLeg2.map((t) => t.winnerClubId).filter((id): id is string => Boolean(id)),
    );
    const pairs: Array<{ leg1HomeId: string; leg2HomeId: string }> = [];
    const count = Math.min(autoSeeds.length, poWinners.length);
    for (let i = 0; i < count; i++) {
      pairs.push({ leg1HomeId: poWinners[i], leg2HomeId: autoSeeds[i] });
    }
    const newTies = createTwoLegTies(comp, ROUND_R16, 'Round of 16', dates.r16, pairs);
    comp.currentRound = ROUND_R16;
    world.cupTies!.push(...newTies);
    return { newTies, inboxItems: [] };
  }

  // 3. After R16 completes -> Draw QF
  const r16Leg2 = allTies.filter((t) => t.roundNumber === ROUND_R16 && t.leg === 2);
  const hasQf = allTies.some((t) => t.roundNumber === ROUND_QF);
  if (r16Leg2.length > 0 && r16Leg2.every((t) => t.status === 'PLAYED') && !hasQf) {
    const winners = rng.shuffle(
      r16Leg2.map((t) => t.winnerClubId).filter((id): id is string => Boolean(id)),
    );
    const pairs: Array<{ leg1HomeId: string; leg2HomeId: string }> = [];
    for (let i = 0; i + 1 < winners.length; i += 2) {
      pairs.push({ leg1HomeId: winners[i], leg2HomeId: winners[i + 1] });
    }
    const newTies = createTwoLegTies(comp, ROUND_QF, 'Quarter-Finals', dates.qf, pairs);
    comp.currentRound = ROUND_QF;
    world.cupTies!.push(...newTies);
    return { newTies, inboxItems: [] };
  }

  // 4. After QF completes -> Draw SF
  const qfLeg2 = allTies.filter((t) => t.roundNumber === ROUND_QF && t.leg === 2);
  const hasSf = allTies.some((t) => t.roundNumber === ROUND_SF);
  if (qfLeg2.length > 0 && qfLeg2.every((t) => t.status === 'PLAYED') && !hasSf) {
    const winners = rng.shuffle(
      qfLeg2.map((t) => t.winnerClubId).filter((id): id is string => Boolean(id)),
    );
    const pairs: Array<{ leg1HomeId: string; leg2HomeId: string }> = [];
    for (let i = 0; i + 1 < winners.length; i += 2) {
      pairs.push({ leg1HomeId: winners[i], leg2HomeId: winners[i + 1] });
    }
    const newTies = createTwoLegTies(comp, ROUND_SF, 'Semi-Finals', dates.sf, pairs);
    comp.currentRound = ROUND_SF;
    world.cupTies!.push(...newTies);
    return { newTies, inboxItems: [] };
  }

  // 5. After SF completes -> Draw single-leg neutral-venue Final
  const sfLeg2 = allTies.filter((t) => t.roundNumber === ROUND_SF && t.leg === 2);
  const hasFinal = allTies.some((t) => t.roundNumber === ROUND_FINAL);
  if (sfLeg2.length >= 2 && sfLeg2.every((t) => t.status === 'PLAYED') && !hasFinal) {
    const winners = sfLeg2.map((t) => t.winnerClubId).filter((id): id is string => Boolean(id));
    if (winners.length >= 2) {
      const finalTie: CupTie = {
        id: `${comp.id}-final`,
        competitionId: comp.id,
        kind: comp.kind,
        seasonYear: comp.seasonYear,
        roundNumber: ROUND_FINAL,
        roundName: 'Final',
        leg: 1,
        date: dates.final,
        homeClubId: winners[0],
        awayClubId: winners[1],
        status: 'SCHEDULED',
      };
      comp.currentRound = ROUND_FINAL;
      world.cupTies!.push(finalTie);
      return { newTies: [finalTie], inboxItems: [] };
    }
  }

  // 6. After Final completes -> Crown European champion & record TrophyRecord
  const finalTie = allTies.find((t) => t.roundNumber === ROUND_FINAL);
  if (finalTie && finalTie.status === 'PLAYED') {
    const winnerId = finalTie.winnerClubId ?? finalTie.homeClubId;
    const runnerUpId =
      winnerId === finalTie.homeClubId ? finalTie.awayClubId : finalTie.homeClubId;

    comp.status = 'COMPLETED';
    comp.winnerClubId = winnerId;
    comp.runnerUpClubId = runnerUpId;

    const winnerClub = world.clubs.find((c) => c.id === winnerId);
    const runnerUpClub = world.clubs.find((c) => c.id === runnerUpId);
    const managerName =
      userClubId && winnerId === userClubId
        ? 'Club Manager'
        : `${winnerClub?.shortName ?? 'Club'} Manager`;

    const trophy: TrophyRecord = {
      id: `trophy-${comp.id}`,
      clubId: winnerId,
      managerName,
      competitionId: comp.id,
      competitionName: comp.name,
      kind: comp.kind,
      seasonYear: comp.seasonYear,
      date: currentDate,
    };

    if (!world.trophies) world.trophies = [];
    if (!world.trophies.some((t) => t.id === trophy.id)) {
      world.trophies.push(trophy);
    }

    const scoreStr = `${finalTie.homeGoals ?? 0}-${finalTie.awayGoals ?? 0}${
      finalTie.extraTime
        ? finalTie.penHomeGoals !== undefined
          ? ` (a.e.t., ${finalTie.penHomeGoals}-${finalTie.penAwayGoals} pens)`
          : ` (a.e.t.)`
        : ''
    }`;

    const inboxMsg: InboxMessage = {
      id: `inbox-euro-final-${comp.id}`,
      date: currentDate,
      category: 'NEWS',
      subject: `${winnerClub?.name ?? winnerId} Win the ${comp.name}!`,
      body: `${winnerClub?.name ?? winnerId} defeated ${runnerUpClub?.name ?? runnerUpId} ${scoreStr} in the ${comp.name} Final to claim European glory.`,
      sender: 'European Competitions Committee',
      read: false,
      relatedClubId: winnerId,
    };

    return { newTies: [], inboxItems: [inboxMsg] };
  }

  return { newTies: [], inboxItems: [] };
}

/**
 * Resolves all due Champions Cup & Europa Cup ties on or before `currentDate`,
 * refreshes `europeanStandings`, progresses two-legged knockouts (with ET & penalties),
 * credits UEFA-style match/progression prize money, and awards trophies on Finals.
 */
export function processEuropeanMatchday(
  world: WorldSnapshot,
  currentDate: string,
  rng: SeededRng,
  userClubId?: string,
  deferUserTieId?: string,
): { resolvedTies: CupTie[]; newTies: CupTie[]; inboxItems: InboxMessage[] } {
  const allTies = world.cupTies ?? [];
  const dueTies = allTies.filter(
    (t) =>
      (t.kind === 'CHAMPIONS_CUP' || t.kind === 'EUROPA_CUP') &&
      t.status === 'SCHEDULED' &&
      t.date <= currentDate &&
      (!deferUserTieId || t.id !== deferUserTieId),
  );

  if (dueTies.length === 0) {
    return { resolvedTies: [], newTies: [], inboxItems: [] };
  }

  const squadByClub = buildSquadByClubMap(world.players);
  const clubById = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));
  const compById = new Map((world.cupCompetitions ?? []).map((c) => [c.id, c]));
  const touchedComps = new Set<string>();
  const touchedLeaguePhaseComps = new Set<string>();
  const resolvedTies: CupTie[] = [];
  const inboxItems: InboxMessage[] = [];

  for (let i = 0; i < dueTies.length; i++) {
    const tie = dueTies[i];
    const homeClub = clubById.get(tie.homeClubId);
    const awayClub = clubById.get(tie.awayClubId);
    if (!homeClub || !awayClub) continue;

    const comp = compById.get(tie.competitionId);
    const prizes = getEuroPrizeMoney(tie.kind, tie.roundNumber);

    if (tie.roundNumber <= LEAGUE_PHASE_ROUNDS) {
      // Swiss League Phase match (draws allowed)
      const outcome = simulateCupOrEuroMatch(world, homeClub, awayClub, tie.id, rng.fork(2000 + i), {
        deciderOnDraw: false,
        isBigMatch: true,
        squadByClub,
      });
      tie.status = 'PLAYED';
      tie.homeGoals = outcome.homeGoals;
      tie.awayGoals = outcome.awayGoals;
      tie.extraTime = false;
      tie.winnerClubId = outcome.winnerClubId;

      if (outcome.homeGoals > outcome.awayGoals) {
        tie.prizeUsd = prizes.winUsd;
        creditCompetitionPrizeMoney(
          world,
          homeClub.id,
          prizes.winUsd,
          tie.date,
          `${comp?.name ?? 'Europe'} League Phase Win Bonus`,
          `fin-euro-${tie.id}-h`,
        );
      } else if (outcome.awayGoals > outcome.homeGoals) {
        tie.prizeUsd = prizes.winUsd;
        creditCompetitionPrizeMoney(
          world,
          awayClub.id,
          prizes.winUsd,
          tie.date,
          `${comp?.name ?? 'Europe'} League Phase Win Bonus`,
          `fin-euro-${tie.id}-a`,
        );
      } else {
        tie.prizeUsd = prizes.drawUsd;
        creditCompetitionPrizeMoney(
          world,
          homeClub.id,
          prizes.drawUsd,
          tie.date,
          `${comp?.name ?? 'Europe'} League Phase Draw Bonus`,
          `fin-euro-${tie.id}-hd`,
        );
        creditCompetitionPrizeMoney(
          world,
          awayClub.id,
          prizes.drawUsd,
          tie.date,
          `${comp?.name ?? 'Europe'} League Phase Draw Bonus`,
          `fin-euro-${tie.id}-ad`,
        );
      }

      if (comp && tie.roundNumber > comp.currentRound) {
        comp.currentRound = tie.roundNumber;
      }
      touchedLeaguePhaseComps.add(tie.competitionId);
    } else if (tie.roundNumber === ROUND_FINAL) {
      // Single-leg Neutral Venue Final (ET & Penalties on draw)
      const outcome = simulateCupOrEuroMatch(world, homeClub, awayClub, tie.id, rng.fork(2000 + i), {
        deciderOnDraw: true,
        isBigMatch: true,
        squadByClub,
      });
      const winnerId = outcome.winnerClubId ?? homeClub.id;
      const runnerUpId = winnerId === homeClub.id ? awayClub.id : homeClub.id;

      tie.status = 'PLAYED';
      tie.homeGoals = outcome.homeGoals;
      tie.awayGoals = outcome.awayGoals;
      tie.extraTime = outcome.extraTime;
      if (outcome.etHomeGoals !== undefined) tie.etHomeGoals = outcome.etHomeGoals;
      if (outcome.etAwayGoals !== undefined) tie.etAwayGoals = outcome.etAwayGoals;
      if (outcome.penHomeGoals !== undefined) tie.penHomeGoals = outcome.penHomeGoals;
      if (outcome.penAwayGoals !== undefined) tie.penAwayGoals = outcome.penAwayGoals;
      tie.winnerClubId = winnerId;
      tie.prizeUsd = prizes.progressionUsd;

      creditCompetitionPrizeMoney(
        world,
        winnerId,
        prizes.progressionUsd,
        tie.date,
        `${comp?.name ?? 'Europe'} Final Winner Prize`,
        `fin-euro-final-${tie.id}-w`,
      );
      creditCompetitionPrizeMoney(
        world,
        runnerUpId,
        prizes.runnerUpUsd,
        tie.date,
        `${comp?.name ?? 'Europe'} Final Runner-Up Prize`,
        `fin-euro-final-${tie.id}-r`,
      );
    } else if (tie.leg === 1) {
      // Knockout Leg 1 (90', no ET/pens)
      const outcome = simulateCupOrEuroMatch(world, homeClub, awayClub, tie.id, rng.fork(2000 + i), {
        deciderOnDraw: false,
        isBigMatch: true,
        squadByClub,
      });
      tie.status = 'PLAYED';
      tie.homeGoals = outcome.homeGoals;
      tie.awayGoals = outcome.awayGoals;
      tie.extraTime = false;
    } else {
      // Knockout Leg 2 (aggregate decider with ET & penalties)
      const leg1 = allTies.find(
        (t) =>
          t.competitionId === tie.competitionId &&
          t.roundNumber === tie.roundNumber &&
          t.leg === 1 &&
          t.homeClubId === tie.awayClubId &&
          t.awayClubId === tie.homeClubId,
      );
      const aggOffsetHome = leg1?.awayGoals ?? 0;
      const aggOffsetAway = leg1?.homeGoals ?? 0;

      const outcome = simulateCupOrEuroMatch(world, homeClub, awayClub, tie.id, rng.fork(2000 + i), {
        deciderOnDraw: true,
        aggregateOffsetHome: aggOffsetHome,
        aggregateOffsetAway: aggOffsetAway,
        isBigMatch: true,
        squadByClub,
      });

      const winnerId = outcome.winnerClubId ?? homeClub.id;
      tie.status = 'PLAYED';
      tie.homeGoals = outcome.homeGoals;
      tie.awayGoals = outcome.awayGoals;
      tie.extraTime = outcome.extraTime;
      if (outcome.etHomeGoals !== undefined) tie.etHomeGoals = outcome.etHomeGoals;
      if (outcome.etAwayGoals !== undefined) tie.etAwayGoals = outcome.etAwayGoals;
      if (outcome.penHomeGoals !== undefined) tie.penHomeGoals = outcome.penHomeGoals;
      if (outcome.penAwayGoals !== undefined) tie.penAwayGoals = outcome.penAwayGoals;
      tie.winnerClubId = winnerId;
      tie.prizeUsd = prizes.progressionUsd;
      if (leg1) {
        leg1.winnerClubId = winnerId;
      }

      creditCompetitionPrizeMoney(
        world,
        winnerId,
        prizes.progressionUsd,
        tie.date,
        `${comp?.name ?? 'Europe'} ${tie.roundName} Progression Prize`,
        `fin-euro-ko-${tie.id}-w`,
      );
    }

    resolvedTies.push(tie);
    touchedComps.add(tie.competitionId);

    if (userClubId && (tie.homeClubId === userClubId || tie.awayClubId === userClubId)) {
      inboxItems.push({
        id: `inbox-euro-res-${tie.id}`,
        date: currentDate,
        category: 'MATCH',
        subject: `${comp?.name ?? 'Europe'} ${tie.roundName}: ${homeClub.shortName} ${tie.homeGoals}-${tie.awayGoals} ${awayClub.shortName}`,
        body: `European result recorded (${tie.roundName}${tie.roundNumber > LEAGUE_PHASE_ROUNDS && tie.roundNumber < ROUND_FINAL ? `, Leg ${tie.leg}` : ''}): ${homeClub.name} ${tie.homeGoals}-${tie.awayGoals} ${awayClub.name}.`,
        sender: 'Assistant Manager',
        read: false,
        relatedClubId: userClubId,
      });
    }
  }

  // Recompute Swiss standings for any competition with newly played League Phase ties
  for (const compId of touchedLeaguePhaseComps) {
    const comp = compById.get(compId);
    if (!comp) continue;
    const existingRows = (world.europeanStandings ?? []).filter(
      (r) => r.competitionId === compId && r.seasonYear === comp.seasonYear,
    );
    const clubIds =
      existingRows.length > 0
        ? existingRows.map((r) => r.clubId)
        : Array.from(
            new Set(
              allTies
                .filter((t) => t.competitionId === compId && t.roundNumber <= LEAGUE_PHASE_ROUNDS)
                .flatMap((t) => [t.homeClubId, t.awayClubId]),
            ),
          );
    const updatedRows = computeEuropeanStandings(compId, comp.seasonYear, clubIds, world.cupTies ?? []);
    const otherRows = (world.europeanStandings ?? []).filter(
      (r) => !(r.competitionId === compId && r.seasonYear === comp.seasonYear),
    );
    world.europeanStandings = [...otherRows, ...updatedRows];
  }

  // Progress knockout phases for any completed European round
  const newTies: CupTie[] = [];
  let advSalt = 0;
  for (const compId of touchedComps) {
    const comp = compById.get(compId);
    if (!comp) continue;
    const adv = maybeAdvanceEuropeanPhase(
      world,
      comp,
      currentDate,
      rng.fork(7000 + advSalt++),
      userClubId,
    );
    newTies.push(...adv.newTies);
    inboxItems.push(...adv.inboxItems);
  }

  return { resolvedTies, newTies, inboxItems };
}
