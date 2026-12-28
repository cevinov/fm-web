import type { SeededRng } from '../prng.js';
import type {
  Club,
  InboxMessage,
  Player,
  WorldSnapshot,
} from '../types/domain.js';
import type {
  CupCompetition,
  CupTie,
  TrophyRecord,
} from '../types/m5.js';
import { getFifaBreakRanges } from '../world/scheduler.js';
import {
  buildSquadByClubMap,
  creditCompetitionPrizeMoney,
  ensureOutsideFifaBreaks,
  simulateCupOrEuroMatch,
} from './cup-match-helper.js';

const CUP_NAME_BY_NATION_CODE: Record<string, string> = {
  ENG: 'FA Challenge Cup',
  ESP: 'Copa del Rey',
  FRA: 'Coupe de France',
  ITA: 'Coppa Italia',
  GER: 'DFB Pokal',
};

interface NationCupBlueprint {
  mainDrawSize: number;
  prelimTargets: number[];
  prelimRounds: number;
  totalRounds: number;
  roundDates: string[];
  topFlightIds: string[];
  lowerTierIds: string[];
}

function getCupRoundName(
  roundNumber: number,
  totalRounds: number,
  prelimRounds: number,
): string {
  const fromEnd = totalRounds - roundNumber;
  if (fromEnd === 0) return 'Final';
  if (fromEnd === 1) return 'Semi-Finals';
  if (fromEnd === 2) return 'Quarter-Finals';
  if (fromEnd === 3) return 'Round of 16';
  if (fromEnd === 4) return 'Round of 32';
  if (fromEnd === 5 && roundNumber > prelimRounds) return 'Round of 64';
  if (prelimRounds === 1) return 'Preliminary Round';
  return `Preliminary Round ${roundNumber}`;
}

export function getCupRoundPrizeUsd(roundNumber: number, totalRounds: number): {
  winnerPrizeUsd: number;
  runnerUpPrizeUsd: number;
} {
  const fromEnd = totalRounds - roundNumber;
  if (fromEnd === 0) return { winnerPrizeUsd: 8_000_000, runnerUpPrizeUsd: 3_000_000 };
  if (fromEnd === 1) return { winnerPrizeUsd: 4_000_000, runnerUpPrizeUsd: 0 };
  if (fromEnd === 2) return { winnerPrizeUsd: 2_500_000, runnerUpPrizeUsd: 0 };
  if (fromEnd === 3) return { winnerPrizeUsd: 1_200_000, runnerUpPrizeUsd: 0 };
  if (fromEnd === 4) return { winnerPrizeUsd: 600_000, runnerUpPrizeUsd: 0 };
  if (fromEnd === 5) return { winnerPrizeUsd: 300_000, runnerUpPrizeUsd: 0 };
  return { winnerPrizeUsd: 150_000, runnerUpPrizeUsd: 0 };
}

function buildRoundDates(totalRounds: number, seasonYear: number): string[] {
  const breaks = getFifaBreakRanges(seasonYear);
  const fullSeven = [
    `${seasonYear}-09-17`,
    `${seasonYear}-10-29`,
    `${seasonYear}-12-03`,
    `${seasonYear + 1}-01-21`,
    `${seasonYear + 1}-02-25`,
    `${seasonYear + 1}-04-08`,
    `${seasonYear + 1}-05-16`,
  ];
  const fullSix = fullSeven.slice(1);

  let raw: string[];
  if (totalRounds <= 6) {
    raw = fullSix.slice(fullSix.length - Math.max(1, totalRounds));
  } else if (totalRounds === 7) {
    raw = fullSeven;
  } else {
    raw = [`${seasonYear}-09-03`, ...fullSeven].slice(0, totalRounds);
  }
  return raw.map((d) => ensureOutsideFifaBreaks(d, seasonYear, breaks));
}

function computeNationCupBlueprint(
  world: WorldSnapshot,
  nationId: string,
  seasonYear: number,
): NationCupBlueprint | null {
  const leagueTierById = new Map(world.leagues.map((l) => [l.id, l.tier]));
  const nationClubs = world.clubs.filter((c) => !c.isOuterWorld && c.nationId === nationId);
  if (nationClubs.length < 2) return null;

  const topFlight = nationClubs
    .filter((c) => (leagueTierById.get(c.leagueId) ?? 2) === 1)
    .sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id));

  const lowerTiers = nationClubs
    .filter((c) => (leagueTierById.get(c.leagueId) ?? 2) > 1)
    .sort((a, b) => {
      const ta = leagueTierById.get(a.leagueId) ?? 2;
      const tb = leagueTierById.get(b.leagueId) ?? 2;
      // Lowest tier and lowest reputation enter earliest; stronger Tier 2 clubs get R1 byes
      if (tb !== ta) return tb - ta;
      if (a.reputation !== b.reputation) return a.reputation - b.reputation;
      return a.id.localeCompare(b.id);
    });

  const totalClubs = nationClubs.length;
  const t1Count = topFlight.length;
  const lowerCount = lowerTiers.length;

  // Choose power-of-2 main draw size when top-flight clubs enter
  let mainDrawSize = 2;
  for (const candidate of [64, 32, 16, 8, 4, 2]) {
    if (candidate <= totalClubs && (lowerCount === 0 || candidate > t1Count)) {
      mainDrawSize = candidate;
      break;
    }
  }
  if (mainDrawSize > totalClubs) {
    mainDrawSize = 2;
    while (mainDrawSize * 2 <= totalClubs) mainDrawSize *= 2;
  }

  const neededFromLower = Math.max(0, mainDrawSize - t1Count);
  const prelimTargets: number[] = [];

  if (lowerCount > neededFromLower && neededFromLower > 0) {
    prelimTargets.push(neededFromLower);
    while (prelimTargets[0] * 2 < lowerCount) {
      prelimTargets.unshift(prelimTargets[0] * 2);
    }
  } else if (lowerCount === 0 && totalClubs > mainDrawSize) {
    // Edge case: only top-flight clubs exist and count is not power of 2
    prelimTargets.push(mainDrawSize);
  }

  const prelimRounds = prelimTargets.length;
  const mainRounds = Math.max(1, Math.round(Math.log2(mainDrawSize)));
  const totalRounds = prelimRounds + mainRounds;
  const roundDates = buildRoundDates(totalRounds, seasonYear);

  return {
    mainDrawSize,
    prelimTargets,
    prelimRounds,
    totalRounds,
    roundDates,
    topFlightIds: topFlight.map((c) => c.id),
    lowerTierIds: lowerTiers.map((c) => c.id),
  };
}

function pairClubsIntoTies(
  competition: CupCompetition,
  roundNumber: number,
  roundName: string,
  date: string,
  clubIds: string[],
  rng: SeededRng,
): CupTie[] {
  const shuffled = rng.shuffle(clubIds);
  const ties: CupTie[] = [];
  const matchCount = Math.floor(shuffled.length / 2);
  for (let i = 0; i < matchCount; i++) {
    const homeClubId = shuffled[i * 2];
    const awayClubId = shuffled[i * 2 + 1];
    ties.push({
      id: `${competition.id}-r${String(roundNumber).padStart(2, '0')}-m${String(i + 1).padStart(2, '0')}`,
      competitionId: competition.id,
      kind: 'DOMESTIC_CUP',
      seasonYear: competition.seasonYear,
      roundNumber,
      roundName,
      leg: 1,
      date,
      homeClubId,
      awayClubId,
      status: 'SCHEDULED',
    });
  }
  return ties;
}

/**
 * Generates the 5 domestic knockout cups (England, Spain, France, Italy, Germany)
 * with seeded brackets where lower-tier clubs enter Round 1 and top-flight clubs
 * enter in the main draw (Round of 32 / Round of 64).
 */
export function generateDomesticCups(
  world: WorldSnapshot,
  seasonYear: number,
  rng: SeededRng,
): { competitions: CupCompetition[]; ties: CupTie[] } {
  const competitions: CupCompetition[] = [];
  const ties: CupTie[] = [];

  for (let i = 0; i < world.nations.length; i++) {
    const nation = world.nations[i];
    const bp = computeNationCupBlueprint(world, nation.id, seasonYear);
    if (!bp) continue;

    const codeLower = nation.code.toLowerCase();
    const comp: CupCompetition = {
      id: `cup-${codeLower}-${seasonYear}`,
      kind: 'DOMESTIC_CUP',
      name: CUP_NAME_BY_NATION_CODE[nation.code] ?? `${nation.name} National Cup`,
      nationId: nation.id,
      seasonYear,
      currentRound: 1,
      totalRounds: bp.totalRounds,
      status: 'ACTIVE',
    };

    const roundName = getCupRoundName(1, bp.totalRounds, bp.prelimRounds);
    const roundDate = bp.roundDates[0];
    let round1Entrants: string[];

    if (bp.prelimRounds > 0) {
      if (bp.lowerTierIds.length > 0) {
        const targetAfterR1 = bp.prelimTargets[0];
        const matchCount = Math.max(1, bp.lowerTierIds.length - targetAfterR1);
        const entrantsCount = Math.min(bp.lowerTierIds.length, matchCount * 2);
        round1Entrants = bp.lowerTierIds.slice(0, entrantsCount);
      } else {
        const matchCount = Math.max(1, bp.topFlightIds.length - bp.mainDrawSize);
        const entrantsCount = Math.min(bp.topFlightIds.length, matchCount * 2);
        round1Entrants = bp.topFlightIds.slice(bp.topFlightIds.length - entrantsCount);
      }
    } else {
      round1Entrants = [...bp.lowerTierIds, ...bp.topFlightIds];
    }

    const r1Ties = pairClubsIntoTies(
      comp,
      1,
      roundName,
      roundDate,
      round1Entrants,
      rng.fork(100 + i * 31),
    );
    competitions.push(comp);
    ties.push(...r1Ties);
  }

  return { competitions, ties };
}

/**
 * Resolves a single-leg domestic cup tie deterministically with Extra Time & Penalty Shootout
 * if tied after 90 minutes, and credits progression/winner prize money via `finance_ledger`.
 */
export function resolveCupTie(
  world: WorldSnapshot,
  tie: CupTie,
  rng: SeededRng,
  squadByClub?: Map<string, Player[]>,
): CupTie {
  if (tie.status === 'PLAYED') return tie;

  const homeClub = world.clubs.find((c) => c.id === tie.homeClubId);
  const awayClub = world.clubs.find((c) => c.id === tie.awayClubId);
  if (!homeClub || !awayClub) return tie;

  const comp = (world.cupCompetitions ?? []).find((c) => c.id === tie.competitionId);
  const totalRounds = comp?.totalRounds ?? 6;
  const isFinal = tie.roundNumber >= totalRounds;

  const outcome = simulateCupOrEuroMatch(world, homeClub, awayClub, tie.id, rng, {
    deciderOnDraw: true,
    isBigMatch: tie.roundNumber >= totalRounds - 2,
    squadByClub,
  });

  const winnerClubId = outcome.winnerClubId ?? homeClub.id;
  const loserClubId = winnerClubId === homeClub.id ? awayClub.id : homeClub.id;
  const { winnerPrizeUsd, runnerUpPrizeUsd } = getCupRoundPrizeUsd(tie.roundNumber, totalRounds);

  tie.status = 'PLAYED';
  tie.homeGoals = outcome.homeGoals;
  tie.awayGoals = outcome.awayGoals;
  tie.extraTime = outcome.extraTime;
  if (outcome.etHomeGoals !== undefined) tie.etHomeGoals = outcome.etHomeGoals;
  if (outcome.etAwayGoals !== undefined) tie.etAwayGoals = outcome.etAwayGoals;
  if (outcome.penHomeGoals !== undefined) tie.penHomeGoals = outcome.penHomeGoals;
  if (outcome.penAwayGoals !== undefined) tie.penAwayGoals = outcome.penAwayGoals;
  tie.winnerClubId = winnerClubId;
  tie.prizeUsd = winnerPrizeUsd;

  const compName = comp?.name ?? 'Domestic Cup';
  creditCompetitionPrizeMoney(
    world,
    winnerClubId,
    winnerPrizeUsd,
    tie.date,
    `${compName} ${tie.roundName} ${isFinal ? 'Winner' : 'Progression'} Prize`,
    `fin-cup-prize-${tie.id}-win`,
  );
  if (runnerUpPrizeUsd > 0) {
    creditCompetitionPrizeMoney(
      world,
      loserClubId,
      runnerUpPrizeUsd,
      tie.date,
      `${compName} Final Runner-Up Prize`,
      `fin-cup-prize-${tie.id}-ru`,
    );
  }

  return tie;
}

/**
 * Checks if the current round of `competitionId` is fully played.
 * If Final is complete, marks competition COMPLETED, awards a `TrophyRecord`, and posts Inbox news.
 * Otherwise, draws the next round combining round winners with any scheduled bye/top-flight entrants.
 */
export function advanceCupRound(
  world: WorldSnapshot,
  competitionId: string,
  currentDate: string,
  rng: SeededRng,
  userClubId?: string,
): { newTies: CupTie[]; inboxItems: InboxMessage[]; trophy?: TrophyRecord } {
  const comp = (world.cupCompetitions ?? []).find(
    (c) => c.id === competitionId && c.kind === 'DOMESTIC_CUP',
  );
  if (!comp || comp.status === 'COMPLETED') {
    return { newTies: [], inboxItems: [] };
  }

  const allCompTies = (world.cupTies ?? []).filter((t) => t.competitionId === comp.id);
  const currentRoundTies = allCompTies.filter((t) => t.roundNumber === comp.currentRound);
  if (currentRoundTies.length === 0 || currentRoundTies.some((t) => t.status !== 'PLAYED')) {
    return { newTies: [], inboxItems: [] };
  }

  const winners = currentRoundTies
    .map((t) => t.winnerClubId)
    .filter((id): id is string => Boolean(id));

  // Final completed -> crown champion
  if (comp.currentRound >= comp.totalRounds || (currentRoundTies.length === 1 && comp.currentRound > 1)) {
    const finalTie = currentRoundTies[0];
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
      kind: 'DOMESTIC_CUP',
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
      id: `inbox-cup-final-${comp.id}`,
      date: currentDate,
      category: 'NEWS',
      subject: `${winnerClub?.name ?? winnerId} Lift the ${comp.name}!`,
      body: `${winnerClub?.name ?? winnerId} defeated ${runnerUpClub?.name ?? runnerUpId} ${scoreStr} to win the ${comp.name} and secure automatic Europa Cup qualification.`,
      sender: 'Cup Competitions Committee',
      read: false,
      relatedClubId: winnerId,
    };

    return { newTies: [], inboxItems: [inboxMsg], trophy };
  }

  // Draw next round
  const nextRound = comp.currentRound + 1;
  if (allCompTies.some((t) => t.roundNumber === nextRound)) {
    return { newTies: [], inboxItems: [] };
  }

  const bp = comp.nationId
    ? computeNationCupBlueprint(world, comp.nationId, comp.seasonYear)
    : null;
  const prelimRounds = bp?.prelimRounds ?? 0;

  const alreadyPlayed = new Set<string>();
  for (const t of allCompTies) {
    alreadyPlayed.add(t.homeClubId);
    alreadyPlayed.add(t.awayClubId);
  }

  let nextEntrants = [...winners];

  if (bp) {
    if (nextRound <= prelimRounds) {
      // Subsequent preliminary round: bring in unplayed lower-tier bye clubs
      const unplayedLower = bp.lowerTierIds.filter((id) => !alreadyPlayed.has(id));
      nextEntrants.push(...unplayedLower);
    } else if (nextRound === prelimRounds + 1) {
      // Main draw entry: bring in ALL remaining unplayed clubs (byes + top flight!)
      const unplayedLower = bp.lowerTierIds.filter((id) => !alreadyPlayed.has(id));
      const unplayedTop = bp.topFlightIds.filter((id) => !alreadyPlayed.has(id));
      nextEntrants.push(...unplayedLower, ...unplayedTop);
    }
  }

  const roundName = getCupRoundName(nextRound, comp.totalRounds, prelimRounds);
  const roundDate =
    bp?.roundDates[nextRound - 1] ??
    ensureOutsideFifaBreaks(`${comp.seasonYear + 1}-05-16`, comp.seasonYear);

  const newTies = pairClubsIntoTies(
    comp,
    nextRound,
    roundName,
    roundDate,
    nextEntrants,
    rng.fork(500 + nextRound * 17),
  );

  comp.currentRound = nextRound;
  if (!world.cupTies) world.cupTies = [];
  world.cupTies.push(...newTies);

  return { newTies, inboxItems: [] };
}

/**
 * Plays all due domestic cup ties on or before `currentDate`, auto-draws next rounds
 * as each round finishes, and records trophies & inbox news when finals conclude.
 */
export function processDomesticCupDay(
  world: WorldSnapshot,
  currentDate: string,
  rng: SeededRng,
  userClubId?: string,
  deferUserTieId?: string,
): { resolvedTies: CupTie[]; newTies: CupTie[]; inboxItems: InboxMessage[] } {
  const cupTies = world.cupTies ?? [];
  const dueTies = cupTies.filter(
    (t) =>
      t.kind === 'DOMESTIC_CUP' &&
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
  const affectedComps = new Set<string>();
  const resolvedTies: CupTie[] = [];
  const inboxItems: InboxMessage[] = [];

  for (let i = 0; i < dueTies.length; i++) {
    const tie = dueTies[i];
    resolveCupTie(world, tie, rng.fork(1000 + i), squadByClub);
    resolvedTies.push(tie);
    affectedComps.add(tie.competitionId);

    if (userClubId && (tie.homeClubId === userClubId || tie.awayClubId === userClubId)) {
      const home = clubById.get(tie.homeClubId);
      const away = clubById.get(tie.awayClubId);
      const comp = compById.get(tie.competitionId);
      const userWon = tie.winnerClubId === userClubId;
      const penText =
        tie.penHomeGoals !== undefined
          ? ` (${tie.penHomeGoals}-${tie.penAwayGoals} pens)`
          : tie.extraTime
            ? ` (a.e.t. ${(tie.homeGoals ?? 0) + (tie.etHomeGoals ?? 0)}-${(tie.awayGoals ?? 0) + (tie.etAwayGoals ?? 0)})`
            : '';
      inboxItems.push({
        id: `inbox-cup-res-${tie.id}`,
        date: currentDate,
        category: 'MATCH',
        subject: `${comp?.name ?? 'Cup'} ${tie.roundName}: ${home?.shortName ?? tie.homeClubId} ${tie.homeGoals}-${tie.awayGoals} ${away?.shortName ?? tie.awayClubId}${penText}`,
        body: userWon
          ? `Victory in the ${comp?.name ?? 'Cup'} ${tie.roundName}! Your club advances to the next round and earned $${Math.round((tie.prizeUsd ?? 0) / 1000).toLocaleString('en-US')}K in prize money.`
          : `Your club has been eliminated from the ${comp?.name ?? 'Cup'} in the ${tie.roundName}.`,
        sender: 'Assistant Manager',
        read: false,
        relatedClubId: userClubId,
      });
    }
  }

  const newTies: CupTie[] = [];
  let compSalt = 0;
  for (const compId of affectedComps) {
    const adv = advanceCupRound(world, compId, currentDate, rng.fork(5000 + compSalt++), userClubId);
    newTies.push(...adv.newTies);
    inboxItems.push(...adv.inboxItems);
  }

  return { resolvedTies, newTies, inboxItems };
}
