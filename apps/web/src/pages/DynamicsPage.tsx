import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  HierarchyEntry,
  HierarchyTier,
  PlayerChatTopic,
  PlayerConcernSeverity,
  TeamMeetingTone,
} from '@fm-web/engine';
import {
  CheckCircle2,
  Clock,
  Flame,
  Handshake,
  MessageSquare,
  Mic,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import {
  apiClient,
  type DynamicsHubResponse,
  type MediaConferencesResponse,
} from '../api/client.js';
import { PlayerChatModal } from '../components/dynamics/PlayerChatModal.js';
import { PressConferenceModal } from '../components/media/PressConferenceModal.js';
import { useGameStore } from '../store/gameStore.js';
import { getMoraleInfo, getPositionBadgeClass } from '../utils/playerStyles.js';

const TIER_META: ReadonlyArray<{
  id: HierarchyTier;
  label: string;
  accent: string;
}> = [
  { id: 'TEAM_LEADER', label: 'Team Leaders', accent: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
  { id: 'HIGHLY_INFLUENTIAL', label: 'Highly Influential', accent: 'text-sky-300 border-sky-500/40 bg-sky-500/10' },
  { id: 'INFLUENTIAL', label: 'Influential', accent: 'text-amber-300 border-amber-500/40 bg-amber-500/10' },
  { id: 'OTHER', label: 'Other Players', accent: 'text-slate-300 border-slate-500/40 bg-slate-500/10' },
];

const MEETING_TONES: ReadonlyArray<{
  id: TeamMeetingTone;
  label: string;
  desc: string;
  accent: string;
}> = [
  {
    id: 'MOTIVATE',
    label: 'Motivate Squad',
    desc: 'Rally the dressing room around our upcoming fixtures and shared goals.',
    accent: 'border-emerald-500/45 hover:bg-emerald-950/30',
  },
  {
    id: 'PRAISE_RUN',
    label: 'Praise Recent Run',
    desc: 'Reward good form and boost confidence across the squad.',
    accent: 'border-sky-500/45 hover:bg-sky-950/30',
  },
  {
    id: 'DEMAND_BETTER',
    label: 'Demand Better',
    desc: 'Set a firmer tone to sharpen focus and accountability.',
    accent: 'border-amber-500/45 hover:bg-amber-950/30',
  },
  {
    id: 'TAKE_PRESSURE_OFF',
    label: 'Take Pressure Off',
    desc: 'Shield the squad from external noise and ease anxiety.',
    accent: 'border-violet-500/45 hover:bg-violet-950/30',
  },
];

const SEVERITY_CLASSES: Record<PlayerConcernSeverity, string> = {
  HIGH: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
  MEDIUM: 'border-amber-500/45 bg-amber-500/15 text-amber-300',
  LOW: 'border-sky-500/45 bg-sky-500/15 text-sky-300',
};

function getGaugeTone(value: number): { bar: string; text: string; label: string } {
  if (value >= 75) return { bar: 'bg-emerald-500', text: 'text-emerald-300', label: 'Excellent' };
  if (value >= 55) return { bar: 'bg-sky-500', text: 'text-sky-300', label: 'Good' };
  if (value >= 40) return { bar: 'bg-amber-500', text: 'text-amber-300', label: 'Average' };
  return { bar: 'bg-rose-500', text: 'text-rose-300', label: 'Poor' };
}

function mapConcernToChatTopic(concernType: string): PlayerChatTopic {
  switch (concernType) {
    case 'PLAYING_TIME':
      return 'PLAYING_TIME';
    case 'CONTRACT':
      return 'NEW_CONTRACT';
    case 'TRANSFER_REQUEST':
      return 'REQUEST_TRANSFER';
    case 'PROMISE_BROKEN':
    case 'SQUAD_AMBITIONS':
      return 'FUTURE_PROMISE';
    default:
      return 'MORALE_BOOST';
  }
}

/**
 * Squad Dynamics Hub: cohesion/atmosphere/support gauges, locker-room hierarchy pyramid,
 * active concerns & promises with 1-click actions, Team Meeting modal, and Media & Press card.
 */
export function DynamicsPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const setActiveTab = useGameStore((s) => s.setActiveTab);
  const selectPlayer = useGameStore((s) => s.selectPlayer);
  const refreshDashboard = useGameStore((s) => s.refreshDashboard);

  const [dynamics, setDynamics] = useState<DynamicsHubResponse | null>(null);
  const [media, setMedia] = useState<MediaConferencesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [chatTarget, setChatTarget] = useState<{
    playerId: string;
    playerName: string;
    topic: PlayerChatTopic;
  } | null>(null);
  const [meetingOpen, setMeetingOpen] = useState(false);
  const [meetingTone, setMeetingTone] = useState<TeamMeetingTone>('MOTIVATE');
  const [meetingSubmitting, setMeetingSubmitting] = useState(false);
  const [pressModalConfId, setPressModalConfId] = useState<string | null | undefined>(undefined);

  const loadAll = useCallback(async () => {
    if (!activeSaveId) return;
    setLoading(true);
    setError(null);
    try {
      const [dynRes, mediaRes] = await Promise.all([
        apiClient.getDynamics(activeSaveId),
        apiClient.getMediaConferences(activeSaveId),
      ]);
      setDynamics(dynRes);
      setMedia(mediaRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load squad dynamics.');
    } finally {
      setLoading(false);
    }
  }, [activeSaveId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const groupedHierarchy = useMemo(() => {
    const groups: Record<HierarchyTier, HierarchyEntry[]> = {
      TEAM_LEADER: [],
      HIGHLY_INFLUENTIAL: [],
      INFLUENTIAL: [],
      OTHER: [],
    };
    for (const entry of dynamics?.hierarchy ?? []) {
      groups[entry.tier].push(entry);
    }
    return groups;
  }, [dynamics]);

  const handleOpenPlayer = (playerId: string) => {
    setActiveTab('squad');
    void selectPlayer(playerId);
  };

  const handlePromiseAction = async (promiseId: string, action: 'TRANSFER_LIST' | 'RETRACT') => {
    if (!activeSaveId) return;
    setBusyId(`${promiseId}:${action}`);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.actOnPromise(activeSaveId, promiseId, action);
      setNotice(res.event.summary);
      await Promise.all([loadAll(), refreshDashboard(activeSaveId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update promise.');
    } finally {
      setBusyId(null);
    }
  };

  const handleHoldMeeting = async () => {
    if (!activeSaveId) return;
    setMeetingSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.holdTeamMeeting(activeSaveId, meetingTone);
      setNotice(
        `${res.summary} (Morale ${res.avgMoraleDelta >= 0 ? `+${res.avgMoraleDelta}` : res.avgMoraleDelta}, Atmosphere ${res.atmosphereDelta >= 0 ? `+${res.atmosphereDelta}` : res.atmosphereDelta})`,
      );
      setMeetingOpen(false);
      await Promise.all([loadAll(), refreshDashboard(activeSaveId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Team meeting could not be held.');
    } finally {
      setMeetingSubmitting(false);
    }
  };

  const handleToggleDelegatePress = async () => {
    if (!activeSaveId || !media) return;
    const nextVal = !media.delegatePress;
    setError(null);
    try {
      const res = await apiClient.updateMediaDelegation(activeSaveId, nextVal);
      setMedia({ ...media, delegatePress: res.delegation.delegatePress });
      setNotice(
        res.delegation.delegatePress
          ? 'Assistant Manager will now handle press conferences automatically.'
          : 'Press conferences returned to your control.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update press delegation.');
    }
  };

  const activeConcerns = useMemo(
    () =>
      (dynamics?.concerns ?? []).filter((c) => c.status !== 'RESOLVED'),
    [dynamics],
  );

  const visiblePromises = useMemo(
    () => dynamics?.promises ?? [],
    [dynamics],
  );

  return (
    <div className="space-y-5">
      {/* Header & Top Action */}
      <section className="fm-panel rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-emerald-400" />
            <h1 className="text-sm font-bold uppercase tracking-wider text-white">
              Squad Dynamics & Locker Room
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dynamics && dynamics.teamMeetingCooldownDays > 0 ? (
              <span className="fm-tabular inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-950/40 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200">
                <Clock className="h-3.5 w-3.5 text-amber-400" />
                <span>Meeting Cooldown: {dynamics.teamMeetingCooldownDays}d</span>
              </span>
            ) : null}
            <button
              type="button"
              disabled={Boolean(dynamics && dynamics.teamMeetingCooldownDays > 0)}
              onClick={() => setMeetingOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
            >
              <Users className="h-3.5 w-3.5" />
              <span>Hold Team Meeting</span>
            </button>
          </div>
        </div>

        {/* 3 Core Gauges */}
        {dynamics ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              { id: 'cohesion', label: 'Team Cohesion', value: dynamics.teamCohesion },
              {
                id: 'atmosphere',
                label: 'Dressing Room Atmosphere',
                value: dynamics.dressingRoomAtmosphere,
              },
              { id: 'support', label: 'Managerial Support', value: dynamics.managerialSupport },
            ].map((gauge) => {
              const tone = getGaugeTone(gauge.value);
              const pct = Math.max(0, Math.min(100, Math.round(gauge.value)));
              return (
                <div
                  key={gauge.id}
                  data-testid={`dynamics-gauge-${gauge.id}`}
                  className="rounded-lg border border-[#243045] bg-[#0c121e] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-300">{gauge.label}</span>
                    <span className={`font-bold uppercase text-[10px] ${tone.text}`}>
                      {tone.label}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={`fm-tabular text-2xl font-bold ${tone.text}`}>{pct}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#1a2436]">
                    <div
                      className={`h-full rounded-full transition-all ${tone.bar}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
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

      {loading && !dynamics ? (
        <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
          Loading locker-room dynamics...
        </div>
      ) : null}

      {/* Media & Press Card */}
      {media ? (
        <section
          data-testid="dynamics-media-card"
          className="fm-panel rounded-lg p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Mic className="h-4 w-4 text-sky-400" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                Media & Press Conferences
              </h2>
              {media.pendingCount > 0 ? (
                <span className="fm-tabular rounded-full border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                  {media.pendingCount} Pending
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div className="flex items-center gap-2">
                <Flame className="h-3.5 w-3.5 text-amber-400" />
                <span className="text-slate-400">Media Heat:</span>
                <span className="fm-tabular font-bold text-amber-300">{media.mediaHeat}%</span>
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-200">
                <input
                  type="checkbox"
                  checked={media.delegatePress}
                  onChange={() => void handleToggleDelegatePress()}
                  className="h-3.5 w-3.5 accent-emerald-500"
                />
                <span>Delegate Press to Assistant Manager</span>
              </label>
            </div>
          </div>

          {media.conferences.length === 0 ? (
            <p className="rounded border border-[#243045] bg-[#0c121e] px-3 py-2.5 text-xs text-slate-400">
              No press conferences scheduled yet. Briefings generate automatically around matchdays.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {media.conferences.slice(0, 6).map((pc) => (
                <div
                  key={pc.id}
                  className="rounded-lg border border-[#243045] bg-[#131b2b] p-3 flex flex-col justify-between gap-2 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                        {pc.kind === 'PRE_MATCH' ? 'Pre-Match' : 'Post-Match'}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          pc.status === 'PENDING'
                            ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                            : pc.status === 'DELEGATED'
                              ? 'border-sky-500/45 bg-sky-500/15 text-sky-300'
                              : 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {pc.status}
                      </span>
                    </div>
                    <div className="font-semibold text-white truncate">
                      {pc.opponentName
                        ? `${pc.isHome ? 'vs' : '@'} ${pc.opponentName}`
                        : 'Press Briefing'}
                    </div>
                    <div className="fm-tabular text-[11px] text-slate-400">
                      {pc.fixtureDate}
                      {pc.homeGoals !== null && pc.awayGoals !== null
                        ? ` · ${pc.homeGoals}-${pc.awayGoals}`
                        : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPressModalConfId(pc.id)}
                    className={`w-full rounded-md px-3 py-1.5 text-[11px] font-bold transition-colors ${
                      pc.status === 'PENDING'
                        ? 'bg-sky-600 text-white hover:bg-sky-500'
                        : 'border border-[#243045] bg-[#0c121e] text-slate-300 hover:bg-[#1a2436]'
                    }`}
                  >
                    {pc.status === 'PENDING' ? 'Attend Press Conference' : 'View Transcript'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {dynamics ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Active Concerns & Promises */}
          <div className="xl:col-span-6 space-y-4">
            {/* Active Concerns */}
            <section className="fm-panel rounded-lg overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#243045] bg-[#131b2b] px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <ShieldAlert className="h-4 w-4 text-amber-400" />
                  <span>Active Concerns ({activeConcerns.length})</span>
                </div>
              </div>
              {activeConcerns.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-400">
                  No open player concerns. The dressing room is calm.
                </div>
              ) : (
                <div className="divide-y divide-[#1b2333]">
                  {activeConcerns.map((c) => (
                    <div
                      key={c.id}
                      className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-xs hover:bg-[#131b2b]/60"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenPlayer(c.playerId)}
                            className="font-bold text-white hover:text-emerald-300 transition-colors"
                          >
                            {c.playerName}
                          </button>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${SEVERITY_CLASSES[c.severity]}`}
                          >
                            {c.severity}
                          </span>
                          <span className="rounded border border-[#243045] bg-[#0c121e] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                            {c.concernType.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <p className="text-slate-300">{c.summary}</p>
                        <div className="fm-tabular text-[10px] text-slate-500">
                          Raised {c.createdDate}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setChatTarget({
                            playerId: c.playerId,
                            playerName: c.playerName,
                            topic: mapConcernToChatTopic(c.concernType),
                          })
                        }
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                      >
                        <MessageSquare className="h-3 w-3" />
                        <span>Talk to Player</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Active Promises */}
            <section className="fm-panel rounded-lg overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#243045] bg-[#131b2b] px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <Handshake className="h-4 w-4 text-sky-400" />
                  <span>Promises ({visiblePromises.length})</span>
                </div>
              </div>
              {visiblePromises.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-400">
                  No player promises currently logged.
                </div>
              ) : (
                <div className="divide-y divide-[#1b2333]">
                  {visiblePromises.map((p) => (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-xs hover:bg-[#131b2b]/60"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenPlayer(p.playerId)}
                            className="font-bold text-white hover:text-emerald-300 transition-colors"
                          >
                            {p.playerName}
                          </button>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              p.status === 'ACTIVE'
                                ? 'border-sky-500/45 bg-sky-500/15 text-sky-300'
                                : p.status === 'FULFILLED'
                                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                                  : 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {p.status}
                          </span>
                        </div>
                        <p className="text-slate-300">{p.description}</p>
                        <div className="fm-tabular text-[10px] text-slate-500">
                          Due {p.targetDate}
                        </div>
                      </div>

                      {p.status === 'ACTIVE' ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setChatTarget({
                                playerId: p.playerId,
                                playerName: p.playerName,
                                topic: 'FUTURE_PROMISE',
                              })
                            }
                            className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                          >
                            Talk
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `${p.id}:TRANSFER_LIST`}
                            onClick={() => void handlePromiseAction(p.id, 'TRANSFER_LIST')}
                            className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                          >
                            Transfer List
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `${p.id}:RETRACT`}
                            onClick={() => void handlePromiseAction(p.id, 'RETRACT')}
                            className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                          >
                            Retract
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Locker Room Hierarchy Breakdown */}
          <div className="xl:col-span-6">
            <section className="fm-panel rounded-lg overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#243045] bg-[#131b2b] px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <Users className="h-4 w-4 text-emerald-400" />
                  <span>Locker Room Hierarchy</span>
                </div>
                <span className="fm-tabular text-[11px] text-slate-400">
                  {dynamics.hierarchy.length} players
                </span>
              </div>

              <div className="p-4 space-y-4 max-h-[580px] overflow-y-auto">
                {TIER_META.map((tier) => {
                  const members = groupedHierarchy[tier.id];
                  return (
                    <div key={tier.id} className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span
                          className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${tier.accent}`}
                        >
                          {tier.label}
                        </span>
                        <span className="fm-tabular text-[11px] text-slate-400">
                          {dynamics.tierCounts[tier.id] ?? members.length}
                        </span>
                      </div>

                      {members.length === 0 ? (
                        <div className="rounded border border-[#1d2638] bg-[#0c121e] px-3 py-2 text-[11px] text-slate-500">
                          No players in this tier.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {members.map((player) => {
                            const moraleInfo = getMoraleInfo(player.morale);
                            return (
                              <div
                                key={player.playerId}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#243045] bg-[#131b2b] px-3 py-2 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${getPositionBadgeClass(player.primaryPosition)}`}
                                  >
                                    {player.primaryPosition}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenPlayer(player.playerId)}
                                    className="truncate font-semibold text-white hover:text-emerald-300 transition-colors"
                                  >
                                    {player.playerName}
                                  </button>
                                  <span className="fm-tabular text-[10px] text-slate-500">
                                    Ldr {player.leadership}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${moraleInfo.className}`}
                                  >
                                    {moraleInfo.label} ({Math.round(player.morale)})
                                  </span>
                                  <span className="fm-tabular rounded border border-[#243045] bg-[#0c121e] px-1.5 py-0.5 text-[10px] text-slate-300">
                                    Hap {Math.round(player.happiness)}%
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Chat with ${player.playerName}`}
                                    onClick={() =>
                                      setChatTarget({
                                        playerId: player.playerId,
                                        playerName: player.playerName,
                                        topic: 'MORALE_BOOST',
                                      })
                                    }
                                    className="rounded border border-[#2c3b55] bg-[#0c121e] p-1 text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300 transition-colors"
                                  >
                                    <MessageSquare className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      ) : null}

      {/* Recent Dynamics Log */}
      {dynamics && dynamics.log.length > 0 ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="border-b border-[#243045] bg-[#131b2b] px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-white">
            Recent Dressing Room Events
          </div>
          <div className="divide-y divide-[#1b2333] max-h-56 overflow-y-auto text-xs">
            {dynamics.log.slice(0, 12).map((evt) => (
              <div key={evt.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="fm-tabular text-[11px] text-slate-500 shrink-0">{evt.date}</span>
                  <span className="truncate text-slate-200">{evt.summary}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0 fm-tabular text-[10px]">
                  {evt.moraleDelta !== 0 ? (
                    <span className={evt.moraleDelta > 0 ? 'text-emerald-300' : 'text-rose-300'}>
                      Morale {evt.moraleDelta > 0 ? `+${evt.moraleDelta}` : evt.moraleDelta}
                    </span>
                  ) : null}
                  {evt.atmosphereDelta !== 0 ? (
                    <span className={evt.atmosphereDelta > 0 ? 'text-sky-300' : 'text-rose-300'}>
                      Atm {evt.atmosphereDelta > 0 ? `+${evt.atmosphereDelta}` : evt.atmosphereDelta}
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Hold Team Meeting Modal */}
      {meetingOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Hold Team Meeting"
            className="w-full max-w-lg rounded-xl border border-[#243045] bg-[#0c121e] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#243045] bg-[#131b2b] px-5 py-3.5">
              <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-white">
                <Users className="h-4 w-4 text-emerald-400" />
                <span>Hold Team Meeting</span>
              </div>
              <button
                type="button"
                aria-label="Close team meeting modal"
                onClick={() => setMeetingOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-[#1f293d] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-300">
                Address the first-team squad. Meetings carry a <strong>21-day cooldown</strong>.
              </p>
              <div className="space-y-2">
                {MEETING_TONES.map((t) => {
                  const selected = meetingTone === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setMeetingTone(t.id)}
                      className={`w-full rounded-lg border p-3 text-left transition-colors ${t.accent} ${
                        selected ? 'bg-[#1a2436] ring-1 ring-emerald-500/60' : 'bg-[#131b2b]'
                      }`}
                    >
                      <div className="font-bold text-white">{t.label}</div>
                      <div className="mt-0.5 text-[11px] text-slate-300">{t.desc}</div>
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-[#243045] pt-3">
                <button
                  type="button"
                  onClick={() => setMeetingOpen(false)}
                  className="rounded-md border border-[#243045] bg-[#131b2b] px-3.5 py-1.5 font-semibold text-slate-300 hover:bg-[#1a2436]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={meetingSubmitting}
                  onClick={() => void handleHoldMeeting()}
                  className="rounded-md bg-emerald-600 px-4 py-1.5 font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {meetingSubmitting ? 'Addressing Squad...' : 'Address Squad'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {chatTarget ? (
        <PlayerChatModal
          playerId={chatTarget.playerId}
          playerName={chatTarget.playerName}
          initialTopic={chatTarget.topic}
          onClose={() => setChatTarget(null)}
          onCompleted={() => {
            void loadAll();
          }}
        />
      ) : null}

      {pressModalConfId !== undefined ? (
        <PressConferenceModal
          conferenceId={pressModalConfId}
          onClose={() => setPressModalConfId(undefined)}
          onCompleted={() => {
            void loadAll();
          }}
        />
      ) : null}
    </div>
  );
}
export default DynamicsPage;