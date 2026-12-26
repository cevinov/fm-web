import { clampAttr } from '../prng.js';
import type {
  Player,
  PlayerGkAttrs,
  PlayerMentalAttrs,
  PlayerPhysicalAttrs,
  PlayerTechnicalAttrs,
  PositionCode,
  StaffProfile,
  WorldSnapshot,
} from '../types/domain.js';
import type {
  MaskedAttrRange,
  MaskedAttrRecord,
  MaskedPlayerView,
  ScoutingAssignment,
} from '../types/m3.js';
import { FREE_AGENT_CLUB_ID } from '../types/transfers.js';

function fnv1aHash(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function ratingToStars(value200: number): number {
  // Maps CA/PA 60..190 cleanly onto 0.5..5.0 half-stars
  const norm = Math.max(0, Math.min(1, (value200 - 60) / 128));
  const raw = 0.5 + norm * 4.5;
  return Math.max(0.5, Math.min(5.0, Math.round(raw * 2) / 2));
}

function clampStars(v: number): number {
  return Math.max(0.5, Math.min(5.0, Math.round(v * 2) / 2));
}

/**
 * Returns baseline scouting knowledge percentage (0..100) for a club viewing a player
 * before active scout assignments are applied.
 */
export function getBaselineKnowledgePct(
  world: WorldSnapshot,
  observerClubId: string,
  player: Player,
): number {
  if (player.clubId === observerClubId || world.revealAttributes) {
    return 100;
  }
  if (player.clubId === FREE_AGENT_CLUB_ID) {
    return 5;
  }

  const observerClub = world.clubs.find((c) => c.id === observerClubId);
  const targetClub = world.clubs.find((c) => c.id === player.clubId);
  if (!observerClub || !targetClub || targetClub.isOuterWorld) {
    return 5;
  }
  if (targetClub.leagueId === observerClub.leagueId) {
    return 25;
  }
  if (targetClub.nationId === observerClub.nationId) {
    return 15;
  }
  return 10;
}

/** Looks up the club's current knowledge % for a player (never below baseline). */
export function getKnowledgeForPlayer(
  world: WorldSnapshot,
  observerClubId: string,
  player: Player,
): number {
  if (player.clubId === observerClubId || world.revealAttributes) {
    return 100;
  }
  const base = getBaselineKnowledgePct(world, observerClubId, player);
  const entry = (world.scoutingKnowledge ?? []).find(
    (k) => k.clubId === observerClubId && k.playerId === player.id,
  );
  return Math.max(base, Math.min(100, entry?.knowledgePct ?? base));
}

function setKnowledgeForPlayer(
  world: WorldSnapshot,
  clubId: string,
  playerId: string,
  knowledgePct: number,
  updatedDate: string,
): number {
  world.scoutingKnowledge ??= [];
  const clamped = Math.max(0, Math.min(100, Math.round(knowledgePct)));
  const existing = world.scoutingKnowledge.find(
    (k) => k.clubId === clubId && k.playerId === playerId,
  );
  if (existing) {
    existing.knowledgePct = Math.max(existing.knowledgePct, clamped);
    existing.updatedDate = updatedDate;
    return existing.knowledgePct;
  }
  world.scoutingKnowledge.push({
    clubId,
    playerId,
    knowledgePct: clamped,
    updatedDate,
  });
  return clamped;
}

function buildMaskedRange(
  trueValue: number,
  spread: number,
  hashKey: string,
): MaskedAttrRange {
  const safeVal = clampAttr(trueValue);
  if (spread <= 0) {
    return { min: safeVal, max: safeVal, exact: safeVal };
  }
  const h = fnv1aHash(hashKey);
  // Deterministic non-zero bias inside [-maxBias, +maxBias] so averaging min/max never leaks exact value
  const maxBias = Math.max(1, Math.floor(spread / 2));
  const rawShift = (h % (maxBias * 2 + 1)) - maxBias;
  const bias = rawShift === 0 ? (h & 1 ? 1 : -1) : rawShift;
  const center = safeVal + bias;
  let min = clampAttr(center - spread);
  let max = clampAttr(center + spread);
  // Guarantee trueValue always lies inside [min, max]
  if (min > safeVal) min = safeVal;
  if (max < safeVal) max = safeVal;
  if (min === max) {
    if (max < 20) max += 1;
    else min = Math.max(1, min - 1);
  }
  return { min, max, exact: null };
}

function maskAttrGroup<T extends object>(
  group: T,
  prefix: string,
  spread: number,
  seed: number,
  observerClubId: string,
  playerId: string,
): MaskedAttrRecord<T> {
  const out = {} as Record<string, MaskedAttrRange>;
  for (const [key, val] of Object.entries(group)) {
    const hashKey = `${seed}|${observerClubId}|${playerId}|${prefix}.${key}`;
    out[key] = buildMaskedRange(Number(val), spread, hashKey);
  }
  return out as MaskedAttrRecord<T>;
}

function deriveProsAndCons(player: Player): { pros: string[]; cons: string[] } {
  const pros: string[] = [];
  const cons: string[] = [];
  const isGk = player.primaryPosition === 'GK';

  if (isGk) {
    if (player.goalkeeping.reflexes >= 16) pros.push('Elite Shot Stopper');
    if (player.goalkeeping.handling >= 15) pros.push('Safe Hands');
    if (player.goalkeeping.communication >= 15) pros.push('Commands the Box');
    if (player.goalkeeping.kicking <= 9) cons.push('Limited Distribution');
  } else {
    if (player.technical.finishing >= 16) pros.push('Clinical Finisher');
    if (player.technical.passing >= 16 && player.mental.vision >= 15) pros.push('Creative Playmaker');
    if (player.technical.tackling >= 16 && player.technical.marking >= 15) pros.push('Reliable Defender');
    if (player.physical.pace >= 16 && player.physical.acceleration >= 16) pros.push('Explosive Pace');
    if (player.physical.stamina >= 16 && player.mental.workRate >= 16) pros.push('Tireless Engine');
    if (player.technical.heading >= 16 && player.physical.jumpingReach >= 15) pros.push('Aerial Threat');
    if (player.physical.pace <= 9) cons.push('Lacks Pace');
    if (player.physical.stamina <= 9) cons.push('Tires Quickly');
    if (player.technical.firstTouch <= 9) cons.push('Heavy First Touch');
  }

  if (player.hidden.importantMatches >= 15) pros.push('Big-Match Player');
  if (player.hidden.consistency >= 15) pros.push('Consistent Performer');
  if (player.hidden.injuryProneness >= 14) cons.push('Injury Prone');
  if (player.hidden.importantMatches <= 7) cons.push('Disappears in Big Games');
  if (player.hidden.consistency <= 7) cons.push('Inconsistent Form');
  if (player.mental.determination >= 16) pros.push('Driven Mentality');
  if (player.mental.leadership >= 16) pros.push('Natural Leader');

  return { pros: pros.slice(0, 5), cons: cons.slice(0, 4) };
}

/**
 * Produces a deterministic fog-of-war view of `player` for `observerClubId`.
 * Never leaks exact attributes, CA/PA, or hidden indicators when `!revealAttributes`
 * and knowledge is below 90%.
 */
export function maskPlayerForClub(
  world: WorldSnapshot,
  observerClubId: string,
  player: Player,
  knowledgeOverride?: number,
): MaskedPlayerView {
  const knowledgePct =
    player.clubId === observerClubId || world.revealAttributes
      ? 100
      : Math.max(
          0,
          Math.min(
            100,
            Math.round(knowledgeOverride ?? getKnowledgeForPlayer(world, observerClubId, player)),
          ),
        );

  const isFullyScouted = knowledgePct >= 90;
  const isMasked = !isFullyScouted;

  const spread = isFullyScouted ? 0 : knowledgePct >= 60 ? 1 : knowledgePct >= 25 ? 2 : 4;

  const technical = maskAttrGroup<PlayerTechnicalAttrs>(
    player.technical,
    'tech',
    spread,
    world.seed,
    observerClubId,
    player.id,
  );
  const mental = maskAttrGroup<PlayerMentalAttrs>(
    player.mental,
    'ment',
    spread,
    world.seed,
    observerClubId,
    player.id,
  );
  const physical = maskAttrGroup<PlayerPhysicalAttrs>(
    player.physical,
    'phys',
    spread,
    world.seed,
    observerClubId,
    player.id,
  );
  const goalkeeping = maskAttrGroup<PlayerGkAttrs>(
    player.goalkeeping,
    'gk',
    spread,
    world.seed,
    observerClubId,
    player.id,
  );

  const trueCaStars = ratingToStars(player.hidden.ca);
  const truePaStars = ratingToStars(player.hidden.pa);
  const starHash = fnv1aHash(`${world.seed}|${observerClubId}|${player.id}|stars`);
  const starBias = (starHash & 1) === 0 ? -0.25 : 0.25;

  let currentStars: number | null = null;
  let currentStarsMin: number | null = null;
  let currentStarsMax: number | null = null;
  let potentialStars: number | null = null;
  let potentialStarsMin: number | null = null;
  let potentialStarsMax: number | null = null;

  if (isFullyScouted) {
    currentStars = trueCaStars;
    currentStarsMin = trueCaStars;
    currentStarsMax = trueCaStars;
    potentialStars = truePaStars;
    potentialStarsMin = truePaStars;
    potentialStarsMax = truePaStars;
  } else if (knowledgePct >= 60) {
    currentStarsMin = clampStars(trueCaStars + starBias - 0.5);
    currentStarsMax = clampStars(trueCaStars + starBias + 0.5);
    potentialStarsMin = clampStars(truePaStars + starBias - 0.5);
    potentialStarsMax = clampStars(truePaStars + starBias + 0.5);
  } else if (knowledgePct >= 25) {
    currentStarsMin = clampStars(trueCaStars + starBias - 0.75);
    currentStarsMax = clampStars(trueCaStars + starBias + 0.75);
    potentialStarsMin = clampStars(truePaStars + starBias - 1.0);
    potentialStarsMax = clampStars(truePaStars + starBias + 1.0);
  }

  const baseVal = Math.max(50_000, player.marketValueUsd);
  const valPct = isFullyScouted ? 0 : knowledgePct >= 60 ? 0.1 : knowledgePct >= 25 ? 0.2 : 0.35;
  const valHash = fnv1aHash(`${world.seed}|${observerClubId}|${player.id}|val`);
  const valBias = isFullyScouted ? 0 : ((valHash % 11) - 5) / 100; // -5%..+5%
  const estimatedValueMinUsd = isFullyScouted
    ? player.marketValueUsd
    : Math.max(25_000, Math.round((baseVal * (1 + valBias - valPct)) / 25_000) * 25_000);
  const estimatedValueMaxUsd = isFullyScouted
    ? player.marketValueUsd
    : Math.max(
        estimatedValueMinUsd + 25_000,
        Math.round((baseVal * (1 + valBias + valPct)) / 25_000) * 25_000,
      );

  const { pros, cons } = isFullyScouted ? deriveProsAndCons(player) : { pros: [], cons: [] };

  return {
    playerId: player.id,
    knowledgePct,
    isFullyScouted,
    isMasked,
    technical,
    mental,
    physical,
    goalkeeping,
    ca: isFullyScouted ? player.hidden.ca : null,
    pa: isFullyScouted ? player.hidden.pa : null,
    currentStars,
    currentStarsMin,
    currentStarsMax,
    potentialStars,
    potentialStarsMin,
    potentialStarsMax,
    estimatedValueMinUsd,
    estimatedValueMaxUsd,
    pros,
    cons,
    hiddenIndicators: isFullyScouted
      ? {
          consistency: player.hidden.consistency,
          importantMatches: player.hidden.importantMatches,
          injuryProneness: player.hidden.injuryProneness,
        }
      : null,
  };
}

function getScoutDailyGain(
  scout: StaffProfile | undefined,
  clubScoutingSummary: number,
  isSinglePlayer: boolean,
): number {
  const jpa = scout?.attributes.judgingPlayerAbility ?? 10;
  const jpp = scout?.attributes.judgingPlayerPotential ?? 10;
  const scoutSkill = (jpa * 0.55 + jpp * 0.45) * 0.72 + clubScoutingSummary * 0.28;
  const norm = Math.max(0, Math.min(1, (scoutSkill - 5) / 15));
  if (isSinglePlayer) {
    return Math.round(6 + norm * 8); // 6..14% / day
  }
  return Math.round(2 + norm * 3); // 2..5% / day across rotating batch
}

function maybeNotifyWonderkidDiscovery(
  world: WorldSnapshot,
  clubId: string,
  player: Player,
  prevPct: number,
  nextPct: number,
  date: string,
): void {
  if (prevPct >= 90 || nextPct < 90) return;
  if (player.hidden.pa < 145) return;
  const alreadySent = world.inbox.some(
    (m) => m.relatedPlayerId === player.id && m.subject.includes('Scout Report'),
  );
  if (alreadySent) return;

  const club = world.clubs.find((c) => c.id === player.clubId);
  world.inbox.push({
    id: `inbox-scout-${date}-${player.id}`,
    date,
    category: 'TRANSFER',
    subject: `Scout Report: High-Potential Target ${player.name}`,
    body: `Our scouting team has completed a full report on ${player.name} (${player.age}, ${player.primaryPosition}, ${club?.name ?? 'Free Agent'}). He is rated at ${ratingToStars(player.hidden.pa).toFixed(1)}★ potential and deserves serious recruitment attention.`,
    sender: 'Chief Scout',
    read: false,
    mandatoryAction: false,
    relatedPlayerId: player.id,
    relatedClubId: player.clubId,
  });
}

function matchesAssignmentFilter(
  world: WorldSnapshot,
  clubId: string,
  assignment: ScoutingAssignment,
  player: Player,
): boolean {
  if (player.clubId === clubId) return false;
  if (assignment.targetType === 'LEAGUE') {
    const club = world.clubs.find((c) => c.id === player.clubId);
    return club?.leagueId === assignment.targetId;
  }
  if (assignment.targetType === 'NATION') {
    return player.nationality.toLowerCase() === assignment.targetId.toLowerCase();
  }
  if (assignment.targetType === 'FOCUS') {
    if (assignment.focusPosition && player.primaryPosition !== assignment.focusPosition) {
      return false;
    }
    if (
      assignment.focusMaxAge !== undefined &&
      assignment.focusMaxAge !== null &&
      player.age > assignment.focusMaxAge
    ) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Advances all ACTIVE scouting assignments for `observerClubId` (or all clubs when omitted)
 * by one simulation day, updating `scoutingKnowledge` and emitting Inbox alerts on high-PA finds.
 */
export function advanceScoutingAssignments(
  world: WorldSnapshot,
  date: string,
  observerClubId?: string,
): number {
  const assignments = world.scoutingAssignments ?? [];
  if (assignments.length === 0) return 0;

  let updatedPlayers = 0;

  for (const assignment of assignments) {
    if (assignment.status !== 'ACTIVE') continue;
    if (observerClubId && assignment.clubId !== observerClubId) continue;

    const club = world.clubs.find((c) => c.id === assignment.clubId);
    if (!club) continue;
    const scout = world.staff.find((s) => s.id === assignment.scoutStaffId);

    if (assignment.targetType === 'PLAYER') {
      const target = world.players.find((p) => p.id === assignment.targetId);
      if (!target || target.clubId === club.id) {
        assignment.status = 'COMPLETED';
        assignment.knowledgePct = 100;
        continue;
      }

      const prevPct = getKnowledgeForPlayer(world, club.id, target);
      const gain = getScoutDailyGain(scout, club.staffSummary.scouting, true);
      const nextPct = setKnowledgeForPlayer(world, club.id, target.id, prevPct + gain, date);
      assignment.knowledgePct = nextPct;
      updatedPlayers += 1;

      maybeNotifyWonderkidDiscovery(world, club.id, target, prevPct, nextPct, date);
      if (nextPct >= 100) {
        assignment.status = 'COMPLETED';
      }
      continue;
    }

    // LEAGUE / NATION / FOCUS rotating batch
    const gain = getScoutDailyGain(scout, club.staffSummary.scouting, false);
    const matching = world.players.filter((p) =>
      matchesAssignmentFilter(world, club.id, assignment, p),
    );
    const unscouted = matching
      .map((player) => ({
        player,
        pct: getKnowledgeForPlayer(world, club.id, player),
      }))
      .filter((item) => item.pct < 100);

    if (unscouted.length === 0) {
      assignment.knowledgePct = 100;
      assignment.status = 'COMPLETED';
      continue;
    }

    // Finish active leads first, then deterministic rotation
    unscouted.sort((a, b) => {
      if (b.pct !== a.pct) return b.pct - a.pct;
      return (
        fnv1aHash(`${assignment.id}|${date}|${a.player.id}`) -
        fnv1aHash(`${assignment.id}|${date}|${b.player.id}`)
      );
    });

    const batch = unscouted.slice(0, 8);
    for (const item of batch) {
      const nextPct = setKnowledgeForPlayer(world, club.id, item.player.id, item.pct + gain, date);
      maybeNotifyWonderkidDiscovery(world, club.id, item.player, item.pct, nextPct, date);
      updatedPlayers += 1;
    }

    // Track average pool coverage
    const totalPoolPct = matching.reduce(
      (sum, p) => sum + getKnowledgeForPlayer(world, club.id, p),
      0,
    );
    assignment.knowledgePct = matching.length > 0 ? Math.round(totalPoolPct / matching.length) : 100;
  }

  return updatedPlayers;
}

const DELEGATED_POSITIONS: readonly PositionCode[] = ['ST', 'MC', 'DC', 'AMR', 'GK', 'DL'];

/**
 * When `clubDelegation.delegateScouting` is enabled, automatically assigns idle scouts
 * (`CHIEF_SCOUT` / `SCOUT`) to targeted youth/league discovery assignments.
 */
export function applyDelegatedScouting(
  world: WorldSnapshot,
  clubId: string,
  date: string,
): ScoutingAssignment[] {
  const delegation = (world.clubDelegation ?? []).find((d) => d.clubId === clubId);
  if (!delegation?.delegateScouting) return [];

  world.scoutingAssignments ??= [];
  const activeScoutIds = new Set(
    world.scoutingAssignments
      .filter((a) => a.clubId === clubId && a.status === 'ACTIVE')
      .map((a) => a.scoutStaffId),
  );

  const idleScouts = world.staff.filter(
    (s) =>
      s.clubId === clubId &&
      (s.role === 'SCOUT' || s.role === 'CHIEF_SCOUT') &&
      !activeScoutIds.has(s.id),
  );

  const created: ScoutingAssignment[] = [];
  for (let i = 0; i < idleScouts.length; i++) {
    const scout = idleScouts[i];
    const pos = DELEGATED_POSITIONS[(i + world.scoutingAssignments.length) % DELEGATED_POSITIONS.length];
    const assignment: ScoutingAssignment = {
      id: `scout-auto-${date}-${scout.id}`,
      clubId,
      scoutStaffId: scout.id,
      targetType: 'FOCUS',
      targetId: `auto-${pos.toLowerCase()}-u23`,
      focusPosition: pos,
      focusMaxAge: 23,
      knowledgePct: 0,
      status: 'ACTIVE',
      startedDate: date,
    };
    world.scoutingAssignments.push(assignment);
    created.push(assignment);
  }
  return created;
}

export interface PlayerComparisonSide {
  playerId: string;
  name: string;
  clubId: string;
  primaryPosition: PositionCode;
  age: number;
  nationality: string;
  marketValueUsd: number;
  wageWeeklyUsd: number;
  contractExpiry: string;
  masked: MaskedPlayerView;
  categoryAverages: {
    technical: number;
    mental: number;
    physical: number;
    goalkeeping: number;
  };
}

export interface PlayerComparisonResult {
  playerA: PlayerComparisonSide;
  playerB: PlayerComparisonSide;
  valueDiffUsd: number;
  wageDiffWeeklyUsd: number;
  categoryDiffs: {
    technical: number;
    mental: number;
    physical: number;
    goalkeeping: number;
  };
}

function averageMaskedGroup(group: Record<string, MaskedAttrRange>): number {
  const values = Object.values(group);
  if (values.length === 0) return 0;
  const sum = values.reduce((acc, r) => acc + (r.exact !== null ? r.exact : (r.min + r.max) / 2), 0);
  return Number((sum / values.length).toFixed(1));
}

function buildSide(
  world: WorldSnapshot,
  observerClubId: string,
  player: Player,
): PlayerComparisonSide {
  const masked = maskPlayerForClub(world, observerClubId, player);
  return {
    playerId: player.id,
    name: player.name,
    clubId: player.clubId,
    primaryPosition: player.primaryPosition,
    age: player.age,
    nationality: player.nationality,
    marketValueUsd: masked.isFullyScouted
      ? player.marketValueUsd
      : Math.round((masked.estimatedValueMinUsd + masked.estimatedValueMaxUsd) / 2),
    wageWeeklyUsd: player.wageWeeklyUsd,
    contractExpiry: player.contractExpiry,
    masked,
    categoryAverages: {
      technical: averageMaskedGroup(masked.technical),
      mental: averageMaskedGroup(masked.mental),
      physical: averageMaskedGroup(masked.physical),
      goalkeeping: averageMaskedGroup(masked.goalkeeping),
    },
  };
}

/**
 * Builds a side-by-side player comparison respecting server-side fog-of-war masking
 * for `observerClubId`.
 */
export function buildPlayerComparison(
  world: WorldSnapshot,
  observerClubId: string,
  playerAId: string,
  playerBId: string,
): PlayerComparisonResult | null {
  const pA = world.players.find((p) => p.id === playerAId);
  const pB = world.players.find((p) => p.id === playerBId);
  if (!pA || !pB) return null;

  const sideA = buildSide(world, observerClubId, pA);
  const sideB = buildSide(world, observerClubId, pB);

  return {
    playerA: sideA,
    playerB: sideB,
    valueDiffUsd: sideA.marketValueUsd - sideB.marketValueUsd,
    wageDiffWeeklyUsd: sideA.wageWeeklyUsd - sideB.wageWeeklyUsd,
    categoryDiffs: {
      technical: Number((sideA.categoryAverages.technical - sideB.categoryAverages.technical).toFixed(1)),
      mental: Number((sideA.categoryAverages.mental - sideB.categoryAverages.mental).toFixed(1)),
      physical: Number((sideA.categoryAverages.physical - sideB.categoryAverages.physical).toFixed(1)),
      goalkeeping: Number((sideA.categoryAverages.goalkeeping - sideB.categoryAverages.goalkeeping).toFixed(1)),
    },
  };
}