import type { SeededRng } from '../prng.js';
import { scoreToManagerGrade } from '../season/manager-performance.js';
import { diffIsoDays } from '../transfers/windows.js';
import type { Club, WorldSnapshot } from '../types/domain.js';
import type {
  JobInterviewQuestion,
  JobVacancy,
  ManagerHistoryEntry,
  ManagerHistoryReason,
} from '../types/m4.js';
import type { ManagerPerformanceState } from '../types/transfers.js';
import {
  createDefaultManagerState,
  createInitialBoardExpectations,
} from '../world/generator.js';

const OPEN_VACANCY_STATUSES = new Set([
  'OPEN',
  'APPLIED',
  'INTERVIEWING',
  'OFFERED',
]);

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function addUtcDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y || 2025, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function computeMinReputation(club: Club, tier: number): number {
  const base = club.reputation * 0.72;
  const tierOffset = tier <= 1 ? 300 : tier === 2 ? -200 : tier === 3 ? -500 : -700;
  return clamp(Math.round(base + tierOffset), 1500, 8200);
}

function createVacancy(
  world: WorldSnapshot,
  club: Club,
  currentDate: string,
  reason: string,
  seq: number,
): JobVacancy {
  const league = world.leagues.find((l) => l.id === club.leagueId);
  const tier = league?.tier ?? 2;
  return {
    id: `vacancy-${club.id}-${currentDate}-${seq}`,
    clubId: club.id,
    leagueId: club.leagueId,
    tier,
    minReputation: computeMinReputation(club, tier),
    reason,
    postedDate: currentDate,
    status: 'OPEN',
    interviewQuestions: undefined,
    interviewScore: null,
    offerDate: null,
    offerExpiresDate: null,
  };
}

/**
 * Guarantees at least 5 open, reachable job vacancies across playable leagues whenever
 * the user manager is sacked or without a club (preventing dead-end states).
 */
export function ensureVacanciesForUnemployed(
  world: WorldSnapshot,
  currentDate: string,
  rng: SeededRng,
  excludedClubId?: string | null,
): JobVacancy[] {
  if (!world.jobVacancies) {
    world.jobVacancies = [];
  }

  const minCount = 5;
  const existingOpenClubIds = new Set(
    world.jobVacancies
      .filter((v) => OPEN_VACANCY_STATUSES.has(v.status))
      .map((v) => v.clubId),
  );

  const openCount = existingOpenClubIds.size;
  if (openCount >= minCount) {
    return world.jobVacancies;
  }

  const leagueById = new Map(world.leagues.map((l) => [l.id, l]));
  const candidates = world.clubs
    .filter((c) => !c.isOuterWorld && c.id !== excludedClubId && !existingOpenClubIds.has(c.id))
    .map((c) => ({
      club: c,
      tier: leagueById.get(c.leagueId)?.tier ?? 2,
      conf: c.boardConfidence ?? 70,
      tie: rng.fork(c.id.length * 97 + c.reputation).next(),
    }))
    .sort((a, b) => {
      // Prioritize struggling clubs and reachable tiers (tier 2/3/4 + lower confidence)
      const scoreA = a.conf - (a.tier >= 2 ? 12 : 0) + a.tie * 10;
      const scoreB = b.conf - (b.tier >= 2 ? 12 : 0) + b.tie * 10;
      return scoreA - scoreB;
    });

  const needed = minCount - openCount;
  const added: JobVacancy[] = [];
  const seenLeagues = new Set<string>();

  // First pass: spread across distinct leagues
  for (const item of candidates) {
    if (added.length >= needed) break;
    if (seenLeagues.has(item.club.leagueId)) continue;
    seenLeagues.add(item.club.leagueId);
    const v = createVacancy(
      world,
      item.club,
      currentDate,
      item.conf < 45
        ? 'Previous manager dismissed after disappointing run.'
        : 'Club seeking a new head coach to lead a fresh project.',
      world.jobVacancies.length + added.length + 1,
    );
    added.push(v);
  }

  // Second pass: fill remaining if needed
  const addedClubIds = new Set(added.map((a) => a.clubId));
  for (const item of candidates) {
    if (added.length >= needed) break;
    if (addedClubIds.has(item.club.id)) continue;
    addedClubIds.add(item.club.id);
    added.push(
      createVacancy(
        world,
        item.club,
        currentDate,
        'Board opened managerial applications for the upcoming phase.',
        world.jobVacancies.length + added.length + 1,
      ),
    );
  }

  world.jobVacancies.push(...added);
  return added;
}

/**
 * Simulates weekly AI manager churn across all playable leagues (13 leagues / 266 clubs).
 * Struggling AI clubs occasionally dismiss their manager and post a `JobVacancy`.
 */
export function processAiManagerChurn(
  world: WorldSnapshot,
  currentDate: string,
  rng: SeededRng,
  userClubId?: string | null,
): JobVacancy[] {
  if (!world.jobVacancies) {
    world.jobVacancies = [];
  }

  // Prune stale untouched vacancies older than 90 days
  world.jobVacancies = world.jobVacancies.filter((v) => {
    if (v.status === 'OPEN' && diffIsoDays(v.postedDate, currentDate) > 90) {
      return false;
    }
    return true;
  });

  const openClubIds = new Set(
    world.jobVacancies
      .filter((v) => OPEN_VACANCY_STATUSES.has(v.status))
      .map((v) => v.clubId),
  );

  const created: JobVacancy[] = [];
  const maxOpenVacancies = 24;

  for (let i = 0; i < world.clubs.length; i++) {
    if (openClubIds.size >= maxOpenVacancies) break;
    const club = world.clubs[i];
    if (club.isOuterWorld || club.id === userClubId || openClubIds.has(club.id)) {
      continue;
    }

    const conf = club.boardConfidence ?? 70;
    if (conf >= 44) continue;

    const churnRng = rng.fork(5000 + i * 19);
    const prob = conf < 28 ? 0.35 : conf < 36 ? 0.14 : 0.05;
    if (churnRng.next() < prob) {
      const vacancy = createVacancy(
        world,
        club,
        currentDate,
        `Manager dismissed after board confidence slipped to ${conf}/100.`,
        world.jobVacancies.length + created.length + 1,
      );
      created.push(vacancy);
      openClubIds.add(club.id);
    }
  }

  world.jobVacancies.push(...created);

  if (world.managerState?.status === 'SACKED') {
    const guaranteed = ensureVacanciesForUnemployed(world, currentDate, rng.fork(5999), userClubId);
    for (const g of guaranteed) {
      if (!created.some((c) => c.id === g.id)) {
        created.push(g);
      }
    }
  }

  return created;
}

/**
 * Builds a deterministic 3-question board interview tailored to the club's profile & tier.
 */
export function buildJobInterview(
  vacancy: JobVacancy,
  club: Club,
  _managerState: ManagerPerformanceState | undefined,
  rng: SeededRng,
): JobInterviewQuestion[] {
  const isTopTier = vacancy.tier <= 1 || club.reputation >= 7000;
  const variant = rng.int(0, 1);

  return [
    {
      id: `${vacancy.id}-q-style`,
      topic: 'STYLE',
      prompt: `What footballing identity will you bring to ${club.name}?`,
      options: [
        {
          id: 'style_attack',
          label: 'High-tempo attacking football',
          style: 'ATTACKING',
          scoreDelta: isTopTier ? 30 : 22,
          feedback: 'The chairman loved the ambition to entertain the supporters.',
        },
        {
          id: 'style_balanced',
          label: 'Balanced possession and structured pressing',
          style: 'BALANCED',
          scoreDelta: 26,
          feedback: 'A measured, modern philosophy that reassured the whole board.',
        },
        {
          id: 'style_pragmatic',
          label: 'Compact, pragmatic counter-attacking',
          style: 'PRAGMATIC',
          scoreDelta: isTopTier ? 16 : 28,
          feedback: 'Pragmatism appealed strongly given the league demands.',
        },
      ],
    },
    {
      id: `${vacancy.id}-q-budget`,
      topic: 'BUDGET',
      prompt:
        variant === 0
          ? `How will you approach the transfer and wage budgets at ${club.name}?`
          : `Our board value financial discipline. What is your recruitment strategy?`,
      options: [
        {
          id: 'budget_sustainable',
          label: 'Live within our means & develop youth',
          style: 'FINANCIAL',
          scoreDelta: isTopTier ? 22 : 30,
          feedback: 'Strong financial responsibility impressed the finance director.',
        },
        {
          id: 'budget_smart',
          label: 'Targeted smart signings & player trading',
          style: 'BALANCED',
          scoreDelta: 27,
          feedback: 'A sharp recruitment model aligned with our club vision.',
        },
        {
          id: 'budget_big_spend',
          label: 'Demand heavy transfer backing immediately',
          style: 'AMBITIOUS',
          scoreDelta: isTopTier ? 20 : 8,
          feedback: 'The board were wary of committing excessive cash upfront.',
        },
      ],
    },
    {
      id: `${vacancy.id}-q-ambitions`,
      topic: 'AMBITIONS',
      prompt: `What can supporters expect from your first full season in charge of ${club.name}?`,
      options: [
        {
          id: 'amb_match_target',
          label: 'Deliver the board target and build momentum',
          style: 'BALANCED',
          scoreDelta: 26,
          feedback: 'Clear alignment with board objectives.',
        },
        {
          id: 'amb_exceed',
          label: 'Challenge above expectations immediately',
          style: 'AMBITIOUS',
          scoreDelta: isTopTier ? 28 : 22,
          feedback: 'Bold conviction energized the panel.',
        },
        {
          id: 'amb_stabilize',
          label: 'Ask for patience during a multi-year rebuild',
          style: 'PRAGMATIC',
          scoreDelta: isTopTier ? 12 : 24,
          feedback: 'Realistic expectations, though some board members wanted more urgency.',
        },
      ],
    },
  ];
}

export interface JobInterviewEvaluation {
  vacancy: JobVacancy;
  score: number;
  passed: boolean;
  feedback: string;
}

/**
 * Scores a manager's 3-question interview answers deterministically.
 * A score of >= 60 earns a formal job offer (`status: 'OFFERED'`).
 */
export function evaluateJobInterview(
  vacancy: JobVacancy,
  answers: Record<string, string>,
  managerState: ManagerPerformanceState | undefined,
  currentDate: string,
): JobInterviewEvaluation {
  const questions = vacancy.interviewQuestions ?? [];
  let score = 0;

  if (managerState) {
    if (managerState.grade === 'A+' || managerState.grade === 'A') score += 8;
    else if (managerState.grade === 'B') score += 4;
    else if (managerState.grade === 'F') score -= 6;
  }

  for (const q of questions) {
    const selected = q.options.find((o) => o.id === answers[q.id]) ?? q.options[0];
    if (selected) {
      score += selected.scoreDelta;
    }
  }

  const finalScore = clamp(Math.round(score), 0, 100);
  const passed = finalScore >= 60;

  vacancy.interviewScore = finalScore;
  if (passed) {
    vacancy.status = 'OFFERED';
    vacancy.offerDate = currentDate;
    vacancy.offerExpiresDate = addUtcDaysIso(currentDate, 14);
  } else {
    vacancy.status = 'REJECTED';
  }

  return {
    vacancy,
    score: finalScore,
    passed,
    feedback: passed
      ? `Congratulations! The board scored your interview ${finalScore}/100 and have offered you the manager's job.`
      : `The board scored your interview ${finalScore}/100 and decided to pursue other candidates.`,
  };
}

export interface SwitchClubResult {
  world: WorldSnapshot;
  newClubId?: string;
  historyEntry?: ManagerHistoryEntry;
  error?: string;
}

/**
 * Switches the user manager to the club on `vacancyId`:
 * - Closes the previous `ManagerHistoryEntry` and appends a new one for the new club.
 * - Resets `managerState` (`ACTIVE`, clears ultimatum/sackReason/streaks).
 * - Resets board confidence & expectations for the new club.
 * - Posts a welcome `BOARD` inbox message and clears dismissal mandatory flags.
 */
export function switchUserClub(
  world: WorldSnapshot,
  vacancyId: string,
  currentDate: string,
  reason: ManagerHistoryReason,
  previousClubId?: string | null,
): SwitchClubResult {
  const vacancies = world.jobVacancies ?? [];
  const vacancy = vacancies.find((v) => v.id === vacancyId);
  if (!vacancy) {
    return { world, error: 'Job vacancy not found.' };
  }
  if (vacancy.status === 'CLOSED' || vacancy.status === 'REJECTED') {
    return { world, error: 'This job vacancy is no longer available.' };
  }

  const newClub = world.clubs.find((c) => c.id === vacancy.clubId && !c.isOuterWorld);
  if (!newClub) {
    return { world, error: 'Target club is not available.' };
  }

  if (!world.managerHistory) {
    world.managerHistory = [];
  }
  if (!world.managerState) {
    world.managerState = createDefaultManagerState();
  }

  const career = world.managerState.careerRecord;
  const openHistory = world.managerHistory.find((h) => h.endDate === null);
  if (openHistory) {
    openHistory.endDate = currentDate;
    openHistory.reason = reason === 'HIRED' ? 'SWITCHED' : reason;
    openHistory.played = career.played;
    openHistory.won = career.won;
    openHistory.drawn = career.drawn;
    openHistory.lost = career.lost;
  } else if (previousClubId) {
    const oldClub = world.clubs.find((c) => c.id === previousClubId);
    if (oldClub) {
      world.managerHistory.push({
        id: `hist-${oldClub.id}-${currentDate}-end`,
        clubId: oldClub.id,
        clubName: oldClub.name,
        leagueId: oldClub.leagueId,
        startDate: `${world.seasonYear}-07-01`,
        endDate: currentDate,
        reason: reason === 'HIRED' ? 'SWITCHED' : reason,
        played: career.played,
        won: career.won,
        drawn: career.drawn,
        lost: career.lost,
      });
    }
  }

  const newEntry: ManagerHistoryEntry = {
    id: `hist-${newClub.id}-${currentDate}-${world.managerHistory.length + 1}`,
    clubId: newClub.id,
    clubName: newClub.name,
    leagueId: newClub.leagueId,
    startDate: currentDate,
    endDate: null,
    reason: 'HIRED',
    played: 0,
    won: 0,
    drawn: 0,
    lost: 0,
  };
  world.managerHistory.push(newEntry);

  vacancy.status = 'ACCEPTED';
  newClub.boardConfidence = 68;

  world.managerState = {
    ...world.managerState,
    performanceScore: 65,
    grade: scoreToManagerGrade(65),
    lossStreak: 0,
    winStreak: 0,
    ultimatum: null,
    status: 'ACTIVE',
    sackReason: null,
    lastWarningDate: null,
  };

  if (!world.boardExpectations || world.boardExpectations.length === 0) {
    world.boardExpectations = createInitialBoardExpectations(
      world.leagues,
      world.clubs,
      world.seasonYear,
    );
  }
  const existingExp = world.boardExpectations.find(
    (e) => e.clubId === newClub.id && e.seasonYear === world.seasonYear,
  );
  if (existingExp) {
    existingExp.boardConfidence = 68;
    existingExp.status = 'ON_TRACK';
  } else {
    const fresh = createInitialBoardExpectations(
      world.leagues,
      [newClub],
      world.seasonYear,
    );
    world.boardExpectations.push(...fresh);
  }

  // Clear mandatory dismissal alerts
  world.inbox = world.inbox.map((m) =>
    m.id.startsWith('inbox-board-sacked-')
      ? { ...m, read: true, mandatoryAction: false }
      : m,
  );

  const welcomeId = `inbox-job-appointed-${currentDate}-${newClub.id}`;
  if (!world.inbox.some((m) => m.id === welcomeId)) {
    world.inbox.unshift({
      id: welcomeId,
      date: currentDate,
      category: 'BOARD',
      subject: `Welcome to ${newClub.name}`,
      body: `The ${newClub.name} board are thrilled to appoint you as manager. Board confidence starts at 68/100.`,
      sender: 'Club Chairman',
      read: false,
      mandatoryAction: false,
      relatedClubId: newClub.id,
    });
  }

  return {
    world,
    newClubId: newClub.id,
    historyEntry: newEntry,
  };
}
