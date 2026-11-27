import assert from "node:assert/strict";
import { test } from "node:test";
import { animationOf, bakedDiagnostics, rotation, runGroupExport, verticesAt } from "./group-helpers.js";
import { withRangeStart } from "./payload.js";

/**
 * Reads the stage shape layer that holds a baked tween's opacity keys.
 * @param payload Raw JSFL result.
 * @returns The shape layer.
 */
const bakedLayer = (payload: unknown) => {
    const layer = animationOf(payload).layers.find(({ ty }) => ty === 4);
    assert.ok(layer, "the baked span exports as a shape layer");
    return layer;
};

/**
 * Lists the opacity hold-key values of the baked shape layer.
 * @param payload Raw JSFL result.
 * @returns One alpha percent per key.
 */
const opacityValues = (payload: unknown) => {
    const opacity = bakedLayer(payload).ks.o as { k: { s: number[] }[] };
    return opacity.k.map(({ s }) => s[0]);
};

/**
 * Lists the text of a run's rows.
 * @param payload Raw JSFL result.
 * @returns Row text.
 */
const rowText = (payload: unknown) => String(payload).split("\n");

test("Lottie export bakes a Classic fade-out as one opacity hold key per frame", async () => {
    const alphas = [100, 83, 71, 60, 48, 37, 25];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 7,
        tweenSpan: {
            start: 0,
            end: 6,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertedAlphaPercents: alphas,
            matrices: Array.from({ length: 7 }, (_, frame) => rotation(0, 10 + frame * 10, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.equal(rows.filter((row) => row.startsWith("D|") && row.includes("|tween|")).length, 0, rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        Array.from({ length: 6 }, (_, frame) => ({ frame, reason: "classic" })),
    );
    assert.deepEqual(bakedLayer(run.result).ks.o, {
        a: 1,
        k: alphas.map((alpha, frame) => ({ t: frame, s: [alpha], h: 1 })),
    });
});

test("Lottie export reads the advanced color mode a converted Classic alpha frame uses", async () => {
    const alphas = [100, 83, 71, 60, 48, 37, 25];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 7,
        tweenSpan: {
            start: 0,
            end: 6,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertedAlphaPercents: alphas,
            convertAlpha: "advanced",
            matrices: Array.from({ length: 7 }, (_, frame) => rotation(0, 10 + frame * 10, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    // Real Animate stores the interpolated alpha as colorMode "advanced" on converted keys; the
    // exporter must read colorAlphaPercent instead of reporting color-effect/alpha-readback.
    assert.equal(
        rowText(run.result).filter((row) => row.startsWith("D|") && row.includes("|tween|")).length,
        0,
        rowText(run.result).join(";"),
    );
    assert.deepEqual(opacityValues(run.result), alphas);
});

test("Lottie export bakes a two-frame Classic alpha span from its single converted frame", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 2,
        tweenSpan: {
            start: 0,
            end: 1,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertedAlphaPercents: [100, 25],
            matrices: [rotation(0, 10, 0), rotation(0, 20, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(bakedDiagnostics(run.result, "Move"), [{ frame: 0, reason: "classic" }]);
    assert.deepEqual(opacityValues(run.result), [100, 25]);
});

test("Lottie export resets a baked Classic fade-in to full opacity", async () => {
    const alphas = [25, 40, 60, 80, 100];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 0,
            end: 4,
            startColorMode: "alpha",
            startColorAlphaPercent: 25,
            convertedAlphaPercents: alphas,
            matrices: Array.from({ length: 5 }, () => rotation(0, 10, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(bakedLayer(run.result).ks.o, {
        a: 1,
        k: [
            { t: 0, s: [25], h: 1 },
            { t: 1, s: [40], h: 1 },
            { t: 2, s: [60], h: 1 },
            { t: 3, s: [80], h: 1 },
            { t: 4, s: [100], h: 1 },
        ],
    });
});

test("Lottie export bakes alpha with a no-color-effect endpoint in both directions", async () => {
    const fadeOut = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 4,
        tweenSpan: {
            start: 0,
            end: 3,
            startColorMode: "alpha",
            startColorAlphaPercent: 25,
            convertedAlphaPercents: [25, 50, 75, 100],
            matrices: Array.from({ length: 4 }, () => rotation(0, 10, 0)),
        },
    });
    assert.equal(fadeOut.error, undefined, String(fadeOut.error));
    assert.deepEqual(
        bakedDiagnostics(fadeOut.result, "Move").map(({ reason }) => reason),
        ["classic", "classic", "classic"],
    );
    assert.deepEqual(opacityValues(fadeOut.result), [25, 50, 75, 100]);

    const fadeIn = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 4,
        tweenSpan: {
            start: 0,
            end: 3,
            ease: 0,
            startColorMode: "none",
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertedAlphaPercents: [100, 75, 50, 25],
            matrices: Array.from({ length: 4 }, () => rotation(0, 10, 0)),
        },
    });
    assert.equal(fadeIn.error, undefined, String(fadeIn.error));
    assert.equal(
        rowText(fadeIn.result).filter((row) => row.startsWith("D|") && row.includes("|tween|")).length,
        0,
        rowText(fadeIn.result).join(";"),
    );
    assert.deepEqual(opacityValues(fadeIn.result), [100, 75, 50, 25]);
});

test("Lottie export reads advanced alpha from a converted Classic span inside a symbol", async () => {
    const alphas = [100, 83, 71, 60, 48, 37, 25];
    const run = await runGroupExport({
        symbols: [
            {
                name: "Inner",
                contents: Array.from({ length: 7 }, () => ["nested:Box"]),
                innerSpan: true,
                innerStartColorMode: "alpha",
                innerStartColorAlphaPercent: 100,
                innerEndColorMode: "alpha",
                innerEndColorAlphaPercent: 25,
                innerConvertAlpha: "advanced",
                innerAlphaPercents: alphas,
            },
            { name: "Box", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 7,
    });
    assert.equal(run.error, undefined, String(run.error));
    const inner = animationOf(run.result).assets.find(({ id }) => id === "comp_Inner");
    const faded = inner?.layers?.find(({ ks }) => ks.o?.a === 1);
    assert.ok(faded, "the inner Classic alpha span exports an animated opacity layer");
    const opacity = faded.ks.o as { k: { s: number[] }[] };
    assert.deepEqual(
        opacity.k.map(({ s }) => s[0]),
        alphas,
    );
});

test("Lottie export reports a Classic span mixing alpha with another color mode as color-effect", async () => {
    const advancedEnd = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "advanced",
            convertedAlphaPercents: [100, 75, 50],
            matrices: [rotation(0, 10, 0), rotation(0, 20, 0), rotation(0, 30, 0)],
        },
    });
    assert.equal(advancedEnd.error, undefined, String(advancedEnd.error));
    const endRows = rowText(advancedEnd.result);
    assert.deepEqual(
        endRows.filter((row) => row.startsWith("D|")),
        ["D|0|Move|color-effect|", "D|1|Move|color-effect|", "D|2|Move|color-effect|"],
    );
    assert.deepEqual(advancedEnd.convertCalls, []);
    assert.ok(!endRows.some((row) => row.startsWith("S|") || row.startsWith("O|")), endRows.join(";"));

    // The mixed rule also applies when the unsupported mode is on the start keyframe; the
    // terminal keyframe stays an ordinary alpha frame and exports as today.
    const advancedStart = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            startColorMode: "advanced",
            endColorMode: "alpha",
            endColorAlphaPercent: 50,
            matrices: [rotation(0, 10, 0), rotation(0, 20, 0), rotation(0, 30, 0)],
        },
    });
    assert.equal(advancedStart.error, undefined, String(advancedStart.error));
    const startRows = rowText(advancedStart.result);
    assert.deepEqual(
        startRows.filter((row) => row.startsWith("D|")),
        ["D|0|Move|color-effect|", "D|1|Move|color-effect|"],
    );
    assert.deepEqual(
        startRows.filter((row) => row.startsWith("O|")),
        ["O|2|0|50"],
    );
    assert.deepEqual(advancedStart.convertCalls, []);
});

test("Lottie export reports a Classic span with a color mode but no alpha as color-effect", async () => {
    const brightness = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            startColorMode: "brightness",
            endColorMode: "none",
            matrices: [rotation(0, 10, 0), rotation(0, 20, 0), rotation(0, 30, 0)],
        },
    });
    assert.equal(brightness.error, undefined, String(brightness.error));
    const brightnessRows = rowText(brightness.result);
    assert.deepEqual(
        brightnessRows.filter((row) => row.startsWith("D|")),
        ["D|0|Move|color-effect|", "D|1|Move|color-effect|"],
    );
    assert.equal(bakedDiagnostics(brightness.result, "Move").length, 0);
    assert.deepEqual(brightness.convertCalls, []);

    // Two unsupported modes at the endpoints follow the same rule; the terminal keyframe is
    // diagnosed by the static color-effect path.
    const advanced = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            startColorMode: "tint",
            endColorMode: "advanced",
            matrices: [rotation(0, 10, 0), rotation(0, 20, 0), rotation(0, 30, 0)],
        },
    });
    assert.equal(advanced.error, undefined, String(advanced.error));
    assert.deepEqual(
        rowText(advanced.result).filter((row) => row.startsWith("D|")),
        ["D|0|Move|color-effect|", "D|1|Move|color-effect|", "D|2|Move|color-effect|"],
    );
    assert.deepEqual(advanced.convertCalls, []);
});

test("Lottie export follows non-linear converted Classic alpha reads for numeric and custom easing", async () => {
    for (const fixture of [
        { ease: 100, alphas: [100, 96, 84, 62, 25] },
        { customEase: true, alphas: [100, 90, 95, 70, 25] },
    ]) {
        const run = await runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: 5,
            tweenSpan: {
                start: 0,
                end: 4,
                startColorMode: "alpha",
                startColorAlphaPercent: fixture.alphas[0],
                endColorMode: "alpha",
                endColorAlphaPercent: fixture.alphas[4],
                convertedAlphaPercents: fixture.alphas,
                ease: fixture.ease,
                customEase: fixture.customEase,
                matrices: Array.from({ length: 5 }, () => rotation(0, 10, 0)),
            },
        });
        assert.equal(run.error, undefined, String(run.error));
        const rows = rowText(run.result);
        // The baked keys follow the converted reads, not a linear or fitted curve.
        assert.deepEqual(opacityValues(run.result), fixture.alphas);
        assert.ok(
            !rows.some((row) => row.startsWith("E|") || row.startsWith("G|") || row.startsWith("C|")),
            rows.join(";"),
        );
        assert.deepEqual(
            bakedDiagnostics(run.result, "Move").map(({ reason }) => reason),
            ["classic", "classic", "classic", "classic"],
        );
        assert.ok(!rows.some((row) => row.includes("unsupported-ease")), rows.join(";"));
    }
});

test("Lottie export keeps a multi-frame MovieClip alpha tween on an instance row with group and opacity keys", async () => {
    const run = await runGroupExport({
        symbols: [
            {
                name: "Clip",
                itemType: "movie clip",
                symbolType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
            },
        ],
        parentFrameCount: 4,
        tweenSpan: {
            start: 0,
            end: 3,
            ease: 0,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertedAlphaPercents: [100, 75, 50, 25],
            matrices: Array.from({ length: 4 }, (_, frame) => rotation(0, 10 + frame * 10, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(1, 9)),
        [["0", "Clip", "Clip", "movieclip", "0", "0", "4", "1"]],
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("G|")),
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|0|0|100", "O|1|0|75", "O|2|0|50", "O|3|0|25"],
    );
    assert.deepEqual(bakedDiagnostics(run.result, "Clip"), []);
    const instance = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(instance, "the MovieClip remains a precomp instance");
    assert.deepEqual(instance.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], h: 1 },
            { t: 1, s: [75], h: 1 },
            { t: 2, s: [50], h: 1 },
            { t: 3, s: [25], h: 1 },
        ],
    });
    assert.deepEqual(run.convertCalls, [[0, 0, 3]]);
});

test("Lottie export diagnoses a multi-frame MovieClip alpha span without groupable easing", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", symbolType: "movie clip", contents: [["shape"], ["shape"]] }],
        parentFrameCount: 4,
        tweenSpan: {
            start: 0,
            end: 3,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertedAlphaPercents: [100, 75, 50, 25],
            matrices: Array.from({ length: 4 }, (_, frame) => rotation(0, 10 + frame * 10, 0)),
        },
    });
    const rows = rowText(run.result);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("D|")),
        [0, 1, 2].map((frame) => `D|${frame}|Clip|tween|movieclip-alpha`),
    );
    assert.equal(
        rows.some((row) => row.startsWith("I|")),
        false,
    );
    assert.equal(
        rows.some((row) => /^S\|[012]\|/.test(row)),
        false,
    );
});

test("Lottie export keeps a range-clipped MovieClip alpha span's O rows in absolute frames", async () => {
    // The shared helper runs the scenario at a non-zero 1-based start and decodes it, so a row
    // written in 0-based frames fails in `convert`; every row kind goes through the same check.
    let run: Awaited<ReturnType<typeof runGroupExport>> | undefined;
    const { payload, animation } = await withRangeStart(async (startFrame, endFrame) => {
        run = await runGroupExport({
            symbols: [
                {
                    name: "Clip",
                    itemType: "movie clip",
                    symbolType: "movie clip",
                    contents: [["shape"], ["shape"], ["shape"]],
                },
            ],
            parentFrameCount: 5,
            startFrame,
            endFrame,
            tweenSpan: {
                start: 0,
                end: 4,
                ease: 0,
                startColorMode: "alpha",
                startColorAlphaPercent: 100,
                endColorMode: "alpha",
                endColorAlphaPercent: 20,
                convertedAlphaPercents: [100, 80, 60, 40, 20],
                matrices: Array.from({ length: 5 }, () => rotation(0, 10, 0)),
            },
        });
        return run.result;
    });
    assert.ok(run);
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(payload);
    // O rows carry the scope's absolute frame, so the converter can place them in the clipped range.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|1|0|80", "O|2|0|60", "O|3|0|40"],
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(5, 9)),
        [["1", "0", "3", "1"]],
    );
    assert.ok(
        animation.layers.some(({ ty }) => ty === 0),
        "the clip stays a precomp instance",
    );
});

test("Lottie export holds an MC alpha tween through its later static alpha key", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", symbolType: "movie clip", contents: [["shape"], ["shape"]] }],
        parentFrameCount: 4,
        tweenSpan: {
            start: 0,
            end: 2,
            ease: 0,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertedAlphaPercents: [100, 60, 25],
            matrices: [rotation(0, 0, 0), rotation(0, 10, 0), rotation(0, 20, 0)],
        },
        stageColorModes: { 3: "alpha" },
        stageAlphaPercents: { 3: 40 },
    });
    const rows = rowText(run.result);
    assert.equal(rows.filter((row) => row.startsWith("I|")).length, 1, rows.join(";"));
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|0|0|100", "O|1|0|60", "O|2|0|25", "O|3|0|40"],
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [
            ["0", "2"],
            ["3", "3"],
        ],
    );
});

test("Lottie export groups a lead alpha hold in front of a MovieClip alpha span", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", symbolType: "movie clip", contents: [["shape"], ["shape"]] }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 2,
            end: 4,
            ease: 0,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertedAlphaPercents: [100, 75, 50],
            matrices: [rotation(0, 0, 0), rotation(0, 20, 0), rotation(0, 40, 0)],
        },
        stageColorModes: { 0: "alpha", 1: "alpha" },
        stageAlphaPercents: { 0: 40, 1: 40 },
    });
    const rows = rowText(run.result);
    assert.equal(rows.filter((row) => row.startsWith("I|")).length, 1, rows.join(";"));
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|0|0|40", "O|1|0|40", "O|2|0|100", "O|3|0|75", "O|4|0|25"],
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [["2", "4"]],
    );
});

test("Lottie export groups two adjacent MovieClip alpha spans in one slot", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", symbolType: "movie clip", contents: [["shape"], ["shape"]] }],
        parentFrameCount: 5,
        tweenSpans: [
            {
                start: 0,
                end: 2,
                ease: 0,
                startColorMode: "alpha",
                startColorAlphaPercent: 100,
                endColorMode: "alpha",
                endColorAlphaPercent: 50,
                convertedAlphaPercents: [100, 75, 50],
                matrices: [rotation(0, 0, 0), rotation(0, 10, 0), rotation(0, 20, 0)],
            },
            {
                start: 2,
                end: 4,
                ease: 0,
                startColorMode: "alpha",
                startColorAlphaPercent: 50,
                endColorMode: "alpha",
                endColorAlphaPercent: 25,
                convertedAlphaPercents: [50, 40, 25],
                matrices: [rotation(0, 20, 0), rotation(0, 30, 0), rotation(0, 40, 0)],
            },
        ],
    });
    const rows = rowText(run.result);
    assert.equal(rows.filter((row) => row.startsWith("I|")).length, 1, rows.join(";"));
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|0|0|100", "O|1|0|75", "O|2|0|50", "O|3|0|40", "O|4|0|25"],
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [
            ["0", "2"],
            ["2", "4"],
        ],
    );
});

test("Lottie export omits an alpha tween on a MovieClip whose frame count is unreadable", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"]], frameCount: null }],
        parentFrameCount: 4,
        tweenSpan: {
            start: 0,
            end: 3,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertedAlphaPercents: [100, 75, 50, 25],
            matrices: Array.from({ length: 4 }, () => rotation(0, 10, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    // An unreadable frame count is treated as unsafe: no conversion and no baked clip frames.
    assert.deepEqual(run.convertCalls, []);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("D|")),
        ["D|0|Clip|tween|", "D|1|Clip|tween|", "D|2|Clip|tween|"],
    );
    assert.equal(bakedDiagnostics(run.result, "Clip").length, 0);
});

test("Lottie export bakes an alpha tween on a one-frame MovieClip", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"]] }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 50,
            convertedAlphaPercents: [100, 75, 50],
            matrices: Array.from({ length: 3 }, () => rotation(0, 10, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(opacityValues(run.result), [100, 75, 50]);
    assert.deepEqual(
        bakedDiagnostics(run.result, "Clip").map(({ reason }) => reason),
        ["classic", "classic"],
    );
});

test("Lottie export bakes an alpha tween on a Graphic that contains a multi-frame MovieClip", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Clip"]] },
            {
                name: "Clip",
                onStage: false,
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
            },
        ],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 50,
            convertedAlphaPercents: [100, 75, 50],
            matrices: [rotation(0, 10, 0), rotation(0, 30, 0), rotation(0, 50, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    // The guard targets the tween's own target, not a MovieClip nested inside it: the fade bakes
    // and the inner clip keeps the existing flattened-playback diagnostic.
    assert.deepEqual(opacityValues(run.result), [100, 75, 50]);
    assert.ok(
        rows.some((row) => row.includes("|nested-movieclip")),
        rows.join(";"),
    );
});

test("Lottie export omits a Classic alpha span whose converted readback stays at the start value", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 0,
            end: 4,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertAlpha: "stale",
            matrices: Array.from({ length: 5 }, () => rotation(0, 10, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("D|") && row.includes("|tween|")),
        Array.from({ length: 4 }, (_, frame) => `D|${frame}|Move|tween|alpha-readback`),
    );
    assert.equal(bakedDiagnostics(run.result, "Move").length, 0);
    // The terminal keyframe is an ordinary frame, so its own alpha still exports.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|4|0|25"],
    );
});

test("Lottie export omits a Classic alpha span whose converted readback is unreadable", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 0,
            end: 4,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertAlpha: "missing",
            matrices: Array.from({ length: 5 }, () => rotation(0, 10, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("D|") && row.includes("|tween|")),
        Array.from({ length: 4 }, (_, frame) => `D|${frame}|Move|tween|alpha-readback`),
    );
    assert.equal(bakedDiagnostics(run.result, "Move").length, 0);
    // The terminal keyframe is an ordinary frame, so its own alpha still exports.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|4|0|25"],
    );
});

test("Lottie export multiplies a baked Classic alpha with an ancestor alpha", async () => {
    const run = await runGroupExport({
        symbols: [
            {
                name: "Outer",
                contents: [["nested:Inner"]],
                childColorMode: "alpha",
                childColorAlphaPercent: 50,
            },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 50,
            convertedAlphaPercents: [100, 75, 50],
            matrices: [rotation(0, 10, 0), rotation(0, 30, 0), rotation(0, 50, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.ok(rows.includes("O|0|0|50"), rows.join(";"));
    assert.ok(rows.includes("O|1|0|37.5"), rows.join(";"));
    assert.ok(rows.includes("O|2|0|25"), rows.join(";"));
    assert.deepEqual(opacityValues(run.result), [50, 37.5, 25]);
});

test("Lottie export bakes a Classic alpha span's transform and opacity together without a group or ease fit", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 50,
            convertedAlphaPercents: [100, 75, 50],
            ease: 50,
            matrices: [rotation(0, 10, 0), rotation(90, 30, 0), rotation(180, 50, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.ok(
        !rows.some((row) => row.startsWith("E|") || row.startsWith("G|") || row.startsWith("I|")),
        rows.join(";"),
    );
    assert.deepEqual(opacityValues(run.result), [100, 75, 50]);
    assert.deepEqual(
        [0, 1, 2].map((frame) => verticesAt(run.result, frame)?.[0][0]),
        [20, 10, 40],
    );
});

test("Lottie export reads a Classic alpha span when the range starts inside it", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        startFrame: 2,
        endFrame: 4,
        tweenSpan: {
            start: 0,
            end: 4,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 20,
            convertedAlphaPercents: [100, 80, 60, 40, 20],
            matrices: Array.from({ length: 5 }, () => rotation(0, 10, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(opacityValues(run.result), [80, 60, 40]);
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move").map(({ frame, reason }) => ({ frame, reason })),
        [
            { frame: 1, reason: "classic" },
            { frame: 2, reason: "classic" },
            { frame: 3, reason: "classic" },
        ],
    );
});
