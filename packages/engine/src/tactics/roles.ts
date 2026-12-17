import type {
  Player,
  PlayerGkAttrs,
  PlayerMentalAttrs,
  PlayerPhysicalAttrs,
  PlayerTechnicalAttrs,
  PositionCode,
} from '../types/domain.js';
import type {
  Duty,
  FormationId,
  PlayerRoleId,
  Tactic,
  TacticSlot,
  TeamInstructions,
} from '../types/tactics.js';

export type AttributeRef =
  | { category: 'technical'; key: keyof PlayerTechnicalAttrs }
  | { category: 'mental'; key: keyof PlayerMentalAttrs }
  | { category: 'physical'; key: keyof PlayerPhysicalAttrs }
  | { category: 'gk'; key: keyof PlayerGkAttrs };

export interface DutyModifiers {
  /** Longitudinal offset along normalized pitch length [0..1] (+ pushes higher up the pitch). */
  forwardOffset: number;
  /** Lateral pull toward central axis y=0.5 (+ tucks inside, - holds touchline width). */
  tuckInsideBias: number;
  /** Closing-down / pressing aggression multiplier. */
  pressingBias: number;
  /** Attacking run & risky pass tendency multiplier. */
  riskBias: number;
  /** Positional discipline / track-back anchor weight. */
  holdPositionBias: number;
}

export interface RoleDecisionWeights {
  passShort: number;
  passDirect: number;
  cross: number;
  dribble: number;
  shoot: number;
  hold: number;
  clear: number;
  press: number;
}

export interface RoleDefinition {
  id: PlayerRoleId;
  name: string;
  shortName: string;
  description: string;
  naturalPositions: readonly PositionCode[];
  availableDuties: readonly Duty[];
  keyAttributes: readonly AttributeRef[];
  secondaryAttributes: readonly AttributeRef[];
  dutyModifiers: Record<Duty, DutyModifiers>;
  decisionWeights: RoleDecisionWeights;
  /** Positive values tuck inside toward half-spaces/center; negative values hug touchline width. */
  widthBias: number;
  /** Freedom to drift away from formation anchor [0..1]. */
  roamFreedom: number;
}

export interface FormationSlotDef {
  slotIndex: number;
  position: PositionCode;
  defaultRole: PlayerRoleId;
  defaultDuty: Duty;
  /** Normalized longitudinal coordinate [0..1]: 0 = own goal line, 1 = opponent goal line. */
  x: number;
  /** Normalized lateral coordinate [0..1]: 0 = left touchline, 0.5 = center, 1 = right touchline. */
  y: number;
  allowedRoles: readonly PlayerRoleId[];
}

export const DEFAULT_TEAM_INSTRUCTIONS: TeamInstructions = {
  passingDirectness: 'STANDARD',
  tempo: 'STANDARD',
  width: 'STANDARD',
  playOutOfDefence: false,
  boxApproach: 'STANDARD',
  focusPlay: 'BALANCED',
  whenPossessionLost: 'NEUTRAL',
  whenPossessionWon: 'NEUTRAL',
  gkDistribution: 'BALANCED',
  defensiveLine: 'STANDARD',
  lineOfEngagement: 'MID_BLOCK',
  pressingIntensity: 'STANDARD',
  preventShortGkDistribution: false,
  tacklingIntensity: 'STANDARD',
};

const tech = (key: keyof PlayerTechnicalAttrs): AttributeRef => ({ category: 'technical', key });
const mental = (key: keyof PlayerMentalAttrs): AttributeRef => ({ category: 'mental', key });
const phys = (key: keyof PlayerPhysicalAttrs): AttributeRef => ({ category: 'physical', key });
const gk = (key: keyof PlayerGkAttrs): AttributeRef => ({ category: 'gk', key });

export const ROLE_DEFINITIONS: Record<PlayerRoleId, RoleDefinition> = {
  SWEEPER_KEEPER: {
    id: 'SWEEPER_KEEPER',
    name: 'Sweeper Keeper',
    shortName: 'SK',
    description: 'Commands the penalty area, sweeps behind a higher defensive line, and initiates attacks.',
    naturalPositions: ['GK'],
    availableDuties: ['DEFEND', 'SUPPORT', 'ATTACK'],
    keyAttributes: [gk('reflexes'), gk('handling'), gk('oneOnOnes'), gk('rushingOut'), mental('anticipation'), gk('kicking')],
    secondaryAttributes: [gk('commandOfArea'), gk('aerialReach'), gk('firstTouch'), mental('decisions'), mental('composure'), phys('agility')],
    dutyModifiers: {
      DEFEND: { forwardOffset: 0.0, tuckInsideBias: 0, pressingBias: 0.85, riskBias: 0.85, holdPositionBias: 1.2 },
      SUPPORT: { forwardOffset: 0.03, tuckInsideBias: 0, pressingBias: 1.0, riskBias: 1.0, holdPositionBias: 1.0 },
      ATTACK: { forwardOffset: 0.06, tuckInsideBias: 0, pressingBias: 1.15, riskBias: 1.2, holdPositionBias: 0.85 },
    },
    decisionWeights: { passShort: 1.2, passDirect: 1.0, cross: 0.1, dribble: 0.4, shoot: 0.05, hold: 1.1, clear: 1.15, press: 0.85 },
    widthBias: 0,
    roamFreedom: 0.15,
  },
  CENTRAL_DEFENDER: {
    id: 'CENTRAL_DEFENDER',
    name: 'Central Defender',
    shortName: 'CD',
    description: 'Stops opposing strikers, wins aerial duels, and clears danger cleanly.',
    naturalPositions: ['DC'],
    availableDuties: ['DEFEND'],
    keyAttributes: [tech('tackling'), tech('marking'), tech('heading'), mental('positioning'), phys('jumpingReach'), phys('strength')],
    secondaryAttributes: [mental('anticipation'), mental('bravery'), mental('concentration'), mental('decisions'), phys('pace')],
    dutyModifiers: {
      DEFEND: { forwardOffset: 0.0, tuckInsideBias: 0.02, pressingBias: 0.9, riskBias: 0.75, holdPositionBias: 1.25 },
      SUPPORT: { forwardOffset: 0.03, tuckInsideBias: 0.02, pressingBias: 1.05, riskBias: 0.85, holdPositionBias: 1.1 },
      ATTACK: { forwardOffset: 0.05, tuckInsideBias: 0.02, pressingBias: 1.15, riskBias: 0.95, holdPositionBias: 0.95 },
    },
    decisionWeights: { passShort: 1.1, passDirect: 0.9, cross: 0.15, dribble: 0.45, shoot: 0.25, hold: 0.9, clear: 1.35, press: 0.95 },
    widthBias: 0.05,
    roamFreedom: 0.15,
  },
  BALL_PLAYING_DEFENDER: {
    id: 'BALL_PLAYING_DEFENDER',
    name: 'Ball-Playing Defender',
    shortName: 'BPD',
    description: 'Combines defensive solidity with line-breaking passes and composure from the back.',
    naturalPositions: ['DC'],
    availableDuties: ['DEFEND', 'SUPPORT'],
    keyAttributes: [tech('marking'), tech('tackling'), tech('passing'), mental('composure'), mental('positioning'), mental('vision')],
    secondaryAttributes: [tech('firstTouch'), tech('technique'), tech('heading'), mental('decisions'), phys('jumpingReach'), phys('pace')],
    dutyModifiers: {
      DEFEND: { forwardOffset: 0.01, tuckInsideBias: 0.01, pressingBias: 0.92, riskBias: 1.0, holdPositionBias: 1.2 },
      SUPPORT: { forwardOffset: 0.05, tuckInsideBias: 0.02, pressingBias: 1.02, riskBias: 1.15, holdPositionBias: 1.05 },
      ATTACK: { forwardOffset: 0.08, tuckInsideBias: 0.02, pressingBias: 1.1, riskBias: 1.25, holdPositionBias: 0.9 },
    },
    decisionWeights: { passShort: 1.25, passDirect: 1.25, cross: 0.25, dribble: 0.8, shoot: 0.35, hold: 1.05, clear: 0.95, press: 0.95 },
    widthBias: 0.04,
    roamFreedom: 0.25,
  },
  WING_BACK: {
    id: 'WING_BACK',
    name: 'Wing-Back',
    shortName: 'WB',
    description: 'Patrols the entire flank, defending wide spaces and overlapping to deliver crosses.',
    naturalPositions: ['DL', 'DR', 'WBL', 'WBR'],
    availableDuties: ['DEFEND', 'SUPPORT', 'ATTACK'],
    keyAttributes: [tech('crossing'), tech('tackling'), mental('offTheBall'), mental('workRate'), phys('stamina'), phys('pace')],
    secondaryAttributes: [tech('dribbling'), tech('passing'), tech('marking'), mental('positioning'), phys('acceleration')],
    dutyModifiers: {
      DEFEND: { forwardOffset: 0.0, tuckInsideBias: -0.02, pressingBias: 0.95, riskBias: 0.85, holdPositionBias: 1.18 },
      SUPPORT: { forwardOffset: 0.08, tuckInsideBias: -0.05, pressingBias: 1.05, riskBias: 1.05, holdPositionBias: 0.95 },
      ATTACK: { forwardOffset: 0.16, tuckInsideBias: -0.07, pressingBias: 1.15, riskBias: 1.25, holdPositionBias: 0.78 },
    },
    decisionWeights: { passShort: 1.05, passDirect: 1.0, cross: 1.45, dribble: 1.2, shoot: 0.6, hold: 0.85, clear: 0.9, press: 1.05 },
    widthBias: -0.25,
    roamFreedom: 0.45,
  },
  INVERTED_FULL_BACK: {
    id: 'INVERTED_FULL_BACK',
    name: 'Inverted Full-Back',
    shortName: 'IFB',
    description: 'Tucks into central midfield or a narrow back three in possession to strengthen central control.',
    naturalPositions: ['DL', 'DR', 'WBL', 'WBR'],
    availableDuties: ['DEFEND', 'SUPPORT'],
    keyAttributes: [tech('passing'), tech('tackling'), tech('marking'), mental('decisions'), mental('positioning'), phys('stamina')],
    secondaryAttributes: [tech('firstTouch'), tech('technique'), mental('teamwork'), mental('composure'), phys('pace')],
    dutyModifiers: {
      DEFEND: { forwardOffset: 0.02, tuckInsideBias: 0.11, pressingBias: 0.95, riskBias: 0.9, holdPositionBias: 1.15 },
      SUPPORT: { forwardOffset: 0.07, tuckInsideBias: 0.16, pressingBias: 1.05, riskBias: 1.05, holdPositionBias: 1.0 },
      ATTACK: { forwardOffset: 0.12, tuckInsideBias: 0.18, pressingBias: 1.12, riskBias: 1.15, holdPositionBias: 0.88 },
    },
    decisionWeights: { passShort: 1.3, passDirect: 1.05, cross: 0.65, dribble: 0.9, shoot: 0.55, hold: 1.1, clear: 1.0, press: 1.0 },
    widthBias: 0.25,
    roamFreedom: 0.35,
  },
  DEFENSIVE_MIDFIELDER: {
    id: 'DEFENSIVE_MIDFIELDER',
    name: 'Defensive Midfielder',
    shortName: 'DM',
    description: 'Screens the back four, breaks up counter-attacks, and recycles possession safely.',
    naturalPositions: ['DM', 'MC'],
    availableDuties: ['DEFEND', 'SUPPORT'],
    keyAttributes: [tech('tackling'), tech('marking'), mental('positioning'), mental('anticipation'), mental('workRate'), phys('stamina')],
    secondaryAttributes: [tech('passing'), tech('firstTouch'), mental('concentration'), mental('teamwork'), phys('strength')],
    dutyModifiers: {
      DEFEND: { forwardOffset: -0.02, tuckInsideBias: 0.04, pressingBias: 1.0, riskBias: 0.82, holdPositionBias: 1.25 },
      SUPPORT: { forwardOffset: 0.04, tuckInsideBias: 0.03, pressingBias: 1.1, riskBias: 0.98, holdPositionBias: 1.05 },
      ATTACK: { forwardOffset: 0.08, tuckInsideBias: 0.03, pressingBias: 1.15, riskBias: 1.1, holdPositionBias: 0.9 },
    },
    decisionWeights: { passShort: 1.3, passDirect: 0.95, cross: 0.2, dribble: 0.75, shoot: 0.65, hold: 1.15, clear: 1.05, press: 1.15 },
    widthBias: 0.12,
    roamFreedom: 0.28,
  },
  DEEP_LYING_PLAYMAKER: {
    id: 'DEEP_LYING_PLAYMAKER',
    name: 'Deep-Lying Playmaker',
    shortName: 'DLP',
    description: 'Dictates tempo from deep midfield with vision, technique, and pinpoint progressive passes.',
    naturalPositions: ['DM', 'MC'],
    availableDuties: ['DEFEND', 'SUPPORT'],
    keyAttributes: [tech('passing'), tech('firstTouch'), tech('technique'), mental('vision'), mental('composure'), mental('decisions')],
    secondaryAttributes: [tech('tackling'), mental('anticipation'), mental('positioning'), mental('teamwork'), phys('balance')],
    dutyModifiers: {
      DEFEND: { forwardOffset: -0.02, tuckInsideBias: 0.04, pressingBias: 0.9, riskBias: 1.08, holdPositionBias: 1.2 },
      SUPPORT: { forwardOffset: 0.04, tuckInsideBias: 0.04, pressingBias: 0.98, riskBias: 1.2, holdPositionBias: 1.02 },
      ATTACK: { forwardOffset: 0.09, tuckInsideBias: 0.04, pressingBias: 1.05, riskBias: 1.3, holdPositionBias: 0.88 },
    },
    decisionWeights: { passShort: 1.35, passDirect: 1.45, cross: 0.45, dribble: 0.85, shoot: 0.7, hold: 1.2, clear: 0.75, press: 0.9 },
    widthBias: 0.14,
    roamFreedom: 0.4,
  },
  BOX_TO_BOX: {
    id: 'BOX_TO_BOX',
    name: 'Box-to-Box Midfielder',
    shortName: 'BBM',
    description: 'Links defence and attack tirelessly, contributing tackles, late runs into the box, and support.',
    naturalPositions: ['MC'],
    availableDuties: ['SUPPORT'],
    keyAttributes: [tech('passing'), tech('tackling'), mental('offTheBall'), mental('workRate'), phys('stamina'), phys('naturalFitness')],
    secondaryAttributes: [tech('finishing'), tech('firstTouch'), tech('longShots'), mental('decisions'), mental('teamwork'), phys('pace')],
    dutyModifiers: {
      DEFEND: { forwardOffset: -0.03, tuckInsideBias: 0.02, pressingBias: 1.05, riskBias: 0.9, holdPositionBias: 1.1 },
      SUPPORT: { forwardOffset: 0.04, tuckInsideBias: 0.02, pressingBias: 1.15, riskBias: 1.1, holdPositionBias: 0.95 },
      ATTACK: { forwardOffset: 0.1, tuckInsideBias: 0.02, pressingBias: 1.22, riskBias: 1.25, holdPositionBias: 0.82 },
    },
    decisionWeights: { passShort: 1.2, passDirect: 1.1, cross: 0.55, dribble: 1.1, shoot: 1.05, hold: 0.95, clear: 0.8, press: 1.2 },
    widthBias: 0.06,
    roamFreedom: 0.65,
  },
  MEZZALA: {
    id: 'MEZZALA',
    name: 'Mezzala',
    shortName: 'MEZ',
    description: 'Operates in the half-spaces, drifting wide to overload flanks and create angled final-third threats.',
    naturalPositions: ['MC', 'AMC'],
    availableDuties: ['SUPPORT', 'ATTACK'],
    keyAttributes: [tech('dribbling'), tech('passing'), tech('technique'), mental('offTheBall'), mental('vision'), phys('acceleration')],
    secondaryAttributes: [tech('finishing'), tech('longShots'), tech('firstTouch'), mental('decisions'), mental('flair'), phys('stamina')],
    dutyModifiers: {
      DEFEND: { forwardOffset: 0.0, tuckInsideBias: -0.04, pressingBias: 1.0, riskBias: 0.95, holdPositionBias: 1.05 },
      SUPPORT: { forwardOffset: 0.07, tuckInsideBias: -0.08, pressingBias: 1.1, riskBias: 1.18, holdPositionBias: 0.88 },
      ATTACK: { forwardOffset: 0.14, tuckInsideBias: -0.1, pressingBias: 1.18, riskBias: 1.32, holdPositionBias: 0.72 },
    },
    decisionWeights: { passShort: 1.15, passDirect: 1.2, cross: 0.95, dribble: 1.3, shoot: 1.15, hold: 0.9, clear: 0.6, press: 1.1 },
    widthBias: -0.14,
    roamFreedom: 0.7,
  },
  ATTACKING_MIDFIELDER: {
    id: 'ATTACKING_MIDFIELDER',
    name: 'Attacking Midfielder',
    shortName: 'AM',
    description: 'Operates between opponent lines to thread key passes, turn on the ball, and arrive for finishes.',
    naturalPositions: ['AMC', 'MC'],
    availableDuties: ['SUPPORT', 'ATTACK'],
    keyAttributes: [tech('passing'), tech('firstTouch'), tech('technique'), mental('vision'), mental('composure'), mental('offTheBall')],
    secondaryAttributes: [tech('dribbling'), tech('finishing'), tech('longShots'), mental('decisions'), mental('flair'), phys('agility')],
    dutyModifiers: {
      DEFEND: { forwardOffset: -0.02, tuckInsideBias: 0.04, pressingBias: 0.95, riskBias: 0.95, holdPositionBias: 1.05 },
      SUPPORT: { forwardOffset: 0.03, tuckInsideBias: 0.05, pressingBias: 1.02, riskBias: 1.15, holdPositionBias: 0.9 },
      ATTACK: { forwardOffset: 0.09, tuckInsideBias: 0.05, pressingBias: 1.1, riskBias: 1.32, holdPositionBias: 0.75 },
    },
    decisionWeights: { passShort: 1.25, passDirect: 1.35, cross: 0.65, dribble: 1.2, shoot: 1.25, hold: 1.0, clear: 0.45, press: 1.0 },
    widthBias: 0.16,
    roamFreedom: 0.68,
  },
  WINGER: {
    id: 'WINGER',
    name: 'Winger',
    shortName: 'W',
    description: 'Hugs the touchline, beats full-backs in 1v1 duels, and whips crosses into the penalty area.',
    naturalPositions: ['AML', 'AMR', 'ML', 'MR'],
    availableDuties: ['SUPPORT', 'ATTACK'],
    keyAttributes: [tech('crossing'), tech('dribbling'), tech('technique'), mental('offTheBall'), phys('acceleration'), phys('pace')],
    secondaryAttributes: [tech('firstTouch'), tech('passing'), mental('flair'), mental('decisions'), phys('agility')],
    dutyModifiers: {
      DEFEND: { forwardOffset: -0.04, tuckInsideBias: -0.06, pressingBias: 0.98, riskBias: 0.9, holdPositionBias: 1.12 },
      SUPPORT: { forwardOffset: 0.02, tuckInsideBias: -0.08, pressingBias: 1.05, riskBias: 1.12, holdPositionBias: 0.92 },
      ATTACK: { forwardOffset: 0.09, tuckInsideBias: -0.1, pressingBias: 1.12, riskBias: 1.3, holdPositionBias: 0.74 },
    },
    decisionWeights: { passShort: 0.95, passDirect: 1.0, cross: 1.55, dribble: 1.45, shoot: 0.9, hold: 0.75, clear: 0.5, press: 1.0 },
    widthBias: -0.35,
    roamFreedom: 0.52,
  },
  INSIDE_FORWARD: {
    id: 'INSIDE_FORWARD',
    name: 'Inside Forward',
    shortName: 'IF',
    description: 'Cuts inside from the flank onto their stronger foot to shoot or combine with strikers.',
    naturalPositions: ['AML', 'AMR', 'ML', 'MR'],
    availableDuties: ['SUPPORT', 'ATTACK'],
    keyAttributes: [tech('dribbling'), tech('finishing'), tech('firstTouch'), mental('offTheBall'), phys('acceleration'), phys('pace')],
    secondaryAttributes: [tech('longShots'), tech('passing'), tech('technique'), mental('composure'), mental('flair'), phys('agility')],
    dutyModifiers: {
      DEFEND: { forwardOffset: -0.02, tuckInsideBias: 0.08, pressingBias: 0.98, riskBias: 0.95, holdPositionBias: 1.08 },
      SUPPORT: { forwardOffset: 0.03, tuckInsideBias: 0.14, pressingBias: 1.05, riskBias: 1.18, holdPositionBias: 0.88 },
      ATTACK: { forwardOffset: 0.1, tuckInsideBias: 0.18, pressingBias: 1.12, riskBias: 1.38, holdPositionBias: 0.7 },
    },
    decisionWeights: { passShort: 1.05, passDirect: 1.15, cross: 0.75, dribble: 1.45, shoot: 1.45, hold: 0.85, clear: 0.4, press: 1.02 },
    widthBias: 0.22,
    roamFreedom: 0.65,
  },
  ADVANCED_FORWARD: {
    id: 'ADVANCED_FORWARD',
    name: 'Advanced Forward',
    shortName: 'AF',
    description: 'Leads the line on the shoulder of the last defender, attacking space and finishing chances.',
    naturalPositions: ['ST'],
    availableDuties: ['ATTACK'],
    keyAttributes: [tech('finishing'), tech('dribbling'), tech('firstTouch'), mental('offTheBall'), mental('composure'), phys('pace')],
    secondaryAttributes: [tech('heading'), tech('technique'), mental('anticipation'), mental('decisions'), phys('acceleration'), phys('balance')],
    dutyModifiers: {
      DEFEND: { forwardOffset: -0.03, tuckInsideBias: 0.04, pressingBias: 0.95, riskBias: 1.05, holdPositionBias: 0.95 },
      SUPPORT: { forwardOffset: 0.01, tuckInsideBias: 0.05, pressingBias: 1.02, riskBias: 1.22, holdPositionBias: 0.82 },
      ATTACK: { forwardOffset: 0.07, tuckInsideBias: 0.06, pressingBias: 1.08, riskBias: 1.42, holdPositionBias: 0.65 },
    },
    decisionWeights: { passShort: 0.85, passDirect: 0.9, cross: 0.45, dribble: 1.3, shoot: 1.65, hold: 0.85, clear: 0.3, press: 1.0 },
    widthBias: 0.08,
    roamFreedom: 0.6,
  },
  PRESSING_FORWARD: {
    id: 'PRESSING_FORWARD',
    name: 'Pressing Forward',
    shortName: 'PF',
    description: 'Harrasses defenders relentlessly, closes passing lanes, and forces turnovers high up the pitch.',
    naturalPositions: ['ST'],
    availableDuties: ['DEFEND', 'SUPPORT', 'ATTACK'],
    keyAttributes: [tech('finishing'), mental('aggression'), mental('workRate'), mental('offTheBall'), phys('stamina'), phys('pace')],
    secondaryAttributes: [tech('firstTouch'), tech('tackling'), mental('bravery'), mental('anticipation'), mental('teamwork'), phys('strength')],
    dutyModifiers: {
      DEFEND: { forwardOffset: -0.05, tuckInsideBias: 0.04, pressingBias: 1.38, riskBias: 0.95, holdPositionBias: 0.95 },
      SUPPORT: { forwardOffset: 0.0, tuckInsideBias: 0.04, pressingBias: 1.32, riskBias: 1.15, holdPositionBias: 0.85 },
      ATTACK: { forwardOffset: 0.05, tuckInsideBias: 0.05, pressingBias: 1.28, riskBias: 1.32, holdPositionBias: 0.72 },
    },
    decisionWeights: { passShort: 0.95, passDirect: 0.95, cross: 0.45, dribble: 1.15, shoot: 1.45, hold: 0.95, clear: 0.4, press: 1.55 },
    widthBias: 0.05,
    roamFreedom: 0.58,
  },
};

export const FORMATION_PRESETS: Record<FormationId, FormationSlotDef[]> = {
  '4-3-3': [
    { slotIndex: 0, position: 'GK', defaultRole: 'SWEEPER_KEEPER', defaultDuty: 'DEFEND', x: 0.06, y: 0.5, allowedRoles: ['SWEEPER_KEEPER'] },
    { slotIndex: 1, position: 'DL', defaultRole: 'WING_BACK', defaultDuty: 'SUPPORT', x: 0.23, y: 0.14, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 2, position: 'DC', defaultRole: 'BALL_PLAYING_DEFENDER', defaultDuty: 'DEFEND', x: 0.21, y: 0.37, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 3, position: 'DC', defaultRole: 'CENTRAL_DEFENDER', defaultDuty: 'DEFEND', x: 0.21, y: 0.63, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 4, position: 'DR', defaultRole: 'WING_BACK', defaultDuty: 'SUPPORT', x: 0.23, y: 0.86, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 5, position: 'DM', defaultRole: 'DEEP_LYING_PLAYMAKER', defaultDuty: 'DEFEND', x: 0.39, y: 0.5, allowedRoles: ['DEFENSIVE_MIDFIELDER', 'DEEP_LYING_PLAYMAKER'] },
    { slotIndex: 6, position: 'MC', defaultRole: 'BOX_TO_BOX', defaultDuty: 'SUPPORT', x: 0.54, y: 0.34, allowedRoles: ['BOX_TO_BOX', 'MEZZALA', 'DEEP_LYING_PLAYMAKER'] },
    { slotIndex: 7, position: 'MC', defaultRole: 'MEZZALA', defaultDuty: 'ATTACK', x: 0.54, y: 0.66, allowedRoles: ['MEZZALA', 'BOX_TO_BOX', 'DEEP_LYING_PLAYMAKER'] },
    { slotIndex: 8, position: 'AML', defaultRole: 'INSIDE_FORWARD', defaultDuty: 'ATTACK', x: 0.72, y: 0.18, allowedRoles: ['INSIDE_FORWARD', 'WINGER'] },
    { slotIndex: 9, position: 'ST', defaultRole: 'ADVANCED_FORWARD', defaultDuty: 'ATTACK', x: 0.85, y: 0.5, allowedRoles: ['ADVANCED_FORWARD', 'PRESSING_FORWARD'] },
    { slotIndex: 10, position: 'AMR', defaultRole: 'WINGER', defaultDuty: 'SUPPORT', x: 0.72, y: 0.82, allowedRoles: ['WINGER', 'INSIDE_FORWARD'] },
  ],
  '4-2-3-1': [
    { slotIndex: 0, position: 'GK', defaultRole: 'SWEEPER_KEEPER', defaultDuty: 'DEFEND', x: 0.06, y: 0.5, allowedRoles: ['SWEEPER_KEEPER'] },
    { slotIndex: 1, position: 'DL', defaultRole: 'WING_BACK', defaultDuty: 'SUPPORT', x: 0.23, y: 0.14, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 2, position: 'DC', defaultRole: 'BALL_PLAYING_DEFENDER', defaultDuty: 'DEFEND', x: 0.21, y: 0.37, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 3, position: 'DC', defaultRole: 'CENTRAL_DEFENDER', defaultDuty: 'DEFEND', x: 0.21, y: 0.63, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 4, position: 'DR', defaultRole: 'INVERTED_FULL_BACK', defaultDuty: 'DEFEND', x: 0.23, y: 0.86, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 5, position: 'DM', defaultRole: 'DEEP_LYING_PLAYMAKER', defaultDuty: 'DEFEND', x: 0.4, y: 0.37, allowedRoles: ['DEFENSIVE_MIDFIELDER', 'DEEP_LYING_PLAYMAKER'] },
    { slotIndex: 6, position: 'DM', defaultRole: 'DEFENSIVE_MIDFIELDER', defaultDuty: 'SUPPORT', x: 0.4, y: 0.63, allowedRoles: ['DEFENSIVE_MIDFIELDER', 'DEEP_LYING_PLAYMAKER'] },
    { slotIndex: 7, position: 'AML', defaultRole: 'INSIDE_FORWARD', defaultDuty: 'ATTACK', x: 0.69, y: 0.18, allowedRoles: ['INSIDE_FORWARD', 'WINGER'] },
    { slotIndex: 8, position: 'AMC', defaultRole: 'ATTACKING_MIDFIELDER', defaultDuty: 'SUPPORT', x: 0.67, y: 0.5, allowedRoles: ['ATTACKING_MIDFIELDER'] },
    { slotIndex: 9, position: 'AMR', defaultRole: 'WINGER', defaultDuty: 'SUPPORT', x: 0.69, y: 0.82, allowedRoles: ['WINGER', 'INSIDE_FORWARD'] },
    { slotIndex: 10, position: 'ST', defaultRole: 'ADVANCED_FORWARD', defaultDuty: 'ATTACK', x: 0.85, y: 0.5, allowedRoles: ['ADVANCED_FORWARD', 'PRESSING_FORWARD'] },
  ],
  '4-4-2': [
    { slotIndex: 0, position: 'GK', defaultRole: 'SWEEPER_KEEPER', defaultDuty: 'DEFEND', x: 0.06, y: 0.5, allowedRoles: ['SWEEPER_KEEPER'] },
    { slotIndex: 1, position: 'DL', defaultRole: 'WING_BACK', defaultDuty: 'SUPPORT', x: 0.22, y: 0.14, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 2, position: 'DC', defaultRole: 'CENTRAL_DEFENDER', defaultDuty: 'DEFEND', x: 0.2, y: 0.37, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 3, position: 'DC', defaultRole: 'BALL_PLAYING_DEFENDER', defaultDuty: 'DEFEND', x: 0.2, y: 0.63, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 4, position: 'DR', defaultRole: 'WING_BACK', defaultDuty: 'DEFEND', x: 0.22, y: 0.86, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 5, position: 'ML', defaultRole: 'WINGER', defaultDuty: 'ATTACK', x: 0.53, y: 0.14, allowedRoles: ['WINGER', 'INSIDE_FORWARD'] },
    { slotIndex: 6, position: 'MC', defaultRole: 'DEEP_LYING_PLAYMAKER', defaultDuty: 'DEFEND', x: 0.5, y: 0.38, allowedRoles: ['DEEP_LYING_PLAYMAKER', 'BOX_TO_BOX', 'MEZZALA'] },
    { slotIndex: 7, position: 'MC', defaultRole: 'BOX_TO_BOX', defaultDuty: 'SUPPORT', x: 0.5, y: 0.62, allowedRoles: ['BOX_TO_BOX', 'DEEP_LYING_PLAYMAKER', 'MEZZALA'] },
    { slotIndex: 8, position: 'MR', defaultRole: 'INSIDE_FORWARD', defaultDuty: 'SUPPORT', x: 0.53, y: 0.86, allowedRoles: ['WINGER', 'INSIDE_FORWARD'] },
    { slotIndex: 9, position: 'ST', defaultRole: 'ADVANCED_FORWARD', defaultDuty: 'ATTACK', x: 0.84, y: 0.38, allowedRoles: ['ADVANCED_FORWARD', 'PRESSING_FORWARD'] },
    { slotIndex: 10, position: 'ST', defaultRole: 'PRESSING_FORWARD', defaultDuty: 'SUPPORT', x: 0.82, y: 0.62, allowedRoles: ['PRESSING_FORWARD', 'ADVANCED_FORWARD'] },
  ],
  '3-5-2': [
    { slotIndex: 0, position: 'GK', defaultRole: 'SWEEPER_KEEPER', defaultDuty: 'DEFEND', x: 0.06, y: 0.5, allowedRoles: ['SWEEPER_KEEPER'] },
    { slotIndex: 1, position: 'DC', defaultRole: 'CENTRAL_DEFENDER', defaultDuty: 'DEFEND', x: 0.21, y: 0.27, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 2, position: 'DC', defaultRole: 'BALL_PLAYING_DEFENDER', defaultDuty: 'DEFEND', x: 0.2, y: 0.5, allowedRoles: ['BALL_PLAYING_DEFENDER', 'CENTRAL_DEFENDER'] },
    { slotIndex: 3, position: 'DC', defaultRole: 'CENTRAL_DEFENDER', defaultDuty: 'DEFEND', x: 0.21, y: 0.73, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 4, position: 'WBL', defaultRole: 'WING_BACK', defaultDuty: 'ATTACK', x: 0.44, y: 0.12, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 5, position: 'DM', defaultRole: 'DEFENSIVE_MIDFIELDER', defaultDuty: 'DEFEND', x: 0.38, y: 0.5, allowedRoles: ['DEFENSIVE_MIDFIELDER', 'DEEP_LYING_PLAYMAKER'] },
    { slotIndex: 6, position: 'MC', defaultRole: 'BOX_TO_BOX', defaultDuty: 'SUPPORT', x: 0.55, y: 0.35, allowedRoles: ['BOX_TO_BOX', 'MEZZALA', 'DEEP_LYING_PLAYMAKER'] },
    { slotIndex: 7, position: 'MC', defaultRole: 'MEZZALA', defaultDuty: 'ATTACK', x: 0.55, y: 0.65, allowedRoles: ['MEZZALA', 'BOX_TO_BOX', 'DEEP_LYING_PLAYMAKER'] },
    { slotIndex: 8, position: 'WBR', defaultRole: 'WING_BACK', defaultDuty: 'SUPPORT', x: 0.44, y: 0.88, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 9, position: 'ST', defaultRole: 'ADVANCED_FORWARD', defaultDuty: 'ATTACK', x: 0.84, y: 0.38, allowedRoles: ['ADVANCED_FORWARD', 'PRESSING_FORWARD'] },
    { slotIndex: 10, position: 'ST', defaultRole: 'PRESSING_FORWARD', defaultDuty: 'SUPPORT', x: 0.82, y: 0.62, allowedRoles: ['PRESSING_FORWARD', 'ADVANCED_FORWARD'] },
  ],
  '3-4-2-1': [
    { slotIndex: 0, position: 'GK', defaultRole: 'SWEEPER_KEEPER', defaultDuty: 'DEFEND', x: 0.06, y: 0.5, allowedRoles: ['SWEEPER_KEEPER'] },
    { slotIndex: 1, position: 'DC', defaultRole: 'CENTRAL_DEFENDER', defaultDuty: 'DEFEND', x: 0.21, y: 0.27, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 2, position: 'DC', defaultRole: 'BALL_PLAYING_DEFENDER', defaultDuty: 'DEFEND', x: 0.2, y: 0.5, allowedRoles: ['BALL_PLAYING_DEFENDER', 'CENTRAL_DEFENDER'] },
    { slotIndex: 3, position: 'DC', defaultRole: 'CENTRAL_DEFENDER', defaultDuty: 'DEFEND', x: 0.21, y: 0.73, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 4, position: 'WBL', defaultRole: 'WING_BACK', defaultDuty: 'ATTACK', x: 0.45, y: 0.12, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 5, position: 'MC', defaultRole: 'DEEP_LYING_PLAYMAKER', defaultDuty: 'DEFEND', x: 0.46, y: 0.38, allowedRoles: ['DEEP_LYING_PLAYMAKER', 'BOX_TO_BOX', 'DEFENSIVE_MIDFIELDER'] },
    { slotIndex: 6, position: 'MC', defaultRole: 'BOX_TO_BOX', defaultDuty: 'SUPPORT', x: 0.46, y: 0.62, allowedRoles: ['BOX_TO_BOX', 'MEZZALA', 'DEEP_LYING_PLAYMAKER'] },
    { slotIndex: 7, position: 'WBR', defaultRole: 'WING_BACK', defaultDuty: 'SUPPORT', x: 0.45, y: 0.88, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 8, position: 'AMC', defaultRole: 'ATTACKING_MIDFIELDER', defaultDuty: 'ATTACK', x: 0.68, y: 0.33, allowedRoles: ['ATTACKING_MIDFIELDER', 'INSIDE_FORWARD'] },
    { slotIndex: 9, position: 'AMC', defaultRole: 'ATTACKING_MIDFIELDER', defaultDuty: 'SUPPORT', x: 0.68, y: 0.67, allowedRoles: ['ATTACKING_MIDFIELDER', 'INSIDE_FORWARD'] },
    { slotIndex: 10, position: 'ST', defaultRole: 'ADVANCED_FORWARD', defaultDuty: 'ATTACK', x: 0.85, y: 0.5, allowedRoles: ['ADVANCED_FORWARD', 'PRESSING_FORWARD'] },
  ],
  '5-3-2': [
    { slotIndex: 0, position: 'GK', defaultRole: 'SWEEPER_KEEPER', defaultDuty: 'DEFEND', x: 0.06, y: 0.5, allowedRoles: ['SWEEPER_KEEPER'] },
    { slotIndex: 1, position: 'WBL', defaultRole: 'WING_BACK', defaultDuty: 'SUPPORT', x: 0.3, y: 0.13, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 2, position: 'DC', defaultRole: 'CENTRAL_DEFENDER', defaultDuty: 'DEFEND', x: 0.2, y: 0.3, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 3, position: 'DC', defaultRole: 'BALL_PLAYING_DEFENDER', defaultDuty: 'DEFEND', x: 0.19, y: 0.5, allowedRoles: ['BALL_PLAYING_DEFENDER', 'CENTRAL_DEFENDER'] },
    { slotIndex: 4, position: 'DC', defaultRole: 'CENTRAL_DEFENDER', defaultDuty: 'DEFEND', x: 0.2, y: 0.7, allowedRoles: ['CENTRAL_DEFENDER', 'BALL_PLAYING_DEFENDER'] },
    { slotIndex: 5, position: 'WBR', defaultRole: 'WING_BACK', defaultDuty: 'SUPPORT', x: 0.3, y: 0.87, allowedRoles: ['WING_BACK', 'INVERTED_FULL_BACK'] },
    { slotIndex: 6, position: 'MC', defaultRole: 'DEEP_LYING_PLAYMAKER', defaultDuty: 'DEFEND', x: 0.48, y: 0.5, allowedRoles: ['DEEP_LYING_PLAYMAKER', 'DEFENSIVE_MIDFIELDER', 'BOX_TO_BOX'] },
    { slotIndex: 7, position: 'MC', defaultRole: 'BOX_TO_BOX', defaultDuty: 'SUPPORT', x: 0.54, y: 0.32, allowedRoles: ['BOX_TO_BOX', 'MEZZALA', 'DEEP_LYING_PLAYMAKER'] },
    { slotIndex: 8, position: 'MC', defaultRole: 'MEZZALA', defaultDuty: 'ATTACK', x: 0.54, y: 0.68, allowedRoles: ['MEZZALA', 'BOX_TO_BOX', 'DEEP_LYING_PLAYMAKER'] },
    { slotIndex: 9, position: 'ST', defaultRole: 'ADVANCED_FORWARD', defaultDuty: 'ATTACK', x: 0.84, y: 0.38, allowedRoles: ['ADVANCED_FORWARD', 'PRESSING_FORWARD'] },
    { slotIndex: 10, position: 'ST', defaultRole: 'PRESSING_FORWARD', defaultDuty: 'SUPPORT', x: 0.82, y: 0.62, allowedRoles: ['PRESSING_FORWARD', 'ADVANCED_FORWARD'] },
  ],
};

/** Reads a 1..20 visible attribute from a Player using an AttributeRef. */
export function getPlayerAttribute(player: Player, ref: AttributeRef): number {
  const val =
    ref.category === 'technical'
      ? player.technical[ref.key]
      : ref.category === 'mental'
        ? player.mental[ref.key]
        : ref.category === 'physical'
          ? player.physical[ref.key]
          : player.goalkeeping[ref.key];
  return Number.isFinite(val) ? val : 10;
}

/**
 * Evaluates a player's attribute suitability (1..20 scale) for a given tactical role,
 * weighting key role attributes (68%) and secondary attributes (32%).
 */
export function computeRoleSuitability(player: Player, role: PlayerRoleId): number {
  const def = ROLE_DEFINITIONS[role];
  const avgRefs = (refs: readonly AttributeRef[]): number => {
    if (refs.length === 0) return 10;
    let sum = 0;
    for (const ref of refs) {
      sum += getPlayerAttribute(player, ref);
    }
    return sum / refs.length;
  };
  const keyAvg = avgRefs(def.keyAttributes);
  const secAvg = avgRefs(def.secondaryAttributes);
  const weighted = keyAvg * 0.68 + secAvg * 0.32;
  return Math.max(1, Math.min(20, Number(weighted.toFixed(2))));
}

function scoreSlotFit(player: Player, slot: FormationSlotDef): number {
  const posFam = Math.max(1, Math.min(20, player.positions[slot.position] ?? 1));
  const roleSuit = computeRoleSuitability(player, slot.defaultRole);
  const caScore = (Math.max(1, Math.min(200, player.hidden.ca)) / 200) * 55;
  const conditionScore = (Math.max(0, Math.min(100, player.condition)) / 100) * 18;
  const sharpnessScore = (Math.max(0, Math.min(100, player.sharpness)) / 100) * 8;
  const knockPenalty = player.knockSeverity * 15;
  const readinessBonus = conditionScore + sharpnessScore - knockPenalty;

  if (slot.position === 'GK') {
    if (posFam < 10) {
      return -5000 + posFam * 10 + roleSuit * 2;
    }
    return 1000 + posFam * 14 + roleSuit * 5 + caScore + readinessBonus;
  }

  if (player.primaryPosition === 'GK' || (player.positions.GK >= 15 && posFam < 10)) {
    return -5000 + posFam * 5;
  }

  const famScore =
    posFam >= 18
      ? 120 + (posFam - 18) * 6
      : posFam >= 14
        ? 85 + (posFam - 14) * 8
        : posFam * 4.5;

  return famScore + roleSuit * 3.2 + caScore + readinessBonus;
}

/**
 * Hungarian algorithm maximizing total fit weight for `n` slots across `m >= n` candidates.
 * Guarantees globally optimal XI selection without scarce positions being stolen.
 */
function maximizeBipartiteAssignment(weights: number[][]): number[] {
  const n = weights.length;
  const m = n === 0 ? 0 : weights[0].length;
  if (n === 0 || m === 0) return [];

  let maxWeight = -Infinity;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      if (weights[i][j] > maxWeight) maxWeight = weights[i][j];
    }
  }

  const u = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(m + 1).fill(0);
  const p = new Array<number>(m + 1).fill(0);
  const way = new Array<number>(m + 1).fill(0);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(m + 1).fill(Infinity);
    const used = new Array<boolean>(m + 1).fill(false);

    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;

      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cost = maxWeight - weights[i0 - 1][j - 1];
        const cur = cost - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }

      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const assignment = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) {
    if (p[j] > 0) {
      assignment[p[j] - 1] = j - 1;
    }
  }
  return assignment;
}

function isPlayerEligible(player: Player): boolean {
  return player.injuryDaysRemaining <= 0 && player.suspendedMatches <= 0;
}

/**
 * Builds a default Tactic for a club, auto-selecting the best-fit 11 eligible starters
 * across the formation slots plus up to a 9-man bench (including a backup GK if available).
 */
export function createDefaultTactic(
  clubId: string,
  squad: Player[],
  formation: FormationId = '4-2-3-1',
): Tactic {
  const preset = FORMATION_PRESETS[formation];
  const sortedSquad = [...squad].sort((a, b) => a.id.localeCompare(b.id));
  const eligible = sortedSquad.filter(isPlayerEligible);
  const unavailable = sortedSquad
    .filter((p) => !isPlayerEligible(p))
    .sort((a, b) => a.injuryDaysRemaining + a.suspendedMatches - (b.injuryDaysRemaining + b.suspendedMatches));

  const starterPool = eligible.length >= preset.length ? eligible : [...eligible, ...unavailable];

  const assignedIds = new Set<string>();
  const slotPlayerIds = new Array<string>(preset.length).fill('');

  if (starterPool.length >= preset.length) {
    const weights = preset.map((slot) => starterPool.map((p) => scoreSlotFit(p, slot)));
    const matched = maximizeBipartiteAssignment(weights);
    for (let i = 0; i < preset.length; i++) {
      const player = starterPool[matched[i]];
      if (player) {
        slotPlayerIds[i] = player.id;
        assignedIds.add(player.id);
      }
    }
  } else {
    // Fallback for tiny squads (< 11 players)
    for (let i = 0; i < preset.length; i++) {
      let bestIdx = -1;
      let bestScore = -Infinity;
      for (let j = 0; j < starterPool.length; j++) {
        if (assignedIds.has(starterPool[j].id)) continue;
        const score = scoreSlotFit(starterPool[j], preset[i]);
        if (score > bestScore) {
          bestScore = score;
          bestIdx = j;
        }
      }
      if (bestIdx >= 0) {
        slotPlayerIds[i] = starterPool[bestIdx].id;
        assignedIds.add(starterPool[bestIdx].id);
      }
    }
  }

  const slots: TacticSlot[] = preset.map((def, idx) => ({
    slotIndex: def.slotIndex,
    position: def.position,
    role: def.defaultRole,
    duty: def.defaultDuty,
    playerId: slotPlayerIds[idx],
    x: def.x,
    y: def.y,
  }));

  // Build up to 9-player bench from eligible unused players first (1 backup GK + versatile depth)
  const unusedEligible = eligible.filter((p) => !assignedIds.has(p.id));
  const benchIds: string[] = [];
  const benchSet = new Set<string>();

  const backupGk = unusedEligible
    .filter((p) => p.positions.GK >= 14)
    .sort((a, b) => b.hidden.ca - a.hidden.ca || a.id.localeCompare(b.id))[0];
  if (backupGk) {
    benchIds.push(backupGk.id);
    benchSet.add(backupGk.id);
  }

  const versatilityScore = (p: Player): number => {
    let competentPositions = 0;
    for (const val of Object.values(p.positions)) {
      if (val >= 14) competentPositions++;
    }
    return p.hidden.ca + competentPositions * 3 + p.condition * 0.2 - p.knockSeverity * 12;
  };

  const remainingOutfield = unusedEligible
    .filter((p) => !benchSet.has(p.id))
    .sort((a, b) => versatilityScore(b) - versatilityScore(a) || a.id.localeCompare(b.id));

  for (const p of remainingOutfield) {
    if (benchIds.length >= 9) break;
    benchIds.push(p.id);
    benchSet.add(p.id);
  }

  // Average starter positional familiarity feeds baseline tactic familiarity
  const playerMap = new Map(sortedSquad.map((p) => [p.id, p]));
  let famSum = 0;
  let famCount = 0;
  for (const s of slots) {
    const p = playerMap.get(s.playerId);
    if (p) {
      famSum += p.positions[s.position] ?? 10;
      famCount++;
    }
  }
  const avgFam = famCount > 0 ? famSum / famCount : 18;
  const familiarity = Math.max(45, Math.min(90, Math.round(58 + (avgFam / 20) * 18)));

  return {
    id: `tactic-${clubId}-default`,
    clubId,
    name: `Default ${formation}`,
    formation,
    mentality: 'BALANCED',
    instructions: { ...DEFAULT_TEAM_INSTRUCTIONS },
    slots,
    benchIds,
    familiarity,
  };
}
