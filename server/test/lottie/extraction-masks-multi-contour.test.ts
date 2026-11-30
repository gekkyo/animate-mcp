import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { runExportLottieJsfl } from "./harness.js";
import {
    assertOmittedMaskPair,
    contourText,
    maskDiagnosticLayers,
    maskPoints,
    ringFill,
    ringHole,
    rowsByTag,
} from "./mask-helpers.js";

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
