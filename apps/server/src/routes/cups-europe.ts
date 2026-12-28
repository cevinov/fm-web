import type { FastifyInstance } from 'fastify';
import {
  FREE_AGENT_CLUB_ID,
  buildMatchAnalytics,
  computeHallOfFame,
  type Club,
  type CupCompetition,
  type CupTie,
  type EuropeanStandingRow,
  type Nation,
  type Player,
  type TrophyRecord,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot } from '../db/save-db.js';
import { saveDbExists } from '../db/save-queries.js';

export interface EnrichedCupCompetition extends CupCompetition {
  nationName?: string;
  nationCode?: string;
  winnerClubName?: string;
  winnerShortName?: string;
  winnerPrimaryColor?: string;
  runnerUpClubName?: string;
  runnerUpShortName?: string;
  runnerUpPrimaryColor?: string;
}

export interface EnrichedCupTie extends CupTie {
  homeClubName: string;
  homeShortName: string;
  homePrimaryColor: string;
  homeSecondaryColor: string;
  awayClubName: string;
  awayShortName: string;
  awayPrimaryColor: string;
  awaySecondaryColor: string;
  winnerClubName?: string;
}

export interface EnrichedEuropeanRow extends EuropeanStandingRow {
  position: number;
  clubName: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  leagueId: string;
  nationId: string;
  isOuterWorld: boolean;
}

export interface EnrichedTrophyRecord extends TrophyRecord {
  clubName: string;
  clubShortName: string;
  primaryColor: string;
  secondaryColor: string;
}

export interface EnrichedTopCappedPlayer {
  playerId: string;
  caps: number;
  goals: number;
  lastCalledUpDate?: string;
  playerName: string;
  shortName: string;
  nationality: string;
  primaryPosition: string;
  age: number;
  clubId: string;
  clubName: string;
  clubShortName: string;
  primaryColor: string;
}

function enrichCompetition(
  comp: CupCompetition,
  clubMap: Map<string, Club>,
  nationMap: Map<string, Nation>,
): EnrichedCupCompetition {
  const nation = comp.nationId ? nationMap.get(comp.nationId) : undefined;
  const winner = comp.winnerClubId ? clubMap.get(comp.winnerClubId) : undefined;
  const runnerUp = comp.runnerUpClubId ? clubMap.get(comp.runnerUpClubId) : undefined;
  return {
    ...comp,
    ...(nation ? { nationName: nation.name, nationCode: nation.code } : {}),
    ...(winner
      ? {
          winnerClubName: winner.name,
          winnerShortName: winner.shortName,
          winnerPrimaryColor: winner.primaryColor,
        }
      : {}),
    ...(runnerUp
      ? {
          runnerUpClubName: runnerUp.name,
          runnerUpShortName: runnerUp.shortName,
          runnerUpPrimaryColor: runnerUp.primaryColor,
        }
      : {}),
  };
}

function enrichTie(tie: CupTie, clubMap: Map<string, Club>): EnrichedCupTie {
  const home = clubMap.get(tie.homeClubId);
  const away = clubMap.get(tie.awayClubId);
  const winner = tie.winnerClubId ? clubMap.get(tie.winnerClubId) : undefined;
  return {
    ...tie,
    homeClubName: home?.name ?? tie.homeClubId,
    homeShortName: home?.shortName ?? tie.homeClubId.slice(0, 3).toUpperCase(),
    homePrimaryColor: home?.primaryColor ?? '#3b82f6',
    homeSecondaryColor: home?.secondaryColor ?? '#1e293b',
    awayClubName: away?.name ?? tie.awayClubId,
    awayShortName: away?.shortName ?? tie.awayClubId.slice(0, 3).toUpperCase(),
    awayPrimaryColor: away?.primaryColor ?? '#64748b',
    awaySecondaryColor: away?.secondaryColor ?? '#0f172a',
    ...(winner ? { winnerClubName: winner.name } : {}),
  };
}

function buildClubSummary(club: Club | undefined, fallbackId: string) {
  return {
    id: club?.id ?? fallbackId,
    name: club?.name ?? fallbackId,
    shortName: club?.shortName ?? fallbackId.slice(0, 3).toUpperCase(),
    primaryColor: club?.primaryColor ?? '#3b82f6',
    secondaryColor: club?.secondaryColor ?? '#1e293b',
    leagueId: club?.leagueId ?? '',
  };
}

/**
 * Registers Milestone 5 Domestic Cups, European Competitions, Seasonal Awards / Hall of Fame,
 * and Post-Match Analytics REST routes.
 */
export function registerCupsEuropeRoutes(
  app: FastifyInstance,
  _metaDb: MetaDb,
  config: ServerConfig,
): void {
  app.get('/api/saves/:saveId/cups', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const clubMap = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));
    const nationMap = new Map<string, Nation>(world.nations.map((n) => [n.id, n]));

    const competitions = (world.cupCompetitions ?? [])
      .filter((c) => c.kind === 'DOMESTIC_CUP')
      .map((c) => enrichCompetition(c, clubMap, nationMap));

    const ties = (world.cupTies ?? [])
      .filter((t) => t.kind === 'DOMESTIC_CUP')
      .map((t) => enrichTie(t, clubMap))
      .sort(
        (a, b) =>
          a.roundNumber - b.roundNumber ||
          a.date.localeCompare(b.date) ||
          a.id.localeCompare(b.id),
      );

    return {
      seasonYear: world.seasonYear,
      userClubId: meta.userClubId,
      competitions,
      ties,
      nations: world.nations,
    };
  });

  app.get('/api/saves/:saveId/europe', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const clubMap = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));
    const nationMap = new Map<string, Nation>(world.nations.map((n) => [n.id, n]));

    const competitions = (world.cupCompetitions ?? [])
      .filter((c) => c.kind === 'CHAMPIONS_CUP' || c.kind === 'EUROPA_CUP')
      .map((c) => enrichCompetition(c, clubMap, nationMap));

    const standingsByComp: Record<string, EnrichedEuropeanRow[]> = {};
    const tiesByComp: Record<string, EnrichedCupTie[]> = {};

    for (const comp of competitions) {
      const rawRows = (world.europeanStandings ?? []).filter(
        (r) => r.competitionId === comp.id && r.seasonYear === comp.seasonYear,
      );
      const enrichedRows = rawRows
        .map((r) => {
          const club = clubMap.get(r.clubId);
          return {
            ...r,
            position: 0,
            clubName: club?.name ?? r.clubId,
            shortName: club?.shortName ?? r.clubId.slice(0, 3).toUpperCase(),
            primaryColor: club?.primaryColor ?? '#3b82f6',
            secondaryColor: club?.secondaryColor ?? '#1e293b',
            leagueId: club?.leagueId ?? '',
            nationId: club?.nationId ?? '',
            isOuterWorld: club?.isOuterWorld ?? false,
          };
        })
        .sort(
          (a, b) =>
            b.points - a.points ||
            b.goalDifference - a.goalDifference ||
            b.goalsFor - a.goalsFor ||
            a.clubName.localeCompare(b.clubName),
        );

      enrichedRows.forEach((row, idx) => {
        row.position = idx + 1;
      });
      standingsByComp[comp.id] = enrichedRows;

      tiesByComp[comp.id] = (world.cupTies ?? [])
        .filter((t) => t.competitionId === comp.id)
        .map((t) => enrichTie(t, clubMap))
        .sort(
          (a, b) =>
            a.roundNumber - b.roundNumber ||
            a.leg - b.leg ||
            a.date.localeCompare(b.date) ||
            a.id.localeCompare(b.id),
        );
    }

    return {
      seasonYear: world.seasonYear,
      userClubId: meta.userClubId,
      competitions,
      standingsByComp,
      tiesByComp,
    };
  });

  app.get('/api/saves/:saveId/awards', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const clubMap = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));
    const playerMap = new Map<string, Player>(world.players.map((p) => [p.id, p]));

    const awardsHistory = [...(world.awardsHistory ?? [])].sort(
      (a, b) => b.seasonYear - a.seasonYear || a.id.localeCompare(b.id),
    );

    const trophies: EnrichedTrophyRecord[] = [...(world.trophies ?? [])]
      .sort((a, b) => b.seasonYear - a.seasonYear || b.date.localeCompare(a.date))
      .map((tr) => {
        const club = clubMap.get(tr.clubId);
        return {
          ...tr,
          clubName: club?.name ?? tr.clubId,
          clubShortName: club?.shortName ?? tr.clubId.slice(0, 3).toUpperCase(),
          primaryColor: club?.primaryColor ?? '#3b82f6',
          secondaryColor: club?.secondaryColor ?? '#1e293b',
        };
      });

    const internationalTournaments = [...(world.internationalTournaments ?? [])].sort(
      (a, b) => b.seasonYear - a.seasonYear || b.date.localeCompare(a.date),
    );

    const hallOfFame = computeHallOfFame(world, meta.managerName);

    const topCappedPlayers: EnrichedTopCappedPlayer[] = [...(world.internationalStats ?? [])]
      .filter((s) => s.caps > 0)
      .sort((a, b) => b.caps - a.caps || b.goals - a.goals || a.playerId.localeCompare(b.playerId))
      .slice(0, 50)
      .map((st) => {
        const player = playerMap.get(st.playerId);
        const club = player ? clubMap.get(player.clubId) : undefined;
        return {
          playerId: st.playerId,
          caps: st.caps,
          goals: st.goals,
          ...(st.lastCalledUpDate ? { lastCalledUpDate: st.lastCalledUpDate } : {}),
          playerName: player?.name ?? st.playerId,
          shortName: player?.shortName ?? st.playerId,
          nationality: player?.nationality ?? 'Unknown',
          primaryPosition: player?.primaryPosition ?? 'MC',
          age: player?.age ?? 0,
          clubId: player?.clubId ?? '',
          clubName:
            player?.clubId === FREE_AGENT_CLUB_ID
              ? 'Free Agent'
              : (club?.name ?? player?.clubId ?? 'Unknown'),
          clubShortName:
            player?.clubId === FREE_AGENT_CLUB_ID
              ? 'FA'
              : (club?.shortName ?? (player?.clubId ?? 'UNK').slice(0, 3).toUpperCase()),
          primaryColor: club?.primaryColor ?? '#64748b',
        };
      });

    return {
      seasonYear: world.seasonYear,
      userClubId: meta.userClubId,
      awardsHistory,
      trophies,
      internationalTournaments,
      hallOfFame,
      topCappedPlayers,
    };
  });

  app.get('/api/saves/:saveId/matches/:fixtureId/analytics', async (req, reply) => {
    const { saveId, fixtureId } = req.params as { saveId: string; fixtureId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }
    if (!fixtureId || fixtureId.length > 128) {
      return reply.code(400).send({ error: 'Invalid fixture ID' });
    }

    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const report = world.matchReports?.[fixtureId];
    if (!report) {
      return reply.code(404).send({ error: 'Match report not found' });
    }

    const clubMap = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));
    const analytics = buildMatchAnalytics(report);

    const fixture = world.fixtures.find((f) => f.id === fixtureId);
    const cupTie = fixture ? undefined : (world.cupTies ?? []).find((t) => t.id === fixtureId);
    let competitionName: string | undefined;
    let roundName: string | undefined;
    let date: string | undefined;

    if (fixture) {
      const league = world.leagues.find((l) => l.id === fixture.leagueId);
      competitionName = league?.name ?? fixture.leagueId;
      roundName = `Matchday ${fixture.round}`;
      date = fixture.date;
    } else if (cupTie) {
      const comp = (world.cupCompetitions ?? []).find((c) => c.id === cupTie.competitionId);
      competitionName =
        report.cupOutcome?.competitionName ??
        comp?.name ??
        (cupTie.kind === 'DOMESTIC_CUP' ? 'Domestic Cup' : 'European Competition');
      roundName = report.cupOutcome?.roundName ?? cupTie.roundName;
      date = cupTie.date;
    }

    const cupOutcome = report.cupOutcome;

    return {
      fixtureId,
      report,
      analytics,
      homeClub: buildClubSummary(clubMap.get(report.homeClubId), report.homeClubId),
      awayClub: buildClubSummary(clubMap.get(report.awayClubId), report.awayClubId),
      ...(competitionName ? { competitionName } : {}),
      ...(roundName ? { roundName } : {}),
      ...(date ? { date } : {}),
      ...(cupOutcome ? { cupOutcome } : {}),
    };
  });
}
