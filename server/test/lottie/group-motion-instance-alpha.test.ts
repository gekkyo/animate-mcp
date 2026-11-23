import assert from "node:assert/strict";
import { test } from "node:test";
import {
    animationOf,
    motionFadeXml,
    motionMultiSegmentXml,
    motionTransformXml,
    rotation,
    runGroupExport,
    transformPose,
    verticesAt,
} from "./group-helpers.js";

test("Lottie export carries a constant Motion alpha from the XML onto the instance row", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionTransformXml(
                { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                [0.25, 0.25, 0.75, 0.75],
                2,
                [0.25, 0.25, 0.75, 0.75],
                [0.5, 0.5],
                50,
            ),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, { a: 0, k: 50 });
});

test("Lottie export curves position when only one Motion axis moves", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 0], y: [0, 50], rotation: [0, 0], scale: [100, 100] }),
            matrices: [0, 0.5, 1].map((progress) => ({
                a: 1,
                b: 0,
                c: 0,
                d: 1,
                tx: 140,
                ty: 110 + 50 * progress,
            })),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    // A flat X borrows the moving Y's easing.
    assert.deepEqual(layer.ks.p, {
        a: 1,
        k: [
            { t: 0, s: [180, 160, 0], e: [180, 210, 0], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [180, 210, 0] },
        ],
    });
});

test("Lottie export reports a Motion bake when the curved span cannot become an instance row", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move", itemType: "button" }],
        parentFrameCount: 3,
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
    // The sampling pass suppressed the diagnostic for the fully curved span; the flatten fallback
    // must report it again.
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
});

test("Lottie export treats Motion alpha handle overshoot as animated", async () => {
    const overshoot =
        '<PropertyContainer id="Colors"><Property id="Alpha_Amount"><Keyframe anchor="0,100" next="500,120" previous="0,100" roving="0" timevalue="0"/><Keyframe anchor="0,100" next="0,100" previous="-500,80" roving="0" timevalue="2000"/></Property></PropertyContainer>';
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            // Equal alpha anchors with handles outside the segment range: the channel still animates,
            // so the span must keep the flattened alpha curve rather than a static instance alpha.
            motionXML: motionTransformXml({
                x: [0, 200],
                y: [0, 50],
                rotation: [0, 60],
                scale: [100, 150],
            }).replace("</AnimationCore>", `${overshoot}</AnimationCore>`),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("C|0|2|0|")),
        rows.join(";"),
    );
});

test("Lottie export writes a multi-segment Motion transform curve", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionMultiSegmentXml({
                x: [0, 100, 200],
                y: [0, 25, 50],
                rotation: [0, 30, 60],
                scale: [100, 125, 150],
            }),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.includes("|tween-baked|motion")), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    for (const property of ["p", "r", "s"] as const) {
        assert.deepEqual(
            (layer.ks[property].k as Array<{ t: number }>).map(({ t }) => t),
            [0, 1, 2],
        );
    }
    const middleKey = layer.ks.p.k[1] as {
        t: number;
        s: number[];
        e: number[];
        o: { x: number; y: number };
        i: { x: number; y: number };
    };
    assert.equal(middleKey.t, 1);
    assert.deepEqual(middleKey.s, [240, 135, 0]);
    assert.deepEqual(middleKey.e, [340, 160, 0]);
    assert.ok(Math.abs(middleKey.o.x - 1 / 3) < 1e-9 && Math.abs(middleKey.o.y - 1 / 3) < 1e-9);
    assert.ok(Math.abs(middleKey.i.x - 2 / 3) < 1e-9 && Math.abs(middleKey.i.y - 2 / 3) < 1e-9);
});

test("Lottie export splits an instance run when its alpha changes", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        stageColorModes: { 0: "alpha", 4: "alpha", 5: "alpha" },
        stageAlphaPercents: { 0: 100, 4: 50, 5: 50 },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result)
        .split("\n")
        .filter((row) => row.startsWith("I|0|Move|"))
        .map((row) => row.split("|"));
    assert.equal(rows.length, 2, rows.map((row) => row.join("|")).join(";"));
    assert.deepEqual(
        rows.map((row) => [Number(row[6]), Number(row[7]), Number(row[14])]),
        [
            [0, 4, 100],
            [4, 6, 50],
        ],
    );
});

test("Lottie export keeps a Motion alpha span with another channel omitted", async () => {
    const brightness =
        '<Property id="Brightness_Amount"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/><Keyframe anchor="0,50" next="0,50" previous="0,50" roving="0" timevalue="2000"/></Property>';
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionFadeXml(100, 0, 2).replace("</AnimationCore>", `${brightness}</AnimationCore>`),
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween|motion-not-supported`), rows.join(";"));
    }
    // The all-or-nothing rule omits the whole span, alpha included.
    assert.deepEqual(verticesAt(run.result, 2), undefined);
    assert.ok(!rows.some((row) => row.startsWith("O|")), rows.join(";"));
});

test("Lottie export writes a static instance alpha as layer opacity", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Fade", colorMode: "alpha", colorAlphaPercent: 50 }],
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined, String(run.error));
    const row = String(run.result)
        .split("\n")
        .find((line) => line.startsWith("I|0|Fade|"));
    assert.ok(row, String(run.result));
    assert.equal(row.split("|")[14], "50", "the instance row carries its own alpha");
    const layer = animationOf(run.result).layers.find(({ refId }) => refId === "comp_Fade");
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, { a: 0, k: 50 });
});

test("Lottie export applies instance alpha to a flattened target", async () => {
    // A sheared matrix is not row-eligible, so the alpha rides on the flattened shape layer.
    const sheared = { a: 1, b: 0, c: 0.05, d: 1, tx: 0, ty: 0 };
    const run = await runGroupExport({
        symbols: [{ name: "Fade", matrix: sheared, colorMode: "alpha", colorAlphaPercent: 40 }],
        parentFrameCount: 2,
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("I|")), rows.join(";"));
    assert.ok(rows.includes("O|0|0|40"), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, { a: 0, k: 40 });
});

test("Lottie export keeps nested instance alpha as the product of its layers", async () => {
    /**
     * Runs the nested fixture with one stage parent alpha.
     * @param outerAlpha Alpha percent on the stage placement.
     * @returns Harness run result.
     */
    const nested = async (outerAlpha: number) =>
        runGroupExport({
            symbols: [
                {
                    name: "Outer",
                    colorMode: "alpha",
                    colorAlphaPercent: outerAlpha,
                    contents: [["nested:Inner"], ["nested:Inner"]],
                    childColorMode: "alpha",
                    childColorAlphaPercent: 50,
                },
                { name: "Inner", onStage: false, contents: [["shape"]] },
            ],
            parentFrameCount: 2,
        });
    const run = await nested(50);
    assert.equal(run.error, undefined, String(run.error));
    const animation = animationOf(run.result);
    const outer = animation.layers.find(({ refId }) => refId === "comp_Outer");
    const inner = animation.assets
        .find(({ id }) => id === "comp_Outer")
        ?.layers?.find(({ refId }) => refId === "comp_Inner");
    assert.ok(outer && inner);
    assert.deepEqual(outer.ks.o, { a: 0, k: 50 });
    assert.deepEqual(inner.ks.o, { a: 0, k: 50 });
    // Lottie multiplies the precomp layer's opacity with the definition's own rows.
    assert.equal(((outer.ks.o as { k: number }).k * (inner.ks.o as { k: number }).k) / 100, 25);
    // A zero parent makes the effective child opacity zero.
    const zero = await nested(0);
    assert.equal(zero.error, undefined, String(zero.error));
    const zeroOuter = animationOf(zero.result).layers.find(({ refId }) => refId === "comp_Outer");
    assert.ok(zeroOuter);
    assert.deepEqual(zeroOuter.ks.o, { a: 0, k: 0 });
});
