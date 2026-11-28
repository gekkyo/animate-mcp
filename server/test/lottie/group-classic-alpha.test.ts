import assert from "node:assert/strict";
import { test } from "node:test";
import { animationOf, bakedDiagnostics, pivotFrames, rotation, runGroupExport, verticesAt } from "./group-helpers.js";
import { assertUnchangedFromHead, withRangeStart } from "./payload.js";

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

/**
 * Runs the end-keyframe item-swap scenario: EndA holds the span and its last frame N holds EndB.
 * @param options Scenario overrides.
 * @param options.customEase Whether the span uses a custom ease.
 * @param options.ease Numeric Classic ease (defaults to 0).
 * @param options.end Last span frame (defaults to 6).
 * @param options.startFrame 1-based first exported frame, with `endFrame`.
 * @param options.endFrame 1-based last exported frame.
 * @param options.matrices Per-frame span matrices (defaults to a constant rotation).
 * @param options.convertedAlphaPercents Per-frame converted alpha readback.
 * @returns The harness run.
 */
const runEndSwapExport = (
    options: {
        customEase?: boolean;
        ease?: number;
        end?: number;
        startFrame?: number;
        endFrame?: number;
        matrices?: Array<{ a: number; b: number; c: number; d: number; tx: number; ty: number }>;
        convertedAlphaPercents?: number[];
    } = {},
) => {
    const end = options.end ?? 6;
    return runGroupExport({
        symbols: [
            { name: "EndA", itemType: "movie clip", symbolType: "movie clip", contents: [["shape"], ["shape"]] },
            {
                name: "EndB",
                onStage: false,
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
            },
        ],
        parentFrameCount: end + 1,
        ...(options.startFrame === undefined ? {} : { startFrame: options.startFrame, endFrame: options.endFrame }),
        tweenSpan: {
            start: 0,
            end,
            ease: options.ease ?? 0,
            ...(options.customEase ? { customEase: true } : {}),
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertedAlphaPercents: options.convertedAlphaPercents ?? [100, 88, 75, 63, 50, 38, 25],
            endLibraryItem: "EndB",
            matrices: options.matrices ?? Array.from({ length: end + 1 }, () => rotation(0, 10, 0)),
        },
    });
};

test("Lottie export splits rows at a MovieClip alpha span's end-keyframe item swap", async () => {
    // Ticket 01 probe: frame N (the end keyframe) belongs to the new item, so the old item's
    // half-open row ends at N-1 and the new item starts its own row at N through the plain path.
    const run = await runEndSwapExport();
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    const instances = rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|"));
    assert.deepEqual(
        instances.map((fields) => [fields[2], fields[6], fields[7]]),
        [
            ["EndA", "0", "6"],
            ["EndB", "6", "7"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(
        instances.map((fields) => Number(fields[14])),
        [100, 25],
        "the old row keeps the start alpha and the new item its keyframe alpha",
    );
    // The old item's span ends at its last visible frame; the new item's keyframe N owns frame N.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [["0", "5"]],
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|0|0|100", "O|1|0|88", "O|2|0|75", "O|3|0|63", "O|4|0|50", "O|5|0|38"],
    );
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), []);
    assert.ok(!rows.some((row) => row.includes("movieclip-alpha")), rows.join(";"));
    const layers = animationOf(run.result).layers.filter(({ ty }) => ty === 0);
    assert.equal(layers.length, 2, rows.join(";"));
    // The old G transform must not leak onto the new item's static row.
    assert.equal(layers.find(({ nm }) => nm === "EndB")?.ks.p.a, 0);
});

test("Lottie export splits an end-swap row when the range starts inside the span", async () => {
    const { payload } = await withRangeStart(
        async (startFrame, endFrame) => {
            const run = await runEndSwapExport({ startFrame, endFrame });
            assert.equal(run.error, undefined, String(run.error));
            return run.result;
        },
        2,
        6,
    );
    const rows = rowText(payload);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(2, 8)),
        [
            ["EndA", "EndA", "movieclip", "1", "0", "5"],
            ["EndB", "EndB", "movieclip", "0", "5", "6"],
        ],
        rows.join(";"),
    );
    // The old item's G span ends on its own last frame (the swap frame is the new item's).
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [["0", "5"]],
        rows.join(";"),
    );
    // O rows stay scope-absolute: the clipped range starts at frame 1 (1-based 2).
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|1|0|88", "O|2|0|75", "O|3|0|63", "O|4|0|50", "O|5|0|38"],
    );
    assert.deepEqual(bakedDiagnostics(payload, "EndA"), []);
});

/**
 * Builds the per-frame matrices of Animate's eased 0..6 Classic span.
 * Animate eases the whole 0..6 span with p(t) = t + k*t*(1-t), t = i/6, so the old item's
 * 0..5 frames follow p(0)..p(5/6) and the shortened span is again quadratic with
 * e' = e*(5/6)/(1 + e/100/6): 16.12903225806452 for ease 20 and -17.241379310344826 for -20.
 * @param k Normalized ease (ease / 100).
 * @param last Translation of the span's end keyframe.
 * @returns Matrix per span frame, start..end inclusive.
 */
const endSwapCurve = (k: number, last: number) => {
    const positions = Array.from({ length: 6 }, (_, frame) => {
        const t = frame / 6;
        return Math.round((t + k * t * (1 - t)) * last * 10000) / 10000;
    });
    return [...positions, last].map((tx) => rotation(0, tx, 0));
};

/**
 * Reads the single G row's fields.
 * @param payload Raw JSFL result.
 * @returns Split G row, or undefined without one.
 */
const groupRow = (payload: unknown) =>
    rowText(payload)
        .find((row) => row.startsWith("G|"))
        ?.split("|");

test("Lottie export recomputes an end-swap MovieClip alpha span's ease for its shortened span", async () => {
    // The old item keeps frames 0..5, so the exported curve must be the restricted full-span
    // curve: ease 16.12903225806452, not the authored 20 (which misses the converted frames).
    const run = await runEndSwapExport({ ease: 20, matrices: endSwapCurve(0.2, 100) });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    const group = groupRow(run.result);
    assert.ok(group, rows.join(";"));
    assert.deepEqual([Number(group[1]), Number(group[2])], [0, 5], "the span stops at the old item's last frame");
    assert.ok(Math.abs(Number(group[4]) - 16.12903225806452) < 1e-9, `recomputed ease ${group[4]}`);
    assert.ok(Math.abs(Number(group[7])) < 1e-9, "the span starts at the first converted pose");
    assert.ok(Math.abs(Number(group[12]) - 86.1111) < 1e-6, `end pose ${group[12]}`);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(2, 3)),
        [["EndA"], ["EndB"]],
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|0|0|100", "O|1|0|88", "O|2|0|75", "O|3|0|63", "O|4|0|50", "O|5|0|38"],
    );
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), []);
    assert.ok(!rows.some((row) => row.includes("movieclip-alpha")), rows.join(";"));
});

test("Lottie export recomputes a negative end-swap ease", async () => {
    const run = await runEndSwapExport({ ease: -20, matrices: endSwapCurve(-0.2, 100) });
    assert.equal(run.error, undefined, String(run.error));
    const group = groupRow(run.result);
    assert.ok(group, rowText(run.result).join(";"));
    assert.deepEqual([Number(group[1]), Number(group[2])], [0, 5]);
    assert.ok(Math.abs(Number(group[4]) + 17.241379310344826) < 1e-9, `recomputed ease ${group[4]}`);
    assert.ok(Math.abs(Number(group[12]) - 80.5556) < 1e-6, `end pose ${group[12]}`);
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), []);
});

test("Lottie export bakes an end-swap MovieClip alpha span with a custom ease on its instance row", async () => {
    // A custom ease has no numeric shape to re-fit, so every old frame becomes a hold key while
    // the item keeps its instance row (I + tm + per-frame G and O rows) and reports tween-baked.
    const run = await runEndSwapExport({ customEase: true });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows
            .filter((row) => row.startsWith("I|"))
            .map((row) => [row.split("|")[2], row.split("|")[6], row.split("|")[7]]),
        [
            ["EndA", "0", "6"],
            ["EndB", "6", "7"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [
            ["0", "0"],
            ["1", "1"],
            ["2", "2"],
            ["3", "3"],
            ["4", "4"],
            ["5", "5"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|0|0|100", "O|1|0|88", "O|2|0|75", "O|3|0|63", "O|4|0|50", "O|5|0|38"],
    );
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), [{ frame: 0, reason: "unsupported-ease" }]);
    assert.ok(!rows.some((row) => row.includes("movieclip-alpha")), rows.join(";"));
    const layers = animationOf(run.result).layers.filter(({ ty }) => ty === 0);
    assert.deepEqual(
        layers.map(({ nm, ip, op }) => [nm, ip, op]),
        [
            ["EndA", 0, 6],
            ["EndB", 6, 7],
        ],
        rows.join(";"),
    );
    assert.equal(layers[0]?.tm?.a, 1, "the old item keeps its simulated playhead");
});

test("Lottie export bakes an end-swap span whose recomputed ease misses the converted frames", async () => {
    // Ease 100 over a linear move: the recomputed eased segment misses the converted frames by far,
    // so the span falls back to one hold key per old frame instead of being omitted.
    const run = await runEndSwapExport({
        ease: 100,
        matrices: Array.from({ length: 7 }, (_, frame) => ({
            a: 1,
            b: 0,
            c: 0,
            d: 1,
            tx: 60 + frame * (320 / 6),
            ty: 25,
        })),
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(2, 3)),
        [["EndA"], ["EndB"]],
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [
            ["0", "0"],
            ["1", "1"],
            ["2", "2"],
            ["3", "3"],
            ["4", "4"],
            ["5", "5"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => Number(row.split("|")[7])),
        Array.from({ length: 6 }, (_, frame) => 60 + frame * (320 / 6)),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|0|0|100", "O|1|0|88", "O|2|0|75", "O|3|0|63", "O|4|0|50", "O|5|0|38"],
    );
    const diagnostics = bakedDiagnostics(run.result, "EndA");
    assert.equal(diagnostics.length, 1, rows.join(";"));
    assert.equal(diagnostics[0]?.frame, 0);
    assert.ok(diagnostics[0]?.reason.startsWith("group-out-of-tolerance"), diagnostics[0]?.reason);
    assert.ok(!rows.some((row) => row.includes("movieclip-alpha")), rows.join(";"));
});

test("Lottie export clips a recomputed end-swap span to a later range", async () => {
    // Frames 1-4: the old item's G span still starts before the range (its full-span endpoints
    // drive the visible frames), while its instance row and O rows stop at the range end.
    const { payload } = await withRangeStart(
        async (startFrame, endFrame) => {
            const run = await runEndSwapExport({ ease: 20, matrices: endSwapCurve(0.2, 100), startFrame, endFrame });
            assert.equal(run.error, undefined, String(run.error));
            return run.result;
        },
        2,
        4,
    );
    const rows = rowText(payload);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(5, 8)),
        [["1", "0", "4"]],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|1|0|88", "O|2|0|75", "O|3|0|63", "O|4|0|50"],
    );
    const group = groupRow(payload);
    assert.ok(group, rows.join(";"));
    assert.deepEqual([Number(group[1]), Number(group[2])], [0, 5]);
    assert.ok(Math.abs(Number(group[4]) - 16.12903225806452) < 1e-9, `recomputed ease ${group[4]}`);
    assert.deepEqual(bakedDiagnostics(payload, "EndA"), []);
});

test("Lottie export bakes a custom-ease end swap inside a clipped range", async () => {
    const { payload } = await withRangeStart(
        async (startFrame, endFrame) => {
            const run = await runEndSwapExport({ customEase: true, startFrame, endFrame });
            assert.equal(run.error, undefined, String(run.error));
            return run.result;
        },
        2,
        4,
    );
    const rows = rowText(payload);
    // Holds stay inside the exported frames; the group's first frame reports the bake.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [
            ["1", "1"],
            ["2", "2"],
            ["3", "3"],
            ["4", "4"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|1|0|88", "O|2|0|75", "O|3|0|63", "O|4|0|50"],
    );
    assert.deepEqual(bakedDiagnostics(payload, "EndA"), [{ frame: 1, reason: "unsupported-ease" }]);
});

test("Lottie export reports a baked end swap at the range start when the span starts later", async () => {
    // Lead frames 0-1 hold the item before the span starts at 2; suppression hides the span's
    // frames, so the bake notice must sit on the group's first exported frame.
    const run = await runGroupExport({
        symbols: [
            { name: "EndA", itemType: "movie clip", symbolType: "movie clip", contents: [["shape"], ["shape"]] },
            { name: "EndB", onStage: false, itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] },
        ],
        parentFrameCount: 7,
        tweenSpan: {
            start: 2,
            end: 6,
            customEase: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 25,
            convertedAlphaPercents: [100, 88, 75, 63, 50],
            endLibraryItem: "EndB",
            matrices: Array.from({ length: 5 }, () => rotation(0, 10, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows
            .filter((row) => row.startsWith("G|") && Number(row.split("|")[1]) >= 2)
            .map((row) => row.split("|").slice(1, 3)),
        [
            ["2", "2"],
            ["3", "3"],
            ["4", "4"],
            ["5", "5"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), [{ frame: 0, reason: "unsupported-ease" }]);
});

test("Lottie export bakes a short end swap with a custom ease instead of writing an invalid G span", async () => {
    // Frames 0-1 are the whole old span: one G segment would need start..end with a mid frame, so
    // the span bakes one hold key per old frame instead of omitting the row.
    const run = await runEndSwapExport({
        end: 2,
        customEase: true,
        convertedAlphaPercents: [100, 75, 25],
        matrices: Array.from({ length: 3 }, () => rotation(0, 10, 0)),
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [
            ["0", "0"],
            ["1", "1"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|0|0|100", "O|1|0|75"],
    );
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), [{ frame: 0, reason: "unsupported-ease" }]);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(2, 3)),
        [["EndA"], ["EndB"]],
        rows.join(";"),
    );
});

test("Lottie export bakes an end-swap span on a layer that also holds a grouped span", async () => {
    // The second span starts on the first span's end keyframe, so the grouped span already keys
    // that frame and the baked holds start one frame later.
    const run = await runGroupExport({
        symbols: [
            { name: "EndA", itemType: "movie clip", symbolType: "movie clip", contents: [["shape"], ["shape"]] },
            { name: "EndB", onStage: false, itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] },
        ],
        parentFrameCount: 7,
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
                matrices: Array.from({ length: 3 }, () => rotation(0, 10, 0)),
            },
            {
                start: 2,
                end: 6,
                customEase: true,
                startColorMode: "alpha",
                startColorAlphaPercent: 50,
                endColorMode: "alpha",
                endColorAlphaPercent: 25,
                convertedAlphaPercents: [50, 44, 38, 31, 25],
                endLibraryItem: "EndB",
                matrices: Array.from({ length: 5 }, () => rotation(0, 10, 0)),
            },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [
            ["0", "2"],
            ["3", "3"],
            ["4", "4"],
            ["5", "5"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|0|0|100", "O|1|0|75", "O|2|0|50", "O|3|0|44", "O|4|0|38", "O|5|0|31"],
    );
    // Suppression leaves only the layer's first frame visible, and the bake notice stays there.
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), [{ frame: 0, reason: "unsupported-ease" }]);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(2, 8)),
        [
            ["EndA", "EndA", "movieclip", "0", "0", "6"],
            ["EndB", "EndB", "movieclip", "0", "6", "7"],
        ],
    );
});

/**
 * Builds a rotating span's per-frame matrices about one pivot.
 * @param count Number of frames.
 * @param stepDegrees Rotation step per frame.
 * @param pivot Instance pivot in symbol-local coordinates.
 * @param pivot.x Pivot x in symbol-local coordinates.
 * @param pivot.y Pivot y in symbol-local coordinates.
 * @param world First frame's pivot world position.
 * @param world.x First frame's pivot world x.
 * @param world.y First frame's pivot world y.
 * @param stepX World x step per frame.
 * @param startFrame First frame's rotation index.
 * @returns Animate-style matrices.
 */
const turningFrames = (
    count: number,
    stepDegrees: number,
    pivot: { x: number; y: number },
    world: { x: number; y: number },
    stepX = 10,
    startFrame = 0,
) =>
    Array.from({ length: count }, (_, offset) => {
        const radians = ((startFrame + offset) * stepDegrees * Math.PI) / 180;
        const cos = Math.cos(radians);
        const sin = Math.sin(radians);
        const worldX = world.x + offset * stepX;
        return {
            a: cos,
            b: sin,
            c: -sin,
            d: cos,
            tx: worldX - (cos * pivot.x - sin * pivot.y),
            ty: world.y - (sin * pivot.x + cos * pivot.y),
        };
    });

test("Lottie export fits a rotating span without the baked end-swap beside it", async () => {
    // The layer's pivot belongs to the rotating span 0-2. The baked end-swap's wild per-frame poses
    // must stay out of the shared pivot fit and skip the eased-segment check, or the whole layer
    // would fall back.
    const run = await runGroupExport({
        symbols: [
            { name: "EndA", itemType: "movie clip", symbolType: "movie clip", contents: [["shape"], ["shape"]] },
            { name: "EndB", onStage: false, itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] },
        ],
        parentFrameCount: 7,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: pivotFrames(3, 30) },
            {
                start: 2,
                end: 6,
                customEase: true,
                startColorMode: "alpha",
                startColorAlphaPercent: 100,
                endColorMode: "alpha",
                endColorAlphaPercent: 25,
                convertedAlphaPercents: [100, 88, 75, 63, 50],
                endLibraryItem: "EndB",
                matrices: [
                    pivotFrames(3, 30)[2],
                    rotation(180, 500, 500),
                    rotation(270, -400, 300),
                    rotation(45, 900, -200),
                    rotation(0, 0, 0),
                ],
            },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    const groups = rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|"));
    assert.deepEqual(
        groups.map((fields) => [Number(fields[1]), Number(fields[2])]),
        [
            [0, 2],
            [3, 3],
            [4, 4],
            [5, 5],
        ],
        rows.join(";"),
    );
    // The pivot is the rotating span's, not a compromise with the baked frames.
    assert.ok(Math.abs(Number(groups[0][5]) - 10) < 1e-6, groups[0].join(","));
    assert.ok(Math.abs(Number(groups[0][6]) - 20) < 1e-6, groups[0].join(","));
    // Each hold carries its converted pose.
    assert.deepEqual(
        groups.slice(1).map((fields) => [Number(fields[7]), Number(fields[8])]),
        [
            [490, 480],
            [-380, 290],
            [892.9289321881345, -178.78679656440357],
        ],
    );
    assert.deepEqual(
        groups.slice(1).map((fields) => Math.round(Number(fields[9]))),
        [180, -90, 45],
    );
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), [{ frame: 0, reason: "unsupported-ease" }]);
    assert.ok(!rows.some((row) => row.includes("movieclip-alpha")), rows.join(";"));
});

test("Lottie export does not retry the end swap when another span's fit fails", async () => {
    // The rotating span 0-2 verifies only about its own pivot; the joint pivot with the end swap's
    // different pivot misses. Baking the end swap cannot fix that other span's failure, so the
    // layer keeps its fallback instead of hiding the failure behind a rebuild.
    const run = await runGroupExport({
        symbols: [
            { name: "EndA", itemType: "movie clip", symbolType: "movie clip", contents: [["shape"], ["shape"]] },
            { name: "EndB", onStage: false, itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] },
        ],
        parentFrameCount: 7,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: pivotFrames(3, 30) },
            {
                start: 2,
                end: 6,
                ease: 0,
                startColorMode: "alpha",
                startColorAlphaPercent: 100,
                endColorMode: "alpha",
                endColorAlphaPercent: 25,
                convertedAlphaPercents: [100, 88, 75, 63, 50],
                endLibraryItem: "EndB",
                matrices: [
                    pivotFrames(3, 30)[2],
                    ...turningFrames(3, 30, { x: 300, y: 20 }, { x: 80, y: 60 }, 10, 3),
                    rotation(0, 0, 0),
                ],
            },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.equal(
        rows.some((row) => row.startsWith("G|")),
        false,
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("D|")),
        [0, 1, 2, 3, 4, 5].map((frame) => `D|${frame}|EndA|tween|movieclip-alpha`),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), []);
});

/**
 * Runs a plain (no end-keyframe item swap) MovieClip alpha span; the differential check proves
 * the end-swap work leaves this path unchanged.
 * @returns The harness run.
 */
const runPlainAlphaScenario = () =>
    runGroupExport({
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

test("Lottie export keeps a plain MovieClip alpha span on its pre-change rows", async () => {
    // Same input as the instance-row test above: only an end-keyframe item swap may change rows,
    // so this plain grouped span must keep the output it had before the end-swap ease work.
    await assertUnchangedFromHead(
        async () => (await runPlainAlphaScenario()).result,
        [
            "I|0|Clip|Clip|movieclip|0|0|4|1|0|0|1|10|0|100|0,1,2,0",
            "O|0|0|100",
            "O|1|0|75",
            "O|2|0|50",
            "O|3|0|25",
            "G|0|3|0|0|0|0|10|0|0|1|1|40|0|0|1|1|Clip",
            "A|Clip|Clip|3|0|0",
            "S|0|0|Inner|#123456|1|10,20;70,20;70,80;10,80||||||0",
            "S|1|0|Inner|#123456|1|20,20;80,20;80,80;20,80||||||0",
            "S|2|0|Inner|#123456|1|30,20;90,20;90,80;30,80||||||0",
        ],
    );
});

test("Lottie export bakes the shortest end-swap span that can keep its row", async () => {
    // Three old frames (0-2) are the fewest a G span accepts, and a bake writes them as holds.
    const run = await runEndSwapExport({
        end: 3,
        customEase: true,
        convertedAlphaPercents: [100, 75, 50, 25],
        matrices: Array.from({ length: 4 }, () => rotation(0, 10, 0)),
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [
            ["0", "0"],
            ["1", "1"],
            ["2", "2"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(2, 8)),
        [
            ["EndA", "EndA", "movieclip", "0", "0", "3"],
            ["EndB", "EndB", "movieclip", "0", "3", "4"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        ["O|0|0|100", "O|1|0|75", "O|2|0|50"],
    );
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), [{ frame: 0, reason: "unsupported-ease" }]);
});

test("Lottie export bakes a one-frame end swap on its instance row", async () => {
    // The old item keeps a single frame, which no G segment can express; one hold key keeps the
    // row and the new item's keyframe stays its own row.
    const run = await runEndSwapExport({
        end: 1,
        customEase: true,
        convertedAlphaPercents: [100, 25],
        matrices: Array.from({ length: 2 }, () => rotation(0, 10, 0)),
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [["0", "0"]],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(2, 8)),
        [
            ["EndA", "EndA", "movieclip", "0", "0", "1"],
            ["EndB", "EndB", "movieclip", "0", "1", "2"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), [{ frame: 0, reason: "unsupported-ease" }]);
});

test("Lottie export bakes an end swap whose old item keeps fewer than three frames", async () => {
    // spanEnd - spanStart === 1 cannot form a G span (its terminal is not past the start frame), so
    // the two old frames bake as holds with the ordinary Classic reason.
    const run = await runEndSwapExport({
        end: 2,
        convertedAlphaPercents: [100, 75, 25],
        matrices: Array.from({ length: 3 }, () => rotation(0, 10, 0)),
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [
            ["0", "0"],
            ["1", "1"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("D|")),
        ["D|0|EndA|tween-baked|classic"],
    );
    assert.ok(!rows.some((row) => row.includes("movieclip-alpha")), rows.join(";"));
});

test("Lottie export bakes an end swap whose only old frame is the span terminal", async () => {
    // Range 1-based 6..7 starts on N-1: the old span would end exactly on the range start, which a
    // G segment cannot express, so that one frame becomes a hold key on the old item's row.
    const run = await runEndSwapExport({ startFrame: 6, endFrame: 7 });
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(1, 3)),
        [["5", "5"]],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(2, 8)),
        [
            ["EndA", "EndA", "movieclip", "1", "0", "1"],
            ["EndB", "EndB", "movieclip", "0", "1", "2"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), [{ frame: 5, reason: "classic" }]);
    assert.ok(!rows.some((row) => row.includes("movieclip-alpha")), rows.join(";"));
});

/**
 * Runs the non-alpha MovieClip scenario whose tail holds a different item; the differential check
 * proves this non-triggering input is unchanged.
 * @returns The harness run.
 */
const runNonAlphaTailScenario = () =>
    runGroupExport({
        symbols: [
            {
                name: "Move",
                itemType: "movie clip",
                symbolType: "movie clip",
                stageEndFrame: 3,
                contents: [["shape"], ["shape"]],
            },
            {
                name: "Other",
                itemType: "movie clip",
                symbolType: "movie clip",
                stageStartFrame: 4,
                stageLayer: 0,
                contents: [["shape"], ["shape"]],
            },
        ],
        parentFrameCount: 6,
        tweenSpan: {
            start: 0,
            end: 3,
            ease: 0,
            matrices: Array.from({ length: 4 }, () => rotation(0, 10, 0)),
        },
    });

test("Lottie export bakes a non-alpha MovieClip tween followed by a different item", async () => {
    // HEAD behavior: the tail hold is another item, so commitGroupSpans fails and the span bakes.
    // Only an alpha end swap may shorten the group's coverage; the rows below are the pre-change
    // output for the same input, so this proves a non-triggering scenario stayed unchanged.
    const square = "20,20;80,20;80,80;20,80";
    await assertUnchangedFromHead(
        async () => (await runNonAlphaTailScenario()).result,
        [
            "D|0|Move|tween-baked|classic",
            `S|0|0|Move|#123456|1|${square}||||||0`,
            "D|1|Move|tween-baked|classic",
            `S|1|0|Move|#123456|1|${square}||||||0`,
            "D|2|Move|tween-baked|classic",
            `S|2|0|Move|#123456|1|${square}||||||0`,
            `S|3|0|Move|#123456|1|${square}||||||0`,
            "S|4|0|Move|#123456|1|10,20;70,20;70,80;10,80||||||0",
            `S|5|0|Move|#123456|1|${square}||||||0`,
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

// Canonical end-swap shapes (ticket end-swap-test-seam/01). Each case declares an input and the
// expected outcome; the builder runs the production JSFL in the VM and decodes its wire rows, so no
// row is written by hand. Smoke-side assertions (server/verification/smoke) stay separate.
type EndSwapInput = {
    /** Span length N: the old item keeps frames 0..N-1 and the end keyframe N holds the new item. */
    end: number;
    /** Authored numeric Classic ease (percent); ignored for a custom ease. */
    ease?: number;
    custom?: boolean;
    /** 1-based exported range. */
    range?: [number, number];
    /** Position move of the end keyframe, in px; the converted frames follow the authored ease. */
    move?: { dx: number; dy: number };
    /** Alpha of the end keyframe (default 25); converted frames fall linearly from 100. */
    endAlpha?: number;
};

type EndSwapExpect = {
    /** `G` is one eased segment; `bake` is one degenerate G row per old frame. */
    path: "G" | "bake";
    /** Zero-based [start, end] of each G row. */
    gRows: [number, number][];
    /** Instance rows as [item, visibleStart, visibleEnd]. */
    instances: [string, number, number][];
    /** O rows (absolute frame, slot, alpha). */
    opacity: string[];
    /** Baked diagnostics on the old item; empty for a G path. */
    diagnostics: { frame: number; reason: string }[];
    /** Recomputed ease of the G row. */
    gEase?: number;
    /** Moving case: end minus start world position of the G row. */
    gMove?: { dx: number; dy: number };
};

/**
 * Runs one end-swap input through the production JSFL.
 * @param input Scenario input.
 * @returns The harness run.
 */
const runEndSwapInput = (input: EndSwapInput) => {
    const k = (input.ease ?? 0) / 100;
    const endAlpha = input.endAlpha ?? 25;
    /**
     * Eased position progress of the authored span at one frame.
     * @param frame Span frame.
     * @returns Progress from 0 to 1.
     */
    const progress = (frame: number) => {
        const t = frame / input.end;
        return input.custom ? t : t + k * t * (1 - t);
    };
    return runEndSwapExport({
        end: input.end,
        ...(input.custom ? { customEase: true } : { ease: input.ease ?? 0 }),
        ...(input.range ? { startFrame: input.range[0], endFrame: input.range[1] } : {}),
        convertedAlphaPercents: Array.from({ length: input.end + 1 }, (_, frame) =>
            Math.round(100 - (100 - endAlpha) * (frame / input.end)),
        ),
        matrices: Array.from({ length: input.end + 1 }, (_, frame) =>
            rotation(
                0,
                Math.round((input.move?.dx ?? 0) * progress(frame) * 10000) / 10000,
                Math.round((input.move?.dy ?? 0) * progress(frame) * 10000) / 10000,
            ),
        ),
    });
};

/**
 * Asserts one end-swap outcome against the decoded wire rows.
 * @param input Scenario input.
 * @param expected Expected outcome.
 * @returns Nothing; assertions throw.
 */
async function assertEndSwap(input: EndSwapInput, expected: EndSwapExpect) {
    const run = await runEndSwapInput(input);
    assert.equal(run.error, undefined, String(run.error));
    const rows = rowText(run.result);
    const gRows = rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|"));
    assert.deepEqual(
        gRows.map((fields) => [Number(fields[1]), Number(fields[2])]),
        expected.gRows,
        rows.join(";"),
    );
    assert.deepEqual(
        rows
            .filter((row) => row.startsWith("I|"))
            .map((row) => {
                const fields = row.split("|");
                return [fields[2], Number(fields[6]), Number(fields[7])];
            }),
        expected.instances,
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("O|")),
        expected.opacity,
    );
    assert.deepEqual(bakedDiagnostics(run.result, "EndA"), expected.diagnostics);
    assert.ok(!rows.some((row) => row.includes("movieclip-alpha")), rows.join(";"));
    if (expected.path === "G" && expected.gEase !== undefined) {
        assert.ok(Math.abs(Number(gRows[0][4]) - expected.gEase) < 1e-6, `G ease ${gRows[0][4]}`);
    }
    if (expected.gMove) {
        assert.ok(Math.abs(Number(gRows[0][12]) - Number(gRows[0][7]) - expected.gMove.dx) < 1e-3, gRows[0].join("|"));
        assert.ok(Math.abs(Number(gRows[0][13]) - Number(gRows[0][8]) - expected.gMove.dy) < 1e-3, gRows[0].join("|"));
    }
}

/**
 * Lists the O rows of consecutive old frames on slot 0.
 * @param alphas Alpha per old frame.
 * @returns O row text.
 */
const oldFramesOpacity = (alphas: number[]) => alphas.map((alpha, frame) => `O|${frame}|0|${alpha}`);

test("end-swap (a): a numeric ease is recomputed for the shortened span and stays one G row", () =>
    assertEndSwap(
        { end: 6, ease: 20 },
        {
            path: "G",
            gRows: [[0, 5]],
            instances: [
                ["EndA", 0, 6],
                ["EndB", 6, 7],
            ],
            opacity: oldFramesOpacity([100, 88, 75, 63, 50, 38]),
            diagnostics: [],
            // 20 * (5/6) / (1 + 0.2 - 0.2 * 5/6)
            gEase: 16.12903225806452,
        },
    ));

test("end-swap (b): a custom ease bakes one G row per old frame with unsupported-ease", () =>
    assertEndSwap(
        { end: 6, custom: true },
        {
            path: "bake",
            gRows: [0, 1, 2, 3, 4, 5].map((frame) => [frame, frame]),
            instances: [
                ["EndA", 0, 6],
                ["EndB", 6, 7],
            ],
            opacity: oldFramesOpacity([100, 88, 75, 63, 50, 38]),
            diagnostics: [{ frame: 0, reason: "unsupported-ease" }],
        },
    ));

test("end-swap (c): an old item with two frames or fewer bakes instead of writing a G span", async () => {
    await assertEndSwap(
        { end: 2 },
        {
            path: "bake",
            gRows: [
                [0, 0],
                [1, 1],
            ],
            instances: [
                ["EndA", 0, 2],
                ["EndB", 2, 3],
            ],
            opacity: oldFramesOpacity([100, 63]),
            diagnostics: [{ frame: 0, reason: "classic" }],
        },
    );
    await assertEndSwap(
        { end: 1, custom: true },
        {
            path: "bake",
            gRows: [[0, 0]],
            instances: [
                ["EndA", 0, 1],
                ["EndB", 1, 2],
            ],
            // A single hold key needs no per-frame opacity row.
            opacity: [],
            diagnostics: [{ frame: 0, reason: "unsupported-ease" }],
        },
    );
});

test("end-swap (d): an old terminal on the range start bakes its one frame as a hold", () =>
    assertEndSwap(
        { end: 6, range: [6, 7] },
        {
            path: "bake",
            gRows: [[5, 5]],
            instances: [
                ["EndA", 0, 1],
                ["EndB", 1, 2],
            ],
            // The only exported old frame carries the static start alpha on its I row.
            opacity: [],
            diagnostics: [{ frame: 5, reason: "classic" }],
        },
    ));

test("end-swap (e): a range that ends before the swap clamps the old row's visible end", () =>
    assertEndSwap(
        { end: 6, ease: 20, range: [1, 4] },
        {
            path: "G",
            // The span keeps its full-span endpoints; only the row and opacity stop at the range end.
            gRows: [[0, 5]],
            instances: [["EndA", 0, 4]],
            opacity: oldFramesOpacity([100, 88, 75, 63]),
            diagnostics: [],
            gEase: 16.12903225806452,
        },
    ));

test("end-swap (f): a moving eased span writes the recomputed ease on the G position keys", () =>
    assertEndSwap(
        { end: 10, ease: 50, move: { dx: 300, dy: 30 }, endAlpha: 40 },
        {
            path: "G",
            gRows: [[0, 9]],
            instances: [
                ["EndA", 0, 10],
                ["EndB", 10, 11],
            ],
            opacity: oldFramesOpacity([100, 94, 88, 82, 76, 70, 64, 58, 52, 46]),
            diagnostics: [],
            // 50 * 0.9 / (1 + 0.5 - 0.5 * 0.9); the end pose is the move scaled by p(0.9) = 0.945.
            gEase: 42.857142857142854,
            gMove: { dx: 283.5, dy: 28.35 },
        },
    ));
