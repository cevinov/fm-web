import type {
  Club,
  Fixture,
  Player,
  PositionCode,
  StandingRow,
  WorldSnapshot,
} from '../types/domain.js';
import type { MatchReport } from '../types/match.js';
import type {
  FfpStatus,
  FfpSummary,
  FinanceCategory,
  FinanceLedgerEntry,
  InstallmentSchedule,
  TransferClause,
} from '../types/transfers.js';
import { computeReservedTransferBudgetUsd } from '../transfers/negotiations.js';

export interface MonthlyFinanceBreakdown {
  month: string;
  incomeUsd: number;
  expenseUsd: number;
  netUsd: number;
  byCategory: Partial<Record<FinanceCategory, number>>;
}

export interface ClubFinancesSummary {
  clubId: string;
  seasonYear: number;
  balanceUsd: number;
  transferBudgetUsd: number;
  reservedTransferBudgetUsd: number;
  availableTransferBudgetUsd: number;
  wageBudgetWeeklyUsd: number;
  committedWeeklyWagesUsd: number;
  availableWeeklyWagesUsd: number;
  totalBudgetPoolUsd: number;
  minTransferBudgetUsd: number;
  maxTransferBudgetUsd: number;
  seasonIncomeUsd: number;
  seasonExpenseUsd: number;
  seasonNetUsd: number;
  categoryTotals: Record<FinanceCategory, number>;
  monthlyBreakdown: MonthlyFinanceBreakdown[];
  upcomingInstallmentsOut: InstallmentSchedule[];
  upcomingInstallmentsIn: InstallmentSchedule[];
  activeClauses: TransferClause[];
  ffp: FfpSummary;
  recentLedger: FinanceLedgerEntry[];
}

const ALL_FINANCE_CATEGORIES: readonly FinanceCategory[] = [
  'MATCHDAY',
  'TV_BROADCAST',
  'SPONSORSHIP',
  'PRIZE_MONEY',
  'PLAYER_WAGES',
  'STAFF_WAGES',
  'FACILITIES',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'INSTALLMENTS',
  'LOAN_FEES',
  'SIGNING_BONUSES',
  'CONTRACT_BONUSES',
  'TRANSFER_CLAUSES',
];

const CLEAN_SHEET_POSITIONS: ReadonlySet<PositionCode> = new Set([
  'GK',
  'DL',
  'DC',
  'DR',
  'WBL',
  'WBR',
  'DM',
]);

const WEEKS_PER_MONTH = 4.33;
const WEEKS_PER_YEAR = 52;
const FFP_MAX_LOSS_TIER_1_USD = 35_000_000;
const FFP_MAX_LOSS_TIER_2_USD = 12_000_000;
const FFP_MAX_LOSS_TIER_3_USD = 4_000_000;
const FFP_MAX_LOSS_TIER_4_USD = 1_500_000;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function roundToStep(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value / step) * step;
}

function formatUsdShort(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(2).replace(/\.00$/, '')}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${Math.round(abs / 1_000)}K`;
  }
  return `${sign}$${Math.round(abs)}`;
}

function addOneMonthIso(isoDate: string): string {
  const parts = isoDate.split('-');
  const y = Number.parseInt(parts[0] ?? '2025', 10);
  const m = Number.parseInt(parts[1] ?? '7', 10);
  const d = Number.parseInt(parts[2] ?? '1', 10);
  const nextMonthIndex = m; // 0-indexed next month (m is 1..12)
  const dt = new Date(Date.UTC(y, nextMonthIndex, Math.min(d, 28)));
  const yyyy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getClubTier(world: WorldSnapshot, club: Club): number {
  const league = world.leagues.find((l) => l.id === club.leagueId);
  if (league) {
    return league.tier;
  }
  return club.reputation >= 7000 ? 1 : club.reputation >= 5200 ? 2 : club.reputation >= 4100 ? 3 : 4;
}

function getFfpMaxLossForTier(tier: number): number {
  if (tier <= 1) return FFP_MAX_LOSS_TIER_1_USD;
  if (tier === 2) return FFP_MAX_LOSS_TIER_2_USD;
  if (tier === 3) return FFP_MAX_LOSS_TIER_3_USD;
  return FFP_MAX_LOSS_TIER_4_USD;
}

function computeTicketPriceUsd(club: Club, tier: number): number {
  const repNorm = clamp((club.reputation - 3000) / 6200, 0, 1);
  if (tier <= 1) {
    return Math.round(55 + repNorm * 40); // $55..$95
  }
  if (tier === 2) {
    return Math.round(42 + repNorm * 23); // $42..$65
  }
  if (tier === 3) {
    return Math.round(28 + repNorm * 14); // $28..$42
  }
  return Math.round(18 + repNorm * 10); // $18..$28
}

function computeMonthlyTvRevenueUsd(club: Club, tier: number): number {
  const repNorm = clamp((club.reputation - 3000) / 6200, 0, 1);
  if (tier <= 1) {
    return roundToStep(1_400_000 + Math.pow(repNorm, 1.9) * 6_200_000, 10_000);
  }
  if (tier === 2) {
    return roundToStep(250_000 + Math.pow(repNorm, 1.6) * 950_000, 10_000);
  }
  if (tier === 3) {
    return roundToStep(95_000 + Math.pow(repNorm, 1.4) * 180_000, 5_000);
  }
  return roundToStep(65_000 + Math.pow(repNorm, 1.3) * 80_000, 5_000);
}

function computeMonthlySponsorshipUsd(club: Club, tier: number): number {
  const repNorm = clamp((club.reputation - 3000) / 6200, 0, 1);
  if (tier <= 1) {
    return roundToStep(500_000 + Math.pow(repNorm, 2.2) * 5_600_000, 10_000);
  }
  if (tier === 2) {
    return roundToStep(120_000 + Math.pow(repNorm, 1.8) * 680_000, 10_000);
  }
  if (tier === 3) {
    return roundToStep(55_000 + Math.pow(repNorm, 1.6) * 180_000, 5_000);
  }
  return roundToStep(35_000 + Math.pow(repNorm, 1.5) * 85_000, 5_000);
}

function computeMonthlyFacilitiesUpkeepUsd(club: Club, tier: number): number {
  const f = club.facilities;
  const avgFac = (f.training + f.youth + f.medical + f.youthRecruitment + f.juniorCoaching) / 5;
  if (tier <= 1) {
    return roundToStep(avgFac * 45_000 + club.stadiumCapacity * 10, 1_000);
  }
  if (tier === 2) {
    return roundToStep(avgFac * 14_000 + club.stadiumCapacity * 4, 1_000);
  }
  if (tier === 3) {
    return roundToStep(avgFac * 6_000 + club.stadiumCapacity * 2, 1_000);
  }
  return roundToStep(avgFac * 3_000 + club.stadiumCapacity * 1, 1_000);
}

function estimateAnnualOperatingRevenueUsd(world: WorldSnapshot, club: Club): number {
  const tier = getClubTier(world, club);
  const league = world.leagues.find((l) => l.id === club.leagueId);
  const homeMatches = Math.max(17, (league?.teamCount ?? 20) - 1);
  const avgAttendance = Math.round(
    club.stadiumCapacity * clamp(0.68 + (club.reputation - 4000) / 14000, 0.52, 0.99),
  );
  const matchdayAnnual = avgAttendance * computeTicketPriceUsd(club, tier) * homeMatches;
  const tvAnnual = computeMonthlyTvRevenueUsd(club, tier) * 12;
  const sponsorAnnual = computeMonthlySponsorshipUsd(club, tier) * 12;
  return Math.max(1_000_000, Math.round(matchdayAnnual + tvAnnual + sponsorAnnual));
}

function computeClubPlayerWeeklyWagesUsd(world: WorldSnapshot, clubId: string): number {
  const activeLoanByPlayerId = new Map<string, { parentClubId: string; borrowingClubId: string; wageSplitPct: number }>();
  for (const loan of world.activeLoans ?? []) {
    if (loan.status === 'ACTIVE') {
      activeLoanByPlayerId.set(loan.playerId, loan);
    }
  }

  let total = 0;
  for (const p of world.players) {
    if (p.clubId === clubId) {
      const splitPct =
        p.loanInfo != null
          ? clamp(p.loanInfo.wageSplitPct, 0, 100)
          : activeLoanByPlayerId.get(p.id)?.borrowingClubId === clubId
            ? clamp(activeLoanByPlayerId.get(p.id)!.wageSplitPct, 0, 100)
            : 100;
      total += p.wageWeeklyUsd * (splitPct / 100);
    } else if (p.loanInfo && p.loanInfo.parentClubId === clubId) {
      const parentShare = 1 - clamp(p.loanInfo.wageSplitPct, 0, 100) / 100;
      total += p.wageWeeklyUsd * parentShare;
    } else {
      const loan = activeLoanByPlayerId.get(p.id);
      if (loan && loan.parentClubId === clubId && loan.borrowingClubId === p.clubId) {
        const parentShare = 1 - clamp(loan.wageSplitPct, 0, 100) / 100;
        total += p.wageWeeklyUsd * parentShare;
      }
    }
  }
  return total;
}

function computeClubStaffWeeklyWagesUsd(world: WorldSnapshot, clubId: string): number {
  let total = 0;
  for (const s of world.staff) {
    if (s.clubId === clubId) {
      total += s.wageWeeklyUsd;
    }
  }
  return total;
}

function appendLedgerEntries(world: WorldSnapshot, entries: FinanceLedgerEntry[]): void {
  if (entries.length === 0) return;
  if (!world.financeLedger) {
    world.financeLedger = [];
  }
  world.financeLedger.push(...entries);
}

/**
 * Computes a club's total committed weekly wages (USD) across active squad players
 * (adjusted for incoming/outgoing loan wage splits) and club staff.
 */
export function computeClubWeeklyWageCommitUsd(world: WorldSnapshot, clubId: string): number {
  const playerWages = computeClubPlayerWeeklyWagesUsd(world, clubId);
  const staffWages = computeClubStaffWeeklyWagesUsd(world, clubId);
  return Math.round(playerWages + staffWages);
}

/**
 * Evaluates unified FFP / sustainability status live from current-season `financeLedger`
 * net income, annualized wage-to-revenue sustainability ratio, and `club.balanceUsd`.
 * Selling players back into compliance lifts `EMBARGO` immediately.
 */
export function computeFfpStatus(world: WorldSnapshot, clubId: string): FfpSummary {
  const club = world.clubs.find((c) => c.id === clubId);
  if (!club) {
    return {
      status: 'COMPLIANT',
      seasonIncomeUsd: 0,
      seasonExpenseUsd: 0,
      seasonNetUsd: 0,
      maxAllowedLossUsd: FFP_MAX_LOSS_TIER_2_USD,
      projectedBreachUsd: 0,
      wageToRevenueRatio: 0,
      balanceUsd: 0,
      summaryMessage: 'Club not found.',
    };
  }

  const tier = getClubTier(world, club);
  const maxAllowedLossUsd = getFfpMaxLossForTier(tier);

  let seasonIncomeUsd = 0;
  let seasonExpenseUsd = 0;
  for (const entry of world.financeLedger ?? []) {
    if (entry.clubId !== clubId || entry.seasonYear !== world.seasonYear) {
      continue;
    }
    if (entry.amountUsd >= 0) {
      seasonIncomeUsd += entry.amountUsd;
    } else {
      seasonExpenseUsd += Math.abs(entry.amountUsd);
    }
  }

  seasonIncomeUsd = Math.round(seasonIncomeUsd);
  seasonExpenseUsd = Math.round(seasonExpenseUsd);
  const seasonNetUsd = seasonIncomeUsd - seasonExpenseUsd;
  const currentLossUsd = Math.max(0, -seasonNetUsd);
  const balanceUsd = Math.round(club.balanceUsd);

  const annualWagesUsd = computeClubWeeklyWageCommitUsd(world, clubId) * WEEKS_PER_YEAR;
  const revenueBaseUsd = Math.max(seasonIncomeUsd, estimateAnnualOperatingRevenueUsd(world, club));
  const wageToRevenueRatio =
    revenueBaseUsd > 0 ? Math.round((annualWagesUsd / revenueBaseUsd) * 1000) / 1000 : 0;

  const lossBreached = currentLossUsd > maxAllowedLossUsd;
  const wageSevereBreach = wageToRevenueRatio > 0.95 && seasonNetUsd < 0;

  let status: FfpStatus = 'COMPLIANT';
  let projectedBreachUsd = 0;
  let summaryMessage = 'Club finances are compliant with FFP sustainability rules.';

  if ((lossBreached || wageSevereBreach) && balanceUsd < 0) {
    status = 'EMBARGO';
    projectedBreachUsd = Math.max(
      0,
      lossBreached
        ? Math.round(currentLossUsd - maxAllowedLossUsd)
        : Math.round(annualWagesUsd - revenueBaseUsd * 0.95),
    );
    summaryMessage = `FFP Transfer Embargo active (breach of ${formatUsdShort(projectedBreachUsd)} with negative balance): new cash bids and paid loans are blocked until finances recover.`;
  } else if (lossBreached || currentLossUsd >= maxAllowedLossUsd * 0.7 || wageToRevenueRatio > 0.8) {
    status = 'AT_RISK';
    projectedBreachUsd = lossBreached
      ? Math.round(currentLossUsd - maxAllowedLossUsd)
      : wageToRevenueRatio > 0.8
        ? Math.max(0, Math.round(annualWagesUsd - revenueBaseUsd * 0.8))
        : 0;
    summaryMessage =
      projectedBreachUsd > 0
        ? `Projected to breach FFP by ${formatUsdShort(projectedBreachUsd)} — sell players or trim wages before season end.`
        : 'Approaching FFP season loss limit — monitor net transfer spend and wages closely.';
  }

  return {
    status,
    seasonIncomeUsd,
    seasonExpenseUsd,
    seasonNetUsd,
    maxAllowedLossUsd,
    projectedBreachUsd,
    wageToRevenueRatio,
    balanceUsd,
    summaryMessage,
  };
}

/**
 * Builds the full club finances summary for the Finances API & UI:
 * balance, budgets, reserved commitments, budget-slider bounds, P&L by category & month,
 * upcoming installment schedules, active clauses, and live FFP compliance.
 */
export function computeClubFinancesSummary(
  world: WorldSnapshot,
  clubId: string,
): ClubFinancesSummary {
  const club = world.clubs.find((c) => c.id === clubId);
  const ffp = computeFfpStatus(world, clubId);

  const categoryTotals = {} as Record<FinanceCategory, number>;
  for (const cat of ALL_FINANCE_CATEGORIES) {
    categoryTotals[cat] = 0;
  }

  const clubSeasonEntries = (world.financeLedger ?? []).filter(
    (e) => e.clubId === clubId && e.seasonYear === world.seasonYear,
  );

  const monthMap = new Map<string, MonthlyFinanceBreakdown>();
  for (const entry of clubSeasonEntries) {
    categoryTotals[entry.category] = (categoryTotals[entry.category] ?? 0) + entry.amountUsd;

    let bucket = monthMap.get(entry.month);
    if (!bucket) {
      bucket = {
        month: entry.month,
        incomeUsd: 0,
        expenseUsd: 0,
        netUsd: 0,
        byCategory: {},
      };
      monthMap.set(entry.month, bucket);
    }
    if (entry.amountUsd >= 0) {
      bucket.incomeUsd += entry.amountUsd;
    } else {
      bucket.expenseUsd += Math.abs(entry.amountUsd);
    }
    bucket.netUsd += entry.amountUsd;
    bucket.byCategory[entry.category] = (bucket.byCategory[entry.category] ?? 0) + entry.amountUsd;
  }

  const monthlyBreakdown = Array.from(monthMap.values()).sort((a, b) =>
    a.month.localeCompare(b.month),
  );

  const transferBudgetUsd = Math.round(club?.transferBudgetUsd ?? 0);
  const wageBudgetWeeklyUsd = Math.round(club?.wageBudgetWeeklyUsd ?? 0);
  const reservedTransferBudgetUsd = computeReservedTransferBudgetUsd(
    clubId,
    world.transferOffers ?? [],
    world.pendingTransfers ?? [],
  );
  const availableTransferBudgetUsd = Math.max(0, transferBudgetUsd - reservedTransferBudgetUsd);
  const committedWeeklyWagesUsd = computeClubWeeklyWageCommitUsd(world, clubId);
  const availableWeeklyWagesUsd = wageBudgetWeeklyUsd - committedWeeklyWagesUsd;
  const totalBudgetPoolUsd = transferBudgetUsd + wageBudgetWeeklyUsd * WEEKS_PER_YEAR;

  const minTransferBudgetUsd = Math.min(totalBudgetPoolUsd, reservedTransferBudgetUsd);
  const maxTransferBudgetUsd = Math.max(
    minTransferBudgetUsd,
    totalBudgetPoolUsd - committedWeeklyWagesUsd * WEEKS_PER_YEAR,
  );

  const upcomingInstallmentsOut = (world.installmentSchedules ?? []).filter(
    (s) => s.fromClubId === clubId && s.remainingMonths > 0,
  );
  const upcomingInstallmentsIn = (world.installmentSchedules ?? []).filter(
    (s) => s.toClubId === clubId && s.remainingMonths > 0,
  );
  const activeClauses = (world.transferClauses ?? []).filter(
    (c) => (c.fromClubId === clubId || c.toClubId === clubId) && c.status === 'ACTIVE',
  );

  const recentLedger = [...clubSeasonEntries]
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    .slice(0, 50);

  return {
    clubId,
    seasonYear: world.seasonYear,
    balanceUsd: Math.round(club?.balanceUsd ?? 0),
    transferBudgetUsd,
    reservedTransferBudgetUsd,
    availableTransferBudgetUsd,
    wageBudgetWeeklyUsd,
    committedWeeklyWagesUsd,
    availableWeeklyWagesUsd,
    totalBudgetPoolUsd,
    minTransferBudgetUsd,
    maxTransferBudgetUsd,
    seasonIncomeUsd: ffp.seasonIncomeUsd,
    seasonExpenseUsd: ffp.seasonExpenseUsd,
    seasonNetUsd: ffp.seasonNetUsd,
    categoryTotals,
    monthlyBreakdown,
    upcomingInstallmentsOut,
    upcomingInstallmentsIn,
    activeClauses,
    ffp,
    recentLedger,
  };
}

/**
 * Live Transfer <-> Wage Budget Slider (Spec 5.7, Review Focus #2).
 * Converts $52 of transfer budget <-> $1/week of wage budget while preserving
 * `transferBudgetUsd + wageBudgetWeeklyUsd * 52`. Rejects lowering `transferBudgetUsd`
 * below active reserved commitments or lowering `wageBudgetWeeklyUsd` below committed wages.
 */
export function applyBudgetSplit(
  world: WorldSnapshot,
  clubId: string,
  newTransferBudgetUsd: number,
): { club: Club; error?: string } {
  const club = world.clubs.find((c) => c.id === clubId);
  if (!club) {
    const fallback: Club = {
      id: clubId,
      slotKey: '',
      name: '',
      shortName: '',
      nationId: '',
      leagueId: '',
      isOuterWorld: false,
      primaryColor: '#000000',
      secondaryColor: '#ffffff',
      reputation: 0,
      stadiumName: '',
      stadiumCapacity: 0,
      balanceUsd: 0,
      transferBudgetUsd: 0,
      wageBudgetWeeklyUsd: 0,
      facilities: { training: 1, youth: 1, medical: 1, youthRecruitment: 1, juniorCoaching: 1 },
      staffSummary: { coaching: 1, tacticalPrep: 1, medical: 1, sportsScience: 1, scouting: 1, youthDev: 1 },
    };
    return { club: fallback, error: 'Club not found.' };
  }

  if (!Number.isFinite(newTransferBudgetUsd)) {
    return { club, error: 'Invalid transfer budget value.' };
  }

  const requestedTransfer = Math.round(newTransferBudgetUsd);
  const totalPoolUsd = club.transferBudgetUsd + club.wageBudgetWeeklyUsd * WEEKS_PER_YEAR;
  const reservedTransferUsd = computeReservedTransferBudgetUsd(
    clubId,
    world.transferOffers ?? [],
    world.pendingTransfers ?? [],
  );
  const committedWeeklyWagesUsd = computeClubWeeklyWageCommitUsd(world, clubId);

  if (requestedTransfer < 0) {
    return { club, error: 'Transfer budget cannot be negative.' };
  }

  if (requestedTransfer < reservedTransferUsd && requestedTransfer < club.transferBudgetUsd) {
    return {
      club,
      error: `Transfer budget cannot be lowered below active reserved transfer commitments (${formatUsdShort(reservedTransferUsd)}).`,
    };
  }

  if (requestedTransfer > totalPoolUsd) {
    return {
      club,
      error: 'Transfer budget cannot exceed the total allocatable budget pool.',
    };
  }

  const nextWageBudgetWeeklyUsd = Math.floor((totalPoolUsd - requestedTransfer) / WEEKS_PER_YEAR);
  if (
    nextWageBudgetWeeklyUsd < committedWeeklyWagesUsd &&
    nextWageBudgetWeeklyUsd <= club.wageBudgetWeeklyUsd
  ) {
    return {
      club,
      error: `Wage budget (${formatUsdShort(nextWageBudgetWeeklyUsd)}/wk) cannot be lowered below currently committed weekly wages (${formatUsdShort(committedWeeklyWagesUsd)}/wk).`,
    };
  }

  // Exact integer pool conservation: transferBudgetUsd + wageBudgetWeeklyUsd * 52 === totalPoolUsd
  const adjustedTransferBudgetUsd = totalPoolUsd - nextWageBudgetWeeklyUsd * WEEKS_PER_YEAR;

  club.transferBudgetUsd = adjustedTransferBudgetUsd;
  club.wageBudgetWeeklyUsd = nextWageBudgetWeeklyUsd;

  return { club };
}

/**
 * Records matchday gate receipts (home club), per-match contract bonuses (appearance, goal,
 * clean-sheet bonuses for both clubs under `CONTRACT_BONUSES`), and progresses active
 * `transfer_clauses` (`AFTER_APPEARANCES`, `AFTER_GOALS`) with automatic payouts on threshold hit.
 */
export function recordMatchdayFinancesAndBonuses(
  world: WorldSnapshot,
  fixture: Fixture,
  report: MatchReport,
): { ledgerEntries: FinanceLedgerEntry[]; paidClauses: TransferClause[] } {
  const ledgerEntries: FinanceLedgerEntry[] = [];
  const paidClauses: TransferClause[] = [];

  const date = fixture.date || world.currentDate;
  const month = date.slice(0, 7);
  const seasonYear = fixture.seasonYear || world.seasonYear;

  const clubMap = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));
  const playerMap = new Map<string, Player>(world.players.map((p) => [p.id, p]));

  const homeClub = clubMap.get(fixture.homeClubId);
  const awayClub = clubMap.get(fixture.awayClubId);

  // 1. Home matchday gate receipts
  if (homeClub) {
    const tier = getClubTier(world, homeClub);
    const attendance =
      typeof fixture.attendance === 'number' && fixture.attendance > 0
        ? fixture.attendance
        : Math.round(
            homeClub.stadiumCapacity *
              clamp(0.68 + (homeClub.reputation - 4000) / 14000, 0.52, 0.99),
          );
    const ticketPriceUsd = computeTicketPriceUsd(homeClub, tier);
    const gateReceiptsUsd = Math.round(attendance * ticketPriceUsd);

    if (gateReceiptsUsd > 0) {
      homeClub.balanceUsd += gateReceiptsUsd;
      ledgerEntries.push({
        id: `fin-matchday-${fixture.id}`,
        clubId: homeClub.id,
        seasonYear,
        month,
        date,
        category: 'MATCHDAY',
        amountUsd: gateReceiptsUsd,
        description: `Gate receipts vs ${awayClub?.name ?? fixture.awayClubId} (${attendance.toLocaleString('en-US')} attendance)`,
      });
    }
  }

  // Build participant set and per-player goal counts
  const participantIds = new Set<string>([
    ...Object.keys(report.playerRatings ?? {}),
    ...Object.keys(report.playerStats ?? {}),
  ]);

  const goalsByPlayer = new Map<string, number>();
  for (const [pid, stat] of Object.entries(report.playerStats ?? {})) {
    if (stat.goals > 0) {
      goalsByPlayer.set(pid, stat.goals);
    }
  }
  if (goalsByPlayer.size === 0) {
    for (const ev of report.events ?? []) {
      if (ev.type === 'GOAL' && ev.playerId) {
        goalsByPlayer.set(ev.playerId, (goalsByPlayer.get(ev.playerId) ?? 0) + 1);
      }
    }
  }

  // 2. Per-match contract bonuses for both clubs
  const clubCleanSheet: Record<string, boolean> = {
    [fixture.homeClubId]: report.awayGoals === 0,
    [fixture.awayClubId]: report.homeGoals === 0,
  };

  for (const clubId of [fixture.homeClubId, fixture.awayClubId]) {
    const club = clubMap.get(clubId);
    if (!club) continue;

    let totalBonusUsd = 0;
    for (const pid of participantIds) {
      const p = playerMap.get(pid);
      if (!p || p.clubId !== clubId) continue;

      const minutes = report.playerStats?.[pid]?.minutes ?? 90;
      if (minutes <= 0) continue;

      totalBonusUsd += Math.max(0, Math.round(p.appearanceBonusUsd ?? 0));

      const goals = goalsByPlayer.get(pid) ?? 0;
      if (goals > 0) {
        totalBonusUsd += Math.max(0, Math.round(p.goalBonusUsd ?? 0)) * goals;
      }

      if (clubCleanSheet[clubId] && CLEAN_SHEET_POSITIONS.has(p.primaryPosition)) {
        totalBonusUsd += Math.max(0, Math.round(p.cleanSheetBonusUsd ?? 0));
      }
    }

    if (totalBonusUsd > 0) {
      club.balanceUsd -= totalBonusUsd;
      ledgerEntries.push({
        id: `fin-contract-bonus-${fixture.id}-${clubId}`,
        clubId,
        seasonYear,
        month,
        date,
        category: 'CONTRACT_BONUSES',
        amountUsd: -totalBonusUsd,
        description: `Match contract bonuses (appearances, goals & clean sheets)`,
      });
    }
  }

  // 3. Active transfer clauses (afterAppearances & afterGoals)
  for (const clause of world.transferClauses ?? []) {
    if (clause.status !== 'ACTIVE') continue;
    if (!participantIds.has(clause.playerId)) continue;

    const player = playerMap.get(clause.playerId);
    if (!player || player.clubId !== clause.fromClubId) continue;
    if (clause.fromClubId !== fixture.homeClubId && clause.fromClubId !== fixture.awayClubId) {
      continue;
    }

    const minutes = report.playerStats?.[clause.playerId]?.minutes ?? 90;
    if (minutes <= 0) continue;

    if (clause.clauseType === 'AFTER_APPEARANCES') {
      clause.currentProgress += 1;
    } else if (clause.clauseType === 'AFTER_GOALS') {
      const goals = goalsByPlayer.get(clause.playerId) ?? 0;
      if (goals <= 0) continue;
      clause.currentProgress += goals;
    }

    if (clause.currentProgress >= clause.threshold) {
      clause.status = 'PAID';
      paidClauses.push(clause);

      const payout = Math.max(0, Math.round(clause.payoutUsd));
      if (payout > 0) {
        const payer = clubMap.get(clause.fromClubId);
        const payee = clubMap.get(clause.toClubId);
        const clauseLabel =
          clause.clauseType === 'AFTER_APPEARANCES'
            ? `${clause.threshold} appearances`
            : `${clause.threshold} goals`;

        if (payer) {
          payer.balanceUsd -= payout;
          ledgerEntries.push({
            id: `fin-clause-${clause.id}-out-${fixture.id}`,
            clubId: payer.id,
            seasonYear,
            month,
            date,
            category: 'TRANSFER_CLAUSES',
            amountUsd: -payout,
            description: `Transfer clause paid for ${player.shortName} (${clauseLabel}) to ${payee?.name ?? clause.toClubId}`,
          });
        }
        if (payee) {
          payee.balanceUsd += payout;
          ledgerEntries.push({
            id: `fin-clause-${clause.id}-in-${fixture.id}`,
            clubId: payee.id,
            seasonYear,
            month,
            date,
            category: 'TRANSFER_CLAUSES',
            amountUsd: payout,
            description: `Transfer clause received for ${player.shortName} (${clauseLabel}) from ${payer?.name ?? clause.fromClubId}`,
          });
        }
      }
    }
  }

  appendLedgerEntries(world, ledgerEntries);
  return { ledgerEntries, paidClauses };
}

/**
 * Monthly financial tick (1st of each month inside `advanceOneDay`):
 * - Income: Monthly TV/Broadcast & Sponsorship/Commercial installments
 * - Expenses: Player wages (adjusted for loan wage splits), Staff wages, Facilities & Stadium upkeep
 * - Obligations: Due transfer installments (100% balance + 80% transferBudget to seller) & active monthly loan fees
 */
export function processMonthlyFinances(
  world: WorldSnapshot,
  date: string,
): { ledgerEntries: FinanceLedgerEntry[] } {
  const ledgerEntries: FinanceLedgerEntry[] = [];
  const month = date.slice(0, 7);
  const seasonYear = world.seasonYear;
  const clubMap = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));

  // 1. Recurring monthly operating income & expenses for playable clubs
  for (const club of world.clubs) {
    if (club.isOuterWorld) continue;

    const tier = getClubTier(world, club);
    const tvUsd = computeMonthlyTvRevenueUsd(club, tier);
    const sponsorUsd = computeMonthlySponsorshipUsd(club, tier);
    const playerWagesUsd = Math.round(
      computeClubPlayerWeeklyWagesUsd(world, club.id) * WEEKS_PER_MONTH,
    );
    const staffWagesUsd = Math.round(
      computeClubStaffWeeklyWagesUsd(world, club.id) * WEEKS_PER_MONTH,
    );
    const facilitiesUsd = computeMonthlyFacilitiesUpkeepUsd(club, tier);

    if (tvUsd > 0) {
      club.balanceUsd += tvUsd;
      ledgerEntries.push({
        id: `fin-tv-${month}-${club.id}`,
        clubId: club.id,
        seasonYear,
        month,
        date,
        category: 'TV_BROADCAST',
        amountUsd: tvUsd,
        description: `Monthly league broadcast revenue (${month})`,
      });
    }

    if (sponsorUsd > 0) {
      club.balanceUsd += sponsorUsd;
      ledgerEntries.push({
        id: `fin-spon-${month}-${club.id}`,
        clubId: club.id,
        seasonYear,
        month,
        date,
        category: 'SPONSORSHIP',
        amountUsd: sponsorUsd,
        description: `Monthly commercial & sponsorship income (${month})`,
      });
    }

    if (playerWagesUsd > 0) {
      club.balanceUsd -= playerWagesUsd;
      ledgerEntries.push({
        id: `fin-pwages-${month}-${club.id}`,
        clubId: club.id,
        seasonYear,
        month,
        date,
        category: 'PLAYER_WAGES',
        amountUsd: -playerWagesUsd,
        description: `Monthly player wage bill (${month})`,
      });
    }

    if (staffWagesUsd > 0) {
      club.balanceUsd -= staffWagesUsd;
      ledgerEntries.push({
        id: `fin-swages-${month}-${club.id}`,
        clubId: club.id,
        seasonYear,
        month,
        date,
        category: 'STAFF_WAGES',
        amountUsd: -staffWagesUsd,
        description: `Monthly coaching & medical staff wages (${month})`,
      });
    }

    if (facilitiesUsd > 0) {
      club.balanceUsd -= facilitiesUsd;
      ledgerEntries.push({
        id: `fin-fac-${month}-${club.id}`,
        clubId: club.id,
        seasonYear,
        month,
        date,
        category: 'FACILITIES',
        amountUsd: -facilitiesUsd,
        description: `Monthly stadium & training ground upkeep (${month})`,
      });
    }
  }

  // 2. Due transfer installments (Spec 5.7: 100% balanceUsd + 80% transferBudgetUsd to seller)
  for (const sched of world.installmentSchedules ?? []) {
    if (sched.remainingMonths <= 0 || sched.nextDueDate > date) continue;
    const amount = Math.max(0, Math.round(sched.monthlyAmountUsd));
    if (amount > 0) {
      const payer = clubMap.get(sched.fromClubId);
      const payee = clubMap.get(sched.toClubId);
      if (payer) {
        payer.balanceUsd -= amount;
        ledgerEntries.push({
          id: `fin-inst-out-${month}-${sched.id}`,
          clubId: payer.id,
          seasonYear,
          month,
          date,
          category: 'INSTALLMENTS',
          amountUsd: -amount,
          description: `Transfer installment paid to ${payee?.name ?? sched.toClubId}`,
        });
      }
      if (payee) {
        payee.balanceUsd += amount;
        payee.transferBudgetUsd += Math.round(amount * 0.8);
        ledgerEntries.push({
          id: `fin-inst-in-${month}-${sched.id}`,
          clubId: payee.id,
          seasonYear,
          month,
          date,
          category: 'INSTALLMENTS',
          amountUsd: amount,
          description: `Transfer installment received from ${payer?.name ?? sched.fromClubId}`,
        });
      }
    }
    sched.remainingMonths = Math.max(0, sched.remainingMonths - 1);
    sched.nextDueDate = addOneMonthIso(sched.nextDueDate);
  }

  // 3. Monthly loan fees on active loans
  for (const loan of world.activeLoans ?? []) {
    if (loan.status !== 'ACTIVE' || loan.monthlyFeeUsd <= 0) continue;
    if (loan.startDate > date || loan.endDate < date) continue;
    const fee = Math.round(loan.monthlyFeeUsd);
    const borrower = clubMap.get(loan.borrowingClubId);
    const parent = clubMap.get(loan.parentClubId);
    if (borrower) {
      borrower.balanceUsd -= fee;
      ledgerEntries.push({
        id: `fin-loan-out-${month}-${loan.id}`,
        clubId: borrower.id,
        seasonYear,
        month,
        date,
        category: 'LOAN_FEES',
        amountUsd: -fee,
        description: `Monthly loan fee paid to ${parent?.name ?? loan.parentClubId}`,
      });
    }
    if (parent) {
      parent.balanceUsd += fee;
      parent.transferBudgetUsd += Math.round(fee * 0.8);
      ledgerEntries.push({
        id: `fin-loan-in-${month}-${loan.id}`,
        clubId: parent.id,
        seasonYear,
        month,
        date,
        category: 'LOAN_FEES',
        amountUsd: fee,
        description: `Monthly loan fee received from ${borrower?.name ?? loan.borrowingClubId}`,
      });
    }
  }

  appendLedgerEntries(world, ledgerEntries);
  return { ledgerEntries };
}

/**
 * End-of-season rollover financial reset (Spec 5.7):
 * 1. Awards league-finish prize money (`PRIZE_MONEY`) into `balanceUsd` scaled by tier & final position.
 * 2. Recalculates fresh next-season `transferBudgetUsd` & `wageBudgetWeeklyUsd` from each club's
 *    current (post-promotion/relegation) tier, reputation, healthy balance share, and committed wages.
 */
export function computeRolloverPrizeAndBudgets(
  world: WorldSnapshot,
  standingsByLeague: Map<string, StandingRow[]>,
): { ledgerEntries: FinanceLedgerEntry[] } {
  const ledgerEntries: FinanceLedgerEntry[] = [];
  const date = world.currentDate;
  const month = date.slice(0, 7);
  const seasonYear = world.seasonYear;
  const clubMap = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));
  const leagueMap = new Map(world.leagues.map((l) => [l.id, l]));

  // 1. Award league finish prize money
  for (const [leagueId, rows] of standingsByLeague.entries()) {
    const league = leagueMap.get(leagueId);
    const tier = league?.tier ?? 1;
    const totalTeams = Math.max(1, rows.length);

    for (const row of rows) {
      const club = clubMap.get(row.clubId);
      if (!club || club.isOuterWorld) continue;

      const rankFactor = clamp((totalTeams - row.position + 1) / totalTeams, 0.05, 1);
      const prizeUsd =
        tier <= 1
          ? roundToStep(4_000_000 + Math.pow(rankFactor, 1.35) * 36_000_000, 100_000)
          : tier === 2
            ? roundToStep(800_000 + Math.pow(rankFactor, 1.35) * 7_200_000, 50_000)
            : tier === 3
              ? roundToStep(250_000 + Math.pow(rankFactor, 1.3) * 1_600_000, 25_000)
              : roundToStep(100_000 + Math.pow(rankFactor, 1.25) * 600_000, 10_000);

      if (prizeUsd > 0) {
        club.balanceUsd += prizeUsd;
        ledgerEntries.push({
          id: `fin-prize-${seasonYear}-${leagueId}-${club.id}`,
          clubId: club.id,
          seasonYear,
          month,
          date,
          category: 'PRIZE_MONEY',
          amountUsd: prizeUsd,
          description: `${league?.name ?? leagueId} prize money (finished #${row.position})`,
        });
      }
    }
  }

  // 2. Refresh next-season transfer & wage budgets from post-promotion/relegation tier & balance
  for (const club of world.clubs) {
    if (club.isOuterWorld) continue;

    const tier = getClubTier(world, club);
    const repNorm = clamp((club.reputation - 4000) / 5200, 0, 1);
    const committedWages = computeClubWeeklyWageCommitUsd(world, club.id);

    const baseTransferBudget =
      tier <= 1
        ? Math.max(8_000_000, roundToStep(10_000_000 + Math.pow(repNorm, 2.0) * 70_000_000, 50_000))
        : tier === 2
          ? Math.max(750_000, roundToStep(1_000_000 + Math.pow(repNorm, 1.8) * 10_000_000, 50_000))
          : tier === 3
            ? Math.max(250_000, roundToStep(300_000 + Math.pow(repNorm, 1.6) * 2_000_000, 25_000))
            : Math.max(100_000, roundToStep(120_000 + Math.pow(repNorm, 1.5) * 700_000, 10_000));

    let nextTransferBudget = baseTransferBudget;
    const bonusCap = tier <= 1 ? 45_000_000 : tier === 2 ? 8_000_000 : tier === 3 ? 2_000_000 : 600_000;
    const minTransfer = tier <= 1 ? 2_000_000 : tier === 2 ? 300_000 : tier === 3 ? 100_000 : 50_000;
    if (club.balanceUsd > 0) {
      const balanceBonus = Math.min(club.balanceUsd * 0.25, bonusCap);
      nextTransferBudget += balanceBonus;
    } else {
      nextTransferBudget = Math.max(minTransfer, baseTransferBudget * 0.45);
    }

    const baseWageBudget =
      tier <= 1
        ? roundToStep(Math.max(450_000, 400_000 + Math.pow(repNorm, 1.85) * 3_200_000), 1_000)
        : tier === 2
          ? roundToStep(Math.max(100_000, 90_000 + Math.pow(repNorm, 1.6) * 450_000), 1_000)
          : tier === 3
            ? roundToStep(Math.max(45_000, 40_000 + Math.pow(repNorm, 1.4) * 140_000), 1_000)
            : roundToStep(Math.max(25_000, 22_000 + Math.pow(repNorm, 1.3) * 65_000), 1_000);

    const headroomMult = club.balanceUsd >= 0 ? (tier <= 1 ? 1.15 : tier === 2 ? 1.08 : 1.06) : 1.02;
    const nextWageBudget = Math.max(
      baseWageBudget,
      roundToStep(committedWages * headroomMult, 1_000),
    );

    club.transferBudgetUsd = Math.max(minTransfer, roundToStep(nextTransferBudget, 25_000));
    club.wageBudgetWeeklyUsd = Math.max(committedWages, nextWageBudget);
  }

  appendLedgerEntries(world, ledgerEntries);
  return { ledgerEntries };
}
