import type { SeededRng } from '../prng.js';
import { diffIsoDays } from '../transfers/windows.js';
import type { Club, InboxMessage, WorldSnapshot } from '../types/domain.js';
import type {
  BoardEvaluationResult,
  BoardRequest,
  BoardRequestType,
} from '../types/m4.js';
import type { FfpStatus, FinanceLedgerEntry } from '../types/transfers.js';

export const BOARD_REQUEST_COOLDOWN_DAYS = 60;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function roundToStep(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value / step) * step;
}

function addUtcDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y || 2025, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function formatUsdShort(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2).replace(/\.00$/, '')}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}K`;
  return `${sign}$${Math.round(abs)}`;
}

function getFacilityLevel(club: Club, requestType: BoardRequestType): number {
  if (requestType === 'UPGRADE_TRAINING') return club.facilities.training;
  if (requestType === 'UPGRADE_MEDICAL') return club.facilities.medical;
  if (requestType === 'UPGRADE_YOUTH') return club.facilities.youth;
  return 0;
}

function getConfidenceThreshold(requestType: BoardRequestType): number {
  if (requestType === 'EXPAND_STADIUM') return 68;
  if (
    requestType === 'UPGRADE_TRAINING' ||
    requestType === 'UPGRADE_MEDICAL' ||
    requestType === 'UPGRADE_YOUTH'
  ) {
    return 58;
  }
  return 52;
}

function getConstructionDays(requestType: BoardRequestType): number {
  if (requestType === 'EXPAND_STADIUM') return 180;
  if (requestType === 'UPGRADE_TRAINING') return 120;
  if (requestType === 'UPGRADE_MEDICAL') return 90;
  if (requestType === 'UPGRADE_YOUTH') return 120;
  return 0;
}

/**
 * Computes the deterministic USD cost of a board request based on current club state.
 * For `INCREASE_TRANSFER_BUDGET`, returns the requested boost amount.
 * For `INCREASE_WAGE_BUDGET`, returns the annualized cost (`weeklyAmount * 52`).
 */
export function computeBoardRequestCost(
  club: Club,
  requestType: BoardRequestType,
  amountUsd?: number,
): number {
  if (requestType === 'INCREASE_TRANSFER_BUDGET') {
    const defaultBoost = roundToStep(clamp(club.balanceUsd * 0.15, 250_000, 15_000_000), 50_000);
    return Math.max(100_000, Math.round(amountUsd && amountUsd > 0 ? amountUsd : defaultBoost));
  }
  if (requestType === 'INCREASE_WAGE_BUDGET') {
    const defaultWeekly = roundToStep(clamp(club.wageBudgetWeeklyUsd * 0.12, 5_000, 200_000), 1_000);
    const weekly = Math.max(1_000, Math.round(amountUsd && amountUsd > 0 ? amountUsd : defaultWeekly));
    return weekly * 52;
  }
  if (requestType === 'EXPAND_STADIUM') {
    return Math.max(1_500_000, roundToStep(club.stadiumCapacity * 140, 100_000));
  }

  const level = getFacilityLevel(club, requestType);
  if (level >= 20) return 0;
  return Math.max(150_000, roundToStep(150_000 * Math.pow(1.32, Math.max(0, level - 1)), 25_000));
}

function computeStadiumSeatAddition(club: Club): number {
  return Math.round(clamp(club.stadiumCapacity * 0.12, 1500, 10000) / 500) * 500;
}

function applyApprovedRequestImmediate(
  club: Club,
  requestType: BoardRequestType,
  costUsd: number,
  amountUsd: number | undefined,
  currentDate: string,
  seasonYear: number,
): {
  status: 'APPROVED' | 'IN_PROGRESS';
  targetDate: string | null;
  payloadJson: string | null;
  balanceDeltaUsd: number;
  ledgerEntry: FinanceLedgerEntry | null;
  responseMessage: string;
} {
  if (requestType === 'INCREASE_TRANSFER_BUDGET') {
    club.transferBudgetUsd = Math.round(club.transferBudgetUsd + costUsd);
    return {
      status: 'APPROVED',
      targetDate: null,
      payloadJson: JSON.stringify({ transferBudgetAddedUsd: costUsd }),
      balanceDeltaUsd: 0,
      ledgerEntry: null,
      responseMessage: `Approved! The Board have reallocated ${formatUsdShort(costUsd)} from reserves into your transfer budget.`,
    };
  }

  if (requestType === 'INCREASE_WAGE_BUDGET') {
    const weeklyAdd = Math.max(1_000, Math.round(amountUsd && amountUsd > 0 ? amountUsd : costUsd / 52));
    club.wageBudgetWeeklyUsd = Math.round(club.wageBudgetWeeklyUsd + weeklyAdd);
    return {
      status: 'APPROVED',
      targetDate: null,
      payloadJson: JSON.stringify({ weeklyWageAddedUsd: weeklyAdd }),
      balanceDeltaUsd: 0,
      ledgerEntry: null,
      responseMessage: `Approved! Your weekly wage budget has increased by ${formatUsdShort(weeklyAdd)}/wk.`,
    };
  }

  // Facility or Stadium upgrade: deduct construction cost immediately via finance_ledger
  const days = getConstructionDays(requestType);
  const targetDate = addUtcDaysIso(currentDate, days);
  club.balanceUsd = Math.round(club.balanceUsd - costUsd);

  let description = '';
  let payloadJson: string | null = null;
  if (requestType === 'EXPAND_STADIUM') {
    const addedSeats = computeStadiumSeatAddition(club);
    description = `Stadium expansion (+${addedSeats.toLocaleString('en-US')} seats at ${club.stadiumName})`;
    payloadJson = JSON.stringify({ addedSeats });
  } else {
    const label =
      requestType === 'UPGRADE_TRAINING'
        ? 'Training facilities'
        : requestType === 'UPGRADE_MEDICAL'
          ? 'Medical department'
          : 'Youth academy facilities';
    const nextLevel = Math.min(20, getFacilityLevel(club, requestType) + 1);
    description = `${label} upgrade to level ${nextLevel}`;
    payloadJson = JSON.stringify({ targetLevel: nextLevel });
  }

  const ledgerEntry: FinanceLedgerEntry = {
    id: `fin-board-${requestType.toLowerCase()}-${currentDate}-${club.id}`,
    clubId: club.id,
    seasonYear,
    month: currentDate.slice(0, 7),
    date: currentDate,
    category: 'FACILITIES',
    amountUsd: -costUsd,
    description,
  };

  return {
    status: 'IN_PROGRESS',
    targetDate,
    payloadJson,
    balanceDeltaUsd: -costUsd,
    ledgerEntry,
    responseMessage: `Approved! Construction (${formatUsdShort(costUsd)}) is underway and scheduled for completion on ${targetDate}.`,
  };
}

/**
 * Evaluates a board request deterministically against facility cap, active builds,
 * 60-day cooldown, FFP status, board confidence threshold, and club cash reserves.
 */
export function evaluateBoardRequest(
  club: Club,
  requestType: BoardRequestType,
  ffpStatus: FfpStatus,
  boardConfidence: number,
  currentDate: string,
  existingRequests: BoardRequest[],
  amountUsd?: number,
  seasonYear = Number.parseInt(currentDate.slice(0, 4), 10) || 2025,
  rationale = 'Requested to strengthen the club long-term.',
): BoardEvaluationResult {
  const costUsd = computeBoardRequestCost(club, requestType, amountUsd);
  const id = `boardreq-${requestType.toLowerCase()}-${currentDate}-${existingRequests.length + 1}`;

  const reject = (message: string, hardBlocked = false): BoardEvaluationResult => ({
    request: {
      id,
      clubId: club.id,
      requestType,
      status: 'REJECTED',
      costUsd,
      amountUsd: amountUsd ?? null,
      payloadJson: hardBlocked ? JSON.stringify({ hardBlocked: true }) : null,
      rationale,
      responseMessage: message,
      persuaded: hardBlocked,
      requestedDate: currentDate,
      targetDate: null,
      completedDate: null,
    },
    approved: false,
    costUsd,
    balanceDeltaUsd: 0,
    ledgerEntry: null,
  });

  // 1. Facility level cap
  if (
    (requestType === 'UPGRADE_TRAINING' ||
      requestType === 'UPGRADE_MEDICAL' ||
      requestType === 'UPGRADE_YOUTH') &&
    getFacilityLevel(club, requestType) >= 20
  ) {
    return reject('These facilities are already world-class (level 20/20).', true);
  }

  // 2. Active in-progress build of same type
  const hasActiveBuild = existingRequests.some(
    (r) => r.clubId === club.id && r.requestType === requestType && r.status === 'IN_PROGRESS',
  );
  if (hasActiveBuild) {
    return reject('A project of this type is already under construction.', true);
  }

  // 3. 60-day per-type cooldown
  const recentSameType = existingRequests.find(
    (r) =>
      r.clubId === club.id &&
      r.requestType === requestType &&
      diffIsoDays(r.requestedDate, currentDate) >= 0 &&
      diffIsoDays(r.requestedDate, currentDate) < BOARD_REQUEST_COOLDOWN_DAYS,
  );
  if (recentSameType) {
    const remaining = BOARD_REQUEST_COOLDOWN_DAYS - diffIsoDays(recentSameType.requestedDate, currentDate);
    return reject(`The Board ask that you wait ${remaining} more day(s) before making this request again.`, true);
  }

  // 4. FFP embargo blocks spending requests
  if (ffpStatus === 'EMBARGO') {
    return reject('Rejected: FFP Transfer Embargo prohibits additional spending or budget expansion right now.', true);
  }

  // 5. Board confidence check (soft rejection — eligible for one persuasion reply)
  const threshold = getConfidenceThreshold(requestType);
  if (boardConfidence < threshold) {
    return reject(
      `The Board do not feel confident enough to approve this right now (confidence ${boardConfidence}/100, need ${threshold}+).`,
      false,
    );
  }

  // 6. Cash reserve check
  const isBudgetBoost =
    requestType === 'INCREASE_TRANSFER_BUDGET' || requestType === 'INCREASE_WAGE_BUDGET';
  if (isBudgetBoost) {
    const reserveHeadroom = club.balanceUsd * 0.9 - club.transferBudgetUsd;
    const requestedReserve =
      requestType === 'INCREASE_TRANSFER_BUDGET' ? costUsd : costUsd * 0.5;
    if (club.balanceUsd <= 0 || reserveHeadroom < requestedReserve) {
      return reject(
        `Rejected: Club cash reserves (${formatUsdShort(club.balanceUsd)}) cannot safely support an extra ${formatUsdShort(costUsd)} allocation.`,
        false,
      );
    }
  } else {
    const requiredBalance = Math.round(costUsd * 1.15);
    if (club.balanceUsd < requiredBalance) {
      return reject(
        `Rejected: The project costs ${formatUsdShort(costUsd)} and the Board require at least ${formatUsdShort(requiredBalance)} in the bank.`,
        false,
      );
    }
  }

  const applied = applyApprovedRequestImmediate(
    club,
    requestType,
    costUsd,
    amountUsd,
    currentDate,
    seasonYear,
  );

  return {
    request: {
      id,
      clubId: club.id,
      requestType,
      status: applied.status,
      costUsd,
      amountUsd: amountUsd ?? null,
      payloadJson: applied.payloadJson,
      rationale,
      responseMessage: applied.responseMessage,
      persuaded: false,
      requestedDate: currentDate,
      targetDate: applied.targetDate,
      completedDate: null,
    },
    approved: true,
    costUsd,
    balanceDeltaUsd: applied.balanceDeltaUsd,
    ledgerEntry: applied.ledgerEntry,
  };
}

/**
 * One-shot persuasion reply for a soft-rejected board request.
 * Higher risk: failing damages `club.boardConfidence` by -4..-6.
 */
export function persuadeBoardRequest(
  request: BoardRequest,
  club: Club,
  boardConfidence: number,
  currentDate: string,
  rng: SeededRng,
  seasonYear = Number.parseInt(currentDate.slice(0, 4), 10) || 2025,
): BoardEvaluationResult {
  if (request.status !== 'REJECTED' || request.persuaded) {
    return {
      request: { ...request },
      approved: false,
      costUsd: request.costUsd,
      balanceDeltaUsd: 0,
      boardConfidenceDelta: 0,
      ledgerEntry: null,
    };
  }

  const updated: BoardRequest = { ...request, persuaded: true };
  const chance = clamp((boardConfidence - 35) / 60, 0.12, 0.72);
  const succeeded = club.balanceUsd >= request.costUsd && rng.next() < chance;

  if (succeeded) {
    const applied = applyApprovedRequestImmediate(
      club,
      request.requestType,
      request.costUsd,
      request.amountUsd ?? undefined,
      currentDate,
      seasonYear,
    );
    updated.status = applied.status;
    updated.targetDate = applied.targetDate;
    updated.payloadJson = applied.payloadJson;
    updated.responseMessage = `After your strong plea, the Board relented! ${applied.responseMessage}`;
    club.boardConfidence = clamp(Math.round((club.boardConfidence ?? boardConfidence) + 1), 0, 100);

    return {
      request: updated,
      approved: true,
      costUsd: request.costUsd,
      balanceDeltaUsd: applied.balanceDeltaUsd,
      boardConfidenceDelta: 1,
      ledgerEntry: applied.ledgerEntry,
    };
  }

  const penalty = rng.int(4, 6);
  club.boardConfidence = clamp(Math.round((club.boardConfidence ?? boardConfidence) - penalty), 0, 100);
  updated.responseMessage = `The Board stood firm and were irritated by being pushed further (-${penalty} confidence).`;

  return {
    request: updated,
    approved: false,
    costUsd: request.costUsd,
    balanceDeltaUsd: 0,
    boardConfidenceDelta: -penalty,
    ledgerEntry: null,
  };
}

/**
 * Completes any `IN_PROGRESS` board facility or stadium expansion requests due on or before `currentDate`.
 * Mutates `world.clubs` and appends completion messages to `world.inbox`.
 */
export function processDueBoardRequests(
  world: WorldSnapshot,
  currentDate: string,
): { completedRequests: BoardRequest[]; inboxItems: InboxMessage[] } {
  const completedRequests: BoardRequest[] = [];
  const inboxItems: InboxMessage[] = [];
  const requests = world.boardRequests;
  if (!requests || requests.length === 0) {
    return { completedRequests, inboxItems };
  }

  const clubMap = new Map(world.clubs.map((c) => [c.id, c]));
  const existingInboxIds = new Set(world.inbox.map((m) => m.id));

  for (const req of requests) {
    if (req.status !== 'IN_PROGRESS' || !req.targetDate || req.targetDate > currentDate) {
      continue;
    }

    const club = clubMap.get(req.clubId);
    req.status = 'COMPLETED';
    req.completedDate = currentDate;
    completedRequests.push(req);

    if (!club) continue;

    let subject = 'Board Project Complete';
    let body = `Your approved board project at ${club.name} is now finished.`;

    if (req.requestType === 'UPGRADE_TRAINING') {
      club.facilities.training = Math.min(20, club.facilities.training + 1);
      subject = `Training Facilities Upgraded (Level ${club.facilities.training})`;
      body = `Construction at ${club.name}'s training complex is complete. Training facilities are now level ${club.facilities.training}/20.`;
    } else if (req.requestType === 'UPGRADE_MEDICAL') {
      club.facilities.medical = Math.min(20, club.facilities.medical + 1);
      subject = `Medical Department Upgraded (Level ${club.facilities.medical})`;
      body = `New medical facilities at ${club.name} are open. Medical rating is now level ${club.facilities.medical}/20.`;
    } else if (req.requestType === 'UPGRADE_YOUTH') {
      club.facilities.youth = Math.min(20, club.facilities.youth + 1);
      subject = `Youth Facilities Upgraded (Level ${club.facilities.youth})`;
      body = `Upgrades to ${club.name}'s youth academy are complete. Youth facilities are now level ${club.facilities.youth}/20.`;
    } else if (req.requestType === 'EXPAND_STADIUM') {
      let addedSeats = computeStadiumSeatAddition(club);
      if (req.payloadJson) {
        try {
          const parsed = JSON.parse(req.payloadJson) as { addedSeats?: number };
          if (typeof parsed.addedSeats === 'number' && parsed.addedSeats > 0) {
            addedSeats = parsed.addedSeats;
          }
        } catch {
          // keep default
        }
      }
      club.stadiumCapacity = Math.round(club.stadiumCapacity + addedSeats);
      subject = `${club.stadiumName} Expansion Complete`;
      body = `Work on ${club.stadiumName} is finished, adding ${addedSeats.toLocaleString('en-US')} seats (new capacity: ${club.stadiumCapacity.toLocaleString('en-US')}).`;
    }

    const msgId = `inbox-board-done-${req.id}`;
    if (!existingInboxIds.has(msgId)) {
      existingInboxIds.add(msgId);
      const msg: InboxMessage = {
        id: msgId,
        date: currentDate,
        category: 'BOARD',
        subject,
        body,
        sender: 'Club Chairman',
        read: false,
        mandatoryAction: false,
        relatedClubId: club.id,
      };
      inboxItems.push(msg);
      world.inbox.unshift(msg);
    }
  }

  return { completedRequests, inboxItems };
}
