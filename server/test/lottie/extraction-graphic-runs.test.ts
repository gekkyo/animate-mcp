import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie, firstXs } from "./payload.js";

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
