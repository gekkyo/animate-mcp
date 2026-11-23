import assert from "node:assert/strict";
import { test } from "node:test";
import { animationOf, curveProgress, motionTransformXml, runGroupExport, transformPose } from "./group-helpers.js";

test("Lottie export writes a Motion transform span as instance p/r/s curves", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({
                x: [0, 200],
                y: [0, 50],
                rotation: [0, 60],
                scale: [100, 150],
            }),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("T|0|0|40|50")),
        rows.join(";"),
    );
    for (const property of ["p", "r", "s"]) {
        assert.ok(
            rows.some((row) => row.startsWith(`M|0|2|0|${property}|`)),
            rows.join(";"),
        );
    }
    // A fully curved transform needs no tween-baked diagnostic.
    assert.ok(!rows.some((row) => row.includes("|tween-baked|motion")), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    assert.deepEqual(layer.ks.a, { a: 0, k: [40, 50, 0] });
    assert.deepEqual(layer.ks.p, {
        a: 1,
        k: [
            {
                t: 0,
                s: [140, 110, 0],
                e: [340, 160, 0],
                o: { x: 0.25, y: 0.25 },
                i: { x: 0.75, y: 0.75 },
            },
            { t: 2, s: [340, 160, 0] },
        ],
    });
    assert.deepEqual(layer.ks.r, {
        a: 1,
        k: [
            { t: 0, s: [0], e: [60], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [60] },
        ],
    });
    assert.deepEqual(layer.ks.s, {
        a: 1,
        k: [
            {
                t: 0,
                s: [100, 100, 100],
                e: [150, 150, 100],
                o: { x: 0.25, y: 0.25 },
                i: { x: 0.75, y: 0.75 },
            },
            { t: 2, s: [150, 150, 100] },
        ],
    });
});

test("Lottie export bakes one Motion transform property when its X and Y curves differ", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            // X and Y differ in both value and time handles, so position cannot share one easing.
            motionXML: motionTransformXml(
                { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                [0.25, 0.8, 0.75, 0.75],
                2,
                [0.4, 0.25, 0.75, 0.75],
            ),
            matrices: [transformPose(0), transformPose(curveProgress([0.25, 0.8, 0.75, 0.75], 0.5)), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const progress = curveProgress([0.25, 0.8, 0.75, 0.75], 0.5);
    const rows = String(run.result).split("\n");
    // A partly baked transform still reports its bake.
    assert.ok(rows.includes("D|1|Move|tween-baked|motion"), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    // Position keeps one hold key per frame; rotation and scale still curve.
    assert.deepEqual(layer.ks.p, {
        a: 1,
        k: [
            { t: 0, s: [140, 110, 0], h: 1 },
            { t: 1, s: [140 + 200 * progress, 110 + 50 * progress, 0], h: 1 },
            { t: 2, s: [340, 160, 0], h: 1 },
        ],
    });
    assert.equal(layer.ks.r.a, 1);
    assert.ok((layer.ks.r.k as Array<{ o?: unknown }>).some((key) => key.o));
});

test("Lottie export keeps a Motion span flattened when no transform curve is writable", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            // Single-key channels carry no handles, so every property stays baked.
            motionXML: `<AnimationCore TimeScale="24000" Version="1" duration="2000"><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5"/><PropertyContainer id="Basic_Motion"><Property id="Motion_X"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Motion_Y"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Rotation_Z"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Transformation"><Property id="Scale_X"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property><Property id="Scale_Y"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property></PropertyContainer></AnimationCore>`,
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("T|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("S|0|0|Move|")),
        rows.join(";"),
    );
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
});

test("Lottie export reads Motion transform curves in a range that starts after frame 0", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        startFrame: 3,
        endFrame: 5,
        tweenSpan: {
            start: 2,
            end: 4,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({
                x: [0, 200],
                y: [0, 50],
                rotation: [0, 60],
                scale: [100, 150],
            }),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("M|2|4|0|p|")),
        rows.join(";"),
    );
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    assert.deepEqual(
        (layer.ks.p.k as Array<{ t: number }>).map(({ t }) => t),
        [0, 2],
    );
    assert.deepEqual((layer.ks.p.k as Array<{ s: number[] }>)[0].s, [140, 110, 0]);
});

test("Lottie export stops a static instance run at a Motion transform span", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move", symbolType: "movie clip", matrix: transformPose(0) }],
        parentFrameCount: 4,
        tweenSpan: {
            start: 1,
            end: 3,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({
                x: [0, 200],
                y: [0, 50],
                rotation: [0, 60],
                scale: [100, 150],
            }),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layers = animationOf(run.result).layers.filter(({ ty }) => ty === 0);
    // The held lead is its own static run; the span's row must not swallow it or overlap it.
    const staticLayer = layers.find(({ ip }) => ip === 0);
    assert.ok(staticLayer);
    assert.equal(staticLayer.op, 1);
    const motionLayer = layers.find(({ ip }) => ip === 1);
    assert.ok(motionLayer);
    assert.equal(motionLayer.op, 4);
});

test("Lottie export writes several Motion transform spans in one slot", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        tweenSpans: [
            {
                start: 0,
                end: 1,
                motionObject: true,
                startColorMode: "none",
                motionXML: motionTransformXml(
                    { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                    [0.25, 0.25, 0.75, 0.75],
                    1,
                ),
                matrices: [transformPose(0), transformPose(1)],
            },
            {
                start: 3,
                end: 4,
                motionObject: true,
                startColorMode: "none",
                motionXML: motionTransformXml(
                    { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                    [0.25, 0.25, 0.75, 0.75],
                    1,
                ),
                matrices: [transformPose(0), transformPose(1)],
            },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("M|0|1|0|p|")),
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("M|3|4|0|p|")),
        rows.join(";"),
    );
    const layers = animationOf(run.result).layers.filter(({ ty }) => ty === 0);
    const curved = layers.filter((layer: { ks: { p: { a?: number } } }) => layer.ks.p.a === 1);
    assert.equal(curved.length, 2);
    // Two Motion runs and the static frames between them never overlap.
    assert.deepEqual(
        layers.map(({ ip, op }: { ip: number; op: number }) => [ip, op]).sort((a, b) => a[0] - b[0]),
        [
            [0, 2],
            [2, 3],
            [3, 5],
            [5, 6],
        ],
    );
});

test("Lottie export keeps a Motion transform span flattened when the range ends inside it", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        startFrame: 1,
        endFrame: 2,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] }),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("T|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("S|0|0|Move|")),
        rows.join(";"),
    );
    assert.ok(rows.includes("D|0|Move|tween-baked|motion"), rows.join(";"));
});

test("Lottie export keeps a Motion transform span flattened when the range starts inside it", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        startFrame: 2,
        endFrame: 5,
        tweenSpan: {
            start: 0,
            end: 4,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml(
                { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                [0.25, 0.25, 0.75, 0.75],
                4,
            ),
            matrices: [0, 0.25, 0.5, 0.75, 1].map((progress) => transformPose(progress)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("S|1|0|Move|")),
        rows.join(";"),
    );
});

test("Lottie export flattens a Motion transform span with a mirrored frame", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 100], y: [0, 100], rotation: [0, 0], scale: [100, -100] }),
            matrices: [
                { a: 1, b: 0, c: 0, d: 1, tx: 100, ty: 100 },
                { a: -0.5, b: 0, c: 0, d: 1, tx: 150, ty: 150 },
                { a: -1, b: 0, c: 0, d: 1, tx: 200, ty: 200 },
            ],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("S|0|0|Move|")),
        rows.join(";"),
    );
});

test("Lottie export holds flat Motion rotation and scale keys", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 200], y: [0, 50], rotation: [0, 0], scale: [100, 100] }),
            matrices: [0, 0.5, 1].map((progress) => ({
                a: 1,
                b: 0,
                c: 0,
                d: 1,
                tx: 140 + 200 * progress,
                ty: 110 + 50 * progress,
            })),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    // A zero-delta segment holds instead of writing null easing handles.
    assert.deepEqual(layer.ks.r, {
        a: 1,
        k: [
            { t: 0, s: [0], h: 1 },
            { t: 2, s: [0] },
        ],
    });
    assert.deepEqual(layer.ks.s, {
        a: 1,
        k: [
            { t: 0, s: [100, 100, 100], h: 1 },
            { t: 2, s: [100, 100, 100] },
        ],
    });
});

test("Lottie export flattens a Motion transform span whose pivot estimate misses the poses", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] }),
            matrices: [transformPose(0), { ...transformPose(0.5), tx: transformPose(0.5).tx + 2 }, transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("S|0|0|Move|")),
        rows.join(";"),
    );
    assert.ok(rows.includes("D|1|Move|tween-baked|motion"), rows.join(";"));
});

test("Lottie export flattens adjacent Motion transform spans instead of double-covering their join", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpans: [
            {
                start: 0,
                end: 2,
                motionObject: true,
                startColorMode: "none",
                motionXML: motionTransformXml(
                    { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                    [0.25, 0.25, 0.75, 0.75],
                    2,
                ),
                matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
            },
            {
                start: 2,
                end: 4,
                motionObject: true,
                startColorMode: "none",
                motionXML: motionTransformXml(
                    { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                    [0.25, 0.25, 0.75, 0.75],
                    2,
                ),
                matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
            },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("T|")), rows.join(";"));
    // Both spans stay sampled and baked; neither disappears from the export.
    for (const frame of [0, 3, 4]) {
        assert.ok(
            rows.some((row) => row.startsWith(`S|${frame}|0|Move|`)),
            rows.join(";"),
        );
    }
    assert.ok(!rows.some((row) => row.includes("motion-not-supported")), rows.join(";"));
});

test("Lottie export writes the Motion transform point in the shifted asset space", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        shapePoints: [
            [-20, -10],
            [20, -10],
            [20, 10],
            [-20, 10],
        ],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] }),
            matrices: [
                transformPose(0, { x: 0, y: 0 }),
                transformPose(0.5, { x: 0, y: 0 }),
                transformPose(1, { x: 0, y: 0 }),
            ],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    // The symbol bounds start at (-20,-10), so the viewport shifts content by (21,11).
    assert.deepEqual(layer.ks.a, { a: 0, k: [21, 11, 0] });
    assert.deepEqual((layer.ks.p.k as Array<{ s: number[] }>)[0].s, [100, 60, 0]);
});

test("Lottie export reads a non-default Motion transform point percentage", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml(
                { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                [0.25, 0.25, 0.75, 0.75],
                2,
                [0.25, 0.25, 0.75, 0.75],
                [0.25, 0.75],
            ),
            matrices: [
                transformPose(0, { x: 25, y: 65 }),
                transformPose(0.5, { x: 25, y: 65 }),
                transformPose(1, { x: 25, y: 65 }),
            ],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    assert.deepEqual(layer.ks.a, { a: 0, k: [25, 65, 0] });
    assert.deepEqual((layer.ks.p.k as Array<{ s: number[] }>)[0].s, [125, 125, 0]);
});
