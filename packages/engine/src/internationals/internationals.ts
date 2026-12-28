import type { SeededRng } from '../prng.js';
import type { InboxMessage, Player, WorldSnapshot } from '../types/domain.js';
import type {
  InternationalCapRecord,
  InternationalTournamentSummary,
} from '../types/m5.js';
import { FREE_AGENT_CLUB_ID } from '../types/transfers.js';
import { getFifaBreakRanges } from '../world/scheduler.js';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function getGoalProbabilityForPlayer(p: Player): number {
  const finishFactor = (p.technical.finishing - 10) * 0.012;
  if (p.primaryPosition === 'ST') return clamp(0.36 + finishFactor, 0.14, 0.58);
  if (p.primaryPosition === 'AML' || p.primaryPosition === 'AMR' || p.primaryPosition === 'AMC') {
    return clamp(0.24 + finishFactor, 0.1, 0.44);
  }
  if (p.primaryPosition === 'MC' || p.primaryPosition === 'ML' || p.primaryPosition === 'MR') {
    return clamp(0.11 + finishFactor * 0.5, 0.04, 0.24);
  }
  if (p.primaryPosition === 'GK') return 0;
  return clamp(0.05 + finishFactor * 0.3, 0.02, 0.12);
}

function upsertCapRecord(
  statsMap: Map<string, InternationalCapRecord>,
  player: Player,
  capsAdded: number,
  goalsAdded: number,
  date: string,
): void {
  player.internationalCaps = (player.internationalCaps ?? 0) + capsAdded;
  player.internationalGoals = (player.internationalGoals ?? 0) + goalsAdded;

  const existing = statsMap.get(player.id);
  if (existing) {
    existing.caps += capsAdded;
    existing.goals += goalsAdded;
    existing.lastCalledUpDate = date;
  } else {
    statsMap.set(player.id, {
      playerId: player.id,
      caps: player.internationalCaps,
      goals: player.internationalGoals,
      lastCalledUpDate: date,
    });
  }
}

function simulateEvenYearTournament(
  world: WorldSnapshot,
  currentDate: string,
  tournamentYear: number,
  statsMap: Map<string, InternationalCapRecord>,
  rng: SeededRng,
): { tournament: InternationalTournamentSummary; inboxItem: InboxMessage } {
  const isWorldCup = tournamentYear % 4 === 2;
  const name = isWorldCup
    ? `World Cup ${tournamentYear}`
    : `European Championship ${tournamentYear}`;

  const byNation = new Map<string, Player[]>();
  for (const p of world.players) {
    if (p.clubId === FREE_AGENT_CLUB_ID || p.injuryDaysRemaining > 14) continue;
    const list = byNation.get(p.nationality);
    if (list) list.push(p);
    else byNation.set(p.nationality, [p]);
  }

  const contenders: Array<{ nation: string; strength: number; squad: Player[] }> = [];
  for (const [nation, list] of byNation.entries()) {
    if (list.length < 11) continue;
    const sorted = [...list].sort((a, b) => b.hidden.ca - a.hidden.ca || a.id.localeCompare(b.id));
    const top18 = sorted.slice(0, 18);
    const avgTop11 = top18.slice(0, 11).reduce((s, p) => s + p.hidden.ca, 0) / 11;
    contenders.push({ nation, strength: avgTop11, squad: top18 });
  }

  contenders.sort((a, b) => b.strength - a.strength || a.nation.localeCompare(b.nation));
  const field = contenders.slice(0, 16);

  // Score each nation with strength + tournament variance to pick finalists
  const scored = field.map((entry) => ({
    ...entry,
    tourneyScore: entry.strength + rng.gaussian(0, 9.5),
  }));
  scored.sort((a, b) => b.tourneyScore - a.tourneyScore || a.nation.localeCompare(b.nation));

  const winner = scored[0] ?? { nation: 'England', strength: 130, squad: [] };
  const runnerUp = scored[1] ?? { nation: 'Spain', strength: 128, squad: [] };

  // Award tournament caps & goals to top nations' squads and track Golden Boot
  let goldenBootPlayerName = 'Tournament Striker';
  let goldenBootGoals = 5;

  for (let idx = 0; idx < Math.min(8, scored.length); idx++) {
    const team = scored[idx];
    const matches = idx <= 1 ? 7 : idx <= 3 ? 6 : 5;
    for (const p of team.squad) {
      const capsAdded = Math.max(2, Math.min(matches, Math.round(matches * rng.float(0.55, 1.0))));
      let goalsAdded = 0;
      const gProb = getGoalProbabilityForPlayer(p);
      for (let m = 0; m < capsAdded; m++) {
        if (rng.next() < gProb) goalsAdded++;
      }
      upsertCapRecord(statsMap, p, capsAdded, goalsAdded, currentDate);
      if (
        goalsAdded > goldenBootGoals ||
        (goalsAdded === goldenBootGoals && p.primaryPosition === 'ST')
      ) {
        goldenBootGoals = goalsAdded;
        goldenBootPlayerName = `${p.name} (${team.nation})`;
      }
    }
  }

  if (goldenBootPlayerName === 'Tournament Striker' && winner.squad.length > 0) {
    const topAttacker =
      winner.squad.find((p) => p.primaryPosition === 'ST') ?? winner.squad[0];
    goldenBootPlayerName = `${topAttacker.name} (${winner.nation})`;
    goldenBootGoals = rng.int(5, 8);
  }

  const tournament: InternationalTournamentSummary = {
    id: `intl-tourney-${tournamentYear}`,
    seasonYear: world.seasonYear,
    name,
    winnerNation: winner.nation,
    runnerUpNation: runnerUp.nation,
    goldenBootPlayerName,
    goldenBootGoals,
    summary: `${winner.nation} lifted ${name} after edging ${runnerUp.nation} in the final. ${goldenBootPlayerName} claimed the Golden Boot with ${goldenBootGoals} goals.`,
    date: currentDate,
  };

  const inboxItem: InboxMessage = {
    id: `inbox-intl-tourney-${tournamentYear}`,
    date: currentDate,
    category: 'NEWS',
    subject: `${winner.nation} Win ${name}!`,
    body: tournament.summary,
    sender: 'International Football Federation',
    read: false,
  };

  return { tournament, inboxItem };
}

/**
 * Processes FIFA international break call-ups on the opening day of each FIFA break window
 * (awarding caps/goals, applying modest fatigue & small injury risk) and simulates even-year
 * June summer major tournaments (World Cup / European Championship).
 */
export function processInternationalBreak(
  world: WorldSnapshot,
  currentDate: string,
  rng: SeededRng,
  userClubId?: string,
): {
  calledUpPlayerIds: string[];
  injuredPlayerIds: string[];
  tournament?: InternationalTournamentSummary;
  inboxItems: InboxMessage[];
} {
  const inboxItems: InboxMessage[] = [];
  const calledUpPlayerIds: string[] = [];
  const injuredPlayerIds: string[] = [];

  const statsMap = new Map<string, InternationalCapRecord>();
  for (const rec of world.internationalStats ?? []) {
    statsMap.set(rec.playerId, { ...rec });
  }

  // 1. Even-year summer major tournament on June 20
  const yearNum = Number.parseInt(currentDate.slice(0, 4), 10);
  let tournament: InternationalTournamentSummary | undefined;
  if (
    currentDate.endsWith('-06-20') &&
    Number.isFinite(yearNum) &&
    yearNum % 2 === 0 &&
    !(world.internationalTournaments ?? []).some((t) => t.id === `intl-tourney-${yearNum}`)
  ) {
    const sim = simulateEvenYearTournament(world, currentDate, yearNum, statsMap, rng.fork(901));
    tournament = sim.tournament;
    if (!world.internationalTournaments) world.internationalTournaments = [];
    world.internationalTournaments.push(tournament);
    inboxItems.push(sim.inboxItem);
  }

  // 2. FIFA Break opening-day international call-ups
  const breaks = getFifaBreakRanges(world.seasonYear);
  const matchingBreak = breaks.find((b) => b.start === currentDate);
  if (!matchingBreak) {
    if (tournament) {
      world.internationalStats = Array.from(statsMap.values());
    }
    return { calledUpPlayerIds, injuredPlayerIds, tournament, inboxItems };
  }

  const byNation = new Map<string, Player[]>();
  for (const p of world.players) {
    if (
      p.clubId === FREE_AGENT_CLUB_ID ||
      p.injuryDaysRemaining > 0 ||
      p.age < 17 ||
      p.hidden.ca < 105
    ) {
      continue;
    }
    const list = byNation.get(p.nationality);
    if (list) list.push(p);
    else byNation.set(p.nationality, [p]);
  }

  const userCalledUpNames: string[] = [];
  let userIntlGoals = 0;

  const sortedNations = Array.from(byNation.keys()).sort();
  for (let nIdx = 0; nIdx < sortedNations.length; nIdx++) {
    const nation = sortedNations[nIdx];
    const pool = byNation.get(nation)!;
    pool.sort((a, b) => b.hidden.ca - a.hidden.ca || a.id.localeCompare(b.id));
    const selected = pool.slice(0, 18);
    const nRng = rng.fork(300 + nIdx);

    for (const p of selected) {
      const capsAdded = nRng.next() < 0.72 ? 2 : 1;
      let goalsAdded = 0;
      const gProb = getGoalProbabilityForPlayer(p);
      for (let m = 0; m < capsAdded; m++) {
        if (nRng.next() < gProb) goalsAdded++;
      }

      upsertCapRecord(statsMap, p, capsAdded, goalsAdded, currentDate);
      calledUpPlayerIds.push(p.id);

      // Modest fatigue & condition impact
      const fatigueAdd = nRng.int(5, 11);
      const condDrop = nRng.int(4, 9);
      p.fatigue = clamp(Math.round((p.fatigue + fatigueAdd) * 10) / 10, 0, 100);
      p.condition = clamp(Math.round((p.condition - condDrop) * 10) / 10, 40, 100);

      // Small international injury risk (~1.6%)
      const injProb = 0.014 * (0.7 + p.hidden.injuryProneness / 20);
      if (nRng.next() < injProb) {
        const injDays = nRng.int(5, 14);
        p.injuryDaysRemaining = Math.max(p.injuryDaysRemaining, injDays);
        p.injuryType = 'International Duty Muscle Strain';
        p.knockSeverity = 1;
        injuredPlayerIds.push(p.id);

        if (userClubId && p.clubId === userClubId) {
          inboxItems.push({
            id: `inbox-intl-inj-${currentDate}-${p.id}`,
            date: currentDate,
            category: 'INJURY',
            subject: `International Injury: ${p.shortName}`,
            body: `${p.name} returned from ${matchingBreak.label} with a ${p.injuryType} and is expected to miss ${injDays} days.`,
            sender: 'Head Physio',
            read: false,
            relatedClubId: userClubId,
            relatedPlayerId: p.id,
          });
        }
      }

      if (userClubId && p.clubId === userClubId) {
        userCalledUpNames.push(p.shortName);
        userIntlGoals += goalsAdded;
      }
    }
  }

  world.internationalStats = Array.from(statsMap.values());

  if (userClubId && userCalledUpNames.length > 0) {
    inboxItems.push({
      id: `inbox-intl-break-${currentDate}`,
      date: currentDate,
      category: 'NEWS',
      subject: `${matchingBreak.label}: ${userCalledUpNames.length} Call-Up(s)`,
      body: `${userCalledUpNames.length} of your squad members represented their countries (${userCalledUpNames.slice(0, 6).join(', ')}${userCalledUpNames.length > 6 ? ', ...' : ''}), scoring ${userIntlGoals} international goal(s).`,
      sender: 'Assistant Manager',
      read: false,
      relatedClubId: userClubId,
    });
  }

  return { calledUpPlayerIds, injuredPlayerIds, tournament, inboxItems };
}
