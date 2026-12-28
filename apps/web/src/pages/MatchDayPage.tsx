import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  HighlightMode,
  LiveMatchSnapshot,
  MatchEvent,
  MatchEventType,
  MatchPhase,
  MatchReport,
  MatchTickFrame,
  ShoutType,
  TeamMatchStats,
  TeamTalkTone,
} from '@fm-web/engine';
import {
  Activity,
  AlertTriangle,
  FastForward,
  Flag,
  Flame,
  Megaphone,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Tv,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { ClubBadge } from '../components/common/ClubBadge.js';
import {
  FullTimeSummary,
  MatchRatingsPanel,
  MatchStatsPanel,
  MatchTacticsSubsPanel,
} from '../components/match/MatchPanels.js';
import { MomentumChart } from '../components/match/MomentumChart.js';
import { PitchCanvas } from '../components/match/PitchCanvas.js';
import {
  MATCH_3D_CAMERAS,
  type Match3DCameraMode,
} from '../components/match/match3dTypes.js';

const LazyPitchCanvas3D = lazy(() =>
  import('../components/match/PitchCanvas3D.js').then((mod) => ({ default: mod.PitchCanvas3D })),
);

class Match3DErrorBoundary extends Component<
  { children: ReactNode; onFallback2D: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div
          data-testid="pitch-3d-error"
          className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-3 rounded-lg border border-[#243045] bg-[#0c121e] p-6 text-center text-xs text-slate-300"
        >
          <span>3D Broadcast view encountered a rendering error.</span>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false });
              this.props.onFallback2D();
            }}
            className="rounded bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
          >
            Switch to 2D Pitch
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
import {
  buildMatchWsUrl,
  formatCompetitionLabel,
  formatEventClock,
  formatMatchClock,
  formatPhaseLabel,
  getCompetitionBadgeClass,
  mergeUniqueEvents,
  updateMomentumTimelinePoint,
  type ClientMatchCommand,
  type MatchClubMeta,
  type MatchServerMessage,
} from '../components/match/matchTypes.js';
import { useGameStore } from '../store/gameStore.js';
import { MatchAudioEngine } from '../utils/matchAudio.js';

export { buildMatchWsUrl };
export type { ClientMatchCommand, MatchClubMeta, MatchServerMessage };

/* -------------------------------------------------------------------------- */
/*                              MatchControlsBar                              */
/* -------------------------------------------------------------------------- */

export interface MatchControlsBarProps {
  isPlaying: boolean;
  speed: 1 | 2 | 4 | 8;
  highlightMode: HighlightMode;
  subsRemaining: number;
  windowsRemaining: number;
  onCommand: (cmd: ClientMatchCommand) => void;
  soundMuted?: boolean;
  onToggleSound?: () => void;
  phase?: MatchPhase;
  highlightActive?: boolean;
  disabled?: boolean;
}

const SPEEDS: ReadonlyArray<1 | 2 | 4 | 8> = [1, 2, 4, 8];

const WATCH_MODES: ReadonlyArray<{ mode: Exclude<HighlightMode, 'instant'>; label: string }> = [
  { mode: 'full', label: 'Full' },
  { mode: 'extended', label: 'Extended' },
  { mode: 'key', label: 'Key' },
  { mode: 'commentary', label: 'Commentary' },
];

/**
 * Broadcast match playback bar controlling Play/Pause, 1x-8x speed,
 * watch/highlight mode switching, Instant Result, sound mute, and sub allowances.
 */
export function MatchControlsBar({
  isPlaying,
  speed,
  highlightMode,
  subsRemaining,
  windowsRemaining,
  onCommand,
  soundMuted = true,
  onToggleSound,
  phase,
  highlightActive = false,
  disabled = false,
}: MatchControlsBarProps) {
  const isFinished = phase === 'FULL_TIME';

  return (
    <div
      data-testid="match-controls-bar"
      className="fm-panel rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
    >
      {/* Left: Play/Pause + Speed */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={disabled || isFinished}
          onClick={() => onCommand({ type: isPlaying ? 'pause' : 'play' })}
          className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider text-white shadow-sm transition-colors disabled:opacity-45 ${
            isPlaying
              ? 'border border-amber-400/50 bg-amber-600 hover:bg-amber-500'
              : 'border border-emerald-400/50 bg-emerald-600 hover:bg-emerald-500'
          }`}
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-current" />}
          <span>{isPlaying ? 'Pause' : 'Play'}</span>
        </button>

        <div
          className="inline-flex items-center rounded-md border border-[#243045] bg-[#0b0f17] p-0.5"
          role="group"
          aria-label="Playback speed"
        >
          {SPEEDS.map((s) => {
            const active = speed === s;
            return (
              <button
                key={s}
                type="button"
                disabled={disabled || isFinished}
                onClick={() => onCommand({ type: 'speed', speed: s })}
                aria-pressed={active}
                className={`fm-tabular rounded px-2 py-1 text-[11px] font-bold transition-colors disabled:opacity-45 ${
                  active ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {s}x
              </button>
            );
          })}
        </div>

        {isPlaying && (highlightMode === 'key' || highlightMode === 'extended') ? (
          <span
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
              highlightActive
                ? 'border-amber-400/60 bg-amber-500/20 text-amber-200 animate-pulse'
                : 'border-sky-500/40 bg-sky-500/15 text-sky-300'
            }`}
          >
            {highlightActive ? (
              <>
                <Flame className="h-3 w-3" />
                <span>Key Highlight</span>
              </>
            ) : (
              <>
                <FastForward className="h-3 w-3" />
                <span>Fast-Forwarding</span>
              </>
            )}
          </span>
        ) : null}
      </div>

      {/* Center: Highlight / Watch Mode Switcher */}
      <div
        className="inline-flex flex-wrap items-center rounded-md border border-[#243045] bg-[#0b0f17] p-0.5"
        role="group"
        aria-label="Watch mode"
      >
        {WATCH_MODES.map((item) => {
          const active = highlightMode === item.mode;
          return (
            <button
              key={item.mode}
              type="button"
              disabled={disabled || isFinished}
              onClick={() => onCommand({ type: 'setHighlightMode', mode: item.mode })}
              aria-pressed={active}
              className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-45 ${
                active ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Right: Subs allowance, Sound, Instant Result */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="fm-tabular hidden sm:flex items-center gap-1.5 rounded border border-[#243045] bg-[#0d121c] px-2.5 py-1 text-[11px] text-slate-300">
          <span>
            Subs <strong className="text-emerald-300">{subsRemaining}</strong>
          </span>
          <span className="text-slate-600">·</span>
          <span>
            Win <strong className="text-sky-300">{windowsRemaining}</strong>
          </span>
        </div>

        {onToggleSound ? (
          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundMuted ? 'Unmute stadium audio' : 'Mute stadium audio'}
            title={soundMuted ? 'Enable stadium SFX' : 'Mute stadium SFX'}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
              soundMuted
                ? 'border-[#2b3952] bg-[#141b29] text-slate-400 hover:text-white'
                : 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
            }`}
          >
            {soundMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            <span className="hidden md:inline">{soundMuted ? 'Muted' : 'SFX On'}</span>
          </button>
        ) : null}

        <button
          type="button"
          disabled={disabled || isFinished}
          onClick={() => onCommand({ type: 'instantResult' })}
          className="inline-flex items-center gap-1.5 rounded-md border border-violet-400/50 bg-violet-700/80 px-3 py-1.5 text-xs font-bold text-white hover:bg-violet-600 disabled:opacity-45 transition-colors"
        >
          <Zap className="h-3.5 w-3.5" />
          <span>Instant Result</span>
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Helper Metadata                              */
/* -------------------------------------------------------------------------- */

const SHOUT_OPTIONS: ReadonlyArray<{ shout: ShoutType; label: string; hint: string }> = [
  { shout: 'ENCOURAGE', label: 'Encourage', hint: 'Lift mental & technical sharpness' },
  { shout: 'DEMAND_MORE', label: 'Demand More', hint: 'Raise pressing & work rate' },
  { shout: 'FOCUS', label: 'Focus', hint: 'Tighten concentration & discipline' },
  { shout: 'CALM_DOWN', label: 'Calm Down', hint: 'Reduce rash fouls & cards' },
  { shout: 'PRAISE', label: 'Praise', hint: 'Reward team when ahead or level' },
  { shout: 'FIRE_UP', label: 'Fire Up', hint: 'Aggressive pressing burst' },
];

const TEAM_TALK_TONES: ReadonlyArray<{
  tone: TeamTalkTone;
  label: string;
  desc: string;
  className: string;
}> = [
  {
    tone: 'ENCOURAGE',
    label: 'Encourage',
    desc: 'Calm belief & technical confidence',
    className: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25',
  },
  {
    tone: 'CALM',
    label: 'Keep Calm',
    desc: 'Composure & discipline focus',
    className: 'border-sky-500/45 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25',
  },
  {
    tone: 'DEMAND_MORE',
    label: 'Demand More',
    desc: 'Higher intensity & pressing',
    className: 'border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25',
  },
  {
    tone: 'PRAISE',
    label: 'Praise',
    desc: 'Reward strong start (best when leading)',
    className: 'border-lime-500/45 bg-lime-500/15 text-lime-200 hover:bg-lime-500/25',
  },
  {
    tone: 'THRASH',
    label: 'Hairdryer / Thrash',
    desc: 'Maximum urgency & physicality',
    className: 'border-rose-500/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25',
  },
];

function getEventBadge(type: MatchEventType): { icon: string; badgeClass: string } {
  switch (type) {
    case 'GOAL':
    case 'OWN_GOAL':
      return { icon: '⚽', badgeClass: 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200' };
    case 'ASSIST':
      return { icon: '🅰️', badgeClass: 'border-sky-500/40 bg-sky-500/15 text-sky-200' };
    case 'SAVE':
      return { icon: '🧤', badgeClass: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200' };
    case 'WOODWORK':
      return { icon: '🥅', badgeClass: 'border-orange-500/45 bg-orange-500/20 text-orange-200' };
    case 'BIG_CHANCE':
    case 'SHOT_ON_TARGET':
      return { icon: '🎯', badgeClass: 'border-amber-500/40 bg-amber-500/15 text-amber-200' };
    case 'YELLOW_CARD':
      return { icon: '🟨', badgeClass: 'border-yellow-500/45 bg-yellow-500/20 text-yellow-200' };
    case 'RED_CARD':
      return { icon: '🟥', badgeClass: 'border-rose-500/50 bg-rose-500/25 text-rose-200' };
    case 'OFFSIDE':
      return { icon: '🚩', badgeClass: 'border-sky-500/40 bg-sky-500/15 text-sky-200' };
    case 'SUBSTITUTION':
      return { icon: '🔄', badgeClass: 'border-teal-500/40 bg-teal-500/15 text-teal-200' };
    case 'INJURY':
      return { icon: '🩹', badgeClass: 'border-rose-500/40 bg-rose-500/15 text-rose-200' };
    case 'PENALTY_AWARDED':
    case 'PENALTY_MISSED':
      return { icon: '⚠️', badgeClass: 'border-amber-500/50 bg-amber-500/20 text-amber-200' };
    case 'SHOUT':
      return { icon: '📣', badgeClass: 'border-violet-500/40 bg-violet-500/15 text-violet-200' };
    default:
      return { icon: '•', badgeClass: 'border-[#27354d] bg-[#141b29] text-slate-300' };
  }
}

type CommentaryFilter = 'ALL' | 'HIGHLIGHTS' | 'GOALS_CARDS';
type SidePanelTab = 'stats' | 'ratings' | 'tactics';

export interface MatchDayPageProps {
  saveId?: string;
  fixtureId?: string;
  wsFactory?: (url: string) => WebSocket;
  onReturnToInbox?: () => void | Promise<void>;
}

/**
 * Full-featured Broadcast Match Day Control Center connected to `/ws/match/:saveId/:fixtureId`.
 */
export function MatchDayPage({
  saveId: propSaveId,
  fixtureId: propFixtureId,
  wsFactory,
  onReturnToInbox,
}: MatchDayPageProps) {
  const storeSaveId = useGameStore((s) => s.activeSaveId);
  const dashboard = useGameStore((s) => s.dashboard);
  const completeMatchAndReturnToInbox = useGameStore((s) => s.completeMatchAndReturnToInbox);
  const setActiveTab = useGameStore((s) => s.setActiveTab);

  const saveId = propSaveId ?? storeSaveId;
  const fixtureId = propFixtureId ?? dashboard?.nextFixture?.id ?? null;

  const [snapshot, setSnapshot] = useState<LiveMatchSnapshot | null>(null);
  const [clubMeta, setClubMeta] = useState<MatchClubMeta | null>(null);
  const [latestFrame, setLatestFrame] = useState<MatchTickFrame | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4 | 8>(1);
  const [highlightMode, setHighlightMode] = useState<HighlightMode>('key');
  const [highlightActive, setHighlightActive] = useState(false);
  const [phase, setPhase] = useState<MatchPhase>('PRE_MATCH');
  const [minute, setMinute] = useState(0);
  const [addedTime, setAddedTime] = useState(0);
  const [homeGoals, setHomeGoals] = useState(0);
  const [awayGoals, setAwayGoals] = useState(0);
  const [stats, setStats] = useState<{ home: TeamMatchStats; away: TeamMatchStats } | null>(null);
  const [events, setEvents] = useState<MatchEvent[]>([]);
  const [momentumTimeline, setMomentumTimeline] = useState<
    Array<{ minute: number; homeMomentum: number }>
  >([]);
  const [playerRatings, setPlayerRatings] = useState<Record<string, number>>({});
  const [fullTimeReport, setFullTimeReport] = useState<MatchReport | null>(null);

  const [connectionState, setConnectionState] = useState<
    'connecting' | 'connected' | 'reconnecting' | 'error'
  >('connecting');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [lastCommandError, setLastCommandError] = useState<string | null>(null);
  const [commandNotice, setCommandNotice] = useState<string | null>(null);

  const [commentaryFilter, setCommentaryFilter] = useState<CommentaryFilter>('ALL');
  const [sideTab, setSideTab] = useState<SidePanelTab>('stats');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [cameraMode, setCameraMode] = useState<Match3DCameraMode>('broadcast');
  const [soundMuted, setSoundMuted] = useState(true);
  const [preMatchTalkHandled, setPreMatchTalkHandled] = useState(false);
  const [halfTimeTalkHandled, setHalfTimeTalkHandled] = useState(false);
  const [returningToInbox, setReturningToInbox] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const wsFactoryRef = useRef(wsFactory);
  wsFactoryRef.current = wsFactory;
  const prevMatchKeyRef = useRef<string>(`${saveId ?? ''}:${fixtureId ?? ''}`);
  const audioRef = useRef<MatchAudioEngine | null>(null);
  const playedAudioIdsRef = useRef<Set<string>>(new Set());
  const audioPrimedRef = useRef(false);
  const lastOwnerIdRef = useRef<string | null>(null);
  const fullTimeCommittedRef = useRef(false);
  const reconnectAttemptRef = useRef(0);
  const phaseRef = useRef<MatchPhase>('PRE_MATCH');
  phaseRef.current = phase;
  const pendingTeamTalkPhaseRef = useRef<'PRE_MATCH' | 'HALF_TIME' | null>(null);

  if (!audioRef.current) {
    audioRef.current = new MatchAudioEngine();
  }

  useEffect(() => {
    return () => {
      audioRef.current?.dispose();
    };
  }, []);

  const playAudioForNewEvents = useCallback((incoming: MatchEvent[]) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audioPrimedRef.current) {
      for (const ev of incoming) playedAudioIdsRef.current.add(ev.id);
      audioPrimedRef.current = true;
      return;
    }
    for (const ev of incoming) {
      if (playedAudioIdsRef.current.has(ev.id)) continue;
      playedAudioIdsRef.current.add(ev.id);
      audio.handleEvent(ev);
    }
  }, []);

  const [reconnectNonce, setReconnectNonce] = useState(0);

  useEffect(() => {
    const matchKey = `${saveId ?? ''}:${fixtureId ?? ''}`;
    if (prevMatchKeyRef.current !== matchKey) {
      prevMatchKeyRef.current = matchKey;
      setSnapshot(null);
      setClubMeta(null);
      setLatestFrame(null);
      setIsPlaying(false);
      setSpeed(1);
      setHighlightMode('key');
      setHighlightActive(false);
      setPhase('PRE_MATCH');
      setMinute(0);
      setAddedTime(0);
      setHomeGoals(0);
      setAwayGoals(0);
      setStats(null);
      setEvents([]);
      setMomentumTimeline([]);
      setPlayerRatings({});
      setFullTimeReport(null);
      setConnectionState('connecting');
      setConnectionError(null);
      setLastCommandError(null);
      setCommandNotice(null);
      setPreMatchTalkHandled(false);
      setHalfTimeTalkHandled(false);
      setReturningToInbox(false);
      phaseRef.current = 'PRE_MATCH';
      lastOwnerIdRef.current = null;
      fullTimeCommittedRef.current = false;
      reconnectAttemptRef.current = 0;
      pendingTeamTalkPhaseRef.current = null;
    }

    if (!saveId || !fixtureId) return;

    let unmounted = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    fullTimeCommittedRef.current = false;
    audioPrimedRef.current = false;
    playedAudioIdsRef.current.clear();

    const connect = () => {
      if (unmounted) return;
      const url = buildMatchWsUrl(saveId, fixtureId);
      setConnectionState(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');

      let socket: WebSocket;
      try {
        socket = wsFactoryRef.current ? wsFactoryRef.current(url) : new WebSocket(url);
      } catch (err) {
        setConnectionState('error');
        setConnectionError(err instanceof Error ? err.message : 'Unable to open WebSocket');
        return;
      }

      wsRef.current = socket;

      socket.onopen = () => {
        if (unmounted) return;
        reconnectAttemptRef.current = 0;
        setConnectionState('connected');
        setConnectionError(null);
      };

      socket.onmessage = (evt: MessageEvent) => {
        if (unmounted) return;
        let msg: MatchServerMessage;
        try {
          msg = JSON.parse(String(evt.data)) as MatchServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'snapshot': {
            phaseRef.current = msg.snapshot.phase;
            setSnapshot(msg.snapshot);
            setClubMeta(msg.clubMeta);
            setLatestFrame(msg.snapshot.latestFrame);
            setIsPlaying(msg.isPlaying);
            setSpeed(msg.speed);
            setHighlightMode(msg.highlightMode);
            setPhase(msg.snapshot.phase);
            setMinute(msg.snapshot.minute);
            setAddedTime(msg.snapshot.addedTime);
            setHomeGoals(msg.snapshot.homeGoals);
            setAwayGoals(msg.snapshot.awayGoals);
            setStats(msg.snapshot.stats);
            setEvents(msg.snapshot.events);
            setMomentumTimeline(msg.snapshot.momentumTimeline);
            setPlayerRatings(msg.snapshot.playerRatings);
            lastOwnerIdRef.current = msg.snapshot.latestFrame.ball.ownerPlayerId;
            if (!audioPrimedRef.current) {
              for (const e of msg.snapshot.events) playedAudioIdsRef.current.add(e.id);
              audioPrimedRef.current = true;
            }
            break;
          }

          case 'state': {
            phaseRef.current = msg.phase;
            setIsPlaying(msg.isPlaying);
            setSpeed(msg.speed);
            setHighlightMode(msg.highlightMode);
            setPhase(msg.phase);
            setHighlightActive(msg.highlightActive);
            break;
          }

          case 'frame': {
            const f = msg.frame;
            phaseRef.current = f.phase;
            setLatestFrame(f);
            setMinute(f.minute);
            setAddedTime(f.addedTime);
            setPhase(f.phase);
            setHomeGoals(f.homeGoals);
            setAwayGoals(f.awayGoals);
            setStats(f.stats);
            setMomentumTimeline((prev) =>
              updateMomentumTimelinePoint(prev, f.minute, f.homeMomentum),
            );
            setEvents((prev) => mergeUniqueEvents(prev, f.newEvents));
            setPlayerRatings((prev) => {
              const next = { ...prev };
              for (const p of f.players) {
                next[p.playerId] = p.rating;
              }
              return next;
            });

            // Detect ball release for subtle kick audio thump
            const prevOwner = lastOwnerIdRef.current;
            const nextOwner = f.ball.ownerPlayerId;
            lastOwnerIdRef.current = nextOwner;
            if (prevOwner && !nextOwner) {
              const speedSq = f.ball.vx * f.ball.vx + f.ball.vy * f.ball.vy;
              if (speedSq > 20) {
                audioRef.current?.playKick(speedSq > 180 ? 'shot' : 'pass');
              }
            }
            playAudioForNewEvents(f.newEvents);
            break;
          }

          case 'pulse': {
            phaseRef.current = msg.phase;
            if (msg.frame) {
              setLatestFrame(msg.frame);
              lastOwnerIdRef.current = msg.frame.ball.ownerPlayerId;
            }
            setMinute(msg.minute);
            setAddedTime(msg.addedTime);
            setPhase(msg.phase);
            setHomeGoals(msg.homeGoals);
            setAwayGoals(msg.awayGoals);
            setStats(msg.stats);
            setMomentumTimeline((prev) =>
              updateMomentumTimelinePoint(prev, msg.minute, msg.homeMomentum),
            );
            setEvents((prev) => mergeUniqueEvents(prev, msg.newEvents));
            setPlayerRatings(msg.playerRatings);
            playAudioForNewEvents(msg.newEvents);
            break;
          }

          case 'commandResult': {
            if (!msg.ok) {
              setLastCommandError(msg.error ?? `Command ${msg.commandType} rejected`);
              setCommandNotice(null);
              if (msg.commandType === 'teamTalk') {
                const targetPhase = pendingTeamTalkPhaseRef.current ?? phaseRef.current;
                pendingTeamTalkPhaseRef.current = null;
                if (msg.error?.toLowerCase().includes('already delivered')) {
                  if (targetPhase === 'PRE_MATCH') setPreMatchTalkHandled(true);
                  if (targetPhase === 'HALF_TIME') setHalfTimeTalkHandled(true);
                }
              }
            } else {
              setLastCommandError(null);
              if (msg.commandType === 'teamTalk') {
                const targetPhase = pendingTeamTalkPhaseRef.current ?? phaseRef.current;
                pendingTeamTalkPhaseRef.current = null;
                setCommandNotice('Team talk delivered to the dressing room.');
                if (targetPhase === 'PRE_MATCH') setPreMatchTalkHandled(true);
                if (targetPhase === 'HALF_TIME') setHalfTimeTalkHandled(true);
              } else if (msg.commandType === 'shout') {
                setCommandNotice('Touchline shout relayed to the players.');
              } else if (msg.commandType === 'substitute') {
                setCommandNotice('Substitution confirmed.');
              } else if (msg.commandType === 'updateTactic') {
                setCommandNotice('Live tactical instructions updated.');
              }
            }
            break;
          }

          case 'fullTime': {
            phaseRef.current = 'FULL_TIME';
            fullTimeCommittedRef.current = true;
            setFullTimeReport(msg.report);
            setClubMeta(msg.clubMeta);
            setIsPlaying(false);
            setHighlightActive(false);
            setPhase('FULL_TIME');
            setHomeGoals(msg.report.homeGoals);
            setAwayGoals(msg.report.awayGoals);
            setStats(msg.report.stats);
            setEvents(msg.report.events);
            setMomentumTimeline(msg.report.momentumTimeline);
            setPlayerRatings(msg.report.playerRatings);
            playAudioForNewEvents(msg.report.events);
            break;
          }

          case 'error': {
            setConnectionError(msg.error);
            break;
          }
        }
      };

      socket.onerror = () => {
        if (unmounted) return;
        setConnectionError('Match connection encountered an error.');
      };

      socket.onclose = () => {
        if (unmounted || fullTimeCommittedRef.current) return;
        setConnectionState('reconnecting');
        const delayMs = Math.min(8000, 500 * 2 ** reconnectAttemptRef.current);
        reconnectAttemptRef.current += 1;
        reconnectTimer = setTimeout(() => {
          connect();
        }, delayMs);
      };
    };

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const sock = wsRef.current;
      wsRef.current = null;
      if (sock && (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING)) {
        try {
          sock.close();
        } catch {
          // Ignore close errors in test or teardown environments
        }
      }
    };
  }, [saveId, fixtureId, reconnectNonce, playAudioForNewEvents]);

  const sendCommand = useCallback((cmd: ClientMatchCommand): boolean => {
    audioRef.current?.unlock();
    const sock = wsRef.current;
    if (!sock || sock.readyState !== WebSocket.OPEN) {
      setLastCommandError('Not connected to live match session. Reconnecting...');
      return false;
    }
    setLastCommandError(null);
    sock.send(JSON.stringify(cmd));
    return true;
  }, []);

  const handleToggleSound = useCallback(() => {
    setSoundMuted((prev) => {
      const next = !prev;
      audioRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleTeamTalk = useCallback(
    (talkPhase: 'PRE_MATCH' | 'HALF_TIME', tone: TeamTalkTone) => {
      if (!clubMeta) return;
      const sent = sendCommand({
        type: 'teamTalk',
        side: clubMeta.userSide,
        phase: talkPhase,
        tone,
      });
      if (!sent) return;
      pendingTeamTalkPhaseRef.current = talkPhase;
    },
    [clubMeta, sendCommand],
  );

  const handleReturnToInbox = useCallback(async () => {
    setReturningToInbox(true);
    try {
      if (onReturnToInbox) {
        await onReturnToInbox();
      } else {
        await completeMatchAndReturnToInbox();
      }
    } finally {
      setReturningToInbox(false);
    }
  }, [onReturnToInbox, completeMatchAndReturnToInbox]);

  const filteredEvents = useMemo(() => {
    const reversed = events.slice().reverse();
    if (commentaryFilter === 'ALL') return reversed;
    if (commentaryFilter === 'HIGHLIGHTS') {
      return reversed.filter((e) => e.highlightLevel === 'key' || e.highlightLevel === 'extended');
    }
    return reversed.filter(
      (e) =>
        e.type === 'GOAL' ||
        e.type === 'OWN_GOAL' ||
        e.type === 'YELLOW_CARD' ||
        e.type === 'RED_CARD' ||
        e.type === 'PENALTY_AWARDED',
    );
  }, [events, commentaryFilter]);

  const pinnedHeadline = useMemo(() => {
    if (events.length === 0) return null;
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i];
      if (ev.highlightLevel === 'key' || ev.type === 'YELLOW_CARD' || ev.type === 'RED_CARD') {
        return ev;
      }
    }
    return events[events.length - 1];
  }, [events]);

  if (!saveId || !fixtureId) {
    return (
      <section className="fm-panel rounded-lg p-6 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-white">
          <Tv className="h-4 w-4 text-amber-400" />
          <span>Matchday Broadcast Center</span>
        </div>
        <p className="text-xs text-slate-300">
          No matchday fixture is currently scheduled. Advance your calendar via Continue from the
          Inbox until matchday arrives.
        </p>
        <button
          type="button"
          onClick={() => setActiveTab('inbox')}
          className="rounded-md border border-[#2b3952] bg-[#151c28] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1d2739]"
        >
          Back to Inbox
        </button>
      </section>
    );
  }

  if (fullTimeReport && clubMeta) {
    return (
      <FullTimeSummary
        report={fullTimeReport}
        clubMeta={clubMeta}
        onReturnToInbox={handleReturnToInbox}
        returning={returningToInbox}
      />
    );
  }

  if (!snapshot || !clubMeta || !stats) {
    return (
      <section className="fm-panel rounded-lg p-8 text-center space-y-3">
        <div className="flex items-center justify-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-400">
          <Tv className="h-4 w-4" />
          <span>Matchday Broadcast Center</span>
        </div>
        <div className="inline-flex items-center gap-2 text-sm font-bold text-white">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse" />
          <span>Connecting to Matchday Broadcast ({fixtureId})...</span>
        </div>
        {connectionError ? (
          <div className="space-y-2">
            <p className="text-xs text-rose-300">{connectionError}</p>
            <button
              type="button"
              onClick={() => setReconnectNonce((n) => n + 1)}
              className="inline-flex items-center gap-1.5 rounded border border-[#2d3d59] bg-[#141b29] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1d2638]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry Connection</span>
            </button>
          </div>
        ) : null}
      </section>
    );
  }

  const userSide = clubMeta.userSide;
  const userTactic = userSide === 'home' ? snapshot.homeTactic : snapshot.awayTactic;
  const subsUsed = snapshot.subsUsed[userSide];
  const subWindowsUsed = snapshot.subWindowsUsed[userSide];
  const subsRemaining = Math.max(0, 5 - subsUsed);
  const windowsRemaining = Math.max(0, 3 - subWindowsUsed);

  const showPreMatchTalk =
    phase === 'PRE_MATCH' && snapshot.tick === 0 && !preMatchTalkHandled;
  const showHalfTimeTalk = phase === 'HALF_TIME' && !halfTimeTalkHandled;

  return (
    <div className="space-y-4" data-testid="match-day-page">
      {/* Connection / Reconnect Banner */}
      {connectionState === 'reconnecting' || connectionError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/45 bg-amber-950/40 px-4 py-2 text-xs text-amber-200"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
            <span>
              {connectionError ??
                'WebSocket connection dropped. Reconnecting and re-hydrating match state...'}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setReconnectNonce((n) => n + 1)}
            className="inline-flex items-center gap-1 rounded border border-amber-400/50 bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold text-amber-100 hover:bg-amber-500/30"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Reconnect</span>
          </button>
        </div>
      ) : null}

      {/* Broadcast Scoreboard Header */}
      <section className="fm-panel rounded-lg overflow-hidden">
        <div className="flex h-1 w-full">
          <div className="flex-1" style={{ backgroundColor: clubMeta.homeClub.primaryColor }} />
          <div className="flex-1" style={{ backgroundColor: clubMeta.awayClub.primaryColor }} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2537] bg-[#0c111b] px-4 py-1.5 text-[10px] font-bold uppercase tracking-widest text-slate-400">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-amber-400">
              <Tv className="h-3 w-3" />
              <span>Matchday Broadcast Center</span>
            </span>
            {clubMeta.competitionName ? (
              <span
                data-testid="matchday-competition-badge"
                data-competition-kind={clubMeta.competitionKind ?? 'LEAGUE'}
                className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${getCompetitionBadgeClass(clubMeta.competitionKind)}`}
              >
                {formatCompetitionLabel(clubMeta.competitionName, clubMeta.roundName)}
              </span>
            ) : null}
          </div>
          <span className="fm-tabular">
            {clubMeta.homeClub.stadiumName} · {clubMeta.date}
          </span>
        </div>

        <div className="p-3.5 sm:px-5 grid grid-cols-1 md:grid-cols-12 items-center gap-3">
          {/* Home Club */}
          <div className="md:col-span-4 flex items-center gap-3 min-w-0">
            <ClubBadge
              name={clubMeta.homeClub.name}
              shortName={clubMeta.homeClub.shortName}
              primaryColor={clubMeta.homeClub.primaryColor}
              secondaryColor={clubMeta.homeClub.secondaryColor}
              size="md"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm sm:text-base font-extrabold text-white">
                  {clubMeta.homeClub.name}
                </span>
                {userSide === 'home' ? (
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0 text-[9px] font-bold uppercase text-emerald-300 border border-emerald-500/40">
                    YOU
                  </span>
                ) : null}
              </div>
              <div className="fm-tabular text-[11px] text-slate-400">
                {snapshot.homeTactic.formation} · xG {stats.home.xg.toFixed(2)} · Poss{' '}
                {stats.home.possession.toFixed(0)}%
              </div>
            </div>
          </div>

          {/* Center Score + Clock */}
          <div className="md:col-span-4 flex flex-col items-center justify-center text-center">
            <div className="flex items-center gap-3">
              <span className="fm-tabular text-3xl sm:text-4xl font-black text-white">
                {homeGoals}
              </span>
              <span className="text-lg font-bold text-slate-500">-</span>
              <span className="fm-tabular text-3xl sm:text-4xl font-black text-white">
                {awayGoals}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
              <span className="fm-tabular rounded bg-[#182235] border border-[#2b3b57] px-2.5 py-0.5 text-xs font-extrabold text-emerald-300">
                {formatMatchClock(minute, addedTime, phase)}
              </span>
              <span className="rounded bg-[#111827] border border-[#243045] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-300">
                {formatPhaseLabel(phase)}
              </span>
              {clubMeta.isDerby ? (
                <span className="rounded bg-amber-500/20 border border-amber-500/45 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                  Derby
                </span>
              ) : null}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {clubMeta.homeClub.stadiumName} · {clubMeta.date}
            </div>
          </div>

          {/* Away Club */}
          <div className="md:col-span-4 flex items-center justify-end gap-3 min-w-0 text-right">
            <div className="min-w-0">
              <div className="flex items-center justify-end gap-1.5">
                {userSide === 'away' ? (
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0 text-[9px] font-bold uppercase text-emerald-300 border border-emerald-500/40">
                    YOU
                  </span>
                ) : null}
                <span className="truncate text-sm sm:text-base font-extrabold text-white">
                  {clubMeta.awayClub.name}
                </span>
              </div>
              <div className="fm-tabular text-[11px] text-slate-400">
                {snapshot.awayTactic.formation} · xG {stats.away.xg.toFixed(2)} · Poss{' '}
                {stats.away.possession.toFixed(0)}%
              </div>
            </div>
            <ClubBadge
              name={clubMeta.awayClub.name}
              shortName={clubMeta.awayClub.shortName}
              primaryColor={clubMeta.awayClub.primaryColor}
              secondaryColor={clubMeta.awayClub.secondaryColor}
              size="md"
            />
          </div>
        </div>
      </section>

      {/* Match Controls Bar */}
      <MatchControlsBar
        isPlaying={isPlaying}
        speed={speed}
        highlightMode={highlightMode}
        subsRemaining={subsRemaining}
        windowsRemaining={windowsRemaining}
        onCommand={sendCommand}
        soundMuted={soundMuted}
        onToggleSound={handleToggleSound}
        phase={phase}
        highlightActive={highlightActive}
      />

      {/* Pre-Match / Half-Time Dressing Room Team Talk Panel */}
      {showPreMatchTalk || showHalfTimeTalk ? (
        <section
          data-testid="team-talk-panel"
          className="rounded-lg border border-amber-500/45 bg-gradient-to-r from-[#161f32] via-[#121928] to-[#161f32] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-amber-400" />
              <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-white">
                {showHalfTimeTalk
                  ? `Half-Time Dressing Room Team Talk (${homeGoals} - ${awayGoals})`
                  : 'Pre-Match Dressing Room Team Talk'}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                if (showPreMatchTalk) setPreMatchTalkHandled(true);
                if (showHalfTimeTalk) setHalfTimeTalkHandled(true);
              }}
              className="text-[11px] font-semibold text-slate-400 hover:text-white"
            >
              Skip Talk
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {TEAM_TALK_TONES.map((item) => (
              <button
                key={item.tone}
                type="button"
                onClick={() =>
                  handleTeamTalk(showHalfTimeTalk ? 'HALF_TIME' : 'PRE_MATCH', item.tone)
                }
                className={`rounded-md border px-2.5 py-2 text-left transition-colors ${item.className}`}
              >
                <div className="text-xs font-bold">{item.label}</div>
                <div className="text-[10px] opacity-85 mt-0.5">{item.desc}</div>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {/* Command Notice / Error */}
      {commandNotice ? (
        <div className="rounded-md border border-emerald-500/35 bg-emerald-950/35 px-3 py-1.5 text-xs text-emerald-200">
          {commandNotice}
        </div>
      ) : null}
      {lastCommandError && sideTab !== 'tactics' ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-rose-500/45 bg-rose-950/45 px-3 py-1.5 text-xs text-rose-200"
        >
          <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0" />
          <span>{lastCommandError}</span>
        </div>
      ) : null}

      {/* Main Broadcast Grid: Pitch + Momentum + Commentary | Stats / Ratings / Subs & Tactics */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left / Center Broadcast Column */}
        <div className="xl:col-span-7 space-y-3">
          {/* 2D / 3D Match View Switcher & Camera Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#243045] bg-[#0e1420] px-3 py-2 text-xs">
            <div className="inline-flex rounded-md border border-[#2b3952] bg-[#090d14] p-0.5" role="group" aria-label="Match view mode">
              <button
                type="button"
                onClick={() => setViewMode('2d')}
                aria-pressed={viewMode === '2d'}
                className={`rounded px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  viewMode === '2d'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                2D Pitch
              </button>
              <button
                type="button"
                onClick={() => setViewMode('3d')}
                aria-pressed={viewMode === '3d'}
                className={`rounded px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  viewMode === '3d'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                3D Broadcast
              </button>
            </div>

            {viewMode === '3d' ? (
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="3D camera angle">
                {MATCH_3D_CAMERAS.map((cam) => (
                  <button
                    key={cam.id}
                    type="button"
                    onClick={() => setCameraMode(cam.id)}
                    aria-pressed={cameraMode === cam.id}
                    className={`rounded border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                      cameraMode === cam.id
                        ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                        : 'border-[#243045] bg-[#131b2b] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {cam.label}
                  </button>
                ))}
              </div>
            ) : (
              <span className="text-[11px] text-slate-500">
                Fast tactical 2D default — switch to 3D Broadcast anytime
              </span>
            )}
          </div>

          {viewMode === '3d' ? (
            <Match3DErrorBoundary onFallback2D={() => setViewMode('2d')}>
              <Suspense
                fallback={
                  <div className="flex aspect-[16/10] w-full items-center justify-center rounded-lg border border-[#243045] bg-[#0c121e] text-xs text-slate-400">
                    Loading 3D Broadcast Stadium...
                  </div>
                }
              >
                <LazyPitchCanvas3D
                  latestFrame={latestFrame}
                  homeClub={clubMeta.homeClub}
                  awayClub={clubMeta.awayClub}
                  events={events}
                  isPlaying={isPlaying}
                  speed={speed}
                  highlightMode={highlightMode}
                  highlightActive={highlightActive}
                  phase={phase}
                  cameraMode={cameraMode}
                />
              </Suspense>
            </Match3DErrorBoundary>
          ) : (
            <PitchCanvas
              latestFrame={latestFrame}
              homeClub={clubMeta.homeClub}
              awayClub={clubMeta.awayClub}
              events={events}
              isPlaying={isPlaying}
              speed={speed}
              highlightMode={highlightMode}
              highlightActive={highlightActive}
              phase={phase}
            />
          )}

          {/* Dramatic Pinned Latest Headline */}
          {pinnedHeadline ? (
            <div
              data-testid="pinned-headline"
              className="fm-panel rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 border-l-4 border-l-amber-400"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-base shrink-0">
                  {getEventBadge(pinnedHeadline.type).icon}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="fm-tabular text-[11px] font-bold text-amber-300">
                      {formatEventClock(pinnedHeadline)}
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Latest Headline
                    </span>
                    {pinnedHeadline.xg !== undefined ? (
                      <span className="fm-tabular rounded bg-[#182235] px-1.5 py-0 text-[10px] font-bold text-emerald-300">
                        {pinnedHeadline.xg.toFixed(2)} xG
                      </span>
                    ) : null}
                  </div>
                  <div className="truncate text-xs sm:text-sm font-bold text-white">
                    {pinnedHeadline.text}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* Live Momentum Graph */}
          <MomentumChart
            timeline={momentumTimeline}
            currentMinute={minute}
            homeClub={clubMeta.homeClub}
            awayClub={clubMeta.awayClub}
          />

          {/* Touchline Shouts Bar */}
          <section className="fm-panel rounded-lg p-3 space-y-2" aria-label="Touchline Shouts">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-300">
                <Megaphone className="h-3.5 w-3.5 text-amber-400" />
                <span>Touchline Shouts</span>
              </div>
              <span className="text-[10px] text-slate-500">
                Immediate psychological &amp; tactical reaction
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-1.5">
              {SHOUT_OPTIONS.map((item) => (
                <button
                  key={item.shout}
                  type="button"
                  title={item.hint}
                  disabled={phase === 'FULL_TIME'}
                  onClick={() =>
                    sendCommand({ type: 'shout', side: userSide, shout: item.shout })
                  }
                  className="rounded border border-[#283650] bg-[#111826] px-2 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-amber-400/60 hover:bg-[#1a2438] hover:text-white disabled:opacity-45 transition-colors"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>

          {/* Live Commentary & Event Timeline */}
          <section className="fm-panel rounded-lg overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#243045] bg-[#0e131e] px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-white">
                <Flag className="h-3.5 w-3.5 text-emerald-400" />
                <span>Live Match Commentary</span>
              </div>

              <div className="inline-flex rounded border border-[#243045] bg-[#0b0f17] p-0.5 text-[10px] font-bold">
                {(
                  [
                    { id: 'ALL', label: 'All' },
                    { id: 'HIGHLIGHTS', label: 'Highlights' },
                    { id: 'GOALS_CARDS', label: 'Goals & Cards' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setCommentaryFilter(f.id)}
                    className={`rounded px-2 py-0.5 transition-colors ${
                      commentaryFilter === f.id
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div
              data-testid="commentary-feed"
              className="max-h-64 overflow-y-auto divide-y divide-[#182131] bg-[#0b1019]"
            >
              {filteredEvents.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  Press Play to kick off and stream live match commentary.
                </div>
              ) : (
                filteredEvents.map((ev) => {
                  const badge = getEventBadge(ev.type);
                  const sideTag =
                    ev.side === 'home'
                      ? clubMeta.homeClub.shortName
                      : ev.side === 'away'
                        ? clubMeta.awayClub.shortName
                        : null;
                  return (
                    <div
                      key={ev.id}
                      className="flex items-start gap-2.5 px-3.5 py-2 text-xs hover:bg-[#101827]"
                    >
                      <span className="fm-tabular shrink-0 rounded bg-[#182235] px-1.5 py-0.5 text-[10px] font-bold text-slate-300 w-10 text-center">
                        {formatEventClock(ev)}
                      </span>
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0 text-[11px] ${badge.badgeClass}`}
                      >
                        {badge.icon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-slate-200 leading-snug">{ev.text}</div>
                        <div className="flex items-center gap-2 mt-0.5">
                          {sideTag ? (
                            <span className="text-[10px] font-bold uppercase text-slate-400">
                              {sideTag}
                            </span>
                          ) : null}
                          {ev.xg !== undefined ? (
                            <span className="fm-tabular text-[10px] font-semibold text-emerald-400">
                              xG {ev.xg.toFixed(2)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>

        {/* Right Side Control Column: Stats | Ratings | Subs & Tactics */}
        <aside className="xl:col-span-5 fm-panel rounded-lg overflow-hidden">
          <div className="grid grid-cols-3 border-b border-[#243045] bg-[#0e131e]">
            {(
              [
                { id: 'stats', label: 'Match Stats', icon: Activity },
                { id: 'ratings', label: 'Ratings', icon: Sparkles },
                { id: 'tactics', label: 'Subs & Tactics', icon: Zap },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = sideTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSideTab(tab.id)}
                  className={`flex items-center justify-center gap-1.5 px-2 py-2.5 text-xs font-bold transition-colors border-b-2 ${
                    active
                      ? 'border-emerald-400 bg-[#151e2f] text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="p-3.5">
            {sideTab === 'stats' ? (
              <MatchStatsPanel
                stats={stats}
                homeClub={clubMeta.homeClub}
                awayClub={clubMeta.awayClub}
              />
            ) : sideTab === 'ratings' ? (
              <MatchRatingsPanel
                clubMeta={clubMeta}
                playerRatings={playerRatings}
                framePlayers={latestFrame?.players ?? []}
                homeTactic={snapshot.homeTactic}
                awayTactic={snapshot.awayTactic}
                events={events}
              />
            ) : (
              <MatchTacticsSubsPanel
                clubMeta={clubMeta}
                userTactic={userTactic}
                framePlayers={latestFrame?.players ?? []}
                events={events}
                phase={phase}
                subsUsed={subsUsed}
                subWindowsUsed={subWindowsUsed}
                lastCommandError={lastCommandError}
                onCommand={sendCommand}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
