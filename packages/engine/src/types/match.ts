import type { PositionCode } from './domain.js';
import type { PlayerRoleId, Tactic } from './tactics.js';

export type MatchSide = 'home' | 'away';

export type MatchPhase =
  | 'PRE_MATCH'
  | 'FIRST_HALF'
  | 'HALF_TIME'
  | 'SECOND_HALF'
  | 'FULL_TIME';

export type HighlightMode =
  | 'full'
  | 'extended'
  | 'key'
  | 'commentary'
  | 'instant';

export interface ReadinessOptions {
  isHome: boolean;
  isDerby: boolean;
  isBigMatch: boolean;
  attendanceRatio?: number;
  weather?: 'CLEAR' | 'RAIN' | 'WINDY';
}

export interface PlayerMatchReadiness {
  playerId: string;
  slotIndex: number;
  assignedPosition: PositionCode;
  positionalFamiliarity: number;
  positionalMultiplier: number;
  technicalMultiplier: number;
  mentalMultiplier: number;
  physicalMultiplier: number;
  gkMultiplier: number;
  injuryRiskMultiplier: number;
  fatigueDrainMultiplier: number;
  overallReadiness: number;
}

/** Shared pre-match and live readiness context consumed by both 2D and AI match engines. */
export interface MatchReadinessContext {
  clubId: string;
  isHome: boolean;
  teamReadinessScore: number;
  tacticalPrepBonus: number;
  setPieceBonus: number;
  cohesionMultiplier: number;
  homeAdvantageMultiplier: number;
  medicalMitigation: number;
  players: PlayerMatchReadiness[];
}

export interface MatchPlayerFrame {
  playerId: string;
  clubSide: MatchSide;
  shirtNumber: number;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  condition: number;
  hasBall: boolean;
  role: PlayerRoleId;
  yellowCards: number;
  rating: number;
}

export interface MatchBallFrame {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ownerPlayerId: string | null;
}

export interface TeamMatchStats {
  possession: number;
  shots: number;
  shotsOnTarget: number;
  bigChances: number;
  xg: number;
  passesAttempted: number;
  passesCompleted: number;
  passAccuracy: number;
  tackles: number;
  fouls: number;
  corners: number;
  saves: number;
  yellowCards: number;
  redCards: number;
  offsides: number;
}

export type MatchEventType =
  | 'KICKOFF'
  | 'GOAL'
  | 'OWN_GOAL'
  | 'ASSIST'
  | 'SHOT_ON_TARGET'
  | 'SHOT_OFF_TARGET'
  | 'WOODWORK'
  | 'SAVE'
  | 'BIG_CHANCE'
  | 'OFFSIDE'
  | 'FOUL'
  | 'YELLOW_CARD'
  | 'RED_CARD'
  | 'PENALTY_AWARDED'
  | 'PENALTY_MISSED'
  | 'CORNER'
  | 'FREE_KICK'
  | 'SUBSTITUTION'
  | 'INJURY'
  | 'HALF_TIME'
  | 'FULL_TIME'
  | 'SHOUT';

export interface MatchEvent {
  id: string;
  minute: number;
  addedTime?: number;
  tick: number;
  side: MatchSide | 'neutral';
  type: MatchEventType;
  highlightLevel: 'key' | 'extended' | 'none';
  playerId?: string;
  secondaryPlayerId?: string;
  xg?: number;
  x?: number;
  y?: number;
  text: string;
}

export interface MatchTickFrame {
  tick: number;
  minute: number;
  addedTime: number;
  phase: MatchPhase;
  homeGoals: number;
  awayGoals: number;
  ball: MatchBallFrame;
  players: MatchPlayerFrame[];
  stats: { home: TeamMatchStats; away: TeamMatchStats };
  homeMomentum: number;
  newEvents: MatchEvent[];
  highlightTag: 'key' | 'extended' | 'none';
}

export interface MatchPlayerSummary {
  minutes: number;
  goals: number;
  assists: number;
  yellowCards: number;
  redCards: number;
  rating: number;
}

export interface MatchCupOutcome {
  competitionId: string;
  competitionName: string;
  kind: 'DOMESTIC_CUP' | 'CHAMPIONS_CUP' | 'EUROPA_CUP';
  roundName: string;
  leg: 1 | 2;
  extraTime: boolean;
  etHomeGoals?: number;
  etAwayGoals?: number;
  penHomeGoals?: number;
  penAwayGoals?: number;
  winnerClubId?: string;
}

export interface MatchReport {
  fixtureId: string;
  homeClubId: string;
  awayClubId: string;
  homeGoals: number;
  awayGoals: number;
  stats: { home: TeamMatchStats; away: TeamMatchStats };
  playerRatings: Record<string, number>;
  events: MatchEvent[];
  momentumTimeline: Array<{ minute: number; homeMomentum: number }>;
  injuries: Array<{ playerId: string; days: number; type: string }>;
  fatigueDelta: Record<string, number>;
  playerStats?: Record<string, MatchPlayerSummary>;
  cupOutcome?: MatchCupOutcome;
}

export type ShoutType =
  | 'ENCOURAGE'
  | 'DEMAND_MORE'
  | 'FOCUS'
  | 'CALM_DOWN'
  | 'PRAISE'
  | 'FIRE_UP';

export type TeamTalkTone =
  | 'ENCOURAGE'
  | 'CALM'
  | 'DEMAND_MORE'
  | 'PRAISE'
  | 'THRASH';

export type MatchCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'speed'; speed: 1 | 2 | 4 | 8 }
  | { type: 'setHighlightMode'; mode: HighlightMode }
  | { type: 'instantResult' }
  | { type: 'updateTactic'; side: MatchSide; tactic: Tactic }
  | { type: 'substitute'; side: MatchSide; outPlayerId: string; inPlayerId: string }
  | { type: 'shout'; side: MatchSide; shout: ShoutType }
  | { type: 'teamTalk'; side: MatchSide; phase: 'PRE_MATCH' | 'HALF_TIME' | 'FULL_TIME'; tone: TeamTalkTone };

export interface LiveMatchSnapshot {
  fixtureId: string;
  tick: number;
  minute: number;
  addedTime: number;
  phase: MatchPhase;
  homeClubId: string;
  awayClubId: string;
  homeGoals: number;
  awayGoals: number;
  homeTactic: Tactic;
  awayTactic: Tactic;
  subsUsed: { home: number; away: number };
  subWindowsUsed: { home: number; away: number };
  stats: { home: TeamMatchStats; away: TeamMatchStats };
  events: MatchEvent[];
  momentumTimeline: Array<{ minute: number; homeMomentum: number }>;
  latestFrame: MatchTickFrame;
  playerRatings: Record<string, number>;
}
