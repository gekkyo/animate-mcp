import assert from "node:assert/strict";
import { test } from "node:test";
import {
    animationOf,
    motionAlphaKeysXml,
    motionFadeXml,
    rotation,
    runGroupExport,
    scaledRotation,
    verticesAt,
} from "./group-helpers.js";

test("Lottie export samples a supported Motion span through the baked path", async () => {
    const matrices = [rotation(0, 10, 0), scaledRotation(45, 1.5, 50, 10), rotation(60, 100, 20)];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices },
    });
    assert.equal(run.error, undefined);
    assert.deepEqual(run.convertCalls, [], "Motion samples need no conversion");
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
    assert.ok(!rows.some((row) => row.includes("motion-not-supported")), rows.join(";"));
    // The probe leaves the document frame, layer and selection untouched.
    assert.deepEqual(run.timeline.selectedFrames, [0, 0, 1]);
    assert.equal(run.timeline.currentLayer, 0);
    assert.equal(run.timeline.currentFrame, 7);
    // Frame 0 is the placed pose (tx 10); frame 1 applies scale 1.5 and rotation 45 about the origin.
    assert.deepEqual(verticesAt(run.result, 0)?.[0], [20, 20]);
    const [x, y] = verticesAt(run.result, 1)?.[0] ?? [];
    assert.ok(Math.abs(Number(x) - 39.3934) < 0.01, `sampled x: ${x}`);
    assert.ok(Math.abs(Number(y) - 41.8198) < 0.01, `sampled y: ${y}`);
    // The terminal keyframe is part of the Motion span and is sampled too.
    const end = verticesAt(run.result, 2)?.[0] ?? [];
    assert.ok(Math.abs(Number(end[0]) - 87.6795) < 0.01, `end x: ${end[0]}`);
});

test("Lottie export writes a Motion alpha fade as curve keys", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionFadeXml(100, 0, 2),
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
    // The DOM alpha stays 100 on a Motion frame, so the fade comes from the XML curve.
    assert.ok(
        rows.some((row) => row.startsWith("C|0|2|0|")),
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("O|")), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer, "the faded target exports as a shape layer");
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [0], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [0] },
        ],
    });
});

test("Lottie export multiplies alpha through a flattened symbol chain", async () => {
    const sheared = { a: 1, b: 0, c: 0.05, d: 1, tx: 0, ty: 0 };
    const run = await runGroupExport({
        symbols: [
            {
                name: "Outer",
                matrix: sheared,
                colorMode: "alpha",
                colorAlphaPercent: 50,
                contents: [["nested:Inner"], ["nested:Inner"]],
                childColorMode: "alpha",
                childColorAlphaPercent: 50,
            },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 2,
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("I|")), rows.join(";"));
    assert.ok(rows.includes("O|0|0|25"), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, { a: 0, k: 25 });
});

test("Lottie export restores full opacity when a slot leaves an alpha instance", async () => {
    // The sheared target flattens, so its alpha rides on the shape layer; the later raw shape in
    // the same slot has no O row and must be fully opaque again.
    const sheared = { a: 1, b: 0, c: 0.05, d: 1, tx: 0, ty: 0 };
    const run = await runGroupExport({
        symbols: [
            {
                name: "Fade",
                matrix: sheared,
                colorMode: "alpha",
                colorAlphaPercent: 50,
                shapeFrames: [6, 7, 8, 9, 10],
            },
        ],
        parentFrameCount: 11,
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [50], h: 1 },
            { t: 6, s: [100], h: 1 },
        ],
    });
});

test("Lottie export ends a Motion alpha fade at full opacity", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 70,
            motionXML: motionFadeXml(70, 100, 2),
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    // The curve ends at full opacity; no per-frame O rows are needed inside its span.
    assert.ok(
        rows.some((row) => row.startsWith("C|0|2|0|")),
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("O|")), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [70], e: [100], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [100] },
        ],
    });
});

test("Lottie export writes a multi-segment Motion alpha curve with overshoot handles", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 0,
            end: 4,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionAlphaKeysXml([
                { time: 0, value: 100, nextTime: 1000, nextValue: 70, previousTime: 0, previousValue: 100 },
                { time: 2000, value: 60, nextTime: 1000, nextValue: 20, previousTime: -500, previousValue: 70 },
                { time: 4000, value: 40, nextTime: 0, nextValue: 40, previousTime: -1000, previousValue: 30 },
            ]),
            matrices: Array.from({ length: 5 }, (_, frame) => rotation(0, 10 + frame * 20, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("C|0|4|0|") && row.split(";").length === 3),
        rows.join(";"),
    );
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    // The second segment's handles overshoot the 60 -> 40 range and are emitted as is.
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [60], o: { x: 0.5, y: 0.75 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [60], e: [40], o: { x: 0.5, y: 2 }, i: { x: 0.5, y: 1.5 } },
            { t: 4, s: [40] },
        ],
    });
});

test("Lottie export holds a zero-delta Motion alpha segment", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 0,
            end: 4,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionAlphaKeysXml([
                { time: 0, value: 100, nextTime: 1000, nextValue: 100, previousTime: 0, previousValue: 100 },
                { time: 2000, value: 100, nextTime: 1000, nextValue: 75, previousTime: -500, previousValue: 100 },
                { time: 4000, value: 50, nextTime: 0, nextValue: 50, previousTime: -1000, previousValue: 25 },
            ]),
            matrices: Array.from({ length: 5 }, (_, frame) => rotation(0, 10 + frame * 20, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], h: 1 },
            { t: 2, s: [100], e: [50], o: { x: 0.5, y: 0.5 }, i: { x: 0.5, y: 1.5 } },
            { t: 4, s: [50] },
        ],
    });
});

test("Lottie export falls back to per-frame alpha when the curve handles do not fit", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionAlphaKeysXml([
                { time: 0, value: 100, nextTime: 3000, nextValue: 50, previousTime: 0, previousValue: 100 },
                { time: 2000, value: 50, nextTime: 0, nextValue: 50, previousTime: -500, previousValue: 50 },
            ]),
            matrices: Array.from({ length: 3 }, (_, frame) => rotation(0, 10 + frame * 20, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    // An outgoing time handle longer than its segment cannot be normalized: keep the hold-key bake.
    assert.ok(!rows.some((row) => row.startsWith("C|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("O|1|0|")),
        rows.join(";"),
    );
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
});

test("Lottie export resets to full opacity after a Motion alpha curve", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move", shapeFrames: [3, 4] }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionFadeXml(100, 50, 2),
            matrices: Array.from({ length: 3 }, (_, frame) => rotation(0, 10 + frame * 20, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    // The curve ends at 50; the plain shape frames in the same slot reset to 100.
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [50], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [50], h: 1 },
            { t: 3, s: [100], h: 1 },
        ],
    });
});

test("Lottie export reads a Motion alpha curve in a range that starts after frame 0", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        startFrame: 3,
        endFrame: 5,
        tweenSpan: {
            start: 2,
            end: 4,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionFadeXml(100, 70, 2),
            matrices: [rotation(0, 10, 0), rotation(0, 30, 0), rotation(0, 50, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    // The C row carries absolute timeline frames; convert rewrites them to scope-local frames.
    assert.ok(
        rows.some((row) => row.startsWith("C|2|4|0|")),
        rows.join(";"),
    );
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [70], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [70] },
        ],
    });
});

test("Lottie export writes several Motion alpha curves in one slot", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        tweenSpans: [
            {
                start: 0,
                end: 1,
                motionObject: true,
                startColorMode: "alpha",
                startColorAlphaPercent: 100,
                motionXML: motionFadeXml(100, 80, 1),
                matrices: [rotation(0, 10, 0), rotation(0, 30, 0)],
            },
            {
                start: 3,
                end: 4,
                motionObject: true,
                startColorMode: "alpha",
                startColorAlphaPercent: 100,
                motionXML: motionFadeXml(100, 60, 1),
                matrices: [rotation(0, 70, 0), rotation(0, 90, 0)],
            },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("C|0|1|0|")),
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("C|3|4|0|")),
        rows.join(";"),
    );
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    // The second span is a separate curve, not a silent 100 after the first one.
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [80], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 1, s: [80], h: 1 },
            { t: 2, s: [100], h: 1 },
            { t: 3, s: [100], e: [60], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 4, s: [60], h: 1 },
            { t: 5, s: [100], h: 1 },
        ],
    });
});

test("Lottie export holds the last curve value after a Motion alpha span", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move", stageEndFrame: 2 }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionFadeXml(100, 70, 2),
            matrices: [rotation(0, 10, 0), rotation(0, 30, 0), rotation(0, 50, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    // Frames after the span have no shape row, so they keep 70 instead of resetting to 100.
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [70], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [70] },
        ],
    });
});
