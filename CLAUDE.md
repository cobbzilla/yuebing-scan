# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this package is

`yuebing-scan` is yuebing's media-processing pipeline: four cooperating daemons driven by one `YbScanConfig` (repo accessors from yuebing-model, `connectSource`, download/asset dirs, poll intervals/timeouts, per-daemon enable flags, an optional mobiletto-orm `caller` — defaults to the anonymous caller — and `autoStart`):

1. **`YbScanner`** (`ybScanner.ts` + `scan.ts`) — the scheduler loop: purges ancient `libraryScan`s and repairs **only its own** stale ones at startup (another node's recent `started` scan is left alone), runs due pending scans (`scanLibrary` → per-source `MobilettoStorageScan` via mobiletto-orm-scan, which `visit`s every matching file and creates `pending` `sourceAsset` rows named `<source>~<path>`), and auto-schedules the next scan per autoscan-enabled library. Library scans are locked via the `libraryScan` object itself. `scanSource` waits with a deadline (`scanTimeout`, default 24h), honors `stopping`, and treats a duplicate `addScan` name as "already being scanned" (two libraries can share a source).
2. **`YbAnalyzer`** (`ybAnalyzer.ts` + `analyze.ts`) — claims a pending `sourceAsset` (lock = the asset row, 1h timeout), downloads it (`download.ts`, with cross-process download coordination by stat-polling; cache keyed on `sha(<source>~<path>)` for both string and object inputs), runs all *analysis* profiles recording results in `profileJob`s, creates pending *transform* `profileJob`s, and marks the asset finished — it does **not** wait for the transforms (the old wait loop could hang a worker forever on a failing transform; see REVIEW.md SC2).
3. **`YbTransformer`** (`ybTransformer.ts` + `transform.ts`) — claims a pending `profileJob` (24h timeout), re-downloads the source, `applyProfile`s it, then `uploadFiles` creates `uploadJob`s per destination×output-file and waits **only for the jobs it created**, with a deadline (`uploadTimeout`, default 4h). Re-runs upsert: an already-finished same-size upload job is skipped; a stale one is purged and recreated pending.
4. **`YbUploader`** (`ybUploader.ts`) — claims pending `uploadJob`s (timeout scaled by `transferTimeout(size)`), writes the local file to the destination at `destinationPath(...)` (skipping same-size existing), deletes the local file.

`src/lock.ts` is the shared claim protocol: the job/asset row itself is the lock (`owner`/`status`/`started` + create-or-claim-with-verify, stale after a timeout); lost create/update races return `null` instead of throwing. A row with `finished` set is never re-acquired — re-processing requires deleting/resetting the row. All processing is **crash-tolerant by lock expiry**, not transactions.

## Commands

- Build: `pnpm tsc` (cleans `lib/` first) → `lib/esm/`
- Test: `pnpm test` (mocha 11, 150s timeout, `SKIP_TESTS=1` skips; sets `MOBILETTO_REDIS_PORT=6399` so the cache falls back to the in-process LRU — hermetic, and it sidesteps the mobiletto-base Redis negative-cache race, its REVIEW.md F11; **real integration specs**: a text-media plugin built from `upcase.sh`/`split-words-into-files.sh`/`fail.sh` drives scan→analyze→transform→upload over mobiletto-driver-local; plain-JS specs import `../lib/esm` — **build first**). The pipeline needs ~25s before the first asset appears (typedef-enforced 10s autoscan `initialDelay` + 10s scan interval), so specs use generous waits.
- Lint / format / release: `pnpm lint[:fix]`, `pnpm prettier[:fix]`, `pnpm release` (tsc + prettier + lint + test)

## Dependencies

Migrated to the current stack: mobiletto-orm **4.x** (caller-threaded repos, `MobilettoOrmResult` unwrapping), mobiletto-orm-scan **1.1** (`new MobilettoScanner(caller, name, interval, clock)`, scans carry `caller`), yuebing-model **2.8** (typedef 3.x). Real `dependencies`: mobiletto-common, mobiletto-orm, mobiletto-orm-scan, yuebing-model, zilla-util. **peerDependencies** (shared module-global state or `instanceof`): mobiletto-base (driver registry), mobiletto-orm-typedef, yuebing-media (`MEDIA_PLUGINS`/`MEDIA_PROFILES` registries), yuebing-server-util (`VOLUME_CONNECTIONS` cache). The unpublished yuebing libs resolve from sibling checkouts via `pnpm.overrides` (`file:../yuebing-model` etc.) until published — after rebuilding a sibling, re-run `pnpm install` here to refresh the `file:` copy.

## Gotchas

- Volume secrets are redacted by yuebing-model 2.8: the source/destination reads that feed `connectVolume` pass `{ noRedact: true }` (download.ts, ybUploader.ts). Any new call site that builds a connection must do the same.
- `removeLocalFiles` (note: config key is `removeLocalFiles`; yuebing-model's localConfig calls it `removeLocalFile` — singular) controls deletion of downloaded/transformed artifacts. Naming trap still open (REVIEW.md SC9).
- The `YbScanner` constructor auto-starts the daemons unless `autoStart: false` is passed (wire listeners first, then call `start()`).
- Completion updates (`mark finished`) are awaited in try/catch — a version conflict is logged and left for lock-expiry retry, never an unhandled rejection.
- typedef 3.x shortNames must be plain lowercase letters — a `~` breaks every `create()` (see yuebing-model REVIEW.md addendum).
- Typedef instances are module singletons, and `factory.repository(typeDef)` re-binds the instance's ref-resolver registry — the **last** factory wins ref resolution for everyone (mobiletto-orm REVIEW.md P-NEW). The integration suite builds one factory per spec file in one process, so refs resolve against the last suite's store; it works because every suite uses identical object names, and `test/isolated/` holds the one spec with a suite-unique profile row (run as a second mocha process).
