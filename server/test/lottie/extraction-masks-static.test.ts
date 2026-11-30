import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { runExportLottieJsfl } from "./harness.js";
import { assertOmittedMaskPair, maskPathPoints, maskPoints, movedPoints, rowsByTag } from "./mask-helpers.js";
import { assertUnchangedFromHead, stageLayerNames } from "./payload.js";

test("production export_lottie JSFL exports one static stage mask as the masked layer's masksProperties", async () => {
    const { result, error } = await runExportLottieJsfl({ stageMask: { points: [maskPoints] } });
    assert.equal(error, undefined);
    const byTag = rowsByTag(result);
    assert.deepEqual(
        byTag("S").map((row) => row.split("|").slice(0, 3).join("|")),
        ["S|0|0", "S|1|0"],
    );
    // The content keeps slot 0: the mask layer contributes no drawable row, so no sibling shifts.
    assert.deepEqual(byTag("K"), ["K|0|0|0|a|1|0,0;30,0;30,30;0,30", "K|1|0|0|a|1|0,0;30,0;30,30;0,30"]);
    assert.deepEqual(byTag("D"), []);
    assert.deepEqual(stageLayerNames(result), ["Rectangle"]);
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    assert.ok(mask && mask.pt.a === 0);
    assert.deepEqual(mask.pt.k.v, maskPoints);
});

test("production export_lottie JSFL keeps the mask pair when both layers share a name", async () => {
    const { result, error } = await runExportLottieJsfl({ stageMask: { points: [maskPoints], name: "Same" } });
    assert.equal(error, undefined);
    assert.equal(rowsByTag(result)("K").length, 2);
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL omits a moved mask and its content instead of showing it unmasked", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints, movedPoints] },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
    assert.equal(rowsByTag(result)("D").length, 4);
    assert.deepEqual(stageLayerNames(result), []);
    assert.ok(convert(String(result)).diagnostics.every(({ kind }) => kind === "mask"));
});

test("production export_lottie JSFL omits a tweened mask and its content", async () => {
    const { result, error } = await runExportLottieJsfl({ stageMask: { points: [maskPoints], tween: true } });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a stroked mask and its content", async () => {
    const { result, error } = await runExportLottieJsfl({ stageMask: { points: [maskPoints], stroke: true } });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL exports one mask over two masked layers", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], secondMaskedLayer: true },
    });
    assert.equal(error, undefined);
    // One K row per masked layer per frame; both layers carry the same mask contour.
    assert.deepEqual(rowsByTag(result)("K"), [
        "K|0|0|0|a|1|0,0;30,0;30,30;0,30",
        "K|0|1|0|a|1|0,0;30,0;30,30;0,30",
        "K|1|0|0|a|1|0,0;30,0;30,30;0,30",
        "K|1|1|0|a|1|0,0;30,0;30,30;0,30",
    ]);
    assert.deepEqual(
        rowsByTag(result)("S").map((row) => row.split("|").slice(0, 3).join("|")),
        ["S|0|0", "S|0|1", "S|1|0", "S|1|1"],
    );
    assert.deepEqual(rowsByTag(result)("D"), []);
    assert.deepEqual(
        rowsByTag(result)("S")
            .filter((row) => row.split("|")[1] === "0")
            .map((row) => decodeURIComponent(row.split("|")[3])),
        ["Masked", "Masked2"],
    );
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.length, 2);
    for (const layer of animation.layers) {
        assert.equal(layer.hasMask, true);
        const mask = layer.masksProperties?.[0];
        assert.ok(mask);
        assert.deepEqual(maskPathPoints(mask), maskPoints);
    }
});

test("production export_lottie JSFL exports one mask over three masked layers", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        stageMask: { points: [maskPoints], secondMaskedLayer: true, thirdMaskedLayer: true },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), [
        "K|0|0|0|a|1|0,0;30,0;30,30;0,30",
        "K|0|1|0|a|1|0,0;30,0;30,30;0,30",
        "K|0|2|0|a|1|0,0;30,0;30,30;0,30",
    ]);
    assert.deepEqual(rowsByTag(result)("D"), []);
    assert.deepEqual(
        rowsByTag(result)("S").map((row) => decodeURIComponent(row.split("|")[3])),
        ["Masked", "Masked2", "Masked3"],
    );
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.length, 3);
    assert.ok(animation.layers.every((layer) => layer.hasMask === true));
});

test("production export_lottie JSFL omits a mask over a symbol instance", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "Inner" }],
        stageMask: { points: [maskPoints], maskedSymbol: "Inner" },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL reads the mask pair in a nonzero exported range", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        startFrame: 2,
        endFrame: 3,
        stageMask: { points: [maskPoints] },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), ["K|1|0|0|a|1|0,0;30,0;30,30;0,30", "K|2|0|0|a|1|0,0;30,0;30,30;0,30"]);
    assert.deepEqual(stageLayerNames(result), ["Rectangle"]);
});

test("production export_lottie JSFL leaves a mask-free stage unchanged", async () => {
    await assertUnchangedFromHead(
        async () => (await runExportLottieJsfl({})).result,
        [
            "S|0|0|Shapes|#123456|1|10,20;70,20;70,80;10,80||||||0",
            "S|1|0|Shapes|#123456|1|10,20;70,20;70,80;10,80||||||0",
        ],
    );
});

test("production export_lottie JSFL leaves a single-contour stage instance mask unchanged", async () => {
    await assertUnchangedFromHead(
        async () =>
            (
                await runExportLottieJsfl({
                    symbols: [{ name: "MaskSym", onStage: false }],
                    stageMask: {
                        points: [maskPoints],
                        instance: { symbol: "MaskSym", matrix: { a: 1, b: 0, c: 0, d: 1, tx: 20, ty: 10 } },
                    },
                })
            ).result,
        [
            "K|0|0|0|a|1|30,30;90,30;90,90;30,90",
            "S|0|0|Masked|#123456|1|10,20;70,20;70,80;10,80||||||0",
            "K|1|0|0|a|1|30,30;90,30;90,90;30,90",
            "S|1|0|Masked|#123456|1|10,20;70,20;70,80;10,80||||||0",
        ],
    );
});

test("production export_lottie JSFL leaves a single-contour Graphic masked-content instance unchanged", async () => {
    const identity = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    await assertUnchangedFromHead(
        async () =>
            (
                await runExportLottieJsfl({
                    parentFrameCount: 3,
                    symbols: [{ name: "ContentSym", onStage: false }],
                    stageMask: {
                        points: [maskPoints, maskPoints, maskPoints],
                        maskedInstance: {
                            symbol: "ContentSym",
                            span: { start: 0, end: 2, matrices: [identity, identity, identity] },
                        },
                    },
                })
            ).result,
        [
            "K|0|0|0|a|1|0,0;30,0;30,30;0,30",
            "S|0|0|Masked|#123456|1|10,20;70,20;70,80;10,80||||||0",
            "K|1|0|0|a|1|0,0;30,0;30,30;0,30",
            "S|1|0|Masked|#123456|1|10,20;70,20;70,80;10,80||||||0",
            "K|2|0|0|a|1|0,0;30,0;30,30;0,30",
            "S|2|0|Masked|#123456|1|10,20;70,20;70,80;10,80||||||0",
        ],
    );
});

test("production export_lottie JSFL omits a masked layer whose contour is a gradient", async () => {
    const { result, error } = await runExportLottieJsfl({
        gradientFill: true,
        stageMask: { points: [maskPoints] },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a mask whose solid contour sits beside an unsupported fill", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], unsupportedFillContour: true },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
    assert.ok(convert(String(result)).diagnostics.every(({ kind }) => kind === "mask"));
});
