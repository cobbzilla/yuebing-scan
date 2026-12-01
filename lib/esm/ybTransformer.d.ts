import { ZillaClock } from "zilla-util";
import { MobilettoOrmObject } from "mobiletto-orm";
import { YbScanConfig } from "./config.js";
export declare class YbTransformer {
    readonly config: YbScanConfig;
    readonly caller: MobilettoOrmObject;
    readonly clock: ZillaClock;
    readonly removeLocalFiles: boolean;
    readonly transformerPollInterval: number;
    readonly uploadPollInterval: number;
    readonly uploadTimeout: number;
    timeout: number | object | null;
    running: boolean;
    stopping: boolean;
    constructor(config: YbScanConfig);
    start(): void;
    stop(): void;
}
