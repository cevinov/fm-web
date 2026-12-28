import type { SeededRng } from '../prng.js';
import type { Player, PositionCode } from '../types/domain.js';
import type { MatchPlayerFrame, MatchSide, PlayerMatchReadiness } from '../types/match.js';
import type {
  DefensiveLineLevel,
  Duty,
  Mentality,
  PassingDirectness,
  PlayerRoleId,
  PlayerSlotInstruction,
  PressingIntensity,
  Tactic,
  TempoLevel,
  WidthLevel,
} from '../types/tactics.js';
import { ROLE_DEFINITIONS } from '../tactics/roles.js';
import { computeEffectiveAttribute } from './readiness.js';
import {
  BallState,
  GOAL_Y_CENTER,
  PITCH_LENGTH,
  PITCH_WIDTH,
  calculateShotXg,
  clampNumber,
  clampPitchX,
  clampPitchY,
  computeOffsideLineX,
  isPlayerInOffsidePosition,
  otherSide,
} from './physics.js';
import { DEFAULT_MATCH_CONFIG, type MatchEngineConfig } from './config.js';

export interface MatchGameState {
  minute: number;
  homeScoreDiff: number;
}

export interface LiveTeamModifiers {
  mentalBoost: number;
  techBoost: number;
  physBoost: number;
  pressingBoost: number;
  disciplineModifier: number;
}

export interface AgentState {
  playerId: string;
  clubSide: MatchSide;
  shirtNumber: number;
  name: string;
  player: Player;
  slotIndex: number;
  position: PositionCode;
  role: PlayerRoleId;
  duty: Duty;
  baseSlotX: number;
  baseSlotY: number;
  instructions?: PlayerSlotInstruction;

  x: number;
  y: number;
  vx: number;
  vy: number;
  targetX: number;
  targetY: number;

  initialCondition: number;
  condition: number;
  liveKnockSeverity: 0 | 1 | 2;
  lastAttrRefreshCondition: number;

  actionCooldown: number;
  tackleCooldown: number;
  yellowCards: number;
  redCard: boolean;
  onPitch: boolean;
  subbedOut: boolean;
  subbedIn: boolean;
  minutesPlayed: number;

  baseReadiness: PlayerMatchReadiness;
  liveReadiness: PlayerMatchReadiness;

  // Cached effective attributes [1..22]
  effPace: number;
  effAccel: number;
  effAgility: number;
  effBalance: number;
  effStrength: number;
  effJumpingReach: number;
  effDribbling: number;
  effPassing: number;
  effCrossing: number;
  effFinishing: number;
  effHeading: number;
  effLongShots: number;
  effFirstTouch: number;
  effTechnique: number;
  effTackling: number;
  effMarking: number;
  effAnticipation: number;
  effComposure: number;
  effConcentration: number;
  effDecisions: number;
  effOffTheBall: number;
  effPositioning: number;
  effVision: number;
  effWorkRate: number;
  effAggression: number;
  effBravery: number;
  effGkReflexes: number;
  effGkHandling: number;
  effGkOneOnOnes: number;
  effGkRushingOut: number;
  effGkAerialReach: number;
  effGkKicking: number;
  effGkCommand: number;

  // Match contributions for rating & report
  goals: number;
  assists: number;
  ownGoals: number;
  shots: number;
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
  penaltiesMissed: number;
}

export type OnBallDecision =
  | { type: 'SHOOT'; xg: number; isOneOnOne: boolean; pressure: number }
  | { type: 'CROSS'; targetAgent: AgentState }
  | { type: 'PASS'; targetAgent: AgentState; isDirect: boolean }
  | { type: 'DRIBBLE'; dirX: number; dirY: number }
  | { type: 'CLEAR' }
  | { type: 'HOLD' };

const MENTALITY_ATTACK_SHIFT: Record<Mentality, number> = {
  VERY_DEFENSIVE: -0.09,
  DEFENSIVE: -0.06,
  CAUTIOUS: -0.03,
  BALANCED: 0.0,
  POSITIVE: 0.035,
  ATTACKING: 0.07,
  VERY_ATTACKING: 0.1,
};

const MENTALITY_RISK_MULT: Record<Mentality, number> = {
  VERY_DEFENSIVE: 0.72,
  DEFENSIVE: 0.82,
  CAUTIOUS: 0.9,
  BALANCED: 1.0,
  POSITIVE: 1.12,
  ATTACKING: 1.25,
  VERY_ATTACKING: 1.38,
};

const WIDTH_SCALE: Record<WidthLevel, number> = {
  FAIRLY_NARROW: 0.78,
  STANDARD: 1.0,
  FAIRLY_WIDE: 1.16,
  WIDE: 1.32,
};

const DEF_LINE_SHIFT: Record<DefensiveLineLevel, number> = {
  MUCH_LOWER: -0.09,
  LOWER: -0.045,
  STANDARD: 0.0,
  HIGHER: 0.055,
  MUCH_HIGHER: 0.1,
};

const PRESSING_SCALE: Record<PressingIntensity, number> = {
  MUCH_LESS_OFTEN: 0.65,
  LESS_OFTEN: 0.82,
  STANDARD: 1.0,
  MORE_OFTEN: 1.22,
  MUCH_MORE_OFTEN: 1.45,
};

const TEMPO_COOLDOWN_MULT: Record<TempoLevel, number> = {
  MUCH_LOWER: 1.35,
  LOWER: 1.16,
  STANDARD: 1.0,
  HIGHER: 0.84,
  MUCH_HIGHER: 0.7,
};

const DIRECTNESS_IDEAL_DIST: Record<PassingDirectness, number> = {
  MUCH_SHORTER: 11,
  SHORTER: 15,
  STANDARD: 20,
  MORE_DIRECT: 27,
  MUCH_MORE_DIRECT: 34,
};

function computeLiveConditionFactor(condition: number): number {
  if (condition >= 95) {
    return 1.0 + ((condition - 95) / 5) * 0.02;
  }
  if (condition >= 85) {
    return 0.94 + ((condition - 85) / 10) * 0.06;
  }
  const deficit = 85 - condition;
  return Math.max(0.32, 0.94 - 0.011 * deficit - 0.00025 * deficit * deficit);
}

/**
 * Updates `agent.liveReadiness` and caches effective attributes `[1..22]`
 * from base readiness, live condition drop, in-match knocks, and team talk/shout boosts.
 */
export function refreshAgentEffectiveAttrs(
  agent: AgentState,
  modifiers: LiveTeamModifiers,
): void {
  const base = agent.baseReadiness;
  const initCondFactor = computeLiveConditionFactor(agent.initialCondition);
  const liveCondFactor = computeLiveConditionFactor(agent.condition);
  const condRatio = clampNumber(liveCondFactor / Math.max(0.35, initCondFactor), 0.4, 1.08);

  const knockDelta = Math.max(0, agent.liveKnockSeverity - agent.player.knockSeverity);
  const knockPhysMult = knockDelta === 0 ? 1.0 : knockDelta === 1 ? 0.86 : 0.68;
  const knockTechMult = knockDelta === 0 ? 1.0 : knockDelta === 1 ? 0.93 : 0.82;
  const knockMentMult = knockDelta === 0 ? 1.0 : knockDelta === 1 ? 0.94 : 0.85;

  const techMult = clampNumber(
    base.technicalMultiplier * (0.52 + 0.48 * condRatio) * knockTechMult * (1 + modifiers.techBoost),
    0.28,
    1.35,
  );
  const mentalMult = clampNumber(
    base.mentalMultiplier * (0.45 + 0.55 * condRatio) * knockMentMult * (1 + modifiers.mentalBoost),
    0.28,
    1.35,
  );
  const physMult = clampNumber(
    base.physicalMultiplier * condRatio * knockPhysMult * (1 + modifiers.physBoost),
    0.25,
    1.3,
  );
  const gkMult = clampNumber(
    base.gkMultiplier * (0.55 + 0.45 * condRatio) * knockTechMult * (1 + modifiers.mentalBoost * 0.6),
    0.28,
    1.35,
  );

  agent.liveReadiness = {
    ...base,
    technicalMultiplier: techMult,
    mentalMultiplier: mentalMult,
    physicalMultiplier: physMult,
    gkMultiplier: gkMult,
  };
  agent.lastAttrRefreshCondition = agent.condition;

  const p = agent.player;
  const lr = agent.liveReadiness;
  agent.effPace = computeEffectiveAttribute(p.physical.pace, lr, 'physical');
  agent.effAccel = computeEffectiveAttribute(p.physical.acceleration, lr, 'physical');
  agent.effAgility = computeEffectiveAttribute(p.physical.agility, lr, 'physical');
  agent.effBalance = computeEffectiveAttribute(p.physical.balance, lr, 'physical');
  agent.effStrength = computeEffectiveAttribute(p.physical.strength, lr, 'physical');
  agent.effJumpingReach = computeEffectiveAttribute(p.physical.jumpingReach, lr, 'physical');

  agent.effDribbling = computeEffectiveAttribute(p.technical.dribbling, lr, 'technical');
  agent.effPassing = computeEffectiveAttribute(p.technical.passing, lr, 'technical');
  agent.effCrossing = computeEffectiveAttribute(p.technical.crossing, lr, 'technical');
  agent.effFinishing = computeEffectiveAttribute(p.technical.finishing, lr, 'technical');
  agent.effHeading = computeEffectiveAttribute(p.technical.heading, lr, 'technical');
  agent.effLongShots = computeEffectiveAttribute(p.technical.longShots, lr, 'technical');
  agent.effFirstTouch = computeEffectiveAttribute(p.technical.firstTouch, lr, 'technical');
  agent.effTechnique = computeEffectiveAttribute(p.technical.technique, lr, 'technical');
  agent.effTackling = computeEffectiveAttribute(p.technical.tackling, lr, 'technical');
  agent.effMarking = computeEffectiveAttribute(p.technical.marking, lr, 'technical');

  agent.effAnticipation = computeEffectiveAttribute(p.mental.anticipation, lr, 'mental');
  agent.effComposure = computeEffectiveAttribute(p.mental.composure, lr, 'mental');
  agent.effConcentration = computeEffectiveAttribute(p.mental.concentration, lr, 'mental');
  agent.effDecisions = computeEffectiveAttribute(p.mental.decisions, lr, 'mental');
  agent.effOffTheBall = computeEffectiveAttribute(p.mental.offTheBall, lr, 'mental');
  agent.effPositioning = computeEffectiveAttribute(p.mental.positioning, lr, 'mental');
  agent.effVision = computeEffectiveAttribute(p.mental.vision, lr, 'mental');
  agent.effWorkRate = computeEffectiveAttribute(p.mental.workRate, lr, 'mental');
  agent.effAggression = computeEffectiveAttribute(p.mental.aggression, lr, 'mental');
  agent.effBravery = computeEffectiveAttribute(p.mental.bravery, lr, 'mental');

  agent.effGkReflexes = computeEffectiveAttribute(p.goalkeeping.reflexes, lr, 'gk');
  agent.effGkHandling = computeEffectiveAttribute(p.goalkeeping.handling, lr, 'gk');
  agent.effGkOneOnOnes = computeEffectiveAttribute(p.goalkeeping.oneOnOnes, lr, 'gk');
  agent.effGkRushingOut = computeEffectiveAttribute(p.goalkeeping.rushingOut, lr, 'gk');
  agent.effGkAerialReach = computeEffectiveAttribute(p.goalkeeping.aerialReach, lr, 'gk');
  agent.effGkKicking = computeEffectiveAttribute(p.goalkeeping.kicking, lr, 'gk');
  agent.effGkCommand = computeEffectiveAttribute(p.goalkeeping.commandOfArea, lr, 'gk');
}

export function createAgentFromPlayer(
  player: Player,
  side: MatchSide,
  slotIndex: number,
  position: PositionCode,
  role: PlayerRoleId,
  duty: Duty,
  baseSlotX: number,
  baseSlotY: number,
  readiness: PlayerMatchReadiness,
  modifiers: LiveTeamModifiers,
  instructions?: PlayerSlotInstruction,
): AgentState {
  const startNormX = side === 'home' ? baseSlotX * 0.48 : 1 - baseSlotX * 0.48;
  const startNormY = side === 'home' ? baseSlotY : 1 - baseSlotY;
  const startX = clampPitchX(startNormX * PITCH_LENGTH);
  const startY = clampPitchY(startNormY * PITCH_WIDTH);

  const initialCondition = clampNumber(player.condition, 10, 100);
  const agent: AgentState = {
    playerId: player.id,
    clubSide: side,
    shirtNumber: player.shirtNumber,
    name: player.shortName || player.name,
    player,
    slotIndex,
    position,
    role,
    duty,
    baseSlotX,
    baseSlotY,
    instructions,

    x: startX,
    y: startY,
    vx: 0,
    vy: 0,
    targetX: startX,
    targetY: startY,

    initialCondition,
    condition: initialCondition,
    liveKnockSeverity: player.knockSeverity,
    lastAttrRefreshCondition: initialCondition,

    actionCooldown: 0,
    tackleCooldown: 0,
    yellowCards: 0,
    redCard: false,
    onPitch: true,
    subbedOut: false,
    subbedIn: false,
    minutesPlayed: 0,

    baseReadiness: readiness,
    liveReadiness: readiness,

    effPace: 10,
    effAccel: 10,
    effAgility: 10,
    effBalance: 10,
    effStrength: 10,
    effJumpingReach: 10,
    effDribbling: 10,
    effPassing: 10,
    effCrossing: 10,
    effFinishing: 10,
    effHeading: 10,
    effLongShots: 10,
    effFirstTouch: 10,
    effTechnique: 10,
    effTackling: 10,
    effMarking: 10,
    effAnticipation: 10,
    effComposure: 10,
    effConcentration: 10,
    effDecisions: 10,
    effOffTheBall: 10,
    effPositioning: 10,
    effVision: 10,
    effWorkRate: 10,
    effAggression: 10,
    effBravery: 10,
    effGkReflexes: 10,
    effGkHandling: 10,
    effGkOneOnOnes: 10,
    effGkRushingOut: 10,
    effGkAerialReach: 10,
    effGkKicking: 10,
    effGkCommand: 10,

    goals: 0,
    assists: 0,
    ownGoals: 0,
    shots: 0,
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
    penaltiesMissed: 0,
  };

  refreshAgentEffectiveAttrs(agent, modifiers);
  return agent;
}

export function getAttackingX(x: number, side: MatchSide): number {
  return side === 'home' ? x : PITCH_LENGTH - x;
}

export function toWorldX(attackingX: number, side: MatchSide): number {
  return side === 'home' ? attackingX : PITCH_LENGTH - attackingX;
}

const THREATS_BUF: AgentState[] = [];
const MARK_TARGETS: Array<AgentState | null> = new Array(32).fill(null);

/**
 * Updates `agent.targetX` and `agent.targetY` based on tactical formation, role/duty,
 * team instructions, ball state, off-ball support runs, pressing assignments, and GK logic.
 */
export function updateAgentTargets(
  agents: readonly AgentState[],
  ball: BallState,
  homeTactic: Tactic,
  awayTactic: Tactic,
  homeModifiers: LiveTeamModifiers,
  awayModifiers: LiveTeamModifiers,
  gameState?: MatchGameState,
  config: MatchEngineConfig = DEFAULT_MATCH_CONFIG,
): void {
  const attackingSide = ball.ownerSide ?? ball.lastTouchSide ?? 'home';
  const ballNormXHome = ball.x / PITCH_LENGTH;
  const ballNormYHome = ball.y / PITCH_WIDTH;

  // Determine up to 2 primary pressers and 1 goal-side cover defender on the defending side
  const defendingSide = otherSide(attackingSide);
  const defGoalX = defendingSide === 'home' ? 0 : PITCH_LENGTH;
  let presser1Idx = -1;
  let presser2Idx = -1;
  let coverIdx = -1;
  let presser1Score = Infinity;
  let presser2Score = Infinity;
  let coverScore = Infinity;

  let carrier: AgentState | null = null;
  if (ball.ownerPlayerId !== null && ball.ownerSide !== null) {
    for (let i = 0; i < agents.length; i++) {
      if (
        agents[i].onPitch &&
        agents[i].clubSide === ball.ownerSide &&
        agents[i].playerId === ball.ownerPlayerId
      ) {
        carrier = agents[i];
        break;
      }
    }
  }

  const homeOppBackline = findOppBacklineNormX(agents, 'away', 'home');
  const awayOppBackline = findOppBacklineNormX(agents, 'home', 'away');

  const coverSpotX = ball.x * 0.48 + defGoalX * 0.52;
  const coverSpotY = ball.y * 0.45 + GOAL_Y_CENTER * 0.55;

  THREATS_BUF.length = 0;
  let t1: AgentState | null = null;
  let t2: AgentState | null = null;
  let t3: AgentState | null = null;
  let d1 = Infinity;
  let d2 = Infinity;
  let d3 = Infinity;

  for (let i = 0; i < agents.length; i++) {
    MARK_TARGETS[i] = null;
    const a = agents[i];
    if (!a.onPitch || a.clubSide !== attackingSide || a.position === 'GK') continue;
    if (ball.ownerSide === a.clubSide && ball.ownerPlayerId === a.playerId) continue;
    const distGoal = Math.abs(defGoalX - a.x);
    if (distGoal < 40) {
      if (distGoal < d1) {
        d3 = d2; t3 = t2;
        d2 = d1; t2 = t1;
        d1 = distGoal; t1 = a;
      } else if (distGoal < d2) {
        d3 = d2; t3 = t2;
        d2 = distGoal; t2 = a;
      } else if (distGoal < d3) {
        d3 = distGoal; t3 = a;
      }
    }
  }
  if (t1) THREATS_BUF.push(t1);
  if (t2) THREATS_BUF.push(t2);
  if (t3) THREATS_BUF.push(t3);

  for (let i = 0; i < agents.length; i++) {
    const a = agents[i];
    if (!a.onPitch || a.clubSide !== defendingSide || a.position === 'GK') continue;
    const dx = a.x - ball.x;
    const dy = a.y - ball.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    const pressBias = ROLE_DEFINITIONS[a.role].dutyModifiers[a.duty].pressingBias;
    const score = d / (0.65 + 0.35 * pressBias);
    if (score < presser1Score) {
      presser2Score = presser1Score;
      presser2Idx = presser1Idx;
      presser1Score = score;
      presser1Idx = i;
    } else if (score < presser2Score) {
      presser2Score = score;
      presser2Idx = i;
    }

    if (a.baseSlotX <= 0.36) {
      const dcx = a.x - coverSpotX;
      const dcy = a.y - coverSpotY;
      const dc = Math.sqrt(dcx * dcx + dcy * dcy);
      if (dc < coverScore) {
        coverScore = dc;
        coverIdx = i;
      }
    }
  }
  if (coverIdx === presser1Idx) {
    coverIdx = -1;
  }

  const maxMarks = Math.min(3, THREATS_BUF.length);
  for (let t = 0; t < maxMarks; t++) {
    const threat = THREATS_BUF[t];
    let bestDefIdx = -1;
    let bestDist = 22;
    for (let i = 0; i < agents.length; i++) {
      if (i === presser1Idx || i === coverIdx || MARK_TARGETS[i] !== null) continue;
      const a = agents[i];
      if (!a.onPitch || a.clubSide !== defendingSide || a.position === 'GK') continue;
      if (a.baseSlotX > 0.56) continue;
      const dx = a.x - threat.x;
      const dy = a.y - threat.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < bestDist) {
        bestDist = d;
        bestDefIdx = i;
      }
    }
    if (bestDefIdx >= 0 && bestDefIdx < MARK_TARGETS.length) {
      MARK_TARGETS[bestDefIdx] = threat;
    }
  }

  for (let i = 0; i < agents.length; i++) {
    const agent = agents[i];
    if (!agent.onPitch) continue;

    const side = agent.clubSide;
    const tactic = side === 'home' ? homeTactic : awayTactic;
    const modifiers = side === 'home' ? homeModifiers : awayModifiers;
    const inPossession = ball.ownerSide === side || (ball.ownerSide === null && attackingSide === side);

    // If this agent currently has the ball, target is controlled by dribble/carry logic (keep steady)
    if (ball.ownerSide === side && ball.ownerPlayerId === agent.playerId) {
      continue;
    }

    // If ball is in flight toward this agent, move directly to intercept/receive
    if (ball.ownerPlayerId === null && ball.targetSide === side && ball.targetPlayerId === agent.playerId) {
      const interceptX = clampPitchX(ball.x + ball.vx * 0.25);
      const interceptY = clampPitchY(ball.y + ball.vy * 0.25);
      agent.targetX = interceptX;
      agent.targetY = interceptY;
      continue;
    }

    // Goalkeeper positioning
    if (agent.position === 'GK') {
      const ownGoalX = side === 'home' ? 0 : PITCH_LENGTH;
      const dir = side === 'home' ? 1 : -1;
      const ballDistFromGoal = Math.abs(ball.x - ownGoalX);
      const defLineShift = DEF_LINE_SHIFT[tactic.instructions.defensiveLine];
      const sweeperBoost =
        agent.role === 'SWEEPER_KEEPER'
          ? ROLE_DEFINITIONS[agent.role].dutyModifiers[agent.duty].forwardOffset * 28
          : 0;

      let keeperDepth = 3.2 + clampNumber(ballDistFromGoal * 0.14, 0, 9.5) + defLineShift * 18 + sweeperBoost;
      if (ball.ownerPlayerId === null && ballDistFromGoal < 24 && ball.inFlightType !== 'SHOT') {
        // Sweeper keeper rushes out for loose through-balls
        const rushFactor = (agent.effGkRushingOut / 20) * 0.55;
        keeperDepth = Math.max(keeperDepth, ballDistFromGoal * (0.4 + rushFactor));
      }
      keeperDepth = clampNumber(keeperDepth, 2.2, 21);

      const angleRatio = clampNumber((ball.y - GOAL_Y_CENTER) / (PITCH_WIDTH * 0.5), -1, 1);
      const keeperY = GOAL_Y_CENTER + angleRatio * 3.1;

      agent.targetX = clampPitchX(ownGoalX + dir * keeperDepth);
      agent.targetY = clampPitchY(keeperY);
      continue;
    }

    const roleDef = ROLE_DEFINITIONS[agent.role];
    const dutyMod = roleDef.dutyModifiers[agent.duty];
    const sideScoreDiff = gameState
      ? side === 'home'
        ? gameState.homeScoreDiff
        : -gameState.homeScoreDiff
      : 0;
    const matchMinute = gameState?.minute ?? 1;
    // Dynamic game-state shift: chasing late pushes higher; defending narrow lead late or cruising 3+ up controls tempo
    const lateUrgencyShift =
      matchMinute >= 65 && sideScoreDiff < 0
        ? clampNumber((matchMinute - 60) / 30, 0, 1) * (sideScoreDiff <= -2 ? 0.06 : 0.045)
        : sideScoreDiff >= 3
          ? -0.045
          : matchMinute >= 74 && sideScoreDiff === 1
            ? -clampNumber((matchMinute - 72) / 18, 0, 1) * 0.045
            : 0;
    const mentalityShift = MENTALITY_ATTACK_SHIFT[tactic.mentality] + lateUrgencyShift;
    const defLineShift = DEF_LINE_SHIFT[tactic.instructions.defensiveLine] + lateUrgencyShift * 0.65;
    const widthScale = WIDTH_SCALE[tactic.instructions.width];

    // Normalized attacking coordinates (0 = own goal, 1 = opp goal)
    let normX = agent.baseSlotX + dutyMod.forwardOffset + mentalityShift;
    const ballNormXForSide = side === 'home' ? ballNormXHome : 1 - ballNormXHome;
    const ballNormYForSide = side === 'home' ? ballNormYHome : 1 - ballNormYHome;

    if (inPossession) {
      // Shift up with ball progression; playOutOfDefence holds defenders slightly deeper when ball is deep
      const ballPull = (ballNormXForSide - 0.45) * (0.34 + 0.14 * (1 - dutyMod.holdPositionBias));
      normX += 0.05 + ballPull;

      if (tactic.instructions.playOutOfDefence && ballNormXForSide < 0.35 && agent.baseSlotX < 0.3) {
        normX = Math.min(normX, 0.24);
      }

      if (tactic.instructions.whenPossessionWon === 'COUNTER' && agent.baseSlotX >= 0.5) {
        normX += 0.04;
      }

      // Off-the-ball forward runs respect the opponent offside line using config safety margin
      const oppDefLine = side === 'home' ? homeOppBackline : awayOppBackline;
      const runMargin =
        agent.duty === 'ATTACK'
          ? config.live.offsideSafetyMarginNorm * 0.78
          : config.live.offsideSafetyMarginNorm;
      const maxOnsideNorm = Math.max(ballNormXForSide - 0.015, oppDefLine - runMargin);
      if (agent.baseSlotX >= 0.5 && (agent.duty === 'ATTACK' || agent.effOffTheBall >= 13)) {
        if (ballNormXForSide > 0.36) {
          normX = Math.max(normX, Math.min(0.91, maxOnsideNorm));
        }
      }
      normX = Math.min(normX, Math.min(0.92, maxOnsideNorm));
    } else {
      // Out of possession: compact block shifting dynamically with ball height (32-38m at midfield, 15-20m in own third)
      const loeShift =
        tactic.instructions.lineOfEngagement === 'HIGH_PRESS'
          ? 0.06
          : tactic.instructions.lineOfEngagement === 'LOWER'
            ? -0.06
            : 0;
      const lineWeight = agent.baseSlotX < 0.36 ? defLineShift : defLineShift * 0.65 + loeShift;
      const blockPush = (ballNormXForSide - 0.28) * (agent.baseSlotX < 0.36 ? 0.48 : 0.56);
      normX = agent.baseSlotX + lineWeight + mentalityShift * 0.55 + blockPush;
      // Keep backline cohesive around 14-20m in deep defense and never drop behind ball unnecessarily
      if (agent.baseSlotX < 0.36) {
        const minDefX = ballNormXForSide < 0.14 ? 0.085 : 0.145;
        const maxDefX = clampNumber(ballNormXForSide - 0.02, 0.15, 0.44);
        normX = clampNumber(normX, minDefX, Math.max(minDefX, maxDefX));
      }
    }

    normX = clampNumber(normX, 0.085, 0.91);

    // Lateral anchor: apply team width, role widthBias, tuckInsideBias, and ball-side shift
    let lateralOffset = agent.baseSlotY - 0.5;
    const isFlankPlayer = Math.abs(lateralOffset) > 0.12;
    if (inPossession) {
      lateralOffset *= widthScale;
      if (isFlankPlayer) {
        const sign = lateralOffset >= 0 ? 1 : -1;
        // Positive tuckInsideBias pulls closer to 0.5; negative hugs touchline
        lateralOffset -= sign * (dutyMod.tuckInsideBias + roleDef.widthBias * 0.14);
      }
      // Focus play shift
      if (tactic.instructions.focusPlay === 'LEFT') {
        lateralOffset -= 0.04;
      } else if (tactic.instructions.focusPlay === 'RIGHT') {
        lateralOffset += 0.04;
      } else if (tactic.instructions.focusPlay === 'MIDDLE') {
        lateralOffset *= 0.86;
      } else if (tactic.instructions.focusPlay === 'BOTH_FLANKS' && isFlankPlayer) {
        lateralOffset *= 1.1;
      }
    } else {
      // Compact laterally when defending, tightening dramatically inside own third
      const compactScale = ballNormXForSide < 0.35 ? 0.5 : 0.7;
      lateralOffset *= compactScale;
    }

    // Drift gently toward ball lane laterally
    const ballLateralPull = (ballNormYForSide - 0.5) * (inPossession ? 0.18 : 0.42);
    const normY = clampNumber(0.5 + lateralOffset + ballLateralPull, 0.06, 0.94);

    let tx = (side === 'home' ? normX : 1 - normX) * PITCH_LENGTH;
    let ty = (side === 'home' ? normY : 1 - normY) * PITCH_WIDTH;

    // Goal-side marking override for dangerous attackers in defensive third
    const markedThreat = !inPossession && i < MARK_TARGETS.length ? MARK_TARGETS[i] : null;
    if (markedThreat) {
      const toGoalX = defGoalX - markedThreat.x;
      const toGoalY = GOAL_Y_CENTER - markedThreat.y;
      const len = Math.hypot(toGoalX, toGoalY) || 1;
      const tightDist = clampNumber(2.3 - (agent.effMarking / 22) * 1.1, 1.0, 2.5);
      const goalSideX = clampPitchX(markedThreat.x + (toGoalX / len) * tightDist);
      const goalSideY = clampPitchY(markedThreat.y + (toGoalY / len) * tightDist);
      const markWeight = agent.instructions?.markTighter ? 0.9 : 0.75;
      tx = tx * (1 - markWeight) + goalSideX * markWeight;
      ty = ty * (1 - markWeight) + goalSideY * markWeight;
    }

    // Goal-side cover defender shields central corridor between ball and own goal
    if (!inPossession && i === coverIdx) {
      const coverX = clampPitchX(ball.x * 0.42 + defGoalX * 0.58);
      const coverY = clampPitchY(ball.y * 0.48 + GOAL_Y_CENTER * 0.52);
      tx = tx * 0.2 + coverX * 0.8;
      ty = ty * 0.2 + coverY * 0.8;
    }

    // Pressing override for designated pressers when defending
    if (!inPossession && (i === presser1Idx || i === presser2Idx)) {
      const pressIntensity =
        PRESSING_SCALE[tactic.instructions.pressingIntensity] *
        dutyMod.pressingBias *
        (1 + modifiers.pressingBoost);
      const isCounterPress = tactic.instructions.whenPossessionLost === 'COUNTER_PRESS';
      const maxPressDist = (isCounterPress ? 30 : 24) * pressIntensity;
      const dbx = agent.x - ball.x;
      const dby = agent.y - ball.y;
      const distToBallSq = dbx * dbx + dby * dby;

      const shouldPressGk =
        tactic.instructions.preventShortGkDistribution || carrier?.position !== 'GK';

      if (shouldPressGk && (i === presser1Idx || distToBallSq < maxPressDist * maxPressDist)) {
        const weight = i === presser1Idx ? clampNumber(0.75 * pressIntensity, 0.65, 1.0) : 0.55;
        const pressTargetX = carrier ? carrier.x + carrier.vx * 0.2 : ball.x;
        const pressTargetY = carrier ? carrier.y + carrier.vy * 0.2 : ball.y;
        tx = tx * (1 - weight) + pressTargetX * weight;
        ty = ty * (1 - weight) + pressTargetY * weight;
      }
    }

    // Loose / unowned ball reaction by nearest player on each side
    if (ball.ownerPlayerId === null && ball.targetPlayerId === null) {
      const dbx = agent.x - ball.x;
      const dby = agent.y - ball.y;
      if (dbx * dbx + dby * dby < 196) {
        tx = tx * 0.2 + ball.x * 0.8;
        ty = ty * 0.2 + ball.y * 0.8;
      }
    }

    agent.targetX = clampPitchX(tx);
    agent.targetY = clampPitchY(ty);
  }
}

function findOppBacklineNormX(
  agents: readonly AgentState[],
  oppSide: MatchSide,
  attackingSide: MatchSide,
): number {
  let deepest = 0.5;
  let secondDeepest = 0.5;
  for (let i = 0; i < agents.length; i++) {
    const a = agents[i];
    if (!a.onPitch || a.clubSide !== oppSide) continue;
    const normX = (attackingSide === 'home' ? a.x : PITCH_LENGTH - a.x) / PITCH_LENGTH;
    if (normX >= deepest) {
      secondDeepest = deepest;
      deepest = normX;
    } else if (normX > secondDeepest) {
      secondDeepest = normX;
    }
  }
  return clampNumber(secondDeepest, 0.5, 0.91);
}

/**
 * Integrates agent steering, position clamping within [0, 105] x [0, 68],
 * and per-tick condition drain scaled by readiness `fatigueDrainMultiplier`.
 */
export function steerAgent(
  agent: AgentState,
  dt: number,
  hasBall: boolean,
  isSprinting: boolean,
): void {
  if (!agent.onPitch) return;

  const dx = agent.targetX - agent.x;
  const dy = agent.targetY - agent.y;
  const distSq = dx * dx + dy * dy;
  const dist = Math.sqrt(distSq);

  const baseMaxSpeed = 5.15 + (agent.effPace / 20) * 3.85; // ~5.35 to 9.0 m/s
  const carryPenalty = hasBall ? 0.88 + (agent.effDribbling / 22) * 0.06 : 1.0;
  const injuryPenalty = agent.liveKnockSeverity === 2 ? 0.65 : agent.liveKnockSeverity === 1 ? 0.86 : 1.0;
  const maxSpeed = baseMaxSpeed * carryPenalty * injuryPenalty;

  const desiredSpeed =
    dist < 0.25
      ? 0
      : dist < 2.2
        ? maxSpeed * clampNumber(dist / 2.2, 0.2, 1.0)
        : isSprinting
          ? maxSpeed
          : maxSpeed * 0.78;

  const desiredVx = dist > 0.01 ? (dx / dist) * desiredSpeed : 0;
  const desiredVy = dist > 0.01 ? (dy / dist) * desiredSpeed : 0;

  const accelRate = (11 + (agent.effAccel / 20) * 14) * dt;
  const dvx = desiredVx - agent.vx;
  const dvy = desiredVy - agent.vy;
  const dvLen = Math.sqrt(dvx * dvx + dvy * dvy);
  if (dvLen <= accelRate || dvLen < 0.001) {
    agent.vx = desiredVx;
    agent.vy = desiredVy;
  } else {
    agent.vx += (dvx / dvLen) * accelRate;
    agent.vy += (dvy / dvLen) * accelRate;
  }

  agent.x = clampPitchX(agent.x + agent.vx * dt);
  agent.y = clampPitchY(agent.y + agent.vy * dt);

  // Condition drain: ~20-26% over 90m at fatigueDrainMultiplier=1.0
  const speedRatio = Math.sqrt(agent.vx * agent.vx + agent.vy * agent.vy) / 8.5;
  const baseDrainPerSec = 0.0024 + 0.0036 * speedRatio;
  const drain = baseDrainPerSec * agent.liveReadiness.fatigueDrainMultiplier * dt;
  agent.condition = clampNumber(agent.condition - drain, 15, 100);
}

/**
 * Evaluates local defensive pressure [0..1] on an attacker at `(x, y)`.
 */
export function computeDefensivePressure(
  x: number,
  y: number,
  attackingSide: MatchSide,
  agents: readonly AgentState[],
): { pressure: number; nearestDefenderDist: number; nearestDefender: AgentState | null } {
  const defSide = otherSide(attackingSide);
  let pressure = 0;
  let nearestDistSq = Infinity;
  let nearestDefender: AgentState | null = null;

  for (let i = 0; i < agents.length; i++) {
    const d = agents[i];
    if (!d.onPitch || d.clubSide !== defSide) continue;
    const dx = d.x - x;
    const dy = d.y - y;
    const distSq = dx * dx + dy * dy;
    if (distSq < nearestDistSq) {
      nearestDistSq = distSq;
      nearestDefender = d;
    }
    if (distSq < 36) {
      pressure += (1 - Math.sqrt(distSq) / 6.0) * 0.68;
    }
  }

  return {
    pressure: clampNumber(pressure, 0, 1),
    nearestDefenderDist: nearestDistSq === Infinity ? Infinity : Math.sqrt(nearestDistSq),
    nearestDefender,
  };
}

/**
 * Checks whether shooter has a clear 1-on-1 lane with only the opponent GK ahead.
 */
export function isOneOnOneChance(
  shooter: AgentState,
  agents: readonly AgentState[],
): boolean {
  const side = shooter.clubSide;
  const attX = getAttackingX(shooter.x, side);
  const goalX = side === 'home' ? PITCH_LENGTH : 0;
  const distToGoal = Math.hypot(goalX - shooter.x, GOAL_Y_CENTER - shooter.y);
  if (attX < 87 || distToGoal > 20) return false;
  const defSide = otherSide(side);

  for (let i = 0; i < agents.length; i++) {
    const d = agents[i];
    if (!d.onPitch || d.clubSide !== defSide || d.position === 'GK') continue;
    const defDistToGoal = Math.hypot(goalX - d.x, GOAL_Y_CENTER - d.y);
    if (defDistToGoal < distToGoal + 1.8 && Math.abs(d.y - shooter.y) < 9.5) {
      return false;
    }
  }
  return true;
}

const OPP_XS_SCRATCH: number[] = [];

/**
 * Selects the ball carrier's next on-ball action using utility scoring over
 * shooting, crossing, passing, dribbling, clearing, and shielding.
 */
export function decideOnBallAction(
  carrier: AgentState,
  agents: readonly AgentState[],
  ball: BallState,
  tactic: Tactic,
  tacticalPrepBonus: number,
  rng: SeededRng,
  gameState?: MatchGameState,
  config: MatchEngineConfig = DEFAULT_MATCH_CONFIG,
): OnBallDecision {
  const side = carrier.clubSide;
  const oppSide = otherSide(side);
  const roleDef = ROLE_DEFINITIONS[carrier.role];
  const weights = roleDef.decisionWeights;
  const dutyRisk = roleDef.dutyModifiers[carrier.duty].riskBias;
  const sideScoreDiff = gameState
    ? side === 'home'
      ? gameState.homeScoreDiff
      : -gameState.homeScoreDiff
    : 0;
  const matchMinute = gameState?.minute ?? 1;
  const gameStateRiskMult =
    matchMinute >= 65 && sideScoreDiff < 0
      ? 1.18
      : sideScoreDiff >= 3
        ? 0.6
        : sideScoreDiff === 2 && matchMinute >= 50
          ? 0.78
          : matchMinute >= 74 && sideScoreDiff === 1
            ? 0.86
            : 1.0;
  const mentalityRisk = MENTALITY_RISK_MULT[tactic.mentality] * gameStateRiskMult;
  const attX = getAttackingX(carrier.x, side);
  const goalX = side === 'home' ? PITCH_LENGTH : 0;
  const distToGoal = Math.hypot(goalX - carrier.x, GOAL_Y_CENTER - carrier.y);
  const cfg = config.live;

  const { pressure, nearestDefenderDist } = computeDefensivePressure(
    carrier.x,
    carrier.y,
    side,
    agents,
  );

  // Build opponent X array once using reusable scratch buffer
  OPP_XS_SCRATCH.length = 0;
  for (let i = 0; i < agents.length; i++) {
    const a = agents[i];
    if (a.onPitch && a.clubSide === oppSide) OPP_XS_SCRATCH.push(a.x);
  }
  const offsideLineX = computeOffsideLineX(OPP_XS_SCRATCH, oppSide, ball.x);

  // 1. Evaluate Shoot
  let bestScore = -Infinity;
  let bestDecision: OnBallDecision = { type: 'HOLD' };

  if (carrier.position !== 'GK' && distToGoal <= cfg.shootMaxDist) {
    const oneOnOne = isOneOnOneChance(carrier, agents);
    const xg = calculateShotXg(
      carrier.x,
      carrier.y,
      pressure,
      false,
      oneOnOne,
      side === 'home',
    );
    const boxApproach = tactic.instructions.boxApproach;
    const boxMult =
      boxApproach === 'SHOOT_ON_SIGHT'
        ? 1.42
        : boxApproach === 'WORK_BALL_INTO_BOX' && distToGoal > 16 && xg < 0.14
          ? 0.45
          : 1.0;
    const instrMult = carrier.instructions?.shootMoreOften ? 1.25 : 1.0;
    const skillFactor = 0.78 + ((carrier.effFinishing * 0.65 + carrier.effLongShots * 0.35) / 20) * 0.44;

    let shootScore =
      (cfg.shootBaseScore + xg * cfg.shootXgWeight + (oneOnOne ? 1.25 : 0) - pressure * 0.52) *
      weights.shoot *
      boxMult *
      instrMult *
      skillFactor *
      (0.92 + 0.08 * mentalityRisk);

    if (distToGoal < 16.5 && xg >= 0.09) {
      shootScore *= 1.18;
    } else if (distToGoal > 18 && boxApproach !== 'SHOOT_ON_SIGHT') {
      shootScore *= 0.56;
    }
    if (xg < 0.05 && boxApproach !== 'SHOOT_ON_SIGHT') {
      shootScore *= 0.4;
    }
    shootScore += rng.float(0, 0.22);

    if (shootScore > bestScore) {
      bestScore = shootScore;
      bestDecision = { type: 'SHOOT', xg, isOneOnOne: oneOnOne, pressure };
    }
  }

  // 2. Evaluate Cross (wide attacking third)
  const isWideAttacking = attX > cfg.crossMinAttX && Math.abs(carrier.y - GOAL_Y_CENTER) > cfg.crossMinWideOffset;
  if (isWideAttacking && carrier.position !== 'GK') {
    let bestBoxTarget: AgentState | null = null;
    let bestBoxScore = -Infinity;
    for (let i = 0; i < agents.length; i++) {
      const mate = agents[i];
      if (!mate.onPitch || mate.clubSide !== side || mate.playerId === carrier.playerId) continue;
      const mateAttX = getAttackingX(mate.x, side);
      if (mateAttX < 76 || Math.abs(mate.y - GOAL_Y_CENTER) > 20) continue;
      if (isPlayerInOffsidePosition(mate.x, side, offsideLineX)) continue;
      const targetVal = mateAttX * 0.05 + (mate.effHeading + mate.effOffTheBall) * 0.08;
      if (targetVal > bestBoxScore) {
        bestBoxScore = targetVal;
        bestBoxTarget = mate;
      }
    }
    if (bestBoxTarget) {
      const crossScore =
        (cfg.crossBaseScore + bestBoxScore * 0.2) *
        Math.max(0.55, weights.cross) *
        (0.75 + (carrier.effCrossing / 20) * 0.5) *
        (tactic.instructions.width === 'WIDE' || tactic.instructions.width === 'FAIRLY_WIDE' ? 1.2 : 1.0) +
        rng.float(0, 0.26);
      if (crossScore > bestScore) {
        bestScore = crossScore;
        bestDecision = { type: 'CROSS', targetAgent: bestBoxTarget };
      }
    }
  }

  // 3. Evaluate Pass (Short / Progressive / Direct)
  const idealDist = DIRECTNESS_IDEAL_DIST[tactic.instructions.passingDirectness];
  const passVisionFactor = 0.78 + ((carrier.effPassing * 0.55 + carrier.effVision * 0.45) / 20) * 0.44;
  const playOutBonus = tactic.instructions.playOutOfDefence && attX < 36 ? 1.28 : 1.0;

  let bestPassTarget: AgentState | null = null;
  let bestPassScore = -Infinity;
  let bestPassDirect = false;

  for (let i = 0; i < agents.length; i++) {
    const mate = agents[i];
    if (!mate.onPitch || mate.clubSide !== side || mate.playerId === carrier.playerId) continue;

    const passDist = Math.hypot(mate.x - carrier.x, mate.y - carrier.y);
    if (passDist < 3.5 || passDist > 64) continue;

    const mateAttX = getAttackingX(mate.x, side);
    const progression = (mateAttX - attX) / 30;

    // Avoid passing back to GK unless under pressure
    if (mate.position === 'GK' && attX > 36 && pressure < 0.62) continue;

    const isOffside = isPlayerInOffsidePosition(mate.x, side, offsideLineX);
    const offsideAwareness = (carrier.effVision + carrier.effDecisions) / 40;
    if (isOffside && rng.next() < 0.94 + 0.05 * offsideAwareness) {
      continue;
    }

    const matePressure = computeDefensivePressure(mate.x, mate.y, side, agents);
    const laneRisk = computePassLaneBlocked(carrier, mate, agents, oppSide);
    const distFit = Math.exp(-Math.pow((passDist - idealDist) / 20, 2));

    const isDirect = passDist > 22 || progression > 0.36;
    const rolePassWeight = isDirect
      ? weights.passDirect * dutyRisk * (carrier.instructions?.moreDirectPasses ? 1.25 : 1.0)
      : weights.passShort * playOutBonus;

    const mateTeamY = side === 'home' ? mate.y : PITCH_WIDTH - mate.y;
    let flankBonus = 1.0;
    if (tactic.instructions.focusPlay === 'LEFT' && mateTeamY < 24) flankBonus = 1.15;
    else if (tactic.instructions.focusPlay === 'RIGHT' && mateTeamY > 44) flankBonus = 1.15;
    else if (tactic.instructions.focusPlay === 'BOTH_FLANKS' && (mateTeamY < 24 || mateTeamY > 44)) flankBonus = 1.15;
    else if (tactic.instructions.focusPlay === 'MIDDLE' && Math.abs(mate.y - GOAL_Y_CENTER) < 16) flankBonus = 1.15;

    const progressionWeight = attX < 72 ? 0.78 : 0.72;
    const score =
      (cfg.passBaseScore +
        distFit * cfg.passDistFitWeight +
        progression * progressionWeight * mentalityRisk +
        clampNumber(matePressure.nearestDefenderDist / 12, 0, 0.45) -
        laneRisk * cfg.passLaneRiskPenalty -
        matePressure.pressure * 0.42 +
        tacticalPrepBonus) *
        rolePassWeight *
        passVisionFactor *
        flankBonus +
      rng.float(0, 0.24);

    if (score > bestPassScore) {
      bestPassScore = score;
      bestPassTarget = mate;
      bestPassDirect = isDirect;
    }
  }

  if (bestPassTarget && bestPassScore > bestScore) {
    bestScore = bestPassScore;
    bestDecision = { type: 'PASS', targetAgent: bestPassTarget, isDirect: bestPassDirect };
  }

  // 4. Evaluate Dribble (carry forward into open space when defenders aren't closing tightly)
  if (carrier.position !== 'GK' && attX < 98) {
    const dirToGoalX = goalX - carrier.x;
    const dirToGoalY = (GOAL_Y_CENTER - carrier.y) * 0.35;
    const norm = Math.hypot(dirToGoalX, dirToGoalY) || 1;
    const ddx = dirToGoalX / norm;
    const ddy = dirToGoalY / norm;

    const spaceBonus = clampNumber((nearestDefenderDist - 2.6) / 6.0, 0, 1.0);
    const dribbleSkill = 0.74 + ((carrier.effDribbling * 0.6 + carrier.effPace * 0.4) / 20) * 0.56;
    const instrDribble = carrier.instructions?.dribbleMore ? 1.25 : 1.0;

    const dribbleScore =
      (cfg.dribbleBaseScore + spaceBonus * cfg.dribbleSpaceWeight - pressure * cfg.dribblePressurePenalty) *
        weights.dribble *
        dribbleSkill *
        instrDribble +
      rng.float(0, 0.24);

    if (dribbleScore > bestScore) {
      bestScore = dribbleScore;
      bestDecision = { type: 'DRIBBLE', dirX: ddx, dirY: ddy };
    }
  }

  // 5. Evaluate Clearance under high defensive pressure
  if (attX < 30 && pressure > 0.52) {
    const playOutPenalty = tactic.instructions.playOutOfDefence ? 0.58 : 1.0;
    const clearScore =
      (0.8 + pressure * 1.15) * weights.clear * playOutPenalty + rng.float(0, 0.2);
    if (clearScore > bestScore) {
      bestScore = clearScore;
      bestDecision = { type: 'CLEAR' };
    }
  }

  // 6. Evaluate Hold / Scan (realistic tempo pacing before distributing when unpressured)
  if (carrier.position !== 'GK' && pressure < 0.36 && nearestDefenderDist > 3.6) {
    const holdScore =
      (cfg.holdBaseScore - pressure * 0.85) * weights.hold + rng.float(0, 0.26);
    if (holdScore > bestScore) {
      bestScore = holdScore;
      bestDecision = { type: 'HOLD' };
    }
  }

  // 6. GK hold/distribution safety: GKs always pass or clear rather than dribbling
  if (carrier.position === 'GK' && bestDecision.type === 'HOLD' && bestPassTarget) {
    return { type: 'PASS', targetAgent: bestPassTarget, isDirect: bestPassDirect };
  }

  return bestDecision;
}

function computePassLaneBlocked(
  from: AgentState,
  to: AgentState,
  agents: readonly AgentState[],
  oppSide: MatchSide,
): number {
  const vx = to.x - from.x;
  const vy = to.y - from.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1) return 1;

  let maxRisk = 0;
  for (let i = 0; i < agents.length; i++) {
    const d = agents[i];
    if (!d.onPitch || d.clubSide !== oppSide) continue;
    const t = clampNumber(((d.x - from.x) * vx + (d.y - from.y) * vy) / lenSq, 0.02, 0.96);
    const projX = from.x + vx * t;
    const projY = from.y + vy * t;
    const distToLane = Math.hypot(d.x - projX, d.y - projY);
    if (distToLane < 2.4) {
      const risk = 1 - distToLane / 2.4;
      if (risk > maxRisk) maxRisk = risk;
    }
  }
  return maxRisk;
}

export function getTempoCooldownBase(
  tempo: TempoLevel,
  config: MatchEngineConfig = DEFAULT_MATCH_CONFIG,
): number {
  return Math.round(config.live.tempoCooldownBase * TEMPO_COOLDOWN_MULT[tempo]);
}

export function toPlayerFrame(
  agent: AgentState,
  ballOwnerId: string | null,
  ballOwnerSide: MatchSide | null,
  rating: number,
): MatchPlayerFrame {
  return {
    playerId: agent.playerId,
    clubSide: agent.clubSide,
    shirtNumber: agent.shirtNumber,
    name: agent.name,
    x: Math.round(agent.x * 100) / 100,
    y: Math.round(agent.y * 100) / 100,
    vx: Math.round(agent.vx * 100) / 100,
    vy: Math.round(agent.vy * 100) / 100,
    condition: Math.round(agent.condition * 10) / 10,
    hasBall: ballOwnerSide === agent.clubSide && ballOwnerId === agent.playerId,
    role: agent.role,
    yellowCards: agent.yellowCards,
    rating,
  };
}
