import { useEffect, useMemo, useState } from 'react';
import type { StandingRow } from '@fm-web/engine';
import { Calendar, Trophy } from 'lucide-react';
import { useGameStore } from '../store/gameStore.js';
import { formatSeasonLabel } from '../utils/format.js';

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

/**
 * Competitions Hub: Nation & Tier 1/2 league selector, standings table with
 * promotion/playoff/relegation zone markers, and recent results / upcoming fixtures.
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

  const [fixtureTab, setFixtureTab] = useState<FixtureTab>('UPCOMING');

  useEffect(() => {
    if (!activeSaveId) return;
    void loadCompetitions();
  }, [activeSaveId, loadCompetitions]);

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

  return (
    <div className="space-y-5">
      {/* Nation & Division Selector */}
      <section className="fm-panel rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            <h1 className="text-sm font-bold uppercase tracking-wider text-white">
              Competitions & Standings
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
                      <div className="fm-tabular flex items-center justify-between text-[10px] text-slate-500 mb-1">
                        <span>
                          Round {fix.round} · {fix.date}
                        </span>
                        {fix.isDerby ? (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.2 text-[9px] font-bold uppercase text-amber-300">
                            Derby
                          </span>
                        ) : null}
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
    </div>
  );
}
