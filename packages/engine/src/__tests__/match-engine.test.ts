import { describe, it, expect } from 'vitest';
import {
  generateStarterWorld,
  createDefaultTactic,
  createRng,
  computeMatchReadiness,
  LiveMatchSession,
  calculateShotXg,
  computeOffsideLineX,
  isPlayerInOffsidePosition,
  stepBallPhysics,
  PITCH_LENGTH,
  PITCH_WIDTH,
  TICK_RATE_HZ,
  type BallState,
  type MatchTickFrame,
  type Player,
  type Tactic,
} from '../index.js';
import { createAgentFromPlayer, decideOnBallAction } from '../match/agent-ai.js';
import { createInitialBallState } from '../match/physics.js';

function createFixturePair(seed = 55) {
  const world = generateStarterWorld(seed, 2025);
  const [home, away] = world.clubs.filter((c) => c.leagueId === world.leagues[0].id);
  const homeSquad = world.players.filter((p) => p.clubId === home.id);
  const awaySquad = world.players.filter((p) => p.clubId === away.id);
  const homeTactic = createDefaultTactic(home.id, homeSquad, '4-3-3');
  const awayTactic = createDefaultTactic(away.id, awaySquad, '4-2-3-1');
  return { home, away, homeSquad, awaySquad, homeTactic, awayTactic };
}

describe('calculateShotXg', () => {
  it('scores central close one-on-ones much higher than wide/distant pressured shots', () => {
    const tapIn = calculateShotXg(99, 34, 0.1, false, true);
    const penaltySpot = calculateShotXg(94, 34, 0.0, false, true);
    const edgeOfBox = calculateShotXg(87, 34, 0.4, false, false);
    const wideBoxAngle = calculateShotXg(97, 20, 0.5, false, false);
    const header = calculateShotXg(95, 34, 0.4, true, false);
    const footSameSpot = calculateShotXg(95, 34, 0.4, false, false);
    const longShot = calculateShotXg(72, 34, 0.4, false, false);

    expect(tapIn).toBeGreaterThan(0.5);
    expect(penaltySpot).toBeGreaterThan(0.65);
    expect(penaltySpot).toBeLessThan(0.9);
    expect(edgeOfBox).toBeGreaterThan(longShot);
    expect(footSameSpot).toBeGreaterThan(header);
    expect(footSameSpot).toBeGreaterThan(wideBoxAngle);
    expect(longShot).toBeGreaterThan(0);
    expect(longShot).toBeLessThan(0.08);
  });

  it('detects goals, woodwork, corners, throw-ins, and offside lines accurately in 3D ball physics', () => {
    const goalBall: BallState = {
      x: 104.2,
      y: 34,
      z: 1.0,
      vx: 20,
      vy: 0,
      vz: 0,
      ownerPlayerId: null,
      ownerSide: null,
      lastTouchPlayerId: 'p1',
      lastTouchSide: 'home',
      inFlightType: 'SHOT',
      targetPlayerId: null,
      targetSide: null,
      offsideFlaggedIds: new Set(),
      passerId: null,
      passerSide: null,
      passTick: 0,
      isShotOnTarget: true,
      shotXg: 0.3,
      isBigChance: false,
      shotSavedOnce: true,
      isSetPieceKick: false,
    };
    expect(stepBallPhysics(goalBall, 0.1).kind).toBe('GOAL');

    const touchBall: BallState = {
      ...goalBall,
      x: 50,
      y: 67.5,
      z: 0,
      vx: 0,
      vy: 15,
      inFlightType: 'PASS',
      offsideFlaggedIds: new Set(),
    };
    const touchOutcome = stepBallPhysics(touchBall, 0.1);
    expect(touchOutcome.kind).toBe('THROW_IN');
    if (touchOutcome.kind === 'THROW_IN') {
      expect(touchOutcome.restartingSide).toBe('away');
    }

    const lineX = computeOffsideLineX([102, 86, 80, 75], 'away', 70);
    expect(lineX).toBe(86);
    expect(isPlayerInOffsidePosition(88, 'home', lineX)).toBe(true);
    expect(isPlayerInOffsidePosition(84, 'home', lineX)).toBe(false);
    expect(isPlayerInOffsidePosition(48, 'home', 45)).toBe(false);
  });
});

describe('LiveMatchSession (22-agent 2D engine)', () => {
  it('simulates a deterministic 90-minute match with 22 in-bounds agents, xG, stats, and ratings', () => {
    const { home, away, homeSquad, awaySquad, homeTactic, awayTactic } = createFixturePair(55);

    expect(PITCH_LENGTH).toBe(105);
    expect(PITCH_WIDTH).toBe(68);
    expect(TICK_RATE_HZ).toBe(10);

    const sessionA = new LiveMatchSession({
      fixtureId: 'f1',
      seed: 999,
      homeClub: home,
      awayClub: away,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
    });
    const firstFrame = sessionA.stepTick();
    expect(firstFrame.players).toHaveLength(22);
    for (const p of firstFrame.players) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(PITCH_LENGTH);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(PITCH_WIDTH);
    }

    const startMs = performance.now();
    const reportA = sessionA.runToFullTime();
    const elapsedMs = performance.now() - startMs;
    expect(elapsedMs).toBeLessThan(2500);

    const reportB = new LiveMatchSession({
      fixtureId: 'f1',
      seed: 999,
      homeClub: home,
      awayClub: away,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
    }).runToFullTime();

    expect(reportA.homeGoals).toBe(reportB.homeGoals);
    expect(reportA.awayGoals).toBe(reportB.awayGoals);
    expect(reportA.stats.home.possession + reportA.stats.away.possession).toBeCloseTo(100, 0);
    expect(reportA.stats.home.shots + reportA.stats.away.shots).toBeGreaterThanOrEqual(6);
    expect(reportA.stats.home.passesAttempted + reportA.stats.away.passesAttempted).toBeGreaterThan(200);
    expect(Object.keys(reportA.playerRatings).length).toBeGreaterThanOrEqual(22);
    expect(reportA.momentumTimeline.length).toBeGreaterThanOrEqual(90);

    for (const rating of Object.values(reportA.playerRatings)) {
      expect(rating).toBeGreaterThanOrEqual(1.0);
      expect(rating).toBeLessThanOrEqual(10.0);
    }
    for (const delta of Object.values(reportA.fatigueDelta)) {
      expect(delta).toBeGreaterThanOrEqual(0);
    }
  });

  it('rejects injured starters, suspended starters, invalid slot counts, and missing GK', () => {
    const { home, away, homeSquad, awaySquad, homeTactic, awayTactic } = createFixturePair(55);

    const injuredSquad = homeSquad.map((p) =>
      p.id === homeTactic.slots[0].playerId ? { ...p, injuryDaysRemaining: 14 } : p,
    );
    expect(
      () =>
        new LiveMatchSession({
          fixtureId: 'f2-inj',
          seed: 1,
          homeClub: home,
          awayClub: away,
          homeSquad: injuredSquad,
          awaySquad,
          homeTactic,
          awayTactic,
        }),
    ).toThrow(/injured/i);

    const suspendedSquad = homeSquad.map((p) =>
      p.id === homeTactic.slots[1].playerId ? { ...p, suspendedMatches: 2 } : p,
    );
    expect(
      () =>
        new LiveMatchSession({
          fixtureId: 'f2-sus',
          seed: 1,
          homeClub: home,
          awayClub: away,
          homeSquad: suspendedSquad,
          awaySquad,
          homeTactic,
          awayTactic,
        }),
    ).toThrow(/suspended/i);

    const shortTactic: Tactic = {
      ...homeTactic,
      slots: homeTactic.slots.slice(0, 10),
    };
    expect(
      () =>
        new LiveMatchSession({
          fixtureId: 'f2-short',
          seed: 1,
          homeClub: home,
          awayClub: away,
          homeSquad,
          awaySquad,
          homeTactic: shortTactic,
          awayTactic,
        }),
    ).toThrow(/11/);

    const noGkTactic: Tactic = {
      ...homeTactic,
      slots: homeTactic.slots.map((s) =>
        s.position === 'GK' ? { ...s, position: 'DC', role: 'CENTRAL_DEFENDER' } : s,
      ),
    };
    expect(
      () =>
        new LiveMatchSession({
          fixtureId: 'f2-nogk',
          seed: 1,
          homeClub: home,
          awayClub: away,
          homeSquad,
          awaySquad,
          homeTactic: noGkTactic,
          awayTactic,
        }),
    ).toThrow(/GK|goalkeeper/i);
  });

  it('enforces 5 subs in 3 windows, exempts half-time subs from windows, and rejects illegal subs', () => {
    const { home, away, homeSquad, awaySquad, homeTactic, awayTactic } = createFixturePair(55);

    const session = new LiveMatchSession({
      fixtureId: 'f3',
      seed: 1,
      homeClub: home,
      awayClub: away,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
    });

    // Reject non-bench player or subbing an off-pitch player
    const nonBench = homeSquad.find(
      (p) =>
        !homeTactic.slots.some((s) => s.playerId === p.id) &&
        !homeTactic.benchIds.includes(p.id),
    );
    if (nonBench) {
      const badBench = session.applyCommand({
        type: 'substitute',
        side: 'home',
        outPlayerId: homeTactic.slots[1].playerId,
        inPlayerId: nonBench.id,
      });
      expect(badBench.ok).toBe(false);
    }

    // Advance across 3 separate minutes making 1 sub each -> 3 windows used
    for (let i = 0; i < 3; i++) {
      for (let t = 0; t < 600; t++) session.stepTick();
      const res = session.applyCommand({
        type: 'substitute',
        side: 'home',
        outPlayerId: homeTactic.slots[i + 1].playerId,
        inPlayerId: homeTactic.benchIds[i],
      });
      expect(res.ok).toBe(true);
    }

    // Cannot re-sub an already subbed-off player
    const alreadyOff = session.applyCommand({
      type: 'substitute',
      side: 'home',
      outPlayerId: homeTactic.slots[1].playerId,
      inPlayerId: homeTactic.benchIds[3],
    });
    expect(alreadyOff.ok).toBe(false);

    // 4th in-play window must be rejected
    for (let t = 0; t < 600; t++) session.stepTick();
    const fourthWindow = session.applyCommand({
      type: 'substitute',
      side: 'home',
      outPlayerId: homeTactic.slots[4].playerId,
      inPlayerId: homeTactic.benchIds[3],
    });
    expect(fourthWindow.ok).toBe(false);
    expect(fourthWindow.error).toMatch(/window/i);

    // Half-time sub does NOT consume a window (tested on a fresh session at HALF_TIME)
    const htSession = new LiveMatchSession({
      fixtureId: 'f3-ht',
      seed: 10,
      homeClub: home,
      awayClub: away,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
    });
    let frame: MatchTickFrame = htSession.stepTick();
    while (frame.phase === 'FIRST_HALF') {
      frame = htSession.stepTick();
    }
    expect(frame.phase).toBe('HALF_TIME');

    // Make 2 subs at half-time -> 0 windows consumed
    const htSub1 = htSession.applyCommand({
      type: 'substitute',
      side: 'home',
      outPlayerId: homeTactic.slots[1].playerId,
      inPlayerId: homeTactic.benchIds[0],
    });
    const htSub2 = htSession.applyCommand({
      type: 'substitute',
      side: 'home',
      outPlayerId: homeTactic.slots[2].playerId,
      inPlayerId: homeTactic.benchIds[1],
    });
    expect(htSub1.ok).toBe(true);
    expect(htSub2.ok).toBe(true);
    expect(htSession.getSnapshot().subsUsed.home).toBe(2);
    expect(htSession.getSnapshot().subWindowsUsed.home).toBe(0);

    // Advance into 2nd half and use remaining 3 subs across 3 separate windows -> total 5 subs allowed
    const usedOut = new Set([homeTactic.slots[1].playerId, homeTactic.slots[2].playerId]);
    for (let i = 0; i < 3; i++) {
      for (let t = 0; t < 600; t++) htSession.stepTick();
      const onPitchHome = new Set(
        htSession.getSnapshot().latestFrame.players.filter((p) => p.clubSide === 'home').map((p) => p.playerId),
      );
      const outId = homeTactic.slots.find((s) => !usedOut.has(s.playerId) && onPitchHome.has(s.playerId))!.playerId;
      usedOut.add(outId);
      const subRes = htSession.applyCommand({
        type: 'substitute',
        side: 'home',
        outPlayerId: outId,
        inPlayerId: homeTactic.benchIds[i + 2],
      });
      expect(subRes.ok).toBe(true);
    }
    expect(htSession.getSnapshot().subsUsed.home).toBe(5);
    expect(htSession.getSnapshot().subWindowsUsed.home).toBe(3);

    // 6th sub must be rejected even if attempted at same tick
    const sixthSub = htSession.applyCommand({
      type: 'substitute',
      side: 'home',
      outPlayerId: homeTactic.slots[6].playerId,
      inPlayerId: homeTactic.benchIds[5],
    });
    expect(sixthSub.ok).toBe(false);
  });

  it('supports live tactic updates, shouts, teamTalks, 5s pre-incident ring buffer, and serializable snapshots', () => {
    const { home, away, homeSquad, awaySquad, homeTactic, awayTactic } = createFixturePair(77);

    // Also verify rejecting injured bench player on sub
    const injuredBenchSquad: Player[] = homeSquad.map((p) =>
      p.id === homeTactic.benchIds[0] ? { ...p, injuryDaysRemaining: 7 } : p,
    );
    const session = new LiveMatchSession({
      fixtureId: 'f4',
      seed: 321,
      homeClub: home,
      awayClub: away,
      homeSquad: injuredBenchSquad,
      awaySquad,
      homeTactic,
      awayTactic,
    });

    const badInjBench = session.applyCommand({
      type: 'substitute',
      side: 'home',
      outPlayerId: homeTactic.slots[1].playerId,
      inPlayerId: homeTactic.benchIds[0],
    });
    expect(badInjBench.ok).toBe(false);
    expect(badInjBench.error).toMatch(/injured/i);

    expect(
      session.applyCommand({
        type: 'teamTalk',
        side: 'home',
        phase: 'PRE_MATCH',
        tone: 'ENCOURAGE',
      }).ok,
    ).toBe(true);

    // Step 120 ticks (12 seconds) -> 5-second (50-tick) highlight buffer fills cleanly
    for (let t = 0; t < 120; t++) {
      session.stepTick();
    }
    const buffer = session.getHighlightBuffer();
    expect(buffer).toHaveLength(50);
    expect(buffer[0].tick).toBe(71);
    expect(buffer[49].tick).toBe(120);

    // Update mentality & formation live + issue shout
    const updatedTactic: Tactic = {
      ...homeTactic,
      mentality: 'VERY_ATTACKING',
      instructions: {
        ...homeTactic.instructions,
        pressingIntensity: 'MUCH_MORE_OFTEN',
        tempo: 'MUCH_HIGHER',
      },
    };
    expect(session.applyCommand({ type: 'updateTactic', side: 'home', tactic: updatedTactic }).ok).toBe(true);
    // Reject smuggling a bench player via updateTactic without substitute command
    const smuggledTactic: Tactic = {
      ...updatedTactic,
      slots: updatedTactic.slots.map((s, idx) =>
        idx === 1 ? { ...s, playerId: homeTactic.benchIds[1] } : s,
      ),
    };
    expect(session.applyCommand({ type: 'updateTactic', side: 'home', tactic: smuggledTactic }).ok).toBe(false);
    expect(session.applyCommand({ type: 'shout', side: 'home', shout: 'DEMAND_MORE' }).ok).toBe(true);

    const snap = session.getSnapshot();
    const roundTripped = JSON.parse(JSON.stringify(snap));
    expect(roundTripped.fixtureId).toBe('f4');
    expect(roundTripped.tick).toBe(120);
    expect(roundTripped.homeTactic.mentality).toBe('VERY_ATTACKING');
    expect(roundTripped.latestFrame.players).toHaveLength(22);

    const report = session.runToFullTime();
    expect(report.events.some((e) => e.type === 'SHOUT')).toBe(true);
    expect(report.events.some((e) => e.type === 'HALF_TIME')).toBe(true);
    expect(report.events.some((e) => e.type === 'FULL_TIME')).toBe(true);
    // Idempotent runToFullTime
    expect(session.runToFullTime()).toEqual(report);
  });

  it('produces realistic goal averages and rewards fit/happy/well-staffed clubs over fatigued/unhappy/poorly-staffed clubs', () => {
    const world = generateStarterWorld(88, 2025);
    const leagueClubs = world.clubs.filter((c) => c.leagueId === world.leagues[0].id);

    const baseClub = leagueClubs[0];
    const baseSquad = world.players.filter((p) => p.clubId === baseClub.id);

    const eliteClub = {
      ...baseClub,
      id: 'elite-club',
      tacticalCohesion: 92,
      facilities: { ...baseClub.facilities, training: 19, medical: 19 },
      staffSummary: { ...baseClub.staffSummary, coaching: 19, tacticalPrep: 19, medical: 19, sportsScience: 19 },
    };
    const strugglingClub = {
      ...baseClub,
      id: 'struggling-club',
      tacticalCohesion: 35,
      facilities: { ...baseClub.facilities, training: 4, medical: 4 },
      staffSummary: { ...baseClub.staffSummary, coaching: 4, tacticalPrep: 4, medical: 4, sportsScience: 4 },
    };

    const fitSquad = baseSquad.map((p) => ({
      ...p,
      clubId: 'elite-club',
      condition: 98,
      sharpness: 95,
      morale: 92,
      happiness: 92,
      form: 7.9,
      knockSeverity: 0 as const,
    }));
    const tiredSquad = baseSquad.map((p) => ({
      ...p,
      id: `tired-${p.id}`,
      clubId: 'struggling-club',
      condition: 68,
      sharpness: 52,
      morale: 24,
      happiness: 24,
      form: 5.7,
      knockSeverity: 1 as const,
    }));

    const fitTactic = createDefaultTactic(eliteClub.id, fitSquad, '4-3-3');
    const tiredTactic = createDefaultTactic(strugglingClub.id, tiredSquad, '4-3-3');

    let elitePts = 0;
    let strugglingPts = 0;
    let totalGoals = 0;
    const matches = 10;

    for (let i = 0; i < matches; i++) {
      const eliteIsHome = i % 2 === 0;
      const rep = new LiveMatchSession({
        fixtureId: `hol-${i}`,
        seed: 700 + i,
        homeClub: eliteIsHome ? eliteClub : strugglingClub,
        awayClub: eliteIsHome ? strugglingClub : eliteClub,
        homeSquad: eliteIsHome ? fitSquad : tiredSquad,
        awaySquad: eliteIsHome ? tiredSquad : fitSquad,
        homeTactic: eliteIsHome ? fitTactic : tiredTactic,
        awayTactic: eliteIsHome ? tiredTactic : fitTactic,
      }).runToFullTime();

      totalGoals += rep.homeGoals + rep.awayGoals;
      const eg = eliteIsHome ? rep.homeGoals : rep.awayGoals;
      const sg = eliteIsHome ? rep.awayGoals : rep.homeGoals;
      if (eg > sg) elitePts += 3;
      else if (sg > eg) strugglingPts += 3;
      else {
        elitePts += 1;
        strugglingPts += 1;
      }
    }

    const avgGoals = totalGoals / matches;
    expect(avgGoals).toBeGreaterThanOrEqual(1.2);
    expect(avgGoals).toBeLessThanOrEqual(5.5);
    expect(elitePts).toBeGreaterThan(strugglingPts + 6);
  });

  it('rejects bench smuggling and preserves remaining bench state across updateTactic', () => {
    const { home, away, homeSquad, awaySquad, homeTactic, awayTactic } = createFixturePair(55);

    const session = new LiveMatchSession({
      fixtureId: 'f-bench-guard',
      seed: 123,
      homeClub: home,
      awayClub: away,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
    });

    const reserve = homeSquad.find(
      (p) =>
        p.injuryDaysRemaining === 0 &&
        p.suspendedMatches === 0 &&
        !homeTactic.slots.some((s) => s.playerId === p.id) &&
        !homeTactic.benchIds.includes(p.id),
    );
    expect(reserve).toBeDefined();

    // Attempt to smuggle non-bench reserve onto bench via updateTactic
    const smuggleBenchTactic: Tactic = {
      ...homeTactic,
      benchIds: [...homeTactic.benchIds.slice(0, 8), reserve!.id],
    };
    const smuggleRes = session.applyCommand({
      type: 'updateTactic',
      side: 'home',
      tactic: smuggleBenchTactic,
    });
    expect(smuggleRes.ok).toBe(false);
    expect(session.getSnapshot().homeTactic.benchIds).toEqual(homeTactic.benchIds);
    expect(
      session.applyCommand({
        type: 'substitute',
        side: 'home',
        outPlayerId: homeTactic.slots[1].playerId,
        inPlayerId: reserve!.id,
      }).ok,
    ).toBe(false);

    // Reject duplicate bench IDs
    const dupBenchTactic: Tactic = {
      ...homeTactic,
      benchIds: [homeTactic.benchIds[0], homeTactic.benchIds[0]],
    };
    expect(
      session.applyCommand({
        type: 'updateTactic',
        side: 'home',
        tactic: dupBenchTactic,
      }).ok,
    ).toBe(false);

    // Perform a valid substitution, then send updateTactic carrying stale pre-sub benchIds ->
    // command succeeds for mentality/instructions while preserving live remaining benchIds
    const subInId = homeTactic.benchIds[0];
    const subOutId = homeTactic.slots[1].playerId;
    expect(
      session.applyCommand({
        type: 'substitute',
        side: 'home',
        outPlayerId: subOutId,
        inPlayerId: subInId,
      }).ok,
    ).toBe(true);

    const postSubSnap = session.getSnapshot();
    expect(postSubSnap.homeTactic.benchIds).not.toContain(subInId);

    const staleTacticUpdate: Tactic = {
      ...postSubSnap.homeTactic,
      mentality: 'ATTACKING',
      benchIds: [...homeTactic.benchIds], // stale pre-sub bench list still contains subInId
    };
    expect(
      session.applyCommand({
        type: 'updateTactic',
        side: 'home',
        tactic: staleTacticUpdate,
      }).ok,
    ).toBe(true);

    const afterUpdateSnap = session.getSnapshot();
    expect(afterUpdateSnap.homeTactic.mentality).toBe('ATTACKING');
    expect(afterUpdateSnap.homeTactic.benchIds).toEqual(postSubSnap.homeTactic.benchIds);
    expect(afterUpdateSnap.homeTactic.benchIds).not.toContain(subInId);
  });

  it('applies focusPlay LEFT/RIGHT symmetrically in team-relative coordinates for both home and away', () => {
    const { home, away, homeSquad, awaySquad, homeTactic, awayTactic } = createFixturePair(55);

    const runFlankPreferenceTrial = (
      side: 'home' | 'away',
      focusPlay: 'LEFT' | 'RIGHT',
    ): { leftWorldYCount: number; rightWorldYCount: number } => {
      const club = side === 'home' ? home : away;
      const squad = side === 'home' ? homeSquad : awaySquad;
      const baseTactic = side === 'home' ? homeTactic : awayTactic;
      const starters = baseTactic.slots.map((s) => squad.find((p) => p.id === s.playerId)!);
      const tactic: Tactic = {
        ...baseTactic,
        instructions: { ...baseTactic.instructions, focusPlay },
      };
      const readinessCtx = computeMatchReadiness(
        club,
        starters,
        tactic,
        { isHome: side === 'home', isDerby: false, isBigMatch: false },
        createRng(42),
      );
      const mods = {
        mentalBoost: 0,
        techBoost: 0,
        physBoost: 0,
        pressingBoost: 0,
        disciplineModifier: 1,
      };

      // Use identical player template for both wing teammates so only coordinates & focusPlay differ
      const baseTemplate = starters[6];
      const carrierPlayer: Player = { ...baseTemplate, id: `${side}-carrier` };
      const lowYPlayer: Player = { ...baseTemplate, id: `${side}-low-y` };
      const highYPlayer: Player = { ...baseTemplate, id: `${side}-high-y` };

      const carrier = createAgentFromPlayer(
        carrierPlayer,
        side,
        6,
        'MC',
        'BOX_TO_BOX',
        'SUPPORT',
        0.5,
        0.5,
        readinessCtx.players[6],
        mods,
      );
      carrier.x = 52.5;
      carrier.y = 34;

      const forwardX = side === 'home' ? 58 : 47;
      const lowYMate = createAgentFromPlayer(
        lowYPlayer,
        side,
        8,
        'AML',
        'WINGER',
        'SUPPORT',
        0.65,
        0.2,
        readinessCtx.players[6],
        mods,
      );
      lowYMate.x = forwardX;
      lowYMate.y = 14; // < 24: Home LEFT flank, Away RIGHT flank

      const highYMate = createAgentFromPlayer(
        highYPlayer,
        side,
        10,
        'AMR',
        'WINGER',
        'SUPPORT',
        0.65,
        0.8,
        readinessCtx.players[6],
        mods,
      );
      highYMate.x = forwardX;
      highYMate.y = 54; // > 44: Home RIGHT flank, Away LEFT flank

      const ball = createInitialBallState();
      ball.x = carrier.x;
      ball.y = carrier.y;
      ball.ownerPlayerId = carrier.playerId;
      ball.ownerSide = side;

      // Place an opponent presser ahead of the carrier and an opponent GK/CB deep so wingers stay onside
      const oppSide = side === 'home' ? 'away' : 'home';
      const oppPlayer: Player = { ...baseTemplate, id: `${oppSide}-presser` };
      const presser = createAgentFromPlayer(
        oppPlayer,
        oppSide,
        5,
        'DM',
        'DEFENSIVE_MIDFIELDER',
        'DEFEND',
        0.4,
        0.5,
        readinessCtx.players[6],
        mods,
      );
      presser.x = side === 'home' ? 55.2 : 49.8;
      presser.y = 34;

      const oppCb = createAgentFromPlayer(
        { ...baseTemplate, id: `${oppSide}-cb` },
        oppSide,
        2,
        'DC',
        'CENTRAL_DEFENDER',
        'DEFEND',
        0.2,
        0.5,
        readinessCtx.players[6],
        mods,
      );
      oppCb.x = side === 'home' ? 82 : 23;
      oppCb.y = 34;

      const oppGk = createAgentFromPlayer(
        { ...baseTemplate, id: `${oppSide}-gk` },
        oppSide,
        0,
        'GK',
        'SWEEPER_KEEPER',
        'DEFEND',
        0.05,
        0.5,
        readinessCtx.players[0],
        mods,
      );
      oppGk.x = side === 'home' ? 100 : 5;
      oppGk.y = 34;

      let lowYCount = 0;
      let highYCount = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const decision = decideOnBallAction(
          carrier,
          [carrier, lowYMate, highYMate, presser, oppCb, oppGk],
          ball,
          tactic,
          0,
          createRng(seed),
        );
        if (decision.type === 'PASS') {
          if (decision.targetAgent.playerId === lowYMate.playerId) lowYCount++;
          else if (decision.targetAgent.playerId === highYMate.playerId) highYCount++;
        }
      }
      return { leftWorldYCount: lowYCount, rightWorldYCount: highYCount };
    };

    // Home attacks +x: LEFT flank = y < 24 (lowY), RIGHT flank = y > 44 (highY)
    const homeLeft = runFlankPreferenceTrial('home', 'LEFT');
    const homeRight = runFlankPreferenceTrial('home', 'RIGHT');
    expect(homeLeft.leftWorldYCount).toBeGreaterThan(homeLeft.rightWorldYCount);
    expect(homeRight.rightWorldYCount).toBeGreaterThan(homeRight.leftWorldYCount);

    // Away attacks -x: LEFT flank = y > 44 (highY), RIGHT flank = y < 24 (lowY)
    const awayLeft = runFlankPreferenceTrial('away', 'LEFT');
    const awayRight = runFlankPreferenceTrial('away', 'RIGHT');
    expect(awayLeft.rightWorldYCount).toBeGreaterThan(awayLeft.leftWorldYCount);
    expect(awayRight.leftWorldYCount).toBeGreaterThan(awayRight.rightWorldYCount);
  });

  it('handles executePenalty cleanly when defending GK is red-carded (gk === null) without stalling', () => {
    const { home, away, homeSquad, awaySquad, homeTactic, awayTactic } = createFixturePair(55);
    const session = new LiveMatchSession({
      fixtureId: 'f-pen-nogk',
      seed: 123,
      homeClub: home,
      awayClub: away,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
    });

    session.stepTick();

    const internal = session as unknown as {
      agents: Array<{ clubSide: 'home' | 'away'; position: string; onPitch: boolean; redCard: boolean }>;
      rng: { next: () => number; float: (a: number, b: number) => number; int: (a: number, b: number) => number; pick: <T>(arr: readonly T[]) => T };
      restart: { kind: string; side?: string };
      executePenalty: (side: 'home' | 'away', tickEvents: Array<{ type: string }>) => void;
    };

    const awayGk = internal.agents.find((a) => a.clubSide === 'away' && a.position === 'GK')!;
    awayGk.onPitch = false;
    awayGk.redCard = true;

    // Force on-target shot (0.1 < onTargetProb) that misses empty net (0.999 >= boosted scoreProb)
    const rolls = [0.1, 0.999, 0.2];
    let rollIdx = 0;
    const origNext = internal.rng.next;
    internal.rng.next = () => rolls[rollIdx++] ?? 0.5;
    try {
      const tickEvents: Array<{ type: string }> = [];
      internal.restart = { kind: 'OPEN_PLAY' };
      internal.executePenalty('home', tickEvents);

      expect(tickEvents.some((e) => e.type === 'WOODWORK')).toBe(true);
      expect(tickEvents.some((e) => e.type === 'PENALTY_MISSED')).toBe(true);
      expect(internal.restart.kind).toBe('GOAL_KICK');
      expect(internal.restart.side).toBe('away');
    } finally {
      internal.rng.next = origNext;
    }
  });

  it('prevents checkMinuteInjuries from stacking a second injury on an already-injured player and guards non-finite age in readiness', () => {
    const { home, away, homeSquad, awaySquad, homeTactic, awayTactic } = createFixturePair(55);

    // Non-finite age in readiness.ts must still produce finite injuryRiskMultiplier
    const nanAgeSquad = homeSquad.map((p, idx) => (idx === 0 ? { ...p, age: Number.NaN } : p));
    const readiness = computeMatchReadiness(
      home,
      homeTactic.slots.map((s) => nanAgeSquad.find((p) => p.id === s.playerId)!),
      homeTactic,
      { isHome: true, isDerby: false, isBigMatch: false },
      createRng(7),
    );
    for (const pr of readiness.players) {
      expect(Number.isFinite(pr.injuryRiskMultiplier)).toBe(true);
      expect(Number.isFinite(pr.overallReadiness)).toBe(true);
    }

    const session = new LiveMatchSession({
      fixtureId: 'f-inj-nodup',
      seed: 321,
      homeClub: home,
      awayClub: away,
      homeSquad,
      awaySquad,
      homeTactic,
      awayTactic,
    });
    session.stepTick();

    const internal = session as unknown as {
      agents: Array<{
        playerId: string;
        onPitch: boolean;
        liveKnockSeverity: 0 | 1 | 2;
        liveReadiness: { injuryRiskMultiplier: number };
      }>;
      injuries: Array<{ playerId: string; days: number; type: string }>;
      rng: { next: () => number };
      checkMinuteInjuries: (tickEvents: Array<{ type: string; playerId?: string }>) => void;
    };

    const targetAgent = internal.agents[1];
    for (const a of internal.agents) {
      a.liveReadiness.injuryRiskMultiplier = a === targetAgent ? 100000 : 0;
    }

    const origNext = internal.rng.next;
    internal.rng.next = () => 0;
    try {
      const firstTickEvents: Array<{ type: string; playerId?: string }> = [];
      internal.checkMinuteInjuries(firstTickEvents);
      expect(targetAgent.liveKnockSeverity).toBe(2);
      expect(internal.injuries.filter((i) => i.playerId === targetAgent.playerId)).toHaveLength(1);

      const secondTickEvents: Array<{ type: string; playerId?: string }> = [];
      internal.checkMinuteInjuries(secondTickEvents);
      expect(internal.injuries.filter((i) => i.playerId === targetAgent.playerId)).toHaveLength(1);
      expect(secondTickEvents.filter((e) => e.playerId === targetAgent.playerId)).toHaveLength(0);
    } finally {
      internal.rng.next = origNext;
    }
  });
});
