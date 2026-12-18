# 1-Click Kaggle Official API Sync, Direct URL Import & FC 27 Support — Short Design

**Date:** 2026-12-18  
**Status:** Approved

## Intent & Why
Eliminate the manual download → unzip → re-upload workflow when refreshing real-world football squads/ratings (e.g., EA SPORTS FC 27 or future seasons), without relying on fragile Cloudflare-gated scraping of `sofifa.com`.

## Goals, Non-Goals & Anti-Goals
- **Goals:** 1-click official Kaggle API dataset pull (`username:key` Basic Auth), direct HTTPS `.csv`/`.zip` URL import, first-class support for **`mikedpad/ea-sports-fc27-player-ratings`** (60-column EA schema with `Men's Football` filtering), and zero extra native dependencies.
- **Non-Goals:** Scraping `sofifa.com` or bypassing Cloudflare/CAPTCHAs; OAuth flows; scheduled background cron pulls.
- **Anti-Goals:** Leaking Kaggle API keys back to browser clients; allowing SSRF against private/loopback networks via URL import; mixing women's & men's clubs inside the 10 men's leagues; zip-slip or unbounded zip-bomb decompression.

## Approaches Considered
1. **Official Kaggle REST API + Direct HTTPS URL + Pure Node `zlib` ZIP Extractor *(Picked)*:** Uses documented HTTP Basic Auth (`https://www.kaggle.com/api/v1/datasets/download/<owner>/<dataset>`), follows redirects to GCS safely, extracts the best men's CSV from ZIP archives in pure Node (`node:zlib`), and feeds `parseEaFcCsvToPack`.
2. **Direct SoFIFA Scraper:** Rejected—gated behind Cloudflare anti-bot challenge and brittle.
3. **Python Kaggle CLI Subprocess:** Rejected—adds Python runtime dependency to a pure Node/TS self-hosted deployment.

## Key Design Decisions
- **FC 27 Adapter (`packages/engine/src/importer/eafc-adapter.ts`):** Support `common_name`/`first_name`/`last_name`, `club`/`league`, `position` + space-separated `other_positions`, `birthdate` → age relative to `seasonYear-08-01`, `foot`, `physicality`, `awareness`, `gk_diving`/`gk_handling`/`gk_kicking`/`gk_positioning`/`gk_reflexes`, and skip rows where `gender` indicates women's football (e.g., `/women|female/i`).
- **Credentials (`apps/server`):** New `settings` key-value table in `data/meta.db` storing `kaggle_username` and `kaggle_key` (with `KAGGLE_USERNAME` / `KAGGLE_KEY` env fallback). `GET /api/settings/kaggle` returns only `{ configured, source, username }`, never the key.
- **Safety:** `POST /api/packs/sync/kaggle` validates `<owner>/<dataset>` slug (`^[a-zA-Z0-9._-]+/[a-zA-Z0-9._-]+$`). `POST /api/packs/sync/url` allows strictly `https://` URLs, resolves DNS and blocks loopback/private/link-local IPs before fetching (re-validating redirects), caps download at 100 MB, and caps extracted CSV at 150 MB.
- **UI (`apps/web`):** Add **Kaggle Auto-Sync & URL Import** controls inside `PackManagerPanel.tsx` with 1-click presets (`mikedpad/ea-sports-fc27-player-ratings`, `rovnez/fc-26-fifa-26-player-data`, `szelee/eafc26-player-database`) and update `DataGuidePage.tsx`.
