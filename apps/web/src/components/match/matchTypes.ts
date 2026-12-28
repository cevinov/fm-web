import type {
  HighlightMode,
  LiveMatchSnapshot,
  MatchEvent,
  MatchPhase,
  MatchReport,
  MatchSide,
  MatchTickFrame,
  PositionCode,
  ShoutType,
  Tactic,
  TeamMatchStats,
  TeamTalkTone,
} from '@fm-web/engine';

export interface MatchPlayerMeta {
  id: string;
  name: string;
  shortName: string;
  shirtNumber: number;
  primaryPosition: PositionCode;
  condition: number;
  sharpness: number;
  morale: number;
  form: number;
  injuryDaysRemaining: number;
  suspendedMatches: number;
}

export interface MatchClubSummary {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  stadiumName: string;
}

export type CompetitionKind = 'LEAGUE' | 'DOMESTIC_CUP' | 'CHAMPIONS_CUP' | 'EUROPA_CUP';

export interface MatchClubMeta {
  fixtureId: string;
  saveId: string;
  userClubId: string;
  userSide: MatchSide;
  date: string;
  leagueId: string;
  isDerby: boolean;
  competitionName?: string;
  roundName?: string;
  competitionKind?: CompetitionKind;
  homeClub: MatchClubSummary;
  awayClub: MatchClubSummary;
  homePlayers: MatchPlayerMeta[];
  awayPlayers: MatchPlayerMeta[];
}

export function getCompetitionBadgeClass(kind?: CompetitionKind): string {
  switch (kind) {
    case 'CHAMPIONS_CUP':
      return 'border-amber-400/50 bg-gradient-to-r from-emerald-950/85 via-amber-950/60 to-emerald-950/85 text-amber-200';
    case 'EUROPA_CUP':
      return 'border-amber-500/45 bg-amber-500/15 text-amber-300';
    case 'DOMESTIC_CUP':
      return 'border-sky-500/45 bg-sky-500/15 text-sky-300';
    case 'LEAGUE':
    default:
      return 'border-[#2d3c56] bg-[#162033] text-slate-300';
  }
}

export function formatCompetitionLabel(competitionName?: string, roundName?: string): string {
  if (!competitionName) return roundName ?? '';
  return roundName ? `${competitionName} · ${roundName}` : competitionName;
}

export type MatchServerMessage =
  | {
      type: 'snapshot';
      snapshot: LiveMatchSnapshot;
      clubMeta: MatchClubMeta;
      isPlaying: boolean;
      speed: 1 | 2 | 4 | 8;
      highlightMode: HighlightMode;
    }
  | {
      type: 'state';
      isPlaying: boolean;
      speed: 1 | 2 | 4 | 8;
      highlightMode: HighlightMode;
      phase: MatchPhase;
      highlightActive: boolean;
    }
  | {
      type: 'frame';
      frame: MatchTickFrame;
      replay?: boolean;
      highlight?: boolean;
    }
  | {
      type: 'pulse';
      tick: number;
      minute: number;
      addedTime: number;
      phase: MatchPhase;
      homeGoals: number;
      awayGoals: number;
      stats: { home: TeamMatchStats; away: TeamMatchStats };
      homeMomentum: number;
      newEvents: MatchEvent[];
      playerRatings: Record<string, number>;
      frame?: MatchTickFrame;
    }
  | {
      type: 'commandResult';
      commandType: string;
      ok: boolean;
      error?: string;
    }
  | {
      type: 'fullTime';
      report: MatchReport;
      clubMeta: MatchClubMeta;
    }
  | {
      type: 'error';
      error: string;
      code?: string;
    };

export type ClientMatchCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'speed'; speed: 1 | 2 | 4 | 8 }
  | { type: 'setHighlightMode'; mode: HighlightMode }
  | { type: 'instantResult' }
  | { type: 'updateTactic'; side?: MatchSide; tactic: Tactic }
  | { type: 'substitute'; side?: MatchSide; outPlayerId: string; inPlayerId: string }
  | { type: 'shout'; side?: MatchSide; shout: ShoutType }
  | {
      type: 'teamTalk';
      side?: MatchSide;
      phase: 'PRE_MATCH' | 'HALF_TIME' | 'FULL_TIME';
      tone: TeamTalkTone;
    };

export interface PlayerMatchTallies {
  goals: number;
  assists: number;
  yellowCards: number;
  redCard: boolean;
  injured: boolean;
  subbedInMinute?: number;
  subbedOutMinute?: number;
}

export function buildMatchWsUrl(saveId: string, fixtureId: string): string {
  if (typeof window === 'undefined') {
    return `/ws/match/${encodeURIComponent(saveId)}/${encodeURIComponent(fixtureId)}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/match/${encodeURIComponent(saveId)}/${encodeURIComponent(fixtureId)}`;
}

export function formatMatchClock(minute: number, addedTime = 0, phase?: MatchPhase): string {
  if (phase === 'PRE_MATCH' && minute === 0) return "00'";
  if (addedTime > 0) return `${minute}+${addedTime}'`;
  return `${minute}'`;
}

export function formatEventClock(ev: MatchEvent): string {
  if (ev.addedTime && ev.addedTime > 0) {
    return `${ev.minute}+${ev.addedTime}'`;
  }
  return `${ev.minute}'`;
}

export function formatPhaseLabel(phase: MatchPhase): string {
  switch (phase) {
    case 'PRE_MATCH':
      return 'Pre-Match';
    case 'FIRST_HALF':
      return '1st Half';
    case 'HALF_TIME':
      return 'Half-Time';
    case 'SECOND_HALF':
      return '2nd Half';
    case 'FULL_TIME':
      return 'Full-Time';
  }
}

export function mergeUniqueEvents(
  existing: MatchEvent[],
  incoming: MatchEvent[],
): MatchEvent[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((e) => e.id));
  const next = existing.slice();
  for (const ev of incoming) {
    if (!seen.has(ev.id)) {
      seen.add(ev.id);
      next.push(ev);
    }
  }
  return next;
}

export function updateMomentumTimelinePoint(
  timeline: Array<{ minute: number; homeMomentum: number }>,
  minute: number,
  homeMomentum: number,
): Array<{ minute: number; homeMomentum: number }> {
  const clampedMin = Math.max(1, Math.min(90, minute || 1));
  const val = Math.round(homeMomentum * 10) / 10;
  if (timeline.length === 0) {
    return [{ minute: clampedMin, homeMomentum: val }];
  }
  const last = timeline[timeline.length - 1];
  if (last.minute === clampedMin) {
    if (last.homeMomentum === val) return timeline;
    const copy = timeline.slice();
    copy[copy.length - 1] = { minute: clampedMin, homeMomentum: val };
    return copy;
  }
  if (clampedMin > last.minute) {
    return [...timeline, { minute: clampedMin, homeMomentum: val }];
  }
  return timeline;
}

export function derivePlayerTallies(events: MatchEvent[]): Map<string, PlayerMatchTallies> {
  const map = new Map<string, PlayerMatchTallies>();
  const ensure = (id: string): PlayerMatchTallies => {
    let entry = map.get(id);
    if (!entry) {
      entry = { goals: 0, assists: 0, yellowCards: 0, redCard: false, injured: false };
      map.set(id, entry);
    }
    return entry;
  };

  for (const ev of events) {
    if (ev.type === 'GOAL' && ev.playerId) {
      ensure(ev.playerId).goals += 1;
      if (ev.secondaryPlayerId) {
        ensure(ev.secondaryPlayerId).assists += 1;
      }
    } else if (ev.type === 'ASSIST' && ev.playerId) {
      // ASSIST events are separate only if not already counted via GOAL.secondaryPlayerId
      // Engine emits GOAL.secondaryPlayerId AND an ASSIST event; avoid double counting.
      continue;
    } else if (ev.type === 'YELLOW_CARD' && ev.playerId) {
      ensure(ev.playerId).yellowCards += 1;
    } else if (ev.type === 'RED_CARD' && ev.playerId) {
      ensure(ev.playerId).redCard = true;
    } else if (ev.type === 'INJURY' && ev.playerId) {
      ensure(ev.playerId).injured = true;
    } else if (ev.type === 'SUBSTITUTION') {
      if (ev.playerId) ensure(ev.playerId).subbedInMinute = ev.minute;
      if (ev.secondaryPlayerId) ensure(ev.secondaryPlayerId).subbedOutMinute = ev.minute;
    }
  }
  return map;
}
