import { useCallback, useEffect, useState } from 'react';
import type { JobInterviewQuestion } from '@fm-web/engine';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  History,
  LogOut,
  Send,
  X,
} from 'lucide-react';
import {
  apiClient,
  type EnrichedVacancy,
  type JobInterviewResponse,
  type JobsHubResponse,
  type ReputationMatch,
} from '../api/client.js';
import { ClubBadge } from '../components/common/ClubBadge.js';
import { useGameStore } from '../store/gameStore.js';
import { formatUsd, formatWeeklyWageUsd } from '../utils/format.js';

const MATCH_PILL_CLASSES: Record<ReputationMatch, string> = {
  STRONG: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300',
  STRETCH: 'border-amber-500/45 bg-amber-500/15 text-amber-300',
  LONG_SHOT: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
};

/**
 * Job Market & Career Hub: filterable vacancies across all nations and tiers,
 * Apply -> 3-Question Interview -> Accept Offer workflow, Resign confirmation,
 * and Career History table.
 */
export function JobsPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const refreshDashboard = useGameStore((s) => s.refreshDashboard);
  const completeClubSwitch = useGameStore((s) => s.completeClubSwitch);

  const [data, setData] = useState<JobsHubResponse | null>(null);
  const [nationFilter, setNationFilter] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [interviewState, setInterviewState] = useState<{
    vacancy: EnrichedVacancy;
    questions: JobInterviewQuestion[];
    answers: Record<string, string>;
    result: JobInterviewResponse | null;
  } | null>(null);

  const [resignModalOpen, setResignModalOpen] = useState(false);

  const loadJobs = useCallback(async () => {
    if (!activeSaveId) return;
    setLoading(true);
    setError(null);
    try {
      const parsedTier = tierFilter ? Number.parseInt(tierFilter, 10) : undefined;
      const res = await apiClient.getJobsHub(activeSaveId, {
        nationId: nationFilter || undefined,
        tier: parsedTier && Number.isFinite(parsedTier) ? parsedTier : undefined,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load job market.');
    } finally {
      setLoading(false);
    }
  }, [activeSaveId, nationFilter, tierFilter]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const handleApply = async (vacancyId: string) => {
    if (!activeSaveId) return;
    setBusyId(`apply:${vacancyId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.applyForJob(activeSaveId, vacancyId);
      setInterviewState({
        vacancy: res.vacancy,
        questions: res.questions,
        answers: {},
        result: null,
      });
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not apply for job.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitInterview = async () => {
    if (!activeSaveId || !interviewState) return;
    setBusyId(`interview:${interviewState.vacancy.id}`);
    setError(null);
    try {
      const res = await apiClient.submitJobInterview(
        activeSaveId,
        interviewState.vacancy.id,
        interviewState.answers,
      );
      setInterviewState({
        ...interviewState,
        vacancy: res.vacancy,
        result: res,
      });
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Interview submission failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAcceptOffer = async (vacancyId: string) => {
    if (!activeSaveId) return;
    setBusyId(`accept:${vacancyId}`);
    setError(null);
    try {
      const res = await apiClient.acceptJobOffer(activeSaveId, vacancyId);
      setInterviewState(null);
      await completeClubSwitch(res.club.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not accept job offer.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmResign = async () => {
    if (!activeSaveId) return;
    setBusyId('resign');
    setError(null);
    try {
      await apiClient.resignFromClub(activeSaveId);
      setResignModalOpen(false);
      setNotice('You have resigned from your club. Browse open vacancies below to take your next job.');
      await Promise.all([loadJobs(), refreshDashboard(activeSaveId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resign.');
    } finally {
      setBusyId(null);
    }
  };

  const isUnemployed = data?.managerState.status === 'SACKED';

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="fm-panel rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Briefcase className="h-4 w-4 text-emerald-400" />
            <h1 className="text-sm font-bold uppercase tracking-wider text-white">
              Job Market & Career History
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {data ? (
              <span className="fm-tabular rounded-md border border-[#243045] bg-[#0c121e] px-2.5 py-1.5 text-xs text-slate-300">
                Est. Reputation:{' '}
                <strong className="text-emerald-300">{data.managerReputationEstimate}</strong>
              </span>
            ) : null}

            {data && !isUnemployed ? (
              <button
                type="button"
                onClick={() => setResignModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/45 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Resign from Club</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Filters */}
        {data ? (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-2 text-slate-300">
              <span className="text-[11px] uppercase tracking-wider text-slate-400">Nation</span>
              <select
                aria-label="Filter by nation"
                value={nationFilter}
                onChange={(e) => setNationFilter(e.target.value)}
                className="rounded-md border border-[#243045] bg-[#0c121e] px-2.5 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="">All Nations</option>
                {data.nations.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-2 text-slate-300">
              <span className="text-[11px] uppercase tracking-wider text-slate-400">Tier</span>
              <select
                aria-label="Filter by tier"
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value)}
                className="rounded-md border border-[#243045] bg-[#0c121e] px-2.5 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="">All Tiers</option>
                <option value="1">Tier 1</option>
                <option value="2">Tier 2</option>
                <option value="3">Tier 3</option>
              </select>
            </label>

            <span className="fm-tabular text-[11px] text-slate-400 ml-auto">
              {data.vacancies.length} open vacanc{data.vacancies.length === 1 ? 'y' : 'ies'}
            </span>
          </div>
        ) : null}
      </section>

      {error ? (
        <div className="rounded-md border border-rose-500/45 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="flex items-center gap-2 rounded-md border border-emerald-500/45 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-200">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
          Loading managerial vacancies...
        </div>
      ) : null}

      {/* Vacancies Grid */}
      {data ? (
        data.vacancies.length === 0 ? (
          <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
            No open vacancies match your current nation/tier filters.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {data.vacancies.map((v) => (
              <div
                key={v.id}
                data-testid={`job-vacancy-${v.id}`}
                className="fm-panel rounded-lg p-4 flex flex-col justify-between gap-3 text-xs"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ClubBadge
                        name={v.clubName}
                        shortName={v.clubShortName}
                        primaryColor={v.primaryColor}
                        secondaryColor={v.secondaryColor}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-white">{v.clubName}</div>
                        <div className="truncate text-[11px] text-slate-400">
                          {v.leagueName} · {v.nationName} (T{v.tier})
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${MATCH_PILL_CLASSES[v.reputationMatch]}`}
                    >
                      {v.reputationMatch.replace(/_/g, ' ')}
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-300">{v.reason}</p>

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded border border-[#243045] bg-[#0c121e] px-2.5 py-1.5">
                      <div className="text-[10px] uppercase text-slate-500">Transfer Budget</div>
                      <div className="fm-tabular font-bold text-emerald-300">
                        {formatUsd(v.transferBudgetUsd)}
                      </div>
                    </div>
                    <div className="rounded border border-[#243045] bg-[#0c121e] px-2.5 py-1.5">
                      <div className="text-[10px] uppercase text-slate-500">Wage Budget</div>
                      <div className="fm-tabular font-bold text-slate-100">
                        {formatWeeklyWageUsd(v.wageBudgetWeeklyUsd)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span className="fm-tabular">Posted {v.postedDate}</span>
                    <span className="rounded border border-[#243045] bg-[#0c121e] px-1.5 py-0.5 font-bold uppercase text-slate-300">
                      {v.status}
                    </span>
                  </div>
                </div>

                {v.status === 'OFFERED' ? (
                  <button
                    type="button"
                    disabled={busyId === `accept:${v.id}`}
                    onClick={() => void handleAcceptOffer(v.id)}
                    className="w-full rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {busyId === `accept:${v.id}` ? 'Joining Club...' : 'Accept Job Offer'}
                  </button>
                ) : v.status === 'REJECTED' ? (
                  <div className="rounded border border-rose-500/35 bg-rose-950/30 px-3 py-1.5 text-center text-[11px] font-semibold text-rose-300">
                    Application Rejected
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={v.isCurrentClub || busyId === `apply:${v.id}`}
                    onClick={() => void handleApply(v.id)}
                    className="w-full rounded-md bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
                  >
                    {busyId === `apply:${v.id}`
                      ? 'Opening Interview...'
                      : v.status === 'INTERVIEWING'
                        ? 'Resume Interview'
                        : 'Apply & Interview'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )
      ) : null}

      {/* Career History */}
      {data ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="flex items-center gap-2 border-b border-[#243045] bg-[#131b2b] px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-white">
            <History className="h-4 w-4 text-sky-400" />
            <span>Career History ({data.managerHistory.length})</span>
          </div>
          {data.managerHistory.length === 0 ? (
            <div className="p-5 text-center text-xs text-slate-400">
              No previous managerial spells recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="border-b border-[#243045] bg-[#0c121e] text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-2.5 px-3">Club</th>
                    <th className="py-2.5 px-3">Period</th>
                    <th className="py-2.5 px-3">Outcome</th>
                    <th className="py-2.5 px-3 text-right">P / W / D / L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1b2333]">
                  {data.managerHistory.map((h) => (
                    <tr key={h.id} className="hover:bg-[#131b2b]/60">
                      <td className="py-2.5 px-3 font-semibold text-white">{h.clubName}</td>
                      <td className="fm-tabular py-2.5 px-3 text-slate-300">
                        {h.startDate} → {h.endDate ?? 'Present'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="rounded border border-[#243045] bg-[#0c121e] px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-300">
                          {h.reason}
                        </span>
                      </td>
                      <td className="fm-tabular py-2.5 px-3 text-right text-slate-200">
                        {h.played} / {h.won} / {h.drawn} / {h.lost}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {/* 3-Question Interview Modal */}
      {interviewState ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Job Interview · ${interviewState.vacancy.clubName}`}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-[#243045] bg-[#0c121e] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#243045] bg-[#131b2b] px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <ClubBadge
                  name={interviewState.vacancy.clubName}
                  shortName={interviewState.vacancy.clubShortName}
                  primaryColor={interviewState.vacancy.primaryColor}
                  secondaryColor={interviewState.vacancy.secondaryColor}
                  size="sm"
                />
                <div>
                  <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                    Board Interview · {interviewState.vacancy.clubName}
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    {interviewState.vacancy.leagueName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close interview modal"
                onClick={() => setInterviewState(null)}
                className="rounded p-1 text-slate-400 hover:bg-[#1f293d] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {interviewState.result ? (
                <div
                  data-testid="job-interview-result"
                  className="space-y-4 rounded-lg border border-[#243045] bg-[#131b2b] p-4"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-sm font-bold uppercase ${
                        interviewState.result.passed ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {interviewState.result.passed ? 'Job Offer Received!' : 'Interview Unsuccessful'}
                    </span>
                    <span className="fm-tabular rounded border border-[#243045] bg-[#0c121e] px-2 py-0.5 font-bold text-white">
                      Score {interviewState.result.score}/100
                    </span>
                  </div>
                  <p className="text-sm text-slate-200">{interviewState.result.feedback}</p>
                  <div className="flex justify-end gap-2 pt-2 border-t border-[#243045]">
                    <button
                      type="button"
                      onClick={() => setInterviewState(null)}
                      className="rounded-md border border-[#243045] bg-[#0c121e] px-3.5 py-1.5 font-semibold text-slate-300 hover:bg-[#1a2436]"
                    >
                      Close
                    </button>
                    {interviewState.result.passed ? (
                      <button
                        type="button"
                        disabled={busyId === `accept:${interviewState.vacancy.id}`}
                        onClick={() => void handleAcceptOffer(interviewState.vacancy.id)}
                        className="rounded-md bg-emerald-600 px-4 py-1.5 font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        Accept Offer
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <>
                  {interviewState.questions.map((q, idx) => (
                    <section
                      key={q.id}
                      className="rounded-lg border border-[#243045] bg-[#131b2b] p-4 space-y-2"
                    >
                      <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                        Q{idx + 1} · {q.topic}
                      </div>
                      <p className="text-sm font-semibold text-white">{q.prompt}</p>
                      <div className="space-y-1.5">
                        {q.options.map((opt) => {
                          const selected = interviewState.answers[q.id] === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                setInterviewState({
                                  ...interviewState,
                                  answers: { ...interviewState.answers, [q.id]: opt.id },
                                })
                              }
                              className={`w-full rounded-md border px-3 py-2 text-left transition-colors ${
                                selected
                                  ? 'border-emerald-500/70 bg-emerald-950/30 text-white'
                                  : 'border-[#243045] bg-[#0c121e] text-slate-300 hover:border-[#364866] hover:text-white'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium">{opt.label}</span>
                                <span className="rounded border border-[#243045] bg-[#131b2b] px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-400">
                                  {opt.style}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))}

                  <div className="flex items-center justify-end gap-2 border-t border-[#243045] pt-3">
                    <button
                      type="button"
                      onClick={() => setInterviewState(null)}
                      className="rounded-md border border-[#243045] bg-[#131b2b] px-3.5 py-1.5 font-semibold text-slate-300 hover:bg-[#1a2436]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={
                        busyId === `interview:${interviewState.vacancy.id}` ||
                        interviewState.questions.some((q) => !interviewState.answers[q.id])
                      }
                      onClick={() => void handleSubmitInterview()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-1.5 font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Submit Interview</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Resign Confirmation Modal */}
      {resignModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm Resignation"
            className="w-full max-w-md rounded-xl border border-rose-500/45 bg-[#0c121e] shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-5 w-5 text-rose-400 shrink-0" />
              <div className="space-y-1">
                <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                  Resign from Club?
                </h2>
                <p className="text-slate-300 leading-relaxed">
                  You will step down immediately and enter the Job Market to apply for open roles.
                  This action is recorded in your career history.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#243045] pt-3">
              <button
                type="button"
                onClick={() => setResignModalOpen(false)}
                className="rounded-md border border-[#243045] bg-[#131b2b] px-3.5 py-1.5 font-semibold text-slate-300 hover:bg-[#1a2436]"
              >
                Stay at Club
              </button>
              <button
                type="button"
                disabled={busyId === 'resign'}
                onClick={() => void handleConfirmResign()}
                className="rounded-md bg-rose-600 px-4 py-1.5 font-bold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {busyId === 'resign' ? 'Resigning...' : 'Confirm Resign'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
export default JobsPage;