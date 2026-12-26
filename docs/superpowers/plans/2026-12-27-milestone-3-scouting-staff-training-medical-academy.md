# Milestone 3: Scouting, Staff, Training, Medical & Youth Academy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver FM-Web Milestone 3 — Staff hiring/contracts + explicit coach category assignments & workload/star ratings + AssMan/DoF delegation toggles, Scouting assignments with deterministic server-side fog-of-war attribute masking (and Reveal Attributes toggle) + side-by-side comparison, Weekly Team & Individual Training with age/PA progression & aging curves, Medical Centre injury risk & knock tradeoffs, Youth Academy U21 reserve squad + weekly simulated fixtures + annual March 15 newgen intakes, Top-Bar Global Search, and My Club Schedule view.

**Architecture:** Add pure, deterministic, seeded-PRNG modules in `packages/engine` (`types/m3.ts`, `staff/`, `scouting/`, `training/`, `medical/`, `academy/`) wired cleanly into `day-tick.ts` and `readiness.ts`; extend per-save SQLite schema `v2 → v3` with idempotent auto-migration in `apps/server` (applying attribute masking server-side on all external player endpoints); expose authenticated REST endpoints for Staff, Scouting, Training, Medical, Academy, and Global Search consumed by new React 19 pages and header/schedule enhancements in `apps/web`.

**Tech Stack:** TypeScript 5, Vitest, Fastify 5, Drizzle ORM / `better-sqlite3`, Zod, React 19, Tailwind CSS v4, Zustand.

**Spec:** `docs/superpowers/specs/2026-12-27-milestone-3-scouting-staff-training-medical-academy-design.md`

## Global Constraints

- Zero DOM/Node imports in `packages/engine`; all randomness flows through `SeededRng` (`createRng`).
- Language **English (`EN`)** only; currency **USD (`$`)** everywhere; default single-port server `7779`.
- Every new `/api/saves/:saveId/*` route sits behind `createRequireAuthHook`, validates `saveId` via `assertSafeId`, validates payloads with Zod, and enforces **server-side** fog-of-war attribute masking whenever `!world.revealAttributes && player.clubId !== userClubId`.
- Existing Milestone 1 & 2 per-save SQLite `.db` files must auto-migrate cleanly from `v1/v2 → v3` on open with zero data loss, backfilling ~60 free-agent staff, default coaching assignments, default training plans, U21 fixtures, and `revealAttributes = false`.
- U21 prospects (`squadTier: 'U21'`) stay isolated from first-team tactics, matchday squads, and first-team roster lists until explicitly promoted.

## Review Focus

1. **Server-Side Masking Leak Prevention:** Exact `technical`/`mental`/`physical`/`goalkeeping` values and `hidden` attributes (`ca`, `pa`, `consistency`, `importantMatches`, `injuryProneness`) must NEVER leak in `/transfers/search`, `/players/:id`, `/scouting/compare`, or `/search` when `!revealAttributes` and knowledge `< 90%`; ranges must be deterministic across reloads → pinned in Tasks 2, 6, and 7.
2. **Progression Bounds & Physical Aging:** Weekly training must never push any player's attribute above `20` or `ca` above `pa`, and 31+ veterans must show gradual physical decline without collapsing mental attributes → pinned in Task 3.
3. **Staff Summary & Wage/Role Cap Integrity:** Hiring/releasing staff must enforce role caps, wage budget headroom, 4-week severance on release, and immediately recompute `club.staffSummary` (measurably changing match readiness / coaching star ratings) → pinned in Tasks 1 and 6.
4. **Legacy v1/v2 Save Auto-Migration to v3:** Opening a Milestone 1 or Milestone 2 `.db` save must upgrade to `schema_version = 3` cleanly, backfilling free-agent staff, coaching assignments, default delegation (`delegateU21: true`), training plans, and U21 fixtures without duplicating rows on repeated opens → pinned in Task 5.
5. **U21 Squad Isolation & Knock Re-Injury Risk:** U21 players must not appear in first-team tactics/match eligibility until promoted; starting a minor-knock player with `playThroughKnock: true` must apply the `2.5×` re-injury risk warning cleanly → pinned in Tasks 3, 4, and 7.

---

## File Structure Overview

- **Engine (`packages/engine/src/`):**
  - `types/m3.ts` — All Milestone 3 domain types (`CoachingCategory`, `CoachingWorkload`, `CoachingMatrixEntry`, `StaffCoachingAssignment`, `ClubDelegationSettings`, `ScoutingTargetType`, `ScoutingAssignment`, `ScoutingKnowledgeEntry`, `MaskedAttrRange`, `MaskedPlayerView`, `TrainingFocus`, `TrainingIntensity`, `ClubTrainingPlan`, `PlayerFocusArea`, `PlayerTrainingFocus`, `DevelopmentLogEntry`, `InjuryRiskLevel`, `PlayerInjuryRiskReport`, `U21Fixture`, `YouthIntakeCandidate`, `SquadTier`, `FREE_AGENT_STAFF_CLUB_ID`).
  - `staff/staff-manager.ts` — `STAFF_ROLE_CAPS`, `recomputeClubStaffSummary`, `computeCoachingMatrix`, `getDefaultCoachingAssignments`, `generateStaffMarketPool`, `hireStaffFromMarket`, `renewStaffContract`, `releaseStaffMember`.
  - `scouting/scouting.ts` — `getBaselineKnowledgePct`, `maskPlayerForClub`, `advanceScoutingAssignments`, `buildPlayerComparison`, `applyDelegatedScouting`.
  - `training/training.ts` — `DEFAULT_CLUB_TRAINING_PLAN`, `processWeeklyTraining`, `applyDelegatedTraining`.
  - `medical/medical.ts` — `assessPlayerInjuryRisk`, `applyMedicalAction`, `computeClubRecoveryMultiplier`.
  - `academy/academy.ts` — `generateU21FixturesForLeague`, `simulateU21FixturesForDate`, `generateAnnualYouthIntake`, `decideYouthIntakeCandidate`, `setPlayerSquadTier`.
  - Modified: `types/domain.ts`, `world/generator.ts`, `season/day-tick.ts`, `season/standings.ts`, `match/readiness.ts` (if `playThroughKnock` multiplier hook needed), `index.ts`.
- **Server (`apps/server/src/`):**
  - Modified: `db/save-schema.ts`, `db/save-mappers.ts`, `db/save-db.ts`, `routes/saves.ts`, `routes/transfers.ts` (apply server-side masking), `routes/game.ts` (masking on `/players/:id`, badges in `/dashboard`, global `/search`), `app.ts`.
  - Created: `routes/staff.ts`, `routes/scouting.ts`, `routes/training-medical.ts`, `routes/academy.ts`.
- **Web (`apps/web/src/`):**
  - Modified: `api/client.ts`, `store/gameStore.ts`, `components/layout/AppShell.tsx` (new tabs + badges + **Top-Bar Global Search**), `pages/SaveManagerPage.tsx` (`Reveal Attributes` toggle), `pages/CompetitionsPage.tsx` (`My Club Schedule` view), `pages/PlayerProfilePage.tsx` (masked ranges + knowledge bar + Assign Scout), `pages/TransfersPage.tsx` (masked ranges + Assign Scout), `App.tsx`.
  - Created: `pages/StaffPage.tsx`, `pages/ScoutingPage.tsx`, `pages/TrainingPage.tsx`, `pages/MedicalPage.tsx`, `pages/AcademyPage.tsx`.

---

### Task 1: Milestone 3 Domain Types, Staff Manager, Coaching Matrix, Workload & Staff Market

**Files:**
- Create: `packages/engine/src/types/m3.ts`
- Create: `packages/engine/src/staff/staff-manager.ts`
- Modify: `packages/engine/src/types/domain.ts`
- Modify: `packages/engine/src/world/generator.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/m3-staff.test.ts`

**Interfaces:**
- Produces: `FREE_AGENT_STAFF_CLUB_ID = 'free-agent-staff'`, all M3 types in `types/m3.ts`, `STAFF_ROLE_CAPS`, `recomputeClubStaffSummary`, `getDefaultCoachingAssignments`, `computeCoachingMatrix`, `generateStaffMarketPool`, `hireStaffFromMarket`, `renewStaffContract`, `releaseStaffMember`.
- Extends `Player` (`squadTier?`, `isYouthContract?`, `devXp?`, `restDaysRemaining?`, `lightRehab?`, `playThroughKnock?`) and `WorldSnapshot` (all optional M3 fields).
- Seeds ~60 free-agent staff + default `staffCoachingAssignments` + `clubDelegation` (`delegateU21: true`) in `generateStarterWorld` (via isolated forked PRNG so M1/M2 determinism stays intact).

- [ ] Write failing tests in `m3-staff.test.ts` (role caps, wage budget check, 4-week severance, live `staffSummary` recomputation, `0.5–5.0★` coach star ratings + explicit category assignment workload shift, deterministic 60-person market pool).
- [ ] Verify RED (`npm --workspace=@fm-web/engine test -- --run src/__tests__/m3-staff.test.ts`).
- [ ] Implement `types/m3.ts`, `staff/staff-manager.ts`, wire `domain.ts`, `generator.ts`, `index.ts`.
- [ ] Verify GREEN + build + typecheck, commit.

---

### Task 2: Scouting Assignments, Daily Knowledge Progression & Deterministic Fog-of-War Masking

**Files:**
- Create: `packages/engine/src/scouting/scouting.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/m3-scouting.test.ts`

**Interfaces:**
- Produces: `getBaselineKnowledgePct`, `getKnowledgeForPlayer`, `maskPlayerForClub`, `advanceScoutingAssignments`, `applyDelegatedScouting`, `buildPlayerComparison`.

- [ ] Write failing tests in `m3-scouting.test.ts` (Review Focus #1: exact `±4` / `±2` / `±1` / exact masking tiers, deterministic non-jittering ranges across repeated calls, zero `ca`/`pa`/hidden leaks when `< 90%`, own squad always `100%`, `revealAttributes: true` bypass, single-player assignment reaching `90%+` in ~7–14 days, `LEAGUE`/`NATION`/`FOCUS` progression + Inbox alert for `PA >= 145`, delegated scouting assigning idle scouts, side-by-side comparison).
- [ ] Verify RED, implement `scouting.ts`, export from `index.ts`, verify GREEN + build + typecheck, commit.

---

### Task 3: Weekly Team & Individual Training, Progression/Aging Curves & Medical Risk/Rehab

**Files:**
- Create: `packages/engine/src/training/training.ts`
- Create: `packages/engine/src/medical/medical.ts`
- Modify: `packages/engine/src/match/readiness.ts` (or `day-tick.ts` injury risk hook for `playThroughKnock` `2.5×` multiplier)
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/m3-training-medical.test.ts`

**Interfaces:**
- Produces: `DEFAULT_CLUB_TRAINING_PLAN`, `processWeeklyTraining`, `applyDelegatedTraining`, `assessPlayerInjuryRisk`, `applyMedicalAction`, `computeClubRecoveryMultiplier`.

- [ ] Write failing tests in `m3-training-medical.test.ts` (Review Focus #2 & #5: 19yo high-PA prospect grows faster than 26yo peak player, no attribute ever exceeds `20` or `ca > pa`, 32+ veteran shows gradual physical decline while mental holds steady, `HEAVY` intensity boosts XP + fatigue/risk vs `LIGHT`, coaching stars & facilities measurably increase weekly XP, `developmentLog` entries recorded on discrete `+1/-1`, injury risk escalates `LOW → CRITICAL`, `REST_DAYS` / `LIGHT_REHAB` reduce fatigue/risk, `playThroughKnock` applies `2.5×` re-injury chance).
- [ ] Verify RED, implement `training.ts` & `medical.ts`, export from `index.ts`, verify GREEN + build + typecheck, commit.

---

### Task 4: Youth Academy, U21 Simulated League, March 15 Youth Intake & Day-Tick Wiring

**Files:**
- Create: `packages/engine/src/academy/academy.ts`
- Modify: `packages/engine/src/season/day-tick.ts`
- Modify: `packages/engine/src/season/standings.ts`
- Modify: `packages/engine/src/world/generator.ts` (seed starter U21 fixtures & small U21 reserve group)
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/m3-academy-and-tick.test.ts`

**Interfaces:**
- Produces: `generateU21FixturesForLeague`, `simulateU21FixturesForDate`, `generateAnnualYouthIntake`, `decideYouthIntakeCandidate`, `setPlayerSquadTier`.
- Wires into `day-tick.ts`: daily `advanceScoutingAssignments` + `applyDelegatedScouting`, Monday `processWeeklyTraining` + `applyDelegatedTraining` + U21 match simulation, March 15 `generateAnnualYouthIntake` (+ Inbox alert), daily `restDaysRemaining` recovery & `CRITICAL` injury risk pre-matchday alert, and `u21` isolation in `resolveEligibleMatchTactic`.

- [ ] Write failing tests in `m3-academy-and-tick.test.ts` (Review Focus #5: U21 players excluded from first-team tactics/match eligibility, weekly U21 simulation awards XP/sharpness/ratings, March 15 intake creates 6–8 newgens weighted by youth facilities & `HEAD_OF_YOUTH`, `SIGN_U21` / `PROMOTE` / `RELEASE` decisions work cleanly, full Monday/March 15 `advanceOneDay` integration, July 1 rollover refreshes U21 fixtures & light staff market refresh).
- [ ] Verify RED, implement `academy.ts`, wire `day-tick.ts` / `standings.ts` / `generator.ts`, verify GREEN across ALL engine tests + build + typecheck, commit.

---

### Task 5: SQLite Schema v3, Idempotent Auto-Migration & Persistence Round-Trip

**Files:**
- Modify: `apps/server/src/db/save-schema.ts`
- Modify: `apps/server/src/db/save-mappers.ts`
- Modify: `apps/server/src/db/save-db.ts`
- Test: `apps/server/src/__tests__/m3-persistence.test.ts`

**Interfaces:**
- Adds `meta_state.reveal_attributes`, extends `scouting_assignments` (`focus_position`, `focus_max_age`), creates `scouting_knowledge`, `training_plans`, `player_training_focus`, `development_log`, `u21_fixtures`, `youth_intakes`, `staff_coaching_assignments`, `club_delegation`.
- Serializes M3 `Player` extras (`squadTier`, `isYouthContract`, `devXp`, `restDaysRemaining`, `lightRehab`, `playThroughKnock`) in `players.extras_json`.
- Auto-migrates v1/v2 → v3 in `openSaveDb` inside a safe transaction, backfilling free-agent staff, default coaching assignments, default training plans, default `clubDelegation` (`delegateU21: true`), and `revealAttributes = false`.

- [ ] Write failing tests in `m3-persistence.test.ts` (full round-trip equality + raw v2 SQLite migration to v3 + idempotent repeated open).
- [ ] Verify RED, implement schema/mappers/migration, verify GREEN + server typecheck/build, commit.

---

### Task 6: Staff, Scouting, Training, Medical, Academy, Global Search & Server-Side Masking APIs

**Files:**
- Create: `apps/server/src/routes/staff.ts`
- Create: `apps/server/src/routes/scouting.ts`
- Create: `apps/server/src/routes/training-medical.ts`
- Create: `apps/server/src/routes/academy.ts`
- Modify: `apps/server/src/routes/saves.ts` (`revealAttributes` on create)
- Modify: `apps/server/src/routes/transfers.ts` (apply `maskPlayerForClub` server-side)
- Modify: `apps/server/src/routes/game.ts` (apply masking on `/players/:id`, add `GET /api/saves/:saveId/search?q=`, filter `FIRST_TEAM` on `/squad`, add `pendingIntakeCount` / `criticalMedicalCount` in `/dashboard`)
- Modify: `apps/server/src/app.ts`
- Test: `apps/server/src/__tests__/m3-api.test.ts`

- [ ] Write failing API tests in `m3-api.test.ts` (auth `401` & path traversal `400`, staff hire/assign/delegate/renew/release with severance & role caps, server-side masking leak checks across `/transfers/search`, `/players/:id`, `/scouting/compare`, `/search` when `!revealAttributes` vs unmasked when `revealAttributes: true`, training team/individual updates, medical actions, academy U21 promote/demote + intake decisions).
- [ ] Verify RED, implement routes & masking integration, verify GREEN across ALL server tests + typecheck + build, commit.

---

### Task 7: Web Client, Store, AppShell Tabs, Top-Bar Global Search, Reveal Toggle & My Club Schedule

**Files:**
- Modify: `apps/web/src/api/client.ts`
- Modify: `apps/web/src/store/gameStore.ts`
- Modify: `apps/web/src/components/layout/AppShell.tsx` (add `Staff`, `Scouting`, `Training`, `Medical`, `Academy` nav items + badges + **Top-Bar Global Search** dropdown)
- Modify: `apps/web/src/pages/SaveManagerPage.tsx` (`Reveal All Attributes` toggle on New Career)
- Modify: `apps/web/src/pages/CompetitionsPage.tsx` (`My Club Schedule` tab/filter)
- Modify: `apps/web/src/pages/PlayerProfilePage.tsx` (attribute range display when masked, knowledge `%` bar, pros/cons, **Assign Scout** button)
- Modify: `apps/web/src/pages/TransfersPage.tsx` (masked range display + knowledge indicator)
- Modify: `apps/web/src/App.tsx` (stub tabs until Tasks 8–9)
- Test: extend `apps/web/src/__tests__/app-shell.test.tsx`

- [ ] Write failing UI tests (new nav tabs & badges, Global Search dropdown jumping to player/club/staff, New Career Reveal Attributes toggle, My Club Schedule filter, masked attribute ranges + Assign Scout on Player Profile).
- [ ] Verify RED, implement client/store/shell/schedule/masking hooks, verify GREEN + typecheck + build, commit.

---

### Task 8: Staff Hub & Scouting Hub Pages

**Files:**
- Create: `apps/web/src/pages/StaffPage.tsx` (Current Staff | Coaching Matrix ★, Workload & Explicit Assignments | Staff Market + Delegation toggles)
- Create: `apps/web/src/pages/ScoutingPage.tsx` (Assignments | Scouted Reports | Compare Players side-by-side + Reveal Attributes toggle)
- Modify: `apps/web/src/App.tsx`
- Test: `apps/web/src/__tests__/m3-staff-scouting-ui.test.tsx`

- [ ] Write failing UI tests (`StaffPage` role caps, coach category checkbox toggles, hire/release, delegation toggles; `ScoutingPage` create/cancel assignment, knowledge bars, side-by-side comparison, Reveal Attributes toggle).
- [ ] Verify RED, implement both pages & mount in `App.tsx`, verify GREEN + typecheck + build, commit.

---

### Task 9: Training Hub, Medical Centre & Youth Academy Pages + Full Verification

**Files:**
- Create: `apps/web/src/pages/TrainingPage.tsx` (Team Schedule & Intensity | Individual Player Focus | Development Log deltas)
- Create: `apps/web/src/pages/MedicalPage.tsx` (Injury Risk Board | Active Rehab & Knock Override controls with warning)
- Create: `apps/web/src/pages/AcademyPage.tsx` (U21 Squad | U21 Table & Fixtures | March Youth Intake decisions)
- Modify: `apps/web/src/App.tsx`
- Test: `apps/web/src/__tests__/m3-training-medical-academy-ui.test.tsx`

- [ ] Write failing UI tests (Training focus/intensity/individual save + dev log, Medical risk pills + Rest/Rehab/Play-with-Knock warning, Academy U21 promote/demote + Youth Intake Sign/Promote/Release).
- [ ] Verify RED, implement all 3 pages & mount in `App.tsx`.
- [ ] Run full monorepo `npm run typecheck && npm run build && npm test` (all engine + server + web suites green).
- [ ] Commit cleanly on `feat/milestone-3`.
