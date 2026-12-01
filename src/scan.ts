import { nap, timestampAsYYYYMMDDHHmmSS } from "zilla-util";
import { LibraryScanType } from "yuebing-model";
import { YbScanner } from "./ybScanner.js";
import { MobilettoOrmPredicate } from "mobiletto-orm-typedef";

// purge old scans that are more than a week old
const EXPIRE_OLD_SCAN_TIMEOUT = 1000 * 60 * 60 * 24 * 7;

// how often the nap loop checks the wake alarm; keep it short so stop()/awaken() are responsive
const SCAN_NAP_CHECK = 1000;

const ybScanLoopInit = async (ybScan: YbScanner) => {
    const libraryScanRepo = ybScan.config.libraryScanRepo();
    const now = ybScan.clock.now();
    const expiration = now - EXPIRE_OLD_SCAN_TIMEOUT;

    // purge scans that finished a long time ago
    const finishedScans = (await libraryScanRepo.safeFindBy(ybScan.caller, "status", "finished")).objects || [];
    for (const scan of finishedScans) {
        if (!scan.finished || scan.finished < expiration) {
            await libraryScanRepo.purge(ybScan.caller, scan, { force: true });
        }
    }

    // find scans that started but didn't finish: purge them if very old, and repair
    // (mark finished+error) ONLY the ones this node owns -- another node's recent
    // "started" scan may be actively running (REVIEW.md SC7)
    const startedScans = (await libraryScanRepo.safeFindBy(ybScan.caller, "status", "started")).objects || [];
    for (const scan of startedScans) {
        if (!scan.started || scan.started < expiration) {
            await libraryScanRepo.purge(ybScan.caller, scan, { force: true });
        } else if (scan.owner === ybScan.config.systemName) {
            scan.status = "finished";
            scan.errorCount = scan.errorCount ? scan.errorCount + 1 : 1;
            await libraryScanRepo.update(ybScan.caller, scan);
        }
    }
};

export const ybScanLoop = async (ybScan: YbScanner) => {
    let first = true;
    let scanPollInterval = ybScan.scanPollInterval;
    try {
        while (!ybScan.stopping) {
            if (!first) {
                ybScan.config.logger.info(`scanLoop: first==false; napping for ${scanPollInterval}`);
                await nap(ybScan.clock, ybScan.napAlarm, scanPollInterval, SCAN_NAP_CHECK);
                if (ybScan.napAlarm.wake) {
                    ybScan.config.logger.info("scanLoop: awoke from nap because napAlarm.wake was set");
                } else {
                    ybScan.config.logger.info(`scanLoop: awoke from nap after timeout: ${scanPollInterval}`);
                }
            } else {
                ybScan.config.logger.info("scanLoop: first==true; calling ybScanLoopInit");
                await ybScanLoopInit(ybScan);
                first = false;
            }

            if (ybScan.stopping) break;

            // find pending scans
            const libraryScanRepo = ybScan.config.libraryScanRepo();
            const predicate: MobilettoOrmPredicate = (s) => s.scheduled && s.scheduled < ybScan.clock.now();
            const pendingScans = (
                (
                    await libraryScanRepo.safeFindBy(ybScan.caller, "status", "pending", {
                        predicate,
                    })
                ).objects || []
            ).sort((s1, s2) => s1.scheduled - s2.scheduled);

            // run pending scans
            for (const pendingScan of pendingScans) {
                if (ybScan.stopping) break;
                ybScan.config.logger.info(
                    `scanLoop: scanLibrary scan=${pendingScan.scanId} lib=${pendingScan.library}`,
                );
                await ybScan.scanLibrary(pendingScan);
            }

            // is auto-scanning enabled in the local config?
            try {
                const cfg = await ybScan.config.localConfigRepo().findSingleton(ybScan.caller);
                if (cfg.scanPollInterval) {
                    // local config can change, update poll interval when we reload local config
                    scanPollInterval = cfg.scanPollInterval;
                }
                if (!cfg.autoscanEnabled) continue;
                // are we beyond our initial delay?
                if (cfg.autoscan?.initialDelay && ybScan.clock.now() - ybScan.initTime < cfg.autoscan?.initialDelay) {
                    continue;
                }
            } catch (e) {
                ybScan.config.logger.error(`scanLoop: scanLibrary autoscanEnabled_check error=${e}`);
                continue;
            }

            // find libraries with scanning enabled, schedule pending scans
            const libraries =
                (await ybScan.config.libraryRepo().safeFindBy(ybScan.caller, "autoscanEnabled", true)).objects || [];
            for (const lib of libraries) {
                if (ybScan.stopping) break;

                if (!lib.autoscan || !lib.autoscan.interval) {
                    ybScan.config.logger.error(`scanLoop: scanLibrary lib=${lib.name} error=no_interval`);
                    continue;
                }

                // is a scan already scheduled for this library?
                try {
                    const predicate: MobilettoOrmPredicate = (s) =>
                        s.status &&
                        s.status === "pending" &&
                        typeof s.scheduled === "number" &&
                        s.scheduled > ybScan.clock.now();
                    const pendingIntervalScans =
                        (
                            await libraryScanRepo.safeFindBy(ybScan.caller, "library", lib.name, {
                                predicate,
                            })
                        ).objects || [];
                    if (ybScan.stopping) break;

                    if (pendingIntervalScans.length === 0) {
                        // schedule a new scan
                        const interval = lib.autoscan.interval;
                        const now = ybScan.clock.now();
                        const scheduleTime = now + interval;
                        const newScan: LibraryScanType = {
                            scanId: `${timestampAsYYYYMMDDHHmmSS(scheduleTime)}-${lib.name}`,
                            library: lib.name,
                            status: "pending",
                            scheduled: scheduleTime,
                        };
                        await libraryScanRepo.create(ybScan.caller, newScan);
                    }
                } catch (e) {
                    ybScan.config.logger.error(`scanLoop: scanLibrary lib=${lib.name} error=${e}`);
                }
            }
        }
    } catch (e) {
        ybScan.config.logger.error(`scanLoop: error=${e}`);
    } finally {
        if (!ybScan.stopping) {
            ybScan.config.logger.warn("scanLoop: loop ending without stopping === true");
            ybScan.stopping = true;
        }
        ybScan.timeout = null;
        ybScan.running = false;
    }
};
