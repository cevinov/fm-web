import { AlertOctagon, Briefcase, FolderOpen } from 'lucide-react';
import { useGameStore } from '../../store/gameStore.js';
import { formatUsd, formatWeeklyWageUsd } from '../../utils/format.js';

/**
 * Recovery modal displayed when the Board dismisses the user manager.
 * Lets the player immediately take over another eligible club in the same career save
 * or return to the Save Manager to restore a checkpoint / start a new career.
 */
export function SackedModal() {
  const dashboard = useGameStore((s) => s.dashboard);
  const transferActionLoading = useGameStore((s) => s.transferActionLoading);
  const takeManagerJob = useGameStore((s) => s.takeManagerJob);
  const openSaveManager = useGameStore((s) => s.openSaveManager);
  const setActiveTab = useGameStore((s) => s.setActiveTab);

  const perf = dashboard?.managerPerformance;
  if (!perf || perf.status !== 'SACKED') {
    return null;
  }

  const availableClubs = dashboard?.availableTakeoverClubs ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sacked by the Board"
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-rose-500/50 bg-[#0d121c] shadow-2xl"
      >
        {/* Header */}
        <div className="border-b border-rose-500/30 bg-rose-950/40 px-6 py-4 flex items-start gap-3">
          <AlertOctagon className="h-6 w-6 text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-lg font-bold uppercase tracking-wider text-white">
              Sacked by the Board
            </h2>
            <p className="text-xs text-rose-200">
              {perf.sackReason ??
                'The board has lost confidence in your leadership and terminated your contract.'}
            </p>
          </div>
        </div>

        {/* Career Summary */}
        <div className="p-6 space-y-5 text-xs">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-md border border-[#243045] bg-[#0a0e16] p-3 text-center">
              <div className="text-[10px] uppercase text-slate-500">Final Grade</div>
              <div className="mt-1 text-xl font-bold text-rose-300">Grade {perf.grade}</div>
              <div className="fm-tabular text-[11px] text-slate-400">
                Score {Math.round(perf.performanceScore)}/100
              </div>
            </div>
            <div className="rounded-md border border-[#243045] bg-[#0a0e16] p-3 text-center">
              <div className="text-[10px] uppercase text-slate-500">Career Record</div>
              <div className="fm-tabular mt-1 text-base font-bold text-white">
                {perf.careerRecord.won}W - {perf.careerRecord.drawn}D - {perf.careerRecord.lost}L
              </div>
              <div className="fm-tabular text-[11px] text-slate-400">
                {perf.careerRecord.played} matches played
              </div>
            </div>
            <div className="rounded-md border border-[#243045] bg-[#0a0e16] p-3 text-center">
              <div className="text-[10px] uppercase text-slate-500">Goals (F / A)</div>
              <div className="fm-tabular mt-1 text-base font-bold text-white">
                {perf.careerRecord.goalsFor} / {perf.careerRecord.goalsAgainst}
              </div>
              <div className="fm-tabular text-[11px] text-slate-400">
                GD {perf.careerRecord.goalsFor - perf.careerRecord.goalsAgainst >= 0 ? '+' : ''}
                {perf.careerRecord.goalsFor - perf.careerRecord.goalsAgainst}
              </div>
            </div>
          </div>

          {/* Available Clubs to Take Over */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-200">
              <Briefcase className="h-4 w-4 text-emerald-400" />
              <span>Available Clubs Offering a Fresh Start</span>
            </div>

            {availableClubs.length === 0 ? (
              <p className="rounded border border-[#243045] bg-[#0a0e16] p-3 text-slate-400">
                No clubs currently have managerial vacancies. Return to Save Manager to load a
                checkpoint or launch a new career.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {availableClubs.map((club) => (
                  <div
                    key={club.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#243045] bg-[#111827] px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/15 text-[10px] font-bold"
                        style={{ backgroundColor: club.primaryColor, color: club.secondaryColor }}
                      >
                        {club.shortName}
                      </span>
                      <div>
                        <div className="font-bold text-white">{club.name}</div>
                        <div className="fm-tabular text-[11px] text-slate-400">
                          Transfer: {formatUsd(club.transferBudgetUsd)} · Wages:{' '}
                          {formatWeeklyWageUsd(club.wageBudgetWeeklyUsd)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={transferActionLoading}
                      onClick={() => void takeManagerJob(club.id)}
                      className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      Take Over Club
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer Action */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1f293d] pt-3">
            <button
              type="button"
              onClick={() => setActiveTab('jobs')}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500"
            >
              <Briefcase className="h-3.5 w-3.5" />
              <span>Browse Open Jobs</span>
            </button>
            <button
              type="button"
              onClick={openSaveManager}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2c3b57] bg-[#131b2b] px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-[#1a2438]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>Return to Save Manager</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
export default SackedModal;
