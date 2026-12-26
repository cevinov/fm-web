import type { Player } from '../types/domain.js';
import {
  FREE_AGENT_CLUB_ID,
  type PendingTransfer,
  type TransferWindowStatus,
} from '../types/transfers.js';

const BOSMAN_WINDOW_DAYS = 183;

interface NationWindowDates {
  summerOpen: string;
  summerClose: string;
  winterOpen: string;
  winterClose: string;
  nextSummerOpen: string;
}

function normalizeNationCode(nationCode: string): string {
  const cleaned = nationCode.trim().toUpperCase();
  if (cleaned.startsWith('NATION-')) {
    return cleaned.slice('NATION-'.length);
  }
  return cleaned;
}

function parseIsoUtcMs(isoDate: string): number {
  const parts = isoDate.split('-');
  const y = Number.parseInt(parts[0] ?? '0', 10);
  const m = Number.parseInt(parts[1] ?? '1', 10);
  const d = Number.parseInt(parts[2] ?? '1', 10);
  return Date.UTC(y, m - 1, d);
}

/** Returns integer days from `fromIso` to `toIso` (positive if `toIso > fromIso`). */
export function diffIsoDays(fromIso: string, toIso: string): number {
  return Math.round((parseIsoUtcMs(toIso) - parseIsoUtcMs(fromIso)) / 86_400_000);
}

function getNationWindowDates(nationCode: string, seasonYear: number): NationWindowDates {
  const code = normalizeNationCode(nationCode);
  const winterOpenDay = code === 'ESP' || code === 'ITA' ? '02' : '01';
  const nextYear = seasonYear + 1;
  return {
    summerOpen: `${seasonYear}-07-01`,
    summerClose: `${seasonYear}-09-01`,
    winterOpen: `${nextYear}-01-${winterOpenDay}`,
    winterClose: `${nextYear}-02-02`,
    nextSummerOpen: `${nextYear}-07-01`,
  };
}

/**
 * Computes the nation-specific transfer window status on `currentDate` for `seasonYear`.
 * Seasons span July `seasonYear` through June `seasonYear + 1`.
 */
export function getTransferWindowStatus(
  nationCode: string,
  currentDate: string,
  seasonYear: number,
): TransferWindowStatus {
  const code = normalizeNationCode(nationCode);
  const dates = getNationWindowDates(code, seasonYear);

  if (currentDate >= dates.nextSummerOpen) {
    const dateYear = Number.parseInt(currentDate.slice(0, 4), 10);
    const effectiveSeasonYear =
      Number.isFinite(dateYear) && dateYear > seasonYear
        ? currentDate >= `${dateYear}-07-01`
          ? dateYear
          : dateYear - 1
        : seasonYear + 1;
    if (effectiveSeasonYear > seasonYear) {
      return getTransferWindowStatus(code, currentDate, effectiveSeasonYear);
    }
  }

  if (currentDate < dates.summerOpen) {
    return {
      nationCode: code,
      isOpen: false,
      windowName: 'CLOSED',
      openDate: null,
      closeDate: null,
      nextOpenDate: dates.summerOpen,
      daysRemaining: 0,
      isDeadlineDay: false,
    };
  }

  if (currentDate <= dates.summerClose) {
    return {
      nationCode: code,
      isOpen: true,
      windowName: 'SUMMER',
      openDate: dates.summerOpen,
      closeDate: dates.summerClose,
      nextOpenDate: dates.winterOpen,
      daysRemaining: Math.max(0, diffIsoDays(currentDate, dates.summerClose)),
      isDeadlineDay: currentDate === dates.summerClose,
    };
  }

  if (currentDate < dates.winterOpen) {
    return {
      nationCode: code,
      isOpen: false,
      windowName: 'CLOSED',
      openDate: null,
      closeDate: null,
      nextOpenDate: dates.winterOpen,
      daysRemaining: 0,
      isDeadlineDay: false,
    };
  }

  if (currentDate <= dates.winterClose) {
    return {
      nationCode: code,
      isOpen: true,
      windowName: 'WINTER',
      openDate: dates.winterOpen,
      closeDate: dates.winterClose,
      nextOpenDate: dates.nextSummerOpen,
      daysRemaining: Math.max(0, diffIsoDays(currentDate, dates.winterClose)),
      isDeadlineDay: currentDate === dates.winterClose,
    };
  }

  return {
    nationCode: code,
    isOpen: false,
    windowName: 'CLOSED',
    openDate: null,
    closeDate: null,
    nextOpenDate: dates.nextSummerOpen,
    daysRemaining: 0,
    isDeadlineDay: false,
  };
}

export function isWindowOpenForNation(
  nationCode: string,
  currentDate: string,
  seasonYear: number,
): boolean {
  return getTransferWindowStatus(nationCode, currentDate, seasonYear).isOpen;
}

export function getNextWindowOpenDate(
  nationCode: string,
  currentDate: string,
  seasonYear: number,
): string {
  return getTransferWindowStatus(nationCode, currentDate, seasonYear).nextOpenDate;
}

export function isDeadlineDayForNation(
  nationCode: string,
  currentDate: string,
  seasonYear: number,
): boolean {
  return getTransferWindowStatus(nationCode, currentDate, seasonYear).isDeadlineDay;
}

/**
 * A contracted player is Bosman-eligible when their contract expires within 183 days (6 months)
 * of `currentDate`, they are not already a Free Agent, and they have no active PENDING transfer.
 */
export function isBosmanEligible(
  player: Player,
  currentDate: string,
  pendingTransfers?: PendingTransfer[],
): boolean {
  if (player.clubId === FREE_AGENT_CLUB_ID) {
    return false;
  }
  if (!player.contractExpiry) {
    return false;
  }
  const daysRemaining = diffIsoDays(currentDate, player.contractExpiry);
  if (!Number.isFinite(daysRemaining) || daysRemaining < 0 || daysRemaining > BOSMAN_WINDOW_DAYS) {
    return false;
  }
  if (pendingTransfers && pendingTransfers.length > 0) {
    const hasPending = pendingTransfers.some(
      (pt) => pt.playerId === player.id && pt.status === 'PENDING',
    );
    if (hasPending) {
      return false;
    }
  }
  return true;
}
