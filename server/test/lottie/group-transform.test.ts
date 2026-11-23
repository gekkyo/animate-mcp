import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { bakedDiagnostics, pivotFrames, rotation, runGroupExport } from "./group-helpers.js";
import type { StageMatrix } from "./harness.js";

test("Lottie harness rejects a span whose matrices miss a frame", async () => {
    // A short matrices array used to write an undefined matrix into the copy, which surfaced as a
    // confusing bake; the fixture now fails at construction.
    await assert.rejects(
        runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: 4,
            tweenSpan: { start: 0, end: 3, matrices: [0, 10, 20].map((x) => rotation(0, x, 0)) },
        }),
        /needs 4 matrices/,
    );
});

test("Lottie export emits a rotating Classic tween as a group with one local shape row", async () => {
    const matrices = [rotation(0, 10, 5), rotation(30, 20, 5), rotation(60, 30, 5), rotation(90, 40, 5)];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 3, ease: 0, matrices },
        copyDir: "/var/tmp",
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.equal(
        rows.filter((row) => row.startsWith("S|")).length,
        1,
        `one local-coordinate path row: ${rows.join(";")}`,
    );
    assert.ok(
        rows.some((row) => row.startsWith("G|0|3|0|0|")),
        "group transform row emitted",
    );
    assert.ok(!rows.some((row) => row.includes("tween-baked")), "accepted rotation is not reported as baked");
    assert.ok(!rows.some((row) => /^D\|\d+\|Move\|tween\|/.test(row)), "no unsupported-tween diagnostic remains");
    // Conversion ran on the copy only: layer 0, frames 0..2, and the original span is untouched.
    assert.deepEqual(run.convertCalls, [[0, 0, 3]]);
    assert.equal(run.timeline.layers[0].frames[1].startFrame, 0);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
    assert.match(run.copyEvents[0], /^saveAsCopy:file:\/\/\/var\/tmp\/lottie-export-\d+\.fla$/);
    assert.equal(run.copyEvents[2], "close:false");
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export keeps a later instance row stable across a grouped span's suppressed frames", async () => {
    const matrices = [rotation(0, 10, 5), rotation(30, 20, 5), rotation(60, 30, 5), rotation(90, 40, 5)];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Other" }],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 3, ease: 0, matrices },
        copyDir: "/var/tmp",
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["I|0|Move", "I|1|Other"],
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("G|0|3|0|0|")),
        "the group transform drives the instance row",
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("S|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["S|0|0", "S|0|0"],
        "only the symbol definitions carry local shapes",
    );
});

test("Lottie VM emits one G row per adjacent span of one stage symbol", async () => {
    const frames = pivotFrames(5);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: frames.slice(0, 3) },
            { start: 2, end: 4, ease: 0, matrices: frames.slice(2) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|2|0|0", "G|2|4|0|0"],
        rows.join(";"),
    );
    assert.equal(rows.filter((row) => row.startsWith("S|")).length, 1, rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
    assert.deepEqual(run.convertCalls, [
        [0, 0, 2],
        [0, 2, 4],
    ]);
});

test("Lottie VM keeps a constant off-pose lead hold on the G path", async () => {
    const frames = pivotFrames(11);
    const parked = { ...frames[3], tx: frames[3].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
        stageMatrices: {
            0: parked,
            1: parked,
            2: parked,
            9: frames[8],
            10: frames[8],
        },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|3|8", "G|0|0"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
    // The explicit hold key carries the parked pose; the span's key pair stays unchanged.
    const layer = convert(String(run.result)).animation.layers.find(({ nm }) => nm === "Move");
    assert.ok(layer?.ks.p.a === 1);
    const keys = (layer.ks.p as { k: { t: number; s: number[]; h?: number }[] }).k;
    assert.deepEqual(
        keys.map(({ t, h }) => ({ t, ...(h ? { h } : {}) })),
        [{ t: 0, h: 1 }, { t: 3 }, { t: 8 }],
    );
    assert.ok(Math.abs(keys[0].s[0] - 110) <= 0.01, "the lead key carries the parked world x");
    assert.ok(Math.abs(keys[1].s[0] - 70) <= 0.01, "the span key keeps the tween's start world x");
});

test("Lottie VM keeps a constant off-pose gap hold on the G path", async () => {
    const frames = pivotFrames(10);
    const parked = { ...frames[2], tx: frames[2].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 10,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: frames.slice(0, 3) },
            { start: 5, end: 8, ease: 0, matrices: frames.slice(5, 9) },
        ],
        stageMatrices: { 3: parked, 4: parked, 9: frames[8] },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|0|2", "G|5|8", "G|3|3"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM keeps a constant off-pose tail hold on the G path", async () => {
    const frames = pivotFrames(10);
    const parked = { ...frames[6], tx: frames[6].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 10,
        tweenSpans: [{ start: 2, end: 6, ease: 0, matrices: frames.slice(2, 7) }],
        stageMatrices: {
            0: frames[2],
            1: frames[2],
            7: parked,
            8: parked,
            9: parked,
        },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|2|6", "G|7|7"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM groups a one-frame off-pose gap hold", async () => {
    const frames = pivotFrames(7);
    const parked = frames[3];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 7,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: frames.slice(0, 3) },
            { start: 4, end: 6, ease: 0, matrices: frames.slice(4) },
        ],
        stageMatrices: { 3: parked },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|0|2", "G|4|6", "G|3|3"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM merges adjacent non-rotating instance spans without a pivot fit", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 5,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
            { start: 2, end: 4, ease: 0, matrices: [100, 150, 200].map((x) => rotation(0, x, 0)) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // Both spans share the origin pivot and the one instance row; the converter merges their keys.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 7).join("|")),
        ["G|0|2|0|0|0|0", "G|2|4|0|0|0|0"],
        rows.join(";"),
    );
    assert.equal(rows.filter((row) => row.startsWith("I|0|Outer|")).length, 1, rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM groups a non-rotating instance span that ends after the exported range", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 11,
        tweenSpan: {
            start: 0,
            end: 10,
            ease: 0,
            matrices: Array.from({ length: 11 }, (_, index) => rotation(0, index * 20, 5)),
        },
        endFrame: 7,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // A G terminal may extend past the exported range, like a rotating span's.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|10|0|0"],
        rows.join(";"),
    );
    assert.match(String(run.result), /^I\|0\|Outer\|Outer\|loop\|0\|/m);
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM groups a non-rotating instance span that starts before the exported range", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 11,
        tweenSpan: {
            start: 0,
            end: 10,
            ease: 0,
            matrices: Array.from({ length: 11 }, (_, index) => rotation(0, index * 20, 5)),
        },
        startFrame: 5,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // The span's start keyframe is outside the export, but the full-span G row still covers it.
    assert.ok(
        rows.some((row) => row.startsWith("G|0|10|")),
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 9).join("|")),
        ["I|0|Outer|Outer|loop|0|0|7|1", "I|0|Inner|Inner|loop|0|0|1|1"],
        rows.join(";"),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "Outer"), [], rows.join(";"));
});

test("Lottie VM keeps the compact path when a non-rotating instance span cannot group", async () => {
    // Both spans are candidates now that a MovieClip tween target is admitted, but they name
    // different items, so the layer cannot group and the Outer span keeps the compact E path it had.
    /** Builds the span's axis-aligned translation matrices.
     * @param count Number of span frames.
     * @returns One matrix per frame.
     */
    const translations = (count: number) => Array.from({ length: count }, (_, index) => rotation(0, index * 20, 5));
    const run = await runGroupExport({
        symbols: [
            { name: "Move" },
            { name: "Clip", itemType: "movie clip" },
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 11,
        tweenSpans: [
            { layer: 0, start: 0, end: 4, ease: 0, libraryItem: "Clip", matrices: translations(5) },
            { layer: 0, start: 5, end: 10, ease: 0, libraryItem: "Outer", matrices: translations(6) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // The group fails on span-count, and the fallback keeps the span's two-key path instead of baking.
    assert.ok(rows.includes("E|5|10|0|0"), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.ok(!rows.some((row) => row.includes("group=span-count")), rows.join(";"));
    assert.ok(rows.includes("D|5|Move|tween-baked|classic"), rows.join(";"));
});

test("Lottie group pivot fits the logged Animate tween matrices", async () => {
    const samples = [
        [40, 10, 0, 1, 1],
        [79.8, 12.7, 7.3716026267, 1.0607078003, 1.0609538386],
        [118.45, 15.25, 14.4425453501, 1.1189168854, 1.1194349581],
        [155.95, 17.65, 21.2125089452, 1.174683666, 1.1754318717],
        [192.1, 20, 27.6817747473, 1.2279347214, 1.2289446055],
        [227.1, 22.4, 33.8491614859, 1.2787329401, 1.2799644668],
        [260.65, 24.75, 39.7173404965, 1.3270596025, 1.3284897002],
        [292.85, 27.25, 45.2832322267, 1.3728954051, 1.3745354033],
        [323.5, 29.75, 50.5487592421, 1.4162533733, 1.4180721375],
        [352.65, 32.4, 55.513323822, 1.4571472001, 1.4591535164],
        [380, 35.05, 60.1771008917, 1.4955628415, 1.4977374907],
    ];
    const matrices = samples.map(([tx, ty, degrees, scaleX, scaleY]) => {
        const radians = (degrees * Math.PI) / 180;
        return {
            a: scaleX * Math.cos(radians),
            b: scaleX * Math.sin(radians),
            c: -scaleY * Math.sin(radians),
            d: scaleY * Math.cos(radians),
            tx,
            ty,
        };
    });
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 25, matrices },
    });
    assert.equal(run.error, undefined);
    const group = String(run.result)
        .split("\n")
        .find((row) => row.startsWith("G|"));
    assert.ok(group, String(run.result));
    const fields = group.split("|").map(Number);
    assert.ok(Math.abs(fields[5] - 19.2593) < 0.01 && Math.abs(fields[6] - 9.9559) < 0.01, group);
    assert.ok(!String(run.result).includes("group-out-of-tolerance"));
});

test("Lottie VM groups two spans of one rotation with a layer-wide pivot", async () => {
    // Matrices recovered from the 2026-11-20 spans smoke run (adjacent layer, 0-5 and 5-10).
    // Fitting each span alone gives pivots 0.86 px apart, which the old layer-wide anchor check
    // rejected; one joint fit keeps every sampled frame within the 0.5 px tolerance.
    const matrices = [
        { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 35 },
        { a: 0.978134155, b: 0.207901001, c: -0.207901001, d: 0.978134155, tx: 42.5, ty: 31.1 },
        { a: 0.913543701, b: 0.406723022, c: -0.406723022, d: 0.913543701, tx: 45.8, ty: 27.7 },
        { a: 0.809005737, b: 0.587783813, c: -0.587783813, d: 0.809005737, tx: 49.7, ty: 25.15 },
        { a: 0.669113159, b: 0.743133545, c: -0.743133545, d: 0.669113159, tx: 54.05, ty: 23.45 },
        { a: 0.5, b: 0.866027832, c: -0.866027832, d: 0.5, tx: 58.65, ty: 22.65 },
        { a: 0.309005737, b: 0.95098877, c: -0.95098877, d: 0.309005737, tx: 63.4, ty: 22.9 },
        { a: 0.104537964, b: 0.994445801, c: -0.994445801, d: 0.104537964, tx: 67.95, ty: 24.1 },
        { a: -0.104492188, b: 0.994430542, c: -0.994430542, d: -0.104492187, tx: 72.1, ty: 26.15 },
        { a: -0.30897522, b: 0.95098877, c: -0.95098877, d: -0.30897522, tx: 75.75, ty: 29.05 },
        { a: -0.499984741, b: 0.865997314, c: -0.865997314, d: -0.499984741, tx: 78.65, ty: 32.65 },
    ];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 5, ease: 0, matrices: matrices.slice(0, 6) },
            { start: 5, end: 10, ease: 0, matrices: matrices.slice(5) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|5|0|0", "G|5|10|0|0"],
        rows.join(";"),
    );
    assert.equal(rows.filter((row) => row.startsWith("S|")).length, 1, rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
    const anchors = rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(5, 7).map(Number));
    for (const [x, y] of anchors) {
        assert.ok(Math.abs(x - 19.7933) < 0.05 && Math.abs(y - 10.3352) < 0.05, `${x},${y}`);
    }
});

test("Lottie VM bakes adjacent spans whose shared frame disagrees", async () => {
    const frames = pivotFrames(11, 15);
    const spans = [
        { start: 0, end: 5, ease: 0, matrices: frames.slice(0, 6) },
        { start: 5, end: 10, ease: 0, matrices: frames.slice(5) },
    ];
    const shared = frames[5];
    /**
     * Applies a uniform scale or extra rotation about the fixture pivot without moving it.
     * @param matrix Source matrix.
     * @param factor Uniform scale factor.
     * @param degrees Extra rotation in degrees.
     * @returns Transformed matrix.
     */
    const aboutPivot = (matrix: StageMatrix, factor: number, degrees: number): StageMatrix => {
        const pivot = { x: 10, y: 20 };
        const radians = Math.atan2(matrix.b, matrix.a) + (degrees * Math.PI) / 180;
        const a = Math.cos(radians) * factor;
        const b = Math.sin(radians) * factor;
        const c = -Math.sin(radians) * factor;
        const d = Math.cos(radians) * factor;
        const worldX = matrix.tx + matrix.a * pivot.x + matrix.c * pivot.y;
        const worldY = matrix.ty + matrix.b * pivot.x + matrix.d * pivot.y;
        return { a, b, c, d, tx: worldX - (a * pivot.x + c * pivot.y), ty: worldY - (b * pivot.x + d * pivot.y) };
    };
    const cases = [
        { name: "position", matrix: { ...shared, tx: shared.tx + 2 } },
        { name: "scale", matrix: aboutPivot(shared, 1.05, 0) },
        { name: "rotation", matrix: aboutPivot(shared, 1, 2) },
    ];
    for (const { name, matrix } of cases) {
        const run = await runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: 11,
            tweenSpans: spans,
            convertedFrameMatrices: { 5: matrix },
        });
        assert.equal(run.error, undefined, name);
        const rows = String(run.result).split("\n");
        assert.ok(!rows.some((row) => row.startsWith("G|")), `${name}: ${rows.join(";")}`);
        assert.deepEqual(
            bakedDiagnostics(run.result, "Move"),
            Array.from({ length: 10 }, (_, frame) => ({ frame, reason: "classic;group=adjacent" })),
            `${name}: ${rows.join(";")}`,
        );
        const moveFrames = rows
            .filter((row) => row.startsWith("S|") && row.split("|")[3] === "Move")
            .map((row) => Number(row.split("|")[1]));
        assert.deepEqual(moveFrames, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], `${name}: ${rows.join(";")}`);
    }
    const within = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: spans,
        convertedFrameMatrices: { 5: { ...shared, tx: shared.tx + 0.3 } },
    });
    assert.equal(within.error, undefined);
    const withinRows = String(within.result).split("\n");
    assert.deepEqual(
        withinRows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|5|0|0", "G|5|10|0|0"],
        withinRows.join(";"),
    );
    assert.ok(!withinRows.some((row) => row.startsWith("D|")), withinRows.join(";"));
});

test("Lottie VM bakes a span whose terminal keyframe swaps its item", async () => {
    // CODING_STANDARDS §9: a guard that refuses a terminal item swap gets its own test.
    const frames = pivotFrames(7);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Other", onStage: false }],
        parentFrameCount: 7,
        tweenSpan: { start: 0, end: 6, ease: 0, matrices: frames, endLibraryItem: "Other" },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        Array.from({ length: 6 }, (_, frame) => ({ frame, reason: "classic;group=item" })),
        rows.join(";"),
    );
});

test("Lottie VM bakes a terminal item swap before a gap", async () => {
    const frames = pivotFrames(11);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Other", onStage: false }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 3, ease: 0, matrices: frames.slice(0, 4), endLibraryItem: "Other" },
            { start: 5, end: 8, ease: 0, matrices: frames.slice(5, 9) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        [
            ...Array.from({ length: 3 }, (_, frame) => ({ frame, reason: "classic;group=item" })),
            ...Array.from({ length: 3 }, (_, index) => ({
                frame: index + 5,
                reason: "classic;group=span-count:1/2",
            })),
        ],
        rows.join(";"),
    );
});

test("Lottie VM writes a hold key when a run drifts inside tolerance from its first frame", async () => {
    // CODING_STANDARDS §8: the implicit-hold path leans on the whole run matching the span pose.
    const frames = pivotFrames(11);
    /**
     * Shifts the span-start matrix along x.
     * @param dx Horizontal offset.
     * @returns Shifted matrix.
     */
    const shifted = (dx: number) => ({ ...frames[3], tx: frames[3].tx + dx });
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
        stageMatrices: { 0: shifted(0.3), 1: shifted(0.3), 2: shifted(0.7), 9: frames[8], 10: frames[8] },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|3|8", "G|0|0"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM pins a lead hold to the exported range start", async () => {
    // CODING_STANDARDS §23: a range starting inside a hold pins the from-based hold key.
    const frames = pivotFrames(11);
    const parked = { ...frames[5], tx: frames[5].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move", firstFrame: 2 }],
        parentFrameCount: 11,
        tweenSpan: { start: 5, end: 10, ease: 0, matrices: frames.slice(5, 11) },
        startFrame: 4,
        endFrame: 11,
        stageMatrices: { 0: parked, 1: parked, 2: parked, 3: parked, 4: parked },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|3|3|")),
        rows.join(";"),
    );
    const layer = convert(String(run.result)).animation.layers.find(({ nm }) => nm === "Move");
    assert.ok(layer?.ks.p.a === 1);
    const keys = (layer.ks.p as { k: { t: number; s: number[]; h?: number }[] }).k;
    assert.deepEqual(
        keys.map(({ t, h }) => ({ t, ...(h ? { h } : {}) })),
        [{ t: 0, h: 1 }, { t: 2 }, { t: 7 }],
        rows.join(";"),
    );
    assert.ok(Math.abs(keys[0].s[0] - 130) <= 0.01, "the hold key starts at the exported range start's pose");
});

test("Lottie VM pins a gap hold to the exported range start", async () => {
    // CODING_STANDARDS §23: a range starting inside a hold pins the from-based hold key.
    const frames = pivotFrames(12);
    const parked = { ...frames[3], tx: frames[3].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move", firstFrame: 2 }],
        parentFrameCount: 12,
        tweenSpans: [
            { start: 0, end: 3, ease: 0, matrices: frames.slice(0, 4) },
            { start: 8, end: 11, ease: 0, matrices: frames.slice(8, 12) },
        ],
        startFrame: 7,
        endFrame: 12,
        stageMatrices: { 4: parked, 5: parked, 6: parked, 7: parked },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|6|6|")),
        rows.join(";"),
    );
    const layer = convert(String(run.result)).animation.layers.find(({ nm }) => nm === "Move");
    assert.ok(layer?.ks.p.a === 1);
    const keys = (layer.ks.p as { k: { t: number; s: number[]; h?: number }[] }).k;
    assert.deepEqual(
        keys.map(({ t, h }) => ({ t, ...(h ? { h } : {}) })),
        [{ t: 0, h: 1 }, { t: 2 }, { t: 5 }],
        rows.join(";"),
    );
});

test("Lottie VM keeps shear decisions in parity across the three matrix checks", async () => {
    // CODING_STANDARDS §26: the JSFL probes run through runGroupExport, so the same rows reach
    // convert. §19: the matrices and their expected verdicts are the documented threshold cases.
    const cases = [
        {
            name: "rounded rotation, scale 1",
            matrix: { a: 0.8660254037844387, b: 0.5, c: -0.500034, d: 0.8660254037844387, tx: 0, ty: 0 },
            accepted: true,
        },
        {
            name: "rounded rotation, scale 1.3",
            matrix: {
                a: 0.3311004638671875,
                b: 1.254852294921875,
                c: -1.2558746337890625,
                d: 0.33135986328125,
                tx: 0,
                ty: 0,
            },
            accepted: true,
        },
        {
            name: "exact isotropic rotation",
            matrix: {
                a: Math.cos(Math.PI / 6),
                b: Math.sin(Math.PI / 6),
                c: -Math.sin(Math.PI / 6),
                d: Math.cos(Math.PI / 6),
                tx: 0,
                ty: 0,
            },
            accepted: true,
        },
        {
            name: "true shear c=-0.3",
            matrix: { a: 1.2976, b: 0.7438, c: -0.3, d: 0.693, tx: 0, ty: 0 },
            accepted: false,
        },
        {
            name: "non-isotropic 1-degree shear",
            matrix: { a: 100, b: 0, c: 0.0001745, d: 0.01, tx: 0, ty: 0 },
            accepted: false,
        },
        {
            name: "shear ratio just inside 1e-4",
            matrix: { a: 1, b: 0, c: 0.00009, d: 1, tx: 0, ty: 0 },
            accepted: true,
        },
        {
            name: "shear ratio just outside 1e-4",
            matrix: { a: 1, b: 0, c: 0.00011, d: 1, tx: 0, ty: 0 },
            accepted: false,
        },
    ];
    const base = await runGroupExport({ symbols: [{ name: "Move" }], parentFrameCount: 2 });
    assert.equal(base.error, undefined);
    const groupTransform = (base.context as { groupTransform: (matrix: object) => object | null }).groupTransform;
    /**
     * Runs the converter's instance-row matrix check.
     * @param matrix Wire matrix.
     * @param matrix.a Matrix a.
     * @param matrix.b Matrix b.
     * @param matrix.c Matrix c.
     * @param matrix.d Matrix d.
     * @returns True when convert accepts the instance row.
     */
    const convertAccepts = (matrix: { a: number; b: number; c: number; d: number }) => {
        try {
            convert(
                [
                    "META|/tmp/movie.fla|movie.fla|24|550|400|3|0|2",
                    `I|0|Move|Move|loop|0|0|3|${matrix.a}|${matrix.b}|${matrix.c}|${matrix.d}|0|0|100`,
                    "A|Move|Move|1|0|0",
                    "S|0|0|Inner|#123456|1|0,0;10,0;10,10;0,10",
                ].join("\n"),
            );
            return true;
        } catch {
            return false;
        }
    };
    for (const { name, matrix, accepted } of cases) {
        const grouped = groupTransform(matrix) !== null;
        const instance = await runGroupExport({
            symbols: [{ name: "Move", matrix }],
            parentFrameCount: 2,
        });
        const instanceAccepted =
            instance.error === undefined &&
            String(instance.result)
                .split("\n")
                .some((row) => row.startsWith("I|0|Move|"));
        assert.equal(grouped, accepted, `${name}: groupTransform`);
        assert.equal(instanceAccepted, accepted, `${name}: instanceMatrixOk`);
        assert.equal(convertAccepts(matrix), accepted, `${name}: convert`);
    }
    // Known intentional difference (reported, not fixed here): instanceMatrixOk also requires an
    // absolute determinant above 1e-4, so a tiny uniform scale is refused an instance row while
    // groupTransform and convert accept it.
    const tiny = { a: 0.005, b: 0, c: 0, d: 0.005, tx: 0, ty: 0 };
    assert.equal(groupTransform(tiny) !== null, true, "groupTransform accepts the small-scale rotation");
    assert.equal(convertAccepts(tiny), true, "convert accepts the small-scale rotation");
    const tinyRun = await runGroupExport({ symbols: [{ name: "Move", matrix: tiny }], parentFrameCount: 2 });
    assert.ok(
        !String(tinyRun.result)
            .split("\n")
            .some((row) => row.startsWith("I|")),
        "instanceMatrixOk's absolute determinant floor flattens the small-scale rotation",
    );
});

test("Lottie VM references rounded rotation instances and flattens a sheared matrix", async () => {
    // CODING_STANDARDS §26: both rows still feed convert via runGroupExport, so a slot or matrix
    // mismatch fails there as well.
    const rounded = await runGroupExport({
        symbols: [
            {
                name: "Move",
                matrix: {
                    a: 0.3311004638671875,
                    b: 1.254852294921875,
                    c: -1.2558746337890625,
                    d: 0.33135986328125,
                    tx: 0,
                    ty: 0,
                },
            },
        ],
        parentFrameCount: 2,
    });
    assert.equal(rounded.error, undefined);
    assert.ok(
        String(rounded.result)
            .split("\n")
            .some((row) => row.startsWith("I|0|Move|")),
        String(rounded.result),
    );
    const sheared = await runGroupExport({
        symbols: [
            {
                name: "Move",
                matrix: { a: 100, b: 0, c: 0.0001745, d: 0.01, tx: 0, ty: 0 },
            },
        ],
        parentFrameCount: 2,
    });
    assert.equal(sheared.error, undefined);
    const shearedRows = String(sheared.result).split("\n");
    assert.ok(!shearedRows.some((row) => row.startsWith("I|")), shearedRows.join(";"));
    assert.ok(
        shearedRows.some((row) => row.startsWith("S|") && row.split("|")[3] === "Move"),
        shearedRows.join(";"),
    );
});

test("Lottie VM keeps hold pseudo-spans after instance runs", async () => {
    // CODING_STANDARDS §26: the hold rows follow the real spans, so groupInstanceRuns still reads
    // the real span as spans[0] and keeps its playback rows/tm. §8: this ordering is the guarantee,
    // not a re-check.
    for (const symbolType of ["graphic", "movie clip"]) {
        const frames = pivotFrames(11);
        const parked = { ...frames[3], tx: frames[3].tx + 40 };
        const run = await runGroupExport({
            symbols: [{ name: "Move", symbolType, contents: [["shape"], ["shape"], ["shape"]] }],
            parentFrameCount: 11,
            tweenSpan: { start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) },
            stageMatrices: { 0: parked, 1: parked, 2: parked, 9: frames[8], 10: frames[8] },
        });
        assert.equal(run.error, undefined, symbolType);
        const rows = String(run.result).split("\n");
        assert.deepEqual(
            rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
            ["G|3|8", "G|0|0"],
            `${symbolType}: ${rows.join(";")}`,
        );
        assert.ok(
            rows.some((row) => row.startsWith("I|")),
            `${symbolType}: ${rows.join(";")}`,
        );
        const animation = convert(String(run.result)).animation;
        assert.ok(
            animation.layers.some((layer) => layer.tm !== undefined),
            `${symbolType}: the instance row keeps its time remap`,
        );
    }
});

test("Lottie VM keeps a tail hold inside the exported range", async () => {
    // CODING_STANDARDS §23: a range ending inside the tail keeps the hold key.
    const frames = pivotFrames(12);
    const parked = { ...frames[8], tx: frames[8].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move", firstFrame: 2 }],
        parentFrameCount: 12,
        tweenSpan: { start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) },
        startFrame: 1,
        endFrame: 11,
        stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3], 9: parked, 10: parked },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|9|9|")),
        rows.join(";"),
    );
    const layer = convert(String(run.result)).animation.layers.find(({ nm }) => nm === "Move");
    assert.ok(layer?.ks.p.a === 1);
    const keys = (layer.ks.p as { k: { t: number; s: number[]; h?: number }[] }).k;
    assert.deepEqual(
        keys.map(({ t, h }) => ({ t, ...(h ? { h } : {}) })),
        [{ t: 0 }, { t: 3 }, { t: 8, h: 1 }, { t: 9 }],
        rows.join(";"),
    );
    const tailKey = keys.at(-1);
    assert.ok(tailKey);
    assert.ok(Math.abs(tailKey.s[0] - (parked.tx + parked.a * 10 + parked.c * 20)) <= 0.01);
});
