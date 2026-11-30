import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { runExportLottieJsfl, type StageMatrix } from "./harness.js";
import {
    applyMatrix,
    assertContourClose,
    assertOmittedMaskPair,
    classicSpanMatrices,
    localMaskPoints,
    maskDiagnosticLayers,
    maskedContentPath,
    maskPoints,
    movedPoints,
    movingContentMatrices,
    parseKPoints,
    parseSPoints,
    poseMatrix,
    rowsByTag,
    stageDisjointA,
    stageDisjointB,
    stageRing,
    stageRingHole,
    tweenFrame0,
    tweenFrame1,
    tweenFrame2,
} from "./mask-helpers.js";
import { stageLayerNames } from "./payload.js";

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
