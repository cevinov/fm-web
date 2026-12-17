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
export { generateStarterWorld } from './world/generator.js';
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
