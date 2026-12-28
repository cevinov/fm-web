import { useEffect, useMemo, useState } from 'react';
import type { AwardRecord, AwardType, TrophyRecord } from '@fm-web/engine';
import { Award, Crown, Globe, Medal, Star, Trophy } from 'lucide-react';
import { apiClient, type AwardsResponse } from '../api/client.js';
import { ClubBadge } from '../components/common/ClubBadge.js';
import { useGameStore } from '../store/gameStore.js';
import { formatSeasonLabel, formatUsd } from '../utils/format.js';

export interface AwardsPageProps {
  saveId?: string;
}

const AWARD_TYPE_LABELS: Record<AwardType, string> = {
  GOLDEN_BOOT: 'Golden Boot',
  TOP_ASSISTER: 'Top Assister',
  PLAYER_OF_THE_SEASON: 'Player of the Season',
  YOUNG_PLAYER_OF_THE_SEASON: 'Young Player of the Season',
  MANAGER_OF_THE_SEASON: 'Manager of the Season',
  EUROPEAN_PLAYER_OF_THE_YEAR: 'European Player of the Year',
  EUROPEAN_BEST_XI: 'European Best XI',
};

const AWARD_TYPE_ORDER: AwardType[] = [
  'EUROPEAN_PLAYER_OF_THE_YEAR',
  'PLAYER_OF_THE_SEASON',
  'GOLDEN_BOOT',
  'TOP_ASSISTER',
  'YOUNG_PLAYER_OF_THE_SEASON',
  'MANAGER_OF_THE_SEASON',
];

function getTrophyKindBadge(kind: TrophyRecord['kind']): { label: string; className: string } {
  switch (kind) {
    case 'LEAGUE':
      return {
        label: 'League',
        className: 'border-sky-500/40 bg-sky-500/20 text-sky-200',
      };
    case 'DOMESTIC_CUP':
      return {
        label: 'Domestic Cup',
        className: 'border-amber-500/40 bg-amber-500/20 text-amber-200',
      };
    case 'CHAMPIONS_CUP':
      return {
        label: 'Champions Cup',
        className: 'border-indigo-400/50 bg-indigo-500/25 text-indigo-200',
      };
    case 'EUROPA_CUP':
      return {
        label: 'Europa Cup',
        className: 'border-orange-400/50 bg-orange-500/25 text-orange-200',
      };
  }
}

/**
 * Awards, Manager Hall of Fame, Trophy Cabinet, European Best XI,
 * and International Honours page.
 */
export function AwardsPage({ saveId }: AwardsPageProps) {
  const storeSaveId = useGameStore((s) => s.activeSaveId);
  const resolvedSaveId = saveId ?? storeSaveId;

  const [data, setData] = useState<AwardsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<string>('ALL');

  useEffect(() => {
    if (!resolvedSaveId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void apiClient
      .getAwards(resolvedSaveId)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          const seasons = Array.from(new Set(res.awardsHistory.map((a) => a.seasonYear))).sort(
            (a, b) => b - a,
          );
          if (seasons.length > 0) {
            setSelectedSeason(String(seasons[0]));
          } else {
            setSelectedSeason('ALL');
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load awards & hall of fame.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedSaveId]);

  const availableSeasons = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.awardsHistory.map((a) => a.seasonYear))).sort((a, b) => b - a);
  }, [data]);

  const filteredAwards = useMemo(() => {
    if (!data) return [];
    if (selectedSeason === 'ALL') return data.awardsHistory;
    const yr = Number.parseInt(selectedSeason, 10);
    return data.awardsHistory.filter((a) => a.seasonYear === yr);
  }, [data, selectedSeason]);

  const bestXiAwards = useMemo(
    () => filteredAwards.filter((a) => a.awardType === 'EUROPEAN_BEST_XI'),
    [filteredAwards],
  );

  const groupedIndividualAwards = useMemo(() => {
    const groups = new Map<AwardType, AwardRecord[]>();
    for (const type of AWARD_TYPE_ORDER) {
      const items = filteredAwards.filter((a) => a.awardType === type);
      if (items.length > 0) groups.set(type, items);
    }
    return Array.from(groups.entries());
  }, [filteredAwards]);

  if (loading && !data) {
    return (
      <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
        Loading Awards &amp; Hall of Fame...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-rose-500/40 bg-rose-950/35 p-4 text-xs text-rose-200">
        {error}
      </div>
    );
  }

  if (!data) {
    return null;
  }

  const hof = data.hallOfFame;

  return (
    <div className="space-y-5" data-testid="awards-page">
      {/* 1. Manager Hall of Fame */}
      <section
        className="rounded-lg border border-white/10 bg-[#161b22] p-5 space-y-4"
        data-testid="hall-of-fame-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <Crown className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-white">
              Manager Hall of Fame
            </h2>
          </div>
          <span className="rounded bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-0.5 text-xs font-bold text-emerald-300">
            {hof.managerName}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-lg border border-white/10 bg-[#0d1117] p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Matches
            </div>
            <div className="fm-tabular mt-1 text-lg font-extrabold text-white">
              {hof.totalMatches}
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#0d1117] p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Record (W-D-L)
            </div>
            <div className="fm-tabular mt-1 text-lg font-extrabold text-slate-100">
              {hof.totalWins}-{hof.totalDraws}-{hof.totalLosses}
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#0d1117] p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Win Rate
            </div>
            <div className="fm-tabular mt-1 text-lg font-extrabold text-emerald-300">
              {hof.winRatePct.toFixed(1)}%
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#0d1117] p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Points / Game
            </div>
            <div className="fm-tabular mt-1 text-lg font-extrabold text-sky-300">
              {hof.pointsPerGame.toFixed(2)}
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#0d1117] p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Trophies Won
            </div>
            <div className="fm-tabular mt-1 text-lg font-extrabold text-amber-300">
              {hof.trophiesWon}
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#0d1117] p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Awards Won
            </div>
            <div className="fm-tabular mt-1 text-lg font-extrabold text-white">
              {hof.awardsWon}
            </div>
          </div>
        </div>

        {hof.biggestTransferIn ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-[#0d1117] px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-slate-300">
              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                Biggest Signing
              </span>
              <strong className="text-white">{hof.biggestTransferIn.playerName}</strong>
              <span className="text-slate-400">
                ({hof.biggestTransferIn.fromClubName} → {hof.biggestTransferIn.toClubName})
              </span>
            </div>
            <div className="fm-tabular flex items-center gap-2">
              <span className="font-extrabold text-emerald-300">
                {formatUsd(hof.biggestTransferIn.feeUsd)}
              </span>
              <span className="text-[11px] text-slate-500">{hof.biggestTransferIn.date}</span>
            </div>
          </div>
        ) : null}
      </section>

      {/* 2. Trophy Cabinet */}
      <section
        className="rounded-lg border border-white/10 bg-[#161b22] p-5 space-y-3"
        data-testid="trophy-cabinet"
      >
        <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-white">
              Trophy Cabinet ({data.trophies.length})
            </h2>
          </div>
        </div>

        {data.trophies.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/10 bg-[#0d1117] p-6 text-center text-xs text-slate-400">
            No silverware lifted yet. League titles, domestic cups, and European trophies will be
            displayed here as seasons conclude.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.trophies.map((trophy) => {
              const badge = getTrophyKindBadge(trophy.kind);
              return (
                <div
                  key={trophy.id}
                  className="rounded-lg border border-white/10 bg-[#0d1117] p-3.5 flex items-start gap-3"
                >
                  <ClubBadge
                    name={trophy.clubName}
                    shortName={trophy.clubShortName}
                    primaryColor={trophy.primaryColor}
                    secondaryColor={trophy.secondaryColor}
                    size="md"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="fm-tabular text-[11px] font-semibold text-slate-400">
                        {formatSeasonLabel(trophy.seasonYear)}
                      </span>
                    </div>
                    <div className="truncate text-xs font-bold text-white">
                      {trophy.competitionName}
                    </div>
                    <div className="truncate text-[11px] text-slate-300">
                      {trophy.clubName} · <span className="text-slate-400">Mgr. {trophy.managerName}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Seasonal Awards & European Best XI */}
      <section
        className="rounded-lg border border-white/10 bg-[#161b22] p-5 space-y-4"
        data-testid="seasonal-awards"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-white">
              Seasonal Awards &amp; European Best XI
            </h2>
          </div>

          {availableSeasons.length > 0 ? (
            <div className="flex items-center gap-2">
              <label htmlFor="awards-season-filter" className="text-xs text-slate-400">
                Season:
              </label>
              <select
                id="awards-season-filter"
                value={selectedSeason}
                onChange={(e) => setSelectedSeason(e.target.value)}
                className="fm-tabular rounded border border-white/15 bg-[#0d1117] px-2.5 py-1 text-xs text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="ALL">All Seasons</option>
                {availableSeasons.map((yr) => (
                  <option key={yr} value={String(yr)}>
                    {formatSeasonLabel(yr)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        {filteredAwards.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/10 bg-[#0d1117] p-6 text-center text-xs text-slate-400">
            Season awards will be announced at the end of the campaign.
          </div>
        ) : (
          <div className="space-y-4">
            {groupedIndividualAwards.map(([type, items]) => (
              <div key={type} className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
                  <Medal className="h-3.5 w-3.5" />
                  <span>{AWARD_TYPE_LABELS[type]}</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {items.map((award) => (
                    <div
                      key={award.id}
                      className="rounded-lg border border-white/10 bg-[#0d1117] p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                        <span className="truncate font-semibold uppercase">
                          {award.competitionName}
                        </span>
                        <span className="fm-tabular shrink-0">
                          {formatSeasonLabel(award.seasonYear)}
                        </span>
                      </div>
                      <div className="truncate text-sm font-bold text-white">
                        {award.winnerName}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate text-slate-300">{award.clubName}</span>
                        <span className="fm-tabular shrink-0 font-semibold text-amber-300">
                          {award.statLine}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}

            {bestXiAwards.length > 0 ? (
              <div className="space-y-2 pt-2 border-t border-white/10">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
                  <Star className="h-3.5 w-3.5" />
                  <span>European Best XI ({bestXiAwards.length})</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {bestXiAwards.map((player) => (
                    <div
                      key={player.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-amber-500/25 bg-[#0d1117] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-bold text-white">{player.winnerName}</div>
                        <div className="truncate text-[11px] text-slate-400">{player.clubName}</div>
                      </div>
                      <span className="fm-tabular shrink-0 text-[11px] font-semibold text-amber-200">
                        {player.statLine}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* 4. International Tournaments & Top Capped Players */}
      <section
        className="grid grid-cols-1 lg:grid-cols-12 gap-5"
        data-testid="internationals-section"
      >
        <div className="lg:col-span-5 rounded-lg border border-white/10 bg-[#161b22] p-5 space-y-3">
          <div className="flex items-center gap-2 border-b border-white/10 pb-2.5">
            <Globe className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-white">
              International Tournaments
            </h2>
          </div>

          {data.internationalTournaments.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/10 bg-[#0d1117] p-5 text-center text-xs text-slate-400">
              No major summer international tournaments completed yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.internationalTournaments.map((t) => (
                <div
                  key={t.id}
                  className="rounded-lg border border-white/10 bg-[#0d1117] p-3.5 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">{t.name}</span>
                    <span className="fm-tabular text-[11px] text-slate-400">{t.seasonYear}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                    <span className="text-amber-300 font-semibold">Winner: {t.winnerNation}</span>
                    <span className="text-slate-400">Runner-up: {t.runnerUpNation}</span>
                  </div>
                  <div className="text-[11px] text-emerald-300">
                    Golden Boot: {t.goldenBootPlayerName} ({t.goldenBootGoals} goals)
                  </div>
                  {t.summary ? <p className="text-[11px] text-slate-400">{t.summary}</p> : null}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 rounded-lg border border-white/10 bg-[#161b22] p-5 space-y-3">
          <div className="flex items-center gap-2 border-b border-white/10 pb-2.5">
            <Globe className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-white">
              Top International Caps &amp; Goals
            </h2>
          </div>

          {data.topCappedPlayers.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/10 bg-[#0d1117] p-5 text-center text-xs text-slate-400">
              International caps will appear here after FIFA international breaks.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#0d1117]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="border-b border-white/10 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="py-2 px-3">Player</th>
                    <th className="py-2 px-2">Nation</th>
                    <th className="py-2 px-2">Club</th>
                    <th className="py-2 px-2 text-right">Caps</th>
                    <th className="py-2 px-3 text-right">Goals</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {data.topCappedPlayers.slice(0, 15).map((p) => (
                    <tr key={p.playerId} className="hover:bg-white/5">
                      <td className="py-2 px-3 font-semibold text-white">
                        {p.playerName}{' '}
                        <span className="text-[10px] font-normal text-slate-400">
                          ({p.primaryPosition})
                        </span>
                      </td>
                      <td className="py-2 px-2 text-slate-300">{p.nationality}</td>
                      <td className="py-2 px-2 text-slate-400">{p.clubName}</td>
                      <td className="fm-tabular py-2 px-2 text-right font-bold text-white">
                        {p.caps}
                      </td>
                      <td className="fm-tabular py-2 px-3 text-right font-bold text-emerald-300">
                        {p.goals}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
