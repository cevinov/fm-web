import type {
  ActiveLoan,
  AgreedPlayingTime,
  AwardRecord,
  BoardEvaluationResult,
  BoardExpectation,
  BoardExpectationStatus,
  BoardRequest,
  BoardRequestType,
  Club,
  ClubDelegationSettings,
  ClubFinancesSummary,
  ClubTrainingPlan,
  CoachingCategory,
  CoachingMatrixEntry,
  ContractNegotiation,
  ContractNegotiationType,
  CupCompetition,
  CupTie,
  DayTickStopReason,
  DevelopmentLogEntry,
  DynamicsEvent,
  EuropeanStandingRow,
  FfpSummary,
  Fixture,
  HallOfFameSummary,
  HierarchyEntry,
  HierarchyTier,
  HolidayModeType,
  HolidayStopReason,
  InboxMessage,
  InstallmentSchedule,
  InternationalTournamentSummary,
  JobInterviewQuestion,
  JobVacancy,
  League,
  ManagerHistoryEntry,
  ManagerPerformanceState,
  MaskedPlayerView,
  MatchAnalyticsSummary,
  MatchCupOutcome,
  MatchReport,
  MedicalActionType,
  Nation,
  PendingTransfer,
  Player,
  PlayerChatOption,
  PlayerChatResult,
  PlayerChatTopic,
  PlayerComparisonResult,
  PlayerConcern,
  PlayerFocusArea,
  PlayerInjuryRiskReport,
  PlayerPromise,
  PlayerTrainingFocus,
  PlayerValuation,
  PositionCode,
  PressConference,
  PressResolutionResult,
  ScoutingAssignment,
  ScoutingTargetType,
  ShortlistEntry,
  SquadTier,
  StaffCoachingAssignment,
  StaffProfile,
  StaffRole,
  StandingRow,
  Tactic,
  TeamMeetingResult,
  TeamMeetingTone,
  TrainingFocus,
  TrainingIntensity,
  TransferBonusTerms,
  TransferClause,
  TransferHistoryEntry,
  TransferInstallmentTerms,
  TransferOffer,
  TransferOfferAction,
  TransferOfferType,
  TransferStatus,
  TransferWindowStatus,
  TrophyRecord,
  U21Fixture,
  YouthIntakeCandidate,
  YouthIntakeDecision,
  YouthIntakeStatus,
} from '@fm-web/engine';

export type ApiPlayerProfile = Player & {
  scouting?: MaskedPlayerView;
};

export interface AuthStatusResponse {
  needsSetup: boolean;
  authenticated: boolean;
  username: string | null;
  currency: 'USD';
  language: 'EN';
}

export interface AuthLoginResponse {
  authenticated: boolean;
  username: string;
  expiresAt: number;
}

export interface SaveSummary {
  id: string;
  name: string;
  managerName: string;
  userClubId: string;
  clubName: string;
  seasonYear: number;
  currentDate: string;
  packId: string | null;
  packName: string | null;
  createdAt: number;
  updatedAt: number;
  lastPlayedAt: number;
}

export interface CheckpointMeta {
  id: string;
  saveId: string;
  label: string;
  kind: 'manual' | 'autosave';
  createdAt: string;
  seq: number;
  sizeBytes: number;
}

export interface PackMeta {
  id: string;
  name: string;
  format: string;
  version: string;
  seasonYear: number;
  clubCount: number;
  playerCount: number;
  warningsCount: number;
  fileName: string;
  createdAt: number;
}

export interface PackUploadResponse {
  packId: string;
  pack: PackMeta;
  warnings: string[];
  stats: {
    clubsParsed: number;
    playersParsed: number;
    rowsSkipped: number;
  };
  sourceFileName?: string;
  availableCsvFiles?: string[];
}

export interface KaggleSettingsStatus {
  configured: boolean;
  source: 'db' | 'env' | 'none';
  username: string | null;
}

export interface PlayableClubSummary {
  id: string;
  slotKey: string;
  name: string;
  shortName: string;
  nationId: string;
  leagueId: string;
  primaryColor: string;
  secondaryColor: string;
  reputation: number;
  stadiumName: string;
  stadiumCapacity: number;
  transferBudgetUsd: number;
  wageBudgetWeeklyUsd: number;
  squadSize: number;
}

export interface WorldClubsResponse {
  packId: string | null;
  packName: string | null;
  seasonYear: number;
  nations: Nation[];
  leagues: League[];
  clubs: PlayableClubSummary[];
}

export interface EnrichedFixture extends Fixture {
  homeClubName: string;
  awayClubName: string;
  homeShortName: string;
  awayShortName: string;
  competitionName?: string;
  roundName?: string;
  competitionKind?: 'LEAGUE' | 'DOMESTIC_CUP' | 'CHAMPIONS_CUP' | 'EUROPA_CUP';
}

export interface ManagerPerformanceSummary extends ManagerPerformanceState {
  boardConfidence: number;
  boardTarget: string;
  boardTargetMaxPosition: number | null;
  expectationStatus: BoardExpectationStatus;
  currentLeaguePosition: number | null;
}

export interface DashboardPayload {
  saveId: string;
  managerName: string;
  seasonYear: number;
  currentDate: string;
  currency: 'USD';
  language: 'EN';
  club: Club;
  nextFixture: EnrichedFixture | null;
  standingSummary:
    | (StandingRow & {
        leagueId: string;
        leagueName: string;
        leagueSlotKey: string;
        tier: number;
        totalTeams: number;
      })
    | null;
  unreadInboxCount: number;
  unreadMandatoryCount: number;
  seasonComplete: boolean;
  squadSummary: {
    total: number;
    available: number;
    injured: number;
    suspended: number;
  };
  tactic: Tactic;
  transferWindow?: TransferWindowStatus;
  activeTransferAlertsCount?: number;
  ffpStatus?: FfpSummary;
  managerPerformance?: ManagerPerformanceSummary;
  availableTakeoverClubs?: Club[];
  pendingIntakeCount?: number;
  criticalMedicalCount?: number;
  revealAttributes?: boolean;
  openConcerns?: number;
  pendingConferences?: number;
  openJobs?: number;
}

export interface GlobalSearchPlayerHit {
  id: string;
  name: string;
  shortName: string;
  primaryPosition: PositionCode;
  age: number;
  clubId: string;
  clubName: string;
  isOwnPlayer: boolean;
  knowledgePct: number;
  isMasked: boolean;
}

export interface GlobalSearchClubHit {
  id: string;
  name: string;
  shortName: string;
  leagueId: string;
  primaryColor: string;
  reputation: number;
}

export interface GlobalSearchStaffHit {
  id: string;
  name: string;
  role: StaffRole;
  clubId: string;
  clubName: string;
}

export interface GlobalSearchResponse {
  players: GlobalSearchPlayerHit[];
  clubs: GlobalSearchClubHit[];
  staff: GlobalSearchStaffHit[];
}

export interface StaffHubResponse {
  clubId: string;
  staff: StaffProfile[];
  roleCaps: Record<StaffRole, number>;
  staffSummary: Club['staffSummary'];
  coachingMatrix: CoachingMatrixEntry[];
  coachingAssignments: StaffCoachingAssignment[];
  delegation: ClubDelegationSettings;
  market: StaffProfile[];
  wageBudgetWeeklyUsd: number;
  committedWagesWeeklyUsd: number;
  wageHeadroomWeeklyUsd: number;
  clubBalanceUsd: number;
}

export interface EnrichedScoutingAssignment extends ScoutingAssignment {
  scoutName: string;
  targetLabel: string;
}

export interface ScoutedReportRow extends ApiPlayerProfile {
  clubName: string;
  updatedDate: string;
}

export interface ScoutingHubResponse {
  clubId: string;
  revealAttributes: boolean;
  scouts: StaffProfile[];
  assignments: EnrichedScoutingAssignment[];
  reports: ScoutedReportRow[];
  leagues: Array<{ id: string; name: string; tier: number }>;
  nations: Array<{ id: string; code: string; name: string }>;
}

export interface PlayerComparisonResponse extends PlayerComparisonResult {
  revealAttributes: boolean;
}

export interface TrainingSquadRow {
  id: string;
  name: string;
  shortName: string;
  age: number;
  primaryPosition: PositionCode;
  squadTier: SquadTier;
  condition: number;
  fatigue: number;
  sharpness: number;
  ca: number;
  pa: number;
  devXp: number;
  focus: PlayerTrainingFocus | null;
}

export interface TrainingHubResponse {
  clubId: string;
  trainingFacility: number;
  teamPlan: ClubTrainingPlan;
  coachingMatrix: CoachingMatrixEntry[];
  players: TrainingSquadRow[];
  developmentLog: Array<DevelopmentLogEntry & { playerName: string }>;
}

export interface MedicalHubResponse {
  clubId: string;
  medicalFacility: number;
  staffMedical: number;
  staffSportsScience: number;
  recoveryMultiplier: number;
  trainingIntensity: TrainingIntensity;
  medicalStaff: StaffProfile[];
  players: PlayerInjuryRiskReport[];
  criticalCount: number;
  injuredCount: number;
}

export interface AcademyHubResponse {
  clubId: string;
  facilities: {
    youth: number;
    youthRecruitment: number;
    juniorCoaching: number;
  };
  headOfYouth: StaffProfile | null;
  u21Squad: Player[];
  eligibleToDemote: Array<{
    id: string;
    name: string;
    age: number;
    primaryPosition: PositionCode;
  }>;
  u21Table: StandingRow[];
  u21Fixtures: Array<U21Fixture & { homeClubName: string; awayClubName: string }>;
  youthIntakes: YouthIntakeCandidate[];
  pendingIntakeCount: number;
}

export interface InboxResponse {
  messages: InboxMessage[];
  unreadCount: number;
  unreadMandatoryCount: number;
}

export interface CompetitionsListResponse {
  nations: Nation[];
  leagues: League[];
  userClubId: string;
  userLeagueId: string | null;
}

export interface CompetitionDetailsResponse {
  league: League;
  standings: StandingRow[];
  fixtures: EnrichedFixture[];
  clubs: Club[];
  seasonYear: number;
  currentDate: string;
  userClubId: string;
}

export interface SquadResponse {
  clubId: string;
  club: Club;
  players: Player[];
  tactic: Tactic;
}

export interface PlayerProfileResponse {
  player: Player;
  club: Club | null;
  isOwnPlayer?: boolean;
  revealAttributes?: boolean;
  concerns?: PlayerConcern[];
  promises?: PlayerPromise[];
}

export interface DynamicsConcernRow extends PlayerConcern {
  playerName: string;
}

export interface DynamicsPromiseRow extends PlayerPromise {
  playerName: string;
}

export interface DynamicsSummaryMetrics {
  teamCohesion: number;
  dressingRoomAtmosphere: number;
  managerialSupport: number;
}

export interface DynamicsHubResponse extends DynamicsSummaryMetrics {
  clubId: string;
  currentDate: string;
  tierCounts: Record<HierarchyTier, number>;
  hierarchy: HierarchyEntry[];
  concerns: DynamicsConcernRow[];
  promises: DynamicsPromiseRow[];
  log: DynamicsEvent[];
  lastTeamMeetingDate: string | null;
  teamMeetingCooldownDays: number;
}

export interface PlayerChatOptionsResponse {
  playerId: string;
  playerName: string;
  topic: PlayerChatTopic;
  options: PlayerChatOption[];
  cooldownRemainingDays: number;
  canChat: boolean;
}

export interface PlayerChatResponse extends PlayerChatResult {
  summary: DynamicsSummaryMetrics;
}

export interface TeamMeetingResponse extends TeamMeetingResult {
  lastTeamMeetingDate: string | null;
  teamMeetingCooldownDays: number;
  summaryMetrics: DynamicsSummaryMetrics;
}

export interface PromiseActionResponse {
  ok: boolean;
  promise: PlayerPromise;
  event: DynamicsEvent;
  player: {
    id: string;
    name: string;
    morale: number;
    happiness: number;
    transferStatus: TransferStatus;
  };
  summary: DynamicsSummaryMetrics;
}

export interface EnrichedPressConference extends PressConference {
  fixtureDate: string;
  opponentName: string | null;
  opponentShortName: string | null;
  isHome: boolean | null;
  homeGoals: number | null;
  awayGoals: number | null;
}

export interface MediaConferencesResponse {
  clubId: string;
  conferences: EnrichedPressConference[];
  pendingCount: number;
  mediaHeat: number;
  delegatePress: boolean;
}

export interface PressActionResponse extends PressResolutionResult {
  ok: boolean;
  mediaHeat: number;
  boardConfidence: number;
}

export interface MediaDelegationResponse {
  ok: boolean;
  delegation: ClubDelegationSettings & { delegatePress: boolean };
}

export interface BoardHubResponse {
  clubId: string;
  currentDate: string;
  club: Club;
  boardConfidence: number;
  managerState: ManagerPerformanceState;
  expectations: BoardExpectation[];
  ffp: FfpSummary;
  requests: BoardRequest[];
  costs: Record<BoardRequestType, number>;
}

export interface BoardRequestActionResponse extends BoardEvaluationResult {
  ok: boolean;
  boardConfidence: number;
  club: Club;
}

export type ReputationMatch = 'STRONG' | 'STRETCH' | 'LONG_SHOT';

export interface EnrichedVacancy extends JobVacancy {
  clubName: string;
  clubShortName: string;
  primaryColor: string;
  secondaryColor: string;
  clubReputation: number;
  stadiumCapacity: number;
  balanceUsd: number;
  transferBudgetUsd: number;
  wageBudgetWeeklyUsd: number;
  boardConfidence: number;
  leagueName: string;
  nationId: string;
  nationCode: string;
  nationName: string;
  isCurrentClub: boolean;
  reputationMatch: ReputationMatch;
}

export interface JobsHubResponse {
  userClubId: string;
  currentDate: string;
  managerState: ManagerPerformanceState;
  managerReputationEstimate: number;
  vacancies: EnrichedVacancy[];
  managerHistory: ManagerHistoryEntry[];
  nations: Nation[];
  leagues: League[];
}

export interface JobApplyResponse {
  ok: boolean;
  vacancy: EnrichedVacancy;
  questions: JobInterviewQuestion[];
}

export interface JobInterviewResponse {
  ok: boolean;
  score: number;
  passed: boolean;
  feedback: string;
  vacancy: EnrichedVacancy;
}

export interface JobAcceptResponse {
  ok: boolean;
  userClubId: string;
  clubSlotKey: string;
  club: Club;
  managerState: ManagerPerformanceState;
  historyEntry: ManagerHistoryEntry | null;
}

export interface JobResignResponse {
  ok: boolean;
  managerState: ManagerPerformanceState;
  vacancies: EnrichedVacancy[];
}

export interface ContinueResponse {
  currentDate: string;
  seasonYear: number;
  daysAdvanced: number;
  stopReason: DayTickStopReason;
  rolledOver: boolean;
  promotions?: Array<{ clubId: string; fromLeagueId: string; toLeagueId: string }>;
  relegations?: Array<{ clubId: string; fromLeagueId: string; toLeagueId: string }>;
  resolvedFixturesCount: number;
  resolvedFixtures: unknown[];
  newInboxItems: InboxMessage[];
  nextFixture: EnrichedFixture | null;
  unreadInboxCount: number;
  managerState?: ManagerPerformanceState;
  availableTakeoverClubs?: Club[];
}

export type TransferSearchFilter =
  | 'ALL'
  | 'FREE_AGENTS'
  | 'BOSMAN'
  | 'TRANSFER_LISTED'
  | 'LOAN_LISTED'
  | 'SHORTLIST';

export type TransferSearchSort =
  | 'value_desc'
  | 'value_asc'
  | 'ca_desc'
  | 'ca_asc'
  | 'age_asc'
  | 'age_desc'
  | 'wage_asc'
  | 'wage_desc'
  | 'expiry_asc';

export interface TransferSearchParams {
  q?: string;
  position?: PositionCode | '';
  minAge?: number;
  maxAge?: number;
  maxValueUsd?: number;
  minCa?: number;
  maxCa?: number;
  leagueId?: string;
  filter?: TransferSearchFilter;
  expiringSoon?: boolean;
  excludeOwnClub?: boolean;
  sort?: TransferSearchSort;
  page?: number;
  pageSize?: number;
}

export interface TransferSearchPlayer extends Player {
  clubName: string;
  clubShortName: string;
  leagueId: string | null;
  leagueName: string;
  nationCode: string | null;
  valuation: PlayerValuation;
  isFreeAgent: boolean;
  isBosmanEligible: boolean;
  isShortlisted: boolean;
  hasPendingTransfer: boolean;
}

export interface TransferSearchResponse {
  players: TransferSearchPlayer[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  currentDate: string;
}

export interface EnrichedTransferOffer extends TransferOffer {
  playerName: string;
  playerShortName: string;
  playerPosition: PositionCode;
  playerAge: number;
  playerCa: number;
  fromClubName: string;
  toClubName: string;
}

export interface EnrichedContractNegotiation extends ContractNegotiation {
  playerName: string;
  playerShortName: string;
  playerPosition: PositionCode;
  playerClubName: string;
}

export interface EnrichedActiveLoan extends ActiveLoan {
  direction: 'IN' | 'OUT';
  playerName: string;
  playerShortName: string;
  playerPosition: PositionCode;
  playerAge: number;
  playerCa: number;
  parentClubName: string;
  borrowingClubName: string;
}

export interface EnrichedPendingTransfer extends PendingTransfer {
  direction: 'IN' | 'OUT';
  playerName: string;
  playerShortName: string;
  playerPosition: PositionCode;
  fromClubName: string;
  toClubName: string;
}

export interface EnrichedShortlistEntry extends ShortlistEntry {
  player: Player | null;
  clubName: string;
  isFreeAgent: boolean;
  isBosmanEligible: boolean;
  valuation: PlayerValuation | null;
}

export interface TransfersHubFinances {
  balanceUsd: number;
  transferBudgetUsd: number;
  reservedTransferBudgetUsd: number;
  availableTransferBudgetUsd: number;
  wageBudgetWeeklyUsd: number;
  committedWeeklyWagesUsd: number;
  availableWeeklyWagesUsd: number;
}

export interface TransfersHubResponse {
  userClubId: string;
  seasonYear: number;
  currentDate: string;
  transferWindow: TransferWindowStatus;
  ffp: FfpSummary;
  finances: TransfersHubFinances;
  outgoingOffers: EnrichedTransferOffer[];
  incomingOffers: EnrichedTransferOffer[];
  contractNegotiations: EnrichedContractNegotiation[];
  activeLoans: EnrichedActiveLoan[];
  pendingTransfers: EnrichedPendingTransfer[];
  shortlist: EnrichedShortlistEntry[];
  transferHistory: TransferHistoryEntry[];
  expiringSquadPlayers: Player[];
  activeTransferAlertsCount: number;
}

export interface CreateTransferOfferPayload {
  playerId: string;
  offerType: TransferOfferType;
  upfrontFeeUsd?: number;
  installments?: TransferInstallmentTerms | null;
  bonuses?: TransferBonusTerms;
  sellOnPct?: number;
  loanWageSplitPct?: number | null;
  monthlyLoanFeeUsd?: number | null;
  optionalBuyFeeUsd?: number | null;
  mandatoryBuyFeeUsd?: number | null;
  loanEndDate?: string | null;
  proposedPlayingTime?: AgreedPlayingTime;
}

export interface CreateTransferOfferResponse {
  offer: TransferOffer;
  immediateLoanAccepted: boolean;
  completedLoan: ActiveLoan | null;
  pendingTransfer: PendingTransfer | null;
}

export interface RespondTransferOfferPayload {
  action: TransferOfferAction;
  upfrontFeeUsd?: number;
  installments?: TransferInstallmentTerms | null;
  bonuses?: TransferBonusTerms;
  sellOnPct?: number;
  loanWageSplitPct?: number | null;
  monthlyLoanFeeUsd?: number | null;
  optionalBuyFeeUsd?: number | null;
  mandatoryBuyFeeUsd?: number | null;
  proposedPlayingTime?: AgreedPlayingTime;
}

export interface RespondTransferOfferResponse {
  offer: TransferOffer;
  immediateLoanAccepted: boolean;
  completedTransfer: TransferHistoryEntry | null;
  completedLoan: ActiveLoan | null;
  pendingTransfer: PendingTransfer | null;
  ffp: FfpSummary;
}

export interface UpdatePlayerTransferStatusPayload {
  transferStatus: TransferStatus;
  askingPriceUsd?: number | null;
  offerToClubs?: boolean;
}

export interface UpdatePlayerTransferStatusResponse {
  player: Player;
  generatedOffers: TransferOffer[];
  inboxItems: InboxMessage[];
}

export interface ExerciseLoanBuyOptionResponse {
  negotiation: ContractNegotiation;
  loan: ActiveLoan;
}

export interface RecallLoanResponse {
  ok: boolean;
  loan: ActiveLoan;
}

export interface AddShortlistResponse {
  ok: boolean;
  entry: ShortlistEntry;
  shortlistCount: number;
}

export interface RemoveShortlistResponse {
  ok: boolean;
  removed: boolean;
  shortlistCount: number;
}

export interface StartContractNegotiationPayload {
  playerId: string;
  negotiationType: ContractNegotiationType;
  linkedOfferId?: string | null;
  linkedLoanId?: string | null;
  proposedPlayingTime?: AgreedPlayingTime;
}

export interface StartContractNegotiationResponse {
  negotiation: ContractNegotiation;
}

export interface SubmitContractOfferPayload {
  wageWeeklyUsd: number;
  contractYears: number;
  agreedPlayingTime: AgreedPlayingTime;
  appearanceBonusUsd?: number;
  goalBonusUsd?: number;
  cleanSheetBonusUsd?: number;
  releaseClauseUsd?: number | null;
  signingBonusUsd?: number;
}

export interface SubmitContractOfferResponse {
  negotiation: ContractNegotiation;
  signed: boolean;
  completedTransfer: TransferHistoryEntry | null;
  pendingTransfer: PendingTransfer | null;
  player: Player | null;
}

export interface WithdrawContractNegotiationResponse {
  negotiation: ContractNegotiation;
  linkedOffer: TransferOffer | null;
}

export interface EnrichedInstallmentSchedule extends InstallmentSchedule {
  playerName: string;
  fromClubName: string;
  toClubName: string;
}

export interface EnrichedTransferClause extends TransferClause {
  playerName: string;
  fromClubName: string;
  toClubName: string;
}

export interface FinancesSummaryResponse
  extends Omit<
    ClubFinancesSummary,
    'upcomingInstallmentsOut' | 'upcomingInstallmentsIn' | 'activeClauses'
  > {
  upcomingInstallmentsOut: EnrichedInstallmentSchedule[];
  upcomingInstallmentsIn: EnrichedInstallmentSchedule[];
  activeClauses: EnrichedTransferClause[];
  clubName: string;
  currentDate: string;
  managerPerformance: ManagerPerformanceSummary;
  boardExpectation: BoardExpectation | null;
  availableTakeoverClubs: Club[];
}

export interface UpdateBudgetSplitResponse {
  club: Club;
  finances: ClubFinancesSummary;
}

export interface TakeManagerJobResponse {
  ok: boolean;
  userClubId: string;
  clubSlotKey: string;
  club: Club;
  managerState: ManagerPerformanceState;
}

// --- Milestone 5: Cups, Europe, Awards, Analytics, Holiday, Pack Preview ---

export interface EnrichedCupCompetition extends CupCompetition {
  nationName?: string;
  nationCode?: string;
  winnerClubName?: string;
  winnerShortName?: string;
  winnerPrimaryColor?: string;
  runnerUpClubName?: string;
  runnerUpShortName?: string;
  runnerUpPrimaryColor?: string;
}

export interface EnrichedCupTie extends CupTie {
  homeClubName: string;
  homeShortName: string;
  homePrimaryColor: string;
  homeSecondaryColor: string;
  awayClubName: string;
  awayShortName: string;
  awayPrimaryColor: string;
  awaySecondaryColor: string;
  winnerClubName?: string;
}

export interface CupsResponse {
  seasonYear: number;
  userClubId: string;
  competitions: EnrichedCupCompetition[];
  ties: EnrichedCupTie[];
  nations: Nation[];
}

export interface EnrichedEuropeanRow extends EuropeanStandingRow {
  position: number;
  clubName: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  leagueId: string;
  nationId: string;
  isOuterWorld: boolean;
}

export interface EuropeResponse {
  seasonYear: number;
  userClubId: string;
  competitions: EnrichedCupCompetition[];
  standingsByComp: Record<string, EnrichedEuropeanRow[]>;
  tiesByComp: Record<string, EnrichedCupTie[]>;
}

export interface EnrichedTrophyRecord extends TrophyRecord {
  clubName: string;
  clubShortName: string;
  primaryColor: string;
  secondaryColor: string;
}

export interface EnrichedTopCappedPlayer {
  playerId: string;
  caps: number;
  goals: number;
  lastCalledUpDate?: string;
  playerName: string;
  shortName: string;
  nationality: string;
  primaryPosition: string;
  age: number;
  clubId: string;
  clubName: string;
  clubShortName: string;
  primaryColor: string;
}

export interface AwardsResponse {
  seasonYear: number;
  userClubId: string;
  awardsHistory: AwardRecord[];
  trophies: EnrichedTrophyRecord[];
  internationalTournaments: InternationalTournamentSummary[];
  hallOfFame: HallOfFameSummary;
  topCappedPlayers: EnrichedTopCappedPlayer[];
}

export interface AnalyticsClubSummary {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  leagueId: string;
}

export interface MatchAnalyticsResponse {
  fixtureId: string;
  report: MatchReport;
  analytics: MatchAnalyticsSummary;
  homeClub: AnalyticsClubSummary;
  awayClub: AnalyticsClubSummary;
  competitionName?: string;
  roundName?: string;
  date?: string;
  cupOutcome?: MatchCupOutcome;
}

export interface HolidayRequest {
  mode: HolidayModeType;
  untilDate?: string;
  stopOnTransferOffer?: boolean;
  stopOnCriticalInjury?: boolean;
  stopOnUltimatumOrSacked?: boolean;
}

export interface HolidayResponse {
  ok: boolean;
  daysAdvanced: number;
  matchesPlayed: number;
  won: number;
  drawn: number;
  lost: number;
  stoppedReason: HolidayStopReason;
  stopDate: string;
  currentDate: string;
  seasonComplete: boolean;
}

export interface PackPreviewSampleClub {
  name: string;
  shortName?: string;
  leagueSlotKey?: string;
  slotKey?: string;
  playerCount: number;
}

export interface PackPreviewResponse {
  ok: boolean;
  valid: boolean;
  clubCount: number;
  playerCount: number;
  nations: string[];
  errors: string[];
  warnings: string[];
  sampleClubs: PackPreviewSampleClub[];
}

/** Structured error thrown by the FM-Web REST client. */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly retryAfterSeconds?: number;
  readonly errors?: string[];
  readonly warnings?: string[];

  constructor(
    status: number,
    message: string,
    extra?: {
      code?: string;
      retryAfterSeconds?: number;
      errors?: string[];
      warnings?: string[];
    },
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = extra?.code;
    this.retryAfterSeconds = extra?.retryAfterSeconds;
    this.errors = extra?.errors;
    this.warnings = extra?.warnings;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers,
  });

  const contentType = res.headers.get('content-type') ?? '';
  let payload: Record<string, unknown> | null = null;
  if (contentType.includes('application/json')) {
    try {
      payload = (await res.json()) as Record<string, unknown>;
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    const retryHeader = res.headers.get('Retry-After');
    const retryFromBody =
      typeof payload?.retryAfterSeconds === 'number' ? payload.retryAfterSeconds : undefined;
    const retryFromHeader = retryHeader ? Number.parseInt(retryHeader, 10) : undefined;
    const retryAfterSeconds =
      retryFromBody ??
      (retryFromHeader !== undefined && Number.isFinite(retryFromHeader)
        ? retryFromHeader
        : undefined);

    const message =
      typeof payload?.error === 'string' && payload.error.trim()
        ? payload.error
        : `Request failed with status ${res.status}`;

    throw new ApiError(res.status, message, {
      code: typeof payload?.code === 'string' ? payload.code : undefined,
      retryAfterSeconds,
      errors: Array.isArray(payload?.errors) ? (payload.errors as string[]) : undefined,
      warnings: Array.isArray(payload?.warnings) ? (payload.warnings as string[]) : undefined,
    });
  }

  return (payload ?? {}) as T;
}

export const apiClient = {
  getAuthStatus(): Promise<AuthStatusResponse> {
    return requestJson<AuthStatusResponse>('/api/auth/status');
  },

  setupAccount(body: {
    username: string;
    password: string;
    rememberMe: boolean;
  }): Promise<AuthLoginResponse> {
    return requestJson<AuthLoginResponse>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  login(body: {
    username: string;
    password: string;
    rememberMe: boolean;
  }): Promise<AuthLoginResponse> {
    return requestJson<AuthLoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  logout(): Promise<{ ok: boolean; authenticated: boolean }> {
    return requestJson<{ ok: boolean; authenticated: boolean }>('/api/auth/logout', {
      method: 'POST',
    });
  },

  listSaves(): Promise<{ saves: SaveSummary[] }> {
    return requestJson<{ saves: SaveSummary[] }>('/api/saves');
  },

  createSave(body: {
    name: string;
    managerName: string;
    clubSlotKey?: string;
    clubId?: string;
    packId?: string | null;
    seasonYear?: number;
    revealAttributes?: boolean;
  }): Promise<{ saveId: string; save: SaveSummary }> {
    return requestJson<{ saveId: string; save: SaveSummary }>('/api/saves', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  deleteSave(saveId: string): Promise<{ ok: boolean; saveId: string }> {
    return requestJson<{ ok: boolean; saveId: string }>(`/api/saves/${encodeURIComponent(saveId)}`, {
      method: 'DELETE',
    });
  },

  importSave(file: File, name?: string): Promise<{ saveId: string; save: SaveSummary }> {
    const formData = new FormData();
    formData.append('file', file);
    if (name?.trim()) {
      formData.append('name', name.trim());
    }
    return requestJson<{ saveId: string; save: SaveSummary }>('/api/saves/import', {
      method: 'POST',
      body: formData,
    });
  },

  listCheckpoints(saveId: string): Promise<{ checkpoints: CheckpointMeta[] }> {
    return requestJson<{ checkpoints: CheckpointMeta[] }>(
      `/api/saves/${encodeURIComponent(saveId)}/checkpoints`,
    );
  },

  createCheckpoint(
    saveId: string,
    body?: { label?: string; kind?: 'manual' | 'autosave' },
  ): Promise<{ checkpoint: CheckpointMeta }> {
    return requestJson<{ checkpoint: CheckpointMeta }>(
      `/api/saves/${encodeURIComponent(saveId)}/checkpoints`,
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      },
    );
  },

  restoreCheckpoint(
    saveId: string,
    cpId: string,
  ): Promise<{
    ok: boolean;
    saveId: string;
    checkpointId: string;
    currentDate: string;
    seasonYear: number;
  }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/checkpoints/${encodeURIComponent(cpId)}/restore`,
      {
        method: 'POST',
      },
    );
  },

  deleteCheckpoint(
    saveId: string,
    cpId: string,
  ): Promise<{ ok: boolean; saveId: string; checkpointId: string }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/checkpoints/${encodeURIComponent(cpId)}`,
      {
        method: 'DELETE',
      },
    );
  },

  listPacks(): Promise<{ packs: PackMeta[] }> {
    return requestJson<{ packs: PackMeta[] }>('/api/packs');
  },

  uploadPack(formData: FormData): Promise<PackUploadResponse> {
    return requestJson<PackUploadResponse>('/api/packs', {
      method: 'POST',
      body: formData,
    });
  },

  deletePack(packId: string): Promise<{ ok: boolean; packId: string }> {
    return requestJson<{ ok: boolean; packId: string }>(`/api/packs/${encodeURIComponent(packId)}`, {
      method: 'DELETE',
    });
  },

  getKaggleStatus(): Promise<KaggleSettingsStatus> {
    return requestJson<KaggleSettingsStatus>('/api/settings/kaggle');
  },

  saveKaggleCredentials(
    body: { username: string; key: string } | { kaggleJson: string },
  ): Promise<KaggleSettingsStatus> {
    return requestJson<KaggleSettingsStatus>('/api/settings/kaggle', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  deleteKaggleCredentials(): Promise<KaggleSettingsStatus> {
    return requestJson<KaggleSettingsStatus>('/api/settings/kaggle', {
      method: 'DELETE',
    });
  },

  syncKagglePack(body: {
    datasetSlug: string;
    name?: string;
    seasonYear?: number;
    csvFileName?: string;
  }): Promise<PackUploadResponse> {
    return requestJson<PackUploadResponse>('/api/packs/sync/kaggle', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  syncUrlPack(body: {
    url: string;
    name?: string;
    seasonYear?: number;
    csvFileName?: string;
  }): Promise<PackUploadResponse> {
    return requestJson<PackUploadResponse>('/api/packs/sync/url', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getWorldClubs(packId?: string | null): Promise<WorldClubsResponse> {
    const query = packId ? `?packId=${encodeURIComponent(packId)}` : '';
    return requestJson<WorldClubsResponse>(`/api/world/clubs${query}`);
  },

  getDashboard(saveId: string): Promise<DashboardPayload> {
    return requestJson<DashboardPayload>(`/api/saves/${encodeURIComponent(saveId)}/dashboard`);
  },

  getInbox(
    saveId: string,
    filter?: { category?: string; unreadOnly?: boolean },
  ): Promise<InboxResponse> {
    const params = new URLSearchParams();
    if (filter?.category && filter.category !== 'ALL') {
      params.set('category', filter.category);
    }
    if (filter?.unreadOnly) {
      params.set('unreadOnly', 'true');
    }
    const qs = params.toString();
    return requestJson<InboxResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/inbox${qs ? `?${qs}` : ''}`,
    );
  },

  markInboxRead(
    saveId: string,
    msgId: string,
  ): Promise<{
    ok: boolean;
    message: InboxMessage;
    unreadCount: number;
    unreadMandatoryCount: number;
  }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/inbox/${encodeURIComponent(msgId)}/read`,
      {
        method: 'POST',
      },
    );
  },

  getCompetitions(saveId: string): Promise<CompetitionsListResponse> {
    return requestJson<CompetitionsListResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/competitions`,
    );
  },

  getCompetitionDetails(saveId: string, leagueId: string): Promise<CompetitionDetailsResponse> {
    return requestJson<CompetitionDetailsResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/competitions/${encodeURIComponent(leagueId)}`,
    );
  },

  getSquad(saveId: string, clubId?: string): Promise<SquadResponse> {
    const query = clubId ? `?clubId=${encodeURIComponent(clubId)}` : '';
    return requestJson<SquadResponse>(`/api/saves/${encodeURIComponent(saveId)}/squad${query}`);
  },

  getPlayerProfile(saveId: string, playerId: string): Promise<PlayerProfileResponse> {
    return requestJson<PlayerProfileResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/players/${encodeURIComponent(playerId)}`,
    );
  },

  getTactics(saveId: string): Promise<{ tactic: Tactic }> {
    return requestJson<{ tactic: Tactic }>(`/api/saves/${encodeURIComponent(saveId)}/tactics`);
  },

  saveTactics(saveId: string, tactic: Tactic): Promise<{ tactic: Tactic }> {
    return requestJson<{ tactic: Tactic }>(`/api/saves/${encodeURIComponent(saveId)}/tactics`, {
      method: 'PUT',
      body: JSON.stringify(tactic),
    });
  },

  continueGame(saveId: string, maxDays = 7): Promise<ContinueResponse> {
    return requestJson<ContinueResponse>(`/api/saves/${encodeURIComponent(saveId)}/continue`, {
      method: 'POST',
      body: JSON.stringify({ maxDays }),
    });
  },

  searchTransferPlayers(
    saveId: string,
    params?: TransferSearchParams,
  ): Promise<TransferSearchResponse> {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.position) qs.set('position', params.position);
    if (params?.minAge !== undefined) qs.set('minAge', String(params.minAge));
    if (params?.maxAge !== undefined) qs.set('maxAge', String(params.maxAge));
    if (params?.maxValueUsd !== undefined) qs.set('maxValueUsd', String(params.maxValueUsd));
    if (params?.minCa !== undefined) qs.set('minCa', String(params.minCa));
    if (params?.maxCa !== undefined) qs.set('maxCa', String(params.maxCa));
    if (params?.leagueId) qs.set('leagueId', params.leagueId);
    if (params?.filter) qs.set('filter', params.filter);
    if (params?.expiringSoon !== undefined) {
      qs.set('expiringSoon', params.expiringSoon ? 'true' : 'false');
    }
    if (params?.excludeOwnClub !== undefined) {
      qs.set('excludeOwnClub', params.excludeOwnClub ? 'true' : 'false');
    }
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.page !== undefined) qs.set('page', String(params.page));
    if (params?.pageSize !== undefined) qs.set('pageSize', String(params.pageSize));
    const queryStr = qs.toString();
    return requestJson<TransferSearchResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/transfers/search${queryStr ? `?${queryStr}` : ''}`,
    );
  },

  getTransfersHub(saveId: string): Promise<TransfersHubResponse> {
    return requestJson<TransfersHubResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/transfers/hub`,
    );
  },

  createTransferOffer(
    saveId: string,
    body: CreateTransferOfferPayload,
  ): Promise<CreateTransferOfferResponse> {
    return requestJson<CreateTransferOfferResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/transfers/offers`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  respondTransferOffer(
    saveId: string,
    offerId: string,
    body: RespondTransferOfferPayload,
  ): Promise<RespondTransferOfferResponse> {
    return requestJson<RespondTransferOfferResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/transfers/offers/${encodeURIComponent(offerId)}/respond`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  updatePlayerTransferStatus(
    saveId: string,
    playerId: string,
    body: UpdatePlayerTransferStatusPayload,
  ): Promise<UpdatePlayerTransferStatusResponse> {
    return requestJson<UpdatePlayerTransferStatusResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/transfers/players/${encodeURIComponent(playerId)}/status`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
    );
  },

  exerciseLoanBuyOption(
    saveId: string,
    loanId: string,
    body?: { proposedPlayingTime?: AgreedPlayingTime },
  ): Promise<ExerciseLoanBuyOptionResponse> {
    return requestJson<ExerciseLoanBuyOptionResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/transfers/loans/${encodeURIComponent(loanId)}/exercise-buy`,
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      },
    );
  },

  recallLoan(saveId: string, loanId: string): Promise<RecallLoanResponse> {
    return requestJson<RecallLoanResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/transfers/loans/${encodeURIComponent(loanId)}/recall`,
      {
        method: 'POST',
      },
    );
  },

  addShortlist(saveId: string, playerId: string): Promise<AddShortlistResponse> {
    return requestJson<AddShortlistResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/transfers/shortlist/${encodeURIComponent(playerId)}`,
      {
        method: 'POST',
      },
    );
  },

  removeShortlist(saveId: string, playerId: string): Promise<RemoveShortlistResponse> {
    return requestJson<RemoveShortlistResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/transfers/shortlist/${encodeURIComponent(playerId)}`,
      {
        method: 'DELETE',
      },
    );
  },

  startContractNegotiation(
    saveId: string,
    body: StartContractNegotiationPayload,
  ): Promise<StartContractNegotiationResponse> {
    return requestJson<StartContractNegotiationResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/contracts/start`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  submitContractOffer(
    saveId: string,
    negotiationId: string,
    body: SubmitContractOfferPayload,
  ): Promise<SubmitContractOfferResponse> {
    return requestJson<SubmitContractOfferResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/contracts/${encodeURIComponent(negotiationId)}/offer`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  withdrawContractNegotiation(
    saveId: string,
    negotiationId: string,
  ): Promise<WithdrawContractNegotiationResponse> {
    return requestJson<WithdrawContractNegotiationResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/contracts/${encodeURIComponent(negotiationId)}/withdraw`,
      {
        method: 'POST',
      },
    );
  },

  getFinances(saveId: string): Promise<FinancesSummaryResponse> {
    return requestJson<FinancesSummaryResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/finances`,
    );
  },

  updateBudgetSplit(
    saveId: string,
    transferBudgetUsd: number,
  ): Promise<UpdateBudgetSplitResponse> {
    return requestJson<UpdateBudgetSplitResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/finances/budget-split`,
      {
        method: 'PUT',
        body: JSON.stringify({ transferBudgetUsd }),
      },
    );
  },

  takeManagerJob(saveId: string, clubId: string): Promise<TakeManagerJobResponse> {
    return requestJson<TakeManagerJobResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/manager/take-job`,
      {
        method: 'POST',
        body: JSON.stringify({ clubId }),
      },
    );
  },

  globalSearch(saveId: string, q: string): Promise<GlobalSearchResponse> {
    return requestJson<GlobalSearchResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/search?q=${encodeURIComponent(q)}`,
    );
  },

  getStaffHub(saveId: string, role?: string): Promise<StaffHubResponse> {
    const qs = role ? `?role=${encodeURIComponent(role)}` : '';
    return requestJson<StaffHubResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/staff${qs}`,
    );
  },

  updateStaffAssignments(
    saveId: string,
    staffId: string,
    categories: CoachingCategory[],
  ): Promise<{
    ok: boolean;
    coachingAssignments: StaffCoachingAssignment[];
    coachingMatrix: CoachingMatrixEntry[];
  }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/staff/${encodeURIComponent(staffId)}/assignments`,
      { method: 'PUT', body: JSON.stringify({ categories }) },
    );
  },

  updateDelegation(
    saveId: string,
    body: Partial<Pick<ClubDelegationSettings, 'delegateTraining' | 'delegateScouting' | 'delegateU21'>>,
  ): Promise<{ ok: boolean; delegation: ClubDelegationSettings }> {
    return requestJson(`/api/saves/${encodeURIComponent(saveId)}/staff/delegation`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  hireStaff(
    saveId: string,
    body: { staffId: string; wageWeeklyUsd: number; contractYears: number },
  ): Promise<{ ok: boolean; staff: StaffProfile; staffSummary: Club['staffSummary'] }> {
    return requestJson(`/api/saves/${encodeURIComponent(saveId)}/staff/hire`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  renewStaff(
    saveId: string,
    staffId: string,
    body: { wageWeeklyUsd: number; contractYears: number },
  ): Promise<{ ok: boolean; staff: StaffProfile }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/staff/${encodeURIComponent(staffId)}/renew`,
      { method: 'PUT', body: JSON.stringify(body) },
    );
  },

  releaseStaff(
    saveId: string,
    staffId: string,
  ): Promise<{
    ok: boolean;
    severanceUsd: number;
    clubBalanceUsd: number;
    staffSummary: Club['staffSummary'];
  }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/staff/${encodeURIComponent(staffId)}`,
      { method: 'DELETE' },
    );
  },

  getScoutingHub(saveId: string): Promise<ScoutingHubResponse> {
    return requestJson<ScoutingHubResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/scouting`,
    );
  },

  createScoutingAssignment(
    saveId: string,
    body: {
      scoutStaffId: string;
      targetType: ScoutingTargetType;
      targetId: string;
      focusPosition?: PositionCode | null;
      focusMaxAge?: number | null;
    },
  ): Promise<{ ok: boolean; assignment: ScoutingAssignment }> {
    return requestJson(`/api/saves/${encodeURIComponent(saveId)}/scouting/assignments`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  cancelScoutingAssignment(
    saveId: string,
    assignmentId: string,
  ): Promise<{ ok: boolean; assignment: ScoutingAssignment }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/scouting/assignments/${encodeURIComponent(assignmentId)}`,
      { method: 'DELETE' },
    );
  },

  updateScoutingSettings(
    saveId: string,
    revealAttributes: boolean,
  ): Promise<{ ok: boolean; revealAttributes: boolean }> {
    return requestJson(`/api/saves/${encodeURIComponent(saveId)}/scouting/settings`, {
      method: 'PUT',
      body: JSON.stringify({ revealAttributes }),
    });
  },

  comparePlayers(
    saveId: string,
    playerA: string,
    playerB: string,
  ): Promise<PlayerComparisonResponse> {
    return requestJson<PlayerComparisonResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/scouting/compare?playerA=${encodeURIComponent(playerA)}&playerB=${encodeURIComponent(playerB)}`,
    );
  },

  getTrainingHub(saveId: string): Promise<TrainingHubResponse> {
    return requestJson<TrainingHubResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/training`,
    );
  },

  updateTeamTraining(
    saveId: string,
    body: { focus: TrainingFocus; intensity: TrainingIntensity },
  ): Promise<{ ok: boolean; teamPlan: ClubTrainingPlan }> {
    return requestJson(`/api/saves/${encodeURIComponent(saveId)}/training/team`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  updatePlayerTraining(
    saveId: string,
    playerId: string,
    body: { focusArea: PlayerFocusArea; targetPosition?: PositionCode | null },
  ): Promise<{ ok: boolean; focus: PlayerTrainingFocus }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/training/players/${encodeURIComponent(playerId)}`,
      { method: 'PUT', body: JSON.stringify(body) },
    );
  },

  getMedicalHub(saveId: string): Promise<MedicalHubResponse> {
    return requestJson<MedicalHubResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/medical`,
    );
  },

  applyMedicalAction(
    saveId: string,
    playerId: string,
    body: { action: MedicalActionType; days?: number; enabled?: boolean },
  ): Promise<{ ok: boolean; report: PlayerInjuryRiskReport }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/medical/players/${encodeURIComponent(playerId)}/action`,
      { method: 'POST', body: JSON.stringify(body) },
    );
  },

  getAcademyHub(saveId: string): Promise<AcademyHubResponse> {
    return requestJson<AcademyHubResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/academy`,
    );
  },

  setPlayerSquadTier(
    saveId: string,
    playerId: string,
    tier: SquadTier,
  ): Promise<{ ok: boolean; player: Player }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/academy/players/${encodeURIComponent(playerId)}/tier`,
      { method: 'POST', body: JSON.stringify({ tier }) },
    );
  },

  decideYouthIntake(
    saveId: string,
    intakeId: string,
    decision: YouthIntakeDecision,
  ): Promise<{ ok: boolean; status: YouthIntakeStatus; player: Player | null }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/academy/intake/${encodeURIComponent(intakeId)}/decision`,
      { method: 'POST', body: JSON.stringify({ decision }) },
    );
  },

  // --- Milestone 4: Dynamics ---
  getDynamics(saveId: string): Promise<DynamicsHubResponse> {
    return requestJson<DynamicsHubResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/dynamics`,
    );
  },

  getPlayerChatOptions(
    saveId: string,
    playerId: string,
    topic: PlayerChatTopic,
  ): Promise<PlayerChatOptionsResponse> {
    return requestJson<PlayerChatOptionsResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/dynamics/players/${encodeURIComponent(playerId)}/chat-options?topic=${encodeURIComponent(topic)}`,
    );
  },

  conductPlayerChat(
    saveId: string,
    playerId: string,
    body: { topic: PlayerChatTopic; optionId: string },
  ): Promise<PlayerChatResponse> {
    return requestJson<PlayerChatResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/dynamics/players/${encodeURIComponent(playerId)}/chat`,
      { method: 'POST', body: JSON.stringify(body) },
    );
  },

  holdTeamMeeting(saveId: string, tone: TeamMeetingTone): Promise<TeamMeetingResponse> {
    return requestJson<TeamMeetingResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/dynamics/team-meeting`,
      { method: 'POST', body: JSON.stringify({ tone }) },
    );
  },

  actOnPromise(
    saveId: string,
    promiseId: string,
    action: 'RETRACT' | 'TRANSFER_LIST',
  ): Promise<PromiseActionResponse> {
    return requestJson<PromiseActionResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/dynamics/promises/${encodeURIComponent(promiseId)}/action`,
      { method: 'POST', body: JSON.stringify({ action }) },
    );
  },

  // --- Milestone 4: Media & Press Conferences ---
  getMediaConferences(saveId: string): Promise<MediaConferencesResponse> {
    return requestJson<MediaConferencesResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/media/conferences`,
    );
  },

  answerPressConference(
    saveId: string,
    conferenceId: string,
    answers: Record<string, string>,
  ): Promise<PressActionResponse> {
    return requestJson<PressActionResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/media/conferences/${encodeURIComponent(conferenceId)}/answer`,
      { method: 'POST', body: JSON.stringify({ answers }) },
    );
  },

  delegatePressConference(
    saveId: string,
    conferenceId: string,
  ): Promise<PressActionResponse> {
    return requestJson<PressActionResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/media/conferences/${encodeURIComponent(conferenceId)}/delegate`,
      { method: 'POST' },
    );
  },

  updateMediaDelegation(
    saveId: string,
    delegatePress: boolean,
  ): Promise<MediaDelegationResponse> {
    return requestJson<MediaDelegationResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/media/delegation`,
      { method: 'PUT', body: JSON.stringify({ delegatePress }) },
    );
  },

  // --- Milestone 4: Board ---
  getBoardHub(saveId: string): Promise<BoardHubResponse> {
    return requestJson<BoardHubResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/board`,
    );
  },

  createBoardRequest(
    saveId: string,
    body: { requestType: BoardRequestType; amountUsd?: number; rationale?: string },
  ): Promise<BoardRequestActionResponse> {
    return requestJson<BoardRequestActionResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/board/requests`,
      { method: 'POST', body: JSON.stringify(body) },
    );
  },

  persuadeBoardRequest(
    saveId: string,
    requestId: string,
  ): Promise<BoardRequestActionResponse> {
    return requestJson<BoardRequestActionResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/board/requests/${encodeURIComponent(requestId)}/persuade`,
      { method: 'POST' },
    );
  },

  // --- Milestone 4: Job Market ---
  getJobsHub(
    saveId: string,
    filter?: { nationId?: string; tier?: number },
  ): Promise<JobsHubResponse> {
    const qs = new URLSearchParams();
    if (filter?.nationId) qs.set('nationId', filter.nationId);
    if (filter?.tier !== undefined) qs.set('tier', String(filter.tier));
    const queryStr = qs.toString();
    return requestJson<JobsHubResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/jobs${queryStr ? `?${queryStr}` : ''}`,
    );
  },

  applyForJob(saveId: string, vacancyId: string): Promise<JobApplyResponse> {
    return requestJson<JobApplyResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/jobs/${encodeURIComponent(vacancyId)}/apply`,
      { method: 'POST' },
    );
  },

  submitJobInterview(
    saveId: string,
    vacancyId: string,
    answers: Record<string, string>,
  ): Promise<JobInterviewResponse> {
    return requestJson<JobInterviewResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/jobs/${encodeURIComponent(vacancyId)}/interview`,
      { method: 'POST', body: JSON.stringify({ answers }) },
    );
  },

  acceptJobOffer(saveId: string, vacancyId: string): Promise<JobAcceptResponse> {
    return requestJson<JobAcceptResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/jobs/${encodeURIComponent(vacancyId)}/accept`,
      { method: 'POST' },
    );
  },

  resignFromClub(saveId: string): Promise<JobResignResponse> {
    return requestJson<JobResignResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/jobs/resign`,
      { method: 'POST' },
    );
  },

  // --- Milestone 5: Cups, Europe, Awards, Analytics, Holiday & Pack Preview ---
  getCups(saveId: string): Promise<CupsResponse> {
    return requestJson<CupsResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/cups`,
    );
  },

  getEurope(saveId: string): Promise<EuropeResponse> {
    return requestJson<EuropeResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/europe`,
    );
  },

  getAwards(saveId: string): Promise<AwardsResponse> {
    return requestJson<AwardsResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/awards`,
    );
  },

  getMatchAnalytics(saveId: string, fixtureId: string): Promise<MatchAnalyticsResponse> {
    return requestJson<MatchAnalyticsResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/matches/${encodeURIComponent(fixtureId)}/analytics`,
    );
  },

  goOnHoliday(saveId: string, body: HolidayRequest): Promise<HolidayResponse> {
    return requestJson<HolidayResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/holiday`,
      { method: 'POST', body: JSON.stringify(body) },
    );
  },

  previewPack(
    file: File,
    options?: { name?: string; seasonYear?: number },
  ): Promise<PackPreviewResponse> {
    const formData = new FormData();
    formData.append('file', file);
    if (options?.name?.trim()) {
      formData.append('name', options.name.trim());
    }
    if (options?.seasonYear !== undefined && Number.isFinite(options.seasonYear)) {
      formData.append('seasonYear', String(options.seasonYear));
    }
    return requestJson<PackPreviewResponse>('/api/packs/preview', {
      method: 'POST',
      body: formData,
    });
  },
};

export const api = apiClient;
