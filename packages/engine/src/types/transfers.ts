import type { AgreedPlayingTime } from './domain.js';

/** Canonical pseudo-club identifier for unattached Free Agents. */
export const FREE_AGENT_CLUB_ID = 'free-agent';

export type TransferStatus = 'NONE' | 'TRANSFER_LISTED' | 'LOAN_LISTED' | 'NOT_FOR_SALE';

export interface PlayerLoanInfo {
  parentClubId: string;
  startDate: string;
  endDate: string;
  wageSplitPct: number;
  monthlyFeeUsd: number;
  optionalBuyFeeUsd: number | null;
  mandatoryBuyFeeUsd: number | null;
  recallable: boolean;
}

export type TransferOfferType = 'PERMANENT' | 'LOAN';

export type TransferOfferStatus =
  | 'NEGOTIATING'
  | 'COUNTERED'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'WALKED_AWAY'
  | 'WITHDRAWN'
  | 'EXPIRED'
  | 'CONTRACT_STAGE'
  | 'COMPLETED';

export interface TransferInstallmentTerms {
  amountUsd: number;
  months: 12 | 24 | 36;
}

export interface TransferBonusTerms {
  afterAppearances?: { count: number; amountUsd: number };
  afterGoals?: { count: number; amountUsd: number };
}

export interface NegotiationLogEntry {
  round: number;
  actor: 'USER' | 'AI';
  action: string;
  summary: string;
  date?: string;
}

export interface TransferOffer {
  id: string;
  fromClubId: string;
  toClubId: string;
  playerId: string;
  offerType: TransferOfferType;
  upfrontFeeUsd: number;
  installments: TransferInstallmentTerms | null;
  bonuses: TransferBonusTerms;
  sellOnPct: number;
  loanWageSplitPct: number | null;
  monthlyLoanFeeUsd: number | null;
  optionalBuyFeeUsd: number | null;
  mandatoryBuyFeeUsd: number | null;
  loanEndDate: string | null;
  status: TransferOfferStatus;
  round: number;
  patience: number;
  lastActor: 'USER' | 'AI';
  negotiationLog: NegotiationLogEntry[];
  askingPriceUsd?: number | null;
  expiresDate: string;
  createdDate: string;
  updatedAt?: number;
}

export type ContractNegotiationType = 'TRANSFER' | 'FREE_AGENT' | 'BOSMAN' | 'RENEWAL';

export type ContractNegotiationStatus =
  | 'OPEN'
  | 'COUNTERED'
  | 'ACCEPTED'
  | 'WALKED_AWAY'
  | 'WITHDRAWN'
  | 'EXPIRED'
  | 'COMPLETED';

export interface ContractTermsProposal {
  wageWeeklyUsd: number;
  contractYears: number;
  agreedPlayingTime: AgreedPlayingTime;
  appearanceBonusUsd: number;
  goalBonusUsd: number;
  cleanSheetBonusUsd: number;
  releaseClauseUsd: number | null;
  signingBonusUsd: number;
}

export interface ContractNegotiation {
  id: string;
  playerId: string;
  clubId: string;
  linkedOfferId: string | null;
  negotiationType: ContractNegotiationType;
  status: ContractNegotiationStatus;
  round: number;
  patience: number;
  currentDemand: ContractTermsProposal;
  lastOffer: ContractTermsProposal | null;
  negotiationLog: NegotiationLogEntry[];
  createdDate: string;
  updatedAt?: number;
}

export interface ActiveLoan {
  id: string;
  playerId: string;
  parentClubId: string;
  borrowingClubId: string;
  startDate: string;
  endDate: string;
  wageSplitPct: number;
  monthlyFeeUsd: number;
  optionalBuyFeeUsd: number | null;
  mandatoryBuyFeeUsd: number | null;
  recallable?: boolean;
  preAgreedContract: ContractTermsProposal | null;
  status: 'ACTIVE' | 'COMPLETED' | 'EXERCISED';
}

export interface PendingTransferLoanTerms {
  endDate: string;
  wageSplitPct: number;
  monthlyFeeUsd: number;
  optionalBuyFeeUsd: number | null;
  mandatoryBuyFeeUsd: number | null;
  recallable?: boolean;
  preAgreedContract?: ContractTermsProposal | null;
}

export interface PendingTransfer {
  id: string;
  playerId: string;
  fromClubId: string;
  toClubId: string;
  transferType: 'PERMANENT' | 'LOAN' | 'BOSMAN';
  effectiveDate: string;
  feeUsd: number;
  installmentAmountUsd: number;
  installmentMonths: 0 | 12 | 24 | 36;
  bonuses: TransferBonusTerms;
  sellOnPct: number;
  contractTerms: ContractTermsProposal | null;
  loanTerms: PendingTransferLoanTerms | null;
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED';
}

export interface InstallmentSchedule {
  id: string;
  fromClubId: string;
  toClubId: string;
  playerId: string;
  monthlyAmountUsd: number;
  remainingMonths: number;
  nextDueDate: string;
}

export interface TransferClause {
  id: string;
  fromClubId: string;
  toClubId: string;
  playerId: string;
  clauseType: 'AFTER_APPEARANCES' | 'AFTER_GOALS';
  threshold: number;
  currentProgress: number;
  payoutUsd: number;
  status: 'ACTIVE' | 'PAID' | 'EXPIRED';
}

export type TransferHistoryType =
  | 'PERMANENT'
  | 'LOAN'
  | 'FREE_AGENT'
  | 'BOSMAN'
  | 'LOAN_BUYOUT'
  | 'LOAN_RETURN'
  | 'RELEASED';

export interface TransferHistoryEntry {
  id: string;
  seasonYear: number;
  date: string;
  playerId: string;
  playerName: string;
  fromClubId: string;
  fromClubName: string;
  toClubId: string;
  toClubName: string;
  transferType: TransferHistoryType;
  feeUsd: number;
}

export interface ShortlistEntry {
  clubId: string;
  playerId: string;
  addedDate: string;
}

export type FinanceCategory =
  | 'MATCHDAY'
  | 'TV_BROADCAST'
  | 'SPONSORSHIP'
  | 'PRIZE_MONEY'
  | 'PLAYER_WAGES'
  | 'STAFF_WAGES'
  | 'FACILITIES'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'INSTALLMENTS'
  | 'LOAN_FEES'
  | 'SIGNING_BONUSES'
  | 'CONTRACT_BONUSES'
  | 'TRANSFER_CLAUSES';

export interface FinanceLedgerEntry {
  id: string;
  clubId: string;
  seasonYear: number;
  month: string;
  date: string;
  category: FinanceCategory;
  amountUsd: number;
  description: string;
}

export type FfpStatus = 'COMPLIANT' | 'AT_RISK' | 'EMBARGO';

export interface FfpSummary {
  status: FfpStatus;
  seasonIncomeUsd: number;
  seasonExpenseUsd: number;
  seasonNetUsd: number;
  maxAllowedLossUsd: number;
  projectedBreachUsd: number;
  wageToRevenueRatio: number;
  balanceUsd: number;
  summaryMessage: string;
}

export type ManagerGrade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';

export interface BoardUltimatum {
  issuedDate: string;
  matchesRequired: number;
  matchesPlayed: number;
  pointsRequired: number;
  pointsEarned: number;
  description: string;
}

export interface ManagerCareerRecord {
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
}

export interface ManagerPerformanceState {
  performanceScore: number;
  grade: ManagerGrade;
  lossStreak: number;
  winStreak: number;
  ultimatum: BoardUltimatum | null;
  status: 'ACTIVE' | 'SACKED';
  sackReason: string | null;
  careerRecord: ManagerCareerRecord;
  lastWarningDate?: string | null;
}

export type BoardExpectationStatus = 'ON_TRACK' | 'AT_RISK' | 'FAILED';

export interface BoardExpectation {
  id: string;
  clubId: string;
  seasonYear: number;
  competitionId: string;
  expectationType: string;
  targetValue: string;
  targetMaxPosition?: number;
  importance: 'REQUIRED' | 'IMPORTANT' | 'PREFERRED';
  boardConfidence: number;
  status: BoardExpectationStatus;
  updatedAt?: number;
}

export type TransferWindowName = 'SUMMER' | 'WINTER' | 'CLOSED';

export interface TransferWindowStatus {
  nationCode: string;
  isOpen: boolean;
  windowName: TransferWindowName;
  openDate: string | null;
  closeDate: string | null;
  nextOpenDate: string;
  daysRemaining: number;
  isDeadlineDay: boolean;
}
