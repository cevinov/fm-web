import type { SeededRng } from '../prng.js';
import { resolveBackgroundMatch } from '../match/ai-resolver.js';
import { processDomesticCupDay } from '../competitions/cups.js';
import { processEuropeanMatchday } from '../competitions/europe.js';
import type { Fixture, InboxMessage, WorldSnapshot } from '../types/domain.js';
import type {
  HolidayOptions,
  HolidayResult,
  HolidayStopReason,
} from '../types/m5.js';
import { advanceOneDay, applyMatchReportToWorld } from './day-tick.js';
import { resolveEligibleMatchTactic } from './standings.js';

function addUtcDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function getPendingIncomingOfferIds(world: WorldSnapshot, userClubId: string): Set<string> {
  const ids = new Set<string>();
  for (const offer of world.transferOffers ?? []) {
    if (
      offer.toClubId === userClubId &&
      (offer.status === 'NEGOTIATING' || offer.status === 'COUNTERED')
    ) {
      ids.add(offer.id);
    }
  }
  return ids;
}

function getCriticalInjuredPlayerIds(world: WorldSnapshot, userClubId: string): Set<string> {
  const ids = new Set<string>();
  for (const p of world.players) {
    if (p.clubId === userClubId && p.injuryDaysRemaining >= 14) {
      ids.add(p.id);
    }
  }
  return ids;
}

function autoResolveUserMatchesUpToDate(
  world: WorldSnapshot,
  userClubId: string,
  rng: SeededRng,
): {
  world: WorldSnapshot;
  played: number;
  won: number;
  drawn: number;
  lost: number;
} {
  let curWorld = world;
  let played = 0;
  let won = 0;
  let drawn = 0;
  let lost = 0;

  const dueUserFixtures: Fixture[] = curWorld.fixtures.filter(
    (f) =>
      f.status === 'SCHEDULED' &&
      f.date <= curWorld.currentDate &&
      (f.homeClubId === userClubId || f.awayClubId === userClubId),
  );

  for (let i = 0; i < dueUserFixtures.length; i++) {
    const fix = dueUserFixtures[i];
    const homeClub = curWorld.clubs.find((c) => c.id === fix.homeClubId);
    const awayClub = curWorld.clubs.find((c) => c.id === fix.awayClubId);
    if (!homeClub || !awayClub) continue;

    const homeSquad = curWorld.players.filter((p) => p.clubId === homeClub.id);
    const awaySquad = curWorld.players.filter((p) => p.clubId === awayClub.id);
    const homeTactic = resolveEligibleMatchTactic(homeClub, homeSquad, curWorld.tactics);
    const awayTactic = resolveEligibleMatchTactic(awayClub, awaySquad, curWorld.tactics);

    const report = resolveBackgroundMatch({
      fixtureId: fix.id,
      seed: rng.fork(900 + i).int(1, 0x7fffffff),
      homeClub,
      awayClub,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
      isDerby: fix.isDerby,
    });

    const applied = applyMatchReportToWorld(curWorld, fix.id, report, userClubId);
    curWorld = applied.world;

    played++;
    const userIsHome = fix.homeClubId === userClubId;
    const ug = userIsHome ? report.homeGoals : report.awayGoals;
    const og = userIsHome ? report.awayGoals : report.homeGoals;
    if (ug > og) won++;
    else if (ug < og) lost++;
    else drawn++;
  }

  // Also resolve any overdue scheduled user Domestic Cup or European ties immediately
  const hasDueUserCupTies = (curWorld.cupTies ?? []).some(
    (t) =>
      t.status === 'SCHEDULED' &&
      t.date <= curWorld.currentDate &&
      (t.homeClubId === userClubId || t.awayClubId === userClubId),
  );
  if (hasDueUserCupTies) {
    const clonedForCup: WorldSnapshot = {
      ...curWorld,
      clubs: curWorld.clubs.map((c) => ({ ...c })),
      cupCompetitions: (curWorld.cupCompetitions ?? []).map((c) => ({ ...c })),
      cupTies: (curWorld.cupTies ?? []).map((t) => ({ ...t })),
      europeanStandings: (curWorld.europeanStandings ?? []).map((r) => ({ ...r })),
      trophies: (curWorld.trophies ?? []).map((t) => ({ ...t })),
      financeLedger: (curWorld.financeLedger ?? []).map((f) => ({ ...f })),
      inbox: curWorld.inbox.map((m) => ({ ...m })),
    };

    const cupRes = processDomesticCupDay(
      clonedForCup,
      clonedForCup.currentDate,
      rng.fork(950),
      userClubId,
    );
    const euroRes = processEuropeanMatchday(
      clonedForCup,
      clonedForCup.currentDate,
      rng.fork(960),
      userClubId,
    );

    const existingInboxIds = new Set(clonedForCup.inbox.map((m) => m.id));
    const incomingInbox: InboxMessage[] = [];
    for (const msg of [...cupRes.inboxItems, ...euroRes.inboxItems]) {
      if (!existingInboxIds.has(msg.id)) {
        existingInboxIds.add(msg.id);
        incomingInbox.push(msg);
      }
    }
    if (incomingInbox.length > 0) {
      clonedForCup.inbox = [...incomingInbox, ...clonedForCup.inbox];
    }

    for (const tie of [...cupRes.resolvedTies, ...euroRes.resolvedTies]) {
      if (tie.homeClubId !== userClubId && tie.awayClubId !== userClubId) continue;
      played++;
      if (tie.extraTime && tie.winnerClubId) {
        if (tie.winnerClubId === userClubId) won++;
        else lost++;
      } else if (tie.homeGoals !== undefined && tie.awayGoals !== undefined) {
        const userIsHome = tie.homeClubId === userClubId;
        const ug = userIsHome ? tie.homeGoals : tie.awayGoals;
        const og = userIsHome ? tie.awayGoals : tie.homeGoals;
        if (ug > og) won++;
        else if (ug < og) lost++;
        else drawn++;
      } else if (tie.winnerClubId) {
        if (tie.winnerClubId === userClubId) won++;
        else lost++;
      } else {
        drawn++;
      }
    }

    curWorld = clonedForCup;
  }

  return { world: curWorld, played, won, drawn, lost };
}

/**
 * Advances the calendar automatically across a chosen duration (`NEXT_MATCH`, `1_WEEK`,
 * `1_MONTH`, `END_OF_SEASON`, `UNTIL_DATE`, capped at 400 days), auto-resolving user league
 * fixtures via Assistant Manager (`resolveBackgroundMatch` + `applyMatchReportToWorld`) except
 * in `NEXT_MATCH` mode, and respecting optional early stop triggers.
 */
export function runHolidayMode(
  world: WorldSnapshot,
  options: HolidayOptions,
  rng: SeededRng,
): HolidayResult {
  const maxDays = Math.min(400, Math.max(1, Math.floor(options.maxDays ?? 400)));
  const userClubId = options.userClubId;

  let targetDate: string | null = null;
  if (options.mode === '1_WEEK') {
    targetDate = addUtcDaysIso(world.currentDate, 7);
  } else if (options.mode === '1_MONTH') {
    targetDate = addUtcDaysIso(world.currentDate, 30);
  } else if (options.mode === 'UNTIL_DATE') {
    targetDate = options.untilDate ?? addUtcDaysIso(world.currentDate, 7);
  }

  let curWorld = world;
  let daysAdvanced = 0;
  let matchesPlayed = 0;
  let won = 0;
  let drawn = 0;
  let lost = 0;
  let stoppedReason: HolidayStopReason = 'MAX_DAYS_CAP';

  if (curWorld.managerState?.status === 'SACKED') {
    return {
      world: curWorld,
      daysAdvanced: 0,
      matchesPlayed: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      stoppedReason: 'ULTIMATUM_OR_SACKED',
      stopDate: curWorld.currentDate,
    };
  }

  // If starting on a matchday in non-NEXT_MATCH mode, delegate today's unplayed user match first
  if (options.mode !== 'NEXT_MATCH') {
    const preSim = autoResolveUserMatchesUpToDate(curWorld, userClubId, rng.fork(1));
    curWorld = preSim.world;
    matchesPlayed += preSim.played;
    won += preSim.won;
    drawn += preSim.drawn;
    lost += preSim.lost;
  }

  const seenOfferIds = getPendingIncomingOfferIds(curWorld, userClubId);
  const seenCritInjuries = getCriticalInjuredPlayerIds(curWorld, userClubId);
  let hadUltimatum = Boolean(curWorld.managerState?.ultimatum);

  for (let step = 0; step < maxDays; step++) {
    if (targetDate && curWorld.currentDate >= targetDate) {
      stoppedReason = 'TARGET_REACHED';
      break;
    }

    const dayTick = advanceOneDay(curWorld, userClubId, rng.fork(100 + step));
    curWorld = dayTick.world;
    daysAdvanced++;

    // 1. Sacked or newly issued board ultimatum
    if (dayTick.stopReason === 'SACKED' || curWorld.managerState?.status === 'SACKED') {
      stoppedReason = 'ULTIMATUM_OR_SACKED';
      break;
    }
    const hasUltimatumNow = Boolean(curWorld.managerState?.ultimatum);
    if (options.stopOnUltimatumOrSacked && !hadUltimatum && hasUltimatumNow) {
      stoppedReason = 'ULTIMATUM_OR_SACKED';
      break;
    }
    hadUltimatum = hasUltimatumNow;

    // 2. Incoming transfer offer trigger
    if (options.stopOnTransferOffer) {
      const currentOffers = getPendingIncomingOfferIds(curWorld, userClubId);
      let hasNewOffer = false;
      for (const id of currentOffers) {
        if (!seenOfferIds.has(id)) {
          hasNewOffer = true;
          break;
        }
      }
      if (hasNewOffer) {
        stoppedReason = 'TRANSFER_OFFER';
        break;
      }
    }

    // 3. Critical injury trigger (>= 14 days)
    if (options.stopOnCriticalInjury) {
      const currentInj = getCriticalInjuredPlayerIds(curWorld, userClubId);
      let hasNewCrit = false;
      for (const id of currentInj) {
        if (!seenCritInjuries.has(id)) {
          hasNewCrit = true;
          break;
        }
      }
      if (hasNewCrit) {
        stoppedReason = 'CRITICAL_INJURY';
        break;
      }
    }

    // 4. User Matchday handling
    if (dayTick.stopReason === 'USER_MATCH') {
      if (options.mode === 'NEXT_MATCH') {
        stoppedReason = 'NEXT_MATCH';
        break;
      }

      const simRes = autoResolveUserMatchesUpToDate(curWorld, userClubId, rng.fork(10_000 + step));
      curWorld = simRes.world;
      matchesPlayed += simRes.played;
      won += simRes.won;
      drawn += simRes.drawn;
      lost += simRes.lost;

      // Re-check post-match triggers (injury / ultimatum / sacked)
      if (curWorld.managerState?.status === 'SACKED') {
        stoppedReason = 'ULTIMATUM_OR_SACKED';
        break;
      }
      const postMatchUltimatum = Boolean(curWorld.managerState?.ultimatum);
      if (options.stopOnUltimatumOrSacked && !hadUltimatum && postMatchUltimatum) {
        stoppedReason = 'ULTIMATUM_OR_SACKED';
        break;
      }
      hadUltimatum = postMatchUltimatum;

      if (options.stopOnCriticalInjury) {
        const postInj = getCriticalInjuredPlayerIds(curWorld, userClubId);
        let hasNewCrit = false;
        for (const id of postInj) {
          if (!seenCritInjuries.has(id)) {
            hasNewCrit = true;
            break;
          }
        }
        if (hasNewCrit) {
          stoppedReason = 'CRITICAL_INJURY';
          break;
        }
      }
    }

    // 5. Season Complete check
    if (
      dayTick.stopReason === 'SEASON_COMPLETE' ||
      (curWorld.fixtures.length > 0 && curWorld.fixtures.every((f) => f.status === 'PLAYED'))
    ) {
      stoppedReason = 'SEASON_COMPLETE';
      break;
    }

    // 6. Target Date check
    if (targetDate && curWorld.currentDate >= targetDate) {
      stoppedReason = 'TARGET_REACHED';
      break;
    }
  }

  return {
    world: curWorld,
    daysAdvanced,
    matchesPlayed,
    won,
    drawn,
    lost,
    stoppedReason,
    stopDate: curWorld.currentDate,
  };
}
