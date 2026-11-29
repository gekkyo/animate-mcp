import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { rotation } from "./group-helpers.js";
import { runExportLottieJsfl } from "./harness.js";
import { assertUnchangedFromHead, stageLayerNames } from "./payload.js";

const maskPoints: [number, number][] = [
    [0, 0],
    [30, 0],
    [30, 30],
    [0, 30],
];
const movedPoints: [number, number][] = [
    [5, 5],
    [25, 5],
    [25, 25],
    [5, 25],
];
// A Shape-tween mask span's per-frame contours; a real morph changes the vertex count per frame
// (live probe verification-runs/mask-shape-tween-probe-20261129T073420Z).
const tweenFrame0: [number, number][] = [
    [0, 0],
    [40, 0],
    [40, 40],
    [0, 40],
];
const tweenFrame1: [number, number][] = [
    [0, 0],
    [35, 5],
    [45, 25],
    [20, 45],
    [-5, 25],
];
const tweenFrame2: [number, number][] = [
    [0, 0],
    [30, 0],
    [40, 20],
    [20, 40],
    [-10, 40],
    [-10, 20],
];
const tweenFrame3: [number, number][] = [
    [0, 0],
    [30, 0],
    [40, 20],
    [25, 40],
    [10, 45],
    [-10, 40],
    [-10, 20],
];

/**
 * Splits one extraction payload into rows by tag.
 * @param payload Raw JSFL extraction.
 * @returns Rows grouped by their first field.
 */
function rowsByTag(payload: unknown) {
    const rows = String(payload).split("\n");
    return (tag: string) => rows.filter((row) => row.startsWith(`${tag}|`));
}

/**
 * Lists the layers named by `mask` diagnostics.
 * @param payload Raw JSFL extraction.
 * @returns Decoded diagnostic layer names.
 */
function maskDiagnosticLayers(payload: unknown) {
    return rowsByTag(payload)("D")
        .filter((row) => row.split("|")[3] === "mask")
        .map((row) => decodeURIComponent(row.split("|")[2]));
}

/**
 * Asserts a rejected mask pair leaves no mask/symbol row and reports both layers as `mask`.
 * @param payload Raw JSFL extraction.
 * @param names Decoded layer names that must carry a `mask` diagnostic.
 */
function assertOmittedMaskPair(payload: unknown, names: string[]) {
    assert.deepEqual(rowsByTag(payload)("K"), []);
    assert.deepEqual(rowsByTag(payload)("S"), []);
    assert.ok(rowsByTag(payload)("D").every((row) => row.split("|")[3] === "mask"));
    for (const name of names) {
        assert.ok(maskDiagnosticLayers(payload).includes(name), `mask diagnostic names ${name}`);
    }
}

test("production export_lottie JSFL exports one static stage mask as the masked layer's masksProperties", async () => {
    const { result, error } = await runExportLottieJsfl({ stageMask: { points: [maskPoints] } });
    assert.equal(error, undefined);
    const byTag = rowsByTag(result);
    assert.deepEqual(
        byTag("S").map((row) => row.split("|").slice(0, 3).join("|")),
        ["S|0|0", "S|1|0"],
    );
    // The content keeps slot 0: the mask layer contributes no drawable row, so no sibling shifts.
    assert.deepEqual(byTag("K"), ["K|0|0|1|0,0;30,0;30,30;0,30", "K|1|0|1|0,0;30,0;30,30;0,30"]);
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

test("production export_lottie JSFL exports a Shape-tweened mask frame by frame from the copy", async () => {
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        stageMask: {
            points: [tweenFrame0],
            shapeTween: { start: 0, end: 2, points: [tweenFrame0, tweenFrame1, tweenFrame2] },
        },
    });
    assert.equal(error, undefined);
    // The original document reads the start shape on every frame, so the pair needs the copy.
    assert.ok(copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    assert.deepEqual(convertCalls, [[0, 0, 2]]);
    assert.deepEqual(rowsByTag(result)("K"), [
        "K|0|0|1|0,0;40,0;40,40;0,40",
        "K|1|0|1|0,0;35,5;45,25;20,45;-5,25",
        "K|2|0|1|0,0;30,0;40,20;20,40;-10,40;-10,20",
    ]);
    assert.deepEqual(rowsByTag(result)("D"), []);
    assert.deepEqual(stageLayerNames(result), ["Rectangle"]);
    const animation = convert(String(result)).animation;
    const mask = animation.layers[0].masksProperties?.[0];
    assert.equal(mask?.pt.a, 1);
    const keys = mask?.pt.k as { t: number; h?: number; s: { v: unknown[] }[] }[];
    assert.deepEqual(
        keys.map((key) => key.s[0].v.length),
        [6, 6, 6, 6],
    );
});

test("production export_lottie JSFL reads a Shape-tweened mask whose span starts before the range", async () => {
    const contours = [tweenFrame0, tweenFrame1, tweenFrame2, tweenFrame3];
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 4,
        startFrame: 2,
        endFrame: 4,
        stageMask: { points: [tweenFrame0], shapeTween: { start: 0, end: 3, points: contours } },
    });
    assert.equal(error, undefined);
    assert.ok(copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    // The span is converted whole, so the exported frames inside it read their own contour.
    assert.deepEqual(convertCalls, [[0, 0, 3]]);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 4).join("|")),
        ["K|1|0|1", "K|2|0|1", "K|3|0|1"],
    );
    assert.deepEqual(rowsByTag(result)("D"), []);
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    const keys = mask?.pt.k as { s: { v: unknown[] }[] }[];
    assert.deepEqual(
        keys.map((key) => key.s[0].v.length),
        [7, 7, 7, 7],
    );
});

test("production export_lottie JSFL holds a Shape-tweened mask's terminal contour after its span", async () => {
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 4,
        stageMask: {
            points: [tweenFrame0],
            shapeTween: { start: 1, end: 2, points: [tweenFrame1, tweenFrame2] },
        },
    });
    assert.equal(error, undefined);
    assert.ok(copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    assert.deepEqual(convertCalls, [[0, 1, 2]]);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 4).join("|")),
        ["K|0|0|1", "K|1|0|1", "K|2|0|1", "K|3|0|1"],
    );
    const rows = rowsByTag(result)("K").map((row) => row.split("|")[4]);
    assert.deepEqual(rows, [
        "0,0;40,0;40,40;0,40",
        "0,0;35,5;45,25;20,45;-5,25",
        "0,0;30,0;40,20;20,40;-10,40;-10,20",
        "0,0;30,0;40,20;20,40;-10,40;-10,20",
    ]);
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL omits a Shape-tweened mask when conversion leaves the span", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        convertFails: "noop",
        stageMask: {
            points: [tweenFrame0],
            shapeTween: { start: 0, end: 2, points: [tweenFrame0, tweenFrame1, tweenFrame2] },
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a Shape-tweened mask when no copy is available", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        pathURI: "",
        allowUnsaved: true,
        stageMask: {
            points: [tweenFrame0],
            shapeTween: { start: 0, end: 2, points: [tweenFrame0, tweenFrame1, tweenFrame2] },
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a static mask pair when the masked shape changes", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        stageMask: { points: [maskPoints], maskedFrames: [{}, { points: movedPoints }] },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a static mask pair when the masked shape's matrix moves", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        stageMask: {
            points: [maskPoints],
            maskedFrames: [{}, { matrix: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 0 } }],
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a Shape-tweened mask pair when the masked shape changes", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        stageMask: {
            points: [tweenFrame0],
            maskedFrames: [{}, { points: movedPoints }],
            shapeTween: { start: 0, end: 2, points: [tweenFrame0, tweenFrame1, tweenFrame2] },
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a Shape-tweened mask pair when the masked shape's matrix moves", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        stageMask: {
            points: [tweenFrame0],
            maskedFrames: [{}, { matrix: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 0 } }],
            shapeTween: { start: 0, end: 2, points: [tweenFrame0, tweenFrame1, tweenFrame2] },
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL exports a one-frame Shape-tween mask as a static mask", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 2,
        stageMask: { points: [tweenFrame0], shapeTween: { start: 0, end: 0, points: [tweenFrame0] } },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, []);
    assert.deepEqual(rowsByTag(result)("K"), ["K|0|0|1|0,0;40,0;40,40;0,40", "K|1|0|1|0,0;40,0;40,40;0,40"]);
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    assert.equal(mask?.pt.a, 0);
});

test("production export_lottie JSFL exports a two-frame Shape-tween mask span", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 2,
        stageMask: { points: [tweenFrame0], shapeTween: { start: 0, end: 1, points: [tweenFrame0, tweenFrame1] } },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[0, 0, 1]]);
    assert.deepEqual(rowsByTag(result)("K"), ["K|0|0|1|0,0;40,0;40,40;0,40", "K|1|0|1|0,0;35,5;45,25;20,45;-5,25"]);
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    assert.equal(mask?.pt.a, 1);
    const keys = mask?.pt.k as { s: { v: unknown[] }[] }[];
    assert.deepEqual(
        keys.map((key) => key.s[0].v.length),
        [5, 5, 5],
    );
});

test("production export_lottie JSFL exports two Shape-tween mask spans in one slot", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 4,
        stageMask: {
            points: [tweenFrame0],
            shapeTweens: [
                { start: 0, end: 1, points: [tweenFrame0, tweenFrame1] },
                { start: 2, end: 3, points: [tweenFrame2, tweenFrame3] },
            ],
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [
        [0, 0, 1],
        [0, 2, 3],
    ]);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 4).join("|")),
        ["K|0|0|1", "K|1|0|1", "K|2|0|1", "K|3|0|1"],
    );
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    assert.equal(mask?.pt.a, 1);
    const keys = mask?.pt.k as { t: number; s: { v: unknown[] }[] }[];
    assert.deepEqual(
        keys.map((key) => key.t),
        [0, 1, 2, 3, 4],
    );
});

test("production export_lottie JSFL reads a Shape-tween mask from a range that starts inside its hold", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 4,
        startFrame: 3,
        endFrame: 4,
        stageMask: { points: [tweenFrame0], shapeTween: { start: 0, end: 1, points: [tweenFrame0, tweenFrame1] } },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, []);
    assert.deepEqual(rowsByTag(result)("K"), [
        "K|2|0|1|0,0;35,5;45,25;20,45;-5,25",
        "K|3|0|1|0,0;35,5;45,25;20,45;-5,25",
    ]);
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    assert.equal(mask?.pt.a, 0);
});

test("production export_lottie JSFL omits a stroked mask and its content", async () => {
    const { result, error } = await runExportLottieJsfl({ stageMask: { points: [maskPoints], stroke: true } });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits an unsupported multiple masked-layer group", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], secondMaskedLayer: true },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked", "Masked2"]);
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
    assert.deepEqual(rowsByTag(result)("K"), ["K|1|0|1|0,0;30,0;30,30;0,30", "K|2|0|1|0,0;30,0;30,30;0,30"]);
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

test("production export_lottie JSFL omits a mask with more than one solid contour", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], extraSolidContour: true },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits both pairs when a scope holds two mask layers", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], secondMaskLayer: true },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked", "Mask2", "Masked3"]);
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
