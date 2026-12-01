import { before, after, describe, it } from "mocha";
import { expect } from "chai";
import {
    allObjects,
    waitForNonemptyQuery,
    newTest,
    ANALYSIS_PROFILE_NAME,
    cleanupTest,
    TEST_CALLER,
} from "../setup.js";
import { setupFailingTransformObjects, XFORM_FAIL_PROFILE_NAME } from "../test-helper.js";

let test;

before(async () => {
    test = await newTest(async (test) => {
        await setupFailingTransformObjects(test);
        test.scanConfig.removeLocalFiles = false;
    });
});

// This spec runs in its own mocha process (test/isolated/): the repo typedefs are shared
// module singletons, so each repositoryFactory() re-binds their ref-resolver registry and
// the LAST suite's stores win cross-suite ref resolution. The alwaysFails profile row only
// exists in this suite's store, so its profileJob ref would spuriously fail (refNotFound)
// when other suites run in the same process.
//
// REVIEW.md SC2: a transform job that fails permanently (its external command always
// exits non-zero) must not hang the analyzer -- the sourceAsset still finishes once
// analysis is done and the transform jobs are queued; the failing job itself stays
// unfinished (held by its lock until expiry).
describe("failing transform test", async () => {
    it("analyzer finishes the asset even when a transform job fails permanently", async () => {
        // wait for scanner to create sourceAsset
        const scanned = await waitForNonemptyQuery(() => allObjects(test.sourceAssetRepo.findAll(TEST_CALLER)));
        expect(scanned[0].name).eq(test.assetName);

        // the asset must reach finished -- the analyzer must NOT hang on the failing transform
        const finishedAssets = await waitForNonemptyQuery(
            () => allObjects(test.sourceAssetRepo.findAll(TEST_CALLER)),
            (a) => a.status === "finished",
            1000 * 60,
        );
        expect(finishedAssets).is.not.null;
        expect(finishedAssets[0].name).eq(test.assetName);

        // analysis succeeded
        const analyzed = await allObjects(
            test.profileJobRepo.safeFindBy(TEST_CALLER, "asset", test.assetName, {
                predicate: (a) => a.profile === ANALYSIS_PROFILE_NAME,
            }),
        );
        expect(analyzed[0].status).eq("finished");

        // the failing transform job was claimed (started) but can never finish
        const failJobs = await waitForNonemptyQuery(
            () =>
                allObjects(
                    test.profileJobRepo.safeFindBy(TEST_CALLER, "asset", test.assetName, {
                        predicate: (a) => a.profile === XFORM_FAIL_PROFILE_NAME,
                    }),
                ),
            (a) => a.status === "started",
        );
        expect(failJobs).is.not.null;
        expect(failJobs[0].status).eq("started");
        expect(failJobs[0].finished).to.satisfy((f) => f === undefined || f === null);
    });
});

after((done) => cleanupTest(test, done));
