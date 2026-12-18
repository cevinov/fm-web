# FM-Web — Self-Hosted 2D Browser Football Manager Design

**Date:** 2026-12-18  
**Status:** Approved

---

## 1. Intent & Why

Build a full-depth, single-player Football Manager game that runs as a self-hosted web application on the user's own machine/home server and is accessible from any of their personal devices over Tailscale or Cloudflare Tunnel.

- **User:** Single player (the owner only—no online multiplayer or co-op).
- **Primary motivation:** Play a true Football Manager career freely across multiple devices (laptop, desktop, tablet, and occasionally phone) without being tied to one machine, with all saves and simulation state persisted centrally on the host server.
- **Play style:** Focus on managing a single club at a time (e.g., Chelsea FC via a real-world pack) in a realistic top European football universe, playing multi-season careers until switching clubs via the job market or starting a new save file.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Full single-player FM depth:** Tactics & formations, 2D match simulation with live management, transfers/loans/contracts, club finances, scouting & coaching staff, training & youth development, squad happiness/dynamics/morale, press/media, board expectations, domestic/continental cups, background international breaks, and promotion/relegation.
- **Holistic, realistic match outcomes everywhere:** Every match—both user-played matches in the 22-agent 2D engine and AI-vs-AI matches across all leagues—evaluates the full context of each player and club: player attributes, tactical fit, fitness/health/injury status, current form, player happiness/morale, club training & medical facilities, coaching & medical staff quality, and home/derby context.
- **Authentic 2D match day:** A real-time 22-agent 2D pitch simulation (classic FM "dots on a pitch") where formations, roles, and tactical instructions visibly change how players move and play.
- **Real-world football pyramid structure:** Major European nations modeled with 1st and 2nd divisions, full promotion/relegation, domestic cups, and continental tournaments. Ships with a rich procedural starter world + a **JSON/CSV real-world pack importer from Milestone 1** so real clubs and players can be loaded immediately.
- **Cross-device continuity & security:** Centralized server-side save files (multiple save slots, instant cross-device resume + restore checkpoints) protected by a personal single-account login page safe for exposure behind Cloudflare Tunnel or Tailscale.
- **Snappy day-to-day flow:** Advancing days and simulating AI fixtures across the 5-nation world takes ~1–2 seconds, never freezing the browser.
- **Desktop & tablet-first UX with phone usability:** High-density FM data views on desktop/tablet, gracefully usable on phones for inbox checks, lineup tweaks, and advancing days.

### Non-Goals
- 3D match graphics, 3D stadiums, or player facegen meshes.
- Online multiplayer, co-op, leaderboards, or multi-tenant user registration.
- Bundling copyrighted real-world player databases, club crests, or photos inside the repository.
- Simulating 25+ playable nations simultaneously in a single save.

### Anti-Goals (Failure Modes to Avoid)
- **Cosmetic tactics or shallow match rolls:** A match engine that ignores tactical roles, player happiness, fitness/injuries, recent form, or club staff/facilities and merely compares overall ratings.
- **Broken long-term economy:** AI clubs going bankrupt across 5+ seasons, hoarding 80 players, or failing to develop/replace aging squads.
- **Sluggish data UI:** Browser lag when filtering/sorting thousands of players in squad or scouting tables.
- **Schema rewrites between milestones:** Building Milestone 1 with a toy data model that has to be thrown away when adding transfers, scouting, or squad dynamics.

---

## 3. Approaches Considered

### Approach A: Unified TypeScript Monorepo — React + PixiJS v8 + Node/Fastify + SQLite *(Picked)*
- **Architecture:** Single TypeScript monorepo (`pnpm` workspaces) with `packages/engine` (pure deterministic simulation & 22-agent 2D match engine), `apps/server` (Fastify REST + WebSocket + single-port static hosting + SQLite per save), and `apps/web` (React + Vite + Tailwind CSS + TanStack Table + Zustand + PixiJS v8).
- **Trade-offs:** Slightly higher CPU/RAM overhead than Go/Rust if simulating 25+ nations at once—a non-issue given our focused 5-nation / 10-league scope. In return, sharing exact TypeScript domain models across engine, server, and UI dramatically accelerates development and eliminates cross-language drift across dozens of interconnected FM rules.
- **Why picked:** Best fit for a single-port self-hosted app with a focused European world, fast iteration on deep FM rules, strong SQL querying for scouting/transfers, and pure headless engine testing with Vitest.

### Approach B: Go / Rust Simulation Server + SQLite + React/PixiJS Frontend
- **Architecture:** Compiled Go/Rust backend running simulation, match engine, SQLite, and static serving; React/PixiJS client.
- **Trade-offs:** Fastest raw simulation speed and lowest RAM footprint, but requires maintaining two languages and duplicating complex FM schemas/types across backend and frontend. Unnecessary overhead for a 5-nation single-player save.

### Approach C: Next.js All-in-One Monolith + SQLite + Plain HTML5 Canvas
- **Architecture:** Single Next.js app with API routes and raw `<canvas>` 2D pitch drawing.
- **Trade-offs:** Request/response architecture fights stateful real-time WebSocket match playback (pause, speed changes, live shouts), and raw `<canvas>` requires manually rebuilding zoom, retina sharpness, and layered visual overlays (heatmaps, trails) that PixiJS v8 provides cleanly.

---

## 4. System Architecture & Hosting

### 4.1 Monorepo Layout *(Our Call)*
```text
fm-web/
├── packages/
│   └── engine/          # Pure TS simulation engine, 22-agent match engine, AI resolver, world gen, importer
├── apps/
│   ├── server/          # Fastify server, Auth, SQLite persistence, worker thread, WebSocket match host
│   └── web/             # React + Vite + Tailwind + TanStack Table + Zustand + PixiJS v8
├── data/                # Runtime persistence (gitignored): meta.db + saves/<id>.db + packs/
└── docs/                # Design specs & plans
```

- **`packages/engine` has zero DOM and zero Node filesystem/network dependencies.** All randomness uses a seeded PRNG so matches and season ticks are deterministic, reproducible, and testable in headless Vitest runs (including Monte Carlo balance suites across hundreds of simulated matches).

### 4.2 Single-Port Self-Hosting & Reverse Proxy *(Our Call)*
- Fastify serves the compiled React SPA (`apps/web/dist`), REST API (`/api/*`), and WebSocket endpoint (`/ws/match`) on **one configurable port** (default `7779`).
- `trustProxy: true` is enabled so HTTPS termination via **Cloudflare Tunnel** or **Tailscale Serve** sets secure cookies and real client IPs accurately.
- Ships with `pnpm start` plus an optional `Dockerfile` and `docker-compose.yml` mounting `./data`.

### 4.3 Personal Account Login *(User Requirement; Security Details Are Our Call)*
- Single personal account—no public signup.
- **Bootstrapping:** On first launch (when no user exists in `data/meta.db`), the app opens a one-time **"Create Manager Account"** setup screen (or reads optional `FM_ADMIN_USER` / `FM_ADMIN_PASS` environment variables). Once created, registration is permanently locked.
- **Credentials & Sessions:** Passwords hashed via Node's built-in `crypto.scrypt` with per-user random salt. Authenticated sessions use an opaque cryptographically random token stored in `data/meta.db` and sent via an `HttpOnly`, `SameSite=Lax` cookie (`Secure` automatically when behind HTTPS/proxy).
- **Hardening:** Login rate-limiting (5 attempts / 15 min per IP) and optional "Remember this device (30 days)" vs. 24-hour session lifetime.

### 4.4 Multi-Save Persistence & Checkpoint Semantics *(Our Call)*
- **`data/meta.db` (SQLite, WAL mode):** User credentials, active sessions, save slot index (save name, manager name, current club, in-game date, season, last played timestamp, pack name), and uploaded database pack registry.
- **`data/saves/<save-id>.db` (SQLite, WAL mode):** Each career save is a self-contained SQLite file managed with Drizzle ORM + `better-sqlite3`.
- **Live-Commit + Checkpoints:** In-game actions commit immediately to `data/saves/<id>.db` so switching from laptop to tablet/phone over Tailscale or Cloudflare Tunnel is instant with zero risk of lost progress. For rollback safety, the Save Manager provides:
  - **Rolling Autosaves** (last 3 automatic weekly/pre-match snapshots via SQLite online backup API).
  - **Named Manual Checkpoints** (one-click snapshot & restore before key moments like cup finals or transfer deadlines), plus duplicate, delete, and `.db` backup download.
- **Development Milestone Compatibility:** Upfront schemas include core structures cleanly across modules to prevent structural rewrites, while starting a fresh career when upgrading between initial development milestones (M1 → M5) is expected. Once M5 is complete, subsequent releases use forward SQLite migrations.
- **Non-blocking simulation:** Heavy day/week/window/season ticks run in a Node `worker_threads` worker so the Fastify server and UI stay responsive, reporting progress back over HTTP/WebSocket.

---

## 5. Football World, Competitions & Real-World Data Importer

### 5.1 Default Football World Scope *(User Requirement + Our Proposed Defaults)*
Focused on the **Top 5 European football nations**, each with **1st and 2nd divisions** (10 playable leagues total, 196 playable clubs, ~5,500–6,500 players + ~1,500 staff):

| Nation | 1st Division (Tier 1) | 2nd Division (Tier 2) | Relegation / Promotion Rules |
|---|---|---|---|
| **England** | Premier Tier (20) | Championship Tier (24) | Bottom 3 down; Top 2 up + 3rd–6th playoff |
| **Spain** | Primera Tier (20) | Segunda Tier (22) | Bottom 3 down; Top 2 up + 3rd–6th playoff |
| **France** | Ligue Tier 1 (18) | Ligue Tier 2 (18) | Bottom 2 down + 16th playoff; Top 2 up + 3rd–5th playoff |
| **Italy** | Serie Tier A (20) | Serie Tier B (20) | Bottom 3 down; Top 2 up + 3rd–8th playoff |
| **Germany** | Bundesliga Tier 1 (18) | Bundesliga Tier 2 (18) | Bottom 2 down + 16th playoff; Top 2 up + 3rd playoff |

- **Domestic Cups:** 1 knockout cup per nation (Tier 1 & Tier 2 clubs enter; single-leg knockout with extra time & penalties).
- **Continental Competitions *(Our Proposed Default: 36-Team Modern Format)*:**
  - **Champions Cup** and **Europa Cup** both use the modern **36-team league phase** (4-pot constrained draw, 8 matchdays running through January; Top 8 qualify directly for the Round of 16, 9th–24th play a two-legged knockout playoff, followed by two-legged knockouts and a single-leg final).
  - Qualification comes from Tier 1 league finishes + domestic cup winners across the 5 nations, supplemented by ~40–60 lightweight outer-world European/global clubs (Portugal, Netherlands, Brazil, Argentina, etc.) so continental brackets and international scouting feel alive without simulating extra full leagues.
- **Background International Football *(Our Proposed Default: Included)*:**
  - FIFA international break windows are reserved in the Milestone 1 fixture scheduler across all 5 nations.
  - National teams simulate background friendlies, qualifiers, and biennial summer tournaments (Euros / World Cup), calling up players, tracking international caps/goals, applying travel fatigue and injury risk, and triggering international appearance contract bonuses.
- **Eligibility & Financial Rules *(Our Proposed Default: Unified Streamlined Ruleset)*:**
  - Real nation-specific Summer & Winter transfer windows, club wage/transfer budgets, and a unified FFP/sustainability check—without UK work-permit rejections, non-EU slot limits, or 25-man squad registration paperwork.

### 5.2 Starter World Generator + Real-World Data Pipeline (`fm-pack-v1`) *(Approved: Option 1)*
- **Built-in Starter World (Fictionalized Names, Canonical Slot Keys):** Ships with a procedural generator creating all 5 nations, 10 leagues, 196 clubs (+ ~50 outer-world clubs), realistic squads, staff, and facilities using fictionalized names (e.g., *"West London Blues"*, *"North Madrid"*), each anchored by a stable canonical slot key (e.g., `eng-t1-01`). This keeps copyrighted real-world names out of the repository while making the game playable immediately.
- **Primary Real-World Source — EA FC / SoFIFA CSV Adapter + 1-Click Kaggle & Direct URL Sync (Milestone 1):**
  - Imports standard community EA FC / SoFIFA CSV exports (e.g., `EAFC26-Men.csv`, `EAFC27-Men.csv`) as well as the **EA SPORTS FC 27 60-column official API schema** (e.g., `mikedpad/ea-sports-fc27-player-ratings`, computing age from `birthdate`, mapping `first_name`+`last_name`+`common_name` and space-separated `other_positions`, and filtering `Women's Football` rows cleanly) covering all 10 playable 1st & 2nd divisions across England, Spain, France, Italy, and Germany.
  - Deterministically maps `1–99` EA FC/SoFIFA attributes onto FM's `1–20` attribute scale + CA/PA (`1–200`), converts currencies to **USD (`$`)**, and synthesizes any missing FM-only attributes or missing valuation/wage/potential fields consistently by position and rating.
  - **1-Click Kaggle Official API Auto-Sync & Direct HTTPS URL Import:** Users can save their personal Kaggle API credentials (`kaggle.json` or `username` + `key`, stored locally in `data/meta.db` and never echoed back to the browser) or paste a direct `https://` `.csv` / `.zip` / `.json` link right inside the Pack Manager. The server fetches over HTTPS with strict SSRF protection (IPv4/IPv6 private/loopback/link-local/NAT64 blocking on initial URL and every redirect, stripping `Authorization`/`Cookie` cross-origin), extracts ZIP archives via a zero-dependency `node:zlib` central-directory reader (auto-selecting men's CSVs with zip-slip and 150 MB uncompressed caps), and validates + saves the pack in one click.
  - **In-Game Data Packs Guide Menu:** A dedicated **Data Packs Guide** navigation tab (and Save Manager shortcut) lists curated real-world Kaggle/SoFIFA dataset links (`EA SPORTS FC 27`, `FC 26`, `EAFC26 Men`) and 3-step `kaggle.json` setup instructions so players can refresh rosters anytime without leaving the app.
  - **Season-to-Season Refresh Workflow:** Whenever a new real-world season starts (e.g., `2025/26` → `2026/27`), the user either clicks a 1-click Kaggle preset, pastes a direct HTTPS URL, or uploads a local CSV in the Pack Manager to generate a fresh named season pack and start a new career with updated rosters, transfers, and promoted/relegated clubs.
- **Native `fm-pack-v1` JSON/CSV & Partial Overrides (Milestone 1):**
  - Accepts full FM-attribute packs, sparse real-world datasets (name, club, DOB, nationality, position, overall/market value → deterministic attribute synthesizer), and partial override packs mapped by canonical slot keys (e.g., real club names/colors/budgets over generated players).
- **Optional Live Roster Sync — API-Football Free-Tier Patcher (Milestone 5):**
  - Optional adapter using the user's own free `API-Football` (`api-sports.io`, 100 req/day) key to patch newly completed real-world transfers and league promotions/relegations directly onto an existing season pack when a transfer window has just closed ahead of the next CSV release.
  - Runs as a **resumable multi-day background sync** (~210 requests total across 196 clubs → completes automatically across 2–3 days at \$0), moving transferred players to their new clubs and synthesizing attributes only for brand-new youngsters not yet present in the base pack.
- **Custom Crest Assets (Milestone 5 UI Polish):** Packs may include either safe external URLs or bundled local PNG/WebP/sanitized SVG crest assets inside a ZIP pack extracted and served safely from `data/packs/<pack-id>/assets/`.

---

## 6. Core Domain Models (FM-Faithful)

### 6.1 Players
- **Attributes (1–20 scale):**
  - *Technical (14):* Corners, Crossing, Dribbling, Finishing, First Touch, Free Kick Taking, Heading, Long Shots, Long Throws, Marking, Passing, Penalty Taking, Tackling, Technique.
  - *Mental (14):* Aggression, Anticipation, Bravery, Composure, Concentration, Decisions, Determination, Flair, Leadership, Off the Ball, Positioning, Teamwork, Vision, Work Rate.
  - *Physical (8):* Acceleration, Agility, Balance, Jumping Reach, Natural Fitness, Pace, Stamina, Strength.
  - *Goalkeeping (10, for GKs):* Aerial Reach, Command of Area, Communication, Eccentricity, First Touch, Handling, Kicking, One on Ones, Reflexes, Rushing Out.
  - *Hidden / Simulation Attributes:* Current Ability (`CA`, 1–200), Potential Ability (`PA`, 1–200), Consistency, Important Matches, Injury Proneness, Professionalism, Ambition, Loyalty, Temperament, Adaptability.
- **Positions:** 0–20 familiarity across standard FM positions (`GK`, `DL`, `DC`, `DR`, `WBL`, `DM`, `WBR`, `ML`, `MC`, `MR`, `AML`, `AMC`, `AMR`, `ST`) + preferred foot (Left/Right/Both).
- **Dynamic State:** Condition (0–100%), Match Sharpness (0–100%), Fatigue (0–100), Morale (0–100), Happiness/Concerns, Recent Form (rolling last 5 match ratings), Injury (type, severity, expected return date, playing-with-knock flag), Suspensions, International Caps/Goals, Contract (weekly wage, expiry, agreed playing time, bonuses, release clause, sell-on %), Season & Career Statistics.

### 6.2 Clubs, Facilities & Staff
- **Club Infrastructure (1–20 ratings, initialized from Milestone 1):** Training Facilities, Youth Facilities, Medical / Sports Science Facilities, Youth Recruitment, Junior Coaching, Stadium Capacity, Club Reputation, Finances (balance, transfer budget, wage budget).
- **Staff Roles:** Assistant Manager, Head of Youth Development, Coaches, Goalkeeping Coach, Fitness Coach, Chief Scout, Scouts, Chief Physio, Physios, Director of Football.
- **Staff Attributes (1–20):** Attacking, Defending, Tactical, Technical, Mental, Fitness, Goalkeeping, Working with Youngsters, Judging Player Ability, Judging Player Potential, Tactical Knowledge, Physiotherapy, Sports Science, Motivating, Determination, Level of Discipline.

---

## 7. Tactics, Holistic Match Realism & 22-Agent 2D Match Engine

### 7.1 Tactical System
- **Formation Builder:** Drag-and-drop 11-slot pitch supporting classic presets (`4-3-3`, `4-2-3-1`, `4-4-2`, `3-5-2`, `3-4-2-1`, `5-3-2`) and custom slot placement, plus bench selection (up to 9 subs).
- **Roles & Duties:** Curated, meaningful FM roles per position (e.g., Sweeper Keeper, Ball-Playing Defender, Wing-Back, Inverted Full-Back, Defensive Midfielder, Deep-Lying Playmaker, Box-to-Box, Mezzala, Attacking Midfielder, Winger, Inside Forward, Advanced Forward, Target Forward, Pressing Forward) with **Defend / Support / Attack** duties that directly drive positioning zones and action weights.
- **Team Instructions:** Mentality (7 levels, Very Defensive → Very Attacking), In-Possession (passing directness, tempo, width, play out of defence, work ball into box / shoot on sight, focus play), In-Transition (counter-press/regroup, counter/hold shape, GK distribution), Out-of-Possession (defensive line, line of engagement, pressing intensity, prevent short GK distribution, tackling intensity).
- **Player Instructions, Set Pieces & Opposition Instructions:** Per-slot instruction overrides, set-piece taker priority lists & basic routines, opposition marking/pressing/tackling instructions, and 3 saved tactical slots with **Tactical Familiarity** progression.

### 7.2 Shared Holistic Match Readiness & Realism Model *(User Requirement)*
**Both** the 22-agent 2D match engine (user matches) **and** the fast AI match resolver (all background matches across the 10 leagues, cups, and U21s) consume the exact same `MatchReadinessContext` computed before and during every match:

1. **Player Stats & Positional/Tactical Fit:** Effective on-pitch attributes are derived from base 1–20 stats scaled by positional familiarity (playing out of position applies clear decision/positioning penalties), tactical role suitability, and pre-match rolls against `Consistency` and `Important Matches` (for finals/derbies/relegation six-pointers).
2. **Health, Fitness & Injury State:**
   - **Condition (0–100%):** Below ~85%, sprint speed, acceleration, pressing intensity, and late-game concentration degrade sharply.
   - **Match Sharpness (0–100%):** Rusty players returning from injury or long bench spells suffer first-touch, timing, and composure penalties.
   - **Knocks & Injury Risk:** Playing an injured/orange-knock player or over-fatigued starter causes severe performance drop-off and markedly increases in-match injury probability.
3. **Player Happiness, Morale & Current Form:**
   - **Happiness & Morale:** Unhappy players (broken promises, unsettled transfer requests, low morale) lose composure, work rate, and decision quality under pressure; high morale boosts bravery, movement, and clinical finishing.
   - **Recent Form:** Hot/cold streaks (rolling last 5 ratings) apply bounded confidence modifiers to finishing, passing precision, and tackling timing.
   - **Team Cohesion & Tactical Familiarity:** Cohesive squads familiar with their formation execute passes, offside traps, and pressing triggers cleaner with fewer miscommunications.
4. **Club Facilities & Staff Quality:**
   - **Coaching Staff & Tactical Prep:** Club coaching quality (Attacking, Defending, Tactical, Technical, GK, Set Pieces) directly affects pre-match tactical readiness, set-piece conversion/defense, and in-match tactical discipline.
   - **Training Facilities:** Governs baseline squad sharpness retention, physical conditioning ceilings, and ongoing attribute development.
   - **Medical Staff & Sports Science Facilities:** Directly governs between-match fatigue recovery rate, reduces match/training injury probability, and speeds healthy return to full fitness—meaning clubs with poor medical teams suffer more fatigue slumps and injury crises across congested schedules.
5. **Match Context & Tactical Matchups:** Home advantage (scaled by stadium attendance/atmosphere), derby/rivalry intensity, weather/pitch wear, and genuine tactical rock-paper-scissors matchups (e.g., high defensive line vs. high-pace counter-attackers; narrow midfield vs. wide overlapping wing-backs).

*Milestone 1 Readiness Guarantee:* Even before full staff hiring and player-talk UIs arrive in Milestones 3–4, every club and player in Milestone 1 is initialized with realistic baseline facility ratings, staff quality profiles, morale, fitness, sharpness, and form so realistic match outcomes work from the very first playable build.

### 7.3 Real-Time 22-Agent 2D Match Engine *(User-Watched Matches)*
- **Coordinate System & Tick Rate:** Standard `105m × 68m` pitch simulated at **10 ticks/second** (`dt = 0.1s`) in `packages/engine`. Client renders at **60fps via PixiJS v8** with smooth interpolation between ticks.
- **Agent AI Loop (per player per tick):**
  1. **Phase & Anchor Zone:** Computes target zone from formation slot, role, duty, team mentality, defensive/pressing line height, and current ball zone + possession state.
  2. **Movement & Steering:** Acceleration, max speed (scaled by `Pace`, `Acceleration`, live `Condition`, knock state, and ball-carrying penalty), off-the-ball runs (`Off the Ball`, `Anticipation`), defensive marking/pressing (`Positioning`, `Marking`, `Work Rate`, `Aggression`), and GK positioning.
  3. **On-Ball Decision Utility:** Ball carrier scores options—short pass, through-ball, switch of play, cross, dribble, shield, shot, clearance—using effective holistic attributes (base stats modified by morale, form, sharpness, familiarity, coaching prep), tactical instructions, and nearby defensive pressure.
  4. **2D+Z Ball Physics & Resolution:** Ball moves in `(x, y, z)` with ground friction, air drag, gravity, bounce, interception/tackle/foul checks, offside detection on pass release, goalkeeper dive/reach/reflex save rolls, live injury checks (scaled by fatigue + club medical quality), and per-shot **xG** calculation.
  5. **Events & Set Pieces:** Clean state machine for kickoffs, throw-ins, corners, direct/indirect free kicks, goal kicks, penalties, yellow/red cards, injuries, substitutions, and stoppage time.
- **Entertaining Live Match Experience (PixiJS v8 + Broadcast HUD):**
  - **2D Pitch Visual Polish:** Classic top-down 2D pitch with alternating grass stripes, dynamic subtle ball-tracking camera (gently zooming toward the penalty area on big chances), team-colored circular tokens with shirt numbers, stamina rings, active **ball-carrier / target nameplates**, ball shadow & curving arc/trail, goal net ripple, and crisp on-pitch incident flashes (**GOAL! banner**, **YELLOW/RED CARD badge**, **OFFSIDE line**, **WOODWORK / BIG SAVE flash**), plus an optional toggleable stadium SFX layer (referee whistle, kick thump, crowd roar via Web Audio / PixiJS Sound).
  - **Flexible Watch Modes (switchable anytime mid-match):** **Full Match**, **Extended Highlights**, **Key / Event-Driven Highlights** (turbo-advances quiet midfield periods on the commentary/momentum bar, then automatically drops into live 2D playback ~5 seconds before every big chance, shot, save, goal, penalty, red card, or injury incident), **Commentary-Only**, and **Instant Result**.
  - **Live Broadcast HUD & Controls:** Broadcast scoreboard with club colors, stoppage-time indicator, and **live momentum graph**; rich, dramatic play-by-play **commentary ticker & event timeline**; live stats panel (possession, shots, on target, big chances, xG, pass %, tackles, fouls, corners, saves); live 1.0–10.0 player ratings with body-language/morale icons; pause/play + `1x/2x/4x/8x` speeds; mid-match tactical & mentality changes; 5 subs in 3 windows; touchline shouts; pre-match / half-time / full-time team talks; and post-match shot/average-position/heatmaps.

### 7.4 Fast Tactical AI Match Resolver *(Background League, Cup & U21 Matches)*
- Runs on the exact same `MatchReadinessContext` (lineup attributes, tactics/matchups, fitness/health, morale/happiness, form, coaching & medical staff, club facilities, home advantage) via a fast zone-control & possession-chance model (~1–3ms per match).
- Outputs full statistical fidelity: scoreline, goal/assist/card timestamps, xG, shots, possession, injuries (updating club injury tables!), fatigue drain, and per-player 1.0–10.0 ratings—so AI league tables, Golden Boot races, injury crises, and form streaks behave just as realistically as user-watched matches.
- Calibrated alongside the 22-agent engine via Vitest Monte Carlo suites verifying realistic football distributions (~2.6–2.9 goals/game, realistic home advantage, upset frequency, and correlation between fitness/morale/facilities and league points).

---

## 8. Full FM Management Subsystems

### 8.1 Transfers, Loans & Contracts
- **Windows:** Realistic Summer and Winter transfer windows per nation (free agents signable anytime; Bosman pre-contracts when ≤ 6 months remain).
- **Transfer & Loan Negotiations:** Multi-round offers with upfront fee, 12/24/36-month installments, appearance/goal/international bonuses, sell-on %, loan wage split, and optional/mandatory buy fees.
- **Contract Negotiations:** Interactive player + agent negotiations (weekly wage, contract length, agreed playing time, signing-on & loyalty bonuses, appearance/goal/clean-sheet/international bonuses, release clauses, agent fee, **agent patience meter**).
- **AI Transfer Market:** AI clubs perform squad gap analysis, evaluate fair value vs. age/CA/PA/contract, bid rationally on listed players and wonderkids, and respect budgets.

### 8.2 Club Finances
- **Budgets:** Transfer Budget + Weekly Wage Budget with a flexible **Budget Adjustment Slider**.
- **Cashflow:** Monthly & annual tracking of revenues (matchday tickets, TV/broadcast rights, league/cup prize money, sponsorships, player sales) and expenses (wages, bonuses, scouting, training/medical/youth facility upkeep, transfer installments).
- **Financial Guardrails:** Board enforces unified FFP/sustainability rules and scales next season's budgets based on club balance, continental qualification, or relegation revenue drops.

### 8.3 Scouting, Staff, Training, Medical & Youth Academy
- **Scouting & Attribute Masking:** Unscouted players show blurred attribute ranges (e.g., `11–15`). Assigning scouts progressively reveals exact attributes, CA/PA star ratings (relative to user's squad), estimated transfer/wage demands, and pros/cons. Includes shortlists and side-by-side comparison.
- **Staff Management:** Browse staff market, negotiate staff contracts, assign coaches to training categories (Attacking, Defending, Tactical, Technical, Fitness, GK) to maximize star ratings and avoid heavy workload, and hire physios/sports scientists directly impacting recovery and injury prevention. Optional delegation to Assistant Manager / Director of Football.
- **Training & Player Development:** Weekly training planner (team session blocks + individual role/attribute focus + mentoring groups). Monthly progression/decline driven by age curve, PA ceiling, Professionalism, Determination, match minutes, training facilities, and coach ratings.
- **Medical & Injuries:** Match/training injury risk driven by fatigue, condition, workload, `Injury Proneness`, and club medical staff/facilities; pre-match injury risk warnings and rehab tracking.
- **Youth Academy, U21 Schedule & Annual Newgens *(Our Call on U21 Simulation)*:** Dedicated U21/Youth squad playing in a **lightweight simulated weekly U21 schedule** (resolved by the fast AI match resolver, ~0.2s/week across 5 nations, delegated by default to the U21 Manager) so youth prospects earn genuine match minutes, sharpness, and ratings. Annual **Youth Intake** day generates 15–17-year-old newgens shaped by Youth Recruitment, Junior Coaching, Youth Facilities, and Head of Youth Development.

### 8.4 Squad Happiness, Dynamics, Media & Board
- **Happiness & Playing Time Promises:** Tracks expected vs. actual playing time (`Star Player` → `Fringe`), contract satisfaction, training workload, and club performance—feeding directly into match morale and performance.
- **Player Interactions & Promises:** Unhappy players raise inbox concerns (game time, new contract, transfer request, squad strength). Manager responds via structured dialogue trees that can resolve issues, set time-bound **Promises**, or trigger unrest. Supports praising/criticizing form and training.
- **Locker Room Dynamics:** Team Cohesion, Managerial Support, and Squad Hierarchy (Team Leaders, Influential Players) so upsetting a leader ripples across teammates' happiness.
- **Team Talks & Press Conferences:** Pre/half/full-time team talks (team-wide & individual) and pre/post-match/transfer press conferences (with option to send Assistant Manager).
- **Board Vision, Confidence & Job Market:** Board sets 1-year and 3-year targets (league finish, cup runs, finances, club culture), grades manager (`A+` to `F`), handles **Board Requests** (budgets, training/medical/youth facility upgrades, extra staff), and can **sack** the manager for severe underperformance. Manager can resign or apply for vacant jobs across the 5 nations inside the same save.

### 8.5 Calendar, Inbox & History
- **Core Game Loop:** Day-by-day progression via prominent **Continue** button (stopping on matchdays and must-respond inbox items) plus **Go on Holiday** mode.
- **Inbox:** Categorized actionable messages (match previews, transfer/contract updates, scout reports, injury/medical alerts, player happiness concerns, international call-ups, board reviews, league news).
- **Records & Awards:** End-of-season awards (Golden Boot, Playmaker, Player/Young Player/Manager of the Season, Team of the Year), club & player career histories, trophy archives, and manager Hall of Fame.

---

## 9. UI / UX & Responsive Design

- **Visual Direction:** Crisp dark FM aesthetic (high contrast, color-coded 1–20 attribute tiers, club primary/secondary accent bar), **English (`EN`) only** UI with **USD (`$`)** currency display across all budgets, wages, and valuations.
- **Desktop & Landscape Tablet Shell:**
  - **Left Sidebar:** Home/Inbox (unread badge), Squad, U21/Youth, Dynamics, Tactics, Training, Medical, Schedule, Competitions, Scouting, Transfers, Staff, Finances, Board Vision, World/Search.
  - **Top Bar:** Club crest/colors, Manager name, Global search bar, Current In-Game Date & Next Match countdown, Save/Checkpoints/Settings menu, and primary **Continue** button.
  - **Main Content:** Virtualized `@tanstack/react-table` grids (preset views + custom filters), drag-and-drop Tactics board, PixiJS 2D Match screen, and modal/drawer workflows for negotiations and talks.
- **Phone-Usable Adaptation:** Collapsible slide-out sidebar drawer, compact top bar (Date + Inbox + Continue), pinned player-name column with smooth horizontal table scroll, and viewport-scaled tactics/2D pitch.

---

## 10. Delivery Milestones (One Unified Schema, 5 Playable Releases)

1. **Milestone 1 — Core Loop, Auth, World, Real-World CSV/JSON & 1-Click Kaggle/URL Pack Sync & Holistic 22-Agent 2D Match Day**
   - Personal login page + single-port Fastify server (default port `7779`) + multi-save SQLite manager (live-commit + checkpoints + rolling autosaves).
   - Procedural Top-5-nation (1st & 2nd division) world generator (with FIFA break windows reserved and baseline facilities/staff/morale/fitness initialized) + **`fm-pack-v1` & EA FC / SoFIFA / EA SPORTS FC 27 CSV importer** (supporting 1–99 → 1–20 mapping, USD `$` normalization, men's-football filtering, full & sparse packs so real clubs like Chelsea & 1st/2nd divisions can be loaded on day one).
   - **1-Click Kaggle Official API Auto-Sync** (`kaggle.json` credential storage, zero-dep ZIP CSV extraction, 1-click FC 27 / FC 26 / EAFC26 presets), **SSRF-safe Direct HTTPS URL Import** (`.csv`/`.zip`/`.json`), and an in-game **Data Packs Guide** menu with curated dataset links and setup instructions.
   - Responsive FM shell (English `EN` UI, USD `$` currency), Inbox, Calendar ("Continue"), Squad & Player profiles, League Tables & Fixtures.
   - Full Tactics board + **Holistic Match Readiness Model** + **22-agent 2D PixiJS match engine** (Watch Full & Key/Extended Highlights, live stats, commentary, momentum/audio) + calibrated fast AI match resolver.
   - End-to-end playable season with **promotion & relegation** between 1st and 2nd divisions.
2. **Milestone 2 — Transfers, Contracts & Club Finances**
   - Transfer windows, multi-round transfer & loan negotiations, interactive agent contract negotiations, AI transfer market, free agents & Bosman deals, budget slider, and monthly/annual finances + unified FFP.
3. **Milestone 3 — Scouting, Staff, Training, Medical & Youth Academy**
   - Staff hiring/contracts & coach workload/star ratings (wired directly into match prep & recovery), scouting assignments with progressive attribute masking, shortlists & comparisons, weekly/individual training, player progression/aging curves, injury/medical system, and U21 simulated schedule + annual newgen intakes.
4. **Milestone 4 — Squad Happiness, Dynamics, Media, Board & Job Market**
   - Morale & playing time promises, 1-on-1 player chats, locker room hierarchy/cohesion (wired directly into match readiness), team talks, press conferences (with AssMan delegation), board vision/confidence/facility-upgrade requests, sacking, and switching clubs via the job market.
5. **Milestone 5 — Cups, Internationals, Live Roster Sync & Polish**
   - Domestic cups + **36-team Champions Cup & Europa Cup**, background international breaks/tournaments (Euros/World Cup) & caps, seasonal awards & career history Hall of Fame, full pack validator/preview UI + zipped crest asset hosting, optional **resumable API-Football free-tier live transfer patcher**, post-match shot/heat/pass maps, holiday mode, and Docker/reverse-proxy hardening.

---

## 11. Left to the Builder

The builder has freedom over:
- Exact Drizzle table column types, index layout, and migration structure within the per-save SQLite model.
- Exact tuning constants and coefficients inside `MatchReadinessContext`, the 22-agent match engine physics/AI utility weights, and the sparse-pack attribute synthesizer (provided Vitest Monte Carlo suites hit realistic football distributions and measurably reflect fitness, morale, form, staff, and facility differences).
- Exact UI primitive library (e.g., Radix/Headless UI + Tailwind) and chart library for attribute radar/finance graphs.
- Exact WebSocket message framing between server match ticks and the PixiJS interpolation buffer.
