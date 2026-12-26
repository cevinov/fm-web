import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Landmark,
  ShieldAlert,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { FinanceCategory, FfpStatus, ManagerGrade } from '@fm-web/engine';
import { useGameStore } from '../store/gameStore.js';
import { formatUsd, formatWeeklyWageUsd, formatSeasonLabel } from '../utils/format.js';

const INCOME_CATEGORIES: ReadonlyArray<{ key: FinanceCategory; label: string }> = [
  { key: 'MATCHDAY', label: 'Matchday Gate Receipts' },
  { key: 'TV_BROADCAST', label: 'TV & Broadcast' },
  { key: 'SPONSORSHIP', label: 'Sponsorship & Commercial' },
  { key: 'PRIZE_MONEY', label: 'League Prize Money' },
  { key: 'TRANSFER_OUT', label: 'Transfer Sales' },
];

const EXPENSE_CATEGORIES: ReadonlyArray<{ key: FinanceCategory; label: string }> = [
  { key: 'PLAYER_WAGES', label: 'Player Wages' },
  { key: 'STAFF_WAGES', label: 'Staff Wages' },
  { key: 'FACILITIES', label: 'Facilities & Stadium Upkeep' },
  { key: 'TRANSFER_IN', label: 'Transfer Purchases' },
  { key: 'INSTALLMENTS', label: 'Transfer Installments' },
  { key: 'LOAN_FEES', label: 'Loan Fees' },
  { key: 'SIGNING_BONUSES', label: 'Signing Bonuses' },
  { key: 'CONTRACT_BONUSES', label: 'Match & Goal Bonuses' },
  { key: 'TRANSFER_CLAUSES', label: 'Transfer Clauses & Sell-On' },
];

const FFP_BADGE_MAP: Record<
  FfpStatus,
  { label: string; badgeClass: string; panelClass: string }
> = {
  COMPLIANT: {
    label: 'FFP COMPLIANT',
    badgeClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    panelClass: 'border-emerald-500/30 bg-emerald-950/20',
  },
  AT_RISK: {
    label: 'FFP AT RISK',
    badgeClass: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    panelClass: 'border-amber-500/40 bg-amber-950/25',
  },
  EMBARGO: {
    label: 'TRANSFER EMBARGO',
    badgeClass: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
    panelClass: 'border-rose-500/50 bg-rose-950/35',
  },
};

function getGradeClass(grade: ManagerGrade): string {
  switch (grade) {
    case 'A+':
    case 'A':
      return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
    case 'B':
      return 'border-sky-500/40 bg-sky-500/15 text-sky-300';
    case 'C':
      return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
    case 'D':
    case 'F':
      return 'border-rose-500/50 bg-rose-500/20 text-rose-200';
  }
}

/**
 * Full Club Finances hub displaying USD balance/budgets, FFP sustainability status,
 * live Transfer <-> Wage budget slider ($52 <-> $1/wk), Board & Manager Performance card,
 * monthly & season P&L tables, and upcoming installment / clause obligations.
 */
export function FinancesPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const dashboard = useGameStore((s) => s.dashboard);
  const financesSummary = useGameStore((s) => s.financesSummary);
  const financesLoading = useGameStore((s) => s.financesLoading);
  const loadFinances = useGameStore((s) => s.loadFinances);
  const updateBudgetSplit = useGameStore((s) => s.updateBudgetSplit);

  const [sliderTransferUsd, setSliderTransferUsd] = useState<number>(0);
  const [savingBudget, setSavingBudget] = useState(false);

  useEffect(() => {
    if (!activeSaveId) return;
    void loadFinances();
  }, [activeSaveId, loadFinances]);

  useEffect(() => {
    if (financesSummary) {
      setSliderTransferUsd(financesSummary.transferBudgetUsd);
    }
  }, [financesSummary?.transferBudgetUsd]);

  const previewWageBudgetWeeklyUsd = useMemo(() => {
    if (!financesSummary) return 0;
    const pool = financesSummary.totalBudgetPoolUsd;
    const clampedTransfer = Math.max(
      financesSummary.minTransferBudgetUsd,
      Math.min(financesSummary.maxTransferBudgetUsd, sliderTransferUsd),
    );
    return Math.max(0, Math.round((pool - clampedTransfer) / 52));
  }, [financesSummary, sliderTransferUsd]);

  const hasUnsavedSplit =
    financesSummary !== null && sliderTransferUsd !== financesSummary.transferBudgetUsd;

  const handleSaveSplit = async () => {
    if (!financesSummary || savingBudget) return;
    setSavingBudget(true);
    try {
      await updateBudgetSplit(sliderTransferUsd);
    } finally {
      setSavingBudget(false);
    }
  };

  if (financesLoading && !financesSummary) {
    return (
      <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
        Loading club finances &amp; board report...
      </div>
    );
  }

  if (!financesSummary) {
    return (
      <section className="fm-panel rounded-lg p-6 text-center space-y-2">
        <Landmark className="h-6 w-6 text-slate-500 mx-auto" />
        <p className="text-sm font-semibold text-white">Financial report unavailable</p>
        <p className="text-xs text-slate-400">
          Advance a day or refresh to load the latest USD balance, FFP status, and P&amp;L ledger.
        </p>
        <button
          type="button"
          onClick={() => void loadFinances()}
          className="mt-2 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
        >
          Retry
        </button>
      </section>
    );
  }

  const ffp = financesSummary.ffp;
  const ffpStyle = FFP_BADGE_MAP[ffp.status];
  const perf = financesSummary.managerPerformance ?? dashboard?.managerPerformance ?? null;
  const expectation = financesSummary.boardExpectation;
  const wageUsedPct =
    financesSummary.wageBudgetWeeklyUsd > 0
      ? Math.min(
          100,
          Math.round(
            (financesSummary.committedWeeklyWagesUsd / financesSummary.wageBudgetWeeklyUsd) * 100,
          ),
        )
      : 100;

  return (
    <div className="space-y-4">
      {/* Header & FFP Status Strip */}
      <section className="fm-panel rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Landmark className="h-5 w-5 text-emerald-400 shrink-0" />
            <div>
              <h1 className="text-base font-bold uppercase tracking-wider text-white">
                Club Finances &amp; Board Confidence
              </h1>
              <p className="text-xs text-slate-400">
                {financesSummary.clubName} · Season {formatSeasonLabel(financesSummary.seasonYear)} · All figures in USD ($)
              </p>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold ${ffpStyle.badgeClass}`}
          >
            {ffp.status === 'COMPLIANT' ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : ffp.status === 'AT_RISK' ? (
              <AlertTriangle className="h-3.5 w-3.5" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5" />
            )}
            <span>{ffpStyle.label}</span>
          </span>
        </div>

        {/* Top KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-md border border-[#1f293d] bg-[#0c111b] px-3 py-2.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Club Balance</span>
              <Wallet className="h-3.5 w-3.5 text-slate-400" />
            </div>
            <div
              className={`fm-tabular mt-1 text-lg font-bold ${
                financesSummary.balanceUsd < 0 ? 'text-rose-400' : 'text-white'
              }`}
            >
              {formatUsd(financesSummary.balanceUsd)}
            </div>
            <div className="fm-tabular mt-0.5 text-[11px] text-slate-400">
              Season Net:{' '}
              <span
                className={
                  financesSummary.seasonNetUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }
              >
                {formatUsd(financesSummary.seasonNetUsd)}
              </span>
            </div>
          </div>

          <div className="rounded-md border border-[#1f293d] bg-[#0c111b] px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Transfer Budget
            </div>
            <div className="fm-tabular mt-1 text-lg font-bold text-emerald-300">
              {formatUsd(financesSummary.transferBudgetUsd)}
            </div>
            <div className="fm-tabular mt-0.5 text-[11px] text-slate-400">
              Available: {formatUsd(financesSummary.availableTransferBudgetUsd)} · Reserved:{' '}
              {formatUsd(financesSummary.reservedTransferBudgetUsd)}
            </div>
          </div>

          <div className="rounded-md border border-[#1f293d] bg-[#0c111b] px-3 py-2.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Weekly Wage Spend</span>
              <span className="fm-tabular text-slate-400">{wageUsedPct}%</span>
            </div>
            <div className="fm-tabular mt-1 text-lg font-bold text-sky-300">
              {formatWeeklyWageUsd(financesSummary.committedWeeklyWagesUsd)}
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#1a2233]">
              <div
                className={`h-full rounded-full ${
                  wageUsedPct > 95
                    ? 'bg-rose-500'
                    : wageUsedPct > 80
                      ? 'bg-amber-400'
                      : 'bg-sky-400'
                }`}
                style={{ width: `${wageUsedPct}%` }}
              />
            </div>
            <div className="fm-tabular mt-1 text-[11px] text-slate-400">
              Cap: {formatWeeklyWageUsd(financesSummary.wageBudgetWeeklyUsd)}
            </div>
          </div>

          <div className={`rounded-md border px-3 py-2.5 ${ffpStyle.panelClass}`}>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              FFP Sustainability
            </div>
            <div className="fm-tabular mt-1 text-base font-bold text-white">
              Limit: -{formatUsd(ffp.maxAllowedLossUsd)}
            </div>
            <div className="fm-tabular mt-0.5 text-[11px] text-slate-300">
              Wage / Rev: {Math.round(ffp.wageToRevenueRatio * 100)}%
              {ffp.projectedBreachUsd > 0
                ? ` · Breach: ${formatUsd(ffp.projectedBreachUsd)}`
                : ''}
            </div>
          </div>
        </div>

        {/* FFP Alert Message */}
        {ffp.status !== 'COMPLIANT' ? (
          <div
            role="alert"
            className={`rounded-md border px-3.5 py-2 text-xs ${
              ffp.status === 'EMBARGO'
                ? 'border-rose-500/50 bg-rose-950/45 text-rose-200'
                : 'border-amber-500/50 bg-amber-950/45 text-amber-200'
            }`}
          >
            <span className="font-bold mr-1.5">
              {ffp.status === 'EMBARGO' ? 'FFP Embargo Active:' : 'FFP Warning:'}
            </span>
            {ffp.summaryMessage}
          </div>
        ) : null}
      </section>

      {/* Budget Slider + Board & Manager Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Live Transfer <-> Wage Budget Slider */}
        <section className="fm-panel rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-[#1f293d] pb-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-sky-400" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                Transfer ↔ Wage Budget Allocation
              </h2>
            </div>
            <span className="text-[11px] text-slate-400">$52 transfer ↔ $1/wk wage</span>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded border border-[#243045] bg-[#0c111b] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Transfer Budget</div>
              <div className="fm-tabular mt-0.5 text-base font-bold text-emerald-300">
                {formatUsd(sliderTransferUsd)}
              </div>
              <div className="fm-tabular text-[10px] text-slate-500">
                Min: {formatUsd(financesSummary.minTransferBudgetUsd)}
              </div>
            </div>
            <div className="rounded border border-[#243045] bg-[#0c111b] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Weekly Wage Budget</div>
              <div className="fm-tabular mt-0.5 text-base font-bold text-sky-300">
                {formatWeeklyWageUsd(previewWageBudgetWeeklyUsd)}
              </div>
              <div className="fm-tabular text-[10px] text-slate-500">
                Committed: {formatWeeklyWageUsd(financesSummary.committedWeeklyWagesUsd)}
              </div>
            </div>
          </div>

          <div className="space-y-1.5 pt-1">
            <input
              type="range"
              aria-label="Transfer and Wage Budget Slider"
              min={financesSummary.minTransferBudgetUsd}
              max={Math.max(financesSummary.minTransferBudgetUsd, financesSummary.maxTransferBudgetUsd)}
              step={260_000}
              value={Math.max(
                financesSummary.minTransferBudgetUsd,
                Math.min(financesSummary.maxTransferBudgetUsd, sliderTransferUsd),
              )}
              onChange={(e) => setSliderTransferUsd(Number(e.target.value))}
              className="w-full accent-emerald-500 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-slate-500 fm-tabular">
              <span>More Wages ({formatUsd(financesSummary.minTransferBudgetUsd)})</span>
              <span>Pool: {formatUsd(financesSummary.totalBudgetPoolUsd)}</span>
              <span>More Transfers ({formatUsd(financesSummary.maxTransferBudgetUsd)})</span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            {hasUnsavedSplit ? (
              <button
                type="button"
                onClick={() => setSliderTransferUsd(financesSummary.transferBudgetUsd)}
                className="rounded border border-[#2a3854] px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-[#192233]"
              >
                Reset
              </button>
            ) : null}
            <button
              type="button"
              disabled={!hasUnsavedSplit || savingBudget}
              onClick={() => void handleSaveSplit()}
              className="rounded bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {savingBudget ? 'Saving...' : 'Save Budget Split'}
            </button>
          </div>
        </section>

        {/* Board & Manager Performance Card */}
        <section className="fm-panel rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-[#1f293d] pb-2">
            <div className="flex items-center gap-2">
              <Award className="h-4 w-4 text-amber-400" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                Board &amp; Manager Performance
              </h2>
            </div>
            {perf ? (
              <span
                className={`rounded border px-2 py-0.5 text-xs font-bold ${getGradeClass(perf.grade)}`}
              >
                Grade {perf.grade} · {Math.round(perf.performanceScore)}/100
              </span>
            ) : null}
          </div>

          {perf ? (
            <div className="space-y-3 text-xs">
              {/* Confidence Meter */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Board Confidence</span>
                  <span className="fm-tabular font-bold text-white">
                    {Math.round(perf.boardConfidence)}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={Math.round(perf.boardConfidence)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Board Confidence"
                  className="h-2.5 w-full overflow-hidden rounded-full bg-[#1a2233]"
                >
                  <div
                    className={`h-full rounded-full transition-all ${
                      perf.boardConfidence < 30
                        ? 'bg-rose-500'
                        : perf.boardConfidence < 55
                          ? 'bg-amber-400'
                          : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, perf.boardConfidence))}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div className="rounded border border-[#243045] bg-[#0c111b] p-2">
                  <div className="text-[10px] uppercase text-slate-500">Board Target</div>
                  <div className="mt-0.5 font-semibold text-white">
                    {perf.boardTarget || expectation?.targetValue || 'Mid-Table'}
                  </div>
                </div>
                <div className="rounded border border-[#243045] bg-[#0c111b] p-2">
                  <div className="text-[10px] uppercase text-slate-500">League Position</div>
                  <div className="fm-tabular mt-0.5 font-semibold text-white">
                    {perf.currentLeaguePosition !== null ? `#${perf.currentLeaguePosition}` : '—'}
                  </div>
                </div>
                <div className="rounded border border-[#243045] bg-[#0c111b] p-2 col-span-2 sm:col-span-1">
                  <div className="text-[10px] uppercase text-slate-500">Career Record</div>
                  <div className="fm-tabular mt-0.5 font-semibold text-white">
                    {perf.careerRecord.won}W - {perf.careerRecord.drawn}D - {perf.careerRecord.lost}L
                  </div>
                </div>
              </div>

              {perf.lossStreak >= 2 ? (
                <div className="flex items-center gap-2 rounded border border-rose-500/40 bg-rose-950/35 px-3 py-2 text-rose-200">
                  <TrendingDown className="h-4 w-4 shrink-0 text-rose-400" />
                  <span>
                    <strong className="font-bold">{perf.lossStreak}-Match Losing Streak</strong> —
                    Escalating board confidence penalties apply with every additional defeat.
                  </span>
                </div>
              ) : perf.winStreak >= 2 ? (
                <div className="flex items-center gap-2 rounded border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-emerald-200">
                  <TrendingUp className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>
                    <strong className="font-bold">{perf.winStreak}-Match Winning Streak</strong> —
                    The board is pleased with recent momentum.
                  </span>
                </div>
              ) : null}

              {perf.ultimatum ? (
                <div
                  role="alert"
                  className="rounded border border-rose-500/60 bg-rose-950/50 px-3 py-2.5 space-y-1 text-rose-100"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-rose-300">
                      Board Ultimatum Active
                    </span>
                    <span className="fm-tabular text-[11px] font-semibold">
                      {perf.ultimatum.pointsEarned}/{perf.ultimatum.pointsRequired} pts ·{' '}
                      {perf.ultimatum.matchesPlayed}/{perf.ultimatum.matchesRequired} matches
                    </span>
                  </div>
                  <p className="text-xs text-rose-200">{perf.ultimatum.description}</p>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-slate-400">Manager evaluation data is not yet available.</p>
          )}
        </section>
      </div>

      {/* Season P&L Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="fm-panel rounded-lg p-4 space-y-2.5">
          <div className="flex items-center justify-between border-b border-[#1f293d] pb-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
              Season Income
            </h2>
            <span className="fm-tabular text-xs font-bold text-emerald-300">
              {formatUsd(financesSummary.seasonIncomeUsd)}
            </span>
          </div>
          <div className="divide-y divide-[#1a2233] text-xs">
            {INCOME_CATEGORIES.map(({ key, label }) => (
              <div key={key} className="flex items-center justify-between py-1.5">
                <span className="text-slate-300">{label}</span>
                <span className="fm-tabular font-semibold text-white">
                  {formatUsd(financesSummary.categoryTotals[key] ?? 0)}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="fm-panel rounded-lg p-4 space-y-2.5">
          <div className="flex items-center justify-between border-b border-[#1f293d] pb-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-rose-300">
              Season Expenditure
            </h2>
            <span className="fm-tabular text-xs font-bold text-rose-300">
              -{formatUsd(financesSummary.seasonExpenseUsd)}
            </span>
          </div>
          <div className="divide-y divide-[#1a2233] text-xs">
            {EXPENSE_CATEGORIES.map(({ key, label }) => (
              <div key={key} className="flex items-center justify-between py-1.5">
                <span className="text-slate-300">{label}</span>
                <span className="fm-tabular font-semibold text-rose-200">
                  {formatUsd(financesSummary.categoryTotals[key] ?? 0)}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Monthly Cash Flow Table */}
      <section className="fm-panel rounded-lg p-4 space-y-2.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-white border-b border-[#1f293d] pb-2">
          Monthly Cash Flow
        </h2>
        {financesSummary.monthlyBreakdown.length === 0 ? (
          <p className="text-xs text-slate-400">
            No monthly transactions recorded yet. Advance into the season to populate your ledger.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[#1f293d] text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="py-1.5 pr-3">Month</th>
                  <th className="py-1.5 px-3 text-right">Income</th>
                  <th className="py-1.5 px-3 text-right">Expenses</th>
                  <th className="py-1.5 pl-3 text-right">Net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a2233]">
                {financesSummary.monthlyBreakdown.map((row) => (
                  <tr key={row.month} className="hover:bg-[#131a27]">
                    <td className="fm-tabular py-1.5 pr-3 font-medium text-white">{row.month}</td>
                    <td className="fm-tabular py-1.5 px-3 text-right text-emerald-300">
                      {formatUsd(row.incomeUsd)}
                    </td>
                    <td className="fm-tabular py-1.5 px-3 text-right text-rose-300">
                      -{formatUsd(row.expenseUsd)}
                    </td>
                    <td
                      className={`fm-tabular py-1.5 pl-3 text-right font-semibold ${
                        row.netUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {formatUsd(row.netUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Installments & Active Transfer Clauses */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="fm-panel rounded-lg p-4 space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-white border-b border-[#1f293d] pb-2">
            Transfer Installments
          </h2>
          {financesSummary.upcomingInstallmentsOut.length === 0 &&
          financesSummary.upcomingInstallmentsIn.length === 0 ? (
            <p className="text-xs text-slate-400">No active installment schedules.</p>
          ) : (
            <div className="divide-y divide-[#1a2233] text-xs">
              {financesSummary.upcomingInstallmentsOut.map((inst) => (
                <div key={inst.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-semibold text-white">{inst.playerName}</div>
                    <div className="text-[11px] text-slate-400">
                      Payable to {inst.toClubName} · {inst.remainingMonths} mo left (next{' '}
                      {inst.nextDueDate})
                    </div>
                  </div>
                  <span className="fm-tabular font-bold text-rose-300">
                    -{formatUsd(inst.monthlyAmountUsd)}/mo
                  </span>
                </div>
              ))}
              {financesSummary.upcomingInstallmentsIn.map((inst) => (
                <div key={inst.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-semibold text-white">{inst.playerName}</div>
                    <div className="text-[11px] text-slate-400">
                      Receivable from {inst.fromClubName} · {inst.remainingMonths} mo left (next{' '}
                      {inst.nextDueDate})
                    </div>
                  </div>
                  <span className="fm-tabular font-bold text-emerald-300">
                    +{formatUsd(inst.monthlyAmountUsd)}/mo
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="fm-panel rounded-lg p-4 space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-white border-b border-[#1f293d] pb-2">
            Active Transfer Clauses
          </h2>
          {financesSummary.activeClauses.length === 0 ? (
            <p className="text-xs text-slate-400">No active appearance or goal add-on clauses.</p>
          ) : (
            <div className="divide-y divide-[#1a2233] text-xs">
              {financesSummary.activeClauses.map((clause) => {
                const isPayable = clause.fromClubId === financesSummary.clubId;
                return (
                  <div key={clause.id} className="flex items-center justify-between gap-2 py-2">
                    <div>
                      <div className="font-semibold text-white">{clause.playerName}</div>
                      <div className="text-[11px] text-slate-400">
                        {clause.clauseType === 'AFTER_APPEARANCES' ? 'Appearances' : 'Goals'}:{' '}
                        <span className="fm-tabular text-slate-200">
                          {clause.currentProgress}/{clause.threshold}
                        </span>{' '}
                        · {isPayable ? `To ${clause.toClubName}` : `From ${clause.fromClubName}`}
                      </div>
                    </div>
                    <span
                      className={`fm-tabular font-bold ${
                        isPayable ? 'text-rose-300' : 'text-emerald-300'
                      }`}
                    >
                      {isPayable ? '-' : '+'}
                      {formatUsd(clause.payoutUsd)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
export default FinancesPage;
