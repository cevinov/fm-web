import { useEffect, useMemo, useState } from 'react';
import type { MatchEvent, MatchEventType } from '@fm-web/engine';
import { Activity, AlertCircle, Calendar, Flag, Loader2, RefreshCw, Trophy, X } from 'lucide-react';
import { ApiError, apiClient, type MatchAnalyticsResponse } from '../../api/client.js';
import { ClubBadge } from '../common/ClubBadge.js';
import { MatchAnalyticsMaps } from './MatchAnalyticsMaps.js';
import {
  formatCompetitionLabel,
  formatEventClock,
  getCompetitionBadgeClass,
} from './matchTypes.js';

export interface MatchReportModalProps {
  saveId: string;
  fixtureId: string;
  onClose: () => void;
  fallbackTitle?: string;
}

function getTimelineBadge(type: MatchEventType): { icon: string; badgeClass: string } {
  switch (type) {
    case 'GOAL':
    case 'OWN_GOAL':
      return { icon: '⚽', badgeClass: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200' };
    case 'RED_CARD':
      return { icon: '🟥', badgeClass: 'border-rose-500/50 bg-rose-500/20 text-rose-200' };
    case 'YELLOW_CARD':
      return { icon: '🟨', badgeClass: 'border-yellow-500/45 bg-yellow-500/15 text-yellow-200' };
    case 'INJURY':
      return { icon: '🩹', badgeClass: 'border-rose-500/40 bg-rose-500/15 text-rose-200' };
    case 'PENALTY_AWARDED':
    case 'PENALTY_MISSED':
      return { icon: '⚠️', badgeClass: 'border-amber-500/45 bg-amber-500/15 text-amber-200' };
    case 'FULL_TIME':
      return { icon: '⏱️', badgeClass: 'border-sky-500/45 bg-sky-500/15 text-sky-200' };
    default:
      return { icon: '•', badgeClass: 'border-[#27354d] bg-[#141b29] text-slate-300' };
  }
}

function isKeyTimelineEvent(ev: MatchEvent): boolean {
  if (
    ev.type === 'GOAL' ||
    ev.type === 'OWN_GOAL' ||
    ev.type === 'RED_CARD' ||
    ev.type === 'YELLOW_CARD' ||
    ev.type === 'INJURY' ||
    ev.type === 'PENALTY_AWARDED' ||
    ev.type === 'PENALTY_MISSED'
  ) {
    return true;
  }
  if (ev.minute > 90 && (ev.type === 'FULL_TIME' || ev.highlightLevel === 'key')) {
    return true;
  }
  return false;
}

/**
 * Post-match analytics modal displaying scoreboard (including AET/Penalties),
 * key team statistics, interactive Shot/xG & Territorial Heat Maps, and key events.
 */
export function MatchReportModal({
  saveId,
  fixtureId,
  onClose,
  fallbackTitle,
}: MatchReportModalProps) {
  const [data, setData] = useState<MatchAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    setErrorMsg(null);
    setData(null);

    void apiClient
      .getMatchAnalytics(saveId, fixtureId)
      .then((res) => {
        if (!cancelled) {
          setData(res);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const is404 =
          (err instanceof ApiError && err.status === 404) ||
          (typeof err === 'object' &&
            err !== null &&
            'status' in err &&
            (err as { status?: unknown }).status === 404) ||
          (err instanceof Error && /404|not found/i.test(err.message));
        if (is404) {
          setNotFound(true);
        } else {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load match report.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [saveId, fixtureId, reloadNonce]);

  const cupOutcome = data?.cupOutcome ?? data?.report.cupOutcome;
  const competitionKind = cupOutcome?.kind ?? 'LEAGUE';
  const competitionLabel = formatCompetitionLabel(
    data?.competitionName ?? cupOutcome?.competitionName,
    data?.roundName ?? cupOutcome?.roundName,
  );

  const keyEvents = useMemo(
    () => (data ? data.report.events.filter(isKeyTimelineEvent) : []),
    [data],
  );

  const aetHome =
    data && cupOutcome?.extraTime ? data.report.homeGoals + (cupOutcome.etHomeGoals ?? 0) : null;
  const aetAway =
    data && cupOutcome?.extraTime ? data.report.awayGoals + (cupOutcome.etAwayGoals ?? 0) : null;
  const hasPens =
    cupOutcome?.penHomeGoals !== undefined && cupOutcome?.penAwayGoals !== undefined;

  const statItems = useMemo(() => {
    if (!data) return [];
    const h = data.report.stats.home;
    const a = data.report.stats.away;
    return [
      {
        label: 'Possession',
        home: `${h.possession.toFixed(0)}%`,
        away: `${a.possession.toFixed(0)}%`,
        homeVal: h.possession,
        awayVal: a.possession,
      },
      {
        label: 'xG',
        home: h.xg.toFixed(2),
        away: a.xg.toFixed(2),
        homeVal: h.xg,
        awayVal: a.xg,
      },
      {
        label: 'Shots',
        home: String(h.shots),
        away: String(a.shots),
        homeVal: h.shots,
        awayVal: a.shots,
      },
      {
        label: 'On Target',
        home: String(h.shotsOnTarget),
        away: String(a.shotsOnTarget),
        homeVal: h.shotsOnTarget,
        awayVal: a.shotsOnTarget,
      },
      {
        label: 'Big Chances',
        home: String(h.bigChances),
        away: String(a.bigChances),
        homeVal: h.bigChances,
        awayVal: a.bigChances,
      },
      {
        label: 'Pass Acc.',
        home: `${Math.round(h.passAccuracy)}%`,
        away: `${Math.round(a.passAccuracy)}%`,
        homeVal: h.passAccuracy,
        awayVal: a.passAccuracy,
      },
    ];
  }, [data]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Post-Match Report and Analytics"
      data-testid="match-report-modal-backdrop"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-5 backdrop-blur-xs"
    >
      <div
        data-testid="match-report-modal"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[#2c3b55] bg-[#0c111b] shadow-2xl"
      >
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#243045] bg-[#101624] px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Trophy className="h-4 w-4 text-emerald-400 shrink-0" />
            <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-white truncate">
              {fallbackTitle || 'Match Report & Analytics'}
            </h2>
            {competitionLabel ? (
              <span
                data-testid="match-report-competition-badge"
                data-competition-kind={competitionKind}
                className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${getCompetitionBadgeClass(competitionKind)}`}
              >
                {competitionLabel}
              </span>
            ) : null}
            {data?.date ? (
              <span className="fm-tabular inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Calendar className="h-3 w-3" />
                {data.date}
              </span>
            ) : null}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close match report"
            className="rounded-md border border-[#283650] bg-[#151d2d] p-1.5 text-slate-300 hover:bg-[#1e2940] hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {loading ? (
            <div
              data-testid="match-report-loading"
              className="flex flex-col items-center justify-center gap-3 py-16 text-xs text-slate-300"
            >
              <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
              <span>Loading match report and tactical analytics...</span>
            </div>
          ) : notFound ? (
            <div
              data-testid="match-report-error"
              className="mx-auto max-w-md rounded-lg border border-[#27354d] bg-[#111827] p-6 text-center space-y-3"
            >
              <AlertCircle className="mx-auto h-7 w-7 text-slate-400" />
              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                Detailed match report &amp; shot map are not stored for this quick-simulated
                fixture.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-[#2e3e5a] bg-[#182235] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#22304a] transition-colors"
              >
                Close
              </button>
            </div>
          ) : errorMsg || !data ? (
            <div
              data-testid="match-report-error"
              className="mx-auto max-w-md rounded-lg border border-rose-500/40 bg-rose-950/30 p-6 text-center space-y-3"
            >
              <AlertCircle className="mx-auto h-7 w-7 text-rose-400" />
              <p className="text-xs text-rose-200">{errorMsg ?? 'Unable to load match report.'}</p>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-rose-400/40 bg-rose-600/30 px-3 py-1.5 text-xs font-bold text-rose-100 hover:bg-rose-600/45"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-md border border-[#2e3e5a] bg-[#182235] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#22304a]"
                >
                  Close
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Scoreboard Bar */}
              <section
                data-testid="match-report-scoreboard"
                className="rounded-lg border border-[#243045] bg-[#0f1624] overflow-hidden"
              >
                <div className="flex h-1 w-full">
                  <div className="flex-1" style={{ backgroundColor: data.homeClub.primaryColor }} />
                  <div className="flex-1" style={{ backgroundColor: data.awayClub.primaryColor }} />
                </div>
                <div className="grid grid-cols-3 items-center gap-3 p-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <ClubBadge
                      name={data.homeClub.name}
                      shortName={data.homeClub.shortName}
                      primaryColor={data.homeClub.primaryColor}
                      secondaryColor={data.homeClub.secondaryColor}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm sm:text-base font-extrabold text-white">
                        {data.homeClub.name}
                      </div>
                      <div className="fm-tabular text-[11px] text-slate-400">
                        xG {data.report.stats.home.xg.toFixed(2)}
                      </div>
                    </div>
                  </div>

                  <div className="text-center space-y-1">
                    <div className="fm-tabular text-3xl sm:text-4xl font-black tracking-tight text-white">
                      {data.report.homeGoals} <span className="text-slate-500">-</span>{' '}
                      {data.report.awayGoals}
                    </div>
                    <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                      90&apos; Score
                    </div>
                    {aetHome !== null && aetAway !== null ? (
                      <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
                        <span
                          data-testid="match-report-aet-badge"
                          className="fm-tabular rounded border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200"
                        >
                          AET {aetHome}–{aetAway}
                        </span>
                        {hasPens ? (
                          <span
                            data-testid="match-report-pens-badge"
                            className="fm-tabular rounded border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-200"
                          >
                            Pens {cupOutcome!.penHomeGoals}–{cupOutcome!.penAwayGoals}
                          </span>
                        ) : null}
                      </div>
                    ) : hasPens ? (
                      <div className="flex items-center justify-center pt-0.5">
                        <span
                          data-testid="match-report-pens-badge"
                          className="fm-tabular rounded border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-200"
                        >
                          Pens {cupOutcome!.penHomeGoals}–{cupOutcome!.penAwayGoals}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-end gap-3 min-w-0 text-right">
                    <div className="min-w-0">
                      <div className="truncate text-sm sm:text-base font-extrabold text-white">
                        {data.awayClub.name}
                      </div>
                      <div className="fm-tabular text-[11px] text-slate-400">
                        xG {data.report.stats.away.xg.toFixed(2)}
                      </div>
                    </div>
                    <ClubBadge
                      name={data.awayClub.name}
                      shortName={data.awayClub.shortName}
                      primaryColor={data.awayClub.primaryColor}
                      secondaryColor={data.awayClub.secondaryColor}
                      size="md"
                    />
                  </div>
                </div>
              </section>

              {/* Key Team Stats Strip */}
              <section
                data-testid="match-report-stats-strip"
                className="rounded-lg border border-[#1f293d] bg-[#0f1624] p-3.5 space-y-2.5"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  <Activity className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Key Team Statistics</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  {statItems.map((item) => {
                    const total = item.homeVal + item.awayVal;
                    const homePct = total > 0 ? Math.round((item.homeVal / total) * 100) : 50;
                    const awayPct = 100 - homePct;
                    const awayBarColor =
                      data.awayClub.primaryColor.toLowerCase() ===
                      data.homeClub.primaryColor.toLowerCase()
                        ? '#38bdf8'
                        : data.awayClub.primaryColor || '#f43f5e';
                    return (
                      <div
                        key={item.label}
                        className="rounded-md border border-[#1e283b] bg-[#0b1019] p-2.5 space-y-1.5"
                      >
                        <div className="text-center text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          {item.label}
                        </div>
                        <div className="fm-tabular flex items-center justify-between text-xs font-extrabold text-white">
                          <span>{item.home}</span>
                          <span>{item.away}</span>
                        </div>
                        <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#151e2f]">
                          <div
                            style={{
                              width: `${homePct}%`,
                              backgroundColor: data.homeClub.primaryColor || '#10b981',
                            }}
                          />
                          <div
                            style={{
                              width: `${awayPct}%`,
                              backgroundColor: awayBarColor,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Shot & xG Map + Territorial Heat Map */}
              <MatchAnalyticsMaps
                report={data.report}
                precomputedAnalytics={data.analytics}
                homeClubName={data.homeClub.name}
                awayClubName={data.awayClub.name}
                homeColor={data.homeClub.primaryColor}
                awayColor={data.awayClub.primaryColor}
              />

              {/* Compact Key Events Timeline */}
              <section
                data-testid="match-report-events"
                className="rounded-lg border border-[#1f293d] bg-[#0f1624] p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between border-b border-[#1c2638] pb-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    <Flag className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Key Match Events</span>
                  </div>
                  <span className="fm-tabular text-[11px] text-slate-400">
                    {keyEvents.length} {keyEvents.length === 1 ? 'incident' : 'incidents'}
                  </span>
                </div>

                {keyEvents.length === 0 ? (
                  <div className="py-3 text-center text-xs text-slate-500">
                    No goals, cards, injuries, or shootout incidents recorded.
                  </div>
                ) : (
                  <div className="max-h-56 overflow-y-auto divide-y divide-[#182131] rounded-md border border-[#1b2537] bg-[#0b1019]">
                    {keyEvents.map((ev) => {
                      const badge = getTimelineBadge(ev.type);
                      const sideTag =
                        ev.side === 'home'
                          ? data.homeClub.shortName
                          : ev.side === 'away'
                            ? data.awayClub.shortName
                            : null;
                      return (
                        <div
                          key={ev.id}
                          className="flex items-start gap-2.5 px-3 py-2 text-xs hover:bg-[#101827]"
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
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
