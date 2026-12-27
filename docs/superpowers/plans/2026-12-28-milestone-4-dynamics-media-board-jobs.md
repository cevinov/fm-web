# Milestone 4 Implementation Plan — Squad Happiness, Dynamics, Media, Board & Job Market

**Date:** 2026-12-28  
**Spec:** [2026-12-28-milestone-4-dynamics-media-board-jobs-design.md](../specs/2026-12-28-milestone-4-dynamics-media-board-jobs-design.md)  
**Branch / Worktree:** `feat/milestone-4` in `.worktrees/milestone-4`

## Task Breakdown

### Task 1 — Engine Types & Dynamics Module (`packages/engine`)
- Add `packages/engine/src/types/m4.ts` (`PlayerConcern`, `LockerRoomHierarchy`, `DynamicsEvent`, `TeamMeetingTone`, `PlayerChatTopic`, `PressConference`, `PressQuestion`, `BoardRequest`, `BoardRequestType`, `JobVacancy`, `JobInterviewQuestion`, `ManagerHistoryEntry`, `M4WorldFields`).
- Extend `ClubDelegationSettings` in `types/m3.ts` with optional `delegatePress?: boolean` (defaults `false`) and extend `WorldSnapshot` in `types/domain.ts` with optional M4 collections so existing saves/tests stay 100% backwards-compatible.
- Implement `packages/engine/src/dynamics/dynamics.ts`:
  - `computeLockerRoomHierarchy(club, players, recentForm)` → tier assignment (`TEAM_LEADER` ≤3, `HIGHLY_INFLUENTIAL` ≤5, `INFLUENTIAL`, `OTHER`) + `teamCohesion`, `dressingRoomAtmosphere`, `managerialSupport`.
  - `evaluatePlayingTimeConcerns(club, players, existingConcerns, existingPromises, currentDate, rng)` → minutes share vs `agreedPlayingTime`, auto-opens/resolves concerns, evaluates due promises (`FULFILLED`/`BROKEN`), applies weekly leader morale contagion, gradually adjusts `club.tacticalCohesion`.
  - `conductPlayerChat(club, player, topic, choiceId, currentDate, state, rng)` → 14-day cooldown per topic, updates morale/happiness, creates `PlayerPromise` when promised, logs `DynamicsEvent`.
  - `holdTeamMeeting(club, players, tone, currentDate, rng)` → 21-day cooldown, adjusts squad morale/atmosphere/support.
- TDD tests in `packages/engine/src/__tests__/m4-dynamics.test.ts`.

### Task 2 — Engine Media, Board & Job Market + Day-Tick Wiring (`packages/engine`)
- Implement `packages/engine/src/media/press.ts`:
  - `generatePressConference(fixture, kind, club, oppClub, managerState, currentDate, rng)` (3 deterministic questions).
  - `answerPressConference(conf, answers, club, players, managerState, currentDate)` (morale, atmosphere, `mediaHeat`, `boardConfidence`).
  - `delegatePressConference(conf, club, players, staff, managerState, currentDate, rng)` (AssMan attributes drive outcome + inbox summary).
- Implement `packages/engine/src/board/board.ts`:
  - `computeBoardRequestCost(club, requestType, amountUsd?)`.
  - `evaluateBoardRequest(club, requestType, ffpStatus, boardConfidence, currentDate, existingRequests, amountUsd?)` → reserve/FFP/confidence/cooldown gates, returns approved/rejected + construction `targetDate`.
  - `persuadeBoardRequest(request, club, boardConfidence, currentDate, rng)` → one-shot persuasion reply.
  - `processDueBoardRequests(world, currentDate)` → completes facility/stadium upgrades & posts inbox message.
- Implement `packages/engine/src/jobs/job-market.ts`:
  - `processAiManagerChurn(world, currentDate, rng)` → struggling AI clubs across all 13 leagues sack managers; guarantees ≥ 3–5 reachable vacancies if user is `SACKED` or resigns.
  - `buildJobInterview(vacancy, club, managerState, rng)` + `evaluateJobInterview(vacancy, answers, managerState)`.
  - `switchUserClub(world, vacancyId, currentDate, reason)` → updates `userClubId`, logs `ManagerHistoryEntry`, resets board expectations for new club, clears old club's active ultimatum.
- Wire Monday hooks & daily press/board/churn triggers into `packages/engine/src/season/day-tick.ts` and export everything from `packages/engine/src/index.ts`.
- TDD tests in `packages/engine/src/__tests__/m4-media-board-jobs.test.ts`.

### Task 3 — Server SQLite `v4` Schema, Migration, Mappers & REST API (`apps/server`)
- Update `apps/server/src/db/save-schema.ts` (`schemaVersion` default `4`, add `delegatePress` to `club_delegation`, add `player_concerns`, `dynamics_log`, `press_conferences`, `board_requests`, `job_vacancies`, `manager_history`).
- Add idempotent `ensureMilestone4Schema` in `apps/server/src/db/save-db.ts` (`v1/v2/v3 → v4`) and wire full load/persist in `save-mappers.ts` & `save-db.ts`.
- Add routes and register in `apps/server/src/app.ts`:
  - `apps/server/src/routes/dynamics.ts`
  - `apps/server/src/routes/media.ts`
  - `apps/server/src/routes/board.ts`
  - `apps/server/src/routes/jobs.ts`
- Extend `/dashboard` in `apps/server/src/routes/game.ts` with `openConcerns`, `pendingConferences`, and `openJobs` badge counts.
- Tests in `apps/server/src/__tests__/m4-persistence-and-api.test.ts`.

### Task 4 — Web Client, Nav Tabs, Hubs & Modals (`apps/web`)
- Extend `apps/web/src/api/client.ts` (M4 API helpers & types).
- Update `apps/web/src/components/layout/AppShell.tsx` & `apps/web/src/App.tsx` with `Dynamics`, `Board`, and `Jobs` tabs, notification badges, and `SACKED` recovery banner linking straight to `Jobs`.
- Create:
  - `apps/web/src/pages/DynamicsPage.tsx` (3 gauges, hierarchy pyramid, promises/concerns table, 1-on-1 Chat modal, Team Meeting modal).
  - `apps/web/src/components/media/PressConferenceModal.tsx` (3-question interactive conference + `Send Assistant Manager` button, accessible from Inbox/Dashboard/Dynamics).
  - `apps/web/src/pages/BoardPage.tsx` (confidence/grade, expectations, ultimatum countdown, request cards, active upgrades, persuade reply).
  - `apps/web/src/pages/JobsPage.tsx` (nation/tier filter, Apply → Interview → Accept flow, Resign confirmation, career history log).
- Upgrade `apps/web/src/pages/PlayerProfilePage.tsx` with **1-on-1 Chat** button and active concerns/promises indicator.
- Tests in `apps/web/src/__tests__/m4-ui.test.tsx`.

### Task 5 — Final Integration Verification
- Run `npm run typecheck`, `npm run build`, and full `npm test` (`BypassSandbox: true` for loopback WS tests) inside `.worktrees/milestone-4`, verify zero regressions, and present merge/push options.
