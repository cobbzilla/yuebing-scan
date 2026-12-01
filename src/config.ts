import { ZillaClock } from "zilla-util";
import { MobilettoLogger } from "mobiletto-common";
import { MobilettoOrmObject, MobilettoOrmRepository } from "mobiletto-orm";
import {
    SourceAssetType,
    LibraryScanType,
    LibraryType,
    LocalConfigType,
    MediaType,
    MediaProfileType,
    SourceScanType,
    SourceType,
    DestinationType,
    ProfileJobType,
    UploadJobType,
} from "yuebing-model";
import { MobilettoConnection } from "mobiletto-base";

export type YbScanConfig = {
    systemName: string;
    logger: MobilettoLogger;
    /** caller passed to every mobiletto-orm repository call (and to the storage scanner).
     * Defaults to mobiletto-orm's anonymous caller; pass a system account to attribute writes. */
    caller?: MobilettoOrmObject;
    localConfigRepo: () => MobilettoOrmRepository<LocalConfigType, MobilettoOrmObject>;
    mediaRepo: () => MobilettoOrmRepository<MediaType, MobilettoOrmObject>;
    mediaProfileRepo: () => MobilettoOrmRepository<MediaProfileType, MobilettoOrmObject>;
    libraryRepo: () => MobilettoOrmRepository<LibraryType, MobilettoOrmObject>;
    libraryScanRepo: () => MobilettoOrmRepository<LibraryScanType, MobilettoOrmObject>;
    sourceScanRepo: () => MobilettoOrmRepository<SourceScanType, MobilettoOrmObject>;
    sourceRepo: () => MobilettoOrmRepository<SourceType, MobilettoOrmObject>;
    destinationRepo: () => MobilettoOrmRepository<DestinationType, MobilettoOrmObject>;
    sourceAssetRepo: () => MobilettoOrmRepository<SourceAssetType, MobilettoOrmObject>;
    profileJobRepo: () => MobilettoOrmRepository<ProfileJobType, MobilettoOrmObject>;
    uploadJobRepo: () => MobilettoOrmRepository<UploadJobType, MobilettoOrmObject>;
    connectSource: (name: string) => Promise<MobilettoConnection>;
    downloadDir: string;
    assetDir: string;
    clock?: ZillaClock;
    scanPollInterval?: number;
    analyzerPollInterval?: number;
    transformerPollInterval?: number;
    uploaderPollInterval?: number;
    /** how long scanSource waits for a storage scan to complete before giving up (default 24h) */
    scanTimeout?: number;
    /** how long uploadFiles waits for the upload jobs it created to finish (default 4h) */
    uploadTimeout?: number;
    runScanner?: boolean;
    runAnalyzer?: boolean;
    runTransformer?: boolean;
    runUploader?: boolean;
    /** when false, the YbScanner constructor does not auto-start the daemons; call start() yourself */
    autoStart?: boolean;
    removeLocalFiles?: boolean;
};
