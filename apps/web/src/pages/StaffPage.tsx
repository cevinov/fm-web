import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  COACHING_CATEGORIES,
  isCoachAssignableRole,
  type ClubDelegationSettings,
  type CoachingCategory,
  type StaffProfile,
  type StaffRole,
} from '@fm-web/engine';
import { CheckCircle2, Star, UserCog, UserMinus, UserPlus, Users } from 'lucide-react';
import { apiClient, type StaffHubResponse } from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';
import { formatWeeklyWageUsd, getAttrTierClass } from '../utils/format.js';

type StaffSubTab = 'roster' | 'matrix' | 'market';

function formatRoleLabel(role: StaffRole): string {
  return role
    .split('_')
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(' ');
}

function renderStars(stars: number): string {
  const full = Math.floor(stars);
  const half = stars - full >= 0.5 ? '½' : '';
  return `${'★'.repeat(full)}${half}${'☆'.repeat(Math.max(0, 5 - full - (half ? 1 : 0)))}`;
}

/**
 * Staff Hub: Current Staff & contracts, Coaching Matrix (0.5-5.0★ + Workload + explicit
 * category assignments), Staff Market hiring, and AssMan/DoF Delegation toggles.
 */
export function StaffPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const refreshDashboard = useGameStore((s) => s.refreshDashboard);

  const [tab, setTab] = useState<StaffSubTab>('roster');
  const [data, setData] = useState<StaffHubResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [offerDraft, setOfferDraft] = useState<{ staff: StaffProfile; wage: number; years: number; mode: 'HIRE' | 'RENEW' } | null>(null);

  const load = useCallback(async () => {
    if (!activeSaveId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getStaffHub(activeSaveId, roleFilter || undefined);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load staff hub.');
    } finally {
      setLoading(false);
    }
  }, [activeSaveId, roleFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const assignmentMap = useMemo(() => {
    const map = new Map<string, Set<CoachingCategory>>();
    for (const a of data?.coachingAssignments ?? []) {
      const set = map.get(a.staffId) ?? new Set<CoachingCategory>();
      set.add(a.category);
      map.set(a.staffId, set);
    }
    return map;
  }, [data]);

  const handleToggleCategory = async (staffId: string, category: CoachingCategory) => {
    if (!activeSaveId || !data) return;
    const current = new Set(assignmentMap.get(staffId) ?? []);
    if (current.has(category)) current.delete(category);
    else current.add(category);
    setBusyId(`${staffId}:${category}`);
    setError(null);
    try {
      const res = await apiClient.updateStaffAssignments(activeSaveId, staffId, Array.from(current));
      setData({
        ...data,
        coachingAssignments: res.coachingAssignments,
        coachingMatrix: res.coachingMatrix,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update coach assignment.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleDelegation = async (
    key: keyof Pick<ClubDelegationSettings, 'delegateTraining' | 'delegateScouting' | 'delegateU21'>,
  ) => {
    if (!activeSaveId || !data) return;
    const nextVal = !data.delegation[key];
    setError(null);
    try {
      const res = await apiClient.updateDelegation(activeSaveId, { [key]: nextVal });
      setData({ ...data, delegation: res.delegation });
      setNotice('Delegation preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save delegation toggle.');
    }
  };

  const handleSubmitOffer = async () => {
    if (!activeSaveId || !offerDraft) return;
    setBusyId(offerDraft.staff.id);
    setError(null);
    try {
      if (offerDraft.mode === 'HIRE') {
        await apiClient.hireStaff(activeSaveId, {
          staffId: offerDraft.staff.id,
          wageWeeklyUsd: offerDraft.wage,
          contractYears: offerDraft.years,
        });
        setNotice(`Hired ${offerDraft.staff.name} (${formatRoleLabel(offerDraft.staff.role)}).`);
      } else {
        await apiClient.renewStaff(activeSaveId, offerDraft.staff.id, {
          wageWeeklyUsd: offerDraft.wage,
          contractYears: offerDraft.years,
        });
        setNotice(`Renewed contract for ${offerDraft.staff.name}.`);
      }
      setOfferDraft(null);
      await load();
      await refreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Contract action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRelease = async (member: StaffProfile) => {
    if (!activeSaveId) return;
    setBusyId(member.id);
    setError(null);
    try {
      const res = await apiClient.releaseStaff(activeSaveId, member.id);
      setNotice(
        `Released ${member.name}. Paid ${formatWeeklyWageUsd(res.severanceUsd).replace('/wk', '')} severance.`,
      );
      await load();
      await refreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to release staff member.');
    } finally {
      setBusyId(null);
    }
  };

  const assignableStaff = useMemo(
    () => (data?.staff ?? []).filter((s) => isCoachAssignableRole(s.role)),
    [data],
  );

  return (
    <div className="space-y-5">
      <section className="fm-panel rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <UserCog className="h-4 w-4 text-emerald-400" />
            <h1 className="text-sm font-bold uppercase tracking-wider text-white">
              Staff & Coaching Hub
            </h1>
          </div>
          <div className="inline-flex rounded-md border border-[#27354d] bg-[#0b0f17] p-0.5 text-xs">
            {(
              [
                ['roster', 'Current Staff'],
                ['matrix', 'Coaching Matrix'],
                ['market', 'Staff Market'],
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
        </div>

        {data ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1 text-xs">
            {(
              [
                ['Coaching', data.staffSummary.coaching],
                ['Tactical Prep', data.staffSummary.tacticalPrep],
                ['Medical', data.staffSummary.medical],
                ['Sports Sci', data.staffSummary.sportsScience],
                ['Scouting', data.staffSummary.scouting],
                ['Youth Dev', data.staffSummary.youthDev],
              ] as const
            ).map(([label, val]) => (
              <div
                key={label}
                className="rounded border border-[#223047] bg-[#0c111b] px-3 py-2 flex items-center justify-between"
              >
                <span className="text-slate-400">{label}</span>
                <span
                  className={`fm-tabular rounded px-1.5 py-0.5 text-[11px] font-bold ${getAttrTierClass(Math.round(val))}`}
                >
                  {val.toFixed(1)}
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {data ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1e2739] pt-3 text-xs">
            <div className="flex flex-wrap items-center gap-4 text-slate-300">
              <span className="font-semibold text-slate-200">Delegation:</span>
              {(
                [
                  ['delegateTraining', 'Auto-Manage Training'],
                  ['delegateScouting', 'Auto-Assign Idle Scouts'],
                  ['delegateU21', 'Delegate U21 Matches'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={data.delegation[key]}
                    onChange={() => void handleToggleDelegation(key)}
                    className="rounded border-[#2b3952] bg-[#111621] text-emerald-500"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <div className="fm-tabular text-[11px] text-slate-400">
              Wage Headroom:{' '}
              <span
                className={`font-bold ${
                  data.wageHeadroomWeeklyUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {formatWeeklyWageUsd(data.wageHeadroomWeeklyUsd)}
              </span>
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
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>{notice}</span>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
          Loading club staff...
        </div>
      ) : null}

      {data && tab === 'roster' ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="border-b border-[#243045] bg-[#0d121c] text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="py-2.5 px-3">Name</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">Nat / Age</th>
                  <th className="py-2.5 px-3 text-right">Wage</th>
                  <th className="py-2.5 px-3">Expiry</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1b2333]">
                {data.staff.map((m) => (
                  <tr key={m.id} className="hover:bg-[#141c2b]">
                    <td className="py-2 px-3 font-semibold text-white">{m.name}</td>
                    <td className="py-2 px-3 text-slate-300">{formatRoleLabel(m.role)}</td>
                    <td className="py-2 px-3 text-slate-400">
                      {m.nationality} · {m.age}y
                    </td>
                    <td className="fm-tabular py-2 px-3 text-right text-slate-200">
                      {formatWeeklyWageUsd(m.wageWeeklyUsd)}
                    </td>
                    <td className="fm-tabular py-2 px-3 text-slate-400">{m.contractExpiry}</td>
                    <td className="py-2 px-3 text-right space-x-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setOfferDraft({
                            staff: m,
                            wage: m.wageWeeklyUsd,
                            years: 3,
                            mode: 'RENEW',
                          })
                        }
                        className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25"
                      >
                        Renew
                      </button>
                      <button
                        type="button"
                        disabled={busyId === m.id}
                        onClick={() => void handleRelease(m)}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                      >
                        <UserMinus className="h-3 w-3" />
                        Release
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {data && tab === 'matrix' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.coachingMatrix.map((entry) => (
              <div
                key={entry.category}
                className="fm-panel rounded-lg p-3.5 flex items-center justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-bold text-white uppercase tracking-wide">
                    {entry.category}
                  </div>
                  <div className="text-amber-400 text-sm tracking-tight mt-0.5 flex items-center gap-1.5">
                    <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                    <span>{renderStars(entry.stars)}</span>
                    <span className="fm-tabular text-xs text-slate-300">
                      {entry.stars.toFixed(1)}
                    </span>
                  </div>
                </div>
                <div className="text-right space-y-1">
                  <span
                    className={`inline-block rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${
                      entry.workload === 'LIGHT'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : entry.workload === 'AVERAGE'
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                          : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {entry.workload}
                  </span>
                  <div className="fm-tabular text-[11px] text-slate-400">
                    {entry.assignedStaffIds.length} coach · {entry.playersPerCoach}p/c
                  </div>
                </div>
              </div>
            ))}
          </div>

          <section className="fm-panel rounded-lg overflow-hidden">
            <div className="flex items-center gap-2 border-b border-[#243045] bg-[#0d121c] px-4 py-2.5 text-xs font-bold uppercase text-white">
              <Users className="h-3.5 w-3.5 text-emerald-400" />
              <span>Explicit Coach Category Assignments</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="border-b border-[#243045] bg-[#0c111b] text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-2 px-3">Coach</th>
                    {COACHING_CATEGORIES.map((cat) => (
                      <th key={cat} className="py-2 px-2 text-center">
                        {cat.slice(0, 4)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1b2333]">
                  {assignableStaff.map((c) => {
                    const assigned = assignmentMap.get(c.id) ?? new Set<CoachingCategory>();
                    return (
                      <tr key={c.id} className="hover:bg-[#141c2b]">
                        <td className="py-2 px-3">
                          <div className="font-semibold text-white">{c.name}</div>
                          <div className="text-[10px] text-slate-400">{formatRoleLabel(c.role)}</div>
                        </td>
                        {COACHING_CATEGORIES.map((cat) => (
                          <td key={cat} className="py-2 px-2 text-center">
                            <input
                              type="checkbox"
                              aria-label={`Assign ${c.name} to ${cat}`}
                              checked={assigned.has(cat)}
                              disabled={busyId === `${c.id}:${cat}`}
                              onChange={() => void handleToggleCategory(c.id, cat)}
                              className="h-4 w-4 rounded border-[#2b3952] bg-[#111621] text-emerald-500 cursor-pointer"
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {data && tab === 'market' ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#243045] bg-[#0d121c] px-4 py-2.5">
            <span className="text-xs font-bold uppercase text-white">
              Free-Agent Staff Market ({data.market.length})
            </span>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1 text-xs text-slate-200"
            >
              <option value="">All Roles</option>
              {(Object.keys(data.roleCaps) as StaffRole[]).map((r) => (
                <option key={r} value={r}>
                  {formatRoleLabel(r)} (
                  {data.staff.filter((s) => s.role === r).length}/{data.roleCaps[r]})
                </option>
              ))}
            </select>
          </div>
          <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 border-b border-[#243045] bg-[#0d121c] text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-2 px-3">Name</th>
                  <th className="py-2 px-3">Role</th>
                  <th className="py-2 px-2 text-center">Atk/Def</th>
                  <th className="py-2 px-2 text-center">Tac/Tec</th>
                  <th className="py-2 px-2 text-center">JPA/JPP</th>
                  <th className="py-2 px-2 text-center">Phy/Sci</th>
                  <th className="py-2 px-3 text-right">Est. Wage</th>
                  <th className="py-2 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1b2333]">
                {data.market.map((s) => (
                  <tr key={s.id} className="hover:bg-[#141c2b]">
                    <td className="py-2 px-3">
                      <div className="font-semibold text-white">{s.name}</div>
                      <div className="text-[10px] text-slate-400">
                        {s.nationality} · {s.age}y
                      </div>
                    </td>
                    <td className="py-2 px-3 text-slate-300">{formatRoleLabel(s.role)}</td>
                    <td className="fm-tabular py-2 px-2 text-center text-slate-200">
                      {s.attributes.attacking}/{s.attributes.defending}
                    </td>
                    <td className="fm-tabular py-2 px-2 text-center text-slate-200">
                      {s.attributes.tactical}/{s.attributes.technical}
                    </td>
                    <td className="fm-tabular py-2 px-2 text-center text-slate-200">
                      {s.attributes.judgingPlayerAbility}/{s.attributes.judgingPlayerPotential}
                    </td>
                    <td className="fm-tabular py-2 px-2 text-center text-slate-200">
                      {s.attributes.physiotherapy}/{s.attributes.sportsScience}
                    </td>
                    <td className="fm-tabular py-2 px-3 text-right text-slate-200">
                      {formatWeeklyWageUsd(s.wageWeeklyUsd)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setOfferDraft({
                            staff: s,
                            wage: s.wageWeeklyUsd,
                            years: 2,
                            mode: 'HIRE',
                          })
                        }
                        className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                      >
                        <UserPlus className="h-3 w-3" />
                        Hire
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {offerDraft ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="fm-panel w-full max-w-sm rounded-lg p-5 space-y-4">
            <h2 className="text-sm font-bold text-white">
              {offerDraft.mode === 'HIRE' ? 'Hire Staff Member' : 'Renew Staff Contract'}
            </h2>
            <div className="text-xs text-slate-300">
              <div className="font-semibold text-white">{offerDraft.staff.name}</div>
              <div className="text-slate-400">{formatRoleLabel(offerDraft.staff.role)}</div>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-slate-400">Weekly Wage (USD)</label>
                <input
                  type="number"
                  min={500}
                  step={500}
                  value={offerDraft.wage}
                  onChange={(e) =>
                    setOfferDraft({ ...offerDraft, wage: Number(e.target.value) || 500 })
                  }
                  className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-white fm-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Contract Length (Years)</label>
                <select
                  value={offerDraft.years}
                  onChange={(e) =>
                    setOfferDraft({ ...offerDraft, years: Number(e.target.value) })
                  }
                  className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-white"
                >
                  {[1, 2, 3, 4].map((y) => (
                    <option key={y} value={y}>
                      {y} Year{y > 1 ? 's' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setOfferDraft(null)}
                className="rounded border border-[#2b3952] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#192335]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === offerDraft.staff.id}
                onClick={() => void handleSubmitOffer()}
                className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                Confirm {offerDraft.mode === 'HIRE' ? 'Hire' : 'Renewal'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
