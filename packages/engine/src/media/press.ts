import type { SeededRng } from '../prng.js';
import { scoreToManagerGrade } from '../season/manager-performance.js';
import type {
  Club,
  Fixture,
  InboxMessage,
  Player,
  StaffProfile,
} from '../types/domain.js';
import type {
  DynamicsEvent,
  PressConference,
  PressConferenceKind,
  PressQuestion,
  PressQuestionOption,
  PressResolutionResult,
} from '../types/m4.js';
import type { ManagerPerformanceState } from '../types/transfers.js';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function buildPreMatchQuestions(
  fixture: Fixture,
  club: Club,
  oppClub: Club,
  managerState: ManagerPerformanceState | undefined,
  rng: SeededRng,
): PressQuestion[] {
  const isHome = fixture.homeClubId === club.id;
  const venueWord = isHome ? 'at home' : 'away from home';
  const repGap = club.reputation - oppClub.reputation;
  const oppStrength =
    repGap <= -500 ? 'heavy favorites' : repGap >= 500 ? 'underdogs' : 'evenly matched';
  const streakNote =
    managerState && managerState.winStreak >= 3
      ? `You're on a ${managerState.winStreak}-match winning run.`
      : managerState && managerState.lossStreak >= 2
        ? `Results have dipped with ${managerState.lossStreak} straight defeats.`
        : 'Expectations are high going into this fixture.';

  const q1: PressQuestion = {
    id: `${fixture.id}-pre-1`,
    category: 'OPPONENT',
    prompt: `${oppClub.name} visit ${venueWord} as ${oppStrength}. How do you view this challenge?`,
    options: [
      {
        id: 'opt_respect',
        label: `Show respect & focus on ourselves`,
        tone: 'POSITIVE',
        moraleDelta: 2,
        atmosphereDelta: 1,
        mediaHeatDelta: -1,
        boardConfidenceDelta: 1,
        responseQuote: `We respect ${oppClub.name}, but if we execute our game plan we'll give ourselves every chance.`,
      },
      {
        id: 'opt_confident',
        label: `Assert we are here to dominate`,
        tone: 'ASSERTIVE',
        moraleDelta: 3,
        atmosphereDelta: 1,
        mediaHeatDelta: 4,
        boardConfidenceDelta: 1,
        responseQuote: `We don't fear anyone — the players know what is expected and we're going out to win.`,
      },
      {
        id: 'opt_cautious',
        label: `Downplay expectations`,
        tone: 'DEFENSIVE',
        moraleDelta: -1,
        atmosphereDelta: 0,
        mediaHeatDelta: 1,
        boardConfidenceDelta: -1,
        responseQuote: `It will be a difficult test; we'll be pragmatic and take it one phase at a time.`,
      },
      {
        id: 'opt_mindgames',
        label: `Claim the pressure is all on ${oppClub.shortName}`,
        tone: 'PROVOCATIVE',
        moraleDelta: 1,
        atmosphereDelta: -1,
        mediaHeatDelta: 8,
        boardConfidenceDelta: 0,
        responseQuote: `Let's see how ${oppClub.name} handle the spotlight — the pressure is firmly on them.`,
      },
    ],
  };

  const q2: PressQuestion = {
    id: `${fixture.id}-pre-2`,
    category: 'TACTICS',
    prompt: `Pundits have debated your tactical setup ahead of ${oppClub.shortName}. Any surprises planned?`,
    options: [
      {
        id: 'opt_trust_system',
        label: `Back our tactical identity`,
        tone: 'POSITIVE',
        moraleDelta: 2,
        atmosphereDelta: 1,
        mediaHeatDelta: 0,
        boardConfidenceDelta: 1,
        responseQuote: `The squad believe in our principles and have worked brilliantly in training all week.`,
      },
      {
        id: 'opt_flexible',
        label: `Keep opponents guessing`,
        tone: 'NEUTRAL',
        moraleDelta: 0,
        atmosphereDelta: 0,
        mediaHeatDelta: 2,
        boardConfidenceDelta: 0,
        responseQuote: `We have a few tactical tweaks ready, but I won't be handing ${oppClub.name} the team sheet early.`,
      },
      {
        id: 'opt_demand_intensity',
        label: `Demand greater discipline & work rate`,
        tone: 'ASSERTIVE',
        moraleDelta: 1,
        atmosphereDelta: 0,
        mediaHeatDelta: 2,
        boardConfidenceDelta: 1,
        responseQuote: `Whatever shape we use, effort and concentration are non-negotiable.`,
      },
    ],
  };

  const moraleLead =
    rng.next() < 0.5
      ? `${streakNote} How is the mood inside the dressing room?`
      : `${streakNote} Are the players ready to deliver for the supporters?`;

  const q3: PressQuestion = {
    id: `${fixture.id}-pre-3`,
    category: 'MORALE',
    prompt: moraleLead,
    options: [
      {
        id: 'opt_unite',
        label: `Praise squad unity and togetherness`,
        tone: 'POSITIVE',
        moraleDelta: 2,
        atmosphereDelta: 2,
        mediaHeatDelta: -1,
        boardConfidenceDelta: 1,
        responseQuote: `The spirit in this group is fantastic and we're pulling in the same direction.`,
      },
      {
        id: 'opt_measured',
        label: `Stay calm and focused on the process`,
        tone: 'NEUTRAL',
        moraleDelta: 1,
        atmosphereDelta: 0,
        mediaHeatDelta: -2,
        boardConfidenceDelta: 0,
        responseQuote: `We never get too high or too low. Focus is solely on the 90 minutes ahead.`,
      },
      {
        id: 'opt_call_out',
        label: `Admit some players need to step up`,
        tone: 'DEFENSIVE',
        moraleDelta: -2,
        atmosphereDelta: -2,
        mediaHeatDelta: 6,
        boardConfidenceDelta: -1,
        responseQuote: `A few individuals know they haven't reached their level yet and must respond.`,
      },
    ],
  };

  return [q1, q2, q3];
}

function buildPostMatchQuestions(
  fixture: Fixture,
  club: Club,
  oppClub: Club,
  managerState: ManagerPerformanceState | undefined,
): PressQuestion[] {
  const isHome = fixture.homeClubId === club.id;
  const gf = isHome ? (fixture.homeGoals ?? 0) : (fixture.awayGoals ?? 0);
  const ga = isHome ? (fixture.awayGoals ?? 0) : (fixture.homeGoals ?? 0);
  const outcome: 'W' | 'D' | 'L' = gf > ga ? 'W' : gf < ga ? 'L' : 'D';
  const scoreStr = `${gf}-${ga}`;

  const q1Prompt =
    outcome === 'W'
      ? `A ${scoreStr} victory over ${oppClub.name}. What pleased you most about the result?`
      : outcome === 'D'
        ? `It finished ${scoreStr} against ${oppClub.name}. A fair result or two points dropped?`
        : `A ${scoreStr} defeat to ${oppClub.name}. What went wrong out there?`;

  const q1: PressQuestion = {
    id: `${fixture.id}-post-1`,
    category: 'RESULT',
    prompt: q1Prompt,
    options: [
      {
        id: 'opt_credit_players',
        label: outcome === 'L' ? `Take responsibility & back the players` : `Credit the squad's effort`,
        tone: 'POSITIVE',
        moraleDelta: outcome === 'W' ? 3 : 2,
        atmosphereDelta: outcome === 'W' ? 2 : 1,
        mediaHeatDelta: -1,
        boardConfidenceDelta: outcome === 'W' ? 1 : 0,
        responseQuote:
          outcome === 'L'
            ? `Defeats are on me. The lads gave everything and we'll bounce back together.`
            : `The players deserve full credit for the discipline and heart they showed today.`,
      },
      {
        id: 'opt_balanced',
        label: `Give a calm, balanced assessment`,
        tone: 'NEUTRAL',
        moraleDelta: 1,
        atmosphereDelta: 0,
        mediaHeatDelta: -1,
        boardConfidenceDelta: 0,
        responseQuote: `There were good spells and moments we can sharpen up — we'll review the tape properly.`,
      },
      {
        id: 'opt_criticise',
        label: `Express frustration with standards`,
        tone: 'DEFENSIVE',
        moraleDelta: outcome === 'W' ? -1 : -3,
        atmosphereDelta: -2,
        mediaHeatDelta: 6,
        boardConfidenceDelta: outcome === 'L' ? -1 : 0,
        responseQuote: `Honestly, we fell short of the standards this club demands in key moments.`,
      },
      {
        id: 'opt_blast_ref',
        label: `Blame officiating & luck`,
        tone: 'PROVOCATIVE',
        moraleDelta: 0,
        atmosphereDelta: -1,
        mediaHeatDelta: 10,
        boardConfidenceDelta: -2,
        responseQuote: `Some of the big decisions today were baffling — anyone watching knows we got a raw deal.`,
      },
    ],
  };

  const q2: PressQuestion = {
    id: `${fixture.id}-post-2`,
    category: 'KEY_PLAYER',
    prompt:
      outcome === 'W'
        ? `Several players stood out today. Will this shape your selection next week?`
        : `How will you handle squad selection and confidence before the next match?`,
    options: [
      {
        id: 'opt_merit',
        label: `Everyone fights for their shirt on merit`,
        tone: 'ASSERTIVE',
        moraleDelta: 1,
        atmosphereDelta: 1,
        mediaHeatDelta: 1,
        boardConfidenceDelta: 1,
        responseQuote: `Competition for places makes us stronger. Perform well and you keep the shirt.`,
      },
      {
        id: 'opt_protect',
        label: `Shield the squad and praise collective spirit`,
        tone: 'POSITIVE',
        moraleDelta: 2,
        atmosphereDelta: 1,
        mediaHeatDelta: -2,
        boardConfidenceDelta: 0,
        responseQuote: `We win and lose as a squad — nobody is getting singled out tonight.`,
      },
      {
        id: 'opt_warn_changes',
        label: `Hint at sweeping lineup changes`,
        tone: 'PROVOCATIVE',
        moraleDelta: -2,
        atmosphereDelta: -1,
        mediaHeatDelta: 5,
        boardConfidenceDelta: 0,
        responseQuote: `If players aren't ready to deliver, others in training will get their opportunity.`,
      },
    ],
  };

  const streakContext =
    managerState && managerState.lossStreak >= 3
      ? `Questions about your future are growing after ${managerState.lossStreak} straight defeats.`
      : managerState && managerState.winStreak >= 3
        ? `Fans are dreaming after ${managerState.winStreak} wins in a row.`
        : `How does today fit into the club's broader season objectives?`;

  const q3: PressQuestion = {
    id: `${fixture.id}-post-3`,
    category: 'EXPECTATIONS',
    prompt: `${streakContext} What is your message to the board and supporters?`,
    options: [
      {
        id: 'opt_ambitious',
        label: `Reaffirm belief in our season goals`,
        tone: 'POSITIVE',
        moraleDelta: 2,
        atmosphereDelta: 1,
        mediaHeatDelta: 1,
        boardConfidenceDelta: 2,
        responseQuote: `We remain fully aligned with the board and focused on achieving our targets this season.`,
      },
      {
        id: 'opt_patient',
        label: `Ask supporters to judge us over the season`,
        tone: 'NEUTRAL',
        moraleDelta: 0,
        atmosphereDelta: 0,
        mediaHeatDelta: -1,
        boardConfidenceDelta: 0,
        responseQuote: `A season is a marathon, not a sprint. Thank you to the supporters sticking with us.`,
      },
      {
        id: 'opt_defiant',
        label: `Push back sharply at critics`,
        tone: 'PROVOCATIVE',
        moraleDelta: -1,
        atmosphereDelta: -1,
        mediaHeatDelta: 8,
        boardConfidenceDelta: -2,
        responseQuote: `People outside the building love to overreact. Let's talk again in May.`,
      },
    ],
  };

  return [q1, q2, q3];
}

/**
 * Generates a deterministic 3-question pre-match or post-match press conference.
 */
export function generatePressConference(
  fixture: Fixture,
  kind: PressConferenceKind,
  club: Club,
  oppClub: Club,
  managerState: ManagerPerformanceState | undefined,
  currentDate: string,
  rng: SeededRng,
): PressConference {
  const questions =
    kind === 'PRE_MATCH'
      ? buildPreMatchQuestions(fixture, club, oppClub, managerState, rng)
      : buildPostMatchQuestions(fixture, club, oppClub, managerState);

  return {
    id: `press-${kind.toLowerCase()}-${fixture.id}`,
    clubId: club.id,
    fixtureId: fixture.id,
    kind,
    status: 'PENDING',
    questions,
    answers: {},
    delegated: false,
    summary: null,
    createdDate: currentDate,
    completedDate: null,
  };
}

function resolveOption(question: PressQuestion, answerId: string | undefined): PressQuestionOption {
  if (answerId) {
    const exact = question.options.find((o) => o.id === answerId);
    if (exact) return exact;
  }
  const neutral = question.options.find((o) => o.tone === 'NEUTRAL');
  return neutral ?? question.options[0];
}

/**
 * Applies chosen answers for a press conference onto club morale, boardConfidence,
 * and managerState, returning deltas, completed conference, inbox message, and dynamics event.
 */
export function answerPressConference(
  conf: PressConference,
  answers: Record<string, string>,
  club: Club,
  players: Player[],
  managerState: ManagerPerformanceState | undefined,
  currentDate: string,
): PressResolutionResult {
  const resolvedAnswers: Record<string, string> = {};
  let rawMorale = 0;
  let rawAtmo = 0;
  let rawHeat = 0;
  let rawBoard = 0;
  const quotes: string[] = [];

  for (const q of conf.questions) {
    const chosen = resolveOption(q, answers[q.id]);
    resolvedAnswers[q.id] = chosen.id;
    rawMorale += chosen.moraleDelta;
    rawAtmo += chosen.atmosphereDelta;
    rawHeat += chosen.mediaHeatDelta;
    rawBoard += chosen.boardConfidenceDelta;
    quotes.push(chosen.responseQuote);
  }

  const moraleDelta = clamp(Math.round(rawMorale), -6, 6);
  const atmosphereDelta = clamp(Math.round(rawAtmo), -5, 5);
  const mediaHeatDelta = clamp(Math.round(rawHeat), -10, 20);
  const boardConfidenceDelta = clamp(Math.round(rawBoard), -3, 4);

  const clubPlayers = players.filter((p) => p.clubId === club.id && p.squadTier !== 'U21');
  const targetPlayers = clubPlayers.length > 0 ? clubPlayers : players.filter((p) => p.clubId === club.id);
  for (const p of targetPlayers) {
    p.morale = clamp(Math.round(p.morale + moraleDelta), 10, 100);
    p.happiness = clamp(Math.round((p.happiness ?? p.morale) + Math.round(moraleDelta * 0.5)), 10, 100);
  }

  club.boardConfidence = clamp(Math.round((club.boardConfidence ?? 70) + boardConfidenceDelta), 0, 100);
  if (managerState && managerState.status === 'ACTIVE') {
    managerState.performanceScore = clamp(
      Math.round(managerState.performanceScore + boardConfidenceDelta),
      0,
      100,
    );
    managerState.grade = scoreToManagerGrade(managerState.performanceScore);
  }

  const kindLabel = conf.kind === 'PRE_MATCH' ? 'Pre-Match' : 'Post-Match';
  const summary = `${kindLabel} press conference handled (Morale ${moraleDelta >= 0 ? '+' : ''}${moraleDelta}, Board ${boardConfidenceDelta >= 0 ? '+' : ''}${boardConfidenceDelta}, Media Heat ${mediaHeatDelta >= 0 ? '+' : ''}${mediaHeatDelta}).`;

  const completed: PressConference = {
    ...conf,
    status: conf.delegated ? 'DELEGATED' : 'COMPLETED',
    answers: resolvedAnswers,
    summary,
    completedDate: currentDate,
  };

  const inboxMessage: InboxMessage = {
    id: `inbox-${completed.id}`,
    date: currentDate,
    category: 'NEWS',
    subject: `${kindLabel} Press Conference Summary`,
    body: `${summary}\n\nKey quotes: "${quotes[0] ?? ''}"`,
    sender: completed.delegated ? 'Assistant Manager' : 'Press Officer',
    read: false,
    mandatoryAction: false,
    relatedClubId: club.id,
    relatedFixtureId: conf.fixtureId,
  };

  const event: DynamicsEvent = {
    id: `dyn-press-${currentDate}-${conf.id}`,
    clubId: club.id,
    date: currentDate,
    eventType: 'PRESS_EFFECT',
    actorId: null,
    summary,
    moraleDelta,
    atmosphereDelta,
  };

  return {
    conference: completed,
    moraleDelta,
    atmosphereDelta,
    mediaHeatDelta,
    boardConfidenceDelta,
    inboxMessage,
    event,
  };
}

/**
 * Delegates a press conference to the club's Assistant Manager (or best coach fallback).
 * Outcome quality scales deterministically with their motivating, tactical knowledge, mental, and discipline attributes.
 */
export function delegatePressConference(
  conf: PressConference,
  club: Club,
  players: Player[],
  staff: StaffProfile[],
  managerState: ManagerPerformanceState | undefined,
  currentDate: string,
  rng: SeededRng,
): PressResolutionResult {
  const clubStaff = staff.filter((s) => s.clubId === club.id);
  const assMan =
    clubStaff.find((s) => s.role === 'ASSISTANT_MANAGER') ??
    [...clubStaff].sort(
      (a, b) =>
        b.attributes.motivating +
        b.attributes.tacticalKnowledge -
        (a.attributes.motivating + a.attributes.tacticalKnowledge),
    )[0];

  const quality = assMan
    ? (assMan.attributes.motivating +
        assMan.attributes.tacticalKnowledge +
        assMan.attributes.levelOfDiscipline +
        assMan.attributes.mental) /
      4
    : 10;

  const autoAnswers: Record<string, string> = {};
  for (let i = 0; i < conf.questions.length; i++) {
    const q = conf.questions[i];
    const qRng = rng.fork(4000 + i * 29);

    let pick: PressQuestionOption | undefined;
    if (quality >= 13) {
      pick = q.options.find((o) => o.tone === 'POSITIVE') ?? q.options[0];
    } else if (quality >= 9) {
      pick =
        qRng.next() < 0.6
          ? q.options.find((o) => o.tone === 'NEUTRAL' || o.tone === 'POSITIVE')
          : q.options.find((o) => o.tone === 'ASSERTIVE');
    } else {
      pick =
        qRng.next() < 0.45
          ? q.options.find((o) => o.tone === 'DEFENSIVE' || o.tone === 'PROVOCATIVE')
          : q.options.find((o) => o.tone === 'NEUTRAL');
    }
    autoAnswers[q.id] = (pick ?? q.options[0]).id;
  }

  const delegatedConf: PressConference = {
    ...conf,
    delegated: true,
    status: 'DELEGATED',
  };

  const result = answerPressConference(
    delegatedConf,
    autoAnswers,
    club,
    players,
    managerState,
    currentDate,
  );

  const actorName = assMan?.name ?? 'Assistant Manager';
  result.conference.summary = `${actorName} handled the ${conf.kind === 'PRE_MATCH' ? 'pre-match' : 'post-match'} press conference (Morale ${result.moraleDelta >= 0 ? '+' : ''}${result.moraleDelta}, Board ${result.boardConfidenceDelta >= 0 ? '+' : ''}${result.boardConfidenceDelta}).`;
  result.inboxMessage.subject = `AssMan Handled ${conf.kind === 'PRE_MATCH' ? 'Pre-Match' : 'Post-Match'} Press Conference`;
  result.inboxMessage.body = `${actorName} represented ${club.name} with the media.\n\n${result.conference.summary}`;
  result.event.summary = result.conference.summary;

  return result;
}
