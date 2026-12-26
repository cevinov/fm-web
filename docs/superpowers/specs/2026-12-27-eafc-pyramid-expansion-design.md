# FM-Web — Full EA FC Real-Data Pyramid Expansion Design

**Date:** 2026-12-27  
**Status:** Approved  
**Scope:** **5 Nations, 13 Leagues, 266 Playable Clubs** (+ 48 outer-world clubs = **314 clubs**)

## 1. Goal
Expand FM-Web's playable football pyramid from 2 tiers per nation (`198` playable clubs) to **every division EA SPORTS FC 26/27 packs contain**:
- **England (4 tiers, 92 clubs):**
  - `eng-t1` Premier Tier (20) — 0 prom, 3 rel
  - `eng-t2` Championship Tier (24) — 2 prom + 4 playoff, 3 rel
  - `eng-t3` League One Tier (24) — 2 prom + 4 playoff, 4 rel
  - `eng-t4` League Two Tier (24) — 3 prom + 4 playoff, 0 rel *(bottom simulated tier)*
- **Germany (3 tiers, 56 clubs):**
  - `ger-t1` Bundesliga Tier 1 (18) — 0 prom, 2 rel + 1 rel-playoff
  - `ger-t2` Bundesliga Tier 2 (18) — 2 prom + 1 playoff, 2 rel + 1 rel-playoff
  - `ger-t3` 3. Liga Tier (20) — 2 prom + 1 playoff, 0 rel *(bottom simulated tier)*
- **Spain (2 tiers, 42 clubs):** unchanged (`esp-t1` 20, `esp-t2` 22)
- **France (2 tiers, 36 clubs):** unchanged (`fra-t1` 18, `fra-t2` 18)
- **Italy (2 tiers, 40 clubs):** unchanged (`ita-t1` 20, `ita-t2` 20)

## 2. Design Changes
1. **Engine Types & Pyramid (`packages/engine/src/`):**
   - Change `League.tier` and `LeaguePyramidConfig.tier` from `1 | 2` to `number`.
   - Change `NationPyramidConfig.leagues` from tuple `[LeaguePyramidConfig, LeaguePyramidConfig]` to `readonly LeaguePyramidConfig[]`.
   - Seed realistic starter clubs for `eng-t3` (24), `eng-t4` (24), and `ger-t3` (20) in `world/pyramids.ts` with smooth lower-league reputation and stadium capacity curves.
2. **Multi-Tier Promotion/Relegation (`season/standings.ts`):**
   - Generalize `rolloverSeason` to loop over every consecutive pair `(tier k, tier k+1)` inside each nation using unique RNG fork salts per tier pair so promotion/relegation playoffs operate across `1↔2`, `2↔3`, and `3↔4`.
   - Preserve exact existing RNG fork salts for `1↔2` boundaries.
3. **Board Expectations & Tier 3/4 Finances (`world/generator.ts`, `finances/ledger.ts`):**
   - Generalize `createInitialBoardExpectations` for `tier >= 2` (using `promotionSpots`/`relegationSpots` dynamically, with `0` relegation spots handled cleanly for bottom tiers).
   - Add Tier 3 and Tier 4 curves for ticket prices, monthly TV revenue, sponsorships, facility upkeep, prize money, FFP loss limits, and rollover wage/transfer budgets.
4. **EA FC CSV Pack Importer (`importer/eafc-adapter.ts`):**
   - Add `LEAGUE_ALIASES` entries for EFL League One (`eng-t3`), EFL League Two (`eng-t4`), and 3. Liga (`ger-t3`).
   - Add safe fallback club aliases/visual mapping for lower-tier real-world imports.
5. **Server & Web Dynamic Tiers (`apps/server`, `apps/web`):**
   - Update `save-mappers.ts`, `save-queries.ts`, and `apps/web/src/api/client.ts` to use `tier: number`.
   - Render division selector tabs dynamically per nation in `SaveManagerPage.tsx` and `CompetitionsPage.tsx` (`1st–4th` for England, `1st–3rd` for Germany, `1st–2nd` for Spain/France/Italy).
6. **Backward Compatibility:**
   - Existing 10-league Milestone 1–3 SQLite saves remain fully loadable without schema migration (`leagues.tier` is already an unconstrained `INTEGER` column).
