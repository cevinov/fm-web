import { useCallback, useEffect, useState } from 'react';
import type { BoardRequest, BoardRequestType } from '@fm-web/engine';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  DollarSign,
  Landmark,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { apiClient, type BoardHubResponse } from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';
import { formatUsd, getDaysBetweenDates } from '../utils/format.js';

interface RequestCardMeta {
  type: BoardRequestType;
  title: string;
  description: string;
  minConfidence: number;
  isBudget?: boolean;
  facilityKey?: 'training' | 'medical' | 'youth';
  isStadium?: boolean;
}

const REQUEST_CARDS: readonly RequestCardMeta[] = [
  {
    type: 'INCREASE_TRANSFER_BUDGET',
    title: 'Increase Transfer Budget',
    description: 'Reallocate extra cash reserves into your transfer spending pool.',
    minConfidence: 52,
    isBudget: true,
  },
  {
    type: 'INCREASE_WAGE_BUDGET',
    title: 'Increase Wage Budget',
    description: 'Expand weekly wage headroom to retain stars and sign free agents.',
    minConfidence: 52,
    isBudget: true,
  },
  {
    type: 'UPGRADE_TRAINING',
    title: 'Upgrade Training Facilities',
    description: 'Raise training ground quality (Lv 1–20) to boost weekly development.',
    minConfidence: 58,
    facilityKey: 'training',
  },
  {
    type: 'UPGRADE_MEDICAL',
    title: 'Upgrade Medical Facilities',
    description: 'Enhance rehab labs (Lv 1–20) to lower injury risk and speed recovery.',
    minConfidence: 58,
    facilityKey: 'medical',
  },
  {
    type: 'UPGRADE_YOUTH',
    title: 'Upgrade Youth Facilities',
    description: 'Invest in the academy (Lv 1–20) for stronger annual youth intakes.',
    minConfidence: 58,
    facilityKey: 'youth',
  },
  {
    type: 'EXPAND_STADIUM',
    title: 'Expand Stadium',
    description: 'Construct additional seating capacity to increase matchday revenue.',
    minConfidence: 68,
    isStadium: true,
  },
];

function formatRequestType(type: BoardRequestType): string {
  return type
    .split('_')
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(' ');
}

function getConfidenceTone(score: number): { bar: string; text: string } {
  if (score >= 65) return { bar: 'bg-emerald-500', text: 'text-emerald-300' };
  if (score >= 50) return { bar: 'bg-sky-500', text: 'text-sky-300' };
  if (score >= 38) return { bar: 'bg-amber-500', text: 'text-amber-300' };
  return { bar: 'bg-rose-500', text: 'text-rose-300' };
}

function computeProgressPct(req: BoardRequest, currentDate: string): number {
  if (req.status === 'COMPLETED') return 100;
  if (!req.targetDate) return 0;
  const total = Math.max(1, getDaysBetweenDates(req.requestedDate, req.targetDate));
  const elapsed = Math.max(0, getDaysBetweenDates(req.requestedDate, currentDate));
  return Math.max(4, Math.min(99, Math.round((elapsed / total) * 100)));
}

/**
 * Board Hub: Board Confidence gauge, Manager Grade, active Ultimatum countdown,
 * Club Vision & Expectations, FFP snapshot, interactive Board Requests with
 * readiness badges, construction progress bars, and one-shot persuasion reply.
 */
export function BoardPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const refreshDashboard = useGameStore((s) => s.refreshDashboard);

  const [data, setData] = useState<BoardHubResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [rationaleDraft, setRationaleDraft] = useState('');

  const load = useCallback(async () => {
    if (!activeSaveId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getBoardHub(activeSaveId);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load board hub.');
    } finally {
      setLoading(false);
    }
  }, [activeSaveId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmitRequest = async (requestType: BoardRequestType) => {
    if (!activeSaveId) return;
    setBusyKey(`req:${requestType}`);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.createBoardRequest(activeSaveId, {
        requestType,
        rationale: rationaleDraft.trim() || undefined,
      });
      setRationaleDraft('');
      setNotice(
        `${res.approved ? 'Approved' : 'Rejected'}: ${res.request.responseMessage}`,
      );
      await Promise.all([load(), refreshDashboard(activeSaveId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Board request failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePersuade = async (requestId: string) => {
    if (!activeSaveId) return;
    setBusyKey(`persuade:${requestId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.persuadeBoardRequest(activeSaveId, requestId);
      setNotice(
        `${res.approved ? 'Board Persuaded' : 'Persuasion Rejected'}: ${res.request.responseMessage}`,
      );
      await Promise.all([load(), refreshDashboard(activeSaveId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Persuasion attempt failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const confidenceTone = getConfidenceTone(data?.boardConfidence ?? 70);
  const ultimatum = data?.managerState.ultimatum ?? null;

  return (
    <div className="space-y-5">
      {/* Top Banner */}
      <section className="fm-panel rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Landmark className="h-4 w-4 text-emerald-400" />
            <h1 className="text-sm font-bold uppercase tracking-wider text-white">
              Boardroom & Club Vision
            </h1>
          </div>
          {data ? (
            <span
              className={`rounded border px-2 py-0.5 text-[11px] font-bold uppercase ${
                data.managerState.status === 'SACKED'
                  ? 'border-rose-500/50 bg-rose-950/60 text-rose-200'
                  : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              }`}
            >
              {data.managerState.status}
            </span>
          ) : null}
        </div>

        {ultimatum ? (
          <div
            role="alert"
            data-testid="board-ultimatum-banner"
            className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-rose-500/55 bg-rose-950/50 p-3.5 text-xs text-rose-100"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-bold uppercase tracking-wider text-rose-200">
                  Board Ultimatum Active
                </div>
                <p>{ultimatum.description}</p>
              </div>
            </div>
            <div className="fm-tabular flex items-center gap-2">
              <span className="rounded border border-rose-500/45 bg-[#0c121e] px-2 py-1 font-bold">
                Matches {ultimatum.matchesPlayed}/{ultimatum.matchesRequired}
              </span>
              <span className="rounded border border-rose-500/45 bg-[#0c121e] px-2 py-1 font-bold">
                Points {ultimatum.pointsEarned}/{ultimatum.pointsRequired}
              </span>
            </div>
          </div>
        ) : null}

        {data ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Board Confidence Gauge */}
            <div className="rounded-lg border border-[#243045] bg-[#0c121e] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-300">Board Confidence</span>
                <span className={`fm-tabular font-bold ${confidenceTone.text}`}>
                  {Math.round(data.boardConfidence)}%
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#1a2436]">
                <div
                  className={`h-full rounded-full transition-all ${confidenceTone.bar}`}
                  style={{ width: `${Math.max(0, Math.min(100, data.boardConfidence))}%` }}
                />
              </div>
              <div className="fm-tabular text-[11px] text-slate-400">
                Club Balance: <strong className="text-slate-200">{formatUsd(data.club.balanceUsd)}</strong>
              </div>
            </div>

            {/* Manager Grade */}
            <div className="rounded-lg border border-[#243045] bg-[#0c121e] p-3.5 flex items-center justify-between">
              <div className="space-y-0.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Manager Grade
                </div>
                <div className="text-2xl font-bold text-white">
                  Grade {data.managerState.grade}
                </div>
                <div className="fm-tabular text-[11px] text-slate-400">
                  {data.managerState.careerRecord.won}W - {data.managerState.careerRecord.drawn}D -{' '}
                  {data.managerState.careerRecord.lost}L
                </div>
              </div>
              <div className="text-right">
                <div className="fm-tabular text-lg font-bold text-emerald-300">
                  {Math.round(data.managerState.performanceScore)}/100
                </div>
                <div className="text-[10px] text-slate-500">Performance Score</div>
              </div>
            </div>

            {/* FFP Snapshot */}
            <div className="rounded-lg border border-[#243045] bg-[#0c121e] p-3.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-300">FFP Snapshot</span>
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                    data.ffp.status === 'COMPLIANT'
                      ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                      : data.ffp.status === 'AT_RISK'
                        ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                        : 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {data.ffp.status.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="fm-tabular text-[11px] text-slate-400">
                Season Net:{' '}
                <strong className="text-slate-100">{formatUsd(data.ffp.seasonNetUsd)}</strong>
              </div>
              <div className="fm-tabular text-[11px] text-slate-400">
                Allowed Loss Cap:{' '}
                <strong className="text-slate-100">{formatUsd(data.ffp.maxAllowedLossUsd)}</strong>
              </div>
            </div>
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
          Loading board vision and requests...
        </div>
      ) : null}

      {/* Club Vision & Expectations */}
      {data ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="flex items-center gap-2 border-b border-[#243045] bg-[#131b2b] px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-white">
            <TrendingUp className="h-4 w-4 text-sky-400" />
            <span>Season Objectives & Board Expectations</span>
          </div>
          {data.expectations.length === 0 ? (
            <div className="p-4 text-xs text-slate-400">
              No explicit season expectations recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-[#1b2333] text-xs">
              {data.expectations.map((exp) => (
                <div
                  key={exp.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="space-y-0.5">
                    <div className="font-bold text-white">{exp.targetValue}</div>
                    <div className="text-[11px] text-slate-400">
                      {exp.expectationType.replace(/_/g, ' ')} · {exp.importance}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${
                        exp.status === 'ON_TRACK'
                          ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                          : exp.status === 'AT_RISK'
                            ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                            : 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {exp.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* Interactive Board Requests Grid */}
      {data ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
              <Building2 className="h-4 w-4 text-emerald-400" />
              <span>Make a Board Request</span>
            </div>
            <input
              type="text"
              aria-label="Request rationale"
              placeholder="Optional rationale for the Board..."
              value={rationaleDraft}
              onChange={(e) => setRationaleDraft(e.target.value)}
              className="w-full sm:w-72 rounded-md border border-[#243045] bg-[#0c121e] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {REQUEST_CARDS.map((card) => {
              const cost = data.costs[card.type] ?? 0;
              const currentLevel = card.facilityKey ? data.club.facilities[card.facilityKey] : null;
              const isMaxLevel = currentLevel !== null && currentLevel >= 20;
              const activeBuild = data.requests.find(
                (r) => r.requestType === card.type && r.status === 'IN_PROGRESS',
              );
              const lowFunds = !card.isBudget && data.club.balanceUsd < cost;
              const lowConf = data.boardConfidence < card.minConfidence;
              const ffpRisk = data.ffp.status === 'EMBARGO';

              let readinessLabel = 'Ready';
              let readinessClass = 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300';
              if (activeBuild) {
                readinessLabel = 'In Progress';
                readinessClass = 'border-sky-500/45 bg-sky-500/15 text-sky-300';
              } else if (isMaxLevel) {
                readinessLabel = 'Max Level';
                readinessClass = 'border-slate-500/45 bg-slate-500/15 text-slate-300';
              } else if (ffpRisk) {
                readinessLabel = 'FFP Risk';
                readinessClass = 'border-rose-500/45 bg-rose-500/15 text-rose-300';
              } else if (lowFunds) {
                readinessLabel = 'Low Funds';
                readinessClass = 'border-amber-500/45 bg-amber-500/15 text-amber-300';
              } else if (lowConf) {
                readinessLabel = 'Low Confidence';
                readinessClass = 'border-amber-500/45 bg-amber-500/15 text-amber-300';
              }

              const disabled =
                busyKey === `req:${card.type}` ||
                isMaxLevel ||
                Boolean(activeBuild) ||
                data.managerState.status === 'SACKED';

              const progressPct = activeBuild
                ? computeProgressPct(activeBuild, data.currentDate)
                : 0;

              return (
                <div
                  key={card.type}
                  data-testid={`board-request-card-${card.type}`}
                  className="fm-panel rounded-lg p-4 flex flex-col justify-between gap-3 text-xs"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-bold text-white">{card.title}</h3>
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${readinessClass}`}
                      >
                        {readinessLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">{card.description}</p>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#243045] bg-[#0c121e] px-2.5 py-2">
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <DollarSign className="h-3 w-3 text-emerald-400" />
                        <span>{card.isBudget ? 'Est. Allocation' : 'Est. Cost'}</span>
                      </span>
                      <span className="fm-tabular font-bold text-emerald-300">
                        {formatUsd(cost)}
                      </span>
                    </div>

                    {currentLevel !== null ? (
                      <div className="fm-tabular text-[11px] text-slate-400">
                        Current Level: <strong className="text-slate-100">{currentLevel}/20</strong>
                      </div>
                    ) : card.isStadium ? (
                      <div className="fm-tabular text-[11px] text-slate-400">
                        Current Capacity:{' '}
                        <strong className="text-slate-100">
                          {data.club.stadiumCapacity.toLocaleString('en-US')}
                        </strong>
                      </div>
                    ) : null}

                    {activeBuild ? (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-sky-300">
                          <span>Construction Progress</span>
                          <span className="fm-tabular">
                            {progressPct}% · Due {activeBuild.targetDate}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1a2436]">
                          <div
                            className="h-full rounded-full bg-sky-500 transition-all"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      </div>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => void handleSubmitRequest(card.type)}
                    className="w-full rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
                  >
                    {busyKey === `req:${card.type}`
                      ? 'Submitting...'
                      : activeBuild
                        ? 'Construction Active'
                        : 'Submit Request'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Request History Table */}
      {data ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="flex items-center gap-2 border-b border-[#243045] bg-[#131b2b] px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-white">
            <ShieldAlert className="h-4 w-4 text-amber-400" />
            <span>Board Request History ({data.requests.length})</span>
          </div>
          {data.requests.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              No board requests submitted yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="border-b border-[#243045] bg-[#0c121e] text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Request</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Board Response</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1b2333]">
                  {data.requests.map((req) => (
                    <tr key={req.id} className="hover:bg-[#131b2b]/60">
                      <td className="fm-tabular py-2.5 px-3 text-slate-400">{req.requestedDate}</td>
                      <td className="py-2.5 px-3 font-semibold text-white">
                        {formatRequestType(req.requestType)}
                      </td>
                      <td className="fm-tabular py-2.5 px-3 text-right text-slate-200">
                        {formatUsd(req.costUsd || req.amountUsd || 0)}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            req.status === 'APPROVED' || req.status === 'COMPLETED'
                              ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                              : req.status === 'IN_PROGRESS'
                                ? 'border-sky-500/45 bg-sky-500/15 text-sky-300'
                                : 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {req.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-300 max-w-sm">
                        {req.responseMessage}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {req.status === 'REJECTED' && !req.persuaded ? (
                          <button
                            type="button"
                            disabled={busyKey === `persuade:${req.id}`}
                            onClick={() => void handlePersuade(req.id)}
                            className="rounded-md border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                          >
                            {busyKey === `persuade:${req.id}` ? 'Pleading...' : 'Try to Persuade'}
                          </button>
                        ) : req.persuaded ? (
                          <span className="text-[10px] text-slate-500">Persuasion used</span>
                        ) : (
                          <span className="text-[10px] text-slate-600">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
export default BoardPage;