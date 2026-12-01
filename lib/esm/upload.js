var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import fs from "fs";
import { sleep } from "zilla-util";
import { basename } from "mobiletto-orm-typedef";
import { UploadJobTypeDef } from "yuebing-model";
export const DEFAULT_UPLOAD_POLL_INTERVAL = 1000 * 15;
// use same response type for analyze and transform, pass that here.
// define a common type for xform and analyzer, pass that
export const uploadFiles = (result, profile, job, destinations, daemon) => __awaiter(void 0, void 0, void 0, function* () {
    const logger = daemon.config.logger;
    const caller = daemon.caller;
    // create an upload job for each relevant file in outDir, for each destination
    const outDir = result.outDir;
    const files = fs.readdirSync(outDir).map(basename);
    const extFiles = files.filter((f) => f.endsWith("." + profile.ext));
    const toUpload = [];
    if (extFiles && extFiles.length > 0) {
        toUpload.push(...extFiles);
    }
    else {
        logger.warn(`uploadFiles: no extFiles matched ext=${profile.ext} for profile ${profile.name}`);
    }
    if (profile.additionalAssetsRegexes && profile.additionalAssetsRegexes.length > 0) {
        for (const re of profile.additionalAssetsRegexes) {
            toUpload.push(...files.filter((f) => f.match(re)));
        }
    }
    // ensure no duplicates
    const uploadSet = [...new Set(toUpload)];
    if (uploadSet.length === 0) {
        logger.warn(`uploadFiles: nothing to upload for profile=${profile.name} asset=${job.asset} (no files in outDir matched ext=${profile.ext} or additionalAssets)`);
        return false;
    }
    const uploadJobRepo = daemon.config.uploadJobRepo();
    // only wait for the jobs created (or re-activated) by THIS call -- other
    // transformers may create upload jobs for the same asset concurrently
    const waitingOn = [];
    for (const dest of destinations) {
        for (const path of uploadSet) {
            const localPath = `${outDir}/${path}`;
            const stat = fs.statSync(localPath);
            const uploadJob = {
                localPath,
                asset: job.asset,
                media: profile.media,
                profile: profile.name,
                destination: dest.name,
                size: stat.size,
            };
            const jobId = UploadJobTypeDef.id(uploadJob);
            const existing = yield uploadJobRepo.safeFindById(caller, jobId);
            if (existing) {
                if (existing.status === "finished" && existing.size === stat.size) {
                    // already uploaded (re-run of a finished transform); nothing to wait for
                    logger.info(`uploadFiles: upload already finished, skipping: ${jobId}`);
                    continue;
                }
                // stale or changed job from a previous run: purge and recreate as pending
                logger.info(`uploadFiles: resetting stale uploadJob: ${jobId}`);
                yield uploadJobRepo.purge(caller, jobId, { force: true });
            }
            logger.info(`uploadFiles: creating uploadJob: ${JSON.stringify(uploadJob)}`);
            yield uploadJobRepo.create(caller, uploadJob);
            waitingOn.push(jobId);
        }
    }
    if (waitingOn.length === 0) {
        // everything was already uploaded
        return true;
    }
    // wait for our uploads to finish, with a deadline: a permanently-failing upload
    // job must not hang the transformer forever (REVIEW.md SC5)
    const waitStart = daemon.clock.now();
    while (!daemon.stopping) {
        const unfinished = [];
        for (const jobId of waitingOn) {
            const uploadJob = yield uploadJobRepo.safeFindById(caller, jobId);
            if (!uploadJob || uploadJob.status !== "finished") {
                unfinished.push(jobId);
            }
        }
        if (unfinished.length === 0)
            return true;
        if (daemon.clock.now() - waitStart > daemon.uploadTimeout) {
            logger.error(`uploadFiles: timeout waiting for ${unfinished.length} upload jobs (asset=${job.asset}): ${unfinished.join(", ")}`);
            return false;
        }
        logger.info(`uploadFiles: waiting for ${unfinished.length} upload jobs to finish`);
        yield sleep(daemon.uploadPollInterval);
    }
    return !daemon.stopping;
});
//# sourceMappingURL=upload.js.map