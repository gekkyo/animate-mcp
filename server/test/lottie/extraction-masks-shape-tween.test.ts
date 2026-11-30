import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { runExportLottieJsfl } from "./harness.js";
import {
    assertOmittedMaskPair,
    maskPoints,
    movedPoints,
    rowsByTag,
    tweenFrame0,
    tweenFrame1,
    tweenFrame2,
    tweenFrame3,
} from "./mask-helpers.js";
import { stageLayerNames } from "./payload.js";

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
