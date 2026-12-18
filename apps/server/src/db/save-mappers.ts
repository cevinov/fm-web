import type {
  AgreedPlayingTime,
  Club,
  ClubFacilities,
  ClubStaffSummary,
  Fixture,
  InboxCategory,
  InboxMessage,
  KnockSeverity,
  League,
  Nation,
  Player,
  PlayerCareerStats,
  PlayerGkAttrs,
  PlayerHiddenAttrs,
  PlayerMentalAttrs,
  PlayerPhysicalAttrs,
  PlayerSeasonStats,
  PlayerTechnicalAttrs,
  PositionCode,
  PreferredFoot,
  StaffAttributes,
  StaffProfile,
  StaffRole,
  Tactic,
} from '@fm-web/engine';

export interface PlayerExtras {
  recentRatings?: number[];
  happiness?: number;
  concerns?: string[];
  internationalCaps?: number;
  internationalGoals?: number;
  releaseClauseUsd?: number | null;
  sellOnPct?: number;
  appearanceBonusUsd?: number;
  goalBonusUsd?: number;
  cleanSheetBonusUsd?: number;
  careerStats?: PlayerCareerStats;
}

export interface PlayerAttrsPayload {
  technical: PlayerTechnicalAttrs;
  mental: PlayerMentalAttrs;
  physical: PlayerPhysicalAttrs;
  goalkeeping: PlayerGkAttrs;
  hidden: PlayerHiddenAttrs;
}

export interface NationRowRecord {
  id: string;
  code: string;
  name: string;
  reputation: number | null;
}

export interface LeagueRowRecord {
  id: string;
  slot_key: string;
  nation_id: string;
  name: string;
  tier: number;
  team_count: number;
  promotion_spots: number;
  promotion_playoff_spots: number;
  relegation_spots: number;
  relegation_playoff_spots: number;
  reputation: number;
}

export interface ClubRowRecord {
  id: string;
  slot_key: string;
  name: string;
  short_name: string;
  nation_id: string;
  league_id: string;
  is_outer_world: number;
  primary_color: string;
  secondary_color: string;
  reputation: number;
  stadium_name: string;
  stadium_capacity: number;
  balance_usd: number;
  transfer_budget_usd: number;
  wage_budget_weekly_usd: number;
  facilities_json: string;
  staff_summary_json: string;
  tactical_cohesion: number | null;
  rival_club_ids_json: string | null;
  board_confidence: number | null;
}

export interface PlayerRowRecord {
  id: string;
  club_id: string;
  name: string;
  short_name: string;
  nationality: string;
  age: number;
  date_of_birth: string;
  preferred_foot: string;
  primary_position: string;
  positions_json: string;
  attributes_json: string;
  condition: number;
  sharpness: number;
  fatigue: number;
  morale: number;
  form: number;
  knock_severity: number;
  injury_days_remaining: number;
  injury_type: string | null;
  suspended_matches: number;
  shirt_number: number;
  market_value_usd: number;
  wage: number;
  contract_expiry: string;
  agreed_playing_time: string;
  season_stats_json: string;
  extras_json: string;
}

export interface StaffRowRecord {
  id: string;
  club_id: string;
  name: string;
  nationality: string;
  age: number;
  role: string;
  attributes_json: string;
  wage_weekly_usd: number;
  contract_expiry: string;
  reputation: number | null;
}

export interface TacticRowRecord {
  tactic_key: string;
  id: string;
  club_id: string;
  name: string;
  formation: string;
  mentality: string;
  instructions_json: string;
  slots_json: string;
  bench_ids_json: string;
  familiarity: number;
}

export interface FixtureRowRecord {
  id: string;
  league_id: string;
  season_year: number;
  round: number;
  date: string;
  home_club_id: string;
  away_club_id: string;
  status: string;
  home_goals: number | null;
  away_goals: number | null;
  is_derby: number | null;
  attendance: number | null;
}

export interface InboxRowRecord {
  id: string;
  date: string;
  category: string;
  subject: string;
  body: string;
  sender: string;
  read: number;
  mandatory_action: number | null;
  related_fixture_id: string | null;
  related_club_id: string | null;
  related_player_id: string | null;
}

export function serializePlayerExtras(p: Player): string {
  const extras: PlayerExtras = {};
  if (p.recentRatings !== undefined) extras.recentRatings = p.recentRatings;
  if (p.happiness !== undefined) extras.happiness = p.happiness;
  if (p.concerns !== undefined) extras.concerns = p.concerns;
  if (p.internationalCaps !== undefined) extras.internationalCaps = p.internationalCaps;
  if (p.internationalGoals !== undefined) extras.internationalGoals = p.internationalGoals;
  if (p.releaseClauseUsd !== undefined) extras.releaseClauseUsd = p.releaseClauseUsd;
  if (p.sellOnPct !== undefined) extras.sellOnPct = p.sellOnPct;
  if (p.appearanceBonusUsd !== undefined) extras.appearanceBonusUsd = p.appearanceBonusUsd;
  if (p.goalBonusUsd !== undefined) extras.goalBonusUsd = p.goalBonusUsd;
  if (p.cleanSheetBonusUsd !== undefined) extras.cleanSheetBonusUsd = p.cleanSheetBonusUsd;
  if (p.careerStats !== undefined) extras.careerStats = p.careerStats;
  return JSON.stringify(extras);
}

export function serializePlayerAttributes(p: Player): string {
  const attrsPayload: PlayerAttrsPayload = {
    technical: p.technical,
    mental: p.mental,
    physical: p.physical,
    goalkeeping: p.goalkeeping,
    hidden: p.hidden,
  };
  return JSON.stringify(attrsPayload);
}

export function mapNationRow(r: NationRowRecord): Nation {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    ...(r.reputation !== null ? { reputation: r.reputation } : {}),
  };
}

export function mapLeagueRow(r: LeagueRowRecord): League {
  return {
    id: r.id,
    slotKey: r.slot_key,
    nationId: r.nation_id,
    name: r.name,
    tier: r.tier as 1 | 2,
    teamCount: r.team_count,
    promotionSpots: r.promotion_spots,
    promotionPlayoffSpots: r.promotion_playoff_spots,
    relegationSpots: r.relegation_spots,
    relegationPlayoffSpots: r.relegation_playoff_spots,
    reputation: r.reputation,
  };
}

export function mapClubRow(r: ClubRowRecord): Club {
  return {
    id: r.id,
    slotKey: r.slot_key,
    name: r.name,
    shortName: r.short_name,
    nationId: r.nation_id,
    leagueId: r.league_id,
    isOuterWorld: r.is_outer_world === 1,
    primaryColor: r.primary_color,
    secondaryColor: r.secondary_color,
    reputation: r.reputation,
    stadiumName: r.stadium_name,
    stadiumCapacity: r.stadium_capacity,
    balanceUsd: r.balance_usd,
    transferBudgetUsd: r.transfer_budget_usd,
    wageBudgetWeeklyUsd: r.wage_budget_weekly_usd,
    facilities: JSON.parse(r.facilities_json) as ClubFacilities,
    staffSummary: JSON.parse(r.staff_summary_json) as ClubStaffSummary,
    ...(r.tactical_cohesion !== null ? { tacticalCohesion: r.tactical_cohesion } : {}),
    ...(r.rival_club_ids_json !== null
      ? { rivalClubIds: JSON.parse(r.rival_club_ids_json) as string[] }
      : {}),
    ...(r.board_confidence !== null ? { boardConfidence: r.board_confidence } : {}),
  };
}

export function mapPlayerRow(r: PlayerRowRecord): Player {
  const attrs = JSON.parse(r.attributes_json) as PlayerAttrsPayload;
  const extras = JSON.parse(r.extras_json) as PlayerExtras;
  return {
    id: r.id,
    clubId: r.club_id,
    name: r.name,
    shortName: r.short_name,
    nationality: r.nationality,
    age: r.age,
    dateOfBirth: r.date_of_birth,
    preferredFoot: r.preferred_foot as PreferredFoot,
    positions: JSON.parse(r.positions_json) as Record<PositionCode, number>,
    primaryPosition: r.primary_position as PositionCode,
    technical: attrs.technical,
    mental: attrs.mental,
    physical: attrs.physical,
    goalkeeping: attrs.goalkeeping,
    hidden: attrs.hidden,
    condition: r.condition,
    sharpness: r.sharpness,
    fatigue: r.fatigue,
    morale: r.morale,
    form: r.form,
    knockSeverity: r.knock_severity as KnockSeverity,
    injuryDaysRemaining: r.injury_days_remaining,
    injuryType: r.injury_type,
    suspendedMatches: r.suspended_matches,
    shirtNumber: r.shirt_number,
    marketValueUsd: r.market_value_usd,
    wageWeeklyUsd: r.wage,
    contractExpiry: r.contract_expiry,
    agreedPlayingTime: r.agreed_playing_time as AgreedPlayingTime,
    seasonStats: JSON.parse(r.season_stats_json) as PlayerSeasonStats,
    ...extras,
  };
}

export function mapStaffRow(r: StaffRowRecord): StaffProfile {
  return {
    id: r.id,
    clubId: r.club_id,
    name: r.name,
    nationality: r.nationality,
    age: r.age,
    role: r.role as StaffRole,
    attributes: JSON.parse(r.attributes_json) as StaffAttributes,
    wageWeeklyUsd: r.wage_weekly_usd,
    contractExpiry: r.contract_expiry,
    ...(r.reputation !== null ? { reputation: r.reputation } : {}),
  };
}

export function mapTacticRow(r: TacticRowRecord): Tactic {
  return {
    id: r.id,
    clubId: r.club_id,
    name: r.name,
    formation: r.formation as Tactic['formation'],
    mentality: r.mentality as Tactic['mentality'],
    instructions: JSON.parse(r.instructions_json) as Tactic['instructions'],
    slots: JSON.parse(r.slots_json) as Tactic['slots'],
    benchIds: JSON.parse(r.bench_ids_json) as string[],
    familiarity: r.familiarity,
  };
}

export function mapFixtureRow(r: FixtureRowRecord): Fixture {
  return {
    id: r.id,
    leagueId: r.league_id,
    seasonYear: r.season_year,
    round: r.round,
    date: r.date,
    homeClubId: r.home_club_id,
    awayClubId: r.away_club_id,
    status: r.status as Fixture['status'],
    homeGoals: r.home_goals,
    awayGoals: r.away_goals,
    ...(r.is_derby !== null ? { isDerby: r.is_derby === 1 } : {}),
    ...(r.attendance !== null ? { attendance: r.attendance } : {}),
  };
}

export function mapInboxRow(r: InboxRowRecord): InboxMessage {
  return {
    id: r.id,
    date: r.date,
    category: r.category as InboxCategory,
    subject: r.subject,
    body: r.body,
    sender: r.sender,
    read: r.read === 1,
    ...(r.mandatory_action !== null ? { mandatoryAction: r.mandatory_action === 1 } : {}),
    ...(r.related_fixture_id !== null ? { relatedFixtureId: r.related_fixture_id } : {}),
    ...(r.related_club_id !== null ? { relatedClubId: r.related_club_id } : {}),
    ...(r.related_player_id !== null ? { relatedPlayerId: r.related_player_id } : {}),
  };
}
