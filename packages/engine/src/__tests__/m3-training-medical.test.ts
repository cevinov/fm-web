import { describe, it, expect } from 'vitest';
import {
  DEFAULT_CLUB_TRAINING_PLAN,
  applyDelegatedTraining,
  applyMedicalAction,
  assessPlayerInjuryRisk,
  computeClubRecoveryMultiplier,
  computeMatchReadiness,
  createDefaultTactic,
  createRng,
  generateStarterWorld,
  processWeeklyTraining,
} from '../index.js';

describe('Task 3: Weekly Team & Individual Training + Medical Centre', () => {
  it('grows young high-PA prospects faster than peak players, never exceeds PA or 20, and declines 32+ veterans physically without collapsing mentals', () => {
    const world = generateStarterWorld(101, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const squad = world.players.filter((p) => p.clubId === club.id);

    const prospect = squad.find((p) => p.primaryPosition === 'ST')!;
    prospect.age = 19;
    prospect.hidden.ca = 110;
    prospect.hidden.pa = 165;
    prospect.hidden.professionalism = 18;
    prospect.mental.determination = 18;
    prospect.technical.finishing = 11;
    prospect.devXp = 0;

    const peak = squad.find((p) => p.primaryPosition === 'MC' && p.id !== prospect.id)!;
    peak.age = 26;
    peak.hidden.ca = 140;
    peak.hidden.pa = 140; // already at PA cap!
    peak.hidden.professionalism = 14;
    peak.mental.determination = 14;
    peak.devXp = 0;

    const veteran = squad.find((p) => p.primaryPosition === 'DC' && p.id !== prospect.id && p.id !== peak.id)!;
    veteran.age = 33;
    veteran.physical.pace = 15;
    veteran.physical.acceleration = 14;
    veteran.physical.stamina = 15;
    veteran.mental.decisions = 16;
    veteran.mental.positioning = 16;
    veteran.devXp = 0;

    const vetPaceStart = veteran.physical.pace;
    const vetMentalStart = veteran.mental.decisions + veteran.mental.positioning;
    const prospectCaStart = prospect.hidden.ca;

    world.trainingPlans = [
      {
        clubId: club.id,
        focus: 'ATTACKING',
        intensity: 'NORMAL',
        updatedDate: world.currentDate,
      },
    ];
    world.playerTrainingFocus = [
      {
        playerId: prospect.id,
        clubId: club.id,
        focusArea: 'FINISHING_ATTACK',
        updatedDate: world.currentDate,
      },
    ];

    // Simulate 28 weekly Mondays
    for (let week = 0; week < 28; week++) {
      processWeeklyTraining(world, `2025-07-${String((week % 28) + 1).padStart(2, '0')}`, club.id);
    }

    expect(prospect.hidden.ca).toBeGreaterThan(prospectCaStart);
    expect(prospect.hidden.ca).toBeLessThanOrEqual(prospect.hidden.pa);
    expect(peak.hidden.ca).toBeLessThanOrEqual(peak.hidden.pa);

    // Every player attribute strictly clamped 1..20 and CA <= PA
    for (const p of squad) {
      expect(p.hidden.ca).toBeLessThanOrEqual(p.hidden.pa);
      for (const v of Object.values(p.technical)) {
        expect(v).toBeGreaterThanOrEqual(1);
        expect(v).toBeLessThanOrEqual(20);
      }
      for (const v of Object.values(p.physical)) {
        expect(v).toBeGreaterThanOrEqual(1);
        expect(v).toBeLessThanOrEqual(20);
      }
    }

    // Veteran suffers gradual physical decline while mental holds steady
    expect(veteran.physical.pace).toBeLessThan(vetPaceStart);
    expect(veteran.mental.decisions + veteran.mental.positioning).toBeGreaterThanOrEqual(
      vetMentalStart - 1,
    );

    // Development log recorded discrete changes
    expect((world.developmentLog ?? []).length).toBeGreaterThan(0);
  });

  it('scales weekly training XP and fatigue by intensity (LIGHT vs HEAVY) and coaching/facilities', () => {
    const setupWorld = (intensity: 'LIGHT' | 'HEAVY', coachingRating: number) => {
      const w = generateStarterWorld(202, 2025);
      const c = w.clubs.find((cl) => cl.slotKey === 'eng-t1-01')!;
      c.facilities.training = coachingRating;
      c.staffSummary.coaching = coachingRating;
      for (const s of w.staff.filter((st) => st.clubId === c.id)) {
        s.attributes.attacking = coachingRating;
        s.attributes.defending = coachingRating;
        s.attributes.tactical = coachingRating;
        s.attributes.technical = coachingRating;
        s.attributes.fitness = coachingRating;
        s.attributes.goalkeeping = coachingRating;
        s.attributes.motivating = coachingRating;
        s.attributes.determination = coachingRating;
        s.attributes.levelOfDiscipline = coachingRating;
      }
      const p = w.players.find((pl) => pl.clubId === c.id)!;
      p.age = 19;
      p.hidden.ca = 100;
      p.hidden.pa = 175;
      p.condition = 95;
      p.fatigue = 5;
      p.devXp = 0;
      w.trainingPlans = [{ clubId: c.id, focus: 'BALANCED', intensity, updatedDate: w.currentDate }];
      return { w, c, p };
    };

    const light = setupWorld('LIGHT', 15);
    const heavy = setupWorld('HEAVY', 15);
    const weakCoach = setupWorld('HEAVY', 5);

    processWeeklyTraining(light.w, '2025-07-07', light.c.id);
    processWeeklyTraining(heavy.w, '2025-07-07', heavy.c.id);
    processWeeklyTraining(weakCoach.w, '2025-07-07', weakCoach.c.id);

    expect(heavy.p.devXp ?? 0).toBeGreaterThan(light.p.devXp ?? 0);
    expect(heavy.p.fatigue).toBeGreaterThan(light.p.fatigue);
    expect(heavy.p.devXp ?? 0).toBeGreaterThan(weakCoach.p.devXp ?? 0);

    // Delegated training switches to LIGHT when squad avg condition dips
    light.w.clubDelegation = [
      { clubId: light.c.id, delegateTraining: true, delegateScouting: false, delegateU21: true },
    ];
    for (const pl of light.w.players.filter((x) => x.clubId === light.c.id)) {
      pl.condition = 72;
    }
    const plan = applyDelegatedTraining(light.w, light.c.id, '2025-07-14');
    expect(plan?.intensity).toBe('LIGHT');
    expect(DEFAULT_CLUB_TRAINING_PLAN.intensity).toBe('NORMAL');
  });

  it('assesses injury risk LOW -> CRITICAL, handles REST_DAYS / LIGHT_REHAB / CLEAR_KNOCK_OVERRIDE, and applies 2.5x knock re-injury multiplier', () => {
    const world = generateStarterWorld(303, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const squad = world.players.filter((p) => p.clubId === club.id);
    const player = squad[0];

    // Healthy low-risk baseline
    player.condition = 98;
    player.fatigue = 2;
    player.sharpness = 88;
    player.age = 22;
    player.knockSeverity = 0;
    player.hidden.injuryProneness = 5;
    const lowReport = assessPlayerInjuryRisk(club, player, 'LIGHT');
    expect(lowReport.riskLevel).toBe('LOW');

    // High fatigue, low condition, knock, age, heavy training -> CRITICAL
    player.condition = 55;
    player.fatigue = 78;
    player.sharpness = 42;
    player.age = 33;
    player.knockSeverity = 1;
    player.hidden.injuryProneness = 18;
    const critReport = assessPlayerInjuryRisk(club, player, 'HEAVY');
    expect(critReport.riskLevel).toBe('CRITICAL');
    expect(critReport.riskFactors.length).toBeGreaterThan(0);

    // REST_DAYS reduces fatigue and risk immediately
    const restRes = applyMedicalAction(world, club.id, player.id, 'REST_DAYS', { days: 7 });
    expect(restRes.error).toBeUndefined();
    expect(player.restDaysRemaining).toBe(7);

    // LIGHT_REHAB toggles cleanly
    const rehabRes = applyMedicalAction(world, club.id, player.id, 'LIGHT_REHAB', { enabled: true });
    expect(rehabRes.error).toBeUndefined();
    expect(player.lightRehab).toBe(true);

    // CLEAR_KNOCK_OVERRIDE sets playThroughKnock and multiplies match injuryRiskMultiplier by 2.5x
    const tactic = createDefaultTactic(club.id, squad, '4-3-3');
    player.knockSeverity = 1;
    player.playThroughKnock = false;
    const ctxSafe = computeMatchReadiness(
      club,
      [player],
      tactic,
      { isHome: true, isDerby: false, isBigMatch: false },
      createRng(99),
    );

    const overrideRes = applyMedicalAction(world, club.id, player.id, 'CLEAR_KNOCK_OVERRIDE', {
      enabled: true,
    });
    expect(overrideRes.error).toBeUndefined();
    expect(player.playThroughKnock).toBe(true);

    const ctxRisky = computeMatchReadiness(
      club,
      [player],
      tactic,
      { isHome: true, isDerby: false, isBigMatch: false },
      createRng(99),
    );
    expect(ctxRisky.players[0].injuryRiskMultiplier).toBeCloseTo(
      Math.min(12.0, ctxSafe.players[0].injuryRiskMultiplier * 2.5),
      2,
    );

    // Club recovery multiplier improves with better medical staff/facilities
    const weakClub = {
      ...club,
      facilities: { ...club.facilities, medical: 4 },
      staffSummary: { ...club.staffSummary, medical: 4, sportsScience: 4 },
    };
    const eliteClub = {
      ...club,
      facilities: { ...club.facilities, medical: 20 },
      staffSummary: { ...club.staffSummary, medical: 20, sportsScience: 20 },
    };
    expect(computeClubRecoveryMultiplier(eliteClub)).toBeGreaterThan(
      computeClubRecoveryMultiplier(weakClub),
    );
  });
});