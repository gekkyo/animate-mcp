import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { rotation } from "./group-helpers.js";
import { runExportLottieJsfl } from "./harness.js";
import { assertOmittedMaskPair, maskDiagnosticLayers, maskPathPoints, maskPoints, rowsByTag } from "./mask-helpers.js";
import { stageLayerNames } from "./payload.js";

test("production export_lottie JSFL exports two independent mask pairs with their own contours", async () => {
    const secondPoints: [number, number][] = [
        [0, 10],
        [20, 10],
        [20, 40],
        [0, 40],
    ];
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], secondMaskLayer: true, secondMask: { points: [secondPoints] } },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), [
        "K|0|0|0|a|1|0,0;30,0;30,30;0,30",
        "K|0|1|0|a|1|0,10;20,10;20,40;0,40",
        "K|1|0|0|a|1|0,0;30,0;30,30;0,30",
        "K|1|1|0|a|1|0,10;20,10;20,40;0,40",
    ]);
    assert.deepEqual(rowsByTag(result)("D"), []);
    assert.deepEqual(
        rowsByTag(result)("S")
            .filter((row) => row.split("|")[1] === "0")
            .map((row) => decodeURIComponent(row.split("|")[3])),
        ["Masked", "Masked4"],
    );
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.length, 2);
    assert.deepEqual(maskPathPoints(animation.layers[0].masksProperties?.[0]), maskPoints);
    assert.deepEqual(maskPathPoints(animation.layers[1].masksProperties?.[0]), secondPoints);
});

test("production export_lottie JSFL omits a mask pair whose sibling slot moves onto another layer", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], aboveLayer: "split" },
    });
    assert.equal(error, undefined);
    // The layer above still exports its two shapes, but nothing may carry a mask.
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("S").every((row) => decodeURIComponent(row.split("|")[3]) !== "Masked"));
    assert.ok(maskDiagnosticLayers(result).includes("Masked"));
    assert.ok(stageLayerNames(result).length > 0);
    assert.ok(rowsByTag(result)("D").every((row) => row.split("|")[3] === "mask"));
    const animation = convert(String(result)).animation;
    assert.ok(animation.layers.length > 0);
    assert.ok(animation.layers.every((layer) => layer.hasMask !== true));
});

test("production export_lottie JSFL omits a masked layer parented to another layer", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], maskedParent: "other" },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL keeps a static mask pair across the disposable copy", async () => {
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        symbols: [{ name: "AboveClip" }],
        parentFrameCount: 2,
        tweenSpan: {
            layer: 0,
            start: 0,
            end: 1,
            ease: 0,
            matrices: [rotation(0, 10, 0), rotation(0, 20, 0)],
        },
        stageMask: { points: [maskPoints], aboveLayer: "symbol" },
    });
    assert.equal(error, undefined);
    // The tween must have sent the export through the disposable copy, not the original document.
    assert.ok(copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    assert.ok(copyEvents.some((event) => event.startsWith("open:")));
    assert.deepEqual(convertCalls, [[0, 0, 1]]);
    // The copy's parentLayer must still resolve to its own mask layer, so the pair exports.
    assert.equal(rowsByTag(result)("K").length, 2);
    assert.ok(!rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    const animation = convert(String(result)).animation;
    assert.ok(animation.layers.some((layer) => layer.hasMask === true));
});

test("production export_lottie JSFL omits a copy-path mask pair that ends before the range", async () => {
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        symbols: [{ name: "AboveClip" }],
        parentFrameCount: 2,
        tweenSpan: {
            layer: 0,
            start: 0,
            end: 1,
            ease: 0,
            matrices: [rotation(0, 10, 0), rotation(0, 20, 0)],
        },
        stageMask: { points: [maskPoints], aboveLayer: "symbol", frameCount: 1 },
    });
    assert.equal(error, undefined);
    assert.ok(copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    assert.ok(copyEvents.some((event) => event.startsWith("open:")));
    assert.deepEqual(convertCalls, [[0, 0, 1]]);
    // The tween extends the export to two frames while the pair holds only frame 0; the plan must
    // reject it on the copy instead of exporting an unmasked shape.
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(maskDiagnosticLayers(result).includes("Masked"));
    const animation = convert(String(result)).animation;
    assert.ok(animation.layers.every((layer) => layer.hasMask !== true));
});

test("production export_lottie JSFL omits a masked layer without a readable mask parent", async () => {
    for (const maskedParent of ["none", "unset"] as const) {
        const { result, error } = await runExportLottieJsfl({
            stageMask: { points: [maskPoints], maskedParent },
        });
        assert.equal(error, undefined);
        assertOmittedMaskPair(result, ["Mask", "Masked"]);
    }
});

test("production export_lottie JSFL keeps a supported masked contour beside an ignored interior fill", async () => {
    const { result, error } = await runExportLottieJsfl({
        interiorBitmapFill: true,
        stageMask: { points: [maskPoints] },
    });
    assert.equal(error, undefined);
    assert.equal(rowsByTag(result)("K").length, 2);
    assert.ok(rowsByTag(result)("S").length > 0);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "non-solid-fill"));
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers[0].hasMask, true);
});

test("production export_lottie JSFL omits the mask pair after a nested-slot retry changes its slot", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "AboveClip" }],
        stageMask: { points: [maskPoints], aboveLayer: "split-symbol" },
    });
    assert.equal(error, undefined);
    // The instance row first hits nested-slot; its flattened retry moves the masked slot again,
    // and that second retry must omit the pair rather than mask another layer.
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.deepEqual(rowsByTag(result)("I"), []);
    assert.ok(
        rowsByTag(result)("S").some((row) => row.split("|")[3] === "AboveClip"),
        "the instance flattened after the nested-slot retry",
    );
    assert.ok(rowsByTag(result)("S").every((row) => decodeURIComponent(row.split("|")[3]) !== "Masked"));
    assert.ok(maskDiagnosticLayers(result).includes("Masked"));
    assert.ok(stageLayerNames(result).length > 0);
    assert.ok(rowsByTag(result)("D").every((row) => row.split("|")[3] === "mask"));
    const animation = convert(String(result)).animation;
    assert.ok(animation.layers.every((layer) => layer.hasMask !== true));
});

test("production export_lottie JSFL omits the mask pair after a group-slot retry moves its slot", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "AboveClip" }],
        parentFrameCount: 3,
        tweenSpan: {
            layer: 1,
            start: 0,
            end: 2,
            ease: 0,
            matrices: [rotation(0, 10, 0), rotation(15, 15, 0), rotation(30, 20, 0)],
        },
        stageMask: { points: [maskPoints], aboveLayer: "split-symbol" },
    });
    assert.equal(error, undefined);
    // The rotating span first forms a group; the growing layer above cancels it with slot-drift,
    // then its baked rows move the masked slot and the pair must be omitted.
    assert.ok(
        rowsByTag(result)("D").some((row) => row.split("|")[4] === "classic;group=slot-drift"),
        "the group was canceled by the slot-drift retry",
    );
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("S").every((row) => decodeURIComponent(row.split("|")[3]) !== "Masked"));
    assert.ok(maskDiagnosticLayers(result).includes("Masked"));
    assert.ok(stageLayerNames(result).length > 0);
    const animation = convert(String(result)).animation;
    assert.ok(animation.layers.every((layer) => layer.hasMask !== true));
});

test("production export_lottie JSFL keeps a supported pair when another pair's mask is unsupported", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], secondMaskLayer: true, secondMask: { stroke: true } },
    });
    assert.equal(error, undefined);
    // Only the first pair exports; the stroked second mask and its masked layer are diagnosed.
    assert.deepEqual(rowsByTag(result)("K"), ["K|0|0|0|a|1|0,0;30,0;30,30;0,30", "K|1|0|0|a|1|0,0;30,0;30,30;0,30"]);
    assert.deepEqual([...new Set(maskDiagnosticLayers(result))].sort(), ["Mask2", "Masked4"]);
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.length, 1);
    assert.equal(animation.layers[0].hasMask, true);
    assert.deepEqual(maskPathPoints(animation.layers[0].masksProperties?.[0]), maskPoints);
});

test("production export_lottie JSFL omits a stage mask-on-mask but keeps an independent pair", async () => {
    // The outer mask makes the first mask layer itself masked; the second pair is untouched.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        stageMask: { points: [maskPoints], secondMaskLayer: true, maskOnMask: true },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), ["K|0|0|0|a|1|0,0;30,0;30,30;0,30"]);
    assert.deepEqual([...new Set(maskDiagnosticLayers(result))].sort(), ["Mask", "Masked", "OuterMask"]);
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.length, 1);
    assert.equal(animation.layers[0].hasMask, true);
});

test("production export_lottie JSFL drops only the pair whose sibling slot moves", async () => {
    // The growing layer between the pairs moves only the second pair's slot, so the retry keeps
    // the first pair instead of clearing every mask plan.
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], secondMaskLayer: true, aboveSecondPair: "split" },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), ["K|0|0|0|a|1|0,0;30,0;30,30;0,30", "K|1|0|0|a|1|0,0;30,0;30,30;0,30"]);
    assert.deepEqual([...new Set(maskDiagnosticLayers(result))].sort(), ["Mask2", "Masked4"]);
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.filter((layer) => layer.hasMask === true).length, 1);
});

test("production export_lottie JSFL keeps a stage mask pair whose mask layer sits in a layer folder", async () => {
    // A folder parent only groups the mask; it must not read as a mask-on-mask relationship.
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], maskInFolder: true },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), ["K|0|0|0|a|1|0,0;30,0;30,30;0,30", "K|1|0|0|a|1|0,0;30,0;30,30;0,30"]);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.length, 1);
    assert.equal(animation.layers[0].hasMask, true);
});

test("production export_lottie JSFL keeps the first masked layer when only the second is unsupported", async () => {
    // One mask over two masked layers: the second holds a static Graphic, which stays unsupported.
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "Inner" }],
        stageMask: { points: [maskPoints], secondMaskedLayer: true, secondMaskedSymbol: "Inner" },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), ["K|0|0|0|a|1|0,0;30,0;30,30;0,30", "K|1|0|0|a|1|0,0;30,0;30,30;0,30"]);
    // Only the unsupported second masked layer is diagnosed; the shared mask stays supported.
    assert.deepEqual([...new Set(maskDiagnosticLayers(result))].sort(), ["Masked2"]);
    assert.deepEqual(
        rowsByTag(result)("S").map((row) => decodeURIComponent(row.split("|")[3])),
        ["Masked", "Masked"],
    );
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.length, 1);
    assert.deepEqual(maskPathPoints(animation.layers[0].masksProperties?.[0]), maskPoints);
});

test("production export_lottie JSFL retries a shared mask stack pair by pair when every slot moves", async () => {
    // A growing layer above the mask moves both masked slots; each retry drops one pair and keeps
    // going, so the export completes with only the unaffected layer's rows and no mask rows.
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], secondMaskedLayer: true, aboveLayer: "split" },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.deepEqual([...new Set(maskDiagnosticLayers(result))].sort(), ["Mask", "Masked", "Masked2"]);
    assert.ok(rowsByTag(result)("S").every((row) => decodeURIComponent(row.split("|")[3]) === "Above"));
    const animation = convert(String(result)).animation;
    assert.ok(animation.layers.every((layer) => layer.hasMask !== true));
});

test("production export_lottie JSFL keeps a later masked layer when an earlier one is unsupported", async () => {
    // The unsupported middle pair must not stop the shared mask's later masked layer.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [{ name: "Inner" }],
        stageMask: {
            points: [maskPoints],
            secondMaskedLayer: true,
            thirdMaskedLayer: true,
            secondMaskedSymbol: "Inner",
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), ["K|0|0|0|a|1|0,0;30,0;30,30;0,30", "K|0|1|0|a|1|0,0;30,0;30,30;0,30"]);
    assert.deepEqual([...new Set(maskDiagnosticLayers(result))].sort(), ["Masked2"]);
    assert.deepEqual(
        rowsByTag(result)("S").map((row) => decodeURIComponent(row.split("|")[3])),
        ["Masked", "Masked3"],
    );
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.length, 2);
});
