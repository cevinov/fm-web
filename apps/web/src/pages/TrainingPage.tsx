import { useCallback, useEffect, useState } from 'react';
import {
  POSITION_CODES,
  type PlayerFocusArea,
  type PositionCode,
  type TrainingFocus,
  type TrainingIntensity,
} from '@fm-web/engine';
import { Dumbbell, Star, TrendingDown, TrendingUp } from 'lucide-react';
import { apiClient, type TrainingHubResponse } from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';

type TrainingSubTab = 'team' | 'individual' | 'log';

const TEAM_FOCUS_OPTIONS: ReadonlyArray<{ id: TrainingFocus; label: string }> = [
  { id: 'BALANCED', label: 'Balanced' },
  { id: 'ATTACKING', label: 'Attacking' },
  { id: 'DEFENDING', label: 'Defending' },
  { id: 'POSSESSION', label: 'Possession' },
  { id: 'PHYSICAL', label: 'Physical' },
  { id: 'MATCH_PREP', label: 'Match Prep' },
];

const INDIVIDUAL_FOCUS_OPTIONS: ReadonlyArray<{ id: PlayerFocusArea; label: string }> = [
  { id: 'NONE', label: 'None (Team Focus)' },
  { id: 'FINISHING_ATTACK', label: 'Finishing & Attack' },
  { id: 'PASSING_VISION', label: 'Passing & Vision' },
  { id: 'DEFENDING_TACKLING', label: 'Defending & Tackling' },
  { id: 'PHYSICAL_PACE', label: 'Physical & Pace' },
  { id: 'GK_SHOT_STOPPING', label: 'GK Shot Stopping' },
  { id: 'MENTAL_COMPOSURE', label: 'Mental & Composure' },
  { id: 'POSITION_RETRAIN', label: 'Position Retrain' },
];

/**
 * Training Hub: Team weekly focus & intensity, coaching matrix summary,
 * individual player focus / position retraining, and development log deltas.
 */
export function TrainingPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const [tab, setTab] = useState<TrainingSubTab>('team');
  const [data, setData] = useState<TrainingHubResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeSaveId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getTrainingHub(activeSaveId);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load training hub.');
    } finally {
      setLoading(false);
    }
  }, [activeSaveId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUpdateTeam = async (focus: TrainingFocus, intensity: TrainingIntensity) => {
    if (!activeSaveId || !data) return;
    setError(null);
    try {
      const res = await apiClient.updateTeamTraining(activeSaveId, { focus, intensity });
      setData({ ...data, teamPlan: res.teamPlan });
      setNotice(`Team training updated to ${focus.replace(/_/g, ' ')} (${intensity}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update team training.');
    }
  };

  const handleUpdateIndividual = async (
    playerId: string,
    focusArea: PlayerFocusArea,
    targetPosition?: PositionCode | null,
  ) => {
    if (!activeSaveId || !data) return;
    setError(null);
    try {
      const res = await apiClient.updatePlayerTraining(activeSaveId, playerId, {
        focusArea,
        targetPosition,
      });
      setData({
        ...data,
        players: data.players.map((p) => (p.id === playerId ? { ...p, focus: res.focus } : p)),
      });
      setNotice('Individual training focus updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update player training focus.');
    }
  };

  return (
    <div className="space-y-5">
      <section className="fm-panel rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Dumbbell className="h-4 w-4 text-emerald-400" />
          <h1 className="text-sm font-bold uppercase tracking-wider text-white">Training Hub</h1>
          {data ? (
            <span className="fm-tabular rounded bg-[#182235] px-2 py-0.5 text-[11px] text-slate-300">
              Facilities: {data.trainingFacility}/20
            </span>
          ) : null}
        </div>
        <div className="inline-flex rounded-md border border-[#27354d] bg-[#0b0f17] p-0.5 text-xs">
          {(
            [
              ['team', 'Team Schedule'],
              ['individual', 'Individual Focus'],
              ['log', 'Development Log'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded px-3 py-1 font-semibold transition-colors ${
                tab === id ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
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
          Loading training schedules...
        </div>
      ) : null}

      {data && tab === 'team' ? (
        <div className="space-y-4">
          <section className="fm-panel rounded-lg p-4 space-y-4">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-white mb-2">
                Weekly Team Focus
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {TEAM_FOCUS_OPTIONS.map((opt) => {
                  const active = data.teamPlan.focus === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => void handleUpdateTeam(opt.id, data.teamPlan.intensity)}
                      className={`rounded-md border px-3 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-emerald-500 bg-emerald-500/20 text-white'
                          : 'border-[#26334a] bg-[#0c111b] text-slate-300 hover:bg-[#151f30]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-white mb-2">
                Training Intensity
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                {(
                  [
                    ['LIGHT', 'Light', '0.75× XP · −30% fatigue · −35% injury risk'],
                    ['NORMAL', 'Normal', '1.0× XP · Balanced fatigue & development'],
                    ['HEAVY', 'Heavy', '1.35× XP · +45% fatigue · +55% injury risk'],
                  ] as const
                ).map(([id, label, desc]) => {
                  const active = data.teamPlan.intensity === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => void handleUpdateTeam(data.teamPlan.focus, id)}
                      className={`rounded-md border px-3.5 py-2.5 text-left transition-colors ${
                        active
                          ? id === 'HEAVY'
                            ? 'border-amber-500 bg-amber-500/20 text-white'
                            : 'border-emerald-500 bg-emerald-500/20 text-white'
                          : 'border-[#26334a] bg-[#0c111b] text-slate-300 hover:bg-[#151f30]'
                      }`}
                    >
                      <div className="font-bold">{label}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {data.coachingMatrix.map((m) => (
              <div key={m.category} className="fm-panel rounded-lg p-3 text-xs space-y-1">
                <div className="text-[10px] font-bold uppercase text-slate-400">{m.category}</div>
                <div className="flex items-center gap-1 text-amber-400 font-bold fm-tabular">
                  <Star className="h-3.5 w-3.5 fill-amber-400" />
                  <span>{m.stars.toFixed(1)}</span>
                </div>
                <div className="text-[10px] text-slate-400">{m.workload} workload</div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {data && tab === 'individual' ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="border-b border-[#243045] bg-[#0d121c] text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-2.5 px-3">Player</th>
                  <th className="py-2.5 px-2">Tier</th>
                  <th className="py-2.5 px-2 text-center">Age</th>
                  <th className="py-2.5 px-2 text-center">Cond / Fat</th>
                  <th className="py-2.5 px-2 text-center">Dev XP</th>
                  <th className="py-2.5 px-3">Individual Focus</th>
                  <th className="py-2.5 px-3">Retrain Pos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1b2333]">
                {data.players.map((p) => {
                  const focusArea = p.focus?.focusArea ?? 'NONE';
                  return (
                    <tr key={p.id} className="hover:bg-[#141c2b]">
                      <td className="py-2 px-3">
                        <div className="font-semibold text-white">{p.name}</div>
                        <div className="text-[10px] text-slate-400">{p.primaryPosition}</div>
                      </td>
                      <td className="py-2 px-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            p.squadTier === 'U21'
                              ? 'bg-sky-500/20 text-sky-300'
                              : 'bg-[#1a2233] text-slate-300'
                          }`}
                        >
                          {p.squadTier === 'U21' ? 'U21' : '1st'}
                        </span>
                      </td>
                      <td className="fm-tabular py-2 px-2 text-center text-slate-300">{p.age}</td>
                      <td className="fm-tabular py-2 px-2 text-center text-slate-300">
                        {Math.round(p.condition)}% / {Math.round(p.fatigue)}%
                      </td>
                      <td className="fm-tabular py-2 px-2 text-center text-emerald-300">
                        {p.devXp.toFixed(0)}
                      </td>
                      <td className="py-2 px-3">
                        <select
                          aria-label={`Training focus for ${p.name}`}
                          value={focusArea}
                          onChange={(e) =>
                            void handleUpdateIndividual(
                              p.id,
                              e.target.value as PlayerFocusArea,
                              p.focus?.targetPosition ?? p.primaryPosition,
                            )
                          }
                          className="rounded border border-[#2b3952] bg-[#0b0f17] px-2 py-1 text-[11px] text-slate-200"
                        >
                          {INDIVIDUAL_FOCUS_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-3">
                        {focusArea === 'POSITION_RETRAIN' ? (
                          <select
                            value={p.focus?.targetPosition ?? p.primaryPosition}
                            onChange={(e) =>
                              void handleUpdateIndividual(
                                p.id,
                                'POSITION_RETRAIN',
                                e.target.value as PositionCode,
                              )
                            }
                            className="rounded border border-[#2b3952] bg-[#0b0f17] px-2 py-1 text-[11px] text-slate-200"
                          >
                            {POSITION_CODES.map((pos) => (
                              <option key={pos} value={pos}>
                                {pos}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {data && tab === 'log' ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="border-b border-[#243045] bg-[#0d121c] px-4 py-2.5 text-xs font-bold uppercase text-white">
            Recent Development Log ({data.developmentLog.length})
          </div>
          {data.developmentLog.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No attribute shifts recorded yet. Weekly progression ticks run every Monday.
            </div>
          ) : (
            <div className="divide-y divide-[#1b2333]">
              {data.developmentLog.map((d) => (
                <div
                  key={d.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2">
                    {d.delta >= 0 ? (
                      <TrendingUp className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <TrendingDown className="h-4 w-4 text-rose-400" />
                    )}
                    <span className="font-semibold text-white">{d.playerName}</span>
                    <span className="text-slate-400">{d.attributeKey}</span>
                    <span
                      className={`fm-tabular font-bold ${
                        d.delta >= 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {d.oldValue} → {d.newValue} ({d.delta >= 0 ? `+${d.delta}` : d.delta})
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {d.date} · {d.reason}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
