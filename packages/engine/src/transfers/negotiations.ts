import type { SeededRng } from '../prng.js';
import type { AgreedPlayingTime, Club, Player, PositionCode, WorldSnapshot } from '../types/domain.js';
import {
  FREE_AGENT_CLUB_ID,
  type ContractNegotiation,
  type ContractNegotiationType,
  type ContractTermsProposal,
  type PendingTransfer,
  type TransferBonusTerms,
  type TransferInstallmentTerms,
  type TransferOffer,
  type TransferOfferStatus,
  type TransferOfferType,
} from '../types/transfers.js';
import { diffIsoDays, isBosmanEligible } from './windows.js';
import {
  calculatePlayerValuation,
  computeFairWeeklyWageUsd,
  evaluatePlayerInterest,
} from './valuation.js';

export interface CreateTransferOfferInput {
  fromClubId: string;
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
  actor?: 'USER' | 'AI';
}

export interface CreateTransferOfferResult {
  offer: TransferOffer;
  immediateLoanAccepted?: boolean;
  error?: string;
}

export type TransferOfferAction = 'ACCEPT' | 'COUNTER' | 'REJECT' | 'WITHDRAW' | 'DEFER';

export interface TransferOfferResponseInput {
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

export interface TransferOfferResponseResult {
  offer: TransferOffer;
  immediateLoanAccepted?: boolean;
  error?: string;
}

export interface StartContractNegotiationInput {
  playerId: string;
  clubId: string;
  negotiationType: ContractNegotiationType;
  linkedOfferId?: string | null;
  linkedLoanId?: string | null;
  proposedPlayingTime?: AgreedPlayingTime;
}

export interface StartContractNegotiationResult {
  negotiation?: ContractNegotiation;
  error?: string;
}

export interface SubmitContractOfferResult {
  negotiation: ContractNegotiation;
  signed: boolean;
  error?: string;
}

export interface WithdrawContractNegotiationResult {
  negotiation?: ContractNegotiation;
  linkedOffer?: TransferOffer;
  error?: string;
}

const ACTIVE_BUDGET_OFFER_STATUSES: ReadonlySet<TransferOfferStatus> = new Set([
  'NEGOTIATING',
  'COUNTERED',
  'ACCEPTED',
  'CONTRACT_STAGE',
]);

const PLAYING_TIME_RANK: Record<AgreedPlayingTime, number> = {
  STAR_PLAYER: 6,
  IMPORTANT_PLAYER: 5,
  REGULAR_STARTER: 4,
  SQUAD_PLAYER: 3,
  IMPACT_SUB: 2,
  FRINGE_PLAYER: 1,
  YOUTH_PROSPECT: 1,
};

const ATTACKING_POSITIONS: ReadonlySet<PositionCode> = new Set([
  'ST',
  'AML',
  'AMR',
  'AMC',
  'ML',
  'MR',
]);

const DEFENSIVE_POSITIONS: ReadonlySet<PositionCode> = new Set([
  'GK',
  'DC',
  'DL',
  'DR',
  'WBL',
  'WBR',
  'DM',
]);

const WALK_AWAY_COOLDOWN_DAYS = 14;
const MAX_NEGOTIATION_ROUNDS = 5;
const MIN_SELLER_SQUAD_SIZE = 18;
const MIN_SELLER_GK_COUNT = 2;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundToStep(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value / step) * step;
}

function roundTransferAmount(value: number): number {
  const safe = Math.max(0, Number.isFinite(value) ? value : 0);
  const step = safe >= 5_000_000 ? 100_000 : 25_000;
  return Math.round(safe / step) * step;
}

function addIsoDays(isoDate: string, days: number): string {
  const parts = isoDate.split('-');
  const y = Number.parseInt(parts[0] ?? '2025', 10);
  const m = Number.parseInt(parts[1] ?? '7', 10);
  const d = Number.parseInt(parts[2] ?? '1', 10);
  const ms = Date.UTC(y, m - 1, d) + Math.round(days) * 86_400_000;
  const dt = new Date(ms);
  const yyyy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatUsdShort(amount: number): string {
  if (amount >= 1_000_000) {
    return `$${(amount / 1_000_000).toFixed(2).replace(/\.00$/, '')}M`;
  }
  if (amount >= 1_000) {
    return `$${Math.round(amount / 1_000)}K`;
  }
  return `$${Math.round(amount)}`;
}

/**
 * Computes integer loan months between `startDate` and `endDate` (clamped to 1..12).
 */
export function computeLoanDurationMonths(
  startDate: string,
  endDate: string | null | undefined,
): number {
  if (!endDate) {
    return 10;
  }
  const days = diffIsoDays(startDate, endDate);
  if (!Number.isFinite(days) || days <= 0) {
    return 1;
  }
  return clamp(Math.round(days / 30.4375), 1, 12);
}

function computeOfferBudgetCommitmentUsd(offer: TransferOffer): number {
  const upfront = Math.max(0, Number.isFinite(offer.upfrontFeeUsd) ? offer.upfrontFeeUsd : 0);
  if (offer.offerType === 'LOAN') {
    const monthly = Math.max(
      0,
      typeof offer.monthlyLoanFeeUsd === 'number' && Number.isFinite(offer.monthlyLoanFeeUsd)
        ? offer.monthlyLoanFeeUsd
        : 0,
    );
    const months = computeLoanDurationMonths(offer.createdDate, offer.loanEndDate);
    return upfront + monthly * months;
  }
  const installmentAmt = Math.max(
    0,
    offer.installments && Number.isFinite(offer.installments.amountUsd)
      ? offer.installments.amountUsd
      : 0,
  );
  return upfront + installmentAmt;
}

function computePendingBudgetCommitmentUsd(pt: PendingTransfer): number {
  const fee = Math.max(0, Number.isFinite(pt.feeUsd) ? pt.feeUsd : 0);
  const installment = Math.max(
    0,
    Number.isFinite(pt.installmentAmountUsd) ? pt.installmentAmountUsd : 0,
  );
  const signingBonus = Math.max(
    0,
    pt.contractTerms && Number.isFinite(pt.contractTerms.signingBonusUsd)
      ? pt.contractTerms.signingBonusUsd
      : 0,
  );
  let loanTotal = 0;
  if (pt.transferType === 'LOAN' && pt.loanTerms && pt.loanTerms.monthlyFeeUsd > 0) {
    const months = computeLoanDurationMonths(pt.effectiveDate, pt.loanTerms.endDate);
    loanTotal = pt.loanTerms.monthlyFeeUsd * months;
  }
  return fee + installment + signingBonus + loanTotal;
}

/**
 * Sums all active outgoing transfer/loan commitments for `clubId` across open
 * `TransferOffer`s (`NEGOTIATING`, `COUNTERED`, `ACCEPTED`, `CONTRACT_STAGE`) and
 * `PENDING` `PendingTransfer`s so concurrent bids cannot double-spend `transferBudgetUsd`.
 */
export function computeReservedTransferBudgetUsd(
  clubId: string,
  offers: TransferOffer[],
  pending: PendingTransfer[],
): number {
  let reserved = 0;
  for (const offer of offers) {
    if (offer.fromClubId === clubId && ACTIVE_BUDGET_OFFER_STATUSES.has(offer.status)) {
      // Do not lock up buyer budget on an unaccepted AI seller counter-ask
      // (it may exceed the club's budget; ACCEPT/COUNTER re-validates budget).
      if (offer.status === 'COUNTERED' && offer.lastActor === 'AI') {
        continue;
      }
      reserved += computeOfferBudgetCommitmentUsd(offer);
    }
  }
  for (const pt of pending) {
    if (pt.toClubId === clubId && pt.status === 'PENDING') {
      reserved += computePendingBudgetCommitmentUsd(pt);
    }
  }
  return Math.round(reserved);
}

function computeEffectivePermanentBidValue(
  offer: TransferOffer,
  player: Player,
  marketValueUsd: number,
): number {
  const upfront = Math.max(0, offer.upfrontFeeUsd);
  const installmentVal = Math.max(0, offer.installments?.amountUsd ?? 0) * 0.88;

  let expectedBonuses = 0;
  if (offer.bonuses.afterAppearances && offer.bonuses.afterAppearances.amountUsd > 0) {
    const count = Math.max(1, offer.bonuses.afterAppearances.count);
    const prob = count <= 30 ? 0.6 : count <= 60 ? 0.55 : 0.42;
    expectedBonuses += offer.bonuses.afterAppearances.amountUsd * prob;
  }
  if (offer.bonuses.afterGoals && offer.bonuses.afterGoals.amountUsd > 0) {
    const isScorer = ATTACKING_POSITIONS.has(player.primaryPosition) || player.primaryPosition === 'MC';
    const prob = isScorer ? 0.55 : 0.25;
    expectedBonuses += offer.bonuses.afterGoals.amountUsd * prob;
  }

  let sellOnValue = 0;
  if (offer.sellOnPct > 0 && player.age <= 26) {
    const resaleFactor = player.age <= 22 ? 1.25 : 1.0;
    const rawSellOn = marketValueUsd * resaleFactor * (clamp(offer.sellOnPct, 0, 25) / 100) * 0.45;
    sellOnValue = Math.min(rawSellOn, marketValueUsd * 0.2);
  }

  return upfront + installmentVal + expectedBonuses + sellOnValue;
}

function isReleaseClauseTriggered(offer: TransferOffer, player: Player): boolean {
  return (
    offer.offerType === 'PERMANENT' &&
    typeof player.releaseClauseUsd === 'number' &&
    Number.isFinite(player.releaseClauseUsd) &&
    player.releaseClauseUsd > 0 &&
    offer.upfrontFeeUsd >= player.releaseClauseUsd
  );
}

function violatesSellerSquadGuard(
  world: WorldSnapshot,
  sellingClubId: string,
  player: Player,
): { blocked: boolean; reason: string } {
  const squad = world.players.filter((p) => p.clubId === sellingClubId);
  const pendingDepartures = (world.pendingTransfers ?? []).filter(
    (pt) =>
      pt.fromClubId === sellingClubId &&
      pt.status === 'PENDING' &&
      pt.playerId !== player.id,
  );
  const pendingOutIds = new Set(pendingDepartures.map((pt) => pt.playerId));

  const effectiveTotalAfterSale =
    squad.filter((p) => !pendingOutIds.has(p.id) && p.id !== player.id).length;
  if (effectiveTotalAfterSale < MIN_SELLER_SQUAD_SIZE) {
    return {
      blocked: true,
      reason: `Selling club rejected the offer: parting with ${player.shortName} would leave fewer than ${MIN_SELLER_SQUAD_SIZE} squad players.`,
    };
  }

  if (player.primaryPosition === 'GK') {
    const remainingGks = squad.filter(
      (p) => p.primaryPosition === 'GK' && !pendingOutIds.has(p.id) && p.id !== player.id,
    ).length;
    if (remainingGks < MIN_SELLER_GK_COUNT) {
      return {
        blocked: true,
        reason: `Selling club rejected the offer: parting with ${player.shortName} would leave fewer than ${MIN_SELLER_GK_COUNT} goalkeepers.`,
      };
    }
  }

  return { blocked: false, reason: '' };
}

function buildStubRejectedOffer(
  world: WorldSnapshot,
  input: CreateTransferOfferInput,
  toClubId: string,
  reason: string,
): TransferOffer {
  const defaultLoanEnd = `${world.seasonYear + 1}-06-30`;
  return {
    id: `offer-invalid-${input.fromClubId}-${input.playerId}`,
    fromClubId: input.fromClubId,
    toClubId,
    playerId: input.playerId,
    offerType: input.offerType,
    upfrontFeeUsd: Math.max(0, input.upfrontFeeUsd ?? 0),
    installments: input.installments ?? null,
    bonuses: input.bonuses ? { ...input.bonuses } : {},
    sellOnPct: clamp(input.sellOnPct ?? 0, 0, 25),
    loanWageSplitPct: input.offerType === 'LOAN' ? clamp(input.loanWageSplitPct ?? 100, 0, 100) : null,
    monthlyLoanFeeUsd: input.offerType === 'LOAN' ? Math.max(0, input.monthlyLoanFeeUsd ?? 0) : null,
    optionalBuyFeeUsd: input.optionalBuyFeeUsd ?? null,
    mandatoryBuyFeeUsd: input.mandatoryBuyFeeUsd ?? null,
    loanEndDate: input.offerType === 'LOAN' ? (input.loanEndDate ?? defaultLoanEnd) : null,
    status: 'REJECTED',
    round: 1,
    patience: 0,
    lastActor: input.actor ?? 'USER',
    negotiationLog: [
      {
        round: 1,
        actor: 'AI',
        action: 'INVALID',
        summary: reason,
        date: world.currentDate,
      },
    ],
    askingPriceUsd: null,
    expiresDate: addIsoDays(world.currentDate, 7),
    createdDate: world.currentDate,
  };
}

function computeLoanTarget(
  player: Player,
  marketValueUsd: number,
): { targetWageSplitPct: number; targetMonthlyFeeUsd: number } {
  const status = player.transferStatus ?? 'NONE';
  if (status === 'LOAN_LISTED') {
    const targetWageSplitPct =
      player.agreedPlayingTime === 'YOUTH_PROSPECT' ? 50 : 60;
    return { targetWageSplitPct, targetMonthlyFeeUsd: 0 };
  }
  if (
    player.agreedPlayingTime === 'STAR_PLAYER' ||
    player.agreedPlayingTime === 'IMPORTANT_PLAYER'
  ) {
    return {
      targetWageSplitPct: 100,
      targetMonthlyFeeUsd: Math.max(25_000, roundToStep(marketValueUsd * 0.025, 5_000)),
    };
  }
  if (
    player.agreedPlayingTime === 'YOUTH_PROSPECT' ||
    player.agreedPlayingTime === 'FRINGE_PLAYER'
  ) {
    return {
      targetWageSplitPct: 60,
      targetMonthlyFeeUsd: 0,
    };
  }
  return {
    targetWageSplitPct: 85,
    targetMonthlyFeeUsd: roundToStep(marketValueUsd * 0.008, 5_000),
  };
}

function resolveLoanPlayerWillingness(
  offer: TransferOffer,
  player: Player,
  borrowingClub: Club,
  parentClub: Club,
  proposedPlayingTime: AgreedPlayingTime | undefined,
  currentDate: string,
): { immediateLoanAccepted: boolean } {
  const interest = evaluatePlayerInterest(
    player,
    borrowingClub,
    parentClub,
    proposedPlayingTime,
  );
  if (interest.interested) {
    offer.status = 'ACCEPTED';
    offer.lastActor = 'AI';
    offer.negotiationLog.push({
      round: offer.round,
      actor: 'AI',
      action: 'LOAN_ACCEPTED',
      summary: `Parent club and ${player.shortName} agreed to the loan terms (parent contract preserved).`,
      date: currentDate,
    });
    return { immediateLoanAccepted: true };
  }
  offer.status = 'REJECTED';
  offer.lastActor = 'AI';
  offer.negotiationLog.push({
    round: offer.round,
    actor: 'AI',
    action: 'LOAN_PLAYER_REJECTED',
    summary: `Parent club accepted loan terms, but ${player.shortName} declined: ${interest.reason}`,
    date: currentDate,
  });
  return { immediateLoanAccepted: false };
}

function evaluateAiSellerResponse(
  world: WorldSnapshot,
  offer: TransferOffer,
  player: Player,
  buyerClub: Club,
  sellerClub: Club,
  proposedPlayingTime: AgreedPlayingTime | undefined,
  rng: SeededRng,
): { immediateLoanAccepted?: boolean } {
  // 1. Release Clause Trigger bypasses seller discretion & squad guard
  if (isReleaseClauseTriggered(offer, player)) {
    offer.status = 'CONTRACT_STAGE';
    offer.lastActor = 'AI';
    offer.negotiationLog.push({
      round: offer.round,
      actor: 'AI',
      action: 'RELEASE_CLAUSE_TRIGGERED',
      summary: `${sellerClub.name} accepted immediately: ${formatUsdShort(player.releaseClauseUsd!)} release clause triggered.`,
      date: world.currentDate,
    });
    return {};
  }

  // 2. Seller Squad Depth Guard (Review Focus #3)
  const squadGuard = violatesSellerSquadGuard(world, sellerClub.id, player);
  if (squadGuard.blocked) {
    offer.status = 'REJECTED';
    offer.lastActor = 'AI';
    offer.negotiationLog.push({
      round: offer.round,
      actor: 'AI',
      action: 'SQUAD_GUARD_REJECT',
      summary: squadGuard.reason,
      date: world.currentDate,
    });
    return {};
  }

  const valuation = calculatePlayerValuation(player, sellerClub, world.currentDate);

  // 3. Loan Offer Evaluation
  if (offer.offerType === 'LOAN') {
    const { targetWageSplitPct, targetMonthlyFeeUsd } = computeLoanTarget(
      player,
      valuation.marketValueUsd,
    );
    const monthlyWage = Math.max(2_000, player.wageWeeklyUsd * 4.33);
    const wageSplit = clamp(offer.loanWageSplitPct ?? 100, 0, 100);
    const monthlyFee = Math.max(0, offer.monthlyLoanFeeUsd ?? 0);

    let offerMonthlyVal = monthlyWage * (wageSplit / 100) + monthlyFee;
    if (
      typeof offer.mandatoryBuyFeeUsd === 'number' &&
      offer.mandatoryBuyFeeUsd >= valuation.minAcceptableUsd
    ) {
      offerMonthlyVal *= 1.25;
    }
    const targetMonthlyVal = monthlyWage * (targetWageSplitPct / 100) + targetMonthlyFeeUsd;
    const ratio = targetMonthlyVal <= 0 ? 1 : offerMonthlyVal / targetMonthlyVal;

    if (ratio >= 0.995) {
      return resolveLoanPlayerWillingness(
        offer,
        player,
        buyerClub,
        sellerClub,
        proposedPlayingTime,
        world.currentDate,
      );
    }

    if (ratio < 0.55 || offer.round >= MAX_NEGOTIATION_ROUNDS) {
      offer.status = 'WALKED_AWAY';
      offer.patience = 0;
      offer.lastActor = 'AI';
      offer.negotiationLog.push({
        round: offer.round,
        actor: 'AI',
        action: 'WALKED_AWAY',
        summary: `${sellerClub.name} walked away from loan talks.`,
        date: world.currentDate,
      });
      return {};
    }

    const patienceDrop = ratio >= 0.75 ? rng.int(15, 25) : rng.int(30, 45);
    offer.patience = Math.max(0, offer.patience - patienceDrop);
    if (offer.patience <= 0) {
      offer.status = 'WALKED_AWAY';
      offer.lastActor = 'AI';
      offer.negotiationLog.push({
        round: offer.round,
        actor: 'AI',
        action: 'WALKED_AWAY',
        summary: `${sellerClub.name} ran out of patience and ended loan negotiations.`,
        date: world.currentDate,
      });
      return {};
    }

    const blend = ratio >= 0.75 ? 0.5 : 0.75;
    offer.loanWageSplitPct = clamp(
      Math.round(wageSplit + (targetWageSplitPct - wageSplit) * blend),
      0,
      100,
    );
    offer.monthlyLoanFeeUsd = roundToStep(
      monthlyFee + Math.max(0, targetMonthlyFeeUsd - monthlyFee) * blend,
      5_000,
    );
    offer.status = 'COUNTERED';
    offer.lastActor = 'AI';
    offer.negotiationLog.push({
      round: offer.round,
      actor: 'AI',
      action: 'COUNTER',
      summary: `${sellerClub.name} countered: ${offer.loanWageSplitPct}% wages + ${formatUsdShort(offer.monthlyLoanFeeUsd)}/mo.`,
      date: world.currentDate,
    });
    return {};
  }

  // 4. Permanent Transfer Evaluation
  const currentTarget =
    typeof offer.askingPriceUsd === 'number' && offer.askingPriceUsd > 0
      ? offer.askingPriceUsd
      : valuation.askingPriceUsd;
  offer.askingPriceUsd = currentTarget;

  const effectiveBid = computeEffectivePermanentBidValue(offer, player, valuation.marketValueUsd);
  const ratio = currentTarget <= 0 ? 1 : effectiveBid / currentTarget;

  if (ratio >= 0.995) {
    offer.status = 'CONTRACT_STAGE';
    offer.lastActor = 'AI';
    offer.negotiationLog.push({
      round: offer.round,
      actor: 'AI',
      action: 'ACCEPT',
      summary: `${sellerClub.name} accepted the transfer offer (${formatUsdShort(offer.upfrontFeeUsd)} upfront).`,
      date: world.currentDate,
    });
    return {};
  }

  if (ratio < 0.55 || offer.round >= MAX_NEGOTIATION_ROUNDS) {
    offer.status = 'WALKED_AWAY';
    offer.patience = 0;
    offer.lastActor = 'AI';
    offer.negotiationLog.push({
      round: offer.round,
      actor: 'AI',
      action: 'WALKED_AWAY',
      summary:
        ratio < 0.55
          ? `${sellerClub.name} deemed the bid far too low and walked away.`
          : `${sellerClub.name} ended negotiations after reaching the final round.`,
      date: world.currentDate,
    });
    return {};
  }

  const patienceDrop = ratio >= 0.75 ? rng.int(15, 25) : rng.int(30, 45);
  offer.patience = Math.max(0, offer.patience - patienceDrop);
  if (offer.patience <= 0) {
    offer.status = 'WALKED_AWAY';
    offer.lastActor = 'AI';
    offer.negotiationLog.push({
      round: offer.round,
      actor: 'AI',
      action: 'WALKED_AWAY',
      summary: `${sellerClub.name} ran out of patience and ended transfer negotiations.`,
      date: world.currentDate,
    });
    return {};
  }

  // Move partway toward user's bid (midpoint for 75-99%, firmer ask for 55-74%)
  const moveFraction = ratio >= 0.75 ? 0.5 : 0.22;
  const rawCounterTotal = currentTarget - (currentTarget - effectiveBid) * moveFraction;
  const floorTotal = Math.min(currentTarget, valuation.minAcceptableUsd);
  let counterTotal = roundTransferAmount(Math.max(floorTotal, rawCounterTotal));

  // Ensure a concrete downward step when user bid was in the constructive 75-99% zone
  if (ratio >= 0.75 && counterTotal >= currentTarget) {
    counterTotal = Math.max(
      roundTransferAmount(effectiveBid),
      roundTransferAmount((currentTarget + effectiveBid) / 2),
    );
  }
  if (counterTotal <= offer.upfrontFeeUsd + (offer.installments?.amountUsd ?? 0)) {
    counterTotal = roundTransferAmount(Math.max(counterTotal, (currentTarget + effectiveBid) / 2));
  }

  // Express counter primarily via upfrontFeeUsd while preserving any user installments/bonuses/sell-on
  const nonUpfrontValue = effectiveBid - offer.upfrontFeeUsd;
  const neededUpfront = Math.max(25_000, roundTransferAmount(counterTotal - nonUpfrontValue));

  offer.upfrontFeeUsd = neededUpfront;
  offer.askingPriceUsd = counterTotal;
  offer.status = 'COUNTERED';
  offer.lastActor = 'AI';
  offer.negotiationLog.push({
    round: offer.round,
    actor: 'AI',
    action: 'COUNTER',
    summary: `${sellerClub.name} countered at ${formatUsdShort(neededUpfront)} upfront (patience ${offer.patience}%).`,
    date: world.currentDate,
  });

  return {};
}

/**
 * Initiates a permanent transfer or loan offer. When `actor === 'USER'` (default),
 * enforces concurrent budget reservations (Review Focus #2) and immediately evaluates
 * the AI selling club's Round 1 response (including release clauses & squad depth guard).
 */
export function createTransferOffer(
  world: WorldSnapshot,
  input: CreateTransferOfferInput,
  rng: SeededRng,
): CreateTransferOfferResult {
  const actor = input.actor ?? 'USER';
  const player = world.players.find((p) => p.id === input.playerId);
  if (!player) {
    const err = 'Target player not found.';
    return { offer: buildStubRejectedOffer(world, input, '', err), error: err };
  }

  const buyerClub = world.clubs.find((c) => c.id === input.fromClubId);
  if (!buyerClub) {
    const err = 'Buying club not found.';
    return { offer: buildStubRejectedOffer(world, input, player.clubId, err), error: err };
  }

  if (player.clubId === FREE_AGENT_CLUB_ID) {
    const err = 'Free Agents cannot receive club transfer offers; open contract negotiations directly.';
    return { offer: buildStubRejectedOffer(world, input, player.clubId, err), error: err };
  }

  if (player.clubId === buyerClub.id) {
    const err = 'Cannot submit a transfer offer for a player already at your club.';
    return { offer: buildStubRejectedOffer(world, input, player.clubId, err), error: err };
  }

  if (player.loanInfo) {
    const err = 'Cannot submit a club offer for a player currently out on loan.';
    return { offer: buildStubRejectedOffer(world, input, player.clubId, err), error: err };
  }

  const sellerClub = world.clubs.find((c) => c.id === player.clubId);
  if (!sellerClub) {
    const err = 'Selling club not found.';
    return { offer: buildStubRejectedOffer(world, input, player.clubId, err), error: err };
  }

  const offers = world.transferOffers ?? [];
  const pending = world.pendingTransfers ?? [];

  // Guard: block bidding on a player who already has an agreed PENDING transfer
  if (pending.some((pt) => pt.playerId === player.id && pt.status === 'PENDING')) {
    const err = `${player.shortName} already has a pending transfer agreed.`;
    return { offer: buildStubRejectedOffer(world, input, sellerClub.id, err), error: err };
  }

  // Guard: block duplicate concurrent active offers from the same club for the same player
  if (
    offers.some(
      (o) =>
        o.fromClubId === buyerClub.id &&
        o.playerId === player.id &&
        ACTIVE_BUDGET_OFFER_STATUSES.has(o.status),
    )
  ) {
    const err = `${buyerClub.name} already has an active transfer offer for ${player.shortName}.`;
    return { offer: buildStubRejectedOffer(world, input, sellerClub.id, err), error: err };
  }

  const defaultLoanEnd = `${world.seasonYear + 1}-06-30`;

  const offer: TransferOffer = {
    id: `offer-${world.currentDate}-${buyerClub.id}-${player.id}-${rng.int(1000, 9999)}`,
    fromClubId: buyerClub.id,
    toClubId: sellerClub.id,
    playerId: player.id,
    offerType: input.offerType,
    upfrontFeeUsd: Math.max(0, Math.round(input.upfrontFeeUsd ?? 0)),
    installments:
      input.offerType === 'PERMANENT' && input.installments && input.installments.amountUsd > 0
        ? {
            amountUsd: Math.round(input.installments.amountUsd),
            months: input.installments.months,
          }
        : null,
    bonuses: input.bonuses ? { ...input.bonuses } : {},
    sellOnPct: clamp(Math.round(input.sellOnPct ?? 0), 0, 25),
    loanWageSplitPct:
      input.offerType === 'LOAN' ? clamp(Math.round(input.loanWageSplitPct ?? 100), 0, 100) : null,
    monthlyLoanFeeUsd:
      input.offerType === 'LOAN' ? Math.max(0, Math.round(input.monthlyLoanFeeUsd ?? 0)) : null,
    optionalBuyFeeUsd:
      input.offerType === 'LOAN' &&
      typeof input.optionalBuyFeeUsd === 'number' &&
      input.optionalBuyFeeUsd > 0
        ? Math.round(input.optionalBuyFeeUsd)
        : null,
    mandatoryBuyFeeUsd:
      input.offerType === 'LOAN' &&
      typeof input.mandatoryBuyFeeUsd === 'number' &&
      input.mandatoryBuyFeeUsd > 0
        ? Math.round(input.mandatoryBuyFeeUsd)
        : null,
    loanEndDate: input.offerType === 'LOAN' ? (input.loanEndDate ?? defaultLoanEnd) : null,
    status: 'NEGOTIATING',
    round: 1,
    patience: 100,
    lastActor: actor,
    negotiationLog: [
      {
        round: 1,
        actor,
        action: 'INITIAL_OFFER',
        summary:
          input.offerType === 'LOAN'
            ? `${buyerClub.name} submitted a loan offer (${clamp(Math.round(input.loanWageSplitPct ?? 100), 0, 100)}% wages, ${formatUsdShort(Math.max(0, input.monthlyLoanFeeUsd ?? 0))}/mo).`
            : `${buyerClub.name} bid ${formatUsdShort(Math.max(0, input.upfrontFeeUsd ?? 0))} upfront${input.installments?.amountUsd ? ` + ${formatUsdShort(input.installments.amountUsd)} installments` : ''}.`,
        date: world.currentDate,
      },
    ],
    askingPriceUsd: null,
    expiresDate: addIsoDays(world.currentDate, 7),
    createdDate: world.currentDate,
  };

  // Enforce 14-day walk-away cooldown (unless triggering a release clause)
  if (actor === 'USER' && !isReleaseClauseTriggered(offer, player)) {
    const recentWalkAway = offers.find((o) => {
      if (
        o.fromClubId !== buyerClub.id ||
        o.playerId !== player.id ||
        o.status !== 'WALKED_AWAY'
      ) {
        return false;
      }
      const lastDate = o.negotiationLog[o.negotiationLog.length - 1]?.date ?? o.createdDate;
      const elapsed = diffIsoDays(lastDate, world.currentDate);
      return Number.isFinite(elapsed) && elapsed >= 0 && elapsed < WALK_AWAY_COOLDOWN_DAYS;
    });
    if (recentWalkAway) {
      const err = `${sellerClub.name} walked away recently and will not reopen talks for ${WALK_AWAY_COOLDOWN_DAYS} days.`;
      return { offer: buildStubRejectedOffer(world, input, sellerClub.id, err), error: err };
    }
  }

  // Enforce concurrent budget reservation check (Review Focus #2)
  const reserved = computeReservedTransferBudgetUsd(buyerClub.id, offers, pending);
  const newCommitment = computeOfferBudgetCommitmentUsd(offer);
  const availableBudget = buyerClub.transferBudgetUsd - reserved;
  if (newCommitment > availableBudget) {
    const err = `Insufficient transfer budget: offer commits ${formatUsdShort(newCommitment)} but only ${formatUsdShort(Math.max(0, availableBudget))} remains unreserved.`;
    return { offer: buildStubRejectedOffer(world, input, sellerClub.id, err), error: err };
  }

  if (!world.transferOffers) {
    world.transferOffers = [];
  }

  // Incoming AI offer to user club stays open in NEGOTIATING for the user to answer
  if (actor === 'AI') {
    const val = calculatePlayerValuation(player, sellerClub, world.currentDate);
    offer.askingPriceUsd = val.askingPriceUsd;
    offer.patience = rng.int(80, 95);
    world.transferOffers.push(offer);
    return { offer };
  }

  // Outgoing USER offer to AI selling club gets immediate live Round 1 response
  const evalResult = evaluateAiSellerResponse(
    world,
    offer,
    player,
    buyerClub,
    sellerClub,
    input.proposedPlayingTime,
    rng,
  );
  world.transferOffers.push(offer);
  return {
    offer,
    ...(evalResult.immediateLoanAccepted !== undefined
      ? { immediateLoanAccepted: evalResult.immediateLoanAccepted }
      : {}),
  };
}

function collapseLinkedNegotiations(
  world: WorldSnapshot,
  offerId: string,
  status: 'WITHDRAWN' | 'WALKED_AWAY',
): void {
  for (const neg of world.contractNegotiations ?? []) {
    if (
      neg.linkedOfferId === offerId &&
      (neg.status === 'OPEN' || neg.status === 'COUNTERED')
    ) {
      neg.status = status;
      neg.negotiationLog.push({
        round: neg.round,
        actor: 'USER',
        action: status,
        summary: 'Contract talks closed because the linked transfer offer ended.',
        date: world.currentDate,
      });
    }
  }
}

/**
 * Advances a live Club Transfer/Loan negotiation room (accept, counter, reject, defer, withdraw).
 */
export function respondToTransferOffer(
  world: WorldSnapshot,
  offerId: string,
  actor: 'USER' | 'AI',
  input: TransferOfferResponseInput,
  rng: SeededRng,
): TransferOfferResponseResult {
  const offers = world.transferOffers ?? [];
  const offer = offers.find((o) => o.id === offerId);
  if (!offer) {
    const err = 'Transfer offer not found.';
    return {
      offer: buildStubRejectedOffer(
        world,
        { fromClubId: '', playerId: '', offerType: 'PERMANENT' },
        '',
        err,
      ),
      error: err,
    };
  }

  // WITHDRAW is permitted from any active pre-completion stage (releases reserved budget immediately)
  if (input.action === 'WITHDRAW') {
    if (!ACTIVE_BUDGET_OFFER_STATUSES.has(offer.status)) {
      return { offer, error: 'Transfer offer is already closed.' };
    }
    offer.status = 'WITHDRAWN';
    offer.lastActor = actor;
    offer.negotiationLog.push({
      round: offer.round,
      actor,
      action: 'WITHDRAW',
      summary: `${actor === 'USER' ? 'Club' : 'Counterparty'} withdrew the transfer offer.`,
      date: world.currentDate,
    });
    collapseLinkedNegotiations(world, offer.id, 'WITHDRAWN');
    return { offer };
  }

  if (offer.status !== 'NEGOTIATING' && offer.status !== 'COUNTERED') {
    return { offer, error: 'Transfer offer is no longer open for responses.' };
  }

  const player = world.players.find((p) => p.id === offer.playerId);
  const buyerClub = world.clubs.find((c) => c.id === offer.fromClubId);
  const sellerClub = world.clubs.find((c) => c.id === offer.toClubId);
  if (!player || !buyerClub || !sellerClub) {
    return { offer, error: 'Referenced player or club could not be found.' };
  }

  if (input.action === 'DEFER') {
    offer.expiresDate = addIsoDays(world.currentDate, 7);
    offer.negotiationLog.push({
      round: offer.round,
      actor,
      action: 'DEFER',
      summary: 'Decision deferred (offer kept active for 7 days).',
      date: world.currentDate,
    });
    return { offer };
  }

  if (input.action === 'REJECT') {
    const isIncomingBid = offer.negotiationLog[0]?.actor === 'AI';
    const rejectingClub =
      actor === 'USER'
        ? isIncomingBid
          ? sellerClub
          : buyerClub
        : isIncomingBid
          ? buyerClub
          : sellerClub;
    offer.status = 'REJECTED';
    offer.lastActor = actor;
    offer.negotiationLog.push({
      round: offer.round,
      actor,
      action: 'REJECT',
      summary: `${rejectingClub.name} rejected the offer.`,
      date: world.currentDate,
    });
    // Spec 5.4: slight morale drop only when user rejects an incoming big-club bid for their own player
    if (actor === 'USER' && isIncomingBid && buyerClub.reputation > sellerClub.reputation + 400) {
      player.morale = clamp(player.morale - rng.int(3, 6), 10, 100);
    }
    return { offer };
  }

  if (input.action === 'ACCEPT') {
    // Re-verify buyer budget if accepting a higher AI counter
    const otherOffers = offers.filter((o) => o.id !== offer.id);
    const reservedOthers = computeReservedTransferBudgetUsd(
      buyerClub.id,
      otherOffers,
      world.pendingTransfers ?? [],
    );
    const commitment = computeOfferBudgetCommitmentUsd(offer);
    if (reservedOthers + commitment > buyerClub.transferBudgetUsd) {
      return {
        offer,
        error: `Insufficient transfer budget to accept counter (${formatUsdShort(commitment)} required).`,
      };
    }

    if (offer.offerType === 'LOAN') {
      const loanRes = resolveLoanPlayerWillingness(
        offer,
        player,
        buyerClub,
        sellerClub,
        input.proposedPlayingTime,
        world.currentDate,
      );
      return { offer, immediateLoanAccepted: loanRes.immediateLoanAccepted };
    }

    const isIncomingBidAcceptedBySeller =
      actor === 'USER' && offer.negotiationLog[0]?.actor === 'AI';
    offer.status = isIncomingBidAcceptedBySeller ? 'ACCEPTED' : 'CONTRACT_STAGE';
    offer.lastActor = actor;
    offer.negotiationLog.push({
      round: offer.round,
      actor,
      action: 'ACCEPT',
      summary: isIncomingBidAcceptedBySeller
        ? `${sellerClub.name} accepted ${buyerClub.name}'s offer.`
        : `${buyerClub.name} accepted ${sellerClub.name}'s counter-offer.`,
      date: world.currentDate,
    });
    return { offer };
  }

  // COUNTER
  const nextRound = offer.round + 1;
  if (nextRound > MAX_NEGOTIATION_ROUNDS) {
    offer.status = 'WALKED_AWAY';
    offer.patience = 0;
    offer.lastActor = 'AI';
    offer.negotiationLog.push({
      round: offer.round,
      actor: 'AI',
      action: 'WALKED_AWAY',
      summary: 'Negotiations exceeded maximum rounds and collapsed.',
      date: world.currentDate,
    });
    return { offer };
  }

  // Determine whether USER is the buyer (countering an AI seller) or the seller (countering an AI buyer)
  const userIsSellerCounteringAiBuyer =
    actor === 'USER' &&
    offer.negotiationLog[0]?.actor === 'AI';

  if (userIsSellerCounteringAiBuyer) {
    const val = calculatePlayerValuation(player, sellerClub, world.currentDate);
    const otherOffers = offers.filter((o) => o.id !== offer.id);
    const aiAvailable = Math.max(
      0,
      buyerClub.transferBudgetUsd -
        computeReservedTransferBudgetUsd(buyerClub.id, otherOffers, world.pendingTransfers ?? []),
    );

    if (offer.offerType === 'LOAN') {
      const requestedWageSplit = clamp(
        Math.round(input.loanWageSplitPct ?? offer.loanWageSplitPct ?? 100),
        0,
        100,
      );
      const requestedMonthlyFee = Math.max(
        0,
        Math.round(input.monthlyLoanFeeUsd ?? offer.monthlyLoanFeeUsd ?? 0),
      );
      const requestedOptBuy =
        input.optionalBuyFeeUsd !== undefined ? input.optionalBuyFeeUsd : offer.optionalBuyFeeUsd;
      const requestedMandBuy =
        input.mandatoryBuyFeeUsd !== undefined
          ? input.mandatoryBuyFeeUsd
          : offer.mandatoryBuyFeeUsd;

      offer.round = nextRound;
      offer.loanWageSplitPct = requestedWageSplit;
      offer.monthlyLoanFeeUsd = requestedMonthlyFee;
      offer.optionalBuyFeeUsd = requestedOptBuy;
      offer.mandatoryBuyFeeUsd = requestedMandBuy;
      offer.negotiationLog.push({
        round: nextRound,
        actor: 'USER',
        action: 'COUNTER',
        summary: `${sellerClub.name} countered: ${requestedWageSplit}% wages + ${formatUsdShort(requestedMonthlyFee)}/mo.`,
        date: world.currentDate,
      });

      const loanTarget = computeLoanTarget(player, val.marketValueUsd);
      const months = computeLoanDurationMonths(offer.createdDate, offer.loanEndDate);
      const requestedLoanTotal = requestedMonthlyFee * months;
      const monthlyWage = Math.max(2_000, player.wageWeeklyUsd * 4.33);
      const requestedMonthlyVal =
        monthlyWage * (requestedWageSplit / 100) + requestedMonthlyFee;
      const aiMaxMonthlyVal =
        (monthlyWage * (loanTarget.targetWageSplitPct / 100) + loanTarget.targetMonthlyFeeUsd) *
        1.15;
      const mandatoryTooHigh =
        typeof requestedMandBuy === 'number' && requestedMandBuy > val.askingPriceUsd * 1.25;

      if (
        requestedLoanTotal <= aiAvailable &&
        requestedMonthlyVal <= aiMaxMonthlyVal &&
        !mandatoryTooHigh
      ) {
        const loanRes = resolveLoanPlayerWillingness(
          offer,
          player,
          buyerClub,
          sellerClub,
          input.proposedPlayingTime,
          world.currentDate,
        );
        return { offer, immediateLoanAccepted: loanRes.immediateLoanAccepted };
      }

      if (
        requestedMonthlyVal > aiMaxMonthlyVal * 1.45 ||
        requestedLoanTotal > Math.max(aiAvailable, 50_000) * 1.5 ||
        (typeof requestedMandBuy === 'number' && requestedMandBuy > val.askingPriceUsd * 1.5)
      ) {
        offer.status = 'WALKED_AWAY';
        offer.patience = 0;
        offer.lastActor = 'AI';
        offer.negotiationLog.push({
          round: nextRound,
          actor: 'AI',
          action: 'WALKED_AWAY',
          summary: `${buyerClub.name} walked away as your loan demands exceeded their valuation.`,
          date: world.currentDate,
        });
        return { offer };
      }

      offer.patience = Math.max(0, offer.patience - rng.int(20, 35));
      if (offer.patience <= 0 || nextRound >= MAX_NEGOTIATION_ROUNDS) {
        offer.status = 'WALKED_AWAY';
        offer.lastActor = 'AI';
        offer.negotiationLog.push({
          round: nextRound,
          actor: 'AI',
          action: 'WALKED_AWAY',
          summary: `${buyerClub.name} ran out of patience and ended loan talks.`,
          date: world.currentDate,
        });
        return { offer };
      }

      const maxAffordableMonthly =
        months > 0 ? Math.floor(aiAvailable / months / 5_000) * 5_000 : 0;
      offer.loanWageSplitPct = clamp(
        Math.round((requestedWageSplit + loanTarget.targetWageSplitPct) / 2),
        0,
        100,
      );
      offer.monthlyLoanFeeUsd = Math.min(
        maxAffordableMonthly,
        Math.max(0, roundToStep((requestedMonthlyFee + loanTarget.targetMonthlyFeeUsd) / 2, 5_000)),
      );
      offer.status = 'COUNTERED';
      offer.lastActor = 'AI';
      offer.negotiationLog.push({
        round: nextRound,
        actor: 'AI',
        action: 'COUNTER',
        summary: `${buyerClub.name} came back with ${offer.loanWageSplitPct}% wages + ${formatUsdShort(offer.monthlyLoanFeeUsd)}/mo.`,
        date: world.currentDate,
      });
      return { offer };
    }

    const requestedUpfront = Math.max(
      0,
      Math.round(input.upfrontFeeUsd ?? offer.upfrontFeeUsd),
    );
    const requestedInstallments =
      input.installments !== undefined ? input.installments : offer.installments;
    const installmentAmt = Math.max(0, requestedInstallments?.amountUsd ?? 0);
    const requestedTotal = requestedUpfront + installmentAmt;

    offer.round = nextRound;
    offer.upfrontFeeUsd = requestedUpfront;
    offer.installments = requestedInstallments;
    if (input.bonuses !== undefined) offer.bonuses = { ...input.bonuses };
    if (input.sellOnPct !== undefined) offer.sellOnPct = clamp(Math.round(input.sellOnPct), 0, 25);
    offer.negotiationLog.push({
      round: nextRound,
      actor: 'USER',
      action: 'COUNTER',
      summary: `${sellerClub.name} countered asking for ${formatUsdShort(requestedUpfront)} upfront${installmentAmt > 0 ? ` + ${formatUsdShort(installmentAmt)} installments` : ''}.`,
      date: world.currentDate,
    });

    const aiTarget = Math.max(50_000, val.askingPriceUsd);

    if (requestedTotal <= aiAvailable && requestedTotal <= aiTarget * 1.15) {
      offer.status = 'ACCEPTED';
      offer.lastActor = 'AI';
      offer.negotiationLog.push({
        round: nextRound,
        actor: 'AI',
        action: 'ACCEPT',
        summary: `${buyerClub.name} accepted your counter-offer.`,
        date: world.currentDate,
      });
      return { offer };
    }

    if (
      requestedTotal > aiTarget * 1.45 ||
      requestedTotal > aiAvailable * 1.35 ||
      aiAvailable < 25_000
    ) {
      offer.status = 'WALKED_AWAY';
      offer.patience = 0;
      offer.lastActor = 'AI';
      offer.negotiationLog.push({
        round: nextRound,
        actor: 'AI',
        action: 'WALKED_AWAY',
        summary: `${buyerClub.name} walked away as your asking price exceeded their valuation.`,
        date: world.currentDate,
      });
      return { offer };
    }

    offer.patience = Math.max(0, offer.patience - rng.int(20, 35));
    if (offer.patience <= 0 || nextRound >= MAX_NEGOTIATION_ROUNDS) {
      offer.status = 'WALKED_AWAY';
      offer.lastActor = 'AI';
      offer.negotiationLog.push({
        round: nextRound,
        actor: 'AI',
        action: 'WALKED_AWAY',
        summary: `${buyerClub.name} ran out of patience and ended talks.`,
        date: world.currentDate,
      });
      return { offer };
    }

    const rawCounterTotal = roundTransferAmount(
      (requestedTotal + Math.min(aiTarget, requestedTotal)) / 2,
    );
    const cappedCounterTotal = Math.min(
      aiAvailable,
      requestedTotal,
      Math.max(25_000, rawCounterTotal),
    );
    if (installmentAmt > 0 && installmentAmt >= cappedCounterTotal) {
      const scaledInstallment = Math.min(
        cappedCounterTotal,
        roundTransferAmount(cappedCounterTotal * 0.5),
      );
      offer.installments =
        scaledInstallment > 0 && requestedInstallments
          ? { ...requestedInstallments, amountUsd: scaledInstallment }
          : null;
      offer.upfrontFeeUsd = Math.max(0, cappedCounterTotal - scaledInstallment);
    } else {
      offer.installments = requestedInstallments;
      offer.upfrontFeeUsd = Math.max(0, cappedCounterTotal - installmentAmt);
    }
    offer.status = 'COUNTERED';
    offer.lastActor = 'AI';
    offer.negotiationLog.push({
      round: nextRound,
      actor: 'AI',
      action: 'COUNTER',
      summary: `${buyerClub.name} came back with ${formatUsdShort(offer.upfrontFeeUsd)} upfront${offer.installments?.amountUsd ? ` + ${formatUsdShort(offer.installments.amountUsd)} installments` : ''}.`,
      date: world.currentDate,
    });
    return { offer };
  }

  // Standard path: buyer submitting an updated counter to AI selling club
  const nextUpfront = Math.max(0, Math.round(input.upfrontFeeUsd ?? offer.upfrontFeeUsd));
  const nextInstallments =
    input.installments !== undefined ? input.installments : offer.installments;
  const nextBonuses = input.bonuses !== undefined ? { ...input.bonuses } : offer.bonuses;
  const nextSellOn =
    input.sellOnPct !== undefined ? clamp(Math.round(input.sellOnPct), 0, 25) : offer.sellOnPct;
  const nextLoanWage =
    input.loanWageSplitPct !== undefined
      ? input.loanWageSplitPct === null
        ? null
        : clamp(Math.round(input.loanWageSplitPct), 0, 100)
      : offer.loanWageSplitPct;
  const nextMonthlyLoan =
    input.monthlyLoanFeeUsd !== undefined
      ? input.monthlyLoanFeeUsd === null
        ? null
        : Math.max(0, Math.round(input.monthlyLoanFeeUsd))
      : offer.monthlyLoanFeeUsd;

  const candidateOffer: TransferOffer = {
    ...offer,
    upfrontFeeUsd: nextUpfront,
    installments: nextInstallments,
    bonuses: nextBonuses,
    sellOnPct: nextSellOn,
    loanWageSplitPct: nextLoanWage,
    monthlyLoanFeeUsd: nextMonthlyLoan,
    optionalBuyFeeUsd:
      input.optionalBuyFeeUsd !== undefined ? input.optionalBuyFeeUsd : offer.optionalBuyFeeUsd,
    mandatoryBuyFeeUsd:
      input.mandatoryBuyFeeUsd !== undefined ? input.mandatoryBuyFeeUsd : offer.mandatoryBuyFeeUsd,
  };

  // Validate budget reservation before mutating the offer
  const otherOffers = offers.filter((o) => o.id !== offer.id);
  const reservedOthers = computeReservedTransferBudgetUsd(
    buyerClub.id,
    otherOffers,
    world.pendingTransfers ?? [],
  );
  const candidateCommitment = computeOfferBudgetCommitmentUsd(candidateOffer);
  if (reservedOthers + candidateCommitment > buyerClub.transferBudgetUsd) {
    return {
      offer,
      error: `Insufficient transfer budget for counter-offer (${formatUsdShort(candidateCommitment)} required).`,
    };
  }

  offer.round = nextRound;
  offer.upfrontFeeUsd = candidateOffer.upfrontFeeUsd;
  offer.installments = candidateOffer.installments;
  offer.bonuses = candidateOffer.bonuses;
  offer.sellOnPct = candidateOffer.sellOnPct;
  offer.loanWageSplitPct = candidateOffer.loanWageSplitPct;
  offer.monthlyLoanFeeUsd = candidateOffer.monthlyLoanFeeUsd;
  offer.optionalBuyFeeUsd = candidateOffer.optionalBuyFeeUsd;
  offer.mandatoryBuyFeeUsd = candidateOffer.mandatoryBuyFeeUsd;
  offer.lastActor = actor;
  offer.negotiationLog.push({
    round: nextRound,
    actor,
    action: 'COUNTER',
    summary:
      offer.offerType === 'LOAN'
        ? `${buyerClub.name} countered: ${offer.loanWageSplitPct ?? 100}% wages + ${formatUsdShort(offer.monthlyLoanFeeUsd ?? 0)}/mo.`
        : `${buyerClub.name} countered with ${formatUsdShort(offer.upfrontFeeUsd)} upfront.`,
    date: world.currentDate,
  });

  const evalResult = evaluateAiSellerResponse(
    world,
    offer,
    player,
    buyerClub,
    sellerClub,
    input.proposedPlayingTime,
    rng,
  );
  return {
    offer,
    ...(evalResult.immediateLoanAccepted !== undefined
      ? { immediateLoanAccepted: evalResult.immediateLoanAccepted }
      : {}),
  };
}

function deriveExpectedPlayingTime(player: Player, club: Club): AgreedPlayingTime {
  const clubMeanCa = 37 + ((club.reputation - 3500) / 5600) * 114;
  const delta = player.hidden.ca - clubMeanCa;
  if (delta >= 10) return 'STAR_PLAYER';
  if (delta >= 4) return 'IMPORTANT_PLAYER';
  if (delta >= -3) return 'REGULAR_STARTER';
  if (player.age <= 20 && delta < -6) return 'YOUTH_PROSPECT';
  if (delta >= -10) return 'SQUAD_PLAYER';
  return 'IMPACT_SUB';
}

function buildOpeningContractDemand(
  player: Player,
  club: Club,
  negotiationType: ContractNegotiationType,
  proposedPlayingTime: AgreedPlayingTime | undefined,
  currentDate: string,
  rng: SeededRng,
): ContractTermsProposal {
  const fairWage = computeFairWeeklyWageUsd(player, club.reputation);
  const anchorWage =
    player.clubId === FREE_AGENT_CLUB_ID
      ? fairWage * 0.92
      : Math.max(fairWage, player.wageWeeklyUsd * 0.95);
  const demandWage = Math.max(
    1_500,
    roundToStep(anchorWage * rng.float(1.12, 1.32), 500),
  );

  const contractYears =
    player.age <= 23
      ? rng.pick([4, 5])
      : player.age <= 29
        ? rng.pick([3, 4])
        : player.age <= 32
          ? rng.pick([2, 3])
          : rng.pick([1, 2]);

  const expectedPt = deriveExpectedPlayingTime(player, club);
  const agreedPlayingTime =
    proposedPlayingTime && PLAYING_TIME_RANK[proposedPlayingTime] >= PLAYING_TIME_RANK[expectedPt]
      ? proposedPlayingTime
      : expectedPt;

  const appearanceBonusUsd = Math.max(500, roundToStep(anchorWage * 0.12, 250));
  const goalBonusUsd =
    ATTACKING_POSITIONS.has(player.primaryPosition) || player.primaryPosition === 'MC'
      ? Math.max(500, roundToStep(anchorWage * 0.15, 250))
      : 0;
  const cleanSheetBonusUsd = DEFENSIVE_POSITIONS.has(player.primaryPosition)
    ? Math.max(500, roundToStep(anchorWage * 0.14, 250))
    : 0;

  const signingMultiplier =
    negotiationType === 'FREE_AGENT' || negotiationType === 'BOSMAN'
      ? rng.float(4.0, 6.5)
      : rng.float(2.0, 3.8);
  const signingBonusUsd = Math.max(
    negotiationType === 'FREE_AGENT' || negotiationType === 'BOSMAN' ? 25_000 : 10_000,
    roundToStep(anchorWage * signingMultiplier, 5_000),
  );

  let releaseClauseUsd: number | null = null;
  if (player.hidden.ambition >= 15 && club.reputation < 7800) {
    const val = calculatePlayerValuation(player, club, currentDate);
    releaseClauseUsd = Math.max(1_000_000, roundToStep(val.marketValueUsd * 1.65, 500_000));
  }

  return {
    wageWeeklyUsd: demandWage,
    contractYears,
    agreedPlayingTime,
    appearanceBonusUsd,
    goalBonusUsd,
    cleanSheetBonusUsd,
    releaseClauseUsd,
    signingBonusUsd,
  };
}

function computeClubWeeklyWageSpend(world: WorldSnapshot, clubId: string): number {
  let total = 0;
  for (const p of world.players) {
    if (p.clubId === clubId) {
      const pct = p.loanInfo ? clamp(p.loanInfo.wageSplitPct, 0, 100) / 100 : 1;
      total += p.wageWeeklyUsd * pct;
    } else if (p.loanInfo && p.loanInfo.parentClubId === clubId) {
      const parentShare = 1 - clamp(p.loanInfo.wageSplitPct, 0, 100) / 100;
      total += p.wageWeeklyUsd * parentShare;
    }
  }
  for (const s of world.staff) {
    if (s.clubId === clubId) {
      total += s.wageWeeklyUsd;
    }
  }
  return Math.round(total);
}

function computeContractUtility(
  terms: ContractTermsProposal,
  demand: ContractTermsProposal,
  player: Player,
): number {
  const annualWage = Math.max(0, terms.wageWeeklyUsd) * 52;
  const years = clamp(Math.round(terms.contractYears), 1, 5);
  const annualizedSigning = (Math.max(0, terms.signingBonusUsd) / years) * 0.85;

  const isAttacker = ATTACKING_POSITIONS.has(player.primaryPosition);
  const isMid = player.primaryPosition === 'MC' || player.primaryPosition === 'DM';
  const isDef = DEFENSIVE_POSITIONS.has(player.primaryPosition);

  const rawAnnualBonuses =
    Math.max(0, terms.appearanceBonusUsd) * 30 * 0.45 +
    Math.max(0, terms.goalBonusUsd) * (isAttacker ? 10 : isMid ? 4 : 1) * 0.45 +
    Math.max(0, terms.cleanSheetBonusUsd) * (isDef ? 12 : 0) * 0.45;
  // Cap bonus weight so absurdly huge bonuses cannot mask a near-$0 base wage
  const annualBonuses = Math.min(rawAnnualBonuses, Math.max(annualWage, demand.wageWeeklyUsd * 52) * 0.25);

  const basePackage = annualWage + annualizedSigning + annualBonuses;

  const ptDiff = PLAYING_TIME_RANK[terms.agreedPlayingTime] - PLAYING_TIME_RANK[demand.agreedPlayingTime];
  const ptFactor = 1 + clamp(ptDiff >= 0 ? ptDiff * 0.04 : ptDiff * 0.06, -0.2, 0.08);

  const yearsDiff = Math.abs(years - clamp(Math.round(demand.contractYears), 1, 5));
  const yearsFactor = 1 - Math.min(0.1, yearsDiff * 0.025);

  let rcFactor = 1.0;
  if (terms.releaseClauseUsd != null && terms.releaseClauseUsd > 0) {
    if (demand.releaseClauseUsd == null) {
      rcFactor = 1.03;
    } else if (terms.releaseClauseUsd > demand.releaseClauseUsd * 1.15) {
      rcFactor = 0.97;
    }
  } else if (demand.releaseClauseUsd != null) {
    rcFactor = 0.96;
  }

  return basePackage * ptFactor * yearsFactor * rcFactor;
}

/**
 * Opens an Agent Contract Negotiation Room for a permanent transfer (`CONTRACT_STAGE`),
 * loan optional-buy exercise (`linkedLoanId`), Free Agent, Bosman pre-contract, or renewal.
 */
export function startContractNegotiation(
  world: WorldSnapshot,
  input: StartContractNegotiationInput,
  rng: SeededRng,
): StartContractNegotiationResult {
  const player = world.players.find((p) => p.id === input.playerId);
  if (!player) {
    return { error: 'Player not found.' };
  }
  const club = world.clubs.find((c) => c.id === input.clubId);
  if (!club) {
    return { error: 'Club not found.' };
  }

  // Guard: block duplicate concurrent active contract negotiations for the same (club, player) or linkedOfferId
  const existingActiveNegotiation = (world.contractNegotiations ?? []).find(
    (n) =>
      (n.status === 'OPEN' || n.status === 'COUNTERED') &&
      ((n.clubId === club.id && n.playerId === player.id) ||
        (input.linkedOfferId != null && n.linkedOfferId === input.linkedOfferId)),
  );
  if (existingActiveNegotiation) {
    return { error: 'An active contract negotiation is already open for this player.' };
  }

  // Guard: block starting non-renewal contract talks if player already has a PENDING transfer
  if (
    input.negotiationType !== 'RENEWAL' &&
    (world.pendingTransfers ?? []).some((pt) => pt.playerId === player.id && pt.status === 'PENDING')
  ) {
    return { error: `${player.shortName} already has a pending transfer agreed.` };
  }

  let linkedOffer: TransferOffer | undefined;
  let currentClub: Club | undefined = world.clubs.find((c) => c.id === player.clubId);

  if (input.negotiationType === 'TRANSFER') {
    if (input.linkedLoanId) {
      const loan = (world.activeLoans ?? []).find(
        (l) =>
          l.id === input.linkedLoanId &&
          l.playerId === player.id &&
          l.borrowingClubId === club.id &&
          l.status === 'ACTIVE',
      );
      if (!loan) {
        return { error: 'Active loan not found for buyout negotiation.' };
      }
      if (!loan.optionalBuyFeeUsd || loan.optionalBuyFeeUsd <= 0) {
        return { error: 'This loan does not have an optional buy clause.' };
      }
      const reserved = computeReservedTransferBudgetUsd(
        club.id,
        world.transferOffers ?? [],
        world.pendingTransfers ?? [],
      );
      if (loan.optionalBuyFeeUsd > club.transferBudgetUsd - reserved) {
        return {
          error: `Insufficient transfer budget to exercise optional buy clause (${formatUsdShort(loan.optionalBuyFeeUsd)}).`,
        };
      }
      currentClub = world.clubs.find((c) => c.id === loan.parentClubId);
    } else if (input.linkedOfferId) {
      linkedOffer = (world.transferOffers ?? []).find((o) => o.id === input.linkedOfferId);
      if (!linkedOffer) {
        return { error: 'Linked transfer offer not found.' };
      }
      if (
        linkedOffer.playerId !== player.id ||
        linkedOffer.fromClubId !== club.id ||
        linkedOffer.offerType !== 'PERMANENT' ||
        linkedOffer.status !== 'CONTRACT_STAGE'
      ) {
        return { error: 'Linked transfer offer is not ready for contract negotiations.' };
      }
    } else {
      return { error: 'Transfer contract talks require an accepted offer or an active loan buy option.' };
    }
  } else if (input.negotiationType === 'FREE_AGENT') {
    if (player.clubId !== FREE_AGENT_CLUB_ID) {
      return { error: 'Player is not a Free Agent.' };
    }
    currentClub = undefined;
  } else if (input.negotiationType === 'BOSMAN') {
    if (player.clubId === club.id) {
      return { error: 'Use contract renewal for a player already at your club.' };
    }
    if (!isBosmanEligible(player, world.currentDate, world.pendingTransfers)) {
      return { error: 'Player is not eligible for a Bosman pre-contract approach.' };
    }
  } else if (input.negotiationType === 'RENEWAL') {
    if (player.clubId !== club.id) {
      return { error: 'Can only negotiate contract renewals with players at your own club.' };
    }
    if (player.loanInfo && player.loanInfo.parentClubId !== club.id) {
      return { error: 'Cannot renew the contract of a loaned-in player; exercise a buy option instead.' };
    }
  }

  // Willingness check before opening talks
  if (input.negotiationType !== 'RENEWAL') {
    const interest = evaluatePlayerInterest(
      player,
      club,
      currentClub,
      input.proposedPlayingTime,
    );
    if (!interest.interested) {
      if (linkedOffer) {
        linkedOffer.status = 'WALKED_AWAY';
        linkedOffer.negotiationLog.push({
          round: linkedOffer.round,
          actor: 'AI',
          action: 'PLAYER_UNINTERESTED',
          summary: `Transfer collapsed: ${interest.reason}`,
          date: world.currentDate,
        });
      }
      return { error: interest.reason };
    }
  }

  const openingDemand = buildOpeningContractDemand(
    player,
    club,
    input.negotiationType,
    input.proposedPlayingTime,
    world.currentDate,
    rng,
  );

  const negotiation: ContractNegotiation = {
    id: `neg-${world.currentDate}-${club.id}-${player.id}-${rng.int(1000, 9999)}`,
    playerId: player.id,
    clubId: club.id,
    linkedOfferId: linkedOffer ? linkedOffer.id : null,
    negotiationType: input.negotiationType,
    status: 'OPEN',
    round: 1,
    patience: 100,
    currentDemand: openingDemand,
    lastOffer: null,
    negotiationLog: [
      {
        round: 1,
        actor: 'AI',
        action: 'OPEN_DEMAND',
        summary: `Agent opened talks asking for ${formatUsdShort(openingDemand.wageWeeklyUsd)}/wk over ${openingDemand.contractYears} yrs (${openingDemand.agreedPlayingTime}).`,
        date: world.currentDate,
      },
    ],
    createdDate: world.currentDate,
  };

  if (!world.contractNegotiations) {
    world.contractNegotiations = [];
  }
  world.contractNegotiations.push(negotiation);

  return { negotiation };
}

function collapseLinkedOfferOnAgentWalkAway(
  world: WorldSnapshot,
  negotiation: ContractNegotiation,
): void {
  if (!negotiation.linkedOfferId) {
    return;
  }
  const linkedOffer = (world.transferOffers ?? []).find(
    (o) => o.id === negotiation.linkedOfferId,
  );
  if (linkedOffer && ACTIVE_BUDGET_OFFER_STATUSES.has(linkedOffer.status)) {
    linkedOffer.status = 'WALKED_AWAY';
    linkedOffer.lastActor = 'AI';
    linkedOffer.negotiationLog.push({
      round: linkedOffer.round,
      actor: 'AI',
      action: 'CONTRACT_COLLAPSED',
      summary: 'Transfer deal collapsed after agent walked away from contract talks.',
      date: world.currentDate,
    });
  }
}

/**
 * Submits a live contract proposal to the player's agent.
 * Accepts >= 97% utility (`signed: true`), counters 70–96%, and walks away on
 * insulting (< 70%) offers or 0 patience / > 5 rounds (collapsing any linked transfer offer).
 */
export function submitContractOffer(
  world: WorldSnapshot,
  negotiationId: string,
  proposal: ContractTermsProposal,
  rng: SeededRng,
): SubmitContractOfferResult {
  const negotiations = world.contractNegotiations ?? [];
  const negotiation = negotiations.find((n) => n.id === negotiationId);
  if (!negotiation) {
    const fallback: ContractNegotiation = {
      id: negotiationId,
      playerId: '',
      clubId: '',
      linkedOfferId: null,
      negotiationType: 'TRANSFER',
      status: 'WALKED_AWAY',
      round: 1,
      patience: 0,
      currentDemand: proposal,
      lastOffer: proposal,
      negotiationLog: [],
      createdDate: world.currentDate,
    };
    return { negotiation: fallback, signed: false, error: 'Contract negotiation not found.' };
  }

  if (negotiation.status !== 'OPEN' && negotiation.status !== 'COUNTERED') {
    return { negotiation, signed: false, error: 'Contract negotiation is no longer active.' };
  }

  const player = world.players.find((p) => p.id === negotiation.playerId);
  const club = world.clubs.find((c) => c.id === negotiation.clubId);
  if (!player || !club) {
    return { negotiation, signed: false, error: 'Referenced player or club not found.' };
  }

  const sanitizedProposal: ContractTermsProposal = {
    wageWeeklyUsd: Math.max(500, Math.round(proposal.wageWeeklyUsd)),
    contractYears: clamp(Math.round(proposal.contractYears), 1, 5),
    agreedPlayingTime: proposal.agreedPlayingTime,
    appearanceBonusUsd: Math.max(0, Math.round(proposal.appearanceBonusUsd)),
    goalBonusUsd: Math.max(0, Math.round(proposal.goalBonusUsd)),
    cleanSheetBonusUsd: Math.max(0, Math.round(proposal.cleanSheetBonusUsd)),
    releaseClauseUsd:
      proposal.releaseClauseUsd != null && proposal.releaseClauseUsd > 0
        ? Math.round(proposal.releaseClauseUsd)
        : null,
    signingBonusUsd: Math.max(0, Math.round(proposal.signingBonusUsd)),
  };

  // Budget & Wage Cap Gate (Spec 5.5) — validate without burning a negotiation round
  const activeBuyoutLoan =
    negotiation.negotiationType === 'TRANSFER' && !negotiation.linkedOfferId
      ? (world.activeLoans ?? []).find(
          (l) =>
            l.playerId === player.id &&
            l.borrowingClubId === club.id &&
            l.status === 'ACTIVE',
        )
      : undefined;

  const currentWeeklySpend = computeClubWeeklyWageSpend(world, club.id);
  let currentPlayerWeeklyCost = 0;
  if (negotiation.negotiationType === 'RENEWAL') {
    currentPlayerWeeklyCost = player.wageWeeklyUsd;
  } else if (activeBuyoutLoan) {
    const splitPct = clamp(
      activeBuyoutLoan.wageSplitPct ?? player.loanInfo?.wageSplitPct ?? 100,
      0,
      100,
    );
    currentPlayerWeeklyCost = Math.round(player.wageWeeklyUsd * (splitPct / 100));
  }

  const wageDelta = sanitizedProposal.wageWeeklyUsd - currentPlayerWeeklyCost;
  if (currentWeeklySpend + wageDelta > club.wageBudgetWeeklyUsd) {
    return {
      negotiation,
      signed: false,
      error: `Weekly wage offer (${formatUsdShort(sanitizedProposal.wageWeeklyUsd)}/wk) exceeds club wage budget. Adjust your Transfer/Wage budget slider or lower the wage.`,
    };
  }

  const buyoutFeeUsd = Math.max(0, activeBuyoutLoan?.optionalBuyFeeUsd ?? 0);
  if (sanitizedProposal.signingBonusUsd > 0 || buyoutFeeUsd > 0) {
    const reserved = computeReservedTransferBudgetUsd(
      club.id,
      world.transferOffers ?? [],
      world.pendingTransfers ?? [],
    );
    const availableForDeal = Math.max(0, club.transferBudgetUsd - reserved);
    const totalUpfrontNeeded = buyoutFeeUsd + sanitizedProposal.signingBonusUsd;
    if (totalUpfrontNeeded > availableForDeal) {
      return {
        negotiation,
        signed: false,
        error:
          buyoutFeeUsd > 0
            ? `Optional buyout fee (${formatUsdShort(buyoutFeeUsd)}) plus signing bonus (${formatUsdShort(sanitizedProposal.signingBonusUsd)}) exceeds remaining unreserved transfer budget (${formatUsdShort(availableForDeal)}).`
            : `Signing bonus (${formatUsdShort(sanitizedProposal.signingBonusUsd)}) exceeds remaining unreserved transfer budget (${formatUsdShort(availableForDeal)}).`,
      };
    }
  }

  const round = negotiation.lastOffer === null ? 1 : negotiation.round + 1;
  if (round > MAX_NEGOTIATION_ROUNDS) {
    negotiation.status = 'WALKED_AWAY';
    negotiation.patience = 0;
    negotiation.negotiationLog.push({
      round: negotiation.round,
      actor: 'AI',
      action: 'WALKED_AWAY',
      summary: 'Agent ended contract talks after reaching the maximum number of rounds.',
      date: world.currentDate,
    });
    collapseLinkedOfferOnAgentWalkAway(world, negotiation);
    return { negotiation, signed: false };
  }

  negotiation.round = round;
  negotiation.lastOffer = sanitizedProposal;
  negotiation.negotiationLog.push({
    round,
    actor: 'USER',
    action: 'OFFER',
    summary: `Club offered ${formatUsdShort(sanitizedProposal.wageWeeklyUsd)}/wk for ${sanitizedProposal.contractYears} yrs (${sanitizedProposal.agreedPlayingTime}).`,
    date: world.currentDate,
  });

  const demand = negotiation.currentDemand;
  const demandUtility = Math.max(1, computeContractUtility(demand, demand, player));
  const offerUtility = computeContractUtility(sanitizedProposal, demand, player);
  const utilityRatio = offerUtility / demandUtility;

  // Accept >= 97% utility threshold
  if (utilityRatio >= 0.97) {
    negotiation.status = 'ACCEPTED';
    negotiation.currentDemand = { ...sanitizedProposal };
    negotiation.negotiationLog.push({
      round,
      actor: 'AI',
      action: 'ACCEPT',
      summary: `${player.shortName} and agent accepted the contract terms!`,
      date: world.currentDate,
    });
    return { negotiation, signed: true };
  }

  // Insulting (< 70%) offer or final round exhausted -> agent walks away & collapses linked transfer offer
  if (utilityRatio < 0.7 || round >= MAX_NEGOTIATION_ROUNDS) {
    negotiation.status = 'WALKED_AWAY';
    negotiation.patience = 0;
    negotiation.negotiationLog.push({
      round,
      actor: 'AI',
      action: 'WALKED_AWAY',
      summary:
        utilityRatio < 0.7
          ? 'Agent considered the offer insulting and walked away from talks.'
          : 'Agent ended talks after failing to reach agreement in the final round.',
      date: world.currentDate,
    });
    collapseLinkedOfferOnAgentWalkAway(world, negotiation);
    return { negotiation, signed: false };
  }

  // 70%..96% -> counter toward midpoint & reduce patience
  const patienceDrop = utilityRatio >= 0.75 ? rng.int(15, 25) : rng.int(30, 40);
  negotiation.patience = Math.max(0, negotiation.patience - patienceDrop);
  if (negotiation.patience <= 0) {
    negotiation.status = 'WALKED_AWAY';
    negotiation.negotiationLog.push({
      round,
      actor: 'AI',
      action: 'WALKED_AWAY',
      summary: 'Agent ran out of patience and terminated contract talks.',
      date: world.currentDate,
    });
    collapseLinkedOfferOnAgentWalkAway(world, negotiation);
    return { negotiation, signed: false };
  }

  const fairWage = computeFairWeeklyWageUsd(player, club.reputation);
  const floorWage = Math.max(1_500, roundToStep(fairWage * 0.85, 500));
  const moveFraction = utilityRatio >= 0.75 ? 0.5 : 0.22;

  let nextDemandWage = roundToStep(
    demand.wageWeeklyUsd - (demand.wageWeeklyUsd - sanitizedProposal.wageWeeklyUsd) * moveFraction,
    500,
  );
  nextDemandWage = Math.max(floorWage, nextDemandWage);
  if (sanitizedProposal.wageWeeklyUsd < demand.wageWeeklyUsd && nextDemandWage >= demand.wageWeeklyUsd) {
    nextDemandWage = Math.max(
      sanitizedProposal.wageWeeklyUsd,
      roundToStep((demand.wageWeeklyUsd + sanitizedProposal.wageWeeklyUsd) / 2, 500),
    );
  }

  const nextSigningBonus = roundToStep(
    demand.signingBonusUsd -
      (demand.signingBonusUsd - sanitizedProposal.signingBonusUsd) * moveFraction,
    5_000,
  );

  const nextDemand: ContractTermsProposal = {
    wageWeeklyUsd: Math.max(1_500, nextDemandWage),
    contractYears:
      Math.abs(sanitizedProposal.contractYears - demand.contractYears) <= 1
        ? sanitizedProposal.contractYears
        : demand.contractYears,
    agreedPlayingTime:
      PLAYING_TIME_RANK[sanitizedProposal.agreedPlayingTime] >=
      PLAYING_TIME_RANK[demand.agreedPlayingTime]
        ? sanitizedProposal.agreedPlayingTime
        : demand.agreedPlayingTime,
    appearanceBonusUsd: roundToStep(
      demand.appearanceBonusUsd -
        (demand.appearanceBonusUsd - sanitizedProposal.appearanceBonusUsd) * moveFraction,
      250,
    ),
    goalBonusUsd: roundToStep(
      demand.goalBonusUsd -
        (demand.goalBonusUsd - sanitizedProposal.goalBonusUsd) * moveFraction,
      250,
    ),
    cleanSheetBonusUsd: roundToStep(
      demand.cleanSheetBonusUsd -
        (demand.cleanSheetBonusUsd - sanitizedProposal.cleanSheetBonusUsd) * moveFraction,
      250,
    ),
    releaseClauseUsd: demand.releaseClauseUsd,
    signingBonusUsd: Math.max(0, nextSigningBonus),
  };

  negotiation.currentDemand = nextDemand;
  negotiation.status = 'COUNTERED';
  negotiation.negotiationLog.push({
    round,
    actor: 'AI',
    action: 'COUNTER',
    summary: `Agent countered at ${formatUsdShort(nextDemand.wageWeeklyUsd)}/wk (patience ${negotiation.patience}%).`,
    date: world.currentDate,
  });

  return { negotiation, signed: false };
}

/**
 * Withdraws from an active Agent Contract Negotiation, cleanly collapsing any
 * linked transfer offer and immediately releasing reserved transfer budget.
 */
export function withdrawContractNegotiation(
  world: WorldSnapshot,
  negotiationId: string,
): WithdrawContractNegotiationResult {
  const negotiation = (world.contractNegotiations ?? []).find(
    (n) => n.id === negotiationId,
  );
  if (!negotiation) {
    return { error: 'Contract negotiation not found.' };
  }
  if (negotiation.status !== 'OPEN' && negotiation.status !== 'COUNTERED') {
    return { negotiation, error: 'Contract negotiation is already closed.' };
  }

  negotiation.status = 'WITHDRAWN';
  negotiation.negotiationLog.push({
    round: negotiation.round,
    actor: 'USER',
    action: 'WITHDRAW',
    summary: 'Club withdrew from contract negotiations.',
    date: world.currentDate,
  });

  let linkedOffer: TransferOffer | undefined;
  if (negotiation.linkedOfferId) {
    linkedOffer = (world.transferOffers ?? []).find(
      (o) => o.id === negotiation.linkedOfferId,
    );
    if (linkedOffer && ACTIVE_BUDGET_OFFER_STATUSES.has(linkedOffer.status)) {
      linkedOffer.status = 'WITHDRAWN';
      linkedOffer.lastActor = 'USER';
      linkedOffer.negotiationLog.push({
        round: linkedOffer.round,
        actor: 'USER',
        action: 'WITHDRAW',
        summary: 'Transfer offer collapsed after club withdrew from contract talks.',
        date: world.currentDate,
      });
    }
  }

  return { negotiation, linkedOffer };
}
