import { ZillaClock } from "zilla-util";
import { MobilettoOrmObject } from "mobiletto-orm";
import { SourceAssetType } from "yuebing-model";
import { YbScanConfig } from "./config.js";
export declare class YbAnalyzer {
    readonly config: YbScanConfig;
    readonly caller: MobilettoOrmObject;
    readonly clock: ZillaClock;
    readonly analyzerPollInterval: number;
    readonly uploadPollInterval: number;
    readonly uploadTimeout: number;
    timeout: number | object | null;
    running: boolean;
    paused: boolean;
    stopping: boolean;
    constructor(config: YbScanConfig);
    start(): void;
    stop(): void;
    downloadAndProcess(asset: SourceAssetType): Promise<boolean>;
}
