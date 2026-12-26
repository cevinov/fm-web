import { clampAttr } from '../prng.js';
import { computeCoachingMatrix, getDefaultCoachingAssignments } from '../staff/staff-manager.js';
import type {
  Club,
  Player,
  PositionCode,
  WorldSnapshot,
} from '../types/domain.js';
import type {
  ClubTrainingPlan,
  CoachingCategory,
  DevelopmentLogEntry,
  PlayerFocusArea,
  TrainingFocus,
  TrainingIntensity,
} from '../types/m3.js';

export const DEFAULT_CLUB_TRAINING_PLAN: Omit<ClubTrainingPlan, 'clubId' | 'updatedDate'> = {
  focus: 'BALANCED',
  intensity: 'NORMAL',
};

const INTENSITY_MULTIPLIERS: Record<
  TrainingIntensity,
  { xp: number; fatigue: number; injuryRisk: number }
> = {
  LIGHT: { xp: 0.75, fatigue: 0.7, injuryRisk: 0.65 },
  NORMAL: { xp: 1.0, fatigue: 1.0, injuryRisk: 1.0 },
  HEAVY: { xp: 1.35, fatigue: 1.45, injuryRisk: 1.55 },
};

type AttrGroupName = 'technical' | 'mental' | 'physical' | 'goalkeeping';

interface AttrRef {
  group: AttrGroupName;
  key: string;
  label: string;
}

const FOCUS_ATTR_MAP: Record<TrainingFocus, readonly AttrRef[]> = {
  BALANCED: [
    { group: 'technical', key: 'firstTouch', label: 'First Touch' },
    { group: 'technical', key: 'passing', label: 'Passing' },
    { group: 'mental', key: 'decisions', label: 'Decisions' },
    { group: 'mental', key: 'composure', label: 'Composure' },
    { group: 'physical', key: 'stamina', label: 'Stamina' },
    { group: 'technical', key: 'technique', label: 'Technique' },
  ],
  ATTACKING: [
    { group: 'technical', key: 'finishing', label: 'Finishing' },
    { group: 'technical', key: 'dribbling', label: 'Dribbling' },
    { group: 'technical', key: 'firstTouch', label: 'First Touch' },
    { group: 'mental', key: 'offTheBall', label: 'Off The Ball' },
    { group: 'mental', key: 'composure', label: 'Composure' },
    { group: 'technical', key: 'crossing', label: 'Crossing' },
  ],
  DEFENDING: [
    { group: 'technical', key: 'tackling', label: 'Tackling' },
    { group: 'technical', key: 'marking', label: 'Marking' },
    { group: 'technical', key: 'heading', label: 'Heading' },
    { group: 'mental', key: 'positioning', label: 'Positioning' },
    { group: 'mental', key: 'concentration', label: 'Concentration' },
    { group: 'mental', key: 'anticipation', label: 'Anticipation' },
  ],
  POSSESSION: [
    { group: 'technical', key: 'passing', label: 'Passing' },
    { group: 'technical', key: 'firstTouch', label: 'First Touch' },
    { group: 'technical', key: 'technique', label: 'Technique' },
    { group: 'mental', key: 'vision', label: 'Vision' },
    { group: 'mental', key: 'decisions', label: 'Decisions' },
    { group: 'mental', key: 'teamwork', label: 'Teamwork' },
  ],
  PHYSICAL: [
    { group: 'physical', key: 'pace', label: 'Pace' },
    { group: 'physical', key: 'acceleration', label: 'Acceleration' },
    { group: 'physical', key: 'stamina', label: 'Stamina' },
    { group: 'physical', key: 'strength', label: 'Strength' },
    { group: 'physical', key: 'agility', label: 'Agility' },
    { group: 'physical', key: 'naturalFitness', label: 'Natural Fitness' },
  ],
  MATCH_PREP: [
    { group: 'mental', key: 'teamwork', label: 'Teamwork' },
    { group: 'mental', key: 'positioning', label: 'Positioning' },
    { group: 'mental', key: 'anticipation', label: 'Anticipation' },
    { group: 'mental', key: 'concentration', label: 'Concentration' },
    { group: 'mental', key: 'decisions', label: 'Decisions' },
  ],
};

const INDIVIDUAL_FOCUS_MAP: Record<PlayerFocusArea, readonly AttrRef[]> = {
  NONE: [],
  FINISHING_ATTACK: [
    { group: 'technical', key: 'finishing', label: 'Finishing' },
    { group: 'mental', key: 'composure', label: 'Composure' },
    { group: 'mental', key: 'offTheBall', label: 'Off The Ball' },
  ],
  PASSING_VISION: [
    { group: 'technical', key: 'passing', label: 'Passing' },
    { group: 'mental', key: 'vision', label: 'Vision' },
    { group: 'technical', key: 'firstTouch', label: 'First Touch' },
  ],
  DEFENDING_TACKLING: [
    { group: 'technical', key: 'tackling', label: 'Tackling' },
    { group: 'technical', key: 'marking', label: 'Marking' },
    { group: 'mental', key: 'positioning', label: 'Positioning' },
  ],
  PHYSICAL_PACE: [
    { group: 'physical', key: 'pace', label: 'Pace' },
    { group: 'physical', key: 'acceleration', label: 'Acceleration' },
    { group: 'physical', key: 'stamina', label: 'Stamina' },
  ],
  GK_SHOT_STOPPING: [
    { group: 'goalkeeping', key: 'reflexes', label: 'Reflexes' },
    { group: 'goalkeeping', key: 'handling', label: 'Handling' },
    { group: 'goalkeeping', key: 'oneOnOnes', label: 'One On Ones' },
  ],
  MENTAL_COMPOSURE: [
    { group: 'mental', key: 'composure', label: 'Composure' },
    { group: 'mental', key: 'decisions', label: 'Decisions' },
    { group: 'mental', key: 'concentration', label: 'Concentration' },
  ],
  POSITION_RETRAIN: [],
};

const GK_DEFAULT_REFS: readonly AttrRef[] = [
  { group: 'goalkeeping', key: 'reflexes', label: 'Reflexes' },
  { group: 'goalkeeping', key: 'handling', label: 'Handling' },
  { group: 'goalkeeping', key: 'oneOnOnes', label: 'One On Ones' },
  { group: 'goalkeeping', key: 'commandOfArea', label: 'Command of Area' },
  { group: 'goalkeeping', key: 'aerialReach', label: 'Aerial Reach' },
  { group: 'goalkeeping', key: 'kicking', label: 'Kicking' },
];

const AGING_PHYSICAL_REFS: readonly AttrRef[] = [
  { group: 'physical', key: 'pace', label: 'Pace' },
  { group: 'physical', key: 'acceleration', label: 'Acceleration' },
  { group: 'physical', key: 'stamina', label: 'Stamina' },
  { group: 'physical', key: 'agility', label: 'Agility' },
  { group: 'physical', key: 'naturalFitness', label: 'Natural Fitness' },
];

function fnv1aHash(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function getAttr(player: Player, ref: AttrRef): number {
  const grp = player[ref.group] as unknown as Record<string, number>;
  return Number(grp[ref.key] ?? 10);
}

function setAttr(player: Player, ref: AttrRef, val: number): void {
  const grp = player[ref.group] as unknown as Record<string, number>;
  grp[ref.key] = clampAttr(val);
}

function getAgeMultiplier(age: number): number {
  if (age <= 20) return 1.5;
  if (age <= 23) return 1.1;
  if (age <= 27) return 0.35;
  if (age <= 30) return 0.0;
  return -0.65;
}

function getCategoryForFocus(focus: TrainingFocus, isGk: boolean): CoachingCategory {
  if (isGk) return 'GOALKEEPING';
  switch (focus) {
    case 'ATTACKING':
      return 'ATTACKING';
    case 'DEFENDING':
      return 'DEFENDING';
    case 'POSSESSION':
      return 'TECHNICAL';
    case 'PHYSICAL':
      return 'FITNESS';
    case 'MATCH_PREP':
      return 'TACTICAL';
    default:
      return 'TECHNICAL';
  }
}

export function getOrDefaultClubTrainingPlan(
  world: WorldSnapshot,
  clubId: string,
): ClubTrainingPlan {
  const existing = (world.trainingPlans ?? []).find((p) => p.clubId === clubId);
  if (existing) return existing;
  return {
    clubId,
    focus: DEFAULT_CLUB_TRAINING_PLAN.focus,
    intensity: DEFAULT_CLUB_TRAINING_PLAN.intensity,
    updatedDate: world.currentDate,
  };
}

/**
 * When `clubDelegation.delegateTraining` is true, automatically shifts team training
 * intensity to LIGHT if the squad is tired, or MATCH_PREP ahead of a big match.
 */
export function applyDelegatedTraining(
  world: WorldSnapshot,
  clubId: string,
  date: string,
): ClubTrainingPlan | null {
  const delegation = (world.clubDelegation ?? []).find((d) => d.clubId === clubId);
  if (!delegation?.delegateTraining) return null;

  const squad = world.players.filter((p) => p.clubId === clubId && p.squadTier !== 'U21');
  if (squad.length === 0) return null;

  const avgCond = squad.reduce((s, p) => s + p.condition, 0) / squad.length;
  const focus: TrainingFocus = avgCond < 80 ? 'MATCH_PREP' : 'BALANCED';
  const intensity: TrainingIntensity = avgCond < 82 ? 'LIGHT' : avgCond >= 94 ? 'NORMAL' : 'NORMAL';

  world.trainingPlans ??= [];
  let plan = world.trainingPlans.find((p) => p.clubId === clubId);
  if (plan) {
    plan.focus = focus;
    plan.intensity = intensity;
    plan.updatedDate = date;
  } else {
    plan = { clubId, focus, intensity, updatedDate: date };
    world.trainingPlans.push(plan);
  }
  return plan;
}

function getTrainingMultiplierForClub(
  world: WorldSnapshot,
  club: Club,
  focus: TrainingFocus,
  isGk: boolean,
  squadSize: number,
): number {
  const clubStaff = world.staff.filter((s) => s.clubId === club.id);
  const existingAssignments = (world.staffCoachingAssignments ?? []).filter(
    (a) => a.clubId === club.id,
  );
  const assignments =
    existingAssignments.length > 0
      ? existingAssignments
      : getDefaultCoachingAssignments(club.id, clubStaff);
  const matrix = computeCoachingMatrix(clubStaff, assignments, squadSize);
  const cat = getCategoryForFocus(focus, isGk);
  const entry = matrix.find((m) => m.category === cat);
  const stars = entry?.stars ?? 2.5;
  const workloadMult = entry?.workload === 'LIGHT' ? 1.12 : entry?.workload === 'HEAVY' ? 0.85 : 1.0;

  const starFactor = 0.65 + (stars / 5.0) * 0.7; // 0.72..1.35
  const facilityFactor = 0.75 + (club.facilities.training / 20) * 0.5; // 0.77..1.25
  return starFactor * facilityFactor * workloadMult;
}

function pushLog(
  world: WorldSnapshot,
  entry: Omit<DevelopmentLogEntry, 'id'>,
  seq: number,
): DevelopmentLogEntry {
  world.developmentLog ??= [];
  const row: DevelopmentLogEntry = {
    id: `dev-${entry.date}-${entry.playerId}-${entry.attributeKey}-${seq}`,
    ...entry,
  };
  world.developmentLog.push(row);
  // Keep log bounded per save so memory stays crisp across long careers
  if (world.developmentLog.length > 600) {
    world.developmentLog.splice(0, world.developmentLog.length - 600);
  }
  return row;
}

/**
 * Runs one weekly (Monday) deterministic training tick for `clubId` (or all playable clubs
 * when omitted). Applies age curve, PA ceiling, professionalism/determination, coaching stars,
 * training facilities, intensity fatigue, individual focus, and physical aging for 31+ players.
 */
export function processWeeklyTraining(
  world: WorldSnapshot,
  date: string,
  targetClubId?: string,
): DevelopmentLogEntry[] {
  const newLogs: DevelopmentLogEntry[] = [];
  const clubs = targetClubId
    ? world.clubs.filter((c) => c.id === targetClubId)
    : world.clubs.filter((c) => !c.isOuterWorld);

  for (const club of clubs) {
    const plan = getOrDefaultClubTrainingPlan(world, club.id);
    const intensityCfg = INTENSITY_MULTIPLIERS[plan.intensity];
    const squad = world.players.filter((p) => p.clubId === club.id);
    const firstTeamSize = Math.max(1, squad.filter((p) => p.squadTier !== 'U21').length);

    const outfieldCoachMult = getTrainingMultiplierForClub(
      world,
      club,
      plan.focus,
      false,
      firstTeamSize,
    );
    const gkCoachMult = getTrainingMultiplierForClub(
      world,
      club,
      plan.focus,
      true,
      firstTeamSize,
    );

    if (plan.focus === 'MATCH_PREP') {
      club.tacticalCohesion = Math.min(100, (club.tacticalCohesion ?? 72) + 0.6);
    }

    for (let i = 0; i < squad.length; i++) {
      const player = squad[i];
      if (player.injuryDaysRemaining > 0) continue;

      const isResting = (player.restDaysRemaining ?? 0) > 0;
      const isRehab = Boolean(player.lightRehab);
      const loadMult = isResting ? 0.15 : isRehab ? 0.5 : 1.0;

      // Fatigue & condition effect of weekly training intensity
      const baseFatigue = 3.2 * intensityCfg.fatigue * loadMult;
      player.fatigue = Math.max(0, Math.min(100, Number((player.fatigue + baseFatigue).toFixed(1))));
      if (isResting) {
        player.condition = Math.min(100, Number((player.condition + 4.5).toFixed(1)));
      } else if (plan.intensity === 'HEAVY') {
        player.condition = Math.max(40, Number((player.condition - 1.5).toFixed(1)));
      }

      const indFocus = (world.playerTrainingFocus ?? []).find((f) => f.playerId === player.id);

      // Optional position retraining progression
      if (
        indFocus?.focusArea === 'POSITION_RETRAIN' &&
        indFocus.targetPosition &&
        indFocus.targetPosition !== player.primaryPosition
      ) {
        const targetPos: PositionCode = indFocus.targetPosition;
        const curFam = player.positions[targetPos] ?? 1;
        if (curFam < 20) {
          const tick = fnv1aHash(`${world.seed}|retrain|${date}|${player.id}`) % 3;
          if (tick === 0) {
            player.positions[targetPos] = Math.min(20, curFam + 1);
            newLogs.push(
              pushLog(
                world,
                {
                  clubId: club.id,
                  playerId: player.id,
                  date,
                  seasonYear: world.seasonYear,
                  attributeKey: `pos_${targetPos}`,
                  oldValue: curFam,
                  newValue: curFam + 1,
                  delta: 1,
                  reason: `Position retraining (${targetPos})`,
                },
                newLogs.length,
              ),
            );
          }
        }
      }

      const isGk = player.primaryPosition === 'GK';
      const coachMult = isGk ? gkCoachMult : outfieldCoachMult;
      const ageMult = getAgeMultiplier(player.age);
      const personalityMult =
        0.72 + ((player.hidden.professionalism * 0.65 + player.mental.determination * 0.35) / 20) * 0.56;
      const minutesBonus = player.seasonStats.minutes >= 90 ? 1.18 : 0.92;
      const youthBoost = player.squadTier === 'U21' ? 1.05 : 1.0;

      // Positive development path (strictly capped by PA!)
      if (ageMult > 0 && player.hidden.ca < player.hidden.pa) {
        const paGap = player.hidden.pa - player.hidden.ca;
        const headroomFactor = Math.max(0.25, Math.min(1.4, paGap / 28));
        const weeklyXp =
          18 *
          ageMult *
          headroomFactor *
          personalityMult *
          coachMult *
          intensityCfg.xp *
          loadMult *
          minutesBonus *
          youthBoost;

        let devXp = (player.devXp ?? 0) + weeklyXp;

        while (devXp >= 100 && player.hidden.ca < player.hidden.pa) {
          devXp -= 100;
          const focusRefs =
            indFocus && indFocus.focusArea !== 'NONE' && INDIVIDUAL_FOCUS_MAP[indFocus.focusArea].length > 0
              ? INDIVIDUAL_FOCUS_MAP[indFocus.focusArea]
              : [];
          const teamRefs = isGk ? GK_DEFAULT_REFS : FOCUS_ATTR_MAP[plan.focus];
          const pool = [...focusRefs, ...teamRefs];
          const pickIdx =
            fnv1aHash(`${world.seed}|train-up|${date}|${player.id}|${Math.round(devXp)}`) %
            pool.length;
          const ref = pool[pickIdx];
          const oldVal = getAttr(player, ref);

          if (oldVal < 20) {
            setAttr(player, ref, oldVal + 1);
            player.hidden.ca = Math.min(player.hidden.pa, player.hidden.ca + 1);
            newLogs.push(
              pushLog(
                world,
                {
                  clubId: club.id,
                  playerId: player.id,
                  date,
                  seasonYear: world.seasonYear,
                  attributeKey: ref.key,
                  oldValue: oldVal,
                  newValue: oldVal + 1,
                  delta: 1,
                  reason: `${plan.focus.replace(/_/g, ' ')} training (${plan.intensity})`,
                },
                newLogs.length,
              ),
            );
          } else {
            // Even if chosen attribute is already 20, advance CA within PA cap silently
            player.hidden.ca = Math.min(player.hidden.pa, player.hidden.ca + 1);
          }
        }
        player.devXp = Number(devXp.toFixed(1));
      } else if (player.age >= 31) {
        // Gradual physical aging for 31+ veterans; mental attributes stay steady
        const ageSeverity = player.age >= 34 ? 1.55 : player.age >= 32 ? 1.1 : 0.7;
        const natFitResistance = 1.25 - (player.physical.naturalFitness / 20) * 0.55;
        const declineXp = 14 * ageSeverity * natFitResistance;
        let devXp = (player.devXp ?? 0) - declineXp;

        while (devXp <= -100) {
          devXp += 100;
          const pickIdx =
            fnv1aHash(`${world.seed}|age-down|${date}|${player.id}|${Math.round(Math.abs(devXp))}`) %
            AGING_PHYSICAL_REFS.length;
          const ref = AGING_PHYSICAL_REFS[pickIdx];
          const oldVal = getAttr(player, ref);
          if (oldVal > 4) {
            setAttr(player, ref, oldVal - 1);
            player.hidden.ca = Math.max(40, player.hidden.ca - 1);
            newLogs.push(
              pushLog(
                world,
                {
                  clubId: club.id,
                  playerId: player.id,
                  date,
                  seasonYear: world.seasonYear,
                  attributeKey: ref.key,
                  oldValue: oldVal,
                  newValue: oldVal - 1,
                  delta: -1,
                  reason: 'Age-related physical decline',
                },
                newLogs.length,
              ),
            );
          }
        }
        player.devXp = Number(devXp.toFixed(1));
      }
    }
  }

  return newLogs;
}