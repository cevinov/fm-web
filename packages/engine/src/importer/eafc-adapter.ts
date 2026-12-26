import { createRng } from '../prng.js';
import type {
  PlayerGkAttrs,
  PlayerMentalAttrs,
  PlayerPhysicalAttrs,
  PlayerTechnicalAttrs,
  PositionCode,
} from '../types/domain.js';
import type {
  FmPackClub,
  FmPackPlayer,
  PackImportResult,
  SparsePlayerInput,
} from '../types/pack.js';
import {
  deriveShortName,
  mapEaFcToFm,
  synthesizePlayerFromSparse,
} from './synthesizer.js';

const LEAGUE_ALIASES: Record<string, string> = {
  // England
  'premier league': 'eng-t1',
  'english premier league': 'eng-t1',
  'barclays premier league': 'eng-t1',
  'premier league (england)': 'eng-t1',
  epl: 'eng-t1',
  'eng-t1': 'eng-t1',
  'efl championship': 'eng-t2',
  championship: 'eng-t2',
  'english championship': 'eng-t2',
  'sky bet championship': 'eng-t2',
  'eng-t2': 'eng-t2',
  'efl league one': 'eng-t3',
  'league one': 'eng-t3',
  'english league one': 'eng-t3',
  'sky bet league one': 'eng-t3',
  'eng-t3': 'eng-t3',
  'efl league two': 'eng-t4',
  'league two': 'eng-t4',
  'english league two': 'eng-t4',
  'sky bet league two': 'eng-t4',
  'eng-t4': 'eng-t4',

  // Spain
  'laliga ea sports': 'esp-t1',
  'la liga ea sports': 'esp-t1',
  laliga: 'esp-t1',
  'la liga': 'esp-t1',
  'laliga santander': 'esp-t1',
  'primera division': 'esp-t1',
  'spanish primera division': 'esp-t1',
  'esp-t1': 'esp-t1',
  'laliga hypermotion': 'esp-t2',
  'la liga hypermotion': 'esp-t2',
  'laliga 2': 'esp-t2',
  'la liga 2': 'esp-t2',
  'laliga smartbank': 'esp-t2',
  'segunda division': 'esp-t2',
  'spanish segunda division': 'esp-t2',
  'esp-t2': 'esp-t2',

  // France
  'ligue 1': 'fra-t1',
  "ligue 1 mcdonald's": 'fra-t1',
  'ligue 1 mcdonalds': 'fra-t1',
  'ligue 1 uber eats': 'fra-t1',
  'french ligue 1': 'fra-t1',
  'fra-t1': 'fra-t1',
  'ligue 2': 'fra-t2',
  'ligue 2 bkt': 'fra-t2',
  'french ligue 2': 'fra-t2',
  'fra-t2': 'fra-t2',

  // Italy
  'serie a': 'ita-t1',
  'serie a enilive': 'ita-t1',
  'serie a tim': 'ita-t1',
  'italian serie a': 'ita-t1',
  'ita-t1': 'ita-t1',
  'serie b': 'ita-t2',
  'serie bkt': 'ita-t2',
  'italian serie b': 'ita-t2',
  'ita-t2': 'ita-t2',

  // Germany
  bundesliga: 'ger-t1',
  '1. bundesliga': 'ger-t1',
  '1 bundesliga': 'ger-t1',
  'german bundesliga': 'ger-t1',
  'ger-t1': 'ger-t1',
  '2. bundesliga': 'ger-t2',
  '2 bundesliga': 'ger-t2',
  'bundesliga 2': 'ger-t2',
  'german 2. bundesliga': 'ger-t2',
  'ger-t2': 'ger-t2',
  '3. liga': 'ger-t3',
  '3 liga': 'ger-t3',
  'german 3. liga': 'ger-t3',
  'ger-t3': 'ger-t3',
};

const EAFC_POSITION_MAP: Record<string, PositionCode> = {
  GK: 'GK',
  CB: 'DC',
  LCB: 'DC',
  RCB: 'DC',
  DC: 'DC',
  LB: 'DL',
  DL: 'DL',
  RB: 'DR',
  DR: 'DR',
  LWB: 'WBL',
  WBL: 'WBL',
  RWB: 'WBR',
  WBR: 'WBR',
  CDM: 'DM',
  LDM: 'DM',
  RDM: 'DM',
  DM: 'DM',
  CM: 'MC',
  LCM: 'MC',
  RCM: 'MC',
  MC: 'MC',
  LM: 'ML',
  ML: 'ML',
  RM: 'MR',
  MR: 'MR',
  CAM: 'AMC',
  LAM: 'AMC',
  RAM: 'AMC',
  AMC: 'AMC',
  LW: 'AML',
  AML: 'AML',
  RW: 'AMR',
  AMR: 'AMR',
  ST: 'ST',
  CF: 'ST',
  LS: 'ST',
  RS: 'ST',
  LF: 'ST',
  RF: 'ST',
};

const FX_TO_USD: Record<'EUR' | 'GBP' | 'USD', number> = {
  EUR: 1.08,
  GBP: 1.27,
  USD: 1.0,
};

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * RFC-4180 CSV parser stripping UTF-8 BOM, supporting quoted embedded commas,
 * escaped double quotes (`""`), and CRLF/LF/CR newlines.
 */
function parseRfc4180Csv(csvText: string): { rows: string[][]; unclosedQuote: boolean } {
  const cleaned = (csvText.startsWith('\uFEFF') ? csvText.slice(1) : csvText)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      if (row.length > 1 || row[0].trim() !== '') {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0].trim() !== '') {
      rows.push(row);
    }
  }

  return { rows, unclosedQuote: inQuotes };
}

export function mapEaFcLeagueToSlotKey(leagueName: string | undefined): string | null {
  if (!leagueName) return null;
  const normalized = leagueName.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return null;
  return LEAGUE_ALIASES[normalized] ?? null;
}

function parseEaFcPositions(
  rawPositions: string | undefined,
  rowNum: number,
  playerName: string,
  warnings: string[],
): { primary: PositionCode; secondary: PositionCode[] } {
  if (!rawPositions || !rawPositions.trim()) {
    warnings.push(`Row ${rowNum}: missing player_positions for "${playerName}" — defaulting to MC.`);
    return { primary: 'MC', secondary: [] };
  }

  const tokens = rawPositions
    .split(/[,;/|\s]+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);

  const mapped: PositionCode[] = [];
  const seen = new Set<PositionCode>();

  for (const token of tokens) {
    const fmCode = EAFC_POSITION_MAP[token];
    if (!fmCode) {
      warnings.push(`Row ${rowNum}: unrecognized position "${token}" for "${playerName}".`);
      continue;
    }
    if (!seen.has(fmCode)) {
      seen.add(fmCode);
      mapped.push(fmCode);
    }
  }

  if (mapped.length === 0) {
    warnings.push(
      `Row ${rowNum}: no mappable positions in "${rawPositions}" for "${playerName}" — defaulting to MC.`,
    );
    return { primary: 'MC', secondary: [] };
  }

  return { primary: mapped[0], secondary: mapped.slice(1) };
}

function parseCurrencyToUsd(
  raw: string | undefined,
  defaultCurrency: 'EUR' | 'GBP' | 'USD',
): { value: number | undefined; invalid: boolean } {
  if (!raw) {
    return { value: undefined, invalid: false };
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed.toUpperCase() === 'N/A') {
    return { value: undefined, invalid: false };
  }

  let currency: 'EUR' | 'GBP' | 'USD' = defaultCurrency;
  let body = trimmed;

  if (/€|eur/i.test(body)) {
    currency = 'EUR';
    body = body.replace(/€|eur/gi, '');
  } else if (/£|gbp/i.test(body)) {
    currency = 'GBP';
    body = body.replace(/£|gbp/gi, '');
  } else if (/\$|usd/i.test(body)) {
    currency = 'USD';
    body = body.replace(/\$|usd/gi, '');
  }

  body = body.replace(/[\s,]+/g, '').toUpperCase();

  let suffixMultiplier = 1;
  if (body.endsWith('B')) {
    suffixMultiplier = 1_000_000_000;
    body = body.slice(0, -1);
  } else if (body.endsWith('M')) {
    suffixMultiplier = 1_000_000;
    body = body.slice(0, -1);
  } else if (body.endsWith('K')) {
    suffixMultiplier = 1_000;
    body = body.slice(0, -1);
  }

  if (!body || !/^\d+(\.\d+)?$/.test(body)) {
    return { value: undefined, invalid: true };
  }

  const numeric = Number(body);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return { value: undefined, invalid: true };
  }

  const usd = Math.round(numeric * suffixMultiplier * FX_TO_USD[currency]);
  return { value: usd > 0 ? usd : undefined, invalid: false };
}

function getFirstHeaderValue(
  rowMap: Map<string, string>,
  candidates: readonly string[],
): { header: string; value: string } | null {
  for (const key of candidates) {
    const val = rowMap.get(key);
    if (val !== undefined && val.trim() !== '') {
      return { header: key, value: val.trim() };
    }
  }
  return null;
}

function parseOptionalNumber(
  rowMap: Map<string, string>,
  candidates: readonly string[],
  rowNum: number,
  playerName: string,
  fieldLabel: string,
  warnings: string[],
): number | undefined {
  const hit = getFirstHeaderValue(rowMap, candidates);
  if (!hit) return undefined;
  const num = Number(hit.value.replace(/,/g, ''));
  if (!Number.isFinite(num)) {
    warnings.push(
      `Row ${rowNum}: invalid numeric ${fieldLabel} "${hit.value}" for "${playerName}".`,
    );
    return undefined;
  }
  return num;
}

function mapFirstAttr(
  rowMap: Map<string, string>,
  candidates: readonly string[],
  rowNum: number,
  playerName: string,
  warnings: string[],
): number | undefined {
  const hit = getFirstHeaderValue(rowMap, candidates);
  if (!hit) return undefined;
  const raw = Number(hit.value);
  if (!Number.isFinite(raw)) {
    warnings.push(
      `Row ${rowNum}: invalid rating "${hit.value}" in "${hit.header}" for "${playerName}".`,
    );
    return undefined;
  }
  return mapEaFcToFm(raw);
}

function averageDefined(values: Array<number | undefined>): number | undefined {
  const valid = values.filter((v): v is number => v !== undefined);
  if (valid.length === 0) return undefined;
  return valid.reduce((s, n) => s + n, 0) / valid.length;
}

function deriveClubShortName(clubName: string, used: Set<string>): string {
  const words = clubName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && w !== 'FC' && w !== 'CF' && w !== 'AC' && w !== 'SC' && w !== 'SV');

  let base = '';
  if (words.length >= 3) {
    base = words.slice(0, 3).map((w) => w[0]).join('');
  } else if (words.length === 2) {
    base = (words[0].slice(0, 2) + words[1].slice(0, 1)).slice(0, 3);
  } else if (words.length === 1) {
    base = words[0].slice(0, 3);
  }
  base = (base || 'CLB').padEnd(3, 'X');

  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  for (let i = 2; i <= 99; i++) {
    const candidate = `${base.slice(0, 2)}${i}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  return base;
}

function deriveAgeFromBirthdate(
  rawDate: string | undefined,
  seasonYear: number,
): number | undefined {
  if (!rawDate) return undefined;
  const match = rawDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return undefined;
  const birthYear = Number(match[1]);
  const birthMonth = Number(match[2]);
  const birthDay = Number(match[3]);
  if (
    !Number.isFinite(birthYear) ||
    !Number.isFinite(birthMonth) ||
    !Number.isFinite(birthDay) ||
    birthMonth < 1 ||
    birthMonth > 12 ||
    birthDay < 1 ||
    birthDay > 31
  ) {
    return undefined;
  }
  // Reference start-of-season date: August 1st of seasonYear
  let age = seasonYear - birthYear;
  if (birthMonth > 8 || (birthMonth === 8 && birthDay > 1)) {
    age -= 1;
  }
  if (age < 15 || age > 50) return undefined;
  return age;
}

function parseContractExpiry(raw: string | undefined, seasonYear: number): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const yearMatch = trimmed.match(/\b(20\d{2})\b/);
  if (yearMatch) {
    const year = Math.max(seasonYear + 1, Number(yearMatch[1]));
    return `${year}-06-30`;
  }
  return undefined;
}

/**
 * Parses an EA FC / SoFIFA CSV export into a validated `fm-pack-v1` pack.
 * Handles UTF-8 BOM, quoted fields, currency strings (`€95.5M`, `£180K`, `$50M`),
 * multi-position strings, missing optional columns, and malformed rows with row warnings.
 */
export function parseEaFcCsvToPack(
  csvText: string,
  packName: string,
  seasonYear: number,
): PackImportResult {
  const warnings: string[] = [];
  if (typeof csvText !== 'string' || !csvText.trim()) {
    return {
      pack: null,
      errors: ['CSV input is empty.'],
      warnings,
      stats: { clubsParsed: 0, playersParsed: 0, rowsSkipped: 0 },
    };
  }

  const { rows, unclosedQuote } = parseRfc4180Csv(csvText);
  if (unclosedQuote) {
    warnings.push('CSV ended with an unclosed quote; trailing row was recovered.');
  }
  if (rows.length < 2) {
    return {
      pack: null,
      errors: ['CSV must include a header row and at least one player row.'],
      warnings,
      stats: { clubsParsed: 0, playersParsed: 0, rowsSkipped: 0 },
    };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const headerSet = new Set(headers);
  const hasNameCol = [
    'long_name',
    'short_name',
    'name',
    'full_name',
    'player_name',
    'common_name',
    'first_name',
    'last_name',
  ].some((c) => headerSet.has(c));
  const hasClubCol = ['club_name', 'club', 'team_name', 'team'].some((c) => headerSet.has(c));

  if (!hasNameCol || !hasClubCol) {
    return {
      pack: null,
      errors: [
        'CSV header is missing required player name (long_name/short_name/first_name+last_name) or club (club_name/club) columns.',
      ],
      warnings,
      stats: { clubsParsed: 0, playersParsed: 0, rowsSkipped: 0 },
    };
  }

  const players: FmPackPlayer[] = [];
  const clubMeta = new Map<
    string,
    { name: string; leagueSlotKey: string; overalls: number[] }
  >();
  let rowsSkipped = 0;
  let womenRowsSkipped = 0;

  for (let i = 1; i < rows.length; i++) {
    const rowNum = i + 1;
    const rawRow = rows[i];
    if (rawRow.every((cell) => cell.trim() === '')) {
      continue;
    }

    const rowMap = new Map<string, string>();
    for (let col = 0; col < headers.length; col++) {
      rowMap.set(headers[col], rawRow[col] ?? '');
    }

    const genderRaw = getFirstHeaderValue(rowMap, ['gender', 'sex', 'division'])?.value;
    if (genderRaw && /\b(womens?|woman|females?)\b|women['’]s/i.test(genderRaw)) {
      womenRowsSkipped++;
      rowsSkipped++;
      continue;
    }

    const firstNameVal = getFirstHeaderValue(rowMap, ['first_name'])?.value;
    const lastNameVal = getFirstHeaderValue(rowMap, ['last_name'])?.value;
    const combinedName = [firstNameVal, lastNameVal].filter(Boolean).join(' ').trim();
    const commonNameVal = getFirstHeaderValue(rowMap, ['common_name'])?.value;

    const fullName =
      getFirstHeaderValue(rowMap, [
        'long_name',
        'name',
        'full_name',
        'player_name',
        'short_name',
      ])?.value ||
      combinedName ||
      commonNameVal ||
      undefined;

    const shortNameRaw = getFirstHeaderValue(rowMap, ['short_name', 'common_name', 'known_as'])?.value;

    if (!fullName) {
      warnings.push(`Row ${rowNum}: missing player name — row skipped.`);
      rowsSkipped++;
      continue;
    }

    const clubName = getFirstHeaderValue(rowMap, ['club_name', 'club', 'team_name', 'team'])?.value;
    if (!clubName) {
      warnings.push(`Row ${rowNum}: missing club_name for "${fullName}" — row skipped.`);
      rowsSkipped++;
      continue;
    }

    const leagueRaw = getFirstHeaderValue(rowMap, ['league_name', 'league', 'club_league'])?.value;
    const leagueSlotKey = mapEaFcLeagueToSlotKey(leagueRaw);
    if (!leagueSlotKey) {
      warnings.push(
        `Row ${rowNum}: unmapped league "${leagueRaw ?? '(empty)'}" for "${fullName}" (${clubName}) — row skipped.`,
      );
      rowsSkipped++;
      continue;
    }

    const overall = parseOptionalNumber(
      rowMap,
      ['overall', 'ovr', 'overall_rating'],
      rowNum,
      fullName,
      'overall',
      warnings,
    );
    const potential = parseOptionalNumber(
      rowMap,
      ['potential', 'pot', 'potential_rating'],
      rowNum,
      fullName,
      'potential',
      warnings,
    );
    const dateOfBirth = getFirstHeaderValue(rowMap, [
      'dob',
      'birthdate',
      'birth_date',
      'date_of_birth',
    ])?.value;
    const explicitAge = parseOptionalNumber(rowMap, ['age'], rowNum, fullName, 'age', warnings);
    const age = explicitAge ?? deriveAgeFromBirthdate(dateOfBirth, seasonYear);

    const posPrimaryHit = getFirstHeaderValue(rowMap, [
      'player_positions',
      'positions',
      'best_position',
      'position',
    ])?.value;
    const otherPositionsHit = getFirstHeaderValue(rowMap, [
      'other_positions',
      'alt_positions',
      'secondary_positions',
    ])?.value;
    const posCombined = [posPrimaryHit, otherPositionsHit].filter(Boolean).join(' ');
    const { primary: primaryPosition, secondary: secondaryPositions } = parseEaFcPositions(
      posCombined || undefined,
      rowNum,
      fullName,
      warnings,
    );

    const valueHit = getFirstHeaderValue(rowMap, [
      'value_usd',
      'value_eur',
      'value_gbp',
      'value',
      'market_value',
    ]);
    const defaultValueCcy = valueHit?.header.includes('eur')
      ? 'EUR'
      : valueHit?.header.includes('gbp')
        ? 'GBP'
        : 'USD';
    const parsedValue = parseCurrencyToUsd(valueHit?.value, defaultValueCcy);
    if (parsedValue.invalid) {
      warnings.push(
        `Row ${rowNum}: invalid market value "${valueHit?.value}" for "${fullName}" — using estimated value.`,
      );
    }

    const wageHit = getFirstHeaderValue(rowMap, [
      'wage_usd',
      'wage_eur',
      'wage_gbp',
      'wage',
      'weekly_wage',
    ]);
    const defaultWageCcy = wageHit?.header.includes('eur')
      ? 'EUR'
      : wageHit?.header.includes('gbp')
        ? 'GBP'
        : 'USD';
    const parsedWage = parseCurrencyToUsd(wageHit?.value, defaultWageCcy);
    if (parsedWage.invalid) {
      warnings.push(
        `Row ${rowNum}: invalid wage "${wageHit?.value}" for "${fullName}" — using estimated wage.`,
      );
    }

    const nationality =
      getFirstHeaderValue(rowMap, ['nationality_name', 'nationality', 'nation', 'country'])
        ?.value ?? 'England';
    const footRaw = getFirstHeaderValue(rowMap, ['preferred_foot', 'foot'])?.value;
    const shirtNumber = parseOptionalNumber(
      rowMap,
      ['club_jersey_number', 'jersey_number', 'shirt_number', 'kit_number'],
      rowNum,
      fullName,
      'shirt number',
      warnings,
    );
    const contractExpiry = parseContractExpiry(
      getFirstHeaderValue(rowMap, [
        'club_contract_valid_until_year',
        'club_contract_valid_until',
        'contract_valid_until',
        'contract_expiry',
      ])?.value,
      seasonYear,
    );

    const isGk = primaryPosition === 'GK';
    const cardPace = isGk ? undefined : mapFirstAttr(rowMap, ['pace', 'pac'], rowNum, fullName, warnings);
    const cardShooting = isGk
      ? undefined
      : mapFirstAttr(rowMap, ['shooting', 'sho'], rowNum, fullName, warnings);
    const cardPassing = isGk
      ? undefined
      : mapFirstAttr(rowMap, ['passing', 'pas'], rowNum, fullName, warnings);
    const cardDribbling = isGk
      ? undefined
      : mapFirstAttr(rowMap, ['dribbling', 'dri'], rowNum, fullName, warnings);
    const cardDefending = isGk
      ? undefined
      : mapFirstAttr(rowMap, ['defending', 'def'], rowNum, fullName, warnings);
    const cardPhysic = isGk
      ? undefined
      : mapFirstAttr(rowMap, ['physic', 'phy', 'physical', 'physicality'], rowNum, fullName, warnings);

    const crossing = mapFirstAttr(rowMap, ['attacking_crossing', 'crossing'], rowNum, fullName, warnings);
    const finishing =
      mapFirstAttr(rowMap, ['attacking_finishing', 'finishing'], rowNum, fullName, warnings) ??
      cardShooting;
    const heading = mapFirstAttr(
      rowMap,
      ['attacking_heading_accuracy', 'heading_accuracy'],
      rowNum,
      fullName,
      warnings,
    );
    const shortPassing = mapFirstAttr(
      rowMap,
      ['attacking_short_passing', 'short_passing'],
      rowNum,
      fullName,
      warnings,
    );
    const longPassing = mapFirstAttr(
      rowMap,
      ['skill_long_passing', 'long_passing'],
      rowNum,
      fullName,
      warnings,
    );
    const volleys = mapFirstAttr(rowMap, ['attacking_volleys', 'volleys'], rowNum, fullName, warnings);
    const dribbling =
      mapFirstAttr(rowMap, ['skill_dribbling'], rowNum, fullName, warnings) ?? cardDribbling;
    const curve = mapFirstAttr(rowMap, ['skill_curve', 'curve'], rowNum, fullName, warnings);
    const fkAccuracy = mapFirstAttr(
      rowMap,
      ['skill_fk_accuracy', 'fk_accuracy', 'free_kick_accuracy'],
      rowNum,
      fullName,
      warnings,
    );
    const ballControl = mapFirstAttr(
      rowMap,
      ['skill_ball_control', 'ball_control'],
      rowNum,
      fullName,
      warnings,
    );
    const acceleration =
      mapFirstAttr(rowMap, ['movement_acceleration', 'acceleration'], rowNum, fullName, warnings) ??
      cardPace;
    const sprintSpeed =
      mapFirstAttr(rowMap, ['movement_sprint_speed', 'sprint_speed'], rowNum, fullName, warnings) ??
      cardPace;
    const agility = mapFirstAttr(rowMap, ['movement_agility', 'agility'], rowNum, fullName, warnings);
    const reactions = mapFirstAttr(
      rowMap,
      ['movement_reactions', 'reactions'],
      rowNum,
      fullName,
      warnings,
    );
    const balance = mapFirstAttr(rowMap, ['movement_balance', 'balance'], rowNum, fullName, warnings);
    const shotPower = mapFirstAttr(rowMap, ['power_shot_power', 'shot_power'], rowNum, fullName, warnings);
    const jumping = mapFirstAttr(rowMap, ['power_jumping', 'jumping'], rowNum, fullName, warnings);
    const stamina =
      mapFirstAttr(rowMap, ['power_stamina', 'stamina'], rowNum, fullName, warnings) ?? cardPhysic;
    const strength =
      mapFirstAttr(rowMap, ['power_strength', 'strength'], rowNum, fullName, warnings) ?? cardPhysic;
    const longShots = mapFirstAttr(rowMap, ['power_long_shots', 'long_shots'], rowNum, fullName, warnings);
    const aggression = mapFirstAttr(
      rowMap,
      ['mentality_aggression', 'aggression'],
      rowNum,
      fullName,
      warnings,
    );
    const interceptions = mapFirstAttr(
      rowMap,
      ['mentality_interceptions', 'interceptions'],
      rowNum,
      fullName,
      warnings,
    );
    const attPositioning = mapFirstAttr(
      rowMap,
      ['mentality_positioning', 'positioning'],
      rowNum,
      fullName,
      warnings,
    );
    const vision = mapFirstAttr(rowMap, ['mentality_vision', 'vision'], rowNum, fullName, warnings);
    const penalties = mapFirstAttr(
      rowMap,
      ['mentality_penalties', 'penalties'],
      rowNum,
      fullName,
      warnings,
    );
    const composure = mapFirstAttr(
      rowMap,
      ['mentality_composure', 'composure'],
      rowNum,
      fullName,
      warnings,
    );
    const marking =
      mapFirstAttr(
        rowMap,
        ['defending_marking_awareness', 'marking', 'marking_awareness', 'awareness', 'defensive_awareness'],
        rowNum,
        fullName,
        warnings,
      ) ?? cardDefending;
    const standingTackle = mapFirstAttr(
      rowMap,
      ['defending_standing_tackle', 'standing_tackle'],
      rowNum,
      fullName,
      warnings,
    );
    const slidingTackle = mapFirstAttr(
      rowMap,
      ['defending_sliding_tackle', 'sliding_tackle'],
      rowNum,
      fullName,
      warnings,
    );

    const gkDiving = mapFirstAttr(
      rowMap,
      ['goalkeeping_diving', 'gk_diving'],
      rowNum,
      fullName,
      warnings,
    );
    const gkHandling = mapFirstAttr(
      rowMap,
      ['goalkeeping_handling', 'gk_handling'],
      rowNum,
      fullName,
      warnings,
    );
    const gkKicking = mapFirstAttr(
      rowMap,
      ['goalkeeping_kicking', 'gk_kicking'],
      rowNum,
      fullName,
      warnings,
    );
    const gkPositioning = mapFirstAttr(
      rowMap,
      ['goalkeeping_positioning', 'gk_positioning'],
      rowNum,
      fullName,
      warnings,
    );
    const gkReflexes = mapFirstAttr(
      rowMap,
      ['goalkeeping_reflexes', 'gk_reflexes'],
      rowNum,
      fullName,
      warnings,
    );
    const gkSpeed = mapFirstAttr(
      rowMap,
      ['goalkeeping_speed', 'gk_speed'],
      rowNum,
      fullName,
      warnings,
    );

    const partialTechnical: Partial<PlayerTechnicalAttrs> = {
      corners: curve,
      crossing,
      dribbling,
      finishing,
      firstTouch: ballControl ?? cardDribbling,
      freeKickTaking: fkAccuracy,
      heading,
      longShots: averageDefined([longShots, shotPower]) ?? cardShooting,
      marking,
      passing: averageDefined([shortPassing, longPassing]) ?? cardPassing,
      penaltyTaking: penalties,
      tackling: averageDefined([standingTackle, slidingTackle]) ?? cardDefending,
      technique: averageDefined([ballControl, volleys]) ?? cardDribbling,
    };

    const partialMental: Partial<PlayerMentalAttrs> = {
      aggression,
      anticipation: averageDefined([reactions, interceptions]),
      composure,
      offTheBall: isGk ? undefined : attPositioning,
      positioning: isGk ? gkPositioning : interceptions ?? cardDefending,
      vision: vision ?? longPassing ?? cardPassing,
    };

    const partialPhysical: Partial<PlayerPhysicalAttrs> = {
      acceleration,
      agility,
      balance,
      jumpingReach: jumping,
      pace: sprintSpeed,
      stamina,
      strength,
    };

    const partialGoalkeeping: Partial<PlayerGkAttrs> = {
      aerialReach: gkDiving,
      commandOfArea: gkPositioning,
      handling: gkHandling,
      kicking: gkKicking,
      oneOnOnes: gkDiving,
      reflexes: gkReflexes,
      rushingOut: gkSpeed,
    };

    const clubKey = `${leagueSlotKey}::${clubName.toLowerCase()}`;
    const rowRng = createRng(hashString(`${seasonYear}:${clubKey}:${fullName}:${rowNum}`));

    const footNorm = footRaw?.trim().toUpperCase();
    const preferredFoot =
      footNorm === 'LEFT' || footNorm === 'L'
        ? 'LEFT'
        : footNorm === 'RIGHT' || footNorm === 'R'
          ? 'RIGHT'
          : footNorm === 'BOTH' || footNorm === 'EITHER'
            ? 'BOTH'
            : undefined;

    const sparseInput: SparsePlayerInput = {
      clubId: clubName,
      name: fullName,
      shortName: shortNameRaw ?? deriveShortName(fullName),
      nationality,
      age,
      dateOfBirth,
      preferredFoot,
      primaryPosition,
      secondaryPositions,
      overall,
      potential,
      marketValueUsd: parsedValue.value,
      wageWeeklyUsd: parsedWage.value,
      contractExpiry,
      shirtNumber,
      partialTechnical,
      partialMental,
      partialPhysical,
      partialGoalkeeping,
    };

    const synthesized = synthesizePlayerFromSparse(sparseInput, rowRng, seasonYear);

    players.push({
      id: synthesized.id,
      clubName,
      name: synthesized.name,
      shortName: synthesized.shortName,
      nationality: synthesized.nationality,
      age: synthesized.age,
      dateOfBirth: synthesized.dateOfBirth,
      preferredFoot: synthesized.preferredFoot,
      primaryPosition: synthesized.primaryPosition,
      positions: synthesized.positions,
      technical: synthesized.technical,
      mental: synthesized.mental,
      physical: synthesized.physical,
      goalkeeping: synthesized.goalkeeping,
      hidden: synthesized.hidden,
      marketValueUsd: synthesized.marketValueUsd,
      wageWeeklyUsd: synthesized.wageWeeklyUsd,
      contractExpiry: synthesized.contractExpiry,
      shirtNumber: synthesized.shirtNumber,
    });

    const entry = clubMeta.get(clubKey) ?? {
      name: clubName,
      leagueSlotKey,
      overalls: [],
    };
    entry.overalls.push(overall ?? Math.round(((synthesized.hidden.ca - 45) / 155) * 59 + 40));
    clubMeta.set(clubKey, entry);
  }

  if (womenRowsSkipped > 0) {
    warnings.push(
      `Skipped ${womenRowsSkipped} women's football row(s) to keep men's 1st & 2nd division squads cleanly separated.`,
    );
  }

  if (players.length === 0) {
    return {
      pack: null,
      errors: ['No valid player rows could be imported from the CSV.'],
      warnings,
      stats: { clubsParsed: 0, playersParsed: 0, rowsSkipped },
    };
  }

  const usedShortNames = new Set<string>();
  const clubs: FmPackClub[] = Array.from(clubMeta.values()).map((c) => {
    const sorted = [...c.overalls].sort((a, b) => b - a);
    const sample = sorted.slice(0, 14);
    const avgOverall = sample.reduce((s, n) => s + n, 0) / sample.length;
    const reputation = Math.round(Math.max(4300, Math.min(9200, avgOverall * 105 - 400)));
    return {
      leagueSlotKey: c.leagueSlotKey,
      name: c.name,
      shortName: deriveClubShortName(c.name, usedShortNames),
      reputation,
    };
  });

  return {
    pack: {
      schemaVersion: 'fm-pack-v1',
      name: packName.trim() || 'Imported EA FC Pack',
      seasonYear,
      source: 'eafc-csv',
      clubs,
      players,
    },
    errors: [],
    warnings,
    stats: {
      clubsParsed: clubs.length,
      playersParsed: players.length,
      rowsSkipped,
    },
  };
}
