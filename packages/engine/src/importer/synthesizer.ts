import { clampAttr, type SeededRng } from '../prng.js';
import {
  POSITION_CODES,
  type AgreedPlayingTime,
  type Player,
  type PlayerGkAttrs,
  type PlayerHiddenAttrs,
  type PlayerMentalAttrs,
  type PlayerPhysicalAttrs,
  type PlayerTechnicalAttrs,
  type PositionCode,
  type PreferredFoot,
} from '../types/domain.js';
import type { SparsePlayerInput } from '../types/pack.js';
import {
  buildPositionsMap,
  estimateMarketValueUsd,
  estimateWeeklyWageUsd,
  generateAttributesForPlayer,
  pickPreferredFoot,
} from '../world/generator.js';

const POSITION_CODE_SET = new Set<string>(POSITION_CODES);

/**
 * Calibrated monotonic mapping from EA FC / SoFIFA 1..99 ratings onto FM's 1..20 integer scale.
 * Non-finite inputs safely resolve to baseline 10.
 */
export function mapEaFcToFm(rating99: number): number {
  if (!Number.isFinite(rating99)) {
    return 10;
  }
  const clamped = Math.max(1, Math.min(99, rating99));
  const t = (clamped - 1) / 98;
  const curved = 0.75 * t + 0.25 * Math.pow(t, 1.35);
  return clampAttr(1 + 19 * curved);
}

/**
 * Converts an EA FC overall/potential (1..99) or direct FM ability (100..200) onto FM's 1..200 CA/PA scale.
 */
export function mapEaFcOverallToCa(overallOrCa: number): number {
  if (!Number.isFinite(overallOrCa)) {
    return 120;
  }
  if (overallOrCa > 99) {
    return Math.max(1, Math.min(200, Math.round(overallOrCa)));
  }
  const clamped = Math.max(1, Math.min(99, overallOrCa));
  if (clamped <= 40) {
    return Math.max(1, Math.round(1 + ((clamped - 1) / 39) * 44));
  }
  return Math.max(1, Math.min(200, Math.round(45 + ((clamped - 40) / 59) * 155)));
}

/**
 * Derives an FM-style short display name (e.g., "C. Palmer") from a full name.
 */
export function deriveShortName(fullName: string): string {
  const cleaned = fullName.trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return 'Unknown';
  }
  const parts = cleaned.split(' ');
  if (parts.length === 1) {
    return parts[0];
  }
  const firstInitial = parts[0].charAt(0).toUpperCase();
  const surname = parts[parts.length - 1];
  return `${firstInitial}. ${surname}`;
}

export function sanitizePositionCode(code: unknown): PositionCode | null {
  if (typeof code !== 'string') {
    return null;
  }
  const upper = code.trim().toUpperCase();
  return POSITION_CODE_SET.has(upper) ? (upper as PositionCode) : null;
}

export function sanitizePreferredFoot(
  foot: unknown,
  fallbackPosition: PositionCode,
  rng: SeededRng,
): PreferredFoot {
  if (typeof foot === 'string') {
    const upper = foot.trim().toUpperCase();
    if (upper === 'LEFT' || upper === 'L') return 'LEFT';
    if (upper === 'RIGHT' || upper === 'R') return 'RIGHT';
    if (upper === 'BOTH' || upper === 'EITHER') return 'BOTH';
  }
  return pickPreferredFoot(fallbackPosition, rng);
}

export function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'player'
  );
}

function mergeAttrGroup<T extends { [K in keyof T]: number }>(
  base: T,
  partial: Partial<T> | undefined,
): T {
  const result = { ...base };
  if (!partial) {
    return result;
  }
  for (const key of Object.keys(base) as Array<keyof T>) {
    const val = partial[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      result[key] = clampAttr(val) as T[keyof T];
    }
  }
  return result;
}

function estimateCaFromPartials(input: SparsePlayerInput, isGk: boolean): number | null {
  const values: number[] = [];
  const collect = (group?: Record<string, unknown>): void => {
    if (!group) return;
    for (const v of Object.values(group)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        values.push(clampAttr(v));
      }
    }
  };
  if (isGk) {
    collect(input.partialGoalkeeping as Record<string, unknown> | undefined);
    collect(input.partialMental as Record<string, unknown> | undefined);
    collect(input.partialPhysical as Record<string, unknown> | undefined);
  } else {
    collect(input.partialTechnical as Record<string, unknown> | undefined);
    collect(input.partialMental as Record<string, unknown> | undefined);
    collect(input.partialPhysical as Record<string, unknown> | undefined);
  }
  if (values.length === 0) {
    return null;
  }
  const avg = values.reduce((sum, n) => sum + n, 0) / values.length;
  return Math.max(45, Math.min(195, Math.round(((avg - 3.7) / 12.9) * 200)));
}

function resolveAgreedPlayingTime(ca: number, age: number): AgreedPlayingTime {
  if (ca >= 158) return 'STAR_PLAYER';
  if (ca >= 142) return 'IMPORTANT_PLAYER';
  if (ca >= 122) return 'REGULAR_STARTER';
  if (age <= 20) return 'YOUTH_PROSPECT';
  if (ca >= 102) return 'SQUAD_PLAYER';
  return 'FRINGE_PLAYER';
}

export interface BuildPlayerRecordParams {
  id?: string;
  clubId: string;
  name: string;
  shortName?: string;
  nationality?: string;
  age: number;
  dateOfBirth?: string;
  preferredFoot?: PreferredFoot;
  primaryPosition: PositionCode;
  positions: Record<PositionCode, number>;
  technical: PlayerTechnicalAttrs;
  mental: PlayerMentalAttrs;
  physical: PlayerPhysicalAttrs;
  goalkeeping: PlayerGkAttrs;
  hidden: PlayerHiddenAttrs;
  marketValueUsd?: number;
  wageWeeklyUsd?: number;
  contractExpiry?: string;
  shirtNumber?: number;
  clubReputation?: number;
  seasonYear: number;
  rng: SeededRng;
}

/**
 * Shared builder assembling a complete, NaN-free FM `Player` from sanitized attribute groups.
 */
export function buildPlayerRecord(params: BuildPlayerRecordParams): Player {
  const { primaryPosition, hidden, age, seasonYear, rng } = params;
  const name = params.name.trim() || 'Unnamed Player';
  const shortName =
    params.shortName && params.shortName.trim() ? params.shortName.trim() : deriveShortName(name);
  const nationality =
    params.nationality && params.nationality.trim() ? params.nationality.trim() : 'England';

  const birthMonth = String(rng.int(1, 12)).padStart(2, '0');
  const birthDay = String(rng.int(1, 28)).padStart(2, '0');
  const dateOfBirth =
    params.dateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(params.dateOfBirth.trim())
      ? params.dateOfBirth.trim()
      : `${seasonYear - age}-${birthMonth}-${birthDay}`;

  const marketValueUsd =
    typeof params.marketValueUsd === 'number' &&
    Number.isFinite(params.marketValueUsd) &&
    params.marketValueUsd > 0
      ? Math.round(params.marketValueUsd)
      : estimateMarketValueUsd(hidden.ca, hidden.pa, age, rng);

  const wageWeeklyUsd =
    typeof params.wageWeeklyUsd === 'number' &&
    Number.isFinite(params.wageWeeklyUsd) &&
    params.wageWeeklyUsd > 0
      ? Math.round(params.wageWeeklyUsd)
      : estimateWeeklyWageUsd(hidden.ca, params.clubReputation ?? 7000, rng);

  const shirtNumber =
    typeof params.shirtNumber === 'number' &&
    Number.isFinite(params.shirtNumber) &&
    params.shirtNumber >= 1 &&
    params.shirtNumber <= 99
      ? Math.round(params.shirtNumber)
      : rng.int(1, 99);

  const contractExpiry =
    params.contractExpiry && params.contractExpiry.trim()
      ? params.contractExpiry.trim()
      : `${seasonYear + rng.int(1, 5)}-06-30`;

  const id =
    params.id && params.id.trim()
      ? params.id.trim()
      : `player-${slugify(params.clubId)}-${slugify(name)}-${rng.int(1000, 9999)}`;

  return {
    id,
    clubId: params.clubId,
    name,
    shortName,
    nationality,
    age,
    dateOfBirth,
    preferredFoot: sanitizePreferredFoot(params.preferredFoot, primaryPosition, rng),
    positions: params.positions,
    primaryPosition,
    technical: params.technical,
    mental: params.mental,
    physical: params.physical,
    goalkeeping: params.goalkeeping,
    hidden,
    condition: rng.int(92, 100),
    sharpness: rng.int(72, 86),
    fatigue: rng.int(0, 8),
    morale: rng.int(65, 82),
    form: Number(rng.float(6.5, 7.2).toFixed(2)),
    knockSeverity: 0,
    injuryDaysRemaining: 0,
    injuryType: null,
    suspendedMatches: 0,
    shirtNumber,
    marketValueUsd,
    wageWeeklyUsd,
    contractExpiry,
    agreedPlayingTime: resolveAgreedPlayingTime(hidden.ca, age),
    seasonStats: {
      appearances: 0,
      goals: 0,
      assists: 0,
      yellowCards: 0,
      redCards: 0,
      avgRating: 0,
      minutes: 0,
    },
    recentRatings: [],
    happiness: rng.int(68, 86),
    concerns: [],
  };
}

/**
 * Synthesizes a complete, NaN-free FM Player from sparse attributes and/or EA FC ratings.
 * All missing technical, mental, physical, goalkeeping, hidden, and contract fields are
 * deterministically populated using the player's position profile, ability, and `rng`.
 */
export function synthesizePlayerFromSparse(
  input: SparsePlayerInput,
  rng: SeededRng,
  seasonYear = 2025,
): Player {
  const primaryPosition: PositionCode = sanitizePositionCode(input.primaryPosition) ?? 'MC';
  const isGk = primaryPosition === 'GK';

  const age =
    typeof input.age === 'number' && Number.isFinite(input.age)
      ? Math.max(15, Math.min(45, Math.round(input.age)))
      : rng.int(19, 27);

  const ca =
    typeof input.overall === 'number' && Number.isFinite(input.overall)
      ? mapEaFcOverallToCa(input.overall)
      : (estimateCaFromPartials(input, isGk) ?? rng.int(105, 135));

  const pa =
    typeof input.potential === 'number' && Number.isFinite(input.potential)
      ? Math.max(ca, mapEaFcOverallToCa(input.potential))
      : Math.min(
          200,
          ca + (age <= 21 ? rng.int(10, 28) : age <= 24 ? rng.int(3, 12) : rng.int(0, 4)),
        );

  const generated = generateAttributesForPlayer(primaryPosition, ca, pa, age, rng);
  const technical: PlayerTechnicalAttrs = mergeAttrGroup(generated.technical, input.partialTechnical);
  const mental: PlayerMentalAttrs = mergeAttrGroup(generated.mental, input.partialMental);
  const physical: PlayerPhysicalAttrs = mergeAttrGroup(generated.physical, input.partialPhysical);

  const gkBase: PlayerGkAttrs = isGk
    ? generated.goalkeeping
    : { ...generated.goalkeeping, firstTouch: technical.firstTouch };
  const goalkeeping: PlayerGkAttrs = mergeAttrGroup(gkBase, input.partialGoalkeeping);

  const positions = buildPositionsMap(primaryPosition, rng);
  const seenSecondary = new Set<PositionCode>([primaryPosition]);
  let secondaryIdx = 0;
  for (const rawSec of input.secondaryPositions ?? []) {
    const sec = sanitizePositionCode(rawSec);
    if (!sec || seenSecondary.has(sec)) {
      continue;
    }
    seenSecondary.add(sec);
    const minRating = clampAttr(Math.max(15, 18 - Math.floor(secondaryIdx / 2)));
    positions[sec] = Math.max(positions[sec], minRating);
    secondaryIdx++;
  }

  return buildPlayerRecord({
    id: input.id,
    clubId: input.clubId,
    name: input.name,
    shortName: input.shortName,
    nationality: input.nationality,
    age,
    dateOfBirth: input.dateOfBirth,
    preferredFoot: input.preferredFoot,
    primaryPosition,
    positions,
    technical,
    mental,
    physical,
    goalkeeping,
    hidden: generated.hidden,
    marketValueUsd: input.marketValueUsd,
    wageWeeklyUsd: input.wageWeeklyUsd,
    contractExpiry: input.contractExpiry,
    shirtNumber: input.shirtNumber,
    seasonYear,
    rng,
  });
}
