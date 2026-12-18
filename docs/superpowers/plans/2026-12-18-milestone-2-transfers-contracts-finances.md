# Milestone 2: Transfers, Contracts, Finances & Manager Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver FM-Web Milestone 2 — full FM-style live Club Transfer/Loan and Agent Contract negotiations, Free Agents & Bosman pre-contracts, Transfer Shortlist & swoop alerts, AI transfer market simulation, live Transfer ↔ Wage budget slider, monthly P&L + active clauses/bonuses, unified FFP enforcement, and AI Manager Performance scoring with losing-streak pressure & Board sacking recovery.

**Architecture:** Build pure, deterministic, zero-I/O transfer, finance, and manager-scoring modules in `packages/engine` (seeded PRNG), persist all Milestone 2 state in normalized auto-migrated SQLite tables inside per-save `.db` files in `apps/server` (backward-compatible with Milestone 1 saves), and expose authenticated REST endpoints consumed by new `Transfers`, `Finances`, live negotiation modals, and `SackedModal` UI in `apps/web`.

**Tech Stack:** TypeScript 5, Vitest, Fastify 5, Drizzle ORM / `better-sqlite3`, Zod, React 19, Tailwind CSS v4, Zustand.

**Spec:** `docs/superpowers/specs/2026-12-18-milestone-2-transfers-contracts-finances-design.md`

## Global Constraints

- Zero DOM/Node imports in `packages/engine`; all randomness must flow through `SeededRng` (`createRng`).
- Language **English (`EN`)** only; currency **USD (`$`)** everywhere; default single-port server `7779`.
- Every new `/api/saves/:saveId/*` route sits behind `createRequireAuthHook`, validates `saveId` via `assertSafeId`, validates payloads with Zod, and enforces all budget/window/FFP/ownership checks server-side.
- Existing Milestone 1 per-save SQLite `.db` files must auto-migrate cleanly on open via idempotent `CREATE TABLE IF NOT EXISTS` / column-checked `ALTER TABLE` with zero data loss.
- New careers start on `YYYY-07-01` and `rolloverSeason` lands on `(Y+1)-07-01` (2-month Summer window `July 1 → Sept 1`, Winter window `Jan 1/2 → Feb 2`, skipping empty June days).

## Review Focus

1. **Legacy Milestone 1 Save Auto-Migration:** Opening an existing Milestone 1 `.db` save (schema v1, missing Milestone 2 tables, `manager_state_json`, `related_offer_id`, and Free Agents) must migrate cleanly on open with zero SQLite errors and deterministically seed Free Agents + `boardExpectations` → pinned in Task 5.
2. **Double-Spend & Budget Reservation on Concurrent Negotiations:** Submitting multiple active bids or outside-window pending deals must never spend the same `transferBudgetUsd` twice, and withdrawing/failing a negotiation must release reserved budget immediately → pinned in Tasks 2, 3, and 6.
3. **Squad Depth & Tactics Integrity After Moves:** Selling, loaning out, or releasing a player must strip them from their old club's `tactics.slots`/`benchIds` (auto-filling AI tactics), enforce ≥ 18 squad / ≥ 2 GK on AI sellers, and assign a unique `1..99` shirt number at the destination club → pinned in Tasks 3 and 4.
4. **FFP Embargo Enforcement & Live Recovery:** Under `EMBARGO`, cash transfer bids and paid loans must return `400` server-side while player sales, `$0` Free Agents, `$0`-fee loans, and within-cap renewals remain permitted, and selling back into compliance lifts the embargo immediately → pinned in Tasks 3 and 6.
5. **Losing-Streak Manager Sacking & Non-Dead-End Recovery:** Repeated defeats must escalate score/confidence penalties (`2/3/4/5+` streak tiers), issue a Board Warning/3-match Ultimatum before dismissal, block normal `Continue` once `status === 'SACKED'`, and allow seamless club takeover via `/manager/take-job` → pinned in Tasks 4, 6, and 9.

---

## File Structure Overview

- **Engine (`packages/engine/src/`):**
  - `types/transfers.ts` — All Milestone 2 domain types (`TransferOffer`, `ContractNegotiation`, `ActiveLoan`, `PendingTransfer`, `InstallmentSchedule`, `TransferClause`, `TransferHistoryEntry`, `ShortlistEntry`, `FinanceLedgerEntry`, `FfpSummary`, `ManagerPerformanceState`, `BoardExpectation`, `FREE_AGENT_CLUB_ID`).
  - `transfers/windows.ts` — Nation-specific transfer window calendar, Deadline Day check, Bosman eligibility (`≤ 183` days).
  - `transfers/valuation.ts` — Fair market valuation, fair weekly wage, player interest/willingness check, interested AI clubs generator.
  - `transfers/negotiations.ts` — Live multi-round Club Transfer/Loan room, loan confirmation, and live multi-round Agent Contract room.
  - `transfers/executor.ts` — Shared `executeTransfer`, loan activation/recall, `pending_transfers` settlement, July 1 rollover settlement.
  - `transfers/ai-market.ts` — Daily AI-to-AI market & incoming AI bids for user club + shortlist swoop & 6-month contract expiry alerts.
  - `finances/ledger.ts` — Matchday gate receipts + per-match bonuses + clause payouts, monthly P&L tick, budget slider math, rollover prize money & budget refresh, unified FFP evaluator.
  - `season/manager-performance.ts` — Board expectations, per-match AI manager scoring with escalating losing-streak penalties, ultimatums, deterministic sacking, and available takeover clubs.
  - Modified: `types/domain.ts`, `world/generator.ts`, `season/day-tick.ts`, `season/standings.ts`, `index.ts`.
- **Server (`apps/server/src/`):**
  - Modified: `db/save-schema.ts`, `db/save-mappers.ts`, `db/save-db.ts`, `routes/game.ts`, `app.ts`.
  - Created: `routes/transfers.ts`, `routes/finances.ts`.
- **Web (`apps/web/src/`):**
  - Modified: `api/client.ts`, `store/gameStore.ts`, `components/layout/AppShell.tsx`, `App.tsx`, `pages/InboxPage.tsx`, `pages/SquadPage.tsx`, `pages/PlayerProfilePage.tsx`.
  - Created: `pages/TransfersPage.tsx`, `components/transfers/TransferNegotiationModal.tsx`, `components/transfers/ContractNegotiationModal.tsx`, `pages/FinancesPage.tsx`, `components/manager/SackedModal.tsx`.

---

### Task 1: Milestone 2 Domain Types, Transfer Windows Calendar & July 1 Starter World

**Files:**
- Create: `packages/engine/src/types/transfers.ts`
- Create: `packages/engine/src/transfers/windows.ts`
- Modify: `packages/engine/src/types/domain.ts`
- Modify: `packages/engine/src/world/generator.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/transfers-windows-and-valuation.test.ts` (and update date expectations in `world-generator.test.ts` / `season-and-calibration.test.ts` where `08-01` changes to `07-01`)

**Interfaces:**
- Consumes: `WorldSnapshot`, `Player`, `Club`, `Nation`, `League` (`types/domain.ts`), `SeededRng` (`prng.ts`).
- Produces:
  - `FREE_AGENT_CLUB_ID = 'free-agent'`
  - Milestone 2 interfaces in `types/transfers.ts` (`TransferStatus`, `PlayerLoanInfo`, `TransferOfferType`, `TransferOfferStatus`, `TransferInstallmentTerms`, `TransferBonusTerms`, `NegotiationLogEntry`, `TransferOffer`, `ContractNegotiationType`, `ContractNegotiationStatus`, `ContractTermsProposal`, `ContractNegotiation`, `ActiveLoan`, `PendingTransfer`, `InstallmentSchedule`, `TransferClause`, `TransferHistoryEntry`, `ShortlistEntry`, `FinanceCategory`, `FinanceLedgerEntry`, `FfpStatus`, `FfpSummary`, `ManagerGrade`, `BoardUltimatum`, `ManagerPerformanceState`, `BoardExpectation`, `TransferWindowStatus`)
  - `getTransferWindowStatus(nationCode: string, currentDate: string, seasonYear: number): TransferWindowStatus`
  - `isWindowOpenForNation(nationCode: string, currentDate: string, seasonYear: number): boolean`
  - `getNextWindowOpenDate(nationCode: string, currentDate: string, seasonYear: number): string`
  - `isDeadlineDayForNation(nationCode: string, currentDate: string, seasonYear: number): boolean`
  - `isBosmanEligible(player: Player, currentDate: string, pendingTransfers?: PendingTransfer[]): boolean`

- [ ] **Step 1: Write failing tests in `packages/engine/src/__tests__/transfers-windows-and-valuation.test.ts`**

Test:
1. `getTransferWindowStatus` returns `isOpen: true` on `2025-07-01` and `2025-09-01` (`isDeadlineDay: true` on `2025-09-01`), `isOpen: false` on `2025-10-15` with `nextOpenDate: '2026-01-01'` (ENG) / `'2026-01-02'` (ESP/ITA), `isOpen: true` on `2026-01-15` and `isDeadlineDay: true` on `2026-02-02`.
2. `isBosmanEligible` returns `true` for a contracted player expiring `2026-06-30` on `2026-01-01` (≤ 183 days), `false` on `2025-10-01`, `false` for Free Agents, and `false` if a pending transfer already exists for that player.
3. `generateStarterWorld(42, 2025)` starts on `'2025-07-01'`, seeds at least 40 Free Agents (`clubId === 'free-agent'`, `wageWeeklyUsd === 0`) covering GK/DEF/MID/FWD, and initializes `boardExpectations` for all playable clubs plus `managerState` (`performanceScore: 70`, `grade: 'B'`, `lossStreak: 0`, `status: 'ACTIVE'`).

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/transfers-windows-and-valuation.test.ts`
Expected: FAIL (modules do not exist).

- [ ] **Step 3: Implement `types/transfers.ts`, `transfers/windows.ts`, and update `domain.ts`, `generator.ts`, `index.ts`**

- Add optional `transferStatus`, `askingPriceUsd`, `sellOnClubId`, `loanInfo` to `Player`; `relatedOfferId` to `InboxMessage`; optional Milestone 2 arrays + `managerState` to `WorldSnapshot`.
- Update `generateStarterWorld` start date from `${seasonYear}-08-01` to `${seasonYear}-07-01`, seed 40 balanced Free Agents deterministically, and initialize `boardExpectations` + `managerState`.
- Update any existing Milestone 1 engine test asserting `2025-08-01` to `2025-07-01`.

- [ ] **Step 4: Run all engine tests & build**

Run: `npm --workspace=@fm-web/engine test -- --run && npm --workspace=@fm-web/engine run build`
Expected: PASS (all engine tests green).

- [ ] **Step 5: Commit**

```bash
git add packages/engine/src
git commit -m "feat(engine): add Milestone 2 transfer/finance/manager types, window calendar, and July 1 world start"
```

---

### Task 2: Player Valuation, Live Club Transfer/Loan Room & Live Agent Contract Room

**Files:**
- Create: `packages/engine/src/transfers/valuation.ts`
- Create: `packages/engine/src/transfers/negotiations.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/negotiations.test.ts`

**Interfaces:**
- Consumes: Task 1 types & `windows.ts`.
- Produces:
  - `calculatePlayerValuation(player: Player, club: Club | undefined, currentDate: string): { marketValueUsd: number; askingPriceUsd: number; minAcceptableUsd: number }`
  - `computeFairWeeklyWageUsd(player: Player, clubReputation: number): number`
  - `evaluatePlayerInterest(player: Player, targetClub: Club, currentClub: Club | undefined, proposedPlayingTime?: AgreedPlayingTime): { interested: boolean; reason: string; willingnessScore: number }`
  - `computeReservedTransferBudgetUsd(clubId: string, offers: TransferOffer[], pending: PendingTransfer[]): number`
  - `createTransferOffer(world: WorldSnapshot, input: CreateTransferOfferInput, rng: SeededRng): { offer: TransferOffer; immediateLoanAccepted?: boolean; error?: string }`
  - `respondToTransferOffer(world: WorldSnapshot, offerId: string, actor: 'USER' | 'AI', action: TransferOfferResponseInput, rng: SeededRng): { offer: TransferOffer; error?: string }`
  - `startContractNegotiation(world: WorldSnapshot, input: StartContractNegotiationInput, rng: SeededRng): { negotiation?: ContractNegotiation; error?: string }`
  - `submitContractOffer(world: WorldSnapshot, negotiationId: string, proposal: ContractTermsProposal, rng: SeededRng): { negotiation: ContractNegotiation; signed: boolean; error?: string }`
  - `withdrawContractNegotiation(world: WorldSnapshot, negotiationId: string): { negotiation?: ContractNegotiation; linkedOffer?: TransferOffer; error?: string }`

- [ ] **Step 1: Write failing tests in `packages/engine/src/__tests__/negotiations.test.ts`**

Test:
1. Valuation reflects CA, PA youth premium (20yo > 31yo at same CA), sharp drop when contract ≤ 6 months, `TRANSFER_LISTED` discount, `NOT_FOR_SALE` markup, and caps required upfront fee at `releaseClauseUsd`.
2. Release clause trigger: bidding `upfrontFeeUsd >= player.releaseClauseUsd` immediately moves `offer.status` to `'CONTRACT_STAGE'` on round 1.
3. Multi-round Club Negotiation: bidding 80% of target returns `'COUNTERED'` with reduced `patience` and midpoint counter; bidding < 55% or exhausting 5 rounds / 0 patience returns `'WALKED_AWAY'`; seller rejects if selling would leave < 18 squad or < 2 GKs.
4. Concurrent budget reservation (Review Focus #2): `computeReservedTransferBudgetUsd` sums active user outgoing offers + pending deals; attempting a second bid exceeding remaining unreserved `transferBudgetUsd` fails cleanly, and withdrawing releases the reservation.
5. Loan agreement preserves parent contract (no 5-year salary overwrite) and runs immediate loan playing-time willingness check; optional-buy exercise opens `ContractNegotiation` of type `'TRANSFER'`.
6. Multi-round Agent Contract Room: 88-CA elite starter rejects 2nd-division club interest with clear reason; interested player opens with demand, accepts ≥ 97% utility offer (`signed: true`), counters 75–96%, walks away on insulting (< 70%) offer and collapses linked transfer offer cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/negotiations.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `valuation.ts` and `negotiations.ts`, export from `index.ts`**

- Implement deterministic valuation, wage demand, interest check, budget reservation helper, and 5-round club/agent state machines with compact `negotiationLog` entries.

- [ ] **Step 4: Run tests & build**

Run: `npm --workspace=@fm-web/engine test -- --run && npm --workspace=@fm-web/engine run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/engine/src
git commit -m "feat(engine): add player valuation, live club transfer/loan room, and agent contract room"
```

---

### Task 3: Transfer Execution, Active Loans, Finances Ledger, Budget Slider & Unified FFP

**Files:**
- Create: `packages/engine/src/finances/ledger.ts`
- Create: `packages/engine/src/transfers/executor.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/finances-and-execution.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2 (`types/transfers.ts`, `windows.ts`, `negotiations.ts`).
- Produces:
  - `computeClubWeeklyWageCommitUsd(world: WorldSnapshot, clubId: string): number`
  - `computeFfpStatus(world: WorldSnapshot, clubId: string): FfpSummary`
  - `computeClubFinancesSummary(world: WorldSnapshot, clubId: string): ClubFinancesSummary`
  - `applyBudgetSplit(world: WorldSnapshot, clubId: string, newTransferBudgetUsd: number): { club: Club; error?: string }`
  - `recordMatchdayFinancesAndBonuses(world: WorldSnapshot, fixture: Fixture, report: MatchReport): { ledgerEntries: FinanceLedgerEntry[]; paidClauses: TransferClause[] }`
  - `processMonthlyFinances(world: WorldSnapshot, date: string): { ledgerEntries: FinanceLedgerEntry[] }`
  - `computeRolloverPrizeAndBudgets(world: WorldSnapshot, standingsByLeague: Map<string, StandingRow[]>): { ledgerEntries: FinanceLedgerEntry[] }`
  - `executeTransfer(world: WorldSnapshot, input: ExecuteTransferInput): { historyEntry: TransferHistoryEntry; ledgerEntries: FinanceLedgerEntry[]; inboxItems: InboxMessage[] }`
  - `executeLoanActivation(world: WorldSnapshot, input: ActivateLoanInput): { loan: ActiveLoan; historyEntry: TransferHistoryEntry; inboxItems: InboxMessage[] }`
  - `recallLoanPlayer(world: WorldSnapshot, loanId: string, userClubId: string): { loan?: ActiveLoan; error?: string }`
  - `settlePendingTransfersForDate(world: WorldSnapshot, date: string): { settledCount: number; inboxItems: InboxMessage[] }`
  - `settleSeasonRolloverTransfersAndLoans(world: WorldSnapshot, nextSeasonYear: number, rng: SeededRng): { inboxItems: InboxMessage[] }`

- [ ] **Step 1: Write failing tests in `packages/engine/src/__tests__/finances-and-execution.test.ts`**

Test:
1. Immediate transfer execution (Review Focus #3): moves `player.clubId`, assigns unique `1..99` shirt number, removes player from old club's `tactics.slots` & `benchIds` (and auto-fills AI starter slot), deducts upfront + installment commitment + signing bonus from buyer `transferBudgetUsd`, credits `100%` cash to seller `balanceUsd` and `80%` to seller `transferBudgetUsd`, creates `installment_schedules` & `transfer_clauses` (`afterAppearances`/`afterGoals`) & sets `sellOnClubId`.
2. Outside-window agreement creates a `pending_transfers` row without moving the player immediately; `settlePendingTransfersForDate` on window open executes the transfer cleanly.
3. Active clause & match-bonus payouts: playing matches increments `afterAppearances` / `afterGoals` clauses and pays out automatically to seller when threshold hits; reselling a player with `sellOnPct` & `sellOnClubId` pays sell-on share to original club; per-match `appearanceBonusUsd`/`goalBonusUsd`/`cleanSheetBonusUsd` log under `CONTRACT_BONUSES`.
4. Live Budget Slider: converts `$52` transfer budget ↔ `$1/week` wage budget while preserving `transferBudgetUsd + wageBudgetWeeklyUsd * 52`, and rejects setting `wageBudgetWeeklyUsd` below current committed weekly wages or `transferBudgetUsd` below reserved commitments.
5. Unified FFP (Review Focus #4): healthy club is `COMPLIANT`; net loss approaching tier cap is `AT_RISK`; net loss exceeding tier cap (`$35M` T1 / `$12M` T2) with `balanceUsd < 0` is `EMBARGO`; selling a player back into positive balance/net income immediately lifts `EMBARGO` back to `COMPLIANT`.
6. Loan recall returns player during open window and fails outside window or if `recallable: false`; July 1 rollover awards league prize money, refreshes tier-appropriate next-season budgets, returns expired loans, executes `mandatoryBuyFeeUsd`, releases expired contracts to `free-agent`, and settles July 1 Bosman arrivals.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/finances-and-execution.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `finances/ledger.ts` and `transfers/executor.ts`, export from `index.ts`**

- Implement all pure finance, FFP, budget-slider, transfer/loan execution, and rollover settlement functions.

- [ ] **Step 4: Run tests & build**

Run: `npm --workspace=@fm-web/engine test -- --run && npm --workspace=@fm-web/engine run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/engine/src
git commit -m "feat(engine): add transfer/loan executor, monthly finance ledger, clauses, budget slider, and unified FFP"
```

---

### Task 4: AI Transfer Market, Shortlist/Expiry Alerts, Manager Performance Scoring & Day-Tick Integration

**Files:**
- Create: `packages/engine/src/transfers/ai-market.ts`
- Create: `packages/engine/src/season/manager-performance.ts`
- Modify: `packages/engine/src/season/day-tick.ts`
- Modify: `packages/engine/src/season/standings.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/ai-market-and-manager.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3 (`windows.ts`, `valuation.ts`, `negotiations.ts`, `executor.ts`, `ledger.ts`).
- Produces:
  - `tickAiTransferMarket(world: WorldSnapshot, userClubId: string, rng: SeededRng): { inboxItems: InboxMessage[]; completedDeals: number }`
  - `generateOffersForListedPlayer(world: WorldSnapshot, playerId: string, userClubId: string, rng: SeededRng): { offers: TransferOffer[]; inboxItems: InboxMessage[] }`
  - `checkShortlistAndExpiryAlerts(world: WorldSnapshot, userClubId: string, date: string): InboxMessage[]`
  - `initializeBoardExpectations(world: WorldSnapshot): BoardExpectation[]`
  - `scoreMatchForManager(world: WorldSnapshot, fixture: Fixture, report: MatchReport, userClubId: string, rng: SeededRng): { inboxItems: InboxMessage[] }`
  - `applyMonthlyFinanceManagerCheck(world: WorldSnapshot, userClubId: string, date: string): { inboxItems: InboxMessage[] }`
  - `findAvailableTakeoverClubs(world: WorldSnapshot, excludedClubId: string): Club[]`
  - `takeOverClubAfterSacking(world: WorldSnapshot, newClubId: string): { club?: Club; error?: string }`
  - Extended `DayTickStopReason`: `'USER_MATCH' | 'MANDATORY_INBOX' | 'DEADLINE_DAY' | 'SACKED' | 'SEASON_COMPLETE' | 'NONE'`

- [ ] **Step 1: Write failing tests in `packages/engine/src/__tests__/ai-market-and-manager.test.ts`**

Test:
1. AI Transfer Market across a 60-day Summer window (`July 1 → Sept 1`): completes realistic AI transfers/loans (> 25 deals across Europe in a 60-day run), never drops any AI club below 18 players or 2 GKs (Review Focus #3), never pushes AI `transferBudgetUsd` negative, and respects max incoming-bid rate to user club.
2. Shortlist Swoop & 6-Month Contract Expiry Alerts: starring a player who receives an AI bid or enters final 6 months posts a `TRANSFER` swoop alert; on Jan 1, user squad contracts expiring `June 30` trigger a single clean `TRANSFER` warning summary.
3. Manager Performance & Losing-Streak Sacking (Review Focus #5):
   - Simulating 2, 3, 4, and 5 consecutive league defeats applies escalating penalties (`-2`, `-5`, `-9`, `-13` extra per tier), drops `boardConfidence` below 30 and issues a 3-match Board Ultimatum, and failing the ultimatum / dropping into `< 25` triggers `managerState.status === 'SACKED'` and `stopReason === 'SACKED'`.
   - Winning resets `lossStreak` to `0` and improves confidence.
   - `findAvailableTakeoverClubs` returns eligible clubs and `takeOverClubAfterSacking` switches cleanly with `boardConfidence: 65` and `status: 'ACTIVE'`.
4. `advanceOneDay` integration: stops with `DEADLINE_DAY` on `YYYY-09-01`, triggers monthly finance tick on `YYYY-MM-01`, pays matchday revenue/bonuses/clauses inside `applyMatchReportToWorld`, and `rolloverSeason` lands on `(Y+1)-07-01`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/ai-market-and-manager.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `ai-market.ts`, `manager-performance.ts`, and wire `day-tick.ts` & `standings.ts`**

- Keep `advanceOneDay` deterministic (fork RNG per sub-step) and fast (< 25ms/day).
- Update `rolloverSeason` in `standings.ts` to jump to `${nextSeasonYear}-07-01`, call `computeRolloverPrizeAndBudgets`, `settleSeasonRolloverTransfersAndLoans`, and refresh `boardExpectations`.

- [ ] **Step 4: Run all engine tests & build**

Run: `npm --workspace=@fm-web/engine test -- --run && npm --workspace=@fm-web/engine run build`
Expected: PASS (all engine suites green).

- [ ] **Step 5: Commit**

```bash
git add packages/engine/src
git commit -m "feat(engine): add AI transfer market, shortlist/expiry alerts, manager scoring & sacking, and day-tick wiring"
```

---

### Task 5: Per-Save SQLite Schema, Auto-Migration & Persistence Round-Trip

**Files:**
- Modify: `apps/server/src/db/save-schema.ts`
- Modify: `apps/server/src/db/save-mappers.ts`
- Modify: `apps/server/src/db/save-db.ts`
- Test: `apps/server/src/__tests__/m2-persistence.test.ts`

**Interfaces:**
- Consumes: Task 1–4 engine types & `WorldSnapshot`.
- Produces:
  - Drizzle tables in `save-schema.ts`: extended `metaState` (`managerStateJson`), `inboxMessages` (`relatedOfferId`), `transferOffers` (new negotiation columns), plus `contractNegotiations`, `activeLoans`, `pendingTransfers`, `installmentSchedules`, `transferClauses`, `transferHistory`, `shortlist`, `financeLedger`.
  - Auto-migration in `openSaveDb` (`ensureMilestone2Schema(sqlite)`) running idempotent `CREATE TABLE IF NOT EXISTS` + `PRAGMA table_info(...)`-guarded `ALTER TABLE ADD COLUMN`.
  - Full hydration & save in `loadWorldSnapshot` / `saveWorldSnapshot` (including automatic one-time Free Agent & `boardExpectations` backfill when loading a legacy Milestone 1 save with 0 Free Agents).

- [ ] **Step 1: Write failing tests in `apps/server/src/__tests__/m2-persistence.test.ts`**

Test:
1. Full round-trip: save and reload a `WorldSnapshot` populated with `transferOffers`, `contractNegotiations`, `activeLoans`, `pendingTransfers`, `installmentSchedules`, `transferClauses`, `transferHistory`, `shortlist`, `financeLedger`, `boardExpectations`, `managerState`, and `InboxMessage.relatedOfferId`; assert exact equality after reload.
2. Legacy Milestone 1 save auto-migration (Review Focus #1): construct a raw SQLite `.db` using ONLY Milestone 1 DDL (`schema_version = 1`, no `manager_state_json`, no `related_offer_id`, no Milestone 2 tables, 0 Free Agents), open it via `openSaveDb` + `loadWorldSnapshot`, verify zero errors, all existing clubs/players preserved, Milestone 2 tables present, and Free Agents + `boardExpectations` + default `managerState` initialized cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/m2-persistence.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement schema, mappers, and idempotent auto-migration in `save-schema.ts`, `save-mappers.ts`, `save-db.ts`**

- Bump `schemaVersion` to `2` on migrated saves; ensure `saveWorldSnapshot` commits all Milestone 2 tables inside the existing single atomic SQLite transaction.

- [ ] **Step 4: Run server persistence tests & typecheck**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/m2-persistence.test.ts src/__tests__/save-db.test.ts && npm --workspace=@fm-web/server run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/db apps/server/src/__tests__/m2-persistence.test.ts
git commit -m "feat(server): add Milestone 2 SQLite persistence and Milestone 1 save auto-migration"
```

---

### Task 6: Transfers, Contracts, Shortlist, Finances & Manager REST APIs

**Files:**
- Create: `apps/server/src/routes/transfers.ts`
- Create: `apps/server/src/routes/finances.ts`
- Modify: `apps/server/src/routes/game.ts`
- Modify: `apps/server/src/app.ts`
- Test: `apps/server/src/__tests__/m2-api.test.ts`

**Interfaces:**
- Consumes: Task 2–5 engine & persistence functions.
- Produces:
  - `registerTransferRoutes(app, metaDb, config)`:
    - `GET /api/saves/:saveId/transfers/search`
    - `GET /api/saves/:saveId/transfers/hub`
    - `POST /api/saves/:saveId/transfers/offers`
    - `POST /api/saves/:saveId/transfers/offers/:offerId/respond`
    - `PUT /api/saves/:saveId/transfers/players/:playerId/status`
    - `POST /api/saves/:saveId/transfers/loans/:loanId/exercise-buy`
    - `POST /api/saves/:saveId/transfers/loans/:loanId/recall`
    - `POST /api/saves/:saveId/transfers/shortlist/:playerId` & `DELETE /api/saves/:saveId/transfers/shortlist/:playerId`
    - `POST /api/saves/:saveId/contracts/start`
    - `POST /api/saves/:saveId/contracts/:negotiationId/offer`
    - `POST /api/saves/:saveId/contracts/:negotiationId/withdraw`
  - `registerFinanceRoutes(app, metaDb, config)`:
    - `GET /api/saves/:saveId/finances`
    - `PUT /api/saves/:saveId/finances/budget-split`
    - `POST /api/saves/:saveId/manager/take-job`
  - Extended `GET /api/saves/:saveId/dashboard` & `POST /api/saves/:saveId/continue` in `routes/game.ts` (adds `transferWindow`, `activeTransferAlertsCount`, `ffpStatus`, `managerPerformance`, `availableTakeoverClubs`, stops on `DEADLINE_DAY` / `SACKED`).

- [ ] **Step 1: Write failing API integration tests in `apps/server/src/__tests__/m2-api.test.ts`**

Test via Fastify `app.inject`:
1. Unauthenticated requests to `/transfers/*`, `/contracts/*`, `/finances`, `/manager/take-job` return `401`; traversal `saveId` returns `400`.
2. Full transfer lifecycle: search players → submit transfer offer (countered) → submit improved counter (accepted → `CONTRACT_STAGE`) → start Agent Contract Room → submit acceptable contract → player moves to user club, budgets & `transfer_history` & `finance_ledger` updated and persisted.
3. Free Agent signing & Bosman pre-contract flow + Shortlist add/remove + Loan recall during open window.
4. Budget slider (`PUT /finances/budget-split`) enforces committed-wage and reserved-transfer guardrails (`400` on violation, `200` on valid move).
5. FFP `EMBARGO` (Review Focus #4): blocks cash transfer bids (`400`), still allows `$0` Free Agent signing & player sales; selling back into compliance unblocks bids immediately.
6. Sacking & takeover (Review Focus #5): when `managerState.status === 'SACKED'`, `POST /continue` returns `stopReason: 'SACKED'` and `POST /manager/take-job` switches `userClubId` + updates `meta.db` save summary cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/m2-api.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `routes/transfers.ts`, `routes/finances.ts`, and wire `routes/game.ts` & `app.ts`**

- Enforce FFP embargo, transfer budget reservations, ownership checks, and Zod payload validation on every route.

- [ ] **Step 4: Run server tests & build**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/m2-api.test.ts src/__tests__/api-auth-and-saves.test.ts && npm --workspace=@fm-web/server run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add Transfers, Contracts, Shortlist, Finances, and Manager Takeover REST APIs"
```

---

### Task 7: Web API Client, Zustand Store & Shell / Inbox / Squad / Profile Integration

**Files:**
- Modify: `apps/web/src/api/client.ts`
- Modify: `apps/web/src/store/gameStore.ts`
- Modify: `apps/web/src/components/layout/AppShell.tsx`
- Modify: `apps/web/src/App.tsx`
- Modify: `apps/web/src/pages/InboxPage.tsx`
- Modify: `apps/web/src/pages/SquadPage.tsx`
- Modify: `apps/web/src/pages/PlayerProfilePage.tsx`
- Test: update/extend `apps/web/src/__tests__/app-shell.test.tsx`

**Interfaces:**
- Consumes: Task 6 REST APIs.
- Produces:
  - Typed Milestone 2 client methods on `apiClient` (`searchTransferPlayers`, `getTransfersHub`, `createTransferOffer`, `respondTransferOffer`, `updatePlayerTransferStatus`, `exerciseLoanBuyOption`, `recallLoan`, `addShortlist`, `removeShortlist`, `startContractNegotiation`, `submitContractOffer`, `withdrawContractNegotiation`, `getFinances`, `updateBudgetSplit`, `takeManagerJob`).
  - `NavTab` extended with `'transfers' | 'finances'`, plus store state/actions for opening negotiation modals from anywhere (`openTransferModal(player)`, `openContractModal(input)`).
  - Top bar Manager Grade / Board Confidence pill, Deadline Day banner, Inbox inline Accept/Negotiate/Reject/Defer controls for `relatedOfferId`, Squad `LOAN IN`/`LOAN OUT`/`Expiring ≤ 6m` badges, Player Profile action buttons (*Make Offer*, *Approach to Sign*, *Offer Contract*, *Shortlist*).

- [ ] **Step 1: Write failing shell/integration tests in `apps/web/src/__tests__/app-shell.test.tsx`**

Test:
1. Sidebar renders **Transfers** (with active alert badge) and **Finances** tabs; top header displays live Manager Grade / Board Confidence badge and Deadline Day banner when `dashboard.transferWindow.isDeadlineDay` is `true`.
2. `InboxPage` renders inline **Accept / Negotiate / Reject** buttons on a `TRANSFER` message with `relatedOfferId`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/web test -- --run src/__tests__/app-shell.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Update `client.ts`, `gameStore.ts`, `AppShell.tsx`, `App.tsx`, `InboxPage.tsx`, `SquadPage.tsx`, `PlayerProfilePage.tsx`**

- Mount lazy/clean placeholders or full views for `TransfersPage`, `FinancesPage`, `SackedModal` wired cleanly via `gameStore` (Tasks 8 & 9 implement the full pages/modals).

- [ ] **Step 4: Run web tests & typecheck**

Run: `npm --workspace=@fm-web/web test -- --run src/__tests__/app-shell.test.tsx && npm --workspace=@fm-web/web run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): wire Milestone 2 API client, store actions, shell navigation, and Inbox/Squad/Profile hooks"
```

---

### Task 8: Transfers Hub Page & Live Negotiation Modals (Club Transfer/Loan + Agent Contract)

**Files:**
- Create: `apps/web/src/pages/TransfersPage.tsx`
- Create: `apps/web/src/components/transfers/TransferNegotiationModal.tsx`
- Create: `apps/web/src/components/transfers/ContractNegotiationModal.tsx`
- Modify: `apps/web/src/App.tsx` (mount modals globally so Player Profile, Inbox, and TransfersPage all launch the same rooms seamlessly)
- Test: `apps/web/src/__tests__/transfers-ui.test.tsx`

**Interfaces:**
- Consumes: Task 7 `apiClient` & `useGameStore`.
- Produces:
  - `TransfersPage` (5 tabs: `Player Search`, `Shortlist`, `Active Deals & Loans`, `Squad Status`, `Transfer History`; filters for position, age, max value, Free Agents, Expiring ≤ 6m, Listed; Offer-to-Clubs, Recall from Loan, Exercise Buy Option controls).
  - `TransferNegotiationModal` (Permanent / Loan toggle, upfront fee, 12/24/36m installments, bonuses, sell-on %, loan wage split + monthly fee + buy option/obligation, club patience progress bar, live round-by-round transcript, "Proceed to Contract Talks" CTA on acceptance).
  - `ContractNegotiationModal` (weekly wage USD, contract years 1–5, agreed playing time, bonuses, release clause, signing bonus, agent patience bar, live round-by-round transcript, wage-cap & FFP alerts).

- [ ] **Step 1: Write failing UI tests in `apps/web/src/__tests__/transfers-ui.test.tsx`**

Test:
1. `TransfersPage` searches players, toggles Shortlist star, filters Free Agents & Bosman-eligible players, and shows active loans with **Recall** / **Exercise Buy Option** buttons.
2. `TransferNegotiationModal` submits an initial bid, displays the AI club's counter-offer & updated patience bar, accepts/counters to `'CONTRACT_STAGE'`, and transitions to `ContractNegotiationModal`.
3. `ContractNegotiationModal` displays agent opening demands, submits a contract offer, shows completion banner on signature, and refreshes squad/budgets.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/web test -- --run src/__tests__/transfers-ui.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `TransfersPage.tsx`, `TransferNegotiationModal.tsx`, `ContractNegotiationModal.tsx`, and mount modals in `App.tsx`**

- Follow FM-Web's dark high-density Tailwind v4 styling and USD formatting (`$45.0M`, `$185K/wk`).

- [ ] **Step 4: Run web tests & typecheck**

Run: `npm --workspace=@fm-web/web test -- --run && npm --workspace=@fm-web/web run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): build Transfers hub, live Club Transfer/Loan room, and Agent Contract negotiation room"
```

---

### Task 9: Finances Hub, Live Budget Slider, Board & Manager Performance Card & Sacked Recovery Modal

**Files:**
- Create: `apps/web/src/pages/FinancesPage.tsx`
- Create: `apps/web/src/components/manager/SackedModal.tsx`
- Modify: `apps/web/src/App.tsx` (render `FinancesPage` & `SackedModal` when `managerPerformance.status === 'SACKED'`)
- Test: `apps/web/src/__tests__/finances-and-manager-ui.test.tsx`

**Interfaces:**
- Consumes: Task 7 `apiClient` & `useGameStore`.
- Produces:
  - `FinancesPage` (Balance / Transfer Budget / Weekly Wage Spend vs Cap / FFP Status KPIs, interactive Transfer ↔ Wage budget slider with live `$52 ↔ $1/wk` preview & Save button, **Board & Manager Performance** card showing score `0–100`, grade `A+`–`F`, league target vs position, losing-streak / active ultimatum alert, Monthly & Season Income vs Expense breakdown table, active installments & transfer clauses list).
  - `SackedModal` (displays final Manager Grade, career W-D-L record, dismissal reason, selectable list of available clubs to take over via `takeManagerJob`, plus Return to Save Manager button).

- [ ] **Step 1: Write failing UI tests in `apps/web/src/__tests__/finances-and-manager-ui.test.tsx`**

Test:
1. `FinancesPage` renders USD KPI cards, FFP status (`COMPLIANT` / `AT_RISK` / `EMBARGO`), Board & Manager Performance grade/ultimatum alert, monthly/season P&L rows, and dispatches `PUT /finances/budget-split` when adjusting and saving the Transfer ↔ Wage slider.
2. `SackedModal` (Review Focus #5) renders when `managerPerformance.status === 'SACKED'`, displays final grade & dismissal reason, and calls `takeManagerJob` when selecting an available club.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/web test -- --run src/__tests__/finances-and-manager-ui.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `FinancesPage.tsx`, `SackedModal.tsx`, and wire into `App.tsx`**

- Ensure responsive layout on desktop, tablet, and phone viewports with USD `$` formatting and clear FFP / ultimatum color semantics.

- [ ] **Step 4: Run full monorepo typecheck, build, and tests**

Run: `npm run typecheck && npm run build && npm test`
Expected: PASS (all engine, server, and web test suites green, zero TS errors, clean production Vite + server build).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): add Finances hub, budget slider, Board/Manager Performance card, and Sacked recovery modal"
```
