import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { shapeItems } from "./convert-helpers.js";
import { runExportLottieJsfl } from "./harness.js";
import { assertUnchangedFromHead, stageLayerNames } from "./payload.js";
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
// A mask instance's definition can hold several solid contours and an interior no-fill hole.
const ringShapePoints: [number, number][] = [
    [100, 100],
    [220, 100],
    [220, 210],
    [100, 210],
];
const ringHoleShape: [number, number][] = [
    [130, 130],
    [130, 180],
    [190, 180],
    [190, 130],
];
const disjointAShape: [number, number][] = [
    [270, 70],
    [420, 70],
    [420, 150],
    [270, 150],
];
const disjointBShape: [number, number][] = [
    [270, 190],
    [420, 190],
    [420, 270],
    [270, 270],
];
const islandInnerShape: [number, number][] = [
    [120, 120],
    [200, 120],
    [200, 180],
    [120, 180],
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

type MaskedLayer = { masksProperties?: { mode?: string; pt: { k: unknown } }[] };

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

/**
 * Reads the points of one K or S row.
 * @param row Mask or shape row.
 * @returns Numeric contour points.
 */
function parseRowPoints(row: string): number[][] {
    return String(row)
        .split("|")[6]
        .split(";")
        .filter(Boolean)
        .map((point) => point.split(",").map(Number));
}

/**
 * Applies an affine matrix to every point of a contour, quadratic controls included.
 * @param points Contour points.
 * @param matrix Affine matrix.
 * @param matrix.a Horizontal scale.
 * @param matrix.b Vertical shear.
 * @param matrix.c Horizontal shear.
 * @param matrix.d Vertical scale.
 * @param matrix.tx Horizontal translation.
 * @param matrix.ty Vertical translation.
 * @returns Transformed points.
 */
function applyAffine(
    points: [number, number][],
    matrix: { a: number; b: number; c: number; d: number; tx: number; ty: number },
) {
    return points.map(([x, y]): [number, number] => [
        matrix.a * x + matrix.c * y + matrix.tx,
        matrix.b * x + matrix.d * y + matrix.ty,
    ]);
}

// The harness symbol fixture's local contour (the stage rectangle 10,20-70,80).
const innerSymbolPoints: [number, number][] = [
    [10, 20],
    [70, 20],
    [70, 80],
    [10, 80],
];

/**
 * Asserts two contours match per coordinate within a floating-point tolerance.
 * @param actual Actual contour.
 * @param expected Expected contour.
 * @param label Failure label.
 */
function assertPointsClose(actual: [number, number][], expected: number[][], label: string) {
    assert.equal(actual.length, expected.length, `${label} keeps the vertex count`);
    for (const [index, point] of expected.entries()) {
        assert.ok(
            Math.abs(actual[index][0] - point[0]) <= 1e-6 && Math.abs(actual[index][1] - point[1]) <= 1e-6,
            `${label} point ${index}: ${JSON.stringify(actual[index])} vs ${JSON.stringify(point)}`,
        );
    }
}

test("production export_lottie JSFL exports a symbol-internal Graphic-instance mask", async () => {
    const innerMatrix = { a: 1, b: 0, c: 0, d: 1, tx: 15, ty: -10 };
    const instanceMatrix = { a: 1.1275, b: 0.4104, c: -0.2736, d: 0.7517, tx: 120, ty: 45 };
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymInstMask",
                innerMask: { points: [maskPoints], maskInstance: "InnerShape", maskInstanceMatrix: instanceMatrix },
            },
            { name: "InnerShape", onStage: false, shapeMatrix: innerMatrix },
        ],
    });
    assert.equal(error, undefined);
    assert.equal(rowsByTag(result)("K").length, 1);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const expected = applyAffine(applyAffine(innerSymbolPoints, innerMatrix), instanceMatrix);
    assertPointsClose(maskPointsOf(symbolMaskLayer(result)), expected, "symbol-internal Graphic instance mask");
    assert.doesNotThrow(() => convert(String(result)));
});

test("production export_lottie JSFL exports a symbol-internal MovieClip-instance mask", async () => {
    const instanceMatrix = { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 20 };
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymMcMask",
                itemType: "movie clip",
                innerMask: { points: [maskPoints], maskInstance: "InnerMc", maskInstanceMatrix: instanceMatrix },
            },
            { name: "InnerMc", onStage: false, itemType: "movie clip" },
        ],
    });
    assert.equal(error, undefined);
    assert.equal(rowsByTag(result)("K").length, 1);
    assert.deepEqual(rowsByTag(result)("D"), []);
    assertPointsClose(
        maskPointsOf(symbolMaskLayer(result)),
        applyAffine(innerSymbolPoints, instanceMatrix),
        "symbol-internal MovieClip instance mask",
    );
});

test("convert writes the same masksProperties for symbol-internal Graphic and MovieClip mask rows", async () => {
    const instanceMatrix = { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 20 };
    const graphic = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymMask",
                innerMask: { points: [maskPoints], maskInstance: "InnerShape", maskInstanceMatrix: instanceMatrix },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    const clip = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymMask",
                innerMask: { points: [maskPoints], maskInstance: "InnerMc", maskInstanceMatrix: instanceMatrix },
            },
            { name: "InnerMc", onStage: false, itemType: "movie clip" },
        ],
    });
    assert.equal(graphic.error, undefined);
    assert.equal(clip.error, undefined);
    assert.deepEqual(
        convert(String(clip.result)).animation.assets[0].layers[0].masksProperties,
        convert(String(graphic.result)).animation.assets[0].layers[0].masksProperties,
    );
});

test("production export_lottie JSFL omits a symbol-instance mask whose definition nests an instance", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            { name: "SymNestedMask", innerMask: { points: [maskPoints], maskInstance: "NestedMask" } },
            { name: "NestedMask", onStage: false, contents: [["nested:Leaf"]] },
            { name: "Leaf", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    assert.doesNotThrow(() => convert(String(result)));
});

test("production export_lottie JSFL exports a symbol-instance mask with several filled contours", async () => {
    const instanceMatrix = { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 20 };
    const innerMatrix = { a: 1, b: 0, c: 0, d: 1, tx: 15, ty: -10 };
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymMultiMask",
                innerMask: { points: [maskPoints], maskInstance: "MultiMask", maskInstanceMatrix: instanceMatrix },
            },
            {
                name: "MultiMask",
                onStage: false,
                shapeMatrix: innerMatrix,
                innerContours: [
                    { points: disjointAShape, fill: "solid" },
                    { points: disjointBShape, fill: "solid" },
                ],
            },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 5).join("|")),
        ["K|0|0|0|a", "K|0|0|1|a"],
    );
    assert.deepEqual(rowsByTag(result)("D"), []);
    const layer = symbolMaskLayer(result);
    assert.equal(layer.masksProperties?.length, 2);
    assert.deepEqual(
        layer.masksProperties?.map((mask) => mask.mode),
        ["a", "a"],
    );
    assertPointsClose(
        maskPointsOf(layer, 0),
        applyAffine(applyAffine(disjointAShape, innerMatrix), instanceMatrix),
        "symbol-instance multi-contour mask entry 0",
    );
    assertPointsClose(
        maskPointsOf(layer, 1),
        applyAffine(applyAffine(disjointBShape, innerMatrix), instanceMatrix),
        "symbol-instance multi-contour mask entry 1",
    );
});

test("production export_lottie JSFL exports a symbol-instance mask with an interior hole", async () => {
    const instanceMatrix = { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 20 };
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymHoleMask",
                innerMask: { points: [maskPoints], maskInstance: "HoleMask", maskInstanceMatrix: instanceMatrix },
            },
            {
                name: "HoleMask",
                onStage: false,
                itemType: "movie clip",
                innerContours: [
                    { points: ringShapePoints, fill: "solid" },
                    { points: ringHoleShape, fill: "noFill" },
                ],
            },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|").slice(0, 5).join("|")),
        ["K|0|0|0|a", "K|0|0|1|s"],
    );
    assert.deepEqual(rowsByTag(result)("D"), []);
    const layer = symbolMaskLayer(result);
    assert.equal(layer.masksProperties?.length, 2);
    assert.deepEqual(
        layer.masksProperties?.map((mask) => mask.mode),
        ["a", "s"],
    );
    assertPointsClose(
        maskPointsOf(layer, 0),
        applyAffine(ringShapePoints, instanceMatrix),
        "symbol-instance ring mask entry",
    );
    assertPointsClose(
        maskPointsOf(layer, 1),
        applyAffine(ringHoleShape, instanceMatrix),
        "symbol-instance hole mask entry",
    );
});

test("production export_lottie JSFL composes every multi-contour mask entry on a Classic span", async () => {
    const span = [
        { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
        { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 5 },
        { a: 1, b: 0, c: 0, d: 1, tx: 20, ty: 10 },
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [
            {
                name: "SymMultiSpan",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "MultiSpan",
                    maskInstanceSpan: { start: 0, end: 2, matrices: span },
                },
            },
            {
                name: "MultiSpan",
                onStage: false,
                innerContours: [
                    { points: disjointAShape, fill: "solid" },
                    { points: disjointBShape, fill: "solid" },
                ],
            },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const kRows = rowsByTag(result)("K");
    assert.equal(kRows.length, 6, "each frame writes one entry per contour");
    assert.deepEqual(
        kRows.map((row) => row.split("|").slice(1, 5).join("|")),
        ["0|0|0|a", "0|0|1|a", "1|0|0|a", "1|0|1|a", "2|0|0|a", "2|0|1|a"],
    );
    assert.deepEqual(parseRowPoints(kRows[0]), applyAffine(disjointAShape, span[0]));
    assert.deepEqual(parseRowPoints(kRows[1]), applyAffine(disjointBShape, span[0]));
    assert.deepEqual(parseRowPoints(kRows[4]), applyAffine(disjointAShape, span[2]));
    assert.deepEqual(parseRowPoints(kRows[5]), applyAffine(disjointBShape, span[2]));
});

test("production export_lottie JSFL omits a symbol-instance mask with an island", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            { name: "SymIslandMask", innerMask: { points: [maskPoints], maskInstance: "IslandMask" } },
            {
                name: "IslandMask",
                onStage: false,
                innerContours: [
                    { points: ringShapePoints, fill: "solid" },
                    { points: islandInnerShape, fill: "solid" },
                ],
            },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL omits a symbol-instance mask definition with two raw shapes", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            { name: "SymElementsMask", innerMask: { points: [maskPoints], maskInstance: "ElementsMask" } },
            {
                name: "ElementsMask",
                onStage: false,
                contents: [["shape", "shape"]],
                innerContours: [{ points: ringShapePoints, fill: "solid" }],
            },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL omits a symbol-instance mask definition with two normal layers", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            { name: "SymLayersMask", innerMask: { points: [maskPoints], maskInstance: "LayersMask" } },
            {
                name: "LayersMask",
                onStage: false,
                extraNormalLayer: true,
                innerContours: [{ points: ringShapePoints, fill: "solid" }],
            },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL keeps multi-contour masked content omitted", async () => {
    const identity = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "SymContentRing",
                innerMask: {
                    points: [maskPoints, maskPoints],
                    maskedInstance: "ContentRing",
                    maskedInstanceSpan: { start: 0, end: 1, matrices: [identity, identity] },
                },
            },
            {
                name: "ContentRing",
                onStage: false,
                innerContours: [
                    { points: ringShapePoints, fill: "solid" },
                    { points: ringHoleShape, fill: "noFill" },
                ],
            },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL keeps two disjoint masked-content contours omitted", async () => {
    const identity = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "SymContentTwo",
                innerMask: {
                    points: [maskPoints, maskPoints],
                    maskedInstance: "ContentTwo",
                    maskedInstanceSpan: { start: 0, end: 1, matrices: [identity, identity] },
                },
            },
            {
                name: "ContentTwo",
                onStage: false,
                innerContours: [
                    { points: disjointAShape, fill: "solid" },
                    { points: disjointBShape, fill: "solid" },
                ],
            },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL omits a symbol-instance mask from a multi-frame Graphic", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            { name: "SymFramesMask", innerMask: { points: [maskPoints], maskInstance: "FramesMask" } },
            { name: "FramesMask", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL omits a symbol-instance mask from a multi-frame MovieClip", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            { name: "SymFramesMcMask", innerMask: { points: [maskPoints], maskInstance: "FramesMcMask" } },
            { name: "FramesMcMask", onStage: false, itemType: "movie clip", contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL omits a symbol MovieClip-instance mask with filters", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymFilterMask",
                innerMask: { points: [maskPoints], maskInstance: "FilterMask", maskInstanceFilters: true },
            },
            { name: "FilterMask", onStage: false, itemType: "movie clip" },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL omits a hidden symbol MovieClip-instance mask", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymHiddenMask",
                innerMask: { points: [maskPoints], maskInstance: "HiddenMask", maskInstanceVisible: false },
            },
            { name: "HiddenMask", onStage: false, itemType: "movie clip" },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL omits a symbol MovieClip-instance mask with a non-normal blend", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymBlendMask",
                innerMask: { points: [maskPoints], maskInstance: "BlendMask", maskInstanceBlendMode: "multiply" },
            },
            { name: "BlendMask", onStage: false, itemType: "movie clip" },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

// Three horizontal poses of a mask instance inside a symbol: only tx moves, like Animate's
// createMotionTween translation matrix (probe verification-runs/mask-tween-probe-rerun7-20261130T034003Z).
const symbolMaskSpanMatrices = [0, 60, 140].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty: 0 }));

test("production export_lottie JSFL exports a Classic-tweened symbol-instance mask from the converted copy", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymTweenMask",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "TweenMask",
                    maskInstanceSpan: { start: 0, end: 2, matrices: symbolMaskSpanMatrices },
                },
            },
            { name: "TweenMask", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    // The item joins tweenItems and its mask layer converts on the copy (symbol scope, layer 0).
    assert.deepEqual(convertCalls, [[-1, 0, 2]]);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1", "2"],
    );
    for (const [frame, row] of kRows.entries()) {
        assert.deepEqual(
            parseRowPoints(row),
            applyAffine(innerSymbolPoints, symbolMaskSpanMatrices[frame]),
            `symbol mask frame ${frame} follows the converted instance pose`,
        );
    }
    const mask = symbolMaskLayer(result).masksProperties?.[0];
    assert.ok(mask, "the masked layer carries a mask entry");
    assert.equal(mask.pt.a, 1, "the moving symbol mask exports as per-frame keys");
    const keys = mask.pt.k as { t: number }[];
    // One hold key per exported frame plus the closing key at `t: frameCount`.
    assert.equal(keys.length, 4);
    assert.deepEqual(
        keys.map((key) => key.t),
        [0, 1, 2, 3],
    );
});

test("production export_lottie JSFL exports a Classic-tweened one-frame MovieClip mask inside a Graphic", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymTweenMcMask",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "TweenMc",
                    maskInstanceSpan: { start: 0, end: 2, matrices: symbolMaskSpanMatrices },
                },
            },
            { name: "TweenMc", onStage: false, itemType: "movie clip" },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const kRows = rowsByTag(result)("K");
    assert.equal(kRows.length, 3);
    for (const [frame, row] of kRows.entries()) {
        assert.deepEqual(parseRowPoints(row), applyAffine(innerSymbolPoints, symbolMaskSpanMatrices[frame]));
    }
});

test("production export_lottie JSFL exports a Classic-tweened Graphic inside a symbol mask", async () => {
    // The masked layer's Graphic instance moves under a static mask; the mask keeps one contour.
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymTweenContent",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskedInstance: "InnerShape",
                    maskedInstanceSpan: { start: 0, end: 2, matrices: symbolMaskSpanMatrices },
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    // Only the masked layer (index 1) converts.
    assert.deepEqual(convertCalls, [[-1, 0, 2]]);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1", "2"],
    );
    for (const row of kRows) {
        assert.deepEqual(parseRowPoints(row), innerSymbolPoints, "the mask stays one static contour");
    }
    // Each frame's masked content row carries its own pose.
    const maskedRows = rowsByTag(result)("S").filter((row) => row.includes("masked_shape"));
    assert.equal(maskedRows.length, 3);
    for (const [frame, row] of maskedRows.entries()) {
        assert.deepEqual(
            parseRowPoints(row),
            applyAffine(innerSymbolPoints, symbolMaskSpanMatrices[frame]),
            `content frame ${frame} carries its own pose`,
        );
    }
    const converted = convert(String(result));
    const contentLayer = converted.animation.assets[0].layers.find((layer) => layer.hasMask === true);
    assert.ok(contentLayer, "the masked content stays in the comp");
    const contentPath = shapeItems(contentLayer).find((item) => item.ty === "sh");
    assert.equal(contentPath?.ks?.a, 1, "the moving content writes one key per frame");
});

test("production export_lottie JSFL holds a symbol mask's terminal pose after its span", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymTweenTail",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceSpan: { start: 0, end: 2, matrices: symbolMaskSpanMatrices },
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1", "2", "3"],
    );
    // Frame 3 follows the terminal keyframe (tweenType "none") and repeats its pose.
    assert.deepEqual(parseRowPoints(kRows[3]), applyAffine(innerSymbolPoints, symbolMaskSpanMatrices[2]));
});

test("production export_lottie JSFL omits a rotated or scaled Classic mask span inside a symbol", async () => {
    const rotated = [
        { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
        { a: 0.87, b: 0.5, c: -0.5, d: 0.87, tx: 40, ty: 0 },
        { a: 0.5, b: 0.87, c: -0.87, d: 0.5, tx: 90, ty: 0 },
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymRotatedTween",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceSpan: { start: 0, end: 2, matrices: rotated },
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    assert.doesNotMatch(String(result), /^S\|0\|\d+\|masked_shape\|/m);
});

test("production export_lottie JSFL omits a rotated or scaled Classic symbol content span", async () => {
    // The masked layer's Graphic instance turns while the mask stays static.
    const rotated = [
        { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
        { a: 0.87, b: 0.5, c: -0.5, d: 0.87, tx: 40, ty: 0 },
        { a: 0.5, b: 0.87, c: -0.87, d: 0.5, tx: 90, ty: 0 },
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymRotatedContent",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskedInstance: "InnerShape",
                    maskedInstanceSpan: { start: 0, end: 2, matrices: rotated },
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    assert.doesNotMatch(String(result), /^S\|0\|\d+\|masked_shape\|/m);
});

test("production export_lottie JSFL omits a symbol content span whose terminal keyframe is rotated", async () => {
    // A one-frame span: the converted frame keeps the start pose, but the terminal keyframe (which
    // belongs to the span record through its startFrame) turns, so the pair is outside the slice.
    const rotatedTerminal = [
        { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
        { a: 0.87, b: 0.5, c: -0.5, d: 0.87, tx: 40, ty: 0 },
    ];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymRotatedTerminal",
                innerMask: {
                    points: [maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskedInstance: "InnerShape",
                    maskedInstanceSpan: { start: 0, end: 1, matrices: rotatedTerminal },
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

// Eased Motion poses: frame 1 (110) is not the linear midpoint (120).
const symbolMotionMatrices = [40, 110, 200].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty: 0 }));

test("production export_lottie JSFL exports a Motion mask inside a Graphic definition", async () => {
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymMotionMask",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceMotion: { start: 0, end: 2, matrices: symbolMotionMatrices },
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    // Sampling needs the copy; Motion is never converted.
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
            parseRowPoints(row),
            applyAffine(innerSymbolPoints, symbolMotionMatrices[frame]),
            `the symbol Motion mask follows the sampled pose on frame ${frame}`,
        );
    }
    const mask = symbolMaskLayer(result).masksProperties?.[0];
    assert.equal(mask?.pt.a, 1, "the Motion mask writes per-frame keys");
    // The mask instance's definition must not become an instance row or a second comp.
    assert.equal(rowsByTag(result)("I").length, 1, "only the outer placement writes an I row");
    assert.equal(convert(String(result)).animation.layers.length, 1);
});

test("production export_lottie JSFL exports Motion-tweened Graphic content inside a Graphic definition", async () => {
    const { result, error, copyEvents, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymMotionContent",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskedInstance: "InnerShape",
                    maskedInstanceMotion: { start: 0, end: 2, matrices: symbolMotionMatrices },
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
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
    for (const row of kRows) {
        assert.deepEqual(parseRowPoints(row), innerSymbolPoints, "the mask stays one static contour");
    }
    const sRows = rowsByTag(result)("S").filter((row) => row.includes("masked_shape"));
    assert.equal(sRows.length, 3);
    for (const [frame, row] of sRows.entries()) {
        assert.deepEqual(parseRowPoints(row), applyAffine(innerSymbolPoints, symbolMotionMatrices[frame]));
    }
});

test("production export_lottie JSFL holds a Motion mask's terminal pose after its span", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymMotionTail",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceMotion: { start: 0, end: 2, matrices: symbolMotionMatrices },
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1", "2", "3"],
    );
    assert.deepEqual(parseRowPoints(kRows[3]), applyAffine(innerSymbolPoints, symbolMotionMatrices[2]));
});

test("production export_lottie JSFL omits rotated or scaled Motion poses in a symbol mask", async () => {
    const rotated = [
        { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 0 },
        { a: 0.87, b: 0.5, c: -0.5, d: 0.87, tx: 110, ty: 0 },
        { a: 0.5, b: 0.87, c: -0.87, d: 0.5, tx: 200, ty: 0 },
    ];
    const terminalRotated = [rotated[0], rotated[1]];
    const cases: [string, typeof rotated][] = [
        ["three-frame rotation", rotated],
        ["terminal-only rotation", terminalRotated],
    ];
    for (const [label, matrices] of cases) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: 1,
            symbols: [
                {
                    name: "SymRotatedMotionMask",
                    innerMask: {
                        points: matrices.map(() => maskPoints),
                        maskInstance: "InnerShape",
                        maskInstanceMotion: { start: 0, end: matrices.length - 1, matrices },
                    },
                },
                { name: "InnerShape", onStage: false },
            ],
        });
        assert.equal(error, undefined, label);
        assert.deepEqual(rowsByTag(result)("K"), [], `${label}: no K row`);
        assert.ok(
            rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"),
            `${label}: mask diagnostic`,
        );
    }
});

test("production export_lottie JSFL omits rotated Motion content inside a symbol mask", async () => {
    const rotated = [
        { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
        { a: 0.87, b: 0.5, c: -0.5, d: 0.87, tx: 40, ty: 0 },
        { a: 0.5, b: 0.87, c: -0.87, d: 0.5, tx: 90, ty: 0 },
    ];
    const cases: [string, typeof rotated][] = [
        ["three-frame rotation", rotated],
        ["terminal-only rotation", rotated.slice(0, 2)],
    ];
    for (const [label, matrices] of cases) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: 1,
            symbols: [
                {
                    name: "SymRotatedMotionContent",
                    innerMask: {
                        points: matrices.map(() => maskPoints),
                        maskInstance: "InnerShape",
                        maskedInstance: "InnerShape",
                        maskedInstanceMotion: { start: 0, end: matrices.length - 1, matrices },
                    },
                },
                { name: "InnerShape", onStage: false },
            ],
        });
        assert.equal(error, undefined, label);
        assert.deepEqual(rowsByTag(result)("K"), [], `${label}: no K row`);
        assert.ok(
            rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"),
            `${label}: mask diagnostic`,
        );
    }
});

/** A plain keyframe after a span: zero-based start frame and the pose it holds. */
type LaterKeyframe = { frame: number; matrix: { a: number; b: number; c: number; d: number; tx: number; ty: number } };

test("production export_lottie JSFL mixes a Motion content span with a plain keyframe in a symbol", async () => {
    const span = { start: 0, end: 1, matrices: symbolMotionMatrices.slice(0, 2) };
    /** Builds one fixture with the masked content's later keyframe pose.
     * @param later Later keyframe spec.
     * @returns The harness run.
     */
    const run = (later: LaterKeyframe) =>
        runExportLottieJsfl({
            parentFrameCount: 1,
            symbols: [
                {
                    name: "SymMotionMix",
                    innerMask: {
                        points: [maskPoints, maskPoints, maskPoints],
                        maskInstance: "InnerShape",
                        maskedInstance: "InnerShape",
                        maskedInstanceMotion: span,
                        maskedInstanceLaterKeyframe: later,
                    },
                },
                { name: "InnerShape", onStage: false },
            ],
        });
    // A jump away from the span's terminal pose is frame-by-frame content and stays omitted.
    const jumped = await run({ frame: 2, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 300, ty: 0 } });
    assert.equal(jumped.error, undefined);
    assert.deepEqual(rowsByTag(jumped.result)("K"), []);
    assert.ok(rowsByTag(jumped.result)("D").some((row) => row.split("|")[3] === "mask"));
    // The same keyframe holding the terminal pose exports the held frame.
    const held = await run({ frame: 2, matrix: symbolMotionMatrices[1] });
    assert.equal(held.error, undefined);
    assert.deepEqual(rowsByTag(held.result)("D"), []);
    const kRows = rowsByTag(held.result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1", "2"],
    );
    for (const row of kRows) {
        assert.deepEqual(parseRowPoints(row), innerSymbolPoints, "the mask stays one static contour");
    }
    // The content keeps the span's terminal pose on the hold keyframe.
    const sRows = rowsByTag(held.result)("S").filter((row) => row.includes("masked_shape"));
    assert.deepEqual(
        sRows.map((row) => row.split("|")[1]),
        ["0", "1", "2"],
    );
    assert.deepEqual(parseRowPoints(sRows[2]), applyAffine(innerSymbolPoints, symbolMotionMatrices[1]));
});

test("production export_lottie JSFL omits a Motion mask that jumps on a plain keyframe in a symbol", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymMotionMaskJump",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceMotion: { start: 0, end: 1, matrices: symbolMotionMatrices.slice(0, 2) },
                    maskInstanceLaterKeyframe: { frame: 2, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 300, ty: 0 } },
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL omits a Motion mask whose span cannot be sampled", async () => {
    // The fixture models a `motion object` frame with no Motion XML, so no pose is recorded; the
    // pair must stay omitted rather than fall back to the stale element matrix.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymUnsampledMotion",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceTween: "motion object",
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL omits Motion-tweened masked content whose span cannot be sampled", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymUnsampledMotionContent",
                innerMask: { points: [maskPoints], maskInstance: "InnerShape", maskedTween: "motion object" },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL omits a symbol mask whose instance pose changes on a late plain frame", async () => {
    // Frames 0-1 agree and frame 2 jumps without a span: the plain-keyframe rule must see the
    // change (the equality check compares the previous frame, not only the range's first frame).
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymLateJump",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceMatrices: [
                        { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
                        { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
                        { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 0 },
                    ],
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL keys converted mask spans per scope", async () => {
    // Two definitions each hold a mask pair on layer 0. Only the first has a Classic span, so a
    // scope-less span key would let the second pair read (and export) the first one's span.
    const span = [0, 40].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty: 0 }));
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SpanSym",
                innerMask: {
                    points: [maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceSpan: { start: 0, end: 1, matrices: span },
                },
            },
            {
                name: "JumpSym",
                innerMask: {
                    points: [maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceMatrices: [
                        { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
                        { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 0 },
                    ],
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    const sections = String(result).split(/(?=^A\|)/m);
    const spanSection = sections.find((section) => section.startsWith("A|SpanSym|"));
    const jumpSection = sections.find((section) => section.startsWith("A|JumpSym|"));
    assert.ok(spanSection && jumpSection, "both definitions export their own section");
    assert.deepEqual(
        (spanSection ?? "").split("\n").filter((row) => row.startsWith("K|")).length,
        2,
        "the spanned definition writes one K row per frame",
    );
    assert.deepEqual(
        (jumpSection ?? "").split("\n").filter((row) => row.startsWith("K|")),
        [],
        "the plain-moving definition keeps its own (empty) span list",
    );
    assert.match(jumpSection ?? "", /^D\|0\|mask_shape\|mask\|/m);
});

test("production export_lottie JSFL reads a symbol mask span that starts after frame 0", async () => {
    // Frame 0 holds the span's start pose; the span covers frames 1-2 and the terminal is frame 2.
    const span = [40, 90].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty: 0 }));
    const { result, error, convertCalls } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymLeadSpan",
                innerMask: {
                    points: [maskPoints, maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceSpan: { start: 1, end: 2, matrices: span },
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[-1, 1, 2]]);
    assert.deepEqual(rowsByTag(result)("D"), []);
    const kRows = rowsByTag(result)("K");
    assert.deepEqual(
        kRows.map((row) => row.split("|")[1]),
        ["0", "1", "2"],
    );
    // Frame 0 is the lead hold at the span's start pose; frame 1 is the span start and frame 2 the
    // terminal keyframe.
    assert.deepEqual(parseRowPoints(kRows[0]), applyAffine(innerSymbolPoints, span[0]));
    assert.deepEqual(parseRowPoints(kRows[1]), applyAffine(innerSymbolPoints, span[0]));
    assert.deepEqual(parseRowPoints(kRows[2]), applyAffine(innerSymbolPoints, span[1]));
});

test("production export_lottie JSFL leaves a static symbol mask unchanged", async () => {
    // The non-triggering input: a symbol mask pair without a tween keeps its HEAD rows.
    await assertUnchangedFromHead(
        async () =>
            (
                await runExportLottieJsfl({
                    parentFrameCount: 1,
                    symbols: [{ name: "SymStatic", innerMask: { points: [maskPoints] } }],
                })
            ).result,
        [
            "I|0|SymStatic|SymStatic|loop|0|0|1|1|0|0|1|0|0|100",
            "A|SymStatic|SymStatic|1|0|0",
            "K|0|0|0|a|1|0,0;40,0;40,40;0,40",
            "S|0|0|masked_shape|#123456|1|10,20;70,20;70,80;10,80||||||0",
        ],
    );
});

test("production export_lottie JSFL omits a symbol MovieClip as masked content", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            { name: "SymContentMask", innerMask: { points: [maskPoints], maskedInstance: "ContentMc" } },
            { name: "ContentMc", onStage: false, itemType: "movie clip" },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
});

test("production export_lottie JSFL keeps a symbol-instance mask held on every frame", async () => {
    const pose = { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 20 };
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "SymHeldMask",
                innerMask: {
                    points: [maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceMatrices: [pose, pose],
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(
        rowsByTag(result)("K").map((row) => row.split("|")[1]),
        ["0", "1"],
    );
    assert.deepEqual(rowsByTag(result)("D"), []);
    const mask = symbolMaskLayer(result).masksProperties?.[0];
    assert.equal(mask?.pt.a, 0, "a constant instance mask stays static");
});

test("production export_lottie JSFL omits a symbol-instance mask whose pose changes on a plain frame", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "SymMovingInstance",
                innerMask: {
                    points: [maskPoints, maskPoints],
                    maskInstance: "InnerShape",
                    maskInstanceMatrices: [
                        { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
                        { a: 1, b: 0, c: 0, d: 1, tx: 20, ty: 0 },
                    ],
                },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.deepEqual(rowsByTag(result)("K"), []);
    assert.ok(rowsByTag(result)("D").some((row) => row.split("|")[3] === "mask"));
    assert.doesNotThrow(() => convert(String(result)));
});

test("production export_lottie JSFL exports a MovieClip-instance mask in an outer Graphic", async () => {
    const pose = { a: 1, b: 0, c: 0, d: 1, tx: 25, ty: 15 };
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymCrossGM",
                innerMask: { points: [maskPoints], maskInstance: "InnerMc", maskInstanceMatrix: pose },
            },
            { name: "InnerMc", onStage: false, itemType: "movie clip" },
        ],
    });
    assert.equal(error, undefined);
    assert.equal(rowsByTag(result)("K").length, 1);
    assert.deepEqual(rowsByTag(result)("D"), []);
    assertPointsClose(
        maskPointsOf(symbolMaskLayer(result)),
        applyAffine(innerSymbolPoints, pose),
        "outer Graphic × inner MovieClip mask",
    );
});

test("production export_lottie JSFL exports a Graphic-instance mask in an outer MovieClip", async () => {
    const pose = { a: 1, b: 0, c: 0, d: 1, tx: 25, ty: 15 };
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "SymCrossMG",
                itemType: "movie clip",
                innerMask: { points: [maskPoints], maskInstance: "InnerShape", maskInstanceMatrix: pose },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    assert.equal(rowsByTag(result)("K").length, 1);
    assert.deepEqual(rowsByTag(result)("D"), []);
    assertPointsClose(
        maskPointsOf(symbolMaskLayer(result)),
        applyAffine(innerSymbolPoints, pose),
        "outer MovieClip × inner Graphic mask",
    );
});

test("production export_lottie JSFL exports a hoisted MovieClip definition's instance mask", async () => {
    // A MovieClip below only Graphics is hoisted to its own stage row (ADR 0008), so its definition
    // is still extracted as its own comp and its mask instance goes through readMaskPlans.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            { name: "OuterG", contents: [["nested:ClipMc"]] },
            {
                name: "ClipMc",
                onStage: false,
                itemType: "movie clip",
                innerMask: { points: [maskPoints], maskInstance: "InnerShape" },
            },
            { name: "InnerShape", onStage: false },
        ],
    });
    assert.equal(error, undefined);
    const sections = String(result).split(/(?=^A\|)/m);
    const clipSection = sections.find((section) => section.startsWith("A|ClipMc|"));
    assert.ok(clipSection, "the hoisted clip keeps its own definition section");
    assert.match(clipSection ?? "", /^K\|0\|0\|0\|a\|1\|/m);
    assert.deepEqual(
        rowsByTag(result)("D").filter((row) => row.split("|")[3] === "mask"),
        [],
    );
});
