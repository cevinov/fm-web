import type { Tactic } from './tactics.js';
import type { MatchReport } from './match.js';
import type {
  ActiveLoan,
  BoardExpectation,
  ContractNegotiation,
  FinanceLedgerEntry,
  InstallmentSchedule,
  ManagerPerformanceState,
  PendingTransfer,
  PlayerLoanInfo,
  ShortlistEntry,
  TransferClause,
  TransferHistoryEntry,
  TransferOffer,
  TransferStatus,
} from './transfers.js';
import type {
  ClubDelegationSettings,
  ClubTrainingPlan,
  DevelopmentLogEntry,
  PlayerTrainingFocus,
  ScoutingAssignment,
  ScoutingKnowledgeEntry,
  SquadTier,
  StaffCoachingAssignment,
  U21Fixture,
  YouthIntakeCandidate,
} from './m3.js';
import type {
  BoardRequest,
  DynamicsEvent,
  JobVacancy,
  ManagerHistoryEntry,
  PlayerConcern,
  PlayerPromise,
  PressConference,
} from './m4.js';
import type {
  AwardRecord,
  CupCompetition,
  CupTie,
  EuropeanStandingRow,
  InternationalCapRecord,
  InternationalTournamentSummary,
  TrophyRecord,
} from './m5.js';

/** Standard 14 Football Manager positional codes. */
export const POSITION_CODES = [
  'GK',
  'DL',
  'DC',
  'DR',
  'WBL',
  'DM',
  'WBR',
  'ML',
  'MC',
  'MR',
  'AML',
  'AMC',
  'AMR',
  'ST',
] as const;

export type PositionCode = (typeof POSITION_CODES)[number];

export type PreferredFoot = 'LEFT' | 'RIGHT' | 'BOTH';

export type KnockSeverity = 0 | 1 | 2;

export type AgreedPlayingTime =
  | 'STAR_PLAYER'
  | 'IMPORTANT_PLAYER'
  | 'REGULAR_STARTER'
  | 'SQUAD_PLAYER'
  | 'IMPACT_SUB'
  | 'FRINGE_PLAYER'
  | 'YOUTH_PROSPECT';

/** 14 technical outfield attributes (1..20 scale). */
export interface PlayerTechnicalAttrs {
  corners: number;
  crossing: number;
  dribbling: number;
  finishing: number;
  firstTouch: number;
  freeKickTaking: number;
  heading: number;
  longShots: number;
  longThrows: number;
  marking: number;
  passing: number;
  penaltyTaking: number;
  tackling: number;
  technique: number;
}

/** 14 mental attributes (1..20 scale). */
export interface PlayerMentalAttrs {
  aggression: number;
  anticipation: number;
  bravery: number;
  composure: number;
  concentration: number;
  decisions: number;
  determination: number;
  flair: number;
  leadership: number;
  offTheBall: number;
  positioning: number;
  teamwork: number;
  vision: number;
  workRate: number;
}

/** 8 physical attributes (1..20 scale). */
export interface PlayerPhysicalAttrs {
  acceleration: number;
  agility: number;
  balance: number;
  jumpingReach: number;
  naturalFitness: number;
  pace: number;
  stamina: number;
  strength: number;
}

/** 10 goalkeeping attributes (1..20 scale). */
export interface PlayerGkAttrs {
  aerialReach: number;
  commandOfArea: number;
  communication: number;
  eccentricity: number;
  firstTouch: number;
  handling: number;
  kicking: number;
  oneOnOnes: number;
  reflexes: number;
  rushingOut: number;
}

/** 10 hidden simulation and ability attributes (ca/pa 1..200, others 1..20). */
export interface PlayerHiddenAttrs {
  ca: number;
  pa: number;
  consistency: number;
  importantMatches: number;
  injuryProneness: number;
  professionalism: number;
  ambition: number;
  loyalty: number;
  temperament: number;
  adaptability: number;
}

export interface PlayerSeasonStats {
  appearances: number;
  goals: number;
  assists: number;
  yellowCards: number;
  redCards: number;
  avgRating: number;
  minutes: number;
}

export interface PlayerCareerStats {
  appearances: number;
  goals: number;
  assists: number;
  avgRating: number;
}

export interface Player {
  id: string;
  clubId: string;
  name: string;
  shortName: string;
  nationality: string;
  age: number;
  dateOfBirth: string;
  preferredFoot: PreferredFoot;
  positions: Record<PositionCode, number>;
  primaryPosition: PositionCode;
  technical: PlayerTechnicalAttrs;
  mental: PlayerMentalAttrs;
  physical: PlayerPhysicalAttrs;
  goalkeeping: PlayerGkAttrs;
  hidden: PlayerHiddenAttrs;
  condition: number;
  sharpness: number;
  fatigue: number;
  morale: number;
  form: number;
  knockSeverity: KnockSeverity;
  injuryDaysRemaining: number;
  injuryType: string | null;
  suspendedMatches: number;
  shirtNumber: number;
  marketValueUsd: number;
  wageWeeklyUsd: number;
  contractExpiry: string;
  agreedPlayingTime: AgreedPlayingTime;
  seasonStats: PlayerSeasonStats;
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

/** Club infrastructure ratings (1..20 scale). */
export interface ClubFacilities {
  training: number;
  youth: number;
  medical: number;
  youthRecruitment: number;
  juniorCoaching: number;
}

/** Cached aggregate staff quality ratings per club (1..20 scale). */
export interface ClubStaffSummary {
  coaching: number;
  tacticalPrep: number;
  medical: number;
  sportsScience: number;
  scouting: number;
  youthDev: number;
}

export type StaffRole =
  | 'ASSISTANT_MANAGER'
  | 'HEAD_OF_YOUTH'
  | 'COACH'
  | 'GK_COACH'
  | 'FITNESS_COACH'
  | 'CHIEF_SCOUT'
  | 'SCOUT'
  | 'CHIEF_PHYSIO'
  | 'PHYSIO'
  | 'DIRECTOR_OF_FOOTBALL';

/** 16 FM staff attributes (1..20 scale). */
export interface StaffAttributes {
  attacking: number;
  defending: number;
  tactical: number;
  technical: number;
  mental: number;
  fitness: number;
  goalkeeping: number;
  workingWithYoungsters: number;
  judgingPlayerAbility: number;
  judgingPlayerPotential: number;
  tacticalKnowledge: number;
  physiotherapy: number;
  sportsScience: number;
  motivating: number;
  determination: number;
  levelOfDiscipline: number;
}

export interface StaffProfile {
  id: string;
  clubId: string;
  name: string;
  nationality: string;
  age: number;
  role: StaffRole;
  attributes: StaffAttributes;
  wageWeeklyUsd: number;
  contractExpiry: string;
  reputation?: number;
}

export interface Club {
  id: string;
  slotKey: string;
  name: string;
  shortName: string;
  nationId: string;
  leagueId: string;
  isOuterWorld: boolean;
  primaryColor: string;
  secondaryColor: string;
  reputation: number;
  stadiumName: string;
  stadiumCapacity: number;
  balanceUsd: number;
  transferBudgetUsd: number;
  wageBudgetWeeklyUsd: number;
  facilities: ClubFacilities;
  staffSummary: ClubStaffSummary;
  tacticalCohesion?: number;
  rivalClubIds?: string[];
  boardConfidence?: number;
}

export interface Nation {
  id: string;
  code: string;
  name: string;
  reputation?: number;
}

export interface League {
  id: string;
  slotKey: string;
  nationId: string;
  name: string;
  tier: number;
  teamCount: number;
  promotionSpots: number;
  promotionPlayoffSpots: number;
  relegationSpots: number;
  relegationPlayoffSpots: number;
  reputation: number;
}

export interface Fixture {
  id: string;
  leagueId: string;
  seasonYear: number;
  round: number;
  date: string;
  homeClubId: string;
  awayClubId: string;
  status: 'SCHEDULED' | 'PLAYED';
  homeGoals: number | null;
  awayGoals: number | null;
  isDerby?: boolean;
  attendance?: number;
}

export interface StandingRow {
  position: number;
  clubId: string;
  clubName?: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  form?: Array<'W' | 'D' | 'L'>;
  zone?: 'PROMOTION' | 'PLAYOFF' | 'RELEGATION_PLAYOFF' | 'RELEGATION' | 'NONE';
}

export type InboxCategory =
  | 'MATCH'
  | 'INJURY'
  | 'LEAGUE'
  | 'BOARD'
  | 'TRANSFER'
  | 'TRAINING'
  | 'NEWS'
  | 'SYSTEM';

export interface InboxMessage {
  id: string;
  date: string;
  category: InboxCategory;
  subject: string;
  body: string;
  sender: string;
  read: boolean;
  mandatoryAction?: boolean;
  relatedFixtureId?: string;
  relatedClubId?: string;
  relatedPlayerId?: string;
  relatedOfferId?: string;
}

export interface SeasonSummary {
  seasonYear: number;
  leagueWinners: Record<string, string>;
  promotions: Array<{ clubId: string; fromLeagueId: string; toLeagueId: string }>;
  relegations: Array<{ clubId: string; fromLeagueId: string; toLeagueId: string }>;
}

/** Complete serializable game world state for a career save. */
export interface WorldSnapshot {
  seed: number;
  seasonYear: number;
  currentDate: string;
  nations: Nation[];
  leagues: League[];
  clubs: Club[];
  players: Player[];
  staff: StaffProfile[];
  tactics: Record<string, Tactic>;
  fixtures: Fixture[];
  inbox: InboxMessage[];
  matchReports?: Record<string, MatchReport>;
  seasonHistory?: SeasonSummary[];
  transferOffers?: TransferOffer[];
  contractNegotiations?: ContractNegotiation[];
  activeLoans?: ActiveLoan[];
  pendingTransfers?: PendingTransfer[];
  installmentSchedules?: InstallmentSchedule[];
  transferClauses?: TransferClause[];
  transferHistory?: TransferHistoryEntry[];
  shortlist?: ShortlistEntry[];
  financeLedger?: FinanceLedgerEntry[];
  managerState?: ManagerPerformanceState;
  boardExpectations?: BoardExpectation[];
  revealAttributes?: boolean;
  scoutingAssignments?: ScoutingAssignment[];
  scoutingKnowledge?: ScoutingKnowledgeEntry[];
  trainingPlans?: ClubTrainingPlan[];
  playerTrainingFocus?: PlayerTrainingFocus[];
  developmentLog?: DevelopmentLogEntry[];
  u21Fixtures?: U21Fixture[];
  youthIntakes?: YouthIntakeCandidate[];
  staffCoachingAssignments?: StaffCoachingAssignment[];
  clubDelegation?: ClubDelegationSettings[];
  playerConcerns?: PlayerConcern[];
  playerPromises?: PlayerPromise[];
  dynamicsLog?: DynamicsEvent[];
  pressConferences?: PressConference[];
  boardRequests?: BoardRequest[];
  jobVacancies?: JobVacancy[];
  managerHistory?: ManagerHistoryEntry[];
  mediaHeat?: number;
  lastTeamMeetingDate?: string | null;
  cupCompetitions?: CupCompetition[];
  cupTies?: CupTie[];
  europeanStandings?: EuropeanStandingRow[];
  awardsHistory?: AwardRecord[];
  trophies?: TrophyRecord[];
  internationalStats?: InternationalCapRecord[];
  internationalTournaments?: InternationalTournamentSummary[];
}
