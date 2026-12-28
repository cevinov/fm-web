import { createRng, type SeededRng } from '../prng.js';
import type { Club, Player } from '../types/domain.js';
import type {
  LiveMatchSnapshot,
  MatchBallFrame,
  MatchCommand,
  MatchEvent,
  MatchEventType,
  MatchPhase,
  MatchPlayerFrame,
  MatchPlayerSummary,
  MatchReadinessContext,
  MatchReport,
  MatchSide,
  MatchTickFrame,
  ReadinessOptions,
  ShoutType,
  TeamMatchStats,
  TeamTalkTone,
} from '../types/match.js';
import type { Tactic, TacticSlot } from '../types/tactics.js';
import { computeMatchReadiness } from './readiness.js';
import {
  BallState,
  DT,
  GOAL_HEIGHT,
  GOAL_Y_CENTER,
  GOAL_Y_MAX,
  GOAL_Y_MIN,
  PENALTY_SPOT_DIST,
  PITCH_LENGTH,
  PITCH_WIDTH,
  TICK_RATE_HZ,
  calculateShotXg,
  clampNumber,
  clampPitchX,
  clampPitchY,
  computeOffsideLineX,
  createInitialBallState,
  isInPenaltyArea,
  isPlayerInOffsidePosition,
  otherSide,
  stepBallPhysics,
} from './physics.js';
import {
  AgentState,
  LiveTeamModifiers,
  computeDefensivePressure,
  createAgentFromPlayer,
  decideOnBallAction,
  getAttackingX,
  getTempoCooldownBase,
  refreshAgentEffectiveAttrs,
  steerAgent,
  toPlayerFrame,
  updateAgentTargets,
} from './agent-ai.js';
import { DEFAULT_MATCH_CONFIG, type MatchEngineConfig } from './config.js';

export const HIGHLIGHT_RING_TICKS = 50; // 5 seconds at 10Hz
const TICKS_PER_MINUTE = TICK_RATE_HZ * 60;
const HALF_TICKS = 45 * TICKS_PER_MINUTE;

export interface LiveMatchInit {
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

interface InternalTeamStats {
  possessionTicks: number;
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

type RestartState =
  | { kind: 'OPEN_PLAY' }
  | { kind: 'KICKOFF'; side: MatchSide; timer: number }
  | { kind: 'THROW_IN'; side: MatchSide; x: number; y: number; timer: number }
  | { kind: 'GOAL_KICK'; side: MatchSide; x: number; y: number; timer: number }
  | { kind: 'CORNER'; side: MatchSide; x: number; y: number; timer: number }
  | { kind: 'FREE_KICK'; side: MatchSide; x: number; y: number; timer: number }
  | { kind: 'PENALTY'; side: MatchSide; timer: number };

const INJURY_CATALOG: ReadonlyArray<{ type: string; minDays: number; maxDays: number }> = [
  { type: 'Hamstring Strain', minDays: 10, maxDays: 28 },
  { type: 'Ankle Sprain', minDays: 7, maxDays: 24 },
  { type: 'Calf Tightness', minDays: 4, maxDays: 12 },
  { type: 'Groin Pull', minDays: 8, maxDays: 21 },
  { type: 'Thigh Contusion', minDays: 3, maxDays: 9 },
  { type: 'Knee Twist', minDays: 14, maxDays: 38 },
];

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function cloneTactic(tactic: Tactic): Tactic {
  return {
    ...tactic,
    instructions: { ...tactic.instructions },
    slots: tactic.slots.map((s) => ({
      ...s,
      instructions: s.instructions ? { ...s.instructions } : undefined,
    })),
    benchIds: [...tactic.benchIds],
  };
}

function cloneFrame(frame: MatchTickFrame): MatchTickFrame {
  return {
    ...frame,
    ball: { ...frame.ball },
    players: frame.players.map((p) => ({ ...p })),
    stats: {
      home: { ...frame.stats.home },
      away: { ...frame.stats.away },
    },
    newEvents: frame.newEvents.map((e) => ({ ...e })),
  };
}

function createEmptyTeamStats(): InternalTeamStats {
  return {
    possessionTicks: 0,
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

function createDefaultModifiers(): LiveTeamModifiers {
  return {
    mentalBoost: 0,
    techBoost: 0,
    physBoost: 0,
    pressingBoost: 0,
    disciplineModifier: 1.0,
  };
}

function validateStartingLineup(
  side: MatchSide,
  squad: readonly Player[],
  tactic: Tactic,
): { starters: Player[]; squadMap: Map<string, Player> } {
  if (!tactic || !Array.isArray(tactic.slots) || tactic.slots.length !== 11) {
    throw new Error(
      `Invalid ${side} lineup: expected 11 tactical slots, received ${tactic?.slots?.length ?? 0}`,
    );
  }

  const gkSlots = tactic.slots.filter((s) => s.position === 'GK');
  if (gkSlots.length !== 1) {
    throw new Error(
      `Invalid ${side} lineup: must contain exactly 1 goalkeeper (GK) slot, found ${gkSlots.length}`,
    );
  }

  const squadMap = new Map<string, Player>();
  for (const p of squad) {
    squadMap.set(p.id, p);
  }

  const seenStarters = new Set<string>();
  const starters: Player[] = [];
  for (const slot of tactic.slots) {
    const player = squadMap.get(slot.playerId);
    if (!player) {
      throw new Error(`Invalid ${side} lineup: starter "${slot.playerId}" not found in squad`);
    }
    if (seenStarters.has(player.id)) {
      throw new Error(`Invalid ${side} lineup: duplicate starter "${player.name}"`);
    }
    if (player.injuryDaysRemaining > 0) {
      throw new Error(
        `Illegal ${side} lineup: starter "${player.name}" is injured (${player.injuryDaysRemaining} days remaining)`,
      );
    }
    if (player.suspendedMatches > 0) {
      throw new Error(
        `Illegal ${side} lineup: starter "${player.name}" is suspended (${player.suspendedMatches} matches remaining)`,
      );
    }
    seenStarters.add(player.id);
    starters.push(player);
  }

  const seenBench = new Set<string>();
  for (const bId of tactic.benchIds) {
    if (seenStarters.has(bId)) {
      throw new Error(`Invalid ${side} lineup: player "${bId}" listed in both starters and bench`);
    }
    if (seenBench.has(bId)) {
      throw new Error(`Invalid ${side} lineup: duplicate bench player "${bId}"`);
    }
    if (!squadMap.has(bId)) {
      throw new Error(`Invalid ${side} lineup: bench player "${bId}" not found in squad`);
    }
    seenBench.add(bId);
  }

  return { starters, squadMap };
}

/**
 * Deterministic 22-agent 2D football match simulation running on a 105m x 68m pitch at 10Hz.
 * Consumes MatchReadinessContext so player fitness, sharpness, knocks, morale, form,
 * tactical familiarity, coaching/medical staff, and facilities directly govern live match events.
 */
export class LiveMatchSession {
  private readonly fixtureId: string;
  private readonly rng: SeededRng;
  private readonly homeClub: Club;
  private readonly awayClub: Club;
  private readonly homeSquadMap: Map<string, Player>;
  private readonly awaySquadMap: Map<string, Player>;
  private readonly readinessOpts: ReadinessOptions;
  private readonly config: MatchEngineConfig;

  private homeTactic: Tactic;
  private awayTactic: Tactic;
  private homeReadiness: MatchReadinessContext;
  private awayReadiness: MatchReadinessContext;

  private homeModifiers: LiveTeamModifiers = createDefaultModifiers();
  private awayModifiers: LiveTeamModifiers = createDefaultModifiers();

  private readonly agents: AgentState[] = [];
  private readonly homeAgentById = new Map<string, AgentState>();
  private readonly awayAgentById = new Map<string, AgentState>();
  private readonly ball: BallState = createInitialBallState();

  private tick = 0;
  private halfTick = 0;
  private minute = 0;
  private addedTime = 0;
  private phase: MatchPhase = 'PRE_MATCH';
  private firstHalfAddedTicks: number;
  private secondHalfAddedTicks: number;

  private homeGoals = 0;
  private awayGoals = 0;
  private homeMomentum = 0;

  private readonly stats: { home: InternalTeamStats; away: InternalTeamStats } = {
    home: createEmptyTeamStats(),
    away: createEmptyTeamStats(),
  };

  private readonly subsUsed = { home: 0, away: 0 };
  private readonly subWindowsUsed = { home: 0, away: 0 };
  private readonly lastSubTick = { home: -1, away: -1 };
  private readonly subbedOutIds = { home: new Set<string>(), away: new Set<string>() };
  private readonly subbedInIds = { home: new Set<string>(), away: new Set<string>() };
  private readonly lastShoutTick = { home: -9999, away: -9999 };
  private readonly teamTalkUsed = {
    home: new Set<'PRE_MATCH' | 'HALF_TIME' | 'FULL_TIME'>(),
    away: new Set<'PRE_MATCH' | 'HALF_TIME' | 'FULL_TIME'>(),
  };

  private readonly events: MatchEvent[] = [];
  private eventSeq = 0;
  private readonly momentumTimeline: Array<{ minute: number; homeMomentum: number }> = [];
  private lastRecordedMomentumMinute = 0;
  private readonly injuries: Array<{ playerId: string; days: number; type: string }> = [];

  private restart: RestartState = { kind: 'KICKOFF', side: 'home', timer: 4 };
  private dangerousPlayTicks = 0;

  private readonly highlightBuffer: Array<MatchTickFrame | undefined> = new Array(HIGHLIGHT_RING_TICKS);
  private highlightHead = 0;
  private highlightCount = 0;
  private latestFrame: MatchTickFrame;
  private cachedReport: MatchReport | null = null;

  constructor(input: LiveMatchInit) {
    this.fixtureId = input.fixtureId;
    this.rng = createRng(input.seed);
    this.homeClub = input.homeClub;
    this.awayClub = input.awayClub;
    this.config = input.config ?? DEFAULT_MATCH_CONFIG;

    this.homeTactic = cloneTactic(input.homeTactic);
    this.awayTactic = cloneTactic(input.awayTactic);

    const homeVal = validateStartingLineup('home', input.homeSquad, this.homeTactic);
    const awayVal = validateStartingLineup('away', input.awaySquad, this.awayTactic);
    this.homeSquadMap = homeVal.squadMap;
    this.awaySquadMap = awayVal.squadMap;

    this.readinessOpts = {
      isHome: true,
      isDerby: input.isDerby ?? (input.homeClub.rivalClubIds?.includes(input.awayClub.id) ?? false),
      isBigMatch: input.isBigMatch ?? false,
      attendanceRatio: input.attendanceRatio ?? 0.85,
      weather: input.weather ?? 'CLEAR',
    };

    this.homeReadiness = computeMatchReadiness(
      this.homeClub,
      homeVal.starters,
      this.homeTactic,
      { ...this.readinessOpts, isHome: true },
      this.rng.fork(101),
    );
    this.awayReadiness = computeMatchReadiness(
      this.awayClub,
      awayVal.starters,
      this.awayTactic,
      { ...this.readinessOpts, isHome: false },
      this.rng.fork(202),
    );

    this.firstHalfAddedTicks = this.rng.int(1, 2) * TICKS_PER_MINUTE;
    this.secondHalfAddedTicks = this.rng.int(2, 4) * TICKS_PER_MINUTE;

    this.initializeStartingAgents('home', homeVal.starters, this.homeTactic, this.homeReadiness);
    this.initializeStartingAgents('away', awayVal.starters, this.awayTactic, this.awayReadiness);

    this.positionForKickoff('home');
    this.latestFrame = this.buildFrame([], 'none');
    this.pushHighlightFrame(this.latestFrame);
  }

  private initializeStartingAgents(
    side: MatchSide,
    starters: readonly Player[],
    tactic: Tactic,
    readinessCtx: MatchReadinessContext,
  ): void {
    const modifiers = side === 'home' ? this.homeModifiers : this.awayModifiers;
    for (let i = 0; i < tactic.slots.length; i++) {
      const slot = tactic.slots[i];
      const player = starters[i];
      const pReadiness = readinessCtx.players[i];
      const agent = createAgentFromPlayer(
        player,
        side,
        slot.slotIndex,
        slot.position,
        slot.role,
        slot.duty,
        slot.x,
        slot.y,
        pReadiness,
        modifiers,
        slot.instructions,
      );
      this.agents.push(agent);
      this.getSideAgentMap(side).set(agent.playerId, agent);
    }
  }

  private getSideAgentMap(side: MatchSide): Map<string, AgentState> {
    return side === 'home' ? this.homeAgentById : this.awayAgentById;
  }

  private getAgent(side: MatchSide | null, playerId: string | null): AgentState | null {
    if (!side || !playerId) return null;
    return this.getSideAgentMap(side).get(playerId) ?? null;
  }

  /**
   * Advances the simulation by a single 10Hz tick (0.1s) and returns the frame.
   */
  public stepTick(): MatchTickFrame {
    return this.advanceOneTick(true);
  }

  /**
   * Simulates the remainder of the match until FULL_TIME and returns the MatchReport.
   * Idempotent if already at FULL_TIME.
   */
  public runToFullTime(): MatchReport {
    if (this.phase === 'FULL_TIME' && this.cachedReport) {
      return this.cachedReport;
    }
    while (this.phase !== 'FULL_TIME') {
      const nearEnd =
        this.phase === 'SECOND_HALF' &&
        this.halfTick >= HALF_TICKS + this.secondHalfAddedTicks - (HIGHLIGHT_RING_TICKS + 4);
      this.advanceOneTick(nearEnd);
    }
    return this.cachedReport ?? this.buildMatchReport();
  }

  private readonly scratchTickEvents: MatchEvent[] = [];

  private advanceOneTick(buildOutputFrame: boolean): MatchTickFrame {
    if (this.phase === 'FULL_TIME') {
      return this.latestFrame;
    }

    const tickEvents = buildOutputFrame ? [] : this.scratchTickEvents;
    tickEvents.length = 0;
    let highlightTag: 'key' | 'extended' | 'none' = 'none';

    if (this.phase === 'PRE_MATCH') {
      this.phase = 'FIRST_HALF';
      this.halfTick = 0;
      this.minute = 1;
      this.addedTime = 0;
      this.positionForKickoff('home');
      this.restart = { kind: 'KICKOFF', side: 'home', timer: 3 };
      this.emitEvent(tickEvents, 'neutral', 'KICKOFF', 'none', {
        text: `Kick-off! ${this.homeClub.shortName} get us underway against ${this.awayClub.shortName}.`,
      });
    } else if (this.phase === 'HALF_TIME') {
      this.phase = 'SECOND_HALF';
      this.halfTick = 0;
      this.minute = 46;
      this.addedTime = 0;
      this.positionForKickoff('away');
      this.restart = { kind: 'KICKOFF', side: 'away', timer: 3 };
      this.emitEvent(tickEvents, 'neutral', 'KICKOFF', 'none', {
        text: `Second half underway! ${this.awayClub.shortName} kick off with the score ${this.homeGoals}-${this.awayGoals}.`,
      });
    }

    this.tick++;
    this.halfTick++;

    if (this.phase === 'FIRST_HALF') {
      if (this.halfTick <= HALF_TICKS) {
        this.minute = Math.min(45, Math.floor((this.halfTick - 1) / TICKS_PER_MINUTE) + 1);
        this.addedTime = 0;
      } else {
        this.minute = 45;
        this.addedTime = Math.max(1, Math.ceil((this.halfTick - HALF_TICKS) / TICKS_PER_MINUTE));
      }
    } else if (this.phase === 'SECOND_HALF') {
      if (this.halfTick <= HALF_TICKS) {
        this.minute = Math.min(90, 46 + Math.floor((this.halfTick - 1) / TICKS_PER_MINUTE));
        this.addedTime = 0;
      } else {
        this.minute = 90;
        this.addedTime = Math.max(1, Math.ceil((this.halfTick - HALF_TICKS) / TICKS_PER_MINUTE));
      }
    }

    const minuteFraction = DT / 60;
    const isOneSecondMark = this.tick % TICK_RATE_HZ === 0;
    const isOneMinuteMark = this.halfTick % TICKS_PER_MINUTE === 0;

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.liveKnockSeverity >= 2) continue;
      a.minutesPlayed += minuteFraction;
      if (a.actionCooldown > 0) a.actionCooldown--;
      if (a.tackleCooldown > 0) a.tackleCooldown--;
    }

    if (isOneSecondMark) {
      this.decayModifiers();
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        if (!a.onPitch) continue;
        if (Math.abs(a.condition - a.lastAttrRefreshCondition) >= 0.4) {
          refreshAgentEffectiveAttrs(a, a.clubSide === 'home' ? this.homeModifiers : this.awayModifiers);
        }
      }
    }

    if (isOneMinuteMark) {
      this.checkMinuteInjuries(tickEvents);
      this.recordMinuteMomentum();
    }

    this.simulatePlayTick(tickEvents);

    this.homeMomentum *= 0.996;
    if (this.dangerousPlayTicks > 0) {
      this.dangerousPlayTicks--;
    }

    for (let i = 0; i < tickEvents.length; i++) {
      const lvl = tickEvents[i].highlightLevel;
      if (lvl === 'key') {
        highlightTag = 'key';
        break;
      }
      if (lvl === 'extended') {
        highlightTag = 'extended';
      }
    }
    if (highlightTag === 'none' && this.dangerousPlayTicks > 0) {
      highlightTag = 'extended';
    }

    if (this.phase === 'FIRST_HALF' && this.halfTick >= HALF_TICKS + this.firstHalfAddedTicks) {
      this.phase = 'HALF_TIME';
      this.ball.ownerPlayerId = null;
      this.ball.vx = 0;
      this.ball.vy = 0;
      this.ball.vz = 0;
      this.emitEvent(tickEvents, 'neutral', 'HALF_TIME', 'none', {
        text: `Half-time whistle! ${this.homeClub.shortName} ${this.homeGoals} - ${this.awayGoals} ${this.awayClub.shortName}.`,
      });
    } else if (
      this.phase === 'SECOND_HALF' &&
      this.halfTick >= HALF_TICKS + this.secondHalfAddedTicks
    ) {
      this.phase = 'FULL_TIME';
      this.ball.ownerPlayerId = null;
      this.ball.vx = 0;
      this.ball.vy = 0;
      this.ball.vz = 0;
      this.recordMinuteMomentum();
      this.emitEvent(tickEvents, 'neutral', 'FULL_TIME', 'none', {
        text: `Full-time! ${this.homeClub.shortName} ${this.homeGoals} - ${this.awayGoals} ${this.awayClub.shortName}.`,
      });
      buildOutputFrame = true;
    }

    if (buildOutputFrame) {
      this.latestFrame = this.buildFrame(tickEvents, highlightTag);
      this.pushHighlightFrame(this.latestFrame);
    }

    if (this.phase === 'FULL_TIME') {
      this.cachedReport = this.buildMatchReport();
    }

    return this.latestFrame;
  }

  /**
   * Applies live tactical changes, substitutions (5 subs in 3 windows, half-time exempt),
   * touchline shouts, and team talks.
   */
  public applyCommand(cmd: MatchCommand): { ok: boolean; error?: string } {
    switch (cmd.type) {
      case 'play':
      case 'pause':
      case 'setHighlightMode':
        return { ok: true };
      case 'speed':
        return cmd.speed === 1 || cmd.speed === 2 || cmd.speed === 4 || cmd.speed === 8
          ? { ok: true }
          : { ok: false, error: `Unsupported playback speed: ${cmd.speed}` };
      case 'instantResult':
        this.runToFullTime();
        return { ok: true };
      case 'updateTactic':
        return this.handleUpdateTactic(cmd.side, cmd.tactic);
      case 'substitute':
        return this.handleSubstitute(cmd.side, cmd.outPlayerId, cmd.inPlayerId);
      case 'shout':
        return this.handleShout(cmd.side, cmd.shout);
      case 'teamTalk':
        return this.handleTeamTalk(cmd.side, cmd.phase, cmd.tone);
      default:
        return { ok: false, error: 'Unknown match command' };
    }
  }

  /**
   * Returns a deep, JSON-serializable snapshot for seamless WebSocket reconnect hydration.
   */
  public getSnapshot(): LiveMatchSnapshot {
    const ratings = this.computeAllRatings();
    return {
      fixtureId: this.fixtureId,
      tick: this.tick,
      minute: this.minute,
      addedTime: this.addedTime,
      phase: this.phase,
      homeClubId: this.homeClub.id,
      awayClubId: this.awayClub.id,
      homeGoals: this.homeGoals,
      awayGoals: this.awayGoals,
      homeTactic: cloneTactic(this.homeTactic),
      awayTactic: cloneTactic(this.awayTactic),
      subsUsed: { ...this.subsUsed },
      subWindowsUsed: { ...this.subWindowsUsed },
      stats: {
        home: this.formatTeamStats('home'),
        away: this.formatTeamStats('away'),
      },
      events: this.events.map((e) => ({ ...e })),
      momentumTimeline: this.momentumTimeline.map((m) => ({ ...m })),
      latestFrame: cloneFrame(this.latestFrame),
      playerRatings: ratings,
    };
  }

  /** Returns up to 50 buffered frames (5 seconds at 10Hz) for pre-incident highlight replay. */
  public getHighlightBuffer(): MatchTickFrame[] {
    const out: MatchTickFrame[] = [];
    const start =
      this.highlightCount < HIGHLIGHT_RING_TICKS
        ? 0
        : this.highlightHead;
    for (let i = 0; i < this.highlightCount; i++) {
      const f = this.highlightBuffer[(start + i) % HIGHLIGHT_RING_TICKS];
      if (!f) continue;
      out.push(cloneFrame(f));
    }
    return out;
  }

  public getReport(): MatchReport | null {
    return this.cachedReport;
  }

  private handleUpdateTactic(side: MatchSide, nextTactic: Tactic): { ok: boolean; error?: string } {
    if (this.phase === 'FULL_TIME') {
      return { ok: false, error: 'Cannot update tactics after full-time' };
    }
    if (!nextTactic || nextTactic.slots.length !== 11) {
      return { ok: false, error: 'Tactic must contain exactly 11 slots' };
    }
    if (nextTactic.slots.filter((s) => s.position === 'GK').length !== 1) {
      return { ok: false, error: 'Tactic must contain exactly 1 GK slot' };
    }

    const currentTactic = side === 'home' ? this.homeTactic : this.awayTactic;
    const expectedIds = new Set(currentTactic.slots.map((s) => s.playerId));
    const providedIds = new Set(nextTactic.slots.map((s) => s.playerId));
    if (providedIds.size !== 11) {
      return { ok: false, error: 'Tactic slots must not contain duplicate players' };
    }
    for (const id of providedIds) {
      if (!expectedIds.has(id)) {
        return {
          ok: false,
          error: `Player "${id}" is not in the current active XI; use substitute command for player changes`,
        };
      }
    }

    const currentBenchSet = new Set(currentTactic.benchIds);
    const providedBenchSet = new Set<string>();
    for (const id of nextTactic.benchIds) {
      if (providedBenchSet.has(id)) {
        return { ok: false, error: 'Tactic bench must not contain duplicate players' };
      }
      providedBenchSet.add(id);
      if (!currentBenchSet.has(id) && !this.subbedInIds[side].has(id)) {
        return {
          ok: false,
          error: `Player "${id}" is not on the matchday bench; cannot alter bench via updateTactic`,
        };
      }
    }

    const cloned = cloneTactic(nextTactic);
    // Preserve live matchday bench state so prior substitutions cannot be overwritten
    cloned.benchIds = [...currentTactic.benchIds];
    if (side === 'home') {
      this.homeTactic = cloned;
    } else {
      this.awayTactic = cloned;
    }

    // Apply updated slot positions/roles/duties/instructions to active agents
    const squadMap = side === 'home' ? this.homeSquadMap : this.awaySquadMap;
    const activePlayers: Player[] = [];
    const activeSlots: TacticSlot[] = [];

    for (const slot of cloned.slots) {
      const p = squadMap.get(slot.playerId);
      if (p) {
        activePlayers.push(p);
        activeSlots.push(slot);
      }
    }

    const updatedReadiness = computeMatchReadiness(
      side === 'home' ? this.homeClub : this.awayClub,
      activePlayers,
      cloned,
      { ...this.readinessOpts, isHome: side === 'home' },
      this.rng.fork(300 + this.tick),
    );
    if (side === 'home') {
      this.homeReadiness = updatedReadiness;
    } else {
      this.awayReadiness = updatedReadiness;
    }

    const modifiers = side === 'home' ? this.homeModifiers : this.awayModifiers;
    const agentMap = this.getSideAgentMap(side);
    for (let i = 0; i < activeSlots.length; i++) {
      const slot = activeSlots[i];
      const agent = agentMap.get(slot.playerId);
      if (!agent) continue;
      agent.slotIndex = slot.slotIndex;
      agent.position = slot.position;
      agent.role = slot.role;
      agent.duty = slot.duty;
      agent.baseSlotX = slot.x;
      agent.baseSlotY = slot.y;
      agent.instructions = slot.instructions;
      agent.baseReadiness = updatedReadiness.players[i];
      refreshAgentEffectiveAttrs(agent, modifiers);
    }

    return { ok: true };
  }

  private handleSubstitute(
    side: MatchSide,
    outPlayerId: string,
    inPlayerId: string,
  ): { ok: boolean; error?: string } {
    if (this.phase === 'FULL_TIME') {
      return { ok: false, error: 'Cannot make substitutions after full-time' };
    }
    if (this.subsUsed[side] >= 5) {
      return { ok: false, error: 'Maximum 5 substitutions already used' };
    }

    if (this.subbedOutIds[side].has(outPlayerId)) {
      return { ok: false, error: `Player "${outPlayerId}" was already substituted off` };
    }

    const outAgent = this.getAgent(side, outPlayerId);
    if (!outAgent || outAgent.clubSide !== side || !outAgent.onPitch) {
      if (outAgent?.redCard) {
        return { ok: false, error: `Cannot substitute "${outAgent.name}" after a red card` };
      }
      return { ok: false, error: `Player "${outPlayerId}" is not currently on the pitch for ${side}` };
    }

    const tactic = side === 'home' ? this.homeTactic : this.awayTactic;
    if (!tactic.benchIds.includes(inPlayerId)) {
      return { ok: false, error: `Player "${inPlayerId}" is not on the ${side} bench` };
    }
    if (this.subbedInIds[side].has(inPlayerId) || this.subbedOutIds[side].has(inPlayerId)) {
      return { ok: false, error: `Player "${inPlayerId}" has already participated in this match` };
    }

    const squadMap = side === 'home' ? this.homeSquadMap : this.awaySquadMap;
    const inPlayer = squadMap.get(inPlayerId);
    if (!inPlayer) {
      return { ok: false, error: `Substitute "${inPlayerId}" not found in squad` };
    }
    if (inPlayer.injuryDaysRemaining > 0) {
      return { ok: false, error: `Cannot bring on injured player "${inPlayer.name}"` };
    }
    if (inPlayer.suspendedMatches > 0) {
      return { ok: false, error: `Cannot bring on suspended player "${inPlayer.name}"` };
    }

    // Half-time & pre-match subs do NOT consume one of the 3 in-play substitution windows.
    // Multiple subs made at the same tick share the same window.
    const isInPlayPhase = this.phase === 'FIRST_HALF' || this.phase === 'SECOND_HALF';
    if (isInPlayPhase && this.lastSubTick[side] !== this.tick) {
      if (this.subWindowsUsed[side] >= 3) {
        return { ok: false, error: 'Maximum 3 substitution windows already used' };
      }
      this.subWindowsUsed[side]++;
      this.lastSubTick[side] = this.tick;
    }

    this.subsUsed[side]++;
    this.subbedOutIds[side].add(outPlayerId);
    this.subbedInIds[side].add(inPlayerId);

    // Update tactic slots & bench
    const slotIdx = tactic.slots.findIndex((s) => s.playerId === outPlayerId);
    const slot = tactic.slots[slotIdx];
    slot.playerId = inPlayerId;
    tactic.benchIds = tactic.benchIds.filter((id) => id !== inPlayerId);

    // Remove outgoing player from pitch (transfer ball if they owned it)
    if (this.ball.ownerSide === side && this.ball.ownerPlayerId === outPlayerId) {
      this.ball.ownerPlayerId = inPlayerId;
    }
    outAgent.onPitch = false;
    outAgent.subbedOut = true;

    // Compute readiness for incoming substitute using current match context
    const club = side === 'home' ? this.homeClub : this.awayClub;
    const activePlayers = tactic.slots.map((s) => squadMap.get(s.playerId)!);
    const refreshedReadiness = computeMatchReadiness(
      club,
      activePlayers,
      tactic,
      { ...this.readinessOpts, isHome: side === 'home' },
      this.rng.fork(400 + this.tick),
    );
    const inReadiness = refreshedReadiness.players[slotIdx];
    const modifiers = side === 'home' ? this.homeModifiers : this.awayModifiers;

    const inAgent = createAgentFromPlayer(
      inPlayer,
      side,
      slot.slotIndex,
      slot.position,
      slot.role,
      slot.duty,
      slot.x,
      slot.y,
      inReadiness,
      modifiers,
      slot.instructions,
    );
    inAgent.subbedIn = true;
    inAgent.x = outAgent.x;
    inAgent.y = outAgent.y;
    inAgent.targetX = outAgent.targetX;
    inAgent.targetY = outAgent.targetY;

    this.agents.push(inAgent);
    this.getSideAgentMap(side).set(inAgent.playerId, inAgent);

    if (this.phase === 'FIRST_HALF') {
      this.firstHalfAddedTicks = Math.min(4 * TICKS_PER_MINUTE, this.firstHalfAddedTicks + 180);
    } else if (this.phase === 'SECOND_HALF') {
      this.secondHalfAddedTicks = Math.min(6 * TICKS_PER_MINUTE, this.secondHalfAddedTicks + 180);
    }

    const clubShort = club.shortName;
    const subEvent = this.createEvent(side, 'SUBSTITUTION', 'extended', {
      playerId: inAgent.playerId,
      secondaryPlayerId: outAgent.playerId,
      text: `${clubShort} substitution: ${inAgent.name} replaces ${outAgent.name}.`,
    });
    this.events.push(subEvent);

    // Update latestFrame immediately so getSnapshot() reflects substitution right away
    this.latestFrame = this.buildFrame([...this.latestFrame.newEvents, subEvent], 'extended');
    return { ok: true };
  }

  private handleShout(side: MatchSide, shout: ShoutType): { ok: boolean; error?: string } {
    if (this.phase === 'FULL_TIME') {
      return { ok: false, error: 'Match has already finished' };
    }
    const ticksSinceLast = this.tick - this.lastShoutTick[side];
    const damping = ticksSinceLast < 3 * TICKS_PER_MINUTE ? 0.35 : 1.0;
    this.lastShoutTick[side] = this.tick;

    const mods = side === 'home' ? this.homeModifiers : this.awayModifiers;
    const scoreDiff = side === 'home' ? this.homeGoals - this.awayGoals : this.awayGoals - this.homeGoals;

    switch (shout) {
      case 'ENCOURAGE':
        mods.mentalBoost = clampNumber(mods.mentalBoost + 0.045 * damping, -0.1, 0.12);
        mods.techBoost = clampNumber(mods.techBoost + 0.025 * damping, -0.1, 0.1);
        break;
      case 'DEMAND_MORE':
        mods.pressingBoost = clampNumber(mods.pressingBoost + 0.14 * damping, -0.1, 0.28);
        mods.physBoost = clampNumber(mods.physBoost + 0.03 * damping, -0.1, 0.1);
        mods.mentalBoost = clampNumber(
          mods.mentalBoost + (scoreDiff <= 0 ? 0.04 : -0.01) * damping,
          -0.1,
          0.12,
        );
        break;
      case 'FOCUS':
        mods.mentalBoost = clampNumber(mods.mentalBoost + 0.05 * damping, -0.1, 0.12);
        mods.disciplineModifier = clampNumber(mods.disciplineModifier - 0.12 * damping, 0.65, 1.35);
        break;
      case 'CALM_DOWN':
        mods.disciplineModifier = clampNumber(mods.disciplineModifier - 0.2 * damping, 0.6, 1.35);
        mods.techBoost = clampNumber(mods.techBoost + 0.025 * damping, -0.1, 0.1);
        break;
      case 'PRAISE':
        mods.mentalBoost = clampNumber(
          mods.mentalBoost + (scoreDiff >= 0 ? 0.05 : -0.02) * damping,
          -0.1,
          0.12,
        );
        break;
      case 'FIRE_UP':
        mods.pressingBoost = clampNumber(mods.pressingBoost + 0.18 * damping, -0.1, 0.3);
        mods.physBoost = clampNumber(mods.physBoost + 0.04 * damping, -0.1, 0.12);
        mods.disciplineModifier = clampNumber(mods.disciplineModifier + 0.12 * damping, 0.6, 1.4);
        break;
    }

    this.refreshSideAttrs(side);

    const clubShort = side === 'home' ? this.homeClub.shortName : this.awayClub.shortName;
    const shoutLabel = shout.replace(/_/g, ' ').toLowerCase();
    this.events.push(
      this.createEvent(side, 'SHOUT', 'none', {
        text: `${clubShort} manager shouts "${shoutLabel}" from the touchline.`,
      }),
    );

    return { ok: true };
  }

  private handleTeamTalk(
    side: MatchSide,
    talkPhase: 'PRE_MATCH' | 'HALF_TIME' | 'FULL_TIME',
    tone: TeamTalkTone,
  ): { ok: boolean; error?: string } {
    if (this.teamTalkUsed[side].has(talkPhase)) {
      return { ok: false, error: `${talkPhase} team talk already delivered for ${side}` };
    }
    this.teamTalkUsed[side].add(talkPhase);

    const mods = side === 'home' ? this.homeModifiers : this.awayModifiers;
    const scoreDiff = side === 'home' ? this.homeGoals - this.awayGoals : this.awayGoals - this.homeGoals;

    if (talkPhase !== 'FULL_TIME') {
      switch (tone) {
        case 'ENCOURAGE':
          mods.mentalBoost = clampNumber(mods.mentalBoost + 0.05, -0.12, 0.14);
          mods.techBoost = clampNumber(mods.techBoost + 0.03, -0.12, 0.12);
          break;
        case 'CALM':
          mods.disciplineModifier = clampNumber(mods.disciplineModifier - 0.15, 0.65, 1.35);
          mods.mentalBoost = clampNumber(mods.mentalBoost + 0.04, -0.12, 0.14);
          break;
        case 'DEMAND_MORE':
          mods.pressingBoost = clampNumber(mods.pressingBoost + 0.12, -0.1, 0.25);
          mods.mentalBoost = clampNumber(mods.mentalBoost + (scoreDiff <= 0 ? 0.055 : 0.015), -0.12, 0.14);
          break;
        case 'PRAISE':
          mods.mentalBoost = clampNumber(mods.mentalBoost + (scoreDiff >= 0 ? 0.065 : -0.025), -0.12, 0.14);
          mods.techBoost = clampNumber(mods.techBoost + (scoreDiff >= 0 ? 0.035 : -0.01), -0.12, 0.12);
          break;
        case 'THRASH':
          mods.pressingBoost = clampNumber(mods.pressingBoost + 0.18, -0.1, 0.3);
          mods.physBoost = clampNumber(mods.physBoost + 0.04, -0.1, 0.12);
          mods.mentalBoost = clampNumber(mods.mentalBoost + (scoreDiff < 0 ? 0.05 : -0.035), -0.12, 0.14);
          break;
      }
      this.refreshSideAttrs(side);
    }

    return { ok: true };
  }

  private refreshSideAttrs(side: MatchSide): void {
    const mods = side === 'home' ? this.homeModifiers : this.awayModifiers;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.onPitch && a.clubSide === side) {
        refreshAgentEffectiveAttrs(a, mods);
      }
    }
  }

  private decayModifiers(): void {
    const decay = (m: LiveTeamModifiers) => {
      m.mentalBoost *= 0.992;
      m.techBoost *= 0.992;
      m.physBoost *= 0.992;
      m.pressingBoost *= 0.99;
      m.disciplineModifier = 1 + (m.disciplineModifier - 1) * 0.99;
    };
    decay(this.homeModifiers);
    decay(this.awayModifiers);
  }

  private simulatePlayTick(tickEvents: MatchEvent[]): void {
    // 1. Handle set-piece countdown
    if (this.restart.kind !== 'OPEN_PLAY') {
      this.stepRestartSetup(tickEvents);
      return;
    }

    // 2. Track possession ticks & territorial momentum
    const possSide = this.ball.ownerSide ?? this.ball.lastTouchSide;
    if (possSide === 'home') {
      this.stats.home.possessionTicks++;
      if (this.ball.x > PITCH_LENGTH * 0.55) {
        this.homeMomentum = clampNumber(this.homeMomentum + 0.12, -100, 100);
      }
    } else if (possSide === 'away') {
      this.stats.away.possessionTicks++;
      if (this.ball.x < PITCH_LENGTH * 0.45) {
        this.homeMomentum = clampNumber(this.homeMomentum - 0.12, -100, 100);
      }
    }

    // 3. Update tactical target positions at 3.33Hz (steering runs at 10Hz)
    const gameState = { minute: this.minute, homeScoreDiff: this.homeGoals - this.awayGoals };
    if (this.tick % 3 === 0 || this.ball.ownerPlayerId === null) {
      updateAgentTargets(
        this.agents,
        this.ball,
        this.homeTactic,
        this.awayTactic,
        this.homeModifiers,
        this.awayModifiers,
        gameState,
        this.config,
      );
    }

    // 4. Move carrier or free ball + resolve carrier decisions
    const carrier = this.getAgent(this.ball.ownerSide, this.ball.ownerPlayerId);

    if (carrier && carrier.onPitch) {
      this.stepBallCarrier(carrier, tickEvents);
    } else {
      this.ball.ownerPlayerId = null;
      this.ball.ownerSide = null;
    }

    // 5. Steer all agents
    const activeAttackingSide = this.ball.ownerSide ?? this.ball.lastTouchSide ?? 'home';
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.liveKnockSeverity >= 2) continue;
      const isCarrier = a.clubSide === this.ball.ownerSide && a.playerId === this.ball.ownerPlayerId;
      const dbx = a.x - this.ball.x;
      const dby = a.y - this.ball.y;
      const isSprinting =
        isCarrier ||
        (a.clubSide === this.ball.targetSide && this.ball.targetPlayerId === a.playerId) ||
        (a.clubSide !== activeAttackingSide && dbx * dbx + dby * dby < 324);
      steerAgent(a, DT, isCarrier, isSprinting);
    }

    // Keep ball pinned just ahead of carrier's feet
    if (this.ball.ownerPlayerId !== null && this.ball.ownerSide !== null) {
      const currentOwner = this.getAgent(this.ball.ownerSide, this.ball.ownerPlayerId);
      if (currentOwner && currentOwner.onPitch) {
        const speedSq = currentOwner.vx * currentOwner.vx + currentOwner.vy * currentOwner.vy;
        const speed = speedSq > 0.09 ? Math.sqrt(speedSq) : 0;
        const leadX = speed > 0.3 ? (currentOwner.vx / speed) * 0.55 : currentOwner.clubSide === 'home' ? 0.45 : -0.45;
        const leadY = speed > 0.3 ? (currentOwner.vy / speed) * 0.55 : 0;
        this.ball.x = clampPitchX(currentOwner.x + leadX);
        this.ball.y = clampPitchY(currentOwner.y + leadY);
        this.ball.z = 0;
        this.ball.vx = currentOwner.vx;
        this.ball.vy = currentOwner.vy;
        this.ball.vz = 0;
        return;
      }
      this.ball.ownerPlayerId = null;
    }

    // 6. Ball in flight: check GK save/block BEFORE crossing goal line, step ball physics, check interceptions
    this.stepFreeBall(tickEvents);
  }

  private stepRestartSetup(tickEvents: MatchEvent[]): void {
    const r = this.restart;
    if (r.kind === 'OPEN_PLAY') return;

    // Position players toward restart shape
    if (r.kind === 'KICKOFF') {
      this.moveAgentsTowardKickoff();
    } else if (r.kind === 'CORNER') {
      this.moveAgentsForCorner(r.side, r.x, r.y);
    } else if (r.kind === 'PENALTY') {
      this.moveAgentsForPenalty(r.side);
    } else {
      updateAgentTargets(
        this.agents,
        this.ball,
        this.homeTactic,
        this.awayTactic,
        this.homeModifiers,
        this.awayModifiers,
      );
      const taker = this.findNearestTaker(r.side, r.x, r.y, r.kind === 'GOAL_KICK');
      if (taker) {
        taker.targetX = clampPitchX(r.x);
        taker.targetY = clampPitchY(r.y);
      }
    }

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.liveKnockSeverity >= 2) continue;
      steerAgent(a, DT, false, false);
    }

    r.timer--;
    if (r.timer > 0) return;

    // Execute restart!
    this.restart = { kind: 'OPEN_PLAY' };
    switch (r.kind) {
      case 'KICKOFF':
        this.executeKickoff(r.side);
        break;
      case 'THROW_IN':
        this.executeThrowIn(r.side, r.x, r.y);
        break;
      case 'GOAL_KICK':
        this.executeGoalKick(r.side);
        break;
      case 'CORNER':
        this.executeCorner(r.side, r.x, r.y);
        break;
      case 'FREE_KICK':
        this.executeFreeKick(r.side, r.x, r.y, tickEvents);
        break;
      case 'PENALTY':
        this.executePenalty(r.side, tickEvents);
        break;
    }
  }

  private stepBallCarrier(carrier: AgentState, tickEvents: MatchEvent[]): void {
    const side = carrier.clubSide;
    const oppSide = otherSide(side);
    const { nearestDefenderDist, nearestDefender } = computeDefensivePressure(
      carrier.x,
      carrier.y,
      side,
      this.agents,
    );

    const attX = getAttackingX(carrier.x, side);
    if (attX > 76) {
      this.dangerousPlayTicks = Math.max(this.dangerousPlayTicks, 20);
    }

    // 1. Check opponent tackle attempt when defender closes inside configured tackleRadius
    const liveCfg = this.config.live;
    if (
      nearestDefender &&
      nearestDefenderDist < liveCfg.tackleRadius &&
      nearestDefender.tackleCooldown === 0 &&
      carrier.position !== 'GK'
    ) {
      const oppTactic = oppSide === 'home' ? this.homeTactic : this.awayTactic;
      const oppMods = oppSide === 'home' ? this.homeModifiers : this.awayModifiers;
      const tackIntensity = oppTactic.instructions.tacklingIntensity;
      const tackleAttemptProb =
        liveCfg.tackleAttemptBase *
        (tackIntensity === 'GET_STUCK_IN' ? 1.38 : tackIntensity === 'STAY_ON_FEET' ? 0.65 : 1.0) *
        (nearestDefender.instructions?.tackleHarder ? 1.2 : 1.0) *
        (0.75 + (nearestDefender.effAggression / 20) * 0.35);

      if (this.rng.next() < tackleAttemptProb) {
        nearestDefender.tackleCooldown = liveCfg.tackleCooldownTicks;
        const resolved = this.resolveTackleDuel(carrier, nearestDefender, oppTactic, oppMods, tickEvents);
        if (resolved) return;
      }
    }

    // 2. Carrier decision cadence (cooldown ticks or urgent close-press interrupt)
    if (carrier.actionCooldown > 0 && (nearestDefenderDist > 2.6 || carrier.actionCooldown > 18)) {
      return;
    }

    const tactic = side === 'home' ? this.homeTactic : this.awayTactic;
    const readinessCtx = side === 'home' ? this.homeReadiness : this.awayReadiness;
    const decision = decideOnBallAction(
      carrier,
      this.agents,
      this.ball,
      tactic,
      readinessCtx.tacticalPrepBonus,
      this.rng,
      { minute: this.minute, homeScoreDiff: this.homeGoals - this.awayGoals },
      this.config,
    );

    const tempoBase = getTempoCooldownBase(tactic.instructions.tempo, this.config);
    const composureDelay = Math.round((22 - carrier.effDecisions) * 0.12);

    switch (decision.type) {
      case 'SHOOT': {
        this.launchShot(
          carrier,
          decision.xg,
          decision.isOneOnOne,
          decision.pressure,
          false,
          tickEvents,
        );
        break;
      }
      case 'CROSS': {
        this.launchCross(carrier, decision.targetAgent);
        break;
      }
      case 'PASS': {
        this.launchPass(carrier, decision.targetAgent, decision.isDirect, false);
        break;
      }
      case 'CLEAR': {
        this.launchClearance(carrier);
        break;
      }
      case 'DRIBBLE': {
        const stepDist = 13.5;
        carrier.targetX = clampPitchX(carrier.x + decision.dirX * stepDist);
        carrier.targetY = clampPitchY(carrier.y + decision.dirY * stepDist);
        carrier.actionCooldown = Math.max(12, Math.round(tempoBase * 1.45) + composureDelay);
        break;
      }
      case 'HOLD': {
        carrier.targetX = carrier.x;
        carrier.targetY = carrier.y;
        carrier.actionCooldown = Math.max(8, Math.round(tempoBase * 0.85));
        break;
      }
    }
  }

  private resolveTackleDuel(
    carrier: AgentState,
    defender: AgentState,
    oppTactic: Tactic,
    oppMods: LiveTeamModifiers,
    tickEvents: MatchEvent[],
  ): boolean {
    const defSide = defender.clubSide;
    const carrierSide = carrier.clubSide;

    const tackIntensity = oppTactic.instructions.tacklingIntensity;
    const tackBonus =
      tackIntensity === 'GET_STUCK_IN' ? 1.15 : tackIntensity === 'STAY_ON_FEET' ? 0.85 : 1.0;

    const defScore =
      (defender.effTackling * 0.44 +
        defender.effAnticipation * 0.24 +
        defender.effStrength * 0.18 +
        defender.effPace * 0.14) *
      tackBonus;
    const attScore =
      carrier.effDribbling * 0.38 +
      carrier.effAgility * 0.24 +
      carrier.effBalance * 0.22 +
      carrier.effComposure * 0.16;

    const cautiousBookedMult = defender.yellowCards > 0 ? 0.45 : 1.0;
    const weatherFoulMult = this.readinessOpts.weather === 'RAIN' ? 1.12 : 1.0;
    const foulBase =
      this.config.live.foulBaseProb *
      cautiousBookedMult *
      weatherFoulMult *
      (tackIntensity === 'GET_STUCK_IN' ? 1.45 : tackIntensity === 'STAY_ON_FEET' ? 0.55 : 1.0) *
      (defender.instructions?.tackleHarder ? 1.25 : 1.0) *
      oppMods.disciplineModifier *
      clampNumber(1.18 - (defender.effTackling - 10) * 0.03 + (defender.effAggression - 10) * 0.025, 0.55, 1.75);

    const roll = this.rng.next();
    const cleanWinThreshold = clampNumber(0.52 + (defScore - attScore) * 0.028, 0.3, 0.8);

    if (roll < foulBase) {
      // FOUL!
      defender.foulsCommitted++;
      this.stats[defSide].fouls++;
      this.ball.ownerPlayerId = null;
      this.ball.vx = 0;
      this.ball.vy = 0;
      this.ball.vz = 0;

      // Card check
      const isLastMan = this.isLastManFoul(carrier, defender);
      const isPenalty = isInPenaltyArea(carrier.x, carrier.y, defSide);
      const cardChance = clampNumber(
        (this.config.live.yellowCardBaseProb +
          (defender.effAggression - 10) * 0.012 +
          (isLastMan ? 0.3 : 0) +
          (this.readinessOpts.isDerby ? 0.04 : 0)) *
          (defender.yellowCards > 0 ? 0.34 : 1.0) *
          (tackIntensity === 'GET_STUCK_IN' ? 1.25 : 1.0) *
          oppMods.disciplineModifier,
        0.04,
        0.6,
      );

      if (isLastMan && !isPenalty && this.rng.next() < 0.14) {
        this.issueRedCard(defender, tickEvents, 'DOGSO');
      } else if (this.rng.next() < cardChance) {
        this.issueYellowOrSecondRed(defender, tickEvents);
      }

      if (isPenalty) {
        this.dangerousPlayTicks = 30;
        const penX = defSide === 'away' ? PITCH_LENGTH - PENALTY_SPOT_DIST : PENALTY_SPOT_DIST;
        this.ball.x = penX;
        this.ball.y = GOAL_Y_CENTER;
        this.restart = { kind: 'PENALTY', side: carrierSide, timer: 14 };
        this.homeMomentum = clampNumber(
          this.homeMomentum + (carrierSide === 'home' ? 22 : -22),
          -100,
          100,
        );
        this.emitEvent(tickEvents, carrierSide, 'PENALTY_AWARDED', 'key', {
          playerId: carrier.playerId,
          secondaryPlayerId: defender.playerId,
          x: round1(carrier.x),
          y: round1(carrier.y),
          text: `PENALTY! ${defender.name} brings down ${carrier.name} inside the area!`,
        });
      } else {
        const fkX = clampNumber(carrier.x, 2, PITCH_LENGTH - 2);
        const fkY = clampNumber(carrier.y, 2, PITCH_WIDTH - 2);
        const attDist = Math.hypot(
          (carrierSide === 'home' ? PITCH_LENGTH : 0) - fkX,
          GOAL_Y_CENTER - fkY,
        );
        const isDangerousFk = attDist <= 31;
        if (isDangerousFk) {
          this.dangerousPlayTicks = Math.max(this.dangerousPlayTicks, 20);
        }
        this.ball.x = fkX;
        this.ball.y = fkY;
        this.restart = { kind: 'FREE_KICK', side: carrierSide, x: fkX, y: fkY, timer: 10 };
        this.emitEvent(
          tickEvents,
          carrierSide,
          'FREE_KICK',
          isDangerousFk ? 'extended' : 'none',
          {
            playerId: carrier.playerId,
            secondaryPlayerId: defender.playerId,
            x: round1(fkX),
            y: round1(fkY),
            text: isDangerousFk
              ? `Dangerous free-kick won by ${carrier.name} just ${Math.round(attDist)}m from goal!`
              : `Free-kick to ${carrierSide === 'home' ? this.homeClub.shortName : this.awayClub.shortName} after a foul by ${defender.name}.`,
          },
        );
      }

      if (this.phase === 'FIRST_HALF') {
        this.firstHalfAddedTicks = Math.min(4 * TICKS_PER_MINUTE, this.firstHalfAddedTicks + 60);
      } else if (this.phase === 'SECOND_HALF') {
        this.secondHalfAddedTicks = Math.min(6 * TICKS_PER_MINUTE, this.secondHalfAddedTicks + 60);
      }
      return true;
    }

    if (roll < foulBase + cleanWinThreshold) {
      // Clean tackle!
      defender.tacklesWon++;
      this.stats[defSide].tackles++;
      this.ball.ownerPlayerId = defender.playerId;
      this.ball.ownerSide = defSide;
      this.ball.lastTouchPlayerId = defender.playerId;
      this.ball.lastTouchSide = defSide;
      this.ball.passerId = null;
      this.ball.passerSide = null;
      defender.actionCooldown = 12;
      carrier.actionCooldown = 16;
      carrier.tackleCooldown = 24;
      this.homeMomentum = clampNumber(
        this.homeMomentum + (defSide === 'home' ? 2.5 : -2.5),
        -100,
        100,
      );
      return true;
    }

    return false;
  }

  private isLastManFoul(carrier: AgentState, fouler: AgentState): boolean {
    const carrierAttX = getAttackingX(carrier.x, carrier.clubSide);
    if (carrierAttX < 74 || Math.abs(carrier.y - GOAL_Y_CENTER) > 12) return false;
    const defSide = fouler.clubSide;
    let defendersBetween = 0;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.clubSide !== defSide || a.position === 'GK' || a.playerId === fouler.playerId) {
        continue;
      }
      if (getAttackingX(a.x, carrier.clubSide) > carrierAttX) {
        defendersBetween++;
      }
    }
    return defendersBetween === 0;
  }

  private issueYellowOrSecondRed(player: AgentState, tickEvents: MatchEvent[]): void {
    const side = player.clubSide;
    if (player.yellowCards >= 1) {
      player.yellowCards++;
      this.issueRedCard(player, tickEvents, 'SECOND_YELLOW');
      return;
    }
    player.yellowCards = 1;
    this.stats[side].yellowCards++;
    this.emitEvent(tickEvents, side, 'YELLOW_CARD', 'extended', {
      playerId: player.playerId,
      x: round1(player.x),
      y: round1(player.y),
      text: `Yellow card shown to ${player.name} (${side === 'home' ? this.homeClub.shortName : this.awayClub.shortName})!`,
    });
  }

  private issueRedCard(
    player: AgentState,
    tickEvents: MatchEvent[],
    reason: 'DOGSO' | 'SECOND_YELLOW',
  ): void {
    const side = player.clubSide;
    player.redCard = true;
    player.onPitch = false;
    this.stats[side].redCards++;
    if (this.ball.ownerPlayerId === player.playerId) {
      this.ball.ownerPlayerId = null;
    }
    this.homeMomentum = clampNumber(
      this.homeMomentum + (side === 'home' ? -22 : 22),
      -100,
      100,
    );
    const clubShort = side === 'home' ? this.homeClub.shortName : this.awayClub.shortName;
    this.emitEvent(tickEvents, side, 'RED_CARD', 'key', {
      playerId: player.playerId,
      x: round1(player.x),
      y: round1(player.y),
      text:
        reason === 'SECOND_YELLOW'
          ? `RED CARD! Second yellow for ${player.name} — ${clubShort} are down to 10 men!`
          : `STRAIGHT RED CARD! ${player.name} is sent off for denying a clear goalscoring opportunity!`,
    });
  }

  private launchPass(
    passer: AgentState,
    target: AgentState,
    isDirect: boolean,
    isSetPieceKick: boolean,
  ): void {
    const side = passer.clubSide;
    const oppSide = otherSide(side);
    const tactic = side === 'home' ? this.homeTactic : this.awayTactic;
    const readiness = side === 'home' ? this.homeReadiness : this.awayReadiness;

    passer.passesAttempted++;
    this.stats[side].passesAttempted++;

    const dx = target.x + target.vx * 0.28 - passer.x;
    const dy = target.y + target.vy * 0.28 - passer.y;
    const dist = Math.hypot(dx, dy) || 1;
    const speed = clampNumber(12.5 + dist * 0.34 + (passer.effPassing / 20) * 3.5, 13, 27);

    const { pressure } = computeDefensivePressure(passer.x, passer.y, side, this.agents);
    const precisionBonus = readiness.cohesionMultiplier - 1 + readiness.tacticalPrepBonus;
    const liveCfg = this.config.live;
    const weatherPassAdd =
      this.readinessOpts.weather === 'RAIN'
        ? 0.012
        : this.readinessOpts.weather === 'WINDY' && isDirect
          ? 0.018
          : 0;
    const errorSigma = clampNumber(
      liveCfg.passErrorBase +
        (1 - passer.effPassing / 22) * liveCfg.passErrorSkillSpan +
        pressure * liveCfg.passErrorPressure +
        weatherPassAdd -
        precisionBonus * 0.14,
      0.014,
      0.19,
    );
    const angle = Math.atan2(dy, dx) + this.rng.gaussian(0, errorSigma);

    // Snapshot offside teammates on release (only on forward passes; never from set-piece kicks)
    this.ball.offsideFlaggedIds.clear();
    if (!isSetPieceKick && getAttackingX(target.x, side) > getAttackingX(passer.x, side) + 2) {
      const oppXs: number[] = [];
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        if (a.onPitch && a.clubSide === oppSide) oppXs.push(a.x);
      }
      const offsideLineX = computeOffsideLineX(oppXs, oppSide, this.ball.x);
      if (isPlayerInOffsidePosition(target.x, side, offsideLineX)) {
        this.ball.offsideFlaggedIds.add(target.playerId);
      }
    }

    this.ball.ownerPlayerId = null;
    this.ball.ownerSide = null;
    this.ball.lastTouchPlayerId = passer.playerId;
    this.ball.lastTouchSide = side;
    this.ball.inFlightType = 'PASS';
    this.ball.targetPlayerId = target.playerId;
    this.ball.targetSide = side;
    this.ball.passerId = passer.playerId;
    this.ball.passerSide = side;
    this.ball.passTick = this.tick;
    this.ball.isSetPieceKick = isSetPieceKick;
    this.ball.isShotOnTarget = false;
    this.ball.shotXg = 0;
    this.ball.isBigChance = false;
    this.ball.shotSavedOnce = false;

    this.ball.vx = Math.cos(angle) * speed;
    this.ball.vy = Math.sin(angle) * speed;
    this.ball.vz = isDirect && dist > 26 ? clampNumber(dist * 0.14, 2.2, 7.2) : 0;

    passer.actionCooldown = getTempoCooldownBase(tactic.instructions.tempo, this.config);
  }

  private launchCross(crosser: AgentState, target: AgentState): void {
    const side = crosser.clubSide;
    crosser.passesAttempted++;
    this.stats[side].passesAttempted++;

    const boxX = side === 'home' ? PITCH_LENGTH - 10 : 10;
    const tx = clampNumber(target.x * 0.65 + boxX * 0.35, 3, PITCH_LENGTH - 3);
    const ty = clampNumber(target.y, GOAL_Y_MIN - 6, GOAL_Y_MAX + 6);
    const dx = tx - crosser.x;
    const dy = ty - crosser.y;
    const dist = Math.hypot(dx, dy) || 1;
    const speed = clampNumber(15 + dist * 0.25, 16, 25);

    const errorSigma = clampNumber(0.03 + (1 - crosser.effCrossing / 22) * 0.08, 0.015, 0.13);
    const angle = Math.atan2(dy, dx) + this.rng.gaussian(0, errorSigma);

    this.ball.offsideFlaggedIds.clear();
    this.ball.ownerPlayerId = null;
    this.ball.ownerSide = null;
    this.ball.lastTouchPlayerId = crosser.playerId;
    this.ball.lastTouchSide = side;
    this.ball.inFlightType = 'CROSS';
    this.ball.targetPlayerId = target.playerId;
    this.ball.targetSide = side;
    this.ball.passerId = crosser.playerId;
    this.ball.passerSide = side;
    this.ball.passTick = this.tick;
    this.ball.isSetPieceKick = false;
    this.ball.vx = Math.cos(angle) * speed;
    this.ball.vy = Math.sin(angle) * speed;
    this.ball.vz = clampNumber(3.4 + dist * 0.13, 3.6, 7.6);
    this.dangerousPlayTicks = 30;
  }

  private launchClearance(defender: AgentState): void {
    const side = defender.clubSide;
    const dir = side === 'home' ? 1 : -1;
    const angle = (dir === 1 ? 0 : Math.PI) + this.rng.gaussian(0, 0.36);
    const speed = this.rng.float(21, 28);

    this.ball.offsideFlaggedIds.clear();
    this.ball.ownerPlayerId = null;
    this.ball.ownerSide = null;
    this.ball.lastTouchPlayerId = defender.playerId;
    this.ball.lastTouchSide = side;
    this.ball.inFlightType = 'CLEARANCE';
    this.ball.targetPlayerId = null;
    this.ball.targetSide = null;
    this.ball.passerId = null;
    this.ball.passerSide = null;
    this.ball.isSetPieceKick = false;
    this.ball.vx = Math.cos(angle) * speed;
    this.ball.vy = Math.sin(angle) * speed;
    this.ball.vz = this.rng.float(5.5, 9.0);
  }

  private launchShot(
    shooter: AgentState,
    xg: number,
    isOneOnOne: boolean,
    pressure: number,
    isHeader: boolean,
    tickEvents: MatchEvent[],
  ): void {
    const side = shooter.clubSide;
    const oppSide = otherSide(side);
    const goalX = side === 'home' ? PITCH_LENGTH : 0;

    shooter.shots++;
    this.stats[side].shots++;
    this.stats[side].xg += xg;
    this.dangerousPlayTicks = 35;

    const isBigChance = xg >= 0.27 || isOneOnOne;
    if (isBigChance) {
      this.stats[side].bigChances++;
      if (this.ball.passerSide === side && this.ball.passerId && this.tick - this.ball.passTick <= 45) {
        const creator = this.getAgent(side, this.ball.passerId);
        if (creator) creator.bigChancesCreated++;
      }
      this.emitEvent(tickEvents, side, 'BIG_CHANCE', 'key', {
        playerId: shooter.playerId,
        xg,
        x: round1(shooter.x),
        y: round1(shooter.y),
        text: `Big chance for ${shooter.name}! Breaks clear at ${Math.round(Math.hypot(goalX - shooter.x, GOAL_Y_CENTER - shooter.y))}m (xG ${xg.toFixed(2)})!`,
      });
    }

    const attSkill = isHeader
      ? shooter.effHeading * 0.65 + shooter.effComposure * 0.35
      : shooter.effFinishing * 0.55 + shooter.effTechnique * 0.25 + shooter.effComposure * 0.2;
    const onTargetProb = clampNumber(
      0.34 + (attSkill / 22) * 0.26 + xg * 0.38 - pressure * 0.14 - (isHeader ? 0.08 : 0),
      0.2,
      0.86,
    );
    const isOnTarget = this.rng.next() < onTargetProb;

    let targetY: number;
    let targetZ: number;
    if (isOnTarget) {
      targetY = this.rng.float(GOAL_Y_MIN + 0.35, GOAL_Y_MAX - 0.35);
      targetZ = this.rng.float(0.18, GOAL_HEIGHT - 0.28);
    } else {
      // Wide, over crossbar, or clipping woodwork — guaranteed not to enter goal frame accidentally
      const missRoll = this.rng.next();
      if (missRoll < 0.12) {
        // Clip post or crossbar for woodwork drama
        if (this.rng.next() < 0.65) {
          targetY = this.rng.next() < 0.5 ? GOAL_Y_MIN : GOAL_Y_MAX;
          targetZ = this.rng.float(0.35, GOAL_HEIGHT - 0.2);
        } else {
          targetY = this.rng.float(GOAL_Y_MIN + 0.3, GOAL_Y_MAX - 0.3);
          targetZ = GOAL_HEIGHT;
        }
      } else if (missRoll < 0.72) {
        const wideSide = this.rng.next() < 0.5 ? -1 : 1;
        targetY =
          wideSide < 0
            ? this.rng.float(GOAL_Y_MIN - 3.6, GOAL_Y_MIN - 0.45)
            : this.rng.float(GOAL_Y_MAX + 0.45, GOAL_Y_MAX + 3.6);
        targetZ = this.rng.float(0.25, 2.1);
      } else {
        targetY = this.rng.float(GOAL_Y_MIN - 1.5, GOAL_Y_MAX + 1.5);
        targetZ = this.rng.float(GOAL_HEIGHT + 0.7, GOAL_HEIGHT + 2.8);
      }
    }

    const dx = goalX - shooter.x;
    const dy = targetY - shooter.y;
    const dist = Math.hypot(dx, dy) || 1;
    const shotSpeed = isHeader ? this.rng.float(15, 21) : this.rng.float(23, 33);
    // Account for air drag so ball crosses goal line at the intended height
    const airRatio = clampNumber(1 - (0.28 * dist) / shotSpeed, 0.35, 0.99);
    const flightTime = -Math.log(airRatio) / 0.28;

    const rawVz =
      (targetZ - this.ball.z + 0.5 * 9.81 * flightTime * flightTime) /
      Math.max(0.15, flightTime);
    const vz = clampNumber(rawVz, 0.4, 18.0);

    this.ball.offsideFlaggedIds.clear();
    this.ball.ownerPlayerId = null;
    this.ball.ownerSide = null;
    this.ball.lastTouchPlayerId = shooter.playerId;
    this.ball.lastTouchSide = side;
    this.ball.inFlightType = 'SHOT';
    this.ball.targetPlayerId = null;
    this.ball.targetSide = null;
    this.ball.isSetPieceKick = false;
    this.ball.isShotOnTarget = isOnTarget;
    this.ball.shotXg = xg;
    this.ball.isBigChance = isBigChance;
    this.ball.shotSavedOnce = false;

    this.ball.vx = (dx / dist) * shotSpeed;
    this.ball.vy = (dy / dist) * shotSpeed;
    this.ball.vz = vz;

    this.homeMomentum = clampNumber(
      this.homeMomentum + (side === 'home' ? 8 + xg * 18 : -(8 + xg * 18)),
      -100,
      100,
    );

    if (!isOnTarget && !isBigChance) {
      this.emitEvent(tickEvents, side, 'SHOT_OFF_TARGET', 'extended', {
        playerId: shooter.playerId,
        xg,
        x: round1(shooter.x),
        y: round1(shooter.y),
        text: `${shooter.name} tries an effort from ${Math.round(dist)}m, but it sails off target.`,
      });
    } else if (isOnTarget && !isBigChance) {
      this.emitEvent(tickEvents, side, 'SHOT_ON_TARGET', 'extended', {
        playerId: shooter.playerId,
        xg,
        x: round1(shooter.x),
        y: round1(shooter.y),
        text: `${shooter.name} fires a crisp strike toward goal (xG ${xg.toFixed(2)})!`,
      });
    }

    // Immediate defender block check inside 6.5m cone toward goal
    const dirX = dx / dist;
    const dirY = dy / dist;
    for (let i = 0; i < this.agents.length; i++) {
      const def = this.agents[i];
      if (!def.onPitch || def.clubSide !== oppSide || def.position === 'GK') continue;
      const toDefX = def.x - shooter.x;
      const toDefY = def.y - shooter.y;
      const proj = toDefX * dirX + toDefY * dirY;
      if (proj > 0.35 && proj < 7.0) {
        const perp = Math.abs(toDefX * dirY - toDefY * dirX);
        if (perp < 1.15 && this.rng.next() < this.config.live.shotBlockBaseProb * (0.75 + (def.effBravery + def.effPositioning) / 55)) {
          def.interceptions++;
          this.ball.inFlightType = 'NONE';
          this.ball.isShotOnTarget = false;
          this.ball.lastTouchPlayerId = def.playerId;
          this.ball.lastTouchSide = oppSide;
          if (this.rng.next() < this.config.live.cornerOnBlockedShotProb) {
            // Deflected behind for a corner
            const cornerX = oppSide === 'away' ? PITCH_LENGTH - 0.5 : 0.5;
            const cornerY = shooter.y < GOAL_Y_CENTER ? 0.5 : PITCH_WIDTH - 0.5;
            this.stats[side].corners++;
            this.ball.x = cornerX;
            this.ball.y = cornerY;
            this.ball.z = 0;
            this.ball.vx = 0;
            this.ball.vy = 0;
            this.ball.vz = 0;
            this.restart = { kind: 'CORNER', side, x: cornerX, y: cornerY, timer: 10 };
            this.emitEvent(tickEvents, side, 'CORNER', 'extended', {
              x: round1(cornerX),
              y: round1(cornerY),
              text: `Deflected behind for a corner to ${side === 'home' ? this.homeClub.shortName : this.awayClub.shortName}!`,
            });
          } else {
            this.ball.vx = -this.ball.vx * 0.25 + this.rng.gaussian(0, 2.5);
            this.ball.vy = this.rng.gaussian(0, 4.5);
            this.ball.vz = 1.6;
          }
          return;
        }
      }
    }
  }

  private stepFreeBall(tickEvents: MatchEvent[]): void {
    // Check GK save BEFORE stepBallPhysics crosses the goal line on a shot!
    if (this.ball.inFlightType === 'SHOT' && !this.ball.shotSavedOnce) {
      const attackingSide = this.ball.lastTouchSide ?? 'home';
      const defendingSide = otherSide(attackingSide);
      const defGoalX = defendingSide === 'home' ? 0 : PITCH_LENGTH;
      const distToGoalLine = Math.abs(defGoalX - this.ball.x);
      const speedPerTick = Math.hypot(this.ball.vx, this.ball.vy) * DT;

      if (
        this.ball.isShotOnTarget &&
        distToGoalLine <= Math.max(5.0, speedPerTick + 1.5) &&
        this.ball.y >= GOAL_Y_MIN - 0.5 &&
        this.ball.y <= GOAL_Y_MAX + 0.5 &&
        this.ball.z <= GOAL_HEIGHT + 0.4
      ) {
        const gk = this.findGk(defendingSide);
        if (gk && this.attemptGkSave(gk, attackingSide, tickEvents)) {
          return;
        }
      }
    }

    const prevX = this.ball.x;
    const wasShot = this.ball.inFlightType === 'SHOT';
    const wasOnTarget = this.ball.isShotOnTarget;
    const outcome = stepBallPhysics(
      this.ball,
      DT,
      this.readinessOpts.weather ?? 'CLEAR',
      this.config,
    );

    if (outcome.kind === 'GOAL') {
      if (wasShot && !wasOnTarget && this.ball.lastTouchSide === outcome.scoringSide) {
        // Off-target shot drifted slightly low; convert to goal kick rather than phantom goal
        const restartingSide = otherSide(outcome.scoringSide);
        this.restart = {
          kind: 'GOAL_KICK',
          side: restartingSide,
          x: restartingSide === 'home' ? 5.5 : PITCH_LENGTH - 5.5,
          y: GOAL_Y_CENTER,
          timer: 9,
        };
        return;
      }
      if (wasShot && this.ball.lastTouchPlayerId) {
        const shooter = this.getAgent(this.ball.lastTouchSide, this.ball.lastTouchPlayerId);
        if (shooter && shooter.clubSide === outcome.scoringSide) {
          shooter.shotsOnTarget++;
          this.stats[outcome.scoringSide].shotsOnTarget++;
        }
      }
      this.handleGoalScored(outcome.scoringSide, tickEvents);
      return;
    }

    if (outcome.kind === 'WOODWORK') {
      const attackingSide = otherSide(outcome.defendingSide);
      const shooter = this.getAgent(this.ball.lastTouchSide, this.ball.lastTouchPlayerId);
      this.dangerousPlayTicks = 30;
      this.emitEvent(tickEvents, attackingSide, 'WOODWORK', 'key', {
        playerId: shooter?.playerId,
        xg: this.ball.shotXg || undefined,
        x: round1(outcome.x),
        y: round1(outcome.y),
        text: `OFF THE WOODWORK! ${shooter?.name ?? 'The attacker'} rattles the frame of the goal!`,
      });
      return;
    }

    if (outcome.kind === 'CORNER') {
      this.stats[outcome.attackingSide].corners++;
      this.dangerousPlayTicks = 25;
      this.restart = {
        kind: 'CORNER',
        side: outcome.attackingSide,
        x: outcome.x,
        y: outcome.y,
        timer: 10,
      };
      this.emitEvent(tickEvents, outcome.attackingSide, 'CORNER', 'extended', {
        x: round1(outcome.x),
        y: round1(outcome.y),
        text: `Corner kick to ${outcome.attackingSide === 'home' ? this.homeClub.shortName : this.awayClub.shortName}.`,
      });
      return;
    }

    if (outcome.kind === 'GOAL_KICK') {
      this.restart = {
        kind: 'GOAL_KICK',
        side: outcome.restartingSide,
        x: outcome.x,
        y: outcome.y,
        timer: 9,
      };
      return;
    }

    if (outcome.kind === 'THROW_IN') {
      this.restart = {
        kind: 'THROW_IN',
        side: outcome.restartingSide,
        x: outcome.x,
        y: outcome.y,
        timer: 8,
      };
      return;
    }

    // Ball stayed in play — check aerial header opportunities on crosses, or interceptions/receptions
    if (this.ball.inFlightType === 'CROSS' && this.ball.z >= 1.1 && this.ball.z <= 2.75) {
      if (this.tryAerialBoxContest(tickEvents)) {
        return;
      }
    }

    // Check interception or pass reception when ball is reachable (z < 2.05)
    if (this.ball.z < 2.05 && this.ball.inFlightType !== 'SHOT') {
      const collector = this.findBallCollector(prevX, this.ball.y - this.ball.vy * DT);
      if (collector) {
        this.resolveBallCollection(collector, tickEvents);
      }
    } else if (this.ball.inFlightType === 'NONE' && this.ball.z < 1.8) {
      const collector = this.findBallCollector(prevX, this.ball.y - this.ball.vy * DT);
      if (collector) {
        this.resolveBallCollection(collector, tickEvents);
      }
    }
  }

  private attemptGkSave(
    gk: AgentState,
    attackingSide: MatchSide,
    tickEvents: MatchEvent[],
  ): boolean {
    const defendingSide = gk.clubSide;
    const shooter = this.getAgent(this.ball.lastTouchSide, this.ball.lastTouchPlayerId);

    const xg = Math.max(0.02, this.ball.shotXg);
    const gkSkill =
      (gk.effGkReflexes * 0.42 +
        gk.effGkHandling * 0.22 +
        gk.effGkOneOnOnes * (this.ball.isBigChance ? 0.24 : 0.12) +
        gk.effGkAerialReach * 0.12) /
      20;
    const gkDistPenalty = clampNumber(Math.abs(gk.y - this.ball.y) * 0.04, 0, 0.28);

    // Match goal probability to shot xG relative to on-target probability (~0.42..0.72)
    const onTargetBase = clampNumber(0.45 + xg * 0.45, 0.45, 0.85);
    const baseGoalGivenOnTarget = clampNumber(xg / onTargetBase, 0.05, 0.9);
    const gkAdjGoalProb = clampNumber(
      baseGoalGivenOnTarget * (0.88 - gkSkill * 0.28 + gkDistPenalty),
      0.04,
      0.82,
    );

    if (this.rng.next() < gkAdjGoalProb) {
      // Ball beats goalkeeper! Let physics carry it across goal line on this/next tick
      this.ball.shotSavedOnce = true;
      return false;
    }

    // SAVED!
    if (shooter && shooter.clubSide === attackingSide) {
      shooter.shotsOnTarget++;
      this.stats[attackingSide].shotsOnTarget++;
    }
    gk.saves++;
    this.stats[defendingSide].saves++;
    this.ball.shotSavedOnce = true;
    this.dangerousPlayTicks = 25;

    const isBigSave = this.ball.isBigChance || xg >= 0.17;
    this.emitEvent(
      tickEvents,
      defendingSide,
      'SAVE',
      isBigSave ? 'key' : 'extended',
      {
        playerId: gk.playerId,
        secondaryPlayerId: shooter?.playerId,
        xg,
        x: round1(gk.x),
        y: round1(gk.y),
        text: isBigSave
          ? `SENSATIONAL SAVE by ${gk.name}! Denies ${shooter?.name ?? 'the striker'} from point-blank range!`
          : `Good stop by ${gk.name}, gathering the strike cleanly.`,
      },
    );

    if (this.ball.isBigChance && shooter) {
      shooter.bigChancesMissed++;
    }

    this.homeMomentum = clampNumber(
      this.homeMomentum + (defendingSide === 'home' ? 7 : -7),
      -100,
      100,
    );

    const catchChance = clampNumber(0.42 + (gk.effGkHandling / 22) * 0.25 - xg * 0.25, 0.2, 0.72);
    if (this.rng.next() < catchChance) {
      this.ball.ownerPlayerId = gk.playerId;
      this.ball.ownerSide = defendingSide;
      this.ball.lastTouchPlayerId = gk.playerId;
      this.ball.lastTouchSide = defendingSide;
      this.ball.inFlightType = 'NONE';
      this.ball.targetPlayerId = null;
      this.ball.targetSide = null;
      this.ball.vx = 0;
      this.ball.vy = 0;
      this.ball.vz = 0;
      this.ball.z = 0;
      gk.actionCooldown = 10;
    } else if (this.rng.next() < 0.62) {
      // Parried out for corner
      const cornerX = defendingSide === 'away' ? PITCH_LENGTH - 0.5 : 0.5;
      const cornerY = this.ball.y < GOAL_Y_CENTER ? 0.5 : PITCH_WIDTH - 0.5;
      this.stats[attackingSide].corners++;
      this.ball.x = cornerX;
      this.ball.y = cornerY;
      this.ball.z = 0;
      this.ball.vx = 0;
      this.ball.vy = 0;
      this.ball.vz = 0;
      this.ball.inFlightType = 'NONE';
      this.restart = { kind: 'CORNER', side: attackingSide, x: cornerX, y: cornerY, timer: 10 };
      this.emitEvent(tickEvents, attackingSide, 'CORNER', 'extended', {
        x: round1(cornerX),
        y: round1(cornerY),
        text: `${gk.name} tips it behind for a corner to ${attackingSide === 'home' ? this.homeClub.shortName : this.awayClub.shortName}!`,
      });
    } else {
      // Parried rebound back into penalty box
      const dir = defendingSide === 'away' ? -1 : 1;
      this.ball.x = clampPitchX(gk.x + dir * 2.5);
      this.ball.y = clampPitchY(gk.y + this.rng.float(-3, 3));
      this.ball.z = 0.5;
      this.ball.vx = dir * this.rng.float(4.5, 8.5);
      this.ball.vy = this.rng.float(-5.5, 5.5);
      this.ball.vz = 1.8;
      this.ball.inFlightType = 'NONE';
      this.ball.lastTouchPlayerId = gk.playerId;
      this.ball.lastTouchSide = defendingSide;
      this.ball.targetPlayerId = null;
      this.ball.targetSide = null;
    }
    return true;
  }

  private tryAerialBoxContest(tickEvents: MatchEvent[]): boolean {
    const attackingSide = this.ball.lastTouchSide ?? 'home';
    const defSide = otherSide(attackingSide);
    const goalX = attackingSide === 'home' ? PITCH_LENGTH : 0;

    if (Math.abs(goalX - this.ball.x) > 16) return false;

    let bestAtt: AgentState | null = null;
    let bestAttScore = -Infinity;
    let bestDef: AgentState | null = null;
    let bestDefScore = -Infinity;

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.playerId === this.ball.passerId) continue;
      const d = Math.hypot(a.x - this.ball.x, a.y - this.ball.y);
      if (d > 2.3) continue;
      const aerial = a.effJumpingReach * 0.45 + a.effHeading * 0.35 + a.effBravery * 0.2 - d * 2.5;
      if (a.clubSide === attackingSide && aerial > bestAttScore) {
        bestAttScore = aerial;
        bestAtt = a;
      } else if (a.clubSide === defSide && aerial > bestDefScore) {
        bestDefScore = aerial;
        bestDef = a;
      }
    }

    if (!bestAtt && !bestDef) return false;

    const readiness = attackingSide === 'home' ? this.homeReadiness : this.awayReadiness;
    const setPieceBonus = this.ball.isSetPieceKick ? readiness.setPieceBonus * 25 : 0;
    const attWins =
      bestAtt !== null &&
      (bestDef === null || bestAttScore + setPieceBonus + this.rng.gaussian(0, 2.2) > bestDefScore);

    if (attWins && bestAtt) {
      const { pressure } = computeDefensivePressure(bestAtt.x, bestAtt.y, attackingSide, this.agents);
      const xg = calculateShotXg(
        bestAtt.x,
        bestAtt.y,
        pressure,
        true,
        bestDef === null,
        attackingSide === 'home',
      );
      this.ball.x = bestAtt.x;
      this.ball.y = bestAtt.y;
      this.launchShot(bestAtt, xg, bestDef === null, pressure, true, tickEvents);
      return true;
    }

    if (bestDef) {
      bestDef.interceptions++;
      // Realistic cross/corner outcome: some aerial clearances deflect behind for a corner (or rare own goal)
      if (!this.ball.isSetPieceKick && this.rng.next() < this.config.live.cornerOnCrossDeflectProb) {
        const cornerX = defSide === 'away' ? PITCH_LENGTH - 0.5 : 0.5;
        const cornerY = this.ball.y < GOAL_Y_CENTER ? 0.5 : PITCH_WIDTH - 0.5;
        this.stats[attackingSide].corners++;
        this.ball.x = cornerX;
        this.ball.y = cornerY;
        this.ball.z = 0;
        this.ball.vx = 0;
        this.ball.vy = 0;
        this.ball.vz = 0;
        this.ball.inFlightType = 'NONE';
        this.restart = { kind: 'CORNER', side: attackingSide, x: cornerX, y: cornerY, timer: 10 };
        this.emitEvent(tickEvents, attackingSide, 'CORNER', 'extended', {
          x: round1(cornerX),
          y: round1(cornerY),
          text: `${bestDef.name} heads it behind for a corner to ${attackingSide === 'home' ? this.homeClub.shortName : this.awayClub.shortName}.`,
        });
        return true;
      }
      if (!this.ball.isSetPieceKick && this.rng.next() < this.config.live.ownGoalCrossDeflectProb) {
        this.ball.lastTouchPlayerId = bestDef.playerId;
        this.ball.lastTouchSide = defSide;
        this.ball.x = defSide === 'away' ? PITCH_LENGTH : 0;
        this.ball.y = GOAL_Y_CENTER;
        this.handleGoalScored(attackingSide, tickEvents);
        return true;
      }
      this.launchClearance(bestDef);
      return true;
    }
    return false;
  }

  private findBallCollector(prevX: number, prevY: number): AgentState | null {
    const ticksSincePass = this.tick - this.ball.passTick;
    const canIgnorePasser = ticksSincePass < 3;
    const segDx = this.ball.x - prevX;
    const segDy = this.ball.y - prevY;
    const segLenSq = segDx * segDx + segDy * segDy;

    let best: AgentState | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.liveKnockSeverity >= 2) continue;
      if (canIgnorePasser && a.clubSide === this.ball.passerSide && a.playerId === this.ball.passerId) {
        continue;
      }

      let dSq: number;
      if (segLenSq > 0.001) {
        const t = clampNumber(((a.x - prevX) * segDx + (a.y - prevY) * segDy) / segLenSq, 0, 1);
        const dx = a.x - (prevX + segDx * t);
        const dy = a.y - (prevY + segDy * t);
        dSq = dx * dx + dy * dy;
      } else {
        const dx = a.x - this.ball.x;
        const dy = a.y - this.ball.y;
        dSq = dx * dx + dy * dy;
      }

      const isDefender = this.ball.passerSide !== null && a.clubSide !== this.ball.passerSide;
      const liveCfg = this.config.live;
      // Right on release (first 2 ticks), only direct body block intercepts; otherwise anticipation-scaled reach
      const defSkillReach = liveCfg.defenderInterceptReach * (0.8 + (a.effAnticipation / 20) * 0.35);
      const reach =
        a.position === 'GK'
          ? 1.75
          : isDefender
            ? ticksSincePass < 2
              ? 0.55
              : defSkillReach
            : liveCfg.receiverCollectReach;
      if (dSq > reach * reach) continue;
      const d = Math.sqrt(dSq);

      const interceptScore = isDefender
        ? (a.effAnticipation * 0.5 + a.effTackling * 0.3 + a.effAgility * 0.2) - d * 5
        : (a.effFirstTouch * 0.5 + a.effOffTheBall * 0.3 + (this.ball.targetSide === a.clubSide && this.ball.targetPlayerId === a.playerId ? 4 : 0)) - d * 5;

      if (interceptScore > bestScore) {
        bestScore = interceptScore;
        best = a;
      }
    }
    return best;
  }

  private resolveBallCollection(collector: AgentState, tickEvents: MatchEvent[]): void {
    const side = collector.clubSide;
    const isPassFromTeammate =
      this.ball.passerSide === side &&
      this.ball.passerId !== null &&
      this.ball.passerId !== collector.playerId;

    // Check offside if receiver was flagged on release
    if (
      isPassFromTeammate &&
      !this.ball.isSetPieceKick &&
      this.ball.offsideFlaggedIds.has(collector.playerId)
    ) {
      const oppSide = otherSide(side);
      this.stats[side].offsides++;
      this.ball.offsideFlaggedIds.clear();
      this.ball.ownerPlayerId = null;
      this.ball.vx = 0;
      this.ball.vy = 0;
      this.ball.vz = 0;
      this.restart = {
        kind: 'FREE_KICK',
        side: oppSide,
        x: clampPitchX(collector.x),
        y: clampPitchY(collector.y),
        timer: 8,
      };
      this.emitEvent(tickEvents, side, 'OFFSIDE', 'extended', {
        playerId: collector.playerId,
        x: round1(collector.x),
        y: round1(collector.y),
        text: `Flag is up! ${collector.name} is caught offside.`,
      });
      return;
    }

    if (isPassFromTeammate && this.ball.passerId) {
      const passer = this.getAgent(this.ball.passerSide, this.ball.passerId);
      if (passer) passer.passesCompleted++;
      this.stats[side].passesCompleted++;
    } else if (this.ball.passerSide !== null && this.ball.passerSide !== side) {
      collector.interceptions++;
    }

    this.ball.offsideFlaggedIds.clear();
    this.ball.ownerPlayerId = collector.playerId;
    this.ball.ownerSide = side;
    this.ball.lastTouchPlayerId = collector.playerId;
    this.ball.lastTouchSide = side;
    this.ball.inFlightType = 'NONE';
    this.ball.targetPlayerId = null;
    this.ball.targetSide = null;
    this.ball.isSetPieceKick = false;

    const tactic = side === 'home' ? this.homeTactic : this.awayTactic;
    const touchPenalty = collector.effFirstTouch < 11 ? 2 : 0;
    collector.actionCooldown = Math.max(2, getTempoCooldownBase(tactic.instructions.tempo) - 1 + touchPenalty);
  }

  private handleGoalScored(scoringSide: MatchSide, tickEvents: MatchEvent[]): void {
    const concedingSide = otherSide(scoringSide);
    const scorer = this.getAgent(this.ball.lastTouchSide, this.ball.lastTouchPlayerId);
    const isOwnGoal = scorer !== null && scorer !== undefined && scorer.clubSide === concedingSide;

    if (scoringSide === 'home') {
      this.homeGoals++;
    } else {
      this.awayGoals++;
    }

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (
        a.onPitch &&
        a.clubSide === concedingSide &&
        (a.position === 'GK' ||
          a.position === 'DC' ||
          a.position === 'DL' ||
          a.position === 'DR' ||
          a.position === 'WBL' ||
          a.position === 'WBR')
      ) {
        a.goalsConceded++;
      }
    }

    this.homeMomentum = clampNumber(
      this.homeMomentum + (scoringSide === 'home' ? 28 : -28),
      -100,
      100,
    );
    this.dangerousPlayTicks = 30;

    const scoringClub = scoringSide === 'home' ? this.homeClub : this.awayClub;
    const xg = this.ball.shotXg || undefined;

    if (isOwnGoal && scorer) {
      scorer.ownGoals++;
      this.emitEvent(tickEvents, scoringSide, 'OWN_GOAL', 'key', {
        playerId: scorer.playerId,
        x: round1(this.ball.x),
        y: round1(this.ball.y),
        text: `OWN GOAL! Unfortunate touch from ${scorer.name} puts ${scoringClub.shortName} ahead (${this.homeGoals}-${this.awayGoals})!`,
      });
    } else {
      if (scorer) scorer.goals++;
      let assister: AgentState | null = null;
      if (
        this.ball.passerId &&
        this.ball.passerSide === scoringSide &&
        this.ball.passerId !== scorer?.playerId &&
        this.tick - this.ball.passTick <= 85
      ) {
        assister = this.getAgent(scoringSide, this.ball.passerId);
        if (assister) assister.assists++;
      }

      this.emitEvent(tickEvents, scoringSide, 'GOAL', 'key', {
        playerId: scorer?.playerId,
        secondaryPlayerId: assister?.playerId,
        xg,
        x: round1(this.ball.x),
        y: round1(this.ball.y),
        text: assister
          ? `GOAL! ${scorer?.name ?? scoringClub.shortName} finishes from ${assister.name}'s pass! ${this.homeClub.shortName} ${this.homeGoals}-${this.awayGoals} ${this.awayClub.shortName}!`
          : `GOAL! ${scorer?.name ?? scoringClub.shortName} fires it into the net! ${this.homeClub.shortName} ${this.homeGoals}-${this.awayGoals} ${this.awayClub.shortName}!`,
      });

      if (assister) {
        this.emitEvent(tickEvents, scoringSide, 'ASSIST', 'none', {
          playerId: assister.playerId,
          secondaryPlayerId: scorer?.playerId,
          text: `Assist by ${assister.name}.`,
        });
      }
    }

    if (this.phase === 'FIRST_HALF') {
      this.firstHalfAddedTicks = Math.min(4 * TICKS_PER_MINUTE, this.firstHalfAddedTicks + 180);
    } else if (this.phase === 'SECOND_HALF') {
      this.secondHalfAddedTicks = Math.min(6 * TICKS_PER_MINUTE, this.secondHalfAddedTicks + 180);
    }

    this.restart = { kind: 'KICKOFF', side: concedingSide, timer: 14 };
  }

  private positionForKickoff(kickingSide: MatchSide): void {
    this.ball.x = PITCH_LENGTH / 2;
    this.ball.y = GOAL_Y_CENTER;
    this.ball.z = 0;
    this.ball.vx = 0;
    this.ball.vy = 0;
    this.ball.vz = 0;
    this.ball.ownerPlayerId = null;
    this.ball.ownerSide = null;
    this.ball.inFlightType = 'NONE';
    this.ball.targetPlayerId = null;
    this.ball.targetSide = null;
    this.ball.offsideFlaggedIds.clear();

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.liveKnockSeverity >= 2) continue;
      const startNormX = a.clubSide === 'home' ? a.baseSlotX * 0.48 : 1 - a.baseSlotX * 0.48;
      const startNormY = a.clubSide === 'home' ? a.baseSlotY : 1 - a.baseSlotY;
      a.x = clampPitchX(startNormX * PITCH_LENGTH);
      a.y = clampPitchY(startNormY * PITCH_WIDTH);
      a.vx = 0;
      a.vy = 0;
      a.targetX = a.x;
      a.targetY = a.y;
    }

    const kicker = this.findHighestForward(kickingSide);
    if (kicker) {
      kicker.x = PITCH_LENGTH / 2 + (kickingSide === 'home' ? -0.6 : 0.6);
      kicker.y = GOAL_Y_CENTER;
      kicker.targetX = kicker.x;
      kicker.targetY = kicker.y;
    }
  }

  private moveAgentsTowardKickoff(): void {
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.liveKnockSeverity >= 2) continue;
      const normX = a.clubSide === 'home' ? a.baseSlotX * 0.48 : 1 - a.baseSlotX * 0.48;
      const normY = a.clubSide === 'home' ? a.baseSlotY : 1 - a.baseSlotY;
      a.targetX = clampPitchX(normX * PITCH_LENGTH);
      a.targetY = clampPitchY(normY * PITCH_WIDTH);
    }
    this.ball.x = PITCH_LENGTH / 2;
    this.ball.y = GOAL_Y_CENTER;
    this.ball.z = 0;
  }

  private moveAgentsForCorner(attackingSide: MatchSide, cx: number, cy: number): void {
    const defSide = otherSide(attackingSide);
    const goalX = attackingSide === 'home' ? PITCH_LENGTH : 0;
    const dir = attackingSide === 'home' ? -1 : 1;

    const taker = this.findCornerTaker(attackingSide);
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.liveKnockSeverity >= 2) continue;
      if (taker && a.playerId === taker.playerId) {
        a.targetX = cx;
        a.targetY = cy;
        continue;
      }
      if (a.position === 'GK') {
        a.targetX = a.clubSide === defSide ? (defSide === 'home' ? 2.5 : PITCH_LENGTH - 2.5) : PITCH_LENGTH / 2;
        a.targetY = GOAL_Y_CENTER;
        continue;
      }
      if (a.clubSide === attackingSide) {
        if (a.baseSlotX >= 0.45 || a.position === 'DC') {
          a.targetX = clampPitchX(goalX + dir * (6 + (a.slotIndex % 3) * 3.5));
          a.targetY = clampPitchY(GOAL_Y_CENTER + ((a.slotIndex % 5) - 2) * 3.8);
        } else {
          a.targetX = PITCH_LENGTH * 0.5 + dir * 8;
          a.targetY = clampPitchY(a.baseSlotY * PITCH_WIDTH);
        }
      } else {
        a.targetX = clampPitchX(goalX + dir * (4.5 + (a.slotIndex % 3) * 3.5));
        a.targetY = clampPitchY(GOAL_Y_CENTER + ((a.slotIndex % 5) - 2) * 3.6);
      }
    }
  }

  private moveAgentsForPenalty(attackingSide: MatchSide): void {
    const defSide = otherSide(attackingSide);
    const penX = attackingSide === 'home' ? PITCH_LENGTH - PENALTY_SPOT_DIST : PENALTY_SPOT_DIST;
    const edgeX = attackingSide === 'home' ? PITCH_LENGTH - 18.5 : 18.5;
    const taker = this.findPenaltyTaker(attackingSide);

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.liveKnockSeverity >= 2) continue;
      if (taker && a.playerId === taker.playerId) {
        a.targetX = penX + (attackingSide === 'home' ? -1.2 : 1.2);
        a.targetY = GOAL_Y_CENTER;
      } else if (a.clubSide === defSide && a.position === 'GK') {
        a.targetX = defSide === 'home' ? 0.5 : PITCH_LENGTH - 0.5;
        a.targetY = GOAL_Y_CENTER;
      } else if (a.position === 'GK') {
        a.targetX = attackingSide === 'home' ? 8 : PITCH_LENGTH - 8;
        a.targetY = GOAL_Y_CENTER;
      } else {
        a.targetX = edgeX;
        a.targetY = clampPitchY(GOAL_Y_CENTER + ((a.slotIndex % 7) - 3) * 4.2);
      }
    }
    this.ball.x = penX;
    this.ball.y = GOAL_Y_CENTER;
    this.ball.z = 0;
  }

  private executeKickoff(side: MatchSide): void {
    const kicker = this.findHighestForward(side);
    const target = this.findTeammate(side, kicker?.playerId ?? '', 0.45);
    if (!kicker || !target) return;
    kicker.x = PITCH_LENGTH / 2;
    kicker.y = GOAL_Y_CENTER;
    this.launchPass(kicker, target, false, true);
  }

  private executeThrowIn(side: MatchSide, x: number, y: number): void {
    const taker = this.findNearestTaker(side, x, y, false);
    if (!taker) return;
    taker.x = clampPitchX(x);
    taker.y = clampPitchY(y);
    this.ball.x = taker.x;
    this.ball.y = taker.y;
    const target = this.findNearestOpenTeammate(taker, 24);
    if (target) {
      this.launchPass(taker, target, false, true);
    } else {
      this.ball.ownerPlayerId = taker.playerId;
      this.ball.ownerSide = side;
    }
  }

  private executeGoalKick(side: MatchSide): void {
    const gk = this.findGk(side);
    if (!gk) return;
    const tactic = side === 'home' ? this.homeTactic : this.awayTactic;
    const gx = side === 'home' ? 5.5 : PITCH_LENGTH - 5.5;
    gk.x = gx;
    gk.y = GOAL_Y_CENTER;
    this.ball.x = gx;
    this.ball.y = GOAL_Y_CENTER;

    const isShort =
      tactic.instructions.gkDistribution === 'SHORT_ROLL' ||
      tactic.instructions.playOutOfDefence;
    const target = isShort
      ? this.findNearestOpenTeammate(gk, 28)
      : tactic.instructions.gkDistribution === 'LONG_KICKS'
        ? this.findHighestForward(side) ?? this.findNearestOpenTeammate(gk, 50)
        : this.findNearestOpenTeammate(gk, 42);

    if (target) {
      this.launchPass(gk, target, !isShort, true);
    }
  }

  private executeCorner(side: MatchSide, cx: number, cy: number): void {
    const taker = this.findCornerTaker(side);
    if (!taker) return;
    taker.x = cx;
    taker.y = cy;
    this.ball.x = cx;
    this.ball.y = cy;

    const boxTarget = this.findBestAerialTarget(side, taker.playerId);
    if (!boxTarget) {
      const shortOpt = this.findNearestOpenTeammate(taker, 20);
      if (shortOpt) this.launchPass(taker, shortOpt, false, true);
      return;
    }

    const goalX = side === 'home' ? PITCH_LENGTH - 8.5 : 8.5;
    const ty = clampNumber(GOAL_Y_CENTER + this.rng.float(-5.5, 5.5), GOAL_Y_MIN - 3, GOAL_Y_MAX + 3);
    const dx = goalX - cx;
    const dy = ty - cy;
    const dist = Math.hypot(dx, dy) || 1;
    const speed = clampNumber(16.5 + (taker.player.technical.corners / 20) * 4.5, 16, 22);
    const readiness = side === 'home' ? this.homeReadiness : this.awayReadiness;
    const sigma = clampNumber(0.065 - readiness.setPieceBonus * 0.25, 0.025, 0.09);
    const angle = Math.atan2(dy, dx) + this.rng.gaussian(0, sigma);

    taker.passesAttempted++;
    this.stats[side].passesAttempted++;

    this.ball.offsideFlaggedIds.clear();
    this.ball.ownerPlayerId = null;
    this.ball.ownerSide = null;
    this.ball.lastTouchPlayerId = taker.playerId;
    this.ball.lastTouchSide = side;
    this.ball.inFlightType = 'CROSS';
    this.ball.targetPlayerId = boxTarget.playerId;
    this.ball.targetSide = side;
    this.ball.passerId = taker.playerId;
    this.ball.passerSide = side;
    this.ball.passTick = this.tick;
    this.ball.isSetPieceKick = true;
    this.ball.vx = Math.cos(angle) * speed;
    this.ball.vy = Math.sin(angle) * speed;
    this.ball.vz = this.rng.float(5.2, 7.0);
    this.dangerousPlayTicks = 30;
  }

  private executeFreeKick(side: MatchSide, fx: number, fy: number, tickEvents: MatchEvent[]): void {
    const goalX = side === 'home' ? PITCH_LENGTH : 0;
    const distToGoal = Math.hypot(goalX - fx, GOAL_Y_CENTER - fy);
    const taker = this.findFreeKickTaker(side);
    if (!taker) return;

    taker.x = fx;
    taker.y = fy;
    this.ball.x = fx;
    this.ball.y = fy;

    // Enforce 9.15m minimum wall/retreat distance on free kick restart
    const oppSide = otherSide(side);
    for (let i = 0; i < this.agents.length; i++) {
      const opp = this.agents[i];
      if (!opp.onPitch || opp.clubSide !== oppSide || opp.position === 'GK') continue;
      const dx = opp.x - fx;
      const dy = opp.y - fy;
      const d = Math.hypot(dx, dy);
      if (d < 9.15) {
        const pushAngle = d > 0.1 ? Math.atan2(dy, dx) : side === 'home' ? 0 : Math.PI;
        opp.x = clampPitchX(fx + Math.cos(pushAngle) * 9.3);
        opp.y = clampPitchY(fy + Math.sin(pushAngle) * 9.3);
        opp.targetX = opp.x;
        opp.targetY = opp.y;
      }
    }

    if (distToGoal <= 29 && Math.abs(fy - GOAL_Y_CENTER) <= 16) {
      const readiness = side === 'home' ? this.homeReadiness : this.awayReadiness;
      const fkSkill = taker.player.technical.freeKickTaking * taker.liveReadiness.technicalMultiplier;
      const fkXg = clampNumber(
        calculateShotXg(fx, fy, 0.35, false, false, side === 'home') +
          (fkSkill - 10) * 0.004 +
          readiness.setPieceBonus * 0.15,
        0.03,
        0.16,
      );
      this.launchShot(taker, fkXg, false, 0.35, false, tickEvents);
      return;
    }

    const target =
      this.findTeammate(side, taker.playerId, 0.65) ?? this.findNearestOpenTeammate(taker, 30);
    if (target) {
      this.launchPass(taker, target, distToGoal > 35, false);
    }
  }

  private executePenalty(side: MatchSide, tickEvents: MatchEvent[]): void {
    const oppSide = otherSide(side);
    const taker = this.findPenaltyTaker(side);
    const gk = this.findGk(oppSide);
    if (!taker) return;

    const penX = side === 'home' ? PITCH_LENGTH - PENALTY_SPOT_DIST : PENALTY_SPOT_DIST;
    taker.x = penX;
    taker.y = GOAL_Y_CENTER;
    this.ball.x = penX;
    this.ball.y = GOAL_Y_CENTER;
    this.ball.z = 0;

    const readiness = side === 'home' ? this.homeReadiness : this.awayReadiness;
    const penSkill = taker.player.technical.penaltyTaking * taker.liveReadiness.technicalMultiplier;
    const gkSaveSkill = gk ? (gk.effGkReflexes * 0.6 + gk.effGkOneOnOnes * 0.4) : 10;
    const readinessBonus = (readiness.cohesionMultiplier - 1) * 0.12 + readiness.setPieceBonus * 0.25;

    taker.shots++;
    this.stats[side].shots++;
    this.stats[side].bigChances++;
    const penXg = 0.77;
    this.stats[side].xg += penXg;

    const onTargetProb = clampNumber(0.84 + (penSkill - 10) * 0.012 + readinessBonus, 0.72, 0.96);
    const isOnTarget = this.rng.next() < onTargetProb;

    if (!isOnTarget) {
      taker.penaltiesMissed++;
      taker.bigChancesMissed++;
      const outX = side === 'home' ? PITCH_LENGTH : 0;
      this.ball.x = outX;
      this.ball.y = this.rng.next() < 0.5 ? GOAL_Y_MIN - 1.2 : GOAL_Y_MAX + 1.2;
      this.emitEvent(tickEvents, side, 'PENALTY_MISSED', 'key', {
        playerId: taker.playerId,
        xg: penXg,
        x: round1(penX),
        y: GOAL_Y_CENTER,
        text: `PENALTY MISSED! ${taker.name} blasts it wide of the post!`,
      });
      this.restart = {
        kind: 'GOAL_KICK',
        side: oppSide,
        x: oppSide === 'home' ? 5.5 : PITCH_LENGTH - 5.5,
        y: GOAL_Y_CENTER,
        timer: 10,
      };
      return;
    }

    taker.shotsOnTarget++;
    this.stats[side].shotsOnTarget++;

    const scoreProb = gk
      ? clampNumber(0.86 + (penSkill - 10) * 0.01 - (gkSaveSkill - 10) * 0.012 + readinessBonus * 0.5, 0.65, 0.94)
      : clampNumber(0.95 + (penSkill - 10) * 0.005, 0.92, 0.99);
    if (this.rng.next() < scoreProb) {
      this.ball.x = side === 'home' ? PITCH_LENGTH : 0;
      this.ball.y = this.rng.float(GOAL_Y_MIN + 0.3, GOAL_Y_MAX - 0.3);
      this.ball.lastTouchPlayerId = taker.playerId;
      this.ball.lastTouchSide = side;
      this.ball.passerId = null;
      this.ball.shotXg = penXg;
      this.handleGoalScored(side, tickEvents);
    } else if (gk) {
      gk.saves++;
      this.stats[oppSide].saves++;
      taker.penaltiesMissed++;
      taker.bigChancesMissed++;
      this.emitEvent(tickEvents, oppSide, 'SAVE', 'key', {
        playerId: gk.playerId,
        secondaryPlayerId: taker.playerId,
        xg: penXg,
        x: round1(gk.x),
        y: GOAL_Y_CENTER,
        text: `PENALTY SAVED! ${gk.name} guesses right and claws away ${taker.name}'s spot-kick!`,
      });
      this.emitEvent(tickEvents, side, 'PENALTY_MISSED', 'key', {
        playerId: taker.playerId,
        xg: penXg,
        x: round1(penX),
        y: GOAL_Y_CENTER,
        text: `${taker.name} denied from twelve yards by ${gk.name}!`,
      });
      const cornerX = oppSide === 'away' ? PITCH_LENGTH - 0.5 : 0.5;
      const cornerY = this.rng.next() < 0.5 ? 0.5 : PITCH_WIDTH - 0.5;
      this.stats[side].corners++;
      this.restart = { kind: 'CORNER', side, x: cornerX, y: cornerY, timer: 10 };
    } else {
      taker.penaltiesMissed++;
      taker.bigChancesMissed++;
      const outX = side === 'home' ? PITCH_LENGTH : 0;
      this.ball.x = outX;
      this.ball.y = this.rng.next() < 0.5 ? GOAL_Y_MIN : GOAL_Y_MAX;
      this.emitEvent(tickEvents, side, 'WOODWORK', 'key', {
        playerId: taker.playerId,
        xg: penXg,
        x: round1(penX),
        y: GOAL_Y_CENTER,
        text: `WOODWORK! ${taker.name}'s spot-kick rattles the frame of the unguarded goal!`,
      });
      this.emitEvent(tickEvents, side, 'PENALTY_MISSED', 'key', {
        playerId: taker.playerId,
        xg: penXg,
        x: round1(penX),
        y: GOAL_Y_CENTER,
        text: `PENALTY MISSED! ${taker.name} fails to convert from twelve yards!`,
      });
      this.restart = {
        kind: 'GOAL_KICK',
        side: oppSide,
        x: oppSide === 'home' ? 5.5 : PITCH_LENGTH - 5.5,
        y: GOAL_Y_CENTER,
        timer: 10,
      };
    }
  }

  private findGk(side: MatchSide): AgentState | null {
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.onPitch && a.clubSide === side && a.position === 'GK') return a;
    }
    return null;
  }

  private findBestOutfieldAgent(
    side: MatchSide,
    scorer: (agent: AgentState) => number,
    excludeId?: string,
  ): AgentState | null {
    let best: AgentState | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.clubSide !== side || a.position === 'GK' || a.playerId === excludeId) {
        continue;
      }
      const val = scorer(a);
      if (val > bestScore) {
        bestScore = val;
        best = a;
      }
    }
    return best;
  }

  private findHighestForward(side: MatchSide): AgentState | null {
    return this.findBestOutfieldAgent(side, (a) => a.baseSlotX);
  }

  private findNearestTaker(side: MatchSide, x: number, y: number, allowGk: boolean): AgentState | null {
    let best: AgentState | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.clubSide !== side) continue;
      if (!allowGk && a.position === 'GK') continue;
      const d = Math.hypot(a.x - x, a.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = a;
      }
    }
    return best;
  }

  private findNearestOpenTeammate(from: AgentState, maxDist: number): AgentState | null {
    let best: AgentState | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.clubSide !== from.clubSide || a.playerId === from.playerId) continue;
      const d = Math.hypot(a.x - from.x, a.y - from.y);
      if (d < 4 || d > maxDist) continue;
      const { nearestDefenderDist } = computeDefensivePressure(a.x, a.y, from.clubSide, this.agents);
      const score = nearestDefenderDist - d * 0.12;
      if (score > bestScore) {
        bestScore = score;
        best = a;
      }
    }
    return best;
  }

  private findTeammate(side: MatchSide, excludeId: string, minSlotX: number): AgentState | null {
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.onPitch && a.clubSide === side && a.playerId !== excludeId && a.baseSlotX >= minSlotX) {
        return a;
      }
    }
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.onPitch && a.clubSide === side && a.playerId !== excludeId && a.position !== 'GK') {
        return a;
      }
    }
    return null;
  }

  private findCornerTaker(side: MatchSide): AgentState | null {
    return this.findBestOutfieldAgent(
      side,
      (a) => a.player.technical.corners * 0.7 + a.player.technical.crossing * 0.3,
    );
  }

  private findFreeKickTaker(side: MatchSide): AgentState | null {
    return this.findBestOutfieldAgent(
      side,
      (a) => a.player.technical.freeKickTaking * 0.75 + a.player.technical.longShots * 0.25,
    );
  }

  private findPenaltyTaker(side: MatchSide): AgentState | null {
    return this.findBestOutfieldAgent(
      side,
      (a) => a.player.technical.penaltyTaking * 0.7 + a.player.mental.composure * 0.3,
    );
  }

  private findBestAerialTarget(side: MatchSide, excludeId: string): AgentState | null {
    return this.findBestOutfieldAgent(
      side,
      (a) => a.effHeading + a.effJumpingReach + (a.position === 'DC' || a.position === 'ST' ? 5 : 0),
      excludeId,
    );
  }

  private checkMinuteInjuries(tickEvents: MatchEvent[]): void {
    const baseMinuteProb = 0.00008;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.liveKnockSeverity >= 2) continue;
      const condPenalty = a.condition < 72 ? 1.6 : 1.0;
      const prob = baseMinuteProb * a.liveReadiness.injuryRiskMultiplier * condPenalty;
      if (this.rng.next() < prob) {
        const entry = this.rng.pick(INJURY_CATALOG);
        const mitigation =
          a.clubSide === 'home'
            ? this.homeReadiness.medicalMitigation
            : this.awayReadiness.medicalMitigation;
        const rawDays = this.rng.int(entry.minDays, entry.maxDays);
        const days = Math.max(2, Math.round(rawDays * (1 - mitigation * 0.45)));

        a.liveKnockSeverity = 2;
        a.condition = Math.max(20, a.condition - 26);
        refreshAgentEffectiveAttrs(
          a,
          a.clubSide === 'home' ? this.homeModifiers : this.awayModifiers,
        );

        this.injuries.push({ playerId: a.playerId, days, type: entry.type });
        this.emitEvent(tickEvents, a.clubSide, 'INJURY', 'key', {
          playerId: a.playerId,
          x: round1(a.x),
          y: round1(a.y),
          text: `Injury concern! ${a.name} pulls up with a ${entry.type} and is struggling to continue.`,
        });
      }
    }
  }

  private recordMinuteMomentum(): void {
    const m = clampNumber(this.minute, 1, 90);
    const val = round1(this.homeMomentum);
    if (this.lastRecordedMomentumMinute === m && this.momentumTimeline.length > 0) {
      this.momentumTimeline[this.momentumTimeline.length - 1].homeMomentum = val;
      return;
    }
    this.lastRecordedMomentumMinute = m;
    this.momentumTimeline.push({ minute: m, homeMomentum: val });
  }

  private emitEvent(
    tickEvents: MatchEvent[],
    side: MatchSide | 'neutral',
    type: MatchEventType,
    highlightLevel: 'key' | 'extended' | 'none',
    data: {
      playerId?: string;
      secondaryPlayerId?: string;
      xg?: number;
      x?: number;
      y?: number;
      text: string;
    },
  ): void {
    const ev = this.createEvent(side, type, highlightLevel, data);
    this.events.push(ev);
    tickEvents.push(ev);
  }

  private createEvent(
    side: MatchSide | 'neutral',
    type: MatchEventType,
    highlightLevel: 'key' | 'extended' | 'none',
    data: {
      playerId?: string;
      secondaryPlayerId?: string;
      xg?: number;
      x?: number;
      y?: number;
      text: string;
    },
  ): MatchEvent {
    this.eventSeq++;
    return {
      id: `${this.fixtureId}-ev-${this.eventSeq}`,
      minute: this.minute,
      addedTime: this.addedTime > 0 ? this.addedTime : undefined,
      tick: this.tick,
      side,
      type,
      highlightLevel,
      playerId: data.playerId,
      secondaryPlayerId: data.secondaryPlayerId,
      xg: data.xg,
      x: data.x,
      y: data.y,
      text: data.text,
    };
  }

  private computeAgentRating(agent: AgentState): number {
    const teamGoals = agent.clubSide === 'home' ? this.homeGoals : this.awayGoals;
    const oppGoals = agent.clubSide === 'home' ? this.awayGoals : this.homeGoals;
    const resultBonus = teamGoals > oppGoals ? 0.25 : teamGoals < oppGoals ? -0.15 : 0.05;
    const cleanSheetBonus =
      oppGoals === 0 &&
      agent.minutesPlayed >= 30 &&
      (agent.position === 'GK' ||
        agent.position === 'DC' ||
        agent.position === 'DL' ||
        agent.position === 'DR' ||
        agent.position === 'WBL' ||
        agent.position === 'WBR')
        ? 0.45
        : 0;

    const passBonus = Math.min(0.45, agent.passesCompleted * 0.012);
    const defBonus = Math.min(0.65, agent.tacklesWon * 0.14 + agent.interceptions * 0.1);
    const saveBonus = Math.min(1.8, agent.saves * 0.34);

    const raw =
      6.45 +
      resultBonus +
      cleanSheetBonus +
      passBonus +
      defBonus +
      saveBonus +
      agent.goals * 1.05 +
      agent.assists * 0.65 +
      agent.bigChancesCreated * 0.22 +
      agent.shotsOnTarget * 0.12 -
      agent.goalsConceded * 0.22 -
      agent.yellowCards * 0.25 -
      (agent.redCard ? 1.4 : 0) -
      agent.ownGoals * 0.9 -
      agent.penaltiesMissed * 0.6 -
      agent.bigChancesMissed * 0.2 -
      agent.foulsCommitted * 0.06;

    return round1(clampNumber(raw, 1.0, 10.0));
  }

  private computeAllRatings(): Record<string, number> {
    const ratings: Record<string, number> = {};
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      ratings[a.playerId] = this.computeAgentRating(a);
    }
    return ratings;
  }

  private formatTeamStats(side: MatchSide): TeamMatchStats {
    const s = this.stats[side];
    const totalPoss = this.stats.home.possessionTicks + this.stats.away.possessionTicks;
    const homePossPct =
      totalPoss > 0 ? round1((this.stats.home.possessionTicks / totalPoss) * 100) : 50;
    const possession = side === 'home' ? homePossPct : round1(100 - homePossPct);
    const passAccuracy =
      s.passesAttempted > 0 ? round1((s.passesCompleted / s.passesAttempted) * 100) : 0;

    return {
      possession,
      shots: s.shots,
      shotsOnTarget: s.shotsOnTarget,
      bigChances: s.bigChances,
      xg: round2(s.xg),
      passesAttempted: s.passesAttempted,
      passesCompleted: s.passesCompleted,
      passAccuracy,
      tackles: s.tackles,
      fouls: s.fouls,
      corners: s.corners,
      saves: s.saves,
      yellowCards: s.yellowCards,
      redCards: s.redCards,
      offsides: s.offsides,
    };
  }

  private buildFrame(
    newEvents: MatchEvent[],
    highlightTag: 'key' | 'extended' | 'none',
  ): MatchTickFrame {
    const playerFrames: MatchPlayerFrame[] = [];
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.onPitch || a.liveKnockSeverity >= 2) continue;
      playerFrames.push(
        toPlayerFrame(a, this.ball.ownerPlayerId, this.ball.ownerSide, this.computeAgentRating(a)),
      );
    }

    const ballFrame: MatchBallFrame = {
      x: round2(this.ball.x),
      y: round2(this.ball.y),
      z: round2(this.ball.z),
      vx: round2(this.ball.vx),
      vy: round2(this.ball.vy),
      vz: round2(this.ball.vz),
      ownerPlayerId: this.ball.ownerPlayerId,
    };

    return {
      tick: this.tick,
      minute: this.minute,
      addedTime: this.addedTime,
      phase: this.phase,
      homeGoals: this.homeGoals,
      awayGoals: this.awayGoals,
      ball: ballFrame,
      players: playerFrames,
      stats: {
        home: this.formatTeamStats('home'),
        away: this.formatTeamStats('away'),
      },
      homeMomentum: round1(this.homeMomentum),
      newEvents: newEvents.map((e) => ({ ...e })),
      highlightTag,
    };
  }

  private pushHighlightFrame(frame: MatchTickFrame): void {
    this.highlightBuffer[this.highlightHead] = frame;
    this.highlightHead = (this.highlightHead + 1) % HIGHLIGHT_RING_TICKS;
    if (this.highlightCount < HIGHLIGHT_RING_TICKS) {
      this.highlightCount++;
    }
  }

  private buildMatchReport(): MatchReport {
    const playerRatings: Record<string, number> = {};
    const fatigueDelta: Record<string, number> = {};
    const playerStats: Record<string, MatchPlayerSummary> = {};

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      const rating = this.computeAgentRating(a);
      playerRatings[a.playerId] = rating;
      fatigueDelta[a.playerId] = round1(Math.max(0, a.initialCondition - a.condition));
      playerStats[a.playerId] = {
        minutes: Math.max(1, Math.round(a.minutesPlayed)),
        goals: a.goals,
        assists: a.assists,
        yellowCards: a.yellowCards,
        redCards: a.redCard ? 1 : 0,
        rating,
      };
    }

    return {
      fixtureId: this.fixtureId,
      homeClubId: this.homeClub.id,
      awayClubId: this.awayClub.id,
      homeGoals: this.homeGoals,
      awayGoals: this.awayGoals,
      stats: {
        home: this.formatTeamStats('home'),
        away: this.formatTeamStats('away'),
      },
      playerRatings,
      events: this.events.map((e) => ({ ...e })),
      momentumTimeline: this.momentumTimeline.map((m) => ({ ...m })),
      injuries: this.injuries.map((inj) => ({ ...inj })),
      fatigueDelta,
      playerStats,
    };
  }
}
