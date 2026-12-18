import { describe, it, expect } from 'vitest';
import {
  FREE_AGENT_CLUB_ID,
  applyBudgetSplit,
  computeClubFinancesSummary,
  computeClubWeeklyWageCommitUsd,
  computeFfpStatus,
  computeRolloverPrizeAndBudgets,
  createDefaultTactic,
  createRng,
  createTransferOffer,
  executeLoanActivation,
  executeTransfer,
  generateStarterWorld,
  processMonthlyFinances,
  recallLoanPlayer,
  recordMatchdayFinancesAndBonuses,
  settlePendingTransfersForDate,
  settleSeasonRolloverTransfersAndLoans,
  type Fixture,
  type MatchReport,
  type StandingRow,
  type WorldSnapshot,
} from '../index.js';

function makeWorld(seed = 101, seasonYear = 2025): WorldSnapshot {
  const world = generateStarterWorld(seed, seasonYear);
  for (const club of world.clubs) {
    if (!club.isOuterWorld && club.nationId === 'nation-eng') {
      const squad = world.players.filter((p) => p.clubId === club.id);
      world.tactics[club.id] = createDefaultTactic(club.id, squad);
    }
  }
  return world;
}

function makeDummyMatchReport(
  fixture: Fixture,
  homeGoals: number,
  awayGoals: number,
  playerStats: MatchReport['playerStats'],
): MatchReport {
  const playerRatings: Record<string, number> = {};
  const fatigueDelta: Record<string, number> = {};
  for (const [pid, stat] of Object.entries(playerStats ?? {})) {
    playerRatings[pid] = stat.rating;
    fatigueDelta[pid] = 10;
  }
  const emptyTeamStats = {
    possession: 50,
    shots: 10,
    shotsOnTarget: 4,
    bigChances: 2,
    xg: 1.2,
    passesAttempted: 400,
    passesCompleted: 340,
    passAccuracy: 85,
    tackles: 16,
    fouls: 10,
    corners: 5,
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
    stats: { home: { ...emptyTeamStats }, away: { ...emptyTeamStats } },
    playerRatings,
    events: [],
    momentumTimeline: [],
    injuries: [],
    fatigueDelta,
    playerStats,
  };
}

describe('Task 3: Transfer Execution & Tactics/Squad Integrity (Review Focus #3)', () => {
  it('executes immediate permanent transfer: moves player, assigns unique 1..99 shirt, cleans old tactics & auto-fills AI starter, updates budgets/balances, creates installments/clauses/sell-on', () => {
    const world = makeWorld(42, 2025);
    world.currentDate = '2025-07-15'; // Inside summer window

    const engClubs = world.clubs.filter((c) => c.nationId === 'nation-eng' && !c.isOuterWorld);
    const buyer = engClubs[0];
    const seller = engClubs[1];

    buyer.balanceUsd = 150_000_000;
    buyer.transferBudgetUsd = 80_000_000;
    seller.balanceUsd = 40_000_000;
    seller.transferBudgetUsd = 15_000_000;

    // Pick a starting XI outfield player from seller so tactics cleanup & starter auto-fill are tested
    const sellerTactic = world.tactics[seller.id];
    const starterSlot = sellerTactic.slots.find((s) => s.position !== 'GK')!;
    const player = world.players.find((p) => p.id === starterSlot.playerId)!;
    // Force shirt number collision at buyer to verify unique 1..99 reassignment
    const buyerExistingPlayer = world.players.find((p) => p.clubId === buyer.id)!;
    player.shirtNumber = buyerExistingPlayer.shirtNumber;

    const result = executeTransfer(world, {
      playerId: player.id,
      toClubId: buyer.id,
      transferType: 'PERMANENT',
      upfrontFeeUsd: 20_000_000,
      installments: { amountUsd: 12_000_000, months: 24 },
      bonuses: {
        afterAppearances: { count: 2, amountUsd: 2_000_000 },
        afterGoals: { count: 2, amountUsd: 1_500_000 },
      },
      sellOnPct: 15,
      contractTerms: {
        wageWeeklyUsd: 95_000,
        contractYears: 4,
        agreedPlayingTime: 'REGULAR_STARTER',
        appearanceBonusUsd: 5_000,
        goalBonusUsd: 10_000,
        cleanSheetBonusUsd: 0,
        releaseClauseUsd: 75_000_000,
        signingBonusUsd: 2_000_000,
      },
      userClubId: buyer.id,
    });

    // Player moved & contract applied
    expect(player.clubId).toBe(buyer.id);
    expect(player.wageWeeklyUsd).toBe(95_000);
    expect(player.contractExpiry).toBe('2029-06-30');
    expect(player.agreedPlayingTime).toBe('REGULAR_STARTER');
    expect(player.appearanceBonusUsd).toBe(5_000);
    expect(player.goalBonusUsd).toBe(10_000);
    expect(player.releaseClauseUsd).toBe(75_000_000);
    expect(player.sellOnPct).toBe(15);
    expect(player.sellOnClubId).toBe(seller.id);

    // Unique 1..99 shirt number at destination club
    expect(player.shirtNumber).toBeGreaterThanOrEqual(1);
    expect(player.shirtNumber).toBeLessThanOrEqual(99);
    const buyerShirts = world.players
      .filter((p) => p.clubId === buyer.id)
      .map((p) => p.shirtNumber);
    expect(new Set(buyerShirts).size).toBe(buyerShirts.length);

    // Old club tactics cleaned: departed player removed from slots & bench, starter slot auto-filled cleanly
    const updatedSellerTactic = world.tactics[seller.id];
    const slotIds = updatedSellerTactic.slots.map((s) => s.playerId);
    expect(slotIds).not.toContain(player.id);
    expect(updatedSellerTactic.benchIds).not.toContain(player.id);
    expect(slotIds.every((id) => id.length > 0)).toBe(true);
    expect(new Set(slotIds).size).toBe(11);
    for (const id of slotIds) {
      const member = world.players.find((p) => p.id === id);
      expect(member?.clubId).toBe(seller.id);
      expect(updatedSellerTactic.benchIds).not.toContain(id);
    }

    // Buyer financial accounting: upfront ($20M) + installment ($12M) + signing bonus ($2M) = $34M from transferBudgetUsd
    // Cash balanceUsd drops by upfront ($20M) + signing bonus ($2M) = $22M (installments paid monthly)
    expect(buyer.transferBudgetUsd).toBe(80_000_000 - 20_000_000 - 12_000_000 - 2_000_000);
    expect(buyer.balanceUsd).toBe(150_000_000 - 20_000_000 - 2_000_000);

    // Seller financial accounting: 100% cash to balanceUsd, 80% to transferBudgetUsd
    expect(seller.balanceUsd).toBe(40_000_000 + 20_000_000);
    expect(seller.transferBudgetUsd).toBe(15_000_000 + 16_000_000);

    // Installment schedule created
    expect(world.installmentSchedules?.length).toBe(1);
    const sched = world.installmentSchedules![0];
    expect(sched.fromClubId).toBe(buyer.id);
    expect(sched.toClubId).toBe(seller.id);
    expect(sched.playerId).toBe(player.id);
    expect(sched.remainingMonths).toBe(24);
    expect(sched.monthlyAmountUsd).toBe(500_000);

    // Transfer clauses created (afterAppearances & afterGoals)
    expect(world.transferClauses?.length).toBe(2);
    const appClause = world.transferClauses!.find((c) => c.clauseType === 'AFTER_APPEARANCES');
    const goalClause = world.transferClauses!.find((c) => c.clauseType === 'AFTER_GOALS');
    expect(appClause).toMatchObject({
      fromClubId: buyer.id,
      toClubId: seller.id,
      playerId: player.id,
      threshold: 2,
      currentProgress: 0,
      payoutUsd: 2_000_000,
      status: 'ACTIVE',
    });
    expect(goalClause).toMatchObject({
      fromClubId: buyer.id,
      toClubId: seller.id,
      playerId: player.id,
      threshold: 2,
      currentProgress: 0,
      payoutUsd: 1_500_000,
      status: 'ACTIVE',
    });

    // History, ledger, and inbox recorded
    expect(result.historyEntry.feeUsd).toBe(32_000_000);
    expect(world.transferHistory?.some((h) => h.id === result.historyEntry.id)).toBe(true);
    expect(result.ledgerEntries.some((e) => e.category === 'TRANSFER_IN' && e.amountUsd === -20_000_000)).toBe(true);
    expect(result.ledgerEntries.some((e) => e.category === 'SIGNING_BONUSES' && e.amountUsd === -2_000_000)).toBe(true);
    expect(result.ledgerEntries.some((e) => e.category === 'TRANSFER_OUT' && e.amountUsd === 20_000_000)).toBe(true);
    expect(result.inboxItems.length).toBeGreaterThanOrEqual(1);
  });

  it('queues outside-window transfer in pendingTransfers and settles cleanly on window open', () => {
    const world = makeWorld(43, 2025);
    world.currentDate = '2025-10-15'; // Window CLOSED

    const engClubs = world.clubs.filter((c) => c.nationId === 'nation-eng' && !c.isOuterWorld);
    const buyer = engClubs[0];
    const seller = engClubs[1];
    buyer.balanceUsd = 100_000_000;
    buyer.transferBudgetUsd = 50_000_000;
    seller.balanceUsd = 30_000_000;
    seller.transferBudgetUsd = 10_000_000;

    const player = world.players.find((p) => p.clubId === seller.id && p.primaryPosition !== 'GK')!;

    executeTransfer(world, {
      playerId: player.id,
      toClubId: buyer.id,
      transferType: 'PERMANENT',
      upfrontFeeUsd: 10_000_000,
      contractTerms: {
        wageWeeklyUsd: 60_000,
        contractYears: 3,
        agreedPlayingTime: 'REGULAR_STARTER',
        appearanceBonusUsd: 2_000,
        goalBonusUsd: 0,
        cleanSheetBonusUsd: 0,
        releaseClauseUsd: null,
        signingBonusUsd: 1_000_000,
      },
      userClubId: buyer.id,
    });

    // Player has NOT moved yet; pending transfer exists for Jan 1
    expect(player.clubId).toBe(seller.id);
    expect(buyer.transferBudgetUsd).toBe(50_000_000);
    expect(world.pendingTransfers?.length).toBe(1);
    expect(world.pendingTransfers![0]).toMatchObject({
      playerId: player.id,
      fromClubId: seller.id,
      toClubId: buyer.id,
      transferType: 'PERMANENT',
      effectiveDate: '2026-01-01',
      feeUsd: 10_000_000,
      status: 'PENDING',
    });

    // Settling before Jan 1 does nothing
    const early = settlePendingTransfersForDate(world, '2025-12-31');
    expect(early.settledCount).toBe(0);
    expect(player.clubId).toBe(seller.id);

    // Settling on Jan 1 executes cleanly
    world.currentDate = '2026-01-01';
    const settled = settlePendingTransfersForDate(world, '2026-01-01');
    expect(settled.settledCount).toBe(1);
    expect(player.clubId).toBe(buyer.id);
    expect(world.pendingTransfers![0].status).toBe('COMPLETED');
    expect(buyer.transferBudgetUsd).toBe(50_000_000 - 11_000_000);
    expect(seller.balanceUsd).toBe(30_000_000 + 10_000_000);
    expect(seller.transferBudgetUsd).toBe(10_000_000 + 8_000_000);
  });

  it('registers Free Agents immediately even outside transfer windows', () => {
    const world = makeWorld(44, 2025);
    world.currentDate = '2025-10-20'; // Window CLOSED

    const buyer = world.clubs.find((c) => c.nationId === 'nation-eng' && !c.isOuterWorld)!;
    const freeAgent = world.players.find((p) => p.clubId === FREE_AGENT_CLUB_ID)!;

    executeTransfer(world, {
      playerId: freeAgent.id,
      toClubId: buyer.id,
      transferType: 'FREE_AGENT',
      upfrontFeeUsd: 0,
      contractTerms: {
        wageWeeklyUsd: 25_000,
        contractYears: 2,
        agreedPlayingTime: 'SQUAD_PLAYER',
        appearanceBonusUsd: 1_000,
        goalBonusUsd: 0,
        cleanSheetBonusUsd: 0,
        releaseClauseUsd: null,
        signingBonusUsd: 100_000,
      },
      userClubId: buyer.id,
    });

    expect(freeAgent.clubId).toBe(buyer.id);
    expect(freeAgent.shirtNumber).toBeGreaterThanOrEqual(1);
    expect(freeAgent.shirtNumber).toBeLessThanOrEqual(99);
    expect(world.pendingTransfers?.length ?? 0).toBe(0);
  });
});

describe('Task 3: Active Clauses, Matchday Bonuses & Sell-On Resale', () => {
  it('pays matchday gate receipts, per-match contract bonuses (CONTRACT_BONUSES), and triggers afterAppearances/afterGoals clauses automatically', () => {
    const world = makeWorld(55, 2025);
    world.currentDate = '2025-07-10';

    const engClubs = world.clubs.filter((c) => c.nationId === 'nation-eng' && !c.isOuterWorld);
    const buyer = engClubs[0];
    const seller = engClubs[1];
    const opponent = engClubs[2];

    buyer.balanceUsd = 80_000_000;
    buyer.transferBudgetUsd = 40_000_000;
    seller.balanceUsd = 20_000_000;

    const striker = world.players.find((p) => p.clubId === seller.id && p.primaryPosition === 'ST')!;
    const buyerGk = world.players.find((p) => p.clubId === buyer.id && p.primaryPosition === 'GK')!;
    buyerGk.appearanceBonusUsd = 2_000;
    buyerGk.cleanSheetBonusUsd = 8_000;

    executeTransfer(world, {
      playerId: striker.id,
      toClubId: buyer.id,
      transferType: 'PERMANENT',
      upfrontFeeUsd: 10_000_000,
      bonuses: {
        afterAppearances: { count: 2, amountUsd: 1_000_000 },
        afterGoals: { count: 2, amountUsd: 1_500_000 },
      },
      sellOnPct: 20,
      contractTerms: {
        wageWeeklyUsd: 50_000,
        contractYears: 4,
        agreedPlayingTime: 'REGULAR_STARTER',
        appearanceBonusUsd: 3_000,
        goalBonusUsd: 5_000,
        cleanSheetBonusUsd: 0,
        releaseClauseUsd: null,
        signingBonusUsd: 0,
      },
    });

    const buyerBalBeforeMatch1 = buyer.balanceUsd;
    const sellerBalBeforeMatch1 = seller.balanceUsd;

    const fix1: Fixture = {
      id: 'fix-test-1',
      leagueId: buyer.leagueId,
      seasonYear: 2025,
      round: 1,
      date: '2025-08-16',
      homeClubId: buyer.id,
      awayClubId: opponent.id,
      status: 'PLAYED',
      homeGoals: 2,
      awayGoals: 0,
      attendance: 40_000,
    };
    const report1 = makeDummyMatchReport(fix1, 2, 0, {
      [striker.id]: { minutes: 90, goals: 1, assists: 0, yellowCards: 0, redCards: 0, rating: 7.8 },
      [buyerGk.id]: { minutes: 90, goals: 0, assists: 0, yellowCards: 0, redCards: 0, rating: 7.5 },
    });

    const m1 = recordMatchdayFinancesAndBonuses(world, fix1, report1);
    expect(m1.paidClauses).toHaveLength(0);
    // Gate receipts logged
    const gateEntry = m1.ledgerEntries.find((e) => e.category === 'MATCHDAY' && e.clubId === buyer.id);
    expect(gateEntry).toBeDefined();
    expect(gateEntry!.amountUsd).toBeGreaterThan(0);

    // Contract bonuses: striker (3k app + 5k goal) + GK (2k app + 8k clean sheet) = 18k
    const bonusEntry = m1.ledgerEntries.find(
      (e) => e.category === 'CONTRACT_BONUSES' && e.clubId === buyer.id,
    );
    expect(bonusEntry).toBeDefined();
    expect(bonusEntry!.amountUsd).toBe(-18_000);
    expect(buyer.balanceUsd).toBe(buyerBalBeforeMatch1 + gateEntry!.amountUsd - 18_000);

    // Clauses progressed to 1/2
    const appClause = world.transferClauses!.find((c) => c.clauseType === 'AFTER_APPEARANCES')!;
    const goalClause = world.transferClauses!.find((c) => c.clauseType === 'AFTER_GOALS')!;
    expect(appClause.currentProgress).toBe(1);
    expect(goalClause.currentProgress).toBe(1);
    expect(appClause.status).toBe('ACTIVE');

    // Match 2: striker plays and scores again -> BOTH clauses trigger and pay out $2.5M to seller!
    const fix2: Fixture = {
      id: 'fix-test-2',
      leagueId: buyer.leagueId,
      seasonYear: 2025,
      round: 2,
      date: '2025-08-23',
      homeClubId: opponent.id,
      awayClubId: buyer.id,
      status: 'PLAYED',
      homeGoals: 1,
      awayGoals: 1,
      attendance: 30_000,
    };
    const report2 = makeDummyMatchReport(fix2, 1, 1, {
      [striker.id]: { minutes: 90, goals: 1, assists: 0, yellowCards: 0, redCards: 0, rating: 7.6 },
    });

    const m2 = recordMatchdayFinancesAndBonuses(world, fix2, report2);
    expect(m2.paidClauses).toHaveLength(2);
    expect(appClause.status).toBe('PAID');
    expect(goalClause.status).toBe('PAID');
    expect(seller.balanceUsd).toBe(sellerBalBeforeMatch1 + 2_500_000);
    expect(
      m2.ledgerEntries.filter((e) => e.category === 'TRANSFER_CLAUSES' && e.clubId === seller.id),
    ).toHaveLength(2);

    // Resell striker to a third club -> 20% sell-on pays original seller automatically!
    const thirdClub = engClubs[3];
    thirdClub.balanceUsd = 90_000_000;
    thirdClub.transferBudgetUsd = 50_000_000;
    const origSellerBalBeforeResale = seller.balanceUsd;
    const buyerBalBeforeResale = buyer.balanceUsd;

    world.currentDate = '2025-08-28';
    const resale = executeTransfer(world, {
      playerId: striker.id,
      toClubId: thirdClub.id,
      transferType: 'PERMANENT',
      upfrontFeeUsd: 25_000_000,
      sellOnPct: 0,
    });

    // 20% of $25M = $5M paid from reselling club (`buyer`) to original seller (`seller`)
    expect(seller.balanceUsd).toBe(origSellerBalBeforeResale + 5_000_000);
    expect(buyer.balanceUsd).toBe(buyerBalBeforeResale + 25_000_000 - 5_000_000);
    expect(
      resale.ledgerEntries.some(
        (e) =>
          e.category === 'TRANSFER_CLAUSES' &&
          e.clubId === seller.id &&
          e.amountUsd === 5_000_000,
      ),
    ).toBe(true);
    expect(
      resale.ledgerEntries.some(
        (e) =>
          e.category === 'TRANSFER_CLAUSES' &&
          e.clubId === buyer.id &&
          e.amountUsd === -5_000_000,
      ),
    ).toBe(true);
  });
});

describe('Task 3: Live Budget Slider & Monthly Finances (Review Focus #2)', () => {
  it('converts $52 transfer budget <-> $1/week wage budget preserving total pool, and enforces wage & reserved-transfer guardrails', () => {
    const world = makeWorld(66, 2025);
    const engClubs = world.clubs.filter((c) => c.nationId === 'nation-eng' && !c.isOuterWorld);
    const club = engClubs[0];
    const otherClub = engClubs[1];

    const committedWages = computeClubWeeklyWageCommitUsd(world, club.id);
    club.transferBudgetUsd = 20_000_000;
    club.wageBudgetWeeklyUsd = committedWages + 100_000;
    const initialPool = club.transferBudgetUsd + club.wageBudgetWeeklyUsd * 52;

    // Move $5,200,000 from transfer budget into wage budget -> +$100,000/wk
    const shiftUp = applyBudgetSplit(world, club.id, 14_800_000);
    expect(shiftUp.error).toBeUndefined();
    expect(club.transferBudgetUsd).toBe(14_800_000);
    expect(club.wageBudgetWeeklyUsd).toBe(committedWages + 200_000);
    expect(club.transferBudgetUsd + club.wageBudgetWeeklyUsd * 52).toBe(initialPool);

    // Reject shifting so much into transfer budget that wageBudgetWeeklyUsd falls below committedWages
    const tooHighTransfer = initialPool - (committedWages - 5_000) * 52;
    const wageViolation = applyBudgetSplit(world, club.id, tooHighTransfer);
    expect(wageViolation.error).toBeDefined();
    expect(club.transferBudgetUsd).toBe(14_800_000); // unchanged

    // Create an active transfer offer reserving $10M -> cannot lower transferBudgetUsd below $10M
    const targetPlayer = world.players.find(
      (p) => p.clubId === otherClub.id && p.primaryPosition !== 'GK',
    )!;
    const offerRes = createTransferOffer(
      world,
      {
        fromClubId: club.id,
        playerId: targetPlayer.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 10_000_000,
        actor: 'AI', // keeps offer in NEGOTIATING with $10M reserved
      },
      createRng(77),
    );
    expect(offerRes.error).toBeUndefined();

    const reserveViolation = applyBudgetSplit(world, club.id, 8_000_000);
    expect(reserveViolation.error).toBeDefined();
    expect(club.transferBudgetUsd).toBe(14_800_000); // unchanged

    // Lowering to exactly reserved ($10M) succeeds (exact pool preserved within < $52 rounding step, never below reserved)
    const atReserve = applyBudgetSplit(world, club.id, 10_000_000);
    expect(atReserve.error).toBeUndefined();
    expect(club.transferBudgetUsd).toBeGreaterThanOrEqual(10_000_000);
    expect(club.transferBudgetUsd - 10_000_000).toBeLessThan(52);
    expect(club.transferBudgetUsd + club.wageBudgetWeeklyUsd * 52).toBe(initialPool);

    // Exact multiple-of-52 shift ($52 <-> $1/wk) hits exact dollar figure
    const prevTransfer = club.transferBudgetUsd;
    const prevWage = club.wageBudgetWeeklyUsd;
    const exactShift = applyBudgetSplit(world, club.id, prevTransfer + 52_000);
    expect(exactShift.error).toBeUndefined();
    expect(club.transferBudgetUsd).toBe(prevTransfer + 52_000);
    expect(club.wageBudgetWeeklyUsd).toBe(prevWage - 1_000);
    expect(club.transferBudgetUsd + club.wageBudgetWeeklyUsd * 52).toBe(initialPool);
  });

  it('processes monthly TV, sponsorship, player/staff wages, facilities, installments (100% balance / 80% budget), and loan fees', () => {
    const world = makeWorld(67, 2025);
    const engClubs = world.clubs.filter((c) => c.nationId === 'nation-eng' && !c.isOuterWorld);
    const buyer = engClubs[0];
    const seller = engClubs[1];

    world.installmentSchedules = [
      {
        id: 'inst-1',
        fromClubId: buyer.id,
        toClubId: seller.id,
        playerId: 'p-1',
        monthlyAmountUsd: 1_000_000,
        remainingMonths: 12,
        nextDueDate: '2025-08-01',
      },
    ];
    const sellerTransferBefore = seller.transferBudgetUsd;
    const loanedPlayer = world.players.find(
      (p) => p.clubId === seller.id && p.primaryPosition !== 'GK',
    )!;
    loanedPlayer.wageWeeklyUsd = 50_000;
    const sellerWagesBeforeLoan = computeClubWeeklyWageCommitUsd(world, seller.id);
    const buyerWagesBeforeLoan = computeClubWeeklyWageCommitUsd(world, buyer.id);

    executeLoanActivation(world, {
      playerId: loanedPlayer.id,
      borrowingClubId: buyer.id,
      wageSplitPct: 60,
      monthlyFeeUsd: 200_000,
      startDate: '2025-07-15',
      endDate: '2026-06-30',
    });

    // Loan wage split (60% borrower / 40% parent) reflected in weekly wage commitment
    expect(computeClubWeeklyWageCommitUsd(world, buyer.id)).toBe(buyerWagesBeforeLoan + 30_000);
    expect(computeClubWeeklyWageCommitUsd(world, seller.id)).toBe(sellerWagesBeforeLoan - 30_000);

    const { ledgerEntries } = processMonthlyFinances(world, '2025-08-01');
    const buyerEntries = ledgerEntries.filter((e) => e.clubId === buyer.id);
    const categories = new Set(buyerEntries.map((e) => e.category));

    expect(categories.has('TV_BROADCAST')).toBe(true);
    expect(categories.has('SPONSORSHIP')).toBe(true);
    expect(categories.has('PLAYER_WAGES')).toBe(true);
    expect(categories.has('STAFF_WAGES')).toBe(true);
    expect(categories.has('FACILITIES')).toBe(true);
    expect(categories.has('INSTALLMENTS')).toBe(true);
    expect(categories.has('LOAN_FEES')).toBe(true);

    // Installment decremented & seller received 80% of $1M ($800k) + 80% of $200k loan fee ($160k) to transferBudgetUsd
    expect(world.installmentSchedules[0].remainingMonths).toBe(11);
    expect(world.installmentSchedules[0].nextDueDate).toBe('2025-09-01');
    expect(seller.transferBudgetUsd).toBe(sellerTransferBefore + 800_000 + 160_000);

    // Summary reflects ledger, budgets, and FFP cleanly
    const summary = computeClubFinancesSummary(world, buyer.id);
    expect(summary.clubId).toBe(buyer.id);
    expect(summary.monthlyBreakdown.length).toBeGreaterThanOrEqual(1);
    expect(summary.upcomingInstallmentsOut).toHaveLength(1);
  });
});

describe('Task 3: Unified FFP Sustainability & Embargo Recovery (Review Focus #4)', () => {
  it('transitions COMPLIANT -> AT_RISK -> EMBARGO (T1 $35M / T2 $12M) and lifts EMBARGO immediately upon selling a player back into compliance', () => {
    const world = makeWorld(88, 2025);
    world.currentDate = '2025-08-10';

    const t1League = world.leagues.find((l) => l.tier === 1)!;
    const t2League = world.leagues.find((l) => l.tier === 2)!;
    const t1Club = world.clubs.find((c) => c.leagueId === t1League.id && !c.isOuterWorld)!;
    const t1Buyer = world.clubs.find(
      (c) => c.leagueId === t1League.id && !c.isOuterWorld && c.id !== t1Club.id,
    )!;
    const t2Club = world.clubs.find((c) => c.leagueId === t2League.id && !c.isOuterWorld)!;

    // Healthy Tier 1 & Tier 2 clubs start COMPLIANT with tier-specific caps
    const healthyT1 = computeFfpStatus(world, t1Club.id);
    expect(healthyT1.status).toBe('COMPLIANT');
    expect(healthyT1.maxAllowedLossUsd).toBe(35_000_000);

    const healthyT2 = computeFfpStatus(world, t2Club.id);
    expect(healthyT2.status).toBe('COMPLIANT');
    expect(healthyT2.maxAllowedLossUsd).toBe(12_000_000);

    // Tier 2 net loss of $14M with negative balance -> EMBARGO
    t2Club.balanceUsd = -3_000_000;
    world.financeLedger = [
      {
        id: 'ffp-t2-loss',
        clubId: t2Club.id,
        seasonYear: 2025,
        month: '2025-08',
        date: '2025-08-05',
        category: 'TRANSFER_IN',
        amountUsd: -14_000_000,
        description: 'Heavy summer transfer spending',
      },
    ];
    expect(computeFfpStatus(world, t2Club.id).status).toBe('EMBARGO');

    // Tier 1 net loss approaching $35M cap (e.g. $28M loss, positive balance) -> AT_RISK
    t1Club.balanceUsd = 10_000_000;
    world.financeLedger.push({
      id: 'ffp-t1-risk',
      clubId: t1Club.id,
      seasonYear: 2025,
      month: '2025-08',
      date: '2025-08-05',
      category: 'TRANSFER_IN',
      amountUsd: -28_000_000,
      description: 'Summer transfer spend',
    });
    expect(computeFfpStatus(world, t1Club.id).status).toBe('AT_RISK');

    // Exceed $35M cap ($42M total loss) AND balanceUsd < 0 -> EMBARGO
    t1Club.balanceUsd = -8_000_000;
    world.financeLedger.push({
      id: 'ffp-t1-breach',
      clubId: t1Club.id,
      seasonYear: 2025,
      month: '2025-08',
      date: '2025-08-06',
      category: 'TRANSFER_IN',
      amountUsd: -14_000_000,
      description: 'Additional transfer spend',
    });
    const embargoed = computeFfpStatus(world, t1Club.id);
    expect(embargoed.status).toBe('EMBARGO');
    expect(embargoed.projectedBreachUsd).toBe(7_000_000);

    // Sell a star player for $45M -> balanceUsd becomes positive and season net becomes +$3M -> IMMEDIATELY COMPLIANT!
    t1Buyer.balanceUsd = 120_000_000;
    t1Buyer.transferBudgetUsd = 60_000_000;
    const starToSell = world.players.find(
      (p) => p.clubId === t1Club.id && p.primaryPosition !== 'GK',
    )!;
    executeTransfer(world, {
      playerId: starToSell.id,
      toClubId: t1Buyer.id,
      transferType: 'PERMANENT',
      upfrontFeeUsd: 45_000_000,
    });

    const recovered = computeFfpStatus(world, t1Club.id);
    expect(recovered.balanceUsd).toBeGreaterThan(0);
    expect(recovered.seasonNetUsd).toBeGreaterThan(0);
    expect(recovered.status).toBe('COMPLIANT');
  });

  it('evaluates all newly generated playable clubs as COMPLIANT on Day 1', () => {
    const world = generateStarterWorld(123, 2025);
    const playableClubs = world.clubs.filter((c) => !c.isOuterWorld);
    expect(playableClubs.length).toBeGreaterThan(100);
    for (const club of playableClubs) {
      const ffp = computeFfpStatus(world, club.id);
      expect(ffp.status).toBe('COMPLIANT');
    }
  });
});

describe('Task 3: Active Loans, Loan Recall & July 1 Season Rollover', () => {
  it('activates loan preserving parent contract, enforces open-window & recallable rules on recall, and cleans tactics', () => {
    const world = makeWorld(91, 2025);
    world.currentDate = '2025-07-20'; // Window OPEN

    const engClubs = world.clubs.filter((c) => c.nationId === 'nation-eng' && !c.isOuterWorld);
    const parentClub = engClubs[0];
    const borrowingClub = engClubs[1];
    borrowingClub.transferBudgetUsd = 20_000_000;

    const player = world.players.find(
      (p) => p.clubId === parentClub.id && p.primaryPosition !== 'GK',
    )!;
    const origWage = player.wageWeeklyUsd;
    const origExpiry = player.contractExpiry;

    const nonRecallablePlayer = world.players.find(
      (p) => p.clubId === parentClub.id && p.primaryPosition !== 'GK' && p.id !== player.id,
    )!;

    const activated = executeLoanActivation(world, {
      playerId: player.id,
      borrowingClubId: borrowingClub.id,
      wageSplitPct: 60,
      monthlyFeeUsd: 100_000,
      endDate: '2026-06-30',
      recallable: true,
      userClubId: parentClub.id,
    });

    expect(player.clubId).toBe(borrowingClub.id);
    expect(player.wageWeeklyUsd).toBe(origWage); // parent contract untouched
    expect(player.contractExpiry).toBe(origExpiry);
    expect(player.loanInfo?.parentClubId).toBe(parentClub.id);
    expect(activated.loan.status).toBe('ACTIVE');

    // Non-recallable loan
    const nonRecallable = executeLoanActivation(world, {
      playerId: nonRecallablePlayer.id,
      borrowingClubId: borrowingClub.id,
      wageSplitPct: 100,
      monthlyFeeUsd: 0,
      endDate: '2026-06-30',
      recallable: false,
      userClubId: parentClub.id,
    });

    // Recall fails when recallable === false (even in open window)
    const blockedNonRecallable = recallLoanPlayer(world, nonRecallable.loan.id, parentClub.id);
    expect(blockedNonRecallable.error).toBeDefined();
    expect(nonRecallablePlayer.clubId).toBe(borrowingClub.id);

    // Recall fails outside transfer window
    world.currentDate = '2025-10-15';
    const blockedClosed = recallLoanPlayer(world, activated.loan.id, parentClub.id);
    expect(blockedClosed.error).toBeDefined();
    expect(player.clubId).toBe(borrowingClub.id);

    // Recall succeeds during winter window and cleans borrowingClub tactics
    world.currentDate = '2026-01-10';
    world.tactics[borrowingClub.id].slots[1].playerId = player.id;
    const recalled = recallLoanPlayer(world, activated.loan.id, parentClub.id);
    expect(recalled.error).toBeUndefined();
    expect(player.clubId).toBe(parentClub.id);
    expect(player.loanInfo).toBeNull();
    expect(activated.loan.status).toBe('COMPLETED');
    expect(world.tactics[borrowingClub.id].slots.map((s) => s.playerId)).not.toContain(player.id);
  });

  it('July 1 rollover awards prize money, refreshes tier budgets, returns expired loans, executes mandatory buyouts, releases expired contracts, and settles Bosman arrivals', () => {
    const world = makeWorld(99, 2025);
    world.currentDate = '2025-07-15';

    const t1League = world.leagues.find((l) => l.nationId === 'nation-eng' && l.tier === 1)!;
    const t2League = world.leagues.find((l) => l.nationId === 'nation-eng' && l.tier === 2)!;
    const t1Clubs = world.clubs.filter((c) => c.leagueId === t1League.id && !c.isOuterWorld);
    const t2Clubs = world.clubs.filter((c) => c.leagueId === t2League.id && !c.isOuterWorld);

    const clubA = t1Clubs[0];
    const clubB = t1Clubs[1];
    const promotedClub = t2Clubs[0];

    // 1. Standard loan ending 2026-06-30 -> should return to parent club
    const loanReturnPlayer = world.players.find(
      (p) => p.clubId === clubA.id && p.primaryPosition !== 'GK',
    )!;
    loanReturnPlayer.contractExpiry = '2028-06-30';
    executeLoanActivation(world, {
      playerId: loanReturnPlayer.id,
      borrowingClubId: clubB.id,
      wageSplitPct: 100,
      monthlyFeeUsd: 0,
      endDate: '2026-06-30',
    });

    // 2. Loan with mandatoryBuyFeeUsd ending 2026-06-30 -> should convert permanently to clubB
    const mandatoryPlayer = world.players.find(
      (p) =>
        p.clubId === clubA.id &&
        p.primaryPosition !== 'GK' &&
        p.id !== loanReturnPlayer.id,
    )!;
    mandatoryPlayer.contractExpiry = '2028-06-30';
    executeLoanActivation(world, {
      playerId: mandatoryPlayer.id,
      borrowingClubId: clubB.id,
      wageSplitPct: 100,
      monthlyFeeUsd: 0,
      mandatoryBuyFeeUsd: 8_000_000,
      endDate: '2026-06-30',
      preAgreedContract: {
        wageWeeklyUsd: 70_000,
        contractYears: 4,
        agreedPlayingTime: 'REGULAR_STARTER',
        appearanceBonusUsd: 2_000,
        goalBonusUsd: 0,
        cleanSheetBonusUsd: 0,
        releaseClauseUsd: null,
        signingBonusUsd: 500_000,
      },
    });

    // 3. Player with expiring contract (2026-06-30) and NO Bosman deal -> released to free-agent
    const expiringPlayer = world.players.find(
      (p) =>
        p.clubId === clubA.id &&
        p.primaryPosition !== 'GK' &&
        p.id !== loanReturnPlayer.id &&
        p.id !== mandatoryPlayer.id,
    )!;
    expiringPlayer.contractExpiry = '2026-06-30';

    // 4. Player with expiring contract (2026-06-30) AND July 1 Bosman pending transfer -> moves to clubB with new contract
    const bosmanPlayer = world.players.find(
      (p) =>
        p.clubId === clubA.id &&
        p.primaryPosition !== 'GK' &&
        p.id !== loanReturnPlayer.id &&
        p.id !== mandatoryPlayer.id &&
        p.id !== expiringPlayer.id,
    )!;
    bosmanPlayer.contractExpiry = '2026-06-30';
    world.pendingTransfers = [
      {
        id: 'pt-bosman-1',
        playerId: bosmanPlayer.id,
        fromClubId: clubA.id,
        toClubId: clubB.id,
        transferType: 'BOSMAN',
        effectiveDate: '2026-07-01',
        feeUsd: 0,
        installmentAmountUsd: 0,
        installmentMonths: 0,
        bonuses: {},
        sellOnPct: 0,
        contractTerms: {
          wageWeeklyUsd: 80_000,
          contractYears: 3,
          agreedPlayingTime: 'IMPORTANT_PLAYER',
          appearanceBonusUsd: 3_000,
          goalBonusUsd: 0,
          cleanSheetBonusUsd: 0,
          releaseClauseUsd: null,
          signingBonusUsd: 250_000,
        },
        loanTerms: null,
        status: 'PENDING',
      },
    ];

    // Simulate promotion of promotedClub into Tier 1 & build standings for prize money
    const standingsByLeague = new Map<string, StandingRow[]>();
    standingsByLeague.set(
      t1League.id,
      t1Clubs.map((c, idx) => ({
        position: idx + 1,
        clubId: c.id,
        played: 38,
        won: 20 - Math.min(18, idx),
        drawn: 8,
        lost: 10 + Math.min(18, idx),
        goalsFor: 60,
        goalsAgainst: 40,
        goalDifference: 20,
        points: 68 - idx * 2,
      })),
    );
    standingsByLeague.set(
      t2League.id,
      t2Clubs.map((c, idx) => ({
        position: idx + 1,
        clubId: c.id,
        played: 46,
        won: 28 - Math.min(20, idx),
        drawn: 10,
        lost: 8 + Math.min(20, idx),
        goalsFor: 70,
        goalsAgainst: 40,
        goalDifference: 30,
        points: 94 - idx * 2,
      })),
    );

    const clubABalBefore = clubA.balanceUsd;
    const promotedTransferBefore = promotedClub.transferBudgetUsd;
    promotedClub.leagueId = t1League.id; // promoted to Tier 1

    const prizeRes = computeRolloverPrizeAndBudgets(world, standingsByLeague);
    expect(prizeRes.ledgerEntries.some((e) => e.category === 'PRIZE_MONEY' && e.clubId === clubA.id)).toBe(true);
    expect(clubA.balanceUsd).toBeGreaterThan(clubABalBefore);
    // Promoted club receives a real Tier 1 budget jump
    expect(promotedClub.transferBudgetUsd).toBeGreaterThan(promotedTransferBefore);
    expect(promotedClub.transferBudgetUsd).toBeGreaterThanOrEqual(8_000_000);

    // Ensure clubB has ample balance/budget for mandatory buyout
    clubB.balanceUsd = 80_000_000;
    clubB.transferBudgetUsd = 30_000_000;
    const clubBTransferBeforeRollover = clubB.transferBudgetUsd;

    world.seasonYear = 2026;
    world.currentDate = '2026-07-01';
    settleSeasonRolloverTransfersAndLoans(world, 2026, createRng(123));

    // Standard loan returned to parent club
    expect(loanReturnPlayer.clubId).toBe(clubA.id);
    expect(loanReturnPlayer.loanInfo).toBeNull();

    // Mandatory buy executed permanently & deducted from new season's budget
    expect(mandatoryPlayer.clubId).toBe(clubB.id);
    expect(mandatoryPlayer.loanInfo).toBeNull();
    expect(mandatoryPlayer.contractExpiry).toBe('2030-06-30');
    expect(clubB.transferBudgetUsd).toBeLessThan(clubBTransferBeforeRollover);

    // Bosman arrival moved to clubB with fresh 3-year contract (NOT released!)
    expect(bosmanPlayer.clubId).toBe(clubB.id);
    expect(bosmanPlayer.contractExpiry).toBe('2029-06-30');
    expect(bosmanPlayer.wageWeeklyUsd).toBe(80_000);
    expect(world.pendingTransfers[0].status).toBe('COMPLETED');

    // Expiring player with no Bosman deal released to free-agent
    expect(expiringPlayer.clubId).toBe(FREE_AGENT_CLUB_ID);
    expect(expiringPlayer.wageWeeklyUsd).toBe(0);
    expect(world.tactics[clubA.id].slots.map((s) => s.playerId)).not.toContain(expiringPlayer.id);
  });

  it('queues outside-window loan in pendingTransfers, settles on window open, and posts marquee news for >= $40M transfers', () => {
    const world = makeWorld(105, 2025);
    world.currentDate = '2025-10-15'; // Window CLOSED

    const engClubs = world.clubs.filter((c) => c.nationId === 'nation-eng' && !c.isOuterWorld);
    const parent = engClubs[0];
    const borrower = engClubs[1];
    borrower.transferBudgetUsd = 80_000_000;
    borrower.balanceUsd = 120_000_000;

    const loanee = world.players.find((p) => p.clubId === parent.id && p.primaryPosition !== 'GK')!;
    const queued = executeLoanActivation(world, {
      playerId: loanee.id,
      borrowingClubId: borrower.id,
      wageSplitPct: 80,
      monthlyFeeUsd: 150_000,
      endDate: '2026-06-30',
    });

    expect(queued.pendingTransfer).toBeDefined();
    expect(loanee.clubId).toBe(parent.id);
    expect(world.pendingTransfers).toHaveLength(1);

    // Settle on winter window open
    world.currentDate = '2026-01-01';
    const settled = settlePendingTransfersForDate(world, '2026-01-01');
    expect(settled.settledCount).toBe(1);
    expect(loanee.clubId).toBe(borrower.id);
    expect(loanee.loanInfo?.parentClubId).toBe(parent.id);

    // Marquee signing (>= $40M) generates NEWS inbox item even when userClubId is not specified
    const star = world.players.find(
      (p) => p.clubId === parent.id && p.primaryPosition !== 'GK' && p.id !== loanee.id,
    )!;
    const marquee = executeTransfer(world, {
      playerId: star.id,
      toClubId: borrower.id,
      transferType: 'PERMANENT',
      upfrontFeeUsd: 45_000_000,
    });
    expect(marquee.inboxItems.some((m) => m.category === 'NEWS')).toBe(true);
  });

  it('exercises optional buy option in May (outside window) and completes permanently on July 1 rollover without bogus LOAN_RETURN', () => {
    const world = makeWorld(108, 2025);
    world.currentDate = '2025-07-15';

    const engClubs = world.clubs.filter((c) => c.nationId === 'nation-eng' && !c.isOuterWorld);
    const parent = engClubs[0];
    const borrower = engClubs[1];
    borrower.transferBudgetUsd = 40_000_000;
    borrower.balanceUsd = 60_000_000;

    const loanee = world.players.find((p) => p.clubId === parent.id && p.primaryPosition !== 'GK')!;
    loanee.contractExpiry = '2028-06-30';

    const { loan } = executeLoanActivation(world, {
      playerId: loanee.id,
      borrowingClubId: borrower.id,
      wageSplitPct: 100,
      monthlyFeeUsd: 0,
      optionalBuyFeeUsd: 12_000_000,
      endDate: '2026-06-30',
    });

    // Exercise optional buy option in May 2026 (outside transfer window -> queued for 2026-07-01)
    world.currentDate = '2026-05-15';
    const queuedBuy = executeTransfer(world, {
      playerId: loanee.id,
      toClubId: borrower.id,
      transferType: 'LOAN_BUYOUT',
      upfrontFeeUsd: 12_000_000,
      linkedLoanId: loan.id,
      contractTerms: {
        wageWeeklyUsd: 65_000,
        contractYears: 4,
        agreedPlayingTime: 'REGULAR_STARTER',
        appearanceBonusUsd: 2_000,
        goalBonusUsd: 0,
        cleanSheetBonusUsd: 0,
        releaseClauseUsd: null,
        signingBonusUsd: 500_000,
      },
    });
    expect(queuedBuy.pendingTransfer?.effectiveDate).toBe('2026-07-01');

    // July 1 rollover settles buyout without returning player to parent first
    world.seasonYear = 2026;
    world.currentDate = '2026-07-01';
    settleSeasonRolloverTransfersAndLoans(world, 2026, createRng(404));

    expect(loan.status).toBe('EXERCISED');
    expect(loanee.clubId).toBe(borrower.id);
    expect(loanee.loanInfo).toBeNull();
    expect(loanee.contractExpiry).toBe('2030-06-30');
    expect(
      world.transferHistory?.some(
        (h) => h.playerId === loanee.id && h.transferType === 'LOAN_RETURN',
      ),
    ).toBe(false);
  });

  it('advances outside-window spring loan endDate to next season June 30 so July 1 settlement has valid startDate < endDate and pays monthly loan fees', () => {
    const world = makeWorld(112, 2025);
    world.seasonYear = 2025;
    world.currentDate = '2026-03-15'; // Spring: after winter window closed, next window is 2026-07-01

    const engClubs = world.clubs.filter((c) => c.nationId === 'nation-eng' && !c.isOuterWorld);
    const parent = engClubs[0];
    const borrower = engClubs[1];
    borrower.transferBudgetUsd = 30_000_000;
    borrower.balanceUsd = 50_000_000;

    const loanee = world.players.find((p) => p.clubId === parent.id && p.primaryPosition !== 'GK')!;
    loanee.contractExpiry = '2029-06-30';

    const queued = executeLoanActivation(world, {
      playerId: loanee.id,
      borrowingClubId: borrower.id,
      wageSplitPct: 100,
      monthlyFeeUsd: 250_000,
    });

    expect(queued.pendingTransfer).toBeDefined();
    expect(queued.pendingTransfer!.effectiveDate).toBe('2026-07-01');
    expect(queued.pendingTransfer!.loanTerms!.endDate).toBe('2027-06-30');
    expect(queued.loan.startDate).toBe('2026-07-01');
    expect(queued.loan.endDate).toBe('2027-06-30');

    // Settle on July 1 rollover and process August 1 monthly finances -> loan must stay ACTIVE and charge monthly loan fee
    world.seasonYear = 2026;
    world.currentDate = '2026-07-01';
    settleSeasonRolloverTransfersAndLoans(world, 2026, createRng(512));

    const activeLoan = world.activeLoans!.find((l) => l.playerId === loanee.id && l.status === 'ACTIVE');
    expect(activeLoan).toBeDefined();
    expect(activeLoan!.startDate).toBe('2026-07-01');
    expect(activeLoan!.endDate).toBe('2027-06-30');
    expect(activeLoan!.startDate < activeLoan!.endDate).toBe(true);

    const monthly = processMonthlyFinances(world, '2026-08-01');
    expect(
      monthly.ledgerEntries.some(
        (e) =>
          e.category === 'LOAN_FEES' &&
          e.clubId === borrower.id &&
          e.amountUsd === -250_000,
      ),
    ).toBe(true);
    expect(
      monthly.ledgerEntries.some(
        (e) =>
          e.category === 'LOAN_FEES' &&
          e.clubId === parent.id &&
          e.amountUsd === 250_000,
      ),
    ).toBe(true);
  });

  it('computes sell-on resale payout on total guaranteed fee (upfront + installments) when both upfront and installments are present', () => {
    const world = makeWorld(113, 2025);
    world.currentDate = '2025-07-15';

    const engClubs = world.clubs.filter((c) => c.nationId === 'nation-eng' && !c.isOuterWorld);
    const originalSeller = engClubs[0];
    const intermediary = engClubs[1];
    const finalBuyer = engClubs[2];

    intermediary.balanceUsd = 80_000_000;
    intermediary.transferBudgetUsd = 50_000_000;
    finalBuyer.balanceUsd = 100_000_000;
    finalBuyer.transferBudgetUsd = 60_000_000;

    const player = world.players.find(
      (p) => p.clubId === originalSeller.id && p.primaryPosition !== 'GK',
    )!;

    // Initial sale with 20% sell-on clause
    executeTransfer(world, {
      playerId: player.id,
      toClubId: intermediary.id,
      transferType: 'PERMANENT',
      upfrontFeeUsd: 10_000_000,
      sellOnPct: 20,
    });

    const origSellerBalBeforeResale = originalSeller.balanceUsd;
    const origSellerBudgetBeforeResale = originalSeller.transferBudgetUsd;

    // Resell for $10M upfront + $20M installments = $30M total -> 20% sell-on = $6M (NOT $2M!)
    const resale = executeTransfer(world, {
      playerId: player.id,
      toClubId: finalBuyer.id,
      transferType: 'PERMANENT',
      upfrontFeeUsd: 10_000_000,
      installments: { amountUsd: 20_000_000, months: 24 },
      sellOnPct: 0,
    });

    expect(originalSeller.balanceUsd).toBe(origSellerBalBeforeResale + 6_000_000);
    expect(originalSeller.transferBudgetUsd).toBe(origSellerBudgetBeforeResale + 4_800_000);
    expect(
      resale.ledgerEntries.some(
        (e) =>
          e.category === 'TRANSFER_CLAUSES' &&
          e.clubId === originalSeller.id &&
          e.amountUsd === 6_000_000,
      ),
    ).toBe(true);
    expect(
      resale.ledgerEntries.some(
        (e) =>
          e.category === 'TRANSFER_CLAUSES' &&
          e.clubId === intermediary.id &&
          e.amountUsd === -6_000_000,
      ),
    ).toBe(true);
  });
});
