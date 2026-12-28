import { useCallback, useEffect, useState } from 'react';
import {
  POSITION_CODES,
  type PositionCode,
  type ScoutingTargetType,
} from '@fm-web/engine';
import { Binoculars, Eye, EyeOff, GitCompare, Plus, Search, Trash2, X } from 'lucide-react';
import {
  apiClient,
  type GlobalSearchResponse,
  type PlayerComparisonResponse,
  type ScoutingHubResponse,
} from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';
import { formatUsd, formatWeeklyWageUsd } from '../utils/format.js';

type ScoutingSubTab = 'assignments' | 'reports' | 'compare';
type SearchPlayerOption = GlobalSearchResponse['players'][number];

interface PlayerAutocompletePickerProps {
  saveId: string | null;
  ariaLabel: string;
  placeholder: string;
  selectedId: string;
  selectedLabel: string;
  excludeOwnClub?: boolean;
  onSelect: (playerId: string, label: string) => void;
  onClear: () => void;
}

function PlayerAutocompletePicker({
  saveId,
  ariaLabel,
  placeholder,
  selectedId,
  selectedLabel,
  excludeOwnClub = false,
  onSelect,
  onClear,
}: PlayerAutocompletePickerProps) {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<SearchPlayerOption[]>([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!saveId || trimmed.length < 2) {
      setOptions([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void apiClient
        .globalSearch(saveId, trimmed)
        .then((res) => {
          if (cancelled) return;
          const filtered = excludeOwnClub
            ? res.players.filter((p) => !p.isOwnPlayer)
            : res.players;
          setOptions(filtered);
          setOpen(true);
        })
        .catch(() => {
          if (!cancelled) setOptions([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [saveId, query, excludeOwnClub]);

  if (selectedId && selectedLabel) {
    return (
      <div className="flex items-center justify-between gap-2 rounded border border-sky-500/45 bg-sky-950/35 px-2.5 py-1.5 text-xs text-white">
        <span className="truncate font-medium">{selectedLabel}</span>
        <button
          type="button"
          aria-label={`Clear ${ariaLabel}`}
          onClick={() => {
            setQuery('');
            setOptions([]);
            onClear();
          }}
          className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500" />
        <input
          type="text"
          aria-label={ariaLabel}
          placeholder={placeholder}
          value={query}
          onFocus={() => {
            if (options.length > 0) setOpen(true);
          }}
          onBlur={() => {
            window.setTimeout(() => setOpen(false), 120);
          }}
          onChange={(e) => {
            const val = e.target.value;
            setQuery(val);
            if (val.trim().startsWith('player-')) {
              onSelect(val.trim(), '');
            } else if (selectedId) {
              onClear();
            }
          }}
          className="w-full rounded border border-[#2b3952] bg-[#0b0f17] pl-8 pr-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
        />
      </div>

      {open && (searching || options.length > 0 || query.trim().length >= 2) ? (
        <div
          role="listbox"
          aria-label={`${ariaLabel} suggestions`}
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-md border border-[#2b3952] bg-[#0e1420] shadow-xl divide-y divide-[#1a2335]"
        >
          {searching ? (
            <div className="px-3 py-2 text-[11px] text-slate-400">Searching players...</div>
          ) : options.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-slate-500">No matching players found.</div>
          ) : (
            options.map((opt) => {
              const display = `${opt.name} (${opt.primaryPosition} · ${opt.age}y · ${opt.clubName})`;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelect(opt.id, display);
                    setQuery('');
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-[#172236] transition-colors"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">{opt.name}</div>
                    <div className="truncate text-[10px] text-slate-400">
                      {opt.primaryPosition} · {opt.age}y · {opt.clubName}
                    </div>
                  </div>
                  <span className="fm-tabular shrink-0 rounded bg-sky-500/15 border border-sky-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                    {opt.knowledgePct}%
                  </span>
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Scouting Hub: Active scout assignments, scouted player reports with knowledge %,
 * side-by-side player comparison, and fog-of-war Reveal Attributes toggle.
 */
export function ScoutingPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const refreshDashboard = useGameStore((s) => s.refreshDashboard);
  const selectPlayer = useGameStore((s) => s.selectPlayer);
  const setActiveTab = useGameStore((s) => s.setActiveTab);

  const [tab, setTab] = useState<ScoutingSubTab>('assignments');
  const [data, setData] = useState<ScoutingHubResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Assignment form
  const [scoutId, setScoutId] = useState('');
  const [targetType, setTargetType] = useState<ScoutingTargetType>('FOCUS');
  const [targetId, setTargetId] = useState('');
  const [targetPlayerLabel, setTargetPlayerLabel] = useState('');
  const [focusPosition, setFocusPosition] = useState<PositionCode>('ST');
  const [focusMaxAge, setFocusMaxAge] = useState(21);

  // Compare form
  const [compareA, setCompareA] = useState('');
  const [compareALabel, setCompareALabel] = useState('');
  const [compareB, setCompareB] = useState('');
  const [compareBLabel, setCompareBLabel] = useState('');
  const [comparison, setComparison] = useState<PlayerComparisonResponse | null>(null);

  const load = useCallback(async () => {
    if (!activeSaveId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getScoutingHub(activeSaveId);
      setData(res);
      if (res.scouts.length > 0 && !scoutId) {
        setScoutId(res.scouts[0].id);
      }
      if (res.leagues.length > 0 && !targetId && targetType === 'LEAGUE') {
        setTargetId(res.leagues[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load scouting hub.');
    } finally {
      setLoading(false);
    }
  }, [activeSaveId, scoutId, targetId, targetType]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggleReveal = async () => {
    if (!activeSaveId || !data) return;
    setError(null);
    try {
      const res = await apiClient.updateScoutingSettings(activeSaveId, !data.revealAttributes);
      setData({ ...data, revealAttributes: res.revealAttributes });
      await refreshDashboard();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update reveal setting.');
    }
  };

  const handleCreateAssignment = async () => {
    if (!activeSaveId || !scoutId) return;
    setError(null);
    if (targetType === 'PLAYER' && !targetId.trim()) {
      setError('Select a player by name to assign your scout.');
      return;
    }
    const resolvedTarget =
      targetType === 'FOCUS'
        ? `focus-${focusPosition.toLowerCase()}-u${focusMaxAge}`
        : targetType === 'PLAYER'
          ? targetId.trim()
          : targetId || (targetType === 'LEAGUE' ? (data?.leagues[0]?.id ?? '') : 'England');
    try {
      await apiClient.createScoutingAssignment(activeSaveId, {
        scoutStaffId: scoutId,
        targetType,
        targetId: resolvedTarget,
        focusPosition: targetType === 'FOCUS' ? focusPosition : null,
        focusMaxAge: targetType === 'FOCUS' ? focusMaxAge : null,
      });
      if (targetType === 'PLAYER') {
        setTargetId('');
        setTargetPlayerLabel('');
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create scouting assignment.');
    }
  };

  const handleCancel = async (id: string) => {
    if (!activeSaveId) return;
    try {
      await apiClient.cancelScoutingAssignment(activeSaveId, id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel assignment.');
    }
  };

  const handleCompare = async () => {
    if (!activeSaveId || !compareA.trim() || !compareB.trim()) return;
    setError(null);
    try {
      const res = await apiClient.comparePlayers(activeSaveId, compareA.trim(), compareB.trim());
      setComparison(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Comparison failed.');
    }
  };

  return (
    <div className="space-y-5">
      <section className="fm-panel rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Binoculars className="h-4 w-4 text-sky-400" />
          <h1 className="text-sm font-bold uppercase tracking-wider text-white">Scouting Hub</h1>
          {data ? (
            <button
              type="button"
              onClick={() => void handleToggleReveal()}
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                data.revealAttributes
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                  : 'border-sky-500/40 bg-sky-500/15 text-sky-200'
              }`}
            >
              {data.revealAttributes ? (
                <>
                  <Eye className="h-3.5 w-3.5" /> Fog-of-War OFF (All Revealed)
                </>
              ) : (
                <>
                  <EyeOff className="h-3.5 w-3.5" /> Fog-of-War ON
                </>
              )}
            </button>
          ) : null}
        </div>

        <div className="inline-flex rounded-md border border-[#27354d] bg-[#0b0f17] p-0.5 text-xs">
          {(
            [
              ['assignments', 'Assignments'],
              ['reports', 'Scouted Reports'],
              ['compare', 'Compare Players'],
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

      {loading && !data ? (
        <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
          Loading scouting department...
        </div>
      ) : null}

      {data && tab === 'assignments' ? (
        <div className="space-y-4">
          <section className="fm-panel rounded-lg p-4 space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-white">
              Create Scout Assignment
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div>
                <label className="mb-1 block text-slate-400">Scout</label>
                <select
                  value={scoutId}
                  onChange={(e) => setScoutId(e.target.value)}
                  className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-white"
                >
                  {data.scouts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} (JPA {s.attributes.judgingPlayerAbility}/JPP{' '}
                      {s.attributes.judgingPlayerPotential})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Assignment Type</label>
                <select
                  value={targetType}
                  onChange={(e) => {
                    const nextType = e.target.value as ScoutingTargetType;
                    setTargetType(nextType);
                    setTargetId('');
                    setTargetPlayerLabel('');
                  }}
                  className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-white"
                >
                  <option value="FOCUS">Position + Max Age</option>
                  <option value="LEAGUE">League</option>
                  <option value="NATION">Nation</option>
                  <option value="PLAYER">Specific Player</option>
                </select>
              </div>
              {targetType === 'FOCUS' ? (
                <>
                  <div>
                    <label className="mb-1 block text-slate-400">Position</label>
                    <select
                      value={focusPosition}
                      onChange={(e) => setFocusPosition(e.target.value as PositionCode)}
                      className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-white"
                    >
                      {POSITION_CODES.map((pos) => (
                        <option key={pos} value={pos}>
                          {pos}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-slate-400">Max Age</label>
                    <input
                      type="number"
                      min={15}
                      max={38}
                      value={focusMaxAge}
                      onChange={(e) => setFocusMaxAge(Number(e.target.value) || 21)}
                      className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-white fm-tabular"
                    />
                  </div>
                </>
              ) : targetType === 'LEAGUE' ? (
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-slate-400">League</label>
                  <select
                    value={targetId}
                    onChange={(e) => setTargetId(e.target.value)}
                    className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-white"
                  >
                    {data.leagues.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} (Tier {l.tier})
                      </option>
                    ))}
                  </select>
                </div>
              ) : targetType === 'NATION' ? (
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-slate-400">Nation</label>
                  <select
                    value={targetId}
                    onChange={(e) => setTargetId(e.target.value)}
                    className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-white"
                  >
                    {data.nations.map((n) => (
                      <option key={n.id} value={n.name}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-slate-400">Target Player</label>
                  <PlayerAutocompletePicker
                    saveId={activeSaveId}
                    ariaLabel="Search target player"
                    placeholder="Type player name (e.g. Yamal, Kane)..."
                    selectedId={targetId}
                    selectedLabel={targetPlayerLabel}
                    excludeOwnClub
                    onSelect={(id, label) => {
                      setTargetId(id);
                      setTargetPlayerLabel(label);
                    }}
                    onClear={() => {
                      setTargetId('');
                      setTargetPlayerLabel('');
                    }}
                  />
                </div>
              )}
              <div className="flex items-end">
                <button
                  type="button"
                  disabled={!scoutId || (targetType === 'PLAYER' && !targetId.trim())}
                  onClick={() => void handleCreateAssignment()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Assign Scout
                </button>
              </div>
            </div>
          </section>

          <section className="fm-panel rounded-lg overflow-hidden">
            <div className="border-b border-[#243045] bg-[#0d121c] px-4 py-2.5 text-xs font-bold uppercase text-white">
              Active & Recent Assignments ({data.assignments.length})
            </div>
            {data.assignments.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No active scouting assignments yet. Assign a scout above or enable auto-scouting in Staff.
              </div>
            ) : (
              <div className="divide-y divide-[#1b2333]">
                {data.assignments.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-white">
                        {a.targetType}: {a.targetLabel}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Scout: {a.scoutName} · Started {a.startedDate} · Status: {a.status}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="w-28">
                        <div className="h-1.5 rounded-full bg-[#1a2233] overflow-hidden">
                          <div
                            className="h-full bg-sky-500"
                            style={{ width: `${a.knowledgePct}%` }}
                          />
                        </div>
                        <div className="fm-tabular text-[10px] text-slate-400 text-right mt-0.5">
                          {a.knowledgePct}%
                        </div>
                      </div>
                      {a.status === 'ACTIVE' ? (
                        <button
                          type="button"
                          onClick={() => void handleCancel(a.id)}
                          className="rounded border border-rose-500/40 bg-rose-500/15 p-1.5 text-rose-200 hover:bg-rose-500/25"
                          title="Cancel assignment"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {data && tab === 'reports' ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="border-b border-[#243045] bg-[#0d121c] px-4 py-2.5 text-xs font-bold uppercase text-white">
            Scouted Reports ({data.reports.length})
          </div>
          {data.reports.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No external scout reports recorded yet. Advance a few days with an active scout assignment.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="border-b border-[#243045] bg-[#0c111b] text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-2 px-3">Player</th>
                    <th className="py-2 px-3">Club</th>
                    <th className="py-2 px-2">Pos / Age</th>
                    <th className="py-2 px-2 text-center">Knowledge</th>
                    <th className="py-2 px-2 text-center">CA / PA</th>
                    <th className="py-2 px-3 text-right">Est. Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1b2333]">
                  {data.reports.map((r) => {
                    const s = r.scouting;
                    return (
                      <tr
                        key={r.id}
                        onClick={() => {
                          setActiveTab('squad');
                          void selectPlayer(r.id);
                        }}
                        className="cursor-pointer hover:bg-[#141c2b]"
                      >
                        <td className="py-2 px-3 font-semibold text-white">{r.name}</td>
                        <td className="py-2 px-3 text-slate-300">{r.clubName}</td>
                        <td className="py-2 px-2 text-slate-300">
                          {r.primaryPosition} · {r.age}
                        </td>
                        <td className="fm-tabular py-2 px-2 text-center font-semibold text-sky-300">
                          {s?.knowledgePct ?? 0}%
                        </td>
                        <td className="fm-tabular py-2 px-2 text-center text-slate-200">
                          {s?.isFullyScouted
                            ? `${s.currentStars?.toFixed(1)}★ / ${s.potentialStars?.toFixed(1)}★`
                            : s?.currentStarsMin !== null && s?.currentStarsMin !== undefined
                              ? `${s.currentStarsMin.toFixed(1)}–${s.currentStarsMax?.toFixed(1)}★`
                              : 'Hidden'}
                        </td>
                        <td className="fm-tabular py-2 px-3 text-right text-slate-200">
                          {s
                            ? s.isFullyScouted
                              ? formatUsd(r.marketValueUsd)
                              : `${formatUsd(s.estimatedValueMinUsd)}–${formatUsd(s.estimatedValueMaxUsd)}`
                            : formatUsd(r.marketValueUsd)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {data && tab === 'compare' ? (
        <section className="fm-panel rounded-lg p-4 space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase text-white">
            <GitCompare className="h-4 w-4 text-sky-400" />
            <span>Compare Players Side-by-Side</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <PlayerAutocompletePicker
              saveId={activeSaveId}
              ariaLabel="Search Player A"
              placeholder="Search Player A by name..."
              selectedId={compareA}
              selectedLabel={compareALabel}
              onSelect={(id, label) => {
                setCompareA(id);
                setCompareALabel(label);
              }}
              onClear={() => {
                setCompareA('');
                setCompareALabel('');
              }}
            />
            <PlayerAutocompletePicker
              saveId={activeSaveId}
              ariaLabel="Search Player B"
              placeholder="Search Player B by name..."
              selectedId={compareB}
              selectedLabel={compareBLabel}
              onSelect={(id, label) => {
                setCompareB(id);
                setCompareBLabel(label);
              }}
              onClear={() => {
                setCompareB('');
                setCompareBLabel('');
              }}
            />
            <button
              type="button"
              disabled={!compareA.trim() || !compareB.trim()}
              onClick={() => void handleCompare()}
              className="rounded bg-sky-600 px-3 py-1.5 font-bold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              Compare
            </button>
          </div>
          {comparison ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {[comparison.playerA, comparison.playerB].map((side) => (
                <div
                  key={side.playerId}
                  className="rounded-lg border border-[#243045] bg-[#0c111b] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white">{side.name}</span>
                    <span className="text-[11px] text-sky-300 fm-tabular">
                      {side.masked.knowledgePct}% known
                    </span>
                  </div>
                  <div className="text-slate-400">
                    {side.primaryPosition} · {side.age}y · {side.nationality}
                  </div>
                  <div className="fm-tabular text-slate-200">
                    Value: {formatUsd(side.marketValueUsd)} · Wage:{' '}
                    {formatWeeklyWageUsd(side.wageWeeklyUsd)}
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {(['technical', 'mental', 'physical', 'goalkeeping'] as const).map((cat) => (
                      <div
                        key={cat}
                        className="flex justify-between rounded bg-[#141c2b] px-2 py-1"
                      >
                        <span className="capitalize text-slate-400">{cat}</span>
                        <span className="fm-tabular font-bold text-white">
                          {side.categoryAverages[cat].toFixed(1)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
