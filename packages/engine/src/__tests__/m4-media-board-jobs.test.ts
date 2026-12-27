import { describe, expect, it } from 'vitest';
import {
  advanceOneDay,
  answerPressConference,
  applyPostMatchPressIfNeeded,
  buildJobInterview,
  computeBoardRequestCost,
  createRng,
  delegatePressConference,
  ensureVacanciesForUnemployed,
  evaluateBoardRequest,
  evaluateJobInterview,
  generatePressConference,
  generateStarterWorld,
  persuadeBoardRequest,
  processAiManagerChurn,
  processDueBoardRequests,
  switchUserClub,
  type BoardRequest,
} from '../index.js';

function makeWorld(seed = 5101) {
  const world = generateStarterWorld(seed);
  const club = world.clubs.find((c) => !c.isOuterWorld)!;
  const fixture = world.fixtures.find(
    (f) => f.homeClubId === club.id || f.awayClubId === club.id,
  )!;
  const oppId = fixture.homeClubId === club.id ? fixture.awayClubId : fixture.homeClubId;
  const oppClub = world.clubs.find((c) => c.id === oppId)!;
  const players = world.players.filter((p) => p.clubId === club.id);
  const staff = world.staff.filter((s) => s.clubId === club.id);
  return { world, club, oppClub, fixture, players, staff };
}

describe('Milestone 4 — Press Conferences', () => {
  it('generates 3 pre/post-match questions and applies answer effects cleanly', () => {
    const { world, club, oppClub, fixture, players } = makeWorld(5101);
    const pre = generatePressConference(
      fixture,
      'PRE_MATCH',
      club,
      oppClub,
      world.managerState,
      world.currentDate,
      createRng(11),
    );
    expect(pre.questions).toHaveLength(3);
    expect(pre.status).toBe('PENDING');

    const baseMorale = players[0].morale;
    const baseConf = club.boardConfidence ?? 70;
    const answers: Record<string, string> = {};
    for (const q of pre.questions) {
      const best = q.options.find((o) => o.tone === 'POSITIVE') ?? q.options[0];
      answers[q.id] = best.id;
    }

    const res = answerPressConference(
      pre,
      answers,
      club,
      players,
      world.managerState,
      world.currentDate,
    );
    expect(res.conference.status).toBe('COMPLETED');
    expect(res.moraleDelta).toBeGreaterThan(0);
    expect(players[0].morale).toBeGreaterThan(baseMorale);
    expect(club.boardConfidence).toBeGreaterThanOrEqual(baseConf);
    expect(res.inboxMessage.category).toBe('NEWS');
    expect(res.event.eventType).toBe('PRESS_EFFECT');
  });

  it('delegates press conference to Assistant Manager deterministically', () => {
    const { world, club, oppClub, fixture, players, staff } = makeWorld(5102);
    let assMan = staff.find((s) => s.role === 'ASSISTANT_MANAGER');
    if (assMan) {
      assMan.attributes.motivating = 18;
      assMan.attributes.tacticalKnowledge = 17;
      assMan.attributes.levelOfDiscipline = 16;
      assMan.attributes.mental = 16;
    }

    const playedFixture = { ...fixture, status: 'PLAYED' as const, homeGoals: 2, awayGoals: 1 };
    const post = generatePressConference(
      playedFixture,
      'POST_MATCH',
      club,
      oppClub,
      world.managerState,
      world.currentDate,
      createRng(12),
    );

    const res = delegatePressConference(
      post,
      club,
      players,
      staff,
      world.managerState,
      world.currentDate,
      createRng(13),
    );

    expect(res.conference.status).toBe('DELEGATED');
    expect(res.conference.delegated).toBe(true);
    expect(res.moraleDelta).toBeGreaterThan(0);
    expect(res.inboxMessage.sender).toBe('Assistant Manager');
  });

  it('auto-delegates pre-match and post-match press conferences when delegatePress is enabled', () => {
    const { world, club, fixture } = makeWorld(5103);
    world.clubDelegation = [
      {
        clubId: club.id,
        delegateTraining: false,
        delegateScouting: false,
        delegateU21: true,
        delegatePress: true,
      },
    ];

    // Jump to 2 days before user fixture and advance 1 day
    const dt = new Date(`${fixture.date}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() - 2);
    world.currentDate = dt.toISOString().slice(0, 10);

    const tick = advanceOneDay(world, club.id, createRng(14));
    const preConf = (tick.world.pressConferences ?? []).find(
      (pc) => pc.fixtureId === fixture.id && pc.kind === 'PRE_MATCH',
    );
    expect(preConf).toBeDefined();
    expect(preConf?.status).toBe('DELEGATED');
    expect(preConf?.delegated).toBe(true);

    // Post-match auto-delegation helper
    const played = { ...fixture, status: 'PLAYED' as const, homeGoals: 1, awayGoals: 0 };
    const postInbox = applyPostMatchPressIfNeeded(tick.world, played, club.id, createRng(15));
    expect(postInbox).toHaveLength(1);
    const postConf = (tick.world.pressConferences ?? []).find(
      (pc) => pc.fixtureId === fixture.id && pc.kind === 'POST_MATCH',
    );
    expect(postConf?.status).toBe('DELEGATED');
  });
});

describe('Milestone 4 — Board Requests & Construction', () => {
  it('approves facility upgrade, deducts finance ledger, rejects cooldown/FFP, and completes on targetDate', () => {
    const { world, club } = makeWorld(5201);
    club.facilities.training = 10;
    club.balanceUsd = 60_000_000;
    club.boardConfidence = 75;

    const cost = computeBoardRequestCost(club, 'UPGRADE_TRAINING');
    expect(cost).toBeGreaterThan(0);

    // FFP embargo blocks request
    const embargoRes = evaluateBoardRequest(
      club,
      'UPGRADE_TRAINING',
      'EMBARGO',
      75,
      '2025-09-01',
      [],
    );
    expect(embargoRes.approved).toBe(false);
    expect(embargoRes.request.responseMessage).toMatch(/FFP/);

    // Compliant approval deducts balance and creates IN_PROGRESS build
    const startBal = club.balanceUsd;
    const okRes = evaluateBoardRequest(
      club,
      'UPGRADE_TRAINING',
      'COMPLIANT',
      75,
      '2025-09-01',
      [],
    );
    expect(okRes.approved).toBe(true);
    expect(okRes.request.status).toBe('IN_PROGRESS');
    expect(okRes.request.targetDate).toBeTruthy();
    expect(club.balanceUsd).toBe(startBal - cost);
    expect(okRes.ledgerEntry?.category).toBe('FACILITIES');
    expect(okRes.ledgerEntry?.amountUsd).toBe(-cost);

    // Cooldown / active build blocks immediate duplicate
    const dupRes = evaluateBoardRequest(
      club,
      'UPGRADE_TRAINING',
      'COMPLIANT',
      75,
      '2025-09-10',
      [okRes.request],
    );
    expect(dupRes.approved).toBe(false);

    // Completing via processDueBoardRequests bumps training level +1 and posts inbox alert
    world.boardRequests = [okRes.request];
    const done = processDueBoardRequests(world, okRes.request.targetDate!);
    expect(done.completedRequests).toHaveLength(1);
    expect(world.clubs.find((c) => c.id === club.id)?.facilities.training).toBe(11);
    expect(done.inboxItems[0].category).toBe('BOARD');
  });

  it('supports one-shot persuasion reply on soft-rejected requests', () => {
    const { club } = makeWorld(5202);
    club.balanceUsd = 40_000_000;
    club.boardConfidence = 48; // Below 58 needed for UPGRADE_MEDICAL

    const reqRes = evaluateBoardRequest(
      club,
      'UPGRADE_MEDICAL',
      'COMPLIANT',
      48,
      '2025-09-01',
      [],
    );
    expect(reqRes.approved).toBe(false);
    expect(reqRes.request.persuaded).toBe(false);

    const persuadedRes = persuadeBoardRequest(
      reqRes.request,
      club,
      48,
      '2025-09-01',
      createRng(999),
    );
    expect(persuadedRes.request.persuaded).toBe(true);
    if (!persuadedRes.approved) {
      expect(persuadedRes.boardConfidenceDelta).toBeLessThan(0);
    }

    // Second persuasion attempt is ignored
    const secondTry = persuadeBoardRequest(
      persuadedRes.request as BoardRequest,
      club,
      club.boardConfidence ?? 42,
      '2025-09-01',
      createRng(1000),
    );
    expect(secondTry.approved).toBe(false);
    expect(secondTry.boardConfidenceDelta).toBe(0);
  });

  it('reallocates transfer budget boost from healthy reserves', () => {
    const { club } = makeWorld(5203);
    club.balanceUsd = 80_000_000;
    club.transferBudgetUsd = 10_000_000;
    club.boardConfidence = 70;

    const res = evaluateBoardRequest(
      club,
      'INCREASE_TRANSFER_BUDGET',
      'COMPLIANT',
      70,
      '2025-09-01',
      [],
      5_000_000,
    );
    expect(res.approved).toBe(true);
    expect(res.request.status).toBe('APPROVED');
    expect(club.transferBudgetUsd).toBe(15_000_000);
  });
});

describe('Milestone 4 — Job Market & Club Switching', () => {
  it('guarantees >= 5 reachable vacancies when manager is sacked and generates AI churn', () => {
    const { world, club } = makeWorld(5301);
    world.managerState = {
      ...world.managerState!,
      status: 'SACKED',
      sackReason: 'Poor run',
    };

    // Make a few AI clubs struggle for churn
    const struggling = world.clubs.filter((c) => !c.isOuterWorld && c.id !== club.id).slice(0, 6);
    for (const sc of struggling) {
      sc.boardConfidence = 20;
    }

    const created = processAiManagerChurn(world, '2025-11-03', createRng(77), club.id);
    expect(created.length).toBeGreaterThanOrEqual(1);

    const open = (world.jobVacancies ?? []).filter((v) => v.status === 'OPEN');
    expect(open.length).toBeGreaterThanOrEqual(5);
    expect(open.every((v) => v.clubId !== club.id)).toBe(true);
  });

  it('runs apply -> interview -> offer -> switchUserClub cleanly and logs ManagerHistoryEntry', () => {
    const { world, club } = makeWorld(5302);
    world.managerState = {
      ...world.managerState!,
      status: 'SACKED',
      sackReason: 'Dismissed',
      careerRecord: {
        played: 10,
        won: 2,
        drawn: 3,
        lost: 5,
        goalsFor: 9,
        goalsAgainst: 15,
      },
    };

    ensureVacanciesForUnemployed(world, '2025-11-10', createRng(88), club.id);
    const vacancy = world.jobVacancies![0];
    const targetClub = world.clubs.find((c) => c.id === vacancy.clubId)!;

    vacancy.interviewQuestions = buildJobInterview(
      vacancy,
      targetClub,
      world.managerState,
      createRng(89),
    );
    expect(vacancy.interviewQuestions).toHaveLength(3);

    const bestAnswers: Record<string, string> = {};
    for (const q of vacancy.interviewQuestions) {
      const best = [...q.options].sort((a, b) => b.scoreDelta - a.scoreDelta)[0];
      bestAnswers[q.id] = best.id;
    }

    const evalRes = evaluateJobInterview(
      vacancy,
      bestAnswers,
      world.managerState,
      '2025-11-10',
    );
    expect(evalRes.passed).toBe(true);
    expect(vacancy.status).toBe('OFFERED');

    const switched = switchUserClub(world, vacancy.id, '2025-11-11', 'SACKED', club.id);
    expect(switched.error).toBeUndefined();
    expect(switched.newClubId).toBe(targetClub.id);
    expect(world.managerState.status).toBe('ACTIVE');
    expect(world.managerState.sackReason).toBeNull();
    expect(world.managerState.ultimatum).toBeNull();
    expect(world.managerHistory).toHaveLength(2);
    expect(world.managerHistory![0].clubId).toBe(club.id);
    expect(world.managerHistory![0].reason).toBe('SACKED');
    expect(world.managerHistory![1].clubId).toBe(targetClub.id);
    expect(world.managerHistory![1].endDate).toBeNull();
  });
});
