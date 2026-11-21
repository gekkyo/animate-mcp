import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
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
            animation.layers[0].shapes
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
            animation.layers[0].shapes
                .find(({ ty }: { ty: string }) => ty === "fl")
                .o.k.map(({ s }: { s: number[] }) => s[0]),
            [50, 100, 25, 25],
        );
        assert.deepEqual(
            animation.layers[0].shapes.find(({ ty }: { ty: string }) => ty === "fl").c.k[0].s,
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
        const fill = layer.shapes.find(({ ty }: { ty: string }) => ty === "fl");
        const strokeItem = layer.shapes.find(({ ty }: { ty: string }) => ty === "st");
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
        const strokeItem = strokedLayer.shapes.find(({ ty }: { ty: string }) => ty === "st");
        assert.deepEqual(
            strokedLayer.shapes.map(({ ty }: { ty: string }) => ty),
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
        const curveStroke = animation.layers[1].shapes.find(({ ty }: { ty: string }) => ty === "st");
        assert.deepEqual(
            animation.layers[1].shapes.map(({ ty }: { ty: string }) => ty),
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
        const stroke = animation.layers[0].shapes.find(({ ty }: { ty: string }) => ty === "st");
        assert.deepEqual(
            stroke.w.k.map(({ s }: { s: number[] }) => s[0]),
            [4, 0, 4, 4],
        );
        assert.deepEqual(
            animation.layers[0].shapes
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
        const path = animation.layers[0].shapes.find(({ ty }: { ty: string }) => ty === "sh").ks.k;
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
                ({ shapes }: { shapes: { ty: string; c: { k: { s: number[] }[] } }[] }) =>
                    shapes.find(({ ty }) => ty === "fl")?.c.k[0].s,
            ),
            [
                [0, 0, 1, 1],
                [1, 0, 0, 1],
            ],
        );
        assert.deepEqual(
            animation.layers.map(
                ({ shapes }: { shapes: { ks: { k: { s: { v: number[][] }[] }[] } }[] }) => shapes[0].ks.k[0].s[0].v[0],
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

test("Lottie export preserves the copy-setup error when cleanup also fails", async () => {
    const { error } = await runExportLottieJsfl({
        tweenFrames: [0],
        openDocumentError: "copy open failed",
        cleanupError: true,
    });
    assert.match(String(error), /copy open failed/);
    assert.doesNotMatch(String(error), /cleanup failure/);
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
