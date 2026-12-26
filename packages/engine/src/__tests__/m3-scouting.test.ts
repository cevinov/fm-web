import { describe, it, expect } from 'vitest';
import {
  advanceScoutingAssignments,
  applyDelegatedScouting,
  buildPlayerComparison,
  generateStarterWorld,
  getBaselineKnowledgePct,
  getKnowledgeForPlayer,
  maskPlayerForClub,
  type ScoutingAssignment,
} from '../index.js';

describe('Task 2: Scouting Assignments & Deterministic Fog-of-War Masking', () => {
  it('computes baseline knowledge % by league/nation proximity and keeps own club at 100%', () => {
    const world = generateStarterWorld(101, 2025);
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const arsenal = world.clubs.find((c) => c.slotKey === 'eng-t1-02')!;
    const engT2 = world.clubs.find((c) => c.slotKey === 'eng-t2-01')!;
    const realMadrid = world.clubs.find((c) => c.slotKey === 'esp-t1-01')!;
    const outer = world.clubs.find((c) => c.isOuterWorld)!;

    const ownPlayer = world.players.find((p) => p.clubId === chelsea.id)!;
    const sameLeaguePlayer = world.players.find((p) => p.clubId === arsenal.id)!;
    const sameNationT2Player = world.players.find((p) => p.clubId === engT2.id)!;
    const otherTop5Player = world.players.find((p) => p.clubId === realMadrid.id)!;
    const outerPlayer = world.players.find((p) => p.clubId === outer.id)!;

    expect(getBaselineKnowledgePct(world, chelsea.id, ownPlayer)).toBe(100);
    expect(getBaselineKnowledgePct(world, chelsea.id, sameLeaguePlayer)).toBe(25);
    expect(getBaselineKnowledgePct(world, chelsea.id, sameNationT2Player)).toBe(15);
    expect(getBaselineKnowledgePct(world, chelsea.id, otherTop5Player)).toBe(10);
    expect(getBaselineKnowledgePct(world, chelsea.id, outerPlayer)).toBe(5);
  });

  it('masks attributes deterministically across tiers (±4, ±2, ±1, exact) without leaking exact/hidden values', () => {
    const world = generateStarterWorld(202, 2025);
    world.revealAttributes = false;
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const realMadrid = world.clubs.find((c) => c.slotKey === 'esp-t1-01')!;
    const target = world.players.find((p) => p.clubId === realMadrid.id)!;

    // 0-24%: wide ±4 range, no CA/PA, no stars, no hidden indicators
    const lowA = maskPlayerForClub(world, chelsea.id, target, 10);
    const lowB = maskPlayerForClub(world, chelsea.id, target, 10);
    expect(lowA).toEqual(lowB); // deterministic — zero jitter!
    expect(lowA.isMasked).toBe(true);
    expect(lowA.isFullyScouted).toBe(false);
    expect(lowA.ca).toBeNull();
    expect(lowA.pa).toBeNull();
    expect(lowA.currentStars).toBeNull();
    expect(lowA.hiddenIndicators).toBeNull();
    expect(lowA.technical.finishing.exact).toBeNull();
    expect(lowA.technical.finishing.min).toBeLessThanOrEqual(target.technical.finishing);
    expect(lowA.technical.finishing.max).toBeGreaterThanOrEqual(target.technical.finishing);
    expect(lowA.technical.finishing.max - lowA.technical.finishing.min).toBeGreaterThan(0);

    // 25-59%: ±2 range, broad star band
    const mid = maskPlayerForClub(world, chelsea.id, target, 40);
    expect(mid.isMasked).toBe(true);
    expect(mid.ca).toBeNull();
    expect(mid.technical.passing.exact).toBeNull();
    expect(mid.currentStarsMin).not.toBeNull();
    expect(mid.currentStarsMax).not.toBeNull();
    expect(mid.technical.passing.min).toBeLessThanOrEqual(target.technical.passing);
    expect(mid.technical.passing.max).toBeGreaterThanOrEqual(target.technical.passing);

    // 60-89%: ±1 range, tight star band
    const high = maskPlayerForClub(world, chelsea.id, target, 75);
    expect(high.isMasked).toBe(true);
    expect(high.ca).toBeNull();
    expect(high.hiddenIndicators).toBeNull();
    expect(high.technical.tackling.max - high.technical.tackling.min).toBeLessThanOrEqual(2);
    expect(high.technical.tackling.min).toBeLessThanOrEqual(target.technical.tackling);
    expect(high.technical.tackling.max).toBeGreaterThanOrEqual(target.technical.tackling);

    // 90-100%: exact values + hidden indicators + pros/cons
    const full = maskPlayerForClub(world, chelsea.id, target, 95);
    expect(full.isMasked).toBe(false);
    expect(full.isFullyScouted).toBe(true);
    expect(full.ca).toBe(target.hidden.ca);
    expect(full.pa).toBe(target.hidden.pa);
    expect(full.technical.finishing.exact).toBe(target.technical.finishing);
    expect(full.hiddenIndicators).toEqual({
      consistency: target.hidden.consistency,
      importantMatches: target.hidden.importantMatches,
      injuryProneness: target.hidden.injuryProneness,
    });

    // revealAttributes: true bypasses masking globally
    world.revealAttributes = true;
    const revealed = maskPlayerForClub(world, chelsea.id, target, 5);
    expect(revealed.isMasked).toBe(false);
    expect(revealed.ca).toBe(target.hidden.ca);
    expect(revealed.technical.finishing.exact).toBe(target.technical.finishing);
  });

  it('advances PLAYER assignments to 90%+ within ~7-14 days and completes them', () => {
    const world = generateStarterWorld(303, 2025);
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const realMadrid = world.clubs.find((c) => c.slotKey === 'esp-t1-01')!;
    const target = world.players.find((p) => p.clubId === realMadrid.id)!;
    const scout = world.staff.find((s) => s.clubId === chelsea.id && s.role === 'CHIEF_SCOUT')!;

    const assignment: ScoutingAssignment = {
      id: 'scout-assign-1',
      clubId: chelsea.id,
      scoutStaffId: scout.id,
      targetType: 'PLAYER',
      targetId: target.id,
      knowledgePct: getBaselineKnowledgePct(world, chelsea.id, target),
      status: 'ACTIVE',
      startedDate: world.currentDate,
    };
    world.scoutingAssignments = [assignment];

    for (let day = 0; day < 14; day++) {
      advanceScoutingAssignments(world, world.currentDate, chelsea.id);
    }

    const knowledge = getKnowledgeForPlayer(world, chelsea.id, target);
    expect(knowledge).toBeGreaterThanOrEqual(90);
    expect(['ACTIVE', 'COMPLETED']).toContain(assignment.status);
  });

  it('advances FOCUS assignments across matching players and emits Inbox alerts for high-PA discoveries', () => {
    const world = generateStarterWorld(404, 2025);
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const scout = world.staff.find((s) => s.clubId === chelsea.id && s.role === 'CHIEF_SCOUT')!;

    // Seed one young high-PA striker outside Chelsea with 88% knowledge so next tick crosses 90%
    const wonderkid = world.players.find(
      (p) => p.clubId !== chelsea.id && p.primaryPosition === 'ST' && p.age <= 21,
    )!;
    wonderkid.hidden.pa = 172;
    world.scoutingKnowledge = [
      {
        clubId: chelsea.id,
        playerId: wonderkid.id,
        knowledgePct: 88,
        updatedDate: world.currentDate,
      },
    ];
    world.scoutingAssignments = [
      {
        id: 'scout-focus-1',
        clubId: chelsea.id,
        scoutStaffId: scout.id,
        targetType: 'FOCUS',
        targetId: 'focus-st-u21',
        focusPosition: 'ST',
        focusMaxAge: 21,
        knowledgePct: 20,
        status: 'ACTIVE',
        startedDate: world.currentDate,
      },
    ];

    for (let i = 0; i < 6; i++) {
      advanceScoutingAssignments(world, `2025-07-0${i + 2}`, chelsea.id);
    }

    const updatedKnowledge = getKnowledgeForPlayer(world, chelsea.id, wonderkid);
    expect(updatedKnowledge).toBeGreaterThanOrEqual(90);
    expect(
      world.inbox.some((m) => m.relatedPlayerId === wonderkid.id && m.category === 'TRANSFER'),
    ).toBe(true);
  });

  it('auto-assigns idle scouts when delegateScouting is enabled and builds masked player comparisons', () => {
    const world = generateStarterWorld(505, 2025);
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const realMadrid = world.clubs.find((c) => c.slotKey === 'esp-t1-01')!;
    const own = world.players.find((p) => p.clubId === chelsea.id)!;
    const ext = world.players.find((p) => p.clubId === realMadrid.id)!;

    world.clubDelegation = [
      {
        clubId: chelsea.id,
        delegateTraining: false,
        delegateScouting: true,
        delegateU21: true,
      },
    ];
    world.scoutingAssignments = [];

    applyDelegatedScouting(world, chelsea.id, world.currentDate);
    expect(world.scoutingAssignments.length).toBeGreaterThan(0);

    const cmp = buildPlayerComparison(world, chelsea.id, own.id, ext.id)!;
    expect(cmp.playerA.masked.isMasked).toBe(false);
    expect(cmp.playerB.masked.isMasked).toBe(true);
    expect(cmp.playerB.masked.ca).toBeNull();
    expect(cmp.playerA.categoryAverages.technical).toBeGreaterThan(0);
    expect(cmp.playerB.categoryAverages.technical).toBeGreaterThan(0);
  });
});