import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { z } from "zod";
import { createJsflRunner } from "../../src/tools/core/shared.js";
import { registerExportLottie } from "../../src/tools/timeline/export-lottie.js";

/**
 * Creates a canned delimited extraction for a moving rectangle across the requested frames.
 * @param path Saved FLA path returned by the fake Animate runner.
 * @param start Zero-based first extracted frame.
 * @param end Zero-based last extracted frame.
 * @param total Total frames in the timeline.
 * @returns JSFL extraction payload.
 */
const extraction = (path: string, start = 0, end = 2, total = 3) =>
    [
        `META|${encodeURIComponent(path)}|${encodeURIComponent(path ? (path.split("/").at(-1) ?? "movie.fla") : "Untitled")}|24|550|400|${total}|${start}|${end}`,
        ...Array.from({ length: end - start + 1 }, (_, offset) => {
            const frame = start + offset;
            const left = 10 + frame * 10;
            return `S|${frame}|Layer%201|16711680|1|${left},20;${left + 60},20;${left + 60},80;${left},80`;
        }),
    ].join("\n");

/**
 * Creates a delimited extraction payload with caller-selected shape and diagnostic rows.
 * @param path Saved FLA path, or an empty string for an unsaved document.
 * @param rows Shape or diagnostic records.
 * @param start Zero-based first timeline frame.
 * @param end Zero-based last timeline frame.
 * @param total Total timeline frame count.
 * @returns Extraction payload consumed by the tool handler.
 */
const extractionWithRows = (path: string, rows: string[], start = 0, end = 2, total = 3) =>
    [
        `META|${encodeURIComponent(path)}|${encodeURIComponent(path ? (path.split("/").at(-1) ?? "movie.fla") : "Untitled")}|24|550|400|${total}|${start}|${end}`,
        ...rows,
    ].join("\n");

/**
 * Calls export_lottie with a fake Runner that returns a canned extraction payload.
 * @param flaPath Absolute saved-document path, or an empty string when unsaved.
 * @param args Tool arguments.
 * @param payload Optional extraction string returned by the fake Runner.
 * @param runnerError Optional error to raise from the fake Runner.
 * @returns Tool result, generated JSFL, Runner call count, and temporary output directory.
 */
async function callExportLottie(
    flaPath: string,
    args: Record<string, unknown> = {},
    payload?: string,
    runnerError?: string,
) {
    const directory = await mkdtemp(join(tmpdir(), "export-lottie-"));
    const documentPath = flaPath || join(directory, "unsaved.fla");
    let generatedJsfl = "";
    let runnerCalls = 0;
    let handler: ((input: unknown) => Promise<unknown>) | undefined;
    let inputSchema: z.ZodRawShape = {};
    const runner = {
        execute: async (code: string) => {
            generatedJsfl = code;
            runnerCalls++;
            if (runnerError) {
                throw new Error(runnerError);
            }
            return JSON.stringify(payload ?? (flaPath ? extraction(documentPath) : extraction("", 0, 2, 3)));
        },
    };
    registerExportLottie(
        {
            registerTool: (_name: string, config: { inputSchema?: unknown }, callback: (input: unknown) => unknown) => {
                inputSchema = (config.inputSchema ?? {}) as z.ZodRawShape;
                handler = callback as unknown as (input: unknown) => Promise<unknown>;
            },
        } as unknown as Parameters<typeof registerExportLottie>[0],
        { runner, jsfl: createJsflRunner(runner) },
    );
    const parsed = z.object(inputSchema).safeParse(args);
    const result = parsed.success
        ? ((await handler?.(parsed.data)) as Record<string, unknown>)
        : { isError: true, content: [{ type: "text", text: parsed.error.message }] };
    return { directory, result, generatedJsfl, runnerCalls };
}

test("export_lottie writes a moving solid rectangle as hold-key Lottie beside the FLA", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lottie-document-"));
    const flaPath = join(directory, "movie.fla");
    const called = await callExportLottie(flaPath);
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const outputPath = join(directory, "lottie", "movie.json");
        const animation = JSON.parse(await readFile(outputPath, "utf8"));
        assert.equal(animation.fr, 24);
        assert.equal(animation.w, 550);
        assert.equal(animation.h, 400);
        assert.equal(animation.op, 3);
        assert.deepEqual(
            animation.layers[0].shapes[0].ks.k.slice(0, 3).map(({ t, h }: { t: number; h: number }) => ({ t, h })),
            [
                { t: 0, h: 1 },
                { t: 1, h: 1 },
                { t: 2, h: 1 },
            ],
        );
        assert.deepEqual(animation.layers[0].shapes[0].ks.k[1].s[0].v[0], [20, 20]);
        assert.deepEqual(animation.layers[0].shapes[1].c.k[0].s[0], [1, 0, 0, 1]);
        assert.deepEqual(called.result.structuredContent, {
            path: outputPath,
            frameCount: 3,
            width: 550,
            height: 400,
            frameRate: 24,
            diagnostics: [],
        });
        assert.deepEqual(await readdir(join(directory, "lottie")), ["movie.json"]);
    } finally {
        await rm(directory, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie accepts a custom output directory and supports unsaved documents there", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-custom-dir-"));
    const outputDir = join(root, "custom", "nested");
    const saved = await callExportLottie(join(root, "saved.fla"), { outputDir });
    const unsaved = await callExportLottie("", { outputDir }, extraction(""));
    try {
        assert.equal(saved.result.isError, undefined);
        assert.equal(unsaved.result.isError, undefined);
        assert.equal((saved.result.structuredContent as { path: string }).path, join(outputDir, "saved.json"));
        assert.equal((unsaved.result.structuredContent as { path: string }).path, join(outputDir, "Untitled.json"));
        assert.deepEqual((await readdir(outputDir)).sort(), ["Untitled.json", "saved.json"]);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(saved.directory, { recursive: true, force: true });
        await rm(unsaved.directory, { recursive: true, force: true });
    }
});

test("export_lottie renames collisions by default and overwrites only when requested", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lottie-conflict-"));
    const outputDir = join(directory, "out");
    const firstPath = join(outputDir, "movie.json");
    await mkdir(outputDir, { recursive: true });
    await writeFile(firstPath, "original");
    const renamed = await callExportLottie(join(directory, "movie.fla"), { outputDir });
    let overwrite: Awaited<ReturnType<typeof callExportLottie>> | undefined;
    try {
        assert.equal(renamed.result.isError, undefined);
        assert.equal(await readFile(firstPath, "utf8"), "original");
        overwrite = await callExportLottie(join(directory, "movie.fla"), {
            outputDir,
            onConflict: "overwrite",
        });
        assert.equal(overwrite.result.isError, undefined);
        assert.equal((renamed.result.structuredContent as { path: string }).path, join(outputDir, "movie-2.json"));
        assert.equal((overwrite.result.structuredContent as { path: string }).path, firstPath);
        assert.equal(await readFile(firstPath, "utf8").then((text) => text.startsWith("{")), true);
        assert.deepEqual((await readdir(outputDir)).sort(), ["movie-2.json", "movie.json"]);
    } finally {
        await rm(directory, { recursive: true, force: true });
        await rm(renamed.directory, { recursive: true, force: true });
        if (overwrite) {
            await rm(overwrite.directory, { recursive: true, force: true });
        }
    }
});

test("export_lottie exports a 1-based inclusive range with Lottie times relative to the range", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-range-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie(
        join(root, "movie.fla"),
        { outputDir, startFrame: 2, endFrame: 3 },
        extraction(join(root, "movie.fla"), 1, 2),
    );
    try {
        assert.equal(called.result.isError, undefined);
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.equal(animation.op, 2);
        assert.deepEqual(
            animation.layers[0].shapes[0].ks.k.slice(0, 2).map(({ t }: { t: number }) => t),
            [0, 1],
        );
        assert.deepEqual(animation.layers[0].shapes[0].ks.k[0].s[0].v[0], [20, 20]);
        assert.deepEqual(called.result.structuredContent, {
            path: join(outputDir, "movie.json"),
            frameCount: 2,
            width: 550,
            height: 400,
            frameRate: 24,
            diagnostics: [],
        });
        assert.match(called.generatedJsfl, /__startFrame/);
        assert.match(called.generatedJsfl, /__endFrame/);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie rejects reversed or over-240 explicit ranges before running or writing", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-invalid-range-"));
    const outputDir = join(root, "out");
    const reversed = await callExportLottie(join(root, "movie.fla"), {
        outputDir,
        startFrame: 3,
        endFrame: 2,
    });
    const tooLong = await callExportLottie(join(root, "movie.fla"), {
        outputDir,
        startFrame: 1,
        endFrame: 241,
    });
    try {
        assert.equal(reversed.result.isError, true);
        assert.match((reversed.result.content as { text: string }[])[0].text, /startFrame.*endFrame|range/i);
        assert.equal(reversed.runnerCalls, 0);
        assert.equal(tooLong.result.isError, true);
        assert.match((tooLong.result.content as { text: string }[])[0].text, /240/);
        assert.equal(tooLong.runnerCalls, 0);
        await assert.rejects(readdir(outputDir));
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(reversed.directory, { recursive: true, force: true });
        await rm(tooLong.directory, { recursive: true, force: true });
    }
});

test("export_lottie rejects a whole timeline over 240 frames before writing", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-too-long-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie(
        join(root, "movie.fla"),
        { outputDir },
        extraction(join(root, "movie.fla"), 0, 240, 241),
    );
    try {
        assert.equal(called.result.isError, true);
        assert.match((called.result.content as { text: string }[])[0].text, /240/);
        assert.ok(
            called.generatedJsfl.indexOf("lastFrame - firstFrame + 1 > 240") <
                called.generatedJsfl.indexOf("for (var frameIndex = firstFrame"),
        );
        await assert.rejects(readdir(outputDir));
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie rejects an out-of-bounds range without writing", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-out-of-bounds-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie(
        join(root, "movie.fla"),
        { outputDir, startFrame: 4 },
        undefined,
        "startFrame exceeds the timeline frame count (3).",
    );
    try {
        assert.equal(called.result.isError, true);
        assert.match((called.result.content as { text: string }[])[0].text, /startFrame.*frame count/i);
        await assert.rejects(readdir(outputDir));
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie skips unsupported elements and reports deduplicated per-frame diagnostics", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-diagnostics-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir },
        extractionWithRows(flaPath, [
            "S|0|Layer%201|16711680|1|10,20;70,20;70,80;10,80",
            "D|0|Caption|text",
            "D|1|Layer%201|stroke",
            "D|1|Layer%201|multiple-shapes",
            "D|1|Layer%201|non-opaque-fill",
            "D|2|Layer%201|open-contour",
            "D|2|Layer%201|open-contour",
            "S|2|Layer%201|16711680|1|30,20;90,20;90,80;30,80",
        ]),
    );
    try {
        assert.equal(called.result.isError, undefined);
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.equal(animation.op, 3);
        assert.equal(animation.layers.length, 1);
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, [
            { frame: 1, layer: "Caption", kind: "text" },
            { frame: 2, layer: "Layer 1", kind: "stroke" },
            { frame: 2, layer: "Layer 1", kind: "multiple-shapes" },
            { frame: 2, layer: "Layer 1", kind: "non-opaque-fill" },
            { frame: 3, layer: "Layer 1", kind: "open-contour" },
        ]);
        assert.deepEqual(
            animation.layers[0].shapes[1].o.k.map(({ s }: { s: number[] }) => s[0]),
            [100, 0, 100, 100],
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
        extractionWithRows(flaPath, ["D|0|Assets|symbol", "D|1|Labels|text", "D|2|Mask|mask"]),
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
            ["D|0|Shapes|curve", "D|1|Shapes|hole", "D|2|Shapes|non-finite-contour", "D|3|Shapes|non-solid-fill"],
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
        extractionWithRows(flaPath, ["S|0|Layer%201|16711680|1"]),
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

test("export_lottie JSFL extracts without selection or shape-edit calls and restores the frame", async () => {
    const called = await callExportLottie(join(tmpdir(), "movie.fla"));
    try {
        assert.doesNotMatch(called.generatedJsfl, /\.selection\s*=|\b(?:beginEdit|endEdit|selectNone)\s*\(/);
        assert.match(called.generatedJsfl, /finally/);
        assert.match(called.generatedJsfl, /uriToPlatformPath/);
        assert.match(called.generatedJsfl, /pathURI/);
        assert.match(called.generatedJsfl, /multiple-shapes/);
        assert.match(called.generatedJsfl, /non-finite-contour/);
        assert.match(called.generatedJsfl, /non-solid-fill/);
    } finally {
        await rm(called.directory, { recursive: true, force: true });
    }
});

/**
 * Runs the production JSFL entry against minimal DOM stubs.
 * @param options Contour and timeline fixture settings.
 * @param options.edgeOverrides Per-edge Animate Edge values.
 * @param options.throwAtFrame Optional frame index whose elements getter throws.
 * @param options.fillColor Optional solid fill color.
 * @param options.interiorNoFill Whether to add an interior noFill contour.
 * @param options.duplicateSolid Whether to duplicate the solid contour.
 * @returns Raw JSFL result, runtime context, or thrown error.
 */
async function runExportLottieJsfl(options: {
    edgeOverrides?: { isLine?: number; stroke?: unknown }[];
    throwAtFrame?: number;
    fillColor?: string;
    interiorNoFill?: boolean;
    duplicateSolid?: boolean;
}) {
    // The runner bundles @requires files in front of the entry; mirror that, then decode like JsflRunner does.
    const common = await readFile(new URL("../../jsfl/shared/export-common.jsfl", import.meta.url), "utf8");
    const entry = await readFile(new URL("../../jsfl/timeline/export-lottie.jsfl", import.meta.url), "utf8");
    const source = `${common}\n${entry}`;
    const points = [
        [10, 20],
        [70, 20],
        [70, 80],
        [10, 80],
    ];
    const halfEdges = points.map((point, index) => ({
        id: index + 1,
        getVertex: () => ({ x: point[0], y: point[1] }),
        getNext: () => halfEdges[(index + 1) % halfEdges.length],
        getEdge: () => ({ isLine: 1, stroke: null, ...options.edgeOverrides?.[index] }),
    }));
    const solidContour = {
        interior: true,
        orientation: 1,
        fill: { style: "solid", color: options.fillColor ?? "#123456" },
        getHalfEdge: () => halfEdges[0],
    };
    const shape = {
        elementType: "shape",
        contours: [
            { interior: false, fill: { style: "noFill" } },
            ...(options.interiorNoFill ? [{ interior: true, fill: { style: "noFill" } }] : []),
            solidContour,
            ...(options.duplicateSolid ? [solidContour] : []),
        ],
    };
    const frames = [{ elements: [shape] }, { elements: [shape] }];
    if (options.throwAtFrame !== undefined) {
        Object.defineProperty(frames, options.throwAtFrame, {
            get() {
                throw new Error("fixture frame access failed");
            },
        });
    }
    let currentFrame = 7;
    const timeline = {
        currentLayer: 0,
        layers: [{ name: "Shapes", layerType: "normal", frames }],
        get currentFrame() {
            return currentFrame;
        },
        set currentFrame(value: number) {
            currentFrame = value;
        },
    };
    const doc = {
        pathURI: "file:///movie.fla",
        name: "movie.fla",
        frameRate: 24,
        width: 100,
        height: 100,
        getTimeline: () => timeline,
    };
    const context = createContext({
        fl: { getDocumentDOM: () => doc },
        FLfile: { uriToPlatformPath: () => "/tmp/movie.fla" },
        __allowUnsaved: false,
        __startFrame: null,
        __endFrame: null,
    });
    let result: unknown;
    let error: unknown;
    try {
        result = JSON.parse(String(runInContext(source, context)));
    } catch (caught) {
        error = caught;
    }
    return { result, error, context, timeline };
}

test("production export_lottie JSFL accepts the expected exterior noFill plus interior solid contours", async () => {
    const { result, error, timeline } = await runExportLottieJsfl({});
    assert.equal(error, undefined);
    assert.match(String(result), /S\|0\|Shapes\|#123456\|1\|/);
    assert.doesNotMatch(String(result), /\|hole(?:\n|$)/);
    assert.equal(timeline.currentFrame, 7);
});

test("production export_lottie JSFL diagnoses stroke and curved Edge records", async () => {
    const stroke = await runExportLottieJsfl({ edgeOverrides: [{ stroke: { style: "solid" } }] });
    assert.equal(stroke.error, undefined);
    assert.match(String(stroke.result), /D\|0\|Shapes\|stroke/);

    const curve = await runExportLottieJsfl({ edgeOverrides: [{ isLine: 0 }] });
    assert.equal(curve.error, undefined);
    assert.match(String(curve.result), /D\|0\|Shapes\|curve/);

    // Real Animate returns a Stroke object with style "noStroke" for stroke-less edges.
    const noStroke = await runExportLottieJsfl({
        edgeOverrides: [{ stroke: { style: "noStroke" } }, { stroke: { style: "noStroke" } }],
    });
    assert.equal(noStroke.error, undefined);
    assert.match(String(noStroke.result), /S\|0\|Shapes\|#123456\|1\|/);
    assert.doesNotMatch(String(noStroke.result), /\|stroke/);
});

test("production export_lottie JSFL diagnoses interior noFill, duplicate solids, and non-opaque fill", async () => {
    const hole = await runExportLottieJsfl({ interiorNoFill: true });
    assert.equal(hole.error, undefined);
    assert.match(String(hole.result), /D\|0\|Shapes\|hole/);

    const multiple = await runExportLottieJsfl({ duplicateSolid: true });
    assert.equal(multiple.error, undefined);
    assert.match(String(multiple.result), /D\|0\|Shapes\|multiple-contours/);

    const translucent = await runExportLottieJsfl({ fillColor: "#12345680" });
    assert.equal(translucent.error, undefined);
    assert.match(String(translucent.result), /D\|0\|Shapes\|non-opaque-fill/);
    assert.doesNotMatch(String(translucent.result), /\nS\|/);
});

test("production export_lottie JSFL restores currentFrame after an extraction exception", async () => {
    const { error, timeline } = await runExportLottieJsfl({ throwAtFrame: 1 });
    assert.match(String(error), /fixture frame access failed/);
    assert.equal(timeline.currentFrame, 7);
});
