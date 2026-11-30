import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pivotFrames, playheads, rotation, runGroupExport, verticesAt } from "./group-helpers.js";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie, firstXs, stageLayerNames } from "./payload.js";

test("production export_lottie JSFL applies Graphic loop, play-once and single-frame firstFrame rules", async () => {
    const contents = Array.from({ length: 8 }, () => ["shape" as const]);

    const loop = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Loop",
                firstFrame: 2,
                loop: "loop",
                contents: contents.slice(0, 3),
            },
        ],
    });
    const playOnce = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "PlayOnce",
                firstFrame: 2,
                loop: "play once",
                contents: contents.slice(0, 3),
            },
        ],
    });
    const singleFrame = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "SingleFrame",
                firstFrame: 2,
                loop: "single frame",
                contents: contents.slice(0, 3),
            },
        ],
    });
    const longerThanParent = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [{ name: "Longer", firstFrame: 2, loop: "loop", contents }],
    });
    const afterExposureStart = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbolStartFrame: 2,
        symbols: [{ name: "Delayed", firstFrame: 0, loop: "loop", contents: contents.slice(0, 3) }],
    });
    const reverse = await runExportLottieJsfl({
        symbols: [{ name: "Reverse", loop: "reverse", contents: contents.slice(0, 3) }],
    });
    // A later range starts playback where the stage playhead would be, not at the instance firstFrame.
    const laterLoop = await runExportLottieJsfl({
        parentFrameCount: 6,
        startFrame: 3,
        endFrame: 5,
        symbols: [{ name: "LaterLoop", firstFrame: 1, loop: "loop", contents: contents.slice(0, 3) }],
    });
    const laterOnce = await runExportLottieJsfl({
        parentFrameCount: 6,
        startFrame: 3,
        endFrame: 5,
        symbols: [{ name: "LaterOnce", firstFrame: 1, loop: "play once", contents }],
    });
    const laterSingle = await runExportLottieJsfl({
        parentFrameCount: 6,
        startFrame: 3,
        endFrame: 5,
        symbols: [{ name: "LaterSingle", firstFrame: 1, loop: "single frame", contents: contents.slice(0, 3) }],
    });
    assert.equal(loop.error, undefined);
    assert.equal(playOnce.error, undefined);
    assert.equal(singleFrame.error, undefined);
    assert.equal(longerThanParent.error, undefined);
    assert.equal(afterExposureStart.error, undefined);
    assert.equal(reverse.error, undefined);
    assert.equal(laterLoop.error, undefined);
    assert.equal(laterOnce.error, undefined);
    assert.equal(laterSingle.error, undefined);
    // The exported animation starts at the range start: local frame (1 + 2) % 3 = 0 for the loop.
    assert.match(String(laterLoop.result), /^I\|0\|LaterLoop\|LaterLoop\|loop\|0\|/m);
    // Play once advances to 1 + 2 = 3, single frame ignores elapsed.
    assert.match(String(laterOnce.result), /^I\|0\|LaterOnce\|LaterOnce\|once\|3\|/m);
    assert.match(String(laterSingle.result), /^I\|0\|LaterSingle\|LaterSingle\|single\|1\|/m);
    // Playback and firstFrame travel on the instance row; the symbol keeps its whole local timeline.
    assert.match(String(loop.result), /^I\|0\|Loop\|Loop\|loop\|2\|/m);
    assert.match(String(loop.result), /^A\|Loop\|Loop\|3\|0\|0$/m);
    assert.match(String(playOnce.result), /^I\|0\|PlayOnce\|PlayOnce\|once\|2\|/m);
    assert.match(String(playOnce.result), /^A\|PlayOnce\|PlayOnce\|3\|0\|0$/m);
    assert.match(String(singleFrame.result), /^I\|0\|SingleFrame\|SingleFrame\|single\|2\|/m);
    assert.match(String(singleFrame.result), /^A\|SingleFrame\|SingleFrame\|3\|0\|0$/m);
    assert.match(String(longerThanParent.result), /^I\|0\|Longer\|Longer\|loop\|2\|/m);
    assert.match(String(longerThanParent.result), /^A\|Longer\|Longer\|8\|0\|0$/m);
    assert.deepEqual(firstXs(loop.result), [10, 20, 30], "the symbol definition carries every local frame");
    // A partially exposed instance is one row whose visible range clips the precomp layer.
    assert.match(String(afterExposureStart.result), /^I\|0\|Delayed\|Delayed\|loop\|0\|2\|5\|/m);
    assert.match(String(afterExposureStart.result), /^A\|Delayed\|Delayed\|3\|0\|0$/m);
    assert.equal(
        String(afterExposureStart.result)
            .split("\n")
            .filter((line) => line.startsWith("S|")).length,
        3,
        "only the symbol definition's local frames are extracted",
    );
    // A document without a copy reads the definition in place: entering the Library item would
    // mark the original modified (CODING_STANDARDS §16).
    assert.deepEqual(loop.editedItems, [], "extraction does not enter a Library item without a copy");
    assert.match(String(reverse.result), /D\|0\|Reverse\|symbol/);
    assert.doesNotMatch(String(reverse.result), /\nS\|/);
});

test("production export_lottie JSFL writes visible ranges for partially exposed Graphics", async () => {
    const contents = [["shape"], ["shape"], ["shape"]];
    const early = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [{ name: "Early", stageEndFrame: 2, contents }],
    });
    const oneFrame = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [{ name: "Flash", stageStartFrame: 2, stageEndFrame: 2, contents }],
    });
    const emptyFirst = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "EmptyFirst", contents: [[], ["shape"], ["shape"]] }],
    });
    const shared = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            { name: "Shared", contents: [["shape"]] },
            { name: "Shared", contents: [["shape"]] },
        ],
    });
    for (const result of [early, oneFrame, emptyFirst, shared]) {
        assert.equal(result.error, undefined);
    }
    // ip/op are scope-local: the instance is visible on frames 0-2 of the exported range.
    assert.match(String(early.result), /^I\|0\|Early\|Early\|loop\|0\|0\|3\|/m);
    assert.match(String(oneFrame.result), /^I\|0\|Flash\|Flash\|loop\|0\|2\|3\|/m);
    assert.equal(
        String(oneFrame.result)
            .split("\n")
            .filter((line) => line.startsWith("S|")).length,
        3,
    );
    // A symbol whose local first frame is empty still becomes one instance row and definition.
    assert.match(String(emptyFirst.result), /^I\|0\|EmptyFirst\|EmptyFirst\|loop\|0\|0\|3\|/m);
    assert.match(String(emptyFirst.result), /^A\|EmptyFirst\|EmptyFirst\|3\|0\|0$/m);
    assert.equal(
        String(emptyFirst.result)
            .split("\n")
            .filter((line) => line.startsWith("S|")).length,
        2,
    );
    // One definition, two instance rows on different sibling slots.
    assert.deepEqual(
        String(shared.result)
            .split("\n")
            .filter((line) => line.startsWith("I|"))
            .map((line) => line.split("|").slice(0, 3).join("|")),
        ["I|0|Shared", "I|1|Shared"],
    );
    assert.equal(
        String(shared.result)
            .split("\n")
            .filter((line) => line.startsWith("A|")).length,
        1,
    );
});

test("production export_lottie JSFL starts a swapped layer item as its own run on the same slot", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            { name: "First", stageLayer: 0, stageStartFrame: 0, stageEndFrame: 2, contents: [["shape"]] },
            { name: "Second", stageLayer: 0, stageStartFrame: 3, stageEndFrame: 4, contents: [["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // The two runs never share a frame, so both keep the layer's stacking index (sibling indexes
    // are stacking positions); one row and one definition each.
    assert.deepEqual(
        String(result)
            .split("\n")
            .filter((line) => line.startsWith("I|"))
            .map((line) => line.split("|").slice(0, 3).join("|")),
        ["I|0|First", "I|0|Second"],
    );
    assert.match(String(result), /^I\|0\|First\|First\|loop\|0\|0\|3\|/m);
    assert.match(String(result), /^I\|0\|Second\|Second\|loop\|0\|3\|5\|/m);
    assert.equal(
        String(result)
            .split("\n")
            .filter((line) => line.startsWith("A|")).length,
        2,
    );
});

test("production export_lottie JSFL keeps a swapped slot off another layer's contour", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            { name: "First", stageLayer: 0, stageStartFrame: 0, stageEndFrame: 2, contents: [["shape"]] },
            { name: "Second", stageLayer: 0, stageStartFrame: 3, stageEndFrame: 4, contents: [["shape"]] },
            // A sheared matrix keeps this symbol flattened into a contour on layer 1's slot.
            {
                name: "Baked",
                stageLayer: 1,
                contents: [["shape"]],
                matrix: { a: 1, b: 0, c: 0.5, d: 1, tx: 0, ty: 0 },
            },
        ],
    });
    assert.equal(error, undefined);
    const stageRows = String(result)
        .split("\n")
        .slice(
            0,
            String(result)
                .split("\n")
                .findIndex((line) => line.startsWith("A|")),
        );
    const contourSlots = new Set(stageRows.filter((line) => line.startsWith("S|")).map((line) => line.split("|")[2]));
    const instanceRows = stageRows.filter((line) => line.startsWith("I|"));
    assert.equal(instanceRows.length, 2);
    for (const row of instanceRows) {
        assert.ok(!contourSlots.has(row.split("|")[1]), `instance row shares a contour slot: ${row}`);
    }
    const root = await mkdtemp(join(tmpdir(), "lottie-swap-slot-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(result));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        // Both swapped items keep their stacking index above layer 1's contour, which stays last.
        assert.deepEqual(
            animation.layers.map(({ nm }: { nm: string }) => nm),
            ["First", "Second", "Rectangle"],
        );
        assert.deepEqual(
            animation.layers.slice(0, 2).map(({ ip, op }: { ip: number; op: number }) => [ip, op]),
            [
                [0, 3],
                [3, 5],
            ],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("production export_lottie JSFL reserves a partially exposed layer's sibling slot", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            { name: "Late", stageStartFrame: 2, stageEndFrame: 4, contents: [["shape"]] },
            // A sheared matrix keeps this symbol flattened into a contour on every frame.
            { name: "Baked", contents: [["shape"]], matrix: { a: 1, b: 0, c: 0.5, d: 1, tx: 0, ty: 0 } },
        ],
    });
    assert.equal(error, undefined);
    // Frames 0-1 reserve the late layer's slot, so the baked contour keeps one sibling index
    // instead of moving onto the instance row's index.
    const stageRows = String(result)
        .split("\n")
        .slice(
            0,
            String(result)
                .split("\n")
                .findIndex((line) => line.startsWith("A|")),
        );
    assert.deepEqual(
        stageRows.filter((line) => line.startsWith("S|")).map((line) => line.split("|")[2]),
        ["1", "1", "1", "1", "1"],
    );
    assert.match(String(result), /^I\|0\|Late\|Late\|loop\|0\|2\|5\|/m);
});

test("production export_lottie JSFL bakes a layer that swaps its instance for a raw shape", async () => {
    /**
     * Exports the mixed layer and converts the rows.
     * @param shapeFrames Frames where the layer slot holds a raw shape.
     * @returns JSFL rows, conversion result and error.
     */
    const mixed = async (shapeFrames: number[]) => {
        const run = await runExportLottieJsfl({
            parentFrameCount: 5,
            symbols: [{ name: "Mixed", shapeFrames, contents: [["shape"]] }],
        });
        const root = await mkdtemp(join(tmpdir(), "lottie-mixed-layer-"));
        const outputDir = join(root, "out");
        try {
            const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(run.result));
            return { run, called, outputDir, root };
        } catch (error) {
            await rm(root, { recursive: true, force: true });
            throw error;
        }
    };
    for (const shapeFrames of [
        [3, 4],
        [0, 1],
    ]) {
        const { run, called, outputDir, root } = await mixed(shapeFrames);
        try {
            assert.equal(run.error, undefined);
            // A layer that also holds a raw shape keeps its contour slot, so the whole layer bakes
            // instead of writing an instance row on the shape's index.
            assert.doesNotMatch(String(run.result), /^I\|/m, `mixed layer ${shapeFrames} kept an instance row`);
            assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
            const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
            assert.ok(animation.layers.length > 0);
        } finally {
            await rm(root, { recursive: true, force: true });
            await rm(called.directory, { recursive: true, force: true });
        }
    }
});

test("production export_lottie JSFL restarts a Graphic run at each keyframe", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 8,
        symbols: [{ name: "Loop", contents: [["a"], ["b"], ["c"]], keyframes: [6] }],
    });
    assert.equal(error, undefined);
    // Animate restarts a Graphic from its firstFrame on a new keyframe, so the same pose at frame 6
    // is a second run whose playhead starts over instead of continuing the first run.
    assert.deepEqual(
        String(result)
            .split("\n")
            .filter((line) => line.startsWith("I|"))
            .map((line) => line.split("|").slice(0, 2).concat(line.split("|").slice(5, 8)).join("|")),
        ["I|0|0|0|6", "I|0|0|6|8"],
    );
});

test("production export_lottie JSFL keeps a moved MovieClip's playback advancing", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 8,
        symbols: [{ name: "Move", itemType: "movie clip", contents: [["a"], ["b"], ["c"]], keyframes: [4] }],
        // A keyframe that only moves the same instance must not restart its published playback.
        stageMatrices: {
            "4": { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 0 },
            "5": { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 0 },
            "6": { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 0 },
            "7": { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 0 },
        },
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^I\|0\|Move\|Move\|movieclip\|0\|0\|4\|.*\|100\|0,1,2,0$/m);
    // The moved run continues from the item's continuous exposure instead of restarting at 0.
    assert.match(String(result), /^I\|0\|Move\|Move\|movieclip\|1\|4\|8\|.*\|100\|1,2,0,1$/m);
});

test("production export_lottie JSFL advances a partial run's playback from its keyframe start", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 7,
        // The range starts three frames into the exposure's keyframe, so its Graphic playhead is
        // already at local frame 3 and the visible range is range-relative.
        startFrame: 4,
        symbols: [{ name: "Advanced", stageStartFrame: 0, stageEndFrame: 6, contents: [["a"], ["b"], ["c"], ["d"]] }],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^I\|0\|Advanced\|Advanced\|loop\|3\|0\|4\|/m);
});

test("production export_lottie JSFL keeps an ineligible partially exposed Graphic flattened", async () => {
    const sheared = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Sheared",
                stageStartFrame: 2,
                stageEndFrame: 4,
                contents: [["shape"], ["shape"], ["shape"]],
                matrix: { a: 1, b: 0, c: 0.5, d: 1, tx: 0, ty: 0 },
            },
        ],
    });
    assert.equal(sheared.error, undefined);
    assert.doesNotMatch(String(sheared.result), /^I\|/m);
    assert.deepEqual(firstXs(sheared.result), [20, 30, 40]);
});

// Canonical Instance run / Slot cases (ticket instance-run-test-seam/01). A case declares harness
// input and the expected I rows; the builder runs the production JSFL in the VM (which also decodes
// the payload through `convert`, so a slot or kind collision fails here) and reads the wire rows.
type RunOptions = Parameters<typeof runGroupExport>[0];

/**
 * Lists a payload's I rows as `slot|item|playback|firstFrame|visibleStart|visibleEnd`.
 * @param payload Raw JSFL result.
 * @returns One string per instance row, in row order.
 */
const instanceRows = (payload: unknown) =>
    String(payload)
        .split("\n")
        .filter((line) => line.startsWith("I|"))
        .map((line) => {
            const fields = line.split("|");
            return [fields[1], fields[2], fields[4], fields[5], fields[6], fields[7]].join("|");
        });

/**
 * Runs one declared case and compares its I rows.
 * @param options Harness input.
 * @param expected Expected `slot|item|playback|firstFrame|start|end` rows.
 * @returns The run, for extra assertions.
 */
async function expectRuns(options: RunOptions, expected: string[]) {
    const run = await runGroupExport(options);
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(instanceRows(run.result), expected, String(run.result));
    return run;
}

const identity = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

test("Instance run (a): an item swap on one layer starts its own run on the same slot", async () => {
    await expectRuns(
        {
            parentFrameCount: 5,
            symbols: [
                { name: "First", itemType: "movie clip", stageLayer: 0, stageEndFrame: 2, contents: [["shape"]] },
                { name: "Second", itemType: "movie clip", stageLayer: 0, stageStartFrame: 3, contents: [["shape"]] },
            ],
        },
        // A MovieClip keeps one run across keyframes, so only the item change splits it here.
        ["0|First|movieclip|0|0|3", "0|Second|movieclip|0|3|5"],
    );
});

test("Instance run (b): a partially exposed layer reserves its slot for the layer above and below", async () => {
    await expectRuns(
        {
            parentFrameCount: 5,
            symbols: [
                { name: "Late", stageStartFrame: 2, stageEndFrame: 4, contents: [["shape"]] },
                { name: "Full", contents: [["shape"]] },
            ],
        },
        ["1|Full|loop|0|0|5", "0|Late|loop|0|2|5"],
    );
});

test("Instance run (c): a Graphic restarts its run and playhead at each keyframe", async () => {
    await expectRuns(
        { parentFrameCount: 8, symbols: [{ name: "Loop", contents: [["a"], ["b"], ["c"]], keyframes: [6] }] },
        ["0|Loop|loop|0|0|6", "0|Loop|loop|0|6|8"],
    );
});

test("Instance run (d): a moved MovieClip continues its playhead across the keyframe", async () => {
    await expectRuns(
        {
            parentFrameCount: 8,
            symbols: [{ name: "Move", itemType: "movie clip", contents: [["a"], ["b"], ["c"]], keyframes: [4] }],
            stageMatrices: Object.fromEntries([4, 5, 6, 7].map((frame) => [String(frame), { ...identity, tx: 50 }])),
        },
        ["0|Move|movieclip|0|0|4", "0|Move|movieclip|1|4|8"],
    );
});

test("Instance run (e): a matrix drift under 1e-6 per frame never gives two rows one frame", async () => {
    // tx 0 / 7.5e-7 / 1.5e-6: neighbours agree within 1e-6 but the ends do not. sameInstance is not
    // transitive, so a run must be compared frame to frame (it used to compare with the run's start
    // and produced the overlapping rows [0,2) and [1,3)).
    const tx = [0, 7.5e-7, 1.5e-6];
    await expectRuns(
        {
            parentFrameCount: 3,
            symbols: [{ name: "Drift", itemType: "movie clip", contents: [["a"], ["b"], ["c"]] }],
            stageMatrices: Object.fromEntries(tx.map((value, frame) => [String(frame), { ...identity, tx: value }])),
        },
        ["0|Drift|movieclip|0|0|3"],
    );
    // A real step past the tolerance still splits.
    await expectRuns(
        {
            parentFrameCount: 3,
            symbols: [{ name: "Drift", itemType: "movie clip", contents: [["a"], ["b"], ["c"]] }],
            stageMatrices: Object.fromEntries(
                [0, 0, 0.00001].map((value, frame) => [String(frame), { ...identity, tx: value }]),
            ),
        },
        ["0|Drift|movieclip|0|0|2", "0|Drift|movieclip|2|2|3"],
    );
});

test("Instance run (f): the grouped path writes the same I rows as the ungrouped path", async () => {
    // A span whose poses never move still admits the layer to the group path; its rows must match
    // the plain run of the same input apart from the per-keyframe split a Graphic tween adds.
    const symbols = [{ name: "Same", itemType: "movie clip", contents: [["a"], ["b"], ["c"]] }];
    const plain = await expectRuns({ parentFrameCount: 4, symbols }, ["0|Same|movieclip|0|0|4"]);
    const grouped = await expectRuns(
        {
            parentFrameCount: 4,
            symbols,
            tweenSpan: { start: 0, end: 3, ease: 0, matrices: Array.from({ length: 4 }, () => rotation(0, 10, 0)) },
        },
        ["0|Same|movieclip|0|0|4"],
    );
    assert.deepEqual(instanceRows(grouped.result), instanceRows(plain.result));
});

test("Instance run: after a slot drift retry no cached run leaks and a second run gives the same rows", async () => {
    // The grouped layer cancels with slot drift and is retried baked; its probe/run caches belong to
    // the discarded attempt, so no I or G row of it may survive, and the output is reproducible.
    const frames = pivotFrames(11, 15);
    const parked = { ...frames[3], tx: frames[3].tx + 40 };
    const options: RunOptions = {
        symbols: [
            { name: "CoverA", stageLayer: 0 },
            { name: "Move", stageLayer: 1 },
            { name: "CoverB", stageLayer: 0, stageStartFrame: 3 },
        ],
        parentFrameCount: 11,
        tweenSpan: { layer: 1, start: 3, end: 10, ease: 0, matrices: frames.slice(3, 11) },
        stageMatrices: { 0: parked, 1: parked, 2: parked },
    };
    const first = await runGroupExport(options);
    const second = await runGroupExport(options);
    assert.equal(first.error, undefined, String(first.error));
    const rows = String(first.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.ok(!instanceRows(first.result).some((row) => row.split("|")[1] === "Move"), rows.join(";"));
    assert.equal(String(first.result), String(second.result));
});

test("Instance run: a hold's elapsed playhead survives a range that starts inside it (moved from group-nested)", async () => {
    const run = await expectRuns(
        {
            symbols: [{ name: "Inner", contents: [["shape"], ["shape"], ["shape"]] }],
            parentFrameCount: 5,
            tweenSpan: { start: 2, end: 4, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
            startFrame: 2,
            endFrame: 5,
        },
        ["0|Inner|loop|1|0|1", "0|Inner|loop|0|1|3", "0|Inner|loop|0|3|4"],
    );
    // The range starts one frame into the hold keyframe at frame 0, so that run already advanced to
    // inner frame 1; the span then restarts at its own firstFrame.
    assert.deepEqual(playheads(run.result, 4), [1, 0, 1, 0], String(run.result));
});

test("Instance run: every run of one layer keeps its slot so a later layer stays on the next one (moved from group-nested)", async () => {
    const run = await expectRuns(
        {
            symbols: [
                { name: "Inner", contents: [["shape"], ["shape"], ["shape"]] },
                { name: "Other", contents: [["shape"]] },
            ],
            parentFrameCount: 4,
            tweenSpan: { start: 1, end: 3, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
        },
        ["0|Inner|loop|0|0|1", "0|Inner|loop|0|1|3", "0|Inner|loop|0|3|4", "1|Other|loop|0|0|4"],
    );
    assert.deepEqual(stageLayerNames(run.result), ["Inner", "Inner", "Inner", "Other"], String(run.result));
});

test("production export_lottie JSFL clamps a Graphic firstFrame past the symbol in both paths", async () => {
    const contents = Array.from({ length: 4 }, () => ["shape" as const]);
    for (const firstFrame of [6, 3]) {
        const row = await runExportLottieJsfl({
            parentFrameCount: 4,
            symbols: [{ name: "G", firstFrame, loop: "loop", contents }],
        });
        assert.equal(row.error, undefined, String(row.error));
        // Row-side non-regression guard: this path already clamped before the shared resolver; the
        // assertion keeps the instance row agreeing with the flattened path after that refactor.
        assert.deepEqual(playheads(row.result, 4), [3, 0, 1, 2], String(row.result));
        const flat = await runExportLottieJsfl({
            parentFrameCount: 4,
            // A sheared matrix keeps the Graphic on the flattened shape path.
            symbols: [
                { name: "G", firstFrame, loop: "loop", contents, matrix: { a: 1, b: 0.1, c: 0, d: 1, tx: 0, ty: 0 } },
            ],
        });
        assert.equal(flat.error, undefined, String(flat.error));
        const firstXs = [0, 1, 2, 3].map((frame) => verticesAt(flat.result, frame)?.[0][0]);
        assert.deepEqual(firstXs, [40, 10, 20, 30], `${firstFrame}: ${String(flat.result)}`);
    }
});
