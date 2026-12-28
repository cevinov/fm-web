import type {
  ActiveLoan,
  AgreedPlayingTime,
  AwardRecord,
  AwardType,
  BoardExpectation,
  BoardExpectationStatus,
  BoardRequest,
  BoardRequestStatus,
  BoardRequestType,
  Club,
  ClubDelegationSettings,
  ClubFacilities,
  ClubStaffSummary,
  ClubTrainingPlan,
  CoachingCategory,
  CompetitionKind,
  ContractNegotiation,
  ContractNegotiationStatus,
  ContractNegotiationType,
  ContractTermsProposal,
  CupCompetition,
  CupTie,
  DevelopmentLogEntry,
  DynamicsEvent,
  DynamicsEventType,
  EuropeanQualificationZone,
  EuropeanStandingRow,
  FinanceCategory,
  FinanceLedgerEntry,
  Fixture,
  InboxCategory,
  InboxMessage,
  InstallmentSchedule,
  InternationalCapRecord,
  InternationalTournamentSummary,
  JobInterviewQuestion,
  JobVacancy,
  JobVacancyStatus,
  KnockSeverity,
  League,
  ManagerHistoryEntry,
  ManagerHistoryReason,
  Nation,
  NegotiationLogEntry,
  PendingTransfer,
  PendingTransferLoanTerms,
  Player,
  PlayerCareerStats,
  PlayerConcern,
  PlayerConcernSeverity,
  PlayerConcernStatus,
  PlayerConcernType,
  PlayerFocusArea,
  PlayerGkAttrs,
  PlayerHiddenAttrs,
  PlayerLoanInfo,
  PlayerMentalAttrs,
  PlayerPhysicalAttrs,
  PlayerPromise,
  PlayerPromiseStatus,
  PlayerPromiseType,
  PlayerSeasonStats,
  PlayerTechnicalAttrs,
  PlayerTrainingFocus,
  PositionCode,
  PreferredFoot,
  PressConference,
  PressConferenceKind,
  PressConferenceStatus,
  PressQuestion,
  ScoutingAssignment,
  ScoutingAssignmentStatus,
  ScoutingKnowledgeEntry,
  ScoutingTargetType,
  ShortlistEntry,
  SquadTier,
  StaffAttributes,
  StaffCoachingAssignment,
  StaffProfile,
  StaffRole,
  Tactic,
  TrainingFocus,
  TrainingIntensity,
  TransferBonusTerms,
  TransferClause,
  TransferHistoryEntry,
  TransferHistoryType,
  TransferInstallmentTerms,
  TransferOffer,
  TransferOfferStatus,
  TransferOfferType,
  TransferStatus,
  TrophyRecord,
  U21Fixture,
  YouthIntakeCandidate,
  YouthIntakeStatus,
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
  transferStatus?: TransferStatus;
  askingPriceUsd?: number | null;
  sellOnClubId?: string | null;
  loanInfo?: PlayerLoanInfo | null;
  squadTier?: SquadTier;
  isYouthContract?: boolean;
  devXp?: number;
  restDaysRemaining?: number;
  lightRehab?: boolean;
  playThroughKnock?: boolean;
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
  related_offer_id?: string | null;
}

export interface TransferOfferRowRecord {
  id: string;
  from_club_id: string;
  to_club_id: string;
  player_id: string;
  offer_type: string;
  upfront_fee_usd: number;
  installments_json: string;
  bonuses_json: string;
  sell_on_pct: number;
  loan_wage_split_pct: number | null;
  monthly_loan_fee_usd: number | null;
  optional_buy_fee_usd: number | null;
  mandatory_buy_fee_usd: number | null;
  loan_end_date: string | null;
  status: string;
  round: number;
  patience: number;
  last_actor: string;
  negotiation_log_json: string;
  asking_price_usd: number | null;
  expires_date: string;
  created_date: string;
  updated_at: number;
}

export interface ContractNegotiationRowRecord {
  id: string;
  player_id: string;
  club_id: string;
  linked_offer_id: string | null;
  negotiation_type: string;
  status: string;
  round: number;
  patience: number;
  current_demand_json: string;
  last_offer_json: string | null;
  negotiation_log_json: string;
  created_date: string;
  updated_at: number;
}

export interface ActiveLoanRowRecord {
  id: string;
  player_id: string;
  parent_club_id: string;
  borrowing_club_id: string;
  start_date: string;
  end_date: string;
  wage_split_pct: number;
  monthly_fee_usd: number;
  optional_buy_fee_usd: number | null;
  mandatory_buy_fee_usd: number | null;
  recallable: number | null;
  pre_agreed_contract_json: string | null;
  status: string;
}

export interface PendingTransferRowRecord {
  id: string;
  player_id: string;
  from_club_id: string;
  to_club_id: string;
  transfer_type: string;
  effective_date: string;
  fee_usd: number;
  installment_amount_usd: number;
  installment_months: number;
  bonuses_json: string;
  sell_on_pct: number;
  contract_terms_json: string | null;
  loan_terms_json: string | null;
  status: string;
}

export interface InstallmentScheduleRowRecord {
  id: string;
  from_club_id: string;
  to_club_id: string;
  player_id: string;
  monthly_amount_usd: number;
  remaining_months: number;
  next_due_date: string;
}

export interface TransferClauseRowRecord {
  id: string;
  from_club_id: string;
  to_club_id: string;
  player_id: string;
  clause_type: string;
  threshold: number;
  current_progress: number;
  payout_usd: number;
  status: string;
}

export interface TransferHistoryRowRecord {
  id: string;
  season_year: number;
  date: string;
  player_id: string;
  player_name: string;
  from_club_id: string;
  from_club_name: string;
  to_club_id: string;
  to_club_name: string;
  transfer_type: string;
  fee_usd: number;
}

export interface ShortlistRowRecord {
  club_id: string;
  player_id: string;
  added_date: string;
}

export interface FinanceLedgerRowRecord {
  id: string;
  club_id: string;
  season_year: number;
  month: string;
  date: string;
  category: string;
  amount_usd: number;
  description: string;
}

export interface BoardExpectationRowRecord {
  id: string;
  club_id: string;
  season_year: number;
  competition_id: string;
  expectation_type: string;
  target_value: string;
  target_max_position: number | null;
  importance: string;
  board_confidence: number;
  status: string;
  updated_at: number;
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
  if (p.transferStatus !== undefined) extras.transferStatus = p.transferStatus;
  if (p.askingPriceUsd !== undefined) extras.askingPriceUsd = p.askingPriceUsd;
  if (p.sellOnClubId !== undefined) extras.sellOnClubId = p.sellOnClubId;
  if (p.loanInfo !== undefined) extras.loanInfo = p.loanInfo;
  if (p.squadTier !== undefined) extras.squadTier = p.squadTier;
  if (p.isYouthContract !== undefined) extras.isYouthContract = p.isYouthContract;
  if (p.devXp !== undefined) extras.devXp = p.devXp;
  if (p.restDaysRemaining !== undefined) extras.restDaysRemaining = p.restDaysRemaining;
  if (p.lightRehab !== undefined) extras.lightRehab = p.lightRehab;
  if (p.playThroughKnock !== undefined) extras.playThroughKnock = p.playThroughKnock;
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
    tier: r.tier,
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
    ...(r.related_offer_id !== null && r.related_offer_id !== undefined
      ? { relatedOfferId: r.related_offer_id }
      : {}),
  };
}

export function mapTransferOfferRow(r: TransferOfferRowRecord): TransferOffer {
  const parsedInstallments = JSON.parse(r.installments_json) as unknown;
  const installments: TransferInstallmentTerms | null =
    parsedInstallments !== null &&
    typeof parsedInstallments === 'object' &&
    'amountUsd' in parsedInstallments &&
    'months' in parsedInstallments
      ? (parsedInstallments as TransferInstallmentTerms)
      : null;

  return {
    id: r.id,
    fromClubId: r.from_club_id,
    toClubId: r.to_club_id,
    playerId: r.player_id,
    offerType: r.offer_type as TransferOfferType,
    upfrontFeeUsd: r.upfront_fee_usd,
    installments,
    bonuses: JSON.parse(r.bonuses_json) as TransferBonusTerms,
    sellOnPct: r.sell_on_pct,
    loanWageSplitPct: r.loan_wage_split_pct,
    monthlyLoanFeeUsd: r.monthly_loan_fee_usd,
    optionalBuyFeeUsd: r.optional_buy_fee_usd,
    mandatoryBuyFeeUsd: r.mandatory_buy_fee_usd,
    loanEndDate: r.loan_end_date,
    status: r.status as TransferOfferStatus,
    round: r.round,
    patience: r.patience,
    lastActor: r.last_actor as 'USER' | 'AI',
    negotiationLog: JSON.parse(r.negotiation_log_json) as NegotiationLogEntry[],
    askingPriceUsd: r.asking_price_usd,
    expiresDate: r.expires_date,
    createdDate: r.created_date,
    ...(r.updated_at > 0 ? { updatedAt: r.updated_at } : {}),
  };
}

export function mapContractNegotiationRow(r: ContractNegotiationRowRecord): ContractNegotiation {
  return {
    id: r.id,
    playerId: r.player_id,
    clubId: r.club_id,
    linkedOfferId: r.linked_offer_id,
    negotiationType: r.negotiation_type as ContractNegotiationType,
    status: r.status as ContractNegotiationStatus,
    round: r.round,
    patience: r.patience,
    currentDemand: JSON.parse(r.current_demand_json) as ContractTermsProposal,
    lastOffer: r.last_offer_json !== null ? (JSON.parse(r.last_offer_json) as ContractTermsProposal) : null,
    negotiationLog: JSON.parse(r.negotiation_log_json) as NegotiationLogEntry[],
    createdDate: r.created_date,
    ...(r.updated_at > 0 ? { updatedAt: r.updated_at } : {}),
  };
}

export function mapActiveLoanRow(r: ActiveLoanRowRecord): ActiveLoan {
  return {
    id: r.id,
    playerId: r.player_id,
    parentClubId: r.parent_club_id,
    borrowingClubId: r.borrowing_club_id,
    startDate: r.start_date,
    endDate: r.end_date,
    wageSplitPct: r.wage_split_pct,
    monthlyFeeUsd: r.monthly_fee_usd,
    optionalBuyFeeUsd: r.optional_buy_fee_usd,
    mandatoryBuyFeeUsd: r.mandatory_buy_fee_usd,
    ...(r.recallable !== null ? { recallable: r.recallable === 1 } : {}),
    preAgreedContract:
      r.pre_agreed_contract_json !== null
        ? (JSON.parse(r.pre_agreed_contract_json) as ContractTermsProposal)
        : null,
    status: r.status as ActiveLoan['status'],
  };
}

export function mapPendingTransferRow(r: PendingTransferRowRecord): PendingTransfer {
  return {
    id: r.id,
    playerId: r.player_id,
    fromClubId: r.from_club_id,
    toClubId: r.to_club_id,
    transferType: r.transfer_type as PendingTransfer['transferType'],
    effectiveDate: r.effective_date,
    feeUsd: r.fee_usd,
    installmentAmountUsd: r.installment_amount_usd,
    installmentMonths: r.installment_months as PendingTransfer['installmentMonths'],
    bonuses: JSON.parse(r.bonuses_json) as TransferBonusTerms,
    sellOnPct: r.sell_on_pct,
    contractTerms:
      r.contract_terms_json !== null
        ? (JSON.parse(r.contract_terms_json) as ContractTermsProposal)
        : null,
    loanTerms:
      r.loan_terms_json !== null
        ? (JSON.parse(r.loan_terms_json) as PendingTransferLoanTerms)
        : null,
    status: r.status as PendingTransfer['status'],
  };
}

export function mapInstallmentScheduleRow(r: InstallmentScheduleRowRecord): InstallmentSchedule {
  return {
    id: r.id,
    fromClubId: r.from_club_id,
    toClubId: r.to_club_id,
    playerId: r.player_id,
    monthlyAmountUsd: r.monthly_amount_usd,
    remainingMonths: r.remaining_months,
    nextDueDate: r.next_due_date,
  };
}

export function mapTransferClauseRow(r: TransferClauseRowRecord): TransferClause {
  return {
    id: r.id,
    fromClubId: r.from_club_id,
    toClubId: r.to_club_id,
    playerId: r.player_id,
    clauseType: r.clause_type as TransferClause['clauseType'],
    threshold: r.threshold,
    currentProgress: r.current_progress,
    payoutUsd: r.payout_usd,
    status: r.status as TransferClause['status'],
  };
}

export function mapTransferHistoryRow(r: TransferHistoryRowRecord): TransferHistoryEntry {
  return {
    id: r.id,
    seasonYear: r.season_year,
    date: r.date,
    playerId: r.player_id,
    playerName: r.player_name,
    fromClubId: r.from_club_id,
    fromClubName: r.from_club_name,
    toClubId: r.to_club_id,
    toClubName: r.to_club_name,
    transferType: r.transfer_type as TransferHistoryType,
    feeUsd: r.fee_usd,
  };
}

export function mapShortlistRow(r: ShortlistRowRecord): ShortlistEntry {
  return {
    clubId: r.club_id,
    playerId: r.player_id,
    addedDate: r.added_date,
  };
}

export function mapFinanceLedgerRow(r: FinanceLedgerRowRecord): FinanceLedgerEntry {
  return {
    id: r.id,
    clubId: r.club_id,
    seasonYear: r.season_year,
    month: r.month,
    date: r.date,
    category: r.category as FinanceCategory,
    amountUsd: r.amount_usd,
    description: r.description,
  };
}

export function mapBoardExpectationRow(r: BoardExpectationRowRecord): BoardExpectation {
  return {
    id: r.id,
    clubId: r.club_id,
    seasonYear: r.season_year,
    competitionId: r.competition_id,
    expectationType: r.expectation_type,
    targetValue: r.target_value,
    ...(r.target_max_position !== null ? { targetMaxPosition: r.target_max_position } : {}),
    importance: r.importance as BoardExpectation['importance'],
    boardConfidence: r.board_confidence,
    status: r.status as BoardExpectationStatus,
    ...(r.updated_at > 0 ? { updatedAt: r.updated_at } : {}),
  };
}

export interface ScoutingAssignmentRowRecord {
  id: string;
  club_id: string;
  scout_staff_id: string;
  target_type: string;
  target_id: string;
  focus_position: string | null;
  focus_max_age: number | null;
  knowledge_pct: number;
  report_json: string | null;
  status: string;
  started_date: string;
  updated_at: number;
}

export interface ScoutingKnowledgeRowRecord {
  club_id: string;
  player_id: string;
  knowledge_pct: number;
  updated_date: string;
}

export interface TrainingPlanRowRecord {
  club_id: string;
  focus: string;
  intensity: string;
  updated_date: string;
}

export interface PlayerTrainingFocusRowRecord {
  player_id: string;
  club_id: string;
  focus_area: string;
  target_position: string | null;
  updated_date: string;
}

export interface DevelopmentLogRowRecord {
  id: string;
  club_id: string;
  player_id: string;
  date: string;
  season_year: number;
  attribute_key: string;
  old_value: number;
  new_value: number;
  delta: number;
  reason: string;
}

export interface U21FixtureRowRecord {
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
}

export interface YouthIntakeRowRecord {
  id: string;
  club_id: string;
  season_year: number;
  intake_date: string;
  player_json: string;
  status: string;
}

export interface StaffCoachingAssignmentRowRecord {
  club_id: string;
  staff_id: string;
  category: string;
}

export interface ClubDelegationRowRecord {
  club_id: string;
  delegate_training: number;
  delegate_scouting: number;
  delegate_u21: number;
  delegate_press?: number | null;
}

export interface PlayerPromiseRowRecord {
  id: string;
  club_id: string;
  player_id: string;
  promise_type: string;
  description: string;
  target_date: string;
  status: string;
  created_date: string;
  updated_at: number;
}

export interface PlayerConcernRowRecord {
  id: string;
  club_id: string;
  player_id: string;
  concern_type: string;
  severity: string;
  summary: string;
  created_date: string;
  status: string;
  last_chat_date: string | null;
  updated_at: number;
}

export interface DynamicsLogRowRecord {
  id: string;
  club_id: string;
  date: string;
  event_type: string;
  actor_id: string | null;
  summary: string;
  morale_delta: number;
  atmosphere_delta: number;
}

export interface PressConferenceRowRecord {
  id: string;
  club_id: string;
  fixture_id: string;
  kind: string;
  status: string;
  questions_json: string;
  answers_json: string;
  delegated: number;
  summary: string | null;
  created_date: string;
  completed_date: string | null;
}

export interface BoardRequestRowRecord {
  id: string;
  club_id: string;
  request_type: string;
  status: string;
  cost_usd: number;
  amount_usd: number | null;
  payload_json: string | null;
  rationale: string;
  response_message: string;
  persuaded: number;
  requested_date: string;
  target_date: string | null;
  completed_date: string | null;
}

export interface JobVacancyRowRecord {
  id: string;
  club_id: string;
  league_id: string;
  tier: number;
  min_reputation: number;
  reason: string;
  posted_date: string;
  status: string;
  interview_json: string | null;
  offer_date: string | null;
  offer_expires_date: string | null;
}

export interface ManagerHistoryRowRecord {
  id: string;
  club_id: string;
  club_name: string;
  league_id: string;
  start_date: string;
  end_date: string | null;
  reason: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
}

export function mapScoutingAssignmentRow(r: ScoutingAssignmentRowRecord): ScoutingAssignment {
  return {
    id: r.id,
    clubId: r.club_id,
    scoutStaffId: r.scout_staff_id,
    targetType: r.target_type as ScoutingTargetType,
    targetId: r.target_id,
    ...(r.focus_position !== null ? { focusPosition: r.focus_position as PositionCode } : {}),
    ...(r.focus_max_age !== null ? { focusMaxAge: r.focus_max_age } : {}),
    knowledgePct: r.knowledge_pct,
    ...(r.report_json !== null ? { reportJson: r.report_json } : {}),
    status: r.status as ScoutingAssignmentStatus,
    startedDate: r.started_date,
    ...(r.updated_at > 0 ? { updatedAt: r.updated_at } : {}),
  };
}

export function mapScoutingKnowledgeRow(r: ScoutingKnowledgeRowRecord): ScoutingKnowledgeEntry {
  return {
    clubId: r.club_id,
    playerId: r.player_id,
    knowledgePct: r.knowledge_pct,
    updatedDate: r.updated_date,
  };
}

export function mapTrainingPlanRow(r: TrainingPlanRowRecord): ClubTrainingPlan {
  return {
    clubId: r.club_id,
    focus: r.focus as TrainingFocus,
    intensity: r.intensity as TrainingIntensity,
    updatedDate: r.updated_date,
  };
}

export function mapPlayerTrainingFocusRow(r: PlayerTrainingFocusRowRecord): PlayerTrainingFocus {
  return {
    playerId: r.player_id,
    clubId: r.club_id,
    focusArea: r.focus_area as PlayerFocusArea,
    ...(r.target_position !== null ? { targetPosition: r.target_position as PositionCode } : {}),
    updatedDate: r.updated_date,
  };
}

export function mapDevelopmentLogRow(r: DevelopmentLogRowRecord): DevelopmentLogEntry {
  return {
    id: r.id,
    clubId: r.club_id,
    playerId: r.player_id,
    date: r.date,
    seasonYear: r.season_year,
    attributeKey: r.attribute_key,
    oldValue: r.old_value,
    newValue: r.new_value,
    delta: r.delta,
    reason: r.reason,
  };
}

export function mapU21FixtureRow(r: U21FixtureRowRecord): U21Fixture {
  return {
    id: r.id,
    leagueId: r.league_id,
    seasonYear: r.season_year,
    round: r.round,
    date: r.date,
    homeClubId: r.home_club_id,
    awayClubId: r.away_club_id,
    status: r.status as U21Fixture['status'],
    homeGoals: r.home_goals,
    awayGoals: r.away_goals,
  };
}

export function mapYouthIntakeRow(r: YouthIntakeRowRecord): YouthIntakeCandidate {
  return {
    id: r.id,
    clubId: r.club_id,
    seasonYear: r.season_year,
    intakeDate: r.intake_date,
    player: JSON.parse(r.player_json) as Player,
    status: r.status as YouthIntakeStatus,
  };
}

export function mapStaffCoachingAssignmentRow(
  r: StaffCoachingAssignmentRowRecord,
): StaffCoachingAssignment {
  return {
    clubId: r.club_id,
    staffId: r.staff_id,
    category: r.category as CoachingCategory,
  };
}

export function mapClubDelegationRow(r: ClubDelegationRowRecord): ClubDelegationSettings {
  return {
    clubId: r.club_id,
    delegateTraining: r.delegate_training === 1,
    delegateScouting: r.delegate_scouting === 1,
    delegateU21: r.delegate_u21 === 1,
    ...(r.delegate_press === 1 ? { delegatePress: true } : {}),
  };
}

export function mapPlayerPromiseRow(r: PlayerPromiseRowRecord): PlayerPromise {
  return {
    id: r.id,
    clubId: r.club_id,
    playerId: r.player_id,
    promiseType: r.promise_type as PlayerPromiseType,
    description: r.description,
    targetDate: r.target_date,
    status: r.status as PlayerPromiseStatus,
    createdDate: r.created_date,
    ...(r.updated_at > 0 ? { updatedAt: r.updated_at } : {}),
  };
}

export function mapPlayerConcernRow(r: PlayerConcernRowRecord): PlayerConcern {
  return {
    id: r.id,
    clubId: r.club_id,
    playerId: r.player_id,
    concernType: r.concern_type as PlayerConcernType,
    severity: r.severity as PlayerConcernSeverity,
    summary: r.summary,
    createdDate: r.created_date,
    status: r.status as PlayerConcernStatus,
    lastChatDate: r.last_chat_date,
    ...(r.updated_at > 0 ? { updatedAt: r.updated_at } : {}),
  };
}

export function mapDynamicsLogRow(r: DynamicsLogRowRecord): DynamicsEvent {
  return {
    id: r.id,
    clubId: r.club_id,
    date: r.date,
    eventType: r.event_type as DynamicsEventType,
    actorId: r.actor_id,
    summary: r.summary,
    moraleDelta: r.morale_delta,
    atmosphereDelta: r.atmosphere_delta,
  };
}

export function mapPressConferenceRow(r: PressConferenceRowRecord): PressConference {
  return {
    id: r.id,
    clubId: r.club_id,
    fixtureId: r.fixture_id,
    kind: r.kind as PressConferenceKind,
    status: r.status as PressConferenceStatus,
    questions: JSON.parse(r.questions_json) as PressQuestion[],
    answers: JSON.parse(r.answers_json) as Record<string, string>,
    delegated: r.delegated === 1,
    summary: r.summary,
    createdDate: r.created_date,
    completedDate: r.completed_date,
  };
}

export function mapBoardRequestRow(r: BoardRequestRowRecord): BoardRequest {
  return {
    id: r.id,
    clubId: r.club_id,
    requestType: r.request_type as BoardRequestType,
    status: r.status as BoardRequestStatus,
    costUsd: r.cost_usd,
    amountUsd: r.amount_usd,
    payloadJson: r.payload_json,
    rationale: r.rationale,
    responseMessage: r.response_message,
    persuaded: r.persuaded === 1,
    requestedDate: r.requested_date,
    targetDate: r.target_date,
    completedDate: r.completed_date,
  };
}

export function serializeJobInterviewJson(
  questions?: JobInterviewQuestion[],
  score?: number | null,
): string | null {
  if (questions === undefined && (score === undefined || score === null)) {
    return null;
  }
  return JSON.stringify({
    ...(questions !== undefined ? { questions } : {}),
    ...(score !== undefined ? { score } : {}),
  });
}

export function mapJobVacancyRow(r: JobVacancyRowRecord): JobVacancy {
  let interviewQuestions: JobInterviewQuestion[] | undefined;
  let interviewScore: number | null = null;
  if (r.interview_json) {
    try {
      const parsed = JSON.parse(r.interview_json) as {
        questions?: JobInterviewQuestion[];
        score?: number | null;
      };
      if (Array.isArray(parsed.questions)) {
        interviewQuestions = parsed.questions;
      }
      if (typeof parsed.score === 'number') {
        interviewScore = parsed.score;
      }
    } catch {
      // Leave interview fields empty if malformed
    }
  }
  return {
    id: r.id,
    clubId: r.club_id,
    leagueId: r.league_id,
    tier: r.tier,
    minReputation: r.min_reputation,
    reason: r.reason,
    postedDate: r.posted_date,
    status: r.status as JobVacancyStatus,
    ...(interviewQuestions !== undefined ? { interviewQuestions } : {}),
    interviewScore,
    offerDate: r.offer_date,
    offerExpiresDate: r.offer_expires_date,
  };
}

export function mapManagerHistoryRow(r: ManagerHistoryRowRecord): ManagerHistoryEntry {
  return {
    id: r.id,
    clubId: r.club_id,
    clubName: r.club_name,
    leagueId: r.league_id,
    startDate: r.start_date,
    endDate: r.end_date,
    reason: r.reason as ManagerHistoryReason,
    played: r.played,
    won: r.won,
    drawn: r.drawn,
    lost: r.lost,
  };
}

// Milestone 5 Row Records & Mappers

export interface CupCompetitionRowRecord {
  id: string;
  kind: string;
  name: string;
  nation_id: string | null;
  season_year: number;
  current_round: number;
  total_rounds: number;
  status: string;
  winner_club_id: string | null;
  runner_up_club_id: string | null;
}

export interface CupTieRowRecord {
  id: string;
  competition_id: string;
  kind: string;
  season_year: number;
  round_number: number;
  round_name: string;
  leg: number;
  date: string;
  home_club_id: string;
  away_club_id: string;
  status: string;
  home_goals: number | null;
  away_goals: number | null;
  extra_time: number | null;
  et_home_goals: number | null;
  et_away_goals: number | null;
  pen_home_goals: number | null;
  pen_away_goals: number | null;
  winner_club_id: string | null;
  prize_usd: number | null;
}

export interface EuropeanStandingRowRecord {
  competition_id: string;
  season_year: number;
  club_id: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goals_for: number;
  goals_against: number;
  goal_difference: number;
  points: number;
  qualified_zone: string;
}

export interface AwardHistoryRowRecord {
  id: string;
  season_year: number;
  competition_id: string;
  competition_name: string;
  award_type: string;
  winner_id: string;
  winner_name: string;
  club_id: string;
  club_name: string;
  stat_line: string;
}

export interface TrophyRowRecord {
  id: string;
  club_id: string;
  manager_name: string;
  competition_id: string;
  competition_name: string;
  kind: string;
  season_year: number;
  date: string;
}

export interface InternationalStatRowRecord {
  player_id: string;
  caps: number;
  goals: number;
  last_called_up_date: string | null;
}

export interface InternationalTournamentRowRecord {
  id: string;
  season_year: number;
  name: string;
  winner_nation: string;
  runner_up_nation: string;
  golden_boot_player_name: string;
  golden_boot_goals: number;
  summary: string;
  date: string;
}

export function mapCupCompetitionRow(r: CupCompetitionRowRecord): CupCompetition {
  return {
    id: r.id,
    kind: r.kind as CompetitionKind,
    name: r.name,
    ...(r.nation_id !== null ? { nationId: r.nation_id } : {}),
    seasonYear: r.season_year,
    currentRound: r.current_round,
    totalRounds: r.total_rounds,
    status: r.status as CupCompetition['status'],
    ...(r.winner_club_id !== null ? { winnerClubId: r.winner_club_id } : {}),
    ...(r.runner_up_club_id !== null ? { runnerUpClubId: r.runner_up_club_id } : {}),
  };
}

export function mapCupTieRow(r: CupTieRowRecord): CupTie {
  return {
    id: r.id,
    competitionId: r.competition_id,
    kind: r.kind as CompetitionKind,
    seasonYear: r.season_year,
    roundNumber: r.round_number,
    roundName: r.round_name,
    leg: (r.leg === 2 ? 2 : 1) as 1 | 2,
    date: r.date,
    homeClubId: r.home_club_id,
    awayClubId: r.away_club_id,
    status: r.status as CupTie['status'],
    ...(r.home_goals !== null ? { homeGoals: r.home_goals } : {}),
    ...(r.away_goals !== null ? { awayGoals: r.away_goals } : {}),
    ...(r.extra_time !== null ? { extraTime: r.extra_time === 1 } : {}),
    ...(r.et_home_goals !== null ? { etHomeGoals: r.et_home_goals } : {}),
    ...(r.et_away_goals !== null ? { etAwayGoals: r.et_away_goals } : {}),
    ...(r.pen_home_goals !== null ? { penHomeGoals: r.pen_home_goals } : {}),
    ...(r.pen_away_goals !== null ? { penAwayGoals: r.pen_away_goals } : {}),
    ...(r.winner_club_id !== null ? { winnerClubId: r.winner_club_id } : {}),
    ...(r.prize_usd !== null ? { prizeUsd: r.prize_usd } : {}),
  };
}

export function mapEuropeanStandingRow(r: EuropeanStandingRowRecord): EuropeanStandingRow {
  return {
    competitionId: r.competition_id,
    seasonYear: r.season_year,
    clubId: r.club_id,
    played: r.played,
    won: r.won,
    drawn: r.drawn,
    lost: r.lost,
    goalsFor: r.goals_for,
    goalsAgainst: r.goals_against,
    goalDifference: r.goal_difference,
    points: r.points,
    qualifiedZone: r.qualified_zone as EuropeanQualificationZone,
  };
}

export function mapAwardHistoryRow(r: AwardHistoryRowRecord): AwardRecord {
  return {
    id: r.id,
    seasonYear: r.season_year,
    competitionId: r.competition_id,
    competitionName: r.competition_name,
    awardType: r.award_type as AwardType,
    winnerId: r.winner_id,
    winnerName: r.winner_name,
    clubId: r.club_id,
    clubName: r.club_name,
    statLine: r.stat_line,
  };
}

export function mapTrophyRow(r: TrophyRowRecord): TrophyRecord {
  return {
    id: r.id,
    clubId: r.club_id,
    managerName: r.manager_name,
    competitionId: r.competition_id,
    competitionName: r.competition_name,
    kind: r.kind as TrophyRecord['kind'],
    seasonYear: r.season_year,
    date: r.date,
  };
}

export function mapInternationalStatRow(r: InternationalStatRowRecord): InternationalCapRecord {
  return {
    playerId: r.player_id,
    caps: r.caps,
    goals: r.goals,
    ...(r.last_called_up_date !== null ? { lastCalledUpDate: r.last_called_up_date } : {}),
  };
}

export function mapInternationalTournamentRow(
  r: InternationalTournamentRowRecord,
): InternationalTournamentSummary {
  return {
    id: r.id,
    seasonYear: r.season_year,
    name: r.name,
    winnerNation: r.winner_nation,
    runnerUpNation: r.runner_up_nation,
    goldenBootPlayerName: r.golden_boot_player_name,
    goldenBootGoals: r.golden_boot_goals,
    summary: r.summary,
    date: r.date,
  };
}
