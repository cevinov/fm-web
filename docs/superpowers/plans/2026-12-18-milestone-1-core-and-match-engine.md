# Milestone 1: Core Loop, Auth, World, Importer & 2D Match Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a self-hosted, single-port, authenticated 2D browser Football Manager playable across an entire 1st/2nd-division season with real-world EA FC / SoFIFA CSV & `fm-pack-v1` JSON import, holistic match realism (attributes, fitness, morale, form, facilities, staff), a live 22-agent PixiJS v8 2D match engine, calibrated AI background leagues, and promotion/relegation.

**Architecture:** One TypeScript monorepo (`npm` workspaces) split into `packages/engine` (zero-I/O pure simulation, world generator, importer, holistic readiness model, 22-agent 2D match engine, fast AI resolver, season loop), `apps/server` (Fastify REST + WebSocket + single-port static SPA serving + `better-sqlite3` / Drizzle per-save SQLite + worker-thread day ticks + personal scrypt auth), and `apps/web` (React 19 + Vite + Tailwind CSS v4 + TanStack Table + Zustand + PixiJS v8). Milestones 2–5 will each have their own follow-up plan building directly on the upfront SQLite schema and engine boundaries established here.

**Tech Stack:** Node 22+, TypeScript 5, npm workspaces, Vitest, Fastify 5, `@fastify/websocket`, `@fastify/static`, `@fastify/cookie`, `better-sqlite3`, Drizzle ORM, React 19, Vite 6, Tailwind CSS v4, `@tanstack/react-table`, `@tanstack/react-virtual`, Zustand, PixiJS v8.

**Spec:** `docs/superpowers/specs/2026-12-18-fm-web-design.md`

**Milestone 1 Addendum (Merged into `main`):** Extended with an in-game **Data Packs Guide** menu (`c62f56e`) and **1-Click Kaggle Official API Sync, SSRF-Safe Direct HTTPS URL Import & EA SPORTS FC 27 60-Column Schema Support** — see `docs/superpowers/specs/2026-12-18-kaggle-sync-design.md` and `docs/superpowers/plans/2026-12-18-kaggle-sync-and-fc27.md`.

## Global Constraints

- Single-player only; personal single-account login (one-time setup or `FM_ADMIN_USER`/`FM_ADMIN_PASS` env vars, `crypto.scrypt` + per-user salt, `HttpOnly; SameSite=Lax` cookie, `Secure` auto-enabled behind `trustProxy: true`, 5 attempts / 15 min login rate limit).
- Single configurable server port (default `7779`) serving SPA, `/api/*`, and `/ws/match/*` cleanly behind Cloudflare Tunnel or Tailscale.
- Language & Currency: **English (`EN`) only** UI and **USD (`$`)** currency across all club budgets, player valuations, and wages (EA FC / SoFIFA CSV importer parses `€`/`£`/`$` strings and normalizes to USD).
- `packages/engine` must have zero DOM and zero Node filesystem/network imports, and all randomness must flow through a seeded PRNG.
- Default football world: 5 European nations with 2 divisions each (England 20+24, Spain 20+22, France 18+18, Italy 20+20, Germany 18+18 = 196 playable clubs + ~48 outer-world clubs) using fictionalized starter names anchored by canonical slot keys (`eng-t1-01`, etc.); zero copyrighted real-world data committed to the repo.
- Both the 22-agent 2D match engine (`105m × 68m`, 10 ticks/sec) and the fast AI match resolver must consume the shared `MatchReadinessContext` (player attributes, positional/role fit, fitness/condition/sharpness/knocks, morale/happiness, form, coaching staff, training & medical facilities, home/derby context).
- Live-committing per-save SQLite (`data/saves/<save-id>.db`, WAL mode) + `data/meta.db` + named manual checkpoints & last-3 rolling autosaves via SQLite backup API.
- Desktop & tablet-first high-density FM UI with phone-usable responsive fallback (collapsible drawer sidebar, sticky player column, scaled 2D pitch).

## Review Focus

1. **Auth & Path-Traversal Boundary:** Unauthenticated REST/WebSocket calls must fail with `401`/`4401`, and malformed/path-traversal `saveId` values (e.g. `../meta`) must be rejected (`400`) without touching files outside `data/saves/` → pinned in Tasks 7, 8, and 9.
2. **Dirty Real-World CSV Data:** EA FC / SoFIFA CSVs containing UTF-8 BOM, quoted commas, currency strings (`€120K`, `€45.5M`), multi-position strings (`"ST, LW"`), or missing optional columns must import without `NaN` attributes, clamping all FM stats to `1–20` and reporting row warnings → pinned in Task 3.
3. **Illegal Lineups & Match Substitutions:** Starting injured/suspended players, exceeding 5 subs or 3 sub windows, or subbing an already removed player must be rejected cleanly by `LiveMatchSession` rather than corrupting state → pinned in Task 5.
4. **Holistic Realism Calibration:** Monte Carlo suites must prove realistic scorelines (~2.2–3.2 goals/game, home advantage > 0) AND verify that fit, happy, in-form, well-coached/medically-supported squads measurably outperform fatigued, unhappy, poorly-staffed squads in both the 22-agent engine and fast AI resolver → pinned in Tasks 4 and 6.
5. **Mid-Match Reconnect Across Devices:** Reconnecting to `/ws/match/:saveId/:fixtureId` mid-match must restore exact clock, score, lineups, tactics, and event log rather than resetting to `00:00` or duplicating DB commits → pinned in Task 9.

---

## File Structure Overview

```text
fm-web/
├── package.json                                     # npm workspaces root + scripts
├── tsconfig.base.json                               # Shared strict TS config
├── .gitignore                                       # Ignores node_modules, dist, data/
├── packages/engine/
│   ├── package.json
│   ├── vitest.config.ts
│   └── src/
│       ├── index.ts                                 # Barrel exports
│       ├── prng.ts                                  # Seeded PRNG (Mulberry32 + helpers)
│       ├── types/
│       │   ├── domain.ts                            # Nations, leagues, clubs, players, staff, contracts, inbox
│       │   ├── tactics.ts                           # Formations, roles, duties, team/player instructions
│       │   ├── match.ts                             # MatchReadinessContext, ticks, events, reports, commands
│       │   └── pack.ts                              # fm-pack-v1 JSON/CSV & validation types
│       ├── world/
│       │   ├── pyramids.ts                          # Top-5 nation 2-tier definitions & promo/rel rules
│       │   ├── generator.ts                         # Procedural world, clubs, squads, baseline staff/facilities
│       │   └── scheduler.ts                         # Double round-robin scheduler with FIFA break windows
│       ├── importer/
│       │   ├── synthesizer.ts                       # 1-99 -> 1-20 mapper & position-calibrated attribute synth
│       │   ├── eafc-adapter.ts                      # EA FC / SoFIFA CSV parser & league mapper
│       │   └── pack-loader.ts                       # Unified fm-pack-v1 JSON / partial override / CSV loader
│       ├── tactics/
│       │   └── roles.ts                             # Presets, role anchor zones, duty weight vectors
│       ├── match/
│       │   ├── readiness.ts                         # Shared Holistic MatchReadinessContext calculator
│       │   ├── physics.ts                           # 105x68 pitch, (x,y,z) ball kinematics, offside, xG
│       │   ├── agent-ai.ts                          # 22-agent steering & utility decision AI
│       │   ├── engine.ts                            # LiveMatchSession (10Hz ticks, set pieces, subs, shouts)
│       │   └── ai-resolver.ts                       # Fast tactical background match resolver
│       └── season/
│           ├── standings.ts                         # League tables, playoffs, end-of-season promo/rel swaps
│           └── day-tick.ts                          # Daily progression, recovery, injuries, inbox generation
├── apps/server/
│   ├── package.json
│   ├── vitest.config.ts
│   └── src/
│       ├── index.ts                                 # Fastify bootstrap (single port, trustProxy, static SPA)
│       ├── config.ts                                # Env config (PORT, DATA_DIR, FM_ADMIN_USER/PASS)
│       ├── db/
│       │   ├── meta-schema.ts                       # users, sessions, saves, packs Drizzle tables
│       │   ├── meta-db.ts                           # meta.db connection & init
│       │   ├── save-schema.ts                       # Forward-compatible per-save Drizzle schema
│       │   ├── save-db.ts                           # Per-save SQLite manager & WorldSnapshot hydrate/persist
│       │   └── checkpoints.ts                       # Named checkpoints, rolling 3 autosaves, safe saveId guard
│       ├── auth/
│       │   ├── crypto.ts                            # scrypt hashing & opaque token generation
│       │   ├── rate-limit.ts                        # 5 attempts / 15 min per-IP limiter
│       │   └── routes.ts                            # setup, login, logout, me + requireAuth hook
│       ├── routes/
│       │   ├── packs.ts                             # Upload/validate/list/delete real-world packs
│       │   ├── saves.ts                             # Create/list/load/checkpoint/restore/delete/download saves
│       │   └── game.ts                              # Dashboard, squad, player, tactics, tables, inbox, continue
│       ├── worker/
│       │   └── sim-worker.ts                        # worker_threads runner for heavy day/season ticks
│       └── ws/
│           └── match-ws.ts                          # Live match WebSocket host + reconnect + DB commit
└── apps/web/
    ├── package.json
    ├── vite.config.ts
    ├── index.html
    └── src/
        ├── main.tsx
        ├── index.css                                # Tailwind v4 + FM dark broadcast tokens
        ├── api/client.ts                            # Typed REST & WebSocket client helpers
        ├── store/gameStore.ts                       # Zustand state (auth, active save, club, UI nav)
        ├── pages/
        │   ├── LoginPage.tsx                        # First-run setup + personal login
        │   ├── SaveManagerPage.tsx                  # Saves, checkpoints, Pack Manager, New Career club picker
        │   ├── InboxPage.tsx                        # Actionable inbox & continue flow
        │   ├── SquadPage.tsx                        # Virtualized TanStack squad table
        │   ├── PlayerProfilePage.tsx                # 46 attributes, position map, fitness/morale/form
        │   ├── TacticsPage.tsx                      # Drag-and-drop formation, roles, instructions
        │   ├── CompetitionsPage.tsx                 # 1st & 2nd division tables, promo/rel zones, fixtures
        │   └── MatchDayPage.tsx                     # Live 2D match HUD, highlights, shouts, subs, team talks
        └── components/
            ├── layout/AppShell.tsx                  # Responsive FM sidebar + top bar + Continue button
            └── match/PitchCanvas.tsx                # PixiJS v8 60fps interpolated 2D pitch renderer
```

---

### Task 1: Monorepo Workspace, Domain Types & Seeded PRNG

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.gitignore`
- Create: `packages/engine/package.json`, `packages/engine/tsconfig.json`, `packages/engine/vitest.config.ts`
- Create: `packages/engine/src/prng.ts`
- Create: `packages/engine/src/types/domain.ts`, `packages/engine/src/types/tactics.ts`, `packages/engine/src/types/match.ts`, `packages/engine/src/types/pack.ts`, `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/prng.test.ts`

**Interfaces:**
- Consumes: none
- Produces:
  - `createRng(seed: number): SeededRng` (`next(): number`, `int(min: number, max: number): number`, `float(min: number, max: number): number`, `gaussian(mean: number, stdDev: number): number`, `pick<T>(items: readonly T[]): T`, `shuffle<T>(items: readonly T[]): T[]`, `fork(salt: number): SeededRng`)
  - Core types exported from `@fm-web/engine`: `PositionCode`, `PlayerTechnicalAttrs` (14), `PlayerMentalAttrs` (14), `PlayerPhysicalAttrs` (8), `PlayerGkAttrs` (10), `PlayerHiddenAttrs` (10), `Player`, `ClubFacilities`, `StaffProfile`, `Club`, `League`, `Nation`, `Fixture`, `StandingRow`, `InboxMessage`, `Tactic`, `PlayerRoleId`, `Duty`, `Mentality`, `TeamInstructions`, `MatchReadinessContext`, `MatchTickFrame`, `MatchEvent`, `MatchReport`, `MatchCommand`, `FmPackV1`, `WorldSnapshot`.

- [ ] **Step 1: Scaffold root npm workspace config, `.gitignore`, and `packages/engine` package**

Create `package.json` with `"workspaces": ["packages/*", "apps/*"]` and root scripts (`test`, `build`, `dev`, `start`), `tsconfig.base.json` (`strict: true`, `target: "ES2022"`, `moduleResolution: "bundler"`), `.gitignore` ignoring `node_modules/`, `dist/`, `data/`, `.env`, and `packages/engine/package.json` (`name: "@fm-web/engine"`, devDeps `typescript`, `vitest`). Run `npm install` (outside sandbox only if registry access needed).

- [ ] **Step 2: Write the failing PRNG and type-invariant test**

```ts
// packages/engine/src/__tests__/prng.test.ts
import { describe, it, expect } from 'vitest';
import { createRng, clampAttr } from '../index.js';

describe('createRng', () => {
  it('produces identical sequences for the same seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    expect(Array.from({ length: 10 }, () => a.next())).toEqual(
      Array.from({ length: 10 }, () => b.next()),
    );
  });

  it('bounds int(min, max) inclusively and clamps FM attributes to 1..20', () => {
    const rng = createRng(99);
    const rolls = Array.from({ length: 200 }, () => rng.int(1, 20));
    expect(Math.min(...rolls)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...rolls)).toBeLessThanOrEqual(20);
    expect(clampAttr(0)).toBe(1);
    expect(clampAttr(25)).toBe(20);
    expect(clampAttr(NaN)).toBe(10);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/prng.test.ts`
Expected: FAIL (cannot resolve `../index.js`)

- [ ] **Step 4: Implement `prng.ts`, `types/*.ts`, and `index.ts`**

Implement Mulberry32 in `packages/engine/src/prng.ts` plus `clampAttr(n: number): number` (maps `NaN`/non-finite to `10`, rounds and clamps to `1..20`). Define all FM domain, tactical, match, and `fm-pack-v1` interfaces across `packages/engine/src/types/` matching Section 6 & Section 7 of the spec verbatim (including 14 positions `GK | DL | DC | DR | WBL | DM | WBR | ML | MC | MR | AML | AMC | AMR | ST`, all 46 visible + 10 hidden attributes, club facilities 1–20, baseline coaching/medical staff aggregates, contracts, and `WorldSnapshot`). Export everything via `packages/engine/src/index.ts`.

- [ ] **Step 5: Run test to verify it passes**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/prng.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.base.json .gitignore packages/engine
git commit -m "feat(engine): scaffold monorepo, FM domain types, and seeded PRNG"
```

---

### Task 2: Top-5 Nation 2-Tier World Generator & Fixture Scheduler

**Files:**
- Create: `packages/engine/src/world/pyramids.ts`
- Create: `packages/engine/src/world/generator.ts`
- Create: `packages/engine/src/world/scheduler.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/world-generator.test.ts`

**Interfaces:**
- Consumes: `createRng`, `WorldSnapshot`, `Nation`, `League`, `Club`, `Player`, `Fixture` from Task 1
- Produces:
  - `TOP_FIVE_PYRAMIDS: readonly NationPyramidConfig[]`
  - `generateStarterWorld(seed: number, seasonStartYear?: number): WorldSnapshot`
  - `scheduleLeagueFixtures(league: League, clubIds: string[], seasonStartYear: number, rng: SeededRng): Fixture[]`
  - `getFifaBreakRanges(seasonStartYear: number): Array<{ start: string; end: string; label: string }>`

- [ ] **Step 1: Write the failing world generator & scheduler test**

```ts
// packages/engine/src/__tests__/world-generator.test.ts
import { describe, it, expect } from 'vitest';
import { generateStarterWorld, getFifaBreakRanges } from '../index.js';

describe('generateStarterWorld', () => {
  it('generates 5 nations, 10 leagues, 196 playable clubs, and valid squads/staff/facilities', () => {
    const world = generateStarterWorld(12345, 2025);
    expect(world.nations).toHaveLength(5);
    expect(world.leagues).toHaveLength(10);
    const playable = world.clubs.filter((c) => !c.isOuterWorld);
    expect(playable).toHaveLength(196);
    expect(world.clubs.filter((c) => c.isOuterWorld).length).toBeGreaterThanOrEqual(40);
    // Stable canonical slot keys
    expect(playable.find((c) => c.slotKey === 'eng-t1-01')).toBeDefined();
    // Every playable club has 25-28 players, >= 2 GKs, facilities 1..20, and staff quality 1..20
    for (const club of playable) {
      const squad = world.players.filter((p) => p.clubId === club.id);
      expect(squad.length).toBeGreaterThanOrEqual(25);
      expect(squad.filter((p) => p.positions.GK >= 15).length).toBeGreaterThanOrEqual(2);
      expect(club.facilities.training).toBeGreaterThanOrEqual(1);
      expect(club.facilities.medical).toBeLessThanOrEqual(20);
      expect(club.staffSummary.coaching).toBeGreaterThanOrEqual(1);
      expect(club.staffSummary.medical).toBeLessThanOrEqual(20);
    }
  });

  it('schedules full double round-robin fixtures while avoiding FIFA international break windows', () => {
    const world = generateStarterWorld(12345, 2025);
    const engT1 = world.leagues.find((l) => l.slotKey === 'eng-t1')!;
    const engT1Fixtures = world.fixtures.filter((f) => f.leagueId === engT1.id);
    // 20 teams * 38 matches / 2 = 380 fixtures
    expect(engT1Fixtures).toHaveLength(380);
    const breaks = getFifaBreakRanges(2025);
    for (const f of engT1Fixtures) {
      const inBreak = breaks.some((b) => f.date >= b.start && f.date <= b.end);
      expect(inBreak).toBe(false);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/world-generator.test.ts`
Expected: FAIL (`generateStarterWorld` not exported)

- [ ] **Step 3: Implement `pyramids.ts`, `generator.ts`, and `scheduler.ts`**

- `pyramids.ts`: Encode the exact 5-nation / 10-league configuration from Spec Section 5.1 (`eng` 20+24, `esp` 20+22, `fra` 18+18, `ita` 20+20, `ger` 18+18) with promotion, relegation, playoff counts, and fictionalized league/club names mapped to canonical slot keys (`eng-t1-01`..`ger-t2-18`).
- `generator.ts`: Deterministic `generateStarterWorld(seed, seasonStartYear = 2025)` creating realistic Tier 1 vs. Tier 2 club reputations, stadium capacities, budgets, 1–20 facility ratings, baseline staff rosters + cached `staffSummary` (`coaching`, `tacticalPrep`, `medical`, `sportsScience`, `scouting`, `youthDev`), and balanced 26-player squads (3 GK, 8 DEF, 8 MID, 7 ATT) with baseline condition (`92–100`), sharpness (`70–85`), morale (`65–80`), form (`6.5–7.2`), and contracts.
- `scheduler.ts`: Berger circle double round-robin generator (`scheduleLeagueFixtures`) starting mid-August (`seasonStartYear-08-16`), stepping across weekends (and necessary midweeks for 22/24-team Tier 2 leagues) while skipping FIFA international break windows (`getFifaBreakRanges`: early Sep, mid Oct, mid Nov, late Mar).

- [ ] **Step 4: Run test to verify it passes**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/world-generator.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/engine/src/world packages/engine/src/index.ts packages/engine/src/__tests__/world-generator.test.ts
git commit -m "feat(engine): add Top-5 2-tier world generator and FIFA-aware fixture scheduler"
```

---

### Task 3: Real-World Data Importer (`fm-pack-v1` + EA FC / SoFIFA CSV Adapter)

**Files:**
- Create: `packages/engine/src/importer/synthesizer.ts`
- Create: `packages/engine/src/importer/eafc-adapter.ts`
- Create: `packages/engine/src/importer/pack-loader.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/importer.test.ts`

**Interfaces:**
- Consumes: `generateStarterWorld`, `scheduleLeagueFixtures`, `createRng`, `clampAttr`, `FmPackV1`, `WorldSnapshot` from Tasks 1–2
- Produces:
  - `mapEaFcToFm(rating99: number): number`
  - `synthesizePlayerFromSparse(input: SparsePlayerInput, rng: SeededRng): Player`
  - `parseEaFcCsvToPack(csvText: string, packName: string, seasonYear: number): PackImportResult`
  - `applyPackToWorld(pack: FmPackV1, seed: number): { world: WorldSnapshot; warnings: string[] }`
  - `validateFmPack(input: unknown): { valid: boolean; errors: string[]; warnings: string[]; pack?: FmPackV1 }`

- [ ] **Step 1: Write the failing importer test (including Review Focus #2 dirty CSV test)**

```ts
// packages/engine/src/__tests__/importer.test.ts
import { describe, it, expect } from 'vitest';
import { mapEaFcToFm, parseEaFcCsvToPack, applyPackToWorld } from '../index.js';

const DIRTY_EAFC_CSV = [
  '\uFEFFshort_name,long_name,club_name,league_name,player_positions,overall,potential,age,nationality_name,value_eur,wage_eur,pace,shooting,passing,dribbling,defending,physic,attacking_finishing,skill_dribbling,movement_acceleration,movement_sprint_speed,mentality_composure,goalkeeping_reflexes',
  '"Cole Palmer","Cole Jermaine Palmer","Chelsea","Premier League","CAM, RW",86,91,23,"England","€95.5M","€180K",82,85,86,88,52,69,87,89,83,81,88,10',
  '"Robert Sánchez","Robert Lynch Sánchez","Chelsea","Premier League","GK",81,84,27,"Spain","€24M","€95K",45,25,68,52,40,78,12,18,46,44,70,84',
  '"Bad Row No Club","Mystery Player","","Unknown League","ST",notanumber,75,19,"France","","",70,70,60,65,30,60,,,,,,,',
].join('\n');

describe('Real-world EA FC CSV & fm-pack-v1 importer', () => {
  it('maps 1..99 EA FC ratings monotonically onto FM 1..20 scale', () => {
    expect(mapEaFcToFm(99)).toBe(20);
    expect(mapEaFcToFm(85)).toBeGreaterThanOrEqual(16);
    expect(mapEaFcToFm(50)).toBeGreaterThanOrEqual(9);
    expect(mapEaFcToFm(1)).toBe(1);
  });

  it('parses dirty UTF-8 BOM CSV with currency strings, multi-positions, and reports warnings without NaN', () => {
    const parsed = parseEaFcCsvToPack(DIRTY_EAFC_CSV, '2025-26 Real', 2025);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.warnings.length).toBeGreaterThanOrEqual(1);
    const chelsea = parsed.pack!.clubs.find((c) => c.name === 'Chelsea');
    expect(chelsea).toBeDefined();
    expect(chelsea!.leagueSlotKey).toBe('eng-t1');
    const palmer = parsed.pack!.players.find((p) => p.name.includes('Palmer'))!;
    expect(palmer.positions.AMC).toBe(20);
    expect(palmer.positions.AMR).toBeGreaterThanOrEqual(15);
    expect(palmer.technical.finishing).toBeGreaterThanOrEqual(16);
    expect(Number.isNaN(palmer.mental.bravery)).toBe(false);
    expect(palmer.mental.bravery).toBeGreaterThanOrEqual(1);
    expect(palmer.mental.bravery).toBeLessThanOrEqual(20);
  });

  it('merges imported real-world clubs/players onto the 10-league world cleanly', () => {
    const parsed = parseEaFcCsvToPack(DIRTY_EAFC_CSV, '2025-26 Real', 2025);
    const { world } = applyPackToWorld(parsed.pack!, 777);
    const chelsea = world.clubs.find((c) => c.name === 'Chelsea')!;
    expect(chelsea).toBeDefined();
    const squad = world.players.filter((p) => p.clubId === chelsea.id);
    expect(squad.some((p) => p.name.includes('Palmer'))).toBe(true);
    // Ensures club still has minimum playable depth (pads missing youth/reserve slots deterministically)
    expect(squad.length).toBeGreaterThanOrEqual(18);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/importer.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `synthesizer.ts`, `eafc-adapter.ts`, and `pack-loader.ts`**

- `synthesizer.ts`: `mapEaFcToFm(n)` using calibrated linear-to-curve mapping clamped `1..20`; `synthesizePlayerFromSparse` filling any missing FM attributes from position profile + overall/CA + deterministic RNG variance (zero `NaN`s).
- `eafc-adapter.ts`: RFC-4180 CSV parser stripping UTF-8 BOM, parsing `€95.5M`/`€180K`/numeric wages & values, mapping EA FC league names (`Premier League`, `EFL Championship`, `LALIGA EA SPORTS`, `LALIGA HYPERMOTION`, `Ligue 1`, `Ligue 2`, `Serie A`, `Serie B`, `Bundesliga`, `2. Bundesliga` and common aliases) to our 10 league slot keys, mapping EA FC positions (`ST/CF/LW/RW/CAM/CM/CDM/LM/RM/LB/RB/LWB/RWB/CB/GK`) to our 14 FM positions, and logging row warnings for unmapped/malformed rows.
- `pack-loader.ts`: Validates `fm-pack-v1` JSON or partial slot-key override packs and overlays them onto `generateStarterWorld(seed, pack.seasonYear)`, replacing matched clubs/squads while ensuring every playable club retains at least 18 squad members & 2 GKs.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/importer.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/engine/src/importer packages/engine/src/index.ts packages/engine/src/__tests__/importer.test.ts
git commit -m "feat(engine): add fm-pack-v1 and EA FC/SoFIFA CSV real-world importer"
```

---

### Task 4: Tactical Role System & Shared Holistic Match Readiness Model

**Files:**
- Create: `packages/engine/src/tactics/roles.ts`
- Create: `packages/engine/src/match/readiness.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/readiness.test.ts`

**Interfaces:**
- Consumes: `Club`, `Player`, `Tactic`, `PositionCode`, `PlayerRoleId`, `Duty`, `MatchReadinessContext`, `SeededRng` from Task 1
- Produces:
  - `FORMATION_PRESETS: Record<FormationId, FormationSlotDef[]>` (`4-3-3`, `4-2-3-1`, `4-4-2`, `3-5-2`, `3-4-2-1`, `5-3-2`)
  - `ROLE_DEFINITIONS: Record<PlayerRoleId, RoleDefinition>`
  - `createDefaultTactic(clubId: string, squad: Player[], formation?: FormationId): Tactic`
  - `computeMatchReadiness(club: Club, lineup: Player[], tactic: Tactic, options: ReadinessOptions, rng: SeededRng): MatchReadinessContext`
  - `computeEffectiveAttribute(base: number, readiness: PlayerMatchReadiness, category: 'technical' | 'mental' | 'physical' | 'gk'): number`

- [ ] **Step 1: Write the failing holistic readiness test (Review Focus #4 foundation)**

```ts
// packages/engine/src/__tests__/readiness.test.ts
import { describe, it, expect } from 'vitest';
import {
  generateStarterWorld,
  createDefaultTactic,
  computeMatchReadiness,
  computeEffectiveAttribute,
  createRng,
} from '../index.js';

describe('Holistic MatchReadinessContext', () => {
  it('penalizes low fitness/condition, low morale, poor form, out-of-position, and weak staff/facilities', () => {
    const world = generateStarterWorld(101, 2025);
    const club = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const squad = world.players.filter((p) => p.clubId === club.id);
    const tactic = createDefaultTactic(club.id, squad, '4-2-3-1');
    const starters = tactic.slots.map((s) => squad.find((p) => p.id === s.playerId)!);

    const healthyClub = {
      ...club,
      facilities: { ...club.facilities, training: 19, medical: 19 },
      staffSummary: { ...club.staffSummary, coaching: 19, tacticalPrep: 19, medical: 19, sportsScience: 19 },
    };
    const healthyStarters = starters.map((p) => ({
      ...p,
      condition: 98,
      sharpness: 95,
      morale: 92,
      form: 7.8,
      knockSeverity: 0,
    }));

    const strugglingClub = {
      ...club,
      facilities: { ...club.facilities, training: 6, medical: 6 },
      staffSummary: { ...club.staffSummary, coaching: 6, tacticalPrep: 6, medical: 6, sportsScience: 6 },
    };
    const strugglingStarters = starters.map((p) => ({
      ...p,
      condition: 68,
      sharpness: 55,
      morale: 25,
      form: 5.8,
      knockSeverity: 1,
    }));

    const goodCtx = computeMatchReadiness(healthyClub, healthyStarters, tactic, { isHome: true, isDerby: false, isBigMatch: false }, createRng(7));
    const badCtx = computeMatchReadiness(strugglingClub, strugglingStarters, tactic, { isHome: true, isDerby: false, isBigMatch: false }, createRng(7));

    expect(goodCtx.teamReadinessScore).toBeGreaterThan(badCtx.teamReadinessScore + 15);
    expect(badCtx.players[1].injuryRiskMultiplier).toBeGreaterThan(goodCtx.players[1].injuryRiskMultiplier * 1.5);
    const goodPace = computeEffectiveAttribute(15, goodCtx.players[1], 'physical');
    const badPace = computeEffectiveAttribute(15, badCtx.players[1], 'physical');
    expect(goodPace).toBeGreaterThan(badPace + 2.5);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/readiness.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `roles.ts` and `readiness.ts`**

- `roles.ts`: Define the 6 formation presets on normalized `[0..1] × [0..1]` coordinates, 14 FM roles (Sweeper Keeper, Ball-Playing Defender, Central Defender, Wing-Back, Inverted Full-Back, Defensive Midfielder, Deep-Lying Playmaker, Box-to-Box, Mezzala, Attacking Midfielder, Winger, Inside Forward, Advanced Forward, Pressing Forward) with key attributes and `Defend`/`Support`/`Attack` zone/decision offsets, plus `createDefaultTactic` auto-picking the best-fit XI and 9-man bench.
- `readiness.ts`: Compute per-player multipliers for `technical`, `mental`, `physical`, `gk`, and `injuryRiskMultiplier` explicitly weighting: positional familiarity (`0..20`), condition (steep drop below `85%`), sharpness, knock severity, morale/happiness, form (`last5Avg`), consistency & big-match roll, tactical familiarity & cohesion, coaching staff prep (tactical/set-piece bonus), training facilities (sharpness/physical floor), and medical staff/facilities (injury mitigation & fatigue resistance).

- [ ] **Step 4: Run test to verify it passes**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/readiness.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/engine/src/tactics packages/engine/src/match/readiness.ts packages/engine/src/index.ts packages/engine/src/__tests__/readiness.test.ts
git commit -m "feat(engine): add tactical roles and holistic match readiness model"
```

---

### Task 5: Real-Time 22-Agent 2D Match Engine (`105m × 68m`, 10Hz)

**Files:**
- Create: `packages/engine/src/match/physics.ts`
- Create: `packages/engine/src/match/agent-ai.ts`
- Create: `packages/engine/src/match/engine.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/match-engine.test.ts`

**Interfaces:**
- Consumes: `computeMatchReadiness`, `computeEffectiveAttribute`, `ROLE_DEFINITIONS`, `createRng`, `MatchCommand`, `MatchTickFrame`, `MatchEvent`, `MatchReport` from Tasks 1 & 4
- Produces:
  - `PITCH_LENGTH = 105`, `PITCH_WIDTH = 68`, `TICK_RATE_HZ = 10`
  - `calculateShotXg(x: number, y: number, pressure: number, isHeader: boolean, isOneOnOne: boolean): number`
  - `class LiveMatchSession` with:
    - `constructor(input: LiveMatchInit)` (validates legal XI: no injured/suspended starters, 11 starters + 1 GK)
    - `stepTick(): MatchTickFrame`
    - `runToFullTime(): MatchReport`
    - `applyCommand(cmd: MatchCommand): { ok: boolean; error?: string }` (supports `updateTactic`, `substitute`, `shout`, `teamTalk`)
    - `getSnapshot(): LiveMatchSnapshot` (serializable state for WebSocket reconnect hydration)

- [ ] **Step 1: Write the failing 22-agent match engine test (including Review Focus #3 illegal lineup/sub checks)**

```ts
// packages/engine/src/__tests__/match-engine.test.ts
import { describe, it, expect } from 'vitest';
import {
  generateStarterWorld,
  createDefaultTactic,
  LiveMatchSession,
  PITCH_LENGTH,
  PITCH_WIDTH,
} from '../index.js';

describe('LiveMatchSession (22-agent 2D engine)', () => {
  it('simulates a deterministic 90-minute match with 22 in-bounds agents, xG, stats, and ratings', () => {
    const world = generateStarterWorld(55, 2025);
    const [home, away] = world.clubs.filter((c) => c.leagueId === world.leagues[0].id);
    const homeSquad = world.players.filter((p) => p.clubId === home.id);
    const awaySquad = world.players.filter((p) => p.clubId === away.id);
    const homeTactic = createDefaultTactic(home.id, homeSquad, '4-3-3');
    const awayTactic = createDefaultTactic(away.id, awaySquad, '4-2-3-1');

    const sessionA = new LiveMatchSession({ fixtureId: 'f1', seed: 999, homeClub: home, awayClub: away, homeSquad, awaySquad, homeTactic, awayTactic });
    const firstFrame = sessionA.stepTick();
    expect(firstFrame.players).toHaveLength(22);
    for (const p of firstFrame.players) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(PITCH_LENGTH);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(PITCH_WIDTH);
    }
    const reportA = sessionA.runToFullTime();
    const reportB = new LiveMatchSession({ fixtureId: 'f1', seed: 999, homeClub: home, awayClub: away, homeSquad, awaySquad, homeTactic, awayTactic }).runToFullTime();

    expect(reportA.homeGoals).toBe(reportB.homeGoals);
    expect(reportA.awayGoals).toBe(reportB.awayGoals);
    expect(reportA.stats.home.possession + reportA.stats.away.possession).toBeCloseTo(100, 0);
    expect(reportA.stats.home.shots + reportA.stats.away.shots).toBeGreaterThanOrEqual(6);
    expect(Object.keys(reportA.playerRatings).length).toBeGreaterThanOrEqual(22);
  });

  it('rejects injured starters and enforces 5 subs in 3 windows', () => {
    const world = generateStarterWorld(55, 2025);
    const [home, away] = world.clubs.filter((c) => c.leagueId === world.leagues[0].id);
    const homeSquad = world.players.filter((p) => p.clubId === home.id);
    const awaySquad = world.players.filter((p) => p.clubId === away.id);
    const homeTactic = createDefaultTactic(home.id, homeSquad, '4-3-3');
    const awayTactic = createDefaultTactic(away.id, awaySquad, '4-2-3-1');

    const injuredSquad = homeSquad.map((p) => (p.id === homeTactic.slots[0].playerId ? { ...p, injuryDaysRemaining: 14 } : p));
    expect(() => new LiveMatchSession({ fixtureId: 'f2', seed: 1, homeClub: home, awayClub: away, homeSquad: injuredSquad, awaySquad, homeTactic, awayTactic })).toThrow(/injured/i);

    const session = new LiveMatchSession({ fixtureId: 'f3', seed: 1, homeClub: home, awayClub: away, homeSquad, awaySquad, homeTactic, awayTactic });
    // Advance across 4 separate minutes making 1 sub each -> 4th window must be rejected
    for (let i = 0; i < 3; i++) {
      for (let t = 0; t < 600; t++) session.stepTick();
      const res = session.applyCommand({ type: 'substitute', side: 'home', outPlayerId: homeTactic.slots[i + 1].playerId, inPlayerId: homeTactic.benchIds[i] });
      expect(res.ok).toBe(true);
    }
    for (let t = 0; t < 600; t++) session.stepTick();
    const fourthWindow = session.applyCommand({ type: 'substitute', side: 'home', outPlayerId: homeTactic.slots[4].playerId, inPlayerId: homeTactic.benchIds[3] });
    expect(fourthWindow.ok).toBe(false);
    expect(fourthWindow.error).toMatch(/window/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/match-engine.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `physics.ts`, `agent-ai.ts`, and `engine.ts`**

- `physics.ts`: Ball `(x, y, z, vx, vy, vz)` integration at `dt = 0.1s` (ground drag, air drag, gravity `9.81 m/s²`, bounce restitution), goal/touchline/corner detection, offside line check on pass release, and geometric + pressure `calculateShotXg`.
- `agent-ai.ts`: Per-tick role anchor computation (scaled by team mentality, defensive line, line of engagement, width, ball zone), steering with stamina drain, off-ball support runs, defensive pressing/marking, on-ball utility scoring (short pass, through-ball, cross, dribble, hold, shot, clearance) using `computeEffectiveAttribute`, tackle/foul/interception rolls, and GK positioning + dive save checks.
- `engine.ts`: `LiveMatchSession` managing match phases (`PRE_MATCH`, `FIRST_HALF`, `HALF_TIME`, `SECOND_HALF`, `FULL_TIME`), set-piece restarts (kickoff, throw-in, corner, free kick, goal kick, penalty), a **5-second pre-incident highlight ring buffer** + highlight tagging (`key` for goals/big chances/saves/woodwork/penalties/red cards/injuries, `extended` for all attacks/shots/set pieces/yellow cards) so event-driven watch modes seamlessly fast-forward quiet midfield phases and play every exciting moment with build-up, live momentum values per minute (`momentumTimeline`), 5-sub / 3-window tracking (half-time subs don't consume a window), live tactic/mentality updates, touchline shouts & team talks adjusting live morale/composure modifiers, injury rolls scaled by `injuryRiskMultiplier`, rich dramatic play-by-play commentary strings, and 1.0–10.0 player ratings.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/match-engine.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/engine/src/match/physics.ts packages/engine/src/match/agent-ai.ts packages/engine/src/match/engine.ts packages/engine/src/index.ts packages/engine/src/__tests__/match-engine.test.ts
git commit -m "feat(engine): implement 22-agent 2D match engine with live tactics and subs"
```

---

### Task 6: Fast AI Match Resolver, Calibration Suite, Day-Tick & Promotion/Relegation

**Files:**
- Create: `packages/engine/src/match/ai-resolver.ts`
- Create: `packages/engine/src/season/standings.ts`
- Create: `packages/engine/src/season/day-tick.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/src/__tests__/season-and-calibration.test.ts`

**Interfaces:**
- Consumes: `computeMatchReadiness`, `createDefaultTactic`, `scheduleLeagueFixtures`, `TOP_FIVE_PYRAMIDS`, `WorldSnapshot`, `MatchReport` from Tasks 1–4
- Produces:
  - `resolveBackgroundMatch(input: BackgroundMatchInput): MatchReport`
  - `computeLeagueTable(leagueId: string, clubIds: string[], fixtures: Fixture[]): StandingRow[]`
  - `advanceOneDay(world: WorldSnapshot, userClubId: string, rng: SeededRng): DayTickResult` (returns updated world, resolved fixtures, new inbox items, `stopReason: 'USER_MATCH' | 'MANDATORY_INBOX' | 'SEASON_COMPLETE' | 'NONE'`)
  - `rolloverSeason(world: WorldSnapshot, rng: SeededRng): { world: WorldSnapshot; promotions: Array<{ clubId: string; fromLeagueId: string; toLeagueId: string }>; relegations: Array<{ clubId: string; fromLeagueId: string; toLeagueId: string }> }`

- [ ] **Step 1: Write the failing calibration & season rollover test (Review Focus #4)**

```ts
// packages/engine/src/__tests__/season-and-calibration.test.ts
import { describe, it, expect } from 'vitest';
import {
  generateStarterWorld,
  createDefaultTactic,
  resolveBackgroundMatch,
  computeLeagueTable,
  rolloverSeason,
  createRng,
} from '../index.js';

describe('AI Match Resolver Calibration & Season Promotion/Relegation', () => {
  it('hits realistic football goal distribution and rewards fit/happy/well-staffed clubs', () => {
    const world = generateStarterWorld(2025, 2025);
    const clubs = world.clubs.filter((c) => c.leagueId === world.leagues[0].id);
    const rng = createRng(4242);
    let totalGoals = 0;
    let homeWins = 0;
    let awayWins = 0;
    const N = 120;
    for (let i = 0; i < N; i++) {
      const home = clubs[i % clubs.length];
      const away = clubs[(i + 5) % clubs.length];
      const hs = world.players.filter((p) => p.clubId === home.id);
      const as = world.players.filter((p) => p.clubId === away.id);
      const rep = resolveBackgroundMatch({
        fixtureId: `cal-${i}`,
        seed: rng.int(1, 1e9),
        homeClub: home,
        awayClub: away,
        homeSquad: hs,
        awaySquad: as,
        homeTactic: createDefaultTactic(home.id, hs),
        awayTactic: createDefaultTactic(away.id, as),
      });
      totalGoals += rep.homeGoals + rep.awayGoals;
      if (rep.homeGoals > rep.awayGoals) homeWins++;
      else if (rep.awayGoals > rep.homeGoals) awayWins++;
    }
    const avgGoals = totalGoals / N;
    expect(avgGoals).toBeGreaterThanOrEqual(2.1);
    expect(avgGoals).toBeLessThanOrEqual(3.3);
    expect(homeWins).toBeGreaterThan(awayWins);

    // Holistic realism: identical squads, one fit/happy/elite staff vs fatigued/unhappy/poor staff
    const baseClub = clubs[0];
    const baseSquad = world.players.filter((p) => p.clubId === baseClub.id);
    const strongClub = { ...baseClub, facilities: { ...baseClub.facilities, training: 19, medical: 19 }, staffSummary: { ...baseClub.staffSummary, coaching: 19, tacticalPrep: 19, medical: 19, sportsScience: 19 } };
    const weakClub = { ...baseClub, id: 'weak-clone', facilities: { ...baseClub.facilities, training: 5, medical: 5 }, staffSummary: { ...baseClub.staffSummary, coaching: 5, tacticalPrep: 5, medical: 5, sportsScience: 5 } };
    const fitSquad = baseSquad.map((p) => ({ ...p, condition: 98, sharpness: 95, morale: 92, form: 7.8 }));
    const tiredSquad = baseSquad.map((p) => ({ ...p, clubId: 'weak-clone', condition: 68, sharpness: 55, morale: 25, form: 5.8 }));
    let strongPts = 0;
    let weakPts = 0;
    for (let i = 0; i < 60; i++) {
      const rep = resolveBackgroundMatch({
        fixtureId: `hol-${i}`,
        seed: 5000 + i,
        homeClub: i % 2 === 0 ? strongClub : weakClub,
        awayClub: i % 2 === 0 ? weakClub : strongClub,
        homeSquad: i % 2 === 0 ? fitSquad : tiredSquad,
        awaySquad: i % 2 === 0 ? tiredSquad : fitSquad,
        homeTactic: createDefaultTactic(i % 2 === 0 ? strongClub.id : weakClub.id, i % 2 === 0 ? fitSquad : tiredSquad),
        awayTactic: createDefaultTactic(i % 2 === 0 ? weakClub.id : strongClub.id, i % 2 === 0 ? tiredSquad : fitSquad),
      });
      const strongIsHome = i % 2 === 0;
      const sg = strongIsHome ? rep.homeGoals : rep.awayGoals;
      const wg = strongIsHome ? rep.awayGoals : rep.homeGoals;
      if (sg > wg) strongPts += 3;
      else if (wg > sg) weakPts += 3;
      else { strongPts++; weakPts++; }
    }
    expect(strongPts).toBeGreaterThan(weakPts + 35);
  });

  it('relegates bottom clubs to Division 2 and promotes Division 2 winners to Division 1 on rollover', () => {
    const world = generateStarterWorld(77, 2025);
    const rng = createRng(88);
    // Resolve all league fixtures
    for (const f of world.fixtures) {
      const hc = world.clubs.find((c) => c.id === f.homeClubId)!;
      const ac = world.clubs.find((c) => c.id === f.awayClubId)!;
      const hs = world.players.filter((p) => p.clubId === hc.id);
      const as = world.players.filter((p) => p.clubId === ac.id);
      const rep = resolveBackgroundMatch({
        fixtureId: f.id,
        seed: rng.int(1, 1e9),
        homeClub: hc,
        awayClub: ac,
        homeSquad: hs,
        awaySquad: as,
        homeTactic: createDefaultTactic(hc.id, hs),
        awayTactic: createDefaultTactic(ac.id, as),
      });
      f.status = 'PLAYED';
      f.homeGoals = rep.homeGoals;
      f.awayGoals = rep.awayGoals;
    }
    const engT1 = world.leagues.find((l) => l.slotKey === 'eng-t1')!;
    const engT2 = world.leagues.find((l) => l.slotKey === 'eng-t2')!;
    const tableBefore = computeLeagueTable(engT1.id, world.clubs.filter((c) => c.leagueId === engT1.id).map((c) => c.id), world.fixtures);
    const relegatedIds = tableBefore.slice(-3).map((r) => r.clubId);

    const rolled = rolloverSeason(world, createRng(99));
    expect(rolled.world.seasonYear).toBe(2026);
    for (const id of relegatedIds) {
      expect(rolled.world.clubs.find((c) => c.id === id)!.leagueId).toBe(engT2.id);
    }
    expect(rolled.world.clubs.filter((c) => c.leagueId === engT1.id)).toHaveLength(20);
    expect(rolled.world.clubs.filter((c) => c.leagueId === engT2.id)).toHaveLength(24);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/season-and-calibration.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `ai-resolver.ts`, `standings.ts`, and `day-tick.ts`**

- `ai-resolver.ts`: Zone-control & chance-generation resolver driven directly by `computeMatchReadiness`, computing midfield possession split, attacking vs. defensive chance volume, Poisson/Bernoulli shot & xG conversion, realistic goal/assist/card timestamps, fatigue drain, injury rolls (scaled by `injuryRiskMultiplier`), and 1.0–10.0 ratings.
- `standings.ts`: `computeLeagueTable` (3/1/0 pts, GD, GF, club name tiebreaker) and `rolloverSeason` executing each nation's exact promotion/relegation rules (including simulating promotion/relegation playoffs via `resolveBackgroundMatch`), swapping `club.leagueId`, archiving season summary, aging players +1 year, and generating next season's double round-robin fixtures.
- `day-tick.ts`: `advanceOneDay` advancing `currentDate` by 1 day, recovering player condition/fatigue & ticking down injury days scaled by club medical staff + facilities, updating morale/form on match results, resolving non-user matches on that date, creating inbox notifications, and stopping cleanly on user matchdays or season rollover.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/season-and-calibration.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/engine/src/match/ai-resolver.ts packages/engine/src/season packages/engine/src/index.ts packages/engine/src/__tests__/season-and-calibration.test.ts
git commit -m "feat(engine): add calibrated AI match resolver, day-tick loop, and promo/rel season rollover"
```

---

### Task 7: Server Database Layer (`meta.db`, Per-Save SQLite & Checkpoints)

**Files:**
- Create: `apps/server/package.json`, `apps/server/tsconfig.json`, `apps/server/vitest.config.ts`
- Create: `apps/server/src/config.ts`
- Create: `apps/server/src/db/meta-schema.ts`, `apps/server/src/db/meta-db.ts`
- Create: `apps/server/src/db/save-schema.ts`, `apps/server/src/db/save-db.ts`
- Create: `apps/server/src/db/checkpoints.ts`
- Test: `apps/server/src/__tests__/save-db.test.ts`

**Interfaces:**
- Consumes: `WorldSnapshot`, `generateStarterWorld` from `@fm-web/engine`
- Produces:
  - `assertSafeId(id: string): string` (strict `^[a-z0-9-]{8,64}$`, throws `InvalidIdError` on traversal/bad chars)
  - `openMetaDb(dataDir: string): MetaDb`
  - `createSaveDb(dataDir: string, saveId: string, snapshot: WorldSnapshot, userClubId: string, managerName: string): void`
  - `loadWorldSnapshot(dataDir: string, saveId: string): WorldSnapshot`
  - `persistWorldChanges(dataDir: string, saveId: string, snapshot: WorldSnapshot): void`
  - `createCheckpoint(dataDir: string, saveId: string, label: string, kind: 'manual' | 'autosave'): Promise<CheckpointMeta>` (prunes autosaves beyond last 3)
  - `restoreCheckpoint(dataDir: string, saveId: string, checkpointId: string): Promise<void>`

- [ ] **Step 1: Scaffold `apps/server` package with Fastify, Drizzle ORM, and `better-sqlite3`**

Add `apps/server/package.json` (`@fm-web/server`, deps: `@fm-web/engine`, `fastify`, `@fastify/cookie`, `@fastify/static`, `@fastify/websocket`, `@fastify/multipart`, `better-sqlite3`, `drizzle-orm`, `zod`; devDeps: `typescript`, `tsx`, `vitest`, `ws`, `@types/ws`, `@types/better-sqlite3`, `@types/node`). Install dependencies.

- [ ] **Step 2: Write the failing save DB & checkpoint test (including Review Focus #1 path-traversal guard)**

```ts
// apps/server/src/__tests__/save-db.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateStarterWorld } from '@fm-web/engine';
import {
  createSaveDb,
  loadWorldSnapshot,
  persistWorldChanges,
} from '../db/save-db.js';
import {
  assertSafeId,
  createCheckpoint,
  restoreCheckpoint,
} from '../db/checkpoints.js';

describe('Per-save SQLite persistence and checkpoints', () => {
  let tmpDir: string;
  beforeEach(() => { tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-db-')); });
  afterEach(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

  it('rejects path-traversal save IDs', () => {
    expect(() => assertSafeId('../meta')).toThrow();
    expect(() => assertSafeId('save/../../etc/passwd')).toThrow();
    expect(assertSafeId('save-12345678')).toBe('save-12345678');
  });

  it('round-trips a full 5-nation WorldSnapshot and restores checkpoints while capping autosaves at 3', async () => {
    const world = generateStarterWorld(12, 2025);
    const saveId = 'save-test-0001';
    const clubId = world.clubs[0].id;
    createSaveDb(tmpDir, saveId, world, clubId, 'Test Manager');

    const loaded = loadWorldSnapshot(tmpDir, saveId);
    expect(loaded.clubs).toHaveLength(world.clubs.length);
    expect(loaded.players).toHaveLength(world.players.length);

    const cp = await createCheckpoint(tmpDir, saveId, 'Before Final', 'manual');
    loaded.currentDate = '2026-05-01';
    persistWorldChanges(tmpDir, saveId, loaded);
    expect(loadWorldSnapshot(tmpDir, saveId).currentDate).toBe('2026-05-01');

    await restoreCheckpoint(tmpDir, saveId, cp.id);
    expect(loadWorldSnapshot(tmpDir, saveId).currentDate).toBe(world.currentDate);

    for (let i = 0; i < 5; i++) {
      await createCheckpoint(tmpDir, saveId, `Auto ${i}`, 'autosave');
    }
    const autoFiles = fs.readdirSync(path.join(tmpDir, 'saves', `${saveId}.checkpoints`)).filter((f) => f.startsWith('auto-'));
    expect(autoFiles).toHaveLength(3);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/save-db.test.ts`
Expected: FAIL

- [ ] **Step 4: Implement `config.ts`, `meta-schema.ts`, `meta-db.ts`, `save-schema.ts`, `save-db.ts`, and `checkpoints.ts`**

- Configure SQLite `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;`.
- Define forward-compatible tables in `save-schema.ts`: `meta_state`, `nations`, `leagues`, `clubs` (facilities, budgets, staffSummary JSON), `players` (attributes JSON + indexed searchable columns: `club_id`, `ca`, `pa`, `age`, `primary_position`, `morale`, `condition`, `contract_expiry`, `wage`), `staff`, `tactics`, `fixtures`, `match_reports`, `inbox_messages`, plus forward-ready empty tables for M2–M4 (`transfer_offers`, `scouting_assignments`, `player_promises`, `board_expectations`).
- Implement `createCheckpoint` using `better-sqlite3`'s native `await db.backup(targetPath)` and `restoreCheckpoint` replacing the save DB atomically after closing open handles.

- [ ] **Step 5: Run test to verify it passes**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/save-db.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/server package-lock.json
git commit -m "feat(server): add meta.db, forward-compatible per-save SQLite, and checkpoint manager"
```

---

### Task 8: Personal Auth, Rate Limiting & Pack/Save/Game REST API

**Files:**
- Create: `apps/server/src/auth/crypto.ts`, `apps/server/src/auth/rate-limit.ts`, `apps/server/src/auth/routes.ts`
- Create: `apps/server/src/routes/packs.ts`, `apps/server/src/routes/saves.ts`, `apps/server/src/routes/game.ts`
- Create: `apps/server/src/worker/sim-worker.ts`
- Create: `apps/server/src/app.ts`
- Test: `apps/server/src/__tests__/api-auth-and-saves.test.ts`

**Interfaces:**
- Consumes: `openMetaDb`, `createSaveDb`, `loadWorldSnapshot`, `persistWorldChanges`, `createCheckpoint`, `restoreCheckpoint`, `assertSafeId` from Task 7; `parseEaFcCsvToPack`, `validateFmPack`, `applyPackToWorld`, `advanceOneDay`, `computeLeagueTable` from `@fm-web/engine`
- Produces:
  - `buildApp(config: ServerConfig): Promise<FastifyInstance>`
  - Authenticated REST endpoints:
    - `GET /api/auth/status`, `POST /api/auth/setup`, `POST /api/auth/login`, `POST /api/auth/logout`
    - `GET /api/packs`, `POST /api/packs` (JSON or EA FC CSV upload), `DELETE /api/packs/:packId`
    - `GET /api/saves`, `POST /api/saves`, `DELETE /api/saves/:saveId`, `POST /api/saves/:saveId/checkpoints`, `POST /api/saves/:saveId/checkpoints/:cpId/restore`, `GET /api/saves/:saveId/download`
    - `GET /api/saves/:saveId/dashboard`, `GET /api/saves/:saveId/squad`, `GET /api/saves/:saveId/players/:playerId`, `PUT /api/saves/:saveId/tactics`, `GET /api/saves/:saveId/competitions/:leagueId`, `GET /api/saves/:saveId/inbox`, `POST /api/saves/:saveId/inbox/:msgId/read`, `POST /api/saves/:saveId/continue`

- [ ] **Step 1: Write the failing API auth, rate-limit, pack upload, and continue-loop test (Review Focus #1)**

```ts
// apps/server/src/__tests__/api-auth-and-saves.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../app.js';

describe('Personal Auth, Rate Limiting & Game REST API', () => {
  let tmpDir: string;
  beforeEach(() => { tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-api-')); });
  afterEach(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

  it('enforces one-time setup, blocks unauthenticated access, and rate-limits bad logins after 5 attempts', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    const unauth = await app.inject({ method: 'GET', url: '/api/saves' });
    expect(unauth.statusCode).toBe(401);

    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'boss', password: 'strong-password-123' } });
    expect(setup.statusCode).toBe(201);
    const secondSetup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'hacker', password: 'strong-password-123' } });
    expect(secondSetup.statusCode).toBe(403);

    for (let i = 0; i < 5; i++) {
      const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'boss', password: 'wrong' } });
      expect(bad.statusCode).toBe(401);
    }
    const limited = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'boss', password: 'strong-password-123' } });
    expect(limited.statusCode).toBe(429);
    await app.close();
  });

  it('creates a save, loads dashboard/squad, and advances days via /continue', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'boss', password: 'strong-password-123', rememberMe: true } });
    const cookie = setup.headers['set-cookie'] as string;

    const created = await app.inject({
      method: 'POST',
      url: '/api/saves',
      headers: { cookie },
      payload: { name: 'Blues Career', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 42 },
    });
    expect(created.statusCode).toBe(201);
    const { saveId } = created.json();

    const badSave = await app.inject({ method: 'GET', url: '/api/saves/..%2Fmeta/dashboard', headers: { cookie } });
    expect(badSave.statusCode).toBe(400);

    const dash = await app.inject({ method: 'GET', url: `/api/saves/${saveId}/dashboard`, headers: { cookie } });
    expect(dash.statusCode).toBe(200);
    expect(dash.json().club.slotKey).toBe('eng-t1-01');

    const cont = await app.inject({ method: 'POST', url: `/api/saves/${saveId}/continue`, headers: { cookie } });
    expect(cont.statusCode).toBe(200);
    expect(cont.json().currentDate).not.toBe(dash.json().currentDate);
    await app.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/api-auth-and-saves.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement auth, rate limiter, pack/save/game routes, and worker runner**

- `auth/crypto.ts`: `hashPassword(pw)` and `verifyPassword(pw, stored)` using `crypto.scryptSync` + `crypto.timingSafeEqual`, plus 32-byte hex session tokens.
- `auth/rate-limit.ts`: Sliding-window IP limiter (5 failed attempts / 15 min → `429`).
- `auth/routes.ts`: Optional env-var auto-seed (`FM_ADMIN_USER`/`FM_ADMIN_PASS`), one-time `/api/auth/setup`, `/api/auth/login` (`rememberMe` → 30d vs 24h cookie; `secure` true when `req.protocol === 'https'`), `/api/auth/logout`, and `requireAuth` preHandler hook protecting all `/api/*` (except `/api/auth/*`) and `/ws/*`.
- `worker/sim-worker.ts`: Runs `advanceOneDay` bursts (advancing up to 7 days until hitting a `USER_MATCH`, `MANDATORY_INBOX`, or `SEASON_COMPLETE`) off the main Fastify event loop (with clean synchronous fallback in test env if needed).
- `routes/packs.ts`, `routes/saves.ts`, `routes/game.ts`: Full Zod-validated endpoints calling `assertSafeId` on every `:saveId` / `:packId` param.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/api-auth-and-saves.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add personal auth, rate limiting, pack/save manager, and game REST API"
```

---

### Task 9: Live Match WebSocket Host, Reconnect Hydration & Single-Port Static Hosting

**Files:**
- Create: `apps/server/src/ws/match-ws.ts`
- Create: `apps/server/src/index.ts`
- Modify: `apps/server/src/app.ts`
- Test: `apps/server/src/__tests__/match-ws.test.ts`

**Interfaces:**
- Consumes: `buildApp`, `loadWorldSnapshot`, `persistWorldChanges`, `createCheckpoint`, `LiveMatchSession` from Tasks 5, 7, 8
- Produces:
  - Authenticated WebSocket endpoint `/ws/match/:saveId/:fixtureId`
  - Active in-memory `MatchHub` keyed by `${saveId}:${fixtureId}` supporting pause/play, speed `1|2|4|8`, highlight modes (`full`, `extended`, `key`, `commentary`), live commands (`substitute`, `updateTactic`, `shout`, `teamTalk`, `instantResult`), seamless client reconnect hydration, and idempotent SQLite commit on `FULL_TIME`.
  - Single-port executable entrypoint `apps/server/src/index.ts` serving `apps/web/dist` with SPA fallback (`index.html`).

- [ ] **Step 1: Write the failing WebSocket match & reconnect test (Review Focus #1 & #5)**

```ts
// apps/server/src/__tests__/match-ws.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { buildApp } from '../app.js';

describe('Live Match WebSocket Host', () => {
  let tmpDir: string;
  beforeEach(() => { tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-ws-')); });
  afterEach(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

  it('rejects unauthenticated WS, hydrates mid-match reconnects, and commits full-time result once', async () => {
    const app = await buildApp({ port: 0, dataDir: tmpDir });
    const addr = await app.listen({ port: 0, host: '127.0.0.1' });
    const wsBase = addr.replace('http://', 'ws://');

    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'boss', password: 'strong-password-123' } });
    const cookie = (setup.headers['set-cookie'] as string).split(';')[0];
    const created = await app.inject({ method: 'POST', url: '/api/saves', headers: { cookie }, payload: { name: 'WS Test', managerName: 'Alex', clubSlotKey: 'eng-t1-01', seed: 12 } });
    const { saveId } = created.json();
    const dash = await app.inject({ method: 'GET', url: `/api/saves/${saveId}/dashboard`, headers: { cookie } });
    const fixtureId = dash.json().nextFixture.id;

    // 1. Unauthenticated connection rejected
    await expect(new Promise((_, rej) => {
      const badWs = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`);
      badWs.on('unexpected-response', (_req, res) => rej(res.statusCode));
      badWs.on('close', (code) => rej(code));
    })).rejects.toBeTruthy();

    // 2. Connect, advance via play briefly, disconnect, reconnect -> receives hydrated snapshot at > 0 ticks
    const ws1 = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`, { headers: { cookie } });
    const firstMsg: any = await new Promise((res) => ws1.once('message', (d) => res(JSON.parse(d.toString()))));
    expect(firstMsg.type).toBe('snapshot');
    ws1.send(JSON.stringify({ type: 'speed', speed: 8 }));
    ws1.send(JSON.stringify({ type: 'play' }));
    await new Promise((r) => setTimeout(r, 250));
    ws1.close();

    const ws2 = new WebSocket(`${wsBase}/ws/match/${saveId}/${fixtureId}`, { headers: { cookie } });
    const hydrated: any = await new Promise((res) => ws2.once('message', (d) => res(JSON.parse(d.toString()))));
    expect(hydrated.type).toBe('snapshot');
    expect(hydrated.snapshot.tick).toBeGreaterThan(0);

    // 3. Instant result finishes and persists cleanly to SQLite
    ws2.send(JSON.stringify({ type: 'instantResult' }));
    const ftMsg: any = await new Promise((res) => {
      ws2.on('message', (d) => {
        const parsed = JSON.parse(d.toString());
        if (parsed.type === 'fullTime') res(parsed);
      });
    });
    expect(ftMsg.report.fixtureId).toBe(fixtureId);
    ws2.close();

    const afterDash = await app.inject({ method: 'GET', url: `/api/saves/${saveId}/dashboard`, headers: { cookie } });
    expect(afterDash.json().nextFixture?.id).not.toBe(fixtureId);
    await app.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/match-ws.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `ws/match-ws.ts`, update `app.ts` static SPA hosting, and create `src/index.ts`**

- Register `@fastify/websocket` and validate session cookie + `assertSafeId(saveId)` in the route `preValidation` hook before upgrading.
- `MatchHub` keeps active `LiveMatchSession` instances paused on disconnect (auto-cleaning up after idle timeout) so reconnecting from another device immediately receives `{ type: 'snapshot', snapshot: session.getSnapshot() }`. When `highlightMode` is `key` or `extended`, the server fast-advances quiet midfield ticks (streaming lightweight clock/momentum/commentary updates) and replays the buffered 5-second lead-in + live 10Hz 2D frames whenever an incident/chance triggers—while `full` streams every tick live and `commentary` streams fast events/stats only.
- On `FULL_TIME` (either tick completion or `instantResult`), guard with `committed: boolean`, write fixture goals/report/fatigue/injuries/morale/form updates into SQLite, trigger rolling pre/post-match autosave, emit `{ type: 'fullTime', report }`, and evict from `MatchHub`.
- Wire `@fastify/static` in `app.ts` to serve `apps/web/dist` when present with SPA fallback for non-`/api` routes, and expose `apps/server/src/index.ts` listening on `0.0.0.0:${PORT}`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/match-ws.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/server/src apps/server/src/__tests__/match-ws.test.ts
git commit -m "feat(server): add live match WebSocket host with reconnect hydration and single-port static hosting"
```

---

### Task 10: Web Client Shell, Personal Login, Save/Pack Manager, Inbox & Competitions

**Files:**
- Create: `apps/web/package.json`, `apps/web/tsconfig.json`, `apps/web/vite.config.ts`, `apps/web/index.html`, `apps/web/src/index.css`, `apps/web/src/main.tsx`
- Create: `apps/web/src/api/client.ts`, `apps/web/src/store/gameStore.ts`
- Create: `apps/web/src/components/layout/AppShell.tsx`
- Create: `apps/web/src/pages/LoginPage.tsx`, `apps/web/src/pages/SaveManagerPage.tsx`, `apps/web/src/pages/InboxPage.tsx`, `apps/web/src/pages/CompetitionsPage.tsx`, `apps/web/src/App.tsx`
- Test: `apps/web/src/__tests__/app-shell.test.tsx`

**Interfaces:**
- Consumes: Server REST API from Task 8 (`@fm-web/engine` types)
- Produces:
  - Authenticated SPA with First-Run Setup / Login page (`rememberMe`), Save Manager (create/load/delete/checkpoints/autosaves + EA FC CSV / `fm-pack-v1` JSON Pack Uploader with validation summary + Nation/Division/Club picker), responsive `AppShell` (desktop pinned sidebar + mobile slide-out drawer + top bar with club color accent, date, next fixture countdown, and **Continue** button), `InboxPage`, and `CompetitionsPage` (1st & 2nd division standings with green promotion / amber playoff / red relegation zone bands + fixture schedule).

- [ ] **Step 1: Scaffold `apps/web` with Vite, React 19, Tailwind CSS v4, Zustand, TanStack Table/Virtual, PixiJS v8, and Vitest + Testing Library**

Configure Vite dev proxy (`/api` and `/ws` → `http://127.0.0.1:7779`) and `apps/web/src/index.css` with crisp dark FM broadcast theme tokens (`--fm-bg`, `--fm-surface`, `--fm-border`, `--fm-accent`, FM attribute tier colors `1–5` muted, `6–10` slate, `11–15` emerald, `16–20` gold/cyan).

- [ ] **Step 2: Write the failing UI test for auth gate, pack upload summary, and responsive AppShell**

```tsx
// apps/web/src/__tests__/app-shell.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AppShell } from '../components/layout/AppShell.js';

describe('AppShell', () => {
  it('renders club header, navigation items, date, and triggers Continue callback', () => {
    const onContinue = vi.fn();
    render(
      <AppShell
        clubName="Chelsea"
        primaryColor="#034694"
        currentDate="2025-08-16"
        unreadCount={3}
        activeTab="inbox"
        onSelectTab={() => {}}
        onContinue={onContinue}
        continueLabel="Continue"
      >
        <div>Body Content</div>
      </AppShell>,
    );
    expect(screen.getByText('Chelsea')).toBeTruthy();
    expect(screen.getByText('2025-08-16')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm --workspace=@fm-web/web test -- --run src/__tests__/app-shell.test.tsx`
Expected: FAIL

- [ ] **Step 4: Implement `api/client.ts`, `store/gameStore.ts`, `AppShell.tsx`, `LoginPage.tsx`, `SaveManagerPage.tsx`, `InboxPage.tsx`, `CompetitionsPage.tsx`, and `App.tsx`**

Build each page using clean composition (no prop-drilling waterfalls) and crisp sports-management density. In `SaveManagerPage.tsx`, include the Pack Upload dropzone accepting `.csv` (EA FC/SoFIFA) or `.json` (`fm-pack-v1`), displaying imported club/player counts and any row warnings cleanly before launching a new career with any club across the 10 playable 1st & 2nd divisions.

- [ ] **Step 5: Run test and TypeScript/Vite build to verify**

Run: `npm --workspace=@fm-web/web test -- --run src/__tests__/app-shell.test.tsx && npm --workspace=@fm-web/web run build`
Expected: PASS and clean Vite build into `apps/web/dist`.

- [ ] **Step 6: Commit**

```bash
git add apps/web package-lock.json
git commit -m "feat(web): add FM responsive shell, personal auth, save/pack manager, inbox, and competitions"
```

---

### Task 11: Virtualized Squad Table, Player Profile & Interactive Tactics Board

**Files:**
- Create: `apps/web/src/pages/SquadPage.tsx`
- Create: `apps/web/src/pages/PlayerProfilePage.tsx`
- Create: `apps/web/src/pages/TacticsPage.tsx`
- Modify: `apps/web/src/App.tsx`
- Test: `apps/web/src/__tests__/tactics-and-squad.test.tsx`

**Interfaces:**
- Consumes: `FORMATION_PRESETS`, `ROLE_DEFINITIONS`, `Player`, `Tactic` from `@fm-web/engine`; `api/client.ts` & `gameStore.ts` from Task 10
- Produces:
  - `SquadPage`: Virtualized `@tanstack/react-table` grid with preset views (`General`, `Fitness & Morale`, `Key Attributes`, `Season Stats`), sorting, position/search filters, sticky player name column on narrow viewports, color-coded condition/sharpness/morale/form pills.
  - `PlayerProfilePage`: Full 46 visible 1–20 attributes grouped (Technical / Mental / Physical or GK), role-key attribute highlighting, 14-position familiarity pitch diagram, health/morale/form/contract summary.
  - `TacticsPage`: Interactive 2D formation pitch (formation preset switcher, swap/assign players to 11 slots + 9 bench, role & duty selectors per slot, 7-level mentality bar, In-Possession / In-Transition / Out-of-Possession instructions, save button persisting via `PUT /api/saves/:saveId/tactics`).

- [ ] **Step 1: Write the failing squad sorting & tactics update test**

```tsx
// apps/web/src/__tests__/tactics-and-squad.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { generateStarterWorld, createDefaultTactic } from '@fm-web/engine';
import { TacticsPage } from '../pages/TacticsPage.js';

describe('TacticsPage', () => {
  it('allows switching formation preset and mentality and saves updated tactic', () => {
    const world = generateStarterWorld(9, 2025);
    const club = world.clubs[0];
    const squad = world.players.filter((p) => p.clubId === club.id);
    const tactic = createDefaultTactic(club.id, squad, '4-3-3');
    const onSave = vi.fn();

    render(<TacticsPage squad={squad} initialTactic={tactic} onSaveTactic={onSave} />);
    fireEvent.change(screen.getByLabelText(/formation/i), { target: { value: '4-2-3-1' } });
    fireEvent.change(screen.getByLabelText(/mentality/i), { target: { value: 'ATTACKING' } });
    fireEvent.click(screen.getByRole('button', { name: /save tactics/i }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].formation).toBe('4-2-3-1');
    expect(onSave.mock.calls[0][0].mentality).toBe('ATTACKING');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/web test -- --run src/__tests__/tactics-and-squad.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement `SquadPage.tsx`, `PlayerProfilePage.tsx`, `TacticsPage.tsx`, and wire routes in `App.tsx`**

Use `@tanstack/react-table` + `@tanstack/react-virtual` in `SquadPage` for silky scrolling across large squads; render exact FM 1–20 color tiers in `PlayerProfilePage`; allow clicking/dragging players between pitch slots and bench in `TacticsPage` while warning if an injured/suspended player is selected.

- [ ] **Step 4: Run test and build to verify**

Run: `npm --workspace=@fm-web/web test -- --run src/__tests__/tactics-and-squad.test.tsx && npm --workspace=@fm-web/web run build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): add virtualized squad table, FM player profile, and interactive tactics board"
```

---

### Task 12: PixiJS v8 2D Live Match Renderer, Match Day HUD & End-to-End Verification

**Files:**
- Create: `apps/web/src/components/match/PitchCanvas.tsx`
- Create: `apps/web/src/pages/MatchDayPage.tsx`
- Modify: `apps/web/src/App.tsx`
- Test: `apps/web/src/__tests__/match-day.test.tsx`

**Interfaces:**
- Consumes: `MatchTickFrame`, `MatchEvent`, `MatchReport`, `PITCH_LENGTH`, `PITCH_WIDTH` from `@fm-web/engine`; `/ws/match/:saveId/:fixtureId` from Task 9
- Produces:
  - `PitchCanvas`: PixiJS v8 async-initialized (`await app.init({ antialias: true, resolution: window.devicePixelRatio, autoDensity: true })`) entertaining 2D football pitch rendering alternating mowed grass bands, crisp touchlines/penalty boxes/goals, subtle dynamic ball-tracking camera (gently zooming in on penalty-box chances), 22 smooth-interpolated circular player tokens (club kit fill, border, shirt number, stamina arc, floating active **ball-carrier nameplate**), ball + height-scaled shadow + curving pass/shot trail, goal net ripple, on-pitch incident flashes (**GOAL! banner**, **YELLOW/RED CARD**, **OFFSIDE line**, **WOODWORK / BIG SAVE**), optional toggleable Web Audio stadium whistle/crowd SFX, and clean unmount disposal (`app.destroy(true)`).
  - `MatchDayPage`: Broadcast-style live match center with Pre-Match / Half-Time / Full-Time team talk panel, seamless Watch Mode switcher (`Full Match`, `Extended Highlights`, `Key / Event-Driven`, `Commentary Only`, `Instant Result`), Play/Pause + `1x/2x/4x/8x` speed controls, broadcast scoreboard with stoppage time & **live momentum bar graph**, dramatic pinned headline + scrollable **live commentary & event timeline**, comprehensive **live match stats** (possession, shots, on target, big chances, xG, pass %, tackles, fouls, corners, saves), live 1.0–10.0 player ratings with body-language/morale badges, touchline shouts, live mentality/tactic tweak drawer, and 5-sub / 3-window substitution bar.

- [ ] **Step 1: Write the failing MatchDay HUD test**

```tsx
// apps/web/src/__tests__/match-day.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MatchControlsBar } from '../pages/MatchDayPage.js';

describe('MatchControlsBar', () => {
  it('emits play/pause, speed, highlight mode, shout, and instantResult commands', () => {
    const onCommand = vi.fn();
    render(
      <MatchControlsBar
        isPlaying={false}
        speed={1}
        highlightMode="key"
        subsRemaining={5}
        windowsRemaining={3}
        onCommand={onCommand}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /play/i }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'play' });

    fireEvent.click(screen.getByRole('button', { name: '4x' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'speed', speed: 4 });

    fireEvent.click(screen.getByRole('button', { name: /instant result/i }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'instantResult' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/web test -- --run src/__tests__/match-day.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement `PitchCanvas.tsx` (following installed `pixijs` v8 skill patterns) and `MatchDayPage.tsx`**

- Initialize PixiJS v8 asynchronously inside a cleanup-safe `useEffect` (guarding against StrictMode double-mount), maintain a ring buffer of the latest 2 `MatchTickFrame`s (`prevFrame`, `nextFrame`) and interpolate positions linearly inside `app.ticker.add` at 60fps.
- Wire `MatchDayPage` to `/ws/match/:saveId/:fixtureId` with automatic reconnect hydration on socket drop, rendering the live 2D pitch alongside scoreboard, stats/xG, live commentary, live ratings, shouts, subs, and full-time report with "Return to Inbox" button.

- [ ] **Step 4: Run full workspace test suite, production build, and live end-to-end smoke check**

Run: `npm test && npm run build`
Expected: All Vitest suites in `packages/engine`, `apps/server`, and `apps/web` PASS, and `apps/web/dist` + `apps/server/dist` build with zero TypeScript errors.

Then boot the single-port server (`PORT=3099 DATA_DIR=/tmp/fm-smoke node apps/server/dist/index.js`), verify `GET /` serves the built SPA, complete setup → create save → Continue → run match to full-time → verify clean persistence, and shut down the smoke server cleanly.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): add PixiJS v8 2D pitch renderer and full Match Day HUD"
```
