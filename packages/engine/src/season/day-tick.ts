import { createRng, type SeededRng } from '../prng.js';
import {
  processMonthlyFinances,
  recordMatchdayFinancesAndBonuses,
} from '../finances/ledger.js';
import { resolveBackgroundMatch } from '../match/ai-resolver.js';
import {
  checkShortlistAndExpiryAlerts,
  tickAiTransferMarket,
} from '../transfers/ai-market.js';
import { settlePendingTransfersForDate } from '../transfers/executor.js';
import {
  diffIsoDays,
  getTransferWindowStatus,
} from '../transfers/windows.js';
import type {
  Club,
  Fixture,
  InboxMessage,
  Player,
  WorldSnapshot,
} from '../types/domain.js';
import type { MatchReport } from '../types/match.js';
import type { CupTie } from '../types/m5.js';
import type { Tactic } from '../types/tactics.js';
import {
  generateAnnualYouthIntake,
  simulateU21FixturesForDate,
} from '../academy/academy.js';
import { assessPlayerInjuryRisk } from '../medical/medical.js';
import {
  advanceScoutingAssignments,
  applyDelegatedScouting,
} from '../scouting/scouting.js';
import {
  applyDelegatedTraining,
  getOrDefaultClubTrainingPlan,
  processWeeklyTraining,
} from '../training/training.js';
import { createDefaultManagerState } from '../world/generator.js';
import { processDueBoardRequests } from '../board/board.js';
import { evaluatePlayingTimeConcerns } from '../dynamics/dynamics.js';
import {
  ensureVacanciesForUnemployed,
  processAiManagerChurn,
} from '../jobs/job-market.js';
import {
  delegatePressConference,
  generatePressConference,
} from '../media/press.js';
import {
  applyMonthlyFinanceManagerCheck,
  scoreMatchForManager,
} from './manager-performance.js';
import { resolveEligibleMatchTactic } from './standings.js';
import { processDomesticCupDay } from '../competitions/cups.js';
import { processEuropeanMatchday } from '../competitions/europe.js';
import { processInternationalBreak } from '../internationals/internationals.js';

export type DayTickStopReason =
  | 'USER_MATCH'
  | 'MANDATORY_INBOX'
  | 'DEADLINE_DAY'
  | 'SACKED'
  | 'SEASON_COMPLETE'
  | 'NONE';

export interface DayTickResult {
  world: WorldSnapshot;
  resolvedFixtures: Fixture[];
  newInboxItems: InboxMessage[];
  stopReason: DayTickStopReason;
}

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

function addUtcDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function hashString32(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function getClubNationCode(world: WorldSnapshot, club: Club | undefined): string {
  if (!club) return 'ENG';
  const nation = world.nations.find((n) => n.id === club.nationId);
  if (nation?.code) return nation.code;
  const cleaned = club.nationId.replace(/^nation-/i, '').toUpperCase();
  return cleaned.length === 3 ? cleaned : 'ENG';
}

function cloneTacticsMap(tactics: Record<string, Tactic>): Record<string, Tactic> {
  const cloned: Record<string, Tactic> = {};
  for (const [clubId, tac] of Object.entries(tactics)) {
    cloned[clubId] = {
      ...tac,
      slots: tac.slots.map((s) => ({ ...s })),
      benchIds: [...tac.benchIds],
      instructions: { ...tac.instructions },
    };
  }
  return cloned;
}

function cloneMilestone2State(world: WorldSnapshot): Pick<
  WorldSnapshot,
  | 'transferOffers'
  | 'contractNegotiations'
  | 'activeLoans'
  | 'pendingTransfers'
  | 'installmentSchedules'
  | 'transferClauses'
  | 'transferHistory'
  | 'shortlist'
  | 'financeLedger'
  | 'boardExpectations'
  | 'managerState'
> {
  return {
    transferOffers: (world.transferOffers ?? []).map((o) => ({
      ...o,
      installments: o.installments ? { ...o.installments } : null,
      bonuses: { ...o.bonuses },
      negotiationLog: o.negotiationLog.map((e) => ({ ...e })),
    })),
    contractNegotiations: (world.contractNegotiations ?? []).map((n) => ({
      ...n,
      currentDemand: { ...n.currentDemand },
      lastOffer: n.lastOffer ? { ...n.lastOffer } : null,
      negotiationLog: n.negotiationLog.map((e) => ({ ...e })),
    })),
    activeLoans: (world.activeLoans ?? []).map((l) => ({
      ...l,
      preAgreedContract: l.preAgreedContract ? { ...l.preAgreedContract } : null,
    })),
    pendingTransfers: (world.pendingTransfers ?? []).map((pt) => ({
      ...pt,
      bonuses: { ...pt.bonuses },
      contractTerms: pt.contractTerms ? { ...pt.contractTerms } : null,
      loanTerms: pt.loanTerms ? { ...pt.loanTerms } : null,
    })),
    installmentSchedules: (world.installmentSchedules ?? []).map((s) => ({ ...s })),
    transferClauses: (world.transferClauses ?? []).map((c) => ({ ...c })),
    transferHistory: [...(world.transferHistory ?? [])],
    shortlist: [...(world.shortlist ?? [])],
    financeLedger: [...(world.financeLedger ?? [])],
    boardExpectations: (world.boardExpectations ?? []).map((e) => ({ ...e })),
    managerState: world.managerState
      ? {
          ...world.managerState,
          careerRecord: { ...world.managerState.careerRecord },
          ultimatum: world.managerState.ultimatum
            ? { ...world.managerState.ultimatum }
            : null,
        }
      : createDefaultManagerState(),
  };
}

function isUtcMonday(isoDate: string): boolean {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay() === 1;
}

function cloneMilestone3State(world: WorldSnapshot): Pick<
  WorldSnapshot,
  | 'revealAttributes'
  | 'scoutingAssignments'
  | 'scoutingKnowledge'
  | 'trainingPlans'
  | 'playerTrainingFocus'
  | 'developmentLog'
  | 'u21Fixtures'
  | 'youthIntakes'
  | 'staffCoachingAssignments'
  | 'clubDelegation'
> {
  return {
    revealAttributes: Boolean(world.revealAttributes),
    scoutingAssignments: (world.scoutingAssignments ?? []).map((a) => ({ ...a })),
    scoutingKnowledge: (world.scoutingKnowledge ?? []).map((k) => ({ ...k })),
    trainingPlans: (world.trainingPlans ?? []).map((t) => ({ ...t })),
    playerTrainingFocus: (world.playerTrainingFocus ?? []).map((f) => ({ ...f })),
    developmentLog: (world.developmentLog ?? []).map((l) => ({ ...l })),
    u21Fixtures: (world.u21Fixtures ?? []).map((fx) => ({ ...fx })),
    youthIntakes: (world.youthIntakes ?? []).map((y) => ({ ...y, player: { ...y.player } })),
    staffCoachingAssignments: (world.staffCoachingAssignments ?? []).map((a) => ({ ...a })),
    clubDelegation: (world.clubDelegation ?? []).map((d) => ({ ...d })),
  };
}

function cloneMilestone4State(world: WorldSnapshot): Pick<
  WorldSnapshot,
  | 'playerConcerns'
  | 'playerPromises'
  | 'dynamicsLog'
  | 'pressConferences'
  | 'boardRequests'
  | 'jobVacancies'
  | 'managerHistory'
  | 'mediaHeat'
  | 'lastTeamMeetingDate'
> {
  return {
    playerConcerns: (world.playerConcerns ?? []).map((c) => ({ ...c })),
    playerPromises: (world.playerPromises ?? []).map((p) => ({ ...p })),
    dynamicsLog: (world.dynamicsLog ?? []).map((e) => ({ ...e })),
    pressConferences: (world.pressConferences ?? []).map((pc) => ({
      ...pc,
      questions: pc.questions.map((q) => ({ ...q, options: q.options.map((o) => ({ ...o })) })),
      answers: { ...pc.answers },
    })),
    boardRequests: (world.boardRequests ?? []).map((r) => ({ ...r })),
    jobVacancies: (world.jobVacancies ?? []).map((v) => ({
      ...v,
      interviewQuestions: v.interviewQuestions
        ? v.interviewQuestions.map((q) => ({ ...q, options: q.options.map((o) => ({ ...o })) }))
        : undefined,
    })),
    managerHistory: (world.managerHistory ?? []).map((h) => ({ ...h })),
    mediaHeat: world.mediaHeat ?? 20,
    lastTeamMeetingDate: world.lastTeamMeetingDate ?? null,
  };
}

function cloneMilestone5State(world: WorldSnapshot): Pick<
  WorldSnapshot,
  | 'cupCompetitions'
  | 'cupTies'
  | 'europeanStandings'
  | 'awardsHistory'
  | 'trophies'
  | 'internationalStats'
  | 'internationalTournaments'
> {
  return {
    cupCompetitions: (world.cupCompetitions ?? []).map((c) => ({ ...c })),
    cupTies: (world.cupTies ?? []).map((t) => ({ ...t })),
    europeanStandings: (world.europeanStandings ?? []).map((r) => ({ ...r })),
    awardsHistory: (world.awardsHistory ?? []).map((a) => ({ ...a })),
    trophies: (world.trophies ?? []).map((t) => ({ ...t })),
    internationalStats: (world.internationalStats ?? []).map((s) => ({ ...s })),
    internationalTournaments: (world.internationalTournaments ?? []).map((t) => ({ ...t })),
  };
}

function getClubRecentForm(
  fixtures: Fixture[],
  clubId: string,
  limit = 5,
): Array<'W' | 'D' | 'L'> {
  return fixtures
    .filter(
      (f) =>
        f.status === 'PLAYED' &&
        f.homeGoals !== null &&
        f.awayGoals !== null &&
        (f.homeClubId === clubId || f.awayClubId === clubId),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.round - a.round)
    .slice(0, limit)
    .reverse()
    .map((f) => {
      const gf = f.homeClubId === clubId ? f.homeGoals! : f.awayGoals!;
      const ga = f.homeClubId === clubId ? f.awayGoals! : f.homeGoals!;
      return gf > ga ? 'W' : gf < ga ? 'L' : 'D';
    });
}

/**
 * Ensures a post-match press conference exists for a completed user fixture.
 * Auto-delegates if `clubDelegation.delegatePress` is enabled.
 */
export function applyPostMatchPressIfNeeded(
  world: WorldSnapshot,
  fixture: Fixture,
  userClubId: string,
  rng: SeededRng,
): InboxMessage[] {
  if (fixture.homeClubId !== userClubId && fixture.awayClubId !== userClubId) {
    return [];
  }
  if (!world.pressConferences) {
    world.pressConferences = [];
  }
  const confId = `press-post_match-${fixture.id}`;
  if (world.pressConferences.some((pc) => pc.id === confId || (pc.fixtureId === fixture.id && pc.kind === 'POST_MATCH'))) {
    return [];
  }

  const userClub = world.clubs.find((c) => c.id === userClubId);
  const oppId = fixture.homeClubId === userClubId ? fixture.awayClubId : fixture.homeClubId;
  const oppClub = world.clubs.find((c) => c.id === oppId);
  if (!userClub || !oppClub) return [];

  const conf = generatePressConference(
    fixture,
    'POST_MATCH',
    userClub,
    oppClub,
    world.managerState,
    world.currentDate,
    rng,
  );

  const delegation = (world.clubDelegation ?? []).find((d) => d.clubId === userClubId);
  if (delegation?.delegatePress) {
    const res = delegatePressConference(
      conf,
      userClub,
      world.players,
      world.staff,
      world.managerState,
      world.currentDate,
      rng.fork(77),
    );
    world.pressConferences.push(res.conference);
    world.mediaHeat = clamp((world.mediaHeat ?? 20) + res.mediaHeatDelta, 0, 100);
    if (!world.dynamicsLog) world.dynamicsLog = [];
    world.dynamicsLog.push(res.event);
    return [res.inboxMessage];
  }

  world.pressConferences.push(conf);
  return [];
}

function applyMatchReportEffects(
  playerMap: Map<string, Player>,
  clubMap: Map<string, Club>,
  squadByClub: Map<string, Player[]>,
  fixture: Fixture,
  report: MatchReport,
  date: string,
  userClubId: string,
  newInboxItems: InboxMessage[],
): void {
  const homeWon = report.homeGoals > report.awayGoals;
  const awayWon = report.awayGoals > report.homeGoals;
  const isDraw = report.homeGoals === report.awayGoals;

  const participantIds = new Set<string>([
    ...Object.keys(report.playerRatings),
    ...Object.keys(report.playerStats ?? {}),
  ]);

  // Tick down active suspensions for both clubs before applying new red cards
  for (const clubId of [fixture.homeClubId, fixture.awayClubId]) {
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
    if (!p) continue;

    const summary = report.playerStats?.[playerId];
    const rating = summary?.rating ?? report.playerRatings[playerId] ?? 6.5;
    const fatigueDrop = report.fatigueDelta[playerId] ?? 0;

    p.condition = clamp(round1(p.condition - fatigueDrop), 15, 100);
    p.fatigue = clamp(round1(p.fatigue + fatigueDrop * 0.45), 0, 100);
    const minutes = summary?.minutes ?? 90;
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

    const isHome = p.clubId === fixture.homeClubId;
    const teamWon = isHome ? homeWon : awayWon;
    const resultMorale = teamWon ? 4.5 : isDraw ? 0.5 : -4.0;
    const ratingMorale = (rating - 6.7) * 2.2;
    p.morale = clamp(Math.round(p.morale + resultMorale + ratingMorale), 10, 100);

    if ((summary?.redCards ?? 0) > 0) {
      p.suspendedMatches += 1;
    }
  }

  for (const inj of report.injuries) {
    const p = playerMap.get(inj.playerId);
    if (!p) continue;
    p.injuryDaysRemaining = Math.max(p.injuryDaysRemaining, inj.days);
    p.injuryType = inj.type;
    p.knockSeverity = 2;

    if (p.clubId === userClubId) {
      newInboxItems.push({
        id: `inbox-inj-${fixture.id}-${p.id}`,
        date,
        category: 'INJURY',
        subject: `Injury Update: ${p.shortName}`,
        body: `${p.name} suffered a ${inj.type} during the match and is expected to miss around ${inj.days} days.`,
        sender: 'Head Physio',
        read: false,
        relatedFixtureId: fixture.id,
        relatedClubId: p.clubId,
        relatedPlayerId: p.id,
      });
    }
  }

  for (const [clubId, won] of [
    [fixture.homeClubId, homeWon],
    [fixture.awayClubId, awayWon],
  ] as const) {
    const club = clubMap.get(clubId);
    if (club) {
      const current = club.tacticalCohesion ?? 72;
      club.tacticalCohesion = clamp(round1(current + (won ? 0.25 : isDraw ? 0.12 : 0.04)), 20, 100);
    }
  }
}

function mergeInboxMessages(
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
 * Pure helper applying a completed MatchReport (e.g. from LiveMatchSession) onto a WorldSnapshot,
 * updating fixture scoreline, matchReports, player condition/fatigue/stats/form/morale/injuries,
 * matchday revenue/bonuses/clauses, manager performance scoring, and inbox alerts.
 */
export function applyMatchReportToWorld(
  world: WorldSnapshot,
  fixtureId: string,
  report: MatchReport,
  userClubId: string,
): { world: WorldSnapshot; newInboxItems: InboxMessage[] } {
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

  const newInboxItems: InboxMessage[] = [];
  let targetFixture: Fixture | null = null;
  const fixtures = world.fixtures.map((f) => {
    if (f.id !== fixtureId) return f;
    const homeClub = clubMap.get(f.homeClubId);
    const fallbackAttendance = homeClub
      ? Math.round(
          homeClub.stadiumCapacity *
            clamp(0.68 + (homeClub.reputation - 4000) / 14000, 0.52, 0.99),
        )
      : undefined;
    targetFixture = {
      ...f,
      status: 'PLAYED',
      homeGoals: report.homeGoals,
      awayGoals: report.awayGoals,
      attendance: f.attendance ?? fallbackAttendance,
    };
    return targetFixture;
  });

  const m2State = cloneMilestone2State(world);
  const m4State = cloneMilestone4State(world);
  const nextWorld: WorldSnapshot = {
    ...world,
    ...m2State,
    ...m4State,
    clubs: Array.from(clubMap.values()),
    players: Array.from(playerMap.values()),
    fixtures,
    matchReports: {
      ...(world.matchReports ?? {}),
      [fixtureId]: report,
    },
    inbox: world.inbox.map((m) => ({ ...m })),
  };

  if (targetFixture) {
    const matchInbox: InboxMessage[] = [];
    applyMatchReportEffects(
      playerMap,
      clubMap,
      squadByClub,
      targetFixture,
      report,
      world.currentDate,
      userClubId,
      matchInbox,
    );
    mergeInboxMessages(nextWorld, matchInbox, newInboxItems);

    recordMatchdayFinancesAndBonuses(nextWorld, targetFixture, report);

    const scoreRng = createRng((world.seed ^ hashString32(fixtureId)) >>> 0);
    const mgrRes = scoreMatchForManager(nextWorld, targetFixture, report, userClubId, scoreRng);
    mergeInboxMessages(nextWorld, mgrRes.inboxItems, newInboxItems);

    const pressInbox = applyPostMatchPressIfNeeded(
      nextWorld,
      targetFixture,
      userClubId,
      scoreRng.fork(55),
    );
    mergeInboxMessages(nextWorld, pressInbox, newInboxItems);
  }

  return {
    world: nextWorld,
    newInboxItems,
  };
}

/**
 * Advances the career world by one UTC calendar day:
 * - Immediately stops with `SACKED` if `managerState.status === 'SACKED'`.
 * - Recovers player condition/fatigue and ticks down injuries scaled by club medical staff + facilities.
 * - Settles pending transfers due today, expires stale transfer offers & contract negotiations.
 * - On the 1st of the month, runs monthly finance ledger + FFP manager check.
 * - Runs AI transfer market simulation + shortlist/contract-expiry/loan-option alerts.
 * - Resolves non-user fixtures scheduled up to `nextDate`, recording matchday finances & manager scores.
 * - Detects Deadline Day for the user's nation and returns a clean `stopReason`.
 */
export function advanceOneDay(
  world: WorldSnapshot,
  userClubId: string,
  rng: SeededRng,
): DayTickResult {
  if (world.managerState?.status === 'SACKED') {
    return {
      world,
      resolvedFixtures: [],
      newInboxItems: [],
      stopReason: 'SACKED',
    };
  }

  const nextDate = addUtcDaysIso(world.currentDate, 1);
  const rehabRng = rng.fork(101);
  const matchRng = rng.fork(202);
  const managerRng = rng.fork(303);
  const marketRng = rng.fork(404);

  const clubMap = new Map<string, Club>();
  for (const c of world.clubs) {
    clubMap.set(c.id, {
      ...c,
      facilities: { ...c.facilities },
      staffSummary: { ...c.staffSummary },
      rivalClubIds: c.rivalClubIds ? [...c.rivalClubIds] : undefined,
    });
  }

  const newInboxItems: InboxMessage[] = [];
  const recoveryInbox: InboxMessage[] = [];
  const players: Player[] = [];
  const playerMap = new Map<string, Player>();

  // 1. Daily recovery & injury rehab countdown scaled by club medical staff + facilities
  for (const rawPlayer of world.players) {
    const p: Player = {
      ...rawPlayer,
      seasonStats: { ...rawPlayer.seasonStats },
      recentRatings: rawPlayer.recentRatings ? [...rawPlayer.recentRatings] : [],
      loanInfo: rawPlayer.loanInfo ? { ...rawPlayer.loanInfo } : rawPlayer.loanInfo,
    };
    const club = clubMap.get(p.clubId);
    const medFac = club ? clamp(club.facilities.medical, 1, 20) : 10;
    const medStaff = club ? clamp(club.staffSummary.medical, 1, 20) : 10;
    const sciStaff = club ? clamp(club.staffSummary.sportsScience, 1, 20) : 10;
    const trainFac = club ? clamp(club.facilities.training, 1, 20) : 10;

    const medicalComposite = medFac * 0.35 + medStaff * 0.4 + sciStaff * 0.25;
    const medicalDelta = (medicalComposite - 10) / 10;
    const natFitDelta = (clamp(p.physical.naturalFitness, 1, 20) - 10) / 10;

    if (p.injuryDaysRemaining > 0) {
      let rehabTick = 1;
      if (p.injuryDaysRemaining >= 3 && medicalComposite >= 13.5) {
        const bonusChance = clamp((medicalComposite - 13) * 0.06, 0, 0.42);
        if (rehabRng.next() < bonusChance) {
          rehabTick += 1;
        }
      }
      p.injuryDaysRemaining = Math.max(0, p.injuryDaysRemaining - rehabTick);
      if (p.injuryDaysRemaining === 0) {
        const recoveredFrom = p.injuryType ?? 'injury';
        p.injuryType = null;
        p.knockSeverity = 0;
        p.playThroughKnock = false;
        p.condition = clamp(Math.max(p.condition, 78), 70, 88);
        p.sharpness = clamp(round1(p.sharpness - 4), 42, 100);

        if (p.clubId === userClubId) {
          recoveryInbox.push({
            id: `inbox-recovered-${nextDate}-${p.id}`,
            date: nextDate,
            category: 'INJURY',
            subject: `${p.shortName} Returns to Training`,
            body: `${p.name} has recovered from ${recoveredFrom} and is available for selection again.`,
            sender: 'Head Physio',
            read: false,
            relatedClubId: p.clubId,
            relatedPlayerId: p.id,
          });
        }
      }
    } else {
      if (p.knockSeverity > 0) {
        p.knockSeverity = Math.max(0, p.knockSeverity - 1) as 0 | 1 | 2;
        if (p.knockSeverity === 0) {
          p.playThroughKnock = false;
        }
      }

      const isResting = (p.restDaysRemaining ?? 0) > 0;
      if (isResting) {
        p.restDaysRemaining = Math.max(0, (p.restDaysRemaining ?? 0) - 1);
      }

      const restBonus = isResting ? 1.35 : p.lightRehab ? 1.15 : 1.0;
      const condRec = 7.2 * restBonus * (1 + medicalDelta * 0.28 + natFitDelta * 0.14);
      p.condition = clamp(round1(p.condition + condRec), 15, 100);

      const fatigueDecay = 5.4 * restBonus * (1 + medicalDelta * 0.3 + natFitDelta * 0.12);
      p.fatigue = clamp(round1(p.fatigue - fatigueDecay), 0, 100);

      const sharpnessTarget = 64 + trainFac * 0.9;
      if (p.sharpness < sharpnessTarget) {
        p.sharpness = clamp(round1(p.sharpness + 1.2 + (trainFac - 10) * 0.08), 0, 100);
      } else if (p.sharpness > sharpnessTarget + 8) {
        p.sharpness = clamp(round1(p.sharpness - 0.35), 0, 100);
      }

      if (p.morale < 70) {
        p.morale = clamp(round1(p.morale + 0.25), 10, 100);
      } else if (p.morale > 76) {
        p.morale = clamp(round1(p.morale - 0.2), 10, 100);
      }
    }

    players.push(p);
    playerMap.set(p.id, p);
  }

  const m2State = cloneMilestone2State(world);
  const m3State = cloneMilestone3State(world);
  const m4State = cloneMilestone4State(world);
  const m5State = cloneMilestone5State(world);
  const nextMatchReports: Record<string, MatchReport> = { ...(world.matchReports ?? {}) };
  const nextWorld: WorldSnapshot = {
    ...world,
    ...m2State,
    ...m3State,
    ...m4State,
    ...m5State,
    currentDate: nextDate,
    clubs: Array.from(clubMap.values()),
    players,
    tactics: cloneTacticsMap(world.tactics),
    fixtures: world.fixtures,
    matchReports: nextMatchReports,
    inbox: world.inbox.map((m) => ({ ...m })),
  };

  mergeInboxMessages(nextWorld, recoveryInbox, newInboxItems);

  // 1b. Daily M3 Scouting, Delegation, Weekly Training (Mon), U21 League (Mon) & Annual Youth Intake (Mar 15)
  applyDelegatedScouting(nextWorld, userClubId, nextDate);
  advanceScoutingAssignments(nextWorld, nextDate, userClubId);

  // 1c. Daily M4 due board facility/stadium upgrades
  const dueBoard = processDueBoardRequests(nextWorld, nextDate);
  mergeInboxMessages(nextWorld, dueBoard.inboxItems, newInboxItems);

  if (isUtcMonday(nextDate)) {
    applyDelegatedTraining(nextWorld, userClubId, nextDate);
    processWeeklyTraining(nextWorld, nextDate, userClubId);
    simulateU21FixturesForDate(nextWorld, nextDate, rng.fork(606));

    // Weekly M4 dynamics & AI manager churn
    const userClubForDyn = clubMap.get(userClubId);
    if (userClubForDyn) {
      const recentForm = getClubRecentForm(nextWorld.fixtures, userClubId, 5);
      const dynRes = evaluatePlayingTimeConcerns(
        userClubForDyn,
        nextWorld.players,
        nextWorld.playerConcerns ?? [],
        nextWorld.playerPromises ?? [],
        nextDate,
        rng.fork(808),
        recentForm,
      );
      nextWorld.playerConcerns = dynRes.concerns;
      nextWorld.playerPromises = dynRes.promises;
      if (dynRes.events.length > 0) {
        nextWorld.dynamicsLog = [...(nextWorld.dynamicsLog ?? []), ...dynRes.events];
      }
    }
    processAiManagerChurn(nextWorld, nextDate, rng.fork(909), userClubId);
  }

  if (nextDate.endsWith('-03-15')) {
    const intake = generateAnnualYouthIntake(nextWorld, userClubId, nextDate, rng.fork(707));
    if (intake.length > 0) {
      mergeInboxMessages(
        nextWorld,
        [
          {
            id: `inbox-youth-intake-${nextWorld.seasonYear}`,
            date: nextDate,
            category: 'TRAINING',
            subject: 'Annual Youth Intake Has Arrived!',
            body: `${intake.length} academy prospects are ready for evaluation in your Youth Academy. Sign promising players to U21 contracts, promote them straight to the first team, or release them.`,
            sender: 'Head of Youth Development',
            read: false,
            mandatoryAction: false,
            relatedClubId: userClubId,
          },
        ],
        newInboxItems,
      );
    }
  }

  // 2. Settle due pending transfers for nextDate
  const settledPending = settlePendingTransfersForDate(nextWorld, nextDate);
  mergeInboxMessages(nextWorld, settledPending.inboxItems, newInboxItems);

  // 3. Expire stale contract negotiations & transfer offers past expiresDate (releasing reserved budget & clearing mandatoryAction)
  const expiredOfferIds = new Set<string>();
  const offerById = new Map((nextWorld.transferOffers ?? []).map((o) => [o.id, o]));
  const activeNegotiationOfferIds = new Set<string>();

  for (const neg of nextWorld.contractNegotiations ?? []) {
    if (neg.status !== 'OPEN' && neg.status !== 'COUNTERED') continue;
    if (diffIsoDays(neg.createdDate, nextDate) > 14) {
      neg.status = 'EXPIRED';
      if (neg.linkedOfferId) {
        const linked = offerById.get(neg.linkedOfferId);
        if (
          linked &&
          (linked.status === 'CONTRACT_STAGE' ||
            linked.status === 'ACCEPTED' ||
            linked.status === 'NEGOTIATING' ||
            linked.status === 'COUNTERED')
        ) {
          linked.status = 'EXPIRED';
          expiredOfferIds.add(linked.id);
        }
      }
    } else if (neg.linkedOfferId) {
      activeNegotiationOfferIds.add(neg.linkedOfferId);
    }
  }

  for (const offer of nextWorld.transferOffers ?? []) {
    if (offer.expiresDate >= nextDate) continue;
    if (offer.status === 'NEGOTIATING' || offer.status === 'COUNTERED') {
      offer.status = 'EXPIRED';
      expiredOfferIds.add(offer.id);
    } else if (
      (offer.status === 'ACCEPTED' || offer.status === 'CONTRACT_STAGE') &&
      !activeNegotiationOfferIds.has(offer.id)
    ) {
      offer.status = 'EXPIRED';
      expiredOfferIds.add(offer.id);
    }
  }

  if (expiredOfferIds.size > 0) {
    for (const msg of nextWorld.inbox) {
      if (msg.relatedOfferId && expiredOfferIds.has(msg.relatedOfferId) && msg.mandatoryAction) {
        msg.mandatoryAction = false;
      }
    }
  }

  // 4. Monthly financial tick + FFP manager check on 1st of month
  if (nextDate.endsWith('-01')) {
    processMonthlyFinances(nextWorld, nextDate);
    const finCheck = applyMonthlyFinanceManagerCheck(nextWorld, userClubId, nextDate);
    mergeInboxMessages(nextWorld, finCheck.inboxItems, newInboxItems);
  }

  // 5. AI Transfer Market daily tick
  const aiMarketRes = tickAiTransferMarket(nextWorld, userClubId, marketRng);
  mergeInboxMessages(nextWorld, aiMarketRes.inboxItems, newInboxItems);

  // 6. Shortlist swoop, Jan 1 contract expiry summary & May loan buy-option alerts
  const alertItems = checkShortlistAndExpiryAlerts(nextWorld, userClubId, nextDate);
  mergeInboxMessages(nextWorld, alertItems, newInboxItems);

  // Rebuild squadByClub after any transfers/loans settled today before resolving matches
  const squadByClub = new Map<string, Player[]>();
  for (const p of nextWorld.players) {
    const list = squadByClub.get(p.clubId) ?? [];
    list.push(p);
    squadByClub.set(p.clubId, list);
  }

  // 7. Partition & resolve non-user fixtures scheduled up to nextDate
  let userFixtureToday: Fixture | null = null;
  const resolvedFixtures: Fixture[] = [];
  const pendingPostMatchTasks: Array<{ fixture: Fixture; report: MatchReport }> = [];

  const fixtures = world.fixtures.map((rawFix) => {
    if (rawFix.status !== 'SCHEDULED' || rawFix.date > nextDate) {
      return rawFix;
    }

    const isUserMatch = rawFix.homeClubId === userClubId || rawFix.awayClubId === userClubId;
    if (rawFix.date <= nextDate && isUserMatch) {
      if (!userFixtureToday || rawFix.date < userFixtureToday.date) {
        userFixtureToday = rawFix;
      }
      return rawFix;
    }

    const homeClub = clubMap.get(rawFix.homeClubId);
    const awayClub = clubMap.get(rawFix.awayClubId);
    if (!homeClub || !awayClub) return rawFix;

    const homeSquad = squadByClub.get(homeClub.id) ?? [];
    const awaySquad = squadByClub.get(awayClub.id) ?? [];
    const homeTactic = resolveEligibleMatchTactic(homeClub, homeSquad, nextWorld.tactics);
    const awayTactic = resolveEligibleMatchTactic(awayClub, awaySquad, nextWorld.tactics);

    const matchSeed = matchRng.int(1, 0x7fffffff);
    const report = resolveBackgroundMatch({
      fixtureId: rawFix.id,
      seed: matchSeed,
      homeClub,
      awayClub,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
      isDerby: rawFix.isDerby,
    });

    const updatedFixture: Fixture = {
      ...rawFix,
      status: 'PLAYED',
      homeGoals: report.homeGoals,
      awayGoals: report.awayGoals,
      attendance: Math.round(
        homeClub.stadiumCapacity *
          clamp(0.68 + (homeClub.reputation - 4000) / 14000, 0.52, 0.99),
      ),
    };

    nextMatchReports[updatedFixture.id] = report;
    resolvedFixtures.push(updatedFixture);

    const matchInbox: InboxMessage[] = [];
    applyMatchReportEffects(
      playerMap,
      clubMap,
      squadByClub,
      updatedFixture,
      report,
      nextDate,
      userClubId,
      matchInbox,
    );
    mergeInboxMessages(nextWorld, matchInbox, newInboxItems);
    pendingPostMatchTasks.push({ fixture: updatedFixture, report });

    return updatedFixture;
  });

  nextWorld.fixtures = fixtures;

  // Record matchday finances, bonuses, clauses, and manager scoring with updated fixtures table
  for (const { fixture, report } of pendingPostMatchTasks) {
    recordMatchdayFinancesAndBonuses(nextWorld, fixture, report);
    const mgrRes = scoreMatchForManager(nextWorld, fixture, report, userClubId, managerRng);
    mergeInboxMessages(nextWorld, mgrRes.inboxItems, newInboxItems);
  }

  // 7b. Milestone 5 daily hooks: FIFA international breaks/tournaments, Domestic Cups, European Competitions
  const intlRes = processInternationalBreak(nextWorld, nextDate, rng.fork(1313), userClubId);
  mergeInboxMessages(nextWorld, intlRes.inboxItems, newInboxItems);

  const dueUserCupTies = (nextWorld.cupTies ?? [])
    .filter(
      (t) =>
        t.status === 'SCHEDULED' &&
        t.date <= nextDate &&
        (t.homeClubId === userClubId || t.awayClubId === userClubId),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const userCupTieToday: CupTie | null = dueUserCupTies[0] ?? null;
  const deferUserTieId =
    nextWorld.managerState?.status !== 'SACKED' ? userCupTieToday?.id : undefined;

  const cupRes = processDomesticCupDay(
    nextWorld,
    nextDate,
    rng.fork(1414),
    userClubId,
    deferUserTieId,
  );
  mergeInboxMessages(nextWorld, cupRes.inboxItems, newInboxItems);

  const euroRes = processEuropeanMatchday(
    nextWorld,
    nextDate,
    rng.fork(1515),
    userClubId,
    deferUserTieId,
  );
  mergeInboxMessages(nextWorld, euroRes.inboxItems, newInboxItems);

  // 8. Check Transfer Deadline Day for user's nation
  const userClub = clubMap.get(userClubId);
  const userNationCode = getClubNationCode(nextWorld, userClub);
  const userWindowStatus = getTransferWindowStatus(
    userNationCode,
    nextDate,
    nextWorld.seasonYear,
  );
  const isUserDeadlineDay = userWindowStatus.isDeadlineDay;

  if (isUserDeadlineDay) {
    const windowLabel = userWindowStatus.windowName === 'SUMMER' ? 'Summer' : 'Winter';
    const deadlineMsg: InboxMessage = {
      id: `inbox-deadline-${nextDate}-${userNationCode}`,
      date: nextDate,
      category: 'TRANSFER',
      subject: `Transfer Deadline Day (${windowLabel} Window)`,
      body: `Today (${nextDate}) is the final day of the ${windowLabel} transfer window in ${userNationCode}. Complete any last-minute permanent signings or loans before continuing past the deadline.`,
      sender: 'Director of Football',
      read: false,
      mandatoryAction: false,
      relatedClubId: userClubId,
    };
    mergeInboxMessages(nextWorld, [deadlineMsg], newInboxItems);
  }

  // 8b. Generate pre-match press conference 1 day before user's fixture (auto-delegate if enabled)
  const tomorrow = addUtcDaysIso(nextDate, 1);
  const tomorrowUserFix = nextWorld.fixtures.find(
    (f) =>
      f.status === 'SCHEDULED' &&
      f.date === tomorrow &&
      (f.homeClubId === userClubId || f.awayClubId === userClubId),
  );
  if (tomorrowUserFix) {
    if (!nextWorld.pressConferences) {
      nextWorld.pressConferences = [];
    }
    const alreadyExists = nextWorld.pressConferences.some(
      (pc) => pc.fixtureId === tomorrowUserFix.id && pc.kind === 'PRE_MATCH',
    );
    if (!alreadyExists && userClub) {
      const oppId =
        tomorrowUserFix.homeClubId === userClubId
          ? tomorrowUserFix.awayClubId
          : tomorrowUserFix.homeClubId;
      const oppClub = clubMap.get(oppId);
      if (oppClub) {
        const preConf = generatePressConference(
          tomorrowUserFix,
          'PRE_MATCH',
          userClub,
          oppClub,
          nextWorld.managerState,
          nextDate,
          rng.fork(1111),
        );
        const delegation = (nextWorld.clubDelegation ?? []).find((d) => d.clubId === userClubId);
        if (delegation?.delegatePress) {
          const delegatedRes = delegatePressConference(
            preConf,
            userClub,
            nextWorld.players,
            nextWorld.staff,
            nextWorld.managerState,
            nextDate,
            rng.fork(1112),
          );
          nextWorld.pressConferences.push(delegatedRes.conference);
          nextWorld.mediaHeat = clamp(
            (nextWorld.mediaHeat ?? 20) + delegatedRes.mediaHeatDelta,
            0,
            100,
          );
          nextWorld.dynamicsLog = [...(nextWorld.dynamicsLog ?? []), delegatedRes.event];
          mergeInboxMessages(nextWorld, [delegatedRes.inboxMessage], newInboxItems);
        } else {
          nextWorld.pressConferences.push(preConf);
          mergeInboxMessages(
            nextWorld,
            [
              {
                id: `inbox-press-invite-${tomorrowUserFix.id}`,
                date: nextDate,
                category: 'NEWS',
                subject: `Pre-Match Press Conference vs ${oppClub.shortName}`,
                body: `Journalists are ready ahead of tomorrow's clash against ${oppClub.name}. Respond yourself or send your Assistant Manager.`,
                sender: 'Press Officer',
                read: false,
                mandatoryAction: false,
                relatedClubId: userClubId,
                relatedFixtureId: tomorrowUserFix.id,
              },
            ],
            newInboxItems,
          );
        }
      }
    }
  }

  // 9. Determine stopReason & matchday / season-complete inbox alerts
  let stopReason: DayTickStopReason = 'NONE';
  if (nextWorld.managerState?.status === 'SACKED') {
    ensureVacanciesForUnemployed(nextWorld, nextDate, rng.fork(1212), userClubId);
    stopReason = 'SACKED';
  } else if (userFixtureToday !== null) {
    const uFix = userFixtureToday as Fixture;
    const previewId = `inbox-preview-${uFix.id}`;
    const home = clubMap.get(uFix.homeClubId);
    const away = clubMap.get(uFix.awayClubId);
    const userClubRec = clubMap.get(userClubId);
    const userSquad = squadByClub.get(userClubId) ?? [];
    const unavailable = userSquad.filter(
      (p) => p.injuryDaysRemaining > 0 || p.suspendedMatches > 0,
    ).length;
    if (userClubRec) {
      const plan = getOrDefaultClubTrainingPlan(nextWorld, userClubId);
      const userTac = nextWorld.tactics[userClubId];
      const starterIds = new Set((userTac?.slots ?? []).map((s) => s.playerId));
      const critStarters = userSquad.filter((p) => {
        if (p.injuryDaysRemaining > 0 || !starterIds.has(p.id)) return false;
        return assessPlayerInjuryRisk(userClubRec, p, plan.intensity).riskLevel === 'CRITICAL';
      });
      if (critStarters.length > 0) {
        mergeInboxMessages(
          nextWorld,
          [
            {
              id: `inbox-med-crit-${uFix.id}`,
              date: nextDate,
              category: 'INJURY',
              subject: `Medical Alert: ${critStarters.length} Starter(s) at Critical Injury Risk`,
              body: `Physio warning ahead of kickoff: ${critStarters.map((p) => p.shortName).join(', ')} show CRITICAL injury risk. Consider resting them in Medical Centre or rotating your lineup.`,
              sender: 'Chief Physio',
              read: false,
              mandatoryAction: false,
              relatedClubId: userClubId,
              relatedFixtureId: uFix.id,
            },
          ],
          newInboxItems,
        );
      }
    }
    mergeInboxMessages(
      nextWorld,
      [
        {
          id: previewId,
          date: nextDate,
          category: 'MATCH',
          subject: `Matchday: ${home?.name ?? uFix.homeClubId} vs ${away?.name ?? uFix.awayClubId}`,
          body: `Your fixture against ${uFix.homeClubId === userClubId ? (away?.name ?? 'opponent') : (home?.name ?? 'opponent')} kicks off today (${uFix.homeClubId === userClubId ? 'Home' : 'Away'}). ${unavailable} squad member(s) are currently unavailable.`,
          sender: 'Assistant Manager',
          read: false,
          relatedFixtureId: uFix.id,
          relatedClubId: userClubId,
        },
      ],
      newInboxItems,
    );
    stopReason = 'USER_MATCH';
  } else if (userCupTieToday !== null) {
    const uTie = userCupTieToday;
    const previewId = `inbox-preview-${uTie.id}`;
    const home = clubMap.get(uTie.homeClubId);
    const away = clubMap.get(uTie.awayClubId);
    const comp = (nextWorld.cupCompetitions ?? []).find((c) => c.id === uTie.competitionId);
    const compName =
      comp?.name ?? (uTie.kind === 'DOMESTIC_CUP' ? 'Domestic Cup' : 'European Competition');
    const userSquad = squadByClub.get(userClubId) ?? [];
    const unavailable = userSquad.filter(
      (p) => p.injuryDaysRemaining > 0 || p.suspendedMatches > 0,
    ).length;
    const oppName =
      uTie.homeClubId === userClubId
        ? (away?.name ?? uTie.awayClubId)
        : (home?.name ?? uTie.homeClubId);
    mergeInboxMessages(
      nextWorld,
      [
        {
          id: previewId,
          date: nextDate,
          category: 'MATCH',
          subject: `Matchday (${compName} ${uTie.roundName}): ${home?.name ?? uTie.homeClubId} vs ${away?.name ?? uTie.awayClubId}`,
          body: `Your ${compName} (${uTie.roundName}) tie against ${oppName} kicks off today (${uTie.homeClubId === userClubId ? 'Home' : 'Away'}). ${unavailable} squad member(s) are currently unavailable.`,
          sender: 'Assistant Manager',
          read: false,
          relatedFixtureId: uTie.id,
          relatedClubId: userClubId,
        },
      ],
      newInboxItems,
    );
    stopReason = 'USER_MATCH';
  } else if (fixtures.length > 0 && fixtures.every((f) => f.status === 'PLAYED')) {
    const endId = `inbox-season-complete-${world.seasonYear}`;
    mergeInboxMessages(
      nextWorld,
      [
        {
          id: endId,
          date: nextDate,
          category: 'LEAGUE',
          subject: `${world.seasonYear}/${String(world.seasonYear + 1).slice(-2)} Season Complete`,
          body: 'All league fixtures have concluded. Review final standings and proceed to the end-of-season rollover.',
          sender: 'League Competitions Committee',
          read: false,
          mandatoryAction: true,
        },
      ],
      newInboxItems,
    );
    stopReason = 'SEASON_COMPLETE';
  } else if (isUserDeadlineDay) {
    stopReason = 'DEADLINE_DAY';
  } else if (nextWorld.inbox.some((m) => !m.read && m.mandatoryAction)) {
    stopReason = 'MANDATORY_INBOX';
  }

  return {
    world: nextWorld,
    resolvedFixtures,
    newInboxItems,
    stopReason,
  };
}
