import { createRng, type SeededRng } from '../prng.js';
import { ROLE_DEFINITIONS, createDefaultTactic } from '../tactics/roles.js';
import type { Club, Player, PositionCode } from '../types/domain.js';
import type {
  MatchEvent,
  MatchEventType,
  MatchPlayerSummary,
  MatchReadinessContext,
  MatchReport,
  MatchSide,
  PlayerMatchReadiness,
  TeamMatchStats,
} from '../types/match.js';
import type { Mentality, PlayerRoleId, Tactic, TacticSlot } from '../types/tactics.js';
import { DEFAULT_MATCH_CONFIG, type MatchEngineConfig } from './config.js';
import { computeEffectiveAttribute, computeMatchReadiness } from './readiness.js';

export interface BackgroundMatchInput {
  fixtureId: string;
  seed: number;
  homeClub: Club;
  awayClub: Club;
  homeSquad: Player[];
  awaySquad: Player[];
  homeTactic: Tactic;
  awayTactic: Tactic;
  isDerby?: boolean;
  isBigMatch?: boolean;
  attendanceRatio?: number;
  weather?: 'CLEAR' | 'RAIN' | 'WINDY';
  config?: MatchEngineConfig;
}

interface SimPlayerState {
  player: Player;
  side: MatchSide;
  slotIndex: number;
  position: PositionCode;
  role: PlayerRoleId;
  depth: number;
  readiness: PlayerMatchReadiness;
  initialCondition: number;
  condition: number;
  onPitch: boolean;
  injured: boolean;
  minutes: number;
  goals: number;
  assists: number;
  shotsOnTarget: number;
  passesAttempted: number;
  passesCompleted: number;
  tacklesWon: number;
  interceptions: number;
  foulsCommitted: number;
  saves: number;
  bigChancesCreated: number;
  bigChancesMissed: number;
  goalsConceded: number;
  ownGoals: number;
  penaltiesMissed: number;
  yellowCards: number;
  redCard: boolean;
  // Cached effective attributes [1..22]
  effAttack: number;
  effFinish: number;
  effMidfield: number;
  effPass: number;
  effDefence: number;
  effGk: number;
  effPace: number;
  effWorkRate: number;
  effAggression: number;
  effAerial: number;
  effSetPiece: number;
  effPenalty: number;
}

interface TeamProfile {
  midControl: number;
  attackCreation: number;
  finishingQuality: number;
  defSolidity: number;
  gkQuality: number;
  attackPace: number;
  defPace: number;
  pressingFactor: number;
  passPrecision: number;
}

interface MutableTeamStats {
  possessionUnits: number;
  shots: number;
  shotsOnTarget: number;
  bigChances: number;
  xg: number;
  passesAttempted: number;
  passesCompleted: number;
  tackles: number;
  fouls: number;
  corners: number;
  saves: number;
  yellowCards: number;
  redCards: number;
  offsides: number;
}

const MENTALITY_SHOT_OFFSET: Record<Mentality, number> = {
  VERY_DEFENSIVE: -0.18,
  DEFENSIVE: -0.11,
  CAUTIOUS: -0.05,
  BALANCED: 0,
  POSITIVE: 0.06,
  ATTACKING: 0.13,
  VERY_ATTACKING: 0.2,
};

const MENTALITY_DEF_EXPOSURE: Record<Mentality, number> = {
  VERY_DEFENSIVE: -0.14,
  DEFENSIVE: -0.08,
  CAUTIOUS: -0.04,
  BALANCED: 0,
  POSITIVE: 0.05,
  ATTACKING: 0.11,
  VERY_ATTACKING: 0.18,
};

const PRESSING_SCALE: Record<Tactic['instructions']['pressingIntensity'], number> = {
  MUCH_LESS_OFTEN: 0.72,
  LESS_OFTEN: 0.86,
  STANDARD: 1.0,
  MORE_OFTEN: 1.16,
  MUCH_MORE_OFTEN: 1.34,
};

const TEMPO_PASS_MULT: Record<Tactic['instructions']['tempo'], number> = {
  MUCH_LOWER: 0.86,
  LOWER: 0.93,
  STANDARD: 1.0,
  HIGHER: 1.08,
  MUCH_HIGHER: 1.16,
};

const INJURY_CATALOG: ReadonlyArray<{ type: string; minDays: number; maxDays: number }> = [
  { type: 'Hamstring Strain', minDays: 10, maxDays: 28 },
  { type: 'Ankle Sprain', minDays: 7, maxDays: 24 },
  { type: 'Calf Tightness', minDays: 4, maxDays: 12 },
  { type: 'Groin Pull', minDays: 8, maxDays: 21 },
  { type: 'Thigh Contusion', minDays: 3, maxDays: 9 },
  { type: 'Knee Twist', minDays: 14, maxDays: 38 },
];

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

function createEmptyStats(): MutableTeamStats {
  return {
    possessionUnits: 0,
    shots: 0,
    shotsOnTarget: 0,
    bigChances: 0,
    xg: 0,
    passesAttempted: 0,
    passesCompleted: 0,
    tackles: 0,
    fouls: 0,
    corners: 0,
    saves: 0,
    yellowCards: 0,
    redCards: 0,
    offsides: 0,
  };
}

function resolveSelection(
  clubId: string,
  squad: readonly Player[],
  rawTactic: Tactic,
): { tactic: Tactic; starters: Player[]; bench: Player[] } {
  const tactic =
    rawTactic && Array.isArray(rawTactic.slots) && rawTactic.slots.length === 11
      ? rawTactic
      : createDefaultTactic(clubId, [...squad]);

  const byId = new Map<string, Player>();
  for (const p of squad) {
    byId.set(p.id, p);
  }

  const used = new Set<string>();
  const starters: Player[] = [];
  const slots: TacticSlot[] = [];

  for (let i = 0; i < tactic.slots.length; i++) {
    const slot = tactic.slots[i];
    let p = byId.get(slot.playerId);
    if (!p || used.has(p.id)) {
      p = squad.find((cand) => !used.has(cand.id) && cand.injuryDaysRemaining <= 0 && cand.suspendedMatches <= 0)
        ?? squad.find((cand) => !used.has(cand.id));
    }
    if (p) {
      used.add(p.id);
      starters.push(p);
      slots.push({ ...slot, playerId: p.id });
    }
  }

  const bench: Player[] = [];
  for (const id of tactic.benchIds) {
    const p = byId.get(id);
    if (p && !used.has(p.id) && p.injuryDaysRemaining <= 0 && p.suspendedMatches <= 0) {
      used.add(p.id);
      bench.push(p);
    }
  }

  return {
    tactic: { ...tactic, slots },
    starters,
    bench,
  };
}

function createSimPlayer(
  player: Player,
  side: MatchSide,
  slot: TacticSlot,
  readiness: PlayerMatchReadiness,
): SimPlayerState {
  const tech = (v: number): number => computeEffectiveAttribute(v, readiness, 'technical');
  const ment = (v: number): number => computeEffectiveAttribute(v, readiness, 'mental');
  const phys = (v: number): number => computeEffectiveAttribute(v, readiness, 'physical');
  const gk = (v: number): number => computeEffectiveAttribute(v, readiness, 'gk');

  const roleDef = ROLE_DEFINITIONS[slot.role];
  const dutyMod = roleDef.dutyModifiers[slot.duty];
  const depth = clamp(slot.x + dutyMod.forwardOffset, 0.05, 0.95);

  const effFinish =
    tech(player.technical.finishing) * 0.44 +
    ment(player.mental.composure) * 0.24 +
    ment(player.mental.offTheBall) * 0.16 +
    tech(player.technical.technique) * 0.16;

  const effAttack =
    ment(player.mental.offTheBall) * 0.22 +
    tech(player.technical.dribbling) * 0.18 +
    tech(player.technical.passing) * 0.16 +
    ment(player.mental.vision) * 0.14 +
    tech(player.technical.crossing) * 0.1 +
    phys(player.physical.acceleration) * 0.1 +
    tech(player.technical.firstTouch) * 0.1;

  const effPass =
    tech(player.technical.passing) * 0.34 +
    ment(player.mental.vision) * 0.24 +
    tech(player.technical.firstTouch) * 0.18 +
    tech(player.technical.technique) * 0.14 +
    ment(player.mental.decisions) * 0.1;

  const effMidfield =
    effPass * 0.45 +
    ment(player.mental.composure) * 0.14 +
    ment(player.mental.workRate) * 0.14 +
    ment(player.mental.teamwork) * 0.11 +
    tech(player.technical.tackling) * 0.08 +
    phys(player.physical.stamina) * 0.08;

  const effDefence =
    tech(player.technical.tackling) * 0.22 +
    tech(player.technical.marking) * 0.2 +
    ment(player.mental.positioning) * 0.22 +
    ment(player.mental.anticipation) * 0.14 +
    ment(player.mental.concentration) * 0.1 +
    phys(player.physical.strength) * 0.06 +
    phys(player.physical.jumpingReach) * 0.06;

  const effGk =
    gk(player.goalkeeping.reflexes) * 0.34 +
    gk(player.goalkeeping.handling) * 0.2 +
    gk(player.goalkeeping.oneOnOnes) * 0.18 +
    gk(player.goalkeeping.commandOfArea) * 0.11 +
    gk(player.goalkeeping.aerialReach) * 0.09 +
    ment(player.mental.positioning) * 0.08;

  const effPace = phys(player.physical.pace) * 0.55 + phys(player.physical.acceleration) * 0.45;
  const effWorkRate = ment(player.mental.workRate) * 0.6 + phys(player.physical.stamina) * 0.4;
  const effAggression = ment(player.mental.aggression);
  const effAerial =
    tech(player.technical.heading) * 0.4 +
    phys(player.physical.jumpingReach) * 0.4 +
    phys(player.physical.strength) * 0.2;
  const effSetPiece =
    tech(player.technical.corners) * 0.5 +
    tech(player.technical.freeKickTaking) * 0.3 +
    tech(player.technical.crossing) * 0.2;
  const effPenalty = tech(player.technical.penaltyTaking) * 0.7 + ment(player.mental.composure) * 0.3;

  return {
    player,
    side,
    slotIndex: slot.slotIndex,
    position: slot.position,
    role: slot.role,
    depth,
    readiness,
    initialCondition: clamp(player.condition, 10, 100),
    condition: clamp(player.condition, 10, 100),
    onPitch: true,
    injured: false,
    minutes: 0,
    goals: 0,
    assists: 0,
    shotsOnTarget: 0,
    passesAttempted: 0,
    passesCompleted: 0,
    tacklesWon: 0,
    interceptions: 0,
    foulsCommitted: 0,
    saves: 0,
    bigChancesCreated: 0,
    bigChancesMissed: 0,
    goalsConceded: 0,
    ownGoals: 0,
    penaltiesMissed: 0,
    yellowCards: 0,
    redCard: false,
    effAttack,
    effFinish,
    effMidfield,
    effPass,
    effDefence,
    effGk,
    effPace,
    effWorkRate,
    effAggression,
    effAerial,
    effSetPiece,
    effPenalty,
  };
}

function computeTeamProfile(
  active: readonly SimPlayerState[],
  tactic: Tactic,
  readiness: MatchReadinessContext,
  weather: 'CLEAR' | 'RAIN' | 'WINDY',
  config: MatchEngineConfig,
): TeamProfile {
  let midSum = 0;
  let midWeight = 0;
  let attSum = 0;
  let attWeight = 0;
  let defSum = 0;
  let defWeight = 0;
  let workSum = 0;
  let passSum = 0;
  let outfieldCount = 0;
  let gkQuality = 5.5;

  const finishScores: number[] = [];
  const attPaces: number[] = [];
  const defPaces: number[] = [];

  for (let i = 0; i < active.length; i++) {
    const p = active[i];
    if (!p.onPitch) continue;

    // Live in-match fatigue curve: dropping condition steadily trims sharpness & physical output
    const fatigueFactor =
      p.condition >= 82
        ? 1.0
        : clamp(1.0 - (82 - p.condition) * 0.0065, 0.72, 1.0);

    if (p.position === 'GK') {
      gkQuality = p.effGk * (0.65 + 0.35 * fatigueFactor);
      continue;
    }

    outfieldCount++;
    workSum += p.effWorkRate * fatigueFactor;
    passSum += p.effPass * (0.75 + 0.25 * fatigueFactor);

    const wMid = Math.max(0.18, 1.15 - Math.abs(p.depth - 0.5) * 1.7);
    const wAtt = Math.max(0.08, (p.depth - 0.14) * 1.45);
    const wDef = Math.max(0.08, (0.86 - p.depth) * 1.45);

    midSum += p.effMidfield * fatigueFactor * wMid;
    midWeight += wMid;

    attSum += (p.effAttack * 0.62 + p.effFinish * 0.38) * fatigueFactor * wAtt;
    attWeight += wAtt;

    defSum += p.effDefence * fatigueFactor * wDef;
    defWeight += wDef;

    if (p.depth >= 0.55) {
      finishScores.push(p.effFinish * fatigueFactor);
      attPaces.push(p.effPace * fatigueFactor);
    }
    if (p.depth <= 0.42) {
      defPaces.push(p.effPace * fatigueFactor);
    }
  }

  // Numerical disadvantage from red cards reduces collective unit control & solidity
  const manFactor = clamp(outfieldCount / 10, 0.68, 1.0);
  const cohesionFactor = readiness.cohesionMultiplier * (1 + readiness.tacticalPrepBonus * 0.7);
  const homeMod = readiness.homeAdvantageMultiplier - 1.0;

  const baseMid = midWeight > 0 ? midSum / midWeight : 10;
  const baseAtt = attWeight > 0 ? attSum / attWeight : 10;
  const baseDef = defWeight > 0 ? defSum / defWeight : 10;

  finishScores.sort((a, b) => b - a);
  const topFinishers = finishScores.slice(0, 3);
  const finishingQuality =
    topFinishers.length > 0
      ? topFinishers.reduce((s, v) => s + v, 0) / topFinishers.length
      : baseAtt;

  const attackPace =
    attPaces.length > 0 ? attPaces.reduce((s, v) => s + v, 0) / attPaces.length : 11;
  const defPace =
    defPaces.length > 0 ? defPaces.reduce((s, v) => s + v, 0) / defPaces.length : 11;

  const pressBase = PRESSING_SCALE[tactic.instructions.pressingIntensity] ?? 1.0;
  const transPress =
    tactic.instructions.whenPossessionLost === 'COUNTER_PRESS'
      ? 1.1
      : tactic.instructions.whenPossessionLost === 'REGROUP'
        ? 0.9
        : 1.0;
  const avgWork = outfieldCount > 0 ? workSum / outfieldCount : 11;
  const pressingFactor = pressBase * transPress * (0.82 + (avgWork / 20) * 0.36);

  const shortBoost =
    tactic.instructions.passingDirectness === 'MUCH_SHORTER'
      ? 0.045
      : tactic.instructions.passingDirectness === 'SHORTER'
        ? 0.025
        : tactic.instructions.passingDirectness === 'MORE_DIRECT'
          ? -0.025
          : tactic.instructions.passingDirectness === 'MUCH_MORE_DIRECT'
            ? -0.045
            : 0;

  const avgPass = outfieldCount > 0 ? passSum / outfieldCount : 11;
  const weatherPassPenalty =
    weather === 'RAIN'
      ? -0.014
      : weather === 'WINDY' &&
          (tactic.instructions.passingDirectness === 'MORE_DIRECT' ||
            tactic.instructions.passingDirectness === 'MUCH_MORE_DIRECT')
        ? -0.02
        : 0;
  const passPrecision = clamp(
    config.resolver.basePassPrecision +
      (avgPass - 10) * 0.014 +
      shortBoost +
      weatherPassPenalty +
      (readiness.cohesionMultiplier - 1) * 0.22,
    0.6,
    0.92,
  );

  return {
    midControl: baseMid * manFactor * cohesionFactor * (1 + homeMod * 0.65),
    attackCreation: baseAtt * manFactor * (1 + readiness.tacticalPrepBonus * 0.45) * (1 + homeMod * 0.55),
    finishingQuality,
    defSolidity: baseDef * manFactor * cohesionFactor * (1 + homeMod * 0.45),
    gkQuality: gkQuality * (1 + homeMod * 0.35),
    attackPace,
    defPace,
    pressingFactor,
    passPrecision,
  };
}

function pickWeightedPlayer(
  candidates: readonly SimPlayerState[],
  weightFn: (p: SimPlayerState) => number,
  rng: SeededRng,
): SimPlayerState | null {
  let total = 0;
  const weights: number[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const p = candidates[i];
    if (!p.onPitch) {
      weights.push(0);
      continue;
    }
    const w = Math.max(0.01, weightFn(p));
    weights.push(w);
    total += w;
  }
  if (total <= 0) return null;
  let roll = rng.next() * total;
  for (let i = 0; i < candidates.length; i++) {
    if (weights[i] <= 0) continue;
    roll -= weights[i];
    if (roll <= 0) return candidates[i];
  }
  return candidates.find((c) => c.onPitch) ?? null;
}

function isDefensiveBackPos(pos: PositionCode): boolean {
  return pos === 'GK' || pos === 'DC' || pos === 'DL' || pos === 'DR' || pos === 'WBL' || pos === 'WBR';
}

function computePlayerRating(p: SimPlayerState, teamGoals: number, oppGoals: number): number {
  const resultBonus = teamGoals > oppGoals ? 0.25 : teamGoals < oppGoals ? -0.15 : 0.05;
  const cleanSheetBonus =
    oppGoals === 0 && p.minutes >= 30 && isDefensiveBackPos(p.position)
      ? 0.45
      : 0;
  const passBonus = Math.min(0.45, p.passesCompleted * 0.012);
  const defBonus = Math.min(0.65, p.tacklesWon * 0.14 + p.interceptions * 0.1);
  const saveBonus = Math.min(1.8, p.saves * 0.34);

  const raw =
    6.45 +
    resultBonus +
    cleanSheetBonus +
    passBonus +
    defBonus +
    saveBonus +
    p.goals * 1.05 +
    p.assists * 0.65 +
    p.bigChancesCreated * 0.22 +
    p.shotsOnTarget * 0.12 -
    p.goalsConceded * 0.22 -
    p.ownGoals * 0.9 -
    p.yellowCards * 0.25 -
    (p.redCard ? 1.4 : 0) -
    p.penaltiesMissed * 0.6 -
    p.bigChancesMissed * 0.2 -
    p.foulsCommitted * 0.06;

  return round1(clamp(raw, 1.0, 10.0));
}

/**
 * Fast holistic AI match resolver (~0.2ms/match) driven directly by `computeMatchReadiness`
 * and `computeEffectiveAttribute`, producing full statistical & injury/fatigue parity with `LiveMatchSession`.
 */
export function resolveBackgroundMatch(input: BackgroundMatchInput): MatchReport {
  const rng = createRng(input.seed);
  const config = input.config ?? DEFAULT_MATCH_CONFIG;
  const resCfg = config.resolver;
  const isDerby = input.isDerby ?? (input.homeClub.rivalClubIds?.includes(input.awayClub.id) ?? false);
  const isBigMatch = input.isBigMatch ?? false;
  const attendanceRatio =
    input.attendanceRatio ?? clamp(0.65 + (input.homeClub.reputation - 4000) / 14000, 0.5, 0.99);
  const weather = input.weather ?? 'CLEAR';

  const homeSel = resolveSelection(input.homeClub.id, input.homeSquad, input.homeTactic);
  const awaySel = resolveSelection(input.awayClub.id, input.awaySquad, input.awayTactic);

  const homeReadiness = computeMatchReadiness(
    input.homeClub,
    homeSel.starters,
    homeSel.tactic,
    { isHome: true, isDerby, isBigMatch, attendanceRatio, weather },
    rng.fork(101),
  );
  const awayReadiness = computeMatchReadiness(
    input.awayClub,
    awaySel.starters,
    awaySel.tactic,
    { isHome: false, isDerby, isBigMatch, attendanceRatio, weather },
    rng.fork(202),
  );

  const homeActive: SimPlayerState[] = homeSel.starters.map((p, i) =>
    createSimPlayer(p, 'home', homeSel.tactic.slots[i], homeReadiness.players[i]),
  );
  const awayActive: SimPlayerState[] = awaySel.starters.map((p, i) =>
    createSimPlayer(p, 'away', awaySel.tactic.slots[i], awayReadiness.players[i]),
  );

  const participants: SimPlayerState[] = [...homeActive, ...awayActive];
  const usedBench = { home: new Set<string>(), away: new Set<string>() };
  const subsUsed = { home: 0, away: 0 };

  const stats: Record<MatchSide, MutableTeamStats> = {
    home: createEmptyStats(),
    away: createEmptyStats(),
  };

  let homeGoals = 0;
  let awayGoals = 0;
  let homeMomentum = 0;
  const momentumTimeline: Array<{ minute: number; homeMomentum: number }> = [];
  const events: MatchEvent[] = [];
  const injuries: Array<{ playerId: string; days: number; type: string }> = [];
  let eventSeq = 0;

  const pushEvent = (
    minute: number,
    side: MatchSide | 'neutral',
    type: MatchEventType,
    highlightLevel: 'key' | 'extended' | 'none',
    data: { playerId?: string; secondaryPlayerId?: string; xg?: number; text: string },
    addedTime?: number,
  ): void => {
    eventSeq++;
    const displayMin = minute > 90 ? 90 : minute;
    const computedAdded = minute > 90 ? minute - 90 : addedTime;
    events.push({
      id: `${input.fixtureId}-ev-${eventSeq}`,
      minute: displayMin,
      addedTime: computedAdded && computedAdded > 0 ? computedAdded : undefined,
      tick: minute * 600,
      side,
      type,
      highlightLevel,
      playerId: data.playerId,
      secondaryPlayerId: data.secondaryPlayerId,
      xg: data.xg,
      text: data.text,
    });
  };

  pushEvent(1, 'neutral', 'KICKOFF', 'none', {
    text: `Kick-off! ${input.homeClub.shortName} vs ${input.awayClub.shortName}.`,
  });

  const performSubstitution = (side: MatchSide, outPlayer: SimPlayerState, minute: number): boolean => {
    if (subsUsed[side] >= 5) return false;
    const benchPool = side === 'home' ? homeSel.bench : awaySel.bench;
    const avail = benchPool.filter((b) => !usedBench[side].has(b.id));
    if (avail.length === 0) return false;

    const isGkOut = outPlayer.position === 'GK';
    let chosen: Player | undefined;
    if (isGkOut) {
      chosen = avail.find((b) => b.positions.GK >= 14) ?? avail[0];
    } else {
      const outfield = avail.filter((b) => b.primaryPosition !== 'GK');
      const pool = outfield.length > 0 ? outfield : avail;
      pool.sort(
        (a, b) =>
          (b.positions[outPlayer.position] ?? 1) * 4 + b.hidden.ca - ((a.positions[outPlayer.position] ?? 1) * 4 + a.hidden.ca),
      );
      chosen = pool[0];
    }
    if (!chosen) return false;

    usedBench[side].add(chosen.id);
    subsUsed[side]++;
    outPlayer.onPitch = false;

    const club = side === 'home' ? input.homeClub : input.awayClub;
    const baseTactic = side === 'home' ? homeSel.tactic : awaySel.tactic;
    const slot = baseTactic.slots.find((s) => s.slotIndex === outPlayer.slotIndex) ?? baseTactic.slots[0];
    const subTactic: Tactic = {
      ...baseTactic,
      slots: baseTactic.slots.map((s) => (s.slotIndex === slot.slotIndex ? { ...s, playerId: chosen.id } : s)),
    };
    const subCtx = computeMatchReadiness(
      club,
      [chosen],
      { ...subTactic, slots: [{ ...slot, playerId: chosen.id }] },
      { isHome: side === 'home', isDerby, isBigMatch, attendanceRatio, weather },
      rng.fork(1000 + minute * 13 + subsUsed[side]),
    );
    const subSim = createSimPlayer(chosen, side, slot, subCtx.players[0]);
    const teamArr = side === 'home' ? homeActive : awayActive;
    const idx = teamArr.indexOf(outPlayer);
    if (idx >= 0) {
      teamArr[idx] = subSim;
    }
    participants.push(subSim);

    pushEvent(minute, side, 'SUBSTITUTION', 'none', {
      playerId: chosen.id,
      secondaryPlayerId: outPlayer.player.id,
      text: `Substitution (${side}): ${chosen.shortName} replaces ${outPlayer.player.shortName}.`,
    });
    return true;
  };

  let homeProfile = computeTeamProfile(homeActive, homeSel.tactic, homeReadiness, weather, config);
  let awayProfile = computeTeamProfile(awayActive, awaySel.tactic, awayReadiness, weather, config);

  let addedMinutes = rng.int(2, 4);
  let stoppageEventsBudget = 0;

  for (let minute = 1; minute <= 90 + addedMinutes; minute++) {
    // Recompute team profiles every 6 minutes (and at half-time) to capture fatigue & subs
    if (minute === 1 || minute === 46 || minute % 6 === 0) {
      homeProfile = computeTeamProfile(homeActive, homeSel.tactic, homeReadiness, weather, config);
      awayProfile = computeTeamProfile(awayActive, awaySel.tactic, awayReadiness, weather, config);
    }

    // 1. Minutes played & condition drain
    for (const side of ['home', 'away'] as const) {
      const team = side === 'home' ? homeActive : awayActive;
      const profile = side === 'home' ? homeProfile : awayProfile;
      const pressDrain = 1 + (profile.pressingFactor - 1) * 0.34;
      for (let i = 0; i < team.length; i++) {
        const p = team[i];
        if (!p.onPitch) continue;
        p.minutes += 1;
        const gkScale = p.position === 'GK' ? 0.35 : 1.0;
        const drain = 0.25 * p.readiness.fatigueDrainMultiplier * pressDrain * gkScale;
        p.condition = clamp(p.condition - drain, 15, 100);
      }
    }

    // 2. Minute injury checks (scaled by readiness.injuryRiskMultiplier & low condition)
    const baseInjuryProb = 0.00012;
    for (const side of ['home', 'away'] as const) {
      const team = side === 'home' ? homeActive : awayActive;
      const readinessCtx = side === 'home' ? homeReadiness : awayReadiness;
      for (let i = 0; i < team.length; i++) {
        const p = team[i];
        if (!p.onPitch || p.injured) continue;
        const condPenalty = p.condition < 72 ? 1.6 : 1.0;
        const prob = baseInjuryProb * p.readiness.injuryRiskMultiplier * condPenalty;
        if (rng.next() < prob) {
          const entry = rng.pick(INJURY_CATALOG);
          const rawDays = rng.int(entry.minDays, entry.maxDays);
          const days = Math.max(2, Math.round(rawDays * (1 - readinessCtx.medicalMitigation * 0.45)));
          p.condition = Math.max(20, p.condition - 24);
          p.injured = true;
          p.onPitch = false;
          injuries.push({ playerId: p.player.id, days, type: entry.type });
          stoppageEventsBudget += 1;
          addedMinutes = Math.min(7, 2 + Math.floor(stoppageEventsBudget / 2));
          pushEvent(minute, side, 'INJURY', 'key', {
            playerId: p.player.id,
            text: `Injury! ${p.player.shortName} picks up a ${entry.type}.`,
          });
          if (subsUsed[side] < 5) {
            performSubstitution(side, p, minute);
          }
          break;
        }
      }
    }

    // 3. Scoreline-aware tactical substitutions (58'..86')
    if (minute >= 58 && minute <= 86 && minute % 3 === 0) {
      for (const side of ['home', 'away'] as const) {
        if (subsUsed[side] >= 5) continue;
        const scoreDiff = side === 'home' ? homeGoals - awayGoals : awayGoals - homeGoals;
        const urgencySubProb = scoreDiff < 0 ? 0.46 : scoreDiff > 1 ? 0.34 : 0.36;
        if (rng.next() > urgencySubProb) continue;
        const team = side === 'home' ? homeActive : awayActive;
        const candidates = team
          .filter((p) => p.onPitch && p.position !== 'GK')
          .sort((a, b) => {
            const aScore =
              a.condition -
              a.yellowCards * 9 +
              (scoreDiff < 0 ? (a.depth < 0.48 ? -6 : 4) : scoreDiff === 1 && minute >= 72 ? (a.depth > 0.6 ? -6 : 4) : 0);
            const bScore =
              b.condition -
              b.yellowCards * 9 +
              (scoreDiff < 0 ? (b.depth < 0.48 ? -6 : 4) : scoreDiff === 1 && minute >= 72 ? (b.depth > 0.6 ? -6 : 4) : 0);
            return aScore - bScore;
          });
        if (candidates.length > 0 && (candidates[0].condition < 78 || minute >= 70)) {
          if (performSubstitution(side, candidates[0], minute)) {
            stoppageEventsBudget += 0.45;
            addedMinutes = Math.min(7, 2 + Math.floor(stoppageEventsBudget / 2));
          }
        }
      }
    }

    // 4. Midfield possession, passes, tackles, fouls & cards (with late game-state urgency)
    const homeScoreDiff = homeGoals - awayGoals;
    const gamePossTilt =
      minute >= 65 && homeScoreDiff < 0
        ? 0.03
        : minute >= 65 && homeScoreDiff > 0
          ? -0.025
          : 0;
    const midDiff = homeProfile.midControl - awayProfile.midControl;
    const homeShare = clamp(0.5 + midDiff * 0.022 + gamePossTilt + rng.gaussian(0, 0.035), 0.25, 0.75);
    const awayShare = 1 - homeShare;
    stats.home.possessionUnits += homeShare;
    stats.away.possessionUnits += awayShare;

    for (const side of ['home', 'away'] as const) {
      const ownProfile = side === 'home' ? homeProfile : awayProfile;
      const oppProfile = side === 'home' ? awayProfile : homeProfile;
      const ownTactic = side === 'home' ? homeSel.tactic : awaySel.tactic;
      const oppTactic = side === 'home' ? awaySel.tactic : homeSel.tactic;
      const ownTeam = side === 'home' ? homeActive : awayActive;
      const oppTeam = side === 'home' ? awayActive : homeActive;
      const share = side === 'home' ? homeShare : awayShare;
      const sideScoreDiff = side === 'home' ? homeScoreDiff : -homeScoreDiff;

      const gameTempoMult =
        minute >= 65 && sideScoreDiff < 0
          ? 1.09
          : minute >= 74 && sideScoreDiff === 1
            ? 0.9
            : 1.0;
      const tempoMult = (TEMPO_PASS_MULT[ownTactic.instructions.tempo] ?? 1.0) * gameTempoMult;
      const passAttempts = Math.max(
        2,
        Math.round(resCfg.passAttemptsPerMinBase * share * tempoMult + rng.gaussian(0, 1.2)),
      );
      const pressDisruption = (oppProfile.pressingFactor - 1.0) * 0.028;
      const compRate = clamp(ownProfile.passPrecision - pressDisruption, 0.58, 0.93);
      const passCompleted = Math.min(passAttempts, Math.round(passAttempts * compRate));

      stats[side].passesAttempted += passAttempts;
      stats[side].passesCompleted += passCompleted;

      // Distribute individual passes realistically across 3 players instead of dumping all on 1 player
      const chunks = Math.min(3, passAttempts);
      let remAtt = passAttempts;
      let remCmp = passCompleted;
      for (let c = 0; c < chunks; c++) {
        const takeAtt = c === chunks - 1 ? remAtt : Math.max(1, Math.round(remAtt / (chunks - c)));
        const takeCmp =
          c === chunks - 1
            ? remCmp
            : Math.min(takeAtt, Math.round(takeAtt * compRate));
        const passer = pickWeightedPlayer(
          ownTeam,
          (p) =>
            p.position === 'GK'
              ? 0.35
              : (p.depth >= 0.25 && p.depth <= 0.65 ? 1.35 : 0.9) * (0.6 + p.effPass * 0.06),
          rng,
        );
        if (passer) {
          passer.passesAttempted += takeAtt;
          passer.passesCompleted += takeCmp;
        }
        remAtt -= takeAtt;
        remCmp -= takeCmp;
      }

      // Open-play deflected crosses / blocked attacks generating realistic corners (~10/match)
      const widthCornerMult =
        ownTactic.instructions.width === 'WIDE'
          ? 1.18
          : ownTactic.instructions.width === 'FAIRLY_WIDE'
            ? 1.08
            : ownTactic.instructions.width === 'FAIRLY_NARROW'
              ? 0.88
              : 1.0;
      const cornerProb =
        resCfg.baseOpenPlayCornerProbPerMin *
        (0.55 + share * 0.9) *
        widthCornerMult *
        (minute >= 65 && sideScoreDiff < 0 ? 1.25 : 1.0);
      if (rng.next() < cornerProb) {
        stats[side].corners++;
        pushEvent(minute, side, 'CORNER', 'none', {
          text: `Corner kick for ${side === 'home' ? input.homeClub.shortName : input.awayClub.shortName}.`,
        });
      }

      // Defensive tackle / interception rolls
      if (rng.next() < 0.28 * oppProfile.pressingFactor) {
        const tackler = pickWeightedPlayer(
          oppTeam,
          (p) => (p.position === 'GK' ? 0.05 : p.effDefence * (p.depth < 0.65 ? 1.5 : 0.7)),
          rng,
        );
        if (tackler) {
          if (rng.next() < 0.62) {
            tackler.tacklesWon++;
            stats[side === 'home' ? 'away' : 'home'].tackles++;
          } else {
            tackler.interceptions++;
          }
        }
      }

      // Foul & disciplinary card rolls (with derby heat & chasing desperation)
      const tackleAgg =
        ownTactic.instructions.tacklingIntensity === 'GET_STUCK_IN'
          ? 1.25
          : ownTactic.instructions.tacklingIntensity === 'STAY_ON_FEET'
            ? 0.78
            : 1.0;
      const derbyMult = isDerby ? 1.14 : 1.0;
      const desperationMult = minute >= 72 && sideScoreDiff < 0 ? 1.12 : 1.0;
      const rainSlipMult = weather === 'RAIN' ? 1.08 : 1.0;
      const foulProb =
        resCfg.foulBaseProbPerMin *
        ownProfile.pressingFactor *
        tackleAgg *
        derbyMult *
        desperationMult *
        rainSlipMult;
      if (rng.next() < foulProb) {
        const fouler = pickWeightedPlayer(
          ownTeam,
          (p) => {
            if (p.position === 'GK') return 0.02;
            const cautionScale = p.yellowCards > 0 ? 0.36 : 1.0;
            return (p.effAggression * 0.12 + (p.depth < 0.65 ? 1.2 : 0.7)) * cautionScale;
          },
          rng,
        );
        if (fouler) {
          fouler.foulsCommitted++;
          stats[side].fouls++;
          const cardRoll = rng.next();
          const cardThreshold =
            resCfg.yellowCardPerFoulProb *
            tackleAgg *
            (isDerby ? 1.15 : 1.0) *
            (fouler.yellowCards > 0 ? 0.38 : 1.0);
          if (cardRoll < cardThreshold) {
            fouler.yellowCards++;
            stats[side].yellowCards++;
            pushEvent(minute, side, 'YELLOW_CARD', 'extended', {
              playerId: fouler.player.id,
              text: `Yellow card shown to ${fouler.player.shortName}.`,
            });
            if (fouler.yellowCards >= 2) {
              fouler.redCard = true;
              fouler.onPitch = false;
              stats[side].redCards++;
              stoppageEventsBudget += 0.8;
              addedMinutes = Math.min(7, 2 + Math.floor(stoppageEventsBudget / 2));
              pushEvent(minute, side, 'RED_CARD', 'key', {
                playerId: fouler.player.id,
                text: `Second yellow! ${fouler.player.shortName} is sent off.`,
              });
            }
          } else if (cardRoll > resCfg.straightRedThreshold) {
            fouler.redCard = true;
            fouler.onPitch = false;
            stats[side].redCards++;
            stoppageEventsBudget += 1.0;
            addedMinutes = Math.min(7, 2 + Math.floor(stoppageEventsBudget / 2));
            pushEvent(minute, side, 'RED_CARD', 'key', {
              playerId: fouler.player.id,
              text: `Straight red card! ${fouler.player.shortName} is dismissed.`,
            });
          }
        }
      }

      // Dynamic offside check driven by opponent defensive line & attacker pace
      const oppLineOffsideMult =
        oppTactic.instructions.defensiveLine === 'MUCH_HIGHER'
          ? 1.45
          : oppTactic.instructions.defensiveLine === 'HIGHER'
            ? 1.2
            : oppTactic.instructions.defensiveLine === 'LOWER'
              ? 0.72
              : oppTactic.instructions.defensiveLine === 'MUCH_LOWER'
                ? 0.55
                : 1.0;
      const offsideProb =
        resCfg.baseOffsideProbPerMin *
        oppLineOffsideMult *
        clamp(1 + (ownProfile.attackPace - oppProfile.defPace) * 0.04, 0.75, 1.35);
      if (rng.next() < offsideProb) {
        stats[side].offsides++;
        const flagged = pickWeightedPlayer(
          ownTeam,
          (p) => (p.position === 'GK' ? 0 : Math.max(0.05, p.depth - 0.35)),
          rng,
        );
        if (flagged) {
          pushEvent(minute, side, 'OFFSIDE', 'none', {
            playerId: flagged.player.id,
            text: `Flag up! ${flagged.player.shortName} caught offside.`,
          });
        }
      }
    }

    // 5. Attack & shot generation for both sides (with game-state urgency)
    for (const side of ['home', 'away'] as const) {
      const oppSide: MatchSide = side === 'home' ? 'away' : 'home';
      const ownProfile = side === 'home' ? homeProfile : awayProfile;
      const oppProfile = side === 'home' ? awayProfile : homeProfile;
      const ownTactic = side === 'home' ? homeSel.tactic : awaySel.tactic;
      const oppTactic = side === 'home' ? awaySel.tactic : homeSel.tactic;
      const ownReadiness = side === 'home' ? homeReadiness : awayReadiness;
      const ownTeam = side === 'home' ? homeActive : awayActive;
      const oppTeam = side === 'home' ? awayActive : homeActive;
      const oppGk = oppTeam.find((p) => p.onPitch && p.position === 'GK') ?? oppTeam.find((p) => p.onPitch);

      const sideScoreDiff = side === 'home' ? homeGoals - awayGoals : awayGoals - homeGoals;
      const ownAttComposite = ownProfile.attackCreation * 0.55 + ownProfile.finishingQuality * 0.45;
      const oppDefComposite = oppProfile.defSolidity * 0.78 + oppProfile.gkQuality * 0.22;
      const attGap = ownAttComposite - oppDefComposite;
      const mGap = ownProfile.midControl - oppProfile.midControl;
      const homeBoost = (ownReadiness.homeAdvantageMultiplier - 1.0) * resCfg.homeAdvantageScale;

      const mentShot =
        (MENTALITY_SHOT_OFFSET[ownTactic.mentality] ?? 0) +
        (minute >= 62 && sideScoreDiff < 0 ? 0.14 : minute >= 74 && sideScoreDiff === 1 ? -0.11 : 0);
      const oppMentDef =
        (MENTALITY_DEF_EXPOSURE[oppTactic.mentality] ?? 0) +
        (minute >= 62 && sideScoreDiff > 0 ? 0.1 : minute >= 74 && sideScoreDiff < 0 ? -0.07 : 0);

      // High line exposed by pacy attackers
      const highLineFactor =
        oppTactic.instructions.defensiveLine === 'MUCH_HIGHER'
          ? 0.045
          : oppTactic.instructions.defensiveLine === 'HIGHER'
            ? 0.025
            : oppTactic.instructions.defensiveLine === 'LOWER'
              ? -0.02
              : 0;
      const paceBonus = clamp((ownProfile.attackPace - oppProfile.defPace) * highLineFactor, -0.08, 0.14);

      const shotProb =
        resCfg.shotBaseProbPerMin *
        Math.exp(
          clamp(
            resCfg.attGapSlope * attGap +
              resCfg.midGapSlope * mGap +
              homeBoost +
              mentShot +
              oppMentDef +
              paceBonus,
            -1.3,
            1.15,
          ),
        );

      if (rng.next() < shotProb) {
        const isSetPiece = rng.next() < 0.14 + Math.max(0, ownReadiness.setPieceBonus) * 0.3;
        if (isSetPiece && rng.next() < 0.65) {
          stats[side].corners++;
          pushEvent(minute, side, 'CORNER', 'none', {
            text: `Corner kick for ${side === 'home' ? input.homeClub.shortName : input.awayClub.shortName}.`,
          });
        }

        const chanceRoll = rng.next();
        const bigChanceThreshold = clamp(0.14 + attGap * 0.012 + (ownProfile.attackPace - oppProfile.defPace) * 0.008, 0.07, 0.26);
        const longShotBias =
          ownTactic.instructions.boxApproach === 'SHOOT_ON_SIGHT'
            ? 0.08
            : ownTactic.instructions.boxApproach === 'WORK_BALL_INTO_BOX'
              ? -0.08
              : 0;

        let xg = 0.09;
        let isPenalty = false;
        let isBigChance = false;
        let isLongShot = false;

        if (chanceRoll < 0.016) {
          isPenalty = true;
          isBigChance = true;
          xg = 0.77;
        } else if (chanceRoll < 0.016 + bigChanceThreshold) {
          isBigChance = true;
          xg = rng.float(0.24, 0.44);
        } else if (chanceRoll < 0.65 - longShotBias) {
          xg = rng.float(0.055, 0.145);
        } else {
          isLongShot = true;
          xg = rng.float(0.015, 0.045);
        }

        xg = clamp(xg * clamp(1 + attGap * 0.03 + ownReadiness.setPieceBonus * 0.35, 0.72, 1.34), 0.012, 0.88);
        const roundedXg = round2(xg);

        const shooter = isPenalty
          ? pickWeightedPlayer(ownTeam, (p) => (p.position === 'GK' ? 0 : Math.pow(p.effPenalty, 2)), rng)
          : pickWeightedPlayer(
              ownTeam,
              (p) =>
                p.position === 'GK'
                  ? 0
                  : Math.max(0.05, (p.depth - 0.15) * (isSetPiece ? p.effAerial : p.effFinish + p.effAttack * 0.5)),
              rng,
            );

        if (!shooter) continue;

        const assister =
          !isPenalty && rng.next() < 0.78
            ? pickWeightedPlayer(
                ownTeam,
                (p) =>
                  p.player.id === shooter.player.id || p.position === 'GK'
                    ? 0
                    : (isSetPiece ? p.effSetPiece : p.effPass) * (0.5 + p.depth),
                rng,
              )
            : null;

        stats[side].shots++;
        stats[side].xg = round2(stats[side].xg + roundedXg);
        if (isBigChance) {
          stats[side].bigChances++;
          if (assister) assister.bigChancesCreated++;
        }
        if (isPenalty) {
          pushEvent(minute, side, 'PENALTY_AWARDED', 'key', {
            playerId: shooter.player.id,
            xg: roundedXg,
            text: `Penalty awarded! ${shooter.player.shortName} steps up.`,
          });
        }

        const finisherEdge = (shooter.effFinish - 12) * 0.021 - (oppProfile.gkQuality - 12) * 0.023;
        const penEdge = isPenalty ? (shooter.effPenalty - 12) * 0.012 - (oppProfile.gkQuality - 12) * 0.014 : 0;
        const goalProb = clamp(xg * clamp(1 + finisherEdge + penEdge, 0.65, 1.4), 0.008, 0.92);

        const outcomeRoll = rng.next();
        if (outcomeRoll < goalProb) {
          stats[side].shotsOnTarget++;
          shooter.shotsOnTarget++;
          const isOwnGoal =
            !isPenalty && !isLongShot && rng.next() < resCfg.ownGoalOnBoxShotProb;
          const unluckyDef = isOwnGoal
            ? pickWeightedPlayer(
                oppTeam,
                (p) => (p.onPitch && isDefensiveBackPos(p.position) && p.position !== 'GK' ? 1.5 : 0.1),
                rng,
              )
            : null;

          if (side === 'home') {
            homeGoals++;
            homeMomentum = clamp(homeMomentum + 22, -100, 100);
          } else {
            awayGoals++;
            homeMomentum = clamp(homeMomentum - 22, -100, 100);
          }
          stoppageEventsBudget += 0.65;
          addedMinutes = Math.min(7, 2 + Math.floor(stoppageEventsBudget / 2));

          for (let d = 0; d < oppTeam.length; d++) {
            if (oppTeam[d].onPitch && isDefensiveBackPos(oppTeam[d].position)) {
              oppTeam[d].goalsConceded++;
            }
          }

          if (isOwnGoal && unluckyDef) {
            unluckyDef.ownGoals++;
            pushEvent(minute, side, 'OWN_GOAL', 'key', {
              playerId: unluckyDef.player.id,
              xg: roundedXg,
              text: `OWN GOAL! Unfortunate deflection off ${unluckyDef.player.shortName} (${homeGoals}-${awayGoals}).`,
            });
          } else {
            shooter.goals++;
            if (assister) assister.assists++;
            pushEvent(minute, side, 'GOAL', 'key', {
              playerId: shooter.player.id,
              secondaryPlayerId: assister?.player.id,
              xg: roundedXg,
              text: assister
                ? `GOAL! ${shooter.player.shortName} finishes after a pass from ${assister.player.shortName} (${homeGoals}-${awayGoals}).`
                : `GOAL! ${shooter.player.shortName} finds the net (${homeGoals}-${awayGoals}).`,
            });
          }
        } else {
          const onTargetRate = isPenalty ? 0.85 : isLongShot ? 0.25 : 0.34;
          const onTargetProb = clamp(onTargetRate + (shooter.effFinish - 12) * 0.012, 0.16, 0.9);
          if (rng.next() < onTargetProb) {
            stats[side].shotsOnTarget++;
            shooter.shotsOnTarget++;
            if (oppGk) oppGk.saves++;
            stats[oppSide].saves++;
            if (isPenalty) {
              shooter.penaltiesMissed++;
              pushEvent(minute, side, 'PENALTY_MISSED', 'key', {
                playerId: shooter.player.id,
                xg: roundedXg,
                text: `Penalty saved! ${oppGk?.player.shortName ?? 'Keeper'} denies ${shooter.player.shortName}.`,
              });
            } else {
              if (isBigChance) shooter.bigChancesMissed++;
              pushEvent(minute, oppSide, 'SAVE', isBigChance ? 'key' : 'extended', {
                playerId: oppGk?.player.id,
                secondaryPlayerId: shooter.player.id,
                xg: roundedXg,
                text: `Save by ${oppGk?.player.shortName ?? 'the keeper'} from ${shooter.player.shortName}'s effort.`,
              });
            }
          } else {
            if (isPenalty) {
              shooter.penaltiesMissed++;
              pushEvent(minute, side, 'PENALTY_MISSED', 'key', {
                playerId: shooter.player.id,
                xg: roundedXg,
                text: `Penalty missed! ${shooter.player.shortName} fires wide.`,
              });
            } else if (rng.next() < 0.08) {
              pushEvent(minute, side, 'WOODWORK', 'key', {
                playerId: shooter.player.id,
                xg: roundedXg,
                text: `${shooter.player.shortName} rattles the woodwork!`,
              });
            } else {
              if (isBigChance) shooter.bigChancesMissed++;
              pushEvent(minute, side, 'SHOT_OFF_TARGET', 'none', {
                playerId: shooter.player.id,
                xg: roundedXg,
                text: `${shooter.player.shortName} fires off target.`,
              });
            }
            if (rng.next() < resCfg.cornerOnOffTargetProb) {
              stats[side].corners++;
            }
          }
          homeMomentum = clamp(homeMomentum + (side === 'home' ? 5 : -5), -100, 100);
        }
      }
    }

    if (minute === 45) {
      pushEvent(45, 'neutral', 'HALF_TIME', 'none', {
        text: `Half-time: ${input.homeClub.shortName} ${homeGoals}-${awayGoals} ${input.awayClub.shortName}.`,
      });
    }

    homeMomentum = homeMomentum * 0.94 + (homeShare - 0.5) * 18;
    momentumTimeline.push({ minute: Math.min(90, minute), homeMomentum: round1(clamp(homeMomentum, -100, 100)) });
  }

  pushEvent(90, 'neutral', 'FULL_TIME', 'none', {
    text: `Full-time: ${input.homeClub.shortName} ${homeGoals}-${awayGoals} ${input.awayClub.shortName}.`,
  }, addedMinutes);

  const totalPoss = stats.home.possessionUnits + stats.away.possessionUnits;
  const homePossPct = totalPoss > 0 ? round1((stats.home.possessionUnits / totalPoss) * 100) : 50;
  const awayPossPct = round1(100 - homePossPct);

  const formatStats = (side: MatchSide, possPct: number): TeamMatchStats => {
    const s = stats[side];
    return {
      possession: possPct,
      shots: s.shots,
      shotsOnTarget: s.shotsOnTarget,
      bigChances: s.bigChances,
      xg: round2(s.xg),
      passesAttempted: s.passesAttempted,
      passesCompleted: s.passesCompleted,
      passAccuracy: s.passesAttempted > 0 ? round1((s.passesCompleted / s.passesAttempted) * 100) : 0,
      tackles: s.tackles,
      fouls: s.fouls,
      corners: s.corners,
      saves: s.saves,
      yellowCards: s.yellowCards,
      redCards: s.redCards,
      offsides: s.offsides,
    };
  };

  const playerRatings: Record<string, number> = {};
  const fatigueDelta: Record<string, number> = {};
  const playerStats: Record<string, MatchPlayerSummary> = {};

  for (let i = 0; i < participants.length; i++) {
    const p = participants[i];
    const tg = p.side === 'home' ? homeGoals : awayGoals;
    const og = p.side === 'home' ? awayGoals : homeGoals;
    const rating = computePlayerRating(p, tg, og);
    playerRatings[p.player.id] = rating;
    fatigueDelta[p.player.id] = round1(Math.max(0, p.initialCondition - p.condition));
    playerStats[p.player.id] = {
      minutes: Math.max(1, Math.round(p.minutes)),
      goals: p.goals,
      assists: p.assists,
      yellowCards: p.yellowCards,
      redCards: p.redCard ? 1 : 0,
      rating,
    };
  }

  return {
    fixtureId: input.fixtureId,
    homeClubId: input.homeClub.id,
    awayClubId: input.awayClub.id,
    homeGoals,
    awayGoals,
    stats: {
      home: formatStats('home', homePossPct),
      away: formatStats('away', awayPossPct),
    },
    playerRatings,
    events,
    momentumTimeline,
    injuries,
    fatigueDelta,
    playerStats,
  };
}
