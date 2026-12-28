# Milestone 5 Design Spec — Cups, European Competitions, Internationals, Awards, Analytics & Polish

**Date:** 2026-12-28  
**Status:** Approved (API-Football free-tier patcher deferred; Kaggle FC 27 CSV auto-sync covers live rosters)  
**Scope:** Final Major Milestone from master spec ([2026-12-18-fm-web-design.md](2026-12-18-fm-web-design.md))

---

## 1. Objective

Complete FM-Web's full Football Manager single-player loop by adding **domestic knockout cups**, **36-team European league-phase competitions** (Champions Cup & Europa Cup), **international breaks/tournaments & caps**, **seasonal awards & Hall of Fame**, **post-match shot/heat/pass analytics maps**, **Holiday Mode**, **live roster patcher & pack validator**, and **Docker/reverse-proxy production readiness**.

---

## 2. Core Pillars

### 2.1 Domestic Cups (5 Nations)
- Single-elimination knockout cups for England, Spain, France, Italy, and Germany across all clubs in that nation's pyramid (e.g. ENG 92 clubs, ESP 42, FRA 38, ITA 40, GER 56).
- Automatic seeded draw (lower-tier clubs enter earlier rounds; top-flight clubs enter Round 3/Round of 32), **single-leg ties with extra time & penalty shootouts** simulated deterministically via `resolveBackgroundMatch` (or live `LiveMatchSession` when the user plays!).
- Winner receives prize money via `finance_ledger`, trophy entry in career/club history, and automatic **Europa Cup** qualification spot.

### 2.2 European Competitions — 36-Team Champions Cup & Europa Cup
- **Swiss-style 36-team League Phase** (8 matches per club: 4 home / 4 away) using top clubs from the 5 playable nations plus existing `outer-*` clubs (`48` outer-world clubs already in `world.clubs`!).
- Top 8 advance straight to Round of 16; seeds 9–24 play a 2-legged knockout playoff; R16 → QF → SF → neutral-venue Final (with ET & penalties).
- Prize money paid per win/draw/progression via `finance_ledger`; qualification refreshes cleanly every `rolloverSeason`.

### 2.3 International Breaks, Caps & Major Tournaments
- Existing `getFifaBreakRanges()` dates trigger background international call-ups (temporary fatigue/condition delta + rare international injury risk + cap/goal counters on `Player`).
- Even-year summer tournaments (Continental Cup / World Cup) simulated cleanly in background with Inbox summaries and Golden Boot / winner news.

### 2.4 Seasonal Awards & Career Hall of Fame
- Computed automatically during `rolloverSeason`:
  - **League Awards:** Top Scorer (Golden Boot), Top Assister, Player of the Season, Young Player of the Season, Manager of the Season.
  - **Continental Awards:** World/European Best XI & Player of the Year.
  - **Club & Manager Hall of Fame:** Trophy cabinet, career win %, points per game, biggest transfer, best signing, seasonal archive.

### 2.5 Post-Match Tactical Analytics (Shot Map, xG Map & Pass/Heat Map)
- Enhances `FullTimeSummary` & Match Day report view with clean SVG/Canvas visualizations built directly from `MatchEvent` `(x, y, xg, type)` coordinates:
  - **Shot & xG Map:** interactive circles sized by `xg`, colored by outcome (`Goal`, `Saved`, `Woodwork`, `Off Target`), filterable by Home/Away/Player.
  - **Action Heat Map:** grid-smoothed territorial density comparing Home vs Away pressure zones.
  - **Pass & Event Timeline Filter:** clickable events highlighting shot location on the pitch diagram.

### 2.6 Holiday Mode & Production Polish
- **Holiday Mode:** advance the calendar automatically for a chosen duration (`Next Match`, `1 Week`, `1 Month`, `End of Season`, or custom date) delegating matches to the Assistant Manager (auto-resolved via `resolveBackgroundMatch`), stopping cleanly on optional triggers (`Transfer Offer`, `Critical Injury`, `Ultimatum/Sacked`).
- **Pack Validator Preview UI & Safe Local Crest Assets:** preview pack club/player counts, warnings, and nation coverage before importing, plus safe serving of zipped PNG/WebP/sanitized SVG crests from `data/packs/<pack-id>/assets/`.
- **Optional Resumable API-Football Free-Tier Patcher:** optional user-supplied `api-sports.io` key (`100 req/day` free tier) running resumable multi-day transfer patching onto an existing pack without blocking gameplay.
- **Docker & Reverse-Proxy Hardening:** clean `Dockerfile`, `docker-compose.yml` (port `7779`, persistent `/data` volume, healthcheck `/healthz`), and README deployment snippet for **Cloudflare Tunnel** & **Tailscale**.

---

## 3. SQLite Schema `v5` & Idempotent Migration

Bump `schema_version` from `4 → 5` (`ensureMilestone5Schema`):
- `cup_competitions` & `cup_ties` (domestic cups, Champions Cup, Europa Cup; includes `leg`, `aggregate`, `et_home`, `et_away`, `pen_home`, `pen_away`, `status`).
- `european_standings` (36-team Swiss table snapshot per competition/season).
- `awards_history` (season, competition, award_type, winner_id, winner_name, club_id, stat_line).
- `trophies` (club_id, manager_name, competition_id, competition_name, season_year, date).
- `international_stats` (player_id, caps, goals, last_called_up_date).
- `holiday_config` / `api_football_sync_state` (optional sync checkpoint & resumable cursor).

---

## 4. Web UI Additions
- **`CompetitionsPage.tsx`** extended with **Domestic Cups** & **Europe (Champions Cup / Europa Cup)** bracket/table tabs.
- **`AwardsPage.tsx`** (or tab under Competitions/Manager) with **Season Awards**, **Trophy Cabinet**, and **Hall of Fame**.
- **`MatchAnalyticsMaps.tsx`** embedded in `FullTimeSummary` and past-match report modal (**Shot/xG Map** + **Heat Map**).
- **Holiday Mode** button & modal in `AppShell` header (next to `Continue`).
- **Pack Preview & API-Football Sync** card inside `SaveManagerPage` / `DataGuidePage`.

---

## 5. Verification Strategy
- Deterministic engine tests for cup draws, ET/penalties, 36-team Swiss pairing & knockouts, international breaks, awards/trophies, and holiday mode auto-sim.
- Server tests for `v4 → v5` migration, cup/Europe/awards/holiday APIs, and safe pack asset serving.
- Web tests for bracket/Swiss table tabs, shot/heat maps, Awards/Hall of Fame, and Holiday Mode flow.
- `Dockerfile` build validation & full `typecheck`/`build`/`test` pass.
