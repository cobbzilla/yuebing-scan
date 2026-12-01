import { ZillaClock } from "zilla-util";
import { ProfileJobType, SourceAssetType, UploadJobType } from "yuebing-model";
import { ApplyProfileResponse, ParsedProfile } from "yuebing-media";
import { MobilettoLogger } from "mobiletto-common";
import { MobilettoOrmObject, MobilettoOrmRepository } from "mobiletto-orm";
export declare const prepareOutputDir: (assetDir: string, downloaded: string, profile: ParsedProfile) => string;
export declare const profileJobName: (sourceAsset: SourceAssetType, profile: ParsedProfile) => string;
export type TransformerDaemonType = {
    config: {
        logger: MobilettoLogger;
        uploadJobRepo: () => MobilettoOrmRepository<UploadJobType, MobilettoOrmObject>;
    };
    caller: MobilettoOrmObject;
    clock: ZillaClock;
    stopping: boolean;
    uploadPollInterval: number;
    uploadTimeout: number;
};
export type TransformResult = {
    outDir: string;
    response: ApplyProfileResponse;
    job: ProfileJobType;
};
export declare const DEFAULT_UPLOAD_TIMEOUT: number;
export declare const transferTimeout: (size: number, bandwidth?: number, minTimeout?: number, maxTimeout?: number) => number;
