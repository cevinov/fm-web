import type {
  ClubFacilities,
  PlayerGkAttrs,
  PlayerHiddenAttrs,
  PlayerMentalAttrs,
  PlayerPhysicalAttrs,
  PlayerTechnicalAttrs,
  PositionCode,
  PreferredFoot,
} from './domain.js';

export interface SparsePlayerInput {
  id?: string;
  clubId: string;
  name: string;
  shortName?: string;
  nationality?: string;
  age?: number;
  dateOfBirth?: string;
  preferredFoot?: PreferredFoot;
  primaryPosition: PositionCode;
  secondaryPositions?: PositionCode[];
  overall?: number;
  potential?: number;
  marketValueUsd?: number;
  wageWeeklyUsd?: number;
  contractExpiry?: string;
  shirtNumber?: number;
  partialTechnical?: Partial<PlayerTechnicalAttrs>;
  partialMental?: Partial<PlayerMentalAttrs>;
  partialPhysical?: Partial<PlayerPhysicalAttrs>;
  partialGoalkeeping?: Partial<PlayerGkAttrs>;
}

export interface FmPackClub {
  slotKey?: string;
  leagueSlotKey: string;
  name: string;
  shortName?: string;
  primaryColor?: string;
  secondaryColor?: string;
  reputation?: number;
  stadiumName?: string;
  stadiumCapacity?: number;
  balanceUsd?: number;
  transferBudgetUsd?: number;
  wageBudgetWeeklyUsd?: number;
  facilities?: Partial<ClubFacilities>;
}

export interface FmPackPlayer {
  id?: string;
  clubName: string;
  clubSlotKey?: string;
  name: string;
  shortName: string;
  nationality: string;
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
}

export type FmPackSource =
  | 'eafc-csv'
  | 'json-full'
  | 'json-override'
  | 'json-sparse';

export interface FmPackV1 {
  schemaVersion: 'fm-pack-v1';
  id?: string;
  name: string;
  seasonYear: number;
  source: FmPackSource;
  clubs: FmPackClub[];
  players: FmPackPlayer[];
  sparsePlayers?: SparsePlayerInput[];
  clubOverrides?: Array<Partial<FmPackClub> & { slotKey: string }>;
}

export interface PackImportResult {
  pack: FmPackV1 | null;
  errors: string[];
  warnings: string[];
  stats?: {
    clubsParsed: number;
    playersParsed: number;
    rowsSkipped: number;
  };
}

export interface PackValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  pack?: FmPackV1;
}
