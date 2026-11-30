import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { runExportLottieJsfl, type StageMatrix } from "./harness.js";
import {
    applyMatrix,
    assertOmittedMaskPair,
    localMaskPoints,
    maskPoints,
    motionMaskMatrices,
    parseKPoints,
    parseSPoints,
    rowsByTag,
} from "./mask-helpers.js";

test("production export_lottie JSFL exports an eased Motion mask instance on the stage", async () => {
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", motion: { start: 0, end: 2, matrices: motionMaskMatrices } },
        },
    });
    assert.equal(error, undefined);
    // The sampler needs the disposable copy; Motion is sampled, never converted.
    assert.ok(
        copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        copyEvents.join(","),
    );
    assert.deepEqual(convertCalls, []);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1", "2"],
    );
    for (const [frame, row] of kRows.entries()) {
        assert.deepEqual(
            parseKPoints(row),
            applyMatrix(localMaskPoints, motionMaskMatrices[frame]),
            `the Motion mask follows the sampled pose on frame ${frame}`,
        );
    }
    const layer = convert(String(result)).animation.layers[0];
    assert.equal(layer.masksProperties?.[0]?.pt.a, 1, "the Motion mask writes per-frame keys");
});

test("production export_lottie JSFL exports Motion-tweened Graphic masked content on the stage", async () => {
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 40 },
        { a: 1, b: 0, c: 0, d: 1, tx: 95, ty: 40 },
        { a: 1, b: 0, c: 0, d: 1, tx: 140, ty: 40 },
    ];
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentSym", motion: { start: 0, end: 2, matrices } },
        },
    });
    assert.equal(error, undefined);
    assert.ok(
        copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        copyEvents.join(","),
    );
    assert.deepEqual(convertCalls, []);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|")[1]),
        ["0", "1", "2"],
        "the mask stays static over the moving content",
    );
    const sRows = rowsByTag(result)("S");
    assert.deepEqual(
        sRows.map((row) => row.split("|").slice(0, 3).join("|")),
        ["S|0|0", "S|1|0", "S|2|0"],
    );
    for (const [frame, row] of sRows.entries()) {
        assert.deepEqual(
            parseSPoints(row),
            applyMatrix(localMaskPoints, matrices[frame]),
            `the moving content follows the sampled pose on frame ${frame}`,
        );
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL covers Motion span lengths 1, 2 and 3 on the stage", async () => {
    for (const spanLength of [1, 2, 3]) {
        const matrices = Array.from({ length: spanLength + 1 }, (_, frame) => ({
            a: 1,
            b: 0,
            c: 0,
            d: 1,
            tx: 40 + frame * 30,
            ty: 40,
        }));
        const { result, error, convertCalls } = await runExportLottieJsfl({
            parentFrameCount: spanLength + 1,
            symbols: [{ name: "MaskSym", onStage: false }],
            stageMask: {
                points: [maskPoints],
                instance: {
                    symbol: "MaskSym",
                    motion: { start: 0, end: spanLength, matrices },
                },
            },
        });
        assert.equal(error, undefined, `span length ${spanLength}`);
        assert.deepEqual(convertCalls, [], `span length ${spanLength} converts nothing`);
        const kRows = rowsByTag(result)("K");
        assert.deepEqual(
            kRows.map((row) => row.split("|")[1]),
            Array.from({ length: spanLength + 1 }, (_, frame) => String(frame)),
            `span length ${spanLength} writes one row per frame`,
        );
        for (const [frame, row] of kRows.entries()) {
            assert.deepEqual(
                parseKPoints(row),
                applyMatrix(localMaskPoints, matrices[frame]),
                `span length ${spanLength} frame ${frame}`,
            );
        }
    }
});

test("production export_lottie JSFL reads a Motion mask from a range that starts inside its span", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        startFrame: 2,
        endFrame: 3,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", motion: { start: 0, end: 2, matrices: motionMaskMatrices } },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, []);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["1", "2"],
    );
    for (const [offset, row] of kRows.entries()) {
        assert.deepEqual(parseKPoints(row), applyMatrix(localMaskPoints, motionMaskMatrices[1 + offset]));
    }
});

test("production export_lottie JSFL reads a Motion mask from a range that ends inside its span", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        startFrame: 1,
        endFrame: 2,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", motion: { start: 0, end: 2, matrices: motionMaskMatrices } },
        },
    });
    assert.equal(error, undefined);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1"],
    );
    for (const [frame, row] of kRows.entries()) {
        assert.deepEqual(
            parseKPoints(row),
            applyMatrix(localMaskPoints, motionMaskMatrices[frame]),
            `frame ${frame} keeps the sampled pose`,
        );
    }
});

test("production export_lottie JSFL omits rotated or scaled Motion mask poses on the stage", async () => {
    const rotated: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 40 },
        { a: 0.87, b: 0.5, c: -0.5, d: 0.87, tx: 110, ty: 40 },
        { a: 0.5, b: 0.87, c: -0.87, d: 0.5, tx: 200, ty: 40 },
    ];
    const cases: [string, StageMatrix[]][] = [
        ["three-frame rotation", rotated],
        [
            "terminal-only rotation",
            [
                { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 40 },
                { a: 0.87, b: 0.5, c: -0.5, d: 0.87, tx: 110, ty: 40 },
            ],
        ],
    ];
    for (const [label, matrices] of cases) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: matrices.length,
            symbols: [{ name: "MaskSym", onStage: false }],
            stageMask: {
                points: [maskPoints],
                instance: {
                    symbol: "MaskSym",
                    motion: { start: 0, end: matrices.length - 1, matrices },
                },
            },
        });
        assert.equal(error, undefined, label);
        assertOmittedMaskPair(result, ["Mask", "Masked"], label);
    }
});

test("production export_lottie JSFL omits rotated Motion masked content on the stage", async () => {
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 40 },
        { a: 0.87, b: 0.5, c: -0.5, d: 0.87, tx: 95, ty: 40 },
        { a: 0.5, b: 0.87, c: -0.87, d: 0.5, tx: 140, ty: 40 },
    ];
    for (const [label, spanMatrices] of [
        ["three-frame rotation", matrices],
        ["terminal-only rotation", matrices.slice(0, 2)],
    ] as [string, StageMatrix[]][]) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: spanMatrices.length,
            symbols: [{ name: "ContentSym", onStage: false }],
            stageMask: {
                points: [maskPoints],
                maskedInstance: {
                    symbol: "ContentSym",
                    motion: { start: 0, end: spanMatrices.length - 1, matrices: spanMatrices },
                },
            },
        });
        assert.equal(error, undefined, label);
        assertOmittedMaskPair(result, ["Mask", "Masked"], label);
    }
});

test("production export_lottie JSFL keeps a Motion mask's terminal pose after its span", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", motion: { start: 0, end: 1, matrices: motionMaskMatrices.slice(0, 2) } },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1", "2", "3"],
    );
    // Frames 2-3 hold the Motion span's terminal keyframe pose.
    for (const frame of [2, 3]) {
        assert.deepEqual(parseKPoints(kRows[frame]), applyMatrix(localMaskPoints, motionMaskMatrices[1]));
    }
});

test("production export_lottie JSFL omits Motion MovieClip masked content under a Motion Graphic mask", async () => {
    // The mask side is a supported Motion Graphic, so the disposable copy is taken for it; the
    // masked side's one-frame MovieClip must still stay out of the Motion slice.
    const { result, error, copyEvents } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [
            { name: "MaskSym", onStage: false },
            { name: "ContentMc", onStage: false, itemType: "movie clip" },
        ],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", motion: { start: 0, end: 2, matrices: motionMaskMatrices } },
            maskedInstance: { symbol: "ContentMc", motion: { start: 0, end: 2, matrices: motionMaskMatrices } },
        },
    });
    assert.equal(error, undefined);
    assert.ok(
        copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        copyEvents.join(","),
    );
    assertOmittedMaskPair(result, ["Mask", "Masked"], "MovieClip Motion masked content");
});

test("production export_lottie JSFL omits a rotated Motion mask pair after taking the copy", async () => {
    const rotated: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 40 },
        { a: 0.87, b: 0.5, c: -0.5, d: 0.87, tx: 110, ty: 40 },
    ];
    const { result, error, copyEvents } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", motion: { start: 0, end: 1, matrices: rotated } },
        },
    });
    assert.equal(error, undefined);
    assert.ok(
        copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        copyEvents.join(","),
    );
    assertOmittedMaskPair(result, ["Mask", "Masked"], "rotated Motion mask span");
});

test("production export_lottie JSFL reads a Motion masked-content span that starts after frame 0", async () => {
    // Frame 0 is a plain lead keyframe holding the span's start pose; frames 1-2 are the span.
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 40 },
        { a: 1, b: 0, c: 0, d: 1, tx: 200, ty: 40 },
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentSym", motion: { start: 1, end: 2, matrices } },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const sRows = rowsByTag(result)("S");
    assert.deepEqual(
        sRows.map((row) => row.split("|")[1]),
        ["0", "1", "2"],
    );
    assert.deepEqual(parseSPoints(sRows[0]), applyMatrix(localMaskPoints, matrices[0]));
    assert.deepEqual(parseSPoints(sRows[1]), applyMatrix(localMaskPoints, matrices[0]));
    assert.deepEqual(parseSPoints(sRows[2]), applyMatrix(localMaskPoints, matrices[1]));
});

test("production export_lottie JSFL refuses a saved Motion mask document with unsaved edits", async () => {
    const { error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        isModified: true,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", motion: { start: 0, end: 2, matrices: motionMaskMatrices } },
        },
    });
    assert.ok(error, "a saved document with unsaved edits must be refused");
    assert.match(String(error), /tween span and unsaved edits/, `unexpected refusal: ${String(error)}`);
});

test("production export_lottie JSFL omits Motion masked content that jumps on a plain keyframe", async () => {
    const jump = { a: 1, b: 0, c: 0, d: 1, tx: 300, ty: 40 };
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: {
                symbol: "ContentSym",
                motion: { start: 0, end: 1, matrices: motionMaskMatrices.slice(0, 2) },
                laterKeyframe: { frame: 2, matrix: jump },
            },
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"], "plain jump after a Motion span");
});
