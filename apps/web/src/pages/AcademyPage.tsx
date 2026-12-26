import { useCallback, useEffect, useState } from 'react';
import type { YouthIntakeDecision } from '@fm-web/engine';
import { ArrowUpCircle, GraduationCap, Sparkles, UserMinus } from 'lucide-react';
import { apiClient, type AcademyHubResponse } from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';
import { formatWeeklyWageUsd } from '../utils/format.js';

type AcademySubTab = 'squad' | 'league' | 'intake';

/**
 * Youth Academy Hub: U21 Reserve Squad promote/demote management, U21 simulated
 * league standings & fixtures, and annual March 15 Youth Intake decision cards.
 */
export function AcademyPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const refreshDashboard = useGameStore((s) => s.refreshDashboard);
  const loadSquad = useGameStore((s) => s.loadSquad);
  const selectPlayer = useGameStore((s) => s.selectPlayer);
  const setActiveTab = useGameStore((s) => s.setActiveTab);

  const [tab, setTab] = useState<AcademySubTab>('squad');
  const [data, setData] = useState<AcademyHubResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeSaveId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getAcademyHub(activeSaveId);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load youth academy.');
    } finally {
      setLoading(false);
    }
  }, [activeSaveId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTier = async (playerId: string, tier: 'FIRST_TEAM' | 'U21') => {
    if (!activeSaveId) return;
    setError(null);
    try {
      await apiClient.setPlayerSquadTier(activeSaveId, playerId, tier);
      setNotice(
        tier === 'FIRST_TEAM'
          ? 'Player promoted to First Team.'
          : 'Player moved to U21 Reserve Squad.',
      );
      await load();
      await loadSquad();
      await refreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update squad tier.');
    }
  };

  const handleIntake = async (intakeId: string, decision: YouthIntakeDecision) => {
    if (!activeSaveId) return;
    setError(null);
    try {
      await apiClient.decideYouthIntake(activeSaveId, intakeId, decision);
      setNotice(
        decision === 'SIGN_U21'
          ? 'Signed youth prospect to U21 contract.'
          : decision === 'PROMOTE'
            ? 'Promoted youth prospect straight to First Team!'
            : 'Youth prospect released.',
      );
      await load();
      await loadSquad();
      await refreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process intake decision.');
    }
  };

  return (
    <div className="space-y-5">
      <section className="fm-panel rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <GraduationCap className="h-4 w-4 text-sky-400" />
          <h1 className="text-sm font-bold uppercase tracking-wider text-white">Youth Academy</h1>
          {data ? (
            <span className="fm-tabular rounded bg-[#182235] px-2 py-0.5 text-[11px] text-slate-300">
              Youth {data.facilities.youth}/20 · Recruit {data.facilities.youthRecruitment}/20
            </span>
          ) : null}
        </div>
        <div className="inline-flex rounded-md border border-[#27354d] bg-[#0b0f17] p-0.5 text-xs">
          {(
            [
              ['squad', `U21 Squad (${data?.u21Squad.length ?? 0})`],
              ['league', 'U21 League'],
              ['intake', `Youth Intake (${data?.pendingIntakeCount ?? 0})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded px-3 py-1 font-semibold transition-colors ${
                tab === id ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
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
          Loading youth academy...
        </div>
      ) : null}

      {data && tab === 'squad' ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="border-b border-[#243045] bg-[#0d121c] px-4 py-2.5 text-xs font-bold uppercase text-white">
            U21 Reserve Prospects ({data.u21Squad.length})
          </div>
          {data.u21Squad.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No players currently in the U21 reserve squad.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="border-b border-[#243045] bg-[#0c111b] text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-2 px-3">Player</th>
                    <th className="py-2 px-2">Pos</th>
                    <th className="py-2 px-2 text-center">Age</th>
                    <th className="py-2 px-2 text-center">CA / PA</th>
                    <th className="py-2 px-2 text-center">Apps / Avg</th>
                    <th className="py-2 px-3 text-right">Wage</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1b2333]">
                  {data.u21Squad.map((p) => (
                    <tr key={p.id} className="hover:bg-[#141c2b]">
                      <td
                        className="py-2 px-3 font-semibold text-white cursor-pointer hover:text-sky-300"
                        onClick={() => {
                          setActiveTab('squad');
                          void selectPlayer(p.id);
                        }}
                      >
                        {p.name}
                      </td>
                      <td className="py-2 px-2 text-slate-300">{p.primaryPosition}</td>
                      <td className="fm-tabular py-2 px-2 text-center text-slate-300">{p.age}</td>
                      <td className="fm-tabular py-2 px-2 text-center text-emerald-300">
                        {p.hidden.ca} / {p.hidden.pa}
                      </td>
                      <td className="fm-tabular py-2 px-2 text-center text-slate-300">
                        {p.seasonStats.appearances} /{' '}
                        {p.seasonStats.avgRating > 0 ? p.seasonStats.avgRating.toFixed(2) : '—'}
                      </td>
                      <td className="fm-tabular py-2 px-3 text-right text-slate-300">
                        {formatWeeklyWageUsd(p.wageWeeklyUsd)}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => void handleTier(p.id, 'FIRST_TEAM')}
                          className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                        >
                          <ArrowUpCircle className="h-3.5 w-3.5" />
                          Promote
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {data && tab === 'league' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <section className="lg:col-span-7 fm-panel rounded-lg overflow-hidden">
            <div className="border-b border-[#243045] bg-[#0d121c] px-4 py-2.5 text-xs font-bold uppercase text-white">
              U21 Division Standings
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="border-b border-[#243045] bg-[#0c111b] text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-2 px-3">#</th>
                    <th className="py-2 px-2">Club</th>
                    <th className="py-2 px-2 text-right">P</th>
                    <th className="py-2 px-2 text-right">GD</th>
                    <th className="py-2 px-3 text-right">PTS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1b2333]">
                  {data.u21Table.map((row) => (
                    <tr
                      key={row.clubId}
                      className={row.clubId === data.clubId ? 'bg-sky-500/15' : ''}
                    >
                      <td className="fm-tabular py-1.5 px-3 text-slate-400">{row.position}</td>
                      <td className="py-1.5 px-2 font-medium text-white">
                        {row.clubName ?? row.clubId}
                      </td>
                      <td className="fm-tabular py-1.5 px-2 text-right text-slate-300">
                        {row.played}
                      </td>
                      <td className="fm-tabular py-1.5 px-2 text-right text-slate-300">
                        {row.goalDifference}
                      </td>
                      <td className="fm-tabular py-1.5 px-3 text-right font-bold text-white">
                        {row.points}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="lg:col-span-5 fm-panel rounded-lg overflow-hidden">
            <div className="border-b border-[#243045] bg-[#0d121c] px-4 py-2.5 text-xs font-bold uppercase text-white">
              My U21 Fixtures ({data.u21Fixtures.length})
            </div>
            <div className="max-h-[480px] overflow-y-auto divide-y divide-[#1b2333] text-xs">
              {data.u21Fixtures.map((fx) => (
                <div key={fx.id} className="px-3.5 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0 truncate">
                    <div className="text-[10px] text-slate-500 fm-tabular">
                      R{fx.round} · {fx.date}
                    </div>
                    <div className="truncate text-slate-200">
                      {fx.homeClubName} vs {fx.awayClubName}
                    </div>
                  </div>
                  <span className="fm-tabular shrink-0 rounded bg-[#141c2b] border border-[#243045] px-2 py-0.5 font-bold text-white">
                    {fx.status === 'PLAYED' ? `${fx.homeGoals}-${fx.awayGoals}` : 'vs'}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : null}

      {data && tab === 'intake' ? (
        <section className="space-y-3">
          {data.youthIntakes.length === 0 ? (
            <div className="fm-panel rounded-lg p-6 text-center text-xs text-slate-400">
              No youth intake candidates yet. Annual Youth Intakes arrive every March 15!
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {data.youthIntakes.map((cand) => (
                <div key={cand.id} className="fm-panel rounded-lg p-4 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-white flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                        <span>{cand.player.name}</span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {cand.player.primaryPosition} · Age {cand.player.age} ·{' '}
                        {cand.player.nationality}
                      </div>
                    </div>
                    <span className="fm-tabular rounded bg-[#182235] px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                      {cand.player.hidden.ca} / {cand.player.hidden.pa}
                    </span>
                  </div>
                  <div className="fm-tabular text-[11px] text-slate-400">
                    Intake {cand.intakeDate} · Youth Wage:{' '}
                    {formatWeeklyWageUsd(cand.player.wageWeeklyUsd)}
                  </div>
                  {cand.status === 'PENDING' ? (
                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleIntake(cand.id, 'SIGN_U21')}
                        className="flex-1 rounded bg-sky-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
                      >
                        Sign U21
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleIntake(cand.id, 'PROMOTE')}
                        className="flex-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                      >
                        Promote
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleIntake(cand.id, 'RELEASE')}
                        className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-rose-200 hover:bg-rose-500/25"
                        title="Release candidate"
                      >
                        <UserMinus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="text-[11px] font-semibold uppercase text-slate-400">
                      Status: {cand.status.replace(/_/g, ' ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
