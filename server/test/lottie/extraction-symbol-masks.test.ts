import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { shapeItems } from "./convert-helpers.js";
import { runExportLottieJsfl } from "./harness.js";
import { stageLayerNames } from "./payload.js";
import type { SymbolFixture } from "./symbol-fixture.js";

const maskPoints: [number, number][] = [
    [0, 0],
    [40, 0],
    [40, 40],
    [0, 40],
];
const ringPoints: [number, number][] = [
    [80, 70],
    [220, 70],
    [220, 210],
    [80, 210],
];
const fillPoints: [number, number][] = [
    [270, 70],
    [420, 70],
    [420, 150],
    [270, 150],
];
const holePoints: [number, number][] = [
    [110, 100],
    [190, 100],
    [190, 180],
    [110, 180],
];

/**
 * Splits one extraction payload into rows by tag.
 * @param payload Raw JSFL extraction.
 * @returns Rows with the given tag.
 */
function rowsByTag(payload: unknown) {
    const rows = String(payload).split("\n");
    return (tag: string) => rows.filter((row) => row.startsWith(`${tag}|`));
}

type MaskedLayer = { masksProperties?: { pt: { k: unknown } }[] };

/**
 * Reads the static mask path points of one layer.
 * @param layer Lottie layer.
 * @param index Mask entry index.
 * @returns Mask vertices.
 */
function maskPointsOf(layer: MaskedLayer, index = 0): [number, number][] {
    const mask = layer.masksProperties?.[index];
    assert.ok(mask, `mask entry ${index} exists`);
    return (mask.pt.k as { v: [number, number][] }).v;
}

/**
 * Asserts one substituted layer keeps its contour and carries the symbol mask.
 * @param payload Raw JSFL extraction.
 * @param maskDiagnostics Expected number of `mask` diagnostics.
 * @returns The converted comp layer.
 */
function symbolMaskLayer(payload: unknown, maskDiagnostics = 0) {
    const result = convert(String(payload));
    assert.equal(
        rowsByTag(payload)("D").filter((row) => row.split("|")[3] === "mask").length,
        maskDiagnostics,
        "the symbol mask diagnostics match the supported subset",
    );
    const asset = result.animation.assets[0];
    assert.ok(asset, "the symbol definition becomes a comp asset");
    const layer = asset.layers[0];
    assert.ok(
        shapeItems(layer).some(({ ty }) => ty === "sh"),
        "the masked contour stays a shape item",
    );
    return layer;
}

test("production export_lottie JSFL exports a static Graphic symbol mask inside its A section", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [{ name: "SymMask", innerMask: { points: [maskPoints] } }],
    });
    assert.equal(error, undefined);
    // The stage holds one instance; the mask pair lives in the symbol section and writes symbol-local K rows.
    assert.match(String(result), /^A\|SymMask\|SymMask\|1\|0\|0$/m);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 5).join("|")),
        ["K|0|0|0|a"],
    );
    assert.match(String(result), /^S\|0\|0\|masked_shape\|/m);
    assert.ok(!rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    // The conversion attaches the mask to the comp's masked layer, not the stage precomp layer.
    assert.equal(stageLayerNames(result).length, 1);
    const layer = symbolMaskLayer(result);
    assert.equal(layer.hasMask, true);
    assert.equal(layer.masksProperties?.length, 1);
    assert.deepEqual(maskPointsOf(layer), maskPoints);
});

test("production export_lottie JSFL exports a static MovieClip symbol's multi-contour and hole mask", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymMulti",
                itemType: "movie clip",
                innerMask: { points: [ringPoints], fills: [fillPoints], holes: [holePoints] },
            },
        ],
    });
    assert.equal(error, undefined);
    // Adds precede the subtractive hole, with one row per entry on the frame.
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 5).join("|")),
        ["K|0|0|0|a", "K|0|0|1|a", "K|0|0|2|s"],
    );
    const layer = symbolMaskLayer(result);
    assert.deepEqual(
        layer.masksProperties?.map((mask) => mask.mode),
        ["a", "a", "s"],
    );
    assert.deepEqual(maskPointsOf(layer, 0), ringPoints);
    assert.deepEqual(maskPointsOf(layer, 1), fillPoints);
    assert.deepEqual(maskPointsOf(layer, 2), holePoints);
});

test("production export_lottie JSFL exports a symbol mask whose layer is inside a folder", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [{ name: "SymFolder", innerMask: { points: [maskPoints], folder: true } }],
    });
    assert.equal(error, undefined);
    assert.equal(rowsByTag(result)("K").length, 1);
    assert.ok(!rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    assert.deepEqual(maskPointsOf(symbolMaskLayer(result)), maskPoints);
});

test("production export_lottie JSFL exports a nested symbol's own mask unaffected by the outer instance", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymOuter",
                matrix: { a: 0.9, b: 0.3, c: -0.3, d: 0.9, tx: 480, ty: 20 },
                contents: [["nested:SymInner"]],
            },
            {
                name: "SymInner",
                onStage: false,
                innerMask: { points: [maskPoints] },
            },
        ],
    });
    assert.equal(error, undefined);
    // Inner's K row stays in Inner's own section and local coordinates; the outer matrix is not composed.
    const sections = String(result).split(/(?=^A\|)/m);
    const innerSection = sections.find((section) => section.startsWith("A|SymInner|"));
    assert.ok(innerSection, "the nested definition exports its own section");
    assert.match(innerSection ?? "", /^K\|0\|0\|0\|a\|1\|0,0;40,0;40,40;0,40$/m);
    const result2 = convert(String(result));
    const innerAsset = result2.animation.assets.find((asset) => asset.id === "comp_SymInner");
    assert.ok(innerAsset, "the nested definition is a shared comp");
    assert.deepEqual(maskPointsOf(innerAsset.layers[0]), maskPoints);
});

test("production export_lottie JSFL shares one masked comp across two instances of a symbol", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            { name: "SymShared", innerMask: { points: [maskPoints] } },
            { name: "SymShared", innerMask: { points: [maskPoints] } },
        ],
    });
    assert.equal(error, undefined);
    assert.equal(rowsByTag(result)("A").length, 1, "one A section per definition");
    assert.equal(rowsByTag(result)("K").length, 1, "one K row per exported symbol frame");
    const converted = convert(String(result));
    assert.equal(converted.animation.assets.length, 1, "both instances share one comp");
    assert.equal(converted.animation.layers.length, 2, "both stage instances keep a precomp layer");
    assert.deepEqual(
        converted.animation.layers.map((layer) => layer.refId),
        ["comp_SymShared", "comp_SymShared"],
    );
    assert.equal(converted.animation.assets[0].layers[0].hasMask, true);
});

test("production export_lottie JSFL exports two independent symbol mask stacks in one definition", async () => {
    const secondPoints: [number, number][] = [
        [300, 20],
        [360, 20],
        [360, 60],
        [300, 60],
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymStacks",
                innerMask: { points: [maskPoints], secondPoints: [secondPoints] },
            },
        ],
    });
    assert.equal(error, undefined);
    // Each masked slot gets its own entry index starting at 0.
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 5).join("|")),
        ["K|0|0|0|a", "K|0|1|0|a"],
    );
    const layer = convert(String(result)).animation.assets[0].layers[0];
    const maskedLayers = convert(String(result)).animation.assets[0].layers.filter(
        (candidate) => candidate.hasMask === true,
    );
    assert.equal(maskedLayers.length, 2, "both masked layers carry their own stack");
    assert.deepEqual(maskPointsOf(layer), maskPoints);
    assert.deepEqual(
        maskedLayers.map((candidate) => maskPointsOf(candidate)),
        [maskPoints, secondPoints],
    );
});

test("production export_lottie JSFL keeps a multi-frame symbol's static mask at symbol-local frames", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "SymTwo",
                innerMask: { points: [maskPoints, maskPoints] },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^A\|SymTwo\|SymTwo\|2\|0\|0$/m);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 5).join("|")),
        ["K|0|0|0|a", "K|1|0|0|a"],
    );
    const layer = symbolMaskLayer(result);
    assert.equal(layer.masksProperties?.[0].pt.a, 0, "identical symbol-local contours stay static");
});

test("production export_lottie JSFL shifts a mask-only symbol's content and mask by the viewport", async () => {
    const localMask: [number, number][] = [
        [-20, -30],
        [20, -30],
        [20, 10],
        [-20, 10],
    ];
    const localMasked: [number, number][] = [
        [-60, -70],
        [60, -70],
        [60, 30],
        [-60, 30],
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymNegative",
                innerMask: {
                    points: [localMask],
                    maskedRect: localMasked,
                },
            },
        ],
    });
    assert.equal(error, undefined);
    // The masked layer's minimum local corner is -60,-70, so the comp viewport adds its 1 px margin.
    const converted = convert(String(result));
    const maskedLayer = converted.animation.assets[0].layers.find((layer) => layer.hasMask === true);
    assert.ok(maskedLayer, "the masked layer stays in the comp");
    assert.deepEqual(
        maskPointsOf(maskedLayer),
        localMask.map(([x, y]) => [x + 61, y + 71]),
    );
    // The inner group transform moves the content with the same offset (the layer position is not used).
    const transform = shapeItems(maskedLayer).find((item) => item.ty === "tr");
    assert.deepEqual(transform?.p?.k?.slice(0, 2), [61, 71], "the masked content group carries the offset");
});

test("production export_lottie JSFL applies a translated symbol mask element matrix to the K contour", async () => {
    const translated: [number, number][] = maskPoints.map(([x, y]) => [x + 15, y + 25]);
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymMaskMatrix",
                innerMask: {
                    points: [maskPoints],
                    maskMatrix: { a: 1, b: 0, c: 0, d: 1, tx: 15, ty: 25 },
                },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.equal(rowsByTag(result)("K").length, 1);
    assert.deepEqual(maskPointsOf(symbolMaskLayer(result)), translated);
});

test("production export_lottie JSFL omits a symbol mask with a scaled mask element matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymScaledMask",
                innerMask: {
                    points: [maskPoints],
                    maskMatrix: { a: 2, b: 0, c: 0, d: 2, tx: 0, ty: 0 },
                },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    // The masked raw shape still exports; the omitted pair must not break conversion.
    assert.doesNotThrow(() => convert(String(result)));
});

test("production export_lottie JSFL omits a symbol mask with a rotated masked element matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymRotatedMasked",
                innerMask: {
                    points: [maskPoints],
                    maskedMatrix: { a: 0, b: 1, c: -1, d: 0, tx: 0, ty: 0 },
                },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    assert.doesNotThrow(() => convert(String(result)));
});

test("production export_lottie JSFL omits a symbol mask whose element matrix changes per frame", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "SymMovingMask",
                innerMask: {
                    points: [maskPoints, maskPoints],
                    maskMatrices: [
                        { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
                        { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 0 },
                    ],
                },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    assert.doesNotThrow(() => convert(String(result)));
});

test("production export_lottie JSFL omits a symbol mask layer shorter than the symbol timeline", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymShortMask",
                frameCount: 3,
                innerMask: { points: [maskPoints] },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^A\|SymShortMask\|SymShortMask\|3\|0\|0$/m);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    assert.doesNotThrow(() => convert(String(result)));
});

test("production export_lottie JSFL omits out-of-subset symbol masks with a mask diagnostic", async () => {
    const cases: [string, NonNullable<SymbolFixture["innerMask"]>][] = [
        ["stroked mask", { points: [maskPoints], stroke: true }],
        ["shape-tweened mask", { points: [maskPoints, maskPoints], shapeTween: true }],
        [
            "per-frame differing mask",
            {
                points: [
                    maskPoints,
                    [
                        [5, 5],
                        [45, 5],
                        [45, 45],
                        [5, 45],
                    ] as [number, number][],
                ],
            },
        ],
        ["mask instance content", { points: [maskPoints], maskInstance: "InnerShape" }],
        ["masked instance content", { points: [maskPoints], maskedInstance: "InnerShape" }],
        ["masked shape tween", { points: [maskPoints], maskedTween: "shape" }],
        ["masked motion tween", { points: [maskPoints], maskedTween: "motion" }],
    ];
    for (const [label, innerMask] of cases) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: 1,
            symbols: [
                { name: "SymUnsupported", innerMask },
                { name: "InnerShape", onStage: false, contents: [[]] },
            ],
        });
        assert.equal(error, undefined, label);
        assert.deepEqual(rowsByTag(result)("K"), [], `${label} writes no K row`);
        const maskDiagnostics = rowsByTag(result)("D").filter((row) => row.split("|")[3] === "mask");
        assert.ok(maskDiagnostics.length > 0, `${label} reports a mask diagnostic`);
        assert.doesNotMatch(String(result), /^S\|0\|\d+\|masked_shape\|/m, `${label} writes no masked row`);
    }
});

test("production export_lottie JSFL keeps symbol-scope instance masks out regardless of item type", async () => {
    // Regression guard for the symbol-scope allowInstance rule, not the MovieClip path itself: the
    // one-frame MovieClip support is stage-mask-only, so an instance inside a symbol stays `mask`.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            { name: "SymInstMask", innerMask: { points: [maskPoints], maskInstance: "InnerClip" } },
            { name: "InnerClip", onStage: false, itemType: "movie clip", contents: [[]] },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    assert.doesNotThrow(() => convert(String(result)));
});
