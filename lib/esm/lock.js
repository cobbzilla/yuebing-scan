var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { anonymousCaller } from "mobiletto-orm";
const claimLock = (caller, lock, systemName, clock, lockRepo, targetId, logger) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    const startedAt = clock.now();
    const update = Object.assign({}, lock, {
        owner: systemName,
        status: "started",
        started: startedAt,
    });
    logger.info(`claimLock: updating LOCK: ${JSON.stringify(lock)}`);
    try {
        const updated = yield lockRepo.update(caller, update);
        const verified = yield lockRepo.safeFindById(caller, targetId);
        if ((verified === null || verified === void 0 ? void 0 : verified.owner) === systemName && (verified === null || verified === void 0 ? void 0 : verified.status) === "started" && (verified === null || verified === void 0 ? void 0 : verified.started) === startedAt) {
            return verified;
        }
        else {
            logger.error(`acquireLock error=update_lock updated=${(_a = updated._meta) === null || _a === void 0 ? void 0 : _a.version} verified=${(_b = verified === null || verified === void 0 ? void 0 : verified._meta) === null || _b === void 0 ? void 0 : _b.version}`);
            return null;
        }
    }
    catch (e) {
        // a lost race (another node updated the lock first) surfaces as a sync/version error;
        // losing the race just means we did not get the lock
        logger.info(`claimLock: lost race for targetId=${targetId}: ${e}`);
        return null;
    }
});
/**
 * Claim-or-create the row identified by targetId as a lock.
 * Returns the claimed row, or null when the lock is held by someone else.
 *
 * Note: a lock whose `finished` field is set is never re-acquired — a finished
 * job/asset is done and will not be re-processed. Re-processing requires deleting
 * or resetting the row (this is by design; see REVIEW.md SC8).
 */
export const acquireLock = (systemName, clock, logger, lockRepo, targetId, targetType, lockTimeout, caller) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    if (!targetType.primary) {
        throw new Error(`acquireLock: cannot lock on type that has no 'primary' field: ${targetType.typeName}`);
    }
    const ormCaller = caller ? caller : anonymousCaller();
    const lock = yield lockRepo.safeFindById(ormCaller, targetId);
    if (!lock) {
        const toCreate = {
            owner: systemName,
            status: "started",
            started: clock.now(),
        };
        toCreate[targetType.primary] = targetId;
        logger.info(`acquireLock: creating LOCK<${targetType.typeName}>: ${JSON.stringify(toCreate)}`);
        try {
            const created = yield lockRepo.create(ormCaller, toCreate);
            const found = yield lockRepo.safeFindById(ormCaller, targetId);
            if ((found === null || found === void 0 ? void 0 : found.owner) === systemName) {
                return found;
            }
            else {
                logger.error(`acquireLock found.owner=${found === null || found === void 0 ? void 0 : found.owner} expected_owner=${systemName} error=create_lock created=${(_a = created._meta) === null || _a === void 0 ? void 0 : _a.version} found=${(_b = found === null || found === void 0 ? void 0 : found._meta) === null || _b === void 0 ? void 0 : _b.version}`);
                return null;
            }
        }
        catch (e) {
            // lost a create race: another node created the lock row first
            logger.info(`acquireLock: lost create race for targetId=${targetId}: ${e}`);
            return null;
        }
    }
    else if (lock.finished) {
        logger.debug(`acquireLock warn=recently_finished finished=${lock.finished}`);
        return null;
    }
    else if (lock.started) {
        if (clock.now() - lock.started > lockTimeout) {
            return yield claimLock(ormCaller, lock, systemName, clock, lockRepo, targetId, logger);
        }
        else {
            logger.debug(`acquireLock warn=recently_started started=${lock.started}`);
            return null;
        }
    }
    else {
        return yield claimLock(ormCaller, lock, systemName, clock, lockRepo, targetId, logger);
    }
});
//# sourceMappingURL=lock.js.map