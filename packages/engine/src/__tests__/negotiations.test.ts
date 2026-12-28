import { describe, it, expect } from 'vitest';
import {
  FREE_AGENT_CLUB_ID,
  calculatePlayerValuation,
  computeFairWeeklyWageUsd,
  computeReservedTransferBudgetUsd,
  createRng,
  createTransferOffer,
  evaluatePlayerInterest,
  generateStarterWorld,
  respondToTransferOffer,
  startContractNegotiation,
  submitContractOffer,
  withdrawContractNegotiation,
  type ActiveLoan,
  type ContractTermsProposal,
  type PendingTransfer,
  type Player,
  type TransferOffer,
  type WorldSnapshot,
} from '../index.js';

function makeTestWorld(seed = 101): WorldSnapshot {
  const world = generateStarterWorld(seed, 2025);
  world.transferOffers = [];
  world.contractNegotiations = [];
  world.activeLoans = [];
  world.pendingTransfers = [];
  return world;
}

function clonePlayer(base: Player, overrides: Partial<Player> = {}): Player {
  return {
    ...base,
    hidden: { ...base.hidden, ...(overrides.hidden ?? {}) },
    ...overrides,
  };
}

describe('Player Valuation & Fair Weekly Wage', () => {
  const world = makeTestWorld(11);
  const topClub = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
  const basePlayer = world.players.find((p) => p.clubId === topClub.id && p.primaryPosition !== 'GK')!;

  it('scales valuation and fair wage monotonically with CA', () => {
    const lowCa = clonePlayer(basePlayer, {
      age: 25,
      contractExpiry: '2028-06-30',
      transferStatus: 'NONE',
      askingPriceUsd: null,
      releaseClauseUsd: null,
      agreedPlayingTime: 'REGULAR_STARTER',
      hidden: { ...basePlayer.hidden, ca: 105, pa: 110 },
    });
    const highCa = clonePlayer(lowCa, {
      hidden: { ...basePlayer.hidden, ca: 160, pa: 165 },
    });

    const lowVal = calculatePlayerValuation(lowCa, topClub, '2025-07-01');
    const highVal = calculatePlayerValuation(highCa, topClub, '2025-07-01');

    expect(highVal.marketValueUsd).toBeGreaterThan(lowVal.marketValueUsd * 3);
    expect(highVal.askingPriceUsd).toBeGreaterThan(lowVal.askingPriceUsd * 3);
    expect(highVal.minAcceptableUsd).toBeGreaterThan(lowVal.minAcceptableUsd * 3);
    expect(highVal.minAcceptableUsd).toBeLessThanOrEqual(highVal.askingPriceUsd);

    const lowWage = computeFairWeeklyWageUsd(lowCa, topClub.reputation);
    const highWage = computeFairWeeklyWageUsd(highCa, topClub.reputation);
    expect(highWage).toBeGreaterThan(lowWage * 2);
  });

  it('applies PA youth premium so a 20yo is worth strictly more than a 31yo at the same CA', () => {
    const young = clonePlayer(basePlayer, {
      age: 20,
      contractExpiry: '2028-06-30',
      transferStatus: 'NONE',
      askingPriceUsd: null,
      releaseClauseUsd: null,
      agreedPlayingTime: 'REGULAR_STARTER',
      hidden: { ...basePlayer.hidden, ca: 135, pa: 170 },
    });
    const veteran = clonePlayer(young, {
      age: 31,
      hidden: { ...basePlayer.hidden, ca: 135, pa: 135 },
    });
    const youngSamePa = clonePlayer(young, {
      hidden: { ...basePlayer.hidden, ca: 135, pa: 135 },
    });

    const youngVal = calculatePlayerValuation(young, topClub, '2025-07-01');
    const youngSamePaVal = calculatePlayerValuation(youngSamePa, topClub, '2025-07-01');
    const vetVal = calculatePlayerValuation(veteran, topClub, '2025-07-01');

    expect(youngVal.marketValueUsd).toBeGreaterThan(youngSamePaVal.marketValueUsd);
    expect(youngSamePaVal.marketValueUsd).toBeGreaterThan(vetVal.marketValueUsd * 1.5);
  });

  it('applies a sharp valuation drop when contract has <= 6 months remaining', () => {
    const longContract = clonePlayer(basePlayer, {
      age: 25,
      contractExpiry: '2028-06-30',
      transferStatus: 'NONE',
      askingPriceUsd: null,
      releaseClauseUsd: null,
      agreedPlayingTime: 'REGULAR_STARTER',
      hidden: { ...basePlayer.hidden, ca: 145, pa: 150 },
    });
    const expiringSoon = clonePlayer(longContract, {
      contractExpiry: '2025-11-30', // ~5 months from 2025-07-01
    });

    const longVal = calculatePlayerValuation(longContract, topClub, '2025-07-01');
    const shortVal = calculatePlayerValuation(expiringSoon, topClub, '2025-07-01');

    expect(shortVal.marketValueUsd).toBeLessThan(longVal.marketValueUsd * 0.35);
    expect(shortVal.askingPriceUsd).toBeLessThan(longVal.askingPriceUsd * 0.35);
  });

  it('applies TRANSFER_LISTED discount, NOT_FOR_SALE markup, and releaseClauseUsd cap', () => {
    const normal = clonePlayer(basePlayer, {
      age: 24,
      contractExpiry: '2028-06-30',
      transferStatus: 'NONE',
      askingPriceUsd: null,
      releaseClauseUsd: null,
      agreedPlayingTime: 'REGULAR_STARTER',
      hidden: { ...basePlayer.hidden, ca: 150, pa: 158 },
    });
    const listed = clonePlayer(normal, { transferStatus: 'TRANSFER_LISTED' });
    const notForSale = clonePlayer(normal, { transferStatus: 'NOT_FOR_SALE' });

    const normalVal = calculatePlayerValuation(normal, topClub, '2025-07-01');
    const listedVal = calculatePlayerValuation(listed, topClub, '2025-07-01');
    const nfsVal = calculatePlayerValuation(notForSale, topClub, '2025-07-01');

    expect(listedVal.askingPriceUsd).toBeLessThan(normalVal.askingPriceUsd * 0.85);
    expect(nfsVal.askingPriceUsd).toBeGreaterThan(normalVal.askingPriceUsd * 1.15);

    const cappedClause = Math.round((normalVal.marketValueUsd * 0.7) / 100_000) * 100_000;
    const withClause = clonePlayer(notForSale, { releaseClauseUsd: cappedClause });
    const clauseVal = calculatePlayerValuation(withClause, topClub, '2025-07-01');

    expect(clauseVal.askingPriceUsd).toBeLessThanOrEqual(cappedClause);
    expect(clauseVal.minAcceptableUsd).toBeLessThanOrEqual(cappedClause);
  });

  it('returns $0 asking/min price for Free Agents while keeping positive market value', () => {
    const fa = world.players.find((p) => p.clubId === FREE_AGENT_CLUB_ID)!;
    const val = calculatePlayerValuation(fa, undefined, '2025-07-01');
    expect(val.marketValueUsd).toBeGreaterThan(0);
    expect(val.askingPriceUsd).toBe(0);
    expect(val.minAcceptableUsd).toBe(0);
  });
});

describe('Release Clause Trigger & Multi-Round Club Transfer Room', () => {
  it('immediately moves to CONTRACT_STAGE on round 1 when upfrontFeeUsd >= releaseClauseUsd', () => {
    const world = makeTestWorld(22);
    const buyer = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const seller = world.clubs.find((c) => c.id === 'club-eng-t1-02')!;
    buyer.transferBudgetUsd = 150_000_000;

    const target = world.players.find((p) => p.clubId === seller.id && p.primaryPosition !== 'GK')!;
    target.transferStatus = 'NOT_FOR_SALE';
    target.releaseClauseUsd = 25_000_000;

    // Even if seller squad is at the 18-player minimum, triggering release clause MUST succeed.
    const sellerPlayers = world.players.filter((p) => p.clubId === seller.id);
    const keepIds = new Set<string>([target.id]);
    for (const p of sellerPlayers) {
      if (keepIds.size < 18) keepIds.add(p.id);
    }
    world.players = world.players.filter((p) => p.clubId !== seller.id || keepIds.has(p.id));

    const res = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: target.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 25_000_000,
      },
      createRng(501),
    );

    expect(res.error).toBeUndefined();
    expect(res.offer.status).toBe('CONTRACT_STAGE');
    expect(res.offer.round).toBe(1);
    expect(res.offer.negotiationLog.length).toBeGreaterThanOrEqual(1);
  });

  it('handles 80% counter with reduced patience & midpoint counter, then accepts improved counter', () => {
    const world = makeTestWorld(23);
    const buyer = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const seller = world.clubs.find((c) => c.id === 'club-eng-t1-03')!;
    buyer.transferBudgetUsd = 200_000_000;

    const target = world.players.find((p) => p.clubId === seller.id && p.primaryPosition !== 'GK')!;
    target.releaseClauseUsd = null;
    target.transferStatus = 'NONE';
    target.askingPriceUsd = null;

    const val = calculatePlayerValuation(target, seller, world.currentDate);
    const bid80 = Math.round((val.askingPriceUsd * 0.8) / 25_000) * 25_000;

    const r1 = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: target.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: bid80,
      },
      createRng(502),
    );

    expect(r1.error).toBeUndefined();
    expect(r1.offer.status).toBe('COUNTERED');
    expect(r1.offer.patience).toBeLessThan(100);
    expect(r1.offer.patience).toBeGreaterThan(0);
    expect(r1.offer.upfrontFeeUsd).toBeGreaterThan(bid80);
    expect(r1.offer.upfrontFeeUsd).toBeLessThan(val.askingPriceUsd);

    const counterAsk = r1.offer.upfrontFeeUsd;
    const r2 = respondToTransferOffer(
      world,
      r1.offer.id,
      'USER',
      {
        action: 'COUNTER',
        upfrontFeeUsd: counterAsk,
      },
      createRng(503),
    );

    expect(r2.error).toBeUndefined();
    expect(r2.offer.status).toBe('CONTRACT_STAGE');
    expect(r2.offer.round).toBe(2);
  });

  it('walks away immediately on < 55% insulting bid and also after exhausting 5 rounds / 0 patience', () => {
    const world = makeTestWorld(24);
    const buyer = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const seller = world.clubs.find((c) => c.id === 'club-eng-t1-04')!;
    buyer.transferBudgetUsd = 200_000_000;

    const candidates = world.players.filter((p) => p.clubId === seller.id && p.primaryPosition !== 'GK');
    const p1 = candidates[0]!;
    const p2 = candidates[1]!;
    p1.releaseClauseUsd = null;
    p2.releaseClauseUsd = null;

    const val1 = calculatePlayerValuation(p1, seller, world.currentDate);
    const insultingBid = Math.round((val1.askingPriceUsd * 0.4) / 25_000) * 25_000;

    const rInsult = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: p1.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: insultingBid,
      },
      createRng(504),
    );
    expect(rInsult.error).toBeUndefined();
    expect(rInsult.offer.status).toBe('WALKED_AWAY');

    // Exhaust patience / 5 rounds with repeated lowball counters
    const val2 = calculatePlayerValuation(p2, seller, world.currentDate);
    const lowCounter = Math.round((val2.askingPriceUsd * 0.65) / 25_000) * 25_000;
    const rng = createRng(505);

    const start = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: p2.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: lowCounter,
      },
      rng,
    );
    expect(start.offer.status).toBe('COUNTERED');

    let current = start.offer;
    for (let i = 0; i < 6 && current.status === 'COUNTERED'; i++) {
      const next = respondToTransferOffer(
        world,
        current.id,
        'USER',
        {
          action: 'COUNTER',
          upfrontFeeUsd: lowCounter,
        },
        rng,
      );
      current = next.offer;
    }

    expect(current.status).toBe('WALKED_AWAY');
    expect(current.round).toBeLessThanOrEqual(5);
  });

  it('rejects bid when selling would drop AI seller below 18 squad players or below 2 GKs', () => {
    const world = makeTestWorld(25);
    const buyer = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const sellerA = world.clubs.find((c) => c.id === 'club-eng-t1-05')!;
    const sellerB = world.clubs.find((c) => c.id === 'club-eng-t1-06')!;
    buyer.transferBudgetUsd = 200_000_000;

    // Trim sellerA down to exactly 18 players
    const sellerASquad = world.players.filter((p) => p.clubId === sellerA.id);
    const keepA = new Set(sellerASquad.slice(0, 18).map((p) => p.id));
    world.players = world.players.filter((p) => p.clubId !== sellerA.id || keepA.has(p.id));
    const targetOutfield = world.players.find(
      (p) => p.clubId === sellerA.id && p.primaryPosition !== 'GK',
    )!;
    targetOutfield.releaseClauseUsd = null;

    const valA = calculatePlayerValuation(targetOutfield, sellerA, world.currentDate);
    const resA = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: targetOutfield.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: valA.askingPriceUsd * 2,
      },
      createRng(506),
    );
    expect(resA.offer.status).toBe('REJECTED');

    // Trim sellerB to have > 20 players total, but only 2 GKs
    const sellerBGks = world.players.filter(
      (p) => p.clubId === sellerB.id && p.primaryPosition === 'GK',
    );
    const removeExtraGks = new Set(sellerBGks.slice(2).map((p) => p.id));
    world.players = world.players.filter((p) => !removeExtraGks.has(p.id));
    const targetGk = sellerBGks[0]!;
    targetGk.releaseClauseUsd = null;

    const valGk = calculatePlayerValuation(targetGk, sellerB, world.currentDate);
    const resGk = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: targetGk.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: valGk.askingPriceUsd * 2,
      },
      createRng(507),
    );
    expect(resGk.offer.status).toBe('REJECTED');
  });
});

describe('Concurrent Budget Reservation (Review Focus #2)', () => {
  it('sums active outgoing offers + pending deals, blocks double-spend, and releases on withdraw', () => {
    const world = makeTestWorld(30);
    const buyer = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const seller = world.clubs.find((c) => c.id === 'club-eng-t1-02')!;
    buyer.transferBudgetUsd = 40_000_000;

    const targets = world.players.filter((p) => p.clubId === seller.id && p.primaryPosition !== 'GK');
    const p1 = targets[0]!;
    const p2 = targets[1]!;
    p1.releaseClauseUsd = 20_000_000;
    p2.releaseClauseUsd = 25_000_000;

    // Add an existing PENDING transfer worth $10M ($6M fee + $4M installments)
    const pending: PendingTransfer = {
      id: 'pt-existing-1',
      playerId: targets[2]!.id,
      fromClubId: seller.id,
      toClubId: buyer.id,
      transferType: 'PERMANENT',
      effectiveDate: '2026-01-01',
      feeUsd: 6_000_000,
      installmentAmountUsd: 4_000_000,
      installmentMonths: 24,
      bonuses: {},
      sellOnPct: 0,
      contractTerms: null,
      loanTerms: null,
      status: 'PENDING',
    };
    world.pendingTransfers = [pending];

    expect(computeReservedTransferBudgetUsd(buyer.id, world.transferOffers!, world.pendingTransfers!)).toBe(
      10_000_000,
    );

    // Bid 1: $20M release clause -> total reserved becomes $30M ($10M remaining)
    const bid1 = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: p1.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 20_000_000,
      },
      createRng(601),
    );
    expect(bid1.error).toBeUndefined();
    expect(bid1.offer.status).toBe('CONTRACT_STAGE');
    expect(computeReservedTransferBudgetUsd(buyer.id, world.transferOffers!, world.pendingTransfers!)).toBe(
      30_000_000,
    );

    // Bid 2: $25M exceeds remaining $10M -> must fail cleanly without adding to offers
    const offersBefore = world.transferOffers!.length;
    const bid2Fail = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: p2.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 25_000_000,
      },
      createRng(602),
    );
    expect(bid2Fail.error).toBeDefined();
    expect(world.transferOffers!.length).toBe(offersBefore);

    // Withdraw Bid 1 -> reserved drops back to $10M ($30M remaining), so Bid 2 ($25M) now succeeds!
    const withdrawn = respondToTransferOffer(
      world,
      bid1.offer.id,
      'USER',
      { action: 'WITHDRAW' },
      createRng(603),
    );
    expect(withdrawn.error).toBeUndefined();
    expect(withdrawn.offer.status).toBe('WITHDRAWN');
    expect(computeReservedTransferBudgetUsd(buyer.id, world.transferOffers!, world.pendingTransfers!)).toBe(
      10_000_000,
    );

    const bid2Ok = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: p2.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 25_000_000,
      },
      createRng(604),
    );
    expect(bid2Ok.error).toBeUndefined();
    expect(bid2Ok.offer.status).toBe('CONTRACT_STAGE');
    expect(computeReservedTransferBudgetUsd(buyer.id, world.transferOffers!, world.pendingTransfers!)).toBe(
      35_000_000,
    );
  });

  it('includes total season monthlyLoanFeeUsd for active loan offers in reserved transfer budget', () => {
    const loanOffer: TransferOffer = {
      id: 'offer-loan-1',
      fromClubId: 'club-a',
      toClubId: 'club-b',
      playerId: 'p-1',
      offerType: 'LOAN',
      upfrontFeeUsd: 0,
      installments: null,
      bonuses: {},
      sellOnPct: 0,
      loanWageSplitPct: 100,
      monthlyLoanFeeUsd: 100_000,
      optionalBuyFeeUsd: 10_000_000,
      mandatoryBuyFeeUsd: null,
      loanEndDate: '2026-06-30',
      status: 'NEGOTIATING',
      round: 1,
      patience: 90,
      lastActor: 'USER',
      negotiationLog: [],
      expiresDate: '2025-07-08',
      createdDate: '2025-07-01',
    };

    // 12 months * $100,000 = $1,200,000 (optionalBuyFeeUsd is NOT reserved until exercised)
    const reserved = computeReservedTransferBudgetUsd('club-a', [loanOffer], []);
    expect(reserved).toBe(1_200_000);
  });

  it('does not lock up buyer transfer budget on an unaccepted AI seller counter-offer', () => {
    const aiCounterOffer: TransferOffer = {
      id: 'offer-ai-counter-1',
      fromClubId: 'club-buyer',
      toClubId: 'club-seller',
      playerId: 'p-star',
      offerType: 'PERMANENT',
      upfrontFeeUsd: 107_000_000,
      installments: null,
      bonuses: {},
      sellOnPct: 0,
      loanWageSplitPct: null,
      monthlyLoanFeeUsd: null,
      optionalBuyFeeUsd: null,
      mandatoryBuyFeeUsd: null,
      loanEndDate: null,
      status: 'COUNTERED',
      round: 1,
      patience: 75,
      lastActor: 'AI',
      negotiationLog: [],
      expiresDate: '2027-07-08',
      createdDate: '2027-07-01',
    };

    expect(computeReservedTransferBudgetUsd('club-buyer', [aiCounterOffer], [])).toBe(0);
  });
});

describe('Loan Agreement & Optional-Buy Exercise', () => {
  it('preserves parent contract on accepted loan and runs immediate loan playing-time willingness check', () => {
    const world = makeTestWorld(40);
    const parentClub = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const borrowerClub = world.clubs.find((c) => c.id === 'club-eng-t2-01')!;
    borrowerClub.transferBudgetUsd = 20_000_000;

    const youngPlayer = world.players.find(
      (p) => p.clubId === parentClub.id && p.agreedPlayingTime === 'YOUTH_PROSPECT',
    )!;
    youngPlayer.transferStatus = 'LOAN_LISTED';
    const originalWage = youngPlayer.wageWeeklyUsd;
    const originalExpiry = youngPlayer.contractExpiry;

    const acceptedLoan = createTransferOffer(
      world,
      {
        fromClubId: borrowerClub.id,
        playerId: youngPlayer.id,
        offerType: 'LOAN',
        loanWageSplitPct: 100,
        monthlyLoanFeeUsd: 50_000,
        optionalBuyFeeUsd: 5_000_000,
        loanEndDate: '2026-06-30',
        proposedPlayingTime: 'REGULAR_STARTER',
      },
      createRng(701),
    );

    expect(acceptedLoan.error).toBeUndefined();
    expect(acceptedLoan.offer.status).toBe('ACCEPTED');
    expect(acceptedLoan.immediateLoanAccepted).toBe(true);
    // Parent contract is completely untouched
    expect(youngPlayer.wageWeeklyUsd).toBe(originalWage);
    expect(youngPlayer.contractExpiry).toBe(originalExpiry);

    // Now test a loan rejected by player due to poor playing time & big reputation drop
    const starPlayer = world.players.find(
      (p) => p.clubId === parentClub.id && p.agreedPlayingTime === 'STAR_PLAYER',
    )!;
    starPlayer.transferStatus = 'LOAN_LISTED';
    starPlayer.hidden.ca = 172;

    const rejectedByPlayer = createTransferOffer(
      world,
      {
        fromClubId: borrowerClub.id,
        playerId: starPlayer.id,
        offerType: 'LOAN',
        loanWageSplitPct: 100,
        monthlyLoanFeeUsd: 500_000,
        loanEndDate: '2026-06-30',
        proposedPlayingTime: 'FRINGE_PLAYER',
      },
      createRng(702),
    );

    expect(rejectedByPlayer.error).toBeUndefined();
    expect(rejectedByPlayer.immediateLoanAccepted).toBe(false);
    expect(rejectedByPlayer.offer.status).toBe('REJECTED');
  });

  it('opens a TRANSFER ContractNegotiation when exercising an optional buy clause on an active loan', () => {
    const world = makeTestWorld(41);
    const parentClub = world.clubs.find((c) => c.id === 'club-eng-t1-08')!;
    const borrowerClub = world.clubs.find((c) => c.id === 'club-eng-t1-02')!;
    borrowerClub.transferBudgetUsd = 50_000_000;

    const loanedPlayer = world.players.find(
      (p) => p.clubId === parentClub.id && p.primaryPosition !== 'GK',
    )!;
    loanedPlayer.clubId = borrowerClub.id;
    loanedPlayer.loanInfo = {
      parentClubId: parentClub.id,
      startDate: '2025-07-01',
      endDate: '2026-06-30',
      wageSplitPct: 100,
      monthlyFeeUsd: 50_000,
      optionalBuyFeeUsd: 12_000_000,
      mandatoryBuyFeeUsd: null,
      recallable: false,
    };

    const activeLoan: ActiveLoan = {
      id: 'loan-active-1',
      playerId: loanedPlayer.id,
      parentClubId: parentClub.id,
      borrowingClubId: borrowerClub.id,
      startDate: '2025-07-01',
      endDate: '2026-06-30',
      wageSplitPct: 100,
      monthlyFeeUsd: 50_000,
      optionalBuyFeeUsd: 12_000_000,
      mandatoryBuyFeeUsd: null,
      recallable: false,
      preAgreedContract: null,
      status: 'ACTIVE',
    };
    world.activeLoans = [activeLoan];

    const started = startContractNegotiation(
      world,
      {
        playerId: loanedPlayer.id,
        clubId: borrowerClub.id,
        negotiationType: 'TRANSFER',
        linkedLoanId: activeLoan.id,
      },
      createRng(703),
    );

    expect(started.error).toBeUndefined();
    expect(started.negotiation).toBeDefined();
    expect(started.negotiation!.negotiationType).toBe('TRANSFER');
    expect(started.negotiation!.status).toBe('OPEN');
    expect(started.negotiation!.currentDemand.wageWeeklyUsd).toBeGreaterThan(0);
  });
});

describe('Multi-Round Agent Contract Room', () => {
  it('rejects 2nd-division club interest for an 88-rated / elite Tier 1 starter with a clear reason', () => {
    const world = makeTestWorld(50);
    const eliteClub = world.clubs.find((c) => c.id === 'club-esp-t1-01')!;
    const secondDivClub = world.clubs.find((c) => c.id === 'club-eng-t2-18')!;

    const eliteStarter = world.players.find(
      (p) => p.clubId === eliteClub.id && p.agreedPlayingTime === 'STAR_PLAYER',
    )!;
    eliteStarter.hidden.ca = 171; // EA FC 88 overall equivalent on 1..200 scale
    eliteStarter.transferStatus = 'NONE';

    const interest = evaluatePlayerInterest(eliteStarter, secondDivClub, eliteClub, 'STAR_PLAYER');
    expect(interest.interested).toBe(false);
    expect(interest.willingnessScore).toBeLessThan(40);
    expect(interest.reason.length).toBeGreaterThan(10);

    // Attempting to open Bosman talks with this elite starter as a 2nd-division club must return an error
    eliteStarter.contractExpiry = '2025-11-30';
    const startRes = startContractNegotiation(
      world,
      {
        playerId: eliteStarter.id,
        clubId: secondDivClub.id,
        negotiationType: 'BOSMAN',
      },
      createRng(801),
    );
    expect(startRes.negotiation).toBeUndefined();
    expect(startRes.error).toBeDefined();
  });

  it('opens with demand, counters 75-96% utility, and signs >= 97% utility offer', () => {
    const world = makeTestWorld(51);
    const buyer = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const seller = world.clubs.find((c) => c.id === 'club-eng-t1-10')!;
    buyer.transferBudgetUsd = 150_000_000;
    buyer.wageBudgetWeeklyUsd += 500_000;

    const target = world.players.find(
      (p) => p.clubId === seller.id && p.primaryPosition !== 'GK',
    )!;
    target.releaseClauseUsd = 15_000_000;

    const offerRes = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: target.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 15_000_000,
      },
      createRng(802),
    );
    expect(offerRes.offer.status).toBe('CONTRACT_STAGE');

    const started = startContractNegotiation(
      world,
      {
        playerId: target.id,
        clubId: buyer.id,
        negotiationType: 'TRANSFER',
        linkedOfferId: offerRes.offer.id,
      },
      createRng(803),
    );
    expect(started.error).toBeUndefined();
    const neg = started.negotiation!;
    expect(neg.status).toBe('OPEN');
    expect(neg.patience).toBe(100);

    const demand = neg.currentDemand;
    const offer85: ContractTermsProposal = {
      ...demand,
      wageWeeklyUsd: Math.round((demand.wageWeeklyUsd * 0.85) / 500) * 500,
    };

    const r1 = submitContractOffer(world, neg.id, offer85, createRng(804));
    expect(r1.error).toBeUndefined();
    expect(r1.signed).toBe(false);
    expect(r1.negotiation.status).toBe('COUNTERED');
    expect(r1.negotiation.patience).toBeLessThan(100);
    expect(r1.negotiation.currentDemand.wageWeeklyUsd).toBeLessThan(demand.wageWeeklyUsd);
    expect(r1.negotiation.currentDemand.wageWeeklyUsd).toBeGreaterThanOrEqual(offer85.wageWeeklyUsd);

    const updatedDemand = r1.negotiation.currentDemand;
    const offer98: ContractTermsProposal = {
      ...updatedDemand,
      wageWeeklyUsd: Math.round((updatedDemand.wageWeeklyUsd * 0.98) / 500) * 500,
    };
    const r2 = submitContractOffer(world, neg.id, offer98, createRng(805));
    expect(r2.error).toBeUndefined();
    expect(r2.signed).toBe(true);
    expect(r2.negotiation.status).toBe('ACCEPTED');
  });

  it('walks away on insulting (< 70%) contract offer and collapses linked transfer offer cleanly', () => {
    const world = makeTestWorld(52);
    const buyer = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const seller = world.clubs.find((c) => c.id === 'club-eng-t1-11')!;
    buyer.transferBudgetUsd = 150_000_000;
    buyer.wageBudgetWeeklyUsd += 500_000;

    const target = world.players.find(
      (p) => p.clubId === seller.id && p.primaryPosition !== 'GK',
    )!;
    target.releaseClauseUsd = 18_000_000;

    const offerRes = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: target.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 18_000_000,
      },
      createRng(806),
    );
    expect(offerRes.offer.status).toBe('CONTRACT_STAGE');
    expect(computeReservedTransferBudgetUsd(buyer.id, world.transferOffers!, world.pendingTransfers!)).toBe(
      18_000_000,
    );

    const started = startContractNegotiation(
      world,
      {
        playerId: target.id,
        clubId: buyer.id,
        negotiationType: 'TRANSFER',
        linkedOfferId: offerRes.offer.id,
      },
      createRng(807),
    );
    const neg = started.negotiation!;

    const insultingProposal: ContractTermsProposal = {
      ...neg.currentDemand,
      wageWeeklyUsd: Math.max(1_500, Math.round((neg.currentDemand.wageWeeklyUsd * 0.5) / 500) * 500),
      signingBonusUsd: 0,
      appearanceBonusUsd: 0,
      goalBonusUsd: 0,
      cleanSheetBonusUsd: 0,
    };

    const res = submitContractOffer(world, neg.id, insultingProposal, createRng(808));
    expect(res.error).toBeUndefined();
    expect(res.signed).toBe(false);
    expect(res.negotiation.status).toBe('WALKED_AWAY');

    // Linked transfer offer collapsed cleanly & reserved budget released!
    expect(offerRes.offer.status).toBe('WALKED_AWAY');
    expect(computeReservedTransferBudgetUsd(buyer.id, world.transferOffers!, world.pendingTransfers!)).toBe(0);
  });

  it('withdrawContractNegotiation collapses linked offer and releases reserved budget', () => {
    const world = makeTestWorld(53);
    const buyer = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const seller = world.clubs.find((c) => c.id === 'club-eng-t1-12')!;
    buyer.transferBudgetUsd = 100_000_000;

    const target = world.players.find(
      (p) => p.clubId === seller.id && p.primaryPosition !== 'GK',
    )!;
    target.releaseClauseUsd = 12_000_000;

    const offerRes = createTransferOffer(
      world,
      {
        fromClubId: buyer.id,
        playerId: target.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 12_000_000,
      },
      createRng(809),
    );
    const started = startContractNegotiation(
      world,
      {
        playerId: target.id,
        clubId: buyer.id,
        negotiationType: 'TRANSFER',
        linkedOfferId: offerRes.offer.id,
      },
      createRng(810),
    );

    const withdrew = withdrawContractNegotiation(world, started.negotiation!.id);
    expect(withdrew.error).toBeUndefined();
    expect(withdrew.negotiation?.status).toBe('WITHDRAWN');
    expect(withdrew.linkedOffer?.status).toBe('WITHDRAWN');
    expect(computeReservedTransferBudgetUsd(buyer.id, world.transferOffers!, world.pendingTransfers!)).toBe(0);
  });

  it('enforces wage budget cap without burning a round, supports Free Agent & Renewal, incoming AI bids, cooldown, and determinism', () => {
    const worldA = makeTestWorld(60);
    const worldB = makeTestWorld(60);
    const clubA = worldA.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const sellerA = worldA.clubs.find((c) => c.id === 'club-eng-t1-07')!;
    clubA.transferBudgetUsd = 100_000_000;

    // 1. Release clause NOT triggered by installments (must be upfront cash)
    const pClause = worldA.players.find(
      (p) => p.clubId === sellerA.id && p.primaryPosition !== 'GK',
    )!;
    pClause.releaseClauseUsd = 30_000_000;
    pClause.transferStatus = 'NOT_FOR_SALE';
    pClause.hidden.ca = 165;
    const splitBid = createTransferOffer(
      worldA,
      {
        fromClubId: clubA.id,
        playerId: pClause.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 15_000_000,
        installments: { amountUsd: 15_000_000, months: 24 },
      },
      createRng(901),
    );
    expect(splitBid.offer.status).not.toBe('CONTRACT_STAGE');

    // 2. Free Agent contract negotiation + wage cap guardrail
    const fa = worldA.players.find((p) => p.clubId === FREE_AGENT_CLUB_ID)!;
    const faStart = startContractNegotiation(
      worldA,
      {
        playerId: fa.id,
        clubId: clubA.id,
        negotiationType: 'FREE_AGENT',
      },
      createRng(902),
    );
    expect(faStart.error).toBeUndefined();
    const faNeg = faStart.negotiation!;
    const origBudget = clubA.wageBudgetWeeklyUsd;
    clubA.wageBudgetWeeklyUsd = 1_000; // artificially tight wage budget
    const blockedWage = submitContractOffer(worldA, faNeg.id, faNeg.currentDemand, createRng(903));
    expect(blockedWage.error).toBeDefined();
    expect(blockedWage.signed).toBe(false);
    expect(faNeg.status).toBe('OPEN');
    expect(faNeg.patience).toBe(100);

    clubA.wageBudgetWeeklyUsd = origBudget + 500_000;
    const signedFa = submitContractOffer(worldA, faNeg.id, faNeg.currentDemand, createRng(903));
    expect(signedFa.error).toBeUndefined();
    expect(signedFa.signed).toBe(true);
    expect(signedFa.negotiation.status).toBe('ACCEPTED');

    // 3. Incoming AI bid multi-round negotiation -> user counters -> AI counters -> user accepts -> ACCEPTED
    const aiBuyer = worldA.clubs.find((c) => c.id === 'club-eng-t1-02')!;
    aiBuyer.transferBudgetUsd = 200_000_000;
    const userPlayer = worldA.players.find(
      (p) => p.clubId === clubA.id && p.primaryPosition !== 'GK',
    )!;
    const userVal = calculatePlayerValuation(userPlayer, clubA, worldA.currentDate);
    const incoming = createTransferOffer(
      worldA,
      {
        fromClubId: aiBuyer.id,
        playerId: userPlayer.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: Math.round((userVal.askingPriceUsd * 0.9) / 25_000) * 25_000,
        actor: 'AI',
      },
      createRng(904),
    );
    expect(incoming.offer.status).toBe('NEGOTIATING');
    const userCounter = respondToTransferOffer(
      worldA,
      incoming.offer.id,
      'USER',
      {
        action: 'COUNTER',
        upfrontFeeUsd: Math.round((userVal.askingPriceUsd * 1.25) / 25_000) * 25_000,
      },
      createRng(905),
    );
    expect(userCounter.offer.status).toBe('COUNTERED');
    const userAccept = respondToTransferOffer(
      worldA,
      incoming.offer.id,
      'USER',
      { action: 'ACCEPT' },
      createRng(906),
    );
    expect(userAccept.offer.status).toBe('ACCEPTED');

    // 4. 14-day walk-away cooldown
    const cooldownTarget = worldA.players.find(
      (p) => p.clubId === sellerA.id && p.id !== pClause.id && p.primaryPosition !== 'GK',
    )!;
    cooldownTarget.releaseClauseUsd = null;
    const cdVal = calculatePlayerValuation(cooldownTarget, sellerA, worldA.currentDate);
    const walked = createTransferOffer(
      worldA,
      {
        fromClubId: clubA.id,
        playerId: cooldownTarget.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: Math.round((cdVal.askingPriceUsd * 0.3) / 25_000) * 25_000,
      },
      createRng(907),
    );
    expect(walked.offer.status).toBe('WALKED_AWAY');
    const retryTooSoon = createTransferOffer(
      worldA,
      {
        fromClubId: clubA.id,
        playerId: cooldownTarget.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: cdVal.askingPriceUsd,
      },
      createRng(908),
    );
    expect(retryTooSoon.error).toBeDefined();

    // 5. Determinism across identical worlds and seeds
    const clubB = worldB.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const sellerB = worldB.clubs.find((c) => c.id === 'club-eng-t1-07')!;
    clubB.transferBudgetUsd = 100_000_000;
    const pClauseB = worldB.players.find(
      (p) => p.clubId === sellerB.id && p.primaryPosition !== 'GK',
    )!;
    pClauseB.releaseClauseUsd = 30_000_000;
    pClauseB.transferStatus = 'NOT_FOR_SALE';
    pClauseB.hidden.ca = 165;
    const splitBidB = createTransferOffer(
      worldB,
      {
        fromClubId: clubB.id,
        playerId: pClauseB.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 15_000_000,
        installments: { amountUsd: 15_000_000, months: 24 },
      },
      createRng(901),
    );
    expect(splitBidB.offer).toEqual(splitBid.offer);
  });

  it('Fix Round 1 (Finding 1): handles incoming AI loan counters and installment-bearing permanent counters within buyer budget', () => {
    const world = makeTestWorld(70);
    const userClub = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const aiClub = world.clubs.find((c) => c.id === 'club-eng-t1-02')!;
    userClub.transferBudgetUsd = 100_000_000;
    aiClub.transferBudgetUsd = 50_000_000;

    // 1A: Incoming AI LOAN counter — outrageous ask must walk away (not auto-accept)
    const userYoung = world.players.find(
      (p) => p.clubId === userClub.id && p.agreedPlayingTime === 'YOUTH_PROSPECT',
    )!;
    userYoung.transferStatus = 'LOAN_LISTED';
    const incomingLoan = createTransferOffer(
      world,
      {
        fromClubId: aiClub.id,
        playerId: userYoung.id,
        offerType: 'LOAN',
        loanWageSplitPct: 50,
        monthlyLoanFeeUsd: 0,
        loanEndDate: '2026-06-30',
        actor: 'AI',
      },
      createRng(1001),
    );
    expect(incomingLoan.error).toBeUndefined();

    const crazyLoanCounter = respondToTransferOffer(
      world,
      incomingLoan.offer.id,
      'USER',
      {
        action: 'COUNTER',
        loanWageSplitPct: 100,
        monthlyLoanFeeUsd: 2_000_000,
      },
      createRng(1002),
    );
    expect(crazyLoanCounter.offer.status).toBe('WALKED_AWAY');
    expect(crazyLoanCounter.offer.loanWageSplitPct).toBe(100);
    expect(crazyLoanCounter.offer.monthlyLoanFeeUsd).toBe(2_000_000);

    // 1A (cont): Reasonable incoming AI LOAN counter updates terms & runs player willingness check
    const userYoung2 = world.players.find(
      (p) => p.clubId === userClub.id && p.id !== userYoung.id && p.primaryPosition !== 'GK',
    )!;
    userYoung2.transferStatus = 'LOAN_LISTED';
    const incomingLoan2 = createTransferOffer(
      world,
      {
        fromClubId: aiClub.id,
        playerId: userYoung2.id,
        offerType: 'LOAN',
        loanWageSplitPct: 50,
        monthlyLoanFeeUsd: 0,
        loanEndDate: '2026-06-30',
        actor: 'AI',
      },
      createRng(1003),
    );
    const fairLoanCounter = respondToTransferOffer(
      world,
      incomingLoan2.offer.id,
      'USER',
      {
        action: 'COUNTER',
        loanWageSplitPct: 60,
        monthlyLoanFeeUsd: 0,
        proposedPlayingTime: 'REGULAR_STARTER',
      },
      createRng(1004),
    );
    expect(fairLoanCounter.offer.loanWageSplitPct).toBe(60);
    expect(fairLoanCounter.immediateLoanAccepted).toBe(true);
    expect(fairLoanCounter.offer.status).toBe('ACCEPTED');

    // 1B: Incoming AI PERMANENT counter with installments stays <= seller ask and <= aiAvailable
    const userStarter = world.players.find(
      (p) =>
        p.clubId === userClub.id &&
        p.id !== userYoung.id &&
        p.id !== userYoung2.id &&
        p.primaryPosition !== 'GK',
    )!;
    const starterVal = calculatePlayerValuation(userStarter, userClub, world.currentDate);
    const sellerAskUpfront = Math.round((starterVal.askingPriceUsd * 0.75) / 25_000) * 25_000;
    const sellerAskInst = Math.round((starterVal.askingPriceUsd * 0.5) / 25_000) * 25_000;
    const sellerAskTotal = sellerAskUpfront + sellerAskInst;
    aiClub.transferBudgetUsd = Math.round((sellerAskTotal * 0.92) / 25_000) * 25_000;

    const incomingPerm = createTransferOffer(
      world,
      {
        fromClubId: aiClub.id,
        playerId: userStarter.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: Math.round((starterVal.askingPriceUsd * 0.5) / 25_000) * 25_000,
        installments: { amountUsd: sellerAskInst, months: 24 },
        actor: 'AI',
      },
      createRng(1005),
    );
    const permCounter = respondToTransferOffer(
      world,
      incomingPerm.offer.id,
      'USER',
      {
        action: 'COUNTER',
        upfrontFeeUsd: sellerAskUpfront,
        installments: { amountUsd: sellerAskInst, months: 24 },
      },
      createRng(1006),
    );
    expect(permCounter.offer.status).toBe('COUNTERED');
    const aiCounterTotal =
      permCounter.offer.upfrontFeeUsd + (permCounter.offer.installments?.amountUsd ?? 0);
    expect(aiCounterTotal).toBeLessThanOrEqual(sellerAskTotal);
    expect(aiCounterTotal).toBeLessThanOrEqual(aiClub.transferBudgetUsd);

    // Accepting the AI buyer's counter MUST pass budget verification cleanly
    const permAccepted = respondToTransferOffer(
      world,
      incomingPerm.offer.id,
      'USER',
      { action: 'ACCEPT' },
      createRng(1007),
    );
    expect(permAccepted.error).toBeUndefined();
    expect(permAccepted.offer.status).toBe('ACCEPTED');
  });

  it('Fix Round 1 (Finding 2): attributes REJECT to the right club and only penalizes morale on incoming big-club bids', () => {
    const world = makeTestWorld(71);
    const bigClub = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const smallerClub = world.clubs.find((c) => c.id === 'club-eng-t1-15')!;
    bigClub.transferBudgetUsd = 100_000_000;

    // Outgoing user bid countered by AI seller -> user REJECT logs buyerClub and does NOT drop AI player's morale
    const aiPlayer = world.players.find(
      (p) => p.clubId === smallerClub.id && p.primaryPosition !== 'GK',
    )!;
    aiPlayer.releaseClauseUsd = null;
    aiPlayer.morale = 80;
    const val = calculatePlayerValuation(aiPlayer, smallerClub, world.currentDate);
    const outgoing = createTransferOffer(
      world,
      {
        fromClubId: bigClub.id,
        playerId: aiPlayer.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: Math.round((val.askingPriceUsd * 0.8) / 25_000) * 25_000,
      },
      createRng(1008),
    );
    expect(outgoing.offer.status).toBe('COUNTERED');

    const userRejectsOutgoing = respondToTransferOffer(
      world,
      outgoing.offer.id,
      'USER',
      { action: 'REJECT' },
      createRng(1009),
    );
    expect(userRejectsOutgoing.offer.status).toBe('REJECTED');
    expect(aiPlayer.morale).toBe(80);
    const outLog =
      userRejectsOutgoing.offer.negotiationLog[userRejectsOutgoing.offer.negotiationLog.length - 1]!;
    expect(outLog.summary).toContain(bigClub.name);
    expect(outLog.summary).not.toContain(smallerClub.name);

    // Incoming AI big-club bid for user (smallerClub) player -> user REJECT logs smallerClub and drops morale
    const userOwnPlayer = world.players.find(
      (p) => p.clubId === smallerClub.id && p.id !== aiPlayer.id && p.primaryPosition !== 'GK',
    )!;
    userOwnPlayer.morale = 80;
    const incomingBigBid = createTransferOffer(
      world,
      {
        fromClubId: bigClub.id,
        playerId: userOwnPlayer.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 5_000_000,
        actor: 'AI',
      },
      createRng(1010),
    );
    const userRejectsIncoming = respondToTransferOffer(
      world,
      incomingBigBid.offer.id,
      'USER',
      { action: 'REJECT' },
      createRng(1011),
    );
    expect(userRejectsIncoming.offer.status).toBe('REJECTED');
    expect(userOwnPlayer.morale).toBeLessThan(80);
    const inLog =
      userRejectsIncoming.offer.negotiationLog[userRejectsIncoming.offer.negotiationLog.length - 1]!;
    expect(inLog.summary).toContain(smallerClub.name);
  });

  it('Fix Round 1 (Finding 3): optional-buy loan negotiation avoids wage double-counting and reserves optionalBuyFeeUsd against signingBonusUsd', () => {
    const world = makeTestWorld(72);
    const userClub = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const parentClub = world.clubs.find((c) => c.id === 'club-eng-t1-15')!;

    const loanedIn = world.players.find(
      (p) => p.clubId === parentClub.id && p.primaryPosition !== 'GK',
    )!;
    loanedIn.clubId = userClub.id;
    loanedIn.wageWeeklyUsd = 40_000;
    loanedIn.loanInfo = {
      parentClubId: parentClub.id,
      startDate: '2025-07-01',
      endDate: '2026-06-30',
      wageSplitPct: 100,
      monthlyFeeUsd: 0,
      optionalBuyFeeUsd: 10_000_000,
      mandatoryBuyFeeUsd: null,
      recallable: false,
    };
    const buyoutLoan: ActiveLoan = {
      id: 'loan-buyout-fix',
      playerId: loanedIn.id,
      parentClubId: parentClub.id,
      borrowingClubId: userClub.id,
      startDate: '2025-07-01',
      endDate: '2026-06-30',
      wageSplitPct: 100,
      monthlyFeeUsd: 0,
      optionalBuyFeeUsd: 10_000_000,
      mandatoryBuyFeeUsd: null,
      recallable: false,
      preAgreedContract: null,
      status: 'ACTIVE',
    };
    world.activeLoans = [buyoutLoan];
    userClub.transferBudgetUsd = 10_500_000; // $10M buyout + $500k left for signing bonus

    const currentSquadStaffWages =
      world.players
        .filter((p) => p.clubId === userClub.id)
        .reduce((s, p) => s + p.wageWeeklyUsd, 0) +
      world.staff
        .filter((s) => s.clubId === userClub.id)
        .reduce((s, st) => s + st.wageWeeklyUsd, 0);
    // Only $15k headroom above current spend (which already includes loanedIn's $40k/wk)
    userClub.wageBudgetWeeklyUsd = currentSquadStaffWages + 15_000;

    const buyoutStart = startContractNegotiation(
      world,
      {
        playerId: loanedIn.id,
        clubId: userClub.id,
        negotiationType: 'TRANSFER',
        linkedLoanId: buyoutLoan.id,
      },
      createRng(1012),
    );
    expect(buyoutStart.error).toBeUndefined();
    const buyoutNeg = buyoutStart.negotiation!;

    // $10M optionalBuyFeeUsd + $1M signingBonusUsd = $11M > $10.5M budget -> MUST fail cleanly
    const overSigning = submitContractOffer(
      world,
      buyoutNeg.id,
      {
        ...buyoutNeg.currentDemand,
        wageWeeklyUsd: 45_000,
        signingBonusUsd: 1_000_000,
      },
      createRng(1013),
    );
    expect(overSigning.error).toBeDefined();
    expect(overSigning.signed).toBe(false);

    // Wage $45k (+$5k delta <= $15k headroom) and $200k signing bonus ($10.2M <= $10.5M) -> passes gates!
    const validBuyoutOffer = submitContractOffer(
      world,
      buyoutNeg.id,
      {
        ...buyoutNeg.currentDemand,
        wageWeeklyUsd: 45_000,
        signingBonusUsd: 200_000,
      },
      createRng(1014),
    );
    expect(validBuyoutOffer.error).toBeUndefined();
  });

  it('Fix Round 1 (Finding 4): blocks duplicate active offers, duplicate active contract negotiations, and bids on PENDING transfers', () => {
    const world = makeTestWorld(73);
    const userClub = world.clubs.find((c) => c.id === 'club-eng-t1-01')!;
    const aiClub = world.clubs.find((c) => c.id === 'club-eng-t1-02')!;
    const lowerClub = world.clubs.find((c) => c.id === 'club-eng-t1-15')!;
    userClub.transferBudgetUsd = 50_000_000;

    const targets = world.players.filter(
      (p) => p.clubId === lowerClub.id && p.primaryPosition !== 'GK',
    );
    const dupTarget = targets[0]!;
    const pendingTarget = targets[1]!;
    dupTarget.releaseClauseUsd = 3_000_000;

    const firstOffer = createTransferOffer(
      world,
      {
        fromClubId: userClub.id,
        playerId: dupTarget.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 3_000_000,
      },
      createRng(1015),
    );
    expect(firstOffer.error).toBeUndefined();
    expect(firstOffer.offer.status).toBe('CONTRACT_STAGE');

    // Duplicate concurrent offer from same club for same player -> blocked
    const duplicateOffer = createTransferOffer(
      world,
      {
        fromClubId: userClub.id,
        playerId: dupTarget.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 3_000_000,
      },
      createRng(1016),
    );
    expect(duplicateOffer.error).toBeDefined();

    // First contract negotiation succeeds; duplicate for same (clubId, playerId) / linkedOfferId -> blocked
    const firstNeg = startContractNegotiation(
      world,
      {
        playerId: dupTarget.id,
        clubId: userClub.id,
        negotiationType: 'TRANSFER',
        linkedOfferId: firstOffer.offer.id,
      },
      createRng(1017),
    );
    expect(firstNeg.error).toBeUndefined();

    const dupNeg = startContractNegotiation(
      world,
      {
        playerId: dupTarget.id,
        clubId: userClub.id,
        negotiationType: 'TRANSFER',
        linkedOfferId: firstOffer.offer.id,
      },
      createRng(1018),
    );
    expect(dupNeg.negotiation).toBeUndefined();
    expect(dupNeg.error).toBeDefined();

    // Bidding on a player who already has a PENDING PendingTransfer -> blocked
    world.pendingTransfers = [
      {
        id: 'pt-block-1',
        playerId: pendingTarget.id,
        fromClubId: lowerClub.id,
        toClubId: aiClub.id,
        transferType: 'PERMANENT',
        effectiveDate: '2026-01-01',
        feeUsd: 5_000_000,
        installmentAmountUsd: 0,
        installmentMonths: 0,
        bonuses: {},
        sellOnPct: 0,
        contractTerms: null,
        loanTerms: null,
        status: 'PENDING',
      },
    ];
    const bidOnPending = createTransferOffer(
      world,
      {
        fromClubId: userClub.id,
        playerId: pendingTarget.id,
        offerType: 'PERMANENT',
        upfrontFeeUsd: 10_000_000,
      },
      createRng(1019),
    );
    expect(bidOnPending.error).toBeDefined();
  });
});
