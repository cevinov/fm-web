# Milestone 4 Design Spec — Squad Happiness, Dynamics, Media, Board & Job Market

**Date:** 2026-12-28  
**Status:** Draft — Awaiting Approval  
**Scope:** Option A (Full FM-Faithful Milestone 4 across `@fm-web/engine`, `@fm-web/server`, and `@fm-web/web`)

---

## 1. Objective & Existing Foundations

Milestone 4 turns FM-Web's existing player morale, board confidence, and manager sacking fields into a live, interconnected human-management loop covering locker-room dynamics, playing-time promises, 1-on-1 chats, team meetings, press conferences (with AssMan delegation), board requests, and switching clubs via the job market.

### Already Built (Reused Directly — Zero Duplication)
- **Domain & Match Readiness:** `player.morale`, `player.happiness`, `player.agreedPlayingTime`, `club.tacticalCohesion`, `club.boardConfidence`, `ManagerPerformanceState`, `BoardExpectation`, `BoardUltimatum`, losing-streak confidence penalties, and sacking trigger.
- **SQLite `v3` tables:** `player_promises`, `board_expectations`, `club_delegation`, `inbox_messages`, `meta_state.manager_state_json`.
- **Match-Day:** `teamTalks` (`PRE_MATCH`, `HALF_TIME`, `FULL_TIME`) and touchline `shouts` inside `LiveMatchSession`.

---

## 2. Core Pillars & Engine Design (`packages/engine`)

All new domain types live in `packages/engine/src/types/m4.ts`; pure deterministic logic (zero DOM/Node imports, `SeededRng` only) lives in:
- `packages/engine/src/dynamics/dynamics.ts`
- `packages/engine/src/media/press.ts`
- `packages/engine/src/board/board.ts`
- `packages/engine/src/jobs/job-market.ts`

### 2.1 Playing-Time Promises & Happiness Engine
- **Playing-Time Evaluation:** Every Monday in `advanceOneDay`, evaluate each first-team player's actual league minutes share over the last 30 days / recent fixtures against `agreedPlayingTime`:
  - `STAR_PLAYER`: ≥ 75% expected minutes
  - `IMPORTANT_PLAYER`: ≥ 55%
  - `REGULAR_STARTER`: ≥ 40%
  - `SQUAD_PLAYER`: ≥ 20%
  - `IMPACT_SUB` / `FRINGE_PLAYER`: ≥ 5%
  - `YOUTH_PROSPECT`: exempt from complaint triggers in league matches
- **Promise Lifecycle:** Reuses `PlayerPromise` (`PLAYING_TIME`, `NEW_CONTRACT`, `IMPROVE_SQUAD`, `TRANSFER_LIST`, `PRAISE_PROMISE`). Active promises evaluate automatically on deadline (`targetDate`) or early fulfillment:
  - **Fulfilled:** `+12..+18` happiness & morale, clears concern.
  - **Broken:** `-18..-28` happiness & morale, spawns transfer-request concern / locker-room ripple if the player is `TEAM_LEADER` or `HIGHLY_INFLUENTIAL`.
- **Weekly Contagion:** Unhappy Team Leaders pull down locker-room morale by `-1` to `-3`/wk for players in the same social tier; happy leaders stabilize losses.

### 2.2 Locker Room Hierarchy & Cohesion
- **Deterministic Hierarchy Computation:** Assigns every first-team player a tier (`TEAM_LEADER`, `HIGHLY_INFLUENTIAL`, `INFLUENTIAL`, `OTHER`) scored from age, leadership, club tenure/reputationProxy, `ca`, and `agreedPlayingTime` (capped at 3 Team Leaders, 5 Highly Influential).
- **Social Cohesion (`0..100`):** Computed from locker-room morale balance, captain/leader happiness, recent form/winning streak, and squad turnover; updates `club.tacticalCohesion` gradually during `day-tick.ts` so dynamics directly impact `computeMatchReadiness` on matchday.
- **3 Core Summary Metrics:** `teamCohesion`, `dressingRoomAtmosphere`, `managerialSupport` (each `0..100`, with tier breakdown).

### 2.3 1-on-1 Player Chats & Team Meetings
- **1-on-1 Chats:** Structured, topic-aware dialogue options (`PLAYING_TIME`, `NEW_CONTRACT`, `MORALE_BOOST`, `PRAISE_FORM`, `CRITICISE_FORM`, `REQUEST_TRANSFER`, `FUTURE_PROMISE`). Responses scale by player personality/morale, `managerialSupport`, and `boardConfidence` / `grade`:
  - Can resolve complaints, issue a tracked `PlayerPromise` (`+60` or `+90` days), agree to transfer-list, or trigger negative reaction (`-8..-14` morale) if mishandled.
  - Per-player chat cooldown (14 days per topic) to prevent spamming morale to 100.
- **Team Meetings:** One squad-wide meeting per 21 days (or triggered after a 3+ match losing streak / title push / relegation fight) with 4 tones (`MOTIVATE`, `PRAISE_RUN`, `DEMAND_BETTER`, `TAKE_PRESSURE_OFF`) affecting squad morale, `dressingRoomAtmosphere`, and `managerialSupport`.

### 2.4 Media & Press Conferences
- **Automated Triggers in `day-tick.ts`:**
  - Pre-match press conference generated 1 day before every user fixture (3 curated questions: opponent/form, key player/tactics, squad morale/expectations).
  - Post-match press conference generated after matchday (3 curated questions reacting to the actual result, goals, red cards, or streaks).
- **Assistant Manager Delegation:** Adds `delegatePress: boolean` to `ClubDelegationSettings`. When enabled, conferences auto-resolve cleanly using the AssMan's `motivation` / `manManagement` / `tacticalKnowledge` attributes with a compact Inbox summary instead of blocking `Continue`.
- **Effects:** Answers adjust player morale (`+3..+6` / `-4..-6`), `dressingRoomAtmosphere`, `mediaHeat` (`0..100`), and `boardConfidence` (`-3..+4`).

### 2.5 Board Vision & Facility/Budget Requests
- **Board Requests (`BoardRequest`):**
  - `INCREASE_TRANSFER_BUDGET`
  - `INCREASE_WAGE_BUDGET`
  - `UPGRADE_TRAINING` (levels 1–20)
  - `UPGRADE_MEDICAL` (levels 1–20)
  - `UPGRADE_YOUTH` (levels 1–20)
  - `EXPAND_STADIUM` (adds capacity in staged cost)
- **Deterministic Evaluation:** Checks club `balanceUsd` reserve, FFP compliance status, `boardConfidence` (`>= 52..72` depending on cost), current facility level, and 60-day per-type cooldown.
- **Consequences:** Approved facility/stadium upgrades immediately deduct construction cost via `finance_ledger` and set a completion date (`targetDate`, typically 90–180 days) applied automatically in `day-tick.ts`; budget boosts reallocate from reserves cleanly. Rejected requests can offer a single **persuasion reply** (higher risk to `boardConfidence`).

### 2.6 Job Market & Club Switching
- **AI Manager Churn:** During `day-tick.ts` (every Monday + after major losing streaks) and `rolloverSeason`, struggling AI clubs across all **13 leagues (266 playable clubs)** occasionally sack their manager, creating `JobVacancy` records with realistic target expectations, budgets, and reputation gates.
- **Player Actions:**
  - Browse vacancies across all 5 nations and all tiers (including clubs willing to interview based on manager `reputation`/grade).
  - **Apply & Interview:** 3-question deterministic board interview (playing style, budget expectations, squad ambitions) producing an approval score.
  - **Accept Job Offer / Switch Clubs:** Updates `meta_state.userClubId`, resets club-scoped expectations/board hub cleanly, preserves `ManagerCareerRecord` + history log, and creates an autosave checkpoint!
  - **Resign:** Voluntarily steps down and opens the Job Market immediately so the user can pick up a new club (also works cleanly when `managerState.status === 'SACKED'`).
  - **No Dead-End State:** If the user is sacked or resigns and no big clubs are open, at least 3–5 realistic lower-tier/mid-table vacancies are always generated within their reputation band.

---

## 3. SQLite Schema `v4` & Idempotent Migration (`apps/server`)

Bump `schema_version` from `3 → 4` with idempotent `ensureMilestone4Schema` (`v1/v2/v3 → v4`, zero data loss for existing saves):
- **Alter `club_delegation`:** add `delegate_press INTEGER NOT NULL DEFAULT 0`.
- **New table `player_concerns`:** `(id, club_id, player_id, concern_type, severity, summary, created_date, status, last_chat_date, updated_at)`.
- **New table `dynamics_log`:** `(id, club_id, date, event_type, actor_id, summary, morale_delta, atmosphere_delta)`.
- **New table `press_conferences`:** `(id, club_id, fixture_id, kind, status, questions_json, answers_json, delegated, summary, created_date, completed_date)`.
- **New table `board_requests`:** `(id, club_id, request_type, status, cost_usd, payload_json, rationale, response_message, requested_date, target_date, completed_date)`.
- **New table `job_vacancies`:** `(id, club_id, league_id, tier, min_reputation, reason, posted_date, status, interview_json, offer_date, offer_expires_date)`.
- **New table `manager_history`:** `(id, club_id, club_name, league_id, start_date, end_date, reason, played, won, drawn, lost)`.

### New REST Routes
- `apps/server/src/routes/dynamics.ts`: `GET /dynamics`, `POST /dynamics/players/:id/chat`, `POST /dynamics/team-meeting`, `POST /dynamics/promises/:id/action`
- `apps/server/src/routes/media.ts`: `GET /media/conferences`, `POST /media/conferences/:id/answer`, `POST /media/conferences/:id/delegate`, `PUT /media/delegation`
- `apps/server/src/routes/board.ts`: `GET /board`, `POST /board/requests`, `POST /board/requests/:id/persuade`
- `apps/server/src/routes/jobs.ts`: `GET /jobs`, `POST /jobs/:id/apply`, `POST /jobs/:id/interview`, `POST /jobs/:id/accept`, `POST /jobs/resign`
- **Dashboard Badge Counts:** extend `/dashboard` with `openConcerns`, `pendingConferences`, `openJobs` badges.

---

## 4. Web UI (`apps/web`)

English (`EN`) only, USD (`$`) currency, matching existing dark-broadcast FM aesthetic:
1. **New `Dynamics` nav tab (`DynamicsPage.tsx`):**
   - 3 top gauges: `Team Cohesion`, `Dressing Room Atmosphere`, `Managerial Support`.
   - Hierarchy pyramid (`Team Leaders`, `Highly Influential`, `Influential`, `Other`) with morale/happiness pills.
   - Active Promises & Concerns table + 1-click **Talk to Player** modal & **Hold Team Meeting** modal.
2. **New `Media` / Press Conference drawer & Inbox hook (`PressConferenceModal.tsx`):**
   - Interactive 3-question pre-/post-match press conference modal with instant mood-impact preview, plus **Send Assistant Manager** toggle right inside the modal and Dynamics/Staff delegation bar.
3. **New `Board` nav tab (`BoardPage.tsx`):**
   - Board Confidence & Manager Grade banner, Vision & `BoardExpectation` rows, active `BoardUltimatum` countdown.
   - Interactive **Make Board Request** cards (Budget Boosts, Training/Medical/Youth upgrades, Stadium Expansion) with estimated cost, balance/FFP readiness badge, active construction progress, and one-shot persuasion reply.
4. **New `Jobs` nav tab (`JobsPage.tsx`):**
   - Filterable vacancy board across all 5 nations and all tiers (with reputation-match indicator).
   - **Apply → 3-Question Interview → Accept Offer** flow + **Resign from Club** confirmation (and automatic recovery banner when `SACKED` pointing straight to `Jobs`).
5. **`PlayerProfilePage.tsx` upgrade:**
   - Adds **1-on-1 Chat** button + displays active concern & promises badge cleanly.

---

## 5. Verification Strategy
- **Engine tests (`m4-dynamics.test.ts`, `m4-media-board-jobs.test.ts`):** determinism, promise fulfillment/breach, leader contagion wired into `computeMatchReadiness`, chat cooldowns, team meetings, AssMan press delegation, board request approval/rejection/FFP/construction completion, AI manager churn, interview scoring, club switching, and sacked recovery.
- **Server tests (`m4-persistence-and-api.test.ts`):** idempotent `v3 → v4` SQLite migration, full route coverage across dynamics/media/board/jobs, club-switch autosave checkpoint, and cross-club authorization guards.
- **Web tests (`m4-ui.test.tsx`):** Dynamics hub, 1-on-1 chat & Team Meeting modals, Press Conference + AssMan delegation, Board requests & persuasion, Job Market apply/interview/accept/resign.
