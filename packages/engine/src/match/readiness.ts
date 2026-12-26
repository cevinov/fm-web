import type { SeededRng } from '../prng.js';
import type { Club, Player, PositionCode } from '../types/domain.js';
import type {
  MatchReadinessContext,
  PlayerMatchReadiness,
  ReadinessOptions,
} from '../types/match.js';
import type {
  PlayerRoleId,
  PressingIntensity,
  Tactic,
  TacticSlot,
  TempoLevel,
} from '../types/tactics.js';
import { computeRoleSuitability } from '../tactics/roles.js';

const PRESSING_FATIGUE_OFFSET: Record<PressingIntensity, number> = {
  MUCH_LESS_OFTEN: -0.1,
  LESS_OFTEN: -0.05,
  STANDARD: 0,
  MORE_OFTEN: 0.08,
  MUCH_MORE_OFTEN: 0.16,
};

const TEMPO_FATIGUE_OFFSET: Record<TempoLevel, number> = {
  MUCH_LOWER: -0.06,
  LOWER: -0.03,
  STANDARD: 0,
  HIGHER: 0.06,
  MUCH_HIGHER: 0.12,
};

interface KnockPenaltyProfile {
  physical: number;
  technical: number;
  mental: number;
  gk: number;
  injury: number;
  fatigue: number;
}

const KNOCK_PROFILES: Record<0 | 1 | 2, KnockPenaltyProfile> = {
  0: { physical: 1.0, technical: 1.0, mental: 1.0, gk: 1.0, injury: 1.0, fatigue: 1.0 },
  1: { physical: 0.88, technical: 0.94, mental: 0.95, gk: 0.91, injury: 1.85, fatigue: 1.25 },
  2: { physical: 0.72, technical: 0.84, mental: 0.88, gk: 0.78, injury: 3.1, fatigue: 1.5 },
};

function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function computePositionalMultiplier(familiarity: number, assignedPosition: PositionCode, primaryPosition: PositionCode): number {
  let mult: number;
  if (familiarity >= 18) {
    mult = 0.985 + ((familiarity - 18) / 2) * 0.015;
  } else if (familiarity >= 14) {
    mult = 0.93 + ((familiarity - 14) / 4) * 0.055;
  } else if (familiarity >= 9) {
    mult = 0.83 + ((familiarity - 9) / 5) * 0.1;
  } else {
    mult = 0.58 + (familiarity / 9) * 0.25;
  }

  // Outfield player forced in goal or goalkeeper played outfield suffers heavy positional penalty
  if (assignedPosition === 'GK' && familiarity < 10) {
    mult *= 0.78;
  } else if (assignedPosition !== 'GK' && primaryPosition === 'GK' && familiarity < 10) {
    mult *= 0.82;
  }

  return clampNumber(mult, 0.45, 1.0, 0.75);
}

function computeConditionFactor(condition: number): number {
  if (condition >= 95) {
    return 1.0 + ((condition - 95) / 5) * 0.02;
  }
  if (condition >= 85) {
    return 0.94 + ((condition - 85) / 10) * 0.06;
  }
  // Steep non-linear drop below 85% condition
  const deficit = 85 - condition;
  const raw = 0.94 - 0.011 * deficit - 0.00025 * deficit * deficit;
  return Math.max(0.35, raw);
}

function computeSharpnessFactor(effectiveSharpness: number): number {
  if (effectiveSharpness >= 80) {
    return 0.985 + ((effectiveSharpness - 80) / 20) * 0.035;
  }
  return 0.985 - ((80 - effectiveSharpness) / 80) * 0.24;
}

function resolveRecentForm(player: Player): number {
  const hasValidForm = Number.isFinite(player.form) && player.form > 0;
  const last5 = (player.recentRatings ?? []).slice(-5).filter((r) => Number.isFinite(r));
  if (last5.length > 0) {
    const last5Avg = clampNumber(
      last5.reduce((sum, r) => sum + r, 0) / last5.length,
      4.0,
      10.0,
      6.85,
    );
    if (hasValidForm) {
      return clampNumber(last5Avg * 0.6 + player.form * 0.4, 4.0, 10.0, 6.85);
    }
    return last5Avg;
  }
  if (hasValidForm) {
    return clampNumber(player.form, 4.0, 10.0, 6.85);
  }
  return 6.85;
}

/**
 * Computes the shared holistic pre-match / live MatchReadinessContext consumed by both
 * the 22-agent 2D engine and the fast background AI match resolver.
 */
export function computeMatchReadiness(
  club: Club,
  lineup: Player[],
  tactic: Tactic,
  options: ReadinessOptions,
  rng: SeededRng,
): MatchReadinessContext {
  const trainingFac = clampNumber(club.facilities.training, 1, 20, 10);
  const medicalFac = clampNumber(club.facilities.medical, 1, 20, 10);
  const coachingStaff = clampNumber(club.staffSummary.coaching, 1, 20, 10);
  const tacticalPrepStaff = clampNumber(club.staffSummary.tacticalPrep, 1, 20, 10);
  const medicalStaff = clampNumber(club.staffSummary.medical, 1, 20, 10);
  const sportsScienceStaff = clampNumber(club.staffSummary.sportsScience, 1, 20, 10);

  const clubCohesion = clampNumber(club.tacticalCohesion ?? 72, 0, 100, 72);
  const tacticFamiliarity = clampNumber(tactic.familiarity, 0, 100, 75);

  const coachNorm = (coachingStaff - 10) / 10;
  const tacPrepNorm = (tacticalPrepStaff - 10) / 10;
  const famDelta = (tacticFamiliarity - 75) / 100;

  const tacticalPrepBonus = round4(
    clampNumber(tacPrepNorm * 0.055 + coachNorm * 0.025 + famDelta * 0.04, -0.1, 0.12, 0),
  );
  const setPieceBonus = round4(
    clampNumber((coachNorm * 0.6 + tacPrepNorm * 0.4) * 0.08 + ((clubCohesion - 72) / 100) * 0.02, -0.09, 0.1, 0),
  );

  const cohesionScore = clubCohesion * 0.55 + tacticFamiliarity * 0.45;
  const cohesionMultiplier = round4(
    clampNumber(1.0 + ((cohesionScore - 75) / 100) * 0.22, 0.85, 1.07, 1.0),
  );

  const attendanceRatio = clampNumber(options.attendanceRatio ?? 0.85, 0, 1, 0.85);
  const homeAdvantageMultiplier = options.isHome
    ? round4(
        1.0 +
          (0.032 + attendanceRatio * 0.022) +
          (options.isDerby ? 0.012 : 0) +
          (options.isBigMatch ? 0.006 : 0),
      )
    : round4(1.0 - (options.isDerby ? 0.008 * attendanceRatio : 0));

  // Medical mitigation [0.02..0.40]: higher medical facilities/staff & sports science cut injury & fatigue rates
  const medicalComposite = medicalFac * 0.35 + medicalStaff * 0.4 + sportsScienceStaff * 0.25;
  const medicalMitigation = round4(
    clampNumber(0.02 + ((medicalComposite - 1) / 19) * 0.38, 0.02, 0.4, 0.2),
  );
  const medicalRiskFactor = (1 - medicalMitigation) / 0.8;
  const medicalFatigueFactor = (1 - medicalMitigation * 0.65) / 0.87;

  const weather = options.weather ?? 'CLEAR';
  const weatherTechFactor = weather === 'RAIN' ? 0.975 : weather === 'WINDY' ? 0.985 : 1.0;
  const weatherGkFactor = weather === 'RAIN' ? 0.98 : weather === 'WINDY' ? 0.978 : 1.0;
  const weatherInjuryFactor = weather === 'RAIN' ? 1.08 : weather === 'WINDY' ? 1.02 : 1.0;

  const pressingOffset = PRESSING_FATIGUE_OFFSET[tactic.instructions.pressingIntensity] ?? 0;
  const tempoOffset = TEMPO_FATIGUE_OFFSET[tactic.instructions.tempo] ?? 0;
  const tacticalFatigueFactor = 1.0 + pressingOffset + tempoOffset;

  const staffMentalMod = coachNorm * 0.025 + tacPrepNorm * 0.025;
  const staffTechMod = coachNorm * 0.025 + tacPrepNorm * 0.015;
  const cohesionPlayerMod = (cohesionMultiplier - 1.0) * 0.65;
  const homePlayerMod = (homeAdvantageMultiplier - 1.0) * 0.5;

  const facilitySharpFloor = (trainingFac - 10) * 0.6;
  const trainingPhysBonus = ((trainingFac - 10) / 10) * 0.03;

  const slotByPlayerId = new Map<string, TacticSlot>();
  for (const slot of tactic.slots) {
    if (slot.playerId && !slotByPlayerId.has(slot.playerId)) {
      slotByPlayerId.set(slot.playerId, slot);
    }
  }

  const players: PlayerMatchReadiness[] = lineup.map((player, idx) => {
    const slot = slotByPlayerId.get(player.id) ?? tactic.slots[idx];
    const assignedPosition: PositionCode = slot?.position ?? player.primaryPosition;
    const assignedRole: PlayerRoleId =
      slot?.role ?? (assignedPosition === 'GK' ? 'SWEEPER_KEEPER' : 'CENTRAL_DEFENDER');
    const slotIndex = slot?.slotIndex ?? idx;

    const positionalFamiliarity = clampNumber(player.positions[assignedPosition] ?? 1, 0, 20, 1);
    const positionalMultiplier = round4(
      computePositionalMultiplier(positionalFamiliarity, assignedPosition, player.primaryPosition),
    );

    const roleSuitability = computeRoleSuitability(player, assignedRole);
    const roleDelta = (roleSuitability - 11.5) / 8.5;
    const roleTechMod = clampNumber(roleDelta * 0.045, -0.045, 0.045, 0);
    const roleMentalMod = clampNumber(roleDelta * 0.035, -0.035, 0.035, 0);

    const condition = clampNumber(player.condition, 0, 100, 90);
    const fatigue = clampNumber(player.fatigue, 0, 100, 0);
    const condFactor = computeConditionFactor(condition);
    const fatiguePenalty = Math.max(0, fatigue - 20) * 0.0018;

    const condPhys = condFactor * (1 - fatiguePenalty);
    const condMental = 1.0 - (1.0 - condFactor) * 0.55 - fatiguePenalty * 0.7;
    const condTech = 1.0 - (1.0 - condFactor) * 0.48 - fatiguePenalty * 0.5;
    const condGk = 1.0 - (1.0 - condFactor) * 0.45 - fatiguePenalty * 0.5;

    const rawSharpness = clampNumber(player.sharpness, 0, 100, 78);
    const effectiveSharpness = clampNumber(rawSharpness + facilitySharpFloor, 0, 100, 78);
    const sharpFactor = computeSharpnessFactor(effectiveSharpness);

    const knockSeverity: 0 | 1 | 2 =
      player.knockSeverity === 2 ? 2 : player.knockSeverity === 1 ? 1 : 0;
    const knock = KNOCK_PROFILES[knockSeverity];

    const morale = clampNumber(player.morale, 0, 100, 70);
    const happiness = clampNumber(player.happiness ?? morale, 0, 100, morale);
    const psychScore = morale * 0.72 + happiness * 0.28;
    const psychDelta = (psychScore - 70) / 100;
    const psychMentalMod = psychDelta < 0 ? psychDelta * 0.28 : psychDelta * 0.22;
    const psychTechMod = psychDelta < 0 ? psychDelta * 0.2 : psychDelta * 0.14;
    const psychPhysMod = psychDelta < 0 ? psychDelta * 0.14 : psychDelta * 0.09;

    const formVal = resolveRecentForm(player);
    const formDelta = formVal - 6.85;
    const formTechMod = clampNumber(formDelta * 0.048, -0.08, 0.08, 0);
    const formMentalMod = clampNumber(formDelta * 0.042, -0.075, 0.075, 0);
    const formPhysMod = clampNumber(formDelta * 0.016, -0.03, 0.03, 0);

    // Always draw the exact same 2 RNG values per player so RNG streams remain aligned
    const consistency = clampNumber(player.hidden.consistency, 1, 20, 12);
    const consistencySigma = Math.max(0.002, ((20 - consistency) / 19) * 0.055);
    const consistencyRoll = clampNumber(rng.gaussian(0, consistencySigma), -0.1, 0.08, 0);

    const importantMatches = clampNumber(player.hidden.importantMatches, 1, 20, 12);
    const bigMatchJitter = rng.gaussian(0, 0.012);
    const stageWeight =
      options.isBigMatch && options.isDerby
        ? 1.25
        : options.isBigMatch
          ? 1.0
          : options.isDerby
            ? 0.85
            : 0;
    const impMod =
      stageWeight > 0
        ? clampNumber(
            ((importantMatches - 10) / 10) * 0.052 * stageWeight + bigMatchJitter * stageWeight,
            -0.08,
            0.08,
            0,
          )
        : 0;

    const posTechFactor = 0.15 + 0.85 * positionalMultiplier;
    const posPhysFactor = 0.75 + 0.25 * positionalMultiplier;

    const technicalMultiplier = round4(
      clampNumber(
        posTechFactor *
          condTech *
          sharpFactor *
          knock.technical *
          weatherTechFactor *
          (1 +
            roleTechMod +
            psychTechMod +
            formTechMod +
            consistencyRoll +
            impMod * 0.7 +
            staffTechMod +
            cohesionPlayerMod +
            homePlayerMod * 0.6),
        0.35,
        1.3,
        1.0,
      ),
    );

    const mentalMultiplier = round4(
      clampNumber(
        positionalMultiplier *
          condMental *
          (0.3 + 0.7 * sharpFactor) *
          knock.mental *
          (1 +
            roleMentalMod +
            psychMentalMod +
            formMentalMod +
            consistencyRoll * 0.9 +
            impMod +
            staffMentalMod +
            cohesionPlayerMod +
            homePlayerMod),
        0.35,
        1.3,
        1.0,
      ),
    );

    const physicalMultiplier = round4(
      clampNumber(
        posPhysFactor *
          condPhys *
          (0.72 + 0.28 * sharpFactor) *
          knock.physical *
          (1 +
            trainingPhysBonus +
            psychPhysMod +
            formPhysMod +
            consistencyRoll * 0.25 +
            homePlayerMod * 0.4),
        0.3,
        1.25,
        1.0,
      ),
    );

    const gkMultiplier = round4(
      clampNumber(
        positionalMultiplier *
          condGk *
          (0.25 + 0.75 * sharpFactor) *
          knock.gk *
          weatherGkFactor *
          (1 +
            roleTechMod +
            psychTechMod +
            formTechMod +
            consistencyRoll * 0.85 +
            impMod +
            staffTechMod +
            cohesionPlayerMod * 0.5 +
            homePlayerMod * 0.5),
        0.3,
        1.3,
        1.0,
      ),
    );

    const injuryProneness = clampNumber(player.hidden.injuryProneness, 1, 20, 8);
    const pronenessFactor = 0.6 + (injuryProneness / 20) * 0.85;
    const condRisk =
      condition >= 90
        ? 0.95 + ((100 - condition) / 10) * 0.05
        : condition >= 85
          ? 1.0 + ((90 - condition) / 5) * 0.12
          : 1.12 + ((85 - condition) / 15) * 0.95;
    const fatigueRisk = 1.0 + Math.max(0, fatigue - 15) * 0.009;
    const safeAge = clampNumber(player.age, 15, 45, 24);
    const ageRisk = 1.0 + Math.max(0, safeAge - 30) * 0.035;
    const natFit = clampNumber(player.physical.naturalFitness, 1, 20, 10);
    const natFitRisk = 1.0 - ((natFit - 10) / 10) * 0.12;
    const knockOverrideRisk = knockSeverity === 1 && player.playThroughKnock ? 2.5 : 1.0;

    const injuryRiskMultiplier = round4(
      clampNumber(
        pronenessFactor *
          condRisk *
          fatigueRisk *
          ageRisk *
          natFitRisk *
          knock.injury *
          knockOverrideRisk *
          medicalRiskFactor *
          weatherInjuryFactor,
        0.3,
        12.0,
        1.0,
      ),
    );

    const stamina = clampNumber(player.physical.stamina, 1, 20, 10);
    const staminaDrainFactor = 1.22 - (stamina / 20) * 0.42;
    const natFitDrainFactor = 1.08 - (natFit / 20) * 0.16;
    const sharpDrainFactor = 1.0 + Math.max(0, 70 - effectiveSharpness) * 0.0045;

    const fatigueDrainMultiplier = round4(
      clampNumber(
        staminaDrainFactor *
          natFitDrainFactor *
          sharpDrainFactor *
          knock.fatigue *
          medicalFatigueFactor *
          tacticalFatigueFactor,
        0.5,
        2.5,
        1.0,
      ),
    );

    const perfComposite =
      assignedPosition === 'GK'
        ? gkMultiplier * 0.48 + mentalMultiplier * 0.3 + physicalMultiplier * 0.12 + technicalMultiplier * 0.1
        : technicalMultiplier * 0.33 + mentalMultiplier * 0.34 + physicalMultiplier * 0.33;
    const overallReadiness = round2(
      clampNumber(((perfComposite - 0.35) / 0.78) * 100, 0, 100, 50),
    );

    return {
      playerId: player.id,
      slotIndex,
      assignedPosition,
      positionalFamiliarity,
      positionalMultiplier,
      technicalMultiplier,
      mentalMultiplier,
      physicalMultiplier,
      gkMultiplier,
      injuryRiskMultiplier,
      fatigueDrainMultiplier,
      overallReadiness,
    };
  });

  const avgPlayerReadiness =
    players.length > 0
      ? players.reduce((sum, p) => sum + p.overallReadiness, 0) / players.length
      : 50;
  const contextOffset =
    (cohesionMultiplier - 1.0) * 35 +
    tacticalPrepBonus * 45 +
    (homeAdvantageMultiplier - 1.0) * 30;
  const teamReadinessScore = round2(
    clampNumber(avgPlayerReadiness + contextOffset, 0, 100, 50),
  );

  return {
    clubId: club.id,
    isHome: options.isHome,
    teamReadinessScore,
    tacticalPrepBonus,
    setPieceBonus,
    cohesionMultiplier,
    homeAdvantageMultiplier,
    medicalMitigation,
    players,
  };
}

/**
 * Scales a player's 1..20 base attribute by the category readiness multiplier,
 * bounded to [1, 22] and safe against non-finite inputs.
 */
export function computeEffectiveAttribute(
  base: number,
  readiness: PlayerMatchReadiness,
  category: 'technical' | 'mental' | 'physical' | 'gk',
): number {
  const safeBase = Number.isFinite(base) ? base : 10;
  const mult =
    category === 'technical'
      ? readiness.technicalMultiplier
      : category === 'mental'
        ? readiness.mentalMultiplier
        : category === 'physical'
          ? readiness.physicalMultiplier
          : readiness.gkMultiplier;
  const safeMult = Number.isFinite(mult) ? mult : 1;
  return clampNumber(Number((safeBase * safeMult).toFixed(3)), 1, 22, 10);
}
