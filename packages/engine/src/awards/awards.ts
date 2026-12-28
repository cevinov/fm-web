import { computeLeagueTable } from '../season/standings.js';
import type { Club, Player, PositionCode, StandingRow, WorldSnapshot } from '../types/domain.js';
import type {
  AwardRecord,
  HallOfFameSummary,
  HallOfFameTransferHighlight,
} from '../types/m5.js';

function playerPerformanceScore(p: Player): number {
  const apps = p.seasonStats.appearances;
  const rating = p.seasonStats.avgRating > 0 ? p.seasonStats.avgRating : 6.0;
  const goals = p.seasonStats.goals;
  const assists = p.seasonStats.assists;
  if (apps === 0) {
    return p.hidden.ca * 0.05;
  }
  const appBonus = Math.min(10, apps * 0.28);
  return rating * 10 + goals * 0.65 + assists * 0.45 + appBonus;
}

function formatPlayerStatLine(p: Player): string {
  const s = p.seasonStats;
  const rating = s.avgRating > 0 ? s.avgRating.toFixed(2) : '6.50';
  return `${s.appearances} apps, ${s.goals}G, ${s.assists}A, ${rating} avg`;
}

function isDefender(pos: PositionCode): boolean {
  return pos === 'DL' || pos === 'DC' || pos === 'DR' || pos === 'WBL' || pos === 'WBR';
}

function isMidfielder(pos: PositionCode): boolean {
  return pos === 'DM' || pos === 'MC' || pos === 'ML' || pos === 'MR' || pos === 'AMC';
}

function isAttacker(pos: PositionCode): boolean {
  return pos === 'AML' || pos === 'AMR' || pos === 'ST';
}

function pickBestPlayer(
  pool: readonly Player[],
  comparator: (a: Player, b: Player) => number,
): Player | null {
  if (pool.length === 0) return null;
  const sorted = [...pool].sort(comparator);
  return sorted[0] ?? null;
}

/**
 * Computes seasonal individual and managerial awards across every top-flight league
 * (Golden Boot, Top Assister, Player of the Season, Young Player of the Season, Manager of the Season)
 * plus continental European Player of the Year and European Best XI (1 GK, 4 DEF, 3 MID, 3 ATT).
 */
export function computeSeasonAwards(
  world: WorldSnapshot,
  seasonYear: number,
  standingsByLeague?: Map<string, StandingRow[]>,
  userClubId?: string,
): AwardRecord[] {
  const awards: AwardRecord[] = [];
  const clubById = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));
  const tier1Leagues = world.leagues
    .filter((l) => l.tier === 1)
    .sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id));

  const allTier1Players: Player[] = [];

  for (const league of tier1Leagues) {
    const leagueClubs = world.clubs.filter((c) => !c.isOuterWorld && c.leagueId === league.id);
    const leagueClubIdSet = new Set(leagueClubs.map((c) => c.id));
    const leaguePlayers = world.players.filter((p) => leagueClubIdSet.has(p.clubId));
    allTier1Players.push(...leaguePlayers);

    const activePlayers = leaguePlayers.filter((p) => p.seasonStats.appearances > 0);
    const pool = activePlayers.length > 0 ? activePlayers : leaguePlayers;
    if (pool.length === 0) continue;

    // 1. Golden Boot
    const goldenBoot = pickBestPlayer(pool, (a, b) => {
      if (b.seasonStats.goals !== a.seasonStats.goals) {
        return b.seasonStats.goals - a.seasonStats.goals;
      }
      if (b.seasonStats.avgRating !== a.seasonStats.avgRating) {
        return b.seasonStats.avgRating - a.seasonStats.avgRating;
      }
      return b.hidden.ca - a.hidden.ca || a.id.localeCompare(b.id);
    });
    if (goldenBoot) {
      const club = clubById.get(goldenBoot.clubId);
      awards.push({
        id: `award-${seasonYear}-${league.id}-golden-boot`,
        seasonYear,
        competitionId: league.id,
        competitionName: league.name,
        awardType: 'GOLDEN_BOOT',
        winnerId: goldenBoot.id,
        winnerName: goldenBoot.name,
        clubId: goldenBoot.clubId,
        clubName: club?.name ?? goldenBoot.clubId,
        statLine: `${goldenBoot.seasonStats.goals} goals (${formatPlayerStatLine(goldenBoot)})`,
      });
    }

    // 2. Top Assister
    const topAssister = pickBestPlayer(pool, (a, b) => {
      if (b.seasonStats.assists !== a.seasonStats.assists) {
        return b.seasonStats.assists - a.seasonStats.assists;
      }
      if (b.seasonStats.goals !== a.seasonStats.goals) {
        return b.seasonStats.goals - a.seasonStats.goals;
      }
      return b.seasonStats.avgRating - a.seasonStats.avgRating || b.hidden.ca - a.hidden.ca || a.id.localeCompare(b.id);
    });
    if (topAssister) {
      const club = clubById.get(topAssister.clubId);
      awards.push({
        id: `award-${seasonYear}-${league.id}-top-assister`,
        seasonYear,
        competitionId: league.id,
        competitionName: league.name,
        awardType: 'TOP_ASSISTER',
        winnerId: topAssister.id,
        winnerName: topAssister.name,
        clubId: topAssister.clubId,
        clubName: club?.name ?? topAssister.clubId,
        statLine: `${topAssister.seasonStats.assists} assists (${formatPlayerStatLine(topAssister)})`,
      });
    }

    // 3. Player of the Season (prefer >= 10 appearances if available)
    const minAppsPool = pool.filter((p) => p.seasonStats.appearances >= 10);
    const potsPool = minAppsPool.length > 0 ? minAppsPool : pool;
    const pots = pickBestPlayer(
      potsPool,
      (a, b) => playerPerformanceScore(b) - playerPerformanceScore(a) || a.id.localeCompare(b.id),
    );
    if (pots) {
      const club = clubById.get(pots.clubId);
      awards.push({
        id: `award-${seasonYear}-${league.id}-pots`,
        seasonYear,
        competitionId: league.id,
        competitionName: league.name,
        awardType: 'PLAYER_OF_THE_SEASON',
        winnerId: pots.id,
        winnerName: pots.name,
        clubId: pots.clubId,
        clubName: club?.name ?? pots.clubId,
        statLine: formatPlayerStatLine(pots),
      });
    }

    // 4. Young Player of the Season (age <= 21)
    const youngPoolAll = pool.filter((p) => p.age <= 21);
    const youngActive = youngPoolAll.filter((p) => p.seasonStats.appearances >= 5);
    const ypPool =
      youngActive.length > 0
        ? youngActive
        : youngPoolAll.length > 0
          ? youngPoolAll
          : leaguePlayers.filter((p) => p.age <= 21);
    const ypots = pickBestPlayer(
      ypPool,
      (a, b) => playerPerformanceScore(b) - playerPerformanceScore(a) || a.id.localeCompare(b.id),
    );
    if (ypots) {
      const club = clubById.get(ypots.clubId);
      awards.push({
        id: `award-${seasonYear}-${league.id}-ypots`,
        seasonYear,
        competitionId: league.id,
        competitionName: league.name,
        awardType: 'YOUNG_PLAYER_OF_THE_SEASON',
        winnerId: ypots.id,
        winnerName: ypots.name,
        clubId: ypots.clubId,
        clubName: club?.name ?? ypots.clubId,
        statLine: `Age ${ypots.age} — ${formatPlayerStatLine(ypots)}`,
      });
    }

    // 5. Manager of the Season (champion club manager)
    const table =
      standingsByLeague?.get(league.id) ??
      computeLeagueTable(
        league.id,
        leagueClubs.map((c) => c.id),
        world.fixtures,
        { clubs: leagueClubs, league },
      );
    const champRow = table[0];
    if (champRow) {
      const champClub = clubById.get(champRow.clubId);
      const isUser = userClubId && champRow.clubId === userClubId;
      awards.push({
        id: `award-${seasonYear}-${league.id}-mots`,
        seasonYear,
        competitionId: league.id,
        competitionName: league.name,
        awardType: 'MANAGER_OF_THE_SEASON',
        winnerId: isUser ? 'user-manager' : `mgr-${champRow.clubId}`,
        winnerName: isUser ? 'Club Manager' : `${champClub?.shortName ?? 'Champion'} Manager`,
        clubId: champRow.clubId,
        clubName: champClub?.name ?? champRow.clubId,
        statLine: `1st place — ${champRow.points} pts (${champRow.won}W-${champRow.drawn}D-${champRow.lost}L)`,
      });
    }
  }

  // Continental Awards across all Top-5 Tier 1 players
  const activeEuroPool = allTier1Players.filter((p) => p.seasonStats.appearances > 0);
  const euroPool = activeEuroPool.length > 0 ? activeEuroPool : allTier1Players;
  const qualifiedEuro = euroPool.filter((p) => p.seasonStats.appearances >= 10);
  const bestPool = qualifiedEuro.length >= 11 ? qualifiedEuro : euroPool;

  const euroPoty = pickBestPlayer(
    bestPool,
    (a, b) => playerPerformanceScore(b) - playerPerformanceScore(a) || a.id.localeCompare(b.id),
  );
  if (euroPoty) {
    const club = clubById.get(euroPoty.clubId);
    awards.push({
      id: `award-${seasonYear}-europe-poty`,
      seasonYear,
      competitionId: 'europe',
      competitionName: 'European Football',
      awardType: 'EUROPEAN_PLAYER_OF_THE_YEAR',
      winnerId: euroPoty.id,
      winnerName: euroPoty.name,
      clubId: euroPoty.clubId,
      clubName: club?.name ?? euroPoty.clubId,
      statLine: formatPlayerStatLine(euroPoty),
    });
  }

  // European Best XI: 1 GK, 4 DEF, 3 MID, 3 ATT
  const sortByScore = (list: Player[]): Player[] =>
    [...list].sort(
      (a, b) => playerPerformanceScore(b) - playerPerformanceScore(a) || a.id.localeCompare(b.id),
    );

  const selectedIds = new Set<string>();
  const pickQuota = (filterFn: (p: Player) => boolean, count: number): Player[] => {
    const primary = sortByScore(bestPool.filter((p) => !selectedIds.has(p.id) && filterFn(p))).slice(
      0,
      count,
    );
    for (const p of primary) selectedIds.add(p.id);
    if (primary.length < count) {
      const fallback = sortByScore(
        allTier1Players.filter((p) => !selectedIds.has(p.id) && filterFn(p)),
      ).slice(0, count - primary.length);
      for (const p of fallback) selectedIds.add(p.id);
      return [...primary, ...fallback];
    }
    return primary;
  };

  const bestXi: Player[] = [
    ...pickQuota((p) => p.primaryPosition === 'GK', 1),
    ...pickQuota((p) => isDefender(p.primaryPosition), 4),
    ...pickQuota((p) => isMidfielder(p.primaryPosition), 3),
    ...pickQuota((p) => isAttacker(p.primaryPosition), 3),
  ];

  // Fill any missing slots if synthetic world has unusual positions
  if (bestXi.length < 11) {
    const extras = sortByScore(allTier1Players.filter((p) => !selectedIds.has(p.id))).slice(
      0,
      11 - bestXi.length,
    );
    bestXi.push(...extras);
  }

  bestXi.forEach((p, idx) => {
    const club = clubById.get(p.clubId);
    awards.push({
      id: `award-${seasonYear}-europe-bestxi-${String(idx + 1).padStart(2, '0')}`,
      seasonYear,
      competitionId: 'europe',
      competitionName: 'European Football',
      awardType: 'EUROPEAN_BEST_XI',
      winnerId: p.id,
      winnerName: p.name,
      clubId: p.clubId,
      clubName: club?.name ?? p.clubId,
      statLine: `${p.primaryPosition} — ${formatPlayerStatLine(p)}`,
    });
  });

  return awards;
}

/**
 * Computes the career Hall of Fame summary from `managerState`, `managerHistory`,
 * `trophies`, `awardsHistory`, and `transferHistory`.
 */
export function computeHallOfFame(
  world: WorldSnapshot,
  managerName = 'Club Manager',
): HallOfFameSummary {
  const career = world.managerState?.careerRecord;
  const totalMatches = career?.played ?? 0;
  const totalWins = career?.won ?? 0;
  const totalDraws = career?.drawn ?? 0;
  const totalLosses = career?.lost ?? 0;

  const winRatePct =
    totalMatches > 0 ? Math.round((totalWins / totalMatches) * 1000) / 10 : 0;
  const pointsPerGame =
    totalMatches > 0
      ? Math.round(((totalWins * 3 + totalDraws) / totalMatches) * 100) / 100
      : 0;

  const trophies = [...(world.trophies ?? [])].sort(
    (a, b) => b.seasonYear - a.seasonYear || b.date.localeCompare(a.date),
  );
  const recentAwards = [...(world.awardsHistory ?? [])]
    .sort((a, b) => b.seasonYear - a.seasonYear || a.id.localeCompare(b.id))
    .slice(0, 30);

  let biggestTransferIn: HallOfFameTransferHighlight | undefined;
  for (const tx of world.transferHistory ?? []) {
    if (tx.feeUsd <= 0) continue;
    if (!biggestTransferIn || tx.feeUsd > biggestTransferIn.feeUsd) {
      biggestTransferIn = {
        playerName: tx.playerName,
        fromClubName: tx.fromClubName,
        toClubName: tx.toClubName,
        feeUsd: tx.feeUsd,
        date: tx.date,
      };
    }
  }

  const managerTrophies = trophies.filter((t) => t.managerName === managerName);
  const managerAwards = (world.awardsHistory ?? []).filter(
    (a) => a.winnerId === 'user-manager' || a.winnerName === managerName,
  );

  return {
    managerName,
    totalMatches,
    totalWins,
    totalDraws,
    totalLosses,
    winRatePct,
    pointsPerGame,
    trophiesWon: managerTrophies.length > 0 ? managerTrophies.length : trophies.length,
    awardsWon: managerAwards.length > 0 ? managerAwards.length : (world.awardsHistory ?? []).length,
    biggestTransferIn,
    trophies,
    recentAwards,
  };
}
