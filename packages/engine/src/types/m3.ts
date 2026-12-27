import type {
  Player,
  PlayerGkAttrs,
  PlayerHiddenAttrs,
  PlayerMentalAttrs,
  PlayerPhysicalAttrs,
  PlayerTechnicalAttrs,
  PositionCode,
  StaffRole,
} from './domain.js';

/** Synthetic `clubId` for unattached staff available on the Staff Market. */
export const FREE_AGENT_STAFF_CLUB_ID = 'free-agent-staff';

export const COACHING_CATEGORIES = [
  'ATTACKING',
  'DEFENDING',
  'TACTICAL',
  'TECHNICAL',
  'FITNESS',
  'GOALKEEPING',
] as const;

export type CoachingCategory = (typeof COACHING_CATEGORIES)[number];

export type CoachingWorkload = 'LIGHT' | 'AVERAGE' | 'HEAVY';

export interface StaffCoachingAssignment {
  clubId: string;
  staffId: string;
  category: CoachingCategory;
}

export interface CoachingMatrixEntry {
  category: CoachingCategory;
  stars: number; // 0.5..5.0 in 0.5 increments
  workload: CoachingWorkload;
  assignedStaffIds: string[];
  playersPerCoach: number;
}

export interface ClubDelegationSettings {
  clubId: string;
  delegateTraining: boolean;
  delegateScouting: boolean;
  delegateU21: boolean;
  delegatePress?: boolean;
}

export const STAFF_ROLE_CAPS: Record<StaffRole, number> = {
  ASSISTANT_MANAGER: 1,
  DIRECTOR_OF_FOOTBALL: 1,
  HEAD_OF_YOUTH: 1,
  CHIEF_SCOUT: 1,
  CHIEF_PHYSIO: 1,
  COACH: 5,
  GK_COACH: 2,
  FITNESS_COACH: 2,
  SCOUT: 6,
  PHYSIO: 4,
};

export type ScoutingTargetType = 'PLAYER' | 'LEAGUE' | 'NATION' | 'FOCUS';

export type ScoutingAssignmentStatus = 'ACTIVE' | 'COMPLETED' | 'CANCELLED';

export interface ScoutingAssignment {
  id: string;
  clubId: string;
  scoutStaffId: string;
  targetType: ScoutingTargetType;
  targetId: string;
  focusPosition?: PositionCode | null;
  focusMaxAge?: number | null;
  knowledgePct: number;
  reportJson?: string | null;
  status: ScoutingAssignmentStatus;
  startedDate: string;
  updatedAt?: number;
}

export interface ScoutingKnowledgeEntry {
  clubId: string;
  playerId: string;
  knowledgePct: number; // 0..100
  updatedDate: string;
}

export interface MaskedAttrRange {
  min: number;
  max: number;
  exact: number | null;
}

export type MaskedAttrRecord<T> = Record<keyof T, MaskedAttrRange>;

export interface MaskedPlayerView {
  playerId: string;
  knowledgePct: number;
  isFullyScouted: boolean;
  isMasked: boolean;
  technical: MaskedAttrRecord<PlayerTechnicalAttrs>;
  mental: MaskedAttrRecord<PlayerMentalAttrs>;
  physical: MaskedAttrRecord<PlayerPhysicalAttrs>;
  goalkeeping: MaskedAttrRecord<PlayerGkAttrs>;
  ca: number | null;
  pa: number | null;
  currentStars: number | null;
  currentStarsMin: number | null;
  currentStarsMax: number | null;
  potentialStars: number | null;
  potentialStarsMin: number | null;
  potentialStarsMax: number | null;
  estimatedValueMinUsd: number;
  estimatedValueMaxUsd: number;
  pros: string[];
  cons: string[];
  hiddenIndicators: Pick<
    PlayerHiddenAttrs,
    'consistency' | 'importantMatches' | 'injuryProneness'
  > | null;
}

export type TrainingFocus =
  | 'BALANCED'
  | 'ATTACKING'
  | 'DEFENDING'
  | 'POSSESSION'
  | 'PHYSICAL'
  | 'MATCH_PREP';

export type TrainingIntensity = 'LIGHT' | 'NORMAL' | 'HEAVY';

export interface ClubTrainingPlan {
  clubId: string;
  focus: TrainingFocus;
  intensity: TrainingIntensity;
  updatedDate: string;
}

export type PlayerFocusArea =
  | 'NONE'
  | 'FINISHING_ATTACK'
  | 'PASSING_VISION'
  | 'DEFENDING_TACKLING'
  | 'PHYSICAL_PACE'
  | 'GK_SHOT_STOPPING'
  | 'MENTAL_COMPOSURE'
  | 'POSITION_RETRAIN';

export interface PlayerTrainingFocus {
  playerId: string;
  clubId: string;
  focusArea: PlayerFocusArea;
  targetPosition?: PositionCode | null;
  updatedDate: string;
}

export interface DevelopmentLogEntry {
  id: string;
  clubId: string;
  playerId: string;
  date: string;
  seasonYear: number;
  attributeKey: string;
  oldValue: number;
  newValue: number;
  delta: number;
  reason: string;
}

export type InjuryRiskLevel = 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';

export type MedicalActionType = 'REST_DAYS' | 'LIGHT_REHAB' | 'CLEAR_KNOCK_OVERRIDE';

export interface PlayerInjuryRiskReport {
  playerId: string;
  playerName: string;
  primaryPosition: PositionCode;
  age: number;
  condition: number;
  fatigue: number;
  sharpness: number;
  knockSeverity: 0 | 1 | 2;
  injuryDaysRemaining: number;
  injuryType: string | null;
  restDaysRemaining: number;
  lightRehab: boolean;
  playThroughKnock: boolean;
  riskScore: number; // 0..100
  riskLevel: InjuryRiskLevel;
  riskFactors: string[];
}

export type SquadTier = 'FIRST_TEAM' | 'U21';

export interface U21Fixture {
  id: string;
  leagueId: string;
  seasonYear: number;
  round: number;
  date: string;
  homeClubId: string;
  awayClubId: string;
  status: 'SCHEDULED' | 'PLAYED';
  homeGoals: number | null;
  awayGoals: number | null;
}

export type YouthIntakeStatus = 'PENDING' | 'SIGNED_U21' | 'PROMOTED' | 'RELEASED';

export interface YouthIntakeCandidate {
  id: string;
  clubId: string;
  seasonYear: number;
  intakeDate: string;
  player: Player;
  status: YouthIntakeStatus;
}
