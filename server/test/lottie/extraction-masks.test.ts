import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { shapeItems } from "./convert-helpers.js";
import { rotation } from "./group-helpers.js";
import { runExportLottieJsfl, type StageMatrix } from "./harness.js";
import { assertUnchangedFromHead, stageLayerNames } from "./payload.js";

const maskPoints: [number, number][] = [
    [0, 0],
    [30, 0],
    [30, 30],
    [0, 30],
];
// Stage instance masks stay single-contour; these definitions prove the stage gate rejects a real
// ring / two disjoint contours (not merely an invalid set that fails the island or open-contour rule).
const stageRing: [number, number][] = [
    [10, 10],
    [50, 10],
    [50, 50],
    [10, 50],
];
const stageRingHole: [number, number][] = [
    [20, 20],
    [20, 40],
    [40, 40],
    [40, 20],
];
const stageDisjointA: [number, number][] = [
    [0, 0],
    [20, 0],
    [20, 20],
    [0, 20],
];
const stageDisjointB: [number, number][] = [
    [30, 0],
    [50, 0],
    [50, 20],
    [30, 20],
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
 * Reads the static path points of one exported mask.
 * @param mask Exported mask property, or undefined.
 * @returns The mask's path points.
 */
function maskPathPoints(mask: { pt: { k: unknown } } | undefined): [number, number][] {
    assert.ok(mask, "the layer carries a mask");
    return (mask.pt.k as { v: [number, number][] }).v;
}

/**
 * Asserts a rejected mask pair leaves no mask/symbol row and reports both layers as `mask`.
 * @param payload Raw JSFL extraction.
 * @param names Decoded layer names that must carry a `mask` diagnostic.
 * @param label Optional case label added to failure messages.
 */
function assertOmittedMaskPair(payload: unknown, names: string[], label = "") {
    const where = label ? `${label}: ` : "";
    assert.deepEqual(rowsByTag(payload)("K"), [], `${where}no K row is written`);
    assert.deepEqual(rowsByTag(payload)("S"), [], `${where}no S row is written`);
    assert.ok(
        rowsByTag(payload)("D").every((row) => row.split("|")[3] === "mask"),
        `${where}every diagnostic is a mask diagnostic`,
    );
    for (const name of names) {
        assert.ok(maskDiagnosticLayers(payload).includes(name), `${where}mask diagnostic names ${name}`);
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
        "K|0|0|0|a|1|0,0;40,0;40,40;0,40",
        "K|1|0|0|a|1|0,0;35,5;45,25;20,45;-5,25",
        "K|2|0|0|a|1|0,0;30,0;40,20;20,40;-10,40;-10,20",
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
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 6).join("|")),
        ["K|1|0|0|a|1", "K|2|0|0|a|1", "K|3|0|0|a|1"],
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
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 6).join("|")),
        ["K|0|0|0|a|1", "K|1|0|0|a|1", "K|2|0|0|a|1", "K|3|0|0|a|1"],
    );
    const rows = rowsByTag(result)("K").map((row) => row.split("|")[6]);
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
    assert.deepEqual(rowsByTag(result)("K"), ["K|0|0|0|a|1|0,0;40,0;40,40;0,40", "K|1|0|0|a|1|0,0;40,0;40,40;0,40"]);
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
    assert.deepEqual(rowsByTag(result)("K"), [
        "K|0|0|0|a|1|0,0;40,0;40,40;0,40",
        "K|1|0|0|a|1|0,0;35,5;45,25;20,45;-5,25",
    ]);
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
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 6).join("|")),
        ["K|0|0|0|a|1", "K|1|0|0|a|1", "K|2|0|0|a|1", "K|3|0|0|a|1"],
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
        "K|2|0|0|a|1|0,0;35,5;45,25;20,45;-5,25",
        "K|3|0|0|a|1|0,0;35,5;45,25;20,45;-5,25",
    ]);
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    assert.equal(mask?.pt.a, 0);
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

test("production export_lottie JSFL exports two disjoint filled contours as additive mask entries", async () => {
    const secondFill: [number, number][] = [
        [50, 0],
        [80, 0],
        [80, 30],
        [50, 30],
    ];
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], maskFills: [secondFill] },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), [
        "K|0|0|0|a|1|0,0;30,0;30,30;0,30",
        "K|0|0|1|a|1|50,0;80,0;80,30;50,30",
        "K|1|0|0|a|1|0,0;30,0;30,30;0,30",
        "K|1|0|1|a|1|50,0;80,0;80,30;50,30",
    ]);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const masks = convert(String(result)).animation.layers[0].masksProperties ?? [];
    assert.deepEqual(
        masks.map((entry) => entry.mode),
        ["a", "a"],
    );
    assert.deepEqual((masks[1].pt.k as { v: [number, number][] }).v, secondFill);
});

test("production export_lottie JSFL exports a mask ring as an add and a subtract entry", async () => {
    const hole: [number, number][] = [
        [10, 10],
        [20, 10],
        [20, 20],
        [10, 20],
    ];
    const { result, error } = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], maskHoles: [hole] },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), [
        "K|0|0|0|a|1|0,0;30,0;30,30;0,30",
        "K|0|0|1|s|1|10,10;20,10;20,20;10,20",
        "K|1|0|0|a|1|0,0;30,0;30,30;0,30",
        "K|1|0|1|s|1|10,10;20,10;20,20;10,20",
    ]);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const masks = convert(String(result)).animation.layers[0].masksProperties ?? [];
    assert.deepEqual(
        masks.map((entry) => entry.mode),
        ["a", "s"],
    );
});

test("production export_lottie JSFL omits a mask whose hole leaves every filled contour", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: {
            points: [maskPoints],
            maskHoles: [
                [
                    [40, 40],
                    [50, 40],
                    [50, 50],
                    [40, 50],
                ],
            ],
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a mask with a filled contour nested in another", async () => {
    // Island: a second filled contour inside the first fill's bbox (nesting depth two).
    const { result, error } = await runExportLottieJsfl({
        stageMask: {
            points: [maskPoints],
            maskFills: [
                [
                    [5, 5],
                    [25, 5],
                    [25, 25],
                    [5, 25],
                ],
            ],
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a mask with a filled contour inside a hole", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: {
            points: [maskPoints],
            maskHoles: [
                [
                    [10, 10],
                    [24, 10],
                    [24, 24],
                    [10, 24],
                ],
            ],
            maskFills: [
                [
                    [12, 12],
                    [18, 12],
                    [18, 18],
                    [12, 18],
                ],
            ],
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL compares mask bboxes with inclusive edges", async () => {
    // Equal bboxes are nesting; a hole on the fill edge and an adjacent fill are allowed.
    const equal = await runExportLottieJsfl({
        stageMask: { points: [maskPoints], maskFills: [maskPoints] },
    });
    assert.equal(equal.error, undefined);
    assertOmittedMaskPair(equal.result, ["Mask", "Masked"]);
    const touching = await runExportLottieJsfl({
        stageMask: {
            points: [maskPoints],
            maskHoles: [
                [
                    [0, 0],
                    [10, 0],
                    [10, 10],
                    [0, 10],
                ],
            ],
            maskFills: [
                [
                    [30, 0],
                    [60, 0],
                    [60, 30],
                    [30, 30],
                ],
            ],
        },
    });
    assert.equal(touching.error, undefined);
    assert.deepEqual(
        rowsByTag(touching.result)("K")
            .filter((row) => row.split("|")[1] === "0")
            .map((row) => `${row.split("|")[3]}${row.split("|")[4]}`),
        ["0a", "1a", "2s"],
    );
});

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

// The harness symbol fixture's local contour is the stage rectangle (10,20)-(70,80).
const localMaskPoints: number[][] = [
    [10, 20],
    [70, 20],
    [70, 80],
    [10, 80],
];

/**
 * Applies an affine matrix to every coordinate pair of a contour, quadratic controls included.
 * @param points Contour points in symbol-local coordinates.
 * @param matrix Element matrix.
 * @returns Transformed stage points.
 */
function applyMatrix(points: number[][], matrix: StageMatrix): number[][] {
    return points.map((point) => {
        const transformed: number[] = [];
        for (let index = 0; index + 1 < point.length; index += 2) {
            transformed.push(
                matrix.a * point[index] + matrix.c * point[index + 1] + matrix.tx,
                matrix.b * point[index] + matrix.d * point[index + 1] + matrix.ty,
            );
        }
        return transformed;
    });
}

/**
 * Builds the matrix Animate reports for one authored pose.
 * Animate's `skewX` is the second axis angle, not a shear (docs/animate-quirks.md).
 * @param scaleX Horizontal scale.
 * @param scaleY Vertical scale.
 * @param rotationDegrees Rotation.
 * @param skewDegrees Extra second-axis angle.
 * @param tx Horizontal translation.
 * @param ty Vertical translation.
 * @returns Pose matrix.
 */
function poseMatrix(
    scaleX: number,
    scaleY: number,
    rotationDegrees: number,
    skewDegrees: number,
    tx: number,
    ty: number,
): StageMatrix {
    const rotationRadians = (rotationDegrees * Math.PI) / 180;
    const skewRadians = (skewDegrees * Math.PI) / 180;
    return {
        a: scaleX * Math.cos(rotationRadians),
        b: scaleX * Math.sin(rotationRadians),
        c: -scaleY * Math.sin(rotationRadians + skewRadians),
        d: scaleY * Math.cos(rotationRadians + skewRadians),
        tx,
        ty,
    };
}

/**
 * Reads the points of one K row.
 * @param row K row.
 * @returns Numeric contour points.
 */
function parseKPoints(row: string): number[][] {
    return row
        .split("|")[6]
        .split(";")
        .map((point) => point.split(",").map(Number));
}

/**
 * Asserts two contours match within a tolerance, including quadratic controls.
 * @param actual Actual contour.
 * @param expected Expected contour.
 * @param label Failure label.
 */
function assertContourClose(actual: number[][], expected: number[][], label: string) {
    assert.equal(actual.length, expected.length, `${label} keeps the vertex count`);
    for (const [pointIndex, point] of expected.entries()) {
        assert.equal(actual[pointIndex].length, point.length, `${label} point ${pointIndex} keeps its controls`);
        for (const [coordinate, value] of point.entries()) {
            assert.ok(
                Math.abs(actual[pointIndex][coordinate] - value) <= 1e-6,
                `${label} point ${pointIndex} coordinate ${coordinate}: ${actual[pointIndex][coordinate]} vs ${value}`,
            );
        }
    }
}

test("production export_lottie JSFL exports a static Graphic-instance stage mask in stage coordinates", async () => {
    const matrix = { a: 2, b: 0, c: 0, d: 2, tx: 50, ty: 30 };
    const { result, error, copyEvents } = await runExportLottieJsfl({
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskSym", matrix } },
    });
    assert.equal(error, undefined);
    // A static instance mask is read on the original; it never needs the disposable copy.
    assert.ok(!copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    const expected = applyMatrix(localMaskPoints, matrix);
    const kRows = rowsByTag(result)("K");
    assert.equal(kRows.length, 2);
    for (const row of kRows) {
        assert.deepEqual(parseKPoints(row), expected);
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
    assert.deepEqual(stageLayerNames(result), ["Rectangle"]);
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    assert.equal(mask?.pt.a, 0);
    assert.deepEqual(mask.pt.k.v, expected);
});

test("production export_lottie JSFL composes a symbol-local matrix into an instance mask contour", async () => {
    const innerMatrix = { a: 1, b: 0, c: 0, d: 1, tx: 15, ty: -10 };
    const matrix = { a: 1.5, b: 0.25, c: -0.5, d: 1.25, tx: 120, ty: 40 };
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskSym", onStage: false, shapeMatrix: innerMatrix }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskSym", matrix } },
    });
    assert.equal(error, undefined);
    const local = applyMatrix(localMaskPoints, innerMatrix);
    const expected = applyMatrix(local, matrix);
    assert.deepEqual(parseKPoints(rowsByTag(result)("K")[0]), expected);
});

test("production export_lottie JSFL keeps a curved instance mask's quadratic controls", async () => {
    const matrix = { a: 1.2, b: -0.3, c: 0.4, d: 0.9, tx: 300, ty: 90 };
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskCurve", onStage: false, edgeOverrides: [{ isLine: 0, control: [40, -10] }] }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskCurve", matrix } },
    });
    assert.equal(error, undefined);
    const local = [
        [10, 20, 40, -10],
        [70, 20],
        [70, 80],
        [10, 80],
    ];
    assert.deepEqual(parseKPoints(rowsByTag(result)("K")[0]), applyMatrix(local, matrix));
});

test("production export_lottie JSFL reads a Classic-tweened instance mask from the converted copy", async () => {
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 180, ty: 60 },
    ];
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskSym", span: { start: 0, end: 2, matrices } } },
    });
    assert.equal(error, undefined);
    assert.ok(copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    // The whole Classic span is converted; its converted frames still report tweenType "motion".
    assert.deepEqual(convertCalls, [[0, 0, 2]]);
    const kRows = rowsByTag(result)("K");
    assert.equal(kRows.length, 3);
    for (const [frame, row] of kRows.entries()) {
        assert.deepEqual(parseKPoints(row), applyMatrix(localMaskPoints, matrices[frame]));
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
    assert.deepEqual(stageLayerNames(result), ["Rectangle"]);
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    // Differing per-frame contours become an animated hold-key mask, as for a Shape span.
    assert.equal(mask?.pt.a, 1);
    const keys = mask?.pt.k as { h?: number; s: { v: number[][] }[] }[];
    assert.deepEqual(
        keys.map((key) => key.h),
        [1, 1, 1, undefined],
    );
});

test("production export_lottie JSFL applies a Classic span's eased scale, rotation and skew per frame", async () => {
    // The authoring pose progression a Classic span shows after conversion; the probe measured the
    // same conversion for a stage mask instance (verification-runs/mask-instance-probe-20261129T090101Z-props).
    const frames = 5;
    const ease = -60;
    const matrices: StageMatrix[] = Array.from({ length: frames }, (_, frame) => {
        const t = frame / (frames - 1);
        const progress = t + (ease / 100) * t * (1 - t);
        return poseMatrix(
            1 + 0.6 * progress,
            1 - 0.2 * progress,
            35 * progress,
            12 * progress,
            60 + 270 * progress,
            60 + 180 * progress,
        );
    });
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: frames,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", span: { start: 0, end: frames - 1, matrices } },
        },
    });
    assert.equal(error, undefined);
    // Expected contours come from the eased authored pose parameters, not from the fixture matrices,
    // so the transform under test is not the helper that built its input.
    const expectedContours = Array.from({ length: frames }, (_, frame) => {
        const t = frame / (frames - 1);
        const progress = t + (ease / 100) * t * (1 - t);
        const scaleX = 1 + 0.6 * progress;
        const scaleY = 1 - 0.2 * progress;
        const rotationRadians = (35 * progress * Math.PI) / 180;
        const skewRadians = (12 * progress * Math.PI) / 180;
        const tx = 60 + 270 * progress;
        const ty = 60 + 180 * progress;
        return localMaskPoints.map(([x, y]) => [
            scaleX * Math.cos(rotationRadians) * x - scaleY * Math.sin(rotationRadians + skewRadians) * y + tx,
            scaleX * Math.sin(rotationRadians) * x + scaleY * Math.cos(rotationRadians + skewRadians) * y + ty,
        ]);
    });
    const kRows = rowsByTag(result)("K");
    assert.equal(kRows.length, frames);
    for (const [frame, row] of kRows.entries()) {
        assertContourClose(parseKPoints(row), expectedContours[frame], `mask frame ${frame}`);
    }
    // The authored easing really bends the progression, so a linear-only readback cannot pass.
    const firstStep = Math.hypot(matrices[1].tx - matrices[0].tx, matrices[1].ty - matrices[0].ty);
    const lastStep = Math.hypot(
        matrices[frames - 1].tx - matrices[frames - 2].tx,
        matrices[frames - 1].ty - matrices[frames - 2].ty,
    );
    assert.ok(Math.abs(lastStep - firstStep) > 1, "the eased tween changes its per-frame step");
});

test("production export_lottie JSFL omits an instance mask that moves without a tween", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: {
                symbol: "MaskSym",
                matrices: [
                    { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 60 },
                    { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 60 },
                ],
            },
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL reads a Classic-tweened one-frame MovieClip mask from the converted copy", async () => {
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 60 },
    ];
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", span: { start: 0, end: 1, matrices } } },
    });
    assert.equal(error, undefined);
    // The one-frame MovieClip mask takes the same disposable-copy path as its Graphic twin.
    assert.ok(copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    assert.deepEqual(convertCalls, [[0, 0, 1]]);
    const kRows = rowsByTag(result)("K");
    assert.equal(kRows.length, 2);
    for (const [frame, row] of kRows.entries()) {
        assert.deepEqual(parseKPoints(row), applyMatrix(localMaskPoints, matrices[frame]));
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    assert.equal(mask?.pt.a, 1, "differing per-frame MovieClip mask contours become an animated mask");
});

test("production export_lottie JSFL omits a Classic-instance mask when no copy is available", async () => {
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 60 },
    ];
    const { result, error, copyEvents } = await runExportLottieJsfl({
        parentFrameCount: 2,
        pathURI: "",
        allowUnsaved: true,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskSym", span: { start: 0, end: 1, matrices } } },
    });
    assert.equal(error, undefined);
    // Without the copy the authored frames still read the start pose on every in-span frame, so the
    // pair is omitted rather than exported as a static mask.
    assert.ok(!copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL exports a static one-frame MovieClip-instance stage mask", async () => {
    const matrix = { a: 2, b: 0, c: 0, d: 2, tx: 50, ty: 30 };
    const { result, error } = await runExportLottieJsfl({
        // Only the MovieClip item exists; no Graphic twin or extra normal stage layer is involved.
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", matrix } },
    });
    assert.equal(error, undefined);
    const expected = applyMatrix(localMaskPoints, matrix);
    const kRows = rowsByTag(result)("K");
    assert.equal(kRows.length, 2);
    for (const row of kRows) {
        assert.deepEqual(parseKPoints(row), expected);
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
    assert.deepEqual(stageLayerNames(result), ["Rectangle"]);
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    assert.equal(mask?.pt.a, 0);
    assert.deepEqual(mask.pt.k.v, expected);
});

test("production export_lottie JSFL omits a multi-frame Graphic mask instance", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskMulti", onStage: false, contents: [["shape"], ["shape"]] }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMulti" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a mask instance with several filled contours", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "MaskTwo",
                onStage: false,
                innerContours: [
                    { points: stageDisjointA, fill: "solid" },
                    { points: stageDisjointB, fill: "solid" },
                ],
            },
        ],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskTwo" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a mask instance with a hole", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "MaskHole",
                onStage: false,
                innerContours: [
                    { points: stageRing, fill: "solid" },
                    { points: stageRingHole, fill: "noFill" },
                ],
            },
        ],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskHole" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a nested-symbol mask instance", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            { name: "MaskNested", onStage: false, contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false },
        ],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskNested" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a stroked mask instance", async () => {
    const stroke = {
        style: "solid",
        color: "#000000",
        alpha: 255,
        thickness: 1,
        capType: "none",
        joinType: "miter",
        miterLimit: 3,
    };
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "MaskStroke",
                onStage: false,
                edgeOverrides: Array.from({ length: 4 }, () => ({ stroke })),
            },
        ],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskStroke" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a mask instance whose symbol holds a mask or guide layer", async () => {
    for (const innerLayerType of ["mask", "guide"]) {
        const { result, error } = await runExportLottieJsfl({
            symbols: [{ name: "MaskInner", onStage: false, innerLayerType }],
            stageMask: { points: [maskPoints], instance: { symbol: "MaskInner" } },
        });
        assert.equal(error, undefined);
        assertOmittedMaskPair(result, ["Mask", "Masked"]);
    }
});

test("production export_lottie JSFL exports a single-frame Graphic mask without playback metadata", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 30 };
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskSym", matrix, loop: null, firstFrame: null } },
    });
    assert.equal(error, undefined);
    // A single-frame Graphic shows one contour in every playback mode, so the mask needs no
    // loop/firstFrame readback; a missing value must not turn the pair into `mask`.
    assert.deepEqual(rowsByTag(result)("D"), []);
    assert.equal(rowsByTag(result)("K").length, 2);
});

test("production export_lottie JSFL still omits a multi-frame Graphic mask without playback metadata", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskMulti", onStage: false, contents: [["shape"], ["shape"]] }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskMulti", loop: null, firstFrame: null },
        },
    });
    assert.equal(error, undefined);
    // A multi-frame Graphic has no single contour, so it stays `mask` even without playback metadata.
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

// Five eased frames whose per-frame instance matrices the copy conversion would write.
const classicSpanMatrices: StageMatrix[] = Array.from({ length: 5 }, (_, frame) =>
    poseMatrix(1 + 0.1 * frame, 1, 10 * frame, 4 * frame, 40 + 20 * frame, 40 + 10 * frame),
);

test("production export_lottie JSFL reads a Classic instance mask from a range that starts inside its span", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 5,
        startFrame: 3,
        endFrame: 5,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", span: { start: 0, end: 4, matrices: classicSpanMatrices } },
        },
    });
    assert.equal(error, undefined);
    // A range starting inside the span converts the whole span, so the exported frames read their own pose.
    assert.deepEqual(convertCalls, [[0, 0, 4]]);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["2", "3", "4"],
    );
    for (const [offset, row] of kRows.entries()) {
        assert.deepEqual(parseKPoints(row), applyMatrix(localMaskPoints, classicSpanMatrices[2 + offset]));
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL reads a Classic instance mask from a range that ends inside its span", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 5,
        startFrame: 1,
        endFrame: 3,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", span: { start: 0, end: 4, matrices: classicSpanMatrices } },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[0, 0, 4]]);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1", "2"],
    );
    for (const [frame, row] of kRows.entries()) {
        assert.deepEqual(parseKPoints(row), applyMatrix(localMaskPoints, classicSpanMatrices[frame]));
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL reads a Classic instance mask from a range inside its span", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 5,
        startFrame: 2,
        endFrame: 4,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", span: { start: 0, end: 4, matrices: classicSpanMatrices } },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[0, 0, 4]]);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["1", "2", "3"],
    );
    for (const [offset, row] of kRows.entries()) {
        assert.deepEqual(parseKPoints(row), applyMatrix(localMaskPoints, classicSpanMatrices[1 + offset]));
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL holds a Classic instance mask's terminal pose after its span", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 5,
        startFrame: 4,
        endFrame: 5,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", span: { start: 0, end: 2, matrices: classicSpanMatrices.slice(0, 3) } },
        },
    });
    assert.equal(error, undefined);
    // The span ends before the range, so no conversion is needed and the authored terminal pose holds.
    assert.deepEqual(convertCalls, []);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["3", "4"],
    );
    for (const row of kRows) {
        assert.deepEqual(parseKPoints(row), applyMatrix(localMaskPoints, classicSpanMatrices[2]));
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL reads a Classic instance mask whose span starts after the range", async () => {
    // The span covers frames 1-3; frame 0 is its lead hold at the span's start pose.
    const leadSpan = [classicSpanMatrices[1], classicSpanMatrices[2], classicSpanMatrices[3]];
    const spanContours = [leadSpan[0], leadSpan[0], leadSpan[1], leadSpan[2]];
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 5,
        startFrame: 1,
        endFrame: 4,
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskSym", span: { start: 1, end: 3, matrices: leadSpan } },
        },
    });
    assert.equal(error, undefined);
    // The leading frame holds the span's start pose; the converted span covers frames 1-2.
    assert.deepEqual(convertCalls, [[0, 1, 3]]);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1", "2", "3"],
    );
    for (const [frame, row] of kRows.entries()) {
        assert.deepEqual(parseKPoints(row), applyMatrix(localMaskPoints, spanContours[frame]));
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
    assert.deepEqual(stageLayerNames(result), ["Rectangle"]);
});

// Three horizontal poses of the masked layer's Graphic instance; the content moves across the mask.
const movingContentMatrices: StageMatrix[] = [
    { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 40 },
    { a: 1.2, b: 0, c: 0, d: 1.2, tx: 90, ty: 40 },
    { a: 1.2, b: 0.2, c: -0.2, d: 1.2, tx: 140, ty: 40 },
];

/**
 * Reads the points of one S row.
 * @param row S row.
 * @returns Numeric contour points.
 */
function parseSPoints(row: string): number[][] {
    return row
        .split("|")[6]
        .split(";")
        .map((point) => point.split(",").map(Number));
}

/**
 * Reads the one content contour key of an exported masked layer.
 * @param animation Exported Lottie animation.
 * @returns The shape item's path property.
 */
function maskedContentPath(animation: ReturnType<typeof convert>["animation"]) {
    const content = shapeItems(animation.layers[0]).find((item) => item.ty === "sh");
    assert.ok(content && content.ty === "sh", "the masked layer keeps its contour");
    return content.ks;
}

test("production export_lottie JSFL exports a Classic-tweened Graphic masked content per frame", async () => {
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentSym", span: { start: 0, end: 2, matrices: movingContentMatrices } },
        },
    });
    assert.equal(error, undefined);
    // The content span needs the disposable copy's converted per-frame matrices.
    assert.ok(copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    assert.deepEqual(convertCalls, [[1, 0, 2]]);
    // The mask stays static while the masked content moves.
    assert.deepEqual(rowsByTag(result)("K"), [
        "K|0|0|0|a|1|0,0;30,0;30,30;0,30",
        "K|1|0|0|a|1|0,0;30,0;30,30;0,30",
        "K|2|0|0|a|1|0,0;30,0;30,30;0,30",
    ]);
    const sRows = rowsByTag(result)("S");
    assert.deepEqual(
        sRows.map((row) => row.split("|").slice(0, 4).join("|")),
        ["S|0|0|Masked", "S|1|0|Masked", "S|2|0|Masked"],
    );
    for (const [frame, row] of sRows.entries()) {
        assert.deepEqual(parseSPoints(row), applyMatrix(localMaskPoints, movingContentMatrices[frame]));
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
    assert.deepEqual(rowsByTag(result)("I"), []);
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.length, 1, "the mask layer emits no drawable layer");
    const layer = animation.layers[0];
    assert.equal(layer.hasMask, true, "the masked content carries hasMask");
    assert.equal(layer.masksProperties?.[0]?.pt.a, 0, "a static mask stays one path value");
    const path = maskedContentPath(animation);
    assert.equal(path.a, 1, "the moving content writes one hold key per frame");
    assert.deepEqual(
        path.k.map((key: { t: number }) => key.t),
        [0, 1, 2, 3],
    );
    assert.ok(
        path.k.slice(0, 3).every((key: { h?: number }) => key.h === 1),
        "each per-frame content key holds",
    );
});

test("production export_lottie JSFL exports moving masked content under a Shape-tween mask", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [tweenFrame0],
            shapeTween: { start: 0, end: 2, points: [tweenFrame0, tweenFrame1, tweenFrame2] },
            maskedInstance: { symbol: "ContentSym", span: { start: 0, end: 2, matrices: movingContentMatrices } },
        },
    });
    assert.equal(error, undefined);
    // The mask layer converts first, then the masked layer's content span.
    assert.deepEqual(convertCalls, [
        [0, 0, 2],
        [1, 0, 2],
    ]);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 3).join("|")),
        ["K|0|0", "K|1|0", "K|2|0"],
    );
    const sRows = rowsByTag(result)("S");
    assert.equal(sRows.length, 3);
    for (const [frame, row] of sRows.entries()) {
        assert.deepEqual(parseSPoints(row), applyMatrix(localMaskPoints, movingContentMatrices[frame]));
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
    const mask = convert(String(result)).animation.layers[0].masksProperties?.[0];
    assert.equal(mask?.pt.a, 1, "the Shape-tween mask stays animated");
});

test("production export_lottie JSFL reads moving masked content whose span starts after the range", async () => {
    // The span covers frames 1-2; frame 0 is its lead hold at the span's start pose.
    const spanMatrices = [movingContentMatrices[0], movingContentMatrices[1]];
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentSym", span: { start: 1, end: 2, matrices: spanMatrices } },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[1, 1, 2]]);
    const sRows = rowsByTag(result)("S");
    assert.deepEqual(
        sRows.map((row) => row.split("|")[1]),
        ["0", "1", "2"],
    );
    const expected = [
        applyMatrix(localMaskPoints, spanMatrices[0]),
        applyMatrix(localMaskPoints, spanMatrices[0]),
        applyMatrix(localMaskPoints, spanMatrices[1]),
    ];
    for (const [frame, row] of sRows.entries()) {
        assert.deepEqual(parseSPoints(row), expected[frame]);
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL reads moving masked content from a range that ends mid-tween", async () => {
    const midTweenMatrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 40 },
        { a: 1.1, b: 0, c: 0, d: 1.1, tx: 70, ty: 40 },
        { a: 1.2, b: 0.1, c: -0.1, d: 1.2, tx: 100, ty: 40 },
        { a: 1.3, b: 0.2, c: -0.2, d: 1.3, tx: 130, ty: 40 },
    ];
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 5,
        startFrame: 1,
        endFrame: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentSym", span: { start: 0, end: 3, matrices: midTweenMatrices } },
        },
    });
    assert.equal(error, undefined);
    // The whole span converts, so the exported frames read their own pose.
    assert.deepEqual(convertCalls, [[1, 0, 3]]);
    const sRows = rowsByTag(result)("S");
    assert.equal(sRows.length, 3);
    for (const [offset, row] of sRows.entries()) {
        assert.deepEqual(parseSPoints(row), applyMatrix(localMaskPoints, midTweenMatrices[offset]));
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL reads moving masked content from a one-frame range inside its span", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        startFrame: 2,
        endFrame: 2,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentSym", span: { start: 0, end: 2, matrices: movingContentMatrices } },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[1, 0, 2]]);
    assert.deepEqual(rowsByTag(result)("K").length, 1);
    const sRows = rowsByTag(result)("S");
    assert.equal(sRows.length, 1);
    assert.deepEqual(parseSPoints(sRows[0]), applyMatrix(localMaskPoints, movingContentMatrices[1]));
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL omits a graphic content move without a Classic span", async () => {
    // Frame-by-frame poses are outside the slice: only a Classic span names a moving content.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentSym", matrices: movingContentMatrices },
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a non-Graphic moving content", async () => {
    for (const content of [
        { name: "ContentMc", itemType: "movie clip" },
        { name: "ContentMulti", contents: [["shape"], ["shape"]] },
    ]) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: 3,
            symbols: [{ ...content, onStage: false }],
            stageMask: {
                points: [maskPoints],
                maskedInstance: {
                    symbol: content.name,
                    span: {
                        start: 0,
                        end: 2,
                        matrices: [movingContentMatrices[0], movingContentMatrices[1], movingContentMatrices[2]],
                    },
                },
            },
        });
        assert.equal(error, undefined);
        assertOmittedMaskPair(result, ["Mask", "Masked"]);
    }
});

test("production export_lottie JSFL omits a Shape-tweened or Classic raw-shape masked content", async () => {
    for (const maskedTween of ["shape", "motion"] as const) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: 3,
            stageMask: { points: [maskPoints], maskedTween },
        });
        assert.equal(error, undefined);
        assertOmittedMaskPair(result, ["Mask", "Masked"]);
    }
});

test("production export_lottie JSFL omits a moving content whose symbol contour is unsupported", async () => {
    const stroke = {
        style: "solid",
        color: "#000000",
        alpha: 255,
        thickness: 1,
        capType: "none",
        joinType: "miter",
        miterLimit: 3,
    };
    const cases = [
        {
            name: "ContentTwo",
            onStage: false,
            innerContours: [
                { points: stageDisjointA, fill: "solid" as const },
                { points: stageDisjointB, fill: "solid" as const },
            ],
        },
        {
            name: "ContentHole",
            onStage: false,
            innerContours: [
                { points: stageRing, fill: "solid" as const },
                { points: stageRingHole, fill: "noFill" as const },
            ],
        },
        {
            name: "ContentStroke",
            onStage: false,
            edgeOverrides: Array.from({ length: 4 }, () => ({ stroke })),
        },
        { name: "ContentGuide", onStage: false, innerLayerType: "guide" },
        { name: "ContentNested", onStage: false, contents: [["nested:Inner"]] },
    ];
    for (const content of cases) {
        const { result, error, convertCalls } = await runExportLottieJsfl({
            parentFrameCount: 3,
            symbols: [...cases, { name: "Inner", onStage: false }],
            stageMask: {
                points: [maskPoints],
                maskedInstance: {
                    symbol: content.name,
                    span: { start: 0, end: 2, matrices: movingContentMatrices },
                },
            },
        });
        assert.equal(error, undefined);
        // The span converts; the shared content-symbol guard then rejects the pair.
        assert.deepEqual(convertCalls, [[1, 0, 2]], `${content.name} reaches the content guard`);
        assertOmittedMaskPair(result, ["Mask", "Masked"]);
    }
});

test("production export_lottie JSFL omits a moving content with an alpha effect", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: {
                symbol: "ContentSym",
                span: { start: 0, end: 2, matrices: movingContentMatrices },
                alpha: 50,
            },
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a range that mixes moving instance content with a raw shape", async () => {
    // The span covers frames 1-2; the lead keyframe is replaced by a raw shape, which is frame-by-
    // frame content and outside the one-kind slice.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: {
                symbol: "ContentSym",
                span: { start: 1, end: 2, matrices: [movingContentMatrices[0], movingContentMatrices[1]] },
            },
            maskedFrames: [{ points: movedPoints }, {}, {}],
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL holds moving masked content's terminal pose after its span", async () => {
    // A two-frame span; the later exported frames hold the converted terminal pose.
    const spanMatrices = [movingContentMatrices[0], movingContentMatrices[1]];
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentSym", span: { start: 0, end: 1, matrices: spanMatrices } },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[1, 0, 1]]);
    const sRows = rowsByTag(result)("S");
    assert.deepEqual(
        sRows.map((row) => row.split("|")[1]),
        ["0", "1", "2", "3"],
    );
    const expected = [0, 1, 1, 1].map((matrix) => applyMatrix(localMaskPoints, spanMatrices[matrix]));
    for (const [frame, row] of sRows.entries()) {
        assert.deepEqual(parseSPoints(row), expected[frame]);
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL omits a content pose change on a plain keyframe after the span", async () => {
    // The layer has one converted Classic span; a plain keyframe then jumps the instance's pose.
    // Frame-by-frame content stays unsupported instead of being read as the span's tail hold.
    const spanMatrices = [movingContentMatrices[0], movingContentMatrices[1]];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: {
                symbol: "ContentSym",
                span: { start: 0, end: 1, matrices: spanMatrices },
                laterKeyframe: { frame: 2, matrix: movingContentMatrices[2] },
            },
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL exports the held terminal pose of a content span before the range", async () => {
    // The tween covers frames 0-1 and lies before the exported range, so no span is converted; the
    // held terminal keyframe is still a supported static masked content.
    const spanMatrices = [movingContentMatrices[0], movingContentMatrices[1]];
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        startFrame: 3,
        endFrame: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentSym", span: { start: 0, end: 1, matrices: spanMatrices } },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, []);
    assert.deepEqual(rowsByTag(result)("K"), ["K|2|0|0|a|1|0,0;30,0;30,30;0,30"]);
    const sRows = rowsByTag(result)("S");
    assert.deepEqual(
        sRows.map((row) => row.split("|").slice(0, 2).join("|")),
        ["S|2"],
    );
    assert.deepEqual(parseSPoints(sRows[0]), applyMatrix(localMaskPoints, spanMatrices[1]));
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL exports a hold after a three-frame content span", async () => {
    const spanMatrices = movingContentMatrices;
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 4,
        startFrame: 4,
        endFrame: 4,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentSym", span: { start: 0, end: 2, matrices: spanMatrices } },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, []);
    assert.deepEqual(rowsByTag(result)("K"), ["K|3|0|0|a|1|0,0;30,0;30,30;0,30"]);
    const sRows = rowsByTag(result)("S");
    assert.deepEqual(parseSPoints(sRows[0]), applyMatrix(localMaskPoints, spanMatrices[2]));
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL omits a one-frame content span that never tweens", async () => {
    // start == end is a single keyframe, not a Classic span; a static Graphic content stays out.
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: {
                symbol: "ContentSym",
                span: { start: 0, end: 0, matrices: [movingContentMatrices[0]] },
            },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, []);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL exports a range starting on the terminal keyframe of a content span", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        startFrame: 3,
        endFrame: 3,
        symbols: [{ name: "ContentSym", onStage: false }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentSym", span: { start: 0, end: 2, matrices: movingContentMatrices } },
        },
    });
    assert.equal(error, undefined);
    // The terminal keyframe is not tweened, so the range never takes the copy; the authored span
    // still proves the keyframe is its held terminal pose.
    assert.deepEqual(convertCalls, []);
    assert.deepEqual(rowsByTag(result)("K"), ["K|2|0|0|a|1|0,0;30,0;30,30;0,30"]);
    const sRows = rowsByTag(result)("S");
    assert.deepEqual(parseSPoints(sRows[0]), applyMatrix(localMaskPoints, movingContentMatrices[2]));
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL reads two pairs with different frame ranges from a range inside a span", async () => {
    // The first pair is static; the second mask's Shape span starts before the exported range.
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        startFrame: 2,
        endFrame: 3,
        stageMask: {
            points: [maskPoints],
            secondMaskLayer: true,
            secondMask: { shapeTween: { start: 0, end: 2, points: [tweenFrame0, tweenFrame1, tweenFrame2] } },
        },
    });
    assert.equal(error, undefined);
    // Only the second mask layer (index 2) converts; its whole span is converted.
    assert.deepEqual(convertCalls, [[2, 0, 2]]);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 7).join("|")),
        [
            "K|1|0|0|a|1|0,0;30,0;30,30;0,30",
            "K|1|1|0|a|1|0,0;35,5;45,25;20,45;-5,25",
            "K|2|0|0|a|1|0,0;30,0;30,30;0,30",
            "K|2|1|0|a|1|0,0;30,0;40,20;20,40;-10,40;-10,20",
        ],
    );
    assert.deepEqual(rowsByTag(result)("D"), []);
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.length, 2);
    const keyed = animation.layers[1].masksProperties?.[0]?.pt;
    assert.equal(keyed?.a, 1);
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

// A ring's additive fill plus its subtractive hole; the hole is an interior no-fill contour.
const ringFill: [number, number][] = [
    [0, 0],
    [40, 0],
    [40, 40],
    [0, 40],
];
const ringHole: [number, number][] = [
    [10, 10],
    [30, 10],
    [30, 30],
    [10, 30],
];

/**
 * Formats one contour's points for a K row.
 * @param points Contour points.
 * @returns Semicolon-separated points.
 */
function contourText(points: [number, number][]): string {
    return points.map((point) => point.join(",")).join(";");
}

test("production export_lottie JSFL exports a three-frame multi-contour Shape span", async () => {
    const fill0 = ringFill;
    const hole0 = ringHole;
    const fill1: [number, number][] = [
        [0, 0],
        [45, 0],
        [45, 45],
        [0, 45],
    ];
    const hole1: [number, number][] = [
        [12, 12],
        [28, 12],
        [28, 28],
        [12, 28],
    ];
    const fill2: [number, number][] = [
        [0, 0],
        [35, 0],
        [45, 20],
        [20, 45],
        [-5, 25],
    ];
    const hole2: [number, number][] = [
        [10, 10],
        [25, 10],
        [25, 25],
        [10, 25],
    ];
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        stageMask: {
            points: [fill0],
            maskHoles: [hole0],
            shapeTweenSets: [
                {
                    start: 0,
                    end: 2,
                    frames: [
                        { fills: [fill0], holes: [hole0] },
                        { fills: [fill1], holes: [hole1] },
                        { fills: [fill2], holes: [hole2] },
                    ],
                },
            ],
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[0, 0, 2]]);
    assert.deepEqual(rowsByTag(result)("K"), [
        `K|0|0|0|a|1|${contourText(fill0)}`,
        `K|0|0|1|s|1|${contourText(hole0)}`,
        `K|1|0|0|a|1|${contourText(fill1)}`,
        `K|1|0|1|s|1|${contourText(hole1)}`,
        `K|2|0|0|a|1|${contourText(fill2)}`,
        `K|2|0|1|s|1|${contourText(hole2)}`,
    ]);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const masks = convert(String(result)).animation.layers[0].masksProperties ?? [];
    assert.deepEqual(
        masks.map((entry) => [entry.mode, entry.pt.a]),
        [
            ["a", 1],
            ["s", 1],
        ],
    );
    const addKeys = masks[0].pt.k as { s: { v: [number, number][] }[] }[];
    const holeKeys = masks[1].pt.k as { s: { v: [number, number][] }[] }[];
    // Each entry pads to its own maximum contour length.
    assert.deepEqual(
        addKeys.map((key) => key.s[0].v.length),
        [5, 5, 5, 5],
    );
    assert.deepEqual(
        holeKeys.map((key) => key.s[0].v.length),
        [4, 4, 4, 4],
    );
});

test("production export_lottie JSFL omits a multi-contour Shape span whose counts change", async () => {
    const fill0 = ringFill;
    const hole0 = ringHole;
    const secondFill: [number, number][] = [
        [50, 0],
        [80, 0],
        [80, 30],
        [50, 30],
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        stageMask: {
            points: [fill0],
            maskHoles: [hole0],
            shapeTweenSets: [
                {
                    start: 0,
                    end: 2,
                    frames: [
                        { fills: [fill0], holes: [hole0] },
                        { fills: [fill0, secondFill], holes: [hole0] },
                        { fills: [fill0], holes: [hole0] },
                    ],
                },
            ],
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a Shape span whose hole leaves its fill", async () => {
    // The hole leaves the filled contour on the middle baked frame, so that frame is no one mask.
    const escapedHole: [number, number][] = [
        [60, 60],
        [70, 60],
        [70, 70],
        [60, 70],
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        stageMask: {
            points: [ringFill],
            maskHoles: [ringHole],
            shapeTweenSets: [
                {
                    start: 0,
                    end: 2,
                    frames: [
                        { fills: [ringFill], holes: [ringHole] },
                        { fills: [ringFill], holes: [escapedHole] },
                        { fills: [ringFill], holes: [ringHole] },
                    ],
                },
            ],
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a Shape span whose hole count changes", async () => {
    // The fill count stays one, so only the separate hole count check can refuse this span.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        stageMask: {
            points: [ringFill],
            maskHoles: [ringHole],
            shapeTweenSets: [
                {
                    start: 0,
                    end: 2,
                    frames: [
                        { fills: [ringFill], holes: [ringHole] },
                        { fills: [ringFill], holes: [] },
                        { fills: [ringFill], holes: [ringHole] },
                    ],
                },
            ],
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a multi-contour Shape span whose contours reorder", async () => {
    // Animate may bake the span's contours in a new order; pairing by position would morph one
    // contour into the other, so an unverifiable order omits the pair.
    const otherFill: [number, number][] = [
        [50, 0],
        [90, 0],
        [90, 40],
        [50, 40],
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        stageMask: {
            points: [ringFill],
            maskFills: [otherFill],
            shapeTweenSets: [
                {
                    start: 0,
                    end: 2,
                    frames: [
                        { fills: [ringFill, otherFill], holes: [] },
                        { fills: [otherFill, ringFill], holes: [] },
                        { fills: [ringFill, otherFill], holes: [] },
                    ],
                },
            ],
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL duplicates a multi-contour mask for every masked layer", async () => {
    const secondFill: [number, number][] = [
        [50, 0],
        [90, 0],
        [90, 40],
        [50, 40],
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        stageMask: {
            points: [ringFill],
            maskFills: [secondFill],
            maskHoles: [ringHole],
            secondMaskedLayer: true,
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), [
        `K|0|0|0|a|1|${contourText(ringFill)}`,
        `K|0|0|1|a|1|${contourText(secondFill)}`,
        `K|0|0|2|s|1|${contourText(ringHole)}`,
        `K|0|1|0|a|1|${contourText(ringFill)}`,
        `K|0|1|1|a|1|${contourText(secondFill)}`,
        `K|0|1|2|s|1|${contourText(ringHole)}`,
    ]);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const animation = convert(String(result)).animation;
    assert.equal(animation.layers.length, 2);
    for (const layer of animation.layers) {
        assert.deepEqual(
            layer.masksProperties?.map((entry) => entry.mode),
            ["a", "a", "s"],
        );
    }
});

test("production export_lottie JSFL exports a one-frame multi-contour Shape set as a static mask", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 2,
        stageMask: {
            points: [ringFill],
            maskHoles: [ringHole],
            shapeTweenSets: [{ start: 0, end: 0, frames: [{ fills: [ringFill], holes: [ringHole] }] }],
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, []);
    assert.deepEqual(rowsByTag(result)("K"), [
        `K|0|0|0|a|1|${contourText(ringFill)}`,
        `K|0|0|1|s|1|${contourText(ringHole)}`,
        `K|1|0|0|a|1|${contourText(ringFill)}`,
        `K|1|0|1|s|1|${contourText(ringHole)}`,
    ]);
    const masks = convert(String(result)).animation.layers[0].masksProperties ?? [];
    assert.deepEqual(
        masks.map((entry) => [entry.mode, entry.pt.a]),
        [
            ["a", 0],
            ["s", 0],
        ],
    );
});

test("production export_lottie JSFL exports a two-frame multi-contour Shape span", async () => {
    const movedFill: [number, number][] = [
        [0, 0],
        [45, 0],
        [45, 45],
        [0, 45],
    ];
    const movedHole: [number, number][] = [
        [12, 12],
        [28, 12],
        [28, 28],
        [12, 28],
    ];
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 2,
        stageMask: {
            points: [ringFill],
            maskHoles: [ringHole],
            shapeTweenSets: [
                {
                    start: 0,
                    end: 1,
                    frames: [
                        { fills: [ringFill], holes: [ringHole] },
                        { fills: [movedFill], holes: [movedHole] },
                    ],
                },
            ],
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[0, 0, 1]]);
    assert.deepEqual(rowsByTag(result)("K"), [
        `K|0|0|0|a|1|${contourText(ringFill)}`,
        `K|0|0|1|s|1|${contourText(ringHole)}`,
        `K|1|0|0|a|1|${contourText(movedFill)}`,
        `K|1|0|1|s|1|${contourText(movedHole)}`,
    ]);
});

test("production export_lottie JSFL omits a multi-contour mask whose hole moves without a span", async () => {
    const movedHole: [number, number][] = [
        [12, 12],
        [28, 12],
        [28, 28],
        [12, 28],
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        stageMask: { points: [ringFill], maskHoles: [ringHole], maskFrameSets: [{}, { holes: [movedHole] }] },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL reads a multi-contour mask in a nonzero exported range", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        startFrame: 2,
        endFrame: 3,
        stageMask: { points: [ringFill], maskHoles: [ringHole] },
    });
    assert.equal(error, undefined);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 4).join("|")),
        ["K|1|0|0", "K|1|0|1", "K|2|0|0", "K|2|0|1"],
    );
    const masks = convert(String(result)).animation.layers[0].masksProperties ?? [];
    assert.deepEqual(
        masks.map((entry) => entry.mode),
        ["a", "s"],
    );
});

test("production export_lottie JSFL reads a multi-contour Shape span from a range inside it", async () => {
    const fill1: [number, number][] = [
        [0, 0],
        [45, 0],
        [45, 45],
        [0, 45],
    ];
    const hole1: [number, number][] = [
        [12, 12],
        [28, 12],
        [28, 28],
        [12, 28],
    ];
    const fill2: [number, number][] = [
        [0, 0],
        [35, 0],
        [45, 20],
        [20, 45],
        [-5, 25],
    ];
    const fill3: [number, number][] = [
        [0, 0],
        [40, 0],
        [40, 40],
        [0, 40],
    ];
    const hole2: [number, number][] = [
        [14, 14],
        [26, 14],
        [26, 26],
        [14, 26],
    ];
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 4,
        startFrame: 2,
        endFrame: 3,
        stageMask: {
            points: [ringFill],
            maskHoles: [ringHole],
            shapeTweenSets: [
                {
                    start: 0,
                    end: 3,
                    frames: [
                        { fills: [ringFill], holes: [ringHole] },
                        { fills: [fill1], holes: [hole1] },
                        { fills: [fill2], holes: [hole2] },
                        { fills: [fill3], holes: [ringHole] },
                    ],
                },
            ],
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[0, 0, 3]]);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 4).join("|")),
        ["K|1|0|0", "K|1|0|1", "K|2|0|0", "K|2|0|1"],
    );
    const masks = convert(String(result)).animation.layers[0].masksProperties ?? [];
    assert.deepEqual(
        masks.map((entry) => [entry.mode, entry.pt.a]),
        [
            ["a", 1],
            ["s", 1],
        ],
    );
});

test("production export_lottie JSFL keeps a supported pair when another multi-contour mask is bad", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageMask: {
            points: [maskPoints],
            secondMaskLayer: true,
            secondMask: {
                points: [ringFill],
                maskHoles: [
                    [
                        [60, 60],
                        [70, 60],
                        [70, 70],
                        [60, 70],
                    ],
                ],
            },
        },
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), ["K|0|0|0|a|1|0,0;30,0;30,30;0,30", "K|1|0|0|a|1|0,0;30,0;30,30;0,30"]);
    assert.deepEqual([...new Set(maskDiagnosticLayers(result))].sort(), ["Mask2", "Masked4"]);
});

test("production export_lottie JSFL keeps a stage mask when the masked raw shape has a non-translation matrix", async () => {
    // The stage reads a raw masked shape in stage coordinates and ignores its DOMShape matrix, so
    // its S row cannot be dropped and the K row still has a slot. Only a symbol scope applies it.
    const { result, error } = await runExportLottieJsfl({
        stageMask: {
            points: [maskPoints],
            maskedFrames: [{ matrix: { a: 2, b: 0, c: 0, d: 2, tx: 0, ty: 0 } }],
        },
    });
    assert.equal(error, undefined);
    assert.equal(rowsByTag(result)("K").length, 2);
    assert.deepEqual(maskDiagnosticLayers(result), []);
    const converted = convert(String(result));
    assert.deepEqual(converted.animation.layers[0].masksProperties?.[0].pt.k, {
        c: true,
        v: [
            [0, 0],
            [30, 0],
            [30, 30],
            [0, 30],
        ],
        i: [
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
        ],
        o: [
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
        ],
    });
});

test("production export_lottie JSFL applies a one-frame MovieClip mask's rotation and scale", async () => {
    const matrix = poseMatrix(1.2, 0.8, 20, 0, 63, 461.95);
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", matrix } },
    });
    assert.equal(error, undefined);
    const expected = applyMatrix(localMaskPoints, matrix);
    for (const row of rowsByTag(result)("K")) {
        assert.deepEqual(parseKPoints(row), expected);
    }
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL composes a one-frame MovieClip mask's inner shape offset", async () => {
    const innerMatrix = { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 15 };
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 188 };
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip", shapeMatrix: innerMatrix }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", matrix } },
    });
    assert.equal(error, undefined);
    const expected = applyMatrix(applyMatrix(localMaskPoints, innerMatrix), matrix);
    assert.deepEqual(parseKPoints(rowsByTag(result)("K")[0]), expected);
});

test("production export_lottie JSFL reads a one-frame MovieClip mask authored with convertToSymbol center", async () => {
    // convertToSymbol("center") leaves the inner element matrix identity, centres the contour on the
    // symbol origin and compensates in the instance matrix (probe ...-rerun3-20261129T231310Z).
    const centered: [number, number][] = [
        [-40, -30],
        [40, -30],
        [40, 30],
        [-40, 30],
    ];
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 100, ty: 50 };
    const { result, error } = await runExportLottieJsfl({
        shapePoints: centered,
        symbols: [{ name: "MaskConvMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskConvMc", matrix } },
    });
    assert.equal(error, undefined);
    const expected = applyMatrix(centered, matrix);
    assert.deepEqual(parseKPoints(rowsByTag(result)("K")[0]), expected);
});

test("production export_lottie JSFL keeps a one-frame MovieClip mask's single-keyframe span static", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 60 };
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: {
            points: [maskPoints],
            instance: { symbol: "MaskMc", span: { start: 1, end: 1, matrices: [matrix] } },
        },
    });
    assert.equal(error, undefined);
    assert.ok(!copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    assert.deepEqual(convertCalls, []);
    const expected = applyMatrix(localMaskPoints, matrix);
    const kRows = rowsByTag(result)("K");
    assert.equal(kRows.length, 2);
    for (const row of kRows) {
        assert.deepEqual(parseKPoints(row), expected);
    }
});

test("production export_lottie JSFL reads a one-frame MovieClip mask's Classic span ending inside the range", async () => {
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 180, ty: 60 },
    ];
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        startFrame: 1,
        endFrame: 2,
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", span: { start: 0, end: 2, matrices } } },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[0, 0, 2]]);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1"],
    );
    for (const [frame, row] of kRows.entries()) {
        assert.deepEqual(parseKPoints(row), applyMatrix(localMaskPoints, matrices[frame]));
    }
});

test("production export_lottie JSFL reads a one-frame MovieClip mask's leading hold before its span", async () => {
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 60 },
    ];
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", span: { start: 1, end: 2, matrices } } },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[0, 1, 2]]);
    const expected = [matrices[0], matrices[0], matrices[1]];
    const kRows = rowsByTag(result)("K");
    assert.equal(kRows.length, 3);
    for (const [frame, row] of kRows.entries()) {
        assert.deepEqual(parseKPoints(row), applyMatrix(localMaskPoints, expected[frame]));
    }
});

test("production export_lottie JSFL omits a one-frame MovieClip mask with a non-tween keyframe after its span", async () => {
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 60 },
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: {
            points: [maskPoints],
            instance: {
                symbol: "MaskMc",
                span: { start: 0, end: 1, matrices },
                laterKeyframe: { frame: 2, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 210, ty: 60 } },
            },
        },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("convert writes the same masksProperties for MovieClip- and Graphic-instance mask rows", async () => {
    const matrix = { a: 1.2, b: 0.1, c: -0.2, d: 0.9, tx: 80, ty: 40 };
    const graphic = await runExportLottieJsfl({
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskSym", matrix } },
    });
    const clip = await runExportLottieJsfl({
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", matrix } },
    });
    assert.equal(graphic.error, undefined);
    assert.equal(clip.error, undefined);
    assert.deepEqual(
        convert(String(clip.result)).animation.layers[0].masksProperties,
        convert(String(graphic.result)).animation.layers[0].masksProperties,
    );
    assert.deepEqual(rowsByTag(clip.result)("D"), []);
});

test("production export_lottie JSFL omits a multi-frame MovieClip mask", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip", contents: [["shape"], ["shape"]] }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"], "multi-frame MovieClip");
});

test("production export_lottie JSFL omits a MovieClip mask with several filled contours", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "MaskMc",
                onStage: false,
                itemType: "movie clip",
                innerContours: [
                    { points: stageDisjointA, fill: "solid" },
                    { points: stageDisjointB, fill: "solid" },
                ],
            },
        ],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"], "several filled contours");
});

test("production export_lottie JSFL omits a nested definition used as a MovieClip mask", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            { name: "MaskMc", onStage: false, itemType: "movie clip", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false },
        ],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"], "nested symbol definition");
});

test("production export_lottie JSFL omits a MovieClip mask whose definition is not a raw shape", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip", contents: [["text"]] }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"], "non-raw-shape content");
});

test("production export_lottie JSFL omits a MovieClip mask with a stroked contour", async () => {
    const stroke = {
        style: "solid",
        color: "#000000",
        alpha: 255,
        thickness: 1,
        capType: "none",
        joinType: "miter",
        miterLimit: 3,
    };
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "MaskMc",
                onStage: false,
                itemType: "movie clip",
                edgeOverrides: Array.from({ length: 4 }, () => ({ stroke })),
            },
        ],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"], "stroked contour");
});

test("production export_lottie JSFL omits a MovieClip mask with a gradient contour", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip", gradientContent: true }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"], "gradient contour");
});

test("production export_lottie JSFL omits a MovieClip mask with an interior hole", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "MaskMc",
                onStage: false,
                itemType: "movie clip",
                innerContours: [
                    { points: stageRing, fill: "solid" },
                    { points: stageRingHole, fill: "noFill" },
                ],
            },
        ],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"], "interior hole");
});

test("production export_lottie JSFL takes no copy for an unsupported MovieClip Classic mask", async () => {
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 60 },
    ];
    const { result, error, copyEvents } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip", contents: [["shape"], ["shape"]] }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", span: { start: 0, end: 1, matrices } } },
    });
    assert.equal(error, undefined);
    // A multi-frame MovieClip target cannot be read after conversion, so the pair avoids the copy.
    assert.ok(!copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    assertOmittedMaskPair(result, ["Mask", "Masked"], "multi-frame MovieClip Classic span");
});

test("production export_lottie JSFL still omits a one-frame MovieClip as masked content", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "ContentMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], maskedInstance: { symbol: "ContentMc" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL reads a one-frame MovieClip mask's Classic span from a range starting inside it", async () => {
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 180, ty: 60 },
    ];
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 3,
        startFrame: 2,
        endFrame: 3,
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", span: { start: 0, end: 2, matrices } } },
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[0, 0, 2]]);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["1", "2"],
    );
    for (const [offset, row] of kRows.entries()) {
        assert.deepEqual(parseKPoints(row), applyMatrix(localMaskPoints, matrices[1 + offset]));
    }
});

test("production export_lottie JSFL omits a MovieClip mask with filters", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", filters: true } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a hidden MovieClip mask", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", visible: false } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL omits a MovieClip mask with a non-normal blend mode", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskMc", onStage: false, itemType: "movie clip" }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskMc", blendMode: "multiply" } },
    });
    assert.equal(error, undefined);
    assertOmittedMaskPair(result, ["Mask", "Masked"]);
});

test("production export_lottie JSFL keeps a Graphic mask with filters and a hidden flag", async () => {
    // The filters/visibility/blend gate is MovieClip-only: a Graphic mask keeps the existing rule.
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "MaskSym", onStage: false }],
        stageMask: { points: [maskPoints], instance: { symbol: "MaskSym", filters: true, visible: false } },
    });
    assert.equal(error, undefined);
    assert.equal(rowsByTag(result)("K").length, 2);
    assert.deepEqual(rowsByTag(result)("D"), []);
});

test("production export_lottie JSFL keeps a Classic-tweened MovieClip as masked content out", async () => {
    const matrices: StageMatrix[] = [
        { a: 1, b: 0, c: 0, d: 1, tx: 60, ty: 60 },
        { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 60 },
    ];
    const { result, error, copyEvents } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [{ name: "ContentMc", onStage: false, itemType: "movie clip" }],
        stageMask: {
            points: [maskPoints],
            maskedInstance: { symbol: "ContentMc", span: { start: 0, end: 1, matrices } },
        },
    });
    assert.equal(error, undefined);
    // The mask-side MovieClip allowance must not leak into masked content, even on a Classic span.
    assert.ok(!copyEvents.some((event) => event.startsWith("saveAsCopy:")));
    assertOmittedMaskPair(result, ["Mask", "Masked"], "MovieClip masked content span");
});

// Three eased Motion poses: frame 1 (110) is not the linear midpoint (120), so the exported rows
// must come from the sampled per-frame reads.
const motionMaskMatrices: StageMatrix[] = [
    { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 40 },
    { a: 1, b: 0, c: 0, d: 1, tx: 110, ty: 40 },
    { a: 1, b: 0, c: 0, d: 1, tx: 200, ty: 40 },
];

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
