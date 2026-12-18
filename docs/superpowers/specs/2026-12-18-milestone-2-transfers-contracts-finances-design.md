# FM-Web — Milestone 2: Transfers, Contracts & Club Finances Design Specification

**Date:** 2026-12-18  
**Status:** Approved (Ready for Implementation Plan)  
**Parent Spec:** `docs/superpowers/specs/2026-12-18-fm-web-design.md` (Section 5.1, Section 6, Section 10 Milestone 2)  
**Currency / Language / Port:** USD (`$`), English (`EN`) only, single-port Fastify server (default `7779`)

---

## 1. Intent & Why

Milestone 1 delivered a complete playable season with real-world FC 27/26 data, tactics, and the 22-agent 2D Match Day engine, but squads are static across the season and club budgets do not move. Milestone 2 adds the defining Football Manager management loop outside matchday: **buying, selling, and loaning players through live FM-style negotiations, renewing contracts, signing Free Agents & Bosman pre-contracts, watching an active AI transfer market across Europe, and managing club finances under a live Transfer ↔ Wage budget slider and unified FFP rules.**

Because FM-Web is played single-player across multiple devices (laptop, tablet, phone via Cloudflare Tunnel or Tailscale), every negotiation, offer, loan, pending arrival, and financial ledger entry must persist live in the per-save SQLite database so switching devices mid-negotiation never loses progress.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Real Nation-Specific Transfer Windows & Deadline Day:** Summer and Winter transfer windows for England, Spain, France, Italy, and Germany; Deadline Day surfaces an explicit banner/pause so the user can execute multiple last-minute deals before advancing past cutoff.
- **Full FM-Style Live Negotiations (User Decision — Option 1):**
  - *Club Transfer / Loan Negotiation Room:* Multi-round live negotiation with the selling club (upfront fee, 12/24/36-month installments, appearance/goal bonuses, sell-on %, loan wage split, monthly loan fee, optional/mandatory buy clause, and a visible club patience meter).
  - *Agent Contract Negotiation Room:* Multi-round live negotiation with the player's agent (weekly wage in USD, contract length 1–5 years, agreed playing time, appearance/goal/clean-sheet bonuses, release clause, and agent patience meter) — used both for incoming signings and renewing your own squad.
- **Selling Players & Incoming AI Offers:** Transfer-list / loan-list own players, set asking prices, "Offer to Clubs" to trigger AI interest, and respond to incoming AI bids directly from the Inbox or Active Deals tab (`MANDATORY_INBOX` pause).
- **Free Agents & Bosman Pre-Contracts:** Dedicated Free Agent pool (`clubId: 'free-agent'`) signable year-round, plus Bosman pre-contracts for players in the final 6 months of their contract (arriving July 1 with $0 transfer fee).
- **Realistic AI Transfer Market:** AI clubs across all 10 playable divisions + outer-world clubs identify positional needs, bid/loan/sign free agents during windows, and respect budgets and minimum squad depth.
- **Club Finances, Budget Slider & Unified FFP:** Live Transfer ↔ Wage budget slider, monthly/season P&L ledger (gate receipts, TV/broadcast, sponsorship, player/staff wages, transfer fees, installments, loan fees), and a unified FFP sustainability status (`COMPLIANT` / `AT_RISK` / `EMBARGO`).
- **Manager Performance Scoring & Board Sacking Risk (User Addition):** AI scoring of manager performance (`0–100` score + letter grade `A+`–`F` and `boardConfidence`) updated after every match and monthly finance check; repeated losing streaks apply escalating penalties, trigger board warnings/ultimatums, and raise the probability of being sacked (with an immediate option to take over another club in the same career save or restore a checkpoint).
- **Transfer Shortlist, Contract Expiry Warnings & Loan Recall (Approved Additions):** Starred **Shortlist** with Inbox swoop alerts (transfer-listed, Bosman-eligible, or rival AI bids), 6-month **Squad Contract Expiry** alerts so key players are never lost for free by surprise, and `Loaned In` / `Loaned Out` badges with **Recall from Loan** during open transfer windows.
- **Seamless Save Compatibility:** Existing Milestone 1 `.db` saves auto-migrate cleanly on open with zero data loss.

### Non-Goals (Deferred to Milestones 3–5)
- Progressive scouting reports & attribute masking (Milestone 3 — in Milestone 2, Player Search displays full player data across all 10 leagues, outer-world clubs, and Free Agents; Milestone 3 layers masking on top).
- Staff hiring/firing UI and coach/physio recruitment (Milestone 3 — staff wages are included in monthly expenses, but hiring UI stays in Milestone 3).
- Player happiness promises / 1-on-1 locker-room chats after rejected transfer bids (Milestone 4 — Milestone 2 applies clean morale deltas on rejected bids or transfer-listing without full chat trees).
- UK work permits, non-EU registration quotas, or 25-man squad registration paperwork (permanently excluded per master spec's Unified Streamlined Ruleset).

### Anti-Goals (What Would Make Milestone 2 Fail)
- **Broken Transfer Economy:** AI clubs buying 5 goalkeepers, stripping a club below 18 players / 2 GKs, selling 88-rated stars for $2M, or paying $100M for 35-year-old backups.
- **Unplayable UI Blocking:** Getting soft-locked by an expired mandatory transfer inbox item or unable to buy players because a valid budget slider adjustment wasn't reflected immediately.
- **Lost State Across Devices:** Holding live multi-round negotiations only in server RAM so switching from laptop to phone resets the deal.
- **Breaking Existing Saves:** Crashing when opening a Milestone 1 save file created before Milestone 2.

---

## 3. Global Constraints

- **Pure Engine Boundary:** All transfer valuation, AI club/agent negotiation logic, window calendars, AI market ticks, loan/Bosman settlement, and financial P&L/FFP math MUST live in `packages/engine` with **zero DOM or Node I/O imports** and **100% seeded PRNG determinism**.
- **Currency & Language:** USD (`$`) everywhere, English (`EN`) only.
- **Auth & Security:** Every new `/api/saves/:saveId/transfers/*`, `/contracts/*`, and `/finances/*` route sits behind `createRequireAuthHook`, validates `saveId` with `assertSafeId`, validates all payloads with Zod, and enforces server-side budget/window/FFP/ownership checks (never trusting client calculations).
- **Live-Commit SQLite:** Every accepted/countered/cancelled negotiation, budget slider move, and day-tick transfer/finance update commits atomically to `data/saves/<saveId>.db`.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **Approach A — Pure Engine Modules + Normalized SQLite Tables** | Keep 100% of valuation, negotiation AI, AI market ticks, loan/Bosman settlement, and P&L/FFP logic in `packages/engine`; store offers, live contract sessions, active loans, pending transfers, installment schedules, and monthly finance ledger rows in normalized per-save SQLite tables auto-migrated via `CREATE TABLE IF NOT EXISTS`. | Slightly more SQLite schema/mapper code upfront, **but** negotiations survive device switches & restarts, engine remains 100% deterministic & unit-testable, existing Milestone 1 saves auto-migrate cleanly, and Milestones 3–4 plug directly into the same tables. | **Selected (User Approved)** |
| **Approach B — In-Memory Negotiation Sessions** | Hold live club/agent negotiation state in Fastify server RAM and persist only finalized deals. | Less schema boilerplate, **but** switching devices or restarting the server mid-negotiation wipes active rooms, violating FM-Web's cross-device design. | Rejected |
| **Approach C — Single JSON Blob on `meta_state`** | Pack loans, pending transfers, negotiations, and finance history into one JSON column on `meta_state`. | Fastest initial glue, **but** violates "no schema rewrites between milestones" and makes Milestones 3–4 finance/staff queries brittle. | Rejected |

---

## 5. System Design (Approach A)

### 5.1 Transfer Windows, Off-Season Calendar & Deadline Day

**Off-Season & Season Start Calendar (User Decision — Option 1):**
- New careers start on **`YYYY-07-01`** (start of the Summer transfer window, ~6 weeks before Matchday 1).
- League fixtures finish in late May (`SEASON_COMPLETE`). Clicking **Start Next Season** (`rolloverSeason`) skips empty June days, settles end-of-season financial & contract events in one clean atomic batch (league prize money → promotion/relegation → fresh next-season budgets → June 30 contract expiries to Free Agents → loan returns & mandatory buyouts → July 1 Bosman & pending Summer arrivals), and lands on **`(Y+1)-07-01`** — giving a full **2-month Summer transfer window (`July 1 → Sept 1`)** every season.
- During May (last 30 days of a loan), any active user loan with an `optionalBuyFeeUsd` triggers an Inbox reminder so the user can exercise the buy option before `rolloverSeason` returns the player on July 1.

Nation-specific windows per `seasonYear` (where season `Y` spans July `Y` → June `Y+1`):

| Nation | Summer Window | Winter Window |
|---|---|---|
| England (`ENG`) | `Y-07-01` → `Y-09-01` | `(Y+1)-01-01` → `(Y+1)-02-02` |
| Spain (`ESP`) | `Y-07-01` → `Y-09-01` | `(Y+1)-01-02` → `(Y+1)-02-02` |
| France (`FRA`) | `Y-07-01` → `Y-09-01` | `(Y+1)-01-01` → `(Y+1)-02-02` |
| Italy (`ITA`) | `Y-07-01` → `Y-09-01` | `(Y+1)-01-02` → `(Y+1)-02-02` |
| Germany (`GER`) | `Y-07-01` → `Y-09-01` | `(Y+1)-01-01` → `(Y+1)-02-02` |

- **Registration Rule:** A permanent or loan transfer executes **immediately** only if the **buying/borrowing club's** nation transfer window is open on `currentDate`.
- **Outside-Window Agreements:** Clubs may still negotiate and agree transfers outside the window; agreed deals are stored in `pending_transfers` and execute automatically on the first day of the buying club's next open window (transfer fee and budget reservation are locked at agreement time so funds cannot be double-spent).
- **Free Agents:** Players with `clubId === 'free-agent'` may be signed and registered immediately **year-round** (subject only to wage budget and FFP).
- **Deadline Day:** On the final day of the user's nation's Summer or Winter window, `advanceDay` posts a `TRANSFER` inbox alert (`mandatoryAction: false`, plus a prominent **Transfer Deadline Day** top banner in the UI) and stops multi-day `advanceUntil` loops at Deadline Day so the user can execute multiple same-day deals before clicking Continue past the deadline.

### 5.2 Free Agents & Bosman Pre-Contracts

- **Free Agent Pool:**
  - World generator seeds ~40 realistic unattached players (`clubId: 'free-agent'`) across all positions (mix of veterans, mid-tier depth, and young prospects), and on every July 1 season rollover any player whose `contractExpiry <= YYYY-06-30` without a renewal or Bosman deal becomes a Free Agent (`clubId: 'free-agent'`, `wageWeeklyUsd: 0`).
  - Existing Milestone 1 saves with 0 free agents receive a deterministic one-time seed of free agents when opening the Transfers hub or migrating schema version `1 → 2` (so existing saves immediately have Free Agents available!).
- **Bosman Pre-Contracts:**
  - Any player under contract at another club whose `contractExpiry` is within **183 days (6 months)** of `currentDate` (e.g., from January 1 onward for a `June 30` expiry) and has no pending transfer is eligible for a **Direct Contract Approach** (`$0` transfer fee, skipping the selling club).
  - If the agent agrees, a `pending_transfers` record of type `'BOSMAN'` is created with `effectiveDate: player.contractExpiry` (or next day, `YYYY-07-01`) and `feeUsd: 0`; on `effectiveDate`, the player moves automatically to the new club under the agreed contract terms.

### 5.3 Player Valuation, Squad Status & Listing

Add optional transfer-status fields to `Player` (stored in `players.extras_json` to keep existing `players` table columns 100% untouched):
- `transferStatus?: 'NONE' | 'TRANSFER_LISTED' | 'LOAN_LISTED' | 'NOT_FOR_SALE'`
- `askingPriceUsd?: number | null`
- `sellOnClubId?: string | null` *(tracks recipient club for active `sellOnPct` resale payouts `[Builder-Check Call]`)*
- `loanInfo?: { parentClubId: string; startDate: string; endDate: string; wageSplitPct: number; monthlyFeeUsd: number; optionalBuyFeeUsd: number | null; mandatoryBuyFeeUsd: number | null; recallable: boolean } | null`

**Valuation Model (`calculatePlayerValuation` in `packages/engine`):**
- Computes a fair baseline value from `CA`, `PA`, `age` curve (peak 23–27, youth potential premium ≤ 22, aging discount ≥ 30), remaining contract months (sharp drop under 12 months, near-zero under 6 months), league/club reputation, and `transferStatus` (`TRANSFER_LISTED` applies 15–25% discount; `NOT_FOR_SALE` / key starter applies 25–45% markup; `releaseClauseUsd` caps the required upfront fee when triggered!).
- **Offer to Clubs:** Clicking *Offer to Clubs* on any user player sets `transferStatus` (`TRANSFER_LISTED` or `LOAN_LISTED`) and `askingPriceUsd`, and immediately evaluates 1–3 realistic interested AI clubs (with budget & positional need) that submit incoming offers within 0–2 days.

### 5.4 Live Club Transfer & Loan Negotiation Room

State machine persisted in `transfer_offers`:
- **Statuses:** `'NEGOTIATING' | 'COUNTERED' | 'ACCEPTED' | 'REJECTED' | 'WALKED_AWAY' | 'WITHDRAWN' | 'EXPIRED' | 'CONTRACT_STAGE' | 'COMPLETED'`
- **Offer Structure:**
  - `offerType`: `'PERMANENT' | 'LOAN'`
  - `upfrontFeeUsd`: immediate cash fee (for `PERMANENT`)
  - `installments`: `{ amountUsd: number; months: 12 | 24 | 36 }` (counts against transfer budget at 100% on commitment to prevent infinite debt exploits; cash leaves `balanceUsd` in monthly installments via `installment_schedules`)
  - `bonuses`: `{ afterAppearances?: { count: number; amountUsd: number }; afterGoals?: { count: number; amountUsd: number } }` (valued by AI at ~55% probability-weighted face value)
  - `sellOnPct`: `0 | 10 | 15 | 20 | 25` (valued by AI as a percentage of projected future resale for players ≤ 26)
  - For `LOAN`: `loanWageSplitPct` (0–100%), `monthlyLoanFeeUsd`, `optionalBuyFeeUsd`, `mandatoryBuyFeeUsd`, `loanEndDate` (end of current season `YYYY-06-30`)
  - `round`: `1..5`, `patience`: `0..100`, `lastActor`: `'USER' | 'AI'`, `negotiationLog`: compact round-by-round history
- **AI Club Response Logic (Pure Engine):**
  - Computes effective total valuation of user's bid (`upfront + 0.88 * installments + expectedBonuses + sellOnValue`).
  - **Release Clause Trigger:** If `offerType === 'PERMANENT'` and `player.releaseClauseUsd` exists and `upfrontFeeUsd >= player.releaseClauseUsd`, the selling club **must accept immediately** (`status = 'CONTRACT_STAGE'`).
  - **Guardrails:** Selling AI club rejects outright if selling would drop it below 18 players or 2 GKs (unless user triggers a release clause).
  - **Patience & Countering:**
    - Bid ≥ 100% of AI target → `ACCEPTED` → advances to `'CONTRACT_STAGE'`.
    - Bid 75%–99% of AI target → AI sends a concrete `COUNTERED` proposal moving partway toward the user's bid, dropping patience by `15–25`.
    - Bid 55%–74% → AI counters firmly near its asking price, dropping patience by `30–45`.
    - Bid < 55% or `patience <= 0` or `round > 5` → `WALKED_AWAY` (cooldown 14 days before re-approaching that club for that player).
- **Incoming AI Bids for User Players `[Builder-Check Call]`:**
  - AI clubs submit offers to the user club → `status = 'NEGOTIATING'`, `lastActor = 'AI'`, creates a `TRANSFER` inbox message with `mandatoryAction: true` and `relatedOfferId`.
  - Keeping Milestone 1's non-soft-locking pause behavior: `Continue` stops once when the bid arrives so the user never misses it; opening the Inbox message (or clicking **Accept / Negotiate / Reject / Defer**) clears the `Continue` block while keeping the offer active for **7 days** until answered or expired.
  - User can **Accept** (AI negotiates contract with player and completes deal), **Negotiate / Counter** (live multi-round room with AI buyer's patience), **Defer** (keep open up to 7 days), or **Reject** (slight morale drop if player wanted a big-club move).

### 5.5 Live Agent Contract Negotiation Room & Loan Buyout Flow

Persisted in `contract_negotiations`:
- **When Opened:**
  1. Immediately after a **permanent** transfer offer reaches `'CONTRACT_STAGE'` (user buying a player),
  2. Directly on any **Free Agent** or **Bosman-eligible** player (`≤ 6` months left),
  3. Directly on any **own squad player** (Contract Renewal),
  4. When exercising an **`optionalBuyFeeUsd`** clause on an active loan (`POST /api/saves/:saveId/transfers/loans/:loanId/exercise-buy`) `[Builder-Check Call]` — settles immediately if inside the transfer window, or queues in `pending_transfers` for the next window open if exercised in May.
- **Loan Acceptance Flow (No Parent-Contract Overwrite) `[Builder-Check Call]`:**
  - When a **loan** offer is accepted by the parent club, the player's parent contract (`wageWeeklyUsd`, `contractExpiry`) is preserved untouched. Instead of opening a 5-year salary negotiation, the engine runs an immediate player loan-willingness check against the proposed `agreedPlayingTime` and club reputation; if accepted, the loan activates immediately (or queues in `pending_transfers` until window open).
  - If the loan includes a `mandatoryBuyFeeUsd`, future permanent contract terms (fair wage + 4-year term) are pre-agreed at loan start so the permanent conversion executes automatically on July 1 rollover without blocking.
- **Willingness Check Before Opening:**
  - Evaluates club reputation vs player CA/current club reputation, league tier, and rivalry. If the player has zero interest (e.g., 88-rated starter at Real Madrid approached by a 2nd-division club), returns a clear explanation (`"Player is not currently interested in joining your club."`) rather than wasting rounds.
- **Contract Terms Negotiated:**
  - `wageWeeklyUsd` (USD/week)
  - `contractYears` (`1..5`, sets `contractExpiry` to `${seasonYear + years}-06-30`)
  - `agreedPlayingTime` (`STAR_PLAYER`, `IMPORTANT_PLAYER`, `REGULAR_STARTER`, `SQUAD_PLAYER`, `IMPACT_SUB`, `FRINGE_PLAYER`, `YOUTH_PROSPECT`)
  - `appearanceBonusUsd`, `goalBonusUsd`, `cleanSheetBonusUsd`
  - `releaseClauseUsd` (optional)
  - `signingBonusUsd` (paid upfront from `balanceUsd` and deducted from `transferBudgetUsd` on signature)
- **Agent AI & Patience (Pure Engine):**
  - Agent opens with an initial demand anchored on player CA, current wage, age, and club reputation (`1.10x–1.35x` fair wage).
  - Higher `agreedPlayingTime` or a reasonable `releaseClauseUsd` reduces wage demand; lower playing time increases wage demand.
  - Up to 5 rounds with `patience: 0..100`. Offering ≥ 97% of agent's utility threshold signs immediately; 75–96% counters toward midpoint; insulting offers (< 70%) tank patience and cause the agent to walk away (collapsing the linked transfer offer cleanly and releasing any reserved budget).
  - **Budget & FFP Gate `[Builder-Check Call]`:** Final signature verifies weekly wage spend stays within `wageBudgetWeeklyUsd` (with a clear prompt to adjust the budget slider if short) and enforces the unified FFP Embargo rule (Section 5.7): under `EMBARGO`, new cash transfer bids and paid loans are blocked, while `$0` free-agent signings, `$0`-fee loans, player sales, and own-squad renewals within `wageBudgetWeeklyUsd` remain permitted so the user can always recover.

### 5.6 AI Transfer Market Simulation

Runs inside `advanceDay` (pure engine, seeded PRNG) whenever any of the 5 nations' transfer windows is open (plus light Bosman activity Jan–May):
- **Cadence:** Evaluates a bounded subset of AI clubs per day (~8–12 clubs/day across the 196 playable + 48 outer-world clubs) so day-ticks remain fast (< 25ms) and a full Summer window produces a realistic **120–220 completed transfers & loans** across Europe (and ~40–70 in Winter).
- **Squad-Need & Affordability Model:**
  - Each AI club scores positional gaps (e.g., < 2 GKs, thin DC/ST depth, aging starter > 31, weak starting XI slot vs league average CA).
  - Searches realistic targets within its `transferBudgetUsd` and `wageBudgetWeeklyUsd` (preferring transfer-listed, loan-listed, expiring-contract, or lower-reputation-club players, plus Free Agents).
  - **Safety Invariants:** Selling AI clubs never drop below 18 squad players or 2 GKs; buying AI clubs never exceed 36 squad players or breach negative transfer budget; user's players receive occasional realistic incoming bids (especially if transfer/loan-listed or in great form, capped at max 1–2 incoming bids per week so the Inbox stays engaging, never spammy).
- **Transfer Execution (`executeTransfer` shared pure function):**
  - Moves `player.clubId`, assigns a clean unique `shirtNumber`, removes departed player from old club's `tactics.slots`/`benchIds` (and auto-fills any vacated starter slot on AI tactics!), updates both clubs' `balanceUsd` / `transferBudgetUsd`, logs a `transfer_history` row, records finance ledger entries, and posts Inbox news for user-club deals & headline marquee moves (fee ≥ $40M).

### 5.7 Club Finances, Transfer ↔ Wage Budget Slider, Clauses & Unified FFP

- **Cash Flow, Active Clause Payouts & Monthly Ledger (`finance_ledger`):**
  - **Matchday Revenue & Per-Match Contract Bonuses (on every played league match — both live WebSocket & background) `[Builder-Check Call]`:**
    - Home club receives `attendance * ticketPriceUsd` (scaled by league tier & club reputation, e.g., $45–$95/seat), credited immediately to `balanceUsd` under `MATCHDAY`.
    - Both clubs pay active per-match contract bonuses (`appearanceBonusUsd` for match participants, `goalBonusUsd * goals`, `cleanSheetBonusUsd` for GK/defenders on a clean sheet) logged under `CONTRACT_BONUSES`.
    - Active **`transfer_clauses`** (`afterAppearances`, `afterGoals`) increment progress after each played match; upon reaching the threshold, the payout transfers automatically from buyer to seller (`balanceUsd` + `TRANSFER_CLAUSES` ledger entries) and marks the clause `'PAID'`.
    - Active **`sellOnPct`** clauses (`player.sellOnClubId` + `player.sellOnPct`) pay out automatically inside `executeTransfer` whenever the player is resold for a cash fee, logging `TRANSFER_CLAUSES` for both clubs.
  - **Sale Proceeds & Budget Accounting `[Builder-Check Call]`:**
    - On player sales, `100%` of upfront cash credits `balanceUsd` and `80%` credits `transferBudgetUsd` immediately (installments credit `100%` `balanceUsd` + `80%` `transferBudgetUsd` on each monthly payment).
    - On outgoing purchases/loans, upfront fee + `100%` of installment commitment + `signingBonusUsd` + total season `monthlyLoanFeeUsd` deduct/reserve from `transferBudgetUsd` at agreement time; `mandatoryBuyFeeUsd` deducts from the season in which it executes (July 1 rollover).
  - **Monthly Tick (on the 1st of each month inside `advanceDay`):**
    - *Income:* Monthly TV/Broadcast installment (by league tier & reputation) + Sponsorship/Commercial installment (by club reputation & tier).
    - *Expenses:* Player wages (`sum(active squad wages * 4.33)`, adjusted for incoming/outgoing loan wage splits), Staff wages (`sum(staff wages * 4.33)`), Facility & Stadium upkeep (scaled by facility levels & stadium capacity), and due Transfer Installments + Monthly Loan Fees.
  - **Season Rollover Financial Reset (on July 1 inside `rolloverSeason`) `[Builder-Check Call]`:**
    - Awards end-of-season league finish **Prize Money** (`PRIZE_MONEY` ledger entry, scaled by league tier & final table position) into `balanceUsd`.
    - Applies promotion/relegation, then recalculates fresh next-season `transferBudgetUsd` and `wageBudgetWeeklyUsd` from the club's new tier, reputation, and healthy balance share (so promoted clubs get a real Tier 1 budget jump, relegated clubs tighten belts, and clubs never stall at `$0` in Season 2+).
    - Settles June 30 / July 1 loan returns, mandatory buyouts, expiring contracts (→ Free Agents), and July 1 Bosman / pending Summer arrivals.
- **Live Transfer ↔ Wage Budget Slider (`PUT /api/saves/:saveId/finances/budget-split`):**
  - Total allocatable pool = `transferBudgetUsd + (wageBudgetWeeklyUsd * 52)`.
  - Sliding between Transfer Budget and Annual Wage Budget converts `$52` of transfer budget ↔ `$1/week` of wage budget (standard FM 52-week annualization).
  - Guardrails: Cannot set `wageBudgetWeeklyUsd` below `currentCommittedWeeklyWageUsd` (so you can't push yourself into instant wage violation) and cannot set `transferBudgetUsd` below currently reserved pending-transfer commitments.
- **Unified FFP / Sustainability Rules `[Builder-Check Call]`:**
  - Evaluated **live** from current-season net income (`totalIncome - totalExpenses` in `finance_ledger`) and `balanceUsd` so selling players immediately lifts an embargo once back in compliance.
  - Maximum allowed season net loss scales by tier (`$35M` for Tier 1, `$12M` for Tier 2), plus a wage-to-revenue sustainability ratio (≤ 80% warning, > 95% breach when combined with negative balance).
  - Statuses:
    - `COMPLIANT` (green) — normal transfer activity.
    - `AT_RISK` (amber) — warning banner on Finances & Transfers screens ("Projected to breach FFP by $X — sell players or trim wages before season end").
    - `EMBARGO` (red) — active when current-season net loss exceeds threshold AND `balanceUsd < 0`; blocks **new cash transfer bids & paid loans**, while permitting **player sales, `$0` free-agent signings, `$0`-fee loans, and own-squad contract renewals** within `wageBudgetWeeklyUsd`. Previously agreed `pending_transfers` still complete as scheduled.

### 5.8 Manager Performance Scoring, Losing-Streak Pressure & Board Sacking (User Addition)

Evaluated purely inside `packages/engine` after every played league match (both live WebSocket matches and background AI matches) and on monthly finance checks, persisting cleanly via `clubs.board_confidence`, the existing `board_expectations` table, and a lightweight `manager_state_json` column on `meta_state`:

- **Manager Performance Score (`0–100`) & Board Confidence (`0–100`):**
  - **Club Expectation Anchor:** Each club receives a season league-position target derived from its squad reputation rank within its league (e.g., Title Challenge / Top 4 for elite clubs, Mid-Table for mid-tier clubs, Avoid Relegation for newly promoted clubs), persisted in `board_expectations`.
  - **Per-Match AI Scoring:** After each match, the engine scores the result against opponent strength (reputation delta + home/away venue):
    - Beating a stronger or equal rival boosts score (`+3` to `+6`); unexpected home losses to weaker sides hurt more (`-4` to `-7`).
    - **Escalating Losing-Streak Penalty:** Tracks consecutive league defeats (`lossStreak`):
      - 2 losses in a row: `-2` extra penalty
      - 3 losses in a row: `-5` extra penalty
      - 4 losses in a row: `-9` extra penalty
      - 5+ losses in a row: `-13` extra penalty per additional defeat
    - **League Position & Finance Modifiers:** Sitting significantly below the board's target position after matchday 6 adds gentle ongoing pressure; FFP `EMBARGO` applies a `-6` monthly confidence hit.
    - Wins reset `lossStreak` to `0`, increment `winStreak`, and rebuild confidence smoothly.
  - **Performance Bands & Letter Grade (`A+` to `F`):**
    - `75–100` (`A` / `A+`): **Untouchable / Delighted**
    - `55–74` (`B`): **Satisfied / Secure**
    - `40–54` (`C`): **Under Scrutiny**
    - `25–39` (`D`): **In Danger** — Board sends a formal `BOARD` Inbox warning (`mandatoryAction: false`); dropping below `30` issues a **3-match Board Ultimatum** (e.g., *"Collect at least 4 points from your next 3 league matches or face dismissal"*).
    - `0–24` (`F`): **Sacking Danger Zone** — Every additional defeat (especially on a `3+` losing streak) rolls a seeded deterministic sacking probability that rises steeply as `boardConfidence` falls (e.g., `20%` at confidence 24 → `55%` at 15 → `100%` at `≤ 10` or upon failing an active ultimatum).
- **AI Managers Too:** AI clubs track `boardConfidence` and `lossStreak` via the same pure scorer; when an AI club sacks its manager, a `NEWS` headline posts to the Inbox and the AI club resets confidence with a slight "new manager bounce" in morale.
- **When the User Is Sacked:**
  - Sets `managerState.status = 'SACKED'` with summary stats (record, final grade, reason) and opens a **Sacked by the Board** overlay with two clean recovery paths so the career save is never dead-ended:
    1. **Take Over Another Club** in the same save world (shows clubs currently looking for a manager / under pressure across the 10 divisions, switching `userClubId` and resetting `boardConfidence` to a fresh `65`).
    2. **Load a Checkpoint / Start a New Career.**
  - *(Milestone 4 later expands this into full Job Applications, Board Interviews, and Staff-to-Board Negotiations.)*

### 5.9 Persistence & Backward-Compatible SQLite Schema

All existing Milestone 1 tables remain untouched. `SAVE_DDL` adds idempotent `CREATE TABLE IF NOT EXISTS` tables + safe column additions for `meta_state`, `transfer_offers`, and `inbox_messages`:
- **`meta_state`** *(existing table, extended safely via `ALTER TABLE` if column missing)*: add `manager_state_json TEXT` (stores `performanceScore`, `grade`, `lossStreak`, `winStreak`, `ultimatum`, `status: 'ACTIVE' | 'SACKED'`, `sackReason`, `careerRecord`).
- **`board_expectations`** *(existing Milestone 1 forward-ready table)*: populated on career creation & July 1 rollover with each club's league-position target and updated with live `boardConfidence` & status (`ON_TRACK` / `AT_RISK` / `FAILED`).
- **`inbox_messages`** *(existing table, extended safely via `ALTER TABLE` if column missing)*: add `related_offer_id TEXT` (for inline Accept/Negotiate/Reject buttons on incoming bids).
- **`transfer_offers`** *(existing table, extended safely via `ALTER TABLE` if columns missing)*: add `monthly_loan_fee_usd`, `loan_end_date`, `round`, `patience`, `last_actor`, `negotiation_log_json`, `asking_price_usd`.
- **`contract_negotiations`**: `id`, `player_id`, `club_id`, `linked_offer_id`, `negotiation_type` (`'TRANSFER' | 'FREE_AGENT' | 'BOSMAN' | 'RENEWAL'`), `status`, `round`, `patience`, `current_demand_json`, `last_offer_json`, `negotiation_log_json`, `created_date`, `updated_at`.
- **`active_loans`**: `id`, `player_id`, `parent_club_id`, `borrowing_club_id`, `start_date`, `end_date`, `wage_split_pct`, `monthly_fee_usd`, `optional_buy_fee_usd`, `mandatory_buy_fee_usd`, `pre_agreed_contract_json`, `status` (`'ACTIVE' | 'COMPLETED' | 'EXERCISED'`).
- **`pending_transfers`**: `id`, `player_id`, `from_club_id`, `to_club_id`, `transfer_type` (`'PERMANENT' | 'LOAN' | 'BOSMAN'`), `effective_date`, `fee_usd`, `installment_amount_usd`, `installment_months`, `bonuses_json`, `sell_on_pct`, `contract_terms_json`, `loan_terms_json`, `status` (`'PENDING' | 'COMPLETED' | 'CANCELLED'`).
- **`installment_schedules`**: `id`, `from_club_id`, `to_club_id`, `player_id`, `monthly_amount_usd`, `remaining_months`, `next_due_date`.
- **`transfer_clauses`** `[Builder-Check Call]`: `id`, `from_club_id`, `to_club_id`, `player_id`, `clause_type` (`'AFTER_APPEARANCES' | 'AFTER_GOALS'`), `threshold`, `current_progress`, `payout_usd`, `status` (`'ACTIVE' | 'PAID' | 'EXPIRED'`).
- **`transfer_history`**: `id`, `season_year`, `date`, `player_id`, `player_name`, `from_club_id`, `from_club_name`, `to_club_id`, `to_club_name`, `transfer_type`, `fee_usd`.
- **`shortlist`**: `club_id`, `player_id`, `added_date` (composite primary key `(club_id, player_id)`).
- **`finance_ledger`**: `id`, `club_id`, `season_year`, `month` (`YYYY-MM`), `date`, `category` (`'MATCHDAY' | 'TV_BROADCAST' | 'SPONSORSHIP' | 'PRIZE_MONEY' | 'PLAYER_WAGES' | 'STAFF_WAGES' | 'FACILITIES' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'INSTALLMENTS' | 'LOAN_FEES' | 'SIGNING_BONUSES' | 'CONTRACT_BONUSES' | 'TRANSFER_CLAUSES'`), `amount_usd` (positive income / negative expense), `description`.

`WorldSnapshot` adds optional fields (`transferOffers?`, `contractNegotiations?`, `activeLoans?`, `pendingTransfers?`, `installmentSchedules?`, `transferClauses?`, `transferHistory?`, `shortlist?`, `financeLedger?`, `managerState?`, `boardExpectations?`) so every Milestone 1 test and save remains 100% valid with empty defaults.

### 5.10 API & Frontend UX

**New REST Endpoints (`apps/server/src/routes/transfers.ts` & `finances.ts`):**
- `GET /api/saves/:saveId/transfers/search` — paginated/filtered player search across all clubs + Free Agents (position, age range, max value, contract expiring ≤ 6m, listed/free-agent filter, text query, sort).
- `GET /api/saves/:saveId/transfers/hub` — transfer window status + countdown/Deadline Day flag, active outgoing/incoming offers, active contract negotiations, active loans, pending transfers, and season transfer history.
- `POST /api/saves/:saveId/transfers/offers` — initiate transfer/loan bid (or trigger release clause) → returns immediate AI club live response (counter/accept/walk-away).
- `POST /api/saves/:saveId/transfers/offers/:offerId/respond` — user submits counter-offer, accepts AI counter/bid, rejects incoming bid, or withdraws.
- `PUT /api/saves/:saveId/transfers/players/:playerId/status` — set `transferStatus`, `askingPriceUsd`, and optionally `offerToClubs: true`.
- `POST /api/saves/:saveId/transfers/loans/:loanId/exercise-buy` — trigger optional buy clause on an active loan.
- `POST /api/saves/:saveId/transfers/loans/:loanId/recall` — recall a loaned-out user player during an open transfer window (when `recallable: true`).
- `POST /api/saves/:saveId/transfers/shortlist/:playerId` / `DELETE /api/saves/:saveId/transfers/shortlist/:playerId` — add/remove a player on the user's Transfer Shortlist (triggers Inbox swoop alerts when a shortlisted player is transfer-listed, enters final 6 months, or receives an AI bid).
- `POST /api/saves/:saveId/contracts/start` — open Agent Contract Room (from accepted offer, Free Agent, Bosman, or own-squad renewal) → returns agent's opening demand & patience.
- `POST /api/saves/:saveId/contracts/:negotiationId/offer` — submit live contract offer → returns agent's immediate counter, walk-away, or signed completion.
- `POST /api/saves/:saveId/contracts/:negotiationId/withdraw` — walk away from contract talks.
- `GET /api/saves/:saveId/finances` — balance, budgets, weekly wage spend vs cap, monthly/season P&L breakdown by category, upcoming installment obligations, FFP compliance summary, and **Board & Manager Performance** (`performanceScore`, `grade`, `boardConfidence`, `lossStreak`, `boardTarget`, active ultimatum).
- `PUT /api/saves/:saveId/finances/budget-split` — live Transfer ↔ Wage budget slider update.
- `POST /api/saves/:saveId/manager/take-job` — switch `userClubId` to an available club after being sacked (validating `managerState.status === 'SACKED'` and club eligibility).

**Frontend Pages & Integration (`apps/web`):**
- **Sidebar & Top Bar:** Enable **Transfers** (with live badge count for incoming AI offers / active contract talks) and **Finances** navigation items; display a compact live **Manager Grade / Board Confidence** indicator in the top header (turns amber/red during losing streaks or an active Board Ultimatum).
- **`TransfersPage.tsx`:** 5 clean tabs (`Player Search` | `Shortlist` | `Active Deals & Loans` | `Squad Status` | `Transfer History`), plus Transfer Window status bar, **Deadline Day** alert strip, `Expiring Soon` highlights, and **Recall from Loan** / **Exercise Buy Option** buttons.
- **`SquadPage.tsx`:** Display clear `LOAN IN` / `LOAN OUT` badges and `Expiring ≤ 6m` indicator badges alongside players.
- **`TransferNegotiationModal.tsx` & `ContractNegotiationModal.tsx`:** High-density FM negotiation rooms with live club/agent patience meter, round-by-round transcript, structured fee/clause/wage sliders & inputs, immediate FFP/budget warnings, and direct "Proceed to Contract Talks" handoff on accepted bids.
- **`PlayerProfilePage.tsx`:** Add direct action buttons — *Make Transfer/Loan Offer* (other clubs), *Approach to Sign* (Free Agents & Bosman ≤ 6m), and *Offer New Contract* / *Transfer Status* (own players).
- **`FinancesPage.tsx`:** Top KPI cards (Balance, Transfer Budget, Wage Spend vs Budget, FFP Status), **Board & Manager Performance** panel (score, grade, expectation vs current position, losing-streak / ultimatum status), interactive **Transfer ↔ Wage Budget Slider**, monthly/season Income vs Expense table, and active installment obligations list.
- **`SackedModal.tsx`:** Shown if the Board dismisses the manager — displays final performance grade & career record and lets the user immediately take over an available club in the same save or return to Save Manager.

---

## 6. Left to the Builder

The builder has freedom over:
- Exact valuation curve weights, AI club/agent patience decay numbers, and AI market daily attempt probabilities (provided Vitest unit & multi-window simulation tests confirm realistic market volume, sane valuations, zero squad-depth violations, and non-exploitable negotiations).
- Exact visual styling details (badges, table density, slider step increments, modal layout) consistent with FM-Web's existing dark Tailwind v4 FM theme.
- Exact pagination defaults and debounce timing on Player Search.
- Exact breakdown of monthly TV/sponsorship/upkeep constants per tier (provided a typical mid-table club roughly breaks even across a season without extreme transfers, and excessive net spending reliably triggers `AT_RISK` → `EMBARGO`).
