import type { SeededRng } from '../prng.js';
import { computeRoleSuitability } from '../tactics/roles.js';
import type {
  Club,
  InboxMessage,
  Player,
  WorldSnapshot,
} from '../types/domain.js';
import {
  FREE_AGENT_CLUB_ID,
  type ActiveLoan,
  type ContractTermsProposal,
  type FinanceLedgerEntry,
  type InstallmentSchedule,
  type PendingTransfer,
  type TransferBonusTerms,
  type TransferClause,
  type TransferHistoryEntry,
  type TransferHistoryType,
  type TransferInstallmentTerms,
} from '../types/transfers.js';
import { computeLoanDurationMonths } from './negotiations.js';
import { computeFairWeeklyWageUsd } from './valuation.js';
import { getNextWindowOpenDate, isWindowOpenForNation } from './windows.js';

export interface ExecuteTransferInput {
  playerId: string;
  toClubId: string;
  fromClubId?: string;
  transferType?: 'PERMANENT' | 'FREE_AGENT' | 'BOSMAN' | 'LOAN_BUYOUT';
  upfrontFeeUsd?: number;
  installments?: TransferInstallmentTerms | null;
  bonuses?: TransferBonusTerms;
  sellOnPct?: number;
  contractTerms?: ContractTermsProposal | null;
  linkedOfferId?: string | null;
  linkedNegotiationId?: string | null;
  linkedLoanId?: string | null;
  forceImmediate?: boolean;
  effectiveDate?: string;
  date?: string;
  seasonYearOverride?: number;
  userClubId?: string;
}

export interface ExecuteTransferResult {
  historyEntry: TransferHistoryEntry;
  ledgerEntries: FinanceLedgerEntry[];
  inboxItems: InboxMessage[];
  pendingTransfer?: PendingTransfer;
}

export interface ActivateLoanInput {
  playerId: string;
  borrowingClubId: string;
  parentClubId?: string;
  startDate?: string;
  endDate?: string;
  wageSplitPct: number;
  monthlyFeeUsd?: number;
  optionalBuyFeeUsd?: number | null;
  mandatoryBuyFeeUsd?: number | null;
  recallable?: boolean;
  preAgreedContract?: ContractTermsProposal | null;
  linkedOfferId?: string | null;
  forceImmediate?: boolean;
  seasonYearOverride?: number;
  userClubId?: string;
}

export interface ActivateLoanResult {
  loan: ActiveLoan;
  historyEntry: TransferHistoryEntry;
  inboxItems: InboxMessage[];
  pendingTransfer?: PendingTransfer;
}

const MARQUEE_FEE_THRESHOLD_USD = 40_000_000;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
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

function getClubNationCode(world: WorldSnapshot, club: Club | undefined): string {
  if (!club) return 'ENG';
  const nation = world.nations.find((n) => n.id === club.nationId);
  if (nation?.code) return nation.code;
  const cleaned = club.nationId.replace(/^nation-/i, '').toUpperCase();
  return cleaned.length === 3 ? cleaned : 'ENG';
}

function getFirstOfNextMonthIso(isoDate: string): string {
  const parts = isoDate.split('-');
  const y = Number.parseInt(parts[0] ?? '2025', 10);
  const m = Number.parseInt(parts[1] ?? '7', 10);
  const dt = new Date(Date.UTC(y, m, 1));
  const yyyy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}-01`;
}

function addIsoDays(isoDate: string, days: number): string {
  const parts = isoDate.split('-');
  const y = Number.parseInt(parts[0] ?? '2025', 10);
  const m = Number.parseInt(parts[1] ?? '7', 10);
  const d = Number.parseInt(parts[2] ?? '1', 10);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yyyy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getSeasonEndDateForDate(isoDate: string): string {
  const year = Number.parseInt(isoDate.slice(0, 4), 10);
  const mmdd = isoDate.slice(5);
  const endYear = mmdd >= '07-01' ? year + 1 : year;
  return `${endYear}-06-30`;
}

function assignUniqueShirtNumber(
  world: WorldSnapshot,
  clubId: string,
  player: Player,
): number {
  const used = new Set<number>();
  for (const p of world.players) {
    if (p.clubId === clubId && p.id !== player.id && p.shirtNumber >= 1 && p.shirtNumber <= 99) {
      used.add(p.shirtNumber);
    }
  }
  if (player.shirtNumber >= 1 && player.shirtNumber <= 99 && !used.has(player.shirtNumber)) {
    return player.shirtNumber;
  }

  const preferredOrder: number[] =
    player.primaryPosition === 'GK'
      ? [1, 13, 23, 25, 30, 31, 32, 33]
      : [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24];

  for (const num of preferredOrder) {
    if (!used.has(num)) return num;
  }
  const start = player.primaryPosition === 'GK' ? 1 : 2;
  for (let num = start; num <= 99; num++) {
    if (!used.has(num)) return num;
  }
  if (!used.has(1)) return 1;
  return 99;
}

/**
 * Removes a departed player from `clubId`'s `tactics.slots` and `benchIds`,
 * auto-filling any vacated starter slot with the best eligible remaining squad player
 * and ensuring zero duplicate or dangling player IDs across starters and bench.
 */
function removePlayerFromClubTactics(
  world: WorldSnapshot,
  clubId: string,
  departedPlayerId: string,
): void {
  if (!clubId || clubId === FREE_AGENT_CLUB_ID) return;
  const tactic = world.tactics[clubId];
  if (!tactic) return;

  const remainingSquad = world.players.filter(
    (p) => p.clubId === clubId && p.id !== departedPlayerId,
  );
  const remainingById = new Map<string, Player>(remainingSquad.map((p) => [p.id, p]));

  // Track already-valid starter assignments (excluding departed or invalid players)
  const usedStarterIds = new Set<string>();
  const vacatedIndices: number[] = [];

  for (let i = 0; i < tactic.slots.length; i++) {
    const slot = tactic.slots[i];
    if (
      slot.playerId === departedPlayerId ||
      !slot.playerId ||
      !remainingById.has(slot.playerId) ||
      usedStarterIds.has(slot.playerId)
    ) {
      vacatedIndices.push(i);
      slot.playerId = '';
    } else {
      usedStarterIds.add(slot.playerId);
    }
  }

  // Auto-fill each vacated starter slot with the best unused eligible player (fallback to unavailable if needed)
  for (const slotIdx of vacatedIndices) {
    const slot = tactic.slots[slotIdx];
    const unused = remainingSquad.filter((p) => !usedStarterIds.has(p.id));
    if (unused.length === 0) {
      slot.playerId = '';
      continue;
    }

    const eligibleUnused = unused.filter(
      (p) => p.injuryDaysRemaining <= 0 && p.suspendedMatches <= 0,
    );
    const pool = eligibleUnused.length > 0 ? eligibleUnused : unused;

    let best: Player | null = null;
    let bestScore = -Infinity;
    for (const cand of pool) {
      const posFam = cand.positions[slot.position] ?? 1;
      const roleSuit = computeRoleSuitability(cand, slot.role);
      const gkMismatchPenalty =
        (slot.position === 'GK' && cand.positions.GK < 14) ||
        (slot.position !== 'GK' && cand.primaryPosition === 'GK')
          ? -250
          : 0;
      const score = posFam * 6 + roleSuit * 2.5 + cand.hidden.ca * 0.4 + gkMismatchPenalty;
      if (score > bestScore || (score === bestScore && best && cand.id.localeCompare(best.id) < 0)) {
        bestScore = score;
        best = cand;
      }
    }

    if (best) {
      slot.playerId = best.id;
      usedStarterIds.add(best.id);
    }
  }

  // Clean benchIds: strip departed player, anyone promoted to starters, duplicates, and non-members
  const cleanedBench: string[] = [];
  const benchSeen = new Set<string>();
  for (const id of tactic.benchIds) {
    if (
      id === departedPlayerId ||
      usedStarterIds.has(id) ||
      benchSeen.has(id) ||
      !remainingById.has(id)
    ) {
      continue;
    }
    benchSeen.add(id);
    cleanedBench.push(id);
  }

  // Top up bench up to 9 with remaining eligible unused squad players
  if (cleanedBench.length < 9) {
    const extras = remainingSquad
      .filter(
        (p) =>
          !usedStarterIds.has(p.id) &&
          !benchSeen.has(p.id) &&
          p.injuryDaysRemaining <= 0 &&
          p.suspendedMatches <= 0,
      )
      .sort((a, b) => b.hidden.ca - a.hidden.ca || a.id.localeCompare(b.id));
    for (const p of extras) {
      if (cleanedBench.length >= 9) break;
      cleanedBench.push(p.id);
      benchSeen.add(p.id);
    }
  }

  tactic.benchIds = cleanedBench;
}

function appendInboxItems(world: WorldSnapshot, items: InboxMessage[]): void {
  if (items.length === 0) return;
  const existing = new Set(world.inbox.map((m) => m.id));
  const fresh = items.filter((m) => !existing.has(m.id));
  if (fresh.length > 0) {
    world.inbox = [...fresh, ...world.inbox];
  }
}

function appendLedgerEntries(world: WorldSnapshot, entries: FinanceLedgerEntry[]): void {
  if (entries.length === 0) return;
  if (!world.financeLedger) {
    world.financeLedger = [];
  }
  world.financeLedger.push(...entries);
}

function expireActiveClausesForPlayer(world: WorldSnapshot, playerId: string): void {
  for (const clause of world.transferClauses ?? []) {
    if (clause.playerId === playerId && clause.status === 'ACTIVE') {
      clause.status = 'EXPIRED';
    }
  }
}

function buildDefaultPreAgreedContract(
  player: Player,
  borrowingClub: Club,
): ContractTermsProposal {
  const fairWage = computeFairWeeklyWageUsd(player, borrowingClub.reputation);
  return {
    wageWeeklyUsd: Math.max(1_500, fairWage),
    contractYears: 4,
    agreedPlayingTime: player.agreedPlayingTime,
    appearanceBonusUsd: Math.max(0, player.appearanceBonusUsd ?? 0),
    goalBonusUsd: Math.max(0, player.goalBonusUsd ?? 0),
    cleanSheetBonusUsd: Math.max(0, player.cleanSheetBonusUsd ?? 0),
    releaseClauseUsd: null,
    signingBonusUsd: 0,
  };
}

function nextSeqSuffix(list: readonly unknown[] | undefined): number {
  return (list?.length ?? 0) + 1;
}

/**
 * Shared pure transfer executor (Spec 5.1, 5.6, 5.7, Review Focus #3).
 * - Immediate execution inside open window (or year-round for Free Agents, or when `forceImmediate` is true).
 * - Outside-window permanent / future-dated Bosman agreements queue a `PendingTransfer` without moving the player yet.
 */
export function executeTransfer(
  world: WorldSnapshot,
  input: ExecuteTransferInput,
): ExecuteTransferResult {
  const currentDate = input.date ?? world.currentDate;
  const seasonYear = input.seasonYearOverride ?? world.seasonYear;
  const month = currentDate.slice(0, 7);

  const player = world.players.find((p) => p.id === input.playerId);
  const toClub = world.clubs.find((c) => c.id === input.toClubId);
  if (!player || !toClub) {
    throw new Error(`executeTransfer: player (${input.playerId}) or destination club (${input.toClubId}) not found.`);
  }

  const linkedLoan = input.linkedLoanId
    ? (world.activeLoans ?? []).find((l) => l.id === input.linkedLoanId)
    : undefined;

  const inferredType: 'PERMANENT' | 'FREE_AGENT' | 'BOSMAN' | 'LOAN_BUYOUT' =
    input.transferType ??
    (player.clubId === FREE_AGENT_CLUB_ID
      ? 'FREE_AGENT'
      : linkedLoan
        ? 'LOAN_BUYOUT'
        : 'PERMANENT');

  const fromClubId =
    input.fromClubId ??
    (inferredType === 'LOAN_BUYOUT'
      ? linkedLoan?.parentClubId ?? player.loanInfo?.parentClubId ?? player.clubId
      : player.clubId);
  const fromClub =
    fromClubId !== FREE_AGENT_CLUB_ID
      ? world.clubs.find((c) => c.id === fromClubId)
      : undefined;

  const upfront = Math.max(0, Math.round(input.upfrontFeeUsd ?? 0));
  const installmentAmt = Math.max(0, Math.round(input.installments?.amountUsd ?? 0));
  const installmentMonths: 0 | 12 | 24 | 36 =
    installmentAmt > 0 && input.installments ? input.installments.months : 0;
  const signingBonus = Math.max(0, Math.round(input.contractTerms?.signingBonusUsd ?? 0));
  const totalFeeUsd = upfront + installmentAmt;

  // Determine whether this transfer should queue as PENDING instead of executing immediately
  const buyerNationCode = getClubNationCode(world, toClub);
  const windowOpen = isWindowOpenForNation(buyerNationCode, currentDate, seasonYear);

  let shouldQueuePending = false;
  let pendingEffectiveDate = input.effectiveDate ?? currentDate;

  if (!input.forceImmediate) {
    if (inferredType === 'BOSMAN') {
      const bosmanDate =
        input.effectiveDate ??
        (player.contractExpiry ? addIsoDays(player.contractExpiry, 1) : `${seasonYear + 1}-07-01`);
      if (bosmanDate > currentDate) {
        shouldQueuePending = true;
        pendingEffectiveDate = bosmanDate;
      }
    } else if (inferredType !== 'FREE_AGENT' && fromClubId !== FREE_AGENT_CLUB_ID && !windowOpen) {
      shouldQueuePending = true;
      pendingEffectiveDate =
        input.effectiveDate ?? getNextWindowOpenDate(buyerNationCode, currentDate, seasonYear);
    }
  }

  if (shouldQueuePending) {
    if (!world.pendingTransfers) {
      world.pendingTransfers = [];
    }
    const pendingTransfer: PendingTransfer = {
      id: `pt-${currentDate}-${toClub.id}-${player.id}-${nextSeqSuffix(world.pendingTransfers)}`,
      playerId: player.id,
      fromClubId,
      toClubId: toClub.id,
      transferType: inferredType === 'BOSMAN' ? 'BOSMAN' : 'PERMANENT',
      effectiveDate: pendingEffectiveDate,
      feeUsd: inferredType === 'BOSMAN' ? 0 : upfront,
      installmentAmountUsd: inferredType === 'BOSMAN' ? 0 : installmentAmt,
      installmentMonths: inferredType === 'BOSMAN' ? 0 : installmentMonths,
      bonuses: inferredType === 'BOSMAN' ? {} : { ...(input.bonuses ?? {}) },
      sellOnPct: inferredType === 'BOSMAN' ? 0 : clamp(Math.round(input.sellOnPct ?? 0), 0, 25),
      contractTerms: input.contractTerms ? { ...input.contractTerms } : null,
      loanTerms: null,
      status: 'PENDING',
    };
    world.pendingTransfers.push(pendingTransfer);

    // Move reservation cleanly from offer/negotiation -> pendingTransfer (prevents double-reservation)
    if (input.linkedOfferId) {
      const linkedOffer = (world.transferOffers ?? []).find((o) => o.id === input.linkedOfferId);
      if (linkedOffer) linkedOffer.status = 'COMPLETED';
    }
    if (input.linkedNegotiationId) {
      const linkedNeg = (world.contractNegotiations ?? []).find(
        (n) => n.id === input.linkedNegotiationId,
      );
      if (linkedNeg) linkedNeg.status = 'COMPLETED';
    }

    const inboxItems: InboxMessage[] = [];
    if (input.userClubId && (input.userClubId === toClub.id || input.userClubId === fromClubId)) {
      inboxItems.push({
        id: `inbox-pending-${pendingTransfer.id}`,
        date: currentDate,
        category: 'TRANSFER',
        subject: `Transfer Agreed: ${player.shortName} (${pendingEffectiveDate})`,
        body:
          inferredType === 'BOSMAN'
            ? `${player.name} has signed a pre-contract agreement to join ${toClub.name} on ${pendingEffectiveDate} when their current contract expires.`
            : `${toClub.name} and ${fromClub?.name ?? fromClubId} have agreed a ${formatUsdShort(totalFeeUsd)} transfer for ${player.name}. The move will complete when the transfer window opens on ${pendingEffectiveDate}.`,
        sender: 'Director of Football',
        read: false,
        relatedClubId: toClub.id,
        relatedPlayerId: player.id,
      });
      appendInboxItems(world, inboxItems);
    }

    const previewHistory: TransferHistoryEntry = {
      id: `th-pending-${pendingTransfer.id}`,
      seasonYear,
      date: pendingEffectiveDate,
      playerId: player.id,
      playerName: player.name,
      fromClubId,
      fromClubName: fromClub?.name ?? 'Free Agent',
      toClubId: toClub.id,
      toClubName: toClub.name,
      transferType: inferredType,
      feeUsd: inferredType === 'BOSMAN' ? 0 : totalFeeUsd,
    };

    return {
      historyEntry: previewHistory,
      ledgerEntries: [],
      inboxItems,
      pendingTransfer,
    };
  }

  // --- IMMEDIATE EXECUTION ---
  const ledgerEntries: FinanceLedgerEntry[] = [];
  const inboxItems: InboxMessage[] = [];
  const previousClubId = player.clubId;
  const seq = nextSeqSuffix(world.transferHistory);

  // 1. Check & pay active sell-on clause BEFORE overwriting player.sellOnClubId / sellOnPct
  const prevSellOnClubId = player.sellOnClubId;
  const prevSellOnPct = clamp(player.sellOnPct ?? 0, 0, 50);
  const sellOnCashBase = totalFeeUsd;
  if (
    prevSellOnClubId &&
    prevSellOnPct > 0 &&
    sellOnCashBase > 0 &&
    fromClub &&
    prevSellOnClubId !== fromClub.id &&
    prevSellOnClubId !== toClub.id
  ) {
    const originalClub = world.clubs.find((c) => c.id === prevSellOnClubId);
    const sellOnPayout = Math.round(sellOnCashBase * (prevSellOnPct / 100));
    if (originalClub && sellOnPayout > 0) {
      fromClub.balanceUsd -= sellOnPayout;
      originalClub.balanceUsd += sellOnPayout;
      originalClub.transferBudgetUsd += Math.round(sellOnPayout * 0.8);

      ledgerEntries.push(
        {
          id: `fin-sellon-out-${currentDate}-${player.id}-${seq}`,
          clubId: fromClub.id,
          seasonYear,
          month,
          date: currentDate,
          category: 'TRANSFER_CLAUSES',
          amountUsd: -sellOnPayout,
          description: `${prevSellOnPct}% sell-on clause paid to ${originalClub.name} on resale of ${player.shortName}`,
        },
        {
          id: `fin-sellon-in-${currentDate}-${player.id}-${seq}`,
          clubId: originalClub.id,
          seasonYear,
          month,
          date: currentDate,
          category: 'TRANSFER_CLAUSES',
          amountUsd: sellOnPayout,
          description: `${prevSellOnPct}% sell-on clause received from ${fromClub.name} on resale of ${player.shortName}`,
        },
      );
    }
  }

  // 2. Buyer financial accounting (Spec 5.7)
  // Upfront + signing bonus leave balanceUsd immediately; upfront + 100% installment commitment + signing bonus deduct from transferBudgetUsd
  if (upfront > 0) {
    toClub.balanceUsd -= upfront;
    ledgerEntries.push({
      id: `fin-trin-${currentDate}-${toClub.id}-${player.id}-${seq}`,
      clubId: toClub.id,
      seasonYear,
      month,
      date: currentDate,
      category: 'TRANSFER_IN',
      amountUsd: -upfront,
      description: `Transfer fee paid to ${fromClub?.name ?? 'Free Agent'} for ${player.shortName}`,
    });
  }
  if (signingBonus > 0) {
    toClub.balanceUsd -= signingBonus;
    ledgerEntries.push({
      id: `fin-signbonus-${currentDate}-${toClub.id}-${player.id}-${seq}`,
      clubId: toClub.id,
      seasonYear,
      month,
      date: currentDate,
      category: 'SIGNING_BONUSES',
      amountUsd: -signingBonus,
      description: `Contract signing bonus paid for ${player.shortName}`,
    });
  }
  const totalBudgetDeduction = upfront + installmentAmt + signingBonus;
  if (totalBudgetDeduction > 0) {
    toClub.transferBudgetUsd = Math.max(0, toClub.transferBudgetUsd - totalBudgetDeduction);
  }

  // 3. Seller financial accounting (Spec 5.7: 100% upfront cash to balanceUsd, 80% to transferBudgetUsd)
  if (fromClub && upfront > 0) {
    fromClub.balanceUsd += upfront;
    fromClub.transferBudgetUsd += Math.round(upfront * 0.8);
    ledgerEntries.push({
      id: `fin-trout-${currentDate}-${fromClub.id}-${player.id}-${seq}`,
      clubId: fromClub.id,
      seasonYear,
      month,
      date: currentDate,
      category: 'TRANSFER_OUT',
      amountUsd: upfront,
      description: `Transfer fee received from ${toClub.name} for ${player.shortName}`,
    });
  }

  // 4. Create installment schedule (money flows from buyer `toClub` -> seller `fromClub`)
  if (fromClub && installmentAmt > 0 && installmentMonths > 0) {
    if (!world.installmentSchedules) {
      world.installmentSchedules = [];
    }
    const sched: InstallmentSchedule = {
      id: `inst-${currentDate}-${toClub.id}-${player.id}-${nextSeqSuffix(world.installmentSchedules)}`,
      fromClubId: toClub.id,
      toClubId: fromClub.id,
      playerId: player.id,
      monthlyAmountUsd: Math.round(installmentAmt / installmentMonths),
      remainingMonths: installmentMonths,
      nextDueDate: getFirstOfNextMonthIso(currentDate),
    };
    world.installmentSchedules.push(sched);
  }

  // 5. Expire prior active clauses & register new appearance/goal clauses
  expireActiveClausesForPlayer(world, player.id);
  if (fromClub && input.bonuses) {
    if (!world.transferClauses) {
      world.transferClauses = [];
    }
    if (
      input.bonuses.afterAppearances &&
      input.bonuses.afterAppearances.count > 0 &&
      input.bonuses.afterAppearances.amountUsd > 0
    ) {
      const clause: TransferClause = {
        id: `clause-app-${currentDate}-${toClub.id}-${player.id}-${nextSeqSuffix(world.transferClauses)}`,
        fromClubId: toClub.id,
        toClubId: fromClub.id,
        playerId: player.id,
        clauseType: 'AFTER_APPEARANCES',
        threshold: Math.max(1, Math.round(input.bonuses.afterAppearances.count)),
        currentProgress: 0,
        payoutUsd: Math.round(input.bonuses.afterAppearances.amountUsd),
        status: 'ACTIVE',
      };
      world.transferClauses.push(clause);
    }
    if (
      input.bonuses.afterGoals &&
      input.bonuses.afterGoals.count > 0 &&
      input.bonuses.afterGoals.amountUsd > 0
    ) {
      const clause: TransferClause = {
        id: `clause-goal-${currentDate}-${toClub.id}-${player.id}-${nextSeqSuffix(world.transferClauses)}`,
        fromClubId: toClub.id,
        toClubId: fromClub.id,
        playerId: player.id,
        clauseType: 'AFTER_GOALS',
        threshold: Math.max(1, Math.round(input.bonuses.afterGoals.count)),
        currentProgress: 0,
        payoutUsd: Math.round(input.bonuses.afterGoals.amountUsd),
        status: 'ACTIVE',
      };
      world.transferClauses.push(clause);
    }
  }

  // 6. Clean old club tactics BEFORE/AS player moves (Review Focus #3)
  if (previousClubId !== toClub.id && previousClubId !== FREE_AGENT_CLUB_ID) {
    removePlayerFromClubTactics(world, previousClubId, player.id);
  }

  // 7. Move player, assign unique 1..99 shirt number, clear listing/loan state, apply contract
  player.clubId = toClub.id;
  if (previousClubId !== toClub.id || player.shirtNumber < 1 || player.shirtNumber > 99) {
    player.shirtNumber = assignUniqueShirtNumber(world, toClub.id, player);
  }
  player.loanInfo = null;
  player.transferStatus = 'NONE';
  player.askingPriceUsd = null;

  const newSellOnPct = clamp(Math.round(input.sellOnPct ?? 0), 0, 25);
  if (fromClub && newSellOnPct > 0) {
    player.sellOnPct = newSellOnPct;
    player.sellOnClubId = fromClub.id;
  } else {
    player.sellOnPct = 0;
    player.sellOnClubId = null;
  }

  if (input.contractTerms) {
    const terms = input.contractTerms;
    const years = clamp(Math.round(terms.contractYears), 1, 5);
    player.wageWeeklyUsd = Math.max(500, Math.round(terms.wageWeeklyUsd));
    player.contractExpiry = `${seasonYear + years}-06-30`;
    player.agreedPlayingTime = terms.agreedPlayingTime;
    player.appearanceBonusUsd = Math.max(0, Math.round(terms.appearanceBonusUsd));
    player.goalBonusUsd = Math.max(0, Math.round(terms.goalBonusUsd));
    player.cleanSheetBonusUsd = Math.max(0, Math.round(terms.cleanSheetBonusUsd));
    player.releaseClauseUsd =
      terms.releaseClauseUsd != null && terms.releaseClauseUsd > 0
        ? Math.round(terms.releaseClauseUsd)
        : null;
  }

  // Mark linked loan / offer / negotiation completed
  if (linkedLoan && linkedLoan.status === 'ACTIVE') {
    linkedLoan.status = inferredType === 'LOAN_BUYOUT' ? 'EXERCISED' : 'COMPLETED';
  } else {
    for (const activeLoan of world.activeLoans ?? []) {
      if (activeLoan.playerId === player.id && activeLoan.status === 'ACTIVE') {
        activeLoan.status = inferredType === 'LOAN_BUYOUT' ? 'EXERCISED' : 'COMPLETED';
      }
    }
  }
  if (input.linkedOfferId) {
    const offer = (world.transferOffers ?? []).find((o) => o.id === input.linkedOfferId);
    if (offer) offer.status = 'COMPLETED';
  }
  if (input.linkedNegotiationId) {
    const neg = (world.contractNegotiations ?? []).find((n) => n.id === input.linkedNegotiationId);
    if (neg) neg.status = 'COMPLETED';
  }

  // 8. Record TransferHistoryEntry
  if (!world.transferHistory) {
    world.transferHistory = [];
  }
  const historyEntry: TransferHistoryEntry = {
    id: `th-${currentDate}-${toClub.id}-${player.id}-${seq}`,
    seasonYear,
    date: currentDate,
    playerId: player.id,
    playerName: player.name,
    fromClubId,
    fromClubName: fromClub?.name ?? 'Free Agent',
    toClubId: toClub.id,
    toClubName: toClub.name,
    transferType: inferredType as TransferHistoryType,
    feeUsd: totalFeeUsd,
  };
  world.transferHistory.push(historyEntry);

  // 9. Post Inbox notifications (user-club transfer confirmation & marquee $40M+ headline)
  if (input.userClubId && (input.userClubId === toClub.id || input.userClubId === fromClubId)) {
    const isBuying = input.userClubId === toClub.id;
    inboxItems.push({
      id: `inbox-transfer-${historyEntry.id}`,
      date: currentDate,
      category: 'TRANSFER',
      subject: isBuying
        ? `Transfer Complete: ${player.shortName} Joins ${toClub.shortName}`
        : `Player Sold: ${player.shortName} Joins ${toClub.shortName}`,
      body: isBuying
        ? `${player.name} has officially joined ${toClub.name} from ${fromClub?.name ?? 'Free Agency'}${totalFeeUsd > 0 ? ` for ${formatUsdShort(totalFeeUsd)}` : ' on a free transfer'} (shirt #${player.shirtNumber}).`
        : `${player.name} has completed a move to ${toClub.name} for ${formatUsdShort(totalFeeUsd)}.`,
      sender: 'Director of Football',
      read: false,
      relatedClubId: isBuying ? toClub.id : fromClubId,
      relatedPlayerId: player.id,
    });
  } else if (totalFeeUsd >= MARQUEE_FEE_THRESHOLD_USD) {
    inboxItems.push({
      id: `inbox-marquee-${historyEntry.id}`,
      date: currentDate,
      category: 'NEWS',
      subject: `Marquee Signing: ${toClub.name} Sign ${player.shortName} for ${formatUsdShort(totalFeeUsd)}`,
      body: `${toClub.name} have completed the headline signing of ${player.name} from ${fromClub?.name ?? 'Free Agency'} in a deal worth ${formatUsdShort(totalFeeUsd)}.`,
      sender: 'European Football Wire',
      read: false,
      relatedClubId: toClub.id,
      relatedPlayerId: player.id,
    });
  }

  appendLedgerEntries(world, ledgerEntries);
  appendInboxItems(world, inboxItems);

  return {
    historyEntry,
    ledgerEntries,
    inboxItems,
  };
}

/**
 * Activates a loan immediately (if borrowing club's nation transfer window is open or `forceImmediate` is true),
 * preserving the player's parent contract (`wageWeeklyUsd`, `contractExpiry`) untouched,
 * cleaning the parent club's tactics, and deducting season loan fees from the borrower's `transferBudgetUsd`.
 * Outside the window, queues a `PendingTransfer` of type `'LOAN'`.
 */
export function executeLoanActivation(
  world: WorldSnapshot,
  input: ActivateLoanInput,
): ActivateLoanResult {
  const startDate = input.startDate ?? world.currentDate;
  const seasonYear = input.seasonYearOverride ?? world.seasonYear;
  const rawEndDate = input.endDate ?? `${seasonYear + 1}-06-30`;

  const player = world.players.find((p) => p.id === input.playerId);
  const borrowingClub = world.clubs.find((c) => c.id === input.borrowingClubId);
  if (!player || !borrowingClub) {
    throw new Error(
      `executeLoanActivation: player (${input.playerId}) or borrowing club (${input.borrowingClubId}) not found.`,
    );
  }

  const parentClubId = input.parentClubId ?? player.clubId;
  const parentClub = world.clubs.find((c) => c.id === parentClubId);
  const wageSplitPct = clamp(Math.round(input.wageSplitPct), 0, 100);
  const monthlyFeeUsd = Math.max(0, Math.round(input.monthlyFeeUsd ?? 0));
  const optionalBuyFeeUsd =
    typeof input.optionalBuyFeeUsd === 'number' && input.optionalBuyFeeUsd > 0
      ? Math.round(input.optionalBuyFeeUsd)
      : null;
  const mandatoryBuyFeeUsd =
    typeof input.mandatoryBuyFeeUsd === 'number' && input.mandatoryBuyFeeUsd > 0
      ? Math.round(input.mandatoryBuyFeeUsd)
      : null;
  const recallable = input.recallable ?? true;

  // Spec 5.5: pre-agree permanent contract terms at loan start when mandatoryBuyFeeUsd is set
  const preAgreedContract: ContractTermsProposal | null =
    input.preAgreedContract ??
    (mandatoryBuyFeeUsd ? buildDefaultPreAgreedContract(player, borrowingClub) : null);

  const borrowerNationCode = getClubNationCode(world, borrowingClub);
  const windowOpen = isWindowOpenForNation(borrowerNationCode, startDate, seasonYear);

  if (!input.forceImmediate && !windowOpen) {
    if (!world.pendingTransfers) {
      world.pendingTransfers = [];
    }
    const effectiveDate = getNextWindowOpenDate(borrowerNationCode, startDate, seasonYear);
    const effectiveEndDate =
      rawEndDate <= effectiveDate ? getSeasonEndDateForDate(effectiveDate) : rawEndDate;
    const pendingTransfer: PendingTransfer = {
      id: `pt-loan-${startDate}-${borrowingClub.id}-${player.id}-${nextSeqSuffix(world.pendingTransfers)}`,
      playerId: player.id,
      fromClubId: parentClubId,
      toClubId: borrowingClub.id,
      transferType: 'LOAN',
      effectiveDate,
      feeUsd: 0,
      installmentAmountUsd: 0,
      installmentMonths: 0,
      bonuses: {},
      sellOnPct: 0,
      contractTerms: null,
      loanTerms: {
        endDate: effectiveEndDate,
        wageSplitPct,
        monthlyFeeUsd,
        optionalBuyFeeUsd,
        mandatoryBuyFeeUsd,
        recallable,
        preAgreedContract,
      },
      status: 'PENDING',
    };
    world.pendingTransfers.push(pendingTransfer);

    if (input.linkedOfferId) {
      const offer = (world.transferOffers ?? []).find((o) => o.id === input.linkedOfferId);
      if (offer) offer.status = 'COMPLETED';
    }

    const previewLoan: ActiveLoan = {
      id: `loan-pending-${pendingTransfer.id}`,
      playerId: player.id,
      parentClubId,
      borrowingClubId: borrowingClub.id,
      startDate: effectiveDate,
      endDate: effectiveEndDate,
      wageSplitPct,
      monthlyFeeUsd,
      optionalBuyFeeUsd,
      mandatoryBuyFeeUsd,
      recallable,
      preAgreedContract,
      status: 'ACTIVE',
    };
    const previewHistory: TransferHistoryEntry = {
      id: `th-loan-pending-${pendingTransfer.id}`,
      seasonYear,
      date: effectiveDate,
      playerId: player.id,
      playerName: player.name,
      fromClubId: parentClubId,
      fromClubName: parentClub?.name ?? parentClubId,
      toClubId: borrowingClub.id,
      toClubName: borrowingClub.name,
      transferType: 'LOAN',
      feeUsd: monthlyFeeUsd * computeLoanDurationMonths(effectiveDate, effectiveEndDate),
    };

    return {
      loan: previewLoan,
      historyEntry: previewHistory,
      inboxItems: [],
      pendingTransfer,
    };
  }

  // Immediate loan activation
  const endDate =
    rawEndDate <= startDate ? getSeasonEndDateForDate(startDate) : rawEndDate;
  const loanMonths = computeLoanDurationMonths(startDate, endDate);
  const totalSeasonLoanFeeUsd = monthlyFeeUsd * loanMonths;
  if (totalSeasonLoanFeeUsd > 0) {
    borrowingClub.transferBudgetUsd = Math.max(
      0,
      borrowingClub.transferBudgetUsd - totalSeasonLoanFeeUsd,
    );
  }

  // Clean parent club tactics before moving player
  removePlayerFromClubTactics(world, parentClubId, player.id);

  // Move player to borrowing club while preserving parent contract untouched
  player.clubId = borrowingClub.id;
  player.shirtNumber = assignUniqueShirtNumber(world, borrowingClub.id, player);
  player.transferStatus = 'NONE';
  player.askingPriceUsd = null;
  player.loanInfo = {
    parentClubId,
    startDate,
    endDate,
    wageSplitPct,
    monthlyFeeUsd,
    optionalBuyFeeUsd,
    mandatoryBuyFeeUsd,
    recallable,
  };

  if (!world.activeLoans) {
    world.activeLoans = [];
  }
  const loan: ActiveLoan = {
    id: `loan-${startDate}-${borrowingClub.id}-${player.id}-${nextSeqSuffix(world.activeLoans)}`,
    playerId: player.id,
    parentClubId,
    borrowingClubId: borrowingClub.id,
    startDate,
    endDate,
    wageSplitPct,
    monthlyFeeUsd,
    optionalBuyFeeUsd,
    mandatoryBuyFeeUsd,
    recallable,
    preAgreedContract,
    status: 'ACTIVE',
  };
  world.activeLoans.push(loan);

  if (input.linkedOfferId) {
    const offer = (world.transferOffers ?? []).find((o) => o.id === input.linkedOfferId);
    if (offer) offer.status = 'COMPLETED';
  }

  if (!world.transferHistory) {
    world.transferHistory = [];
  }
  const historyEntry: TransferHistoryEntry = {
    id: `th-loan-${startDate}-${borrowingClub.id}-${player.id}-${nextSeqSuffix(world.transferHistory)}`,
    seasonYear,
    date: startDate,
    playerId: player.id,
    playerName: player.name,
    fromClubId: parentClubId,
    fromClubName: parentClub?.name ?? parentClubId,
    toClubId: borrowingClub.id,
    toClubName: borrowingClub.name,
    transferType: 'LOAN',
    feeUsd: totalSeasonLoanFeeUsd,
  };
  world.transferHistory.push(historyEntry);

  const inboxItems: InboxMessage[] = [];
  if (
    input.userClubId &&
    (input.userClubId === borrowingClub.id || input.userClubId === parentClubId)
  ) {
    const isBorrowing = input.userClubId === borrowingClub.id;
    inboxItems.push({
      id: `inbox-loan-${loan.id}`,
      date: startDate,
      category: 'TRANSFER',
      subject: isBorrowing
        ? `Loan Complete: ${player.shortName} Joins ${borrowingClub.shortName}`
        : `Player Loaned Out: ${player.shortName} to ${borrowingClub.shortName}`,
      body: isBorrowing
        ? `${player.name} has joined ${borrowingClub.name} on loan from ${parentClub?.name ?? parentClubId} until ${endDate} (${wageSplitPct}% wage contribution).`
        : `${player.name} has departed on loan to ${borrowingClub.name} until ${endDate} (${wageSplitPct}% wages covered by borrower).`,
      sender: 'Director of Football',
      read: false,
      relatedClubId: isBorrowing ? borrowingClub.id : parentClubId,
      relatedPlayerId: player.id,
    });
    appendInboxItems(world, inboxItems);
  }

  return { loan, historyEntry, inboxItems };
}

/**
 * Recalls a loaned-out player back to their parent club (`userClubId`).
 * Enforces ownership (`parentClubId === userClubId`), `recallable !== false`, and open transfer window
 * for the parent club's nation. Cleans borrowing club tactics and assigns a unique `1..99` shirt number.
 */
export function recallLoanPlayer(
  world: WorldSnapshot,
  loanId: string,
  userClubId: string,
): { loan?: ActiveLoan; error?: string } {
  const loan = (world.activeLoans ?? []).find((l) => l.id === loanId);
  if (!loan || loan.status !== 'ACTIVE') {
    return { error: 'Active loan not found.' };
  }

  if (loan.parentClubId !== userClubId) {
    return { error: 'Only the parent club can recall a loaned-out player.' };
  }

  const player = world.players.find((p) => p.id === loan.playerId);
  if (!player) {
    return { error: 'Loaned player not found.' };
  }

  if (loan.recallable === false || player.loanInfo?.recallable === false) {
    return { error: 'This loan agreement does not include a recall option.' };
  }

  const parentClub = world.clubs.find((c) => c.id === loan.parentClubId);
  const borrowingClub = world.clubs.find((c) => c.id === loan.borrowingClubId);
  const parentNationCode = getClubNationCode(world, parentClub);

  if (!isWindowOpenForNation(parentNationCode, world.currentDate, world.seasonYear)) {
    return {
      error: 'Players can only be recalled from loan while your nation transfer window is open.',
    };
  }

  // Clean borrowing club's tactics before returning the player
  removePlayerFromClubTactics(world, loan.borrowingClubId, player.id);

  player.clubId = loan.parentClubId;
  player.shirtNumber = assignUniqueShirtNumber(world, loan.parentClubId, player);
  player.loanInfo = null;
  loan.status = 'COMPLETED';

  if (!world.transferHistory) {
    world.transferHistory = [];
  }
  world.transferHistory.push({
    id: `th-recall-${world.currentDate}-${loan.id}-${nextSeqSuffix(world.transferHistory)}`,
    seasonYear: world.seasonYear,
    date: world.currentDate,
    playerId: player.id,
    playerName: player.name,
    fromClubId: loan.borrowingClubId,
    fromClubName: borrowingClub?.name ?? loan.borrowingClubId,
    toClubId: loan.parentClubId,
    toClubName: parentClub?.name ?? loan.parentClubId,
    transferType: 'LOAN_RETURN',
    feeUsd: 0,
  });

  appendInboxItems(world, [
    {
      id: `inbox-recall-${world.currentDate}-${loan.id}`,
      date: world.currentDate,
      category: 'TRANSFER',
      subject: `Loan Recalled: ${player.shortName} Returns`,
      body: `${player.name} has been recalled from ${borrowingClub?.name ?? loan.borrowingClubId} and has rejoined the squad.`,
      sender: 'Director of Football',
      read: false,
      relatedClubId: loan.parentClubId,
      relatedPlayerId: player.id,
    },
  ]);

  return { loan };
}

/**
 * Settles all `PENDING` transfers (permanent, loan, Bosman) whose `effectiveDate <= date`.
 */
export function settlePendingTransfersForDate(
  world: WorldSnapshot,
  date: string,
  seasonYearOverride?: number,
): { settledCount: number; inboxItems: InboxMessage[] } {
  const pending = world.pendingTransfers ?? [];
  const inboxItems: InboxMessage[] = [];
  let settledCount = 0;

  for (const pt of pending) {
    if (pt.status !== 'PENDING' || pt.effectiveDate > date) continue;

    const player = world.players.find((p) => p.id === pt.playerId);
    const toClub = world.clubs.find((c) => c.id === pt.toClubId);
    if (!player || !toClub) {
      pt.status = 'CANCELLED';
      continue;
    }

    // Mark COMPLETED before executing so budget reservation isn't double-counted
    pt.status = 'COMPLETED';

    if (pt.transferType === 'LOAN') {
      const res = executeLoanActivation(world, {
        playerId: pt.playerId,
        borrowingClubId: pt.toClubId,
        parentClubId: pt.fromClubId,
        startDate: date,
        endDate: pt.loanTerms?.endDate ?? `${(seasonYearOverride ?? world.seasonYear) + 1}-06-30`,
        wageSplitPct: pt.loanTerms?.wageSplitPct ?? 100,
        monthlyFeeUsd: pt.loanTerms?.monthlyFeeUsd ?? 0,
        optionalBuyFeeUsd: pt.loanTerms?.optionalBuyFeeUsd ?? null,
        mandatoryBuyFeeUsd: pt.loanTerms?.mandatoryBuyFeeUsd ?? null,
        recallable: pt.loanTerms?.recallable ?? true,
        preAgreedContract: pt.loanTerms?.preAgreedContract ?? null,
        forceImmediate: true,
        seasonYearOverride,
      });
      inboxItems.push(...res.inboxItems);
    } else {
      const res = executeTransfer(world, {
        playerId: pt.playerId,
        toClubId: pt.toClubId,
        fromClubId: pt.fromClubId,
        transferType: pt.transferType,
        upfrontFeeUsd: pt.feeUsd,
        installments:
          pt.installmentAmountUsd > 0 && pt.installmentMonths !== 0
            ? { amountUsd: pt.installmentAmountUsd, months: pt.installmentMonths }
            : null,
        bonuses: pt.bonuses,
        sellOnPct: pt.sellOnPct,
        contractTerms: pt.contractTerms,
        forceImmediate: true,
        date,
        seasonYearOverride,
      });
      inboxItems.push(...res.inboxItems);
    }

    settledCount += 1;
  }

  return { settledCount, inboxItems };
}

/**
 * July 1 Season Rollover Transfer & Loan Settlement (Spec 5.1, 5.2, 5.5, 5.7, Review Focus #3):
 * 1. Settles expired loans (`endDate <= YYYY-06-30`): executes `mandatoryBuyFeeUsd` conversions
 *    or returns players to their parent clubs (cleaning borrowing club tactics).
 * 2. Settles July 1 Bosman & pending Summer transfers (`effectiveDate <= YYYY-07-01`) BEFORE releasing
 *    expiring contracts so Bosman arrivals receive their new contracts cleanly.
 * 3. Releases remaining players whose `contractExpiry <= YYYY-06-30` to `free-agent` (`wageWeeklyUsd: 0`).
 * 4. Expires stale open offers & negotiations from the concluded season.
 */
export function settleSeasonRolloverTransfersAndLoans(
  world: WorldSnapshot,
  nextSeasonYear: number,
  rng: SeededRng,
): { inboxItems: InboxMessage[] } {
  const rolloverDate = `${nextSeasonYear}-07-01`;
  const expiryCutoff = `${nextSeasonYear}-06-30`;
  const inboxItems: InboxMessage[] = [];
  const rolloverToken = rng.int(1000, 9999);

  // 1. Settle expired loans (mandatory buyouts vs returns to parent club)
  for (const loan of world.activeLoans ?? []) {
    if (loan.status !== 'ACTIVE' || loan.endDate > expiryCutoff) continue;

    const player = world.players.find((p) => p.id === loan.playerId);
    const parentClub = world.clubs.find((c) => c.id === loan.parentClubId);
    const borrowingClub = world.clubs.find((c) => c.id === loan.borrowingClubId);

    if (!player) {
      loan.status = 'COMPLETED';
      continue;
    }

    // If borrower already agreed an optional-buy permanent PendingTransfer in May,
    // skip bogus LOAN_RETURN and let Step 2 settle the permanent buyout cleanly.
    const hasPendingBuyoutByBorrower = (world.pendingTransfers ?? []).some(
      (pt) =>
        pt.status === 'PENDING' &&
        pt.playerId === loan.playerId &&
        pt.toClubId === loan.borrowingClubId &&
        pt.transferType === 'PERMANENT',
    );
    if (hasPendingBuyoutByBorrower) {
      loan.status = 'EXERCISED';
      player.loanInfo = null;
      continue;
    }

    if (loan.mandatoryBuyFeeUsd && loan.mandatoryBuyFeeUsd > 0 && borrowingClub) {
      const terms =
        loan.preAgreedContract ?? buildDefaultPreAgreedContract(player, borrowingClub);
      const res = executeTransfer(world, {
        playerId: player.id,
        fromClubId: loan.parentClubId,
        toClubId: loan.borrowingClubId,
        transferType: 'LOAN_BUYOUT',
        upfrontFeeUsd: loan.mandatoryBuyFeeUsd,
        contractTerms: terms,
        linkedLoanId: loan.id,
        forceImmediate: true,
        date: rolloverDate,
        seasonYearOverride: nextSeasonYear,
      });
      loan.status = 'EXERCISED';
      inboxItems.push(...res.inboxItems);
    } else {
      // Standard loan expiry -> return player to parent club
      removePlayerFromClubTactics(world, loan.borrowingClubId, player.id);
      player.clubId = loan.parentClubId;
      player.shirtNumber = assignUniqueShirtNumber(world, loan.parentClubId, player);
      player.loanInfo = null;
      loan.status = 'COMPLETED';

      if (!world.transferHistory) {
        world.transferHistory = [];
      }
      world.transferHistory.push({
        id: `th-loanret-${rolloverDate}-${loan.id}-${rolloverToken}`,
        seasonYear: nextSeasonYear,
        date: rolloverDate,
        playerId: player.id,
        playerName: player.name,
        fromClubId: loan.borrowingClubId,
        fromClubName: borrowingClub?.name ?? loan.borrowingClubId,
        toClubId: loan.parentClubId,
        toClubName: parentClub?.name ?? loan.parentClubId,
        transferType: 'LOAN_RETURN',
        feeUsd: 0,
      });
    }
  }

  // 2. Settle July 1 Bosman & pending Summer arrivals BEFORE contract expiry releases
  const settled = settlePendingTransfersForDate(world, rolloverDate, nextSeasonYear);
  inboxItems.push(...settled.inboxItems);

  // 3. Release expired contracts (`contractExpiry <= YYYY-06-30`) to Free Agents
  for (const player of world.players) {
    if (player.clubId === FREE_AGENT_CLUB_ID) continue;
    if (!player.contractExpiry || player.contractExpiry > expiryCutoff) continue;

    const oldClubId = player.clubId;
    const oldClub = world.clubs.find((c) => c.id === oldClubId);

    removePlayerFromClubTactics(world, oldClubId, player.id);
    expireActiveClausesForPlayer(world, player.id);

    player.clubId = FREE_AGENT_CLUB_ID;
    player.wageWeeklyUsd = 0;
    player.shirtNumber = 0;
    player.loanInfo = null;
    player.transferStatus = 'NONE';
    player.askingPriceUsd = null;
    player.releaseClauseUsd = null;
    player.sellOnPct = 0;
    player.sellOnClubId = null;

    if (!world.transferHistory) {
      world.transferHistory = [];
    }
    world.transferHistory.push({
      id: `th-release-${rolloverDate}-${player.id}-${nextSeqSuffix(world.transferHistory)}`,
      seasonYear: nextSeasonYear,
      date: rolloverDate,
      playerId: player.id,
      playerName: player.name,
      fromClubId: oldClubId,
      fromClubName: oldClub?.name ?? oldClubId,
      toClubId: FREE_AGENT_CLUB_ID,
      toClubName: 'Free Agent',
      transferType: 'RELEASED',
      feeUsd: 0,
    });
  }

  // 4. Expire stale open transfer offers & contract negotiations from prior season
  for (const offer of world.transferOffers ?? []) {
    if (
      (offer.status === 'NEGOTIATING' || offer.status === 'COUNTERED') &&
      offer.expiresDate < rolloverDate
    ) {
      offer.status = 'EXPIRED';
    }
  }
  for (const neg of world.contractNegotiations ?? []) {
    if ((neg.status === 'OPEN' || neg.status === 'COUNTERED') && neg.createdDate < expiryCutoff) {
      neg.status = 'EXPIRED';
    }
  }

  return { inboxItems };
}
