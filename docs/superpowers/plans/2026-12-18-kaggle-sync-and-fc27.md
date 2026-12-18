# 1-Click Kaggle Official API Sync, Direct URL Import & FC 27 Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable 1-click real-world player pack syncing from Kaggle's official API and direct HTTPS CSV/ZIP URLs inside FM-Web, with first-class support for the EA SPORTS FC 27 60-column schema (`mikedpad/ea-sports-fc27-player-ratings`).

**Architecture:** Extend `packages/engine`'s EA FC CSV adapter to handle FC 27 columns and men's-football gender filtering; add a zero-dependency Node `zlib` ZIP extractor, SSRF-safe HTTPS fetcher, and `meta.db` `settings` storage with `/api/settings/kaggle` + `/api/packs/sync/kaggle` + `/api/packs/sync/url` routes in `apps/server`; surface 1-click Kaggle presets, credential management, and direct URL import in `apps/web`'s Pack Manager and Data Packs Guide.

**Tech Stack:** TypeScript 5, Node `node:zlib` / `node:dns`, Fastify 5, Drizzle ORM / `better-sqlite3`, Zod, React 19, Tailwind CSS v4, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-kaggle-sync-design.md`

## Global Constraints

- Zero DOM/Node imports in `packages/engine`; currency USD (`$`); language English (`EN`); default port `7779`.
- Never echo stored Kaggle API keys back to the browser (`GET /api/settings/kaggle` returns metadata only).
- Strictly `https://` for external URL fetch with DNS/IP SSRF blocking (loopback, RFC1918 private, link-local, IPv6 ULA/link-local) checked on initial URL and every redirect; max download 100 MB; max extracted CSV 150 MB.
- Zero extra npm dependencies required for ZIP extraction (pure Node `node:zlib` central-directory reader supporting `STORED` method 0 and `DEFLATED` method 8).

## Review Focus

1. **Women's Football Contamination in Mixed FC 27 CSVs:** Rows with `gender = "Women's Football"` in `mikedpad/ea-sports-fc27-player-ratings` must be skipped cleanly without mixing into men's clubs (e.g., Chelsea) or spamming per-row warnings → pinned in Task 1.
2. **ZIP Bomb & Zip-Slip / Multi-CSV Archives:** ZIP extractor must reject entries exceeding `150 MB` uncompressed, reject `../` entry names safely, handle both `STORED` & `DEFLATED`, and prefer men's player CSVs over women's CSVs inside multi-file Kaggle ZIPs → pinned in Task 2.
3. **SSRF Redirect Bypass on Direct URL Import:** Blocking `http://`, `localhost`, `127.0.0.1`, `169.254.169.254`, `10.x`, `192.168.x`, `::1`, AND re-validating `Location` targets on `301`/`302`/`307`/`308` redirects (stripping `Authorization` header when Kaggle redirects to GCS!) → pinned in Task 2 & Task 3.
4. **Credential Leakage:** `GET /api/settings/kaggle` and error messages must never expose `kaggle_key` or Base64 `Authorization` headers → pinned in Task 3.
5. **FC 27 Missing Columns (`age`, `potential`, `value_eur`, `wage_eur`):** Must compute `age` from `birthdate` relative to `seasonYear-08-01` and synthesize realistic USD value/wage/PA cleanly with zero `NaN`s → pinned in Task 1.

---

### Task 1: EA SPORTS FC 27 Schema & Gender Filtering in `eafc-adapter.ts`

**Files:**
- Modify: `packages/engine/src/importer/eafc-adapter.ts`
- Test: `packages/engine/src/__tests__/importer.test.ts`

**Interfaces:**
- Consumes: existing `parseEaFcCsvToPack(csvText: string, packName: string, seasonYear: number): PackImportResult`
- Produces: backwards-compatible `parseEaFcCsvToPack` now supporting FC 27 columns (`common_name`, `first_name`, `last_name`, `club`, `league`, `position`, `other_positions` space-separated, `birthdate`, `country`, `gender`, `foot`, `physicality`, `awareness`, `gk_diving`, `gk_handling`, `gk_kicking`, `gk_positioning`, `gk_reflexes`, plus bare sub-attributes like `crossing`, `finishing`, `short_passing`, `ball_control`, `standing_tackle`) and skipping `Women's Football` rows cleanly with one summary warning.

- [ ] **Step 1: Write failing FC 27 CSV test in `packages/engine/src/__tests__/importer.test.ts`**

Add test with `mikedpad/ea-sports-fc27-player-ratings` headers containing a men's Chelsea player (`Cole Palmer` with `first_name`/`last_name`, `club = Chelsea`, `league = Premier League`, `position = CAM`, `other_positions = "RW ST"`, `birthdate = 2002-05-06`, `gender = "Men's Football"`, `physicality = 70`, `finishing = 88`, `awareness = 54`), a women's Chelsea player (`Sam Kerr`, `gender = "Women's Football"`), and a GK (`gk_reflexes = 85`). Assert `Cole Palmer` and GK import with `age === 24` (for `seasonYear: 2026`), `positions.AMC === 20`, `positions.AMR >= 14`, `positions.ST >= 14`, finite USD value/wage, and `Sam Kerr` is excluded cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/engine test -- --run src/__tests__/importer.test.ts`
Expected: FAIL (missing `club`/`league`/`first_name`/`last_name`/`other_positions` mapping and women's row not filtered).

- [ ] **Step 3: Update `packages/engine/src/importer/eafc-adapter.ts`**

Add FC 27 header aliases (`first_name` + `last_name` + `common_name`, `club`, `league`, `country`, `position` + `other_positions`, `foot`, `physicality`, `awareness`, `gk_diving`/`gk_handling`/`gk_kicking`/`gk_positioning`/`gk_reflexes`, bare sub-attribute keys), split `other_positions` on whitespace as well as `,;/|`, derive `age` from `birthdate` relative to `${seasonYear}-08-01` when `age` column is absent, and skip rows whose `gender` matches `/women|female/i` (recording one aggregate warning count).

- [ ] **Step 4: Run tests and build `@fm-web/engine`**

Run: `npm --workspace=@fm-web/engine test -- --run && npm --workspace=@fm-web/engine run build`
Expected: PASS (all engine tests green).

- [ ] **Step 5: Commit**

```bash
git add packages/engine/src/importer/eafc-adapter.ts packages/engine/src/__tests__/importer.test.ts
git commit -m "feat(engine): support EA SPORTS FC 27 CSV schema and men's-football gender filtering"
```

---

### Task 2: Safe Zero-Dependency ZIP Extractor & SSRF-Safe HTTPS Fetcher

**Files:**
- Create: `apps/server/src/packs/zip-extract.ts`
- Create: `apps/server/src/packs/remote-fetch.ts`
- Test: `apps/server/src/__tests__/pack-sync.test.ts`

**Interfaces:**
- Consumes: Node built-ins `node:zlib`, `node:dns/promises`, `node:net`, global `fetch`
- Produces:
  - `isZipBuffer(buf: Buffer): boolean`
  - `listZipEntries(buf: Buffer): Array<{ name: string; compressedSize: number; uncompressedSize: number; method: number }>`
  - `extractCsvFromZip(buf: Buffer, preferredFileName?: string, maxUncompressedBytes?: number): { fileName: string; csvText: string; availableCsvFiles: string[] }`
  - `assertSafeRemoteUrl(rawUrl: string, lookupFn?: DnsLookupFn): Promise<URL>`
  - `fetchSafeRemoteBuffer(rawUrl: string, options?: { headers?: Record<string, string>; maxBytes?: number; maxRedirects?: number; fetchFn?: typeof fetch; lookupFn?: DnsLookupFn }): Promise<{ buffer: Buffer; contentType: string; finalUrl: string }>`

- [ ] **Step 1: Write failing unit tests in `apps/server/src/__tests__/pack-sync.test.ts`**

Test:
1. `extractCsvFromZip` extracts `DEFLATED` and `STORED` ZIPs, auto-selects `EAFC26-Men.csv` over `EAFC26-Women.csv`, honors explicit `preferredFileName`, and rejects zip-bomb entries exceeding `maxUncompressedBytes`.
2. `assertSafeRemoteUrl` / `fetchSafeRemoteBuffer` rejects `http://`, `https://127.0.0.1/a.csv`, `https://169.254.169.254/`, `https://10.0.0.1/`, `https://localhost/`, and redirects (`302`) pointing to private/loopback hosts; strips `Authorization` header on cross-origin redirects (Kaggle → GCS).

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/pack-sync.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `zip-extract.ts` and `remote-fetch.ts`**

- `zip-extract.ts`: Parse ZIP End-of-Central-Directory (`0x06054b50`) & Central Directory headers (`0x02014b50`) + Local File Header (`0x04034b50`), support method `0` (stored) and `8` (`zlib.inflateRawSync` with `maxOutputLength`), validate entry paths (skipping `__MACOSX/` and `..`), auto-rank `.csv` entries (preferring men's/players CSVs, deprioritizing `/women|female/i`, tie-breaking by largest `uncompressedSize`).
- `remote-fetch.ts`: Require `https:`, check IPv4/IPv6 private/loopback/link-local/unspecified/multicast ranges on both literal hosts and `dns.lookup(..., { all: true })` results, handle up to 5 manual redirects (`redirect: 'manual'`), re-checking each target host and dropping `Authorization` on origin change, and stream response chunks enforcing `maxBytes` (default 100 MB).

- [ ] **Step 4: Run test to verify it passes**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/pack-sync.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/packs apps/server/src/__tests__/pack-sync.test.ts
git commit -m "feat(server): add safe zero-dep ZIP CSV extractor and SSRF-safe HTTPS fetcher"
```

---

### Task 3: Kaggle Credentials Storage & 1-Click Pack Sync REST Endpoints

**Files:**
- Modify: `apps/server/src/db/meta-schema.ts`, `apps/server/src/db/meta-db.ts`
- Modify: `apps/server/src/routes/packs.ts`, `apps/server/src/app.ts`
- Test: `apps/server/src/__tests__/pack-sync.test.ts`

**Interfaces:**
- Consumes: `extractCsvFromZip`, `isZipBuffer`, `fetchSafeRemoteBuffer` from Task 2; `parseEaFcCsvToPack` from `@fm-web/engine`; `metaDb` from `apps/server/src/db/meta-db.ts`
- Produces:
  - `settings` table in `meta.db` (`key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL`)
  - `GET /api/settings/kaggle` → `{ configured: boolean; source: 'db' | 'env' | 'none'; username: string | null }` (never returns key!)
  - `PUT /api/settings/kaggle` (`{ username: string; key: string }` or `{ kaggleJson: string }`) → saves in `meta.db` and returns status metadata
  - `DELETE /api/settings/kaggle` → clears stored DB credentials
  - `POST /api/packs/sync/kaggle` (`{ datasetSlug: string; name?: string; seasonYear?: number; csvFileName?: string }`) → downloads via `https://www.kaggle.com/api/v1/datasets/download/<owner>/<dataset>` with Basic Auth, extracts CSV, parses & saves pack, returns `201 { pack, warnings, sourceFileName, availableCsvFiles }`
  - `POST /api/packs/sync/url` (`{ url: string; name?: string; seasonYear?: number; csvFileName?: string }`) → fetches HTTPS CSV or ZIP, extracts if ZIP, parses & saves pack, returns `201 { pack, warnings, sourceFileName, availableCsvFiles }`

- [ ] **Step 1: Add failing API integration tests to `apps/server/src/__tests__/pack-sync.test.ts`**

Test via `buildApp({ ..., remoteFetchFn })` (injectable fetch stub for deterministic offline tests):
1. `GET /api/settings/kaggle` returns `{ configured: false, source: 'none', username: null }` initially; `PUT /api/settings/kaggle` stores creds (accepting either `{ username, key }` or raw `kaggle.json` text) and `GET` returns `{ configured: true, source: 'db', username: 'alice' }` with zero occurrences of the key anywhere in response JSON; `DELETE` clears it.
2. `POST /api/packs/sync/kaggle` rejects bad slugs (`../bad`) with `400`, returns `400` when no creds configured, sends Basic Auth to `https://www.kaggle.com/api/v1/datasets/download/mikedpad/ea-sports-fc27-player-ratings`, unzips the mocked FC 27 ZIP, creates the pack in `meta.db`, and makes `Chelsea` playable.
3. `POST /api/packs/sync/url` blocks `http://` and `https://127.0.0.1/x.csv` with `400`, and successfully imports a valid HTTPS CSV/ZIP pack.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/pack-sync.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `settings` table and Kaggle/URL sync routes**

Add `settings` table DDL & Drizzle definition in `meta-schema.ts` / `meta-db.ts` (`CREATE TABLE IF NOT EXISTS settings ...` so existing `meta.db` files auto-upgrade seamlessly!). Extract a shared `persistParsedPack(...)` helper in `routes/packs.ts` reused by manual upload, Kaggle sync, and URL sync. Support optional `fetchFn` / `lookupFn` injection on `buildApp` for clean deterministic testing.

- [ ] **Step 4: Run server tests, typecheck, and build**

Run: `npm --workspace=@fm-web/server test -- --run src/__tests__/pack-sync.test.ts && npm --workspace=@fm-web/server run typecheck && npm --workspace=@fm-web/server run build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/server/src apps/server/src/__tests__/pack-sync.test.ts
git commit -m "feat(server): add Kaggle API settings and 1-click Kaggle/URL pack sync endpoints"
```

---

### Task 4: Kaggle Auto-Sync & Direct URL UI in Pack Manager & Updated Data Packs Guide

**Files:**
- Modify: `apps/web/src/api/client.ts`
- Modify: `apps/web/src/store/gameStore.ts`
- Modify: `apps/web/src/components/saves/PackManagerPanel.tsx`
- Modify: `apps/web/src/pages/DataGuidePage.tsx`
- Test: `apps/web/src/__tests__/career-flows.test.tsx`

**Interfaces:**
- Consumes: `/api/settings/kaggle`, `/api/packs/sync/kaggle`, `/api/packs/sync/url` from Task 3
- Produces:
  - `apiClient.getKaggleStatus()`, `apiClient.saveKaggleCredentials(...)`, `apiClient.deleteKaggleCredentials()`, `apiClient.syncKagglePack(...)`, `apiClient.syncUrlPack(...)`
  - Mode switcher inside `PackManagerPanel.tsx`: **Kaggle Auto-Sync** (1-click presets: **EA SPORTS FC 27 `mikedpad/ea-sports-fc27-player-ratings`**, **FC 26 `rovnez/fc-26-fifa-26-player-data`**, **EAFC26 Men `szelee/eafc26-player-database`**, custom slug input, optional CSV filename, inline Kaggle credentials form accepting username + key or pasted `kaggle.json`), **Direct URL** (`https://` `.csv`/`.zip`), and **Upload File** (existing drag/pick uploader).
  - Updated `DataGuidePage.tsx` featuring **`mikedpad/ea-sports-fc27-player-ratings`** as the top FC 27 preset plus 3-step `kaggle.json` API token instructions (`kaggle.com/settings` → Create New Token).

- [ ] **Step 1: Add failing UI test in `apps/web/src/__tests__/career-flows.test.tsx`**

Test rendering `PackManagerPanel`, saving Kaggle credentials via the UI form, clicking the **EA SPORTS FC 27** preset, and clicking **Pull & Import from Kaggle** → asserts `apiClient.syncKagglePack` is called with `{ datasetSlug: 'mikedpad/ea-sports-fc27-player-ratings', ... }` and displays imported club/player summary.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace=@fm-web/web test -- --run src/__tests__/career-flows.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement API client, store helpers, `PackManagerPanel.tsx`, and `DataGuidePage.tsx`**

Keep the UI crisp, dark FM broadcast style, with clear loading indicators (`Downloading & importing from Kaggle...`), friendly error messages (e.g., invalid Kaggle token `401`, dataset not found `404`), and automatic pack list refresh + auto-selection on success.

- [ ] **Step 4: Run full workspace typecheck, build, and test suite**

Run: `npm run typecheck && npm run build && npm test`
Expected: ALL tests across `@fm-web/engine`, `@fm-web/server`, and `@fm-web/web` PASS, and `apps/web/dist` + `apps/server/dist` build cleanly.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): add 1-click Kaggle Auto-Sync, Direct URL import, and FC 27 guide"
```
