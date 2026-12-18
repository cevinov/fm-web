import { clampAttr, createRng, type SeededRng } from '../prng.js';
import {
  POSITION_CODES,
  type Club,
  type ClubFacilities,
  type Player,
  type PlayerGkAttrs,
  type PlayerHiddenAttrs,
  type PlayerMentalAttrs,
  type PlayerPhysicalAttrs,
  type PlayerTechnicalAttrs,
  type PositionCode,
} from '../types/domain.js';
import type {
  FmPackClub,
  FmPackPlayer,
  FmPackSource,
  FmPackV1,
  PackValidationResult,
  SparsePlayerInput,
} from '../types/pack.js';
import {
  generateAttributesForPlayer,
  generatePersonName,
  generateStarterWorld,
} from '../world/generator.js';
import { TOP_FIVE_PYRAMIDS, type ClubSeedTemplate } from '../world/pyramids.js';
import {
  resolveClubAliasSlotKey,
  resolveFallbackClubVisuals,
} from './club-aliases.js';
import {
  buildPlayerRecord,
  sanitizePositionCode,
  synthesizePlayerFromSparse,
} from './synthesizer.js';

const VALID_SOURCES = new Set<FmPackSource>([
  'eafc-csv',
  'json-full',
  'json-override',
  'json-sparse',
]);

const VALID_LEAGUE_SLOT_KEYS = new Set<string>(
  TOP_FIVE_PYRAMIDS.flatMap((n) => n.leagues.map((l) => l.slotKey)),
);

const PADDING_OUTFIELD_POSITIONS: readonly PositionCode[] = [
  'DC',
  'MC',
  'ST',
  'DL',
  'DR',
  'DM',
  'AML',
  'AMR',
  'AMC',
  'DC',
  'MC',
  'ST',
  'DL',
  'DR',
  'DM',
  'MC',
];

const TECHNICAL_KEY_MAP: Record<keyof PlayerTechnicalAttrs, true> = {
  corners: true,
  crossing: true,
  dribbling: true,
  finishing: true,
  firstTouch: true,
  freeKickTaking: true,
  heading: true,
  longShots: true,
  longThrows: true,
  marking: true,
  passing: true,
  penaltyTaking: true,
  tackling: true,
  technique: true,
};

const MENTAL_KEY_MAP: Record<keyof PlayerMentalAttrs, true> = {
  aggression: true,
  anticipation: true,
  bravery: true,
  composure: true,
  concentration: true,
  decisions: true,
  determination: true,
  flair: true,
  leadership: true,
  offTheBall: true,
  positioning: true,
  teamwork: true,
  vision: true,
  workRate: true,
};

const PHYSICAL_KEY_MAP: Record<keyof PlayerPhysicalAttrs, true> = {
  acceleration: true,
  agility: true,
  balance: true,
  jumpingReach: true,
  naturalFitness: true,
  pace: true,
  stamina: true,
  strength: true,
};

const GK_KEY_MAP: Record<keyof PlayerGkAttrs, true> = {
  aerialReach: true,
  commandOfArea: true,
  communication: true,
  eccentricity: true,
  firstTouch: true,
  handling: true,
  kicking: true,
  oneOnOnes: true,
  reflexes: true,
  rushingOut: true,
};

const HIDDEN_KEY_MAP: Record<keyof PlayerHiddenAttrs, true> = {
  ca: true,
  pa: true,
  consistency: true,
  importantMatches: true,
  injuryProneness: true,
  professionalism: true,
  ambition: true,
  loyalty: true,
  temperament: true,
  adaptability: true,
};

const REQUIRED_TECHNICAL_KEYS = Object.keys(
  TECHNICAL_KEY_MAP,
) as Array<keyof PlayerTechnicalAttrs>;
const REQUIRED_MENTAL_KEYS = Object.keys(MENTAL_KEY_MAP) as Array<keyof PlayerMentalAttrs>;
const REQUIRED_PHYSICAL_KEYS = Object.keys(PHYSICAL_KEY_MAP) as Array<keyof PlayerPhysicalAttrs>;
const REQUIRED_GK_KEYS = Object.keys(GK_KEY_MAP) as Array<keyof PlayerGkAttrs>;
const REQUIRED_HIDDEN_KEYS = Object.keys(HIDDEN_KEY_MAP) as Array<keyof PlayerHiddenAttrs>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkNumericGroup(
  group: unknown,
  label: string,
  requiredKeys: readonly string[],
  maxForKey: (key: string) => number,
  errors: string[],
  warnings: string[],
): void {
  if (!isPlainObject(group)) {
    errors.push(`${label} must be an object.`);
    return;
  }
  for (const key of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(group, key) || group[key] === undefined) {
      errors.push(`${label}.${key} is required.`);
    }
  }
  for (const [key, val] of Object.entries(group)) {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      errors.push(`${label}.${key} must be a finite number.`);
    } else {
      const max = maxForKey(key);
      if (val < 1 || val > max) {
        warnings.push(`${label}.${key}=${val} is outside [1, ${max}] and will be clamped.`);
      }
    }
  }
}

/**
 * Validates an arbitrary JSON payload against the `fm-pack-v1` schema.
 */
export function validateFmPack(input: unknown): PackValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isPlainObject(input)) {
    return { valid: false, errors: ['Pack must be a JSON object.'], warnings };
  }

  if (input.schemaVersion !== 'fm-pack-v1') {
    errors.push('Invalid or missing schemaVersion (expected "fm-pack-v1").');
  }
  if (typeof input.name !== 'string' || !input.name.trim()) {
    errors.push('Pack name must be a non-empty string.');
  }
  if (
    typeof input.seasonYear !== 'number' ||
    !Number.isInteger(input.seasonYear) ||
    input.seasonYear < 1990 ||
    input.seasonYear > 2100
  ) {
    errors.push('Pack seasonYear must be an integer between 1990 and 2100.');
  }
  if (typeof input.source !== 'string' || !VALID_SOURCES.has(input.source as FmPackSource)) {
    errors.push('Pack source must be one of: eafc-csv, json-full, json-override, json-sparse.');
  }

  if (!Array.isArray(input.clubs)) {
    errors.push('Pack clubs must be an array.');
  } else {
    input.clubs.forEach((rawClub, idx) => {
      if (!isPlainObject(rawClub)) {
        errors.push(`clubs[${idx}] must be an object.`);
        return;
      }
      if (typeof rawClub.name !== 'string' || !rawClub.name.trim()) {
        errors.push(`clubs[${idx}].name must be a non-empty string.`);
      }
      const hasLeague =
        typeof rawClub.leagueSlotKey === 'string' && rawClub.leagueSlotKey.trim() !== '';
      const hasSlot = typeof rawClub.slotKey === 'string' && rawClub.slotKey.trim() !== '';
      if (!hasLeague && !hasSlot) {
        errors.push(`clubs[${idx}] must specify leagueSlotKey or slotKey.`);
      } else if (hasLeague && !VALID_LEAGUE_SLOT_KEYS.has(String(rawClub.leagueSlotKey))) {
        warnings.push(
          `clubs[${idx}].leagueSlotKey "${String(rawClub.leagueSlotKey)}" does not match any of the 10 playable leagues.`,
        );
      }
    });
  }

  if (!Array.isArray(input.players)) {
    errors.push('Pack players must be an array.');
  } else {
    input.players.forEach((rawPlayer, idx) => {
      if (!isPlainObject(rawPlayer)) {
        errors.push(`players[${idx}] must be an object.`);
        return;
      }
      if (typeof rawPlayer.name !== 'string' || !rawPlayer.name.trim()) {
        errors.push(`players[${idx}].name must be a non-empty string.`);
      }
      const hasClubName =
        typeof rawPlayer.clubName === 'string' && rawPlayer.clubName.trim() !== '';
      const hasClubSlot =
        typeof rawPlayer.clubSlotKey === 'string' && rawPlayer.clubSlotKey.trim() !== '';
      if (!hasClubName && !hasClubSlot) {
        errors.push(`players[${idx}] must specify clubName or clubSlotKey.`);
      }
      if (!sanitizePositionCode(rawPlayer.primaryPosition)) {
        errors.push(
          `players[${idx}].primaryPosition "${String(rawPlayer.primaryPosition)}" is invalid.`,
        );
      }
      if (typeof rawPlayer.age !== 'number' || !Number.isFinite(rawPlayer.age)) {
        errors.push(`players[${idx}].age must be a finite number.`);
      }
      const maxTwenty = (): number => 20;
      const maxHidden = (key: string): number => (key === 'ca' || key === 'pa' ? 200 : 20);
      checkNumericGroup(
        rawPlayer.positions,
        `players[${idx}].positions`,
        POSITION_CODES,
        maxTwenty,
        errors,
        warnings,
      );
      checkNumericGroup(
        rawPlayer.technical,
        `players[${idx}].technical`,
        REQUIRED_TECHNICAL_KEYS,
        maxTwenty,
        errors,
        warnings,
      );
      checkNumericGroup(
        rawPlayer.mental,
        `players[${idx}].mental`,
        REQUIRED_MENTAL_KEYS,
        maxTwenty,
        errors,
        warnings,
      );
      checkNumericGroup(
        rawPlayer.physical,
        `players[${idx}].physical`,
        REQUIRED_PHYSICAL_KEYS,
        maxTwenty,
        errors,
        warnings,
      );
      checkNumericGroup(
        rawPlayer.goalkeeping,
        `players[${idx}].goalkeeping`,
        REQUIRED_GK_KEYS,
        maxTwenty,
        errors,
        warnings,
      );
      checkNumericGroup(
        rawPlayer.hidden,
        `players[${idx}].hidden`,
        REQUIRED_HIDDEN_KEYS,
        maxHidden,
        errors,
        warnings,
      );
    });
  }

  if (input.sparsePlayers !== undefined) {
    if (!Array.isArray(input.sparsePlayers)) {
      errors.push('Pack sparsePlayers must be an array when provided.');
    } else {
      input.sparsePlayers.forEach((sp, idx) => {
        if (!isPlainObject(sp)) {
          errors.push(`sparsePlayers[${idx}] must be an object.`);
          return;
        }
        if (typeof sp.name !== 'string' || !sp.name.trim()) {
          errors.push(`sparsePlayers[${idx}].name must be a non-empty string.`);
        }
        if (typeof sp.clubId !== 'string' || !sp.clubId.trim()) {
          errors.push(`sparsePlayers[${idx}].clubId must be a non-empty string.`);
        }
        if (!sanitizePositionCode(sp.primaryPosition)) {
          errors.push(
            `sparsePlayers[${idx}].primaryPosition "${String(sp.primaryPosition)}" is invalid.`,
          );
        }
      });
    }
  }

  if (input.clubOverrides !== undefined) {
    if (!Array.isArray(input.clubOverrides)) {
      errors.push('Pack clubOverrides must be an array when provided.');
    } else {
      input.clubOverrides.forEach((ov, idx) => {
        if (!isPlainObject(ov) || typeof ov.slotKey !== 'string' || !ov.slotKey.trim()) {
          errors.push(`clubOverrides[${idx}].slotKey must be a non-empty string.`);
        }
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    pack: errors.length === 0 ? (input as unknown as FmPackV1) : undefined,
  };
}

function safeAttr(value: unknown, fallback = 10): number {
  return typeof value === 'number' && Number.isFinite(value) ? clampAttr(value) : fallback;
}

function clampAttrRecord<T extends { [K in keyof T]: number }>(
  raw: Partial<T> | undefined,
  requiredKeys: readonly (keyof T)[],
  getFallback: () => T,
): T {
  const out = {} as T;
  const source = isPlainObject(raw) ? (raw as Record<string, unknown>) : {};
  let fallback: T | null = null;
  for (const key of requiredKeys) {
    const val = source[key as string];
    if (typeof val === 'number' && Number.isFinite(val)) {
      out[key] = clampAttr(val) as T[keyof T];
    } else {
      fallback ??= getFallback();
      out[key] = fallback[key];
    }
  }
  return out;
}

function sanitizeHiddenAttrs(raw: Partial<PlayerHiddenAttrs> | undefined): PlayerHiddenAttrs {
  const source = isPlainObject(raw) ? (raw as Record<string, unknown>) : {};
  const caVal = source.ca;
  const paVal = source.pa;
  const ca =
    typeof caVal === 'number' && Number.isFinite(caVal)
      ? Math.max(1, Math.min(200, Math.round(caVal)))
      : 110;
  const paRaw =
    typeof paVal === 'number' && Number.isFinite(paVal)
      ? Math.max(1, Math.min(200, Math.round(paVal)))
      : ca;
  return {
    ca,
    pa: Math.max(ca, paRaw),
    consistency: safeAttr(source.consistency),
    importantMatches: safeAttr(source.importantMatches),
    injuryProneness: safeAttr(source.injuryProneness),
    professionalism: safeAttr(source.professionalism),
    ambition: safeAttr(source.ambition),
    loyalty: safeAttr(source.loyalty),
    temperament: safeAttr(source.temperament),
    adaptability: safeAttr(source.adaptability),
  };
}

function sanitizePositionsMap(
  raw: Partial<Record<PositionCode, number>> | undefined,
  primary: PositionCode,
): Record<PositionCode, number> {
  const source = isPlainObject(raw) ? (raw as Record<string, unknown>) : {};
  const result = {} as Record<PositionCode, number>;
  for (const code of POSITION_CODES) {
    result[code] = code === primary ? 20 : safeAttr(source[code], 2);
  }
  return result;
}

function convertPackPlayerToDomain(
  fp: FmPackPlayer,
  club: Club,
  seasonYear: number,
  rng: SeededRng,
): Player {
  const primaryPosition = sanitizePositionCode(fp.primaryPosition) ?? 'MC';
  const age = Number.isFinite(fp.age) ? Math.max(15, Math.min(45, Math.round(fp.age))) : 24;
  const hidden = sanitizeHiddenAttrs(fp.hidden);
  let fallbackCache: ReturnType<typeof generateAttributesForPlayer> | null = null;
  const getFallback = (): ReturnType<typeof generateAttributesForPlayer> => {
    fallbackCache ??= generateAttributesForPlayer(
      primaryPosition,
      hidden.ca,
      hidden.pa,
      age,
      rng.fork(999),
    );
    return fallbackCache;
  };

  return buildPlayerRecord({
    id: fp.id,
    clubId: club.id,
    name: fp.name,
    shortName: fp.shortName,
    nationality: fp.nationality,
    age,
    dateOfBirth: fp.dateOfBirth,
    preferredFoot: fp.preferredFoot,
    primaryPosition,
    positions: sanitizePositionsMap(fp.positions, primaryPosition),
    technical: clampAttrRecord(fp.technical, REQUIRED_TECHNICAL_KEYS, () => getFallback().technical),
    mental: clampAttrRecord(fp.mental, REQUIRED_MENTAL_KEYS, () => getFallback().mental),
    physical: clampAttrRecord(fp.physical, REQUIRED_PHYSICAL_KEYS, () => getFallback().physical),
    goalkeeping: clampAttrRecord(
      fp.goalkeeping,
      REQUIRED_GK_KEYS,
      () => getFallback().goalkeeping,
    ),
    hidden,
    marketValueUsd: fp.marketValueUsd,
    wageWeeklyUsd: fp.wageWeeklyUsd,
    contractExpiry: fp.contractExpiry,
    shirtNumber: fp.shirtNumber,
    clubReputation: club.reputation,
    seasonYear,
    rng,
  });
}

function applyClubFields(
  target: Club,
  patch: Partial<FmPackClub>,
  usedShortNames: Set<string>,
): void {
  if (typeof patch.name === 'string' && patch.name.trim()) {
    target.name = patch.name.trim();
  }
  if (typeof patch.shortName === 'string' && patch.shortName.trim()) {
    const candidate = patch.shortName.trim().toUpperCase();
    if (candidate !== target.shortName) {
      usedShortNames.delete(target.shortName);
      if (!usedShortNames.has(candidate)) {
        target.shortName = candidate;
        usedShortNames.add(candidate);
      } else {
        let unique = candidate;
        for (let i = 2; i <= 99; i++) {
          const next = `${candidate.slice(0, 2)}${i}`;
          if (!usedShortNames.has(next)) {
            unique = next;
            break;
          }
        }
        target.shortName = unique;
        usedShortNames.add(unique);
      }
    }
  }
  if (typeof patch.primaryColor === 'string' && patch.primaryColor.trim()) {
    target.primaryColor = patch.primaryColor.trim();
  }
  if (typeof patch.secondaryColor === 'string' && patch.secondaryColor.trim()) {
    target.secondaryColor = patch.secondaryColor.trim();
  }
  if (typeof patch.reputation === 'number' && Number.isFinite(patch.reputation)) {
    target.reputation = Math.max(1000, Math.min(10_000, Math.round(patch.reputation)));
  }
  if (typeof patch.stadiumName === 'string' && patch.stadiumName.trim()) {
    target.stadiumName = patch.stadiumName.trim();
  }
  if (typeof patch.stadiumCapacity === 'number' && Number.isFinite(patch.stadiumCapacity)) {
    target.stadiumCapacity = Math.max(1000, Math.round(patch.stadiumCapacity));
  }
  if (typeof patch.balanceUsd === 'number' && Number.isFinite(patch.balanceUsd)) {
    target.balanceUsd = Math.round(patch.balanceUsd);
  }
  if (typeof patch.transferBudgetUsd === 'number' && Number.isFinite(patch.transferBudgetUsd)) {
    target.transferBudgetUsd = Math.max(0, Math.round(patch.transferBudgetUsd));
  }
  if (
    typeof patch.wageBudgetWeeklyUsd === 'number' &&
    Number.isFinite(patch.wageBudgetWeeklyUsd)
  ) {
    target.wageBudgetWeeklyUsd = Math.max(1000, Math.round(patch.wageBudgetWeeklyUsd));
  }
  if (patch.facilities) {
    const merged: ClubFacilities = {
      training: clampAttr(patch.facilities.training ?? target.facilities.training),
      youth: clampAttr(patch.facilities.youth ?? target.facilities.youth),
      medical: clampAttr(patch.facilities.medical ?? target.facilities.medical),
      youthRecruitment: clampAttr(
        patch.facilities.youthRecruitment ?? target.facilities.youthRecruitment,
      ),
      juniorCoaching: clampAttr(
        patch.facilities.juniorCoaching ?? target.facilities.juniorCoaching,
      ),
    };
    target.facilities = merged;
  }
}

function assignUniqueShirtNumbers(squad: Player[]): void {
  const taken = new Set<number>();
  const needsNumber: Player[] = [];
  for (const player of squad) {
    const num = Math.round(player.shirtNumber);
    if (Number.isFinite(num) && num >= 1 && num <= 99 && !taken.has(num)) {
      player.shirtNumber = num;
      taken.add(num);
    } else {
      needsNumber.push(player);
    }
  }
  let candidate = 1;
  for (const player of needsNumber) {
    while (taken.has(candidate) && candidate <= 99) {
      candidate++;
    }
    if (candidate <= 99) {
      player.shirtNumber = candidate;
      taken.add(candidate);
    } else {
      player.shirtNumber = squad.indexOf(player) + 1;
    }
  }
}

function synthesizePaddingPlayer(
  club: Club,
  nationName: string,
  position: PositionCode,
  seasonYear: number,
  rng: SeededRng,
): Player {
  const { name, shortName } = generatePersonName(nationName, rng);
  const age = rng.int(17, 21);
  const clubOverallBase = Math.max(
    48,
    Math.min(76, Math.round(((club.reputation - 3500) / 5600) * 32 + 44)),
  );
  const youthOverall = Math.max(44, Math.min(74, clubOverallBase - rng.int(4, 10)));
  const potential = Math.min(88, youthOverall + rng.int(8, 18));

  const sparse: SparsePlayerInput = {
    clubId: club.id,
    name,
    shortName,
    nationality: nationName,
    age,
    primaryPosition: position,
    overall: youthOverall,
    potential,
  };
  return synthesizePlayerFromSparse(sparse, rng, seasonYear);
}

/**
 * Validates and overlays an `fm-pack-v1` pack onto a freshly generated starter world.
 * Matched clubs and squads are replaced deterministically while ensuring every club
 * retains at least 18 squad members and 2 goalkeepers, valid shirt numbers, and budgets.
 */
export function applyPackToWorld(
  pack: FmPackV1,
  seed: number,
): { world: ReturnType<typeof generateStarterWorld>; warnings: string[] } {
  const validation = validateFmPack(pack);
  if (!validation.valid) {
    throw new Error(`Invalid fm-pack-v1 pack: ${validation.errors.join('; ')}`);
  }

  const warnings: string[] = [...validation.warnings];
  const world = generateStarterWorld(seed, pack.seasonYear);
  const rng = createRng(seed).fork(77_777);

  const nationById = new Map(world.nations.map((n) => [n.id, n]));
  const leagueBySlotKey = new Map(world.leagues.map((l) => [l.slotKey, l]));
  const clubById = new Map(world.clubs.map((c) => [c.id, c]));
  const clubBySlotKey = new Map(world.clubs.map((c) => [c.slotKey, c]));
  const usedShortNames = new Set(world.clubs.map((c) => c.shortName));
  const assignedClubIds = new Set<string>();

  // 1. Apply explicit slot-key clubOverrides first
  for (const ov of pack.clubOverrides ?? []) {
    const target = clubBySlotKey.get(ov.slotKey);
    if (!target) {
      warnings.push(`clubOverrides: unknown slotKey "${ov.slotKey}" — skipped.`);
      continue;
    }
    applyClubFields(target, ov, usedShortNames);
  }

  const starterTemplatesBySlotKey = new Map<string, ClubSeedTemplate>();
  for (const nation of TOP_FIVE_PYRAMIDS) {
    for (const league of nation.leagues) {
      for (const tpl of league.clubs) {
        starterTemplatesBySlotKey.set(tpl.slotKey, tpl);
      }
    }
  }

  // 2. Match pack.clubs by explicit slotKey, existing name, canonical alias within same league,
  //    or remaining slots in leagueSlotKey (preserving cross-tier promoted/relegated identities)
  const unmatchedByLeague = new Map<string, FmPackClub[]>();
  for (const pc of pack.clubs) {
    if (pc.slotKey && clubBySlotKey.has(pc.slotKey)) {
      const target = clubBySlotKey.get(pc.slotKey)!;
      applyClubFields(target, pc, usedShortNames);
      assignedClubIds.add(target.id);
      continue;
    }

    const league = leagueBySlotKey.get(pc.leagueSlotKey);
    if (!league) {
      warnings.push(
        `Club "${pc.name}" references unknown leagueSlotKey "${pc.leagueSlotKey}" — skipped.`,
      );
      continue;
    }

    const sameNameSlot = world.clubs.find(
      (c) =>
        c.leagueId === league.id &&
        !assignedClubIds.has(c.id) &&
        c.name.trim().toLowerCase() === pc.name.trim().toLowerCase(),
    );
    if (sameNameSlot) {
      applyClubFields(sameNameSlot, pc, usedShortNames);
      assignedClubIds.add(sameNameSlot.id);
      continue;
    }

    const aliasSlotKey = resolveClubAliasSlotKey(pc.name, pc.leagueSlotKey);
    if (aliasSlotKey && aliasSlotKey.startsWith(`${pc.leagueSlotKey}-`)) {
      const canonicalSlot = clubBySlotKey.get(aliasSlotKey);
      if (canonicalSlot && canonicalSlot.leagueId === league.id && !assignedClubIds.has(canonicalSlot.id)) {
        applyClubFields(canonicalSlot, pc, usedShortNames);
        assignedClubIds.add(canonicalSlot.id);
        continue;
      }
    }

    const bucket = unmatchedByLeague.get(pc.leagueSlotKey) ?? [];
    bucket.push(pc);
    unmatchedByLeague.set(pc.leagueSlotKey, bucket);
  }

  for (const [leagueSlotKey, packClubs] of unmatchedByLeague.entries()) {
    const league = leagueBySlotKey.get(leagueSlotKey)!;
    const availableSlots = world.clubs
      .filter((c) => c.leagueId === league.id && !assignedClubIds.has(c.id))
      .sort((a, b) => b.reputation - a.reputation);

    const sortedPackClubs = [...packClubs].sort(
      (a, b) => (b.reputation ?? 6500) - (a.reputation ?? 6500),
    );

    sortedPackClubs.forEach((pc, idx) => {
      const slot = availableSlots[idx];
      if (!slot) {
        warnings.push(
          `Cannot place club "${pc.name}" into ${leagueSlotKey}: all ${league.teamCount} slots are already assigned.`,
        );
        return;
      }
      const effectivePatch: FmPackClub = { ...pc };
      const crossTierAliasKey = resolveClubAliasSlotKey(pc.name, pc.leagueSlotKey);
      const crossTierTemplate = crossTierAliasKey
        ? starterTemplatesBySlotKey.get(crossTierAliasKey)
        : undefined;
      if (crossTierTemplate) {
        effectivePatch.primaryColor ??= crossTierTemplate.primaryColor;
        effectivePatch.secondaryColor ??= crossTierTemplate.secondaryColor;
        effectivePatch.stadiumName ??= crossTierTemplate.stadiumName;
        effectivePatch.stadiumCapacity ??= crossTierTemplate.stadiumCapacity;
      } else {
        const fallbackVisuals = resolveFallbackClubVisuals(pc.name);
        if (fallbackVisuals) {
          effectivePatch.primaryColor ??= fallbackVisuals.primaryColor;
          effectivePatch.secondaryColor ??= fallbackVisuals.secondaryColor;
          effectivePatch.stadiumName ??= fallbackVisuals.stadiumName;
        } else if (!effectivePatch.stadiumName && pc.name.trim()) {
          effectivePatch.stadiumName = `${pc.name.trim()} Stadium`;
        }
      }
      applyClubFields(slot, effectivePatch, usedShortNames);
      assignedClubIds.add(slot.id);
    });
  }

  // Build updated name lookup after club renames/overlays
  const clubByName = new Map<string, Club>();
  for (const club of world.clubs) {
    clubByName.set(club.name.trim().toLowerCase(), club);
  }

  const resolvePackPlayerClub = (fp: FmPackPlayer): Club | undefined => {
    if (fp.clubSlotKey) {
      const bySlot = clubBySlotKey.get(fp.clubSlotKey);
      if (bySlot) return bySlot;
    }
    return clubByName.get(fp.clubName.trim().toLowerCase());
  };

  const resolveSparseClub = (sp: SparsePlayerInput): Club | undefined =>
    clubById.get(sp.clubId) ??
    clubBySlotKey.get(sp.clubId) ??
    clubByName.get(sp.clubId.trim().toLowerCase());

  // 3. Collect replacement/sparse players per target club
  const importedByClubId = new Map<string, Player[]>();
  const addImportedPlayer = (club: Club, player: Player): void => {
    const list = importedByClubId.get(club.id) ?? [];
    list.push(player);
    importedByClubId.set(club.id, list);
  };

  pack.players.forEach((fp, idx) => {
    const club = resolvePackPlayerClub(fp);
    if (!club) {
      warnings.push(
        `Player "${fp.name}" references unknown club "${fp.clubSlotKey ?? fp.clubName}" — skipped.`,
      );
      return;
    }
    const playerRng = rng.fork(idx + 101);
    addImportedPlayer(club, convertPackPlayerToDomain(fp, club, pack.seasonYear, playerRng));
  });

  (pack.sparsePlayers ?? []).forEach((sp, idx) => {
    const club = resolveSparseClub(sp);
    if (!club) {
      warnings.push(`Sparse player "${sp.name}" references unknown club "${sp.clubId}" — skipped.`);
      return;
    }
    const playerRng = rng.fork(idx + 50_001);
    addImportedPlayer(
      club,
      synthesizePlayerFromSparse({ ...sp, clubId: club.id }, playerRng, pack.seasonYear),
    );
  });

  // 4. Rebuild world.players: replace squads for clubs with imported players and enforce >= 18 depth & >= 2 GKs
  const retainedPlayers = world.players.filter((p) => !importedByClubId.has(p.clubId));
  const usedPlayerIds = new Set(retainedPlayers.map((p) => p.id));
  const staffWagesByClub = new Map<string, number>();
  for (const s of world.staff) {
    staffWagesByClub.set(s.clubId, (staffWagesByClub.get(s.clubId) ?? 0) + s.wageWeeklyUsd);
  }

  const finalPlayers: Player[] = [...retainedPlayers];
  for (const club of world.clubs) {
    const imported = importedByClubId.get(club.id);
    if (!imported || imported.length === 0) {
      continue;
    }

    const squad = [...imported];
    const nationName = nationById.get(club.nationId)?.name ?? 'England';
    const clubPadRng = rng.fork(club.slotKey.length * 997 + squad.length);

    let gkCount = squad.filter((p) => p.positions.GK >= 15).length;
    let padIdx = 0;
    while (gkCount < 2) {
      squad.push(
        synthesizePaddingPlayer(club, nationName, 'GK', pack.seasonYear, clubPadRng.fork(++padIdx)),
      );
      gkCount++;
    }

    let posIdx = 0;
    while (squad.length < 18) {
      const pos = PADDING_OUTFIELD_POSITIONS[posIdx % PADDING_OUTFIELD_POSITIONS.length];
      squad.push(
        synthesizePaddingPlayer(club, nationName, pos, pack.seasonYear, clubPadRng.fork(++padIdx)),
      );
      posIdx++;
    }

    // Ensure unique IDs across world
    for (const player of squad) {
      let candidateId = player.id;
      let suffix = 2;
      while (usedPlayerIds.has(candidateId)) {
        candidateId = `${player.id}-${suffix++}`;
      }
      player.id = candidateId;
      usedPlayerIds.add(candidateId);
    }

    assignUniqueShirtNumbers(squad);

    const totalWages =
      squad.reduce((sum, p) => sum + p.wageWeeklyUsd, 0) + (staffWagesByClub.get(club.id) ?? 0);
    club.wageBudgetWeeklyUsd = Math.max(
      club.wageBudgetWeeklyUsd,
      Math.round((totalWages * 1.15) / 1000) * 1000,
    );

    finalPlayers.push(...squad);
  }

  world.players = finalPlayers;
  return { world, warnings };
}
