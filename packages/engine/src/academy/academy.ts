import type { SeededRng } from '../prng.js';
import type {
  Club,
  Player,
  PositionCode,
  WorldSnapshot,
} from '../types/domain.js';
import type {
  SquadTier,
  U21Fixture,
  YouthIntakeCandidate,
  YouthIntakeStatus,
} from '../types/m3.js';
import {
  buildPositionsMap,
  estimateMarketValueUsd,
  generateAttributesForPlayer,
  generatePersonName,
  pickPreferredFoot,
} from '../world/generator.js';

const U21_POSITIONS: readonly PositionCode[] = [
  'GK',
  'DL',
  'DC',
  'DR',
  'DM',
  'MC',
  'AMC',
  'AMR',
  'AML',
  'ST',
];

function addUtcDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Generates a lightweight single round-robin U21 league schedule (19 rounds for 20 teams)
 * spaced weekly from early August to February/March.
 */
export function generateU21FixturesForLeague(
  leagueId: string,
  clubIds: string[],
  seasonYear: number,
  rng: SeededRng,
): U21Fixture[] {
  const teams = [...clubIds];
  if (teams.length < 2) return [];
  if (teams.length % 2 === 1) teams.push('__BYE__');

  const n = teams.length;
  const rounds = n - 1;
  const half = n / 2;
  const rotated = [...teams];
  const fixtures: U21Fixture[] = [];
  const startDate = `${seasonYear}-08-11`; // Monday

  for (let r = 0; r < rounds; r++) {
    const matchDate = addUtcDaysIso(startDate, r * 7);
    const roundNum = r + 1;
    const swapHome = r % 2 === 1;

    for (let i = 0; i < half; i++) {
      const a = rotated[i];
      const b = rotated[n - 1 - i];
      if (a === '__BYE__' || b === '__BYE__') continue;
      const homeClubId = swapHome ? b : a;
      const awayClubId = swapHome ? a : b;
      fixtures.push({
        id: `u21-${leagueId}-${seasonYear}-r${roundNum}-${i + 1}`,
        leagueId,
        seasonYear,
        round: roundNum,
        date: matchDate,
        homeClubId,
        awayClubId,
        status: 'SCHEDULED',
        homeGoals: null,
        awayGoals: null,
      });
    }

    // Standard circle-method rotation keeping index 0 fixed
    const last = rotated.pop()!;
    rotated.splice(1, 0, last);
  }

  // Deterministic jitter of kickoff day (+0/+1) isn't necessary; keep Mondays crisp for weekly tick
  void rng;
  return fixtures;
}

function getU21TeamStrength(club: Club | undefined, u21Squad: Player[]): number {
  const youthFac = club?.facilities.youth ?? 10;
  const juniorCoach = club?.facilities.juniorCoaching ?? 10;
  const avgCa =
    u21Squad.length > 0
      ? u21Squad.reduce((s, p) => s + p.hidden.ca, 0) / u21Squad.length
      : 72 + youthFac * 1.4;
  return avgCa * 0.72 + (youthFac + juniorCoach) * 1.1;
}

/**
 * Simulates all scheduled U21 league fixtures up to `date`, awarding participating U21
 * players sharpness, season appearances/goals, ratings, and development XP.
 */
export function simulateU21FixturesForDate(
  world: WorldSnapshot,
  date: string,
  rng: SeededRng,
): U21Fixture[] {
  const fixtures = world.u21Fixtures ?? [];
  const played: U21Fixture[] = [];

  const clubMap = new Map(world.clubs.map((c) => [c.id, c]));
  const u21ByClub = new Map<string, Player[]>();
  for (const p of world.players) {
    if (p.squadTier === 'U21') {
      const list = u21ByClub.get(p.clubId) ?? [];
      list.push(p);
      u21ByClub.set(p.clubId, list);
    }
  }

  for (const fx of fixtures) {
    if (fx.status !== 'SCHEDULED' || fx.date > date) continue;

    const homeClub = clubMap.get(fx.homeClubId);
    const awayClub = clubMap.get(fx.awayClubId);
    const homeU21 = u21ByClub.get(fx.homeClubId) ?? [];
    const awayU21 = u21ByClub.get(fx.awayClubId) ?? [];

    const hStr = getU21TeamStrength(homeClub, homeU21);
    const aStr = getU21TeamStrength(awayClub, awayU21);
    const diff = (hStr - aStr) / 32;

    const homeExpected = Math.max(0.4, Math.min(3.8, 1.45 + diff + 0.18));
    const awayExpected = Math.max(0.3, Math.min(3.6, 1.25 - diff));

    const homeGoals = Math.max(0, Math.min(6, Math.round(homeExpected + rng.gaussian(0, 1.15))));
    const awayGoals = Math.max(0, Math.min(6, Math.round(awayExpected + rng.gaussian(0, 1.15))));

    fx.status = 'PLAYED';
    fx.homeGoals = homeGoals;
    fx.awayGoals = awayGoals;
    played.push(fx);

    const awardSquad = (squad: Player[], goalsFor: number, goalsAgainst: number) => {
      const won = goalsFor > goalsAgainst;
      const draw = goalsFor === goalsAgainst;
      for (let i = 0; i < squad.length; i++) {
        const p = squad[i];
        if (p.injuryDaysRemaining > 0) continue;
        p.sharpness = Math.min(100, Number((p.sharpness + 3.5).toFixed(1)));
        p.devXp = Number(((p.devXp ?? 0) + 12 + (won ? 4 : draw ? 2 : 0)).toFixed(1));
        const rating = Number(
          Math.max(5.5, Math.min(9.2, 6.6 + (won ? 0.45 : draw ? 0.1 : -0.25) + rng.gaussian(0, 0.45))).toFixed(2),
        );
        const prevApps = p.seasonStats.appearances;
        const nextApps = prevApps + 1;
        p.seasonStats.appearances = nextApps;
        p.seasonStats.minutes += 75;
        p.seasonStats.avgRating = Number(
          ((p.seasonStats.avgRating * prevApps + rating) / nextApps).toFixed(2),
        );
        p.recentRatings = [...(p.recentRatings ?? []), rating].slice(-5);
        p.form = Number(
          (p.recentRatings.reduce((s, r) => s + r, 0) / p.recentRatings.length).toFixed(2),
        );
        if (i === 0 && goalsFor > 0 && p.primaryPosition !== 'GK') {
          // Mild chance for a prospect to log a youth goal
          if (rng.next() < 0.4) p.seasonStats.goals += 1;
        }
      }
    };

    awardSquad(homeU21, homeGoals, awayGoals);
    awardSquad(awayU21, awayGoals, homeGoals);
  }

  return played;
}

/**
 * Generates an annual March 15 batch of 6–8 local 15–17yo newgen youth intake candidates
 * weighted by the club's youth facilities, recruitment, junior coaching, and Head of Youth.
 */
export function generateAnnualYouthIntake(
  world: WorldSnapshot,
  clubId: string,
  intakeDate: string,
  rng: SeededRng,
): YouthIntakeCandidate[] {
  const club = world.clubs.find((c) => c.id === clubId);
  if (!club) return [];

  world.youthIntakes ??= [];
  const existingForYear = world.youthIntakes.filter(
    (y) => y.clubId === clubId && y.seasonYear === world.seasonYear,
  );
  if (existingForYear.length > 0) return existingForYear;

  const nation = world.nations.find((n) => n.id === club.nationId);
  const homeNationality = nation?.name ?? 'England';
  const hoy = world.staff.find((s) => s.clubId === clubId && s.role === 'HEAD_OF_YOUTH');
  const hoyScore = hoy
    ? (hoy.attributes.workingWithYoungsters + hoy.attributes.judgingPlayerPotential) / 2
    : club.staffSummary.youthDev;

  const youthQuality =
    (club.facilities.youth * 0.3 +
      club.facilities.youthRecruitment * 0.25 +
      club.facilities.juniorCoaching * 0.25 +
      hoyScore * 0.2) /
    20; // 0.05..1.0

  const count = rng.int(6, 8);
  const created: YouthIntakeCandidate[] = [];

  for (let i = 0; i < count; i++) {
    const position = U21_POSITIONS[(i + rng.int(0, U21_POSITIONS.length - 1)) % U21_POSITIONS.length];
    const { name, shortName } = generatePersonName(homeNationality, rng);
    const age = rng.int(15, 17);
    const birthMonth = String(rng.int(1, 12)).padStart(2, '0');
    const birthDay = String(rng.int(1, 28)).padStart(2, '0');
    const dateOfBirth = `${world.seasonYear + 1 - age}-${birthMonth}-${birthDay}`;

    const caBase = 55 + youthQuality * 32 + rng.gaussian(0, 7);
    const ca = Math.max(45, Math.min(110, Math.round(caBase)));
    // First 2 candidates have stronger wonderkid upside when facilities/HoY are high
    const paBoost = i < 2 ? 42 + youthQuality * 52 : 24 + youthQuality * 42;
    const pa = Math.max(ca + 15, Math.min(196, Math.round(ca + paBoost + rng.gaussian(0, 12))));

    const attrs = generateAttributesForPlayer(position, ca, pa, age, rng);
    const marketValueUsd = estimateMarketValueUsd(ca, pa, age, rng);
    const wageWeeklyUsd = Math.round((1500 + youthQuality * 2200) / 250) * 250;
    const playerId = `player-newgen-${clubId}-${world.seasonYear}-${i + 1}`;

    const player: Player = {
      id: playerId,
      clubId,
      name,
      shortName,
      nationality: homeNationality,
      age,
      dateOfBirth,
      preferredFoot: pickPreferredFoot(position, rng),
      positions: buildPositionsMap(position, rng),
      primaryPosition: position,
      technical: attrs.technical,
      mental: attrs.mental,
      physical: attrs.physical,
      goalkeeping: attrs.goalkeeping,
      hidden: attrs.hidden,
      condition: 96,
      sharpness: 68,
      fatigue: 0,
      morale: 76,
      form: 6.7,
      knockSeverity: 0,
      injuryDaysRemaining: 0,
      injuryType: null,
      suspendedMatches: 0,
      shirtNumber: 40 + i,
      marketValueUsd,
      wageWeeklyUsd,
      contractExpiry: `${world.seasonYear + 3}-06-30`,
      agreedPlayingTime: 'YOUTH_PROSPECT',
      seasonStats: {
        appearances: 0,
        goals: 0,
        assists: 0,
        yellowCards: 0,
        redCards: 0,
        avgRating: 0,
        minutes: 0,
      },
      recentRatings: [],
      happiness: 84,
      concerns: [],
      squadTier: 'U21',
      isYouthContract: true,
      devXp: 0,
    };

    const candidate: YouthIntakeCandidate = {
      id: `intake-${clubId}-${world.seasonYear}-${i + 1}`,
      clubId,
      seasonYear: world.seasonYear,
      intakeDate,
      player,
      status: 'PENDING',
    };
    world.youthIntakes.push(candidate);
    created.push(candidate);
  }

  return created;
}

export type YouthIntakeDecision = 'SIGN_U21' | 'PROMOTE' | 'RELEASE';

/**
 * Applies a manager's decision (`SIGN_U21`, `PROMOTE`, or `RELEASE`) on a pending
 * youth intake candidate.
 */
export function decideYouthIntakeCandidate(
  world: WorldSnapshot,
  clubId: string,
  intakeId: string,
  decision: YouthIntakeDecision,
): { status?: YouthIntakeStatus; player?: Player; error?: string } {
  const candidate = (world.youthIntakes ?? []).find(
    (y) => y.id === intakeId && y.clubId === clubId,
  );
  if (!candidate) return { error: 'Youth intake candidate not found.' };
  if (candidate.status !== 'PENDING') {
    return { error: `Candidate has already been processed (${candidate.status}).` };
  }

  if (decision === 'RELEASE') {
    candidate.status = 'RELEASED';
    return { status: 'RELEASED' };
  }

  // Assign a unique shirt number within the club
  const usedShirts = new Set(
    world.players.filter((p) => p.clubId === clubId).map((p) => p.shirtNumber),
  );
  let shirt = candidate.player.shirtNumber || 40;
  while (usedShirts.has(shirt)) {
    shirt += 1;
  }

  const nextTier: SquadTier = decision === 'PROMOTE' ? 'FIRST_TEAM' : 'U21';
  const signed: Player = {
    ...candidate.player,
    clubId,
    shirtNumber: shirt,
    squadTier: nextTier,
    isYouthContract: decision === 'SIGN_U21',
  };

  if (!world.players.some((p) => p.id === signed.id)) {
    world.players.push(signed);
  }
  candidate.status = decision === 'PROMOTE' ? 'PROMOTED' : 'SIGNED_U21';
  return { status: candidate.status, player: signed };
}

/** Moves a club player between `FIRST_TEAM` and `U21` (U21 restricted to age <= 21). */
export function setPlayerSquadTier(
  world: WorldSnapshot,
  clubId: string,
  playerId: string,
  tier: SquadTier,
): { player?: Player; error?: string } {
  const player = world.players.find((p) => p.id === playerId && p.clubId === clubId);
  if (!player) return { error: 'Player not found at this club.' };

  if (tier === 'U21' && player.age > 21) {
    return { error: 'Only players aged 21 or under can be assigned to the U21 squad.' };
  }

  player.squadTier = tier;

  // Remove demoted U21 player from first-team tactic slots/bench cleanly
  if (tier === 'U21' && world.tactics[clubId]) {
    const tac = world.tactics[clubId];
    const firstTeamIds = new Set(
      world.players
        .filter((p) => p.clubId === clubId && p.squadTier !== 'U21')
        .map((p) => p.id),
    );
    tac.benchIds = tac.benchIds.filter((id) => firstTeamIds.has(id));
    for (const slot of tac.slots) {
      if (slot.playerId === player.id) {
        slot.playerId = '';
      }
    }
  }

  return { player };
}