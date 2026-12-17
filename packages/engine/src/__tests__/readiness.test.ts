import { describe, it, expect } from 'vitest';
import {
  generateStarterWorld,
  createDefaultTactic,
  computeMatchReadiness,
  computeEffectiveAttribute,
  createRng,
  FORMATION_PRESETS,
  ROLE_DEFINITIONS,
  POSITION_CODES,
  type FormationId,
  type PlayerRoleId,
  type Duty,
  type Player,
} from '../index.js';

const ALL_FORMATIONS: readonly FormationId[] = [
  '4-3-3',
  '4-2-3-1',
  '4-4-2',
  '3-5-2',
  '3-4-2-1',
  '5-3-2',
];

const ALL_ROLES: readonly PlayerRoleId[] = [
  'SWEEPER_KEEPER',
  'CENTRAL_DEFENDER',
  'BALL_PLAYING_DEFENDER',
  'WING_BACK',
  'INVERTED_FULL_BACK',
  'DEFENSIVE_MIDFIELDER',
  'DEEP_LYING_PLAYMAKER',
  'BOX_TO_BOX',
  'MEZZALA',
  'ATTACKING_MIDFIELDER',
  'WINGER',
  'INSIDE_FORWARD',
  'ADVANCED_FORWARD',
  'PRESSING_FORWARD',
];

const ALL_DUTIES: readonly Duty[] = ['DEFEND', 'SUPPORT', 'ATTACK'];

describe('Tactical Formations & Roles', () => {
  it('defines all 6 formation presets on normalized [0..1] x [0..1] pitch coordinates', () => {
    for (const formation of ALL_FORMATIONS) {
      const slots = FORMATION_PRESETS[formation];
      expect(slots).toHaveLength(11);
      const gkSlots = slots.filter((s) => s.position === 'GK');
      expect(gkSlots).toHaveLength(1);
      expect(gkSlots[0].slotIndex).toBe(0);

      const indices = new Set<number>();
      for (const slot of slots) {
        expect(indices.has(slot.slotIndex)).toBe(false);
        indices.add(slot.slotIndex);
        expect(POSITION_CODES).toContain(slot.position);
        expect(ALL_ROLES).toContain(slot.defaultRole);
        expect(ALL_DUTIES).toContain(slot.defaultDuty);
        expect(slot.x).toBeGreaterThanOrEqual(0);
        expect(slot.x).toBeLessThanOrEqual(1);
        expect(slot.y).toBeGreaterThanOrEqual(0);
        expect(slot.y).toBeLessThanOrEqual(1);
        expect(slot.allowedRoles).toContain(slot.defaultRole);
      }
    }
  });

  it('defines all 14 FM roles with key attributes and Defend/Support/Attack modifiers', () => {
    expect(Object.keys(ROLE_DEFINITIONS)).toHaveLength(14);
    for (const roleId of ALL_ROLES) {
      const def = ROLE_DEFINITIONS[roleId];
      expect(def).toBeDefined();
      expect(def.id).toBe(roleId);
      expect(def.keyAttributes.length).toBeGreaterThanOrEqual(3);
      expect(def.naturalPositions.length).toBeGreaterThanOrEqual(1);
      expect(def.availableDuties.length).toBeGreaterThanOrEqual(1);
      for (const duty of ALL_DUTIES) {
        expect(def.dutyModifiers[duty]).toBeDefined();
      }
    }

    // Attack duty pushes further forward than Support, which pushes further forward than Defend
    const wb = ROLE_DEFINITIONS.WING_BACK;
    expect(wb.dutyModifiers.ATTACK.forwardOffset).toBeGreaterThan(wb.dutyModifiers.SUPPORT.forwardOffset);
    expect(wb.dutyModifiers.SUPPORT.forwardOffset).toBeGreaterThan(wb.dutyModifiers.DEFEND.forwardOffset);

    // Inverted full-back tucks inside compared to classic winger
    expect(ROLE_DEFINITIONS.INVERTED_FULL_BACK.widthBias).toBeGreaterThan(ROLE_DEFINITIONS.WINGER.widthBias);
  });

  it('auto-picks best-fit 11 starters (excluding injured/suspended) and up to 9 bench players', () => {
    const world = generateStarterWorld(101, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const squad = world.players.filter((p) => p.clubId === club.id);

    for (const formation of ALL_FORMATIONS) {
      const tactic = createDefaultTactic(club.id, squad, formation);
      expect(tactic.clubId).toBe(club.id);
      expect(tactic.formation).toBe(formation);
      expect(tactic.slots).toHaveLength(11);
      expect(tactic.benchIds).toHaveLength(9);

      const starterIds = new Set(tactic.slots.map((s) => s.playerId));
      const benchSet = new Set(tactic.benchIds);
      expect(starterIds.size).toBe(11);
      expect(benchSet.size).toBe(9);
      for (const bId of benchSet) {
        expect(starterIds.has(bId)).toBe(false);
      }

      const gk = squad.find((p) => p.id === tactic.slots[0].playerId)!;
      expect(gk.positions.GK).toBeGreaterThanOrEqual(15);
    }

    // Excludes injured and suspended players from starting XI when eligible alternatives exist
    const defaultTactic = createDefaultTactic(club.id, squad, '4-3-3');
    const injuredId = defaultTactic.slots[1].playerId;
    const suspendedId = defaultTactic.slots[9].playerId;
    const modifiedSquad: Player[] = squad.map((p) => {
      if (p.id === injuredId) return { ...p, injuryDaysRemaining: 10 };
      if (p.id === suspendedId) return { ...p, suspendedMatches: 2 };
      return p;
    });
    const safeTactic = createDefaultTactic(club.id, modifiedSquad, '4-3-3');
    const safeStarterIds = new Set(safeTactic.slots.map((s) => s.playerId));
    expect(safeStarterIds.has(injuredId)).toBe(false);
    expect(safeStarterIds.has(suspendedId)).toBe(false);
  });
});

describe('Holistic MatchReadinessContext', () => {
  it('penalizes low fitness/condition, low morale, poor form, out-of-position, and weak staff/facilities', () => {
    const world = generateStarterWorld(101, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const squad = world.players.filter((p) => p.clubId === club.id);
    const tactic = createDefaultTactic(club.id, squad, '4-2-3-1');
    const starters = tactic.slots.map((s) => squad.find((p) => p.id === s.playerId)!);

    const healthyClub = {
      ...club,
      facilities: { ...club.facilities, training: 19, medical: 19 },
      staffSummary: { ...club.staffSummary, coaching: 19, tacticalPrep: 19, medical: 19, sportsScience: 19 },
    };
    const healthyStarters: Player[] = starters.map((p) => ({
      ...p,
      condition: 98,
      sharpness: 95,
      morale: 92,
      form: 7.8,
      knockSeverity: 0 as const,
    }));

    const strugglingClub = {
      ...club,
      facilities: { ...club.facilities, training: 6, medical: 6 },
      staffSummary: { ...club.staffSummary, coaching: 6, tacticalPrep: 6, medical: 6, sportsScience: 6 },
    };
    const strugglingStarters: Player[] = starters.map((p) => ({
      ...p,
      condition: 68,
      sharpness: 55,
      morale: 25,
      form: 5.8,
      knockSeverity: 1 as const,
    }));

    const goodCtx = computeMatchReadiness(
      healthyClub,
      healthyStarters,
      tactic,
      { isHome: true, isDerby: false, isBigMatch: false },
      createRng(7),
    );
    const badCtx = computeMatchReadiness(
      strugglingClub,
      strugglingStarters,
      tactic,
      { isHome: true, isDerby: false, isBigMatch: false },
      createRng(7),
    );

    expect(goodCtx.teamReadinessScore).toBeGreaterThan(badCtx.teamReadinessScore + 15);
    expect(badCtx.players[1].injuryRiskMultiplier).toBeGreaterThan(goodCtx.players[1].injuryRiskMultiplier * 1.5);
    const goodPace = computeEffectiveAttribute(15, goodCtx.players[1], 'physical');
    const badPace = computeEffectiveAttribute(15, badCtx.players[1], 'physical');
    expect(goodPace).toBeGreaterThan(badPace + 2.5);
  });

  it('applies steep condition drop-off below 85% and progressive knock severity penalties', () => {
    const world = generateStarterWorld(202, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'eng-t1-02')!;
    const squad = world.players.filter((p) => p.clubId === club.id);
    const tactic = createDefaultTactic(club.id, squad, '4-3-3');
    const starters = tactic.slots.map((s) => squad.find((p) => p.id === s.playerId)!);

    const makeWithCondition = (cond: number, knock: 0 | 1 | 2 = 0): Player[] =>
      starters.map((p) => ({
        ...p,
        condition: cond,
        sharpness: 85,
        morale: 75,
        happiness: 75,
        form: 7.0,
        knockSeverity: knock,
      }));

    const ctx98 = computeMatchReadiness(club, makeWithCondition(98), tactic, { isHome: true, isDerby: false, isBigMatch: false }, createRng(11));
    const ctx85 = computeMatchReadiness(club, makeWithCondition(85), tactic, { isHome: true, isDerby: false, isBigMatch: false }, createRng(11));
    const ctx70 = computeMatchReadiness(club, makeWithCondition(70), tactic, { isHome: true, isDerby: false, isBigMatch: false }, createRng(11));

    const dropHigh = ctx98.players[1].physicalMultiplier - ctx85.players[1].physicalMultiplier;
    const dropLow = ctx85.players[1].physicalMultiplier - ctx70.players[1].physicalMultiplier;
    expect(dropHigh).toBeGreaterThan(0);
    // Drop per point below 85% must be steeper than above 85%
    expect(dropLow / 15).toBeGreaterThan((dropHigh / 13) * 1.8);

    const knock1 = computeMatchReadiness(club, makeWithCondition(95, 1), tactic, { isHome: true, isDerby: false, isBigMatch: false }, createRng(11));
    const knock2 = computeMatchReadiness(club, makeWithCondition(95, 2), tactic, { isHome: true, isDerby: false, isBigMatch: false }, createRng(11));
    expect(knock1.players[1].overallReadiness).toBeLessThan(ctx98.players[1].overallReadiness - 5);
    expect(knock2.players[1].overallReadiness).toBeLessThan(knock1.players[1].overallReadiness - 5);
    expect(knock2.players[1].injuryRiskMultiplier).toBeGreaterThan(knock1.players[1].injuryRiskMultiplier * 1.4);
  });

  it('penalizes out-of-position assignments, poor role suitability, low sharpness, low morale, and cold form', () => {
    const world = generateStarterWorld(303, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'esp-t1-01')!;
    const squad = world.players.filter((p) => p.clubId === club.id);
    const tactic = createDefaultTactic(club.id, squad, '4-2-3-1');
    const starters = tactic.slots.map((s) => squad.find((p) => p.id === s.playerId)!);

    const baseline: Player[] = starters.map((p) => ({
      ...p,
      condition: 95,
      sharpness: 90,
      morale: 85,
      happiness: 85,
      form: 7.4,
      knockSeverity: 0 as const,
    }));

    // Force an outfield player to be unfamiliar (familiarity 2) in their assigned slot
    const outOfPos: Player[] = baseline.map((p, idx) =>
      idx === 1
        ? { ...p, positions: { ...p.positions, [tactic.slots[1].position]: 2 } }
        : p,
    );

    const lowSharpness: Player[] = baseline.map((p) => ({ ...p, sharpness: 40 }));
    const lowMorale: Player[] = baseline.map((p) => ({ ...p, morale: 20, happiness: 20 }));
    const poorForm: Player[] = baseline.map((p) => ({ ...p, form: 5.4 }));

    const opts = { isHome: false, isDerby: false, isBigMatch: false };
    const baseCtx = computeMatchReadiness(club, baseline, tactic, opts, createRng(5));
    const oopCtx = computeMatchReadiness(club, outOfPos, tactic, opts, createRng(5));
    const rustyCtx = computeMatchReadiness(club, lowSharpness, tactic, opts, createRng(5));
    const unhappyCtx = computeMatchReadiness(club, lowMorale, tactic, opts, createRng(5));
    const slumpCtx = computeMatchReadiness(club, poorForm, tactic, opts, createRng(5));

    expect(oopCtx.players[1].positionalFamiliarity).toBe(2);
    expect(oopCtx.players[1].positionalMultiplier).toBeLessThan(0.75);
    expect(oopCtx.players[1].mentalMultiplier).toBeLessThan(baseCtx.players[1].mentalMultiplier - 0.15);
    expect(rustyCtx.players[1].technicalMultiplier).toBeLessThan(baseCtx.players[1].technicalMultiplier - 0.08);
    expect(unhappyCtx.players[1].mentalMultiplier).toBeLessThan(baseCtx.players[1].mentalMultiplier - 0.10);
    expect(slumpCtx.players[1].technicalMultiplier).toBeLessThan(baseCtx.players[1].technicalMultiplier - 0.05);

    // Role suitability: weak ball-playing attributes vs elite ball-playing attributes in BPD role
    const bpdTactic = {
      ...tactic,
      slots: tactic.slots.map((s, idx) =>
        idx === 2 ? { ...s, position: 'DC' as const, role: 'BALL_PLAYING_DEFENDER' as const } : s,
      ),
    };
    const strongBpd: Player[] = baseline.map((p, idx) =>
      idx === 2
        ? {
            ...p,
            positions: { ...p.positions, DC: 20 },
            technical: { ...p.technical, passing: 18, firstTouch: 17, technique: 17, tackling: 17, marking: 17, heading: 16 },
            mental: { ...p.mental, composure: 18, vision: 17, decisions: 18, positioning: 17 },
          }
        : p,
    );
    const weakBpd: Player[] = baseline.map((p, idx) =>
      idx === 2
        ? {
            ...p,
            positions: { ...p.positions, DC: 20 },
            technical: { ...p.technical, passing: 4, firstTouch: 5, technique: 4, tackling: 6, marking: 6, heading: 6 },
            mental: { ...p.mental, composure: 4, vision: 3, decisions: 5, positioning: 6 },
          }
        : p,
    );
    const strongBpdCtx = computeMatchReadiness(club, strongBpd, bpdTactic, opts, createRng(5));
    const weakBpdCtx = computeMatchReadiness(club, weakBpd, bpdTactic, opts, createRng(5));
    expect(strongBpdCtx.players[2].technicalMultiplier).toBeGreaterThan(weakBpdCtx.players[2].technicalMultiplier + 0.02);
  });

  it('models consistency variance, importantMatches in big games, cohesion, staff/facilities, and home advantage', () => {
    const world = generateStarterWorld(404, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'ger-t1-01')!;
    const squad = world.players.filter((p) => p.clubId === club.id);
    const tactic = createDefaultTactic(club.id, squad, '4-3-3');
    const starters = tactic.slots.map((s) => squad.find((p) => p.id === s.playerId)!);

    // Consistency: low consistency produces wider spread across seeds than high consistency
    const consistentPlayers: Player[] = starters.map((p) => ({
      ...p,
      hidden: { ...p.hidden, consistency: 19 },
    }));
    const erraticPlayers: Player[] = starters.map((p) => ({
      ...p,
      hidden: { ...p.hidden, consistency: 2 },
    }));
    const consistentTech: number[] = [];
    const erraticTech: number[] = [];
    for (let s = 1; s <= 30; s++) {
      consistentTech.push(
        computeMatchReadiness(club, consistentPlayers, tactic, { isHome: true, isDerby: false, isBigMatch: false }, createRng(s))
          .players[1].technicalMultiplier,
      );
      erraticTech.push(
        computeMatchReadiness(club, erraticPlayers, tactic, { isHome: true, isDerby: false, isBigMatch: false }, createRng(s))
          .players[1].technicalMultiplier,
      );
    }
    const range = (xs: number[]): number => Math.max(...xs) - Math.min(...xs);
    expect(range(erraticTech)).toBeGreaterThan(range(consistentTech) * 2.5);

    // Important matches in big match
    const clutchPlayers: Player[] = starters.map((p) => ({
      ...p,
      hidden: { ...p.hidden, consistency: 15, importantMatches: 19 },
    }));
    const nervousPlayers: Player[] = starters.map((p) => ({
      ...p,
      hidden: { ...p.hidden, consistency: 15, importantMatches: 3 },
    }));
    const bigOpts = { isHome: false, isDerby: true, isBigMatch: true };
    const clutchCtx = computeMatchReadiness(club, clutchPlayers, tactic, bigOpts, createRng(19));
    const nervousCtx = computeMatchReadiness(club, nervousPlayers, tactic, bigOpts, createRng(19));
    expect(clutchCtx.players[1].mentalMultiplier).toBeGreaterThan(nervousCtx.players[1].mentalMultiplier + 0.04);

    // Staff, facilities, cohesion, familiarity, and home advantage
    const eliteClub = {
      ...club,
      tacticalCohesion: 94,
      facilities: { ...club.facilities, training: 20, medical: 20 },
      staffSummary: { ...club.staffSummary, coaching: 20, tacticalPrep: 20, medical: 20, sportsScience: 20 },
    };
    const poorClub = {
      ...club,
      tacticalCohesion: 25,
      facilities: { ...club.facilities, training: 3, medical: 3 },
      staffSummary: { ...club.staffSummary, coaching: 3, tacticalPrep: 3, medical: 3, sportsScience: 3 },
    };
    const familiarTactic = { ...tactic, familiarity: 95 };
    const unfamiliarTactic = { ...tactic, familiarity: 20 };

    const eliteHome = computeMatchReadiness(eliteClub, starters, familiarTactic, { isHome: true, isDerby: false, isBigMatch: false, attendanceRatio: 1 }, createRng(3));
    const poorAway = computeMatchReadiness(poorClub, starters, unfamiliarTactic, { isHome: false, isDerby: false, isBigMatch: false, attendanceRatio: 0.4 }, createRng(3));

    expect(eliteHome.tacticalPrepBonus).toBeGreaterThan(poorAway.tacticalPrepBonus + 0.05);
    expect(eliteHome.setPieceBonus).toBeGreaterThan(poorAway.setPieceBonus + 0.05);
    expect(eliteHome.cohesionMultiplier).toBeGreaterThan(poorAway.cohesionMultiplier + 0.08);
    expect(eliteHome.homeAdvantageMultiplier).toBeGreaterThan(poorAway.homeAdvantageMultiplier);
    expect(eliteHome.medicalMitigation).toBeGreaterThan(poorAway.medicalMitigation + 0.15);
    expect(eliteHome.players[1].fatigueDrainMultiplier).toBeLessThan(poorAway.players[1].fatigueDrainMultiplier);
    expect(eliteHome.players[1].injuryRiskMultiplier).toBeLessThan(poorAway.players[1].injuryRiskMultiplier);
  });

  it('is strictly deterministic for identical SeededRng seeds', () => {
    const world = generateStarterWorld(505, 2025);
    const club = world.clubs[0];
    const squad = world.players.filter((p) => p.clubId === club.id);
    const tactic = createDefaultTactic(club.id, squad, '4-2-3-1');
    const starters = tactic.slots.map((s) => squad.find((p) => p.id === s.playerId)!);
    const opts = { isHome: true, isDerby: true, isBigMatch: false };

    const a = computeMatchReadiness(club, starters, tactic, opts, createRng(99));
    const b = computeMatchReadiness(club, starters, tactic, opts, createRng(99));
    expect(a).toEqual(b);
  });

  it('handles outer-world squads, recentRatings streaks, zero positional familiarity, weather, pressing fatigue, and NaN inputs safely', () => {
    const world = generateStarterWorld(606, 2025);
    const outerClub = world.clubs.find((c) => c.isOuterWorld)!;
    const outerSquad = world.players.filter((p) => p.clubId === outerClub.id);

    for (const formation of ALL_FORMATIONS) {
      const t = createDefaultTactic(outerClub.id, outerSquad, formation);
      expect(t.slots).toHaveLength(11);
      expect(t.benchIds).toHaveLength(9);
      const gk = outerSquad.find((p) => p.id === t.slots[0].playerId)!;
      expect(gk.positions.GK).toBeGreaterThanOrEqual(15);
    }

    const tactic = createDefaultTactic(outerClub.id, outerSquad, '4-3-3');
    const starters = tactic.slots.map((s) => outerSquad.find((p) => p.id === s.playerId)!);

    const hotStreak: Player[] = starters.map((p) => ({
      ...p,
      recentRatings: [8.4, 8.2, 8.6, 8.1, 8.5],
    }));
    const coldStreak: Player[] = starters.map((p) => ({
      ...p,
      recentRatings: [5.4, 5.6, 5.5, 5.3, 5.7],
    }));

    const hotCtx = computeMatchReadiness(outerClub, hotStreak, tactic, { isHome: true, isDerby: false, isBigMatch: false, weather: 'CLEAR' }, createRng(1));
    const coldCtx = computeMatchReadiness(outerClub, coldStreak, tactic, { isHome: true, isDerby: false, isBigMatch: false, weather: 'RAIN' }, createRng(1));
    expect(hotCtx.players[1].technicalMultiplier).toBeGreaterThan(coldCtx.players[1].technicalMultiplier + 0.05);
    expect(coldCtx.players[1].injuryRiskMultiplier).toBeGreaterThan(hotCtx.players[1].injuryRiskMultiplier);

    // Zero positional familiarity & high pressing fatigue drain
    const zeroPos: Player[] = starters.map((p, idx) =>
      idx === 1 ? { ...p, positions: { ...p.positions, [tactic.slots[1].position]: 0 } } : p,
    );
    const highPressTactic = {
      ...tactic,
      instructions: { ...tactic.instructions, pressingIntensity: 'MUCH_MORE_OFTEN' as const, tempo: 'MUCH_HIGHER' as const },
    };
    const lowPressTactic = {
      ...tactic,
      instructions: { ...tactic.instructions, pressingIntensity: 'MUCH_LESS_OFTEN' as const, tempo: 'MUCH_LOWER' as const },
    };
    const highPressCtx = computeMatchReadiness(outerClub, zeroPos, highPressTactic, { isHome: false, isDerby: false, isBigMatch: false }, createRng(2));
    const lowPressCtx = computeMatchReadiness(outerClub, starters, lowPressTactic, { isHome: false, isDerby: false, isBigMatch: false }, createRng(2));

    expect(highPressCtx.players[1].positionalFamiliarity).toBe(0);
    expect(highPressCtx.players[1].positionalMultiplier).toBeLessThan(0.65);
    expect(highPressCtx.players[2].fatigueDrainMultiplier).toBeGreaterThan(lowPressCtx.players[2].fatigueDrainMultiplier * 1.3);

    // NaN / out-of-range safety
    const safeEff = computeEffectiveAttribute(Number.NaN, hotCtx.players[1], 'technical');
    expect(Number.isFinite(safeEff)).toBe(true);
    expect(safeEff).toBeGreaterThanOrEqual(1);
    expect(safeEff).toBeLessThanOrEqual(22);
  });
});
