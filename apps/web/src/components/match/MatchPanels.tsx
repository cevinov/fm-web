import { useMemo, useState } from 'react';
import {
  FORMATION_PRESETS,
  type DefensiveLineLevel,
  type FormationId,
  type MatchEvent,
  type MatchPhase,
  type MatchPlayerFrame,
  type MatchReport,
  type MatchSide,
  type Mentality,
  type PassingDirectness,
  type PressingIntensity,
  type Tactic,
  type TeamMatchStats,
  type TempoLevel,
} from '@fm-web/engine';
import {
  AlertTriangle,
  ArrowLeftRight,
  Award,
  CheckCircle2,
  Shield,
  Sliders,
  Users,
} from 'lucide-react';
import {
  MENTALITY_LABELS,
  MENTALITY_ORDER,
  getConditionBadgeClass,
  getMoraleInfo,
  getPositionBadgeClass,
} from '../../utils/playerStyles.js';
import { ClubBadge } from '../common/ClubBadge.js';
import { MatchAnalyticsMaps } from './MatchAnalyticsMaps.js';
import { MomentumChart } from './MomentumChart.js';
import {
  derivePlayerTallies,
  formatCompetitionLabel,
  formatEventClock,
  getCompetitionBadgeClass,
  type ClientMatchCommand,
  type MatchClubMeta,
  type MatchPlayerMeta,
} from './matchTypes.js';

const FORMATIONS: readonly FormationId[] = ['4-3-3', '4-2-3-1', '4-4-2', '3-5-2', '3-4-2-1', '5-3-2'];

export function remapLiveTacticFormation(current: Tactic, formation: FormationId): Tactic {
  const preset = FORMATION_PRESETS[formation];
  const gkSlot = current.slots.find((s) => s.position === 'GK') ?? current.slots[0];
  const outfieldIds = current.slots
    .filter((s) => s.playerId !== gkSlot?.playerId)
    .map((s) => s.playerId);

  let outIdx = 0;
  const slots = preset.map((def) => {
    const playerId =
      def.position === 'GK' ? (gkSlot?.playerId ?? '') : (outfieldIds[outIdx++] ?? '');
    return {
      slotIndex: def.slotIndex,
      position: def.position,
      role: def.defaultRole,
      duty: def.defaultDuty,
      playerId,
      x: def.x,
      y: def.y,
    };
  });

  return {
    ...current,
    formation,
    slots,
  };
}

function getRatingBadgeClass(rating: number): string {
  if (rating >= 8.2) return 'bg-amber-500/25 text-amber-200 border-amber-400/60';
  if (rating >= 7.2) return 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50';
  if (rating >= 6.4) return 'bg-slate-600/30 text-slate-200 border-slate-500/40';
  return 'bg-rose-500/25 text-rose-200 border-rose-500/50';
}

/* -------------------------------------------------------------------------- */
/*                               MatchStatsPanel                              */
/* -------------------------------------------------------------------------- */

export interface MatchStatsPanelProps {
  stats: { home: TeamMatchStats; away: TeamMatchStats };
  homeClub: MatchClubMeta['homeClub'];
  awayClub: MatchClubMeta['awayClub'];
}

export function MatchStatsPanel({ stats, homeClub, awayClub }: MatchStatsPanelProps) {
  const rows: Array<{
    label: string;
    homeVal: number;
    awayVal: number;
    homeText?: string;
    awayText?: string;
  }> = [
    {
      label: 'Possession',
      homeVal: stats.home.possession,
      awayVal: stats.away.possession,
      homeText: `${stats.home.possession.toFixed(1)}%`,
      awayText: `${stats.away.possession.toFixed(1)}%`,
    },
    {
      label: 'Expected Goals (xG)',
      homeVal: stats.home.xg,
      awayVal: stats.away.xg,
      homeText: stats.home.xg.toFixed(2),
      awayText: stats.away.xg.toFixed(2),
    },
    { label: 'Total Shots', homeVal: stats.home.shots, awayVal: stats.away.shots },
    { label: 'Shots on Target', homeVal: stats.home.shotsOnTarget, awayVal: stats.away.shotsOnTarget },
    { label: 'Big Chances', homeVal: stats.home.bigChances, awayVal: stats.away.bigChances },
    {
      label: 'Pass Accuracy',
      homeVal: stats.home.passAccuracy,
      awayVal: stats.away.passAccuracy,
      homeText: `${Math.round(stats.home.passAccuracy)}% (${stats.home.passesCompleted}/${stats.home.passesAttempted})`,
      awayText: `${Math.round(stats.away.passAccuracy)}% (${stats.away.passesCompleted}/${stats.away.passesAttempted})`,
    },
    { label: 'Tackles', homeVal: stats.home.tackles, awayVal: stats.away.tackles },
    { label: 'Saves', homeVal: stats.home.saves, awayVal: stats.away.saves },
    { label: 'Corners', homeVal: stats.home.corners, awayVal: stats.away.corners },
    { label: 'Fouls', homeVal: stats.home.fouls, awayVal: stats.away.fouls },
    { label: 'Offsides', homeVal: stats.home.offsides, awayVal: stats.away.offsides },
    {
      label: 'Cards (Y / R)',
      homeVal: stats.home.yellowCards + stats.home.redCards * 3,
      awayVal: stats.away.yellowCards + stats.away.redCards * 3,
      homeText: `${stats.home.yellowCards} / ${stats.home.redCards}`,
      awayText: `${stats.away.yellowCards} / ${stats.away.redCards}`,
    },
  ];

  return (
    <div className="space-y-2.5" data-testid="match-stats-panel">
      <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-300 border-b border-[#1d2638] pb-2">
        <span className="flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-xs"
            style={{ backgroundColor: homeClub.primaryColor }}
          />
          {homeClub.shortName}
        </span>
        <span className="text-slate-500">Match Statistics</span>
        <span className="flex items-center gap-1.5">
          {awayClub.shortName}
          <span
            className="h-2.5 w-2.5 rounded-xs"
            style={{ backgroundColor: awayClub.primaryColor }}
          />
        </span>
      </div>

      <div className="space-y-2">
        {rows.map((row) => {
          const total = row.homeVal + row.awayVal;
          const homePct = total > 0 ? Math.round((row.homeVal / total) * 100) : 50;
          const awayPct = 100 - homePct;
          return (
            <div key={row.label} className="space-y-1">
              <div className="fm-tabular flex items-center justify-between text-[11px]">
                <span className="font-bold text-slate-100">
                  {row.homeText ?? row.homeVal}
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  {row.label}
                </span>
                <span className="font-bold text-slate-100">
                  {row.awayText ?? row.awayVal}
                </span>
              </div>
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#0b0f17]">
                <div
                  className="h-full transition-all"
                  style={{
                    width: `${homePct}%`,
                    backgroundColor: homeClub.primaryColor || '#10b981',
                  }}
                />
                <div
                  className="h-full transition-all"
                  style={{
                    width: `${awayPct}%`,
                    backgroundColor:
                      awayClub.primaryColor.toLowerCase() === homeClub.primaryColor.toLowerCase()
                        ? '#38bdf8'
                        : awayClub.primaryColor || '#f43f5e',
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                              MatchRatingsPanel                             */
/* -------------------------------------------------------------------------- */

export interface MatchRatingsPanelProps {
  clubMeta: MatchClubMeta;
  playerRatings: Record<string, number>;
  framePlayers: MatchPlayerFrame[];
  homeTactic: Tactic;
  awayTactic: Tactic;
  events: MatchEvent[];
}

export function MatchRatingsPanel({
  clubMeta,
  playerRatings,
  framePlayers,
  homeTactic,
  awayTactic,
  events,
}: MatchRatingsPanelProps) {
  const [side, setSide] = useState<MatchSide>(clubMeta.userSide);

  const liveById = useMemo(() => {
    const map = new Map<string, MatchPlayerFrame>();
    for (const fp of framePlayers) {
      map.set(fp.playerId, fp);
    }
    return map;
  }, [framePlayers]);

  const tallies = useMemo(() => derivePlayerTallies(events), [events]);

  const playersMeta = side === 'home' ? clubMeta.homePlayers : clubMeta.awayPlayers;
  const metaMap = useMemo(() => new Map(playersMeta.map((p) => [p.id, p])), [playersMeta]);
  const tactic = side === 'home' ? homeTactic : awayTactic;

  const participantRows = useMemo(() => {
    const rows: Array<{
      player: MatchPlayerMeta;
      position: string;
      rating: number;
      condition: number;
      onPitch: boolean;
    }> = [];
    const included = new Set<string>();

    for (const slot of tactic.slots) {
      const meta = metaMap.get(slot.playerId);
      if (!meta) continue;
      included.add(meta.id);
      const live = liveById.get(meta.id);
      const tally = tallies.get(meta.id);
      rows.push({
        player: meta,
        position: slot.position,
        rating: live?.rating ?? playerRatings[meta.id] ?? 6.5,
        condition: live?.condition ?? meta.condition,
        onPitch: Boolean(live) && !tally?.redCard,
      });
    }

    // Include players who were subbed off (have tally.subbedOutMinute or rating entry)
    for (const meta of playersMeta) {
      if (included.has(meta.id)) continue;
      const tally = tallies.get(meta.id);
      if (tally?.subbedOutMinute !== undefined || playerRatings[meta.id] !== undefined) {
        if (!tactic.benchIds.includes(meta.id)) {
          rows.push({
            player: meta,
            position: meta.primaryPosition,
            rating: playerRatings[meta.id] ?? 6.5,
            condition: meta.condition,
            onPitch: false,
          });
        }
      }
    }

    return rows;
  }, [tactic, metaMap, liveById, tallies, playerRatings, playersMeta]);

  return (
    <div className="space-y-2.5" data-testid="match-ratings-panel">
      <div className="flex items-center gap-1 rounded-md border border-[#243045] bg-[#0b0f17] p-0.5">
        {(['home', 'away'] as const).map((s) => {
          const club = s === 'home' ? clubMeta.homeClub : clubMeta.awayClub;
          const active = side === s;
          return (
            <button
              key={s}
              type="button"
              onClick={() => setSide(s)}
              className={`flex-1 rounded px-2 py-1 text-[11px] font-bold transition-colors ${
                active ? 'bg-[#1c283d] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {club.shortName} {s === clubMeta.userSide ? '(You)' : ''}
            </button>
          );
        })}
      </div>

      <div className="max-h-[380px] overflow-y-auto divide-y divide-[#1a2233] rounded-md border border-[#1f293d] bg-[#0b1019]">
        {participantRows.map(({ player, position, rating, condition, onPitch }) => {
          const morale = getMoraleInfo(player.morale);
          const t = tallies.get(player.id);
          return (
            <div
              key={player.id}
              className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="fm-tabular text-[10px] font-bold text-slate-500 w-5">
                    #{player.shirtNumber}
                  </span>
                  <span
                    className={`rounded border px-1 py-0 text-[9px] font-bold ${getPositionBadgeClass(player.primaryPosition)}`}
                  >
                    {position}
                  </span>
                  <span className="truncate font-semibold text-slate-100">{player.shortName}</span>
                  {t?.goals ? (
                    <span className="rounded bg-emerald-500/20 px-1 text-[10px] font-bold text-emerald-300">
                      ⚽{t.goals > 1 ? `×${t.goals}` : ''}
                    </span>
                  ) : null}
                  {t?.assists ? (
                    <span className="rounded bg-sky-500/20 px-1 text-[10px] font-bold text-sky-300">
                      A{t.assists > 1 ? `×${t.assists}` : ''}
                    </span>
                  ) : null}
                  {t?.yellowCards ? (
                    <span
                      title="Yellow card"
                      className="inline-block h-2.5 w-2 rounded-[1px] bg-yellow-400"
                    />
                  ) : null}
                  {t?.redCard ? (
                    <span
                      title="Red card"
                      className="inline-block h-2.5 w-2 rounded-[1px] bg-rose-500"
                    />
                  ) : null}
                  {t?.subbedInMinute !== undefined ? (
                    <span className="text-[10px] font-semibold text-emerald-400">
                      ↑{t.subbedInMinute}&apos;
                    </span>
                  ) : null}
                  {t?.subbedOutMinute !== undefined ? (
                    <span className="text-[10px] font-semibold text-slate-400">
                      ↓{t.subbedOutMinute}&apos;
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center gap-2 pl-6">
                  <span
                    className={`rounded border px-1.5 py-0 text-[9px] font-semibold ${morale.className}`}
                  >
                    {morale.label}
                  </span>
                  {onPitch ? (
                    <span
                      className={`fm-tabular rounded border px-1.5 py-0 text-[9px] font-semibold ${getConditionBadgeClass(condition)}`}
                    >
                      {Math.round(condition)}%
                    </span>
                  ) : (
                    <span className="text-[9px] text-slate-500">
                      {t?.redCard ? 'Sent off' : 'Subbed off'}
                    </span>
                  )}
                </div>
              </div>

              <span
                className={`fm-tabular shrink-0 rounded border px-2 py-0.5 text-xs font-extrabold ${getRatingBadgeClass(rating)}`}
              >
                {rating.toFixed(1)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                            MatchTacticsSubsPanel                           */
/* -------------------------------------------------------------------------- */

export interface MatchTacticsSubsPanelProps {
  clubMeta: MatchClubMeta;
  userTactic: Tactic;
  framePlayers: MatchPlayerFrame[];
  events: MatchEvent[];
  phase: MatchPhase;
  subsUsed: number;
  subWindowsUsed: number;
  lastCommandError: string | null;
  onCommand: (cmd: ClientMatchCommand) => void;
}

export function MatchTacticsSubsPanel({
  clubMeta,
  userTactic,
  framePlayers,
  events,
  phase,
  subsUsed,
  subWindowsUsed,
  lastCommandError,
  onCommand,
}: MatchTacticsSubsPanelProps) {
  const [selectedOutId, setSelectedOutId] = useState<string | null>(null);
  const [selectedInId, setSelectedInId] = useState<string | null>(null);

  const userPlayers =
    clubMeta.userSide === 'home' ? clubMeta.homePlayers : clubMeta.awayPlayers;
  const playerMap = useMemo(
    () => new Map(userPlayers.map((p) => [p.id, p])),
    [userPlayers],
  );
  const liveById = useMemo(() => {
    const m = new Map<string, MatchPlayerFrame>();
    for (const fp of framePlayers) m.set(fp.playerId, fp);
    return m;
  }, [framePlayers]);
  const tallies = useMemo(() => derivePlayerTallies(events), [events]);

  const subsRemaining = Math.max(0, 5 - subsUsed);
  const windowsRemaining = Math.max(0, 3 - subWindowsUsed);
  const isInPlayPhase = phase === 'FIRST_HALF' || phase === 'SECOND_HALF';
  const windowExhaustedInPlay = isInPlayPhase && windowsRemaining <= 0;
  const canAttemptSub =
    phase !== 'FULL_TIME' && subsRemaining > 0 && !windowExhaustedInPlay;

  const handleConfirmSub = () => {
    if (!canAttemptSub || !selectedOutId || !selectedInId) return;
    onCommand({
      type: 'substitute',
      side: clubMeta.userSide,
      outPlayerId: selectedOutId,
      inPlayerId: selectedInId,
    });
    setSelectedOutId(null);
    setSelectedInId(null);
  };

  const updateTacticField = (patch: Partial<Tactic>) => {
    onCommand({
      type: 'updateTactic',
      side: clubMeta.userSide,
      tactic: { ...userTactic, ...patch },
    });
  };

  const updateInstruction = <K extends keyof Tactic['instructions']>(
    key: K,
    value: Tactic['instructions'][K],
  ) => {
    onCommand({
      type: 'updateTactic',
      side: clubMeta.userSide,
      tactic: {
        ...userTactic,
        instructions: {
          ...userTactic.instructions,
          [key]: value,
        },
      },
    });
  };

  return (
    <div className="space-y-4" data-testid="match-tactics-subs-panel">
      {lastCommandError ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-rose-500/50 bg-rose-950/50 px-3 py-2 text-xs text-rose-200"
        >
          <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
          <span>{lastCommandError}</span>
        </div>
      ) : null}

      {/* Substitution Manager */}
      <div className="space-y-2 rounded-lg border border-[#1f2a3f] bg-[#0b1019] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-white">
            <ArrowLeftRight className="h-3.5 w-3.5 text-emerald-400" />
            <span>Substitutions</span>
          </div>
          <div className="fm-tabular text-[11px] font-semibold text-slate-300">
            Subs Left: <strong className="text-emerald-300">{subsRemaining}</strong>/5 · Windows:{' '}
            <strong className="text-sky-300">{windowsRemaining}</strong>/3
          </div>
        </div>

        <p className="text-[10px] text-slate-400">
          Select an on-pitch player to take off and a substitute from the bench. Half-time &amp;
          pre-match changes do not use a window.
        </p>

        {!canAttemptSub && phase !== 'FULL_TIME' ? (
          <div className="rounded border border-amber-500/40 bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-200">
            {subsRemaining <= 0
              ? 'All 5 substitutions have been used.'
              : 'All 3 in-play substitution windows have been used.'}
          </div>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {/* On-Pitch Outgoing Candidates */}
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              On Pitch (Sub Off)
            </div>
            <div className="max-h-48 overflow-y-auto space-y-1 pr-0.5">
              {userTactic.slots.map((slot) => {
                const p = playerMap.get(slot.playerId);
                if (!p) return null;
                const live = liveById.get(p.id);
                const tally = tallies.get(p.id);
                const cond = live?.condition ?? p.condition;
                const isRedCarded = Boolean(tally?.redCard);
                const selected = selectedOutId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`sub-out-${p.id}`}
                    disabled={!canAttemptSub || isRedCarded}
                    onClick={() => setSelectedOutId(selected ? null : p.id)}
                    className={`flex w-full items-center justify-between rounded border px-2 py-1 text-left text-[11px] transition-colors disabled:opacity-45 ${
                      selected
                        ? 'border-amber-400 bg-amber-500/20 text-white'
                        : 'border-[#1d273a] bg-[#101624] text-slate-200 hover:border-[#32425e]'
                    }`}
                  >
                    <span className="truncate">
                      <span className="fm-tabular text-slate-400 mr-1">#{p.shirtNumber}</span>
                      <span className="font-semibold">{p.shortName}</span>
                      <span className="ml-1 text-[10px] text-slate-400">({slot.position})</span>
                    </span>
                    <span
                      className={`fm-tabular rounded border px-1 py-0 text-[9px] font-bold ${getConditionBadgeClass(cond)}`}
                    >
                      {isRedCarded ? 'RC' : `${Math.round(cond)}%`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bench Incoming Candidates */}
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Bench (Bring On)
            </div>
            <div className="max-h-48 overflow-y-auto space-y-1 pr-0.5">
              {userTactic.benchIds.length === 0 ? (
                <div className="rounded border border-[#1d273a] bg-[#101624] p-2 text-[11px] text-slate-500">
                  No bench players available.
                </div>
              ) : (
                userTactic.benchIds.map((bId) => {
                  const p = playerMap.get(bId);
                  if (!p) return null;
                  const unavailable = p.injuryDaysRemaining > 0 || p.suspendedMatches > 0;
                  const selected = selectedInId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-testid={`sub-in-${p.id}`}
                      disabled={!canAttemptSub || unavailable}
                      onClick={() => setSelectedInId(selected ? null : p.id)}
                      className={`flex w-full items-center justify-between rounded border px-2 py-1 text-left text-[11px] transition-colors disabled:opacity-45 ${
                        selected
                          ? 'border-emerald-400 bg-emerald-500/20 text-white'
                          : 'border-[#1d273a] bg-[#101624] text-slate-200 hover:border-[#32425e]'
                      }`}
                    >
                      <span className="truncate">
                        <span className="fm-tabular text-slate-400 mr-1">#{p.shirtNumber}</span>
                        <span className="font-semibold">{p.shortName}</span>
                        <span className="ml-1 text-[10px] text-slate-400">
                          ({p.primaryPosition})
                        </span>
                      </span>
                      <span
                        className={`fm-tabular rounded border px-1 py-0 text-[9px] font-bold ${
                          unavailable
                            ? 'border-rose-500/50 bg-rose-500/20 text-rose-300'
                            : getConditionBadgeClass(p.condition)
                        }`}
                      >
                        {p.injuryDaysRemaining > 0
                          ? 'INJ'
                          : p.suspendedMatches > 0
                            ? 'SUSP'
                            : `${Math.round(p.condition)}%`}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleConfirmSub}
          disabled={!canAttemptSub || !selectedOutId || !selectedInId}
          className="w-full rounded-md border border-emerald-400/50 bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-40 transition-colors"
        >
          Make Substitution
        </button>
      </div>

      {/* Live Tactical Adjustments */}
      <div className="space-y-3 rounded-lg border border-[#1f2a3f] bg-[#0b1019] p-3">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-white">
          <Sliders className="h-3.5 w-3.5 text-sky-400" />
          <span>Live Tactical Tweaks</span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label
              htmlFor="live-formation"
              className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
            >
              Formation
            </label>
            <select
              id="live-formation"
              disabled={phase === 'FULL_TIME'}
              value={userTactic.formation}
              onChange={(e) =>
                onCommand({
                  type: 'updateTactic',
                  side: clubMeta.userSide,
                  tactic: remapLiveTacticFormation(userTactic, e.target.value as FormationId),
                })
              }
              className="w-full rounded border border-[#28354e] bg-[#111826] px-2 py-1 text-xs font-bold text-white"
            >
              {FORMATIONS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="live-mentality"
              className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
            >
              Mentality
            </label>
            <select
              id="live-mentality"
              disabled={phase === 'FULL_TIME'}
              value={userTactic.mentality}
              onChange={(e) => updateTacticField({ mentality: e.target.value as Mentality })}
              className="w-full rounded border border-[#28354e] bg-[#111826] px-2 py-1 text-xs font-bold text-white"
            >
              {MENTALITY_ORDER.map((m) => (
                <option key={m} value={m}>
                  {MENTALITY_LABELS[m]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="live-passing"
              className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
            >
              Passing
            </label>
            <select
              id="live-passing"
              disabled={phase === 'FULL_TIME'}
              value={userTactic.instructions.passingDirectness}
              onChange={(e) =>
                updateInstruction('passingDirectness', e.target.value as PassingDirectness)
              }
              className="w-full rounded border border-[#28354e] bg-[#111826] px-2 py-1 text-xs text-slate-100"
            >
              <option value="MUCH_SHORTER">Much Shorter</option>
              <option value="SHORTER">Shorter</option>
              <option value="STANDARD">Standard</option>
              <option value="MORE_DIRECT">More Direct</option>
              <option value="MUCH_MORE_DIRECT">Much More Direct</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="live-tempo"
              className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
            >
              Tempo
            </label>
            <select
              id="live-tempo"
              disabled={phase === 'FULL_TIME'}
              value={userTactic.instructions.tempo}
              onChange={(e) => updateInstruction('tempo', e.target.value as TempoLevel)}
              className="w-full rounded border border-[#28354e] bg-[#111826] px-2 py-1 text-xs text-slate-100"
            >
              <option value="MUCH_LOWER">Much Lower</option>
              <option value="LOWER">Lower</option>
              <option value="STANDARD">Standard</option>
              <option value="HIGHER">Higher</option>
              <option value="MUCH_HIGHER">Much Higher</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="live-pressing"
              className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
            >
              Pressing
            </label>
            <select
              id="live-pressing"
              disabled={phase === 'FULL_TIME'}
              value={userTactic.instructions.pressingIntensity}
              onChange={(e) =>
                updateInstruction('pressingIntensity', e.target.value as PressingIntensity)
              }
              className="w-full rounded border border-[#28354e] bg-[#111826] px-2 py-1 text-xs text-slate-100"
            >
              <option value="MUCH_LESS_OFTEN">Much Less Often</option>
              <option value="LESS_OFTEN">Less Often</option>
              <option value="STANDARD">Standard</option>
              <option value="MORE_OFTEN">More Often</option>
              <option value="MUCH_MORE_OFTEN">Much More Often</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="live-def-line"
              className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
            >
              Defensive Line
            </label>
            <select
              id="live-def-line"
              disabled={phase === 'FULL_TIME'}
              value={userTactic.instructions.defensiveLine}
              onChange={(e) =>
                updateInstruction('defensiveLine', e.target.value as DefensiveLineLevel)
              }
              className="w-full rounded border border-[#28354e] bg-[#111826] px-2 py-1 text-xs text-slate-100"
            >
              <option value="MUCH_LOWER">Much Lower</option>
              <option value="LOWER">Lower</option>
              <option value="STANDARD">Standard</option>
              <option value="HIGHER">Higher</option>
              <option value="MUCH_HIGHER">Much Higher</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               FullTimeSummary                              */
/* -------------------------------------------------------------------------- */

export interface FullTimeSummaryProps {
  report: MatchReport;
  clubMeta: MatchClubMeta;
  onReturnToInbox: () => void | Promise<void>;
  returning?: boolean;
}

export function FullTimeSummary({
  report,
  clubMeta,
  onReturnToInbox,
  returning = false,
}: FullTimeSummaryProps) {
  const [fullTimeReaction, setFullTimeReaction] = useState<string | null>(null);

  const playerLookup = useMemo(() => {
    const map = new Map<string, { meta: MatchPlayerMeta; club: MatchClubMeta['homeClub'] }>();
    for (const p of clubMeta.homePlayers) map.set(p.id, { meta: p, club: clubMeta.homeClub });
    for (const p of clubMeta.awayPlayers) map.set(p.id, { meta: p, club: clubMeta.awayClub });
    return map;
  }, [clubMeta]);

  const motm = useMemo(() => {
    let bestId: string | null = null;
    let bestScore = -1;
    let bestRating = -1;
    for (const [id, rating] of Object.entries(report.playerRatings)) {
      const sum = report.playerStats?.[id];
      const tieBonus = sum ? sum.goals * 0.05 + sum.assists * 0.02 : 0;
      const composite = rating + tieBonus;
      if (composite > bestScore) {
        bestScore = composite;
        bestRating = rating;
        bestId = id;
      }
    }
    if (!bestId) return null;
    const found = playerLookup.get(bestId);
    if (!found) return null;
    const summary = report.playerStats?.[bestId];
    return { ...found, rating: bestRating, summary };
  }, [report, playerLookup]);

  const keyEvents = useMemo(
    () =>
      report.events.filter(
        (e) =>
          e.type === 'GOAL' ||
          e.type === 'OWN_GOAL' ||
          e.type === 'RED_CARD' ||
          e.type === 'PENALTY_MISSED' ||
          (e.type === 'FULL_TIME' && e.minute > 90),
      ),
    [report.events],
  );

  const cupOutcome = report.cupOutcome;
  const competitionLabel = cupOutcome
    ? formatCompetitionLabel(cupOutcome.competitionName, cupOutcome.roundName)
    : clubMeta.competitionName
      ? formatCompetitionLabel(clubMeta.competitionName, clubMeta.roundName)
      : '';
  const competitionKind = cupOutcome?.kind ?? clubMeta.competitionKind;

  const aetHome = cupOutcome?.extraTime
    ? report.homeGoals + (cupOutcome.etHomeGoals ?? 0)
    : null;
  const aetAway = cupOutcome?.extraTime
    ? report.awayGoals + (cupOutcome.etAwayGoals ?? 0)
    : null;
  const hasPens =
    cupOutcome?.penHomeGoals !== undefined && cupOutcome?.penAwayGoals !== undefined;

  const userGoals =
    clubMeta.userSide === 'home' ? report.homeGoals : report.awayGoals;
  const oppGoals =
    clubMeta.userSide === 'home' ? report.awayGoals : report.homeGoals;
  const resultLabel = cupOutcome?.winnerClubId
    ? cupOutcome.winnerClubId === clubMeta.userClubId
      ? 'VICTORY'
      : 'DEFEAT'
    : userGoals > oppGoals
      ? 'VICTORY'
      : userGoals < oppGoals
        ? 'DEFEAT'
        : 'DRAW';
  const resultClass =
    resultLabel === 'VICTORY'
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
      : resultLabel === 'DEFEAT'
        ? 'bg-rose-500/20 text-rose-300 border-rose-500/50'
        : 'bg-amber-500/20 text-amber-300 border-amber-500/50';

  return (
    <div className="space-y-4" data-testid="full-time-summary">
      <section className="fm-panel rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-[#1a2436] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-300">
              Full-Time Report
            </span>
            {competitionLabel ? (
              <span
                data-testid="fulltime-competition-badge"
                data-competition-kind={competitionKind ?? 'LEAGUE'}
                className={`rounded border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${getCompetitionBadgeClass(competitionKind)}`}
              >
                {competitionLabel}
              </span>
            ) : null}
            <span className={`rounded border px-2 py-0.5 text-[11px] font-bold uppercase ${resultClass}`}>
              {resultLabel}
            </span>
            <span className="text-xs text-slate-400">{clubMeta.homeClub.stadiumName}</span>
          </div>

          <button
            type="button"
            onClick={() => void onReturnToInbox()}
            disabled={returning}
            className="inline-flex items-center gap-2 rounded-md border border-emerald-400/50 bg-emerald-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-white shadow hover:bg-emerald-500 disabled:opacity-50 transition-colors"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>{returning ? 'Returning...' : 'Return to Inbox'}</span>
          </button>
        </div>

        {/* Big Scoreline Banner */}
        <div className="grid grid-cols-3 items-center gap-4 rounded-lg border border-[#243045] bg-[#0b1019] p-4">
          <div className="flex items-center gap-3 min-w-0">
            <ClubBadge
              name={clubMeta.homeClub.name}
              shortName={clubMeta.homeClub.shortName}
              primaryColor={clubMeta.homeClub.primaryColor}
              secondaryColor={clubMeta.homeClub.secondaryColor}
              size="lg"
            />
            <div className="min-w-0">
              <div className="truncate text-base font-extrabold text-white">
                {clubMeta.homeClub.name}
              </div>
              <div className="text-[11px] text-slate-400">
                xG {report.stats.home.xg.toFixed(2)}
              </div>
            </div>
          </div>

          <div className="text-center">
            <div className="fm-tabular text-4xl font-black tracking-tight text-white">
              {report.homeGoals} <span className="text-slate-500">-</span> {report.awayGoals}
            </div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-emerald-400 mt-0.5">
              Final Score
            </div>
            {aetHome !== null && aetAway !== null ? (
              <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
                <span
                  data-testid="fulltime-aet-badge"
                  className="fm-tabular rounded border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-200"
                >
                  AET {aetHome}–{aetAway}
                </span>
                {hasPens ? (
                  <span
                    data-testid="fulltime-pens-badge"
                    className="fm-tabular rounded border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-200"
                  >
                    Pens {cupOutcome!.penHomeGoals}–{cupOutcome!.penAwayGoals}
                  </span>
                ) : null}
              </div>
            ) : hasPens ? (
              <div className="mt-1.5 flex items-center justify-center">
                <span
                  data-testid="fulltime-pens-badge"
                  className="fm-tabular rounded border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-200"
                >
                  Pens {cupOutcome!.penHomeGoals}–{cupOutcome!.penAwayGoals}
                </span>
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-3 min-w-0 text-right">
            <div className="min-w-0">
              <div className="truncate text-base font-extrabold text-white">
                {clubMeta.awayClub.name}
              </div>
              <div className="text-[11px] text-slate-400">
                xG {report.stats.away.xg.toFixed(2)}
              </div>
            </div>
            <ClubBadge
              name={clubMeta.awayClub.name}
              shortName={clubMeta.awayClub.shortName}
              primaryColor={clubMeta.awayClub.primaryColor}
              secondaryColor={clubMeta.awayClub.secondaryColor}
              size="lg"
            />
          </div>
        </div>

        {/* Scorer & Key Incident Strip + Man of the Match */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 rounded-lg border border-[#1e2739] bg-[#0c111b] p-3.5 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Scorers &amp; Major Incidents
            </div>
            {keyEvents.length === 0 ? (
              <div className="text-xs text-slate-500">0-0 stalemate — no goals or dismissals.</div>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {keyEvents.map((ev) => {
                  const pInfo = ev.playerId ? playerLookup.get(ev.playerId) : undefined;
                  const assistInfo = ev.secondaryPlayerId
                    ? playerLookup.get(ev.secondaryPlayerId)
                    : undefined;
                  return (
                    <li
                      key={ev.id}
                      className="flex items-center justify-between gap-2 rounded bg-[#121927] px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="fm-tabular font-bold text-emerald-300 shrink-0">
                          {formatEventClock(ev)}
                        </span>
                        <span className="font-semibold text-white truncate">
                          {ev.type === 'RED_CARD'
                            ? `🟥 ${pInfo?.meta.name ?? ev.text}`
                            : ev.type === 'OWN_GOAL'
                              ? `⚽ (OG) ${pInfo?.meta.name ?? ev.text}`
                              : ev.type === 'PENALTY_MISSED'
                                ? `❌ Pen Missed: ${pInfo?.meta.name ?? ev.text}`
                                : ev.type === 'FULL_TIME'
                                  ? `⏱️ ${ev.text}`
                                  : `⚽ ${pInfo?.meta.name ?? ev.text}`}
                        </span>
                        {assistInfo ? (
                          <span className="text-[11px] text-slate-400 truncate">
                            (Ast: {assistInfo.meta.shortName})
                          </span>
                        ) : null}
                      </div>
                      {pInfo ? (
                        <span className="text-[10px] font-bold uppercase text-slate-400 shrink-0">
                          {pInfo.club.shortName}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="lg:col-span-5 rounded-lg border border-amber-500/35 bg-gradient-to-br from-amber-950/35 to-[#0c111b] p-3.5 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
              <Award className="h-4 w-4" />
              <span>Man of the Match</span>
            </div>
            {motm ? (
              <div className="flex items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ClubBadge
                    name={motm.club.name}
                    shortName={motm.club.shortName}
                    primaryColor={motm.club.primaryColor}
                    secondaryColor={motm.club.secondaryColor}
                    size="md"
                  />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-white">{motm.meta.name}</div>
                    <div className="text-[11px] text-slate-300">
                      {motm.meta.primaryPosition} · {motm.club.name}
                    </div>
                    {motm.summary ? (
                      <div className="fm-tabular text-[11px] text-slate-400 mt-0.5">
                        {motm.summary.goals}G · {motm.summary.assists}A · {motm.summary.minutes} min
                      </div>
                    ) : null}
                  </div>
                </div>
                <span className="fm-tabular rounded-md border border-amber-400/60 bg-amber-500/25 px-3 py-1.5 text-lg font-black text-amber-200">
                  {motm.rating.toFixed(1)}
                </span>
              </div>
            ) : (
              <div className="text-xs text-slate-400">Ratings unavailable</div>
            )}
          </div>
        </div>

        {/* Post-Match Dressing Room Team Talk */}
        <div className="rounded-lg border border-[#1e2739] bg-[#0c111b] p-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
            Full-Time Team Talk
          </div>
          {fullTimeReaction ? (
            <div className="text-xs font-semibold text-emerald-300">{fullTimeReaction}</div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { label: 'Praise Effort', msg: 'Players leave the pitch buoyed by your praise.' },
                  { label: 'Calm Down', msg: 'You tell the squad to keep perspective and recover.' },
                  { label: 'Demand More', msg: 'You remind the dressing room that standards must rise.' },
                  { label: 'Thrash', msg: 'A fiery post-match verdict echoes through the dressing room.' },
                ] as const
              ).map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => setFullTimeReaction(item.msg)}
                  className="rounded border border-[#2a3852] bg-[#141b29] px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-emerald-400/50 hover:text-white transition-colors"
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <MomentumChart
        timeline={report.momentumTimeline}
        currentMinute={90}
        homeClub={clubMeta.homeClub}
        awayClub={clubMeta.awayClub}
      />

      <MatchAnalyticsMaps
        report={report}
        homeClubName={clubMeta.homeClub.name}
        awayClubName={clubMeta.awayClub.name}
        homeColor={clubMeta.homeClub.primaryColor}
        awayColor={clubMeta.awayClub.primaryColor}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 fm-panel rounded-lg p-4">
          <MatchStatsPanel
            stats={report.stats}
            homeClub={clubMeta.homeClub}
            awayClub={clubMeta.awayClub}
          />
        </div>
        <div className="lg:col-span-7 fm-panel rounded-lg p-4 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
            <Users className="h-3.5 w-3.5 text-emerald-400" />
            <span>Matchday Player Ratings</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(['home', 'away'] as const).map((side) => {
              const club = side === 'home' ? clubMeta.homeClub : clubMeta.awayClub;
              const players = side === 'home' ? clubMeta.homePlayers : clubMeta.awayPlayers;
              const rated = players
                .filter((p) => report.playerRatings[p.id] !== undefined)
                .sort((a, b) => (report.playerRatings[b.id] ?? 0) - (report.playerRatings[a.id] ?? 0));
              return (
                <div
                  key={side}
                  className="rounded border border-[#1f293d] bg-[#0b1019] p-2.5 space-y-1.5"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-white border-b border-[#1c2538] pb-1">
                    <Shield className="h-3 w-3 text-slate-400" />
                    <span>{club.name}</span>
                  </div>
                  <div className="space-y-1 max-h-64 overflow-y-auto">
                    {rated.map((p) => {
                      const r = report.playerRatings[p.id] ?? 6.5;
                      const pSum = report.playerStats?.[p.id];
                      return (
                        <div
                          key={p.id}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="truncate text-slate-200">
                            <span className="fm-tabular text-slate-500 mr-1">
                              #{p.shirtNumber}
                            </span>
                            {p.shortName}
                            {pSum && pSum.goals > 0 ? ` ⚽${pSum.goals}` : ''}
                            {pSum && pSum.assists > 0 ? ` 🅰${pSum.assists}` : ''}
                          </span>
                          <span
                            className={`fm-tabular rounded border px-1.5 py-0 font-bold ${getRatingBadgeClass(r)}`}
                          >
                            {r.toFixed(1)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
