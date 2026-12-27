import type { SeededRng } from '../prng.js';
import { diffIsoDays } from '../transfers/windows.js';
import type {
  AgreedPlayingTime,
  Club,
  Player,
} from '../types/domain.js';
import type {
  DynamicsEvent,
  HierarchyEntry,
  HierarchyTier,
  LockerRoomSummary,
  PlayerChatOption,
  PlayerChatResult,
  PlayerChatTopic,
  PlayerConcern,
  PlayerPromise,
  PlayerPromiseType,
  TeamMeetingResult,
  TeamMeetingTone,
} from '../types/m4.js';

export const EXPECTED_MINUTES_SHARE: Record<AgreedPlayingTime, number> = {
  STAR_PLAYER: 0.75,
  IMPORTANT_PLAYER: 0.55,
  REGULAR_STARTER: 0.4,
  SQUAD_PLAYER: 0.2,
  IMPACT_SUB: 0.05,
  FRINGE_PLAYER: 0.05,
  YOUTH_PROSPECT: 0,
};

const PLAYING_TIME_INFLUENCE_BONUS: Record<AgreedPlayingTime, number> = {
  STAR_PLAYER: 24,
  IMPORTANT_PLAYER: 18,
  REGULAR_STARTER: 12,
  SQUAD_PLAYER: 6,
  IMPACT_SUB: 2,
  FRINGE_PLAYER: 0,
  YOUTH_PROSPECT: -4,
};

export const PLAYER_CHAT_COOLDOWN_DAYS = 14;
export const TEAM_MEETING_COOLDOWN_DAYS = 21;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function addUtcDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y || 2025, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function ageInfluenceScore(age: number): number {
  if (age >= 28 && age <= 34) return 20;
  if (age >= 25 && age <= 27) return 15;
  if (age >= 35) return 16;
  if (age >= 22) return 9;
  if (age >= 19) return 4;
  return 0;
}

function getClubFirstTeam(clubId: string, players: Player[]): Player[] {
  const clubPlayers = players.filter((p) => p.clubId === clubId);
  const firstTeam = clubPlayers.filter((p) => p.squadTier !== 'U21');
  return firstTeam.length > 0 ? firstTeam : clubPlayers;
}

function computeRecentFormDelta(recentForm?: Array<'W' | 'D' | 'L'>): number {
  if (!recentForm || recentForm.length === 0) return 0;
  const slice = recentForm.slice(-5);
  let total = 0;
  for (const r of slice) {
    if (r === 'W') total += 2.5;
    else if (r === 'L') total -= 2.5;
  }
  return clamp(total, -12.5, 12.5);
}

/**
 * Computes deterministic locker-room hierarchy tiers and the 3 core dynamics metrics
 * (`teamCohesion`, `dressingRoomAtmosphere`, `managerialSupport`) for a club.
 */
export function computeLockerRoomHierarchy(
  club: Club,
  players: Player[],
  recentForm?: Array<'W' | 'D' | 'L'>,
): LockerRoomSummary {
  const squad = getClubFirstTeam(club.id, players);

  const scored = squad
    .map((p) => {
      const leadership = clamp(p.mental.leadership, 1, 20);
      const ca = clamp(p.hidden.ca, 1, 200);
      const loyalty = clamp(p.hidden.loyalty, 1, 20);
      const prof = clamp(p.hidden.professionalism, 1, 20);
      const capsBonus = clamp((p.internationalCaps ?? 0) * 0.25, 0, 12);
      const ageScore = ageInfluenceScore(p.age);
      const ptBonus = PLAYING_TIME_INFLUENCE_BONUS[p.agreedPlayingTime] ?? 0;

      const influenceScore = round1(
        leadership * 2.4 +
          ageScore +
          (ca / 200) * 28 +
          ptBonus +
          (loyalty + prof) * 0.4 +
          capsBonus,
      );

      return { player: p, influenceScore };
    })
    .sort((a, b) => {
      if (b.influenceScore !== a.influenceScore) return b.influenceScore - a.influenceScore;
      if (b.player.mental.leadership !== a.player.mental.leadership) {
        return b.player.mental.leadership - a.player.mental.leadership;
      }
      if (b.player.hidden.ca !== a.player.hidden.ca) {
        return b.player.hidden.ca - a.player.hidden.ca;
      }
      return a.player.id.localeCompare(b.player.id);
    });

  const leaderCap = Math.min(3, scored.length >= 6 ? 3 : Math.max(1, Math.floor(scored.length / 2)));
  const highlyInfluentialCap = Math.min(5, Math.max(0, Math.floor((scored.length - leaderCap) * 0.35)));
  const influentialCap = Math.min(8, Math.max(0, Math.floor((scored.length - leaderCap - highlyInfluentialCap) * 0.45)));

  const tierCounts: Record<HierarchyTier, number> = {
    TEAM_LEADER: 0,
    HIGHLY_INFLUENTIAL: 0,
    INFLUENTIAL: 0,
    OTHER: 0,
  };

  const hierarchy: HierarchyEntry[] = scored.map(({ player: p, influenceScore }, idx) => {
    let tier: HierarchyTier = 'OTHER';
    if (idx < leaderCap) {
      tier = 'TEAM_LEADER';
    } else if (idx < leaderCap + highlyInfluentialCap) {
      tier = 'HIGHLY_INFLUENTIAL';
    } else if (idx < leaderCap + highlyInfluentialCap + influentialCap) {
      tier = 'INFLUENTIAL';
    }
    tierCounts[tier] += 1;

    const morale = clamp(Math.round(p.morale), 0, 100);
    const happiness = clamp(Math.round(p.happiness ?? morale), 0, 100);

    return {
      playerId: p.id,
      playerName: p.shortName || p.name,
      primaryPosition: p.primaryPosition,
      age: p.age,
      ca: p.hidden.ca,
      leadership: p.mental.leadership,
      morale,
      happiness,
      agreedPlayingTime: p.agreedPlayingTime,
      tier,
      influenceScore,
    };
  });

  if (hierarchy.length === 0) {
    return {
      clubId: club.id,
      teamCohesion: clamp(Math.round(club.tacticalCohesion ?? 72), 0, 100),
      dressingRoomAtmosphere: 70,
      managerialSupport: clamp(Math.round(club.boardConfidence ?? 70), 0, 100),
      hierarchy: [],
      tierCounts,
    };
  }

  let weightedMoodSum = 0;
  let weightTotal = 0;
  let leaderHappinessSum = 0;
  let leaderCount = 0;
  let moraleSum = 0;

  for (const h of hierarchy) {
    const mood = h.morale * 0.6 + h.happiness * 0.4;
    const w =
      h.tier === 'TEAM_LEADER'
        ? 2.0
        : h.tier === 'HIGHLY_INFLUENTIAL'
          ? 1.45
          : h.tier === 'INFLUENTIAL'
            ? 1.15
            : 0.9;
    weightedMoodSum += mood * w;
    weightTotal += w;
    moraleSum += h.morale;

    if (h.tier === 'TEAM_LEADER') {
      leaderHappinessSum += h.happiness * 0.6 + h.morale * 0.4;
      leaderCount += 1;
    }
  }

  const formDelta = computeRecentFormDelta(recentForm);
  const avgMorale = moraleSum / hierarchy.length;
  const weightedMood = weightTotal > 0 ? weightedMoodSum / weightTotal : 70;
  const leaderMood = leaderCount > 0 ? leaderHappinessSum / leaderCount : avgMorale;
  const boardConf = clamp(club.boardConfidence ?? 70, 0, 100);
  const baseCohesion = clamp(club.tacticalCohesion ?? 72, 0, 100);

  const dressingRoomAtmosphere = clamp(Math.round(weightedMood + formDelta * 0.9), 0, 100);
  const managerialSupport = clamp(
    Math.round(boardConf * 0.25 + avgMorale * 0.35 + leaderMood * 0.3 + (70 + formDelta) * 0.1),
    0,
    100,
  );
  const teamCohesion = clamp(
    Math.round(baseCohesion * 0.42 + dressingRoomAtmosphere * 0.3 + leaderMood * 0.18 + (70 + formDelta) * 0.1),
    0,
    100,
  );

  return {
    clubId: club.id,
    teamCohesion,
    dressingRoomAtmosphere,
    managerialSupport,
    hierarchy,
    tierCounts,
  };
}

export interface PlayingTimeEvaluationResult {
  concerns: PlayerConcern[];
  promises: PlayerPromise[];
  events: DynamicsEvent[];
  summary: LockerRoomSummary;
  clubCohesionDelta: number;
}

/**
 * Weekly playing-time, promise lifecycle, leader contagion, and cohesion tick.
 * Mutates `club.tacticalCohesion` gradually and updates morale/happiness on the club's players.
 */
export function evaluatePlayingTimeConcerns(
  club: Club,
  players: Player[],
  existingConcerns: PlayerConcern[],
  existingPromises: PlayerPromise[],
  currentDate: string,
  rng: SeededRng,
  recentForm?: Array<'W' | 'D' | 'L'>,
): PlayingTimeEvaluationResult {
  const clubPlayers = players.filter((p) => p.clubId === club.id);
  const firstTeam = getClubFirstTeam(club.id, players);
  const playerMap = new Map(clubPlayers.map((p) => [p.id, p]));

  const concerns = existingConcerns.map((c) => ({ ...c }));
  const promises = existingPromises.map((pr) => ({ ...pr }));
  const events: DynamicsEvent[] = [];

  const maxMinutes = clubPlayers.reduce((m, p) => Math.max(m, p.seasonStats.minutes), 0);
  const maxApps = clubPlayers.reduce((m, p) => Math.max(m, p.seasonStats.appearances), 0);
  const teamMatchesPlayed = Math.max(maxApps, Math.round(maxMinutes / 90));
  const totalPossibleMinutes = Math.max(90, teamMatchesPlayed * 90);

  const preSummary = computeLockerRoomHierarchy(club, players, recentForm);
  const tierByPlayer = new Map<string, HierarchyTier>(
    preSummary.hierarchy.map((h) => [h.playerId, h.tier]),
  );

  // 1. Evaluate active promises for this club
  for (let i = 0; i < promises.length; i++) {
    const promise = promises[i];
    if (promise.clubId !== club.id || promise.status !== 'ACTIVE') continue;

    const p = playerMap.get(promise.playerId);
    if (!p) continue;

    const prRng = rng.fork(1000 + i * 31);
    const expected = EXPECTED_MINUTES_SHARE[p.agreedPlayingTime] ?? 0;
    const actualShare = teamMatchesPlayed > 0 ? p.seasonStats.minutes / totalPossibleMinutes : 0;
    const isDue = currentDate >= promise.targetDate;

    let outcome: 'FULFILLED' | 'BROKEN' | 'PENDING' = 'PENDING';

    if (promise.promiseType === 'PLAYING_TIME') {
      if (teamMatchesPlayed >= 3 && actualShare >= Math.max(0.05, expected * 0.85)) {
        outcome = 'FULFILLED';
      } else if (isDue) {
        outcome = actualShare >= Math.max(0.05, expected * 0.8) ? 'FULFILLED' : 'BROKEN';
      }
    } else if (promise.promiseType === 'TRANSFER_LIST') {
      if (p.transferStatus === 'TRANSFER_LISTED') {
        outcome = 'FULFILLED';
      } else if (isDue) {
        outcome = 'BROKEN';
      }
    } else if (promise.promiseType === 'NEW_CONTRACT') {
      const yearsLeft = diffIsoDays(currentDate, p.contractExpiry) / 365;
      if (yearsLeft >= 2.25 && diffIsoDays(promise.createdDate, currentDate) >= 1) {
        outcome = 'FULFILLED';
      } else if (isDue) {
        outcome = 'BROKEN';
      }
    } else if (promise.promiseType === 'IMPROVE_SQUAD') {
      if (isDue) {
        outcome =
          (club.tacticalCohesion ?? 72) >= 70 && preSummary.dressingRoomAtmosphere >= 58
            ? 'FULFILLED'
            : 'BROKEN';
      }
    } else if (promise.promiseType === 'PRAISE_PROMISE') {
      if (isDue) {
        outcome = p.morale >= 60 ? 'FULFILLED' : 'BROKEN';
      }
    }

    if (outcome === 'FULFILLED') {
      promise.status = 'FULFILLED';
      const boost = prRng.int(12, 18);
      p.morale = clamp(Math.round(p.morale + boost), 10, 100);
      p.happiness = clamp(Math.round((p.happiness ?? p.morale) + boost), 10, 100);

      for (const c of concerns) {
        if (
          c.clubId === club.id &&
          c.playerId === p.id &&
          (c.status === 'OPEN' || c.status === 'ESCALATED') &&
          (c.concernType === 'PLAYING_TIME' ||
            c.concernType === 'CONTRACT' ||
            c.concernType === 'TRANSFER_REQUEST' ||
            c.concernType === 'PROMISE_BROKEN')
        ) {
          c.status = 'RESOLVED';
        }
      }

      events.push({
        id: `dyn-prom-ok-${currentDate}-${promise.id}`,
        clubId: club.id,
        date: currentDate,
        eventType: 'PROMISE_FULFILLED',
        actorId: p.id,
        summary: `${p.shortName} is delighted you kept your promise (${promise.promiseType}).`,
        moraleDelta: boost,
        atmosphereDelta: 2,
      });
    } else if (outcome === 'BROKEN') {
      promise.status = 'BROKEN';
      const drop = prRng.int(18, 28);
      p.morale = clamp(Math.round(p.morale - drop), 10, 100);
      p.happiness = clamp(Math.round((p.happiness ?? p.morale) - drop), 10, 100);

      const hasBrokenOrReq = concerns.some(
        (c) =>
          c.clubId === club.id &&
          c.playerId === p.id &&
          c.status !== 'RESOLVED' &&
          (c.concernType === 'PROMISE_BROKEN' || c.concernType === 'TRANSFER_REQUEST'),
      );
      if (!hasBrokenOrReq) {
        concerns.push({
          id: `concern-broken-${currentDate}-${p.id}-${promise.id}`,
          clubId: club.id,
          playerId: p.id,
          concernType: 'TRANSFER_REQUEST',
          severity: 'HIGH',
          summary: `${p.shortName} feels betrayed after a broken ${promise.promiseType.toLowerCase().replace('_', ' ')} promise and wants out.`,
          createdDate: currentDate,
          status: 'ESCALATED',
          lastChatDate: null,
        });
      }

      events.push({
        id: `dyn-prom-brk-${currentDate}-${promise.id}`,
        clubId: club.id,
        date: currentDate,
        eventType: 'PROMISE_BROKEN',
        actorId: p.id,
        summary: `${p.shortName} is furious that your promise (${promise.promiseType}) was broken.`,
        moraleDelta: -drop,
        atmosphereDelta: -4,
      });

      const tier = tierByPlayer.get(p.id) ?? 'OTHER';
      if (tier === 'TEAM_LEADER' || tier === 'HIGHLY_INFLUENTIAL') {
        const ripple = tier === 'TEAM_LEADER' ? prRng.int(3, 5) : prRng.int(2, 3);
        for (const mate of firstTeam) {
          if (mate.id === p.id) continue;
          mate.morale = clamp(Math.round(mate.morale - ripple), 10, 100);
          mate.happiness = clamp(Math.round((mate.happiness ?? mate.morale) - ripple), 10, 100);
        }
        events.push({
          id: `dyn-ripple-${currentDate}-${p.id}`,
          clubId: club.id,
          date: currentDate,
          eventType: 'LEADER_CONTAGION',
          actorId: p.id,
          summary: `Dressing room unsettled after influential player ${p.shortName} had a promise broken.`,
          moraleDelta: -ripple,
          atmosphereDelta: -ripple,
        });
      }
    }
  }

  // 2. Evaluate playing-time concerns for first-team players
  if (teamMatchesPlayed >= 3) {
    for (let i = 0; i < firstTeam.length; i++) {
      const p = firstTeam[i];
      if (p.agreedPlayingTime === 'YOUTH_PROSPECT') continue;
      if (p.injuryDaysRemaining > 0 || p.suspendedMatches > 0) continue;

      const expected = EXPECTED_MINUTES_SHARE[p.agreedPlayingTime] ?? 0;
      if (expected <= 0) continue;

      const actualShare = p.seasonStats.minutes / totalPossibleMinutes;
      const openConcern = concerns.find(
        (c) =>
          c.clubId === club.id &&
          c.playerId === p.id &&
          c.concernType === 'PLAYING_TIME' &&
          c.status !== 'RESOLVED',
      );

      if (actualShare < expected * 0.72) {
        if (!openConcern) {
          const gap = expected - actualShare;
          const severity =
            gap >= 0.32 ||
            p.agreedPlayingTime === 'STAR_PLAYER' ||
            p.agreedPlayingTime === 'IMPORTANT_PLAYER'
              ? 'HIGH'
              : gap >= 0.18
                ? 'MEDIUM'
                : 'LOW';

          concerns.push({
            id: `concern-pt-${currentDate}-${p.id}`,
            clubId: club.id,
            playerId: p.id,
            concernType: 'PLAYING_TIME',
            severity,
            summary: `${p.shortName} is unhappy with playing time (${Math.round(actualShare * 100)}% vs expected ${Math.round(expected * 100)}%).`,
            createdDate: currentDate,
            status: 'OPEN',
            lastChatDate: null,
          });

          const hapHit = severity === 'HIGH' ? 6 : severity === 'MEDIUM' ? 4 : 2;
          p.happiness = clamp(Math.round((p.happiness ?? p.morale) - hapHit), 10, 100);
          p.morale = clamp(Math.round(p.morale - Math.ceil(hapHit / 2)), 10, 100);

          events.push({
            id: `dyn-pt-open-${currentDate}-${p.id}`,
            clubId: club.id,
            date: currentDate,
            eventType: 'CONCERN_OPENED',
            actorId: p.id,
            summary: `${p.shortName} raised a playing-time concern (${Math.round(actualShare * 100)}% minutes).`,
            moraleDelta: -Math.ceil(hapHit / 2),
            atmosphereDelta: severity === 'HIGH' ? -2 : -1,
          });
        }
      } else if (actualShare >= expected * 0.85 && openConcern) {
        openConcern.status = 'RESOLVED';
        p.happiness = clamp(Math.round((p.happiness ?? p.morale) + 6), 10, 100);
        p.morale = clamp(Math.round(p.morale + 4), 10, 100);

        events.push({
          id: `dyn-pt-res-${currentDate}-${p.id}`,
          clubId: club.id,
          date: currentDate,
          eventType: 'CONCERN_RESOLVED',
          actorId: p.id,
          summary: `${p.shortName}'s playing-time concern was resolved after recent appearances.`,
          moraleDelta: 4,
          atmosphereDelta: 1,
        });
      }
    }
  }

  // 3. Weekly leader morale contagion
  const leaders = preSummary.hierarchy.filter((h) => h.tier === 'TEAM_LEADER');
  const unhappyLeaders = leaders.filter((l) => {
    const p = playerMap.get(l.playerId);
    if (!p) return false;
    return p.morale < 50 || (p.happiness ?? p.morale) < 50;
  });
  const happyLeaders = leaders.filter((l) => {
    const p = playerMap.get(l.playerId);
    if (!p) return false;
    return p.morale >= 72 && (p.happiness ?? p.morale) >= 70;
  });

  if (unhappyLeaders.length > 0) {
    const cRng = rng.fork(2001);
    const drag = cRng.int(1, 3);
    let draggedCount = 0;
    for (const h of preSummary.hierarchy) {
      if (h.tier === 'TEAM_LEADER') continue;
      const p = playerMap.get(h.playerId);
      if (!p) continue;
      if (p.morale > 35) {
        p.morale = clamp(Math.round(p.morale - drag), 10, 100);
        draggedCount += 1;
      }
    }
    if (draggedCount > 0) {
      const names = unhappyLeaders.map((l) => l.playerName).join(', ');
      events.push({
        id: `dyn-contagion-${currentDate}-${club.id}`,
        clubId: club.id,
        date: currentDate,
        eventType: 'LEADER_CONTAGION',
        actorId: unhappyLeaders[0].playerId,
        summary: `Unhappy Team Leader(s) (${names}) dragged dressing room morale down (-${drag}).`,
        moraleDelta: -drag,
        atmosphereDelta: -drag,
      });
    }
  } else if (happyLeaders.length > 0) {
    let stabilized = 0;
    for (const h of preSummary.hierarchy) {
      if (h.tier === 'TEAM_LEADER') continue;
      const p = playerMap.get(h.playerId);
      if (!p) continue;
      if (p.morale < 65) {
        p.morale = clamp(Math.round(p.morale + 1), 10, 100);
        stabilized += 1;
      }
    }
    if (stabilized > 0) {
      events.push({
        id: `dyn-stabilize-${currentDate}-${club.id}`,
        clubId: club.id,
        date: currentDate,
        eventType: 'LEADER_CONTAGION',
        actorId: happyLeaders[0].playerId,
        summary: `Positive Team Leaders helped steady morale across ${stabilized} teammate(s).`,
        moraleDelta: 1,
        atmosphereDelta: 1,
      });
    }
  }

  // 4. Gradually adjust club.tacticalCohesion toward computed dynamics teamCohesion
  const postSummary = computeLockerRoomHierarchy(club, players, recentForm);
  const currentCohesion = clamp(club.tacticalCohesion ?? 72, 20, 100);
  const targetCohesion = clamp(postSummary.teamCohesion, 20, 100);
  const rawStep = (targetCohesion - currentCohesion) * 0.25;
  const boundedStep = clamp(round1(rawStep), -2.5, 2.5);
  const nextCohesion = clamp(round1(currentCohesion + boundedStep), 20, 100);
  club.tacticalCohesion = nextCohesion;

  return {
    concerns,
    promises,
    events,
    summary: { ...postSummary, teamCohesion: Math.round(nextCohesion) },
    clubCohesionDelta: round1(nextCohesion - currentCohesion),
  };
}

/**
 * Returns structured dialogue choices for a 1-on-1 player conversation topic.
 */
export function getPlayerChatOptions(
  player: Player,
  topic: PlayerChatTopic,
  _currentDate: string,
  _concerns: PlayerConcern[] = [],
): PlayerChatOption[] {
  const short = player.shortName || player.name;
  switch (topic) {
    case 'PLAYING_TIME':
      return [
        {
          id: 'pt_promise_starts',
          label: 'Promise more starts soon',
          tone: 'PROMISING',
          description: `Assure ${short} of regular game time over the next 60 days (creates a tracked promise).`,
          expectedMoraleDeltaRange: [6, 12],
          createsPromiseType: 'PLAYING_TIME',
          promiseDays: 60,
        },
        {
          id: 'pt_compete',
          label: 'Urge patience & fight for a place',
          tone: 'FIRM',
          description: `Challenge ${short} to earn minutes through training performances.`,
          expectedMoraleDeltaRange: [-4, 5],
          createsPromiseType: null,
        },
        {
          id: 'pt_allow_loan_transfer',
          label: 'Agree to transfer list',
          tone: 'SUPPORTIVE',
          description: `Let ${short} seek regular football elsewhere by listing them for transfer.`,
          expectedMoraleDeltaRange: [2, 8],
          createsPromiseType: 'TRANSFER_LIST',
          promiseDays: 60,
        },
        {
          id: 'pt_dismiss',
          label: 'Remind them who picks the team',
          tone: 'DISMISSIVE',
          description: `Shut down the complaint bluntly; risky if morale is already fragile.`,
          expectedMoraleDeltaRange: [-14, -6],
          createsPromiseType: null,
        },
      ];
    case 'NEW_CONTRACT':
      return [
        {
          id: 'nc_promise_deal',
          label: 'Promise contract talks within 90 days',
          tone: 'PROMISING',
          description: `Commit to reviewing ${short}'s deal soon (creates a tracked promise).`,
          expectedMoraleDeltaRange: [7, 13],
          createsPromiseType: 'NEW_CONTRACT',
          promiseDays: 90,
        },
        {
          id: 'nc_earn_it',
          label: 'Ask them to prove it on the pitch',
          tone: 'FIRM',
          description: `Delay contract talks until form justifies improved terms.`,
          expectedMoraleDeltaRange: [-6, 4],
          createsPromiseType: null,
        },
        {
          id: 'nc_dismiss',
          label: 'Refuse — plenty of time left',
          tone: 'DISMISSIVE',
          description: `Reject the request outright.`,
          expectedMoraleDeltaRange: [-13, -7],
          createsPromiseType: null,
        },
      ];
    case 'MORALE_BOOST':
      return [
        {
          id: 'mb_back_player',
          label: 'Show full confidence & back them',
          tone: 'SUPPORTIVE',
          description: `Reassure ${short} they remain a vital part of the squad.`,
          expectedMoraleDeltaRange: [5, 10],
          createsPromiseType: null,
        },
        {
          id: 'mb_arm_around',
          label: 'Encourage them to enjoy their football',
          tone: 'SUPPORTIVE',
          description: `Take the pressure off ahead of upcoming fixtures.`,
          expectedMoraleDeltaRange: [4, 8],
          createsPromiseType: null,
        },
        {
          id: 'mb_tough_love',
          label: 'Demand a stronger reaction',
          tone: 'FIRM',
          description: `Appeal to their professionalism to lift standards.`,
          expectedMoraleDeltaRange: [-6, 7],
          createsPromiseType: null,
        },
      ];
    case 'PRAISE_FORM':
      return [
        {
          id: 'pf_delighted',
          label: 'Praise recent performances warmly',
          tone: 'SUPPORTIVE',
          description: `Congratulate ${short} on their recent displays.`,
          expectedMoraleDeltaRange: [4, 9],
          createsPromiseType: null,
        },
        {
          id: 'pf_keep_standards',
          label: 'Praise and urge consistency',
          tone: 'FIRM',
          description: `Acknowledge good form while keeping them grounded.`,
          expectedMoraleDeltaRange: [3, 7],
          createsPromiseType: null,
        },
        {
          id: 'pf_key_promise',
          label: 'Promise key role if form continues',
          tone: 'PROMISING',
          description: `Reward strong form with a 60-day praise/status promise.`,
          expectedMoraleDeltaRange: [7, 12],
          createsPromiseType: 'PRAISE_PROMISE',
          promiseDays: 60,
        },
      ];
    case 'CRITICISE_FORM':
      return [
        {
          id: 'cf_constructive',
          label: 'Constructive feedback on recent form',
          tone: 'SUPPORTIVE',
          description: `Highlight areas to improve without crushing confidence.`,
          expectedMoraleDeltaRange: [-2, 6],
          createsPromiseType: null,
        },
        {
          id: 'cf_demand_more',
          label: 'Demand immediate improvement',
          tone: 'FIRM',
          description: `Direct criticism — works best on high-professionalism players.`,
          expectedMoraleDeltaRange: [-10, 8],
          createsPromiseType: null,
        },
        {
          id: 'cf_harsh',
          label: 'Publicly question their commitment',
          tone: 'DISMISSIVE',
          description: `Severe dressing-down; high chance of a negative reaction.`,
          expectedMoraleDeltaRange: [-14, -6],
          createsPromiseType: null,
        },
      ];
    case 'REQUEST_TRANSFER':
      return [
        {
          id: 'rt_agree_list',
          label: 'Reluctantly agree to transfer list',
          tone: 'SUPPORTIVE',
          description: `Place ${short} on the transfer list to respect their wish.`,
          expectedMoraleDeltaRange: [4, 9],
          createsPromiseType: 'TRANSFER_LIST',
          promiseDays: 60,
        },
        {
          id: 'rt_convince_stay',
          label: 'Promise to improve the squad to stay',
          tone: 'PROMISING',
          description: `Ask ${short} to give you 90 days to raise squad ambition.`,
          expectedMoraleDeltaRange: [3, 9],
          createsPromiseType: 'IMPROVE_SQUAD',
          promiseDays: 90,
        },
        {
          id: 'rt_block',
          label: 'Refuse — you are under contract',
          tone: 'DISMISSIVE',
          description: `Keep ${short} against their will at a steep morale cost.`,
          expectedMoraleDeltaRange: [-14, -8],
          createsPromiseType: null,
        },
      ];
    case 'FUTURE_PROMISE':
      return [
        {
          id: 'fp_strengthen',
          label: 'Promise squad strengthening',
          tone: 'PROMISING',
          description: `Commit to raising the squad's quality over the next 90 days.`,
          expectedMoraleDeltaRange: [5, 11],
          createsPromiseType: 'IMPROVE_SQUAD',
          promiseDays: 90,
        },
        {
          id: 'fp_playing_time',
          label: 'Promise bigger role in the team',
          tone: 'PROMISING',
          description: `Guarantee increased involvement over the next 60 days.`,
          expectedMoraleDeltaRange: [6, 12],
          createsPromiseType: 'PLAYING_TIME',
          promiseDays: 60,
        },
        {
          id: 'fp_no_guarantees',
          label: 'Offer no guarantees right now',
          tone: 'FIRM',
          description: `Stay honest and non-committal about future plans.`,
          expectedMoraleDeltaRange: [-6, 3],
          createsPromiseType: null,
        },
      ];
  }
}

export interface PlayerChatState {
  concerns: PlayerConcern[];
  promises: PlayerPromise[];
  events: DynamicsEvent[];
  managerialSupport?: number;
  boardConfidence?: number;
}

/**
 * Executes a 1-on-1 player chat with a 14-day per-(player, topic) cooldown.
 * Updates player morale/happiness, optionally opens a `PlayerPromise`, updates related concern,
 * and returns a `DynamicsEvent`.
 */
export function conductPlayerChat(
  club: Club,
  player: Player,
  topic: PlayerChatTopic,
  optionId: string,
  currentDate: string,
  state: PlayerChatState,
  rng: SeededRng,
): PlayerChatResult {
  const options = getPlayerChatOptions(player, topic, currentDate, state.concerns);
  const option = options.find((o) => o.id === optionId);
  if (!option) {
    return {
      accepted: false,
      error: `Invalid chat option "${optionId}" for topic ${topic}.`,
      player,
      reactionText: 'Conversation could not be completed.',
      moraleDelta: 0,
      happinessDelta: 0,
      atmosphereDelta: 0,
    };
  }

  // 14-day cooldown per player & topic (checked via dynamics log tag and concern lastChatDate)
  const topicTag = `[${topic}]`;
  const recentEvent = state.events.find(
    (e) =>
      e.clubId === club.id &&
      e.eventType === 'PLAYER_CHAT' &&
      e.actorId === player.id &&
      e.summary.includes(topicTag) &&
      diffIsoDays(e.date, currentDate) >= 0 &&
      diffIsoDays(e.date, currentDate) < PLAYER_CHAT_COOLDOWN_DAYS,
  );
  if (recentEvent) {
    const remaining = PLAYER_CHAT_COOLDOWN_DAYS - diffIsoDays(recentEvent.date, currentDate);
    return {
      accepted: false,
      error: `You already spoke with ${player.shortName} about ${topic.toLowerCase().replace('_', ' ')} recently. Wait ${remaining} more day(s).`,
      player,
      reactionText: `${player.shortName} doesn't feel ready to revisit this topic so soon.`,
      moraleDelta: 0,
      happinessDelta: 0,
      atmosphereDelta: 0,
    };
  }

  const prof = clamp(player.hidden.professionalism, 1, 20);
  const temp = clamp(player.hidden.temperament, 1, 20);
  const support = clamp(state.managerialSupport ?? club.boardConfidence ?? 70, 0, 100);
  const boardConf = clamp(state.boardConfidence ?? club.boardConfidence ?? 70, 0, 100);

  const [minD, maxD] = option.expectedMoraleDeltaRange;
  const personalityMod =
    option.tone === 'FIRM'
      ? (prof - 10) * 0.35 + (temp - 10) * 0.15
      : option.tone === 'DISMISSIVE'
        ? (temp - 10) * 0.25 - 1
        : option.tone === 'SUPPORTIVE' || option.tone === 'PROMISING'
          ? (support - 60) * 0.05 + (boardConf - 60) * 0.03
          : 0;

  const baseRoll = rng.int(minD, maxD);
  const moraleDelta = Math.round(clamp(baseRoll + personalityMod, -16, 15));
  const happinessDelta = Math.round(
    clamp(moraleDelta * (option.createsPromiseType ? 1.15 : 0.9), -18, 16),
  );
  const atmosphereDelta = moraleDelta >= 6 ? 1 : moraleDelta <= -8 ? -2 : 0;

  player.morale = clamp(Math.round(player.morale + moraleDelta), 10, 100);
  player.happiness = clamp(Math.round((player.happiness ?? player.morale) + happinessDelta), 10, 100);

  let promiseCreated: PlayerPromise | null = null;
  if (option.createsPromiseType) {
    const days = option.promiseDays ?? 60;
    const pType: PlayerPromiseType = option.createsPromiseType;
    promiseCreated = {
      id: `promise-${currentDate}-${player.id}-${pType}-${rng.int(100, 999)}`,
      clubId: club.id,
      playerId: player.id,
      promiseType: pType,
      description: option.description,
      targetDate: addUtcDaysIso(currentDate, days),
      status: 'ACTIVE',
      createdDate: currentDate,
    };
    state.promises.push(promiseCreated);
  }

  let transferListed = false;
  if (option.id === 'pt_allow_loan_transfer' || option.id === 'rt_agree_list') {
    player.transferStatus = 'TRANSFER_LISTED';
    transferListed = true;
  }

  let concernUpdated: PlayerConcern | null = null;
  const matchingConcern = state.concerns.find(
    (c) =>
      c.clubId === club.id &&
      c.playerId === player.id &&
      c.status !== 'RESOLVED' &&
      ((topic === 'PLAYING_TIME' && c.concernType === 'PLAYING_TIME') ||
        (topic === 'NEW_CONTRACT' && c.concernType === 'CONTRACT') ||
        (topic === 'REQUEST_TRANSFER' &&
          (c.concernType === 'TRANSFER_REQUEST' || c.concernType === 'PROMISE_BROKEN')) ||
        (topic === 'MORALE_BOOST' && c.concernType === 'MORALE')),
  );
  if (matchingConcern) {
    matchingConcern.lastChatDate = currentDate;
    if (option.createsPromiseType || (moraleDelta >= 5 && option.tone !== 'DISMISSIVE')) {
      matchingConcern.status = 'RESOLVED';
    } else if (moraleDelta <= -8) {
      matchingConcern.status = 'ESCALATED';
      matchingConcern.severity = 'HIGH';
    }
    concernUpdated = matchingConcern;
  }

  const reactionText =
    moraleDelta >= 7
      ? `${player.shortName} responded very positively and thanked you for being straight with them.`
      : moraleDelta >= 2
        ? `${player.shortName} seems reassured and happy to move forward.`
        : moraleDelta >= -3
          ? `${player.shortName} accepted your point, though remains somewhat cautious.`
          : moraleDelta >= -7
            ? `${player.shortName} looked frustrated with how that conversation went.`
            : `${player.shortName} reacted angrily and stormed out of the office.`;

  const event: DynamicsEvent = {
    id: `dyn-chat-${currentDate}-${player.id}-${topic}-${rng.int(100, 999)}`,
    clubId: club.id,
    date: currentDate,
    eventType: 'PLAYER_CHAT',
    actorId: player.id,
    summary: `${topicTag} ${player.shortName}: "${option.label}" (${moraleDelta >= 0 ? '+' : ''}${moraleDelta} morale)`,
    moraleDelta,
    atmosphereDelta,
  };
  state.events.push(event);

  return {
    accepted: true,
    player,
    reactionText,
    moraleDelta,
    happinessDelta,
    atmosphereDelta,
    promiseCreated,
    concernUpdated,
    event,
    transferListed,
  };
}

/**
 * Conducts a squad-wide team meeting with a 21-day cooldown.
 */
export function holdTeamMeeting(
  club: Club,
  players: Player[],
  tone: TeamMeetingTone,
  currentDate: string,
  lastMeetingDate: string | null | undefined,
  rng: SeededRng,
): TeamMeetingResult {
  if (
    lastMeetingDate &&
    diffIsoDays(lastMeetingDate, currentDate) >= 0 &&
    diffIsoDays(lastMeetingDate, currentDate) < TEAM_MEETING_COOLDOWN_DAYS
  ) {
    const remaining = TEAM_MEETING_COOLDOWN_DAYS - diffIsoDays(lastMeetingDate, currentDate);
    return {
      accepted: false,
      error: `Team meeting is on cooldown. Wait ${remaining} more day(s) before calling another.`,
      tone,
      summary: 'Players need time to absorb your last team meeting.',
      avgMoraleDelta: 0,
      atmosphereDelta: 0,
      supportDelta: 0,
      affectedPlayers: 0,
    };
  }

  const squad = getClubFirstTeam(club.id, players);
  if (squad.length === 0) {
    return {
      accepted: false,
      error: 'No squad players available for a team meeting.',
      tone,
      summary: 'No players attended.',
      avgMoraleDelta: 0,
      atmosphereDelta: 0,
      supportDelta: 0,
      affectedPlayers: 0,
    };
  }

  const avgMoraleBefore =
    squad.reduce((sum, p) => sum + p.morale, 0) / squad.length;

  let totalDelta = 0;
  for (let i = 0; i < squad.length; i++) {
    const p = squad[i];
    const pRng = rng.fork(3000 + i * 17);
    const prof = clamp(p.hidden.professionalism, 1, 20);
    const det = clamp(p.mental.determination, 1, 20);

    let delta = 0;
    if (tone === 'MOTIVATE') {
      delta = pRng.int(3, 7) + (det >= 13 ? 1 : 0);
    } else if (tone === 'PRAISE_RUN') {
      delta = avgMoraleBefore >= 62 ? pRng.int(4, 8) : pRng.int(-3, 2);
    } else if (tone === 'DEMAND_BETTER') {
      if (prof >= 12 || avgMoraleBefore < 65) {
        delta = pRng.int(2, 7);
      } else {
        delta = pRng.int(-5, 2);
      }
    } else if (tone === 'TAKE_PRESSURE_OFF') {
      delta = avgMoraleBefore <= 68 ? pRng.int(4, 8) : pRng.int(1, 4);
    }

    p.morale = clamp(Math.round(p.morale + delta), 10, 100);
    p.happiness = clamp(Math.round((p.happiness ?? p.morale) + Math.round(delta * 0.6)), 10, 100);
    totalDelta += delta;
  }

  const avgMoraleDelta = round1(totalDelta / squad.length);
  const atmosphereDelta = clamp(Math.round(avgMoraleDelta * 0.8), -5, 6);
  const supportDelta = avgMoraleDelta >= 3 ? 2 : avgMoraleDelta <= -2 ? -2 : 0;

  if (club.boardConfidence !== undefined && supportDelta !== 0) {
    club.boardConfidence = clamp(Math.round(club.boardConfidence + supportDelta), 0, 100);
  }

  const toneLabel: Record<TeamMeetingTone, string> = {
    MOTIVATE: 'Motivational address',
    PRAISE_RUN: 'Praise recent run',
    DEMAND_BETTER: 'Demand higher standards',
    TAKE_PRESSURE_OFF: 'Take pressure off the squad',
  };

  const summary =
    avgMoraleDelta >= 4
      ? `${toneLabel[tone]} landed superbly — the dressing room feels energized (+${avgMoraleDelta} avg morale).`
      : avgMoraleDelta >= 1
        ? `${toneLabel[tone]} was generally well received (+${avgMoraleDelta} avg morale).`
        : `${toneLabel[tone]} received a mixed or tense reaction (${avgMoraleDelta} avg morale).`;

  const event: DynamicsEvent = {
    id: `dyn-meeting-${currentDate}-${club.id}`,
    clubId: club.id,
    date: currentDate,
    eventType: 'TEAM_MEETING',
    actorId: null,
    summary,
    moraleDelta: Math.round(avgMoraleDelta),
    atmosphereDelta,
  };

  return {
    accepted: true,
    tone,
    summary,
    avgMoraleDelta,
    atmosphereDelta,
    supportDelta,
    affectedPlayers: squad.length,
    event,
  };
}
