import assert from "node:assert/strict";
import { test } from "node:test";
import { bakedDiagnostics, pivotFrames, rotation, runGroupExport } from "./group-helpers.js";
import type { runExportLottieJsfl, StageMatrix } from "./harness.js";

test("Lottie VM drops hold rows when a grouped layer cancels with slot drift", async () => {
    // CODING_STANDARDS §8/§9: cancel must drop hold rows, never leave a dead row behind.
    const frames = pivotFrames(11, 15);
    const parked = { ...frames[3], tx: frames[3].tx + 40 };
    const run = await runGroupExport({
        symbols: [
            { name: "CoverA", stageLayer: 0 },
            // The harness selects the span's element by symbol order, so Move sits at index 1.
            { name: "Move", stageLayer: 1 },
            { name: "CoverB", stageLayer: 0, stageStartFrame: 3 },
        ],
        parentFrameCount: 11,
        tweenSpan: { layer: 1, start: 3, end: 10, ease: 0, matrices: frames.slice(3, 11) },
        stageMatrices: { 0: parked, 1: parked, 2: parked },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        Array.from({ length: 7 }, (_, index) => ({ frame: index + 3, reason: "classic;group=slot-drift" })),
        rows.join(";"),
    );
});

test("Lottie VM retries two grouped layers that lose their slots", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runGroupExport({
        // A second element joins layer 0 at frame 3, so both rotating layers' shape slots move.
        symbols: [
            { name: "CoverA", stageLayer: 0 },
            { name: "CoverB", stageLayer: 0, stageStartFrame: 3 },
            { name: "MoveA", stageLayer: 1 },
            { name: "MoveB", stageLayer: 2 },
        ],
        parentFrameCount: 11,
        tweenSpans: [
            { layer: 1, start: 0, end: 10, ease: 0, matrices: frames },
            { layer: 2, start: 0, end: 10, ease: 0, matrices: frames },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    for (const layer of ["MoveA", "MoveB"]) {
        assert.deepEqual(
            bakedDiagnostics(run.result, layer),
            Array.from({ length: 10 }, (_, frame) => ({ frame, reason: "classic;group=slot-drift" })),
            rows.join(";"),
        );
        const shapeFrames = rows
            .filter((row) => row.startsWith("S|") && row.split("|")[3] === layer)
            .map((row) => Number(row.split("|")[1]));
        assert.deepEqual(shapeFrames, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], rows.join(";"));
    }
});

test("Lottie VM bakes a grouped layer when a preceding layer moves its shape slot", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runGroupExport({
        // A second element joins layer 0 at frame 3, so the rotating layer's shape slot moves by one.
        symbols: [
            { name: "CoverA", stageLayer: 0 },
            { name: "CoverB", stageLayer: 0, stageStartFrame: 3 },
            { name: "Move", stageLayer: 1 },
        ],
        parentFrameCount: 11,
        tweenSpan: { layer: 1, start: 0, end: 10, ease: 0, matrices: frames },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        Array.from({ length: 10 }, (_, frame) => ({ frame, reason: "classic;group=slot-drift" })),
        rows.join(";"),
    );
    const moveFrames = rows
        .filter((row) => row.startsWith("S|") && row.split("|")[3] === "Move")
        .map((row) => Number(row.split("|")[1]));
    assert.deepEqual(moveFrames, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], rows.join(";"));
});

test("Lottie VM emits a group candidate with several paths or a stroke as a symbol instance", async () => {
    const frames = pivotFrames(11, 15);
    const fixtures = [
        { name: "Move", contents: [["shape", "shape"]] },
        {
            name: "Move",
            edgeOverrides: Array.from({ length: 4 }, () => ({
                stroke: {
                    style: "solid",
                    color: "#ff0000",
                    thickness: 4,
                    capType: "round",
                    joinType: "miter",
                    miterLimit: 3,
                },
            })),
        },
    ];
    for (const symbol of fixtures) {
        for (const matrices of [frames, Array.from({ length: 11 }, (_, index) => rotation(0, index * 10, 5))]) {
            const run = await runGroupExport({
                symbols: [symbol],
                parentFrameCount: 11,
                tweenSpan: { start: 0, end: 10, ease: 0, matrices },
            });
            assert.equal(run.error, undefined);
            const rows = String(run.result).split("\n");
            // The symbol keeps its local geometry in an A section; the group animates the instance row.
            assert.match(String(run.result), /^I\|0\|Move\|Move\|loop\|0\|/m);
            assert.ok(
                rows.some((row) => row.startsWith("G|0|10|0|0|")),
                rows.join(";"),
            );
            assert.ok(!rows.some((row) => row.includes("slot-geometry")), rows.join(";"));
            assert.ok(
                rows.some((row) => row.startsWith("A|Move|Move|1|0|0")),
                rows.join(";"),
            );
        }
    }
});

test("Lottie VM emits a group whose symbol contains a nested instance as a symbol chain", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 0, matrices: frames },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.match(String(run.result), /^I\|0\|Outer\|Outer\|loop\|0\|/m);
    assert.match(String(run.result), /^I\|0\|Inner\|Inner\|loop\|0\|/m);
    assert.ok(
        rows.some((row) => row.startsWith("G|0|10|0|0|")),
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("A|Outer|Outer|1|0|0")),
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("A|Inner|Inner|1|0|0")),
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.includes("tween-baked")), rows.join(";"));
});

test("Lottie VM bakes a group whose held frames carry a color effect", async () => {
    const frames = pivotFrames(11);
    const cases: {
        name: string;
        spans: NonNullable<Parameters<typeof runExportLottieJsfl>[0]["tweenSpans"]>;
        stageMatrices: Record<number, StageMatrix>;
        colorFrame: number;
        detail: string;
        bakedFrames: number[];
    }[] = [
        {
            name: "lead",
            spans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
            stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3] },
            colorFrame: 1,
            detail: "classic;group=hold:lead@2",
            bakedFrames: [3, 4, 5, 6, 7],
        },
        {
            name: "gap",
            spans: [
                { start: 0, end: 4, ease: 0, matrices: frames.slice(0, 5) },
                { start: 7, end: 10, ease: 0, matrices: frames.slice(7) },
            ],
            stageMatrices: { 4: frames[4], 5: frames[4], 6: frames[4] },
            colorFrame: 5,
            detail: "classic;group=hold:gap@6",
            bakedFrames: [0, 1, 2, 3, 7, 8, 9],
        },
        {
            name: "tail",
            spans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
            stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3], 9: frames[8], 10: frames[8] },
            colorFrame: 9,
            detail: "classic;group=hold:tail@10",
            bakedFrames: [3, 4, 5, 6, 7],
        },
    ];
    for (const { name, spans, stageMatrices, colorFrame, detail, bakedFrames } of cases) {
        const run = await runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: 11,
            tweenSpans: spans,
            stageMatrices,
            stageColorModes: { [colorFrame]: "brightness" },
        });
        assert.equal(run.error, undefined, name);
        const rows = String(run.result).split("\n");
        assert.ok(!rows.some((row) => row.startsWith("G|")), `${name}: ${rows.join(";")}`);
        assert.deepEqual(
            bakedDiagnostics(run.result, "Move"),
            bakedFrames.map((frame) => ({ frame, reason: detail })),
            `${name}: ${rows.join(";")}`,
        );
        const colorFrames = rows
            .filter((row) => row.startsWith("D|") && row.split("|")[3] === "color-effect")
            .map((row) => Number(row.split("|")[1]));
        assert.deepEqual(colorFrames, [colorFrame], `${name}: ${rows.join(";")}`);
    }
});

test("Lottie VM keeps a within-tolerance hold implicit and writes a row beyond it", async () => {
    const frames = pivotFrames(11);
    /**
     * Shifts a stage matrix along x.
     * @param matrix Source matrix.
     * @param dx Horizontal offset.
     * @returns Shifted matrix.
     */
    const shifted = (matrix: StageMatrix, dx: number) => ({
        ...matrix,
        tx: matrix.tx + dx,
    });
    const spans = [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }];
    const within = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: spans,
        stageMatrices: {
            0: shifted(frames[3], 0.3),
            1: shifted(frames[3], 0.3),
            2: shifted(frames[3], 0.3),
            9: shifted(frames[8], 0.2),
            10: shifted(frames[8], 0.2),
        },
    });
    assert.equal(within.error, undefined);
    const withinRows = String(within.result).split("\n");
    assert.deepEqual(
        withinRows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|3|8"],
        withinRows.join(";"),
    );
    assert.ok(!withinRows.some((row) => row.startsWith("D|")), withinRows.join(";"));
    // A uniform hold 1 px away is off-pose, so both ends get their own explicit hold keys.
    const beyond = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: spans,
        stageMatrices: {
            0: shifted(frames[3], 1),
            1: shifted(frames[3], 1),
            2: shifted(frames[3], 1),
            9: shifted(frames[8], 1),
            10: shifted(frames[8], 1),
        },
    });
    assert.equal(beyond.error, undefined);
    const beyondRows = String(beyond.result).split("\n");
    assert.deepEqual(
        beyondRows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|3|8", "G|0|0", "G|9|9"],
        beyondRows.join(";"),
    );
    assert.ok(!beyondRows.some((row) => row.startsWith("D|")), beyondRows.join(";"));
});

test("Lottie VM bakes a hold that moves, changes item or cannot decompose", async () => {
    const frames = pivotFrames(11);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
        stageMatrices: {
            0: frames[3],
            1: frames[3],
            2: { ...frames[3], tx: frames[3].tx + 2 },
        },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.includes("classic;group=hold:lead@3")),
        rows.join(";"),
    );
    // A color effect inside the run keeps the old fallback.
    const colored = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
        stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3] },
        stageColorModes: { 1: "brightness" },
    });
    const coloredRows = String(colored.result).split("\n");
    assert.ok(!coloredRows.some((row) => row.startsWith("G|")), coloredRows.join(";"));
    assert.ok(
        coloredRows.some((row) => row.includes("classic;group=hold:lead@2")),
        coloredRows.join(";"),
    );
    // A sheared matrix has no group decomposition.
    const skewed = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
        stageMatrices: {
            0: frames[3],
            1: { ...frames[3], b: frames[3].b + 0.2 },
            2: frames[3],
        },
    });
    const skewedRows = String(skewed.result).split("\n");
    assert.ok(!skewedRows.some((row) => row.startsWith("G|")), skewedRows.join(";"));
    assert.ok(
        skewedRows.some((row) => row.includes("classic;group=hold:lead@2")),
        skewedRows.join(";"),
    );
    // An item change inside the hold keeps the fallback even when the pose itself is constant.
    const swapped = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Other", onStage: false }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9), libraryItem: "Other" }],
        stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3] },
    });
    const swappedRows = String(swapped.result).split("\n");
    assert.ok(!swappedRows.some((row) => row.startsWith("G|")), swappedRows.join(";"));
    assert.ok(
        swappedRows.some((row) => row.includes("classic;group=hold:lead@1")),
        swappedRows.join(";"),
    );
});

test("Lottie VM bakes a rotation span mixed with another tween kind", async () => {
    const frames = pivotFrames(11);
    const translate = [0, 50, 100, 150, 200, 250].map((tx) => rotation(0, tx, 0));
    const mixed = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 4, ease: 0, matrices: frames.slice(0, 5) },
            { start: 5, end: 10, ease: 0, matrices: translate },
        ],
    });
    const mixedRows = String(mixed.result).split("\n");
    assert.ok(!mixedRows.some((row) => row.startsWith("G|")), mixedRows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(mixed.result, "Move"),
        [
            ...Array.from({ length: 4 }, (_, frame) => ({ frame, reason: "classic;group=span-count:1/2" })),
            ...Array.from({ length: 5 }, (_, index) => ({ frame: index + 5, reason: "classic" })),
        ],
        mixedRows.join(";"),
    );
    const mode = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 4, ease: 0, matrices: frames.slice(0, 5) },
            { start: 5, end: 10, ease: 0, matrices: frames.slice(5), motionTweenRotate: "none" },
        ],
    });
    const modeRows = String(mode.result).split("\n");
    assert.ok(!modeRows.some((row) => row.startsWith("G|")), modeRows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(mode.result, "Move"),
        [
            ...Array.from({ length: 4 }, (_, frame) => ({ frame, reason: "classic;group=span-count:1/2" })),
            ...Array.from({ length: 5 }, (_, index) => ({ frame: index + 5, reason: "rotation-mode" })),
        ],
        modeRows.join(";"),
    );
});

test("Lottie VM bakes a group whose spans use different symbols", async () => {
    const frames = pivotFrames(11);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Other", onStage: false }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 5, ease: 0, matrices: frames.slice(0, 6) },
            { start: 5, end: 10, ease: 0, matrices: frames.slice(5), libraryItem: "Other" },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    // The shared keyframe belongs to the second span, so the first span ends on another item and
    // bakes with group=item; the second span is then the only candidate and bakes with span-count.
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        [
            ...Array.from({ length: 5 }, (_, frame) => ({ frame, reason: "classic;group=item" })),
            ...Array.from({ length: 5 }, (_, index) => ({
                frame: index + 5,
                reason: "classic;group=span-count:1/2",
            })),
        ],
        rows.join(";"),
    );
});

test("Lottie VM groups a span that ends after the exported range", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 0, matrices: frames },
        startFrame: 1,
        endFrame: 7,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|0|10|0|0")),
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM groups a span that starts before the exported range", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 0, matrices: frames },
        startFrame: 5,
        endFrame: 11,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|0|10|")),
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("I|0|Move|")),
        rows.join(";"),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "Move"), [], rows.join(";"));
});
