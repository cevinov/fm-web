import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  FREE_AGENT_CLUB_ID,
  calculatePlayerValuation,
  computeFfpStatus,
  executeLoanActivation,
} from '@fm-web/engine';
import { buildApp } from '../app.js';
import { closeSaveDbHandles, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';

function extractCookiePair(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  expect(first).toBeTruthy();
  return first!.split(';')[0];
}

async function setupAuthedSave(
  tmpDir: string,
  clubSlotKey = 'eng-t1-01',
  seed = 101,
) {
  const app = await buildApp({ port: 0, dataDir: tmpDir });
  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { username: 'manager', password: 'strong-password-123' },
  });
  expect(setup.statusCode).toBe(201);
  const cookie = extractCookiePair(setup.headers['set-cookie']);

  const created = await app.inject({
    method: 'POST',
    url: '/api/saves',
    headers: { cookie },
    payload: {
      name: 'M2 Career',
      managerName: 'Alex Fergus',
      clubSlotKey,
      seed,
    },
  });
  expect(created.statusCode).toBe(201);
  const { saveId, save } = created.json();
  return { app, cookie, saveId: saveId as string, userClubId: save.userClubId as string };
}

describe('Milestone 2 REST API: Transfers, Contracts, Shortlist, Finances & Manager Takeover', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-m2-api-'));
  });

  afterEach(() => {
    closeSaveDbHandles();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. rejects unauthenticated requests with 401 and traversal saveIds with 400', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    try {
      const endpoints: Array<{ method: 'GET' | 'POST' | 'PUT' | 'DELETE'; url: string }> = [
        { method: 'GET', url: '/api/saves/save-abc123/transfers/search' },
        { method: 'GET', url: '/api/saves/save-abc123/transfers/hub' },
        { method: 'POST', url: '/api/saves/save-abc123/transfers/offers' },
        { method: 'POST', url: '/api/saves/save-abc123/transfers/offers/off-1/respond' },
        { method: 'PUT', url: '/api/saves/save-abc123/transfers/players/p-1/status' },
        { method: 'POST', url: '/api/saves/save-abc123/transfers/loans/l-1/exercise-buy' },
        { method: 'POST', url: '/api/saves/save-abc123/transfers/loans/l-1/recall' },
        { method: 'POST', url: '/api/saves/save-abc123/transfers/shortlist/p-1' },
        { method: 'DELETE', url: '/api/saves/save-abc123/transfers/shortlist/p-1' },
        { method: 'POST', url: '/api/saves/save-abc123/contracts/start' },
        { method: 'POST', url: '/api/saves/save-abc123/contracts/neg-1/offer' },
        { method: 'POST', url: '/api/saves/save-abc123/contracts/neg-1/withdraw' },
        { method: 'GET', url: '/api/saves/save-abc123/finances' },
        { method: 'PUT', url: '/api/saves/save-abc123/finances/budget-split' },
        { method: 'POST', url: '/api/saves/save-abc123/manager/take-job' },
      ];

      for (const ep of endpoints) {
        const res = await app.inject({ method: ep.method, url: ep.url });
        expect(res.statusCode, `${ep.method} ${ep.url} should be 401`).toBe(401);
      }

      // Authenticate, then verify traversal saveId returns 400
      const setup = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'boss', password: 'strong-password-123' },
      });
      const cookie = extractCookiePair(setup.headers['set-cookie']);

      for (const ep of [
        { method: 'GET' as const, url: '/api/saves/..%2Fevil/transfers/hub' },
        { method: 'POST' as const, url: '/api/saves/bad..id/transfers/offers' },
        { method: 'GET' as const, url: '/api/saves/..%2Fmeta/finances' },
        { method: 'POST' as const, url: '/api/saves/bad!id/contracts/start' },
        { method: 'POST' as const, url: '/api/saves/..%2Fhack/manager/take-job' },
      ]) {
        const res = await app.inject({
          method: ep.method,
          url: ep.url,
          headers: { cookie },
          payload: ep.method === 'POST' ? {} : undefined,
        });
        expect(res.statusCode, `${ep.method} ${ep.url} should be 400`).toBe(400);
      }
    } finally {
      await app.close();
    }
  });

  it('2. executes full transfer lifecycle: search -> bid (countered) -> improved counter (CONTRACT_STAGE) -> Agent Contract Room -> signed & persisted', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, 'eng-t1-01', 202);
    try {
      // Ensure user club has ample budget & pick a realistic target from another club with >= 20 squad players
      const world = loadWorldSnapshot(tmpDir, saveId);
      const userClub = world.clubs.find((c) => c.id === userClubId)!;
      userClub.transferBudgetUsd = 150_000_000;
      userClub.balanceUsd = 200_000_000;
      userClub.wageBudgetWeeklyUsd = 5_000_000;

      // Pick an outfield player at a smaller club so player interest is guaranteed and seller has >= 19 players
      const squadSizes = new Map<string, number>();
      for (const p of world.players) {
        squadSizes.set(p.clubId, (squadSizes.get(p.clubId) ?? 0) + 1);
      }
      const targetClub = world.clubs.find(
        (c) =>
          c.id !== userClubId &&
          !c.isOuterWorld &&
          c.reputation < userClub.reputation - 500 &&
          (squadSizes.get(c.id) ?? 0) >= 20,
      )!;
      expect(targetClub).toBeTruthy();

      const targetPlayer = world.players.find(
        (p) =>
          p.clubId === targetClub.id &&
          p.primaryPosition !== 'GK' &&
          !p.loanInfo &&
          !p.releaseClauseUsd,
      )!;
      expect(targetPlayer).toBeTruthy();
      const val = calculatePlayerValuation(targetPlayer, targetClub, world.currentDate);
      persistWorldChanges(tmpDir, saveId, world);

      // 2a. Search players
      const searchRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/transfers/search?q=${encodeURIComponent(targetPlayer.shortName)}&position=${targetPlayer.primaryPosition}`,
        headers: { cookie },
      });
      expect(searchRes.statusCode).toBe(200);
      const searchData = searchRes.json();
      expect(searchData.players.some((p: { id: string }) => p.id === targetPlayer.id)).toBe(true);

      // 2b. Submit initial bid at ~80% of askingPrice so AI club counters
      const lowConstructiveBid = Math.round((val.askingPriceUsd * 0.8) / 25_000) * 25_000;
      const offerRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/offers`,
        headers: { cookie },
        payload: {
          playerId: targetPlayer.id,
          offerType: 'PERMANENT',
          upfrontFeeUsd: lowConstructiveBid,
        },
      });
      expect(offerRes.statusCode).toBe(201);
      const offer1 = offerRes.json().offer;
      expect(offer1.status).toBe('COUNTERED');
      expect(offer1.upfrontFeeUsd).toBeGreaterThan(lowConstructiveBid);

      // 2c. Submit improved counter matching AI's asking price -> CONTRACT_STAGE
      const counterFee = Math.max(offer1.upfrontFeeUsd, offer1.askingPriceUsd ?? val.askingPriceUsd);
      const respondRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/offers/${offer1.id}/respond`,
        headers: { cookie },
        payload: {
          action: 'COUNTER',
          upfrontFeeUsd: counterFee,
        },
      });
      expect(respondRes.statusCode).toBe(200);
      const offer2 = respondRes.json().offer;
      expect(offer2.status).toBe('CONTRACT_STAGE');

      // 2d. Start Agent Contract Room
      const startContractRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/start`,
        headers: { cookie },
        payload: {
          playerId: targetPlayer.id,
          negotiationType: 'TRANSFER',
          linkedOfferId: offer1.id,
        },
      });
      expect(startContractRes.statusCode).toBe(201);
      const neg = startContractRes.json().negotiation;
      expect(neg.status).toBe('OPEN');
      expect(neg.currentDemand.wageWeeklyUsd).toBeGreaterThan(0);

      // 2e. Submit acceptable contract meeting agent demand
      const signRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/${neg.id}/offer`,
        headers: { cookie },
        payload: neg.currentDemand,
      });
      expect(signRes.statusCode).toBe(200);
      const signJson = signRes.json();
      expect(signJson.signed).toBe(true);
      expect(signJson.negotiation.status).toBe('COMPLETED');

      // Verify persistence in SQLite snapshot: player moved, budgets deducted, transfer_history & finance_ledger populated
      const after = loadWorldSnapshot(tmpDir, saveId);
      const movedPlayer = after.players.find((p) => p.id === targetPlayer.id)!;
      expect(movedPlayer.clubId).toBe(userClubId);
      expect(movedPlayer.wageWeeklyUsd).toBe(neg.currentDemand.wageWeeklyUsd);

      const updatedBuyer = after.clubs.find((c) => c.id === userClubId)!;
      expect(updatedBuyer.transferBudgetUsd).toBeLessThan(150_000_000);
      expect(updatedBuyer.balanceUsd).toBeLessThan(200_000_000);

      const finalOffer = (after.transferOffers ?? []).find((o) => o.id === offer1.id)!;
      expect(finalOffer.status).toBe('COMPLETED');

      expect(
        (after.transferHistory ?? []).some(
          (th) => th.playerId === targetPlayer.id && th.toClubId === userClubId,
        ),
      ).toBe(true);
      expect(
        (after.financeLedger ?? []).some(
          (fl) => fl.clubId === userClubId && fl.category === 'TRANSFER_IN' && fl.amountUsd < 0,
        ),
      ).toBe(true);

      // Verify hub endpoint reflects history & transferWindow
      const hubRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/transfers/hub`,
        headers: { cookie },
      });
      expect(hubRes.statusCode).toBe(200);
      expect(hubRes.json().transferWindow.isOpen).toBe(true);
      expect(
        hubRes.json().transferHistory.some((h: { playerId: string }) => h.playerId === targetPlayer.id),
      ).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('3. supports Free Agent signing, Bosman pre-contract, Shortlist add/remove, and Loan recall during open window', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, 'eng-t1-01', 303);
    try {
      const world = loadWorldSnapshot(tmpDir, saveId);
      const userClub = world.clubs.find((c) => c.id === userClubId)!;
      userClub.transferBudgetUsd = 50_000_000;
      userClub.wageBudgetWeeklyUsd = 5_000_000;

      // Pick a Free Agent
      const freeAgent = world.players.find((p) => p.clubId === FREE_AGENT_CLUB_ID)!;
      expect(freeAgent).toBeTruthy();

      // Prepare a Bosman-eligible player at a non-rival club (set currentDate to Jan 10, 2026 & expiry 2026-06-30)
      world.currentDate = '2026-01-10';
      const rivalSet = new Set(userClub.rivalClubIds ?? []);
      const bosmanClub = world.clubs.find(
        (c) =>
          c.id !== userClubId &&
          !c.isOuterWorld &&
          !rivalSet.has(c.id) &&
          c.reputation < userClub.reputation - 300,
      )!;
      const bosmanTarget = world.players.find(
        (p) => p.clubId === bosmanClub.id && !p.loanInfo,
      )!;
      bosmanTarget.contractExpiry = '2026-06-30';

      // Prepare a loaned-out user player (recallable during open Winter window Jan 10)
      const borrowerClub = world.clubs.find((c) => c.id !== userClubId && !c.isOuterWorld)!;
      const ownPlayer = world.players.find(
        (p) => p.clubId === userClubId && p.primaryPosition !== 'GK',
      )!;
      const loanActivation = executeLoanActivation(world, {
        playerId: ownPlayer.id,
        borrowingClubId: borrowerClub.id,
        parentClubId: userClubId,
        startDate: '2025-08-01',
        endDate: '2026-06-30',
        wageSplitPct: 80,
        monthlyFeeUsd: 0,
        recallable: true,
        forceImmediate: true,
      });
      persistWorldChanges(tmpDir, saveId, world);

      // 3a. Shortlist add & remove
      const slAdd = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/shortlist/${bosmanTarget.id}`,
        headers: { cookie },
      });
      expect(slAdd.statusCode).toBe(201);
      expect(slAdd.json().shortlistCount).toBe(1);

      const hubWithSl = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/transfers/hub`,
        headers: { cookie },
      });
      expect(hubWithSl.json().shortlist).toHaveLength(1);
      expect(hubWithSl.json().shortlist[0].playerId).toBe(bosmanTarget.id);

      const slDel = await app.inject({
        method: 'DELETE',
        url: `/api/saves/${saveId}/transfers/shortlist/${bosmanTarget.id}`,
        headers: { cookie },
      });
      expect(slDel.statusCode).toBe(200);
      expect(slDel.json().shortlistCount).toBe(0);

      // 3b. Free Agent signing (immediate)
      const faStart = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/start`,
        headers: { cookie },
        payload: { playerId: freeAgent.id, negotiationType: 'FREE_AGENT' },
      });
      expect(faStart.statusCode).toBe(201);
      const faNeg = faStart.json().negotiation;

      const faSign = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/${faNeg.id}/offer`,
        headers: { cookie },
        payload: faNeg.currentDemand,
      });
      expect(faSign.statusCode).toBe(200);
      expect(faSign.json().signed).toBe(true);

      const afterFa = loadWorldSnapshot(tmpDir, saveId);
      expect(afterFa.players.find((p) => p.id === freeAgent.id)!.clubId).toBe(userClubId);

      // 3c. Bosman pre-contract (queues PendingTransfer for 2026-07-01, player stays at current club until then)
      const bosStart = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/start`,
        headers: { cookie },
        payload: { playerId: bosmanTarget.id, negotiationType: 'BOSMAN' },
      });
      expect(bosStart.statusCode).toBe(201);
      const bosNeg = bosStart.json().negotiation;

      const bosSign = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/${bosNeg.id}/offer`,
        headers: { cookie },
        payload: bosNeg.currentDemand,
      });
      expect(bosSign.statusCode).toBe(200);
      expect(bosSign.json().signed).toBe(true);
      expect(bosSign.json().pendingTransfer).toBeTruthy();
      expect(bosSign.json().pendingTransfer.transferType).toBe('BOSMAN');
      expect(bosSign.json().pendingTransfer.effectiveDate).toBe('2026-07-01');

      // 3d. Loan recall during open Winter window (Jan 10)
      const recallRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/loans/${loanActivation.loan.id}/recall`,
        headers: { cookie },
      });
      expect(recallRes.statusCode).toBe(200);
      expect(recallRes.json().ok).toBe(true);

      const afterRecall = loadWorldSnapshot(tmpDir, saveId);
      const recalledPlayer = afterRecall.players.find((p) => p.id === ownPlayer.id)!;
      expect(recalledPlayer.clubId).toBe(userClubId);
      expect(recalledPlayer.loanInfo).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('4. enforces budget slider committed-wage and reserved-transfer guardrails', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, 'eng-t1-01', 404);
    try {
      const finBeforeRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/finances`,
        headers: { cookie },
      });
      expect(finBeforeRes.statusCode).toBe(200);
      const finBefore = finBeforeRes.json();
      expect(finBefore.totalBudgetPoolUsd).toBeGreaterThan(0);
      expect(finBefore.managerPerformance).toBeTruthy();

      // Add a PENDING transfer reserving $5,000,000 so minTransferBudgetUsd is non-zero
      const world = loadWorldSnapshot(tmpDir, saveId);
      const userClub = world.clubs.find((c) => c.id === userClubId)!;
      userClub.transferBudgetUsd = 20_000_000;
      userClub.wageBudgetWeeklyUsd = finBefore.committedWeeklyWagesUsd + 200_000;
      world.pendingTransfers = [
        ...(world.pendingTransfers ?? []),
        {
          id: 'pt-reserve-test',
          playerId: 'p-dummy',
          fromClubId: 'club-other',
          toClubId: userClubId,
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
      persistWorldChanges(tmpDir, saveId, world);

      const finMid = (
        await app.inject({
          method: 'GET',
          url: `/api/saves/${saveId}/finances`,
          headers: { cookie },
        })
      ).json();
      expect(finMid.reservedTransferBudgetUsd).toBe(5_000_000);

      // 4a. Violation: attempt to slide transferBudget BELOW reserved $5M -> 400
      const belowReservedRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/finances/budget-split`,
        headers: { cookie },
        payload: { transferBudgetUsd: 2_000_000 },
      });
      expect(belowReservedRes.statusCode).toBe(400);

      // 4b. Violation: attempt to slide transferBudget so high that wageBudget < committedWeeklyWages -> 400
      const belowWagesRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/finances/budget-split`,
        headers: { cookie },
        payload: { transferBudgetUsd: finMid.totalBudgetPoolUsd },
      });
      expect(belowWagesRes.statusCode).toBe(400);

      // 4c. Valid move: shift $5,200,000 from transferBudget into wageBudget (+$100K/wk) -> 200
      const validMoveRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/finances/budget-split`,
        headers: { cookie },
        payload: { transferBudgetUsd: 14_800_000 },
      });
      expect(validMoveRes.statusCode).toBe(200);
      const updatedFin = validMoveRes.json().finances;
      expect(updatedFin.transferBudgetUsd).toBe(14_800_000);
      expect(updatedFin.wageBudgetWeeklyUsd).toBe(finMid.wageBudgetWeeklyUsd + 100_000);
      expect(updatedFin.totalBudgetPoolUsd).toBe(finMid.totalBudgetPoolUsd);
    } finally {
      await app.close();
    }
  });

  it('5. enforces FFP EMBARGO: blocks cash bids, allows $0 Free Agents & player sales, and lifts immediately upon returning to compliance', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, 'eng-t1-01', 505);
    try {
      const world = loadWorldSnapshot(tmpDir, saveId);
      const userClub = world.clubs.find((c) => c.id === userClubId)!;
      userClub.balanceUsd = -25_000_000;
      userClub.transferBudgetUsd = 40_000_000;
      userClub.wageBudgetWeeklyUsd = 5_000_000;

      // Record massive transfer loss in current season ledger to trigger Tier 1 EMBARGO (> $35M loss + balance < 0)
      world.financeLedger = [
        ...(world.financeLedger ?? []),
        {
          id: 'fin-embargo-seed',
          clubId: userClubId,
          seasonYear: world.seasonYear,
          month: '2025-07',
          date: '2025-07-01',
          category: 'TRANSFER_IN',
          amountUsd: -50_000_000,
          description: 'Heavy transfer outlay triggering FFP breach',
        },
      ];

      // Pick a rival club with >= 20 squad players & a target player
      const rivalClub = world.clubs.find((c) => c.id !== userClubId && !c.isOuterWorld)!;
      const targetPlayer = world.players.find(
        (p) => p.clubId === rivalClub.id && p.primaryPosition !== 'GK' && !p.loanInfo,
      )!;
      const freeAgent = world.players.find((p) => p.clubId === FREE_AGENT_CLUB_ID)!;

      // Create an incoming AI bid of $30,000,000 for a user player that will lift balanceUsd to +$5M (out of EMBARGO!)
      const userSalePlayer = world.players.find(
        (p) => p.clubId === userClubId && p.primaryPosition !== 'GK',
      )!;
      rivalClub.transferBudgetUsd = 60_000_000;
      rivalClub.balanceUsd = 80_000_000;
      const incomingOfferId = 'offer-ai-rescue-sale';
      world.transferOffers = [
        ...(world.transferOffers ?? []),
        {
          id: incomingOfferId,
          fromClubId: rivalClub.id,
          toClubId: userClubId,
          playerId: userSalePlayer.id,
          offerType: 'PERMANENT',
          upfrontFeeUsd: 30_000_000,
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
          negotiationLog: [
            {
              round: 1,
              actor: 'AI',
              action: 'INITIAL_OFFER',
              summary: 'Rival bid $30M upfront.',
              date: world.currentDate,
            },
          ],
          askingPriceUsd: 30_000_000,
          expiresDate: '2025-07-10',
          createdDate: world.currentDate,
        },
      ];
      world.inbox = [
        {
          id: 'inbox-rescue-offer',
          date: world.currentDate,
          category: 'TRANSFER',
          subject: `Transfer Bid Received: ${userSalePlayer.shortName}`,
          body: 'Bid of $30M received.',
          sender: 'Director of Football',
          read: false,
          mandatoryAction: true,
          relatedClubId: rivalClub.id,
          relatedPlayerId: userSalePlayer.id,
          relatedOfferId: incomingOfferId,
        },
        ...world.inbox,
      ];

      expect(computeFfpStatus(world, userClubId).status).toBe('EMBARGO');
      persistWorldChanges(tmpDir, saveId, world);

      // Verify inbox exposes relatedOfferId
      const inboxRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/inbox`,
        headers: { cookie },
      });
      expect(inboxRes.statusCode).toBe(200);
      const offerMsg = inboxRes.json().messages.find((m: { id: string }) => m.id === 'inbox-rescue-offer');
      expect(offerMsg.relatedOfferId).toBe(incomingOfferId);

      // 5a. Cash transfer bid is BLOCKED (400) under EMBARGO
      const blockedBidRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/offers`,
        headers: { cookie },
        payload: {
          playerId: targetPlayer.id,
          offerType: 'PERMANENT',
          upfrontFeeUsd: 5_000_000,
        },
      });
      expect(blockedBidRes.statusCode).toBe(400);
      expect(blockedBidRes.json().code).toBe('FFP_EMBARGO');

      // 5b. Paid loan is also BLOCKED (400) under EMBARGO
      const blockedPaidLoanRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/offers`,
        headers: { cookie },
        payload: {
          playerId: targetPlayer.id,
          offerType: 'LOAN',
          loanWageSplitPct: 100,
          monthlyLoanFeeUsd: 50_000,
        },
      });
      expect(blockedPaidLoanRes.statusCode).toBe(400);
      expect(blockedPaidLoanRes.json().code).toBe('FFP_EMBARGO');

      // 5c. $0 Free Agent signing is ALLOWED under EMBARGO
      const faStart = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/start`,
        headers: { cookie },
        payload: { playerId: freeAgent.id, negotiationType: 'FREE_AGENT' },
      });
      expect(faStart.statusCode).toBe(201);
      const faNeg = faStart.json().negotiation;
      const faSign = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/${faNeg.id}/offer`,
        headers: { cookie },
        payload: faNeg.currentDemand,
      });
      expect(faSign.statusCode).toBe(200);
      expect(faSign.json().signed).toBe(true);

      // 5d. Accepting incoming AI bid sells player, restores compliance, clears mandatoryAction, and lifts EMBARGO immediately
      const acceptSaleRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/offers/${incomingOfferId}/respond`,
        headers: { cookie },
        payload: { action: 'ACCEPT' },
      });
      expect(acceptSaleRes.statusCode).toBe(200);
      expect(acceptSaleRes.json().offer.status).toBe('COMPLETED');
      expect(acceptSaleRes.json().ffp.status).not.toBe('EMBARGO');

      // Verify mandatoryAction cleared on linked inbox message
      const afterSale = loadWorldSnapshot(tmpDir, saveId);
      const soldPlayer = afterSale.players.find((p) => p.id === userSalePlayer.id)!;
      expect(soldPlayer.clubId).toBe(rivalClub.id);
      const linkedMsg = afterSale.inbox.find((m) => m.id === 'inbox-rescue-offer')!;
      expect(linkedMsg.mandatoryAction).toBe(false);

      // 5e. Cash transfer bids are now UNBLOCKED immediately
      const unblockedBidRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/offers`,
        headers: { cookie },
        payload: {
          playerId: targetPlayer.id,
          offerType: 'PERMANENT',
          upfrontFeeUsd: 5_000_000,
        },
      });
      expect(unblockedBidRes.statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });

  it('6. handles SACKED state on /dashboard & /continue and switches club cleanly on /manager/take-job', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, 'eng-t1-01', 606);
    try {
      // Put manager in SACKED state
      const world = loadWorldSnapshot(tmpDir, saveId);
      world.managerState = {
        performanceScore: 12,
        grade: 'F',
        lossStreak: 5,
        winStreak: 0,
        ultimatum: null,
        status: 'SACKED',
        sackReason: 'Board confidence collapsed following 5 consecutive defeats.',
        careerRecord: { played: 10, won: 1, drawn: 2, lost: 7, goalsFor: 7, goalsAgainst: 20 },
      };
      persistWorldChanges(tmpDir, saveId, world);

      // 6a. Dashboard exposes transferWindow, ffpStatus, managerPerformance, and availableTakeoverClubs
      const dashRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dashboard`,
        headers: { cookie },
      });
      expect(dashRes.statusCode).toBe(200);
      const dash = dashRes.json();
      expect(dash.transferWindow).toBeTruthy();
      expect(dash.ffpStatus).toBeTruthy();
      expect(dash.managerPerformance.status).toBe('SACKED');
      expect(dash.availableTakeoverClubs.length).toBeGreaterThan(0);
      expect(dash.availableTakeoverClubs.every((c: { id: string }) => c.id !== userClubId)).toBe(true);

      // 6b. POST /continue returns stopReason: 'SACKED' without advancing days
      const contRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/continue`,
        headers: { cookie },
        payload: { maxDays: 7 },
      });
      expect(contRes.statusCode).toBe(200);
      expect(contRes.json().stopReason).toBe('SACKED');
      expect(contRes.json().daysAdvanced).toBe(0);
      expect(contRes.json().currentDate).toBe(world.currentDate);

      // 6c. POST /manager/take-job switches userClubId, resets managerState to ACTIVE, and updates meta.db
      const newClub = dash.availableTakeoverClubs[0];
      const takeJobRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/manager/take-job`,
        headers: { cookie },
        payload: { clubId: newClub.id },
      });
      expect(takeJobRes.statusCode).toBe(200);
      expect(takeJobRes.json().ok).toBe(true);
      expect(takeJobRes.json().userClubId).toBe(newClub.id);
      expect(takeJobRes.json().managerState.status).toBe('ACTIVE');
      expect(takeJobRes.json().club.boardConfidence).toBe(65);

      // Verify save DB meta_state updated
      const saveSqlite = new Database(path.join(tmpDir, 'saves', `${saveId}.db`), { readonly: true });
      const metaRow = saveSqlite
        .prepare('SELECT user_club_id FROM meta_state WHERE id = 1')
        .get() as { user_club_id: string };
      saveSqlite.close();
      expect(metaRow.user_club_id).toBe(newClub.id);

      // Verify meta.db saves summary updated
      const savesListRes = await app.inject({
        method: 'GET',
        url: '/api/saves',
        headers: { cookie },
      });
      expect(savesListRes.statusCode).toBe(200);
      const saveRow = savesListRes.json().saves.find((s: { id: string }) => s.id === saveId);
      expect(saveRow.userClubId).toBe(newClub.id);
      expect(saveRow.clubName).toBe(newClub.name);

      // Verify taking a job when already ACTIVE is rejected (400)
      const secondTakeJob = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/manager/take-job`,
        headers: { cookie },
        payload: { clubId: userClubId },
      });
      expect(secondTakeJob.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('7. supports player transfer listing (Offer to Clubs), loan optional-buy exercise, contract withdraw, and Deadline Day stop on /continue', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, 'eng-t1-01', 707);
    try {
      const world = loadWorldSnapshot(tmpDir, saveId);
      const userClub = world.clubs.find((c) => c.id === userClubId)!;
      userClub.transferBudgetUsd = 100_000_000;
      userClub.balanceUsd = 120_000_000;
      userClub.wageBudgetWeeklyUsd = 5_000_000;

      // Pick an own player to transfer-list + Offer to Clubs
      const ownOutfield = world.players.find(
        (p) => p.clubId === userClubId && p.primaryPosition !== 'GK' && !p.loanInfo,
      )!;

      // Set up an active incoming loan with optionalBuyFeeUsd from a non-rival smaller club
      const rivalSet = new Set(userClub.rivalClubIds ?? []);
      const parentClub = world.clubs.find(
        (c) =>
          c.id !== userClubId &&
          !c.isOuterWorld &&
          !rivalSet.has(c.id) &&
          c.reputation < userClub.reputation - 400,
      )!;
      const loanTarget = world.players.find(
        (p) => p.clubId === parentClub.id && p.primaryPosition !== 'GK' && !p.loanInfo,
      )!;
      const incomingLoan = executeLoanActivation(world, {
        playerId: loanTarget.id,
        borrowingClubId: userClubId,
        parentClubId: parentClub.id,
        startDate: '2025-07-01',
        endDate: '2026-06-30',
        wageSplitPct: 100,
        monthlyFeeUsd: 0,
        optionalBuyFeeUsd: 5_000_000,
        forceImmediate: true,
      });

      // Set date 2 days before ENG Summer Deadline Day (2025-09-01) with no pending user fixture <= 2025-09-02
      world.currentDate = '2025-08-30';
      world.fixtures = world.fixtures.map((f) =>
        f.date <= '2025-09-02'
          ? { ...f, status: 'PLAYED' as const, homeGoals: 1, awayGoals: 1 }
          : f,
      );
      persistWorldChanges(tmpDir, saveId, world);

      // 7a. PUT /transfers/players/:playerId/status with offerToClubs
      const statusRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/transfers/players/${ownOutfield.id}/status`,
        headers: { cookie },
        payload: {
          transferStatus: 'TRANSFER_LISTED',
          askingPriceUsd: Math.round(ownOutfield.marketValueUsd * 0.9),
          offerToClubs: true,
        },
      });
      expect(statusRes.statusCode).toBe(200);
      expect(statusRes.json().player.transferStatus).toBe('TRANSFER_LISTED');

      // 7b. Exercise optional buy clause -> opens contract negotiation, then withdraw cleanly
      const exBuyRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/loans/${incomingLoan.loan.id}/exercise-buy`,
        headers: { cookie },
        payload: {},
      });
      expect(exBuyRes.statusCode).toBe(201);
      const buyNeg = exBuyRes.json().negotiation;
      expect(buyNeg.status).toBe('OPEN');

      const withdrawRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/${buyNeg.id}/withdraw`,
        headers: { cookie },
      });
      expect(withdrawRes.statusCode).toBe(200);
      expect(withdrawRes.json().negotiation.status).toBe('WITHDRAWN');

      // Clear any unread mandatory inbox messages from Offer to Clubs so /continue can advance to Deadline Day
      const wBeforeCont = loadWorldSnapshot(tmpDir, saveId);
      for (const m of wBeforeCont.inbox) {
        m.read = true;
        m.mandatoryAction = false;
      }
      persistWorldChanges(tmpDir, saveId, wBeforeCont);

      // 7c. POST /continue stops cleanly at Deadline Day (2025-09-01)
      const contRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/continue`,
        headers: { cookie },
        payload: { maxDays: 7 },
      });
      expect(contRes.statusCode).toBe(200);
      expect(contRes.json().currentDate).toBe('2025-09-01');
      expect(contRes.json().stopReason).toBe('DEADLINE_DAY');
    } finally {
      await app.close();
    }
  });

  it('8. re-validates stale player ownership/eligibility, closes competing offers on loan accept, blocks seller WITHDRAW, and enforces availableTakeoverClubs', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, 'eng-t1-01', 808);
    try {
      const world = loadWorldSnapshot(tmpDir, saveId);
      const userClub = world.clubs.find((c) => c.id === userClubId)!;
      userClub.transferBudgetUsd = 150_000_000;
      userClub.balanceUsd = 200_000_000;
      userClub.wageBudgetWeeklyUsd = 5_000_000;

      const rivalSet = new Set(userClub.rivalClubIds ?? []);
      const otherClubs = world.clubs.filter(
        (c) =>
          c.id !== userClubId &&
          !c.isOuterWorld &&
          !rivalSet.has(c.id) &&
          c.reputation < userClub.reputation - 400,
      );
      const clubA = otherClubs[0]!;
      const clubB = otherClubs[1]!;

      const freeAgent = world.players.find((p) => p.clubId === FREE_AGENT_CLUB_ID)!;
      const clubAPlayers = world.players.filter(
        (p) => p.clubId === clubA.id && p.primaryPosition !== 'GK' && !p.loanInfo,
      );
      const staleOfferTarget = clubAPlayers[0]!;
      const staleTransferNegTarget = clubAPlayers[1]!;
      const staleBosmanTarget = clubAPlayers[2]!;
      staleBosmanTarget.contractExpiry = '2025-12-01'; // Bosman-eligible on 2025-07-01

      const ownPlayers = world.players.filter(
        (p) => p.clubId === userClubId && p.primaryPosition !== 'GK' && !p.loanInfo,
      );
      const ownRenewalPlayer = ownPlayers[0]!;
      const ownLoanPlayer = ownPlayers[1]!;

      // Seed 2 competing incoming AI loan offers for ownLoanPlayer with mandatoryAction inbox items
      const incomingLoan1Id = 'offer-ai-loan-1';
      const incomingLoan2Id = 'offer-ai-loan-2';
      world.transferOffers = [
        ...(world.transferOffers ?? []),
        {
          id: incomingLoan1Id,
          fromClubId: clubA.id,
          toClubId: userClubId,
          playerId: ownLoanPlayer.id,
          offerType: 'LOAN',
          upfrontFeeUsd: 0,
          installments: null,
          bonuses: {},
          sellOnPct: 0,
          loanWageSplitPct: 100,
          monthlyLoanFeeUsd: 0,
          optionalBuyFeeUsd: null,
          mandatoryBuyFeeUsd: null,
          loanEndDate: '2026-06-30',
          status: 'NEGOTIATING',
          round: 1,
          patience: 90,
          lastActor: 'AI',
          negotiationLog: [
            { round: 1, actor: 'AI', action: 'INITIAL_OFFER', summary: 'Loan offer 1', date: world.currentDate },
          ],
          askingPriceUsd: null,
          expiresDate: '2025-07-10',
          createdDate: world.currentDate,
        },
        {
          id: incomingLoan2Id,
          fromClubId: clubB.id,
          toClubId: userClubId,
          playerId: ownLoanPlayer.id,
          offerType: 'LOAN',
          upfrontFeeUsd: 0,
          installments: null,
          bonuses: {},
          sellOnPct: 0,
          loanWageSplitPct: 80,
          monthlyLoanFeeUsd: 0,
          optionalBuyFeeUsd: null,
          mandatoryBuyFeeUsd: null,
          loanEndDate: '2026-06-30',
          status: 'NEGOTIATING',
          round: 1,
          patience: 90,
          lastActor: 'AI',
          negotiationLog: [
            { round: 1, actor: 'AI', action: 'INITIAL_OFFER', summary: 'Loan offer 2', date: world.currentDate },
          ],
          askingPriceUsd: null,
          expiresDate: '2025-07-10',
          createdDate: world.currentDate,
        },
      ];
      world.inbox = [
        {
          id: 'inbox-loan-1',
          date: world.currentDate,
          category: 'TRANSFER',
          subject: 'Loan Offer 1',
          body: 'Offer 1',
          sender: 'Director of Football',
          read: false,
          mandatoryAction: true,
          relatedOfferId: incomingLoan1Id,
        },
        {
          id: 'inbox-loan-2',
          date: world.currentDate,
          category: 'TRANSFER',
          subject: 'Loan Offer 2',
          body: 'Offer 2',
          sender: 'Director of Football',
          read: false,
          mandatoryAction: true,
          relatedOfferId: incomingLoan2Id,
        },
        ...world.inbox,
      ];

      // Seed a COUNTERED outgoing offer & a CONTRACT_STAGE offer for stale-ownership tests
      const staleCounteredOfferId = 'offer-stale-countered';
      const staleContractOfferId = 'offer-stale-contract-stage';
      world.transferOffers.push(
        {
          id: staleCounteredOfferId,
          fromClubId: userClubId,
          toClubId: clubA.id,
          playerId: staleOfferTarget.id,
          offerType: 'PERMANENT',
          upfrontFeeUsd: 5_000_000,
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
          patience: 80,
          lastActor: 'AI',
          negotiationLog: [
            { round: 1, actor: 'USER', action: 'INITIAL_OFFER', summary: 'Bid', date: world.currentDate },
          ],
          askingPriceUsd: 5_000_000,
          expiresDate: '2025-07-10',
          createdDate: world.currentDate,
        },
        {
          id: staleContractOfferId,
          fromClubId: userClubId,
          toClubId: clubA.id,
          playerId: staleTransferNegTarget.id,
          offerType: 'PERMANENT',
          upfrontFeeUsd: 6_000_000,
          installments: null,
          bonuses: {},
          sellOnPct: 0,
          loanWageSplitPct: null,
          monthlyLoanFeeUsd: null,
          optionalBuyFeeUsd: null,
          mandatoryBuyFeeUsd: null,
          loanEndDate: null,
          status: 'CONTRACT_STAGE',
          round: 1,
          patience: 100,
          lastActor: 'AI',
          negotiationLog: [
            { round: 1, actor: 'USER', action: 'INITIAL_OFFER', summary: 'Bid', date: world.currentDate },
          ],
          askingPriceUsd: 6_000_000,
          expiresDate: '2025-07-10',
          createdDate: world.currentDate,
        },
      );
      persistWorldChanges(tmpDir, saveId, world);

      // 8a. Seller cannot WITHDRAW an incoming AI bid -> 400
      const sellerWithdrawRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/offers/${incomingLoan1Id}/respond`,
        headers: { cookie },
        payload: { action: 'WITHDRAW' },
      });
      expect(sellerWithdrawRes.statusCode).toBe(400);

      // 8b. Accepting incoming LOAN offer closes competing offer #2 and clears its inbox mandatoryAction
      const acceptLoanRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/offers/${incomingLoan1Id}/respond`,
        headers: { cookie },
        payload: { action: 'ACCEPT' },
      });
      expect(acceptLoanRes.statusCode).toBe(200);
      expect(acceptLoanRes.json().completedLoan).toBeTruthy();

      const afterLoan = loadWorldSnapshot(tmpDir, saveId);
      const offer2After = (afterLoan.transferOffers ?? []).find((o) => o.id === incomingLoan2Id)!;
      expect(offer2After.status).toBe('REJECTED');
      const inbox2After = afterLoan.inbox.find((m) => m.id === 'inbox-loan-2')!;
      expect(inbox2After.mandatoryAction).toBe(false);

      // 8c. Open negotiations for FREE_AGENT, BOSMAN, TRANSFER (linkedOffer), and RENEWAL
      const faNeg = (
        await app.inject({
          method: 'POST',
          url: `/api/saves/${saveId}/contracts/start`,
          headers: { cookie },
          payload: { playerId: freeAgent.id, negotiationType: 'FREE_AGENT' },
        })
      ).json().negotiation;
      expect(faNeg).toBeTruthy();

      const bosNeg = (
        await app.inject({
          method: 'POST',
          url: `/api/saves/${saveId}/contracts/start`,
          headers: { cookie },
          payload: { playerId: staleBosmanTarget.id, negotiationType: 'BOSMAN' },
        })
      ).json().negotiation;
      expect(bosNeg).toBeTruthy();

      const trNeg = (
        await app.inject({
          method: 'POST',
          url: `/api/saves/${saveId}/contracts/start`,
          headers: { cookie },
          payload: {
            playerId: staleTransferNegTarget.id,
            negotiationType: 'TRANSFER',
            linkedOfferId: staleContractOfferId,
          },
        })
      ).json().negotiation;
      expect(trNeg).toBeTruthy();

      const renNeg = (
        await app.inject({
          method: 'POST',
          url: `/api/saves/${saveId}/contracts/start`,
          headers: { cookie },
          payload: { playerId: ownRenewalPlayer.id, negotiationType: 'RENEWAL' },
        })
      ).json().negotiation;
      expect(renNeg).toBeTruthy();

      // Now mutate world to simulate intervening AI market moves / contract renewal making all 5 stale
      const mutated = loadWorldSnapshot(tmpDir, saveId);
      mutated.players.find((p) => p.id === freeAgent.id)!.clubId = clubB.id;
      mutated.players.find((p) => p.id === staleBosmanTarget.id)!.contractExpiry = '2029-06-30';
      mutated.players.find((p) => p.id === staleTransferNegTarget.id)!.clubId = clubB.id;
      mutated.players.find((p) => p.id === staleOfferTarget.id)!.clubId = clubB.id;
      mutated.players.find((p) => p.id === ownRenewalPlayer.id)!.clubId = clubB.id;
      persistWorldChanges(tmpDir, saveId, mutated);

      // Verify all 5 stale operations are rejected with 400 and expired cleanly (never stealing players!)
      const staleFaRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/${faNeg.id}/offer`,
        headers: { cookie },
        payload: faNeg.currentDemand,
      });
      expect(staleFaRes.statusCode).toBe(400);

      const staleBosRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/${bosNeg.id}/offer`,
        headers: { cookie },
        payload: bosNeg.currentDemand,
      });
      expect(staleBosRes.statusCode).toBe(400);

      const staleTrRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/${trNeg.id}/offer`,
        headers: { cookie },
        payload: trNeg.currentDemand,
      });
      expect(staleTrRes.statusCode).toBe(400);

      const staleRenRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/contracts/${renNeg.id}/offer`,
        headers: { cookie },
        payload: renNeg.currentDemand,
      });
      expect(staleRenRes.statusCode).toBe(400);

      const staleRespondRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/transfers/offers/${staleCounteredOfferId}/respond`,
        headers: { cookie },
        payload: { action: 'ACCEPT' },
      });
      expect(staleRespondRes.statusCode).toBe(400);

      const afterStale = loadWorldSnapshot(tmpDir, saveId);
      expect(afterStale.players.find((p) => p.id === freeAgent.id)!.clubId).toBe(clubB.id);
      expect(afterStale.players.find((p) => p.id === staleTransferNegTarget.id)!.clubId).toBe(clubB.id);
      expect(afterStale.transferOffers!.find((o) => o.id === staleCounteredOfferId)!.status).toBe('EXPIRED');
      expect(afterStale.transferOffers!.find((o) => o.id === staleContractOfferId)!.status).toBe('EXPIRED');
      expect(afterStale.contractNegotiations!.find((n) => n.id === faNeg.id)!.status).toBe('EXPIRED');
      expect(afterStale.contractNegotiations!.find((n) => n.id === bosNeg.id)!.status).toBe('EXPIRED');
      expect(afterStale.contractNegotiations!.find((n) => n.id === trNeg.id)!.status).toBe('EXPIRED');
      expect(afterStale.contractNegotiations!.find((n) => n.id === renNeg.id)!.status).toBe('EXPIRED');

      // 8d. POST /manager/take-job rejects a playable club NOT in availableTakeoverClubs
      afterStale.managerState = {
        performanceScore: 10,
        grade: 'F',
        lossStreak: 6,
        winStreak: 0,
        ultimatum: null,
        status: 'SACKED',
        sackReason: 'Dismissed after poor run.',
        careerRecord: { played: 8, won: 0, drawn: 2, lost: 6, goalsFor: 4, goalsAgainst: 18 },
      };
      persistWorldChanges(tmpDir, saveId, afterStale);

      const dashSacked = (
        await app.inject({
          method: 'GET',
          url: `/api/saves/${saveId}/dashboard`,
          headers: { cookie },
        })
      ).json();
      const offeredIds = new Set<string>(
        dashSacked.availableTakeoverClubs.map((c: { id: string }) => c.id),
      );
      const unofferedClub = afterStale.clubs.find(
        (c) => !c.isOuterWorld && c.id !== userClubId && !offeredIds.has(c.id),
      )!;
      expect(unofferedClub).toBeTruthy();

      const rejectUnofferedRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/manager/take-job`,
        headers: { cookie },
        payload: { clubId: unofferedClub.id },
      });
      expect(rejectUnofferedRes.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
