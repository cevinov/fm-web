import type { WorldSnapshot } from './domain.js';

export type CompetitionKind = 'DOMESTIC_CUP' | 'CHAMPIONS_CUP' | 'EUROPA_CUP';

export interface CupCompetition {
  id: string;
  kind: CompetitionKind;
  name: string;
  nationId?: string;
  seasonYear: number;
  currentRound: number;
  totalRounds: number;
  status: 'ACTIVE' | 'COMPLETED';
  winnerClubId?: string;
  runnerUpClubId?: string;
}

export interface CupTie {
  id: string;
  competitionId: string;
  kind: CompetitionKind;
  seasonYear: number;
  roundNumber: number;
  roundName: string;
  leg: 1 | 2;
  date: string;
  homeClubId: string;
  awayClubId: string;
  status: 'SCHEDULED' | 'PLAYED';
  homeGoals?: number;
  awayGoals?: number;
  extraTime?: boolean;
  etHomeGoals?: number;
  etAwayGoals?: number;
  penHomeGoals?: number;
  penAwayGoals?: number;
  winnerClubId?: string;
  prizeUsd?: number;
}

export type EuropeanQualificationZone = 'AUTO_R16' | 'PLAYOFF' | 'ELIMINATED';

export interface EuropeanStandingRow {
  competitionId: string;
  seasonYear: number;
  clubId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  qualifiedZone: EuropeanQualificationZone;
}

export interface InternationalCapRecord {
  playerId: string;
  caps: number;
  goals: number;
  lastCalledUpDate?: string;
}

export interface InternationalTournamentSummary {
  id: string;
  seasonYear: number;
  name: string;
  winnerNation: string;
  runnerUpNation: string;
  goldenBootPlayerName: string;
  goldenBootGoals: number;
  summary: string;
  date: string;
}

export type AwardType =
  | 'GOLDEN_BOOT'
  | 'TOP_ASSISTER'
  | 'PLAYER_OF_THE_SEASON'
  | 'YOUNG_PLAYER_OF_THE_SEASON'
  | 'MANAGER_OF_THE_SEASON'
  | 'EUROPEAN_PLAYER_OF_THE_YEAR'
  | 'EUROPEAN_BEST_XI';

export interface AwardRecord {
  id: string;
  seasonYear: number;
  competitionId: string;
  competitionName: string;
  awardType: AwardType;
  winnerId: string;
  winnerName: string;
  clubId: string;
  clubName: string;
  statLine: string;
}

export interface TrophyRecord {
  id: string;
  clubId: string;
  managerName: string;
  competitionId: string;
  competitionName: string;
  kind: CompetitionKind | 'LEAGUE';
  seasonYear: number;
  date: string;
}

export interface HallOfFameTransferHighlight {
  playerName: string;
  fromClubName: string;
  toClubName: string;
  feeUsd: number;
  date: string;
}

export interface HallOfFameSummary {
  managerName: string;
  totalMatches: number;
  totalWins: number;
  totalDraws: number;
  totalLosses: number;
  winRatePct: number;
  pointsPerGame: number;
  trophiesWon: number;
  awardsWon: number;
  biggestTransferIn?: HallOfFameTransferHighlight;
  trophies: TrophyRecord[];
  recentAwards: AwardRecord[];
}

export type HolidayModeType =
  | 'NEXT_MATCH'
  | '1_WEEK'
  | '1_MONTH'
  | 'END_OF_SEASON'
  | 'UNTIL_DATE';

export type HolidayStopReason =
  | 'TARGET_REACHED'
  | 'NEXT_MATCH'
  | 'SEASON_COMPLETE'
  | 'TRANSFER_OFFER'
  | 'CRITICAL_INJURY'
  | 'ULTIMATUM_OR_SACKED'
  | 'MAX_DAYS_CAP';

export interface HolidayOptions {
  mode: HolidayModeType;
  userClubId: string;
  untilDate?: string;
  stopOnTransferOffer?: boolean;
  stopOnCriticalInjury?: boolean;
  stopOnUltimatumOrSacked?: boolean;
  maxDays?: number;
}

export interface HolidayResult {
  world: WorldSnapshot;
  daysAdvanced: number;
  matchesPlayed: number;
  won: number;
  drawn: number;
  lost: number;
  stoppedReason: HolidayStopReason;
  stopDate: string;
}

export type MatchShotOutcome =
  | 'GOAL'
  | 'SAVED'
  | 'WOODWORK'
  | 'OFF_TARGET'
  | 'PENALTY_MISSED';

export interface MatchShotPoint {
  id: string;
  minute: number;
  side: 'home' | 'away';
  playerId?: string;
  x: number;
  y: number;
  xg: number;
  outcome: MatchShotOutcome;
  isPenalty: boolean;
  text: string;
}

export interface HeatGridCell {
  col: number;
  row: number;
  homeIntensity: number;
  awayIntensity: number;
  totalIntensity: number;
}

export interface ShotZoneBreakdown {
  sixYard: number;
  penaltyBox: number;
  outsideBox: number;
}

export interface MatchAnalyticsSummary {
  fixtureId: string;
  homeClubId: string;
  awayClubId: string;
  shots: MatchShotPoint[];
  heatGrid: HeatGridCell[];
  summary: {
    homeAvgXgPerShot: number;
    awayAvgXgPerShot: number;
    homeBigChanceConversionPct: number;
    awayBigChanceConversionPct: number;
    homeShotsByZone: ShotZoneBreakdown;
    awayShotsByZone: ShotZoneBreakdown;
  };
}
