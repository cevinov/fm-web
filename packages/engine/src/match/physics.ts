import type { MatchSide } from '../types/match.js';
import { DEFAULT_MATCH_CONFIG, type MatchEngineConfig } from './config.js';

export const PITCH_LENGTH = 105;
export const PITCH_WIDTH = 68;
export const TICK_RATE_HZ = 10;
export const DT = 1 / TICK_RATE_HZ;

export const GOAL_WIDTH = 7.32;
export const GOAL_HALF_WIDTH = GOAL_WIDTH / 2;
export const GOAL_Y_CENTER = PITCH_WIDTH / 2;
export const GOAL_Y_MIN = GOAL_Y_CENTER - GOAL_HALF_WIDTH;
export const GOAL_Y_MAX = GOAL_Y_CENTER + GOAL_HALF_WIDTH;
export const GOAL_HEIGHT = 2.44;

export const PENALTY_AREA_LENGTH = 16.5;
export const PENALTY_AREA_HALF_WIDTH = 20.16;
export const SIX_YARD_LENGTH = 5.5;
export const SIX_YARD_HALF_WIDTH = 9.16;
export const CENTER_CIRCLE_RADIUS = 9.15;
export const PENALTY_SPOT_DIST = 11;

export const GRAVITY = 9.81;
const GROUND_DRAG_RATE = DEFAULT_MATCH_CONFIG.physics.groundDragRate;
const AIR_DRAG_RATE = DEFAULT_MATCH_CONFIG.physics.airDragRate;
const BOUNCE_RESTITUTION = DEFAULT_MATCH_CONFIG.physics.bounceRestitution;

export type InFlightType =
  | 'NONE'
  | 'PASS'
  | 'CROSS'
  | 'SHOT'
  | 'CLEARANCE'
  | 'SET_PIECE';

export interface BallState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ownerPlayerId: string | null;
  ownerSide: MatchSide | null;
  lastTouchPlayerId: string | null;
  lastTouchSide: MatchSide | null;
  inFlightType: InFlightType;
  targetPlayerId: string | null;
  targetSide: MatchSide | null;
  offsideFlaggedIds: Set<string>;
  passerId: string | null;
  passerSide: MatchSide | null;
  passTick: number;
  isShotOnTarget: boolean;
  shotXg: number;
  isBigChance: boolean;
  shotSavedOnce: boolean;
  isSetPieceKick: boolean;
}

export type BallStepOutcome =
  | { kind: 'IN_PLAY' }
  | { kind: 'GOAL'; scoringSide: MatchSide; x: number; y: number; z: number }
  | { kind: 'WOODWORK'; defendingSide: MatchSide; x: number; y: number; z: number }
  | { kind: 'GOAL_KICK'; restartingSide: MatchSide; x: number; y: number }
  | { kind: 'CORNER'; attackingSide: MatchSide; x: number; y: number }
  | { kind: 'THROW_IN'; restartingSide: MatchSide; x: number; y: number };

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export function clampPitchX(x: number): number {
  return clampNumber(x, 0, PITCH_LENGTH);
}

export function clampPitchY(y: number): number {
  return clampNumber(y, 0, PITCH_WIDTH);
}

export function otherSide(side: MatchSide): MatchSide {
  return side === 'home' ? 'away' : 'home';
}

export function createInitialBallState(): BallState {
  return {
    x: PITCH_LENGTH / 2,
    y: PITCH_WIDTH / 2,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    ownerPlayerId: null,
    ownerSide: null,
    lastTouchPlayerId: null,
    lastTouchSide: null,
    inFlightType: 'NONE',
    targetPlayerId: null,
    targetSide: null,
    offsideFlaggedIds: new Set<string>(),
    passerId: null,
    passerSide: null,
    passTick: 0,
    isShotOnTarget: false,
    shotXg: 0,
    isBigChance: false,
    shotSavedOnce: false,
    isSetPieceKick: false,
  };
}

export function isInPenaltyArea(x: number, y: number, defendingSide: MatchSide): boolean {
  const withinY = Math.abs(y - GOAL_Y_CENTER) <= PENALTY_AREA_HALF_WIDTH;
  if (!withinY) return false;
  if (defendingSide === 'home') {
    return x <= PENALTY_AREA_LENGTH;
  }
  return x >= PITCH_LENGTH - PENALTY_AREA_LENGTH;
}

/**
 * Geometric + pressure expected-goals (xG) calculation on a 105m x 68m pitch.
 * Coordinates default to attacking right toward goal at (105, 34); pass
 * `attackingRight = false` when evaluating an away shot toward (0, 34).
 */
export function calculateShotXg(
  x: number,
  y: number,
  pressure: number,
  isHeader: boolean,
  isOneOnOne: boolean,
  attackingRight = true,
): number {
  const ax = clampPitchX(attackingRight ? x : PITCH_LENGTH - x);
  const ay = clampPitchY(y);
  const safePressure = clampNumber(pressure, 0, 1);

  const dx = Math.max(0.4, PITCH_LENGTH - ax);
  const dy = ay - GOAL_Y_CENTER;
  const dist = Math.sqrt(dx * dx + dy * dy);

  const angleTop = Math.atan2(GOAL_Y_MAX - ay, dx);
  const angleBottom = Math.atan2(GOAL_Y_MIN - ay, dx);
  const visibleAngle = Math.abs(angleTop - angleBottom);

  const z =
    -2.25 +
    2.5 * visibleAngle -
    0.042 * dist -
    1.05 * safePressure -
    (isHeader ? 0.65 : 0) +
    (isOneOnOne ? 2.15 : 0);

  const rawXg = 1 / (1 + Math.exp(-z));
  return Math.round(clampNumber(rawXg, 0.005, 0.94) * 1000) / 1000;
}

/**
 * Integrates free-moving ball physics over `dt` seconds (default 0.1s) and detects
 * goals, woodwork hits, corners, goal kicks, and throw-ins.
 */
export function stepBallPhysics(
  ball: BallState,
  dt = DT,
  weather: 'CLEAR' | 'RAIN' | 'WINDY' = 'CLEAR',
  config: MatchEngineConfig = DEFAULT_MATCH_CONFIG,
): BallStepOutcome {
  if (ball.ownerPlayerId !== null) {
    ball.z = 0;
    ball.vz = 0;
    return { kind: 'IN_PLAY' };
  }

  const prevX = ball.x;
  const prevY = ball.y;
  const prevZ = ball.z;

  const phys = config.physics;
  const isAirborne = ball.z > 0.02 || Math.abs(ball.vz) > 0.05;
  const baseGroundDrag = phys?.groundDragRate ?? GROUND_DRAG_RATE;
  const baseAirDrag = phys?.airDragRate ?? AIR_DRAG_RATE;
  const baseBounce = phys?.bounceRestitution ?? BOUNCE_RESTITUTION;
  const dragRate = isAirborne
    ? baseAirDrag * (weather === 'RAIN' ? phys.rainAirDragMult : weather === 'WINDY' ? phys.windAirDragMult : 1)
    : baseGroundDrag * (weather === 'RAIN' ? phys.rainGroundDragMult : 1);
  const bounceRestitution = baseBounce * (weather === 'RAIN' ? phys.rainBounceMult : 1);
  const drag = Math.exp(-dragRate * dt);

  ball.vx *= drag;
  ball.vy *= drag;
  if (isAirborne) {
    ball.vz -= GRAVITY * dt;
  }

  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  ball.z += ball.vz * dt;

  if (ball.z <= 0) {
    ball.z = 0;
    if (ball.vz < -0.8) {
      ball.vz = -ball.vz * bounceRestitution;
    } else {
      ball.vz = 0;
    }
  }

  // Stop negligible drift
  if (ball.z === 0 && ball.vx * ball.vx + ball.vy * ball.vy < 0.0064) {
    ball.vx = 0;
    ball.vy = 0;
    ball.inFlightType = 'NONE';
    ball.targetPlayerId = null;
    ball.targetSide = null;
  }

  // Check goal-line crossings (x >= 105 or x <= 0)
  if (ball.x >= PITCH_LENGTH && prevX <= PITCH_LENGTH) {
    const t = ball.x === prevX ? 1 : clampNumber((PITCH_LENGTH - prevX) / (ball.x - prevX), 0, 1);
    const yCross = prevY + (ball.y - prevY) * t;
    const zCross = Math.max(0, prevZ + (ball.z - prevZ) * t);
    return resolveGoalLineCrossing(ball, 'away', PITCH_LENGTH, yCross, zCross);
  }

  if (ball.x <= 0 && prevX >= 0) {
    const t = ball.x === prevX ? 1 : clampNumber((0 - prevX) / (ball.x - prevX), 0, 1);
    const yCross = prevY + (ball.y - prevY) * t;
    const zCross = Math.max(0, prevZ + (ball.z - prevZ) * t);
    return resolveGoalLineCrossing(ball, 'home', 0, yCross, zCross);
  }

  // Check touchline crossings (y < 0 or y > 68)
  if (ball.y < 0 || ball.y > PITCH_WIDTH) {
    const outY = ball.y < 0 ? 0 : PITCH_WIDTH;
    const t = ball.y === prevY ? 1 : clampNumber((outY - prevY) / (ball.y - prevY), 0, 1);
    const xCross = clampNumber(prevX + (ball.x - prevX) * t, 0.8, PITCH_LENGTH - 0.8);
    const restartingSide = otherSide(ball.lastTouchSide ?? 'home');
    ball.x = xCross;
    ball.y = outY;
    ball.z = 0;
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.inFlightType = 'NONE';
    ball.targetPlayerId = null;
    ball.targetSide = null;
    return { kind: 'THROW_IN', restartingSide, x: xCross, y: outY };
  }

  return { kind: 'IN_PLAY' };
}

function resolveGoalLineCrossing(
  ball: BallState,
  defendingSide: MatchSide,
  goalX: number,
  yCross: number,
  zCross: number,
): BallStepOutcome {
  const attackingSide = otherSide(defendingSide);

  const hitLeftPost = Math.abs(yCross - GOAL_Y_MIN) <= 0.18 && zCross <= GOAL_HEIGHT + 0.16;
  const hitRightPost = Math.abs(yCross - GOAL_Y_MAX) <= 0.18 && zCross <= GOAL_HEIGHT + 0.16;
  const hitCrossbar =
    yCross >= GOAL_Y_MIN - 0.15 &&
    yCross <= GOAL_Y_MAX + 0.15 &&
    Math.abs(zCross - GOAL_HEIGHT) <= 0.16;

  if (hitLeftPost || hitRightPost || hitCrossbar) {
    // Bounce back into play
    ball.x = defendingSide === 'away' ? PITCH_LENGTH - 0.25 : 0.25;
    ball.y = clampPitchY(yCross);
    ball.z = Math.min(GOAL_HEIGHT, zCross);
    ball.vx = -ball.vx * 0.48;
    ball.vy = ball.vy * 0.55 + (hitLeftPost ? -2.2 : hitRightPost ? 2.2 : 0);
    ball.vz = Math.abs(ball.vz) * 0.4 + 1.2;
    ball.inFlightType = 'NONE';
    ball.targetPlayerId = null;
    ball.targetSide = null;
    return { kind: 'WOODWORK', defendingSide, x: goalX, y: ball.y, z: ball.z };
  }

  if (yCross > GOAL_Y_MIN + 0.05 && yCross < GOAL_Y_MAX - 0.05 && zCross <= GOAL_HEIGHT) {
    ball.x = goalX;
    ball.y = yCross;
    ball.z = Math.min(GOAL_HEIGHT, zCross);
    ball.vx *= 0.2;
    ball.vy *= 0.2;
    ball.vz = 0;
    ball.inFlightType = 'NONE';
    ball.targetPlayerId = null;
    ball.targetSide = null;
    return { kind: 'GOAL', scoringSide: attackingSide, x: goalX, y: yCross, z: ball.z };
  }

  const clampedY = clampPitchY(yCross);
  ball.x = goalX;
  ball.y = clampedY;
  ball.z = 0;
  ball.vx = 0;
  ball.vy = 0;
  ball.vz = 0;
  ball.inFlightType = 'NONE';
  ball.targetPlayerId = null;
  ball.targetSide = null;

  if (ball.lastTouchSide === defendingSide) {
    const cornerY = clampedY < GOAL_Y_CENTER ? 0.5 : PITCH_WIDTH - 0.5;
    const cornerX = defendingSide === 'away' ? PITCH_LENGTH - 0.5 : 0.5;
    return { kind: 'CORNER', attackingSide, x: cornerX, y: cornerY };
  }

  const gkX = defendingSide === 'away' ? PITCH_LENGTH - 5.5 : 5.5;
  const gkY = clampedY < GOAL_Y_CENTER ? GOAL_Y_CENTER - 5.5 : GOAL_Y_CENTER + 5.5;
  return { kind: 'GOAL_KICK', restartingSide: defendingSide, x: gkX, y: gkY };
}

/**
 * Computes the offside line X-coordinate for a defending side.
 * Attacking players beyond this line (in opponent half and ahead of the ball
 * and the 2nd-last opponent) are in an offside position when a pass is played.
 */
export function computeOffsideLineX(
  defendersX: readonly number[],
  defendingSide: MatchSide,
  ballX: number,
): number {
  if (defendingSide === 'away') {
    let first = 0;
    let second = 0;
    for (let i = 0; i < defendersX.length; i++) {
      const x = defendersX[i];
      if (x >= first) {
        second = first;
        first = x;
      } else if (x > second) {
        second = x;
      }
    }
    return Math.max(PITCH_LENGTH / 2, ballX, second);
  }

  let first = PITCH_LENGTH;
  let second = PITCH_LENGTH;
  for (let i = 0; i < defendersX.length; i++) {
    const x = defendersX[i];
    if (x <= first) {
      second = first;
      first = x;
    } else if (x < second) {
      second = x;
    }
  }
  return Math.min(PITCH_LENGTH / 2, ballX, second);
}

/** Returns true if a teammate at `playerX` is in an offside position when attacking `attackingSide`. */
export function isPlayerInOffsidePosition(
  playerX: number,
  attackingSide: MatchSide,
  offsideLineX: number,
): boolean {
  if (attackingSide === 'home') {
    return playerX > PITCH_LENGTH / 2 + 0.1 && playerX > offsideLineX + 0.18;
  }
  return playerX < PITCH_LENGTH / 2 - 0.1 && playerX < offsideLineX - 0.18;
}
