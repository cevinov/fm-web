import { clampAttr, type SeededRng } from '../prng.js';
import { resolveBackgroundMatch } from '../match/ai-resolver.js';
import { createDefaultTactic } from '../tactics/roles.js';
import { resolveEligibleMatchTactic } from '../season/standings.js';
import { getFifaBreakRanges, type FifaBreakRange } from '../world/scheduler.js';
import {
  POSITION_CODES,
  type Club,
  type Player,
  type PositionCode,
  type WorldSnapshot,
} from '../types/domain.js';

const EPHEMERAL_POSITIONS: readonly PositionCode[] = [
  'GK',
  'DL',
  'DC',
  'DC',
  'DR',
  'DM',
  'MC',
  'MC',
  'AML',
  'AMR',
  'ST',
];

function makeFlatPositions(primary: PositionCode): Record<PositionCode, number> {
  const map = {} as Record<PositionCode, number>;
  for (const code of POSITION_CODES) {
    map[code] = code === primary ? 20 : primary === 'GK' ? 1 : code === 'GK' ? 1 : 6;
  }
  return map;
}

/**
 * Synthesizes an ephemeral 11-player match squad from club reputation when a club
 * (e.g. minimal outer-world club in a custom pack or test) has fewer than 11 players in `world.players`.
 * Never mutates `world.players`.
 */
export function buildEphemeralSquad(club: Club, seasonYear: number): Player[] {
  const meanCa = Math.max(55, Math.min(182, Math.round(37 + ((club.reputation - 3500) / 5600) * 114)));
  const baseAttr = clampAttr(3.7 + (meanCa / 200) * 12.9);
  const atkAttr = clampAttr(baseAttr + 1.5);
  const defAttr = clampAttr(baseAttr + 1.5);
  const lowAttr = clampAttr(baseAttr - 3);

  return EPHEMERAL_POSITIONS.map((pos, idx) => {
    const isGk = pos === 'GK';
    const isDef = pos === 'DL' || pos === 'DC' || pos === 'DR' || pos === 'DM';
    const isAtt = pos === 'AML' || pos === 'AMR' || pos === 'ST';
    return {
      id: `eph-${club.id}-${idx + 1}`,
      clubId: club.id,
      name: `${club.shortName} Player ${idx + 1}`,
      shortName: `${club.shortName} #${idx + 1}`,
      nationality: 'International',
      age: 25,
      dateOfBirth: `${seasonYear - 25}-05-15`,
      preferredFoot: pos === 'DL' ? 'LEFT' : 'RIGHT',
      positions: makeFlatPositions(pos),
      primaryPosition: pos,
      technical: {
        corners: baseAttr,
        crossing: isDef || isAtt ? atkAttr : baseAttr,
        dribbling: isGk ? lowAttr : isAtt ? atkAttr : baseAttr,
        finishing: isGk ? lowAttr : isAtt ? atkAttr : lowAttr,
        firstTouch: baseAttr,
        freeKickTaking: baseAttr,
        heading: isDef || pos === 'ST' ? atkAttr : baseAttr,
        longShots: baseAttr,
        longThrows: baseAttr,
        marking: isDef ? defAttr : lowAttr,
        passing: baseAttr,
        penaltyTaking: isAtt ? atkAttr : baseAttr,
        tackling: isDef ? defAttr : lowAttr,
        technique: baseAttr,
      },
      mental: {
        aggression: baseAttr,
        anticipation: baseAttr,
        bravery: baseAttr,
        composure: baseAttr,
        concentration: baseAttr,
        decisions: baseAttr,
        determination: baseAttr,
        flair: isAtt ? atkAttr : baseAttr,
        leadership: baseAttr,
        offTheBall: isAtt ? atkAttr : baseAttr,
        positioning: isDef || isGk ? defAttr : baseAttr,
        teamwork: baseAttr,
        vision: baseAttr,
        workRate: baseAttr,
      },
      physical: {
        acceleration: baseAttr,
        agility: baseAttr,
        balance: baseAttr,
        jumpingReach: baseAttr,
        naturalFitness: baseAttr,
        pace: baseAttr,
        stamina: baseAttr,
        strength: baseAttr,
      },
      goalkeeping: {
        aerialReach: isGk ? atkAttr : 2,
        commandOfArea: isGk ? atkAttr : 2,
        communication: isGk ? atkAttr : 2,
        eccentricity: isGk ? 9 : 2,
        firstTouch: baseAttr,
        handling: isGk ? atkAttr : 2,
        kicking: isGk ? baseAttr : 2,
        oneOnOnes: isGk ? atkAttr : 2,
        reflexes: isGk ? atkAttr : 2,
        rushingOut: isGk ? baseAttr : 2,
      },
      hidden: {
        ca: meanCa,
        pa: meanCa,
        consistency: baseAttr,
        importantMatches: baseAttr,
        injuryProneness: 8,
        professionalism: baseAttr,
        ambition: baseAttr,
        loyalty: 11,
        temperament: 12,
        adaptability: 12,
      },
      condition: 94,
      sharpness: 80,
      fatigue: 5,
      morale: 74,
      form: 6.9,
      knockSeverity: 0,
      injuryDaysRemaining: 0,
      injuryType: null,
      suspendedMatches: 0,
      shirtNumber: idx + 1,
      marketValueUsd: 1_000_000,
      wageWeeklyUsd: 10_000,
      contractExpiry: `${seasonYear + 2}-06-30`,
      agreedPlayingTime: 'REGULAR_STARTER',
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
  });
}

export function getMatchSquadForClub(
  club: Club,
  seasonYear: number,
  squadByClub: Map<string, Player[]>,
): { squad: Player[]; isEphemeral: boolean } {
  const real = squadByClub.get(club.id) ?? [];
  const available = real.filter((p) => p.injuryDaysRemaining <= 0 && p.suspendedMatches <= 0);
  if (available.length >= 11) {
    return { squad: real, isEphemeral: false };
  }
  if (real.length >= 11) {
    return { squad: real, isEphemeral: false };
  }
  return { squad: buildEphemeralSquad(club, seasonYear), isEphemeral: true };
}

export function simulatePenaltyShootout(
  homeSquad: readonly Player[],
  awaySquad: readonly Player[],
  rng: SeededRng,
): { penHomeGoals: number; penAwayGoals: number; homeWon: boolean } {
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
        ? takers.reduce(
            (s, p) => s + p.technical.penaltyTaking * 0.65 + p.mental.composure * 0.35,
            0,
          ) / takers.length
        : 10;
    const gk = [...squad].sort((a, b) => b.goalkeeping.reflexes - a.goalkeeping.reflexes)[0];
    const gkSkill = gk ? gk.goalkeeping.reflexes * 0.6 + gk.goalkeeping.oneOnOnes * 0.4 : 10;
    return avgTaker * 0.7 - gkSkill * 0.35;
  };

  const edge = (penScore(homeSquad) - penScore(awaySquad)) * 0.025;
  const probH = Math.max(0.58, Math.min(0.86, 0.76 + edge));
  const probA = Math.max(0.58, Math.min(0.86, 0.76 - edge));

  let penHomeGoals = 0;
  let penAwayGoals = 0;

  for (let kick = 0; kick < 5; kick++) {
    if (rng.next() < probH) penHomeGoals++;
    const remAfterHome = 5 - (kick + 1);
    if (penHomeGoals > penAwayGoals + remAfterHome + 1) {
      return { penHomeGoals, penAwayGoals, homeWon: true };
    }
    if (penAwayGoals > penHomeGoals + remAfterHome) {
      return { penHomeGoals, penAwayGoals, homeWon: false };
    }

    if (rng.next() < probA) penAwayGoals++;
    if (penHomeGoals > penAwayGoals + remAfterHome) {
      return { penHomeGoals, penAwayGoals, homeWon: true };
    }
    if (penAwayGoals > penHomeGoals + remAfterHome) {
      return { penHomeGoals, penAwayGoals, homeWon: false };
    }
  }

  // Sudden death
  let sd = 0;
  while (penHomeGoals === penAwayGoals && sd < 25) {
    sd++;
    const hHit = rng.next() < probH;
    const aHit = rng.next() < probA;
    if (hHit) penHomeGoals++;
    if (aHit) penAwayGoals++;
  }
  if (penHomeGoals === penAwayGoals) {
    if (rng.next() < 0.5) penHomeGoals++;
    else penAwayGoals++;
  }

  return {
    penHomeGoals,
    penAwayGoals,
    homeWon: penHomeGoals > penAwayGoals,
  };
}

export function simulateExtraTime(
  homeClub: Club,
  awayClub: Club,
  rng: SeededRng,
): { etHomeGoals: number; etAwayGoals: number } {
  const repEdge = Math.max(-0.22, Math.min(0.22, (homeClub.reputation - awayClub.reputation) / 5000));
  const homeChance = 0.24 + repEdge * 0.35 + 0.03; // Slight home edge in 30' ET
  const awayChance = 0.24 - repEdge * 0.35;

  let etHomeGoals = 0;
  let etAwayGoals = 0;
  // Two 15-minute halves
  for (let half = 0; half < 2; half++) {
    if (rng.next() < homeChance) etHomeGoals++;
    if (rng.next() < awayChance) etAwayGoals++;
  }
  return { etHomeGoals, etAwayGoals };
}

export interface CupMatchOutcome {
  homeGoals: number;
  awayGoals: number;
  extraTime: boolean;
  etHomeGoals?: number;
  etAwayGoals?: number;
  penHomeGoals?: number;
  penAwayGoals?: number;
  winnerClubId?: string;
}

/**
 * Simulates a cup or European fixture deterministically using `resolveBackgroundMatch`
 * (with automatic ephemeral squad fallback for outer-world clubs with < 11 players).
 */
export function simulateCupOrEuroMatch(
  world: WorldSnapshot,
  homeClub: Club,
  awayClub: Club,
  tieId: string,
  rng: SeededRng,
  options: {
    deciderOnDraw?: boolean;
    aggregateOffsetHome?: number; // Home club's existing goals from Leg 1
    aggregateOffsetAway?: number; // Away club's existing goals from Leg 1
    isBigMatch?: boolean;
    squadByClub?: Map<string, Player[]>;
  } = {},
): CupMatchOutcome {
  const squadMap = options.squadByClub ?? buildSquadByClubMap(world.players);
  const homeEntry = getMatchSquadForClub(homeClub, world.seasonYear, squadMap);
  const awayEntry = getMatchSquadForClub(awayClub, world.seasonYear, squadMap);

  const homeTactic = homeEntry.isEphemeral
    ? createDefaultTactic(homeClub.id, homeEntry.squad)
    : resolveEligibleMatchTactic(homeClub, homeEntry.squad, world.tactics);
  const awayTactic = awayEntry.isEphemeral
    ? createDefaultTactic(awayClub.id, awayEntry.squad)
    : resolveEligibleMatchTactic(awayClub, awayEntry.squad, world.tactics);

  const report = resolveBackgroundMatch({
    fixtureId: tieId,
    seed: rng.int(1, 0x7fffffff),
    homeClub,
    awayClub,
    homeSquad: homeEntry.squad,
    awaySquad: awayEntry.squad,
    homeTactic,
    awayTactic,
    isBigMatch: options.isBigMatch ?? false,
  });

  const homeGoals = report.homeGoals;
  const awayGoals = report.awayGoals;
  const aggHome = (options.aggregateOffsetHome ?? 0) + homeGoals;
  const aggAway = (options.aggregateOffsetAway ?? 0) + awayGoals;

  if (!options.deciderOnDraw) {
    return {
      homeGoals,
      awayGoals,
      extraTime: false,
      winnerClubId:
        aggHome > aggAway ? homeClub.id : aggAway > aggHome ? awayClub.id : undefined,
    };
  }

  if (aggHome > aggAway) {
    return { homeGoals, awayGoals, extraTime: false, winnerClubId: homeClub.id };
  }
  if (aggAway > aggHome) {
    return { homeGoals, awayGoals, extraTime: false, winnerClubId: awayClub.id };
  }

  // Tied -> Extra Time
  const et = simulateExtraTime(homeClub, awayClub, rng.fork(701));
  const afterEtHome = aggHome + et.etHomeGoals;
  const afterEtAway = aggAway + et.etAwayGoals;

  if (afterEtHome > afterEtAway) {
    return {
      homeGoals,
      awayGoals,
      extraTime: true,
      etHomeGoals: et.etHomeGoals,
      etAwayGoals: et.etAwayGoals,
      winnerClubId: homeClub.id,
    };
  }
  if (afterEtAway > afterEtHome) {
    return {
      homeGoals,
      awayGoals,
      extraTime: true,
      etHomeGoals: et.etHomeGoals,
      etAwayGoals: et.etAwayGoals,
      winnerClubId: awayClub.id,
    };
  }

  // Still tied -> Penalty Shootout
  const pens = simulatePenaltyShootout(homeEntry.squad, awayEntry.squad, rng.fork(702));
  return {
    homeGoals,
    awayGoals,
    extraTime: true,
    etHomeGoals: et.etHomeGoals,
    etAwayGoals: et.etAwayGoals,
    penHomeGoals: pens.penHomeGoals,
    penAwayGoals: pens.penAwayGoals,
    winnerClubId: pens.homeWon ? homeClub.id : awayClub.id,
  };
}

export function buildSquadByClubMap(players: readonly Player[]): Map<string, Player[]> {
  const map = new Map<string, Player[]>();
  for (const p of players) {
    const list = map.get(p.clubId);
    if (list) list.push(p);
    else map.set(p.clubId, [p]);
  }
  return map;
}

/**
 * Credits prize money to a club's balance and appends a PRIZE_MONEY ledger entry
 * for playable clubs (idempotent by ledger entry id).
 */
export function creditCompetitionPrizeMoney(
  world: WorldSnapshot,
  clubId: string,
  amountUsd: number,
  date: string,
  description: string,
  entryId: string,
): void {
  if (amountUsd <= 0) return;
  const club = world.clubs.find((c) => c.id === clubId);
  if (!club) return;
  club.balanceUsd += Math.round(amountUsd);
  if (club.isOuterWorld) return;

  if (!world.financeLedger) {
    world.financeLedger = [];
  }
  if (world.financeLedger.some((e) => e.id === entryId)) {
    return;
  }
  world.financeLedger.push({
    id: entryId,
    clubId,
    seasonYear: world.seasonYear,
    month: date.slice(0, 7),
    date,
    category: 'PRIZE_MONEY',
    amountUsd: Math.round(amountUsd),
    description,
  });
}

function addUtcDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** Ensures a scheduled cup/European date never falls inside a FIFA international break window. */
export function ensureOutsideFifaBreaks(
  isoDate: string,
  seasonYear: number,
  breaks?: readonly FifaBreakRange[],
): string {
  const windows = breaks ?? getFifaBreakRanges(seasonYear);
  let date = isoDate;
  for (let guard = 0; guard < 4; guard++) {
    const overlapping = windows.find((b) => date >= b.start && date <= b.end);
    if (!overlapping) break;
    date = addUtcDaysIso(overlapping.end, 2);
  }
  return date;
}
