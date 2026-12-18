import type { SeededRng } from '../prng.js';
import type {
  AgreedPlayingTime,
  Club,
  InboxMessage,
  Player,
  PositionCode,
  WorldSnapshot,
} from '../types/domain.js';
import {
  FREE_AGENT_CLUB_ID,
  type ContractTermsProposal,
  type TransferInstallmentTerms,
  type TransferOffer,
  type TransferOfferStatus,
} from '../types/transfers.js';
import { executeLoanActivation, executeTransfer } from './executor.js';
import {
  computeLoanDurationMonths,
  createTransferOffer,
} from './negotiations.js';
import {
  calculatePlayerValuation,
  computeFairWeeklyWageUsd,
  evaluatePlayerInterest,
} from './valuation.js';
import {
  diffIsoDays,
  isBosmanEligible,
  isDeadlineDayForNation,
  isWindowOpenForNation,
} from './windows.js';

const MIN_SELLER_SQUAD_SIZE = 18;
const MIN_SELLER_GK_COUNT = 2;
const MAX_BUYER_SQUAD_SIZE = 36;
const MAX_INCOMING_USER_BIDS_PER_WEEK = 2;

const ACTIVE_OFFER_STATUSES: ReadonlySet<TransferOfferStatus> = new Set([
  'NEGOTIATING',
  'COUNTERED',
  'ACCEPTED',
  'CONTRACT_STAGE',
]);

const POSITION_TARGET_COUNTS: Partial<Record<PositionCode, number>> = {
  GK: 3,
  DC: 4,
  DL: 2,
  DR: 2,
  DM: 2,
  MC: 3,
  AMC: 1,
  AML: 2,
  AMR: 2,
  ST: 3,
};

const CORE_POSITIONS: readonly PositionCode[] = [
  'GK',
  'DC',
  'DL',
  'DR',
  'DM',
  'MC',
  'AMC',
  'AML',
  'AMR',
  'ST',
];

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function roundTransferFee(value: number): number {
  const safe = Math.max(0, Number.isFinite(value) ? value : 0);
  const step = safe >= 5_000_000 ? 100_000 : 25_000;
  return Math.round(safe / step) * step;
}

function formatUsdShort(amount: number): string {
  const abs = Math.abs(amount);
  if (abs >= 1_000_000) {
    return `$${(abs / 1_000_000).toFixed(2).replace(/\.00$/, '')}M`;
  }
  if (abs >= 1_000) {
    return `$${Math.round(abs / 1_000)}K`;
  }
  return `$${Math.round(abs)}`;
}

function getClubNationCode(
  nationCodeById: Map<string, string>,
  club: Club | undefined,
): string {
  if (!club) return 'ENG';
  const found = nationCodeById.get(club.nationId);
  if (found) return found;
  const cleaned = club.nationId.replace(/^nation-/i, '').toUpperCase();
  return cleaned.length === 3 ? cleaned : 'ENG';
}

function buildCommittedWagesByClubMap(world: WorldSnapshot): Map<string, number> {
  const wagesByClub = new Map<string, number>();
  const activeLoanByPlayerId = new Map<
    string,
    { parentClubId: string; borrowingClubId: string; wageSplitPct: number }
  >();
  for (const loan of world.activeLoans ?? []) {
    if (loan.status === 'ACTIVE') {
      activeLoanByPlayerId.set(loan.playerId, loan);
    }
  }

  for (const p of world.players) {
    if (p.clubId === FREE_AGENT_CLUB_ID) continue;
    const activeLoan = activeLoanByPlayerId.get(p.id);
    if (p.loanInfo) {
      const splitPct = clamp(p.loanInfo.wageSplitPct, 0, 100);
      wagesByClub.set(p.clubId, (wagesByClub.get(p.clubId) ?? 0) + p.wageWeeklyUsd * (splitPct / 100));
      const parentShare = 1 - splitPct / 100;
      if (parentShare > 0) {
        wagesByClub.set(
          p.loanInfo.parentClubId,
          (wagesByClub.get(p.loanInfo.parentClubId) ?? 0) + p.wageWeeklyUsd * parentShare,
        );
      }
    } else if (activeLoan && activeLoan.borrowingClubId === p.clubId) {
      const splitPct = clamp(activeLoan.wageSplitPct, 0, 100);
      wagesByClub.set(p.clubId, (wagesByClub.get(p.clubId) ?? 0) + p.wageWeeklyUsd * (splitPct / 100));
      const parentShare = 1 - splitPct / 100;
      if (parentShare > 0) {
        wagesByClub.set(
          activeLoan.parentClubId,
          (wagesByClub.get(activeLoan.parentClubId) ?? 0) + p.wageWeeklyUsd * parentShare,
        );
      }
    } else {
      wagesByClub.set(p.clubId, (wagesByClub.get(p.clubId) ?? 0) + p.wageWeeklyUsd);
    }
  }

  for (const s of world.staff) {
    wagesByClub.set(s.clubId, (wagesByClub.get(s.clubId) ?? 0) + s.wageWeeklyUsd);
  }

  return wagesByClub;
}

function buildReservedBudgetByClubMap(world: WorldSnapshot): Map<string, number> {
  const reserved = new Map<string, number>();
  for (const offer of world.transferOffers ?? []) {
    if (!ACTIVE_OFFER_STATUSES.has(offer.status)) continue;
    let amt = Math.max(0, offer.upfrontFeeUsd);
    if (offer.offerType === 'LOAN') {
      const monthly = Math.max(0, offer.monthlyLoanFeeUsd ?? 0);
      amt += monthly * computeLoanDurationMonths(offer.createdDate, offer.loanEndDate);
    } else {
      amt += Math.max(0, offer.installments?.amountUsd ?? 0);
    }
    if (amt > 0) {
      reserved.set(offer.fromClubId, (reserved.get(offer.fromClubId) ?? 0) + amt);
    }
  }
  for (const pt of world.pendingTransfers ?? []) {
    if (pt.status !== 'PENDING') continue;
    let amt =
      Math.max(0, pt.feeUsd) +
      Math.max(0, pt.installmentAmountUsd) +
      Math.max(0, pt.contractTerms?.signingBonusUsd ?? 0);
    if (pt.transferType === 'LOAN' && pt.loanTerms && pt.loanTerms.monthlyFeeUsd > 0) {
      amt +=
        pt.loanTerms.monthlyFeeUsd *
        computeLoanDurationMonths(pt.effectiveDate, pt.loanTerms.endDate);
    }
    if (amt > 0) {
      reserved.set(pt.toClubId, (reserved.get(pt.toClubId) ?? 0) + amt);
    }
  }
  return reserved;
}

function appendInboxDeduped(world: WorldSnapshot, items: InboxMessage[]): InboxMessage[] {
  if (items.length === 0) return [];
  const existing = new Set(world.inbox.map((m) => m.id));
  const fresh: InboxMessage[] = [];
  for (const item of items) {
    if (!existing.has(item.id)) {
      existing.add(item.id);
      fresh.push(item);
    }
  }
  if (fresh.length > 0) {
    world.inbox = [...fresh, ...world.inbox];
  }
  return fresh;
}

function pickNeededPosition(
  squad: readonly Player[],
  clubReputation: number,
  rng: SeededRng,
): { position: PositionCode; isUrgentGk: boolean; targetMeanCa: number } {
  const counts = new Map<PositionCode, number>();
  const bestCaByPos = new Map<PositionCode, number>();
  const bestAgeByPos = new Map<PositionCode, number>();
  let sumCa = 0;

  for (const p of squad) {
    counts.set(p.primaryPosition, (counts.get(p.primaryPosition) ?? 0) + 1);
    const prevBest = bestCaByPos.get(p.primaryPosition) ?? 0;
    if (p.hidden.ca > prevBest) {
      bestCaByPos.set(p.primaryPosition, p.hidden.ca);
      bestAgeByPos.set(p.primaryPosition, p.age);
    }
    sumCa += p.hidden.ca;
  }

  const expectedMeanCa = clamp(37 + ((clubReputation - 3500) / 5600) * 114, 72, 165);
  const squadMeanCa = squad.length > 0 ? sumCa / squad.length : expectedMeanCa;
  const targetMeanCa = squadMeanCa * 0.6 + expectedMeanCa * 0.4;

  const gkCount = counts.get('GK') ?? 0;
  if (gkCount < 2) {
    return { position: 'GK', isUrgentGk: true, targetMeanCa };
  }

  let bestPos: PositionCode = 'ST';
  let bestNeedScore = -Infinity;

  for (const pos of CORE_POSITIONS) {
    const cur = counts.get(pos) ?? 0;
    const target = POSITION_TARGET_COUNTS[pos] ?? 2;
    let score = (target - cur) * 28;
    const topCa = bestCaByPos.get(pos) ?? 0;
    const topAge = bestAgeByPos.get(pos) ?? 26;
    if (cur === 0) {
      score += 30;
    } else if (topCa < targetMeanCa - 4) {
      score += (targetMeanCa - topCa) * 1.4;
    }
    if (topAge >= 31) {
      score += (topAge - 30) * 4;
    }
    // Slight deterministic jitter so clubs rotate across needs naturally
    score += rng.float(0, 14);

    if (score > bestNeedScore) {
      bestNeedScore = score;
      bestPos = pos;
    }
  }

  return { position: bestPos, isUrgentGk: false, targetMeanCa };
}

function buildAiContractTerms(
  player: Player,
  buyerClub: Club,
  targetMeanCa: number,
  rng: SeededRng,
): ContractTermsProposal {
  const fairWage = computeFairWeeklyWageUsd(player, buyerClub.reputation);
  const wageWeeklyUsd = Math.max(
    1_500,
    Math.round((fairWage * rng.float(0.95, 1.12)) / 500) * 500,
  );
  const years =
    player.age <= 24 ? rng.int(4, 5) : player.age <= 29 ? rng.int(3, 4) : rng.int(1, 2);

  let agreedPlayingTime: AgreedPlayingTime = 'SQUAD_PLAYER';
  if (player.hidden.ca >= targetMeanCa + 10) {
    agreedPlayingTime = 'STAR_PLAYER';
  } else if (player.hidden.ca >= targetMeanCa + 4) {
    agreedPlayingTime = 'IMPORTANT_PLAYER';
  } else if (player.hidden.ca >= targetMeanCa - 3) {
    agreedPlayingTime = 'REGULAR_STARTER';
  } else if (player.age <= 21) {
    agreedPlayingTime = 'YOUTH_PROSPECT';
  } else {
    agreedPlayingTime = 'SQUAD_PLAYER';
  }

  return {
    wageWeeklyUsd,
    contractYears: years,
    agreedPlayingTime,
    appearanceBonusUsd: 0,
    goalBonusUsd: 0,
    cleanSheetBonusUsd: 0,
    releaseClauseUsd: null,
    signingBonusUsd: 0,
  };
}

function buildIncomingBidInboxMessage(
  offer: TransferOffer,
  buyerClub: Club,
  player: Player,
  date: string,
): InboxMessage {
  const isLoan = offer.offerType === 'LOAN';
  const totalFee = offer.upfrontFeeUsd + (offer.installments?.amountUsd ?? 0);
  const summary = isLoan
    ? `${buyerClub.name} have submitted a loan offer for ${player.name} (${offer.loanWageSplitPct ?? 100}% wages${offer.monthlyLoanFeeUsd ? `, ${formatUsdShort(offer.monthlyLoanFeeUsd)}/mo` : ''}).`
    : `${buyerClub.name} have submitted a ${formatUsdShort(totalFee)} transfer bid for ${player.name} (${formatUsdShort(offer.upfrontFeeUsd)} upfront).`;

  return {
    id: `inbox-incoming-offer-${offer.id}`,
    date,
    category: 'TRANSFER',
    subject: isLoan
      ? `Loan Offer Received: ${player.shortName} (${buyerClub.shortName})`
      : `Transfer Bid Received: ${player.shortName} (${formatUsdShort(totalFee)})`,
    body: `${summary} Respond before ${offer.expiresDate} in the Transfers hub or directly from this message.`,
    sender: 'Director of Football',
    read: false,
    mandatoryAction: true,
    relatedClubId: buyerClub.id,
    relatedPlayerId: player.id,
    relatedOfferId: offer.id,
  };
}

/**
 * Pure AI transfer market daily simulation (Spec 5.6, Review Focus #3).
 * Runs bounded club evaluations whenever any European window is open (plus light Bosman
 * activity Jan–May), strictly preserving:
 * - No AI club drops below 18 players or 2 GKs
 * - No AI club exceeds 36 players
 * - No AI club goes negative on `transferBudgetUsd`
 * - Incoming AI bids to the user club are capped at max 2 per rolling 7-day window
 */
export function tickAiTransferMarket(
  world: WorldSnapshot,
  userClubId: string,
  rng: SeededRng,
): { inboxItems: InboxMessage[]; completedDeals: number } {
  const currentDate = world.currentDate;
  const seasonYear = world.seasonYear;
  const monthNum = Number.parseInt(currentDate.slice(5, 7), 10);

  const nationCodeById = new Map<string, string>();
  for (const n of world.nations) {
    nationCodeById.set(n.id, n.code);
  }

  const openNations = new Set<string>();
  let anyDeadlineDay = false;
  for (const code of ['ENG', 'ESP', 'FRA', 'ITA', 'GER']) {
    if (isWindowOpenForNation(code, currentDate, seasonYear)) {
      openNations.add(code);
    }
    if (isDeadlineDayForNation(code, currentDate, seasonYear)) {
      anyDeadlineDay = true;
    }
  }

  const isWindowActive = openNations.size > 0;
  const isBosmanSeason = monthNum >= 1 && monthNum <= 5;
  if (!isWindowActive && !isBosmanSeason) {
    return { inboxItems: [], completedDeals: 0 };
  }

  const isSummer = monthNum >= 7 && monthNum <= 9;
  const clubMap = new Map<string, Club>();
  for (const c of world.clubs) {
    clubMap.set(c.id, c);
  }

  // Single O(P) pass to index squads, GK counts, positions, and free agents
  const squadByClub = new Map<string, Player[]>();
  const gkCountByClub = new Map<string, number>();
  const candidatesByPos = new Map<PositionCode, Player[]>();
  const freeAgentsByPos = new Map<PositionCode, Player[]>();
  const bosmanCandidates: Player[] = [];
  const listedUserPlayers: Player[] = [];

  const pendingOutByClub = new Map<string, number>();
  const pendingOutGkByClub = new Map<string, number>();
  const pendingInByClub = new Map<string, number>();
  const pendingPlayerIds = new Set<string>();

  const playerById = new Map<string, Player>();
  for (const p of world.players) {
    playerById.set(p.id, p);
  }

  for (const pt of world.pendingTransfers ?? []) {
    if (pt.status !== 'PENDING') continue;
    pendingPlayerIds.add(pt.playerId);
    pendingOutByClub.set(pt.fromClubId, (pendingOutByClub.get(pt.fromClubId) ?? 0) + 1);
    pendingInByClub.set(pt.toClubId, (pendingInByClub.get(pt.toClubId) ?? 0) + 1);
    const p = playerById.get(pt.playerId);
    if (p?.primaryPosition === 'GK') {
      pendingOutGkByClub.set(pt.fromClubId, (pendingOutGkByClub.get(pt.fromClubId) ?? 0) + 1);
    }
  }

  const activeOfferPairs = new Set<string>();
  let recentIncomingUserBids = 0;
  let todayIncomingUserBids = 0;
  for (const offer of world.transferOffers ?? []) {
    if (ACTIVE_OFFER_STATUSES.has(offer.status)) {
      activeOfferPairs.add(`${offer.fromClubId}|${offer.playerId}`);
    }
    if (offer.toClubId === userClubId && offer.negotiationLog[0]?.actor === 'AI') {
      const daysAgo = diffIsoDays(offer.createdDate, currentDate);
      if (daysAgo >= 0 && daysAgo < 7) {
        recentIncomingUserBids += 1;
      }
      if (daysAgo === 0) {
        todayIncomingUserBids += 1;
      }
    }
  }

  const shortlistedPlayerIds = new Set<string>();
  for (const entry of world.shortlist ?? []) {
    if (entry.clubId === userClubId) {
      shortlistedPlayerIds.add(entry.playerId);
    }
  }

  for (const p of world.players) {
    if (p.clubId === FREE_AGENT_CLUB_ID) {
      const faList = freeAgentsByPos.get(p.primaryPosition) ?? [];
      faList.push(p);
      freeAgentsByPos.set(p.primaryPosition, faList);
      continue;
    }

    const sq = squadByClub.get(p.clubId) ?? [];
    sq.push(p);
    squadByClub.set(p.clubId, sq);

    if (p.primaryPosition === 'GK') {
      gkCountByClub.set(p.clubId, (gkCountByClub.get(p.clubId) ?? 0) + 1);
    }

    if (!p.loanInfo && !pendingPlayerIds.has(p.id)) {
      const posList = candidatesByPos.get(p.primaryPosition) ?? [];
      posList.push(p);
      candidatesByPos.set(p.primaryPosition, posList);

      if (
        p.clubId === userClubId &&
        (p.transferStatus === 'TRANSFER_LISTED' || p.transferStatus === 'LOAN_LISTED')
      ) {
        listedUserPlayers.push(p);
      }

      if (
        isBosmanSeason &&
        p.clubId !== userClubId &&
        isBosmanEligible(p, currentDate, world.pendingTransfers)
      ) {
        bosmanCandidates.push(p);
      }
    }
  }

  const canSellerLosePlayer = (sellerId: string, player: Player): boolean => {
    const total = (squadByClub.get(sellerId)?.length ?? 0) - (pendingOutByClub.get(sellerId) ?? 0);
    if (total - 1 < MIN_SELLER_SQUAD_SIZE) return false;
    if (player.primaryPosition === 'GK') {
      const gks = (gkCountByClub.get(sellerId) ?? 0) - (pendingOutGkByClub.get(sellerId) ?? 0);
      if (gks - 1 < MIN_SELLER_GK_COUNT) return false;
    }
    return true;
  };

  const canBuyerAddPlayer = (buyerId: string): boolean => {
    const total = (squadByClub.get(buyerId)?.length ?? 0) + (pendingInByClub.get(buyerId) ?? 0);
    return total < MAX_BUYER_SQUAD_SIZE;
  };

  const wageCommitCache = buildCommittedWagesByClubMap(world);
  const reservedBudgetMap = buildReservedBudgetByClubMap(world);

  const getCommittedWages = (clubId: string): number => Math.round(wageCommitCache.get(clubId) ?? 0);

  const getAvailableTransferBudget = (club: Club): number => {
    const reserved = reservedBudgetMap.get(club.id) ?? 0;
    return Math.max(0, club.transferBudgetUsd - reserved);
  };

  const createdInbox: InboxMessage[] = [];
  let completedDeals = 0;

  const recordClubMoveInIndex = (
    player: Player,
    oldClubId: string,
    newClubId: string,
    prevWageUsd: number,
    newWageForBuyerUsd: number,
    parentRetainedWageUsd = 0,
  ): void => {
    if (oldClubId === FREE_AGENT_CLUB_ID) {
      const faList = freeAgentsByPos.get(player.primaryPosition);
      if (faList) {
        const idx = faList.indexOf(player);
        if (idx >= 0) faList.splice(idx, 1);
      }
    } else {
      const oldSq = squadByClub.get(oldClubId);
      if (oldSq) {
        const idx = oldSq.indexOf(player);
        if (idx >= 0) oldSq.splice(idx, 1);
      }
      if (player.primaryPosition === 'GK') {
        gkCountByClub.set(oldClubId, Math.max(0, (gkCountByClub.get(oldClubId) ?? 1) - 1));
      }
      wageCommitCache.set(
        oldClubId,
        Math.max(0, (wageCommitCache.get(oldClubId) ?? 0) - prevWageUsd + parentRetainedWageUsd),
      );
    }

    const newSq = squadByClub.get(newClubId) ?? [];
    newSq.push(player);
    squadByClub.set(newClubId, newSq);
    if (player.primaryPosition === 'GK') {
      gkCountByClub.set(newClubId, (gkCountByClub.get(newClubId) ?? 0) + 1);
    }
    wageCommitCache.set(newClubId, (wageCommitCache.get(newClubId) ?? 0) + newWageForBuyerUsd);
  };

  const maybeNotifyShortlistSwoop = (
    player: Player,
    buyerClub: Club,
    feeUsd: number,
    isLoan: boolean,
  ): void => {
    if (!shortlistedPlayerIds.has(player.id) || buyerClub.id === userClubId) return;
    const msg: InboxMessage = {
      id: `inbox-shortlist-swoop-${currentDate}-${buyerClub.id}-${player.id}`,
      date: currentDate,
      category: 'TRANSFER',
      subject: `Shortlist Alert: ${buyerClub.shortName} Move for ${player.shortName}`,
      body: isLoan
        ? `Shortlisted target ${player.name} has joined ${buyerClub.name} on loan.`
        : `Shortlisted target ${player.name} has completed a ${feeUsd > 0 ? formatUsdShort(feeUsd) : 'free'} move to ${buyerClub.name}.`,
      sender: 'Chief Scout',
      read: false,
      mandatoryAction: false,
      relatedClubId: buyerClub.id,
      relatedPlayerId: player.id,
    };
    const added = appendInboxDeduped(world, [msg]);
    createdInbox.push(...added);
  };

  // --- A. Open Transfer Window Activity ---
  if (isWindowActive) {
    const eligibleBuyers = world.clubs.filter((c) => {
      if (c.id === userClubId) return false;
      if (!canBuyerAddPlayer(c.id)) return false;
      if (c.isOuterWorld) return true;
      const code = getClubNationCode(nationCodeById, c);
      return openNations.has(code);
    });

    const dailyClubQuota = anyDeadlineDay ? 16 : isSummer ? 12 : 7;
    const clubsToEvaluate = Math.min(dailyClubQuota, eligibleBuyers.length);
    const chosenIndices = new Set<number>();

    for (let step = 0; step < clubsToEvaluate; step++) {
      let pickIdx = rng.int(0, eligibleBuyers.length - 1);
      let guard = 0;
      while (chosenIndices.has(pickIdx) && guard < 8) {
        pickIdx = (pickIdx + 1) % eligibleBuyers.length;
        guard++;
      }
      if (chosenIndices.has(pickIdx)) continue;
      chosenIndices.add(pickIdx);

      const buyer = eligibleBuyers[pickIdx];
      const buyerSquad = squadByClub.get(buyer.id) ?? [];
      if (!canBuyerAddPlayer(buyer.id)) continue;

      const { position: neededPos, isUrgentGk, targetMeanCa } = pickNeededPosition(
        buyerSquad,
        buyer.reputation,
        rng,
      );
      const availBudget = getAvailableTransferBudget(buyer);
      const availWage = buyer.wageBudgetWeeklyUsd - getCommittedWages(buyer.id);

      if (availWage < 1_500) continue;

      // Decide approach: Free Agent, Loan, or Permanent Transfer
      const modeRoll = rng.next();
      const canAffordCashTransfer = buyer.balanceUsd >= 0 && availBudget >= 250_000;
      const tryFreeAgent =
        (freeAgentsByPos.get(neededPos)?.length ?? 0) > 0 &&
        (modeRoll < 0.2 || !canAffordCashTransfer);
      const tryLoan =
        !tryFreeAgent && (modeRoll < 0.45 || !canAffordCashTransfer);

      // 1. Free Agent signing
      if (tryFreeAgent) {
        const faPool = freeAgentsByPos.get(neededPos) ?? [];
        let bestFa: Player | null = null;
        let bestFaScore = -Infinity;
        for (const fa of faPool) {
          if (fa.clubId !== FREE_AGENT_CLUB_ID) continue;
          const caDiff = fa.hidden.ca - targetMeanCa;
          if (!isUrgentGk && (caDiff < -16 || caDiff > 18)) continue;
          const fairWage = computeFairWeeklyWageUsd(fa, buyer.reputation);
          if (fairWage > availWage) continue;
          const interest = evaluatePlayerInterest(fa, buyer, undefined);
          if (!interest.interested) continue;
          const score = fa.hidden.ca + (fa.age <= 24 ? 6 : 0) - Math.abs(caDiff) * 0.5;
          if (score > bestFaScore) {
            bestFaScore = score;
            bestFa = fa;
          }
        }
        if (bestFa) {
          const contractTerms = buildAiContractTerms(bestFa, buyer, targetMeanCa, rng);
          if (contractTerms.wageWeeklyUsd > availWage) {
            contractTerms.wageWeeklyUsd = Math.max(1_500, Math.floor(availWage / 500) * 500);
          }
          const res = executeTransfer(world, {
            playerId: bestFa.id,
            toClubId: buyer.id,
            fromClubId: FREE_AGENT_CLUB_ID,
            transferType: 'FREE_AGENT',
            contractTerms,
            date: currentDate,
            userClubId,
            forceImmediate: true,
          });
          recordClubMoveInIndex(bestFa, FREE_AGENT_CLUB_ID, buyer.id, 0, bestFa.wageWeeklyUsd);
          createdInbox.push(...res.inboxItems);
          maybeNotifyShortlistSwoop(bestFa, buyer, 0, false);
          completedDeals += 1;
          continue;
        }
      }

      const posCandidates = candidatesByPos.get(neededPos) ?? [];
      if (posCandidates.length === 0) continue;

      // 2. Loan signing
      if (tryLoan) {
        const sampleCount = Math.min(28, posCandidates.length);
        const startOffset = rng.int(0, posCandidates.length - 1);
        const stride = Math.max(1, Math.floor(posCandidates.length / sampleCount));
        let bestLoanTarget: Player | null = null;
        let bestLoanScore = -Infinity;

        for (let s = 0; s < sampleCount; s++) {
          const cand = posCandidates[(startOffset + s * stride) % posCandidates.length];
          if (
            cand.clubId === buyer.id ||
            cand.clubId === FREE_AGENT_CLUB_ID ||
            cand.loanInfo ||
            pendingPlayerIds.has(cand.id) ||
            cand.transferStatus === 'NOT_FOR_SALE'
          ) {
            continue;
          }
          if (cand.clubId === userClubId) {
            // Only submit loan offers to user if player is LOAN_LISTED and under weekly cap
            if (
              cand.transferStatus !== 'LOAN_LISTED' ||
              recentIncomingUserBids >= MAX_INCOMING_USER_BIDS_PER_WEEK ||
              todayIncomingUserBids >= 1 ||
              activeOfferPairs.has(`${buyer.id}|${cand.id}`)
            ) {
              continue;
            }
          } else if (!canSellerLosePlayer(cand.clubId, cand)) {
            continue;
          }

          const isLoanableProfile =
            cand.transferStatus === 'LOAN_LISTED' ||
            (cand.age <= 24 &&
              (cand.agreedPlayingTime === 'YOUTH_PROSPECT' ||
                cand.agreedPlayingTime === 'FRINGE_PLAYER' ||
                cand.agreedPlayingTime === 'IMPACT_SUB' ||
                cand.agreedPlayingTime === 'SQUAD_PLAYER'));
          if (!isLoanableProfile && !isUrgentGk) continue;

          const seller = clubMap.get(cand.clubId);
          if (!seller) continue;
          const caDiff = cand.hidden.ca - targetMeanCa;
          if (!isUrgentGk && (caDiff < -14 || caDiff > 16)) continue;

          const wageShare = cand.transferStatus === 'LOAN_LISTED' ? 60 : 80;
          const weeklyCost = cand.wageWeeklyUsd * (wageShare / 100);
          if (weeklyCost > availWage) continue;

          const interest = evaluatePlayerInterest(cand, buyer, seller, 'REGULAR_STARTER');
          if (!interest.interested) continue;

          const score =
            cand.hidden.ca +
            (cand.transferStatus === 'LOAN_LISTED' ? 15 : 0) +
            (cand.age <= 22 ? 6 : 0);
          if (score > bestLoanScore) {
            bestLoanScore = score;
            bestLoanTarget = cand;
          }
        }

        if (bestLoanTarget) {
          const seller = clubMap.get(bestLoanTarget.clubId)!;
          const wageSplitPct = bestLoanTarget.transferStatus === 'LOAN_LISTED' ? 60 : 80;
          const loanEndDate = `${seasonYear + 1}-06-30`;
          const loanMonths = computeLoanDurationMonths(currentDate, loanEndDate);
          const rawMonthlyFee =
            buyer.balanceUsd >= 0 && availBudget >= 500_000 && bestLoanTarget.hidden.ca >= 120
              ? Math.min(
                  Math.floor((availBudget * 0.25) / Math.max(1, loanMonths) / 5_000) * 5_000,
                  100_000,
                )
              : 0;
          const monthlyFeeUsd = Math.max(0, rawMonthlyFee);

          if (bestLoanTarget.clubId === userClubId) {
            const offerRes = createTransferOffer(
              world,
              {
                fromClubId: buyer.id,
                playerId: bestLoanTarget.id,
                offerType: 'LOAN',
                loanWageSplitPct: wageSplitPct,
                monthlyLoanFeeUsd: monthlyFeeUsd,
                loanEndDate,
                actor: 'AI',
              },
              rng,
            );
            if (!offerRes.error) {
              activeOfferPairs.add(`${buyer.id}|${bestLoanTarget.id}`);
              recentIncomingUserBids += 1;
              todayIncomingUserBids += 1;
              const msg = buildIncomingBidInboxMessage(
                offerRes.offer,
                buyer,
                bestLoanTarget,
                currentDate,
              );
              const added = appendInboxDeduped(world, [msg]);
              createdInbox.push(...added);
              const offerReserve = monthlyFeeUsd * loanMonths;
              if (offerReserve > 0) {
                reservedBudgetMap.set(buyer.id, (reservedBudgetMap.get(buyer.id) ?? 0) + offerReserve);
              }
            }
          } else if (monthlyFeeUsd * loanMonths <= availBudget) {
            const prevWage = bestLoanTarget.wageWeeklyUsd;
            const loanRes = executeLoanActivation(world, {
              playerId: bestLoanTarget.id,
              borrowingClubId: buyer.id,
              parentClubId: seller.id,
              startDate: currentDate,
              endDate: loanEndDate,
              wageSplitPct,
              monthlyFeeUsd,
              optionalBuyFeeUsd: null,
              mandatoryBuyFeeUsd: null,
              forceImmediate: true,
              userClubId,
            });
            recordClubMoveInIndex(
              bestLoanTarget,
              seller.id,
              buyer.id,
              prevWage,
              prevWage * (wageSplitPct / 100),
              prevWage * (1 - wageSplitPct / 100),
            );
            createdInbox.push(...loanRes.inboxItems);
            maybeNotifyShortlistSwoop(bestLoanTarget, buyer, 0, true);
            completedDeals += 1;
          }
          continue;
        }
      }

      // 3. Permanent Transfer
      if (!canAffordCashTransfer) continue;

      const sampleCount = Math.min(32, posCandidates.length);
      const startOffset = rng.int(0, posCandidates.length - 1);
      const stride = Math.max(1, Math.floor(posCandidates.length / sampleCount));
      const maxSpend = Math.floor(availBudget * 0.85);

      let bestTarget: Player | null = null;
      let bestFeeUsd = 0;
      let bestScore = -Infinity;

      for (let s = 0; s < sampleCount; s++) {
        const cand = posCandidates[(startOffset + s * stride) % posCandidates.length];
        if (
          cand.clubId === buyer.id ||
          cand.clubId === FREE_AGENT_CLUB_ID ||
          cand.loanInfo ||
          pendingPlayerIds.has(cand.id) ||
          cand.transferStatus === 'NOT_FOR_SALE'
        ) {
          continue;
        }

        const isUserPlayer = cand.clubId === userClubId;
        if (isUserPlayer) {
          if (
            recentIncomingUserBids >= MAX_INCOMING_USER_BIDS_PER_WEEK ||
            todayIncomingUserBids >= 1 ||
            activeOfferPairs.has(`${buyer.id}|${cand.id}`)
          ) {
            continue;
          }
          // Only target unlisted user players rarely (when in strong form or transfer-listed)
          const isListed = cand.transferStatus === 'TRANSFER_LISTED';
          const isHotForm = cand.seasonStats.appearances >= 3 && cand.form >= 7.4;
          if (!isListed && !(isHotForm && rng.next() < 0.12)) {
            continue;
          }
        } else if (!canSellerLosePlayer(cand.clubId, cand)) {
          continue;
        }

        const seller = clubMap.get(cand.clubId);
        if (!seller) continue;
        if (seller.reputation > buyer.reputation + 550 && cand.transferStatus !== 'TRANSFER_LISTED') {
          continue;
        }

        const caDiff = cand.hidden.ca - targetMeanCa;
        if (!isUrgentGk && (caDiff < -10 || caDiff > 16)) continue;

        const val = calculatePlayerValuation(cand, seller, currentDate);
        const bidFee = roundTransferFee(val.askingPriceUsd * rng.float(0.95, 1.06));
        if (bidFee <= 0 || bidFee > maxSpend) continue;

        const fairWage = computeFairWeeklyWageUsd(cand, buyer.reputation);
        if (fairWage > availWage) continue;

        const interest = evaluatePlayerInterest(cand, buyer, seller);
        if (!interest.interested) continue;

        const score =
          cand.hidden.ca +
          (cand.transferStatus === 'TRANSFER_LISTED' ? 14 : 0) +
          (cand.age <= 25 ? 6 : cand.age >= 32 ? -8 : 0) -
          (bidFee / Math.max(1, maxSpend)) * 8;

        if (score > bestScore) {
          bestScore = score;
          bestTarget = cand;
          bestFeeUsd = bidFee;
        }
      }

      if (!bestTarget) continue;
      const seller = clubMap.get(bestTarget.clubId)!;

      if (bestTarget.clubId === userClubId) {
        const offerRes = createTransferOffer(
          world,
          {
            fromClubId: buyer.id,
            playerId: bestTarget.id,
            offerType: 'PERMANENT',
            upfrontFeeUsd: bestFeeUsd,
            actor: 'AI',
          },
          rng,
        );
        if (!offerRes.error) {
          activeOfferPairs.add(`${buyer.id}|${bestTarget.id}`);
          recentIncomingUserBids += 1;
          todayIncomingUserBids += 1;
          const msg = buildIncomingBidInboxMessage(offerRes.offer, buyer, bestTarget, currentDate);
          const added = appendInboxDeduped(world, [msg]);
          createdInbox.push(...added);
          reservedBudgetMap.set(buyer.id, (reservedBudgetMap.get(buyer.id) ?? 0) + bestFeeUsd);
        }
      } else {
        // Optional installments on large AI-to-AI deals (100% covered by available budget)
        let upfrontFeeUsd = bestFeeUsd;
        let installments: TransferInstallmentTerms | null = null;
        if (bestFeeUsd >= 10_000_000 && rng.next() < 0.35) {
          upfrontFeeUsd = roundTransferFee(bestFeeUsd * 0.7);
          const rem = Math.max(0, bestFeeUsd - upfrontFeeUsd);
          if (rem >= 500_000) {
            installments = { amountUsd: rem, months: 24 };
          } else {
            upfrontFeeUsd = bestFeeUsd;
          }
        }
        if (upfrontFeeUsd + (installments?.amountUsd ?? 0) > availBudget) {
          continue;
        }

        const contractTerms = buildAiContractTerms(bestTarget, buyer, targetMeanCa, rng);
        if (contractTerms.wageWeeklyUsd > availWage) {
          contractTerms.wageWeeklyUsd = Math.max(1_500, Math.floor(availWage / 500) * 500);
        }

        const prevWage = bestTarget.wageWeeklyUsd;
        const res = executeTransfer(world, {
          playerId: bestTarget.id,
          toClubId: buyer.id,
          fromClubId: seller.id,
          transferType: 'PERMANENT',
          upfrontFeeUsd,
          installments,
          contractTerms,
          date: currentDate,
          userClubId,
          forceImmediate: true,
        });
        recordClubMoveInIndex(bestTarget, seller.id, buyer.id, prevWage, bestTarget.wageWeeklyUsd);
        createdInbox.push(...res.inboxItems);
        maybeNotifyShortlistSwoop(bestTarget, buyer, bestFeeUsd, false);
        completedDeals += 1;
      }
    }

    // Extra responsive pass for user's explicitly TRANSFER_LISTED / LOAN_LISTED players
    // (still strictly respecting weekly incoming bid cap!)
    if (
      listedUserPlayers.length > 0 &&
      recentIncomingUserBids < MAX_INCOMING_USER_BIDS_PER_WEEK &&
      todayIncomingUserBids < 1 &&
      rng.next() < 0.25
    ) {
      const targetUserPlayer = rng.pick(listedUserPlayers);
      const res = generateOffersForListedPlayer(world, targetUserPlayer.id, userClubId, rng, 1);
      if (res.offers.length > 0) {
        recentIncomingUserBids += res.offers.length;
        todayIncomingUserBids += res.offers.length;
        createdInbox.push(...res.inboxItems);
      }
    }
  }

  // --- B. Light AI Bosman Pre-Contract Activity (Jan–May) ---
  if (isBosmanSeason && bosmanCandidates.length > 0) {
    const bosmanAttempts = isWindowActive ? 2 : 3;
    const eligibleAiBuyers = world.clubs.filter(
      (c) => c.id !== userClubId && canBuyerAddPlayer(c.id),
    );
    for (let i = 0; i < bosmanAttempts && eligibleAiBuyers.length > 0; i++) {
      if (rng.next() > 0.35) continue;
      const buyer = rng.pick(eligibleAiBuyers);
      const cand = rng.pick(bosmanCandidates);
      if (
        cand.clubId === buyer.id ||
        cand.clubId === userClubId ||
        cand.clubId === FREE_AGENT_CLUB_ID ||
        pendingPlayerIds.has(cand.id)
      ) {
        continue;
      }
      const seller = clubMap.get(cand.clubId);
      if (!seller || !canSellerLosePlayer(seller.id, cand)) continue;

      const availWage = buyer.wageBudgetWeeklyUsd - getCommittedWages(buyer.id);
      const fairWage = computeFairWeeklyWageUsd(cand, buyer.reputation);
      if (fairWage > availWage) continue;

      const interest = evaluatePlayerInterest(cand, buyer, seller);
      if (!interest.interested) continue;

      const targetMeanCa = clamp(37 + ((buyer.reputation - 3500) / 5600) * 114, 72, 165);
      const contractTerms = buildAiContractTerms(cand, buyer, targetMeanCa, rng);
      if (contractTerms.wageWeeklyUsd > availWage) {
        contractTerms.wageWeeklyUsd = Math.max(1_500, Math.floor(availWage / 500) * 500);
      }

      executeTransfer(world, {
        playerId: cand.id,
        toClubId: buyer.id,
        fromClubId: seller.id,
        transferType: 'BOSMAN',
        contractTerms,
        date: currentDate,
        userClubId,
      });
      pendingPlayerIds.add(cand.id);
      pendingOutByClub.set(seller.id, (pendingOutByClub.get(seller.id) ?? 0) + 1);
      pendingInByClub.set(buyer.id, (pendingInByClub.get(buyer.id) ?? 0) + 1);
      if (cand.primaryPosition === 'GK') {
        pendingOutGkByClub.set(seller.id, (pendingOutGkByClub.get(seller.id) ?? 0) + 1);
      }
      completedDeals += 1;
    }
  }

  return { inboxItems: createdInbox, completedDeals };
}

/**
 * Evaluates 1–3 realistic interested AI clubs (with budget & positional fit) and submits
 * incoming `TransferOffer`s + mandatory `TRANSFER` Inbox notifications for a user-listed player.
 */
export function generateOffersForListedPlayer(
  world: WorldSnapshot,
  playerId: string,
  userClubId: string,
  rng: SeededRng,
  maxOffersOverride?: number,
): { offers: TransferOffer[]; inboxItems: InboxMessage[] } {
  const player = world.players.find((p) => p.id === playerId);
  const sellerClub = world.clubs.find((c) => c.id === userClubId);
  if (!player || !sellerClub || player.clubId !== userClubId || player.loanInfo) {
    return { offers: [], inboxItems: [] };
  }

  if ((world.pendingTransfers ?? []).some((pt) => pt.playerId === player.id && pt.status === 'PENDING')) {
    return { offers: [], inboxItems: [] };
  }

  const isLoanListing = player.transferStatus === 'LOAN_LISTED';
  const valuation = calculatePlayerValuation(player, sellerClub, world.currentDate);
  const activeOfferClubs = new Set(
    (world.transferOffers ?? [])
      .filter((o) => o.playerId === player.id && ACTIVE_OFFER_STATUSES.has(o.status))
      .map((o) => o.fromClubId),
  );

  // Pre-compute squad sizes, wages & reserved budgets once in O(P + S + O)
  const squadCountByClub = new Map<string, number>();
  const posCountByClub = new Map<string, number>();
  for (const p of world.players) {
    if (p.clubId === FREE_AGENT_CLUB_ID) continue;
    squadCountByClub.set(p.clubId, (squadCountByClub.get(p.clubId) ?? 0) + 1);
    if (p.primaryPosition === player.primaryPosition) {
      posCountByClub.set(p.clubId, (posCountByClub.get(p.clubId) ?? 0) + 1);
    }
  }
  const committedWagesByClub = buildCommittedWagesByClubMap(world);
  const reservedBudgetByClub = buildReservedBudgetByClubMap(world);

  const scoredCandidates: Array<{ club: Club; score: number; availBudget: number }> = [];

  for (const club of world.clubs) {
    if (club.id === userClubId) continue;
    if (activeOfferClubs.has(club.id)) continue;
    if ((squadCountByClub.get(club.id) ?? 0) >= MAX_BUYER_SQUAD_SIZE) continue;

    const reserved = reservedBudgetByClub.get(club.id) ?? 0;
    const availBudget = Math.max(0, club.transferBudgetUsd - reserved);
    const availWage = club.wageBudgetWeeklyUsd - Math.round(committedWagesByClub.get(club.id) ?? 0);

    if (isLoanListing) {
      if (availWage < player.wageWeeklyUsd * 0.5) continue;
    } else {
      if (club.balanceUsd < 0) continue;
      if (availBudget < valuation.minAcceptableUsd * 0.8) continue;
      const fairWage = computeFairWeeklyWageUsd(player, club.reputation);
      if (availWage < fairWage * 0.75) continue;
    }

    const interest = evaluatePlayerInterest(player, club, sellerClub);
    if (!interest.interested) continue;

    const expectedClubCa = clamp(37 + ((club.reputation - 3500) / 5600) * 114, 72, 165);
    const caFit = 20 - Math.abs(player.hidden.ca - expectedClubCa);
    const posCount = posCountByClub.get(club.id) ?? 0;
    const targetPosCount = POSITION_TARGET_COUNTS[player.primaryPosition] ?? 2;
    const needBonus = Math.max(0, targetPosCount - posCount) * 12;
    const score = caFit + needBonus + interest.willingnessScore * 0.3 + rng.float(0, 10);

    scoredCandidates.push({ club, score, availBudget });
  }

  scoredCandidates.sort((a, b) => b.score - a.score || a.club.id.localeCompare(b.club.id));

  const maxOffers = maxOffersOverride ?? rng.int(1, 3);
  const selected = scoredCandidates.slice(0, Math.min(maxOffers, scoredCandidates.length));
  const offers: TransferOffer[] = [];
  const inboxItems: InboxMessage[] = [];

  for (const { club, availBudget } of selected) {
    let offerRes;
    if (isLoanListing) {
      const loanEndDate = `${world.seasonYear + 1}-06-30`;
      const wageSplitPct = clamp(rng.int(60, 100), 50, 100);
      const loanMonths = computeLoanDurationMonths(world.currentDate, loanEndDate);
      const monthlyFeeUsd =
        availBudget >= 500_000 && player.hidden.ca >= 120
          ? Math.min(
              Math.floor((availBudget * 0.15) / Math.max(1, loanMonths) / 5_000) * 5_000,
              75_000,
            )
          : 0;
      offerRes = createTransferOffer(
        world,
        {
          fromClubId: club.id,
          playerId: player.id,
          offerType: 'LOAN',
          loanWageSplitPct: wageSplitPct,
          monthlyLoanFeeUsd: Math.max(0, monthlyFeeUsd),
          loanEndDate,
          actor: 'AI',
        },
        rng,
      );
    } else {
      const desiredFee = roundTransferFee(valuation.askingPriceUsd * rng.float(0.86, 1.04));
      const upfrontFeeUsd = Math.max(
        25_000,
        Math.min(roundTransferFee(availBudget), desiredFee),
      );
      offerRes = createTransferOffer(
        world,
        {
          fromClubId: club.id,
          playerId: player.id,
          offerType: 'PERMANENT',
          upfrontFeeUsd,
          actor: 'AI',
        },
        rng,
      );
    }

    if (!offerRes.error) {
      offers.push(offerRes.offer);
      const msg = buildIncomingBidInboxMessage(offerRes.offer, club, player, world.currentDate);
      const added = appendInboxDeduped(world, [msg]);
      inboxItems.push(...added);
    }
  }

  return { offers, inboxItems };
}

/**
 * Generates idempotent `TRANSFER` Inbox alerts for:
 * 1. Shortlisted players receiving rival AI bids, becoming transfer/loan-listed, or entering Bosman final 6 months.
 * 2. Jan 1 single clean summary warning for user squad players whose contracts expire June 30.
 * 3. May optional-buy loan reminders for active user loans with `optionalBuyFeeUsd`.
 */
export function checkShortlistAndExpiryAlerts(
  world: WorldSnapshot,
  userClubId: string,
  date: string,
): InboxMessage[] {
  const newAlerts: InboxMessage[] = [];
  const existingInboxIds = new Set(world.inbox.map((m) => m.id));
  const playerById = new Map<string, Player>(world.players.map((p) => [p.id, p]));
  const clubById = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));

  const pushUnique = (msg: InboxMessage): void => {
    if (existingInboxIds.has(msg.id)) return;
    existingInboxIds.add(msg.id);
    newAlerts.push(msg);
  };

  // 1. Shortlist swoop alerts
  const userShortlist = (world.shortlist ?? []).filter((s) => s.clubId === userClubId);
  if (userShortlist.length > 0) {
    const activeOffersByPlayer = new Map<string, TransferOffer[]>();
    for (const offer of world.transferOffers ?? []) {
      if (ACTIVE_OFFER_STATUSES.has(offer.status) && offer.fromClubId !== userClubId) {
        const list = activeOffersByPlayer.get(offer.playerId) ?? [];
        list.push(offer);
        activeOffersByPlayer.set(offer.playerId, list);
      }
    }

    for (const entry of userShortlist) {
      const player = playerById.get(entry.playerId);
      if (!player || player.clubId === userClubId) continue;

      // 1a. Rival AI bid alert
      const rivalOffers = activeOffersByPlayer.get(player.id) ?? [];
      for (const offer of rivalOffers) {
        const bidder = clubById.get(offer.fromClubId);
        pushUnique({
          id: `inbox-shortlist-bid-${offer.id}`,
          date,
          category: 'TRANSFER',
          subject: `Shortlist Swoop Alert: ${bidder?.shortName ?? 'Rival'} Bid for ${player.shortName}`,
          body: `${bidder?.name ?? 'A rival club'} have submitted a ${offer.offerType === 'LOAN' ? 'loan offer' : `${formatUsdShort(offer.upfrontFeeUsd)} bid`} for your shortlisted target ${player.name}. Act quickly if you want to enter the race.`,
          sender: 'Chief Scout',
          read: false,
          mandatoryAction: false,
          relatedClubId: offer.fromClubId,
          relatedPlayerId: player.id,
        });
      }

      // 1b. Transfer-listed or Loan-listed alert
      if (player.transferStatus === 'TRANSFER_LISTED' || player.transferStatus === 'LOAN_LISTED') {
        const statusLabel =
          player.transferStatus === 'TRANSFER_LISTED' ? 'transfer-listed' : 'loan-listed';
        pushUnique({
          id: `inbox-shortlist-listed-${player.id}-${world.seasonYear}-${player.transferStatus}`,
          date,
          category: 'TRANSFER',
          subject: `Shortlist Alert: ${player.shortName} ${statusLabel === 'transfer-listed' ? 'Transfer Listed' : 'Loan Listed'}`,
          body: `Your shortlisted target ${player.name} (${clubById.get(player.clubId)?.name ?? 'Club'}) has been ${statusLabel} and may be available on favorable terms.`,
          sender: 'Chief Scout',
          read: false,
          mandatoryAction: false,
          relatedClubId: player.clubId,
          relatedPlayerId: player.id,
        });
      }

      // 1c. Bosman final-6-months alert
      if (isBosmanEligible(player, date, world.pendingTransfers)) {
        pushUnique({
          id: `inbox-shortlist-bosman-${player.id}-${player.contractExpiry}`,
          date,
          category: 'TRANSFER',
          subject: `Shortlist Bosman Alert: ${player.shortName} Enters Final 6 Months`,
          body: `${player.name}'s contract expires on ${player.contractExpiry}. You can now approach them directly for a $0 Bosman pre-contract agreement.`,
          sender: 'Chief Scout',
          read: false,
          mandatoryAction: false,
          relatedClubId: player.clubId,
          relatedPlayerId: player.id,
        });
      }
    }
  }

  // 2. Jan 1 single clean 6-month squad contract expiry summary for user club
  if (date.endsWith('-01-01')) {
    const year = date.slice(0, 4);
    const juneCutoff = `${year}-06-30`;
    const pendingOutIds = new Set(
      (world.pendingTransfers ?? [])
        .filter((pt) => pt.status === 'PENDING' && pt.fromClubId === userClubId)
        .map((pt) => pt.playerId),
    );

    const expiringPlayers = world.players
      .filter((p) => {
        const ownedByUser =
          (p.clubId === userClubId && !p.loanInfo) || p.loanInfo?.parentClubId === userClubId;
        if (!ownedByUser || pendingOutIds.has(p.id)) return false;
        return Boolean(p.contractExpiry && p.contractExpiry <= juneCutoff);
      })
      .sort((a, b) => b.hidden.ca - a.hidden.ca || a.id.localeCompare(b.id));

    if (expiringPlayers.length > 0) {
      const namesList = expiringPlayers
        .map((p) => `${p.shortName} (${p.primaryPosition}, exp. ${p.contractExpiry})`)
        .join(', ');
      pushUnique({
        id: `inbox-expiry-summary-${year}-${userClubId}`,
        date,
        category: 'TRANSFER',
        subject: `Contract Expiry Warning: ${expiringPlayers.length} Squad Player(s) Expiring June 30`,
        body: `The following player(s) have entered the final 6 months of their contracts and can now be approached by rival clubs on Bosman pre-contracts: ${namesList}. Open Contract Talks soon to retain key squad members.`,
        sender: 'Director of Football',
        read: false,
        mandatoryAction: false,
        relatedClubId: userClubId,
      });
    }
  }

  // 3. May optional-buy loan reminder (Spec 5.1)
  if (date.slice(5, 7) === '05') {
    const year = date.slice(0, 4);
    const juneCutoff = `${year}-06-30`;
    const pendingBuyoutPlayerIds = new Set(
      (world.pendingTransfers ?? [])
        .filter(
          (pt) =>
            pt.status === 'PENDING' &&
            pt.toClubId === userClubId &&
            pt.transferType === 'PERMANENT',
        )
        .map((pt) => pt.playerId),
    );

    for (const loan of world.activeLoans ?? []) {
      if (
        loan.status !== 'ACTIVE' ||
        loan.borrowingClubId !== userClubId ||
        !loan.optionalBuyFeeUsd ||
        loan.optionalBuyFeeUsd <= 0 ||
        loan.endDate > juneCutoff ||
        pendingBuyoutPlayerIds.has(loan.playerId)
      ) {
        continue;
      }

      const player = playerById.get(loan.playerId);
      const parentClub = clubById.get(loan.parentClubId);
      if (!player) continue;

      pushUnique({
        id: `inbox-loan-buyopt-${loan.id}`,
        date,
        category: 'TRANSFER',
        subject: `Loan Buy Option Reminder: ${player.shortName} (${formatUsdShort(loan.optionalBuyFeeUsd)})`,
        body: `${player.name}'s loan from ${parentClub?.name ?? 'their parent club'} expires on ${loan.endDate}. You can exercise the ${formatUsdShort(loan.optionalBuyFeeUsd)} optional buy clause before season rollover to make the move permanent.`,
        sender: 'Director of Football',
        read: false,
        mandatoryAction: false,
        relatedClubId: loan.parentClubId,
        relatedPlayerId: player.id,
      });
    }
  }

  if (newAlerts.length > 0) {
    world.inbox = [...newAlerts, ...world.inbox];
  }

  return newAlerts;
}
