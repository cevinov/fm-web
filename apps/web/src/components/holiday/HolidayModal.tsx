import { useState } from 'react';
import type { HolidayModeType, HolidayStopReason } from '@fm-web/engine';
import { AlertCircle, Calendar, CheckCircle2, Palmtree, X } from 'lucide-react';
import { apiClient, type HolidayResponse } from '../../api/client.js';

export interface HolidayModalProps {
  saveId: string;
  currentDate: string;
  onClose: () => void;
  onCompleted: (result: HolidayResponse) => void | Promise<void>;
}

const DURATION_OPTIONS: Array<{
  mode: HolidayModeType;
  label: string;
  description: string;
}> = [
  {
    mode: 'NEXT_MATCH',
    label: 'Next Match',
    description: 'Fast-forward straight to your club’s next matchday.',
  },
  {
    mode: '1_WEEK',
    label: '1 Week',
    description: 'Advance 7 calendar days with the Assistant Manager in charge.',
  },
  {
    mode: '1_MONTH',
    label: '1 Month',
    description: 'Advance 30 calendar days across league, cup, and European fixtures.',
  },
  {
    mode: 'END_OF_SEASON',
    label: 'End of Season',
    description: 'Simulate through the remainder of the current campaign.',
  },
  {
    mode: 'UNTIL_DATE',
    label: 'Until Date',
    description: 'Pick an exact calendar date to return to the dugout.',
  },
];

function formatStopReason(reason: HolidayStopReason): string {
  switch (reason) {
    case 'TARGET_REACHED':
      return 'Target Date Reached';
    case 'NEXT_MATCH':
      return 'Next Matchday Arrived';
    case 'SEASON_COMPLETE':
      return 'Season Complete';
    case 'TRANSFER_OFFER':
      return 'Incoming Transfer Offer';
    case 'CRITICAL_INJURY':
      return 'Critical Squad Injury';
    case 'ULTIMATUM_OR_SACKED':
      return 'Board Ultimatum / Dismissal';
    case 'MAX_DAYS_CAP':
      return 'Simulation Cap Reached';
  }
}

/**
 * Holiday Mode modal letting the manager delegate matches to the Assistant Manager,
 * configure duration & safety stop triggers, and review a post-holiday summary.
 */
export function HolidayModal({
  saveId,
  currentDate,
  onClose,
  onCompleted,
}: HolidayModalProps) {
  const [mode, setMode] = useState<HolidayModeType>('1_WEEK');
  const [untilDate, setUntilDate] = useState<string>(currentDate);
  const [stopOnTransferOffer, setStopOnTransferOffer] = useState(false);
  const [stopOnCriticalInjury, setStopOnCriticalInjury] = useState(false);
  const [stopOnUltimatumOrSacked, setStopOnUltimatumOrSacked] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [returning, setReturning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<HolidayResponse | null>(null);

  const handleStartHoliday = async () => {
    if (mode === 'UNTIL_DATE' && !untilDate) {
      setError('Select a target return date.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result = await apiClient.goOnHoliday(saveId, {
        mode,
        ...(mode === 'UNTIL_DATE' ? { untilDate } : {}),
        stopOnTransferOffer,
        stopOnCriticalInjury,
        stopOnUltimatumOrSacked,
      });
      setSummary(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Holiday simulation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReturnToClub = async () => {
    if (!summary) {
      onClose();
      return;
    }
    setReturning(true);
    try {
      await onCompleted(summary);
    } finally {
      setReturning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="holiday-modal-title"
      data-testid="holiday-modal"
    >
      <div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#161b22] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-white/10 bg-[#0d1117] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Palmtree className="h-4 w-4 text-emerald-400" />
            <h2
              id="holiday-modal-title"
              className="text-sm font-bold uppercase tracking-wider text-white"
            >
              Go on Holiday
            </h2>
          </div>
          {!submitting && !summary ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close holiday modal"
              className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        <div className="p-5 space-y-4">
          {summary ? (
            <div className="space-y-4" data-testid="holiday-summary">
              <div className="flex items-center gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-950/35 px-3.5 py-2.5 text-xs text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <div>
                  <div className="font-bold text-white">Holiday Complete</div>
                  <div className="text-emerald-200/85">
                    Your Assistant Manager has handed control back to you.
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="rounded-lg border border-white/10 bg-[#0d1117] p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Days Advanced
                  </div>
                  <div className="fm-tabular mt-1 text-lg font-extrabold text-white">
                    {summary.daysAdvanced}
                  </div>
                </div>
                <div className="rounded-lg border border-white/10 bg-[#0d1117] p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Matches Played
                  </div>
                  <div className="fm-tabular mt-1 text-lg font-extrabold text-white">
                    {summary.matchesPlayed}
                  </div>
                </div>
                <div className="col-span-2 sm:col-span-1 rounded-lg border border-white/10 bg-[#0d1117] p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    W-D-L Record
                  </div>
                  <div className="fm-tabular mt-1 text-lg font-extrabold text-emerald-300">
                    {summary.won}-{summary.drawn}-{summary.lost}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-white/10 bg-[#0d1117] p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Stopped Reason</span>
                  <span className="rounded bg-white/10 px-2 py-0.5 font-semibold text-white">
                    {formatStopReason(summary.stoppedReason)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Current Date</span>
                  <span className="fm-tabular font-bold text-emerald-300">
                    {summary.currentDate}
                  </span>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => void handleReturnToClub()}
                  disabled={returning}
                  className="inline-flex items-center gap-2 rounded-md border border-emerald-400/50 bg-emerald-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <span>{returning ? 'Refreshing Club...' : 'Return to Club'}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="text-xs text-slate-300">
                Delegate matchday duties to your Assistant Manager and fast-forward from{' '}
                <strong className="fm-tabular text-white">{currentDate}</strong>.
              </p>

              {/* Duration Options */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Holiday Duration
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {DURATION_OPTIONS.map((opt) => {
                    const selected = mode === opt.mode;
                    return (
                      <button
                        key={opt.mode}
                        type="button"
                        data-testid={`holiday-mode-${opt.mode}`}
                        aria-pressed={selected}
                        disabled={submitting}
                        onClick={() => setMode(opt.mode)}
                        className={`rounded-lg border p-2.5 text-left transition-colors ${
                          selected
                            ? 'border-emerald-500 bg-emerald-500/15 text-white'
                            : 'border-white/10 bg-[#0d1117] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <div className="text-xs font-bold">{opt.label}</div>
                        <div className="mt-0.5 text-[10px] text-slate-400">{opt.description}</div>
                      </button>
                    );
                  })}
                </div>

                {mode === 'UNTIL_DATE' ? (
                  <div className="pt-1">
                    <label
                      htmlFor="holiday-until-date"
                      className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-slate-300"
                    >
                      <Calendar className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Return Date</span>
                    </label>
                    <input
                      id="holiday-until-date"
                      type="date"
                      min={currentDate}
                      value={untilDate}
                      onChange={(e) => setUntilDate(e.target.value)}
                      disabled={submitting}
                      className="fm-tabular w-full rounded-md border border-white/15 bg-[#0d1117] px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                ) : null}
              </div>

              {/* Stop Conditions */}
              <div className="space-y-2 rounded-lg border border-white/10 bg-[#0d1117] p-3.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Interrupt Conditions
                </div>
                <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={stopOnTransferOffer}
                    onChange={(e) => setStopOnTransferOffer(e.target.checked)}
                    disabled={submitting}
                    className="rounded border-white/20 bg-[#161b22] text-emerald-500 focus:ring-emerald-500"
                  />
                  <span>Stop on incoming transfer offer</span>
                </label>
                <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={stopOnCriticalInjury}
                    onChange={(e) => setStopOnCriticalInjury(e.target.checked)}
                    disabled={submitting}
                    className="rounded border-white/20 bg-[#161b22] text-emerald-500 focus:ring-emerald-500"
                  />
                  <span>Stop on critical injury</span>
                </label>
                <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={stopOnUltimatumOrSacked}
                    onChange={(e) => setStopOnUltimatumOrSacked(e.target.checked)}
                    disabled={submitting}
                    className="rounded border-white/20 bg-[#161b22] text-emerald-500 focus:ring-emerald-500"
                  />
                  <span>Stop on board ultimatum or sacking</span>
                </label>
              </div>

              {error ? (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-md border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  <span>{error}</span>
                </div>
              ) : null}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={submitting}
                  className="rounded-md border border-white/15 bg-[#0d1117] px-3.5 py-2 text-xs font-semibold text-slate-300 hover:text-white disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleStartHoliday()}
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-md border border-emerald-400/50 bg-emerald-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Palmtree className="h-3.5 w-3.5" />
                  <span>{submitting ? 'Simulating Holiday...' : 'Go on Holiday'}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
