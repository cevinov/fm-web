# FM-Web — Milestone 3: Scouting, Staff, Training, Medical & Youth Academy Design Specification

**Date:** 2026-12-27  
**Status:** Approved (Ready for Implementation Plan)  
**Parent Spec:** `docs/superpowers/specs/2026-12-18-fm-web-design.md` (Section 6, Section 10 Milestone 3)  
**Currency / Language / Port:** USD (`$`), English (`EN`) only, single-port Fastify server (default `7779`)

---

## 1. Intent & Why

Milestones 1 and 2 delivered a complete playable season with real-world FC 27/26 data, the 22-agent 2D Match Day engine, full interactive transfers/contracts/finances, FFP enforcement, and AI Manager Performance scoring with losing-streak sacking risk.

Milestone 3 completes the **club-building, talent-development, and recruitment intelligence loop** that separates Football Manager from a simple match simulator:
- **Staff** directly shape your coaching quality, workload, scouting speed, injury prevention, and youth intakes (`club.staffSummary` is *already* consumed by `computeMatchReadiness`).
- **Scouting** introduces realistic FM **fog-of-war attribute masking** (with an optional **"Reveal Attributes"** toggle on New Career & in save settings) so discovering hidden gems feels earned.
- **Training** turns match minutes, age curves, `PA` ceilings, coach star ratings, and facility ratings into real weekly attribute growth and physical aging.
- **Medical Centre** exposes player injury risk, rehab progress, and play-with-knock tradeoffs powered by your physios & medical facilities.
- **Youth Academy** adds a dedicated **U21 Reserve Squad** with simulated weekly fixtures and an **annual March Youth Intake** of newgen prospects.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Staff Hub (`Staff` tab):** Current staff roster across all 10 roles, live **Coach Star Ratings** (Attacking, Defending, Tactical, Technical, Fitness, GK — `0.5–5.0★`) & **Workload** (`Light` / `Average` / `Heavy`), **explicit coach category assignment** (assign/unassign coaches across the 6 training categories to tune stars & workload), live recomputation of `club.staffSummary` into match readiness, **Staff Market** hiring/contract renewal/mutual termination (updates `finance_ledger` staff wages on the next monthly tick), and **AssMan/DoF Delegation Toggles** (delegate Training, Scouting assignments, or U21 lineup/matches).
- **Scouting Hub (`Scouting` tab) & Fog-of-War Masking (User Decision — Option 1):**
  - Realistic attribute-range masking on players outside the user's club (`0–24%` wide range, `25–59%` narrow range, `60–89%` tight range + star estimate + est. fee/wage, `90–100%` exact attributes + pros/cons + hidden indicators: Consistency, Important Matches, Injury Proneness).
  - Optional **`revealAttributes`** toggle on **New Career** (default `false` = fog-of-war ON; editable in Scouting settings for existing saves).
  - Scout assignments targeting a **Player**, **League**, **Nation**, or **Position + Max Age focus** (`U21 Wonderkids`, etc.) advancing knowledge daily.
  - **Side-by-Side Player Comparison** comparing any 2 players (respecting fog-of-war masking).
- **Training Hub (`Training` tab):**
  - Weekly **Team Training Focus** (`BALANCED`, `ATTACKING`, `DEFENDING`, `POSSESSION`, `PHYSICAL`, `MATCH_PREP`) + **Intensity** (`LIGHT` / `NORMAL` / `HEAVY`).
  - **Individual Player Focus** (positional role focus or attribute category focus).
  - Weekly deterministic progression/decline ticks (age curve, `PA`, `professionalism`, `determination`, coach stars, training facilities, intensity, match minutes) logged in `development_log`.
- **Medical Centre (`Medical` tab):**
  - Live **Injury Risk Profile** (`LOW` / `MODERATE` / `HIGH` / `CRITICAL`) driven by fatigue, condition, sharpness, age, training intensity, and `injuryProneness` vs. medical/sports-science staff & facilities.
  - Rehab tracker for injured players (days remaining, daily recovery speed) and **Rest / Light Rehab / Play with Knock** toggle with explicit re-injury risk warnings.
- **Youth Academy (`Academy` tab):**
  - **U21 Reserve Squad** (`squadTier: 'FIRST_TEAM' | 'U21'`) playing lightweight weekly background U21 league fixtures so prospects gain match sharpness, ratings, and development XP.
  - **Annual Youth Intake (March 15):** Deterministic batch of 6–8 local 15–17yo newgen prospects weighted by `youth` facilities, `youthRecruitment`, `juniorCoaching`, and Head of Youth Development (`HEAD_OF_YOUTH`) — with **Sign Youth Contract** / **Promote to First Team** / **Demote to U21** / **Release**.
- **Top-Bar Global Search & Club Schedule Polish (Approved Audit Additions):**
  - Compact **Global Search** input in the top header (`GET /api/saves/:saveId/search?q=`) jumping directly to any Player (masked if un-scouted), Club, or Staff profile from any screen.
  - **My Club Schedule** filter/view on `CompetitionsPage` showing all of the user club's season fixtures, results, and next match countdown cleanly.
- **Seamless Save Compatibility:** Existing Milestone 1 & 2 `.db` saves auto-migrate cleanly from schema `v2 → v3` with zero data loss.

### Non-Goals (Deferred to Milestones 4–5)
- Player happiness promises, mentoring social groups, locker-room hierarchy, 1-on-1 chats, press conferences, and board facility-upgrade requests (Milestone 4).
- Domestic cups, 36-team Champions/Europa Cups, international tournaments, and post-match heat/shot/pass maps (Milestone 5).

### Anti-Goals (What Would Make Milestone 3 Fail)
- **Overpowered Training / Infinite Growth:** Players exceeding `PA` ceiling or 33-year-olds gaining +4 Pace per season.
- **Zero-Effect Staff:** Hiring 20-rated coaches/physios without measurably changing star ratings, training progression, injury recovery, or `club.staffSummary`.
- **Masking Leaks on Server:** Hiding attributes only in CSS while sending exact unmasked attributes/hidden ratings in `/transfers/search` or `/players/:id` responses when fog-of-war is ON.
- **U21 Bloating First-Team Squad Limits or Tactics:** Letting U21 prospects pollute first-team starting XI or forcing first-team salary budgets to collapse before promotion.
- **Breaking Existing Saves:** Failing to open a Milestone 1 or Milestone 2 `.db` save.

---

## 3. Global Constraints

- **Pure Engine Boundary:** All staff ratings/workload, scouting progression & deterministic masking, training progression/aging, medical risk/rehab, U21 fixtures, and youth intake generation MUST live in `packages/engine` with **zero DOM/Node imports** and **100% seeded PRNG determinism**.
- **Currency & Language:** USD (`$`) everywhere, English (`EN`) only.
- **Server-Side Masking & Auth:** Every new `/api/saves/:saveId/*` route sits behind `createRequireAuthHook`, validates `saveId` via `assertSafeId`, validates payloads with Zod, and applies attribute masking **server-side** on external players whenever `!metaState.revealAttributes` (own squad players and Free Agent/external players at `>= 90%` knowledge remain unmasked).
- **Live-Commit SQLite:** Every staff hire/release, scouting assignment, training change, medical action, U21 promotion/demotion, and youth intake decision commits atomically to `data/saves/<saveId>.db`.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **Approach A — Pure Engine Modules + Normalized SQLite Tables** | Build pure modules in `packages/engine` (`staff/`, `scouting/`, `training/`, `medical/`, `academy/`) wired into `day-tick.ts` and `readiness.ts`; store scouting assignments, team/individual training plans, development log, U21 fixtures, and youth intakes in normalized per-save SQLite tables auto-migrated `v2 → v3`. | Slightly more SQLite schema/mapper code upfront, **but** cleanly matches Milestones 1 & 2, enforces server-side masking, survives device switches, and plugs straight into Milestone 4. | **Selected (User Approved)** |
| **Approach B — JSON Blobs on `players.extras_json` & `meta_state`** | Stuff training, scouting knowledge, U21 fixtures, and intakes into JSON columns. | Faster initial glue, **but** hard to query in search/filters and fragile for Milestone 4 extensions. | Rejected |
| **Approach C — Split Into Two Releases** | Ship Staff+Scouting first, then Training+Medical+Academy later. | Smaller PRs, **but** coaches directly feed training stars/workload and physios directly feed medical recovery, so splitting creates throwaway stubs. | Rejected |

---

## 5. System Design (Approach A)

### 5.1 Staff Hub, Coach Star Ratings, Workload & Market (`packages/engine/src/staff/`)

- **Recomputing `club.staffSummary` (`recomputeClubStaffSummary`):**
  - Reuses the exact weighting already used in `world/generator.ts` so hiring/firing any staff member immediately recalculates `coaching`, `tacticalPrep`, `medical`, `sportsScience`, `scouting`, and `youthDev` (1–20), feeding live into `computeMatchReadiness`.
- **Coach Star Ratings, Explicit Assignments & Workload (`computeCoachingMatrix`):**
  - Coaches can be explicitly assigned/unassigned to any of the 6 training categories (`ATTACKING`, `DEFENDING`, `TACTICAL`, `TECHNICAL`, `FITNESS`, `GOALKEEPING`) via `staff_coaching_assignments` (default assignments derived from each coach's role on save init/migration).
  - Computes `0.5–5.0★` ratings (half-star steps) per category from assigned coaches' relevant attributes + `determination`, `levelOfDiscipline`, and `motivating`.
  - Computes **Workload** per category (`LIGHT` / `AVERAGE` / `HEAVY`) based on active first-team squad size divided by assigned coaches (more coaches = lighter workload = faster training gain & lower fatigue).
- **Delegation Toggles (`club_delegation`):**
  - Per-club boolean toggles: `delegateTraining`, `delegateScouting`, `delegateU21` (default `delegateU21: true`, others `false`). When enabled, `advanceOneDay` automatically lets the AssMan adjust weekly training focus toward upcoming opponent / squad fatigue, lets the Chief Scout assign idle scouts to matching targets, and manages U21 lineup rotation cleanly.
- **Staff Market (`generateStaffMarketPool`):**
  - Seeds ~60 unattached/free-agent staff across all 10 roles (`clubId: 'free-agent-staff'`) with realistic ages, nationalities, 16 FM attributes, and weekly wages (`$1.5K–$85K/wk`), refreshed lightly on July 1 season rollover.
  - **Hire / Renew / Release:** Direct contract offer (weekly wage + `1–4` years); hiring checks wage budget headroom (`club.wageBudgetWeeklyUsd` pool) and adds immediately to `staff`; releasing pays a modest severance fee (4 weeks' wage, logged in `finance_ledger` under `STAFF_WAGES`) and removes from `staff`, immediately recomputing `staffSummary`.
  - **Role Cap Guard:** Each club enforces reasonable max counts per role (`1` AssMan, `1` DoF, `1` Head of Youth, `1` Chief Scout, `1` Chief Physio, up to `5` Coaches, `2` GK Coaches, `2` Fitness Coaches, `6` Scouts, `4` Physios).

### 5.2 Scouting, Knowledge % & Server-Side Fog-of-War Masking (`packages/engine/src/scouting/`)

- **Knowledge Sources:**
  - Own club players (`clubId === userClubId`, including loaned-in and U21) → always **`100%`**.
  - When `metaState.revealAttributes === true` → every player behaves as **`100%`** known.
  - External players start at a baseline knowledge % derived from proximity/reputation (same league: `25%`, same nation tier 2: `15%`, other Top-5 league: `10%`, outer-world/free agent: `5%`), boosted permanently by `scouting_assignments` progress and stored in `scouting_knowledge` (`club_id`, `player_id`, `knowledge_pct`, `updated_date`).
- **Deterministic Range Masking (`maskPlayerForClub`):**
  - Produces a `MaskedPlayerView` using a deterministic hash of `(seed, userClubId, player.id)` so attribute ranges **never jitter or leak exact midpoints** on reload!
  - Knowledge tiers:
    - **`0–24%`:** Attribute range width `±4` (clamped `1..20`, e.g., `10–18`); `ca`/`pa` hidden; star estimate `null`.
    - **`25–59%`:** Range width `±2` (e.g., `12–16`); broad star band (e.g. `2.5–4.0★`); estimated value range shown.
    - **`60–89%`:** Range width `±1` (e.g., `13–15`); tight star estimate + estimated fee/wage demand.
    - **`90–100%`:** Exact `1–20` attributes, exact star rating (`CA`/`PA` stars), pros/cons tags (e.g., *Clinical Finisher*, *Big-Match Player*, *Injury Prone*), and hidden attributes (`consistency`, `importantMatches`, `injuryProneness`).
  - **Builder-Check Call — Transfer Search Compatibility:** `/api/saves/:saveId/transfers/search` applies `maskPlayerForClub` to every non-own player when `!revealAttributes`, while keeping name, age, club, position, nationality, contract expiry, market value estimate, and transfer/loan status visible so searching/filtering remains fun and functional.
- **Scouting Assignments (`scouting_assignments`, existing table extended):**
  - Supports `targetType`: `'PLAYER' | 'LEAGUE' | 'NATION' | 'FOCUS'` (`FOCUS` takes optional `position` and `maxAge`, e.g. `ST` ≤ `21`).
  - Each active scout advances their assignment every day tick:
    - Single-player assignment: `+6%` to `+14%/day` weighted by `judgingPlayerAbility`, `judgingPlayerPotential`, and `club.staffSummary.scouting` (full report in ~7–14 days!).
    - League/Nation/Focus assignments: advances `+2%–5%/day` across a rotating batch of matching players, posting a `NEWS`/`TRANSFER` Inbox alert when a high-potential target (`PA >= 145` or `>= 4.0★`) hits `>= 90%` knowledge.
- **Side-by-Side Comparison (`GET /api/saves/:saveId/scouting/compare?playerA=...&playerB=...`):**
  - Returns masked/unmasked views for both players plus category averages (Technical, Mental, Physical, Goalkeeping) and contract/value deltas.

### 5.3 Weekly Team & Individual Training + Progression Curves (`packages/engine/src/training/`)

- **Team Training Plan (`training_plans`):**
  - One row per club: `focus` (`'BALANCED' | 'ATTACKING' | 'DEFENDING' | 'POSSESSION' | 'PHYSICAL' | 'MATCH_PREP'`), `intensity` (`'LIGHT' | 'NORMAL' | 'HEAVY'`).
  - Intensity effects:
    - `LIGHT`: `0.75×` development XP, `-30%` training fatigue, `-35%` training injury risk.
    - `NORMAL`: `1.0×` development XP, baseline fatigue/risk.
    - `HEAVY`: `1.35×` development XP, `+45%` training fatigue, `+55%` training injury risk.
- **Individual Training Focus (`player_training_focus`):**
  - Per player: `focusArea` (`'NONE' | 'FINISHING_ATTACK' | 'PASSING_VISION' | 'DEFENDING_TACKLING' | 'PHYSICAL_PACE' | 'GK_SHOT_STOPPING' | 'MENTAL_COMPOSURES' | 'POSITION_RETRAIN'`) + optional `targetPosition`.
- **Weekly Progression Tick (runs every Monday inside `advanceOneDay`):**
  - Computes development XP from:
    - **Age curve:** `15–20` rapid (`+1.5×`), `21–23` strong (`+1.1×`), `24–27` peak/maintenance (`0.35×`), `28–30` slow physical erosion, `31+` gradual physical decline (`pace`, `acceleration`, `stamina`, `agility`, `naturalFitness`) while mental attributes hold steady.
    - **Potential gap:** `max(0, player.hidden.pa - player.hidden.ca)` caps upward growth strictly — a player can **never exceed `PA`**.
    - **Staff & Facilities:** Coaching matrix star rating, workload multiplier, `facilities.training` (1–20), and `player.hidden.professionalism` + `determination`.
    - **Match Minutes & U21 Play:** Players playing recent matches grow noticeably faster than benched players.
  - Converts accumulated fractional XP (stored cleanly in `players.extras_json` as `devXp?: number`) into discrete `+1` / `-1` attribute changes (clamped `1..20`), recalculates `ca` when attributes shift, and appends significant shifts (`>= 1` attribute change) to `development_log` so the Training hub shows who's rising and declining.

### 5.4 Medical Centre, Injury Risk & Rehab (`packages/engine/src/medical/`)

- **Injury Risk Assessment (`assessPlayerInjuryRisk`):**
  - Pure score `0–100` mapped to `LOW` (`< 30`), `MODERATE` (`30–54`), `HIGH` (`55–74`), `CRITICAL` (`>= 75`).
  - Inputs: `100 - condition`, `fatigue`, `injuryProneness`, `age >= 30`, `sharpness < 50`, `knockSeverity`, team training `intensity`, mitigated by `club.facilities.medical`, `staffSummary.medical`, and `staffSummary.sportsScience`.
- **Medical Actions (`POST /api/saves/:saveId/medical/players/:playerId/action`):**
  - `REST_DAYS` (`3` or `7` days): skips training fatigue, recovers condition/fatigue faster, lowers injury risk immediately.
  - `LIGHT_REHAB`: halves training load for players returning from injury or carrying a knock.
  - `CLEAR_KNOCK_OVERRIDE`: toggles `playThroughKnock` (`true`/`false`, stored in `players.extras_json`) — allows starting a player with a minor knock (`knockSeverity === 1`) at an explicit `2.5×` re-injury risk warning!
  - **Builder-Check Call — Medical Advice in Inbox:** When an injured player recovers or a starter hits `CRITICAL` injury risk before matchday, the engine posts a concise `INJURY` Inbox alert (`mandatoryAction: false`).

### 5.5 Youth Academy, U21 Reserve Squad & Annual March Youth Intake (`packages/engine/src/academy/`)

- **Squad Tier Flag:**
  - Add optional `squadTier?: 'FIRST_TEAM' | 'U21'` (default `'FIRST_TEAM'`) and `isYouthContract?: boolean` to `Player` (stored cleanly in `players.extras_json` — zero breaking changes to Milestone 1/2 `players` columns!).
  - **First-Team Isolation:** `SquadPage`, `TacticsPage`, and match eligibility filter strictly to `squadTier !== 'U21'`. Promoting a U21 prospect switches `squadTier` to `'FIRST_TEAM'`; demoting moves an eligible `age <= 21` player back to `'U21'`.
- **U21 Simulated League (`u21_fixtures`):**
  - Lightweight round-robin schedule generated for the user's league tier's U21 teams (20 teams in ENG T1 → weekly U21 matches resolved via a fast deterministic strength formula using each club's U21 players).
  - Playing U21 fixtures updates U21 players' `sharpness`, `form`, `seasonStats`, and adds development XP so prospects genuinely improve before promotion!
- **Annual Youth Intake (March 15 inside `advanceOneDay` + on-demand seed for existing saves):**
  - Every `YYYY-03-15`, generates **6–8 local 15–17yo newgen prospects** per playable club (stored in `youth_intakes` for the user club; top 1–2 prospects added quietly for AI clubs so the world stays fresh across multi-season saves).
  - Quality (`CA`/`PA` distribution) scales cleanly with `facilities.youth`, `facilities.youthRecruitment`, `facilities.juniorCoaching`, and the club's `HEAD_OF_YOUTH` (`workingWithYoungsters` + `judgingPlayerPotential`).
  - Posts a `TRAINING` / `NEWS` Inbox alert (`"Annual Youth Intake has arrived!"`).
  - User can **Sign to U21** (low youth wage `$1.5K–$4K/wk`, 3-year deal), **Promote Straight to First Team**, or **Release** each candidate.

### 5.6 Persistence & Backward-Compatible SQLite Schema (`v2 → v3`)

All Milestone 1 & 2 tables stay intact. `ensureMilestone3Schema(sqlite)` upgrades `schema_version` `2 → 3` idempotently:
- **`meta_state`** *(extended safely via `ALTER TABLE`)*: add `reveal_attributes INTEGER NOT NULL DEFAULT 0`.
- **`scouting_assignments`** *(existing table, extended safely via `ALTER TABLE`)*: add `focus_position TEXT`, `focus_max_age INTEGER`.
- **`scouting_knowledge`** *(new)*: `club_id`, `player_id`, `knowledge_pct`, `updated_date` (PK: `(club_id, player_id)`).
- **`training_plans`** *(new)*: `club_id` (PK), `focus`, `intensity`, `updated_date`.
- **`player_training_focus`** *(new)*: `player_id` (PK), `club_id`, `focus_area`, `target_position`, `updated_date`.
- **`development_log`** *(new)*: `id`, `club_id`, `player_id`, `date`, `season_year`, `attribute_key`, `old_value`, `new_value`, `delta`, `reason`.
- **`u21_fixtures`** *(new)*: `id`, `league_id`, `season_year`, `round`, `date`, `home_club_id`, `away_club_id`, `status`, `home_goals`, `away_goals`.
- **`youth_intakes`** *(new)*: `id`, `club_id`, `season_year`, `intake_date`, `player_json`, `status` (`'PENDING' | 'SIGNED_U21' | 'PROMOTED' | 'RELEASED'`).
- **`staff_coaching_assignments`** *(new)*: `club_id`, `staff_id`, `category` (`'ATTACKING' | 'DEFENDING' | 'TACTICAL' | 'TECHNICAL' | 'FITNESS' | 'GOALKEEPING'`), PK `(club_id, staff_id, category)`.
- **`club_delegation`** *(new)*: `club_id` (PK), `delegate_training`, `delegate_scouting`, `delegate_u21`.

`Player.extras_json` adds optional fields: `squadTier`, `isYouthContract`, `devXp`, `restDaysRemaining`, `lightRehab`, `playThroughKnock`.
`WorldSnapshot` adds optional fields: `revealAttributes?`, `scoutingAssignments?`, `scoutingKnowledge?`, `trainingPlans?`, `playerTrainingFocus?`, `developmentLog?`, `u21Fixtures?`, `youthIntakes?`, `staffCoachingAssignments?`, `clubDelegation?`.

### 5.7 API Surface (`apps/server/src/routes/`)

- **`saves.ts`:** Accept optional `revealAttributes?: boolean` on `POST /api/saves`.
- **`staff.ts`:**
  - `GET /api/saves/:saveId/staff` — club staff, role limits, live `coachingMatrix` (stars + workload + explicit category assignments), `delegation`, `staffSummary`, staff market pool, wage budget headroom.
  - `PUT /api/saves/:saveId/staff/:staffId/assignments` — assign/unassign a coach across the 6 training categories (live recomputes stars & workload).
  - `PUT /api/saves/:saveId/staff/delegation` — update `delegateTraining`, `delegateScouting`, `delegateU21`.
  - `GET /api/saves/:saveId/search?q=` — fast global search returning matching Players (masked when `!revealAttributes`), Clubs, and Staff.
  - `POST /api/saves/:saveId/staff/hire` — hire staff from market (validates role cap & wage budget, recomputes `staffSummary`).
  - `PUT /api/saves/:saveId/staff/:staffId/renew` — renew staff contract.
  - `DELETE /api/saves/:saveId/staff/:staffId` — release staff (pays 4-week severance, recomputes `staffSummary`).
- **`scouting.ts`:**
  - `GET /api/saves/:saveId/scouting` — active assignments, available scouts, known scouted reports, `revealAttributes` flag.
  - `POST /api/saves/:saveId/scouting/assignments` — create scout assignment (`PLAYER` | `LEAGUE` | `NATION` | `FOCUS`).
  - `DELETE /api/saves/:saveId/scouting/assignments/:assignmentId` — cancel assignment.
  - `PUT /api/saves/:saveId/scouting/settings` — toggle `revealAttributes`.
  - `GET /api/saves/:saveId/scouting/compare?playerA=&playerB=` — side-by-side masked/unmasked comparison.
- **`training-medical.ts`:**
  - `GET /api/saves/:saveId/training` — team plan, coaching matrix summary, first-team individual focuses, recent `developmentLog`.
  - `PUT /api/saves/:saveId/training/team` — update team focus & intensity.
  - `PUT /api/saves/:saveId/training/players/:playerId` — update individual focus / target position.
  - `GET /api/saves/:saveId/medical` — squad injury risk board, active injuries/knocks, medical staff & facility recovery multiplier.
  - `POST /api/saves/:saveId/medical/players/:playerId/action` — `REST_DAYS` / `LIGHT_REHAB` / `CLEAR_KNOCK_OVERRIDE`.
- **`academy.ts`:**
  - `GET /api/saves/:saveId/academy` — U21 squad, U21 standings & fixtures, pending/recent `youthIntakes`, Head of Youth & facility ratings.
  - `POST /api/saves/:saveId/academy/players/:playerId/tier` — promote (`FIRST_TEAM`) or demote (`U21`).
  - `POST /api/saves/:saveId/academy/intake/:intakeId/decision` — `SIGN_U21` | `PROMOTE` | `RELEASE`.
- **Masking Applied on Existing Routes:** `GET /transfers/search`, `GET /transfers/hub` (shortlist/search previews), and `GET /players/:playerId` apply `maskPlayerForClub` server-side when `player.clubId !== userClubId && !world.revealAttributes`.

### 5.8 Frontend Pages (`apps/web/src/`)

- **New Sidebar Tabs** (compact grouped FM sidebar): **Staff**, **Scouting**, **Training**, **Medical**, **Academy** (plus subtle badge on **Academy** when a March Youth Intake has pending candidates, and on **Medical** when players are injured/critical).
- **New Career Modal (`SaveManagerPage.tsx`):** Add a clean **"Reveal All Attributes (Disable Fog-of-War)"** toggle (default OFF).
- **Top Bar Global Search (`AppShell.tsx`):** Compact search input querying `/api/saves/:saveId/search?q=` with instant dropdown jumping directly to any Player (masked if un-scouted), Club, or Staff member.
- **Competitions Schedule View (`CompetitionsPage.tsx`):** Add a **My Club Schedule** tab/filter listing all of the user club's season fixtures, results, and next-match countdown in one chronological view.
- **Pages:**
  - `StaffPage.tsx` (Current Staff | Coaching Matrix ★ & Workload | Staff Market + hire/renew/release modal).
  - `ScoutingPage.tsx` (Assignments | Scouted Reports | Compare Players side-by-side + Reveal Attributes toggle).
  - `TrainingPage.tsx` (Team Focus & Intensity | Individual Player Focus table | Development Log rising/declining deltas).
  - `MedicalPage.tsx` (Injury Risk Board with color-coded `LOW`/`MODERATE`/`HIGH`/`CRITICAL` pills | Active Rehab & Knock Override controls).
  - `AcademyPage.tsx` (U21 Squad | U21 Table & Fixtures | March Youth Intake decision cards).
- **Masking in Existing Views:** `PlayerProfilePage.tsx`, `TransfersPage.tsx` show attribute ranges (`12–16`), knowledge `%` bar, and **"Assign Scout"** quick action button on non-own players when fog-of-war is active.

---

## 6. Builder-Check Calls Settled

1. **Existing saves auto-upgrade with Fog-of-War ON (`revealAttributes = false`):** Users can flip it ON anytime inside `Scouting → Settings` if they prefer open attributes.
2. **Staff Market Refresh:** ~60 free-agent staff are generated deterministically per save (`clubId: 'free-agent-staff'`) and backfilled automatically on legacy v1/v2 save opens, matching Milestone 2's Free Agent pattern.
3. **Server-Side Masking Scope:** Exact `technical`/`mental`/`physical`/`goalkeeping` numbers and `hidden` attributes are never sent over the wire for un-scouted players when `!revealAttributes`; `Transfers` search filters on CA/position/value still operate server-side cleanly.
4. **U21 Players Excluded from First-Team Cap:** U21 players sit in `squadTier: 'U21'` so first-team squad lists, tactics, and matchday squads stay uncluttered while still allowing immediate promotion.
5. **Re-injury Risk on `playThroughKnock`:** `CLEAR_KNOCK_OVERRIDE` lets managers risk a minor knock (`knockSeverity === 1`) in a big match with a clear warning banner and `2.5×` re-injury chance.

---

## 7. Left to the Builder

- Exact star-rating conversion weights, workload thresholds, and training XP-per-point tuning (provided Vitest tests prove coaches/facilities measurably raise star ratings & growth, players never exceed `PA`, and 32+ players decline gradually).
- Exact UI table column densities and color semantics consistent with FM-Web's dark Tailwind v4 theme.
- Exact pagination/sorting defaults on Staff Market and Scouting Reports.
