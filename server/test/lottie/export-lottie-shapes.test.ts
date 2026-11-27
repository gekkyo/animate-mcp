import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { shapeItems } from "./convert-helpers.js";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie, extractionWithRows } from "./payload.js";

test("export_lottie skips unsupported elements and reports deduplicated per-frame diagnostics", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-diagnostics-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir },
        extractionWithRows(flaPath, [
            "S|0|0|Layer%201|16711680|1|10,20;70,20;70,80;10,80",
            "D|0|Caption|text|",
            "D|1|Layer%201|mixed-stroke|",
            "D|2|Layer%201|open-contour|",
            "D|2|Layer%201|open-contour|",
            "S|2|0|Layer%201|16711680|1|30,20;70,20;70,80;30,80",
        ]),
    );
    try {
        assert.equal(called.result.isError, undefined);
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.equal(animation.op, 3);
        assert.equal(animation.layers.length, 1);
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, [
            { frame: 1, layer: "Caption", kind: "text" },
            { frame: 2, layer: "Layer 1", kind: "mixed-stroke" },
            { frame: 3, layer: "Layer 1", kind: "open-contour" },
        ]);
        assert.deepEqual(
            shapeItems(animation.layers[0])
                .find(({ ty }: { ty: string }) => ty === "fl")
                .o.k.map(({ s }: { s: number[] }) => s[0]),
            [100, 0, 100, 100],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie composes fill alpha with visibility across frames", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-fill-alpha-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir },
        extractionWithRows(flaPath, [
            "S|0|0|Fill|#0000ff80|1|10,20;70,20;70,80;10,80",
            "S|1|0|Fill|#0000ffff|1|10,20;70,20;70,80;10,80",
            "S|2|0|Fill|#0000ff40|1|10,20;70,20;70,80;10,80",
        ]),
    );
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.deepEqual(
            shapeItems(animation.layers[0])
                .find(({ ty }: { ty: string }) => ty === "fl")
                .o.k.map(({ s }: { s: number[] }) => s[0]),
            [50, 100, 25, 25],
        );
        assert.deepEqual(
            shapeItems(animation.layers[0]).find(({ ty }: { ty: string }) => ty === "fl").c.k[0].s,
            [0, 0, 1, 1],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie hides only the fill item when fill disappears between stroked frames", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-intermittent-fill-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const points = "10,20;70,20;70,80;10,80";
    const stroke = "|#ff0000|4|round|miter|3";
    const called = await callExportLottie(
        flaPath,
        { outputDir },
        extractionWithRows(flaPath, [
            `S|0|0|MixedFill|#0000ff80|1|${points}${stroke}`,
            `S|1|0|MixedFill||1|${points}${stroke}`,
            `S|2|0|MixedFill|#0000ff40|1|${points}${stroke}`,
        ]),
    );
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const layer = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8")).layers[0];
        const fill = shapeItems(layer).find(({ ty }: { ty: string }) => ty === "fl");
        const strokeItem = shapeItems(layer).find(({ ty }: { ty: string }) => ty === "st");
        assert.deepEqual(
            fill.o.k.map(({ s }: { s: number[] }) => s[0]),
            [50, 0, 25, 25],
        );
        assert.deepEqual(
            strokeItem.o.k.map(({ s }: { s: number[] }) => s[0]),
            [100, 100, 100, 100],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie emits held stroke color and width keys beside filled and curved paths", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-stroke-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const stroke = "|#ff000080|4|none|miter|3";
    const opaqueStroke = "|#ff0000ff|4|none|miter|3";
    const roundStroke = "|#ff0000|4|round|miter|3";
    const called = await callExportLottie(
        flaPath,
        { outputDir },
        extractionWithRows(flaPath, [
            `S|0|0|Rectangle|16711680|1|10,20;70,20;70,80;10,80${stroke}`,
            "S|1|0|Rectangle|16711680|1|10,20;70,20;70,80;10,80",
            `S|2|0|Rectangle|16711680|1|10,20;70,20;70,80;10,80${opaqueStroke}`,
            `S|0|1|Curve|16711680|1|10,20,40,10;70,20;70,80;10,80${roundStroke}`,
        ]),
    );
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const strokedLayer = animation.layers[0];
        const strokeItem = shapeItems(strokedLayer).find(({ ty }: { ty: string }) => ty === "st");
        assert.deepEqual(
            shapeItems(strokedLayer).map(({ ty }: { ty: string }) => ty),
            ["sh", "st", "fl", "tr"],
        );
        assert.deepEqual(strokeItem.c.k[0].s, [1, 0, 0, 1]);
        assert.deepEqual(
            strokeItem.w.k.map(({ s }: { s: number[] }) => s[0]),
            [4, 0, 4, 4],
        );
        assert.deepEqual(
            strokeItem.o.k.map(({ s }: { s: number[] }) => s[0]),
            [50, 0, 100, 100],
        );
        assert.equal(strokeItem.lc, 1);
        assert.equal(strokeItem.lj, 1);
        assert.equal(strokeItem.ml, 3);
        const curveStroke = shapeItems(animation.layers[1]).find(({ ty }: { ty: string }) => ty === "st");
        assert.deepEqual(
            shapeItems(animation.layers[1]).map(({ ty }: { ty: string }) => ty),
            ["sh", "st", "fl", "tr"],
        );
        assert.equal(curveStroke.lc, 2);
        assert.equal(curveStroke.o.k[0].s[0], 100);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie diagnoses frame-varying stroke cap, join, or miter settings without aborting", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-frame-stroke-style-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const points = "10,20;70,20;70,80;10,80";
    const rows = [
        `S|0|0|StrokeLayer|16711680|1|${points}|#ff0000|4|none|miter|3`,
        `S|1|0|StrokeLayer|16711680|1|${points}|#ff0000|4|square|miter|3`,
        `S|2|0|StrokeLayer|16711680|1|${points}|#ff0000|4|none|miter|3`,
    ];
    const called = await callExportLottie(flaPath, { outputDir }, extractionWithRows(flaPath, rows));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const stroke = shapeItems(animation.layers[0]).find(({ ty }: { ty: string }) => ty === "st");
        assert.deepEqual(
            stroke.w.k.map(({ s }: { s: number[] }) => s[0]),
            [4, 0, 4, 4],
        );
        assert.deepEqual(
            shapeItems(animation.layers[0])
                .find(({ ty }: { ty: string }) => ty === "fl")
                .o.k.map(({ s }: { s: number[] }) => s[0]),
            [100, 0, 100, 100],
        );
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, [
            { frame: 2, layer: "StrokeLayer", kind: "mixed-stroke" },
        ]);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie holds the previous contour when one shape slot changes closed/open topology", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-open-topology-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const rows = [
        "S|0|0|Topology|16711680|1|10,20;70,20;70,80;10,80",
        "S|1|0|Topology||open|10,20,10,20,25,30;70,80,25,30,70,80|#ff0000|4|round|miter|3|0",
        "S|2|0|Topology|16711680|1|20,20;80,20;80,80;20,80",
    ];
    const called = await callExportLottie(flaPath, { outputDir }, extractionWithRows(flaPath, rows));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const path = shapeItems(animation.layers[0]).find(({ ty }: { ty: string }) => ty === "sh").ks.k;
        assert.deepEqual(
            path.slice(0, 3).map(({ s }: { s: { c: boolean; v: number[][] }[] }) => s[0].c),
            [true, true, true],
        );
        assert.deepEqual(path[1].s[0].v, path[0].s[0].v);
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, [
            { frame: 2, layer: "Topology", kind: "open-contour" },
        ]);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie writes multiple rectangles in Lottie stacking order", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-multiple-shapes-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir },
        extractionWithRows(flaPath, [
            "S|0|0|Front|255|1|30,30;90,30;90,90;30,90",
            "S|0|1|Back|16711680|1|10,20;70,20;70,80;10,80",
        ]),
    );
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.equal(animation.layers.length, 2);
        assert.deepEqual(
            animation.layers.map(
                (layer: { shapes: { ty: string; c: { k: { s: number[] }[] } }[] }) =>
                    shapeItems(layer).find(({ ty }) => ty === "fl")?.c.k[0].s,
            ),
            [
                [0, 0, 1, 1],
                [1, 0, 0, 1],
            ],
        );
        assert.deepEqual(
            animation.layers.map(
                (layer: { shapes: { ks: { k: { s: { v: number[][] }[] }[] } }[] }) =>
                    shapeItems(layer)[0].ks.k[0].s[0].v[0],
            ),
            [
                [30, 30],
                [10, 20],
            ],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie succeeds with diagnostics and no layers when nothing is exportable", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-no-supported-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir },
        extractionWithRows(flaPath, ["D|0|Assets|symbol|", "D|1|Labels|text|", "D|2|Mask|mask|"]),
    );
    try {
        assert.equal(called.result.isError, undefined);
        assert.deepEqual(JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8")).layers, []);
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, [
            { frame: 1, layer: "Assets", kind: "symbol" },
            { frame: 2, layer: "Labels", kind: "text" },
            { frame: 3, layer: "Mask", kind: "mask" },
        ]);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie reports malformed contours instead of guessing", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-malformed-contours-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir },
        extractionWithRows(
            flaPath,
            ["D|0|Shapes|curve|", "D|1|Shapes|hole|", "D|2|Shapes|non-finite-contour|", "D|3|Shapes|non-solid-fill|"],
            0,
            3,
            4,
        ),
    );
    try {
        assert.equal(called.result.isError, undefined);
        assert.deepEqual(
            (called.result.structuredContent as { diagnostics: { kind: string }[] }).diagnostics.map(
                ({ kind }) => kind,
            ),
            ["curve", "hole", "non-finite-contour", "non-solid-fill"],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie rejects an incomplete rectangle record without writing", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-incomplete-row-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir },
        extractionWithRows(flaPath, ["S|0|0|Layer%201|16711680|1"]),
    );
    try {
        assert.equal(called.result.isError, true);
        assert.match((called.result.content as { text: string }[])[0].text, /Incomplete rectangle record at frame 1/);
        await assert.rejects(readdir(outputDir));
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie rejects six-value points on a closed path", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-closed-six-value-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const row = "S|0|0|Layer%201|16711680|1|0,0,0,0,1,1;1,0,1,1,1,0;1,1,1,0,1,1;0,1,1,1,0,1";
    const called = await callExportLottie(flaPath, { outputDir }, extractionWithRows(flaPath, [row]));
    try {
        assert.equal(called.result.isError, true);
        assert.match((called.result.content as { text: string }[])[0].text, /Invalid contour vertices at frame 1/);
        await assert.rejects(readdir(outputDir));
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie reports unsupported fill color errors clearly", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-invalid-fill-color-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir },
        extractionWithRows(flaPath, ["S|0|0|Layer%201|#0000ffgg|1|10,20;70,20;70,80;10,80"]),
    );
    try {
        assert.equal(called.result.isError, true);
        assert.match((called.result.content as { text: string }[])[0].text, /Unsupported fill color: #0000ffgg/);
        await assert.rejects(readdir(outputDir));
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie rejects duplicate shape slots in one frame", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-duplicate-shape-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const row = "S|0|0|Layer%201|16711680|1|10,20;70,20;70,80;10,80";
    const called = await callExportLottie(flaPath, { outputDir }, extractionWithRows(flaPath, [row, row]));
    try {
        assert.equal(called.result.isError, true);
        assert.match((called.result.content as { text: string }[])[0].text, /duplicate shape slot 0:0 at frame 1/);
        await assert.rejects(readdir(outputDir));
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie refuses unsaved documents without creating output", async () => {
    const called = await callExportLottie("");
    try {
        assert.equal(called.result.isError, true);
        assert.match((called.result.content as { text: string }[])[0].text, /saved document/i);
        assert.deepEqual(await readdir(called.directory), []);
    } finally {
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("Lottie export refuses an unsaved document only when a tween intersects the export range", async () => {
    const modifiedTween = await runExportLottieJsfl({ tweenFrames: [0], isModified: true });
    assert.match(String(modifiedTween.error), /tween.*save.*run again/i);

    const tweenOutsideRange = await runExportLottieJsfl({
        tweenFrames: [0],
        isModified: true,
        startFrame: 2,
        endFrame: 2,
    });
    assert.equal(tweenOutsideRange.error, undefined);
    assert.equal(tweenOutsideRange.modifiedCallCount(), 0);

    const noTween = await runExportLottieJsfl({ isModified: true });
    assert.equal(noTween.error, undefined);
    assert.equal(noTween.modifiedCallCount(), 0);
});

test("Lottie export detects symbol tween spans before applying the unsaved-document guard", async () => {
    const { error } = await runExportLottieJsfl({
        isModified: true,
        symbols: [{ name: "Tweened", innerTween: true, contents: [["shape"], ["shape"]] }],
    });
    assert.match(String(error), /tween.*save.*run again/i);
});

test("Lottie export rejects tween copies when Animate cannot report dirty state", async () => {
    const { error, copyEvents } = await runExportLottieJsfl({ tweenFrames: [0], noIsModified: true });
    assert.match(String(error), /cannot report unsaved edits/i);
    assert.equal(copyEvents.length, 0);
});

test("Lottie export refuses a saved document with unsaved edits and a Motion span", async () => {
    const run = await runExportLottieJsfl({
        isModified: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [10, 50, 100].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty: 0 })),
        },
    });
    assert.match(String(run.error), /Motion span and unsaved edits.*save and run again/i);
    assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export keeps the never-saved Motion diagnostic even with unsaved edits", async () => {
    const run = await runExportLottieJsfl({
        allowUnsaved: true,
        pathURI: "",
        isModified: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [10, 50, 100].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty: 0 })),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(String(run.result).split("\n").includes("D|0|Move|tween|copy-required"), String(run.result));
    assert.deepEqual(run.copyEvents, []);
});

test("Lottie export refuses a Motion span for unsaved edits only inside the exported range", async () => {
    const run = await runExportLottieJsfl({
        isModified: true,
        startFrame: 4,
        endFrame: 6,
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [10, 50, 100].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty: 0 })),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(run.copyEvents, []);
    assert.ok(!String(run.result).includes("copy-required"), String(run.result));
});

test("Lottie export refuses unsaved Motion edits on a source-linked document and names the partial result", async () => {
    const run = await runExportLottieJsfl({
        docClass: "Main",
        isModified: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [10, 50, 100].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty: 0 })),
        },
    });
    assert.match(String(run.error), /save and run again/i);
    assert.match(String(run.error), /source-linked document still exports without that span/);
    assert.deepEqual(run.copyEvents, []);
});

test("Lottie export keeps the Motion diagnostic when Animate cannot report dirty state", async () => {
    // Without the dirty-state API the copy cannot be judged, so the Motion frames stay on the
    // per-frame copy-required diagnostic instead of refusing or sampling the original.
    const run = await runExportLottieJsfl({
        noIsModified: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [10, 50, 100].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty: 0 })),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(String(run.result).split("\n").includes("D|0|Move|tween|copy-required"), String(run.result));
    assert.deepEqual(run.copyEvents, []);
});

test("Lottie export refuses unsaved Motion edits when a Classic span also bypasses the copy", async () => {
    const matrices = [10, 50, 100].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty: 0 }));
    const run = await runExportLottieJsfl({
        docClass: "Main",
        isModified: true,
        symbols: [{ name: "Move" }, { name: "Classic" }],
        parentFrameCount: 3,
        tweenSpans: [
            { start: 0, end: 2, motionObject: true, matrices },
            { start: 0, end: 2, layer: 1, matrices },
        ],
    });
    assert.match(String(run.error), /Motion span and unsaved edits.*save and run again/i);
    assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
});

test("Lottie export reports a copy-open failure without cleaning up", async () => {
    const run = await runExportLottieJsfl({
        tweenFrames: [0],
        openDocumentError: "copy open failed",
        cleanupError: true,
    });
    assert.match(String(run.error), /copy open failed/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("close:")), run.copyEvents.join(","));
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
});

test("Lottie export refuses a copy that is a document open before the copy", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], openReturnsPreexistingDocument: true });
    assert.match(String(run.error), /already open as the disposable Lottie copy/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("close:")), run.copyEvents.join(","));
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
    assert.equal(run.preexistingCloseCount(), 0, "the pre-existing document was never closed");
});

test("Lottie export reports a falsy copy-open exception instead of returning null", async () => {
    for (const thrown of [null, false, ""]) {
        const run = await runExportLottieJsfl({ tweenFrames: [0], openDocumentThrowsValue: thrown });
        assert.ok(run.error, `thrown ${String(thrown)}: expected an error`);
        assert.match(String(run.error), /Lottie export failed\./);
        assert.equal(run.result, undefined);
    }
});

test("Lottie export reports a failed copy removal with the remaining path", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], removeThrowsOnce: true });
    assert.equal(run.removeAttemptCount(), 1, "the copy removal is attempted exactly once");
    assert.match(String(run.error), /copy cleanup failed: first remove broke/);
    assert.match(
        String(run.error),
        /Could not remove the disposable Lottie copy at file:\/\/\/[^)]*lottie-export-\d+\.fla \(first remove broke\)/,
        String(run.error),
    );
});

test("Lottie export treats a copy removed by a throwing attempt as gone", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], removeDeletesThenThrowsOnce: true });
    assert.match(String(run.error), /copy cleanup failed: first remove broke/);
    assert.match(String(run.error), /copy removal failed: first remove broke; the copy is gone now/);
    assert.ok(!String(run.error).includes("lottie-export-"), "the removed path is not reported as left behind");
});

test("Lottie export treats a copy deleted by a falsy throwing attempt as gone", async () => {
    for (const thrown of [null, false, ""]) {
        const run = await runExportLottieJsfl({ tweenFrames: [0], removeDeletesThenThrowsOnceValue: thrown });
        assert.match(
            String(run.error),
            /copy removal failed: Lottie export failed\.; the copy is gone now/,
            `thrown ${String(thrown)}: ${String(run.error)}`,
        );
        assert.doesNotMatch(String(run.error), /Could not remove the disposable Lottie copy at/, String(thrown));
        assert.ok(!String(run.error).includes("lottie-export-"), `thrown ${String(thrown)}: removed path reported`);
    }
});

test("Lottie export keeps the copy path when a post-removal check is not boolean", async () => {
    const run = await runExportLottieJsfl({
        tweenFrames: [0],
        removeThrowsOnce: true,
        existsUndefinedAfterRemove: true,
    });
    assert.match(String(run.error), /lottie-export-\d+\.fla/);
    assert.doesNotMatch(String(run.error), /the copy is gone now/);
});

test("Lottie export keeps the copy path when the removal check is not boolean", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], existsUndefinedAfterRemove: true });
    assert.match(String(run.error), /lottie-export-\d+\.fla/);
    assert.doesNotMatch(String(run.error), /the copy is gone now/);
});

test("Lottie export keeps the copy path when a removal success cannot be verified", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], existsUndefinedAfterSuccessfulRemove: true });
    assert.match(String(run.error), /lottie-export-\d+\.fla/);
    assert.doesNotMatch(String(run.error), /the copy is gone now/);
});

test("Lottie export treats an unreadable copy state after a failed removal as unknown", async () => {
    const run = await runExportLottieJsfl({
        tweenFrames: [0],
        removeThrowsOnce: true,
        existsThrowsAfterRemove: true,
    });
    assert.match(String(run.error), /copy cleanup failed: first remove broke/);
    assert.match(
        String(run.error),
        /Could not verify the disposable Lottie copy at file:\/\/\/[^)]*lottie-export-\d+\.fla \(first remove broke\); left it in place/,
        String(run.error),
    );
});

test("Lottie export keeps a falsy first copy-removal failure and reports the remaining path", async () => {
    for (const thrown of [null, false, ""]) {
        const run = await runExportLottieJsfl({ tweenFrames: [0], removeThrowsOnceValue: thrown });
        assert.match(
            String(run.error),
            /Could not remove the disposable Lottie copy at file:\/\/\/[^)]*lottie-export-\d+\.fla \(Lottie export failed\.\)/,
            `thrown ${String(thrown)}: ${String(run.error)}`,
        );
        assert.doesNotMatch(String(run.error), /the copy is gone now/, String(thrown));
    }
});

test("Lottie export reports the remaining copy path when removal returns false", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], removeReturnsFalse: true });
    assert.equal(run.removeAttemptCount(), 1, "the copy removal is attempted exactly once");
    assert.match(String(run.error), /Could not delete the disposable Lottie copy/);
    assert.match(
        String(run.error),
        /Could not remove the disposable Lottie copy at file:\/\/\/[^)]*lottie-export-\d+\.fla/,
        String(run.error),
    );
});

test("Lottie export reports the remaining copy path when removal keeps failing", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], removeAlwaysThrows: true });
    assert.match(
        String(run.error),
        /Could not remove the disposable Lottie copy at file:\/\/\/[^)]*lottie-export-\d+\.fla \(first remove broke\)/,
        String(run.error),
    );
    assert.ok(!String(run.error).includes("copy removal failed once"), "the failure is not reported as resolved");
});

test("Lottie export keeps the copy file when close leaves the document open", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], closeKeepsDocument: true });
    assert.match(String(run.error), /still open/);
    assert.match(String(run.error), /copy may remain: file:\/\/\/.*lottie-export-\d+\.fla/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
    assert.notEqual(run.activeDoc(), run.originalDoc, "the copy that stayed open is still active");
});

test("Lottie export keeps the copy file when the closed document list is unreadable", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], documentsUnavailableAfterClose: true });
    assert.match(String(run.error), /cannot confirm the disposable Lottie copy closed/);
    assert.match(String(run.error), /copy may remain: file:\/\/\/.*lottie-export-\d+\.fla/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
});

test("Lottie export keeps the copy file when a pathless entry has no readable name", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], closeLeavesPathlessUnnamedEntry: true });
    assert.match(String(run.error), /cannot confirm the disposable Lottie copy closed/);
    assert.match(String(run.error), /copy may remain: file:\/\/\/.*lottie-export-\d+\.fla/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
});

test("Lottie export does not re-read the copy name after closing it", async () => {
    const run = await runExportLottieJsfl({
        tweenFrames: [0],
        unrelatedUnsavedDocument: true,
        copyNameThrowsAfterClose: true,
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("remove:")),
        run.copyEvents.join(","),
    );
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export keeps the copy file when its closed entry only has a pathless stand-in", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], closeReplacesCopyWithUnsavedEntry: true });
    assert.match(String(run.error), /cannot confirm the disposable Lottie copy closed/);
    assert.match(String(run.error), /copy may remain: file:\/\/\/.*lottie-export-\d+\.fla/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
});

test("Lottie export keeps the copy file when the copy stays active but unlisted", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], closeKeepsActiveWithoutListing: true });
    assert.match(String(run.error), /still open/);
    assert.match(String(run.error), /copy may remain: file:\/\/\/.*lottie-export-\d+\.fla/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
    assert.notEqual(run.activeDoc(), run.originalDoc);
});

test("Lottie export still removes the copy with an unrelated unsaved document open", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], unrelatedUnsavedDocument: true });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export reports the copy path when closing the copy fails", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], closeError: true });
    assert.match(String(run.error), /copy cleanup failed: copy close failed/);
    assert.match(String(run.error), /copy may remain: file:\/\/\/.*lottie-export-\d+\.fla/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close"],
    );
    assert.notEqual(run.activeDoc(), run.originalDoc, "the copy that could not be closed stays active");
});

test("Lottie export keeps no-path and alpha tween spans on the existing diagnostic path", async () => {
    const noPath = await runExportLottieJsfl({
        pathURI: "",
        allowUnsaved: true,
        tweenFrames: [0],
        isModified: true,
    });
    assert.equal(noPath.error, undefined);
    assert.match(String(noPath.result), /D\|0\|Shapes\|tween/);
    assert.equal(noPath.copyEvents.length, 0);

    const alpha = await runExportLottieJsfl({
        tweenFrames: [0],
        elementColorMode: "alpha",
    });
    assert.equal(alpha.error, undefined);
    assert.match(String(alpha.result), /D\|0\|Shapes\|tween/);
    assert.doesNotMatch(String(alpha.result), /\nS\|0\|/);
});

test("Lottie tween export reads from a disposable saved copy and restores the original document", async () => {
    const { result, error, copyEvents, activeDoc, originalDoc } = await runExportLottieJsfl({ tweenFrames: [0] });
    assert.equal(error, undefined);
    assert.match(String(result), /^META\|%2Ftmp%2Fmovie\.fla\|/);
    assert.deepEqual(
        copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
    assert.equal(copyEvents[2], "close:false");
    assert.equal(activeDoc(), originalDoc);
    assert.equal(originalDoc.pathURI, "file:///movie.fla");
    assert.ok(originalDoc.isModified);
    assert.equal(originalDoc.isModified(), false);
});

test("Lottie export never writes the original playhead while the copy is active", async () => {
    const { result, error, copyEvents, activeDoc, originalDoc, timeline } = await runExportLottieJsfl({
        tweenFrames: [0],
        // The original rejects any playhead write; the copy path must not attempt one.
        restoreFrameError: true,
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^META\|%2Ftmp%2Fmovie\.fla\|/);
    assert.equal(timeline.currentFrame, 7, "the original playhead stayed unchanged");
    assert.deepEqual(
        copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
    assert.equal(copyEvents[2], "close:false");
    assert.equal(activeDoc(), originalDoc);
    const isModified = originalDoc.isModified;
    assert.ok(isModified, "the fixture document reports its dirty state");
    assert.equal(isModified(), false);
});

test("Lottie export reports a cleanup failure after closing the copy", async () => {
    const { error, copyEvents, activeDoc, originalDoc } = await runExportLottieJsfl({
        tweenFrames: [0],
        cleanupError: true,
    });
    assert.match(String(error), /cleanup failure/);
    // The copy is closed first; the removal failure is the one reported.
    assert.deepEqual(
        copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close"],
    );
    assert.equal(copyEvents[2], "close:false");
    assert.equal(activeDoc(), originalDoc);
});

test("Lottie export refuses to restore the original frame when another document is active", async () => {
    const run = await runExportLottieJsfl({ foreignActiveAfterExtraction: true });
    assert.ok(run.error);
    assert.match(String(run.error), /changed the original document state/);
    assert.match(String(run.error), /cannot restore the original frame/);
    assert.deepEqual(run.copyEvents, []);
    assert.equal(run.activeDoc(), run.foreignDoc);
    assert.equal(run.foreignCloseCount(), 0, "the unrelated document is never closed");
    assert.notEqual(run.timeline.currentFrame, 7, "the original playhead was not written");
});

test("Lottie export refuses the pre-copy restore when another document is active", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const run = await runExportLottieJsfl({
        foreignActiveWhenDecidingCopy: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [matrix, matrix, matrix] },
    });
    assert.match(String(run.error), /another document is active/);
    assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
    assert.equal(run.activeDoc(), run.foreignDoc);
    assert.equal(run.foreignCloseCount(), 0, "the unrelated document is never closed");
    assert.notEqual(run.timeline.currentFrame, 7, "the original playhead was not written");
});

test("Lottie export keeps the copy file when a failed open leaves a name-only copy entry", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], openThrowsCopyWithNameOnly: true });
    assert.match(String(run.error), /copy open broke/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
});

test("Lottie export keeps the copy file when a failed open leaves the copy active only", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], openThrowsCopyWithActiveOnly: true });
    assert.match(String(run.error), /copy open broke/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
});

test("Lottie export keeps the copy file when a failed open leaves a name-only copy listed only", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], openThrowsCopyWithListedOnly: true });
    assert.match(String(run.error), /copy open broke/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export never closes a pre-existing document that reports the copy path", async () => {
    const run = await runExportLottieJsfl({
        tweenFrames: [0],
        openThrowsWithPreexistingActiveAtCopyPath: true,
    });
    assert.match(String(run.error), /copy open broke/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
    assert.equal(run.preexistingCloseCount(), 0, "the document open before the copy was never closed");
});

test("Lottie export leaves a copy open when openDocument threw after activating it", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], openDocumentActivateError: true });
    assert.match(String(run.error), /copy open failed after activate/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open"],
    );
    assert.notEqual(run.activeDoc(), run.originalDoc, "the unconfirmed copy stays open");
});

test("Lottie export leaves a copy file when the document list fails after the copy opened", async () => {
    // openDocument activates the copy and then throws; with the document list also failing, this
    // run cannot show whether the copy is still open, so the file must stay and be reported.
    const run = await runExportLottieJsfl({
        tweenFrames: [0],
        openDocumentActivateError: true,
        documentsThrowAfterOpen: true,
    });
    assert.match(String(run.error), /copy open failed after activate/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.match(String(run.error), /lottie-export-\d+\.fla/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open"],
    );
});

test("Lottie export leaves a copy file when the document list reads as an object after open", async () => {
    // openDocument activates the copy and then throws; a list-shaped object without a length is
    // not an empty list, so ownership stays unknown and the file must stay in place.
    const run = await runExportLottieJsfl({
        tweenFrames: [0],
        openDocumentActivateError: true,
        documentsInvalidAfterOpen: true,
    });
    assert.match(String(run.error), /copy open failed after activate/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.match(String(run.error), /lottie-export-\d+\.fla/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open"],
    );
});

test("Lottie export refuses a copy that opened outside the original Library item context", async () => {
    const run = await runExportLottieJsfl({
        editItemContext: "Symbol",
        symbols: [{ name: "Symbol", innerTween: true, contents: [["shape"], ["shape"]] }],
    });
    assert.match(String(run.error), /outside the original edit context/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export refuses a copy when the edit context is unreadable", async () => {
    // Both timelines report libraryItem only through a throwing getter, so neither context can be
    // compared and the safe side is to refuse instead of exporting the scene.
    const run = await runExportLottieJsfl({ tweenFrames: [0], libraryItemError: "both" });
    assert.match(String(run.error), /outside the original edit context/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export refuses a copy that opened on another scene", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], copySceneIndex: 1 });
    assert.match(String(run.error), /another scene/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
    assert.equal(run.copyEvents[2], "close:false");
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export refuses a copy when the original scene cannot be read", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], sceneIndex: -1, copySceneIndex: 0 });
    assert.match(String(run.error), /cannot confirm .*original scene/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export refuses a copy whose scene it cannot confirm", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], copySceneIndex: -1 });
    assert.match(String(run.error), /cannot confirm .*original scene/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export exports a copy that opened on the original scene", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], sceneIndex: 2, copySceneIndex: 2 });
    assert.equal(run.error, undefined, String(run.error));
    assert.match(String(run.result), /^META\|%2Ftmp%2Fmovie\.fla\|/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
});

test("Lottie export never overwrites an existing file at the first copy path", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], existingFileAtCandidate: true });
    assert.equal(run.error, undefined, String(run.error));
    const existing = run.existingCandidateFilePath;
    assert.ok(existing, "the fixture placed a file at the first candidate");
    const save = run.copyEvents.find((event) => event.startsWith("saveAsCopy:"));
    assert.ok(save, run.copyEvents.join(","));
    assert.notEqual(save, `saveAsCopy:${existing}`, "the existing file's path was not written");
    assert.match(save, /-1\.fla$/);
    assert.ok(
        !run.copyEvents.some((event) => event.endsWith(existing)),
        "the existing file was neither written nor removed",
    );
});

test("Lottie export stops when a copy candidate's existence cannot be verified", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], candidateExistsUndefined: true });
    assert.match(String(run.error), /cannot verify the disposable Lottie copy path/);
    assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export stops when the saved copy's existence cannot be verified", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], existsUndefinedAfterSave: true });
    assert.match(String(run.error), /cannot verify the disposable Lottie copy/);
    assert.ok(!run.copyEvents.some((event) => event.startsWith("remove:")), run.copyEvents.join(","));
    assert.ok(String(run.error).includes("lottie-export-"), "the unverified copy path is reported");
});

test("Lottie export never touches a path when the candidate existence check throws", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const run = await runExportLottieJsfl({
        candidateExistsError: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [matrix, matrix, matrix] },
    });
    assert.match(String(run.error), /candidate exists failed/);
    assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export leaves an unowned copy file when saveAsCopy fails", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const run = await runExportLottieJsfl({
        saveAsCopyError: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [matrix, matrix, matrix] },
    });
    assert.match(String(run.error), /copy save failed/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy"],
    );
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export keeps the copy's stage instances bound to its own Library items", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Placed" }, { name: "Host", contents: [["nested:Placed"], ["nested:Placed"]] }],
        parentFrameCount: 2,
        tweenSpan: { start: 0, end: 1, matrices: [matrix, matrix] },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("saveAsCopy:")),
        run.copyEvents.join(","),
    );
    assert.deepEqual(run.stageItemBindings(), { copyRebound: true, originalIntact: true });
});

test("Lottie export keeps the copy's Library timeline selection off the original", async () => {
    // The copy must own its Library timelines: the sampler selects frames while entering an item,
    // and that selection must not reach the original document's item timeline.
    const run = await runExportLottieJsfl({
        symbols: [
            {
                name: "Inner",
                contents: [["nested:InnerBox"], ["nested:InnerBox"], ["nested:InnerBox"]],
                innerMotion: true,
                innerMatrices: [0, 1, 2].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx: tx * 20, ty: 0 })),
            },
            { name: "InnerBox", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.ok(run.editedItems.includes("Inner"), run.editedItems.join(","));
    assert.deepEqual(run.originalItemSelection("Inner"), [], "the original item selection was not touched");
    assert.ok(run.copyItemSelection("Inner").length > 0, "the copy selected frames on its own timeline");
    const isModified = run.originalDoc.isModified;
    assert.ok(isModified, "the fixture document reports its dirty state");
    assert.equal(isModified(), false);
});

test("Lottie export picks another copy name instead of an open document's path", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const run = await runExportLottieJsfl({
        existingDocumentAtCandidate: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [matrix, matrix, matrix] },
    });
    assert.equal(run.error, undefined, String(run.error));
    const save = run.copyEvents.find((event) => event.startsWith("saveAsCopy:"));
    assert.ok(save, run.copyEvents.join(","));
    assert.notEqual(save, `saveAsCopy:${run.candidateCollisionPath}`, "the open document's path was not written");
    assert.match(save, /-1\.fla$/);
    assert.equal(run.existingCloseCount(), 0, "the existing document is never closed");
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export refuses to pick a copy path when the document list is not a list", async () => {
    const run = await runExportLottieJsfl({ tweenFrames: [0], documentsInvalidFromStart: true });
    assert.match(String(run.error), /cannot verify open documents/);
    assert.deepEqual(run.copyEvents, []);
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export fails safely when open documents cannot be checked", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const run = await runExportLottieJsfl({
        documentsUnavailable: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [matrix, matrix, matrix] },
    });
    assert.match(String(run.error), /cannot verify open documents/);
    assert.deepEqual(run.copyEvents, [], run.copyEvents.join(","));
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export never adopts a document when the pre-open snapshot throws", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const run = await runExportLottieJsfl({
        snapshotPathGetterError: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [matrix, matrix, matrix] },
    });
    assert.match(String(run.error), /snapshot path failed/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.equal(run.snapshotDocCloseCount(), 0, "the unrelated document is never closed");
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy"],
    );
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export refuses a copy path found in the pre-open snapshot", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const run = await runExportLottieJsfl({
        snapshotConflictDocument: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [matrix, matrix, matrix] },
    });
    assert.match(String(run.error), /already open/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy"],
    );
    assert.equal(run.existingCloseCount(), 0, "the existing document is never closed");
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export fails before open when the document list becomes unavailable after save", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const run = await runExportLottieJsfl({
        documentsUnavailableAfterSave: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [matrix, matrix, matrix] },
    });
    assert.match(String(run.error), /cannot list open documents/);
    assert.match(String(run.error), /ownership is unconfirmed/);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy"],
    );
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export treats an empty document list after save as a completed snapshot", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const run = await runExportLottieJsfl({
        documentsEmptyAfterSave: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [matrix, matrix, matrix] },
    });
    assert.equal(run.error, undefined, String(run.error));
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
});
