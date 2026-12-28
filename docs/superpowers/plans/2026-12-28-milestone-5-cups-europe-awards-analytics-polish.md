# Milestone 5 Implementation Plan — Cups, Europe, Internationals, Awards, Analytics, Holiday Mode & Production Polish

**Date:** 2026-12-28  
**Spec:** [2026-12-28-milestone-5-cups-europe-awards-analytics-polish-design.md](../specs/2026-12-28-milestone-5-cups-europe-awards-analytics-polish-design.md)  
**Branch / Worktree:** `feat/milestone-5` in `.worktrees/milestone-5`  
**Note:** Optional API-Football patcher is intentionally deferred per approval (Kaggle FC 27 auto-sync already covers real-world rosters).

## Task Breakdown

### Task 1 — Engine Milestone 5 Modules & Rollover/Day-Tick Wiring (`packages/engine`)
- Add `packages/engine/src/types/m5.ts`:
  - `CompetitionKind` (`'DOMESTIC_CUP' | 'CHAMPIONS_CUP' | 'EUROPA_CUP'`), `CupCompetition`, `CupTie`, `EuropeanStandingRow`
  - `InternationalCapRecord`, `InternationalTournamentSummary`
  - `AwardRecord`, `TrophyRecord`, `HallOfFameSummary`
  - `HolidayOptions`, `HolidayResult`, `MatchAnalyticsSummary` (shot points + 6×4 territorial heat grid)
  - Extend `WorldSnapshot` in `types/domain.ts` with optional M5 fields (`cupCompetitions`, `cupTies`, `europeanStandings`, `awardsHistory`, `trophies`, `internationalStats`, `internationalTournaments`).
- Implement `packages/engine/src/competitions/cups.ts`:
  - `generateDomesticCups(world, seasonYear, rng)` — creates 5 national knockout cups across all playable clubs per nation (lower tiers enter R1, top flight enters R3/R32), deterministic draw, single-leg ties with extra time & penalty shootout resolver (`resolveCupTie`).
  - `advanceCupRound(world, competitionId, currentDate, rng)` — draws next round from winners, pays progression/winner prize money via `finance_ledger`, records `TrophyRecord` on final win, and tracks cup winner for next season's Europa Cup.
- Implement `packages/engine/src/competitions/europe.ts`:
  - `generateEuropeanCompetitions(world, seasonYear, rng)` — seeds 36-team Swiss-style **Champions Cup** & **Europa Cup** from top-flight clubs across the 5 nations + `outer-*` clubs (`48` outer clubs), generates 8 league-phase fixtures per club (4H/4A), and computes `europeanStandings`.
  - `processEuropeanMatchday(world, currentDate, rng)` — simulates due league-phase & knockout ties (playoff 9–24, R16, QF, SF, neutral Final with ET & penalties), pays match/progression prize money, records `TrophyRecord`.
- Implement `packages/engine/src/internationals/internationals.ts`:
  - `processInternationalBreak(world, currentDate, rng)` — uses `getFifaBreakRanges()`, calls up top players by CA/reputation, awards caps/goals, applies modest fatigue & small injury risk, simulates even-year summer tournaments (Continental Cup / World Cup) with Inbox summary.
- Implement `packages/engine/src/awards/awards.ts`:
  - `computeSeasonAwards(world, seasonYear)` — Golden Boot, Top Assister, Player/Young Player/Manager of the Season per top-flight league + European Best XI & Player of the Year + `HallOfFameSummary`.
- Implement `packages/engine/src/season/holiday.ts`:
  - `runHolidayMode(world, options, rng)` — advances day-by-day delegating user matches via `resolveBackgroundMatch`, stopping early on requested stop conditions (`stopOnTransferOffer`, `stopOnCriticalInjury`, `stopOnUltimatumOrSacked`, `targetDate`, or `seasonComplete`), returning summary (`daysAdvanced`, `matchesPlayed`, `record`, `stoppedReason`).
- Implement `packages/engine/src/match/analytics.ts`:
  - `buildMatchAnalytics(report)` — computes shot/xG map points and a normalized 6×4 territorial heat grid from `MatchReport.events` (pure deterministic function usable by both server and web!).
- Wire M5 cup/European initialization in `generateStarterWorld` & `rolloverSeason` (plus seasonal awards during rollover!) and daily cup/Europe/international resolution inside `advanceOneDay` (keeping existing M1–M4 tests 100% green!).
- Tests: `packages/engine/src/__tests__/m5-competitions-and-awards.test.ts` and `packages/engine/src/__tests__/m5-holiday-and-analytics.test.ts`.

### Task 2 — Server SQLite `v5`, M5 APIs & Safe Pack Preview/Assets (`apps/server`)
- Update `apps/server/src/db/save-schema.ts` (`schemaVersion` default `5`) + idempotent `ensureMilestone5Schema` (`v1/v2/v3/v4 → v5`) in `save-db.ts` & `save-mappers.ts`:
  - Tables: `cup_competitions`, `cup_ties`, `european_standings`, `awards_history`, `trophies`, `international_stats`, `international_tournaments`.
- Add REST routes registered in `apps/server/src/app.ts`:
  - `apps/server/src/routes/cups-europe.ts`:
    - `GET /api/saves/:saveId/cups` (domestic cups + ties + rounds)
    - `GET /api/saves/:saveId/europe` (Champions Cup & Europa Cup 36-team Swiss tables + knockout ties)
    - `GET /api/saves/:saveId/awards` (awards history, trophies, international tournaments, Hall of Fame)
    - `GET /api/saves/:saveId/matches/:fixtureId/analytics` (returns `MatchReport` + `buildMatchAnalytics(report)`)
  - `apps/server/src/routes/holiday.ts`:
    - `POST /api/saves/:saveId/holiday` (`{ mode: 'NEXT_MATCH' | '1_WEEK' | '1_MONTH' | 'END_OF_SEASON' | 'UNTIL_DATE', untilDate?, stopOnTransferOffer?, stopOnCriticalInjury?, stopOnUltimatumOrSacked? }`) — creates autosave checkpoint and returns summary.
  - Extend `apps/server/src/routes/packs.ts`:
    - `POST /api/packs/preview` — validates a pack JSON/CSV without saving, returning club/player counts, nation breakdown, and warnings.
    - `GET /api/packs/:packId/assets/:filename` — safely serves extracted PNG/WebP/sanitized-SVG pack crests with path-traversal protection (`InvalidIdError` / basename check) and strict `Content-Type` + `X-Content-Type-Options: nosniff`.
- Tests: `apps/server/src/__tests__/m5-persistence-and-api.test.ts`.

### Task 3 — Web UI, Analytics Maps, Holiday Mode & Docker/Proxy Hardening (`apps/web` + repo root)
- Extend `apps/web/src/api/client.ts` with M5 typed endpoints (`getCups`, `getEurope`, `getAwards`, `getMatchAnalytics`, `goOnHoliday`, `previewPack`).
- Create:
  - `apps/web/src/components/match/MatchAnalyticsMaps.tsx` — interactive SVG **Shot & xG Map** (filterable by Home/Away, hover/click shot details) + **Territorial Heat Map** embedded inside `FullTimeSummary` (`MatchPanels.tsx`).
  - `apps/web/src/components/holiday/HolidayModal.tsx` — accessible from `AppShell` header next to `Continue` (choose duration + stop conditions, displays post-holiday W-D-L record summary).
  - `apps/web/src/pages/AwardsPage.tsx` — Season Awards, European Best XI, Trophy Cabinet, International Tournaments, and Manager Hall of Fame.
- Upgrade `apps/web/src/pages/CompetitionsPage.tsx`:
  - Add top-level tabs: **Leagues** | **Domestic Cups** (nation selector + knockout bracket/rounds) | **Europe** (Champions Cup & Europa Cup 36-team Swiss table + knockouts) | **Awards & Hall of Fame**.
- Upgrade `apps/web/src/pages/SaveManagerPage.tsx`:
  - Add **Preview Pack Before Import** button showing club/player counts and validation warnings before committing.
- Add production Docker & reverse-proxy files at repo root:
  - `Dockerfile` (multi-stage Node 22 Alpine build compiling `engine` → `server` → `web`, running as non-root user on port `7779` with `/healthz` healthcheck)
  - `docker-compose.yml` (port `7779:7779`, persistent `./data:/app/data` volume, `FM_TRUST_PROXY=true`)
  - `.dockerignore` + concise **Self-Hosting (Docker / Cloudflare Tunnel / Tailscale)** section in `README.md`.
- Tests: `apps/web/src/__tests__/m5-ui.test.tsx`.

### Task 4 — Final Integration Verification
- Full `npm run typecheck`, `npm run build`, and `npm test` (`BypassSandbox: true`) inside `.worktrees/milestone-5`, ensuring zero regressions across all 5 milestones.
