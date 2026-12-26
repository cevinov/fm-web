import { describe, it, expect } from 'vitest';
import {
  generateStarterWorld,
  createRng,
  advanceOneDay,
  applyMatchReportToWorld,
  rolloverSeason,
  executeLoanActivation,
  executeTransfer,
  computeReservedTransferBudgetUsd,
  computeClubWeeklyWageCommitUsd,
  tickAiTransferMarket,
  generateOffersForListedPlayer,
  checkShortlistAndExpiryAlerts,
  initializeBoardExpectations,
  scoreMatchForManager,
  applyMonthlyFinanceManagerCheck,
  findAvailableTakeoverClubs,
  takeOverClubAfterSacking,
  FREE_AGENT_CLUB_ID,
  type Fixture,
  type MatchReport,
  type TransferOffer,
} from '../index.js';

function makeMinimalReport(
  fixture: Fixture,
  homeGoals: number,
  awayGoals: number,
  homeStarterIds: string[],
  awayStarterIds: string[],
  scorerId?: string,
): MatchReport {
  const playerRatings: Record<string, number> = {};
  const fatigueDelta: Record<string, number> = {};
  const playerStats: NonNullable<MatchReport['playerStats']> = {};

  for (const id of [...homeStarterIds, ...awayStarterIds]) {
    playerRatings[id] = 6.8;
    fatigueDelta[id] = 6;
    playerStats[id] = {
      minutes: 90,
      goals: scorerId === id ? Math.max(homeGoals, awayGoals) : 0,
      assists: 0,
      yellowCards: 0,
      redCards: 0,
      rating: 6.8,
    };
  }

  const baseTeamStats = {
    possession: 50,
    shots: 10,
    shotsOnTarget: 4,
    bigChances: 1,
    xg: 1.2,
    passesAttempted: 400,
    passesCompleted: 336,
    passAccuracy: 84,
    tackles: 16,
    fouls: 9,
    corners: 4,
    saves: 3,
    yellowCards: 1,
    redCards: 0,
    offsides: 1,
  };

  return {
    fixtureId: fixture.id,
    homeClubId: fixture.homeClubId,
    awayClubId: fixture.awayClubId,
    homeGoals,
    awayGoals,
    stats: {
      home: { ...baseTeamStats },
      away: { ...baseTeamStats },
    },
    events: [],
    momentumTimeline: [],
    playerRatings,
    playerStats,
    injuries: [],
    fatigueDelta,
  };
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

describe('Task 4: AI Transfer Market, Shortlist/Expiry Alerts & Offer to Clubs', () => {
  it('completes realistic AI transfers/loans across a 60-day Summer window while enforcing squad depth, GK, budget & user-bid invariants', () => {
    const world = generateStarterWorld(2025, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-05')!;
    const rng = createRng(777);

    // List one user player so incoming bids are exercised alongside organic AI bids
    const userTransferListed = world.players.find(
      (p) => p.clubId === userClub.id && p.primaryPosition !== 'GK',
    )!;
    userTransferListed.transferStatus = 'TRANSFER_LISTED';

    let totalCompletedDeals = 0;
    const startMs = Date.now();

    for (let day = 0; day < 62; day++) {
      world.currentDate = addDaysIso('2025-07-01', day);
      const res = tickAiTransferMarket(world, userClub.id, rng.fork(day + 1));
      totalCompletedDeals += res.completedDeals;

      // Enforce incoming AI bid rate cap to user club: max 2 bids in any rolling 7-day window
      const recentIncomingToUser = (world.transferOffers ?? []).filter((o) => {
        if (o.toClubId !== userClub.id) return false;
        const diff = Math.round(
          (Date.parse(`${world.currentDate}T00:00:00Z`) -
            Date.parse(`${o.createdDate}T00:00:00Z`)) /
            86_400_000,
        );
        return diff >= 0 && diff < 7;
      });
      expect(recentIncomingToUser.length).toBeLessThanOrEqual(2);
    }

    const elapsedMs = Date.now() - startMs;
    expect(totalCompletedDeals).toBeGreaterThan(25);
    expect(world.transferHistory!.length).toBeGreaterThan(25);
    // Performance budget: 62 days of AI market ticks should stay well under 25ms/day
    expect(elapsedMs / 62).toBeLessThan(25);

    // Review Focus #3 invariants across ALL AI clubs
    for (const club of world.clubs) {
      if (club.id === userClub.id) continue;
      const squad = world.players.filter((p) => p.clubId === club.id);
      const gkCount = squad.filter((p) => p.primaryPosition === 'GK').length;

      expect(squad.length).toBeGreaterThanOrEqual(18);
      expect(squad.length).toBeLessThanOrEqual(36);
      expect(gkCount).toBeGreaterThanOrEqual(2);
      expect(club.transferBudgetUsd).toBeGreaterThanOrEqual(0);
    }

    // Determinism check
    const world2 = generateStarterWorld(2025, 2025);
    const userClub2 = world2.clubs.find((c) => c.slotKey === 'eng-t1-05')!;
    const listed2 = world2.players.find(
      (p) => p.clubId === userClub2.id && p.primaryPosition !== 'GK',
    )!;
    listed2.transferStatus = 'TRANSFER_LISTED';
    const rng2 = createRng(777);
    let totalCompletedDeals2 = 0;
    for (let day = 0; day < 62; day++) {
      world2.currentDate = addDaysIso('2025-07-01', day);
      const res = tickAiTransferMarket(world2, userClub2.id, rng2.fork(day + 1));
      totalCompletedDeals2 += res.completedDeals;
    }
    expect(totalCompletedDeals2).toBe(totalCompletedDeals);
    expect(world2.transferHistory!.length).toBe(world.transferHistory!.length);
  });

  it('generates 1-3 realistic incoming AI offers with mandatory TRANSFER inbox alerts when offering a listed player to clubs', () => {
    const world = generateStarterWorld(102, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-03')!;
    const player = world.players.find(
      (p) => p.clubId === userClub.id && p.primaryPosition === 'ST',
    )!;
    player.transferStatus = 'TRANSFER_LISTED';

    const res = generateOffersForListedPlayer(world, player.id, userClub.id, createRng(55));
    expect(res.offers.length).toBeGreaterThanOrEqual(1);
    expect(res.offers.length).toBeLessThanOrEqual(3);
    expect(res.inboxItems.length).toBe(res.offers.length);

    for (const offer of res.offers) {
      expect(offer.toClubId).toBe(userClub.id);
      expect(offer.fromClubId).not.toBe(userClub.id);
      expect(offer.status).toBe('NEGOTIATING');
      expect(offer.lastActor).toBe('AI');
      expect(offer.upfrontFeeUsd).toBeGreaterThan(0);
    }
    for (const msg of res.inboxItems) {
      expect(msg.category).toBe('TRANSFER');
      expect(msg.mandatoryAction).toBe(true);
      expect(msg.relatedOfferId).toBeTruthy();
    }
  });

  it('posts shortlist swoop alerts (AI bids, transfer-listed, Bosman), Jan 1 single contract-expiry summary, and May optional-buy loan reminder', () => {
    const world = generateStarterWorld(303, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-04')!;
    const otherClub = world.clubs.find((c) => c.slotKey === 'esp-t1-02')!;
    const rivalClub = world.clubs.find((c) => c.slotKey === 'ger-t1-01')!;

    const targetA = world.players.find((p) => p.clubId === otherClub.id && p.primaryPosition === 'MC')!;
    const targetB = world.players.find((p) => p.clubId === otherClub.id && p.primaryPosition === 'ST')!;
    targetB.contractExpiry = '2026-06-30';

    world.shortlist = [
      { clubId: userClub.id, playerId: targetA.id, addedDate: '2025-07-05' },
      { clubId: userClub.id, playerId: targetB.id, addedDate: '2025-07-05' },
    ];

    // Rival submits AI bid for shortlisted targetA
    const aiOffer: TransferOffer = {
      id: 'offer-rival-shortlist-1',
      fromClubId: rivalClub.id,
      toClubId: otherClub.id,
      playerId: targetA.id,
      offerType: 'PERMANENT',
      upfrontFeeUsd: 15_000_000,
      installments: null,
      bonuses: {},
      sellOnPct: 0,
      loanWageSplitPct: null,
      monthlyLoanFeeUsd: null,
      optionalBuyFeeUsd: null,
      mandatoryBuyFeeUsd: null,
      loanEndDate: null,
      status: 'NEGOTIATING',
      round: 1,
      patience: 90,
      lastActor: 'AI',
      negotiationLog: [],
      expiresDate: '2026-01-10',
      createdDate: '2026-01-01',
    };
    world.transferOffers = [aiOffer];

    // Set 3 user squad players to expire on 2026-06-30
    const userSquad = world.players.filter((p) => p.clubId === userClub.id);
    userSquad[0].contractExpiry = '2026-06-30';
    userSquad[1].contractExpiry = '2026-06-30';
    userSquad[2].contractExpiry = '2026-06-30';

    world.currentDate = '2026-01-01';
    const janAlerts = checkShortlistAndExpiryAlerts(world, userClub.id, '2026-01-01');

    // Swoop alert for AI bid on targetA
    expect(
      janAlerts.some(
        (m) => m.category === 'TRANSFER' && m.relatedPlayerId === targetA.id && /bid|swoop/i.test(m.subject + ' ' + m.body),
      ),
    ).toBe(true);

    // Swoop alert for Bosman-eligible targetB
    expect(
      janAlerts.some(
        (m) => m.category === 'TRANSFER' && m.relatedPlayerId === targetB.id && /bosman|expir|6 months/i.test(m.subject + ' ' + m.body),
      ),
    ).toBe(true);

    // Single clean Jan 1 contract expiry summary for user squad
    const expirySummaries = janAlerts.filter(
      (m) => m.category === 'TRANSFER' && /expir/i.test(m.subject) && !m.relatedPlayerId,
    );
    expect(expirySummaries).toHaveLength(1);
    expect(expirySummaries[0].body).toContain(userSquad[0].shortName);
    expect(expirySummaries[0].body).toContain(userSquad[1].shortName);
    expect(expirySummaries[0].body).toContain(userSquad[2].shortName);

    // Idempotent when called again on same date
    const repeatAlerts = checkShortlistAndExpiryAlerts(world, userClub.id, '2026-01-01');
    expect(repeatAlerts).toHaveLength(0);

    // May optional-buy loan reminder
    const loanTarget = world.players.find((p) => p.clubId === otherClub.id && p.primaryPosition === 'DC')!;
    executeLoanActivation(world, {
      playerId: loanTarget.id,
      borrowingClubId: userClub.id,
      parentClubId: otherClub.id,
      startDate: '2025-08-01',
      endDate: '2026-06-30',
      wageSplitPct: 100,
      monthlyFeeUsd: 0,
      optionalBuyFeeUsd: 12_000_000,
      forceImmediate: true,
    });
    const mayAlerts = checkShortlistAndExpiryAlerts(world, userClub.id, '2026-05-05');
    expect(
      mayAlerts.some(
        (m) => m.category === 'TRANSFER' && m.relatedPlayerId === loanTarget.id && /buy option|optional/i.test(m.subject + ' ' + m.body),
      ),
    ).toBe(true);
  });
});

describe('Task 4: Manager Performance Scoring, Losing-Streak Sacking & Club Takeover', () => {
  it('applies escalating losing-streak penalties (-2, -5, -9, -13), issues warning & 3-match ultimatum, sacks on failure, and recovers on wins', () => {
    const world = generateStarterWorld(404, 2025);
    initializeBoardExpectations(world);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-05')!;
    const userSquadIds = world.players.filter((p) => p.clubId === userClub.id).slice(0, 11).map((p) => p.id);

    // Anchor equal-reputation opponent fixtures to isolate escalating streak penalties cleanly
    const equalOpponent = world.clubs.find((c) => c.slotKey === 'eng-t1-06')!;
    equalOpponent.reputation = userClub.reputation;
    const oppSquadIds = world.players.filter((p) => p.clubId === equalOpponent.id).slice(0, 11).map((p) => p.id);

    userClub.boardConfidence = 75;
    world.managerState!.performanceScore = 75;

    const deltas: number[] = [];
    const rng = createRng(909);

    for (let i = 1; i <= 5; i++) {
      const fix: Fixture = {
        id: `streak-fix-${i}`,
        leagueId: userClub.leagueId,
        seasonYear: 2025,
        round: i,
        date: `2025-08-${String(10 + i * 3).padStart(2, '0')}`,
        homeClubId: equalOpponent.id,
        awayClubId: userClub.id,
        status: 'PLAYED',
        homeGoals: 1,
        awayGoals: 0,
      };
      world.fixtures.push(fix);
      const before = userClub.boardConfidence!;
      const rep = makeMinimalReport(fix, 1, 0, oppSquadIds, userSquadIds);
      scoreMatchForManager(world, fix, rep, userClub.id, rng);
      deltas.push(before - userClub.boardConfidence!);
      expect(world.managerState!.lossStreak).toBe(i);
    }

    // Verify exact escalating extra penalties relative to 1st defeat: +2, +5, +9, +13
    const baseLossDrop = deltas[0];
    expect(deltas[1] - baseLossDrop).toBe(2);
    expect(deltas[2] - baseLossDrop).toBe(5);
    expect(deltas[3] - baseLossDrop).toBe(9);
    expect(deltas[4] - baseLossDrop).toBe(13);

    // After 5 straight losses from 80: dropped below 30 -> Board Ultimatum issued (and formal warning was issued < 40)
    expect(userClub.boardConfidence!).toBeLessThan(30);
    expect(world.managerState!.ultimatum).not.toBeNull();
    expect(world.managerState!.ultimatum!.matchesRequired).toBe(3);
    expect(world.inbox.some((m) => m.category === 'BOARD' && /ultimatum/i.test(m.subject))).toBe(true);

    // Continue losing -> fails ultimatum / drops <= 10 -> SACKED
    for (let i = 6; i <= 8 && world.managerState!.status !== 'SACKED'; i++) {
      const fix: Fixture = {
        id: `streak-fix-${i}`,
        leagueId: userClub.leagueId,
        seasonYear: 2025,
        round: i,
        date: `2025-09-${String(i).padStart(2, '0')}`,
        homeClubId: equalOpponent.id,
        awayClubId: userClub.id,
        status: 'PLAYED',
        homeGoals: 2,
        awayGoals: 0,
      };
      world.fixtures.push(fix);
      const rep = makeMinimalReport(fix, 2, 0, oppSquadIds, userSquadIds);
      scoreMatchForManager(world, fix, rep, userClub.id, rng);
    }

    expect(world.managerState!.status).toBe('SACKED');
    expect(world.managerState!.sackReason).toBeTruthy();

    // advanceOneDay must immediately stop with stopReason === 'SACKED'
    const sackedTick = advanceOneDay(world, userClub.id, createRng(12));
    expect(sackedTick.stopReason).toBe('SACKED');
    expect(sackedTick.world.currentDate).toBe(world.currentDate);

    // Club takeover after sacking
    const candidates = findAvailableTakeoverClubs(world, userClub.id);
    expect(candidates.length).toBeGreaterThanOrEqual(4);
    expect(candidates.every((c) => c.id !== userClub.id && !c.isOuterWorld)).toBe(true);

    const nextClub = candidates[0];
    const takeover = takeOverClubAfterSacking(world, nextClub.id);
    expect(takeover.error).toBeUndefined();
    expect(takeover.club?.id).toBe(nextClub.id);
    expect(nextClub.boardConfidence).toBe(65);
    expect(world.managerState!.status).toBe('ACTIVE');
    expect(world.managerState!.lossStreak).toBe(0);
    expect(world.managerState!.ultimatum).toBeNull();

    // Winning resets lossStreak to 0 and boosts confidence
    world.managerState!.lossStreak = 2;
    const confBeforeWin = nextClub.boardConfidence!;
    const opp2 = world.clubs.find((c) => c.leagueId === nextClub.leagueId && c.id !== nextClub.id)!;
    const winFix: Fixture = {
      id: 'win-reset-1',
      leagueId: nextClub.leagueId,
      seasonYear: 2025,
      round: 1,
      date: '2025-10-01',
      homeClubId: nextClub.id,
      awayClubId: opp2.id,
      status: 'PLAYED',
      homeGoals: 2,
      awayGoals: 0,
    };
    const winRep = makeMinimalReport(
      winFix,
      2,
      0,
      world.players.filter((p) => p.clubId === nextClub.id).slice(0, 11).map((p) => p.id),
      world.players.filter((p) => p.clubId === opp2.id).slice(0, 11).map((p) => p.id),
    );
    scoreMatchForManager(world, winFix, winRep, nextClub.id, createRng(77));
    expect(world.managerState!.lossStreak).toBe(0);
    expect(world.managerState!.winStreak).toBe(1);
    expect(nextClub.boardConfidence!).toBeGreaterThan(confBeforeWin);
  });

  it('penalizes FFP EMBARGO monthly (-6) and sacks struggling AI managers with NEWS headline & morale bounce', () => {
    const world = generateStarterWorld(505, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-02')!;
    userClub.boardConfidence = 70;
    world.managerState!.performanceScore = 70;

    // Push user club into FFP EMBARGO (negative balance + > $35M season net loss)
    userClub.balanceUsd = -10_000_000;
    world.financeLedger = [
      {
        id: 'fin-huge-loss',
        clubId: userClub.id,
        seasonYear: 2025,
        month: '2025-07',
        date: '2025-07-15',
        category: 'TRANSFER_IN',
        amountUsd: -60_000_000,
        description: 'Overspend test',
      },
    ];

    const checkRes = applyMonthlyFinanceManagerCheck(world, userClub.id, '2025-08-01');
    expect(userClub.boardConfidence).toBe(64);
    expect(world.managerState!.performanceScore).toBe(64);
    expect(checkRes.inboxItems.some((m) => m.category === 'BOARD' && /embargo/i.test(m.subject + ' ' + m.body))).toBe(true);

    // AI club sacking test: push AI club confidence to 12 and give it a loss -> deterministic 100% sack at <= 10
    const aiClub = world.clubs.find((c) => c.slotKey === 'eng-t1-18')!;
    const aiOpp = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    aiClub.boardConfidence = 12;
    const aiSquad = world.players.filter((p) => p.clubId === aiClub.id);
    const avgMoraleBefore = aiSquad.reduce((s, p) => s + p.morale, 0) / aiSquad.length;

    const aiFix: Fixture = {
      id: 'ai-sack-fix-1',
      leagueId: aiClub.leagueId,
      seasonYear: 2025,
      round: 5,
      date: '2025-09-20',
      homeClubId: aiClub.id,
      awayClubId: aiOpp.id,
      status: 'PLAYED',
      homeGoals: 0,
      awayGoals: 3,
    };
    world.fixtures.push(aiFix);
    const aiRep = makeMinimalReport(
      aiFix,
      0,
      3,
      aiSquad.slice(0, 11).map((p) => p.id),
      world.players.filter((p) => p.clubId === aiOpp.id).slice(0, 11).map((p) => p.id),
    );
    const aiRes = scoreMatchForManager(world, aiFix, aiRep, userClub.id, createRng(33));

    expect(aiRes.inboxItems.some((m) => m.category === 'NEWS' && m.relatedClubId === aiClub.id)).toBe(true);
    expect(aiClub.boardConfidence).toBeGreaterThanOrEqual(60);
    const avgMoraleAfter = aiSquad.reduce((s, p) => s + p.morale, 0) / aiSquad.length;
    expect(avgMoraleAfter).toBeGreaterThan(avgMoraleBefore);
  });

  it('clears an active Board Ultimatum with relief bonus when target points are met and stays quiet outside transfer windows', () => {
    const world = generateStarterWorld(515, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-05')!;
    const oppClub = world.clubs.find((c) => c.slotKey === 'eng-t1-06')!;
    const userIds = world.players.filter((p) => p.clubId === userClub.id).slice(0, 11).map((p) => p.id);
    const oppIds = world.players.filter((p) => p.clubId === oppClub.id).slice(0, 11).map((p) => p.id);

    // Outside window (October) -> AI transfer market is a clean no-op
    world.currentDate = '2025-10-15';
    const octRes = tickAiTransferMarket(world, userClub.id, createRng(88));
    expect(octRes.completedDeals).toBe(0);
    expect(octRes.inboxItems).toHaveLength(0);

    // Active ultimatum: need 4 points in 3 matches -> win + draw satisfies it!
    userClub.boardConfidence = 28;
    world.managerState!.performanceScore = 28;
    world.managerState!.ultimatum = {
      issuedDate: '2025-10-01',
      matchesRequired: 3,
      matchesPlayed: 0,
      pointsRequired: 4,
      pointsEarned: 0,
      description: 'Collect at least 4 points from your next 3 league matches.',
    };

    const fix1: Fixture = {
      id: 'ult-pass-1',
      leagueId: userClub.leagueId,
      seasonYear: 2025,
      round: 8,
      date: '2025-10-18',
      homeClubId: userClub.id,
      awayClubId: oppClub.id,
      status: 'PLAYED',
      homeGoals: 2,
      awayGoals: 0,
    };
    const fix2: Fixture = {
      id: 'ult-pass-2',
      leagueId: userClub.leagueId,
      seasonYear: 2025,
      round: 9,
      date: '2025-10-25',
      homeClubId: oppClub.id,
      awayClubId: userClub.id,
      status: 'PLAYED',
      homeGoals: 1,
      awayGoals: 1,
    };
    world.fixtures.push(fix1, fix2);

    scoreMatchForManager(world, fix1, makeMinimalReport(fix1, 2, 0, userIds, oppIds), userClub.id, createRng(1));
    expect(world.managerState!.ultimatum).not.toBeNull();
    expect(world.managerState!.ultimatum!.pointsEarned).toBe(3);

    scoreMatchForManager(world, fix2, makeMinimalReport(fix2, 1, 1, oppIds, userIds), userClub.id, createRng(2));
    expect(world.managerState!.ultimatum).toBeNull();
    expect(world.managerState!.status).toBe('ACTIVE');
    expect(userClub.boardConfidence!).toBeGreaterThan(35);
    expect(world.inbox.some((m) => m.category === 'BOARD' && /ultimatum met/i.test(m.subject))).toBe(true);
  });
});

describe('Task 4: Day-Tick, Match Report & July 1 Rollover Integration', () => {
  it('stops on DEADLINE_DAY (YYYY-09-01), runs monthly finances on YYYY-MM-01, expires stale offers, and wires matchday finances & manager scoring into applyMatchReportToWorld', () => {
    const world = generateStarterWorld(606, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;

    // 1. Monthly finance tick on 2025-08-01
    const preMonthWorld = {
      ...world,
      currentDate: '2025-07-31',
      // Add an offer that expires 2025-07-31 with a mandatory inbox message to verify clean expiration
      transferOffers: [
        {
          id: 'offer-stale-1',
          fromClubId: 'club-esp-t1-01',
          toClubId: userClub.id,
          playerId: world.players.find((p) => p.clubId === userClub.id)!.id,
          offerType: 'PERMANENT' as const,
          upfrontFeeUsd: 10_000_000,
          installments: null,
          bonuses: {},
          sellOnPct: 0,
          loanWageSplitPct: null,
          monthlyLoanFeeUsd: null,
          optionalBuyFeeUsd: null,
          mandatoryBuyFeeUsd: null,
          loanEndDate: null,
          status: 'NEGOTIATING' as const,
          round: 1,
          patience: 80,
          lastActor: 'AI' as const,
          negotiationLog: [],
          expiresDate: '2025-07-31',
          createdDate: '2025-07-24',
        },
      ],
      inbox: [
        {
          id: 'inbox-stale-offer-1',
          date: '2025-07-24',
          category: 'TRANSFER' as const,
          subject: 'Incoming Offer',
          body: 'Bid received',
          sender: 'Director of Football',
          read: false,
          mandatoryAction: true,
          relatedOfferId: 'offer-stale-1',
        },
      ],
    };

    const aug1Res = advanceOneDay(preMonthWorld, userClub.id, createRng(10));
    expect(aug1Res.world.currentDate).toBe('2025-08-01');
    const userAugLedger = (aug1Res.world.financeLedger ?? []).filter(
      (e) => e.clubId === userClub.id && e.date === '2025-08-01',
    );
    expect(userAugLedger.some((e) => e.category === 'TV_BROADCAST')).toBe(true);
    expect(userAugLedger.some((e) => e.category === 'PLAYER_WAGES')).toBe(true);

    // Stale offer expired and its mandatoryAction was cleared so it doesn't soft-lock
    expect(aug1Res.world.transferOffers!.find((o) => o.id === 'offer-stale-1')!.status).toBe('EXPIRED');
    expect(aug1Res.world.inbox.find((m) => m.id === 'inbox-stale-offer-1')!.mandatoryAction).toBe(false);

    // 2. Deadline Day stop reason on 2025-09-01 (ENG Summer Deadline Day)
    const preDeadlineWorld = {
      ...world,
      currentDate: '2025-08-31',
      fixtures: world.fixtures.map((f) =>
        f.date <= '2025-09-01' ? { ...f, status: 'PLAYED' as const, homeGoals: 1, awayGoals: 1 } : f,
      ),
    };
    const deadlineRes = advanceOneDay(preDeadlineWorld, userClub.id, createRng(20));
    expect(deadlineRes.world.currentDate).toBe('2025-09-01');
    expect(deadlineRes.stopReason).toBe('DEADLINE_DAY');
    expect(
      deadlineRes.newInboxItems.some(
        (m) => m.category === 'TRANSFER' && /deadline day/i.test(m.subject) && !m.mandatoryAction,
      ),
    ).toBe(true);

    // 3. applyMatchReportToWorld records matchday revenue/bonuses/clauses AND updates managerState
    const homeFix = world.fixtures.find((f) => f.homeClubId === userClub.id)!;
    const awayClub = world.clubs.find((c) => c.id === homeFix.awayClubId)!;
    const homeSquad = world.players.filter((p) => p.clubId === userClub.id);
    const awaySquad = world.players.filter((p) => p.clubId === awayClub.id);

    const striker = homeSquad.find((p) => p.primaryPosition === 'ST')!;
    striker.appearanceBonusUsd = 10_000;
    striker.goalBonusUsd = 25_000;

    const worldWithClause = {
      ...world,
      transferClauses: [
        {
          id: 'clause-test-app-1',
          fromClubId: userClub.id,
          toClubId: awayClub.id,
          playerId: striker.id,
          clauseType: 'AFTER_APPEARANCES' as const,
          threshold: 1,
          currentProgress: 0,
          payoutUsd: 500_000,
          status: 'ACTIVE' as const,
        },
      ],
    };

    const rep = makeMinimalReport(
      homeFix,
      2,
      0,
      [striker.id, ...homeSquad.filter((p) => p.id !== striker.id).slice(0, 10).map((p) => p.id)],
      awaySquad.slice(0, 11).map((p) => p.id),
      striker.id,
    );

    const applied = applyMatchReportToWorld(worldWithClause, homeFix.id, rep, userClub.id);
    const matchLedger = (applied.world.financeLedger ?? []).filter((e) => e.clubId === userClub.id);
    expect(matchLedger.some((e) => e.category === 'MATCHDAY' && e.amountUsd > 0)).toBe(true);
    expect(matchLedger.some((e) => e.category === 'CONTRACT_BONUSES' && e.amountUsd < 0)).toBe(true);
    expect(matchLedger.some((e) => e.category === 'TRANSFER_CLAUSES' && e.amountUsd === -500_000)).toBe(true);
    expect(applied.world.transferClauses![0].status).toBe('PAID');
    expect(applied.world.managerState!.careerRecord.played).toBe(1);
    expect(applied.world.managerState!.careerRecord.won).toBe(1);
    expect(applied.world.managerState!.winStreak).toBe(1);
  });

  it('rolloverSeason lands on (Y+1)-07-01, awards prize money & budgets, settles expiring contracts & Bosman arrivals, and refreshes boardExpectations', () => {
    const world = generateStarterWorld(707, 2025);
    const rng = createRng(808);

    // Mark all fixtures played
    for (let i = 0; i < world.fixtures.length; i++) {
      const f = world.fixtures[i];
      f.status = 'PLAYED';
      f.homeGoals = (i % 3) + 1;
      f.awayGoals = i % 2;
    }

    const engClub = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const espClub = world.clubs.find((c) => c.slotKey === 'esp-t1-01')!;

    // Set up an expiring player (should release to Free Agent) and a Bosman arrival (should join engClub on 2026-07-01)
    const expiringPlayer = world.players.find((p) => p.clubId === engClub.id && p.primaryPosition !== 'GK')!;
    expiringPlayer.contractExpiry = '2026-06-30';

    const bosmanTarget = world.players.find((p) => p.clubId === espClub.id && p.primaryPosition === 'MC')!;
    bosmanTarget.contractExpiry = '2026-06-30';
    world.currentDate = '2026-01-15';
    executeTransfer(world, {
      playerId: bosmanTarget.id,
      toClubId: engClub.id,
      fromClubId: espClub.id,
      transferType: 'BOSMAN',
      contractTerms: {
        wageWeeklyUsd: 80_000,
        contractYears: 3,
        agreedPlayingTime: 'REGULAR_STARTER',
        appearanceBonusUsd: 0,
        goalBonusUsd: 0,
        cleanSheetBonusUsd: 0,
        releaseClauseUsd: null,
        signingBonusUsd: 0,
      },
      date: '2026-01-15',
    });

    const rolled = rolloverSeason(world, rng);
    expect(rolled.world.seasonYear).toBe(2026);
    expect(rolled.world.currentDate).toBe('2026-07-01');

    // Prize money logged
    expect(
      (rolled.world.financeLedger ?? []).some(
        (e) => e.clubId === engClub.id && e.category === 'PRIZE_MONEY' && e.amountUsd > 0,
      ),
    ).toBe(true);

    // Expiring player released to Free Agent
    const releasedAfter = rolled.world.players.find((p) => p.id === expiringPlayer.id)!;
    expect(releasedAfter.clubId).toBe(FREE_AGENT_CLUB_ID);
    expect(releasedAfter.wageWeeklyUsd).toBe(0);

    // Bosman arrival joined engClub with fresh contract
    const bosmanAfter = rolled.world.players.find((p) => p.id === bosmanTarget.id)!;
    expect(bosmanAfter.clubId).toBe(engClub.id);
    expect(bosmanAfter.contractExpiry).toBe('2029-06-30');

    // Board expectations refreshed for 2026
    expect(rolled.world.boardExpectations!.length).toBeGreaterThan(100);
    expect(rolled.world.boardExpectations!.every((e) => e.seasonYear === 2026)).toBe(true);
  });

  it('releases reserved transfer budget when contract negotiations or abandoned CONTRACT_STAGE/ACCEPTED offers expire (Fix Round 1)', () => {
    const world = generateStarterWorld(717, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const targetA = world.players.find((p) => p.clubId === 'club-esp-t1-02')!;
    const targetB = world.players.find((p) => p.clubId === 'club-ger-t1-02')!;

    const worldWithStale: typeof world = {
      ...world,
      currentDate: '2025-07-30',
      transferOffers: [
        {
          id: 'offer-linked-neg-exp',
          fromClubId: userClub.id,
          toClubId: targetA.clubId,
          playerId: targetA.id,
          offerType: 'PERMANENT',
          upfrontFeeUsd: 20_000_000,
          installments: null,
          bonuses: {},
          sellOnPct: 0,
          loanWageSplitPct: null,
          monthlyLoanFeeUsd: null,
          optionalBuyFeeUsd: null,
          mandatoryBuyFeeUsd: null,
          loanEndDate: null,
          status: 'CONTRACT_STAGE',
          round: 2,
          patience: 70,
          lastActor: 'AI',
          negotiationLog: [],
          expiresDate: '2025-08-10', // Not yet past expiresDate, but its linked ContractNegotiation expires (>14d)
          createdDate: '2025-07-15',
        },
        {
          id: 'offer-abandoned-accepted',
          fromClubId: userClub.id,
          toClubId: targetB.clubId,
          playerId: targetB.id,
          offerType: 'PERMANENT',
          upfrontFeeUsd: 15_000_000,
          installments: null,
          bonuses: {},
          sellOnPct: 0,
          loanWageSplitPct: null,
          monthlyLoanFeeUsd: null,
          optionalBuyFeeUsd: null,
          mandatoryBuyFeeUsd: null,
          loanEndDate: null,
          status: 'ACCEPTED',
          round: 1,
          patience: 90,
          lastActor: 'AI',
          negotiationLog: [],
          expiresDate: '2025-07-30', // Past expiresDate on 2025-07-31 with no active negotiation
          createdDate: '2025-07-23',
        },
      ],
      contractNegotiations: [
        {
          id: 'neg-stale-1',
          playerId: targetA.id,
          clubId: userClub.id,
          linkedOfferId: 'offer-linked-neg-exp',
          negotiationType: 'TRANSFER',
          status: 'OPEN',
          round: 1,
          patience: 80,
          currentDemand: {
            wageWeeklyUsd: 100_000,
            contractYears: 4,
            agreedPlayingTime: 'REGULAR_STARTER',
            appearanceBonusUsd: 0,
            goalBonusUsd: 0,
            cleanSheetBonusUsd: 0,
            releaseClauseUsd: null,
            signingBonusUsd: 0,
          },
          lastOffer: null,
          negotiationLog: [],
          createdDate: '2025-07-15', // 16 days before 2025-07-31 -> expires!
        },
      ],
      inbox: [
        {
          id: 'inbox-offer-linked-neg',
          date: '2025-07-15',
          category: 'TRANSFER',
          subject: 'Offer Accepted',
          body: 'Enter contract talks.',
          sender: 'Director of Football',
          read: false,
          mandatoryAction: true,
          relatedOfferId: 'offer-linked-neg-exp',
        },
      ],
    };

    // Before tick: $35M reserved
    expect(
      computeReservedTransferBudgetUsd(
        userClub.id,
        worldWithStale.transferOffers!,
        worldWithStale.pendingTransfers!,
      ),
    ).toBe(35_000_000);

    const tick = advanceOneDay(worldWithStale, userClub.id, createRng(42));
    expect(tick.world.contractNegotiations!.find((n) => n.id === 'neg-stale-1')!.status).toBe('EXPIRED');
    expect(tick.world.transferOffers!.find((o) => o.id === 'offer-linked-neg-exp')!.status).toBe('EXPIRED');
    expect(tick.world.transferOffers!.find((o) => o.id === 'offer-abandoned-accepted')!.status).toBe('EXPIRED');
    expect(tick.world.inbox.find((m) => m.id === 'inbox-offer-linked-neg')!.mandatoryAction).toBe(false);
    expect(
      computeReservedTransferBudgetUsd(
        userClub.id,
        tick.world.transferOffers!,
        tick.world.pendingTransfers!,
      ),
    ).toBe(0);
  });

  it('recomputes rollover wageBudgetWeeklyUsd from post-settlement roster (covers Bosman/returning loanees without inflating for released players) (Fix Round 1)', () => {
    const world = generateStarterWorld(727, 2025);
    for (let i = 0; i < world.fixtures.length; i++) {
      world.fixtures[i].status = 'PLAYED';
      world.fixtures[i].homeGoals = 1;
      world.fixtures[i].awayGoals = 0;
    }

    // Club A (small Tier 2 club) signs a high-wage Bosman arrival -> post-settlement committed wages must be covered
    const clubA = world.clubs.find((c) => c.slotKey === 'eng-t2-20')!;
    const sellerClub = world.clubs.find((c) => c.slotKey === 'esp-t1-01')!;
    const bosmanStar = world.players.find((p) => p.clubId === sellerClub.id && p.primaryPosition === 'ST')!;
    bosmanStar.contractExpiry = '2026-06-30';
    world.currentDate = '2026-01-15';
    executeTransfer(world, {
      playerId: bosmanStar.id,
      toClubId: clubA.id,
      fromClubId: sellerClub.id,
      transferType: 'BOSMAN',
      contractTerms: {
        wageWeeklyUsd: 450_000,
        contractYears: 3,
        agreedPlayingTime: 'STAR_PLAYER',
        appearanceBonusUsd: 0,
        goalBonusUsd: 0,
        cleanSheetBonusUsd: 0,
        releaseClauseUsd: null,
        signingBonusUsd: 0,
      },
      date: '2026-01-15',
    });

    // Club B (small Tier 2 club) has a huge-wage player expiring 2026-06-30 -> released to Free Agent, must NOT inflate next-season wage budget
    const clubB = world.clubs.find((c) => c.slotKey === 'eng-t2-19')!;
    const departingStar = world.players.find((p) => p.clubId === clubB.id && p.primaryPosition !== 'GK')!;
    departingStar.wageWeeklyUsd = 900_000;
    departingStar.contractExpiry = '2026-06-30';

    const rolled = rolloverSeason(world, createRng(919));

    const clubAAfter = rolled.world.clubs.find((c) => c.id === clubA.id)!;
    const clubACommitted = computeClubWeeklyWageCommitUsd(rolled.world, clubA.id);
    expect(clubAAfter.wageBudgetWeeklyUsd).toBeGreaterThanOrEqual(clubACommitted);

    const clubBAfter = rolled.world.clubs.find((c) => c.id === clubB.id)!;
    const clubBCommitted = computeClubWeeklyWageCommitUsd(rolled.world, clubB.id);
    expect(rolled.world.players.find((p) => p.id === departingStar.id)!.clubId).toBe(FREE_AGENT_CLUB_ID);
    // Without the $900K/wk departed player, clubB's wage budget must stay realistic (well below $900K/wk)
    expect(clubBAfter.wageBudgetWeeklyUsd).toBeLessThan(800_000);
    expect(clubBAfter.wageBudgetWeeklyUsd).toBeGreaterThanOrEqual(clubBCommitted);
  });

  it('does not fire a Board Warning ("avoid a formal ultimatum") while a Board Ultimatum is already active (Fix Round 1)', () => {
    const world = generateStarterWorld(737, 2025);
    const userClub = world.clubs.find((c) => c.slotKey === 'eng-t1-05')!;
    const oppClub = world.clubs.find((c) => c.slotKey === 'eng-t1-06')!;
    oppClub.reputation = userClub.reputation;
    const userIds = world.players.filter((p) => p.clubId === userClub.id).slice(0, 11).map((p) => p.id);
    const oppIds = world.players.filter((p) => p.clubId === oppClub.id).slice(0, 11).map((p) => p.id);

    // Jump straight from conf 42 (no warning yet) to < 30 via losing streak, issuing an ultimatum
    userClub.boardConfidence = 42;
    world.managerState!.performanceScore = 42;
    world.managerState!.lossStreak = 4; // Next loss is 5th (-13 extra + -4 base = -17 -> conf 25 < 30 -> ultimatum!)
    world.managerState!.lastWarningDate = null;

    const fix1: Fixture = {
      id: 'ult-no-warn-1',
      leagueId: userClub.leagueId,
      seasonYear: 2025,
      round: 5,
      date: '2025-09-14',
      homeClubId: oppClub.id,
      awayClubId: userClub.id,
      status: 'PLAYED',
      homeGoals: 1,
      awayGoals: 0,
    };
    world.fixtures.push(fix1);
    scoreMatchForManager(world, fix1, makeMinimalReport(fix1, 1, 0, oppIds, userIds), userClub.id, createRng(1));
    expect(world.managerState!.ultimatum).not.toBeNull();
    expect(world.inbox.some((m) => m.id.startsWith('inbox-board-warning-'))).toBe(false);

    // Next match while ultimatum is STILL active (draw -> conf stays 25 < 40): must NOT fire a Board Warning!
    const fix2: Fixture = {
      id: 'ult-no-warn-2',
      leagueId: userClub.leagueId,
      seasonYear: 2025,
      round: 6,
      date: '2025-09-21',
      homeClubId: userClub.id,
      awayClubId: oppClub.id,
      status: 'PLAYED',
      homeGoals: 1,
      awayGoals: 1,
    };
    world.fixtures.push(fix2);
    scoreMatchForManager(world, fix2, makeMinimalReport(fix2, 1, 1, userIds, oppIds), userClub.id, createRng(2));
    expect(world.managerState!.ultimatum).not.toBeNull();
    expect(world.inbox.some((m) => m.id.startsWith('inbox-board-warning-'))).toBe(false);
  });
});
