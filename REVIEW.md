# Code Review: yuebing-scan

Reviewed: 2026-11-29 (fresh clone of origin/master, 02f7390 / 2023-10-08). Scope: all of `src/` (config, lock, scan, ybScanner, analyze, ybAnalyzer, transform, ybTransformer, upload, ybUploader, download, util), `package.json`, structure of `test/`.

Findings mix bugs with **upgrade hazards (UH)** for the dependency refresh. The integration test suite (text-media plugin over driver-local) is a genuine asset — extend it as these land.

> **Status (2026-11-29): all fixes SC1 through SC9 have been applied**, on top of the current library line (mobiletto-orm 4.4.0 / orm-scan 1.1.0 / orm-typedef 3.1.0 / yuebing-model 2.8.0). Notes per finding:
> - **SC1:** full API migration — `YbScanConfig.caller` (optional, defaults to mobiletto-orm's anonymous caller) threads through every repo call, every daemon, `acquireLock`, `downloadSourceAsset` and the scanner (`new MobilettoScanner(caller, name, interval, clock)`; the storage scan carries `caller` and its lock repo is the two-generic type). All `as X[]` casts replaced with `MobilettoOrmResult` `.objects` unwraps. yuebing-media got the matching caller-threading subset of its YB-MD1 (see its REVIEW status note) and yuebing-server-util a dependency/build refresh.
> - **SC2:** resolved by **removing the analyzer's transform-wait** (the review's preferred simpler option): the asset is marked finished once analysis is done and the transform jobs are queued; the transformer/uploader daemons own them from there. This was also the only option compatible with the existing specs (transform.spec runs without the uploader, so a correct wait could never have terminated). `test/failing-transform.spec.js` (+ `test/fail.sh`) pins the no-hang property: a permanently-failing transform leaves the asset finished and its own job unfinished.
> - **SC3:** `scanSource` waits `!done && !stopping` with a configurable deadline (`scanTimeout`, default 24h) and wraps `addScan` in try/catch (duplicate name → "already being scanned", returns). The nap check interval also dropped from 10s to 1s so stop/awaken are responsive.
> - **SC4:** `downloadSourceAsset` normalizes once (`fullName`/`assetSource`/`assetPath`, outfile keyed on `sha(fullName)`) — identical cache file for object and string inputs, and `~` in filenames no longer mangles paths; fd closed and partial outfile removed in try/finally. It also reads the source `{ noRedact: true }` (the YB-M3 coordination).
> - **SC5:** `uploadFiles` tracks exactly the job ids it creates and waits only on those, with a deadline (`uploadTimeout`, default 4h); on an existing job it skips (finished + same size) or purges-and-recreates; an empty upload set returns early with a clear warning.
> - **SC6:** all three fire-and-forget finish-updates are awaited in try/catch (version conflict → log + leave for lock-expiry retry). The uploader already awaited.
> - **SC7:** startup repair marks finished+error only scans whose `owner` is this `systemName`; other nodes' recent scans are left alone (ancient ones are still purged).
> - **SC8:** `claimLock`/`acquireLock` catch lost create/update races and return `null`; the finished-lock-is-never-reacquired semantics are documented on `acquireLock`. (Consolidating the three lock modules remains future refactor work.)
> - **SC9:** real `dependencies` (mobiletto-common/orm/orm-scan, yuebing-model, zilla-util) and `peerDependencies` (mobiletto-base, mobiletto-orm-typedef, yuebing-media, yuebing-server-util — all shared-module-state packages); `SKIP_TESTS` guard, `build`/`release` scripts, `tsc` cleans `lib/`, mocha 11 (`--exit`; Node 26 cannot run mocha 10), uploader log typo fixed, `autoStart: false` opts out of the constructor auto-start. The `removeLocalFiles`/`removeLocalFile` naming trap and TS spec conversion remain open (documented in CLAUDE.md).
>
> **Blockers found and fixed outside this repo:** the unpublished yuebing libs resolve via `pnpm.overrides` `file:` links until published; yuebing-model's `~`-containing shortNames had to be renamed — under typedef 3.x they break every `create()` (see yuebing-model REVIEW.md addendum); and a mobiletto-base Redis-cache race was discovered that intermittently fails any orm `create()` (fire-and-forget negative-cache SET lands after the write-path `flush()` — documented as mobiletto-base REVIEW.md **F11**). The test suite runs with `MOBILETTO_REDIS_PORT=6399` (closed port → in-process LRU cache) to be hermetic and to sidestep that race; production deployments with Redis caching remain exposed until F11 is fixed in mobiletto-base.
>
> The findings below are retained as the historical record.

---

## SC1 (UH). Built against 2023 APIs: mobiletto-orm callers, result shapes, and the MobilettoScanner constructor (HIGH)

Every repository call omits the `caller` argument and casts `safeFindBy(...)` to arrays (now `MobilettoOrmResult<T>`); `MobilettoOrmRepository<T>` is single-generic. Additionally `ybScanner.ts:42` constructs `new MobilettoScanner(systemName, interval, clock)` — the current mobiletto-orm-scan signature is `(caller, name, scanCheckInterval?, clock?)`, and `MobilettoStorageScan` now carries a `caller` and lock-timeout support (its lock typedef gained a `locked` timestamp). **Suggested change:** add a `caller` (system account or mobiletto-orm's sentinel) to `YbScanConfig` and thread it through every repo call and the scanner; unwrap `.objects` everywhere (grep for `as .*Type\[\]` — each cast marks a site). Coordinate with yuebing-media's identical change (its REVIEW.md YB-MD1).

## SC2. `analyzeSourceAsset`'s transform-wait bookkeeping is wrong — termination is accidental, and failed jobs hang the analyzer (HIGH)

`src/analyze.ts:229-241`: `jobsDone` is seeded with **profile names** (`jobsDone[p.name] = false`) but completion marks **job names** (`jobsDone[job.name]`, where job names are `profile~basename~sha`) — the seeded keys can never flip true. The loop still exits because the count of `true` values eventually reaches `transformProfiles.length`, but the counted jobs include **analysis** jobs for the same asset (already finished), so the wait can end **before any transform finishes**; conversely, a transform job that errors permanently (never `finished`) can hang the analyzer **forever** (no timeout), holding the sourceAsset lock and starving the queue (the 1h lock expiry hands it to another analyzer, which hangs the same way).

**Suggested change:** decide whether the analyzer should wait at all (the transformer/uploader daemons own those jobs; marking the asset finished after *creating* the jobs is simpler and removes a long-blocked worker). If the wait stays: seed `jobsDone` with the actual `profileJobName(sourceAsset, p)` values, filter polled jobs to `analysis !== true`, and add a deadline (e.g. `JOB_TIMEOUT`) plus respect for `analyzer.stopping`. Add an integration test with a deliberately failing transform (`exit 1` script) asserting the analyzer finishes with an error rather than hanging — the existing shell-script harness makes this cheap.

## SC3. `scanSource` busy-waits with no stop/timeout; scanner-stop leaves it spinning forever (MEDIUM-HIGH)

`src/ybScanner.ts:204-207`: `while (!done) await sleep(1000)` — `done` only flips when mobiletto-orm-scan runs the scan. If the scanner was stopped (or the scan errored before `done()` — e.g. `addScan` rejects a duplicate name when two libraries share a source and scan concurrently), the loop never exits and `scanLibrary` never releases its libraryScan lock. **Suggested change:** `while (!done && !this.stopping)` with an overall deadline (scan sizes are unbounded, so make it generous and configurable), and wrap `this.scanner.addScan(scan)` in try/catch (duplicate-name throws are expected when two libs share a source — treat as "already being scanned", not an error).

## SC4. `downloadSourceAsset` derives different cache filenames for string vs object inputs, and mangles paths containing `~` (MEDIUM)

`src/download.ts:22-29`: for an object, `assetName = sourceAsset.name` (`source~path`); for a string (the transformer passes `job.asset`, also `source~path`), `assetName = assetPath(sourceAsset)` (path only). So the analyzer and transformer download the **same asset to two different outfiles** (`sha` of different strings) — every asset is downloaded twice. Worse, `srcPath = assetPath(assetName)` re-strips: in the object case that's correct, but in the string case `assetName` is already a bare path, and if the *filename contains `~`* (legal), `assetPath` chops it at the first `~` → wrong source path → NotFound or the wrong file. **Suggested change:** normalize once at the top — `const fullName = typeof sourceAsset === "string" ? sourceAsset : sourceAsset.name; const sourceName = assetSource(fullName); const srcPath = assetPath(fullName);` and key the outfile on `sha(fullName)`. Also: close the fd and remove the partial outfile in a try/finally around the read (today a failed download leaks the fd and leaves a partial file that confuses the next caller's stat-polling until the transfer timeout), and note the stat-polling mixes `clock.now()` with real `mtimeMs` — fine in production, wrong under a mock clock.

## SC5. `uploadFiles` waits on every upload job for the asset, cannot re-run, and has no timeout (MEDIUM)

`src/upload.ts`:

- The wait (`:56-66`) polls `safeFindBy("asset", job.asset)` — **all** upload jobs for the asset, including other profiles' jobs created by a concurrent transformer → waits on work it didn't create; and a permanently-failing upload job hangs it (no timeout; the transformer's 24h lock eventually expires and the job is re-claimed, repeating forever). Track exactly the job ids created above and add a deadline.
- Re-processing an asset whose upload jobs already exist makes `uploadJobRepo.create` throw "exists" (`:51`) and the whole transform fails. Upsert: on exists, re-read; if `finished` and sizes match, skip; else reset to pending via update.
- `files.filter((f) => f.endsWith("." + profile.ext))` with an undefined `profile.ext` matches nothing and only warns — fine, but when `additionalAssetsRegexes` also match nothing the function creates zero jobs and then `jobs.length === 0` → returns `false` with a misleading "error finding upload jobs" log. Return early with a clear message when `uploadSet` is empty.

## SC6. Fire-and-forget `update()` calls on completion paths — unhandled rejections and silently stuck jobs (MEDIUM)

`src/ybScanner.ts:159-164`, `src/ybAnalyzer.ts:64-66`, `src/transform.ts:156-158`: the "mark finished" updates are `.then(...)` with **no `.catch`** and no await. A version-conflict rejection (another node touched the row) is an unhandled promise rejection (process-killing on modern Node), and the job stays `started` until its lock times out. `await` them inside try/catch (log + leave for lock-expiry retry).

## SC7. Startup repair stomps on other nodes' active scans (MEDIUM, multi-node)

`src/scan.ts:24-34` (`ybScanLoopInit`): any `started` libraryScan newer than the 7-day expiration is force-marked `finished`+error — but this runs on *every node's* loop start, so one node restarting kills scans another node is actively running (their lock protocol would otherwise protect them). Repair only scans owned by this `systemName`, or only those older than the scan lock timeout.

## SC8. Lock protocol notes (LOW-MEDIUM)

`src/lock.ts` is the third lock implementation in the stack (mobiletto-orm `lock.ts`, mobiletto-orm-scan's storage-scan lock, this one). It's the most complete (status/finished handling), but: `claimLock`'s `update` can throw `MobilettoOrmSyncError` on a lost race, which propagates out of `acquireLock` to callers expecting `null` (wrap → return null, same as mobiletto-orm-scan's SS-series fix); and `acquireLock` returns `null` for a `finished` lock — correct for jobs (done = don't redo) but means a *finished* sourceAsset is never re-analyzed even when re-scanned (by design? document it — "re-process" requires deleting/resetting the asset row). Consider consolidating on one lock module during the refactor.

## SC9. Packaging/infra (HIGH for health, mechanical)

Zero `dependencies` — nine runtime packages imported from devDeps (mobiletto-base/common/orm/orm-typedef/orm-scan + the four yuebing libs + zilla-util). Declare them (mobiletto-base/orm-typedef as peers for `instanceof` sharing). Add `SKIP_TESTS` guard + `release` script, move `--module es2020` into tsconfig, clean `lib/` on build, convert specs to TS over time. Also `YbScanConfig.removeLocalFiles` vs yuebing-model's `localConfig.autoscan.removeLocalFile` (singular) — a silent mapping trap for the app; pick one name during the refactor. Minor: `ybUploader.ts:34` logs `YbTransformer.start` (copy-paste); `YbScanner`'s constructor auto-`start()`s (side-effectful constructor — callers can't wire listeners first; make start explicit).

---

## Suggested fix order

1. SC2 and SC3 (hang elimination, with the failing-transform integration test).
2. SC4 (download keying), SC5 (uploadFiles), SC6 (await the finish-updates).
3. SC9 (packaging/scaffolding) as part of the workspace refresh, then SC1 (API migration) together with yuebing-media's YB-MD1.
4. SC7, SC8.

Validation: `pnpm tsc && pnpm lint && pnpm prettier && pnpm test` (build first; the integration suite runs offline on driver-local).
