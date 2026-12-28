export { createRng, clampAttr } from './prng.js';
export type { SeededRng } from './prng.js';

export { POSITION_CODES } from './types/domain.js';
export type {
  PositionCode,
  PreferredFoot,
  KnockSeverity,
  AgreedPlayingTime,
  PlayerTechnicalAttrs,
  PlayerMentalAttrs,
  PlayerPhysicalAttrs,
  PlayerGkAttrs,
  PlayerHiddenAttrs,
  PlayerSeasonStats,
  PlayerCareerStats,
  Player,
  ClubFacilities,
  ClubStaffSummary,
  StaffRole,
  StaffAttributes,
  StaffProfile,
  Club,
  Nation,
  League,
  Fixture,
  StandingRow,
  InboxCategory,
  InboxMessage,
  SeasonSummary,
  WorldSnapshot,
} from './types/domain.js';

export type {
  FormationId,
  Mentality,
  Duty,
  PlayerRoleId,
  PassingDirectness,
  TempoLevel,
  WidthLevel,
  DefensiveLineLevel,
  PressingIntensity,
  TeamInstructions,
  PlayerSlotInstruction,
  TacticSlot,
  Tactic,
} from './types/tactics.js';

export type {
  MatchSide,
  MatchPhase,
  HighlightMode,
  ReadinessOptions,
  PlayerMatchReadiness,
  MatchReadinessContext,
  MatchPlayerFrame,
  MatchBallFrame,
  TeamMatchStats,
  MatchEventType,
  MatchEvent,
  MatchTickFrame,
  MatchPlayerSummary,
  MatchCupOutcome,
  MatchReport,
  ShoutType,
  TeamTalkTone,
  MatchCommand,
  LiveMatchSnapshot,
} from './types/match.js';

export {
  TOP_FIVE_PYRAMIDS,
  OUTER_WORLD_CLUBS,
} from './world/pyramids.js';
export type {
  ClubSeedTemplate,
  LeaguePyramidConfig,
  NationPyramidConfig,
  OuterWorldClubTemplate,
} from './world/pyramids.js';
export {
  generateStarterWorld,
  generateFreeAgentPool,
  createInitialBoardExpectations,
  createDefaultManagerState,
} from './world/generator.js';
export { getFifaBreakRanges, scheduleLeagueFixtures } from './world/scheduler.js';
export type { FifaBreakRange } from './world/scheduler.js';

export type {
  SparsePlayerInput,
  FmPackClub,
  FmPackPlayer,
  FmPackSource,
  FmPackV1,
  PackImportResult,
  PackValidationResult,
} from './types/pack.js';

export { mapEaFcToFm, synthesizePlayerFromSparse } from './importer/synthesizer.js';
export { parseEaFcCsvToPack } from './importer/eafc-adapter.js';
export { applyPackToWorld, validateFmPack } from './importer/pack-loader.js';

export {
  DEFAULT_TEAM_INSTRUCTIONS,
  ROLE_DEFINITIONS,
  FORMATION_PRESETS,
  getPlayerAttribute,
  computeRoleSuitability,
  createDefaultTactic,
} from './tactics/roles.js';
export type {
  AttributeRef,
  DutyModifiers,
  RoleDecisionWeights,
  RoleDefinition,
  FormationSlotDef,
} from './tactics/roles.js';

export { computeMatchReadiness, computeEffectiveAttribute } from './match/readiness.js';
export { DEFAULT_MATCH_CONFIG } from './match/config.js';
export type { MatchEngineConfig } from './match/config.js';
export {
  PITCH_LENGTH,
  PITCH_WIDTH,
  TICK_RATE_HZ,
  DT,
  GOAL_WIDTH,
  GOAL_HEIGHT,
  calculateShotXg,
  stepBallPhysics,
  computeOffsideLineX,
  isPlayerInOffsidePosition,
} from './match/physics.js';
export type { BallState, BallStepOutcome, InFlightType } from './match/physics.js';
export { LiveMatchSession, HIGHLIGHT_RING_TICKS } from './match/engine.js';
export type { LiveMatchInit } from './match/engine.js';
export { resolveBackgroundMatch } from './match/ai-resolver.js';
export type { BackgroundMatchInput } from './match/ai-resolver.js';
export { computeLeagueTable, resolveEligibleMatchTactic, rolloverSeason } from './season/standings.js';
export type {
  LeagueTableOptions,
  SeasonClubTransfer,
  SeasonRolloverResult,
} from './season/standings.js';
export { advanceOneDay, applyMatchReportToWorld, applyPostMatchPressIfNeeded } from './season/day-tick.js';
export type { DayTickStopReason, DayTickResult } from './season/day-tick.js';

export { FREE_AGENT_CLUB_ID } from './types/transfers.js';
export type {
  TransferStatus,
  PlayerLoanInfo,
  TransferOfferType,
  TransferOfferStatus,
  TransferInstallmentTerms,
  TransferBonusTerms,
  NegotiationLogEntry,
  TransferOffer,
  ContractNegotiationType,
  ContractNegotiationStatus,
  ContractTermsProposal,
  ContractNegotiation,
  ActiveLoan,
  PendingTransferLoanTerms,
  PendingTransfer,
  InstallmentSchedule,
  TransferClause,
  TransferHistoryType,
  TransferHistoryEntry,
  ShortlistEntry,
  FinanceCategory,
  FinanceLedgerEntry,
  FfpStatus,
  FfpSummary,
  ManagerGrade,
  BoardUltimatum,
  ManagerCareerRecord,
  ManagerPerformanceState,
  BoardExpectationStatus,
  BoardExpectation,
  TransferWindowName,
  TransferWindowStatus,
} from './types/transfers.js';

export {
  diffIsoDays,
  getTransferWindowStatus,
  isWindowOpenForNation,
  getNextWindowOpenDate,
  isDeadlineDayForNation,
  isBosmanEligible,
} from './transfers/windows.js';

export {
  calculatePlayerValuation,
  computeFairWeeklyWageUsd,
  evaluatePlayerInterest,
} from './transfers/valuation.js';
export type {
  PlayerValuation,
  PlayerInterestEvaluation,
} from './transfers/valuation.js';

export {
  computeLoanDurationMonths,
  computeReservedTransferBudgetUsd,
  createTransferOffer,
  respondToTransferOffer,
  startContractNegotiation,
  submitContractOffer,
  withdrawContractNegotiation,
} from './transfers/negotiations.js';
export type {
  CreateTransferOfferInput,
  CreateTransferOfferResult,
  TransferOfferAction,
  TransferOfferResponseInput,
  TransferOfferResponseResult,
  StartContractNegotiationInput,
  StartContractNegotiationResult,
  SubmitContractOfferResult,
  WithdrawContractNegotiationResult,
} from './transfers/negotiations.js';

export {
  computeClubWeeklyWageCommitUsd,
  computeFfpStatus,
  computeClubFinancesSummary,
  applyBudgetSplit,
  recordMatchdayFinancesAndBonuses,
  processMonthlyFinances,
  computeRolloverPrizeAndBudgets,
} from './finances/ledger.js';
export type {
  MonthlyFinanceBreakdown,
  ClubFinancesSummary,
} from './finances/ledger.js';

export {
  executeTransfer,
  executeLoanActivation,
  recallLoanPlayer,
  settlePendingTransfersForDate,
  settleSeasonRolloverTransfersAndLoans,
} from './transfers/executor.js';
export type {
  ExecuteTransferInput,
  ExecuteTransferResult,
  ActivateLoanInput,
  ActivateLoanResult,
} from './transfers/executor.js';

export {
  FREE_AGENT_STAFF_CLUB_ID,
  COACHING_CATEGORIES,
  STAFF_ROLE_CAPS,
} from './types/m3.js';
export type {
  CoachingCategory,
  CoachingWorkload,
  StaffCoachingAssignment,
  CoachingMatrixEntry,
  ClubDelegationSettings,
  ScoutingTargetType,
  ScoutingAssignmentStatus,
  ScoutingAssignment,
  ScoutingKnowledgeEntry,
  MaskedAttrRange,
  MaskedAttrRecord,
  MaskedPlayerView,
  TrainingFocus,
  TrainingIntensity,
  ClubTrainingPlan,
  PlayerFocusArea,
  PlayerTrainingFocus,
  DevelopmentLogEntry,
  InjuryRiskLevel,
  MedicalActionType,
  PlayerInjuryRiskReport,
  SquadTier,
  U21Fixture,
  YouthIntakeStatus,
  YouthIntakeCandidate,
} from './types/m3.js';

export {
  createDefaultClubDelegation,
  recomputeClubStaffSummary,
  isCoachAssignableRole,
  getDefaultCoachingAssignments,
  computeCoachingMatrix,
  generateStaffMarketPool,
  hireStaffFromMarket,
  renewStaffContract,
  releaseStaffMember,
} from './staff/staff-manager.js';
export type { StaffContractOfferInput } from './staff/staff-manager.js';

export {
  getBaselineKnowledgePct,
  getKnowledgeForPlayer,
  maskPlayerForClub,
  advanceScoutingAssignments,
  applyDelegatedScouting,
  buildPlayerComparison,
} from './scouting/scouting.js';
export type {
  PlayerComparisonSide,
  PlayerComparisonResult,
} from './scouting/scouting.js';

export {
  DEFAULT_CLUB_TRAINING_PLAN,
  getOrDefaultClubTrainingPlan,
  applyDelegatedTraining,
  processWeeklyTraining,
} from './training/training.js';

export {
  computeClubRecoveryMultiplier,
  assessPlayerInjuryRisk,
  applyMedicalAction,
} from './medical/medical.js';

export {
  generateU21FixturesForLeague,
  simulateU21FixturesForDate,
  generateAnnualYouthIntake,
  decideYouthIntakeCandidate,
  setPlayerSquadTier,
} from './academy/academy.js';
export type { YouthIntakeDecision } from './academy/academy.js';

export {
  tickAiTransferMarket,
  generateOffersForListedPlayer,
  checkShortlistAndExpiryAlerts,
} from './transfers/ai-market.js';

export {
  scoreToManagerGrade,
  initializeBoardExpectations,
  scoreMatchForManager,
  applyMonthlyFinanceManagerCheck,
  findAvailableTakeoverClubs,
  takeOverClubAfterSacking,
} from './season/manager-performance.js';

export type {
  PlayerPromiseType,
  PlayerPromiseStatus,
  PlayerPromise,
  HierarchyTier,
  HierarchyEntry,
  LockerRoomSummary,
  PlayerConcernType,
  PlayerConcernSeverity,
  PlayerConcernStatus,
  PlayerConcern,
  DynamicsEventType,
  DynamicsEvent,
  PlayerChatTopic,
  PlayerChatOptionTone,
  PlayerChatOption,
  PlayerChatResult,
  TeamMeetingTone,
  TeamMeetingResult,
  PressConferenceKind,
  PressConferenceStatus,
  PressOptionTone,
  PressQuestionCategory,
  PressQuestionOption,
  PressQuestion,
  PressConference,
  PressResolutionResult,
  BoardRequestType,
  BoardRequestStatus,
  BoardRequest,
  BoardEvaluationResult,
  JobVacancyStatus,
  JobInterviewOption,
  JobInterviewQuestion,
  JobVacancy,
  ManagerHistoryReason,
  ManagerHistoryEntry,
  M4WorldFields,
} from './types/m4.js';

export {
  EXPECTED_MINUTES_SHARE,
  PLAYER_CHAT_COOLDOWN_DAYS,
  TEAM_MEETING_COOLDOWN_DAYS,
  computeLockerRoomHierarchy,
  evaluatePlayingTimeConcerns,
  getPlayerChatOptions,
  conductPlayerChat,
  holdTeamMeeting,
} from './dynamics/dynamics.js';
export type {
  PlayingTimeEvaluationResult,
  PlayerChatState,
} from './dynamics/dynamics.js';

export {
  generatePressConference,
  answerPressConference,
  delegatePressConference,
} from './media/press.js';

export {
  BOARD_REQUEST_COOLDOWN_DAYS,
  computeBoardRequestCost,
  evaluateBoardRequest,
  persuadeBoardRequest,
  processDueBoardRequests,
} from './board/board.js';

export {
  ensureVacanciesForUnemployed,
  processAiManagerChurn,
  buildJobInterview,
  evaluateJobInterview,
  switchUserClub,
} from './jobs/job-market.js';
export type {
  JobInterviewEvaluation,
  SwitchClubResult,
} from './jobs/job-market.js';

export type {
  CompetitionKind,
  CupCompetition,
  CupTie,
  EuropeanQualificationZone,
  EuropeanStandingRow,
  InternationalCapRecord,
  InternationalTournamentSummary,
  AwardType,
  AwardRecord,
  TrophyRecord,
  HallOfFameTransferHighlight,
  HallOfFameSummary,
  HolidayModeType,
  HolidayStopReason,
  HolidayOptions,
  HolidayResult,
  MatchShotOutcome,
  MatchShotPoint,
  HeatGridCell,
  ShotZoneBreakdown,
  MatchAnalyticsSummary,
} from './types/m5.js';

export {
  generateDomesticCups,
  resolveCupTie,
  advanceCupRound,
  processDomesticCupDay,
} from './competitions/cups.js';

export { buildEphemeralSquad } from './competitions/cup-match-helper.js';

export { applyLiveCupOrEuroMatchReport } from './competitions/live-cup-match.js';

export {
  generateEuropeanCompetitions,
  computeEuropeanStandings,
  processEuropeanMatchday,
} from './competitions/europe.js';

export { processInternationalBreak } from './internationals/internationals.js';

export {
  computeSeasonAwards,
  computeHallOfFame,
} from './awards/awards.js';

export { runHolidayMode } from './season/holiday.js';

export { buildMatchAnalytics } from './match/analytics.js';
