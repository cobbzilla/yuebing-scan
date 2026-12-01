var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { DEFAULT_CLOCK, sleep } from "zilla-util";
import { LibraryScanTypeDef } from "yuebing-model";
import { anonymousCaller } from "mobiletto-orm";
import { MobilettoScanner } from "mobiletto-orm-scan";
import { ASSET_SEP } from "yuebing-media";
import { acquireLock } from "./lock.js";
import { ybScanLoop } from "./scan.js";
import { YbAnalyzer } from "./ybAnalyzer.js";
import { YbTransformer } from "./ybTransformer.js";
import { YbUploader } from "./ybUploader.js";
export const DEFAULT_SCAN_CHECK_INTERVAL = 1000 * 60 * 10;
// storage scans walk entire sources, so the default deadline is generous
export const DEFAULT_SCAN_TIMEOUT = 1000 * 60 * 60 * 24;
export class YbScanner {
    constructor(config) {
        this.timeout = null;
        this.running = false;
        this.stopping = false;
        this.config = config;
        this.caller = config.caller ? config.caller : anonymousCaller();
        this.scanPollInterval = config.scanPollInterval ? config.scanPollInterval : DEFAULT_SCAN_CHECK_INTERVAL;
        this.scanTimeout = config.scanTimeout ? config.scanTimeout : DEFAULT_SCAN_TIMEOUT;
        this.clock = config.clock ? config.clock : DEFAULT_CLOCK;
        this.napAlarm = { wake: false };
        this.initTime = this.clock.now();
        this.scanner = new MobilettoScanner(this.caller, this.config.systemName, this.scanPollInterval, this.clock);
        this.runScanner = this.config.runScanner !== false;
        this.analyzer = new YbAnalyzer(this.config);
        this.runAnalyzer = this.config.runAnalyzer !== false;
        this.transformer = new YbTransformer(this.config);
        this.runTransformer = this.config.runTransformer !== false;
        this.uploader = new YbUploader(this.config);
        this.runUploader = this.config.runUploader !== false;
        if (this.config.autoStart !== false)
            this.start();
    }
    start() {
        if (this.runScanner) {
            if (this.running) {
                this.config.logger.info(`start: already running`);
            }
            else {
                this.running = true;
                this.timeout = setTimeout(() => ybScanLoop(this), 1);
                this.scanner.start();
            }
        }
        if (this.runAnalyzer)
            this.analyzer.start();
        if (this.runTransformer)
            this.transformer.start();
        if (this.runUploader)
            this.uploader.start();
    }
    stop() {
        this.stopping = true;
        this.scanner.stop();
        this.analyzer.stop();
        this.transformer.stop();
        this.uploader.stop();
    }
    awaken() {
        this.napAlarm.wake = true;
    }
    scanLibrary(libScan) {
        return __awaiter(this, void 0, void 0, function* () {
            let lock = null;
            const lockTimeout = 1000 * 60;
            let hasError = false;
            try {
                const lib = yield this.config.libraryRepo().safeFindById(this.caller, libScan.library);
                if (!lib) {
                    this.config.logger.error(`scanLibrary: system=${this.config.systemName} lib=${libScan.library} error=library_not_found`);
                    return;
                }
                lock = yield acquireLock(this.config.systemName, this.clock, this.config.logger, this.config.libraryScanRepo(), libScan.scanId, LibraryScanTypeDef, lockTimeout, this.caller);
                if (!lock) {
                    this.config.logger.debug(`scanLibrary: system=${this.config.systemName} lib=${libScan.library} error=acquiring_lock`);
                    return;
                }
                // for each source, determine what media types to scan for
                // this might be more than just the current lib
                // because other libs might include the same source
                const sourceScans = [];
                for (const s of lib.sources) {
                    const foundMedia = {
                        [lib.media]: yield this.config.mediaRepo().findById(this.caller, lib.media),
                    };
                    const otherLibs = (yield this.config.libraryRepo().safeFindBy(this.caller, "sources", s, {
                        predicate: (x) => x.name !== lib.name,
                    })).objects || [];
                    for (const otherLib of otherLibs) {
                        if (!foundMedia[otherLib.media]) {
                            foundMedia[otherLib.media] = yield this.config
                                .mediaRepo()
                                .findById(this.caller, otherLib.media);
                        }
                    }
                    const fileExt = [
                        ...new Set(Object.values(foundMedia)
                            .map((m) => m.ext)
                            .flat()),
                    ];
                    sourceScans.push(new Promise((resolve, reject) => {
                        this.scanSource(s, fileExt)
                            .then(() => {
                            this.config.logger.info(`scanLibrary: scanSource finished: source=${JSON.stringify(s)}`);
                            resolve();
                        })
                            .catch((e) => {
                            this.config.logger.error(`scanLibrary: scanSource error: source=${JSON.stringify(s)} error=${e}`);
                            reject(e);
                        });
                    }));
                }
                yield Promise.all(sourceScans);
            }
            catch (e) {
                this.config.logger.error(`scanLibrary: error=${e} for libraryScan: ${JSON.stringify(lock)}`);
                hasError = true;
            }
            finally {
                if (lock) {
                    lock.owner = this.config.systemName; // should be the same, but whatever
                    lock.status = "finished";
                    lock.finished = this.clock.now();
                    lock.errorCount = hasError ? (lock.errorCount ? lock.errorCount + 1 : 1) : 0;
                    this.config.logger.info(`scanLibrary: updating finished libraryScan: ${JSON.stringify(lock)}`);
                    try {
                        const updated = yield this.config.libraryScanRepo().update(this.caller, lock);
                        this.config.logger.info(`finished: ${JSON.stringify(updated)}`);
                    }
                    catch (e) {
                        // likely a version conflict with another node; leave it for lock-expiry retry
                        this.config.logger.error(`scanLibrary: error marking libraryScan finished: ${e}`);
                    }
                }
            }
        });
    }
    scanSource(sourceName, fileExt) {
        return __awaiter(this, void 0, void 0, function* () {
            const source = yield this.config.connectSource(sourceName);
            let success = false;
            let done = false;
            let error = undefined;
            const scan = {
                caller: this.caller,
                name: sourceName,
                lockRepository: () => this.config.sourceScanRepo(),
                source,
                ext: fileExt,
                recursive: true,
                visit: (meta) => __awaiter(this, void 0, void 0, function* () {
                    const fullName = sourceName + ASSET_SEP + meta.name;
                    try {
                        const sourceAssetRepo = this.config.sourceAssetRepo();
                        if (!(yield sourceAssetRepo.safeFindById(this.caller, fullName))) {
                            const asset = {
                                name: fullName,
                                source: sourceName,
                                owner: this.config.systemName,
                                status: "pending",
                            };
                            this.config.logger.info(`YbScanner: creating sourceAsset: ${JSON.stringify(asset)}`);
                            yield sourceAssetRepo.create(this.caller, asset);
                        }
                    }
                    catch (e) {
                        this.config.logger.warn(`error creating SourceAsset name=${fullName} error=${e}`);
                    }
                    return meta;
                }),
                success: () => (success = true),
                error: (e) => (error = e),
                done: () => (done = true),
            };
            try {
                this.scanner.addScan(scan);
            }
            catch (e) {
                // a duplicate scan name means this source is already being scanned
                // (two libraries can share a source) -- not an error (REVIEW.md SC3)
                this.config.logger.info(`scanSource: source=${sourceName} already being scanned: ${e}`);
                return scan;
            }
            const scanStart = this.clock.now();
            while (!done && !this.stopping) {
                if (this.clock.now() - scanStart > this.scanTimeout) {
                    this.config.logger.error(`scanSource: timeout after ${this.scanTimeout}ms for source=${sourceName}`);
                    throw new Error(`scanSource: timeout for source=${sourceName}`);
                }
                // todo: check progress somehow?
                yield sleep(1000);
            }
            if (!done && this.stopping) {
                this.config.logger.warn(`scanSource: stopped before scan completed: source=${sourceName}`);
                return scan;
            }
            if (error) {
                this.config.logger.error(`scanSource error: ${error}`);
                throw error;
            }
            if (!success) {
                this.config.logger.warn("scanSource finished without success");
                throw error;
            }
            return scan;
        });
    }
}
//# sourceMappingURL=ybScanner.js.map