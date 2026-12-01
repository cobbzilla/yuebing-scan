import { ZillaClock } from "zilla-util";
import { MobilettoOrmObject, MobilettoOrmRepository, MobilettoOrmTypeDef } from "mobiletto-orm";
import { MobilettoLogger } from "mobiletto-common";
export type MobilettoLockType = MobilettoOrmObject & {
    owner?: string;
    status?: string;
    started?: number;
    finished?: number;
};
/**
 * Claim-or-create the row identified by targetId as a lock.
 * Returns the claimed row, or null when the lock is held by someone else.
 *
 * Note: a lock whose `finished` field is set is never re-acquired — a finished
 * job/asset is done and will not be re-processed. Re-processing requires deleting
 * or resetting the row (this is by design; see REVIEW.md SC8).
 */
export declare const acquireLock: <LOCK extends MobilettoLockType>(systemName: string, clock: ZillaClock, logger: MobilettoLogger, lockRepo: MobilettoOrmRepository<LOCK, MobilettoOrmObject>, targetId: string, targetType: MobilettoOrmTypeDef, lockTimeout: number, caller?: MobilettoOrmObject) => Promise<LOCK | null>;
