import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, HeartPulse, Stethoscope } from 'lucide-react';
import { apiClient, type MedicalHubResponse } from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';

function getRiskBadge(level: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL'): string {
  switch (level) {
    case 'CRITICAL':
      return 'border-rose-500/60 bg-rose-950/70 text-rose-200';
    case 'HIGH':
      return 'border-orange-500/50 bg-orange-950/60 text-orange-200';
    case 'MODERATE':
      return 'border-amber-500/45 bg-amber-950/50 text-amber-200';
    default:
      return 'border-emerald-500/40 bg-emerald-950/40 text-emerald-300';
  }
}

/**
 * Medical Centre: Squad injury risk board, active injury rehab tracker,
 * Rest Days, Light Rehab, and Play-Through-Knock override (2.5x re-injury risk warning).
 */
export function MedicalPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const refreshDashboard = useGameStore((s) => s.refreshDashboard);

  const [data, setData] = useState<MedicalHubResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeSaveId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getMedicalHub(activeSaveId);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load medical centre.');
    } finally {
      setLoading(false);
    }
  }, [activeSaveId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAction = async (
    playerId: string,
    action: 'REST_DAYS' | 'LIGHT_REHAB' | 'CLEAR_KNOCK_OVERRIDE',
    opts?: { days?: number; enabled?: boolean },
  ) => {
    if (!activeSaveId || !data) return;
    setError(null);
    try {
      const res = await apiClient.applyMedicalAction(activeSaveId, playerId, {
        action,
        ...opts,
      });
      setData({
        ...data,
        players: data.players.map((p) => (p.playerId === playerId ? res.report : p)),
      });
      setNotice(
        action === 'REST_DAYS'
          ? `Assigned ${opts?.days ?? 3} rest day(s) to ${res.report.playerName}.`
          : action === 'LIGHT_REHAB'
            ? `Light rehab ${res.report.lightRehab ? 'enabled' : 'disabled'} for ${res.report.playerName}.`
            : `Play-through-knock ${res.report.playThroughKnock ? 'enabled (2.5× re-injury risk!)' : 'cleared'} for ${res.report.playerName}.`,
      );
      await refreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Medical action failed.');
    }
  };

  return (
    <div className="space-y-5">
      <section className="fm-panel rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Stethoscope className="h-4 w-4 text-rose-400" />
            <h1 className="text-sm font-bold uppercase tracking-wider text-white">
              Medical Centre
            </h1>
          </div>
          {data ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="fm-tabular rounded border border-[#243045] bg-[#0c111b] px-2.5 py-1 text-slate-300">
                Facilities {data.medicalFacility}/20
              </span>
              <span className="fm-tabular rounded border border-[#243045] bg-[#0c111b] px-2.5 py-1 text-slate-300">
                Recovery {data.recoveryMultiplier.toFixed(2)}×
              </span>
              <span className="fm-tabular rounded border border-rose-500/40 bg-rose-950/50 px-2.5 py-1 font-semibold text-rose-200">
                {data.injuredCount} Injured · {data.criticalCount} Critical
              </span>
            </div>
          ) : null}
        </div>
      </section>

      {error ? (
        <div className="rounded-md border border-rose-500/45 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-md border border-emerald-500/45 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-200">
          {notice}
        </div>
      ) : null}

      {loading && !data ? (
        <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
          Loading medical risk reports...
        </div>
      ) : null}

      {data ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="border-b border-[#243045] bg-[#0d121c] text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-2.5 px-3">Player</th>
                  <th className="py-2.5 px-2 text-center">Risk</th>
                  <th className="py-2.5 px-2 text-center">Cond / Fat</th>
                  <th className="py-2.5 px-3">Status & Factors</th>
                  <th className="py-2.5 px-3 text-right">Medical Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1b2333]">
                {data.players.map((p) => (
                  <tr key={p.playerId} className="hover:bg-[#141c2b]">
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-white">{p.playerName}</div>
                      <div className="text-[10px] text-slate-400">
                        {p.primaryPosition} · Age {p.age}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      <span
                        className={`fm-tabular inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${getRiskBadge(p.riskLevel)}`}
                      >
                        {p.riskLevel === 'CRITICAL' ? (
                          <AlertTriangle className="h-3 w-3" />
                        ) : (
                          <HeartPulse className="h-3 w-3" />
                        )}
                        {p.riskLevel} ({p.riskScore})
                      </span>
                    </td>
                    <td className="fm-tabular py-2.5 px-2 text-center text-slate-300">
                      {Math.round(p.condition)}% / {Math.round(p.fatigue)}%
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-slate-300">
                      {p.injuryDaysRemaining > 0 ? (
                        <div className="font-semibold text-rose-300">
                          Out {p.injuryDaysRemaining}d ({p.injuryType ?? 'Injury'})
                        </div>
                      ) : null}
                      {p.restDaysRemaining > 0 ? (
                        <div className="text-sky-300">Resting ({p.restDaysRemaining}d left)</div>
                      ) : null}
                      {p.riskFactors.length > 0 ? (
                        <div className="text-slate-400">{p.riskFactors.join(' · ')}</div>
                      ) : (
                        <span className="text-emerald-400">Fit & ready</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void handleAction(p.playerId, 'REST_DAYS', { days: 3 })}
                        className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/25"
                      >
                        Rest 3d
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleAction(p.playerId, 'LIGHT_REHAB', { enabled: !p.lightRehab })
                        }
                        className={`rounded border px-2 py-1 text-[10px] font-semibold ${
                          p.lightRehab
                            ? 'border-emerald-500 bg-emerald-500/25 text-emerald-100'
                            : 'border-[#2b3952] bg-[#141c2b] text-slate-300 hover:bg-[#1c273b]'
                        }`}
                      >
                        {p.lightRehab ? 'Rehab ON' : 'Light Rehab'}
                      </button>
                      {p.knockSeverity === 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            void handleAction(p.playerId, 'CLEAR_KNOCK_OVERRIDE', {
                              enabled: !p.playThroughKnock,
                            })
                          }
                          className={`rounded border px-2 py-1 text-[10px] font-bold ${
                            p.playThroughKnock
                              ? 'border-rose-500 bg-rose-600/35 text-rose-100'
                              : 'border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          }`}
                        >
                          {p.playThroughKnock ? 'Knock Risk 2.5× ON' : 'Play w/ Knock'}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
