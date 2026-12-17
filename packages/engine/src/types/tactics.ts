import type { PositionCode } from './domain.js';

export type FormationId =
  | '4-3-3'
  | '4-2-3-1'
  | '4-4-2'
  | '3-5-2'
  | '3-4-2-1'
  | '5-3-2';

export type Mentality =
  | 'VERY_DEFENSIVE'
  | 'DEFENSIVE'
  | 'CAUTIOUS'
  | 'BALANCED'
  | 'POSITIVE'
  | 'ATTACKING'
  | 'VERY_ATTACKING';

export type Duty = 'DEFEND' | 'SUPPORT' | 'ATTACK';

export type PlayerRoleId =
  | 'SWEEPER_KEEPER'
  | 'CENTRAL_DEFENDER'
  | 'BALL_PLAYING_DEFENDER'
  | 'WING_BACK'
  | 'INVERTED_FULL_BACK'
  | 'DEFENSIVE_MIDFIELDER'
  | 'DEEP_LYING_PLAYMAKER'
  | 'BOX_TO_BOX'
  | 'MEZZALA'
  | 'ATTACKING_MIDFIELDER'
  | 'WINGER'
  | 'INSIDE_FORWARD'
  | 'ADVANCED_FORWARD'
  | 'PRESSING_FORWARD';

export type PassingDirectness =
  | 'MUCH_SHORTER'
  | 'SHORTER'
  | 'STANDARD'
  | 'MORE_DIRECT'
  | 'MUCH_MORE_DIRECT';

export type TempoLevel =
  | 'MUCH_LOWER'
  | 'LOWER'
  | 'STANDARD'
  | 'HIGHER'
  | 'MUCH_HIGHER';

export type WidthLevel =
  | 'FAIRLY_NARROW'
  | 'STANDARD'
  | 'FAIRLY_WIDE'
  | 'WIDE';

export type DefensiveLineLevel =
  | 'MUCH_LOWER'
  | 'LOWER'
  | 'STANDARD'
  | 'HIGHER'
  | 'MUCH_HIGHER';

export type PressingIntensity =
  | 'MUCH_LESS_OFTEN'
  | 'LESS_OFTEN'
  | 'STANDARD'
  | 'MORE_OFTEN'
  | 'MUCH_MORE_OFTEN';

export interface TeamInstructions {
  passingDirectness: PassingDirectness;
  tempo: TempoLevel;
  width: WidthLevel;
  playOutOfDefence: boolean;
  boxApproach: 'WORK_BALL_INTO_BOX' | 'STANDARD' | 'SHOOT_ON_SIGHT';
  focusPlay: 'BALANCED' | 'LEFT' | 'MIDDLE' | 'RIGHT' | 'BOTH_FLANKS';
  whenPossessionLost: 'COUNTER_PRESS' | 'REGROUP' | 'NEUTRAL';
  whenPossessionWon: 'COUNTER' | 'HOLD_SHAPE' | 'NEUTRAL';
  gkDistribution: 'SHORT_ROLL' | 'DISTRIBUTE_QUICKLY' | 'LONG_KICKS' | 'BALANCED';
  defensiveLine: DefensiveLineLevel;
  lineOfEngagement: 'LOWER' | 'MID_BLOCK' | 'HIGH_PRESS';
  pressingIntensity: PressingIntensity;
  preventShortGkDistribution: boolean;
  tacklingIntensity: 'STAY_ON_FEET' | 'STANDARD' | 'GET_STUCK_IN';
}

export interface PlayerSlotInstruction {
  tackleHarder?: boolean;
  shootMoreOften?: boolean;
  dribbleMore?: boolean;
  moreDirectPasses?: boolean;
  markTighter?: boolean;
}

export interface TacticSlot {
  slotIndex: number;
  position: PositionCode;
  role: PlayerRoleId;
  duty: Duty;
  playerId: string;
  x: number;
  y: number;
  instructions?: PlayerSlotInstruction;
}

export interface Tactic {
  id: string;
  clubId: string;
  name: string;
  formation: FormationId;
  mentality: Mentality;
  instructions: TeamInstructions;
  slots: TacticSlot[];
  benchIds: string[];
  familiarity: number;
}
