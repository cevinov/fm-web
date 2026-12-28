import type { SeededRng } from '../prng.js';
import type {
  Club,
  InboxMessage,
  Player,
  WorldSnapshot,
} from '../types/domain.js';
import type { MatchCupOutcome, MatchEvent, MatchReport } from '../types/match.js';
import type { CupTie } from '../types/m5.js';
import {
  buildSquadByClubMap,
  creditCompetitionPrizeMoney,
  getMatchSquadForClub,
  simulateExtraTime,
  simulatePenaltyShootout,
} from './cup-match-helper.js';
import { advanceCupRound, getCupRoundPrizeUsd } from './cups.js';
import {
  computeEuropeanStandings,
  getEuroPrizeMoney,
  LEAGUE_PHASE_ROUNDS,
  maybeAdvanceEuropeanPhase,
  ROUND_FINAL,
} from './europe.js';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

interface DeciderResolution {
  extraTime: boolean;
  etHomeGoals?: number;
  etAwayGoals?: number;
  penHomeGoals?: number;
  penAwayGoals?: number;
  winnerClubId: string;
}

function resolveDeciderFromAggregate(
  homeClub: Club,
  awayClub: Club,
  homeSquad: readonly Player[],
  awaySquad: readonly Player[],
  aggHome: number,
  aggAway: number,
  rng: SeededRng,
): DeciderResolution {
  if (aggHome > aggAway) {
    return { extraTime: false, winnerClubId: homeClub.id };
  }
  if (aggAway > aggHome) {
    return { extraTime: false, winnerClubId: awayClub.id };
  }

  // Tied -> Extra Time
  const et = simulateExtraTime(homeClub, awayClub, rng.fork(701));
  const afterEtHome = aggHome + et.etHomeGoals;
  const afterEtAway = aggAway + et.etAwayGoals;

  if (afterEtHome > afterEtAway) {
    return {
      extraTime: true,
      etHomeGoals: et.etHomeGoals,
      etAwayGoals: et.etAwayGoals,
      winnerClubId: homeClub.id,
    };
  }
  if (afterEtAway > afterEtHome) {
    return {
      extraTime: true,
      etHomeGoals: et.etHomeGoals,
      etAwayGoals: et.etAwayGoals,
      winnerClubId: awayClub.id,
    };
  }

  // Still tied -> Penalty Shootout
  const pens = simulatePenaltyShootout(homeSquad, awaySquad, rng.fork(702));
  return {
    extraTime: true,
    etHomeGoals: et.etHomeGoals,
    etAwayGoals: et.etAwayGoals,
    penHomeGoals: pens.penHomeGoals,
    penAwayGoals: pens.penAwayGoals,
    winnerClubId: pens.homeWon ? homeClub.id : awayClub.id,
  };
}

function mergeInboxUnique(
  world: WorldSnapshot,
  incoming: InboxMessage[],
  collector: InboxMessage[],
): void {
  if (incoming.length === 0) return;
  const worldIds = new Set(world.inbox.map((m) => m.id));
  const collectorIds = new Set(collector.map((m) => m.id));
  const toPrepend: InboxMessage[] = [];

  for (const msg of incoming) {
    if (!collectorIds.has(msg.id)) {
      collectorIds.add(msg.id);
      collector.push(msg);
    }
    if (!worldIds.has(msg.id)) {
      worldIds.add(msg.id);
      toPrepend.push(msg);
    }
  }
  if (toPrepend.length > 0) {
    world.inbox = [...toPrepend, ...world.inbox];
  }
}

/**
 * Pure helper applying a completed live 2D/3D `MatchReport` onto a Domestic Cup or
 * European `CupTie`, updating real players (skipping ephemeral `eph-*` IDs), resolving
 * Extra Time & Penalty Shootout on drawn deciders, crediting prize money, advancing
 * brackets/standings, attaching `cupOutcome` + summary events, and persisting `matchReports[tieId]`.
 */
export function applyLiveCupOrEuroMatchReport(
  world: WorldSnapshot,
  tieId: string,
  report: MatchReport,
  userClubId: string,
  rng: SeededRng,
): {
  world: WorldSnapshot;
  report: MatchReport;
  tie: CupTie;
  inboxItems: InboxMessage[];
} {
  const clubMap = new Map<string, Club>();
  for (const c of world.clubs) {
    clubMap.set(c.id, {
      ...c,
      facilities: { ...c.facilities },
      staffSummary: { ...c.staffSummary },
      rivalClubIds: c.rivalClubIds ? [...c.rivalClubIds] : undefined,
    });
  }

  const playerMap = new Map<string, Player>();
  const squadByClub = new Map<string, Player[]>();
  for (const p of world.players) {
    const copy: Player = {
      ...p,
      seasonStats: { ...p.seasonStats },
      recentRatings: p.recentRatings ? [...p.recentRatings] : [],
      loanInfo: p.loanInfo ? { ...p.loanInfo } : p.loanInfo,
    };
    playerMap.set(copy.id, copy);
    const list = squadByClub.get(copy.clubId) ?? [];
    list.push(copy);
    squadByClub.set(copy.clubId, list);
  }

  const nextWorld: WorldSnapshot = {
    ...world,
    clubs: Array.from(clubMap.values()),
    players: Array.from(playerMap.values()),
    cupCompetitions: (world.cupCompetitions ?? []).map((c) => ({ ...c })),
    cupTies: (world.cupTies ?? []).map((t) => ({ ...t })),
    europeanStandings: (world.europeanStandings ?? []).map((r) => ({ ...r })),
    trophies: (world.trophies ?? []).map((t) => ({ ...t })),
    financeLedger: (world.financeLedger ?? []).map((f) => ({ ...f })),
    matchReports: { ...(world.matchReports ?? {}) },
    inbox: world.inbox.map((m) => ({ ...m })),
  };

  const tie = nextWorld.cupTies!.find((t) => t.id === tieId);
  if (!tie) {
    throw new Error(`Cup or European tie not found: ${tieId}`);
  }

  if (tie.status === 'PLAYED') {
    return {
      world: nextWorld,
      report: nextWorld.matchReports![tieId] ?? report,
      tie,
      inboxItems: [],
    };
  }

  const homeClub = clubMap.get(tie.homeClubId);
  const awayClub = clubMap.get(tie.awayClubId);
  if (!homeClub || !awayClub) {
    throw new Error(`Clubs not found for tie ${tieId}: ${tie.homeClubId} vs ${tie.awayClubId}`);
  }

  const comp = nextWorld.cupCompetitions!.find((c) => c.id === tie.competitionId);
  const compName =
    comp?.name ??
    (tie.kind === 'DOMESTIC_CUP' ? 'Domestic Cup' : 'European Competition');

  const liveSquadMap = buildSquadByClubMap(nextWorld.players);
  const homeMatchSquad = getMatchSquadForClub(homeClub, nextWorld.seasonYear, liveSquadMap).squad;
  const awayMatchSquad = getMatchSquadForClub(awayClub, nextWorld.seasonYear, liveSquadMap).squad;

  const inboxItems: InboxMessage[] = [];
  const advanceInbox: InboxMessage[] = [];

  // 1. Resolve tie outcome, prize money, standings & bracket progression across all 4 categories
  if (tie.kind === 'DOMESTIC_CUP') {
    const totalRounds = comp?.totalRounds ?? 6;
    const isFinal = tie.roundNumber >= totalRounds;
    const decider = resolveDeciderFromAggregate(
      homeClub,
      awayClub,
      homeMatchSquad,
      awayMatchSquad,
      report.homeGoals,
      report.awayGoals,
      rng,
    );

    const winnerClubId = decider.winnerClubId;
    const loserClubId = winnerClubId === homeClub.id ? awayClub.id : homeClub.id;
    const { winnerPrizeUsd, runnerUpPrizeUsd } = getCupRoundPrizeUsd(
      tie.roundNumber,
      totalRounds,
    );

    tie.status = 'PLAYED';
    tie.homeGoals = report.homeGoals;
    tie.awayGoals = report.awayGoals;
    tie.extraTime = decider.extraTime;
    if (decider.etHomeGoals !== undefined) tie.etHomeGoals = decider.etHomeGoals;
    if (decider.etAwayGoals !== undefined) tie.etAwayGoals = decider.etAwayGoals;
    if (decider.penHomeGoals !== undefined) tie.penHomeGoals = decider.penHomeGoals;
    if (decider.penAwayGoals !== undefined) tie.penAwayGoals = decider.penAwayGoals;
    tie.winnerClubId = winnerClubId;
    tie.prizeUsd = winnerPrizeUsd;

    creditCompetitionPrizeMoney(
      nextWorld,
      winnerClubId,
      winnerPrizeUsd,
      tie.date,
      `${compName} ${tie.roundName} ${isFinal ? 'Winner' : 'Progression'} Prize`,
      `fin-cup-prize-${tie.id}-win`,
    );
    if (runnerUpPrizeUsd > 0) {
      creditCompetitionPrizeMoney(
        nextWorld,
        loserClubId,
        runnerUpPrizeUsd,
        tie.date,
        `${compName} Final Runner-Up Prize`,
        `fin-cup-prize-${tie.id}-ru`,
      );
    }

    const adv = advanceCupRound(
      nextWorld,
      tie.competitionId,
      nextWorld.currentDate,
      rng.fork(5000),
      userClubId,
    );
    advanceInbox.push(...adv.inboxItems);
  } else if (tie.roundNumber <= LEAGUE_PHASE_ROUNDS) {
    // European League Phase (90', draws allowed)
    const prizes = getEuroPrizeMoney(tie.kind, tie.roundNumber);
    tie.status = 'PLAYED';
    tie.homeGoals = report.homeGoals;
    tie.awayGoals = report.awayGoals;
    tie.extraTime = false;
    tie.winnerClubId =
      report.homeGoals > report.awayGoals
        ? homeClub.id
        : report.awayGoals > report.homeGoals
          ? awayClub.id
          : undefined;

    if (report.homeGoals > report.awayGoals) {
      tie.prizeUsd = prizes.winUsd;
      creditCompetitionPrizeMoney(
        nextWorld,
        homeClub.id,
        prizes.winUsd,
        tie.date,
        `${compName} League Phase Win Bonus`,
        `fin-euro-${tie.id}-h`,
      );
    } else if (report.awayGoals > report.homeGoals) {
      tie.prizeUsd = prizes.winUsd;
      creditCompetitionPrizeMoney(
        nextWorld,
        awayClub.id,
        prizes.winUsd,
        tie.date,
        `${compName} League Phase Win Bonus`,
        `fin-euro-${tie.id}-a`,
      );
    } else {
      tie.prizeUsd = prizes.drawUsd;
      creditCompetitionPrizeMoney(
        nextWorld,
        homeClub.id,
        prizes.drawUsd,
        tie.date,
        `${compName} League Phase Draw Bonus`,
        `fin-euro-${tie.id}-hd`,
      );
      creditCompetitionPrizeMoney(
        nextWorld,
        awayClub.id,
        prizes.drawUsd,
        tie.date,
        `${compName} League Phase Draw Bonus`,
        `fin-euro-${tie.id}-ad`,
      );
    }

    if (comp && tie.roundNumber > comp.currentRound) {
      comp.currentRound = tie.roundNumber;
    }

    const compSeason = comp?.seasonYear ?? tie.seasonYear;
    const existingRows = nextWorld.europeanStandings!.filter(
      (r) => r.competitionId === tie.competitionId && r.seasonYear === compSeason,
    );
    const clubIds =
      existingRows.length > 0
        ? existingRows.map((r) => r.clubId)
        : Array.from(
            new Set(
              nextWorld
                .cupTies!.filter(
                  (t) => t.competitionId === tie.competitionId && t.roundNumber <= LEAGUE_PHASE_ROUNDS,
                )
                .flatMap((t) => [t.homeClubId, t.awayClubId]),
            ),
          );
    const updatedRows = computeEuropeanStandings(
      tie.competitionId,
      compSeason,
      clubIds,
      nextWorld.cupTies!,
    );
    const otherRows = nextWorld.europeanStandings!.filter(
      (r) => !(r.competitionId === tie.competitionId && r.seasonYear === compSeason),
    );
    nextWorld.europeanStandings = [...otherRows, ...updatedRows];

    if (comp) {
      const adv = maybeAdvanceEuropeanPhase(
        nextWorld,
        comp,
        nextWorld.currentDate,
        rng.fork(7000),
        userClubId,
      );
      advanceInbox.push(...adv.inboxItems);
    }
  } else if (tie.roundNumber < ROUND_FINAL && tie.leg === 1) {
    // European Knockout Leg 1 (90', no ET/pens)
    tie.status = 'PLAYED';
    tie.homeGoals = report.homeGoals;
    tie.awayGoals = report.awayGoals;
    tie.extraTime = false;
  } else if (tie.roundNumber === ROUND_FINAL) {
    // European Final (single-leg neutral venue decider with ET & penalties)
    const prizes = getEuroPrizeMoney(tie.kind, tie.roundNumber);
    const decider = resolveDeciderFromAggregate(
      homeClub,
      awayClub,
      homeMatchSquad,
      awayMatchSquad,
      report.homeGoals,
      report.awayGoals,
      rng,
    );
    const winnerId = decider.winnerClubId;
    const runnerUpId = winnerId === homeClub.id ? awayClub.id : homeClub.id;

    tie.status = 'PLAYED';
    tie.homeGoals = report.homeGoals;
    tie.awayGoals = report.awayGoals;
    tie.extraTime = decider.extraTime;
    if (decider.etHomeGoals !== undefined) tie.etHomeGoals = decider.etHomeGoals;
    if (decider.etAwayGoals !== undefined) tie.etAwayGoals = decider.etAwayGoals;
    if (decider.penHomeGoals !== undefined) tie.penHomeGoals = decider.penHomeGoals;
    if (decider.penAwayGoals !== undefined) tie.penAwayGoals = decider.penAwayGoals;
    tie.winnerClubId = winnerId;
    tie.prizeUsd = prizes.progressionUsd;

    creditCompetitionPrizeMoney(
      nextWorld,
      winnerId,
      prizes.progressionUsd,
      tie.date,
      `${compName} Final Winner Prize`,
      `fin-euro-final-${tie.id}-w`,
    );
    creditCompetitionPrizeMoney(
      nextWorld,
      runnerUpId,
      prizes.runnerUpUsd,
      tie.date,
      `${compName} Final Runner-Up Prize`,
      `fin-euro-final-${tie.id}-r`,
    );

    if (comp) {
      const adv = maybeAdvanceEuropeanPhase(
        nextWorld,
        comp,
        nextWorld.currentDate,
        rng.fork(7000),
        userClubId,
      );
      advanceInbox.push(...adv.inboxItems);
    }
  } else {
    // European Knockout Leg 2 (aggregate decider with ET & penalties)
    const prizes = getEuroPrizeMoney(tie.kind, tie.roundNumber);
    const leg1 = nextWorld.cupTies!.find(
      (t) =>
        t.competitionId === tie.competitionId &&
        t.roundNumber === tie.roundNumber &&
        t.leg === 1 &&
        t.homeClubId === tie.awayClubId &&
        t.awayClubId === tie.homeClubId,
    );
    const aggOffsetHome = leg1?.awayGoals ?? 0;
    const aggOffsetAway = leg1?.homeGoals ?? 0;

    const decider = resolveDeciderFromAggregate(
      homeClub,
      awayClub,
      homeMatchSquad,
      awayMatchSquad,
      aggOffsetHome + report.homeGoals,
      aggOffsetAway + report.awayGoals,
      rng,
    );

    const winnerId = decider.winnerClubId;
    tie.status = 'PLAYED';
    tie.homeGoals = report.homeGoals;
    tie.awayGoals = report.awayGoals;
    tie.extraTime = decider.extraTime;
    if (decider.etHomeGoals !== undefined) tie.etHomeGoals = decider.etHomeGoals;
    if (decider.etAwayGoals !== undefined) tie.etAwayGoals = decider.etAwayGoals;
    if (decider.penHomeGoals !== undefined) tie.penHomeGoals = decider.penHomeGoals;
    if (decider.penAwayGoals !== undefined) tie.penAwayGoals = decider.penAwayGoals;
    tie.winnerClubId = winnerId;
    tie.prizeUsd = prizes.progressionUsd;
    if (leg1) {
      leg1.winnerClubId = winnerId;
    }

    creditCompetitionPrizeMoney(
      nextWorld,
      winnerId,
      prizes.progressionUsd,
      tie.date,
      `${compName} ${tie.roundName} Progression Prize`,
      `fin-euro-ko-${tie.id}-w`,
    );

    if (comp) {
      const adv = maybeAdvanceEuropeanPhase(
        nextWorld,
        comp,
        nextWorld.currentDate,
        rng.fork(7000),
        userClubId,
      );
      advanceInbox.push(...adv.inboxItems);
    }
  }

  // 2. Apply player fatigue/condition/sharpness/morale/form/injuries/cards to REAL players only
  const homeWon = tie.extraTime
    ? tie.winnerClubId === homeClub.id
    : report.homeGoals > report.awayGoals;
  const awayWon = tie.extraTime
    ? tie.winnerClubId === awayClub.id
    : report.awayGoals > report.homeGoals;
  const isDraw = !homeWon && !awayWon;

  const participantIds = new Set<string>([
    ...Object.keys(report.playerRatings),
    ...Object.keys(report.playerStats ?? {}),
  ]);

  // Tick down active suspensions for real non-participating players of both clubs
  for (const clubId of [tie.homeClubId, tie.awayClubId]) {
    const clubSquad = squadByClub.get(clubId) ?? [];
    for (const member of clubSquad) {
      const cur = playerMap.get(member.id);
      if (cur && cur.suspendedMatches > 0 && !participantIds.has(cur.id)) {
        cur.suspendedMatches = Math.max(0, cur.suspendedMatches - 1);
      }
    }
  }

  for (const playerId of participantIds) {
    const p = playerMap.get(playerId);
    if (!p) continue; // Cleanly ignores ephemeral `eph-*` outer-world IDs

    const summary = report.playerStats?.[playerId];
    const rating = summary?.rating ?? report.playerRatings[playerId] ?? 6.5;
    const baseFatigueDrop = report.fatigueDelta[playerId] ?? 0;
    const fatigueDrop = tie.extraTime ? round1(baseFatigueDrop * 1.2) : baseFatigueDrop;

    p.condition = clamp(round1(p.condition - fatigueDrop), 15, 100);
    p.fatigue = clamp(round1(p.fatigue + fatigueDrop * 0.45), 0, 100);
    const minutes = (summary?.minutes ?? 90) + (tie.extraTime ? 30 : 0);
    p.sharpness = clamp(round1(p.sharpness + Math.min(8, (minutes / 90) * 6)), 0, 100);

    const prevApps = p.seasonStats.appearances;
    const nextApps = prevApps + 1;
    const nextAvg =
      nextApps > 0
        ? round2((p.seasonStats.avgRating * prevApps + rating) / nextApps)
        : rating;

    p.seasonStats = {
      appearances: nextApps,
      minutes: p.seasonStats.minutes + minutes,
      goals: p.seasonStats.goals + (summary?.goals ?? 0),
      assists: p.seasonStats.assists + (summary?.assists ?? 0),
      yellowCards: p.seasonStats.yellowCards + (summary?.yellowCards ?? 0),
      redCards: p.seasonStats.redCards + (summary?.redCards ?? 0),
      avgRating: nextAvg,
    };

    const recent = [...(p.recentRatings ?? []), rating].slice(-5);
    p.recentRatings = recent;
    p.form = clamp(
      round2(recent.reduce((sum, r) => sum + r, 0) / recent.length),
      4.0,
      10.0,
    );

    const isHome = p.clubId === tie.homeClubId;
    const teamWon = isHome ? homeWon : awayWon;
    const resultMorale = teamWon ? 4.5 : isDraw ? 0.5 : -4.0;
    const ratingMorale = (rating - 6.7) * 2.2;
    p.morale = clamp(Math.round(p.morale + resultMorale + ratingMorale), 10, 100);

    if ((summary?.redCards ?? 0) > 0) {
      p.suspendedMatches += 1;
    }
  }

  const injuryInbox: InboxMessage[] = [];
  for (const inj of report.injuries) {
    const p = playerMap.get(inj.playerId);
    if (!p) continue;
    p.injuryDaysRemaining = Math.max(p.injuryDaysRemaining, inj.days);
    p.injuryType = inj.type;
    p.knockSeverity = 2;

    if (p.clubId === userClubId) {
      injuryInbox.push({
        id: `inbox-inj-${tie.id}-${p.id}`,
        date: nextWorld.currentDate,
        category: 'INJURY',
        subject: `Injury Update: ${p.shortName}`,
        body: `${p.name} suffered a ${inj.type} during the match and is expected to miss around ${inj.days} days.`,
        sender: 'Head Physio',
        read: false,
        relatedFixtureId: tie.id,
        relatedClubId: p.clubId,
        relatedPlayerId: p.id,
      });
    }
  }

  for (const [club, won] of [
    [homeClub, homeWon],
    [awayClub, awayWon],
  ] as const) {
    const current = club.tacticalCohesion ?? 72;
    club.tacticalCohesion = clamp(round1(current + (won ? 0.25 : isDraw ? 0.12 : 0.04)), 20, 100);
  }

  // 3. Enrich report with cupOutcome and readable ET / Penalty Shootout summary events
  const events: MatchEvent[] = report.events.map((e) => ({ ...e }));
  const winnerClub = tie.winnerClubId ? clubMap.get(tie.winnerClubId) : undefined;
  const winnerLabel = winnerClub?.name ?? tie.winnerClubId ?? 'Winner';

  if (tie.extraTime) {
    const lastTick = events.length > 0 ? events[events.length - 1].tick : 5400;
    const etHome = tie.etHomeGoals ?? 0;
    const etAway = tie.etAwayGoals ?? 0;
    const totalHome = report.homeGoals + etHome;
    const totalAway = report.awayGoals + etAway;

    events.push({
      id: `${tie.id}-et-summary`,
      minute: 120,
      tick: lastTick + 10,
      side: etHome > etAway ? 'home' : etAway > etHome ? 'away' : 'neutral',
      type: 'FULL_TIME',
      highlightLevel: 'key',
      text:
        tie.penHomeGoals !== undefined
          ? `After Extra Time (120'): ${homeClub.shortName} ${totalHome}-${totalAway} ${awayClub.shortName} (ET: ${etHome}-${etAway}). Heading to a penalty shootout!`
          : `After Extra Time (120'): ${homeClub.shortName} ${totalHome}-${totalAway} ${awayClub.shortName} (ET: ${etHome}-${etAway}) — ${winnerLabel} win after extra time!`,
    });

    if (tie.penHomeGoals !== undefined && tie.penAwayGoals !== undefined) {
      events.push({
        id: `${tie.id}-pen-summary`,
        minute: 120,
        tick: lastTick + 20,
        side: tie.penHomeGoals > tie.penAwayGoals ? 'home' : 'away',
        type: 'FULL_TIME',
        highlightLevel: 'key',
        text: `Penalty Shootout: ${homeClub.shortName} ${tie.penHomeGoals}-${tie.penAwayGoals} ${awayClub.shortName} — ${winnerLabel} triumph on penalties!`,
      });
    }
  }

  const cupOutcome: MatchCupOutcome = {
    competitionId: tie.competitionId,
    competitionName: compName,
    kind: tie.kind,
    roundName: tie.roundName,
    leg: tie.leg,
    extraTime: Boolean(tie.extraTime),
    ...(tie.etHomeGoals !== undefined ? { etHomeGoals: tie.etHomeGoals } : {}),
    ...(tie.etAwayGoals !== undefined ? { etAwayGoals: tie.etAwayGoals } : {}),
    ...(tie.penHomeGoals !== undefined ? { penHomeGoals: tie.penHomeGoals } : {}),
    ...(tie.penAwayGoals !== undefined ? { penAwayGoals: tie.penAwayGoals } : {}),
    ...(tie.winnerClubId ? { winnerClubId: tie.winnerClubId } : {}),
  };

  const enrichedReport: MatchReport = {
    ...report,
    events,
    cupOutcome,
  };
  nextWorld.matchReports![tieId] = enrichedReport;

  // 4. Record post-match inbox result message (deduped by ID)
  const resultInbox: InboxMessage[] = [];
  if (tie.homeClubId === userClubId || tie.awayClubId === userClubId) {
    const penText =
      tie.penHomeGoals !== undefined
        ? ` (${tie.penHomeGoals}-${tie.penAwayGoals} pens)`
        : tie.extraTime
          ? ` (a.e.t. ${(tie.homeGoals ?? 0) + (tie.etHomeGoals ?? 0)}-${(tie.awayGoals ?? 0) + (tie.etAwayGoals ?? 0)})`
          : '';

    if (tie.kind === 'DOMESTIC_CUP') {
      const userWon = tie.winnerClubId === userClubId;
      resultInbox.push({
        id: `inbox-cup-res-${tie.id}`,
        date: nextWorld.currentDate,
        category: 'MATCH',
        subject: `${compName} ${tie.roundName}: ${homeClub.shortName} ${tie.homeGoals}-${tie.awayGoals} ${awayClub.shortName}${penText}`,
        body: userWon
          ? `Victory in the ${compName} ${tie.roundName}! Your club advances to the next round and earned $${Math.round((tie.prizeUsd ?? 0) / 1000).toLocaleString('en-US')}K in prize money.`
          : `Your club has been eliminated from the ${compName} in the ${tie.roundName}.`,
        sender: 'Assistant Manager',
        read: false,
        relatedFixtureId: tie.id,
        relatedClubId: userClubId,
      });
    } else {
      const legSuffix =
        tie.roundNumber > LEAGUE_PHASE_ROUNDS && tie.roundNumber < ROUND_FINAL
          ? `, Leg ${tie.leg}`
          : '';
      resultInbox.push({
        id: `inbox-euro-res-${tie.id}`,
        date: nextWorld.currentDate,
        category: 'MATCH',
        subject: `${compName} ${tie.roundName}: ${homeClub.shortName} ${tie.homeGoals}-${tie.awayGoals} ${awayClub.shortName}${penText}`,
        body: `European result recorded (${tie.roundName}${legSuffix}): ${homeClub.name} ${tie.homeGoals}-${tie.awayGoals} ${awayClub.name}${penText}.`,
        sender: 'Assistant Manager',
        read: false,
        relatedFixtureId: tie.id,
        relatedClubId: userClubId,
      });
    }
  }

  mergeInboxUnique(nextWorld, [...injuryInbox, ...resultInbox, ...advanceInbox], inboxItems);

  return {
    world: nextWorld,
    report: enrichedReport,
    tie,
    inboxItems,
  };
}
