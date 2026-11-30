import assert from "node:assert/strict";
import { test } from "node:test";
import { rotation, runGroupExport } from "./group-helpers.js";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie } from "./payload.js";

/** Motion XML whose Depth channel animates, so the span's channels are unsupported. */
const UNSUPPORTED_MOTION_XML =
    '<AnimationCore TimeScale="24000" Version="1"><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5"/><PropertyContainer id="Basic_Motion"><Property id="Motion_X"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Depth"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/><Keyframe anchor="0,50" next="0,0" previous="0,0" roving="0" timevalue="10000"/></Property></PropertyContainer></AnimationCore>';

/** Reads the fixture's dirty state through the optional Animate API.
 * @param run Harness run result.
 * @returns Whether the original document is marked modified.
 */
function originalModified(run: Awaited<ReturnType<typeof runGroupExport>>): boolean {
    const isModified = run.originalDoc.isModified;
    assert.ok(isModified, "the fixture document reports its dirty state");
    return isModified();
}

// Animate marks a document modified when an export selects frames or enters a Library item, so a
// saved clean document must be read on the disposable copy (CODING_STANDARDS §16).

test("Lottie export leaves a saved shape document unmodified and takes no copy", async () => {
    const run = await runGroupExport({});
    assert.equal(run.error, undefined);
    assert.equal(originalModified(run), false);
    assert.deepEqual(run.copyEvents, []);
    assert.deepEqual(run.timeline.getSelectedFrames(), [0, 0, 1]);
});

test("Lottie export leaves a saved static-Graphic document unmodified", async () => {
    const run = await runGroupExport({ symbols: [{ name: "Static" }] });
    assert.equal(run.error, undefined);
    assert.equal(originalModified(run), false);
    assert.deepEqual(run.editedItems, []);
    assert.deepEqual(run.copyEvents, []);
});

test("Lottie export samples a stage Motion span on the copy and leaves the original unmodified", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined);
    assert.equal(originalModified(run), false);
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        run.copyEvents.join(","),
    );
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("close:")),
        run.copyEvents.join(","),
    );
});

test("Lottie export fails when the original becomes modified during the export", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
        closeDirtiesOriginal: true,
    });
    assert.match(String(run.error), /changed the original document state/);
});

test("Lottie export samples a symbol Motion span without a Classic span on the copy", async () => {
    const run = await runGroupExport({
        symbols: [
            {
                name: "Inner",
                contents: [["nested:InnerBox"], ["nested:InnerBox"], ["nested:InnerBox"]],
                innerMotion: true,
                innerMatrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
            },
            { name: "InnerBox", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined);
    assert.equal(originalModified(run), false);
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        run.copyEvents.join(","),
    );
    assert.ok(run.editedItems.includes("Inner"), run.editedItems.join(","));
});

test("Lottie export refuses unsaved edits on a saved Motion-only document", async () => {
    const run = await runGroupExport({
        isModified: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.notEqual(run.error, undefined, String(run.error));
    assert.match(String(run.error), /Motion span and unsaved edits.*save and run again/i);
    assert.equal(run.result, undefined);
    assert.deepEqual(run.copyEvents, []);
    const isModified = run.originalDoc.isModified;
    assert.ok(isModified, "the fixture document reports its dirty state");
    assert.equal(isModified(), true);
});

test("Lottie export samples the second entered Library Motion item at its own mid-span pose", async () => {
    const run = await runGroupExport({
        symbols: [
            {
                name: "First",
                contents: [["nested:BoxA"], ["nested:BoxA"], ["nested:BoxA"]],
                innerMotion: true,
                innerMatrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
            },
            {
                name: "Second",
                contents: [["nested:BoxB"], ["nested:BoxB"], ["nested:BoxB"]],
                innerMotion: true,
                innerMatrices: [rotation(0, 50, 0), rotation(0, 150, 0), rotation(0, 250, 0)],
            },
            { name: "BoxA", onStage: false, contents: [["shape"]] },
            { name: "BoxB", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(run.editedItems.includes("Second"), run.editedItems.join(","));
    const rows = String(run.result).split("\n");
    // Each entry keeps its own timeline: the second item's mid-span frame reads its own matrices
    // (160 at frame 1) instead of the first item's (120) that a shared first timeline would give.
    assert.ok(rows.includes("S|1|0|Inner|#123456|1|120,20;180,20;180,80;120,80||||||0"), rows.join(";"));
    assert.ok(rows.includes("S|1|0|Inner|#123456|1|160,20;220,20;220,80;160,80||||||0"), rows.join(";"));
    assert.ok(rows.includes("S|2|0|Inner|#123456|1|260,20;320,20;320,80;260,80||||||0"), rows.join(";"));
});

test("Lottie export reports copy-required for a never-saved Motion document", async () => {
    // `runExportLottieJsfl` skips the decoder, which requires a saved path.
    const run = await runExportLottieJsfl({
        allowUnsaved: true,
        pathURI: "",
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined);
    assert.deepEqual(run.copyEvents, []);
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween|copy-required`), rows.join(";"));
    }
});

test("Lottie export takes the copy for a Motion span that starts inside the exported range", async () => {
    const run = await runGroupExport({
        startFrame: 1,
        endFrame: 5,
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 2,
            end: 4,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined);
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        run.copyEvents.join(","),
    );
    const rows = String(run.result).split("\n");
    for (const frame of [2, 3, 4]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
});

test("Lottie export takes no copy when the only Motion span is outside the exported range", async () => {
    const run = await runGroupExport({
        startFrame: 4,
        endFrame: 6,
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined);
    assert.deepEqual(run.copyEvents, []);
    assert.ok(!String(run.result).includes("copy-required"), String(run.result));
});

test("Lottie export takes no copy when a Motion span sits on a mask layer no mask pair reads", async () => {
    // The mask layer holds a two-frame Graphic, so neither the mask plan nor the sampler's target
    // rule accepts it: the Motion span is not a mask span and takes no copy.
    const run = await runGroupExport({
        symbols: [
            {
                name: "Masked",
                innerLayerType: "mask",
                contents: [["nested:InnerBox"], ["nested:InnerBox"], ["nested:InnerBox"]],
                innerMotion: true,
                innerMatrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
            },
            { name: "InnerBox", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined);
    assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
    assert.ok(!String(run.result).includes("copy-required"), String(run.result));
});

// Instance row (definition) and sheared (flattened) paths both sample the inner Motion on the copy.
const MOTION_SYMBOL_PLACEMENTS = [
    ["Instance row", undefined],
    ["flattened (sheared)", { a: 1, b: 0, c: 0.3, d: 1, tx: 0, ty: 0 }],
] as const;

/**
 * Builds a 241-frame symbol that holds a Motion span on its nested box.
 * @param matrix Optional stage matrix; a shear keeps the symbol off an Instance row.
 * @param docClass Optional document class that makes the document source-linked.
 * @returns The group-export run.
 */
const runBigMotionSymbol = (matrix: (typeof MOTION_SYMBOL_PLACEMENTS)[number][1], docClass?: string) =>
    runGroupExport({
        ...(docClass ? { docClass } : {}),
        symbols: [
            {
                name: "Big",
                frameCount: 241,
                ...(matrix ? { matrix } : {}),
                contents: [["nested:InnerBox"], ["nested:InnerBox"], ["nested:InnerBox"]],
                innerMotion: true,
                innerMatrices: [rotation(0, 40, 20), rotation(0, 90, 20), rotation(0, 140, 20)],
            },
            { name: "InnerBox", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 1,
    });

/**
 * Checks the copy-sampling path of a 241-frame symbol.
 * @param matrix Optional stage matrix.
 * @returns Nothing; assertions throw.
 */
async function sampleOnCopyCase(matrix: (typeof MOTION_SYMBOL_PLACEMENTS)[number][1]) {
    const run = await runBigMotionSymbol(matrix);
    assert.equal(run.error, undefined);
    assert.equal(originalModified(run), false);
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        run.copyEvents.join(","),
    );
    const text = String(run.result);
    assert.ok(!text.includes("motion-not-supported"), text);
    assert.ok(
        text.split("\n").some((row) => row.startsWith("S|")),
        text,
    );
    assert.equal(/^I\|/m.test(text), !matrix, "an unsheared symbol takes an Instance row, a sheared one flattens");
}

/**
 * Checks the copy-required refusal of a 241-frame symbol on a source-linked document.
 * @param matrix Optional stage matrix.
 * @returns Nothing; assertions throw.
 */
async function copyRequiredCase(matrix: (typeof MOTION_SYMBOL_PLACEMENTS)[number][1]) {
    const run = await runBigMotionSymbol(matrix, "Main");
    assert.equal(run.error, undefined);
    assert.equal(originalModified(run), false);
    assert.deepEqual(run.copyEvents, []);
    assert.ok(String(run.result).includes("tween|copy-required"), String(run.result));
}

for (const [path, matrix] of MOTION_SYMBOL_PLACEMENTS) {
    test(`Lottie export samples Motion inside a 241-frame symbol (${path}) on the copy`, () =>
        sampleOnCopyCase(matrix));
    test(`Lottie export reports copy-required for Motion inside a 241-frame symbol (${path}) on a source-linked document`, () =>
        copyRequiredCase(matrix));
}

type ChildMatrix = { a: number; b: number; c: number; d: number; tx: number; ty: number };

/**
 * Runs the undisplayed-Motion single-frame child scenario.
 * @param frameCount Frame count of the child item.
 * @param childMatrix Optional matrix of the child inside its parent; a shear keeps it off an Instance row.
 * @returns The run, with the shared assertions already applied.
 */
async function runUndisplayedMotionCase(frameCount: number, childMatrix?: ChildMatrix) {
    const run = await runGroupExport({
        symbols: [
            {
                name: "Play",
                loop: "single frame",
                firstFrame: 0,
                contents: [["nested:Child"]],
                ...(childMatrix ? { childMatrix } : {}),
            },
            {
                name: "Child",
                onStage: false,
                frameCount,
                contents: [["nested:Box"], ["nested:Box"]],
                innerMotion: true,
                motionFrames: [1],
                innerMatrices: [rotation(0, 10, 0), rotation(0, 110, 0)],
            },
            { name: "Box", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 1,
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(
        String(run.result)
            .split("\n")
            .some((row) => row.startsWith("S|")),
        String(run.result),
    );
    return run;
}

// A child that takes an Instance row is a definition whose every frame is read, so its undisplayed
// Motion frame is omitted on the first pass and sampled on a copy, at any length (ADR 0009).
for (const frameCount of [2, 241]) {
    test(`Lottie export samples on a copy for an undisplayed Motion inside a ${frameCount}-frame single-frame child definition`, async () => {
        const run = await runUndisplayedMotionCase(frameCount);
        assert.ok(
            run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
            run.copyEvents.join(","),
        );
    });
}

// The original intent (no copy for a Motion that is never displayed) holds when the child is flattened:
// readSymbol reads only the displayed frame, so nothing is omitted. A sheared child matrix keeps the
// child off an Instance row at any length; this replaces the pre-ADR-0009 241-frame way of flattening.
for (const frameCount of [2, 241]) {
    test(`Lottie export takes no copy for a Motion inside a flattened ${frameCount}-frame single-frame child that is not displayed`, async () => {
        const run = await runUndisplayedMotionCase(frameCount, { a: 1, b: 0, c: 0.3, d: 1, tx: 0, ty: 0 });
        assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
    });
}

test("Lottie export takes no copy for Motion inside an unsupported Button item", async () => {
    const run = await runGroupExport({
        symbols: [
            {
                name: "Btn",
                itemType: "button",
                symbolType: "button",
                contents: [["shape"], ["shape"]],
                innerMotion: true,
            },
        ],
        parentFrameCount: 2,
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
});

test("Lottie export takes the copy when a hoisted child first needs its Motion pose", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        run.copyEvents.join(","),
    );
    const rows = String(run.result)
        .split("\n")
        .filter((row) => row.startsWith("I|") && row.split("|")[2] === "Clip")
        .map((row) => row.split("|"));
    assert.deepEqual(
        rows.map((row) => Number(row[12])),
        [10, 110, 210],
    );
});

test("Lottie export replaces the first pass with the copy pass on a Motion retry", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        run.copyEvents.join(","),
    );
    const rows = String(run.result).split("\n");
    // The first pass runs on the original before the copy exists, so its omitted Motion frames
    // would report copy-required; only the copy pass's rows may reach the wire.
    assert.equal(rows.filter((row) => row.startsWith("META|")).length, 1, rows.join(";"));
    assert.ok(!rows.some((row) => row.includes("copy-required")), rows.join(";"));
    assert.ok(!rows.some((row) => row.includes("motion-not-supported")), rows.join(";"));
    // The first pass left the hoist origin uncertain; the copy pass sampled the span, so no
    // range-level phase-uncertain row may survive either.
    assert.ok(!rows.some((row) => row.includes("phase-uncertain")), rows.join(";"));
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Host|tween-baked|motion`), rows.join(";"));
    }
    // Re-extracting on the copy rebuilds the hoist plan and its placement caches; keeping the
    // first pass's state would leave the hoisted clip without its sampled origin rows.
    const clipOrigins = rows
        .filter((row) => row.startsWith("I|") && row.split("|")[2] === "Clip")
        .map((row) => Number(row.split("|")[12]));
    assert.deepEqual(clipOrigins, [10, 110, 210], rows.join(";"));
});

test("Lottie export warns at the range for a Motion read only by the hoist walk before the range", async () => {
    const run = await runGroupExport({
        startFrame: 4,
        endFrame: 6,
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 6,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    // A hoist-walk Motion alone is uncertainty, not a reason to copy.
    assert.deepEqual(run.copyEvents, []);
    const rows = String(run.result).split("\n");
    assert.ok(rows.includes("D|3||tween|phase-uncertain;range=4-6"), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|") && row.includes("|Clip|")), rows.join(";"));
});

test("Lottie export diagnoses a hoist phase it cannot sample before the range", async () => {
    for (const blocker of [{ docClass: "Main" }, { isModified: true }]) {
        const run = await runGroupExport({
            startFrame: 4,
            endFrame: 6,
            ...blocker,
            symbols: [
                { name: "Host", contents: [["nested:Clip"]] },
                { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            ],
            parentFrameCount: 6,
            tweenSpan: {
                start: 0,
                end: 2,
                motionObject: true,
                matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
            },
        });
        assert.equal(run.error, undefined, String(run.error));
        assert.deepEqual(run.copyEvents, []);
        const rows = String(run.result).split("\n");
        // The phase may shift; the warning is range-level and names no clip or cause.
        assert.ok(rows.includes("D|3||tween|phase-uncertain;range=4-6"), rows.join(";"));
        assert.ok(!rows.some((row) => row.startsWith("D|") && row.includes("|Clip|")), rows.join(";"));
    }
});

test("Lottie export samples the hoist origin before the range when a Classic span forces the copy", async () => {
    const run = await runGroupExport({
        startFrame: 4,
        endFrame: 6,
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Other", contents: [["shape"], ["shape"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 6,
        tweenSpans: [
            {
                start: 0,
                end: 2,
                motionObject: true,
                matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
            },
            { layer: 1, start: 3, end: 5, matrices: [rotation(0, 0, 0), rotation(0, 5, 0), rotation(0, 10, 0)] },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        run.copyEvents.join(","),
    );
    const rows = String(run.result).split("\n");
    const clip = rows.find((row) => row.startsWith("I|") && row.split("|")[2] === "Clip");
    assert.ok(clip, rows.join(";"));
    assert.equal(clip.split("|").at(-1), "1,0,1", rows.join(";"));
    // Sampling resolves the pre-range Motion, so the range is not warned.
    assert.ok(!rows.some((row) => row.includes("phase-uncertain")), rows.join(";"));
});

test("Lottie export takes no copy for an unrelated pre-range Motion on another layer", async () => {
    const run = await runGroupExport({
        startFrame: 4,
        endFrame: 6,
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Other", contents: [["shape"], ["shape"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 6,
        tweenSpans: [
            {
                layer: 1,
                start: 0,
                end: 2,
                motionObject: true,
                matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
            },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
    const rows = String(run.result).split("\n");
    // The unrelated Motion is only an uncertainty for the exported range; no clip is named.
    assert.ok(rows.includes("D|3||tween|phase-uncertain;range=4-6"), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|") && row.includes("|Clip|")), rows.join(";"));
});

test("Lottie export does not attribute a pre-range Motion on another placement of the same layer", async () => {
    const symbols = [
        { name: "Other", stageLayer: 0, stageStartFrame: 0, stageEndFrame: 2, contents: [["shape"]] },
        { name: "Host", stageLayer: 0, stageStartFrame: 3, contents: [["nested:Clip"]] },
        { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
    ];
    /**
     * Reads the Clip instance rows' time-remap values.
     * @param run Harness run result.
     * @returns One time-remap string per Clip row.
     */
    const clipTimes = (run: Awaited<ReturnType<typeof runGroupExport>>) =>
        String(run.result)
            .split("\n")
            .filter((row) => row.startsWith("I|") && row.split("|")[2] === "Clip")
            .map((row) => row.split("|").at(-1));
    const control = await runGroupExport({ startFrame: 4, endFrame: 6, symbols, parentFrameCount: 6 });
    const run = await runGroupExport({
        startFrame: 4,
        endFrame: 6,
        symbols,
        parentFrameCount: 6,
        tweenSpans: [
            {
                layer: 0,
                start: 0,
                end: 2,
                motionObject: true,
                matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
            },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
    const rows = String(run.result).split("\n");
    // The unrelated placement's Motion leaves the range uncertain, but no clip is named.
    assert.ok(rows.includes("D|3||tween|phase-uncertain;range=4-6"), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|") && row.includes("|Clip|")), rows.join(";"));
    assert.deepEqual(clipTimes(run), clipTimes(control));
});

test("Lottie export never copies a source-linked document for a hoist Classic omission", async () => {
    const run = await runGroupExport({
        startFrame: 4,
        endFrame: 6,
        docClass: "Main",
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 6,
        tweenSpan: {
            start: 0,
            end: 2,
            matrices: [rotation(0, 0, 0), rotation(0, 5, 0), rotation(0, 10, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(run.copyEvents, []);
    const text = String(run.result);
    assert.ok(!text.includes("phase-uncertain"), text);
    assert.ok(!text.includes("motion-not-supported"), text);
});

test("Lottie export leaves a Classic omission out of the Motion hoist diagnostics", async () => {
    const run = await runGroupExport({
        startFrame: 4,
        endFrame: 6,
        docClass: "Main",
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 6,
        tweenSpan: {
            start: 0,
            end: 2,
            matrices: [rotation(0, 0, 0), rotation(0, 5, 0), rotation(0, 10, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(run.copyEvents, []);
    const text = String(run.result);
    assert.ok(!text.includes("phase-uncertain"), text);
    assert.ok(!text.includes("motion-not-supported"), text);
});

test("Lottie export keeps a Motion XML read failure as the hoist reason", async () => {
    const run = await runGroupExport({
        startFrame: 1,
        endFrame: 3,
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            motionXMLFailure: true,
            matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        run.copyEvents.join(","),
    );
    const rows = String(run.result).split("\n");
    // The definite read failure keeps its own reason on its frames and in the range row.
    assert.ok(
        rows.some((row) => row.startsWith("D|") && row.includes("|tween|motion-read-failed")),
        rows.join(";"),
    );
    assert.ok(rows.includes("D|0||tween|motion-read-failed;range=1-3"), rows.join(";"));
    assert.ok(!rows.some((row) => row.includes("motion-not-supported")), rows.join(";"));
    assert.ok(!rows.some((row) => row.includes("phase-uncertain")), rows.join(";"));
});

test("Lottie export confirms an unsupported Motion channel in the range diagnostic", async () => {
    const run = await runGroupExport({
        startFrame: 1,
        endFrame: 3,
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            motionXML: UNSUPPORTED_MOTION_XML,
            matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        run.copyEvents.join(","),
    );
    const rows = String(run.result).split("\n");
    // The copy pass read the span's channels and confirmed they are unsupported, so the hoist
    // range row must say so instead of phase-uncertain.
    assert.ok(rows.includes("D|0||tween|motion-not-supported;range=1-3"), rows.join(";"));
    assert.ok(!rows.some((row) => row.includes("phase-uncertain")), rows.join(";"));
});

test("Lottie export keeps a Motion XML read failure ahead of an unsupported channel", async () => {
    const matrices = [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)];
    const run = await runGroupExport({
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Late", contents: [["shape"], ["shape"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 3,
        tweenSpans: [
            { start: 0, end: 2, motionObject: true, motionXML: UNSUPPORTED_MOTION_XML, matrices },
            { layer: 1, start: 0, end: 2, motionObject: true, motionXMLFailure: true, matrices },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    // Layer 0 is walked first and is unsupported; the layer 1 read failure still wins the range row.
    assert.ok(rows.includes("D|0||tween|motion-read-failed;range=1-3"), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|0||tween|motion-not-supported")), rows.join(";"));
});

test("Lottie export keeps an inner Motion XML failure ahead of an unsupported channel", async () => {
    const matrices = [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)];
    const innerMatrices = [rotation(0, 0, 0), rotation(0, 20, 0)];
    const run = await runGroupExport({
        symbols: [
            { name: "HostA", contents: [["nested:Clip", "nested:GraphicA"]] },
            { name: "HostB", contents: [["nested:GraphicB"]] },
            { name: "Late", contents: [["shape"], ["shape"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"]] },
            {
                name: "GraphicA",
                onStage: false,
                contents: [["shape"], ["shape"]],
                innerMotion: true,
                motionFrames: [0],
                innerMatrices,
                motionXML: UNSUPPORTED_MOTION_XML,
            },
            {
                name: "GraphicB",
                onStage: false,
                contents: [["shape"], ["shape"]],
                innerMotion: true,
                motionFrames: [0],
                innerMatrices,
                motionXMLFailure: true,
            },
        ],
        parentFrameCount: 3,
        tweenSpan: { layer: 2, start: 0, end: 2, motionObject: true, matrices },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    // GraphicA is walked first with an unsupported span; GraphicB's read failure still wins.
    assert.ok(rows.includes("D|0||tween|motion-read-failed;range=1-3"), rows.join(";"));
});

test("Lottie export keeps a confirmed pre-range Motion failure in the range diagnostic", async () => {
    const run = await runGroupExport({
        startFrame: 4,
        endFrame: 6,
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Late", contents: [["shape"], ["shape"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 6,
        tweenSpans: [
            {
                start: 0,
                end: 2,
                motionObject: true,
                motionXMLFailure: true,
                matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
            },
            { layer: 1, start: 3, end: 5, matrices: [rotation(0, 0, 0), rotation(0, 5, 0), rotation(0, 10, 0)] },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    // The coexisting Classic span forces the copy; its read failure is confirmed on the copy.
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        run.copyEvents.join(","),
    );
    const rows = String(run.result).split("\n");
    assert.ok(rows.includes("D|3||tween|motion-read-failed;range=4-6"), rows.join(";"));
    assert.ok(!rows.some((row) => row.includes("phase-uncertain")), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|") && row.includes("|Clip|")), rows.join(";"));
    const { result } = await callExportLottie("/tmp/movie.fla", {}, String(run.result));
    const diagnostics = (
        result.structuredContent as { diagnostics: { frame: number; layer: string; kind: string; reason?: string }[] }
    ).diagnostics;
    assert.ok(
        diagnostics.some(
            (entry) =>
                entry.frame === 4 &&
                entry.layer === "" &&
                entry.kind === "tween" &&
                entry.reason === "motion-read-failed;range=4-6",
        ),
        JSON.stringify(diagnostics),
    );
});

test("Lottie export distinguishes a MovieClip and Graphic placement of the same Library item", async () => {
    const symbols = [
        {
            name: "Host",
            symbolType: "movie clip",
            symbolTypes: { 3: "graphic", 4: "graphic", 5: "graphic" },
            contents: [["nested:Clip"]],
        },
        { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
    ];
    const control = await runGroupExport({ startFrame: 4, endFrame: 6, symbols, parentFrameCount: 6 });
    const run = await runGroupExport({
        startFrame: 4,
        endFrame: 6,
        symbols,
        parentFrameCount: 6,
        tweenSpan: {
            layer: 0,
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
    /**
     * Reads the Clip rows' time-remap values.
     * @param result Raw JSFL result.
     * @returns One time-remap string per Clip row.
     */
    const clipTimes = (result: unknown) =>
        String(result)
            .split("\n")
            .filter((row) => row.startsWith("I|") && row.split("|")[2] === "Clip")
            .map((row) => row.split("|").at(-1));
    assert.deepEqual(clipTimes(run.result), clipTimes(control.result));
    const rows = String(run.result).split("\n");
    assert.ok(rows.includes("D|3||tween|phase-uncertain;range=4-6"), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|") && row.includes("|Clip|")), rows.join(";"));
});

test("Lottie export attributes an inner Motion to the actual child path, not a swapped sibling", async () => {
    const shared = [
        { name: "Before", onStage: false, contents: [["nested:Shared"]] },
        { name: "After", onStage: false, contents: [["nested:Shared"]] },
        { name: "Shared", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
    ];
    const controlSymbols = [
        { name: "Host", contents: [["nested:Before"], ["nested:Before"], ["nested:After"], ["nested:After"]] },
        ...shared,
    ];
    const motionSymbols = [
        {
            name: "Host",
            contents: [["nested:Before"], ["nested:Before"], ["nested:After"], ["nested:After"]],
            innerMotion: true,
            motionFrames: [1],
            innerMatrices: [rotation(0, 0, 0), rotation(0, 40, 0), rotation(0, 80, 0), rotation(0, 120, 0)],
        },
        ...shared,
    ];
    const control = await runGroupExport({ startFrame: 3, endFrame: 4, symbols: controlSymbols, parentFrameCount: 4 });
    const run = await runGroupExport({ startFrame: 3, endFrame: 4, symbols: motionSymbols, parentFrameCount: 4 });
    assert.equal(run.error, undefined, String(run.error));
    /**
     * Reads the Shared rows' time-remap values.
     * @param result Raw JSFL result.
     * @returns One time-remap string per Shared row.
     */
    const sharedTimes = (result: unknown) =>
        String(result)
            .split("\n")
            .filter((row) => row.startsWith("I|") && row.split("|")[2] === "Shared")
            .map((row) => row.split("|").at(-1));
    // The Host definition's own Motion frame still needs the copy, but the omission belongs to
    // the Before path and must not shift or name the After path's Shared clip.
    assert.deepEqual(sharedTimes(run.result), sharedTimes(control.result));
    const rows = String(run.result).split("\n");
    assert.ok(rows.includes("D|2||tween|phase-uncertain;range=3-4"), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|") && row.includes("|Shared|")), rows.join(";"));
});

test("Lottie export converts the range uncertainty diagnostic without a clip name", async () => {
    const raw = await runGroupExport({
        startFrame: 4,
        endFrame: 6,
        docClass: "Main",
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 6,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
        },
    });
    assert.equal(raw.error, undefined, String(raw.error));
    const { result } = await callExportLottie("/tmp/movie.fla", {}, String(raw.result));
    const diagnostics = (
        result.structuredContent as { diagnostics: { frame: number; layer: string; kind: string; reason?: string }[] }
    ).diagnostics;
    const range = diagnostics.find((entry) => entry.reason === "phase-uncertain;range=4-6");
    assert.ok(range, JSON.stringify(diagnostics));
    assert.equal(range.layer, "");
    assert.equal(range.kind, "tween");
    assert.equal(range.frame, 4);
    assert.ok(!diagnostics.some((entry) => entry.layer === "Clip"), JSON.stringify(diagnostics));
});

test("Lottie export reports copy-required instead of sampling a Motion span on a source-linked document", async () => {
    const run = await runGroupExport({
        docClass: "Main",
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined);
    assert.equal(originalModified(run), false);
    assert.deepEqual(run.copyEvents, []);
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween|copy-required`), rows.join(";"));
    }
    assert.ok(!rows.some((row) => row.startsWith("S|")), rows.join(";"));
});
