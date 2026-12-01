import { ZillaClock } from "zilla-util";
import { anonymousCaller, MobilettoOrmObject, MobilettoOrmRepository, MobilettoOrmTypeDef } from "mobiletto-orm";
import { MobilettoLogger } from "mobiletto-common";

export type MobilettoLockType = MobilettoOrmObject & {
    owner?: string;
    status?: string;
    started?: number;
    finished?: number;
};

const claimLock = async <LOCK extends MobilettoLockType>(
    caller: MobilettoOrmObject,
    lock: LOCK,
    systemName: string,
    clock: ZillaClock,
    lockRepo: MobilettoOrmRepository<LOCK, MobilettoOrmObject>,
    targetId: string,
    logger: MobilettoLogger,
): Promise<LOCK | null> => {
    const startedAt = clock.now();
    const update = Object.assign({}, lock, {
        owner: systemName,
        status: "started",
        started: startedAt,
    });
    logger.info(`claimLock: updating LOCK: ${JSON.stringify(lock)}`);
    try {
        const updated = await lockRepo.update(caller, update);
        const verified = await lockRepo.safeFindById(caller, targetId);
        if (verified?.owner === systemName && verified?.status === "started" && verified?.started === startedAt) {
            return verified;
        } else {
            logger.error(
                `acquireLock error=update_lock updated=${updated._meta?.version} verified=${verified?._meta?.version}`,
            );
            return null;
        }
    } catch (e) {
        // a lost race (another node updated the lock first) surfaces as a sync/version error;
        // losing the race just means we did not get the lock
        logger.info(`claimLock: lost race for targetId=${targetId}: ${e}`);
        return null;
    }
};

/**
 * Claim-or-create the row identified by targetId as a lock.
 * Returns the claimed row, or null when the lock is held by someone else.
 *
 * Note: a lock whose `finished` field is set is never re-acquired — a finished
 * job/asset is done and will not be re-processed. Re-processing requires deleting
 * or resetting the row (this is by design; see REVIEW.md SC8).
 */
export const acquireLock = async <LOCK extends MobilettoLockType>(
    systemName: string,
    clock: ZillaClock,
    logger: MobilettoLogger,
    lockRepo: MobilettoOrmRepository<LOCK, MobilettoOrmObject>,
    targetId: string,
    targetType: MobilettoOrmTypeDef,
    lockTimeout: number,
    caller?: MobilettoOrmObject,
): Promise<LOCK | null> => {
    if (!targetType.primary) {
        throw new Error(`acquireLock: cannot lock on type that has no 'primary' field: ${targetType.typeName}`);
    }
    const ormCaller: MobilettoOrmObject = caller ? caller : anonymousCaller();
    const lock: LOCK | null = await lockRepo.safeFindById(ormCaller, targetId);
    if (!lock) {
        const toCreate: MobilettoLockType = {
            owner: systemName,
            status: "started",
            started: clock.now(),
        };
        toCreate[targetType.primary] = targetId;
        logger.info(`acquireLock: creating LOCK<${targetType.typeName}>: ${JSON.stringify(toCreate)}`);
        try {
            const created = await lockRepo.create(ormCaller, toCreate as LOCK);
            const found = await lockRepo.safeFindById(ormCaller, targetId);
            if (found?.owner === systemName) {
                return found;
            } else {
                logger.error(
                    `acquireLock found.owner=${found?.owner} expected_owner=${systemName} error=create_lock created=${created._meta?.version} found=${found?._meta?.version}`,
                );
                return null;
            }
        } catch (e) {
            // lost a create race: another node created the lock row first
            logger.info(`acquireLock: lost create race for targetId=${targetId}: ${e}`);
            return null;
        }
    } else if (lock.finished) {
        logger.debug(`acquireLock warn=recently_finished finished=${lock.finished}`);
        return null;
    } else if (lock.started) {
        if (clock.now() - lock.started > lockTimeout) {
            return await claimLock(ormCaller, lock, systemName, clock, lockRepo, targetId, logger);
        } else {
            logger.debug(`acquireLock warn=recently_started started=${lock.started}`);
            return null;
        }
    } else {
        return await claimLock(ormCaller, lock, systemName, clock, lockRepo, targetId, logger);
    }
};
