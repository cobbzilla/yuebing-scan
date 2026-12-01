import {
    OP_ALWAYS_FAIL,
    OP_SPLIT_WORDS_INTO_FILES,
    OP_UPCASE,
    TEST_CALLER,
    TEST_OPS,
    textMediaPlugin,
} from "./setup.js";
import { updateMediaProfile } from "yuebing-media";

export const XFORM_UPCASE_PROFILE_NAME = "toUpperCase";
export const XFORM_SPLIT_PROFILE_NAME = "splitWords";
export const XFORM_FAIL_PROFILE_NAME = "alwaysFails";

export const setupTransformObjects = async (test) => {
    const cfg = test.scanConfig;
    cfg.runAnalyzer = true;
    cfg.runTransformer = true;
    TEST_OPS[OP_UPCASE] = {
        name: OP_UPCASE,
        media: "textMedia",
        command: `${test.testDir}/upcase.sh`,
        minFileSize: 10,
    };
    const upcaseProfile = {
        name: XFORM_UPCASE_PROFILE_NAME,
        operation: OP_UPCASE,
        ext: "txt",
        contentType: "text/plain",
    };
    await updateMediaProfile(textMediaPlugin, upcaseProfile, test.mediaProfileRepo, TEST_CALLER);
};

export const setupFailingTransformObjects = async (test) => {
    const cfg = test.scanConfig;
    cfg.runAnalyzer = true;
    cfg.runTransformer = true;
    TEST_OPS[OP_ALWAYS_FAIL] = {
        name: OP_ALWAYS_FAIL,
        media: "textMedia",
        command: `${test.testDir}/fail.sh`,
        minFileSize: 0,
    };
    const failProfile = {
        name: XFORM_FAIL_PROFILE_NAME,
        operation: OP_ALWAYS_FAIL,
        ext: "txt",
        contentType: "text/plain",
    };
    await updateMediaProfile(textMediaPlugin, failProfile, test.mediaProfileRepo, TEST_CALLER);
};

export const setupUploadObjects = async (test) => {
    const cfg = test.scanConfig;
    cfg.runAnalyzer = true;
    cfg.runTransformer = true;
    TEST_OPS[OP_SPLIT_WORDS_INTO_FILES] = {
        name: OP_SPLIT_WORDS_INTO_FILES,
        media: "textMedia",
        command: `${test.testDir}/split-words-into-files.sh`,
        minFileSize: 1,
    };
    const splitProfile = {
        name: XFORM_SPLIT_PROFILE_NAME,
        operation: OP_SPLIT_WORDS_INTO_FILES,
        ext: "txt",
        contentType: "text/plain",
        additionalAssets: ["^summary\\.md$"],
    };
    const parsed = await updateMediaProfile(textMediaPlugin, splitProfile, test.mediaProfileRepo, TEST_CALLER);
    console.log(`parsed=${JSON.stringify(parsed, null, 2)}`);
    return parsed;
};
