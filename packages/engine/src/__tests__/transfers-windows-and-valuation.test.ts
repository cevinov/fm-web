import { describe, it, expect } from 'vitest';
import {
  FREE_AGENT_CLUB_ID,
  POSITION_CODES,
  createDefaultManagerState,
  createInitialBoardExpectations,
  createRng,
  generateFreeAgentPool,
  generateStarterWorld,
  getNextWindowOpenDate,
  getTransferWindowStatus,
  isBosmanEligible,
  isDeadlineDayForNation,
  isWindowOpenForNation,
  type PendingTransfer,
  type Player,
  type PositionCode,
} from '../index.js';

const DEF_POSITIONS: ReadonlySet<PositionCode> = new Set(['DL', 'DC', 'DR', 'WBL', 'WBR']);
const MID_POSITIONS: ReadonlySet<PositionCode> = new Set(['DM', 'MC', 'AMC', 'ML', 'MR']);
const FWD_POSITIONS: ReadonlySet<PositionCode> = new Set(['AML', 'AMR', 'ST']);

describe('Transfer windows calendar', () => {
  it('opens summer window on July 1 and flags September 1 as deadline day across top 5 nations', () => {
    for (const nation of ['ENG', 'ESP', 'FRA', 'ITA', 'GER']) {
      const july1 = getTransferWindowStatus(nation, '2025-07-01', 2025);
      expect(july1.isOpen).toBe(true);
      expect(july1.windowName).toBe('SUMMER');
      expect(july1.openDate).toBe('2025-07-01');
      expect(july1.closeDate).toBe('2025-09-01');
      expect(july1.isDeadlineDay).toBe(false);
      expect(july1.daysRemaining).toBe(62);
      expect(isWindowOpenForNation(nation, '2025-07-01', 2025)).toBe(true);
      expect(isDeadlineDayForNation(nation, '2025-07-01', 2025)).toBe(false);

      const sept1 = getTransferWindowStatus(nation, '2025-09-01', 2025);
      expect(sept1.isOpen).toBe(true);
      expect(sept1.windowName).toBe('SUMMER');
      expect(sept1.isDeadlineDay).toBe(true);
      expect(sept1.daysRemaining).toBe(0);
      expect(isDeadlineDayForNation(nation, '2025-09-01', 2025)).toBe(true);
    }
  });

  it('closes between windows and reports nation-specific winter open dates (Jan 1 ENG/FRA/GER, Jan 2 ESP/ITA)', () => {
    for (const nation of ['ENG', 'FRA', 'GER']) {
      const oct = getTransferWindowStatus(nation, '2025-10-15', 2025);
      expect(oct.isOpen).toBe(false);
      expect(oct.windowName).toBe('CLOSED');
      expect(oct.isDeadlineDay).toBe(false);
      expect(oct.nextOpenDate).toBe('2026-01-01');
      expect(getNextWindowOpenDate(nation, '2025-10-15', 2025)).toBe('2026-01-01');
      expect(isWindowOpenForNation(nation, '2026-01-01', 2025)).toBe(true);
    }

    for (const nation of ['ESP', 'ITA']) {
      const oct = getTransferWindowStatus(nation, '2025-10-15', 2025);
      expect(oct.isOpen).toBe(false);
      expect(oct.windowName).toBe('CLOSED');
      expect(oct.nextOpenDate).toBe('2026-01-02');
      expect(getNextWindowOpenDate(nation, '2025-10-15', 2025)).toBe('2026-01-02');
      // Jan 1 is still closed for Spain and Italy
      expect(isWindowOpenForNation(nation, '2026-01-01', 2025)).toBe(false);
      expect(isWindowOpenForNation(nation, '2026-01-02', 2025)).toBe(true);
    }
  });

  it('opens winter window through February 2 deadline day and points nextOpenDate to July 1 afterward', () => {
    for (const nation of ['ENG', 'ESP', 'FRA', 'ITA', 'GER']) {
      const jan15 = getTransferWindowStatus(nation, '2026-01-15', 2025);
      expect(jan15.isOpen).toBe(true);
      expect(jan15.windowName).toBe('WINTER');
      expect(jan15.isDeadlineDay).toBe(false);
      expect(jan15.daysRemaining).toBe(18);

      const feb2 = getTransferWindowStatus(nation, '2026-02-02', 2025);
      expect(feb2.isOpen).toBe(true);
      expect(feb2.windowName).toBe('WINTER');
      expect(feb2.isDeadlineDay).toBe(true);
      expect(feb2.daysRemaining).toBe(0);
      expect(isDeadlineDayForNation(nation, '2026-02-02', 2025)).toBe(true);

      const feb3 = getTransferWindowStatus(nation, '2026-02-03', 2025);
      expect(feb3.isOpen).toBe(false);
      expect(feb3.windowName).toBe('CLOSED');
      expect(feb3.nextOpenDate).toBe('2026-07-01');
      expect(getNextWindowOpenDate(nation, '2026-02-03', 2025)).toBe('2026-07-01');
    }
  });
});

describe('isBosmanEligible', () => {
  const sampleWorld = generateStarterWorld(42, 2025);
  const basePlayer: Player = {
    ...sampleWorld.players.find((p) => p.clubId !== FREE_AGENT_CLUB_ID)!,
    contractExpiry: '2026-06-30',
  };

  it('returns true within 183 days of contract expiry and false earlier in the season', () => {
    expect(isBosmanEligible(basePlayer, '2026-01-01')).toBe(true);
    expect(isBosmanEligible(basePlayer, '2025-12-29')).toBe(true);
    expect(isBosmanEligible(basePlayer, '2025-12-28')).toBe(false);
    expect(isBosmanEligible(basePlayer, '2025-10-01')).toBe(false);
  });

  it('returns false for Free Agents', () => {
    const freeAgent: Player = {
      ...basePlayer,
      clubId: FREE_AGENT_CLUB_ID,
      wageWeeklyUsd: 0,
    };
    expect(isBosmanEligible(freeAgent, '2026-01-01')).toBe(false);
  });

  it('returns false when a PENDING transfer already exists for that player, but true if cancelled', () => {
    const pending: PendingTransfer = {
      id: 'pt-1',
      playerId: basePlayer.id,
      fromClubId: basePlayer.clubId,
      toClubId: 'club-eng-t1-02',
      transferType: 'BOSMAN',
      effectiveDate: '2026-07-01',
      feeUsd: 0,
      installmentAmountUsd: 0,
      installmentMonths: 0,
      bonuses: {},
      sellOnPct: 0,
      contractTerms: null,
      loanTerms: null,
      status: 'PENDING',
    };

    expect(isBosmanEligible(basePlayer, '2026-01-01', [pending])).toBe(false);
    expect(
      isBosmanEligible(basePlayer, '2026-01-01', [{ ...pending, status: 'CANCELLED' }]),
    ).toBe(true);
  });
});

describe('July 1 Starter World, Free Agents, Board Expectations & Manager State', () => {
  it('starts on 2025-07-01, seeds >= 40 balanced Free Agents, and initializes boardExpectations and managerState', () => {
    const world = generateStarterWorld(42, 2025);
    expect(world.currentDate).toBe('2025-07-01');

    const freeAgents = world.players.filter((p) => p.clubId === FREE_AGENT_CLUB_ID);
    expect(freeAgents.length).toBeGreaterThanOrEqual(40);

    let gkCount = 0;
    let defCount = 0;
    let midCount = 0;
    let fwdCount = 0;
    for (const fa of freeAgents) {
      expect(fa.wageWeeklyUsd).toBe(0);
      expect(fa.marketValueUsd).toBeGreaterThan(0);
      expect(fa.hidden.ca).toBeGreaterThanOrEqual(45);
      expect(fa.hidden.pa).toBeGreaterThanOrEqual(fa.hidden.ca);
      for (const pos of POSITION_CODES) {
        expect(fa.positions[pos]).toBeGreaterThanOrEqual(1);
        expect(fa.positions[pos]).toBeLessThanOrEqual(20);
      }
      if (fa.primaryPosition === 'GK') gkCount++;
      else if (DEF_POSITIONS.has(fa.primaryPosition)) defCount++;
      else if (MID_POSITIONS.has(fa.primaryPosition)) midCount++;
      else if (FWD_POSITIONS.has(fa.primaryPosition)) fwdCount++;
    }
    expect(gkCount).toBeGreaterThanOrEqual(2);
    expect(defCount).toBeGreaterThanOrEqual(8);
    expect(midCount).toBeGreaterThanOrEqual(8);
    expect(fwdCount).toBeGreaterThanOrEqual(8);

    const playableClubs = world.clubs.filter((c) => !c.isOuterWorld);
    expect(world.boardExpectations).toBeDefined();
    expect(world.boardExpectations!.length).toBe(playableClubs.length);
    const expClubIds = new Set(world.boardExpectations!.map((e) => e.clubId));
    for (const club of playableClubs) {
      expect(expClubIds.has(club.id)).toBe(true);
    }

    expect(world.managerState).toBeDefined();
    expect(world.managerState!.performanceScore).toBe(70);
    expect(world.managerState!.grade).toBe('B');
    expect(world.managerState!.lossStreak).toBe(0);
    expect(world.managerState!.status).toBe('ACTIVE');
  });

  it('exports deterministic pure helpers generateFreeAgentPool, createInitialBoardExpectations, and createDefaultManagerState', () => {
    const poolA = generateFreeAgentPool(2025, createRng(99), 40);
    const poolB = generateFreeAgentPool(2025, createRng(99), 40);
    expect(poolA).toHaveLength(40);
    expect(poolA).toEqual(poolB);
    expect(poolA.every((p) => p.clubId === FREE_AGENT_CLUB_ID && p.wageWeeklyUsd === 0)).toBe(true);

    const world = generateStarterWorld(77, 2025);
    const expectations = createInitialBoardExpectations(world.leagues, world.clubs, 2025);
    const engT1Exps = expectations.filter((e) => e.competitionId === 'league-eng-t1');
    expect(engT1Exps).toHaveLength(20);
    expect(engT1Exps.some((e) => e.targetValue === 'TITLE_CHALLENGE')).toBe(true);
    expect(engT1Exps.some((e) => e.targetValue === 'AVOID_RELEGATION')).toBe(true);

    const mgr = createDefaultManagerState();
    expect(mgr).toMatchObject({
      performanceScore: 70,
      grade: 'B',
      lossStreak: 0,
      winStreak: 0,
      ultimatum: null,
      status: 'ACTIVE',
      sackReason: null,
    });
  });
});
