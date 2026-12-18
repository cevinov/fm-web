import type { SeededRng } from '../prng.js';
import type {
  Club,
  Fixture,
  InboxMessage,
  WorldSnapshot,
} from '../types/domain.js';
import type { MatchReport } from '../types/match.js';
import type {
  BoardExpectation,
  BoardExpectationStatus,
  ManagerGrade,
  ManagerPerformanceState,
} from '../types/transfers.js';
import { computeFfpStatus } from '../finances/ledger.js';
import { diffIsoDays } from '../transfers/windows.js';
import {
  createDefaultManagerState,
  createInitialBoardExpectations,
} from '../world/generator.js';
import { computeLeagueTable } from './standings.js';

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function scoreToManagerGrade(score: number): ManagerGrade {
  const s = clamp(Math.round(score), 0, 100);
  if (s >= 88) return 'A+';
  if (s >= 75) return 'A';
  if (s >= 55) return 'B';
  if (s >= 40) return 'C';
  if (s >= 25) return 'D';
  return 'F';
}

function losingStreakExtraPenalty(lossStreak: number): number {
  if (lossStreak <= 1) return 0;
  if (lossStreak === 2) return -2;
  if (lossStreak === 3) return -5;
  if (lossStreak === 4) return -9;
  return -13;
}

function computeBaseResultDelta(
  club: Club,
  opponent: Club,
  isHome: boolean,
  goalsFor: number,
  goalsAgainst: number,
): { outcome: 'W' | 'D' | 'L'; delta: number } {
  const repDiff = opponent.reputation - club.reputation; // positive = opponent stronger
  const goalDiff = goalsFor - goalsAgainst;

  if (goalsFor > goalsAgainst) {
    let delta = 3;
    if (repDiff >= 600) {
      delta += 3;
    } else if (repDiff >= 150) {
      delta += 2;
    } else if (repDiff >= -250) {
      delta += 1;
    }
    if (!isHome && repDiff >= -250) {
      delta = Math.min(6, delta + 1);
    }
    if (goalDiff >= 3) {
      delta = Math.min(7, delta + 1);
    }
    return { outcome: 'W', delta };
  }

  if (goalsFor === goalsAgainst) {
    if (repDiff >= 500) return { outcome: 'D', delta: 2 };
    if (repDiff <= -600 && isHome) return { outcome: 'D', delta: -2 };
    if (repDiff <= -400) return { outcome: 'D', delta: -1 };
    return { outcome: 'D', delta: 0 };
  }

  // Defeat
  let delta = -4;
  if (repDiff >= 500 && !isHome) {
    delta = -3; // Expected away loss to much stronger opponent
  } else if (isHome && repDiff <= -300) {
    delta = -6; // Unexpected home loss to weaker side
  } else if (isHome) {
    delta = -5; // Home defeat
  } else if (repDiff <= -450) {
    delta = -5; // Away defeat to noticeably weaker side
  }
  if (goalDiff <= -3) {
    delta = Math.max(-7, delta - 1);
  }
  return { outcome: 'L', delta };
}

function computeSackingProbability(boardConfidence: number, lossStreak: number): number {
  if (boardConfidence <= 10) return 1.0;
  if (boardConfidence >= 25) return 0;
  const base = 0.2 + (24 - boardConfidence) * 0.045;
  const streakBoost = lossStreak >= 3 ? 0.12 : 0;
  return clamp(base + streakBoost, 0.2, 0.98);
}

function computeAiLossStreak(
  world: WorldSnapshot,
  clubId: string,
  leagueId: string,
  currentFixture: Fixture,
  currentOutcome: 'W' | 'D' | 'L',
): number {
  if (currentOutcome !== 'L') return 0;

  const priorPlayed = world.fixtures
    .filter(
      (f) =>
        f.id !== currentFixture.id &&
        f.leagueId === leagueId &&
        f.status === 'PLAYED' &&
        f.homeGoals !== null &&
        f.awayGoals !== null &&
        (f.homeClubId === clubId || f.awayClubId === clubId),
    )
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.round - a.round || b.id.localeCompare(a.id),
    );

  let streak = 1;
  for (const f of priorPlayed) {
    const gf = f.homeClubId === clubId ? f.homeGoals! : f.awayGoals!;
    const ga = f.homeClubId === clubId ? f.awayGoals! : f.homeGoals!;
    if (gf < ga) {
      streak += 1;
    } else {
      break;
    }
  }
  return streak;
}

function appendInboxDeduped(world: WorldSnapshot, items: InboxMessage[]): InboxMessage[] {
  if (items.length === 0) return [];
  const existing = new Set(world.inbox.map((m) => m.id));
  const fresh: InboxMessage[] = [];
  for (const m of items) {
    if (!existing.has(m.id)) {
      existing.add(m.id);
      fresh.push(m);
    }
  }
  if (fresh.length > 0) {
    world.inbox = [...fresh, ...world.inbox];
  }
  return fresh;
}

function syncExpectationStatus(
  expectation: BoardExpectation | undefined,
  boardConfidence: number,
  positionGap: number | null,
): void {
  if (!expectation) return;
  expectation.boardConfidence = boardConfidence;
  let status: BoardExpectationStatus = 'ON_TRACK';
  if (boardConfidence < 30 || (positionGap !== null && positionGap >= 6)) {
    status = 'FAILED';
  } else if (boardConfidence < 50 || (positionGap !== null && positionGap >= 2)) {
    status = 'AT_RISK';
  }
  expectation.status = status;
}

function issueUserWarningOrUltimatumIfNeeded(
  world: WorldSnapshot,
  userClub: Club,
  managerState: ManagerPerformanceState,
  date: string,
  outInbox: InboxMessage[],
): { ultimatumJustIssued: boolean } {
  const conf = userClub.boardConfidence ?? 70;
  let ultimatumJustIssued = false;

  if (conf < 30 && !managerState.ultimatum) {
    const matchesRequired = 3;
    const pointsRequired = 4;
    managerState.ultimatum = {
      issuedDate: date,
      matchesRequired,
      matchesPlayed: 0,
      pointsRequired,
      pointsEarned: 0,
      description: `Collect at least ${pointsRequired} points from your next ${matchesRequired} league matches or face dismissal.`,
    };
    ultimatumJustIssued = true;
    const added = appendInboxDeduped(world, [
      {
        id: `inbox-board-ultimatum-${date}-${userClub.id}`,
        date,
        category: 'BOARD',
        subject: 'Board Ultimatum: 3 Matches to Save Your Job',
        body: `Board confidence at ${userClub.name} has fallen to ${conf}/100. The Board have issued a formal ultimatum: collect at least ${pointsRequired} points from your next ${matchesRequired} league matches or you will be dismissed.`,
        sender: 'Club Chairman',
        read: false,
        mandatoryAction: false,
        relatedClubId: userClub.id,
      },
    ]);
    outInbox.push(...added);
    return { ultimatumJustIssued };
  }

  if (conf < 40 && !managerState.ultimatum) {
    const recentlyWarned =
      managerState.lastWarningDate != null &&
      diffIsoDays(managerState.lastWarningDate, date) < 14;
    if (!recentlyWarned) {
      managerState.lastWarningDate = date;
      const added = appendInboxDeduped(world, [
        {
          id: `inbox-board-warning-${date}-${userClub.id}`,
          date,
          category: 'BOARD',
          subject: 'Board Warning: Manager Performance Under Scrutiny',
          body: `The ${userClub.name} board are concerned by recent form (confidence ${conf}/100). Results must improve quickly to avoid a formal ultimatum.`,
          sender: 'Club Chairman',
          read: false,
          mandatoryAction: false,
          relatedClubId: userClub.id,
        },
      ]);
      outInbox.push(...added);
    }
  }

  return { ultimatumJustIssued };
}

/**
 * Creates/refreshes season league-finish board expectations for all playable clubs
 * in `world` and attaches them to `world.boardExpectations`.
 */
export function initializeBoardExpectations(world: WorldSnapshot): BoardExpectation[] {
  const expectations = createInitialBoardExpectations(
    world.leagues,
    world.clubs,
    world.seasonYear,
  );
  world.boardExpectations = expectations;
  return expectations;
}

/**
 * Evaluates manager performance, escalating losing-streak penalties, league-position
 * expectation pressure, Board warnings/ultimatums, and deterministic sacking risk for
 * BOTH the user manager and AI club managers after a played league fixture (Spec 5.8).
 */
export function scoreMatchForManager(
  world: WorldSnapshot,
  fixture: Fixture,
  report: MatchReport,
  userClubId: string,
  rng: SeededRng,
): { inboxItems: InboxMessage[] } {
  const inboxItems: InboxMessage[] = [];
  const date = fixture.date || world.currentDate;

  if (!world.managerState) {
    world.managerState = createDefaultManagerState();
  }
  if (!world.boardExpectations || world.boardExpectations.length === 0) {
    initializeBoardExpectations(world);
  }

  const clubMap = new Map<string, Club>(world.clubs.map((c) => [c.id, c]));
  const homeClub = clubMap.get(fixture.homeClubId);
  const awayClub = clubMap.get(fixture.awayClubId);
  if (!homeClub || !awayClub) {
    return { inboxItems };
  }

  // Compute league table only when round >= 6 (or when clubs have played >= 6 matches) for speed
  let positionByClub: Map<string, { position: number; played: number }> | null = null;
  if (fixture.round >= 6) {
    const league = world.leagues.find((l) => l.id === fixture.leagueId);
    const leagueClubs = world.clubs.filter(
      (c) => c.leagueId === fixture.leagueId && !c.isOuterWorld,
    );
    const table = computeLeagueTable(
      fixture.leagueId,
      leagueClubs.map((c) => c.id),
      world.fixtures,
      { clubs: leagueClubs, league },
    );
    positionByClub = new Map(
      table.map((row) => [row.clubId, { position: row.position, played: row.played }]),
    );
  }

  const expByClub = new Map<string, BoardExpectation>();
  for (const exp of world.boardExpectations ?? []) {
    if (exp.seasonYear === world.seasonYear) {
      expByClub.set(exp.clubId, exp);
    }
  }

  const sides: Array<{
    club: Club;
    opponent: Club;
    isHome: boolean;
    goalsFor: number;
    goalsAgainst: number;
  }> = [
    {
      club: homeClub,
      opponent: awayClub,
      isHome: true,
      goalsFor: report.homeGoals,
      goalsAgainst: report.awayGoals,
    },
    {
      club: awayClub,
      opponent: homeClub,
      isHome: false,
      goalsFor: report.awayGoals,
      goalsAgainst: report.homeGoals,
    },
  ];

  for (const side of sides) {
    const { club, opponent, isHome, goalsFor, goalsAgainst } = side;
    if (club.isOuterWorld) continue;

    const { outcome, delta: baseDelta } = computeBaseResultDelta(
      club,
      opponent,
      isHome,
      goalsFor,
      goalsAgainst,
    );

    const exp = expByClub.get(club.id);
    let posPressure = 0;
    let posGap: number | null = null;
    const tableEntry = positionByClub?.get(club.id);
    if (tableEntry && tableEntry.played >= 6 && exp?.targetMaxPosition) {
      posGap = tableEntry.position - exp.targetMaxPosition;
      if (posGap >= 6) {
        posPressure = -3;
      } else if (posGap >= 3) {
        posPressure = -2;
      } else if (posGap >= 1) {
        posPressure = -1;
      } else if (outcome !== 'L') {
        posPressure = 1;
      }
    }

    // --- User Club ---
    if (club.id === userClubId) {
      const ms = world.managerState;
      if (ms.status === 'SACKED') continue;

      ms.careerRecord = {
        played: ms.careerRecord.played + 1,
        won: ms.careerRecord.won + (outcome === 'W' ? 1 : 0),
        drawn: ms.careerRecord.drawn + (outcome === 'D' ? 1 : 0),
        lost: ms.careerRecord.lost + (outcome === 'L' ? 1 : 0),
        goalsFor: ms.careerRecord.goalsFor + goalsFor,
        goalsAgainst: ms.careerRecord.goalsAgainst + goalsAgainst,
      };

      if (outcome === 'W') {
        ms.lossStreak = 0;
        ms.winStreak += 1;
      } else if (outcome === 'D') {
        ms.lossStreak = 0;
        ms.winStreak = 0;
      } else {
        ms.winStreak = 0;
        ms.lossStreak += 1;
      }

      const streakDelta =
        outcome === 'L'
          ? losingStreakExtraPenalty(ms.lossStreak)
          : outcome === 'W' && ms.winStreak >= 3
            ? 1
            : 0;
      const totalDelta = baseDelta + streakDelta + posPressure;

      const nextConf = clamp(Math.round((club.boardConfidence ?? 70) + totalDelta), 0, 100);
      club.boardConfidence = nextConf;
      ms.performanceScore = clamp(Math.round(ms.performanceScore + totalDelta), 0, 100);
      ms.grade = scoreToManagerGrade(ms.performanceScore);

      // Process any pre-existing Board Ultimatum
      const hadActiveUltimatum = ms.ultimatum !== null;
      if (ms.ultimatum) {
        ms.ultimatum.matchesPlayed += 1;
        ms.ultimatum.pointsEarned += outcome === 'W' ? 3 : outcome === 'D' ? 1 : 0;

        if (ms.ultimatum.pointsEarned >= ms.ultimatum.pointsRequired) {
          const earned = ms.ultimatum.pointsEarned;
          const played = ms.ultimatum.matchesPlayed;
          ms.ultimatum = null;
          club.boardConfidence = clamp((club.boardConfidence ?? 30) + 6, 0, 100);
          ms.performanceScore = clamp(ms.performanceScore + 5, 0, 100);
          ms.grade = scoreToManagerGrade(ms.performanceScore);
          const added = appendInboxDeduped(world, [
            {
              id: `inbox-board-ultimatum-passed-${fixture.id}`,
              date,
              category: 'BOARD',
              subject: 'Board Ultimatum Met: Confidence Restored',
              body: `You collected ${earned} point(s) in ${played} match(es) to satisfy the Board's ultimatum. Your position at ${club.name} is safe for now.`,
              sender: 'Club Chairman',
              read: false,
              mandatoryAction: false,
              relatedClubId: club.id,
            },
          ]);
          inboxItems.push(...added);
        } else if (ms.ultimatum.matchesPlayed >= ms.ultimatum.matchesRequired) {
          const earned = ms.ultimatum.pointsEarned;
          const reqPts = ms.ultimatum.pointsRequired;
          const reqMatches = ms.ultimatum.matchesRequired;
          ms.status = 'SACKED';
          ms.sackReason = `Failed to meet the Board ultimatum (${earned}/${reqPts} points from ${reqMatches} league matches).`;
          ms.ultimatum = null;
          const added = appendInboxDeduped(world, [
            {
              id: `inbox-board-sacked-${fixture.id}`,
              date,
              category: 'BOARD',
              subject: `Dismissed by ${club.name} Board`,
              body: `${club.name} have terminated your contract with immediate effect. Reason: ${ms.sackReason}`,
              sender: 'Club Chairman',
              read: false,
              mandatoryAction: true,
              relatedClubId: club.id,
            },
          ]);
          inboxItems.push(...added);
          syncExpectationStatus(exp, club.boardConfidence, posGap);
          continue;
        }
      }

      // Issue Warning (< 40) or 3-Match Board Ultimatum (< 30) if active
      const { ultimatumJustIssued } = issueUserWarningOrUltimatumIfNeeded(
        world,
        club,
        ms,
        date,
        inboxItems,
      );

      // Deterministic Sacking Probability Roll (< 25 on defeat; 100% at <= 10)
      const currentConf = club.boardConfidence ?? 70;
      if (outcome === 'L' && currentConf < 25) {
        const shouldRoll = currentConf <= 10 || hadActiveUltimatum || !ultimatumJustIssued;
        if (shouldRoll) {
          const sackProb = computeSackingProbability(currentConf, ms.lossStreak);
          if (rng.next() < sackProb) {
            ms.status = 'SACKED';
            ms.sackReason =
              currentConf <= 10
                ? `Board confidence collapsed to ${currentConf}/100 following ${ms.lossStreak} consecutive league defeat(s).`
                : `Dismissed during a ${ms.lossStreak}-match losing streak with board confidence at ${currentConf}/100.`;
            ms.ultimatum = null;
            const added = appendInboxDeduped(world, [
              {
                id: `inbox-board-sacked-${fixture.id}`,
                date,
                category: 'BOARD',
                subject: `Dismissed by ${club.name} Board`,
                body: `${club.name} have relieved you of your duties as manager. Reason: ${ms.sackReason}`,
                sender: 'Club Chairman',
                read: false,
                mandatoryAction: true,
                relatedClubId: club.id,
              },
            ]);
            inboxItems.push(...added);
          }
        }
      }

      syncExpectationStatus(exp, club.boardConfidence ?? 70, posGap);
      continue;
    }

    // --- AI Club Manager ---
    const aiLossStreak = computeAiLossStreak(world, club.id, fixture.leagueId, fixture, outcome);
    const aiStreakDelta = outcome === 'L' ? losingStreakExtraPenalty(aiLossStreak) : 0;
    const aiTotalDelta = baseDelta + aiStreakDelta + posPressure;

    const nextAiConf = clamp(Math.round((club.boardConfidence ?? 70) + aiTotalDelta), 0, 100);
    club.boardConfidence = nextAiConf;

    if (outcome === 'L' && nextAiConf < 25) {
      const sackProb = computeSackingProbability(nextAiConf, aiLossStreak);
      if (rng.next() < sackProb) {
        club.boardConfidence = 68;
        // New manager bounce: small morale boost across the AI squad
        for (const p of world.players) {
          if (p.clubId === club.id) {
            p.morale = clamp(Math.round(p.morale + 5), 10, 100);
          }
        }
        const added = appendInboxDeduped(world, [
          {
            id: `inbox-ai-sack-${fixture.id}-${club.id}`,
            date,
            category: 'NEWS',
            subject: `Manager Sacked: ${club.name} Dismiss Head Coach`,
            body: `Following a damaging run of results (${aiLossStreak} consecutive defeat(s)), the ${club.name} board have dismissed their head coach and appointed a caretaker replacement.`,
            sender: 'European Football Wire',
            read: false,
            mandatoryAction: false,
            relatedClubId: club.id,
          },
        ]);
        inboxItems.push(...added);
      }
    }

    syncExpectationStatus(exp, club.boardConfidence ?? 70, posGap);
  }

  return { inboxItems };
}

/**
 * Monthly financial compliance check for manager performance (Spec 5.8):
 * - FFP `EMBARGO`: `-6` board confidence & performance score penalty + `BOARD` warning.
 * - FFP `AT_RISK` (with projected breach): `-2` penalty + heads-up.
 * - `COMPLIANT` with positive balance: `+1` stability bonus (up to 85).
 */
export function applyMonthlyFinanceManagerCheck(
  world: WorldSnapshot,
  userClubId: string,
  date: string,
): { inboxItems: InboxMessage[] } {
  const inboxItems: InboxMessage[] = [];
  if (!world.managerState) {
    world.managerState = createDefaultManagerState();
  }
  const ms = world.managerState;
  if (ms.status === 'SACKED') {
    return { inboxItems };
  }

  const userClub = world.clubs.find((c) => c.id === userClubId);
  if (!userClub) {
    return { inboxItems };
  }

  const ffp = computeFfpStatus(world, userClubId);
  const monthKey = date.slice(0, 7);

  if (ffp.status === 'EMBARGO') {
    userClub.boardConfidence = clamp((userClub.boardConfidence ?? 70) - 6, 0, 100);
    ms.performanceScore = clamp(ms.performanceScore - 6, 0, 100);
    ms.grade = scoreToManagerGrade(ms.performanceScore);

    const added = appendInboxDeduped(world, [
      {
        id: `inbox-board-ffp-embargo-${monthKey}-${userClubId}`,
        date,
        category: 'BOARD',
        subject: 'Board Concern: FFP Transfer Embargo Active',
        body: `Operating under an FFP Transfer Embargo has damaged Board confidence (-6). ${ffp.summaryMessage}`,
        sender: 'Club Chairman',
        read: false,
        mandatoryAction: false,
        relatedClubId: userClubId,
      },
    ]);
    inboxItems.push(...added);

    issueUserWarningOrUltimatumIfNeeded(world, userClub, ms, date, inboxItems);
  } else if (ffp.status === 'AT_RISK' && ffp.projectedBreachUsd > 0) {
    userClub.boardConfidence = clamp((userClub.boardConfidence ?? 70) - 2, 0, 100);
    ms.performanceScore = clamp(ms.performanceScore - 2, 0, 100);
    ms.grade = scoreToManagerGrade(ms.performanceScore);

    const added = appendInboxDeduped(world, [
      {
        id: `inbox-board-ffp-risk-${monthKey}-${userClubId}`,
        date,
        category: 'BOARD',
        subject: 'Board Financial Warning: FFP Sustainability Risk',
        body: `The Board have flagged an FFP risk in the latest monthly review (-2 confidence). ${ffp.summaryMessage}`,
        sender: 'Club Chairman',
        read: false,
        mandatoryAction: false,
        relatedClubId: userClubId,
      },
    ]);
    inboxItems.push(...added);
  } else if (ffp.status === 'COMPLIANT' && userClub.balanceUsd > 0) {
    if ((userClub.boardConfidence ?? 70) < 85) {
      userClub.boardConfidence = clamp((userClub.boardConfidence ?? 70) + 1, 0, 85);
    }
    if (ms.performanceScore < 85) {
      ms.performanceScore = clamp(ms.performanceScore + 1, 0, 85);
      ms.grade = scoreToManagerGrade(ms.performanceScore);
    }
  }

  const exp = (world.boardExpectations ?? []).find(
    (e) => e.clubId === userClubId && e.seasonYear === world.seasonYear,
  );
  syncExpectationStatus(exp, userClub.boardConfidence ?? 70, null);

  return { inboxItems };
}

/**
 * Returns eligible playable clubs across the 10 divisions currently looking for a manager /
 * under board pressure (excluding `excludedClubId`), falling back to lowest-confidence clubs
 * across divisions so a sacked user always has takeover choices.
 */
export function findAvailableTakeoverClubs(
  world: WorldSnapshot,
  excludedClubId: string,
): Club[] {
  const playable = world.clubs.filter(
    (c) => !c.isOuterWorld && c.id !== excludedClubId,
  );

  const sortedByUrgency = [...playable].sort((a, b) => {
    const confA = a.boardConfidence ?? 70;
    const confB = b.boardConfidence ?? 70;
    if (confA !== confB) return confA - confB;
    if (b.reputation !== a.reputation) return b.reputation - a.reputation;
    return a.id.localeCompare(b.id);
  });

  const underPressure = sortedByUrgency.filter((c) => (c.boardConfidence ?? 70) <= 55);
  if (underPressure.length >= 8) {
    return underPressure.slice(0, 12);
  }

  // Ensure a healthy spread of clubs across Tier 1 & Tier 2 when few clubs are under pressure yet
  const chosen: Club[] = [...underPressure];
  const seen = new Set(chosen.map((c) => c.id));
  for (const club of sortedByUrgency) {
    if (chosen.length >= 12) break;
    if (seen.has(club.id)) continue;
    seen.add(club.id);
    chosen.push(club);
  }
  return chosen;
}

/**
 * Switches the sacked user manager to `newClubId` in the same save world, resetting
 * `boardConfidence` to 65 and `managerState.status` to `'ACTIVE'` while preserving career stats.
 */
export function takeOverClubAfterSacking(
  world: WorldSnapshot,
  newClubId: string,
): { club?: Club; error?: string } {
  if (!world.managerState || world.managerState.status !== 'SACKED') {
    return {
      error: 'You can only take over a new club via sacking recovery after being dismissed by the Board.',
    };
  }

  const club = world.clubs.find((c) => c.id === newClubId && !c.isOuterWorld);
  if (!club) {
    return { error: 'Selected club is not available for takeover.' };
  }

  club.boardConfidence = 65;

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

  const exp = (world.boardExpectations ?? []).find(
    (e) => e.clubId === club.id && e.seasonYear === world.seasonYear,
  );
  if (exp) {
    exp.boardConfidence = 65;
    exp.status = 'ON_TRACK';
  }

  // Clear mandatoryAction on prior dismissal message so Continue is unblocked cleanly
  world.inbox = world.inbox.map((m) =>
    m.id.startsWith('inbox-board-sacked-')
      ? { ...m, read: true, mandatoryAction: false }
      : m,
  );

  appendInboxDeduped(world, [
    {
      id: `inbox-board-appointed-${world.currentDate}-${club.id}`,
      date: world.currentDate,
      category: 'BOARD',
      subject: `Welcome to ${club.name}`,
      body: `The ${club.name} board are delighted to appoint you as the new manager. Board confidence starts at 65/100 — best of luck turning the campaign around!`,
      sender: 'Club Chairman',
      read: false,
      mandatoryAction: false,
      relatedClubId: club.id,
    },
  ]);

  return { club };
}
