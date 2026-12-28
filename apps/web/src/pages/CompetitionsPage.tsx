import { useEffect, useMemo, useState } from 'react';
import type { EuropeanQualificationZone, StandingRow } from '@fm-web/engine';
import { Award, BarChart3, Calendar, Crown, Globe, Shield, Trophy } from 'lucide-react';
import {
  apiClient,
  type CupsResponse,
  type EnrichedCupCompetition,
  type EnrichedCupTie,
  type EuropeResponse,
} from '../api/client.js';
import { MatchReportModal } from '../components/match/MatchReportModal.js';
import { useGameStore } from '../store/gameStore.js';
import { formatSeasonLabel, formatUsd } from '../utils/format.js';
import { AwardsPage } from './AwardsPage.js';

type CompetitionViewTab = 'LEAGUES' | 'CUPS' | 'EUROPE' | 'AWARDS';
type FixtureTab = 'UPCOMING' | 'RESULTS' | 'MY_CLUB';

function getZoneRowStyle(zone: StandingRow['zone']): {
  borderClass: string;
  bgClass: string;
  badgeClass: string;
  label: string;
} {
  switch (zone) {
    case 'PROMOTION':
      return {
        borderClass: 'border-l-4 border-l-emerald-500',
        bgClass: 'bg-emerald-500/8',
        badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
        label: 'PRO',
      };
    case 'PLAYOFF':
      return {
        borderClass: 'border-l-4 border-l-amber-500',
        bgClass: 'bg-amber-500/8',
        badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
        label: 'PO',
      };
    case 'RELEGATION_PLAYOFF':
      return {
        borderClass: 'border-l-4 border-l-orange-500',
        bgClass: 'bg-orange-500/8',
        badgeClass: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
        label: 'R-PO',
      };
    case 'RELEGATION':
      return {
        borderClass: 'border-l-4 border-l-rose-500',
        bgClass: 'bg-rose-500/10',
        badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
        label: 'REL',
      };
    default:
      return {
        borderClass: 'border-l-4 border-l-transparent',
        bgClass: '',
        badgeClass: '',
        label: '',
      };
  }
}

function getEuroZoneStyle(zone: EuropeanQualificationZone): {
  borderClass: string;
  bgClass: string;
  badgeClass: string;
  label: string;
} {
  switch (zone) {
    case 'AUTO_R16':
      return {
        borderClass: 'border-l-4 border-l-emerald-500',
        bgClass: 'bg-emerald-500/8',
        badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
        label: 'AUTO R16',
      };
    case 'PLAYOFF':
      return {
        borderClass: 'border-l-4 border-l-amber-500',
        bgClass: 'bg-amber-500/8',
        badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
        label: 'PLAYOFF',
      };
    case 'ELIMINATED':
      return {
        borderClass: 'border-l-4 border-l-rose-500',
        bgClass: 'bg-rose-500/8',
        badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
        label: 'ELIMINATED',
      };
  }
}

function groupTiesByRound(ties: EnrichedCupTie[]): Array<{
  roundNumber: number;
  roundName: string;
  ties: EnrichedCupTie[];
}> {
  const map = new Map<number, { roundNumber: number; roundName: string; ties: EnrichedCupTie[] }>();
  for (const tie of ties) {
    let bucket = map.get(tie.roundNumber);
    if (!bucket) {
      bucket = { roundNumber: tie.roundNumber, roundName: tie.roundName, ties: [] };
      map.set(tie.roundNumber, bucket);
    }
    bucket.ties.push(tie);
  }
  return Array.from(map.values()).sort((a, b) => b.roundNumber - a.roundNumber);
}

function CupTieCard({
  tie,
  userClubId,
  onViewReport,
}: {
  tie: EnrichedCupTie;
  userClubId: string;
  onViewReport?: (tieId: string, title: string) => void;
}) {
  const isPlayed = tie.status === 'PLAYED';
  const homeWon = isPlayed && tie.winnerClubId === tie.homeClubId;
  const awayWon = isPlayed && tie.winnerClubId === tie.awayClubId;
  const involvesUser = tie.homeClubId === userClubId || tie.awayClubId === userClubId;

  const homeScore =
    tie.extraTime && tie.etHomeGoals !== undefined
      ? tie.etHomeGoals
      : (tie.homeGoals ?? 0);
  const awayScore =
    tie.extraTime && tie.etAwayGoals !== undefined
      ? tie.etAwayGoals
      : (tie.awayGoals ?? 0);
  const hasPens = tie.penHomeGoals !== undefined && tie.penAwayGoals !== undefined;

  return (
    <div
      data-testid={`cup-tie-${tie.id}`}
      className={`rounded-lg border p-3 text-xs space-y-2 transition-colors ${
        involvesUser
          ? 'border-sky-500/50 bg-sky-950/20'
          : 'border-white/10 bg-[#0d1117]'
      }`}
    >
      <div className="fm-tabular flex items-center justify-between gap-2 text-[10px] text-slate-400">
        <span>
          {tie.date}
          {tie.leg === 2 ? ' · Leg 2' : tie.kind !== 'DOMESTIC_CUP' && tie.roundName !== 'Final' ? ` · Leg ${tie.leg}` : ''}
        </span>
        <div className="flex items-center gap-1.5">
          {involvesUser ? (
            <span className="rounded bg-sky-500/20 border border-sky-400/40 px-1.5 py-0.5 text-[9px] font-bold uppercase text-sky-300">
              Your Club
            </span>
          ) : null}
          {tie.prizeUsd ? (
            <span className="text-emerald-300/90 font-semibold">
              {formatUsd(tie.prizeUsd)}
            </span>
          ) : null}
          {isPlayed && onViewReport ? (
            <button
              type="button"
              data-testid={`tie-report-btn-${tie.id}`}
              onClick={() => onViewReport(tie.id, `${tie.homeClubName} vs ${tie.awayClubName}`)}
              className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-300 hover:bg-emerald-500/20 hover:text-emerald-200 transition-colors"
            >
              <BarChart3 className="h-2.5 w-2.5" />
              <span>Report</span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center justify-end gap-1.5 min-w-0 flex-1 text-right">
          <span
            className={`truncate ${
              homeWon
                ? 'font-bold text-emerald-300'
                : tie.homeClubId === userClubId
                  ? 'font-bold text-white'
                  : 'text-slate-200'
            }`}
          >
            {tie.homeClubName}
          </span>
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full border border-white/25 shrink-0"
            style={{ backgroundColor: tie.homePrimaryColor }}
          />
        </div>

        <div className="fm-tabular shrink-0 flex items-center gap-1 rounded border border-white/15 bg-[#161b22] px-2.5 py-1 font-bold text-white">
          {isPlayed ? (
            <>
              <span>
                {homeScore} - {awayScore}
              </span>
              {tie.extraTime ? (
                <span className="rounded bg-amber-500/20 px-1 py-0 text-[9px] font-bold text-amber-200">
                  (AET)
                </span>
              ) : null}
              {hasPens ? (
                <span className="rounded bg-emerald-500/20 px-1 py-0 text-[9px] font-bold text-emerald-200">
                  (P {tie.penHomeGoals}-{tie.penAwayGoals})
                </span>
              ) : null}
            </>
          ) : (
            <span className="text-slate-400">vs</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 min-w-0 flex-1 text-left">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full border border-white/25 shrink-0"
            style={{ backgroundColor: tie.awayPrimaryColor }}
          />
          <span
            className={`truncate ${
              awayWon
                ? 'font-bold text-emerald-300'
                : tie.awayClubId === userClubId
                  ? 'font-bold text-white'
                  : 'text-slate-200'
            }`}
          >
            {tie.awayClubName}
          </span>
        </div>
      </div>
    </div>
  );
}

function CompetitionWinnerBanner({ comp }: { comp: EnrichedCupCompetition }) {
  if (comp.status !== 'COMPLETED' || !comp.winnerClubName) return null;
  return (
    <div
      data-testid={`winner-banner-${comp.id}`}
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-gradient-to-r from-amber-950/45 via-[#161b22] to-amber-950/30 px-4 py-3 text-xs"
    >
      <div className="flex items-center gap-2.5">
        <Crown className="h-4 w-4 text-amber-400 shrink-0" />
        <div>
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
            Champions ({formatSeasonLabel(comp.seasonYear)})
          </span>
          <div className="text-sm font-extrabold text-white">{comp.winnerClubName}</div>
        </div>
      </div>
      {comp.runnerUpClubName ? (
        <div className="text-slate-300">
          Runner-up: <strong className="text-white">{comp.runnerUpClubName}</strong>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Competitions Hub:
 * - Leagues (existing Nation & Division standings table + fixtures)
 * - Domestic Cups (5 national knockout cups with round-by-round ties, AET & penalties)
 * - Europe (Champions Cup & Europa Cup 36-team Swiss phase + Knockout ties)
 * - Awards & Hall of Fame
 */
export function CompetitionsPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const nations = useGameStore((s) => s.competitionsNations);
  const leagues = useGameStore((s) => s.competitionsLeagues);
  const selectedLeagueId = useGameStore((s) => s.selectedLeagueId);
  const details = useGameStore((s) => s.competitionDetails);
  const loading = useGameStore((s) => s.competitionsLoading);
  const loadCompetitions = useGameStore((s) => s.loadCompetitions);
  const selectLeague = useGameStore((s) => s.selectLeague);

  const [viewTab, setViewTab] = useState<CompetitionViewTab>('LEAGUES');
  const [fixtureTab, setFixtureTab] = useState<FixtureTab>('UPCOMING');
  const [selectedReportFixtureId, setSelectedReportFixtureId] = useState<string | null>(null);
  const [selectedReportTitle, setSelectedReportTitle] = useState<string | undefined>(undefined);

  const openMatchReport = (fixtureId: string, title?: string) => {
    setSelectedReportFixtureId(fixtureId);
    setSelectedReportTitle(title);
  };

  // Domestic Cups state
  const [cupsData, setCupsData] = useState<CupsResponse | null>(null);
  const [cupsLoading, setCupsLoading] = useState(false);
  const [cupsError, setCupsError] = useState<string | null>(null);
  const [selectedCupId, setSelectedCupId] = useState<string>('');

  // Europe state
  const [europeData, setEuropeData] = useState<EuropeResponse | null>(null);
  const [europeLoading, setEuropeLoading] = useState(false);
  const [europeError, setEuropeError] = useState<string | null>(null);
  const [selectedEuroCompId, setSelectedEuroCompId] = useState<string>('');

  useEffect(() => {
    if (!activeSaveId) return;
    void loadCompetitions();
  }, [activeSaveId, loadCompetitions]);

  useEffect(() => {
    if (viewTab !== 'CUPS' || !activeSaveId) return;
    let cancelled = false;
    setCupsLoading(true);
    setCupsError(null);
    void apiClient
      .getCups(activeSaveId)
      .then((res) => {
        if (!cancelled) {
          setCupsData(res);
          setSelectedCupId((prev) =>
            prev && res.competitions.some((c) => c.id === prev)
              ? prev
              : (res.competitions[0]?.id ?? ''),
          );
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setCupsError(err instanceof Error ? err.message : 'Failed to load domestic cups.');
        }
      })
      .finally(() => {
        if (!cancelled) setCupsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [viewTab, activeSaveId]);

  useEffect(() => {
    if (viewTab !== 'EUROPE' || !activeSaveId) return;
    let cancelled = false;
    setEuropeLoading(true);
    setEuropeError(null);
    void apiClient
      .getEurope(activeSaveId)
      .then((res) => {
        if (!cancelled) {
          setEuropeData(res);
          setSelectedEuroCompId((prev) =>
            prev && res.competitions.some((c) => c.id === prev)
              ? prev
              : (res.competitions[0]?.id ?? ''),
          );
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setEuropeError(
            err instanceof Error ? err.message : 'Failed to load European competitions.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setEuropeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [viewTab, activeSaveId]);

  const activeLeague = useMemo(
    () => leagues.find((l) => l.id === selectedLeagueId) ?? details?.league ?? null,
    [leagues, selectedLeagueId, details],
  );

  const activeNationId = activeLeague?.nationId ?? nations[0]?.id ?? '';
  const activeTier: number = activeLeague?.tier ?? 1;
  const nationLeagues = useMemo(
    () =>
      leagues
        .filter((l) => l.nationId === activeNationId)
        .sort((a, b) => a.tier - b.tier),
    [leagues, activeNationId],
  );

  const handleSelectNation = (nationId: string) => {
    const match =
      leagues.find((l) => l.nationId === nationId && l.tier === activeTier) ??
      leagues.filter((l) => l.nationId === nationId).sort((a, b) => a.tier - b.tier)[0];
    if (match) {
      void selectLeague(match.id);
    }
  };

  const handleSelectTier = (tier: number) => {
    const match = leagues.find((l) => l.nationId === activeNationId && l.tier === tier);
    if (match) {
      void selectLeague(match.id);
    }
  };

  const upcomingFixtures = useMemo(() => {
    if (!details) return [];
    return details.fixtures
      .filter((f) => f.status === 'SCHEDULED')
      .slice(0, 40);
  }, [details]);

  const recentResults = useMemo(() => {
    if (!details) return [];
    return details.fixtures
      .filter((f) => f.status === 'PLAYED')
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date) || b.round - a.round)
      .slice(0, 40);
  }, [details]);

  const myClubSchedule = useMemo(() => {
    if (!details) return [];
    return details.fixtures
      .filter((f) => f.homeClubId === details.userClubId || f.awayClubId === details.userClubId)
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date) || a.round - b.round);
  }, [details]);

  const activeFixtures =
    fixtureTab === 'UPCOMING'
      ? upcomingFixtures
      : fixtureTab === 'RESULTS'
        ? recentResults
        : myClubSchedule;

  const clubColorMap = useMemo(() => {
    const map = new Map<string, string>();
    if (details?.clubs) {
      for (const c of details.clubs) {
        map.set(c.id, c.primaryColor);
      }
    }
    return map;
  }, [details]);

  // Derived Cups data
  const activeCup = useMemo(
    () =>
      cupsData?.competitions.find((c) => c.id === selectedCupId) ??
      cupsData?.competitions[0] ??
      null,
    [cupsData, selectedCupId],
  );
  const activeCupRounds = useMemo(() => {
    if (!cupsData || !activeCup) return [];
    return groupTiesByRound(cupsData.ties.filter((t) => t.competitionId === activeCup.id));
  }, [cupsData, activeCup]);

  // Derived Europe data
  const activeEuroComp = useMemo(
    () =>
      europeData?.competitions.find((c) => c.id === selectedEuroCompId) ??
      europeData?.competitions[0] ??
      null,
    [europeData, selectedEuroCompId],
  );
  const activeEuroStandings = useMemo(() => {
    if (!europeData || !activeEuroComp) return [];
    return europeData.standingsByComp[activeEuroComp.id] ?? [];
  }, [europeData, activeEuroComp]);
  const activeEuroRounds = useMemo(() => {
    if (!europeData || !activeEuroComp) return [];
    return groupTiesByRound(europeData.tiesByComp[activeEuroComp.id] ?? []);
  }, [europeData, activeEuroComp]);

  return (
    <div className="space-y-5">
      {/* Top-Level Competition View Tabs */}
      <div
        className="flex flex-wrap items-center gap-1.5 rounded-lg border border-white/10 bg-[#161b22] p-1.5"
        role="tablist"
        aria-label="Competition Views"
      >
        {(
          [
            { id: 'LEAGUES', label: 'Leagues', icon: Trophy, testId: 'tab-leagues' },
            { id: 'CUPS', label: 'Domestic Cups', icon: Shield, testId: 'tab-domestic-cups' },
            { id: 'EUROPE', label: 'Europe', icon: Globe, testId: 'tab-europe' },
            { id: 'AWARDS', label: 'Awards & Hall of Fame', icon: Award, testId: 'tab-awards' },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = viewTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={tab.testId}
              onClick={() => setViewTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-bold transition-colors ${
                active
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* LEAGUES TAB (Default) */}
      {viewTab === 'LEAGUES' ? (
        <>
          {/* Nation & Division Selector */}
          <section className="fm-panel rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Trophy className="h-4 w-4 text-amber-400" />
                <h1 className="text-sm font-bold uppercase tracking-wider text-white">
                  Competitions &amp; Standings
                </h1>
                {details ? (
                  <span className="fm-tabular rounded bg-[#182235] px-2 py-0.5 text-[11px] font-semibold text-slate-300">
                    Season {formatSeasonLabel(details.seasonYear)}
                  </span>
                ) : null}
              </div>

              <div className="inline-flex flex-wrap rounded-md border border-[#27354d] bg-[#0b0f17] p-0.5">
                {nationLeagues.map((lg) => (
                  <button
                    key={lg.id}
                    type="button"
                    onClick={() => handleSelectTier(lg.tier)}
                    className={`rounded px-3 py-1 text-xs font-semibold transition-colors ${
                      activeTier === lg.tier
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {lg.tier === 1
                      ? '1st Division'
                      : lg.tier === 2
                        ? '2nd Division'
                        : lg.tier === 3
                          ? '3rd Division'
                          : `${lg.tier}th Division`}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="League Nations">
              {nations.map((nation) => {
                const active = nation.id === activeNationId;
                return (
                  <button
                    key={nation.id}
                    type="button"
                    onClick={() => handleSelectNation(nation.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#1f2c42] text-white border border-emerald-500/50'
                        : 'border border-[#243045] bg-[#0c111b] text-slate-400 hover:text-white'
                    }`}
                  >
                    {nation.name}
                  </button>
                );
              })}
            </div>

            {details ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1e2739] pt-2.5 text-xs">
                <div className="font-bold text-slate-100">{details.league.name}</div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                  {details.league.promotionSpots > 0 ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" />
                      Promotion ({details.league.promotionSpots})
                    </span>
                  ) : null}
                  {details.league.promotionPlayoffSpots > 0 ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" />
                      Playoff ({details.league.promotionPlayoffSpots})
                    </span>
                  ) : null}
                  {details.league.relegationPlayoffSpots > 0 ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-xs bg-orange-500" />
                      Rel. Playoff ({details.league.relegationPlayoffSpots})
                    </span>
                  ) : null}
                  {details.league.relegationSpots > 0 ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-xs bg-rose-500" />
                      Relegation ({details.league.relegationSpots})
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}
          </section>

          {loading && !details ? (
            <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
              Loading competition standings...
            </div>
          ) : details ? (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {/* Standings Table */}
              <section className="xl:col-span-8 fm-panel rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="border-b border-[#243045] bg-[#0d121c] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="py-2.5 pl-3 pr-2 w-10">#</th>
                        <th className="py-2.5 px-2">Club</th>
                        <th className="py-2.5 px-2 text-right">P</th>
                        <th className="py-2.5 px-2 text-right">W</th>
                        <th className="py-2.5 px-2 text-right">D</th>
                        <th className="py-2.5 px-2 text-right">L</th>
                        <th className="py-2.5 px-2 text-right hidden sm:table-cell">GF</th>
                        <th className="py-2.5 px-2 text-right hidden sm:table-cell">GA</th>
                        <th className="py-2.5 px-2 text-right">GD</th>
                        <th className="py-2.5 px-2 text-right text-white">PTS</th>
                        <th className="py-2.5 pl-2 pr-3 hidden md:table-cell">Form</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1b2333]">
                      {details.standings.map((row) => {
                        const zoneStyle = getZoneRowStyle(row.zone);
                        const isUser = row.clubId === details.userClubId;
                        const dotColor = clubColorMap.get(row.clubId) ?? '#475569';
                        return (
                          <tr
                            key={row.clubId}
                            data-testid={`zone-row-${row.clubId}`}
                            data-zone={row.zone ?? 'NONE'}
                            className={`${zoneStyle.borderClass} ${
                              isUser ? 'bg-sky-500/15' : zoneStyle.bgClass
                            } hover:bg-[#161f30] transition-colors`}
                          >
                            <td className="fm-tabular py-2 pl-2.5 pr-2 font-semibold text-slate-300">
                              {row.position}
                            </td>
                            <td className="py-2 px-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  aria-hidden="true"
                                  className="h-2.5 w-2.5 rounded-full border border-white/25 shrink-0"
                                  style={{ backgroundColor: dotColor }}
                                />
                                <span
                                  className={`truncate ${
                                    isUser ? 'font-bold text-white' : 'font-medium text-slate-200'
                                  }`}
                                >
                                  {row.clubName ?? row.clubId}
                                </span>
                                {isUser ? (
                                  <span className="rounded bg-sky-500/25 px-1.5 py-0.5 text-[9px] font-bold uppercase text-sky-300 border border-sky-400/40">
                                    You
                                  </span>
                                ) : null}
                                {zoneStyle.label ? (
                                  <span
                                    className={`rounded border px-1 py-0.5 text-[9px] font-bold uppercase ${zoneStyle.badgeClass}`}
                                  >
                                    {zoneStyle.label}
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td className="fm-tabular py-2 px-2 text-right text-slate-300">
                              {row.played}
                            </td>
                            <td className="fm-tabular py-2 px-2 text-right text-slate-300">
                              {row.won}
                            </td>
                            <td className="fm-tabular py-2 px-2 text-right text-slate-300">
                              {row.drawn}
                            </td>
                            <td className="fm-tabular py-2 px-2 text-right text-slate-300">
                              {row.lost}
                            </td>
                            <td className="fm-tabular py-2 px-2 text-right text-slate-400 hidden sm:table-cell">
                              {row.goalsFor}
                            </td>
                            <td className="fm-tabular py-2 px-2 text-right text-slate-400 hidden sm:table-cell">
                              {row.goalsAgainst}
                            </td>
                            <td className="fm-tabular py-2 px-2 text-right text-slate-300">
                              {row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference}
                            </td>
                            <td className="fm-tabular py-2 px-2 text-right font-bold text-white">
                              {row.points}
                            </td>
                            <td className="py-2 pl-2 pr-3 hidden md:table-cell">
                              <div className="flex items-center gap-0.5">
                                {(row.form ?? []).map((f, idx) => (
                                  <span
                                    key={idx}
                                    className={`fm-tabular inline-flex h-4 w-4 items-center justify-center rounded text-[9px] font-bold ${
                                      f === 'W'
                                        ? 'bg-emerald-500/25 text-emerald-300'
                                        : f === 'D'
                                          ? 'bg-slate-500/25 text-slate-300'
                                          : 'bg-rose-500/25 text-rose-300'
                                    }`}
                                  >
                                    {f}
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Fixtures & Results Panel */}
              <section className="xl:col-span-4 fm-panel rounded-lg flex flex-col overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b border-[#243045] bg-[#0d121c] px-4 py-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                    <Calendar className="h-3.5 w-3.5 text-sky-400" />
                    <span>Schedule</span>
                  </div>
                  <div className="inline-flex rounded border border-[#27354d] bg-[#090c12] p-0.5">
                    <button
                      type="button"
                      onClick={() => setFixtureTab('UPCOMING')}
                      className={`rounded px-2 py-1 text-[11px] font-semibold ${
                        fixtureTab === 'UPCOMING'
                          ? 'bg-[#1d293d] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Upcoming ({upcomingFixtures.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFixtureTab('RESULTS')}
                      className={`rounded px-2 py-1 text-[11px] font-semibold ${
                        fixtureTab === 'RESULTS'
                          ? 'bg-[#1d293d] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Results ({recentResults.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFixtureTab('MY_CLUB')}
                      className={`rounded px-2 py-1 text-[11px] font-semibold ${
                        fixtureTab === 'MY_CLUB'
                          ? 'bg-sky-600/80 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      My Club ({myClubSchedule.length})
                    </button>
                  </div>
                </div>

                <div className="flex-1 max-h-[560px] overflow-y-auto divide-y divide-[#1b2333]">
                  {activeFixtures.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      {fixtureTab === 'UPCOMING'
                        ? 'No upcoming fixtures scheduled.'
                        : fixtureTab === 'RESULTS'
                          ? 'No completed results yet.'
                          : 'No club fixtures found in this competition.'}
                    </div>
                  ) : (
                    activeFixtures.map((fix) => {
                      const involvesUser =
                        fix.homeClubId === details.userClubId ||
                        fix.awayClubId === details.userClubId;
                      return (
                        <div
                          key={fix.id}
                          className={`px-3.5 py-2.5 text-xs ${
                            involvesUser ? 'bg-sky-500/10' : ''
                          }`}
                        >
                          <div className="fm-tabular flex items-center justify-between gap-2 text-[10px] text-slate-500 mb-1">
                            <span>
                              Round {fix.round} · {fix.date}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {fix.isDerby ? (
                                <span className="rounded bg-amber-500/20 px-1.5 py-0.2 text-[9px] font-bold uppercase text-amber-300">
                                  Derby
                                </span>
                              ) : null}
                              {fix.status === 'PLAYED' ? (
                                <button
                                  type="button"
                                  data-testid={`fixture-report-btn-${fix.id}`}
                                  onClick={() =>
                                    openMatchReport(
                                      fix.id,
                                      `${fix.homeClubName} vs ${fix.awayClubName}`,
                                    )
                                  }
                                  className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-300 hover:bg-emerald-500/20 hover:text-emerald-200 transition-colors"
                                >
                                  <BarChart3 className="h-2.5 w-2.5" />
                                  <span>Report</span>
                                </button>
                              ) : null}
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`truncate flex-1 text-right ${
                                fix.homeClubId === details.userClubId
                                  ? 'font-bold text-white'
                                  : 'text-slate-200'
                              }`}
                            >
                              {fix.homeClubName}
                            </span>
                            <span className="fm-tabular shrink-0 rounded bg-[#141b29] border border-[#243045] px-2 py-0.5 text-[11px] font-bold text-white">
                              {fix.status === 'PLAYED'
                                ? `${fix.homeGoals ?? 0} - ${fix.awayGoals ?? 0}`
                                : 'vs'}
                            </span>
                            <span
                              className={`truncate flex-1 text-left ${
                                fix.awayClubId === details.userClubId
                                  ? 'font-bold text-white'
                                  : 'text-slate-200'
                              }`}
                            >
                              {fix.awayClubName}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            </div>
          ) : null}
        </>
      ) : null}

      {/* DOMESTIC CUPS TAB */}
      {viewTab === 'CUPS' ? (
        <div className="space-y-4" data-testid="domestic-cups-panel">
          {cupsLoading && !cupsData ? (
            <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
              Loading domestic cup brackets...
            </div>
          ) : cupsError ? (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/35 p-4 text-xs text-rose-200">
              {cupsError}
            </div>
          ) : cupsData && cupsData.competitions.length > 0 ? (
            <>
              <section className="rounded-lg border border-white/10 bg-[#161b22] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Shield className="h-4 w-4 text-amber-400" />
                    <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                      Domestic Knockout Cups
                    </h2>
                    <span className="fm-tabular rounded bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
                      Season {formatSeasonLabel(cupsData.seasonYear)}
                    </span>
                  </div>
                  {activeCup ? (
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${
                        activeCup.status === 'COMPLETED'
                          ? 'border-amber-500/40 bg-amber-500/20 text-amber-200'
                          : 'border-emerald-500/40 bg-emerald-500/20 text-emerald-200'
                      }`}
                    >
                      {activeCup.status === 'COMPLETED'
                        ? 'Completed'
                        : `Round ${activeCup.currentRound} of ${activeCup.totalRounds}`}
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Domestic Cup Nations">
                  {cupsData.competitions.map((comp) => {
                    const active = comp.id === activeCup?.id;
                    return (
                      <button
                        key={comp.id}
                        type="button"
                        onClick={() => setSelectedCupId(comp.id)}
                        className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-emerald-600/20 text-white border border-emerald-500/60'
                            : 'border border-white/10 bg-[#0d1117] text-slate-300 hover:text-white'
                        }`}
                      >
                        {comp.nationName ? `${comp.nationName} · ` : ''}
                        {comp.name}
                      </button>
                    );
                  })}
                </div>
              </section>

              {activeCup ? <CompetitionWinnerBanner comp={activeCup} /> : null}

              {activeCupRounds.length === 0 ? (
                <div className="rounded-lg border border-dashed border-white/10 bg-[#161b22] p-6 text-center text-xs text-slate-400">
                  No knockout ties drawn for this cup yet.
                </div>
              ) : (
                <div className="space-y-4">
                  {activeCupRounds.map((round) => (
                    <section
                      key={round.roundNumber}
                      className="rounded-lg border border-white/10 bg-[#161b22] p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between border-b border-white/10 pb-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                          {round.roundName}
                        </h3>
                        <span className="fm-tabular text-[11px] text-slate-400">
                          {round.ties.length} {round.ties.length === 1 ? 'tie' : 'ties'}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {round.ties.map((tie) => (
                          <CupTieCard
                            key={tie.id}
                            tie={tie}
                            userClubId={cupsData.userClubId}
                            onViewReport={openMatchReport}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="rounded-lg border border-dashed border-white/10 bg-[#161b22] p-8 text-center text-xs text-slate-400">
              Domestic cups are not available for this save yet.
            </div>
          )}
        </div>
      ) : null}

      {/* EUROPE TAB */}
      {viewTab === 'EUROPE' ? (
        <div className="space-y-4" data-testid="europe-panel">
          {europeLoading && !europeData ? (
            <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
              Loading European competitions...
            </div>
          ) : europeError ? (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/35 p-4 text-xs text-rose-200">
              {europeError}
            </div>
          ) : europeData && europeData.competitions.length > 0 ? (
            <>
              <section className="rounded-lg border border-white/10 bg-[#161b22] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Globe className="h-4 w-4 text-indigo-400" />
                    <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                      European Competitions
                    </h2>
                    <span className="fm-tabular rounded bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
                      Season {formatSeasonLabel(europeData.seasonYear)}
                    </span>
                  </div>

                  <div className="inline-flex rounded-md border border-white/15 bg-[#0d1117] p-0.5">
                    {europeData.competitions.map((comp) => {
                      const active = comp.id === activeEuroComp?.id;
                      return (
                        <button
                          key={comp.id}
                          type="button"
                          onClick={() => setSelectedEuroCompId(comp.id)}
                          className={`rounded px-3 py-1 text-xs font-bold transition-colors ${
                            active
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {comp.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-300 border-t border-white/10 pt-2.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" />
                    Top 8: Automatic Round of 16 (AUTO_R16)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" />
                    9–24: Knockout Playoff (PLAYOFF)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-rose-500" />
                    25–36: Eliminated (ELIMINATED)
                  </span>
                </div>
              </section>

              {activeEuroComp ? <CompetitionWinnerBanner comp={activeEuroComp} /> : null}

              {/* 36-Team Swiss League Phase Table */}
              <section className="rounded-lg border border-white/10 bg-[#161b22] overflow-hidden">
                <div className="flex items-center justify-between border-b border-white/10 bg-[#0d1117] px-4 py-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                    Swiss League Phase Standings ({activeEuroStandings.length} Clubs)
                  </h3>
                </div>
                {activeEuroStandings.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    Swiss league phase standings are not initialized yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="border-b border-white/10 bg-[#0d1117] text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        <tr>
                          <th className="py-2 pl-3 pr-2 w-10">#</th>
                          <th className="py-2 px-2">Club</th>
                          <th className="py-2 px-2 text-right">P</th>
                          <th className="py-2 px-2 text-right">W</th>
                          <th className="py-2 px-2 text-right">D</th>
                          <th className="py-2 px-2 text-right">L</th>
                          <th className="py-2 px-2 text-right hidden sm:table-cell">GF</th>
                          <th className="py-2 px-2 text-right hidden sm:table-cell">GA</th>
                          <th className="py-2 px-2 text-right">GD</th>
                          <th className="py-2 px-2 text-right text-white">PTS</th>
                          <th className="py-2 pl-2 pr-3 text-right">Zone</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {activeEuroStandings.map((row) => {
                          const z = getEuroZoneStyle(row.qualifiedZone);
                          const isUser = row.clubId === europeData.userClubId;
                          return (
                            <tr
                              key={row.clubId}
                              data-testid={`euro-row-${row.clubId}`}
                              data-euro-zone={row.qualifiedZone}
                              className={`${z.borderClass} ${
                                isUser ? 'bg-sky-500/15' : z.bgClass
                              } hover:bg-white/5 transition-colors`}
                            >
                              <td className="fm-tabular py-2 pl-2.5 pr-2 font-semibold text-slate-300">
                                {row.position}
                              </td>
                              <td className="py-2 px-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    aria-hidden="true"
                                    className="h-2.5 w-2.5 rounded-full border border-white/25 shrink-0"
                                    style={{ backgroundColor: row.primaryColor }}
                                  />
                                  <span
                                    className={`truncate ${
                                      isUser ? 'font-bold text-white' : 'font-medium text-slate-200'
                                    }`}
                                  >
                                    {row.clubName}
                                  </span>
                                  {isUser ? (
                                    <span className="rounded bg-sky-500/25 px-1.5 py-0.5 text-[9px] font-bold uppercase text-sky-300 border border-sky-400/40">
                                      You
                                    </span>
                                  ) : null}
                                </div>
                              </td>
                              <td className="fm-tabular py-2 px-2 text-right text-slate-300">
                                {row.played}
                              </td>
                              <td className="fm-tabular py-2 px-2 text-right text-slate-300">
                                {row.won}
                              </td>
                              <td className="fm-tabular py-2 px-2 text-right text-slate-300">
                                {row.drawn}
                              </td>
                              <td className="fm-tabular py-2 px-2 text-right text-slate-300">
                                {row.lost}
                              </td>
                              <td className="fm-tabular py-2 px-2 text-right text-slate-400 hidden sm:table-cell">
                                {row.goalsFor}
                              </td>
                              <td className="fm-tabular py-2 px-2 text-right text-slate-400 hidden sm:table-cell">
                                {row.goalsAgainst}
                              </td>
                              <td className="fm-tabular py-2 px-2 text-right text-slate-300">
                                {row.goalDifference > 0
                                  ? `+${row.goalDifference}`
                                  : row.goalDifference}
                              </td>
                              <td className="fm-tabular py-2 px-2 text-right font-bold text-white">
                                {row.points}
                              </td>
                              <td className="py-2 pl-2 pr-3 text-right">
                                <span
                                  className={`inline-block rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${z.badgeClass}`}
                                >
                                  {z.label}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Knockout Stage Ties */}
              {activeEuroRounds.length > 0 ? (
                <div className="space-y-4">
                  {activeEuroRounds.map((round) => (
                    <section
                      key={round.roundNumber}
                      className="rounded-lg border border-white/10 bg-[#161b22] p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between border-b border-white/10 pb-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                          {round.roundName}
                        </h3>
                        <span className="fm-tabular text-[11px] text-slate-400">
                          {round.ties.length} {round.ties.length === 1 ? 'tie' : 'ties'}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {round.ties.map((tie) => (
                          <CupTieCard
                            key={tie.id}
                            tie={tie}
                            userClubId={europeData.userClubId}
                            onViewReport={openMatchReport}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <div className="rounded-lg border border-dashed border-white/10 bg-[#161b22] p-8 text-center text-xs text-slate-400">
              European competitions are not available for this save yet.
            </div>
          )}
        </div>
      ) : null}

      {/* AWARDS & HALL OF FAME TAB */}
      {viewTab === 'AWARDS' ? <AwardsPage saveId={activeSaveId ?? undefined} /> : null}

      {/* POST-MATCH REPORT & ANALYTICS MODAL */}
      {activeSaveId && selectedReportFixtureId ? (
        <MatchReportModal
          saveId={activeSaveId}
          fixtureId={selectedReportFixtureId}
          fallbackTitle={selectedReportTitle}
          onClose={() => {
            setSelectedReportFixtureId(null);
            setSelectedReportTitle(undefined);
          }}
        />
      ) : null}
    </div>
  );
}
