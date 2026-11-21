import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { bundle } from "../../src/runtime/jsfl-bundle.js";
import { createJsflRunner } from "../../src/tools/core/shared.js";
import { registerExportLottie } from "../../src/tools/lottie/export-lottie.js";
import { runExportLottieJsfl, type StageMatrix } from "./harness.js";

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
            return `S|${frame}|0|Layer%201|16711680|1|${left},20;${left + 60},20;${left + 60},80;${left},80`;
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
 * Reads the first x coordinate from each extracted shape row.
 * @param payload Raw JSFL result.
 * @returns Per-frame first x coordinates.
 */
function firstXs(payload: unknown): number[] {
    return String(payload)
        .split("\n")
        .filter((line) => line.startsWith("S|"))
        .map((line) => Number(line.split("|")[6].split(";")[0].split(",")[0]));
}

test("documented Animate stroke enum sets match the JSFL validation sets", async () => {
    const [quirks, toolSource] = await Promise.all([
        readFile(new URL("../../../docs/animate-quirks.md", import.meta.url), "utf8"),
        readFile(new URL("../../src/tools/lottie/protocol.ts", import.meta.url), "utf8"),
    ]);
    const jsfl = bundle("lottie/export-lottie");
    for (const property of ["style", "capType", "joinType"]) {
        const validationValues = [...jsfl.matchAll(new RegExp(`firstStroke\\.${property} !== "([^"]+)"`, "g"))]
            .map(([, value]) => value)
            .sort();
        const row = quirks.split(/\r?\n/).find((line) => line.includes(`| \`${property}\` |`));
        assert.ok(row, `Missing ${property} table row`);
        const documentedValues = [...(row.split("|")[2] ?? "").matchAll(/`([^`]+)`/g)].map(([, value]) => value).sort();
        assert.deepEqual(documentedValues, validationValues, `${property} documentation must match JSFL`);
        if (property === "capType") {
            assert.match(toolSource, /none: 1, round: 2, square: 3/);
        }
    }
});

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
    /* eslint-disable no-restricted-syntax -- Minimal test double crosses the SDK's full runtime type boundary. */
    registerExportLottie(
        {
            registerTool: (_name: string, config: { inputSchema?: unknown }, callback: (input: unknown) => unknown) => {
                inputSchema = (config.inputSchema ?? {}) as z.ZodRawShape;
                handler = callback as unknown as (input: unknown) => Promise<unknown>;
            },
        } as unknown as Parameters<typeof registerExportLottie>[0],
        { runner, jsfl: createJsflRunner(runner) },
    );
    /* eslint-enable no-restricted-syntax */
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
        assert.deepEqual(
            animation.layers[0].shapes.find(({ ty }: { ty: string }) => ty === "fl").c.k[0].s,
            [1, 0, 0, 1],
        );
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

test("export_lottie converts quadratic contour controls into relative cubic Lottie tangents", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-quadratic-path-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir },
        extractionWithRows(flaPath, ["S|0|0|Curves|16711680|1|10,20,10,10;30,20,20,10;20,40,30,30"]),
    );
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const path = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8")).layers[0].shapes[0].ks.k[0].s[0];
        assert.deepEqual(path.v, [
            [10, 20],
            [30, 20],
            [20, 40],
        ]);
        assert.deepEqual(path.o[0], [20 / 3, -20 / 3]);
        assert.deepEqual(path.i[0], [0, -20 / 3]);
        assert.deepEqual(path.o[1], [0, 20 / 3]);
        assert.deepEqual(path.i[1], [-20 / 3, -20 / 3]);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie assigns separate layers and quadratic tangents to open paths", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-open-path-slots-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const row = "S|0|0|L||open|0,0,0,0,15,5;20,0,15,5,20,0|#ff0000|4|round|miter|3|";
    const called = await callExportLottie(flaPath, { outputDir }, extractionWithRows(flaPath, [`${row}0`, `${row}1`]));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.equal(animation.layers.length, 2);
        assert.notEqual(animation.layers[0].ind, animation.layers[1].ind);
        for (const layer of animation.layers) {
            const path = layer.shapes.find(({ ty }: { ty: string }) => ty === "sh").ks.k[0].s[0];
            assert.deepEqual(path.o[0], [10, 10 / 3]);
            assert.deepEqual(path.i[1], [-10 / 3, 10 / 3]);
        }
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie pads changing contour vertex counts per shape slot in both directions", async () => {
    for (const counts of [
        [8, 4],
        [4, 8],
    ]) {
        const root = await mkdtemp(join(tmpdir(), "lottie-padded-path-"));
        const outputDir = join(root, "out");
        const flaPath = join(root, "movie.fla");
        const rows = counts.map(
            (count, frame) =>
                `S|${frame}|0|Changing|16711680|1|${Array.from({ length: count }, (_, index) => `${index},0,${index},1`).join(";")}`,
        );
        const called = await callExportLottie(flaPath, { outputDir }, extractionWithRows(flaPath, rows, 0, 1, 2));
        try {
            assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
            const keys = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8")).layers[0].shapes[0].ks.k;
            const shorterIndex = counts[0] < counts[1] ? 0 : 1;
            const shorterCount = counts[shorterIndex];
            const padded = keys[shorterIndex].s[0];
            assert.equal(padded.v.length, 8);
            assert.deepEqual(
                padded.v.slice(shorterCount),
                Array.from({ length: 8 - shorterCount }, () => [shorterCount - 1, 0]),
            );
            assert.deepEqual(padded.o[shorterCount - 1], [0, 0]);
            assert.ok(padded.i.slice(shorterCount).every(([x, y]: number[]) => x === 0 && y === 0));
            assert.deepEqual(padded.o.at(-1), [((1 - shorterCount) * 2) / 3, 2 / 3]);
        } finally {
            await rm(root, { recursive: true, force: true });
            await rm(called.directory, { recursive: true, force: true });
        }
    }
});

test("export_lottie keeps a surviving shape in its original slot when another shape is diagnosed", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-diagnostic-slot-"));
    const outputDir = join(root, "out");
    const flaPath = join(root, "movie.fla");
    const rows = [
        "S|0|0|First|16711680|1|10,20;30,20;30,40;10,40",
        "S|0|1|Second|255|1|50,20;70,20;70,40;50,40",
        "D|1|First|curve|",
        "S|1|1|Second|255|1|60,20;80,20;80,40;60,40",
    ];
    const called = await callExportLottie(flaPath, { outputDir }, extractionWithRows(flaPath, rows));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const firstPath = animation.layers[0].shapes.find(({ ty }: { ty: string }) => ty === "sh").ks.k;
        const secondPath = animation.layers[1].shapes.find(({ ty }: { ty: string }) => ty === "sh").ks.k;
        assert.deepEqual(firstPath[1].s[0].v, firstPath[0].s[0].v);
        assert.deepEqual(secondPath[0].s[0].v, [
            [50, 20],
            [70, 20],
            [70, 40],
            [50, 40],
        ]);
        assert.deepEqual(secondPath[1].s[0].v, [
            [60, 20],
            [80, 20],
            [80, 40],
            [60, 40],
        ]);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie accepts a closed curved contour with two edges", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-two-edge-path-"));
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir: join(root, "out") },
        extractionWithRows(flaPath, ["S|0|0|TwoEdge|16711680|1|10,20,15,10;20,20,15,30"]),
        undefined,
    );
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const path = JSON.parse(await readFile(join(root, "out", "movie.json"), "utf8")).layers[0].shapes[0].ks.k[0]
            .s[0];
        assert.deepEqual(path.v, [
            [10, 20],
            [20, 20],
        ]);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie hides a shape layer outside the frames where its shape exists", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lottie-intermittent-shape-"));
    const flaPath = join(directory, "movie.fla");
    /**
     * Creates one canned extracted rectangle row.
     * @param frame Zero-based timeline frame.
     * @param shapeIndex Position in the layer stack.
     * @param layer Encoded parent layer name.
     * @param left Left vertex coordinate.
     * @returns Delimited extraction row.
     */
    const rectangle = (frame: number, shapeIndex: number, layer: string, left: number) =>
        `S|${frame}|${shapeIndex}|${encodeURIComponent(layer)}|16711680|1|${left},20;${left + 20},20;${left + 20},40;${left},40`;
    const called = await callExportLottie(
        flaPath,
        {},
        extractionWithRows(flaPath, [
            rectangle(0, 0, "Base", 10),
            rectangle(1, 0, "Base", 10),
            rectangle(1, 1, "Intermittent", 40),
            rectangle(2, 0, "Base", 10),
        ]),
    );
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(directory, "lottie", "movie.json"), "utf8"));
        const intermittentLayer = animation.layers.find(({ ind }: { ind: number }) => ind === 2);
        assert.ok(intermittentLayer);
        assert.deepEqual(intermittentLayer.shapes.find(({ ty }: { ty: string }) => ty === "fl").o.k.slice(0, 3), [
            { t: 0, s: [0], h: 1 },
            { t: 1, s: [100], h: 1 },
            { t: 2, s: [0], h: 1 },
        ]);
    } finally {
        await rm(directory, { recursive: true, force: true });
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

/**
 * Builds a rotation matrix like the per-frame matrices Animate reads after convertToKeyframes (probe evidence).
 * @param degrees Rotation angle.
 * @param tx Horizontal translation.
 * @param ty Vertical translation.
 * @returns Animate-style matrix.
 */
const rotation = (degrees: number, tx: number, ty: number) => {
    const radians = (degrees * Math.PI) / 180;
    return { a: Math.cos(radians), b: Math.sin(radians), c: -Math.sin(radians), d: Math.cos(radians), tx, ty };
};

/**
 * Reads the vertex list of the first shape row in one frame.
 * @param payload Raw JSFL result.
 * @param frame Zero-based frame.
 * @returns Vertex coordinates, or undefined when the frame has no shape row.
 */
const verticesAt = (payload: unknown, frame: number) =>
    String(payload)
        .split("\n")
        .find((line) => line.startsWith(`S|${frame}|`))
        ?.split("|")[6]
        .split(";")
        .map((point) => point.split(",").map(Number));

/**
 * Runs the exporter with one Classic span on a single "Move" symbol layer.
 * @param tweenSpan Span fixture.
 * @param parentFrameCount Timeline frame count.
 * @returns JSFL run result.
 */
const runTweenSpan = (
    tweenSpan: NonNullable<Parameters<typeof runExportLottieJsfl>[0]["tweenSpan"]>,
    parentFrameCount: number,
) => runExportLottieJsfl({ symbols: [{ name: "Move" }], parentFrameCount, tweenSpan });

/**
 * Reads the endpoint rotations of the first G (group transform) row.
 * @param rows Export output rows.
 * @returns Start and end rotation in degrees, or undefined without a group row.
 */
function groupRotations(rows: string[]): { start: number; end: number } | undefined {
    const row = rows.find((line) => line.startsWith("G|"));
    if (!row) {
        return undefined;
    }
    const fields = row.split("|").map(Number);
    return { start: fields[9], end: fields[14] };
}

/**
 * Lists a layer's `tween-baked` diagnostic frames and reasons.
 * @param payload Raw JSFL result.
 * @param layer Layer name.
 * @returns Zero-based frame and reason pairs in row order.
 */
function bakedDiagnostics(payload: unknown, layer: string) {
    return String(payload)
        .split("\n")
        .filter((row) => row.startsWith("D|"))
        .map((row) => row.split("|"))
        .filter(([, , name, kind]) => decodeURIComponent(name) === layer && kind === "tween-baked")
        .map(([, frame, , , reason]) => ({ frame: Number(frame), reason }));
}

test("Lottie export emits a rotating Classic tween as a group with one local shape row", async () => {
    const matrices = [rotation(0, 10, 5), rotation(30, 20, 5), rotation(60, 30, 5), rotation(90, 40, 5)];
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 3, ease: 0, matrices },
        copyDir: "/var/tmp",
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.equal(
        rows.filter((row) => row.startsWith("S|")).length,
        1,
        `one local-coordinate path row: ${rows.join(";")}`,
    );
    assert.ok(
        rows.some((row) => row.startsWith("G|0|3|0|0|")),
        "group transform row emitted",
    );
    assert.ok(!rows.some((row) => row.includes("tween-baked")), "accepted rotation is not reported as baked");
    assert.ok(!rows.some((row) => /^D\|\d+\|Move\|tween\|/.test(row)), "no unsupported-tween diagnostic remains");
    // Conversion ran on the copy only: layer 0, frames 0..2, and the original span is untouched.
    assert.deepEqual(run.convertCalls, [[0, 0, 3]]);
    assert.equal(run.timeline.layers[0].frames[1].startFrame, 0);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
    assert.match(run.copyEvents[0], /^saveAsCopy:file:\/\/\/var\/tmp\/lottie-export-\d+\.fla$/);
    assert.equal(run.copyEvents[2], "close:false");
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export keeps a later layer's shape slot stable across a grouped span's suppressed frames", async () => {
    const matrices = [rotation(0, 10, 5), rotation(30, 20, 5), rotation(60, 30, 5), rotation(90, 40, 5)];
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Move" }, { name: "Other" }],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 3, ease: 0, matrices },
        copyDir: "/var/tmp",
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|0|3|0|0|")),
        rows.join(";"),
    );
    // Row layout: S|frame|shapeIndex|layerName|...; the Other layer is the second slot on every frame.
    const otherSlots = [0, 1, 2, 3].map((frame) =>
        rows
            .filter((row) => row.startsWith(`S|${frame}|`) && row.split("|")[3] === "Other")
            .map((row) => row.split("|")[2]),
    );
    assert.deepEqual(otherSlots, [["1"], ["1"], ["1"], ["1"]], rows.join(";"));
});

/**
 * Builds per-frame matrices whose pivot moves along a straight line while rotation advances.
 * @param count Number of frames.
 * @param stepDegrees Rotation step per frame (default 30).
 * @returns Animate-style matrices with a fixed local pivot at (10, 20).
 */
const pivotFrames = (count: number, stepDegrees = 30) => {
    const pivot = { x: 10, y: 20 };
    return Array.from({ length: count }, (_, frame) => {
        const radians = (frame * stepDegrees * Math.PI) / 180;
        const cos = Math.cos(radians);
        const sin = Math.sin(radians);
        const worldX = 40 + frame * 10;
        return {
            a: cos,
            b: sin,
            c: -sin,
            d: cos,
            tx: worldX - (cos * pivot.x - sin * pivot.y),
            ty: 60 - (sin * pivot.x + cos * pivot.y),
        };
    });
};

test("Lottie VM emits one G row per adjacent span of one stage symbol", async () => {
    const frames = pivotFrames(5);
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: frames.slice(0, 3) },
            { start: 2, end: 4, ease: 0, matrices: frames.slice(2) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|2|0|0", "G|2|4|0|0"],
        rows.join(";"),
    );
    assert.equal(rows.filter((row) => row.startsWith("S|")).length, 1, rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
    assert.deepEqual(run.convertCalls, [
        [0, 0, 2],
        [0, 2, 4],
    ]);
});

test("Lottie VM keeps a layer baked when the pose does not hold between its spans", async () => {
    const frames = pivotFrames(7);
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 7,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: frames.slice(0, 3) },
            { start: 4, end: 6, ease: 0, matrices: frames.slice(4) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    for (const frame of [0, 1, 4, 5]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|classic;group=hold:gap@4`), rows.join(";"));
    }
});

test("Lottie group pivot fits the logged Animate tween matrices", async () => {
    const samples = [
        [40, 10, 0, 1, 1],
        [79.8, 12.7, 7.3716026267, 1.0607078003, 1.0609538386],
        [118.45, 15.25, 14.4425453501, 1.1189168854, 1.1194349581],
        [155.95, 17.65, 21.2125089452, 1.174683666, 1.1754318717],
        [192.1, 20, 27.6817747473, 1.2279347214, 1.2289446055],
        [227.1, 22.4, 33.8491614859, 1.2787329401, 1.2799644668],
        [260.65, 24.75, 39.7173404965, 1.3270596025, 1.3284897002],
        [292.85, 27.25, 45.2832322267, 1.3728954051, 1.3745354033],
        [323.5, 29.75, 50.5487592421, 1.4162533733, 1.4180721375],
        [352.65, 32.4, 55.513323822, 1.4571472001, 1.4591535164],
        [380, 35.05, 60.1771008917, 1.4955628415, 1.4977374907],
    ];
    const matrices = samples.map(([tx, ty, degrees, scaleX, scaleY]) => {
        const radians = (degrees * Math.PI) / 180;
        return {
            a: scaleX * Math.cos(radians),
            b: scaleX * Math.sin(radians),
            c: -scaleY * Math.sin(radians),
            d: scaleY * Math.cos(radians),
            tx,
            ty,
        };
    });
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 25, matrices },
    });
    assert.equal(run.error, undefined);
    const group = String(run.result)
        .split("\n")
        .find((row) => row.startsWith("G|"));
    assert.ok(group, String(run.result));
    const fields = group.split("|").map(Number);
    assert.ok(Math.abs(fields[5] - 19.2593) < 0.01 && Math.abs(fields[6] - 9.9559) < 0.01, group);
    assert.ok(!String(run.result).includes("group-out-of-tolerance"));
});

test("Lottie VM groups two spans of one rotation with a layer-wide pivot", async () => {
    // Matrices recovered from the 2026-11-20 spans smoke run (adjacent layer, 0-5 and 5-10).
    // Fitting each span alone gives pivots 0.86 px apart, which the old layer-wide anchor check
    // rejected; one joint fit keeps every sampled frame within the 0.5 px tolerance.
    const matrices = [
        { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 35 },
        { a: 0.978134155, b: 0.207901001, c: -0.207901001, d: 0.978134155, tx: 42.5, ty: 31.1 },
        { a: 0.913543701, b: 0.406723022, c: -0.406723022, d: 0.913543701, tx: 45.8, ty: 27.7 },
        { a: 0.809005737, b: 0.587783813, c: -0.587783813, d: 0.809005737, tx: 49.7, ty: 25.15 },
        { a: 0.669113159, b: 0.743133545, c: -0.743133545, d: 0.669113159, tx: 54.05, ty: 23.45 },
        { a: 0.5, b: 0.866027832, c: -0.866027832, d: 0.5, tx: 58.65, ty: 22.65 },
        { a: 0.309005737, b: 0.95098877, c: -0.95098877, d: 0.309005737, tx: 63.4, ty: 22.9 },
        { a: 0.104537964, b: 0.994445801, c: -0.994445801, d: 0.104537964, tx: 67.95, ty: 24.1 },
        { a: -0.104492188, b: 0.994430542, c: -0.994430542, d: -0.104492187, tx: 72.1, ty: 26.15 },
        { a: -0.30897522, b: 0.95098877, c: -0.95098877, d: -0.30897522, tx: 75.75, ty: 29.05 },
        { a: -0.499984741, b: 0.865997314, c: -0.865997314, d: -0.499984741, tx: 78.65, ty: 32.65 },
    ];
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 5, ease: 0, matrices: matrices.slice(0, 6) },
            { start: 5, end: 10, ease: 0, matrices: matrices.slice(5) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|5|0|0", "G|5|10|0|0"],
        rows.join(";"),
    );
    assert.equal(rows.filter((row) => row.startsWith("S|")).length, 1, rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
    const anchors = rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(5, 7).map(Number));
    for (const [x, y] of anchors) {
        assert.ok(Math.abs(x - 19.7933) < 0.05 && Math.abs(y - 10.3352) < 0.05, `${x},${y}`);
    }
});

test("Lottie VM bakes adjacent spans whose shared frame disagrees", async () => {
    const frames = pivotFrames(11, 15);
    const spans = [
        { start: 0, end: 5, ease: 0, matrices: frames.slice(0, 6) },
        { start: 5, end: 10, ease: 0, matrices: frames.slice(5) },
    ];
    const shared = frames[5];
    /**
     * Applies a uniform scale or extra rotation about the fixture pivot without moving it.
     * @param matrix Source matrix.
     * @param factor Uniform scale factor.
     * @param degrees Extra rotation in degrees.
     * @returns Transformed matrix.
     */
    const aboutPivot = (matrix: StageMatrix, factor: number, degrees: number): StageMatrix => {
        const pivot = { x: 10, y: 20 };
        const radians = Math.atan2(matrix.b, matrix.a) + (degrees * Math.PI) / 180;
        const a = Math.cos(radians) * factor;
        const b = Math.sin(radians) * factor;
        const c = -Math.sin(radians) * factor;
        const d = Math.cos(radians) * factor;
        const worldX = matrix.tx + matrix.a * pivot.x + matrix.c * pivot.y;
        const worldY = matrix.ty + matrix.b * pivot.x + matrix.d * pivot.y;
        return { a, b, c, d, tx: worldX - (a * pivot.x + c * pivot.y), ty: worldY - (b * pivot.x + d * pivot.y) };
    };
    const cases = [
        { name: "position", matrix: { ...shared, tx: shared.tx + 2 } },
        { name: "scale", matrix: aboutPivot(shared, 1.05, 0) },
        { name: "rotation", matrix: aboutPivot(shared, 1, 2) },
    ];
    for (const { name, matrix } of cases) {
        const run = await runExportLottieJsfl({
            symbols: [{ name: "Move" }],
            parentFrameCount: 11,
            tweenSpans: spans,
            convertedFrameMatrices: { 5: matrix },
        });
        assert.equal(run.error, undefined, name);
        const rows = String(run.result).split("\n");
        assert.ok(!rows.some((row) => row.startsWith("G|")), `${name}: ${rows.join(";")}`);
        assert.deepEqual(
            bakedDiagnostics(run.result, "Move"),
            Array.from({ length: 10 }, (_, frame) => ({ frame, reason: "classic;group=adjacent" })),
            `${name}: ${rows.join(";")}`,
        );
        const moveFrames = rows
            .filter((row) => row.startsWith("S|") && row.split("|")[3] === "Move")
            .map((row) => Number(row.split("|")[1]));
        assert.deepEqual(moveFrames, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], `${name}: ${rows.join(";")}`);
    }
    const within = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: spans,
        convertedFrameMatrices: { 5: { ...shared, tx: shared.tx + 0.3 } },
    });
    assert.equal(within.error, undefined);
    const withinRows = String(within.result).split("\n");
    assert.deepEqual(
        withinRows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|5|0|0", "G|5|10|0|0"],
        withinRows.join(";"),
    );
    assert.ok(!withinRows.some((row) => row.startsWith("D|")), withinRows.join(";"));
});

test("Lottie VM bakes a grouped layer when a preceding layer moves its shape slot", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runExportLottieJsfl({
        // The Cover layer starts at frame 3, so the rotating layer's shape slot moves by one.
        symbols: [{ name: "Cover", stageStartFrame: 3 }, { name: "Move" }],
        parentFrameCount: 11,
        tweenSpan: { layer: 1, start: 0, end: 10, ease: 0, matrices: frames },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        Array.from({ length: 10 }, (_, frame) => ({ frame, reason: "classic;group=slot-drift" })),
        rows.join(";"),
    );
    const moveFrames = rows
        .filter((row) => row.startsWith("S|") && row.split("|")[3] === "Move")
        .map((row) => Number(row.split("|")[1]));
    assert.deepEqual(moveFrames, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], rows.join(";"));
});

test("Lottie VM bakes a group candidate whose symbol has no single group slot", async () => {
    const frames = pivotFrames(11, 15);
    const fixtures = [
        { name: "Move", contents: [["shape", "shape"]] },
        {
            name: "Move",
            edgeOverrides: Array.from({ length: 4 }, () => ({
                stroke: {
                    style: "solid",
                    color: "#ff0000",
                    thickness: 4,
                    capType: "round",
                    joinType: "miter",
                    miterLimit: 3,
                },
            })),
        },
    ];
    for (const symbol of fixtures) {
        const run = await runExportLottieJsfl({
            symbols: [symbol],
            parentFrameCount: 11,
            tweenSpan: { start: 0, end: 10, ease: 0, matrices: frames },
        });
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
        assert.deepEqual(
            bakedDiagnostics(run.result, "Move"),
            Array.from({ length: 10 }, (_, frame) => ({ frame, reason: "classic;group=slot-geometry" })),
            rows.join(";"),
        );
        const shapeFrames = new Set(rows.filter((row) => row.startsWith("S|")).map((row) => Number(row.split("|")[1])));
        assert.deepEqual(
            [...shapeFrames].sort((a, b) => a - b),
            [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
            rows.join(";"),
        );
    }
});

test("Lottie VM bakes a group whose symbol contains a nested instance", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runExportLottieJsfl({
        // A group's local shape cannot represent a nested instance (it would be world-composed).
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 0, matrices: frames },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Outer"),
        Array.from({ length: 10 }, (_, frame) => ({ frame, reason: "classic;group=slot-geometry" })),
        rows.join(";"),
    );
    // The baked frames keep the nested shape in world coordinates for every frame.
    const localPoints = [
        [10, 20],
        [70, 20],
        [70, 80],
        [10, 80],
    ];
    for (let frame = 0; frame <= 10; frame++) {
        const row = rows.find((line) => line.startsWith(`S|${frame}|`) && line.split("|")[3] === "Outer");
        assert.ok(row, `frame ${frame}: ${rows.join(";")}`);
        const vertices = (row.split("|")[6] ?? "").split(";").map((point) => point.split(",").map(Number));
        const matrix = frames[frame];
        assert.deepEqual(
            vertices,
            localPoints.map(([x, y]) => [
                matrix.a * x + matrix.c * y + matrix.tx,
                matrix.b * x + matrix.d * y + matrix.ty,
            ]),
            `frame ${frame}: ${rows.join(";")}`,
        );
    }
});

test("Lottie VM bakes a group whose held frames carry a color effect", async () => {
    const frames = pivotFrames(11);
    const cases: {
        name: string;
        spans: NonNullable<Parameters<typeof runExportLottieJsfl>[0]["tweenSpans"]>;
        stageMatrices: Record<number, StageMatrix>;
        colorFrame: number;
        detail: string;
        bakedFrames: number[];
    }[] = [
        {
            name: "lead",
            spans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
            stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3] },
            colorFrame: 1,
            detail: "classic;group=hold:lead@2",
            bakedFrames: [3, 4, 5, 6, 7],
        },
        {
            name: "gap",
            spans: [
                { start: 0, end: 4, ease: 0, matrices: frames.slice(0, 5) },
                { start: 7, end: 10, ease: 0, matrices: frames.slice(7) },
            ],
            stageMatrices: { 4: frames[4], 5: frames[4], 6: frames[4] },
            colorFrame: 5,
            detail: "classic;group=hold:gap@6",
            bakedFrames: [0, 1, 2, 3, 7, 8, 9],
        },
        {
            name: "tail",
            spans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
            stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3], 9: frames[8], 10: frames[8] },
            colorFrame: 9,
            detail: "classic;group=hold:tail@10",
            bakedFrames: [3, 4, 5, 6, 7],
        },
    ];
    for (const { name, spans, stageMatrices, colorFrame, detail, bakedFrames } of cases) {
        const run = await runExportLottieJsfl({
            symbols: [{ name: "Move" }],
            parentFrameCount: 11,
            tweenSpans: spans,
            stageMatrices,
            stageColorModes: { [colorFrame]: "alpha" },
        });
        assert.equal(run.error, undefined, name);
        const rows = String(run.result).split("\n");
        assert.ok(!rows.some((row) => row.startsWith("G|")), `${name}: ${rows.join(";")}`);
        assert.deepEqual(
            bakedDiagnostics(run.result, "Move"),
            bakedFrames.map((frame) => ({ frame, reason: detail })),
            `${name}: ${rows.join(";")}`,
        );
        const colorFrames = rows
            .filter((row) => row.startsWith("D|") && row.split("|")[3] === "color-effect")
            .map((row) => Number(row.split("|")[1]));
        assert.deepEqual(colorFrames, [colorFrame], `${name}: ${rows.join(";")}`);
    }
});

test("Lottie VM accepts held poses within group tolerance and bakes beyond it", async () => {
    const frames = pivotFrames(11);
    /**
     * Shifts a stage matrix along x.
     * @param matrix Source matrix.
     * @param dx Horizontal offset.
     * @returns Shifted matrix.
     */
    const shifted = (matrix: StageMatrix, dx: number) => ({
        ...matrix,
        tx: matrix.tx + dx,
    });
    const spans = [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }];
    const leadWithin: Record<number, StageMatrix> = {
        0: shifted(frames[3], 0.3),
        1: shifted(frames[3], 0.3),
        2: shifted(frames[3], 0.3),
        9: shifted(frames[8], 0.2),
        10: shifted(frames[8], 0.2),
    };
    const within = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: spans,
        stageMatrices: leadWithin,
    });
    assert.equal(within.error, undefined);
    const withinRows = String(within.result).split("\n");
    assert.ok(
        withinRows.some((row) => row.startsWith("G|3|8|0|0")),
        withinRows.join(";"),
    );
    assert.ok(!withinRows.some((row) => row.startsWith("D|")), withinRows.join(";"));
    const beyondLead = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: spans,
        stageMatrices: {
            0: shifted(frames[3], 1),
            1: shifted(frames[3], 1),
            2: shifted(frames[3], 1),
            9: shifted(frames[8], 0.2),
            10: shifted(frames[8], 0.2),
        },
    });
    const leadRows = String(beyondLead.result).split("\n");
    assert.ok(!leadRows.some((row) => row.startsWith("G|")), leadRows.join(";"));
    assert.ok(
        leadRows.some((row) => row.includes("classic;group=hold:lead@1")),
        leadRows.join(";"),
    );
    const beyondTail = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: spans,
        stageMatrices: {
            0: shifted(frames[3], 0.3),
            1: shifted(frames[3], 0.3),
            2: shifted(frames[3], 0.3),
            9: shifted(frames[8], 1),
            10: shifted(frames[8], 1),
        },
    });
    const tailRows = String(beyondTail.result).split("\n");
    assert.ok(!tailRows.some((row) => row.startsWith("G|")), tailRows.join(";"));
    assert.ok(
        tailRows.some((row) => row.includes("classic;group=hold:tail@10")),
        tailRows.join(";"),
    );
});

test("Lottie VM bakes a rotation span mixed with another tween kind", async () => {
    const frames = pivotFrames(11);
    const translate = [0, 50, 100, 150, 200, 250].map((tx) => rotation(0, tx, 0));
    const mixed = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 4, ease: 0, matrices: frames.slice(0, 5) },
            { start: 5, end: 10, ease: 0, matrices: translate },
        ],
    });
    const mixedRows = String(mixed.result).split("\n");
    assert.ok(!mixedRows.some((row) => row.startsWith("G|")), mixedRows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(mixed.result, "Move"),
        [
            ...Array.from({ length: 4 }, (_, frame) => ({ frame, reason: "classic;group=span-count:1/2" })),
            ...Array.from({ length: 5 }, (_, index) => ({ frame: index + 5, reason: "classic" })),
        ],
        mixedRows.join(";"),
    );
    const mode = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 4, ease: 0, matrices: frames.slice(0, 5) },
            { start: 5, end: 10, ease: 0, matrices: frames.slice(5), motionTweenRotate: "none" },
        ],
    });
    const modeRows = String(mode.result).split("\n");
    assert.ok(!modeRows.some((row) => row.startsWith("G|")), modeRows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(mode.result, "Move"),
        [
            ...Array.from({ length: 4 }, (_, frame) => ({ frame, reason: "classic;group=span-count:1/2" })),
            ...Array.from({ length: 5 }, (_, index) => ({ frame: index + 5, reason: "rotation-mode" })),
        ],
        modeRows.join(";"),
    );
});

test("Lottie VM bakes a group whose spans use different symbols", async () => {
    const frames = pivotFrames(11);
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Move" }, { name: "Other", onStage: false }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 5, ease: 0, matrices: frames.slice(0, 6) },
            { start: 5, end: 10, ease: 0, matrices: frames.slice(5), libraryItem: "Other" },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        Array.from({ length: 10 }, (_, frame) => ({ frame, reason: "classic;group=item" })),
        rows.join(";"),
    );
});

test("Lottie VM groups a span that ends after the exported range", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 0, matrices: frames },
        startFrame: 1,
        endFrame: 7,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|0|10|0|0")),
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM bakes a span that starts before the exported range", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 0, matrices: frames },
        startFrame: 5,
        endFrame: 11,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        Array.from({ length: 6 }, (_, index) => ({ frame: index + 4, reason: "classic" })),
        rows.join(";"),
    );
});

test("Lottie export converts the entire Classic span even for a range clipped to an interior frame", async () => {
    const { result, error, convertCalls } = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: { start: 1, end: 4, matrices: [10, 20, 30, 40].map((tx) => rotation(0, tx, 0)) },
        startFrame: 3,
        endFrame: 3,
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[0, 1, 4]]);
    assert.deepEqual(firstXs(result), [30]);
    assert.deepEqual(
        String(result)
            .split("\n")
            .filter((row) => row.startsWith("D|")),
        ["D|2|Move|tween-baked|classic"],
    );
});

test("Lottie export keeps the tween diagnostic when a Classic span cannot be baked", async () => {
    const matrices = [rotation(0, 10, 5), rotation(30, 20, 5), rotation(60, 30, 5), rotation(90, 40, 5)];
    const fixture = { symbols: [{ name: "Move" }], parentFrameCount: 4 };
    for (const [convertFails, reason] of [
        ["throw", "convert-failed"],
        ["noop", "not-keyframed"],
    ] as const) {
        const refused = await runExportLottieJsfl({
            ...fixture,
            tweenSpan: { start: 0, end: 3, matrices },
            convertFails,
        });
        assert.equal(refused.error, undefined);
        const refusedRows = String(refused.result).split("\n");
        for (const frame of [0, 1, 2]) {
            assert.ok(refusedRows.includes(`D|${frame}|Move|tween|${reason}`));
            assert.equal(verticesAt(refused.result, frame), undefined);
        }
        assert.ok(!refusedRows.some((row) => row.includes("tween-baked")));
    }

    // unverified: alpha interpolation was not observable on real Animate, so a color effect is never converted.
    const tinted = await runExportLottieJsfl({
        ...fixture,
        tweenSpan: { start: 0, end: 3, matrices, startColorMode: "alpha" },
    });
    assert.equal(tinted.error, undefined);
    assert.deepEqual(tinted.convertCalls, []);
    for (const frame of [0, 1, 2]) {
        assert.ok(String(tinted.result).split("\n").includes(`D|${frame}|Move|tween|`));
        assert.equal(verticesAt(tinted.result, frame), undefined);
    }
});

test("Lottie export leaves tween spans unbaked when the FLA has AS3 source dependencies", async () => {
    for (const linkage of [{ docClass: "Main" }, { as3SourcePath: "./src" }]) {
        const run = await runExportLottieJsfl({ ...linkage, tweenFrames: [0], isModified: true });
        assert.equal(run.error, undefined);
        assert.equal(run.modifiedCallCount(), 0);
        assert.deepEqual(run.copyEvents, []);
        assert.ok(String(run.result).split("\n").includes("D|0|Shapes|tween|"));
        assert.ok(verticesAt(run.result, 1), "ordinary frames still export");
    }
});

test("Lottie export keeps Animate's non-linear Classic positions and converted Graphic frame choices", async () => {
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Move", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 3, matrices: [0, 1, 12, 90].map((tx) => rotation(0, tx, 0)) },
        bakedFirstFrames: [0, 1, 2],
    });
    assert.equal(run.error, undefined);
    assert.deepEqual(firstXs(run.result), [10, 21, 42, 100]);
});

test("Lottie VM emits compact easing metadata only when converted values fit", async () => {
    for (const [mid, customEase, expected] of [
        [25, false, "E|0|2|0|-100"],
        [25, true, "D|1|Move|tween-baked|unsupported-ease"],
        [30, false, "D|1|Move|tween-baked|ease-out-of-tolerance"],
    ] as const) {
        const { result, error } = await runExportLottieJsfl({
            symbols: [{ name: "Move" }],
            parentFrameCount: 3,
            tweenSpan: {
                start: 0,
                end: 2,
                ease: -100,
                customEase,
                matrices: [0, mid, 100].map((x) => rotation(0, x, 0)),
            },
        });
        assert.equal(error, undefined);
        assert.ok(String(result).split("\n").includes(expected));
        assert.equal(String(result).includes("\nE|"), expected.startsWith("E|"));
    }
});

test("Lottie VM bakes rotating spans with unsupported rotation mode or turn counts", async () => {
    const rotating = [30, 40, 50].map((angle) => rotation(angle, 0, 0));
    for (const [mode, times] of [
        ["none", undefined],
        ["auto", 2],
        ["clockwise", -1],
        ["clockwise", 1.5],
    ] as const) {
        const run = await runTweenSpan(
            { start: 0, end: 2, ease: 0, motionTweenRotate: mode, motionTweenRotateTimes: times, matrices: rotating },
            3,
        );
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        assert.ok(rows.includes("D|1|Move|tween-baked|rotation-mode"), `${mode}/${String(times)}: ${rows.join(";")}`);
        assert.ok(!rows.some((row) => row.startsWith("E|") || row.startsWith("G|")));
    }
    // The same metadata on a span that does not rotate keeps the compact translate/scale path.
    for (const [mode, times] of [
        ["none", undefined],
        ["auto", 2],
        ["clockwise", 1.5],
        ["clockwise", 0],
        ["counter-clockwise", 0],
    ] as const) {
        const run = await runTweenSpan(
            {
                start: 0,
                end: 2,
                ease: 0,
                motionTweenRotate: mode,
                motionTweenRotateTimes: times,
                matrices: [0, 50, 100].map((x) => rotation(0, x, 0)),
            },
            3,
        );
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        assert.ok(rows.includes("E|0|2|0|0"), `${mode}/${String(times)}: ${rows.join(";")}`);
        assert.ok(!rows.some((row) => row.includes("rotation-mode")), `${mode}/${String(times)}: ${rows.join(";")}`);
    }
});

test("Lottie VM keeps a zero-turn span compact when equal endpoints differ only by atan2 noise", async () => {
    // Identical authored matrices still read back ~1e-12 degrees apart; the positive modulo would
    // otherwise turn that noise into a whole ±360-degree turn and bake group-out-of-tolerance.
    const matrices = [0, 50, 100].map((x) => rotation(x === 100 ? -1e-12 : 0, x, 0));
    for (const mode of ["clockwise", "counter-clockwise"] as const) {
        const run = await runTweenSpan(
            { start: 0, end: 2, ease: 0, motionTweenRotate: mode, motionTweenRotateTimes: 0, matrices },
            3,
        );
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        assert.ok(!rows.some((row) => row.startsWith("G|")), `${mode}: ${rows.join(";")}`);
        assert.ok(!rows.some((row) => row.includes("group-out-of-tolerance")), `${mode}: ${rows.join(";")}`);
        // The noisy endpoint matrix takes this fixture's instance off the plain-rectangle slot path,
        // so the E row cannot be emitted here; the compact path still bakes the span as classic.
        assert.ok(rows.includes("D|1|Move|tween-baked|classic"), `${mode}: ${rows.join(";")}`);
    }
});

test("Lottie VM groups auto rotation that crosses the 180-degree wrap boundary", async () => {
    // The endpoint matrices read 170 and -170 degrees; the probe interpolation passes through +190.
    const matrices = Array.from({ length: 11 }, (_, index) => rotation(170 + 2 * index, 10 + index, 5));
    const run = await runTweenSpan({ start: 0, end: 10, ease: 0, matrices }, 11);
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    const group = groupRotations(rows);
    assert.ok(group, rows.join(";"));
    assert.ok(Math.abs(group.start - 170) < 0.001, rows.join(";"));
    assert.ok(Math.abs(group.end - 190) < 0.001, `unwrapped end rotation: ${rows.join(";")}`);
    assert.ok(!rows.some((row) => row.includes("tween-baked")));
});

test("Lottie VM groups clockwise and counter-clockwise turns with unwrapped endpoint rotation", async () => {
    for (const [mode, times, step, expected] of [
        ["clockwise", 1, 36, 360],
        ["counter-clockwise", 1, -36, -360],
        ["clockwise", 2, 75, 750],
        ["counter-clockwise", 2, -105, -1050],
    ] as const) {
        const matrices = Array.from({ length: 11 }, (_, index) =>
            // The terminal keyframe of a same-endpoint span is an exact identity like Animate's authored 0.
            rotation(index === 10 && Math.abs(step) === 36 ? 0 : step * index, 10 + index, 5),
        );
        const run = await runTweenSpan(
            { start: 0, end: 10, ease: 0, motionTweenRotate: mode, motionTweenRotateTimes: times, matrices },
            11,
        );
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        const group = groupRotations(rows);
        assert.ok(group, `${mode}/${String(times)}: ${rows.join(";")}`);
        assert.ok(Math.abs(group.end - expected) < 0.01, `${mode}/${String(times)}: ${rows.join(";")}`);
        assert.ok(!rows.some((row) => row.includes("tween-baked")), "accepted turns are not reported as baked");
    }
    // Converted matrices that contradict the metadata stay baked: the per-frame check is the authority.
    const contradict = await runTweenSpan(
        {
            start: 0,
            end: 10,
            ease: 0,
            motionTweenRotate: "clockwise",
            motionTweenRotateTimes: 1,
            matrices: Array.from({ length: 11 }, (_, index) => rotation(index === 10 ? 0 : -36 * index, 10 + index, 5)),
        },
        11,
    );
    assert.equal(contradict.error, undefined);
    assert.match(String(contradict.result), /tween-baked\|group-out-of-tolerance/);
    assert.ok(!String(contradict.result).includes("\nG|"));
});

test("Lottie VM bakes unsupported rotating group spans with specific reasons", async () => {
    const cases: {
        reason: string;
        span: {
            customEase?: boolean;
            matrices: { a: number; b: number; c: number; d: number; tx: number; ty: number }[];
        };
    }[] = [
        {
            reason: "unsupported-ease",
            span: { customEase: true, matrices: [0, 30, 60, 90].map((angle) => rotation(angle, 0, 0)) },
        },
        {
            reason: "skew",
            span: {
                matrices: [
                    rotation(0, 0, 0),
                    { a: 0.8, b: 0.5, c: -0.3, d: 1, tx: 0, ty: 0 },
                    rotation(60, 0, 0),
                    rotation(90, 0, 0),
                ],
            },
        },
        {
            reason: "group-out-of-tolerance",
            span: { matrices: [0, 20, 60, 90].map((angle) => rotation(angle, 0, 0)) },
        },
    ];
    for (const { reason, span } of cases) {
        const { result, error } = await runExportLottieJsfl({
            symbols: [{ name: "Move" }],
            parentFrameCount: 4,
            tweenSpan: { start: 0, end: 3, ease: 0, ...span },
        });
        assert.equal(error, undefined);
        assert.ok(String(result).includes(`D|1|Move|tween-baked|${reason}`));
        assert.ok(!String(result).includes("\nG|"));
    }
    const detail = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 12,
        tweenSpan: {
            start: 0,
            end: 11,
            ease: 25,
            matrices: Array.from({ length: 12 }, (_, index) => rotation(index * 2, index === 6 ? 100 : index * 2, 0)),
        },
    });
    assert.equal(detail.error, undefined);
    const diagnostic = String(detail.result)
        .split("\n")
        .find((row) => row.includes("group-out-of-tolerance"));
    assert.ok(diagnostic);
    assert.match(diagnostic, /;ease=25;start=.*;end=.*;frames=/);
    const frames = diagnostic.match(/;frames=(.*)$/)?.[1].split(";") ?? [];
    assert.ok(frames.length < 12, "detail omits distant non-peak matrices");
    assert.ok(
        frames.some((frame) => frame.startsWith("6:")),
        "detail includes peak frame",
    );
});

test("Lottie VM compacts a late span only when it is complete and its output slot is stable", async () => {
    for (const [shift, clipped] of [
        [false, false],
        [true, false],
        [false, true],
    ] as const) {
        const { result, error } = await runExportLottieJsfl({
            symbols: [...(shift ? [{ name: "Late", stageStartFrame: 2 }] : []), { name: "Move" }],
            parentFrameCount: 4,
            startFrame: clipped ? 3 : 1,
            tweenSpan: {
                layer: shift ? 1 : 0,
                start: 1,
                end: 3,
                ease: 0,
                customEase: clipped,
                matrices: [0, 50, 100].map((x) => rotation(0, x, 0)),
            },
        });
        assert.equal(error, undefined);
        const rows = String(result).split("\n");
        assert.deepEqual(
            rows.filter((row) => row.startsWith("E|")),
            shift || clipped ? [] : ["E|1|3|0|0"],
        );
        assert.ok(rows.includes("D|2|Move|tween-baked|classic"));
    }
    const inconsistent = Array.from({ length: 6 }, (_, frame) => {
        const t = frame / 5;
        const eased = t + 0.25 * t * (1 - t);
        const matrix = rotation(eased * 60, [0, 5, -5, 5, -5, 0][frame], 0);
        const scale = 1 + eased * 0.5;
        return { ...matrix, a: matrix.a * scale, b: matrix.b * scale, c: matrix.c * scale, d: matrix.d * scale };
    });
    const inconsistentResult = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        tweenSpan: { start: 0, end: 5, ease: 25, matrices: inconsistent },
    });
    assert.equal(inconsistentResult.error, undefined);
    assert.match(String(inconsistentResult.result), /tween-baked\|group-out-of-tolerance/);
    assert.ok(!String(inconsistentResult.result).includes("\nG|"));
});

test("Lottie export bakes Shape tween vertices on a symbol timeline", async () => {
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Morph", innerSpan: "shape", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined);
    assert.deepEqual(run.convertCalls, [[-1, 0, 2]]);
    assert.deepEqual(firstXs(run.result), [10, 20, 30]);
    assert.match(String(run.result), /D\|1\|Morph\|tween-baked\|shape/);
});

test("Lottie export omits Motion property keys without attempting conversion", async () => {
    const run = await runExportLottieJsfl({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [0, 30, 60].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    assert.deepEqual(run.convertCalls, []);
    assert.deepEqual(firstXs(run.result), []);
    for (const frame of [0, 1, 2]) {
        assert.ok(String(run.result).split("\n").includes(`D|${frame}|Move|tween|motion-not-supported`));
    }
});

test("Lottie export does not refuse an unsaved document that only has a Motion tween", async () => {
    const run = await runExportLottieJsfl({
        isModified: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [0, 30, 60].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    assert.equal(run.modifiedCallCount(), 0);
    assert.ok(String(run.result).split("\n").includes("D|0|Move|tween|motion-not-supported"));
});

test("Lottie export bakes a Classic tween inside a symbol timeline", async () => {
    for (const itemType of ["graphic", "movie clip"]) {
        const run = await runExportLottieJsfl({
            symbols: [
                {
                    name: "Spin",
                    itemType,
                    innerSpan: true,
                    innerCustomEase: true,
                    contents: [["shape"], ["shape"], ["shape"]],
                },
            ],
            parentFrameCount: 3,
        });
        assert.equal(run.error, undefined);
        assert.deepEqual(run.convertCalls, [[-1, 0, 2]]);
        assert.deepEqual(run.editedItems.slice(0, 1), ["Spin"]);
        const rows = String(run.result).split("\n");
        assert.ok(rows.includes("D|0|Spin|tween-baked|classic"));
        assert.ok(rows.includes("D|1|Spin|tween-baked|classic"));
        assert.ok(!rows.some((row) => row.startsWith("D|2|")));
        assert.deepEqual(
            [0, 1, 2].map((frame) => verticesAt(run.result, frame)?.[0][0]),
            [10, 20, 30],
        );
    }
});

test("export_lottie returns a baked-tween diagnostic reason and keeps rows without one", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-tween-baked-"));
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir: join(root, "out") },
        extractionWithRows(flaPath, ["D|0|Move|tween-baked|classic", "D|1|Move|tween|", "D|2|Move|text|"]),
    );
    try {
        assert.equal(called.result.isError, undefined);
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, [
            { frame: 1, layer: "Move", kind: "tween-baked", reason: "classic" },
            { frame: 2, layer: "Move", kind: "tween" },
            { frame: 3, layer: "Move", kind: "text" },
        ]);
        // The copy lives in the OS temp folder; the tool resolves symlinks (macOS /var) before passing it on.
        assert.equal(
            called.generatedJsfl.match(/var __copyDir = ("[^"]*");/)?.[1],
            JSON.stringify(await realpath(tmpdir())),
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie decodes an easing row through the tool and writes two path keys", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-easing-"));
    const called = await callExportLottie("", { outputDir: root }, `${extraction("", 0, 2, 3)}\nE|0|2|0|0`);
    const path = (called.result.structuredContent as { path?: string } | undefined)?.path;
    try {
        assert.equal(called.result.isError, undefined);
        assert.ok(path);
        const animation = JSON.parse(await readFile(path, "utf8"));
        assert.deepEqual(
            animation.layers[0].shapes[0].ks.k.map(({ t }: { t: number }) => t),
            [0, 2],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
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
        assert.match(called.generatedJsfl, /shapeIndex/);
        assert.match(called.generatedJsfl, /non-finite-contour/);
        assert.match(called.generatedJsfl, /non-solid-fill/);
    } finally {
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("production export_lottie JSFL accepts the expected exterior noFill plus interior solid contours", async () => {
    const { result, error, timeline } = await runExportLottieJsfl({});
    assert.equal(error, undefined);
    assert.match(String(result), /S\|0\|0\|Shapes\|#123456\|1\|/);
    assert.doesNotMatch(String(result), /\|hole(?:\n|$)/);
    assert.equal(timeline.currentFrame, 7);
});

test("production JSFL extraction rows round-trip through the Lottie parser", async () => {
    const raw = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "none",
                joinType: "round",
                miterLimit: 3,
            },
        })),
    });
    assert.equal(raw.error, undefined);
    const root = await mkdtemp(join(tmpdir(), "lottie-roundtrip-"));
    const outputDir = join(root, "out");
    const flaPath = "/tmp/movie.fla";
    const called = await callExportLottie(flaPath, { outputDir }, String(raw.result));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const stroke = animation.layers[0].shapes.find(({ ty }: { ty: string }) => ty === "st");
        assert.deepEqual(stroke?.c.k[0].s, [1, 0, 0, 1]);
        assert.equal(stroke?.w.k[0].s[0], 4);
        assert.equal(stroke?.lc, 1);
        assert.equal(stroke?.lj, 2);
        assert.equal(stroke?.ml, 3);
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, []);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("production export_lottie JSFL emits one shape per layer in stacking order with layer diagnostics", async () => {
    const rectangles = await runExportLottieJsfl({ multipleShapes: true });
    assert.equal(rectangles.error, undefined);
    assert.ok(
        String(rectangles.result).indexOf("S|0|0|Front|#abcdef") <
            String(rectangles.result).indexOf("S|0|1|Back|#123456"),
    );

    const diagnostic = await runExportLottieJsfl({
        multipleShapes: true,
        edgeOverrides: [{ isLine: 0, control: [40, 10] }],
    });
    assert.equal(diagnostic.error, undefined);
    assert.match(String(diagnostic.result), /S\|0\|0\|Front\|#abcdef\|1\|10,20,40,10/);
    assert.doesNotMatch(String(diagnostic.result), /\|curve/);
});

test("production export_lottie JSFL extracts Oval and rounded-corner quadratic contours", async () => {
    const fixtures = [
        {
            points: [
                [50, 20],
                [21.7, 27.3],
                [10, 45],
                [21.7, 62.65],
                [50, 70],
                [78.25, 62.65],
                [90, 45],
                [78.25, 27.3],
            ],
            controls: [
                [66.55, 20],
                [33.45, 20],
                [10, 34.65],
                [10, 55.35],
                [33.45, 70],
                [66.55, 70],
                [90, 55.35],
                [90, 34.65],
            ],
        },
        {
            points: [
                [20, 10],
                [80, 10],
                [90, 20],
                [90, 60],
                [80, 70],
                [20, 70],
                [10, 60],
                [10, 20],
            ],
            controls: [
                [50, 10],
                [80, 10],
                [90, 15],
                [90, 40],
                [85, 70],
                [50, 70],
                [10, 65],
                [10, 40],
            ],
        },
    ] as const;
    for (const fixture of fixtures) {
        const { result, error } = await runExportLottieJsfl({
            shapePoints: fixture.points.map(([x, y]) => [x, y]),
            edgeOverrides: fixture.controls.map(([x, y]) => ({ isLine: 0, control: [x, y] })),
        });
        assert.equal(error, undefined);
        const shape = String(result)
            .split("\n")
            .find((row) => row.startsWith("S|"));
        assert.equal(shape?.split("|")[6].split(";").length, 8);
        assert.doesNotMatch(String(result), /D\|0\|Shapes\|curve/);
    }
});

test("production export_lottie JSFL applies Graphic loop, play-once and single-frame firstFrame rules", async () => {
    const contents = Array.from({ length: 8 }, () => ["shape" as const]);

    const loop = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Loop",
                firstFrame: 2,
                loop: "loop",
                contents: contents.slice(0, 3),
            },
        ],
    });
    const playOnce = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "PlayOnce",
                firstFrame: 2,
                loop: "play once",
                contents: contents.slice(0, 3),
            },
        ],
    });
    const singleFrame = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "SingleFrame",
                firstFrame: 2,
                loop: "single frame",
                contents: contents.slice(0, 3),
            },
        ],
    });
    const longerThanParent = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [{ name: "Longer", firstFrame: 2, loop: "loop", contents }],
    });
    const afterExposureStart = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbolStartFrame: 2,
        symbols: [{ name: "Delayed", firstFrame: 0, loop: "loop", contents: contents.slice(0, 3) }],
    });
    const reverse = await runExportLottieJsfl({
        symbols: [{ name: "Reverse", loop: "reverse", contents: contents.slice(0, 3) }],
    });
    assert.equal(loop.error, undefined);
    assert.equal(playOnce.error, undefined);
    assert.equal(singleFrame.error, undefined);
    assert.equal(longerThanParent.error, undefined);
    assert.equal(afterExposureStart.error, undefined);
    assert.equal(reverse.error, undefined);
    assert.deepEqual(firstXs(loop.result), [30, 10, 20, 30, 10]);
    assert.deepEqual(firstXs(playOnce.result), [30, 30, 30, 30, 30]);
    assert.deepEqual(firstXs(singleFrame.result), [30, 30, 30, 30, 30]);
    assert.deepEqual(firstXs(longerThanParent.result), [30, 40, 50, 60, 70]);
    assert.deepEqual(firstXs(afterExposureStart.result), [10, 20, 30]);
    assert.deepEqual(loop.editedItems, ["Loop"], "a symbol Library item is entered only once during extraction");
    assert.match(String(reverse.result), /D\|0\|Reverse\|symbol/);
    assert.doesNotMatch(String(reverse.result), /\nS\|/);
});

test("production export_lottie JSFL loops MovieClips from exposure start", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbolStartFrame: 1,
        symbols: [{ name: "Movie", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
    });
    assert.equal(error, undefined);
    assert.deepEqual(firstXs(result), [10, 20, 30, 10]);
});

test("production export_lottie JSFL simulates MovieClip keyframe scripts and labels", async () => {
    const contents = [["shape"], ["shape"], ["shape"]];
    const stop = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [{ name: "Stop", itemType: "movie clip", contents, scripts: { 2: "stop();" } }],
    });
    const label = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "Label",
                itemType: "movie clip",
                contents,
                scripts: { 0: "this.gotoAndStop('end');" },
                labels: { 2: "end" },
            },
        ],
    });
    const loopBack = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "LoopBack",
                itemType: "movie clip",
                contents,
                scripts: { 0: "stop(); play();", 2: "gotoAndPlay(1);" },
            },
        ],
    });
    for (const run of [stop, label, loopBack]) {
        assert.equal(run.error, undefined);
    }
    assert.deepEqual(firstXs(stop.result), [10, 20, 30, 30, 30]);
    assert.deepEqual(firstXs(label.result), [30, 30, 30, 30]);
    assert.deepEqual(firstXs(loopBack.result), [10, 20, 10, 20, 10]);
});

test("production export_lottie JSFL diagnoses unsupported MovieClip scripts and falls back to its loop", async () => {
    for (const script of [
        "if (ready) { stop(); }",
        "gotoAndPlay(current);",
        'gotoAndStop("missing");',
        "gotoAndPlay(1);",
    ]) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: 4,
            symbols: [
                {
                    name: "Movie",
                    itemType: "movie clip",
                    contents: [["shape"], ["shape"], ["shape"]],
                    scripts: { 0: script },
                },
            ],
        });
        assert.equal(error, undefined);
        assert.match(String(result), /D\|0\|Movie\|frame-script/);
        assert.deepEqual(firstXs(result), [10, 20, 30, 10]);
    }
});

test("production export_lottie JSFL rejects invalid call arguments before playback", async () => {
    for (const script of ["stop(1);", "gotoAndStop();", "gotoAndStop(0);", "gotoAndStop(4);"]) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: 5,
            symbols: [
                {
                    name: "Movie",
                    itemType: "movie clip",
                    contents: [["shape"], ["shape"], ["shape"]],
                    scripts: { 0: script },
                },
            ],
        });
        assert.equal(error, undefined);
        assert.match(String(result), /D\|0\|Movie\|frame-script/);
        assert.deepEqual(firstXs(result), [10, 20, 30, 10, 20]);
    }
});

test("production export_lottie JSFL rejects unreachable jump cycles for the whole MovieClip", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Movie",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"], ["shape"]],
                scripts: { 0: "gotoAndPlay(3);", 1: "gotoAndPlay(4);", 3: "gotoAndPlay(2);" },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /D\|0\|Movie\|frame-script/);
    assert.deepEqual(firstXs(result), [10, 20, 30, 40, 10]);
});

test("production export_lottie JSFL chooses simple-loop fallback for the whole MovieClip", async () => {
    const fixtures: Record<number, string>[] = [
        { 0: "gotoAndPlay(2);", 2: "if (ready) stop();" },
        { 0: "gotoAndPlay(2); unsupported();" },
    ];
    for (const scripts of fixtures) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: 4,
            symbols: [{ name: "Movie", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]], scripts }],
        });
        assert.equal(error, undefined);
        assert.match(String(result), /D\|0\|Movie\|frame-script/);
        assert.deepEqual(firstXs(result), [10, 20, 30, 10]);
    }
});

test("production export_lottie JSFL accepts newline-delimited calls without semicolons and comments", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "Movie",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 1: "// ignored\n/* also ignored */\nthis.stop()\n" },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.doesNotMatch(String(result), /frame-script/);
    assert.deepEqual(firstXs(result), [10, 20, 20, 20]);
});

test("production export_lottie JSFL rejects frame comments as goto labels", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [
            {
                name: "Movie",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: 'gotoAndStop("note");' },
                labels: { 2: "note" },
                labelTypes: { 2: "comment" },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /D\|0\|Movie\|frame-script/);
    assert.deepEqual(firstXs(result), [10, 20, 30]);
});

test("production export_lottie JSFL ignores Graphic scripts but diagnoses main-timeline keyframe scripts", async () => {
    const graphic = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "Graphic", contents: [["shape"], ["shape"], ["shape"]], scripts: { 0: "stop();" } }],
    });
    const main = await runExportLottieJsfl({ mainScripts: { 1: "stop();" } });
    const emptyMain = await runExportLottieJsfl({ mainScripts: { 1: " \n\t " } });
    assert.equal(graphic.error, undefined);
    assert.deepEqual(firstXs(graphic.result), [10, 20, 30]);
    assert.doesNotMatch(String(graphic.result), /frame-script/);
    assert.equal(main.error, undefined);
    assert.match(String(main.result), /D\|1\|Shapes\|frame-script/);
    assert.match(String(main.result), /S\|1\|0\|Shapes\|/);
    assert.equal(emptyMain.error, undefined);
    assert.doesNotMatch(String(emptyMain.result), /frame-script/);
});

test("production export_lottie JSFL ties nested MovieClip playback to the parent's inner frame", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "Outer",
                itemType: "movie clip",
                contents: [["nested:Child"], ["nested:Child"], ["nested:Child"]],
                scripts: { 2: "stop();" },
            },
            {
                name: "Child",
                itemType: "movie clip",
                onStage: false,
                contents: [["shape"], ["shape"]],
                scripts: { 1: "stop();" },
            },
        ],
    });
    assert.equal(error, undefined);
    // Known limit: a stopped parent also freezes the child's elapsed inner-frame arithmetic.
    assert.deepEqual(firstXs(result), [10, 20, 10, 10]);
});

test("production export_lottie JSFL uses instance symbolType for playback and unsupported types", async () => {
    const contents = [["shape"], ["shape"], ["shape"]];
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "MovieAsGraphic",
                itemType: "movie clip",
                symbolType: "graphic",
                loop: "single frame",
                firstFrame: 1,
                contents,
            },
            {
                name: "ButtonAsGraphic",
                itemType: "button",
                symbolType: "graphic",
                loop: "single frame",
                firstFrame: 2,
                contents,
            },
            { name: "Button", itemType: "button", contents },
        ],
    });
    assert.equal(error, undefined);
    const rows = String(result).split("\n");
    assert.deepEqual(
        rows
            .filter((line) => line.startsWith("S|") && line.includes("|MovieAsGraphic|"))
            .map((line) => Number(line.split("|")[6].split(";")[0].split(",")[0])),
        [20, 20, 20, 20],
    );
    assert.deepEqual(
        rows
            .filter((line) => line.startsWith("S|") && line.includes("|ButtonAsGraphic|"))
            .map((line) => Number(line.split("|")[6].split(";")[0].split(",")[0])),
        [30, 30, 30, 30],
    );
    assert.match(String(result), /D\|0\|Button\|nested-symbol/);
    assert.doesNotMatch(String(result), /\|ButtonAsGraphic\|nested-symbol/);
});

test("production export_lottie JSFL bakes the complete instance affine matrix into rectangle vertices", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "Affine",
                matrix: { a: 1.2976, b: 0.7438, c: -0.3973, d: 693 / 1000, tx: 74.85, ty: 53.35 },
            },
        ],
    });
    assert.equal(error, undefined);
    const shape = String(result)
        .split("\n")
        .find((line) => line.startsWith("S|"));
    assert.deepEqual(
        shape
            ?.split("|")[6]
            .split(";")
            .map((point) => point.split(",").map(Number)),
        [
            [79.88, 74.648],
            [157.736, 119.27600000000001],
            [133.898, 160.856],
            [56.041999999999994, 116.22800000000001],
        ],
    );
});

test("production export_lottie JSFL transforms symbol quadratic controls with the instance matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "CurvedAffine",
                matrix: { a: 1.2976, b: 0.7438, c: -0.3973, d: 693 / 1000, tx: 74.85, ty: 53.35 },
                edgeOverrides: [{ isLine: 0, control: [20, 30] }],
            },
        ],
    });
    assert.equal(error, undefined);
    const shapeRow = String(result)
        .split("\n")
        .find((line) => line.startsWith("S|"));
    const transformedPoint = shapeRow?.split("|")[6].split(";")[0].split(",").map(Number);
    assert.deepEqual(transformedPoint, [79.88, 74.648, 88.883, 0.7438 * 20 + (693 / 1000) * 30 + 53.35]);
});

test("production export_lottie JSFL composes rotated parent and scaled child matrices for vertices, controls and strokes", async () => {
    const stroke = Array.from({ length: 4 }, () => ({
        stroke: { style: "solid", color: "#ff0000", thickness: 4, capType: "round", joinType: "miter", miterLimit: 3 },
        isLine: 0,
        control: [20, 30] as [number, number],
    }));
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "Parent",
                matrix: { a: 0, b: 1, c: -1, d: 0, tx: 100, ty: 20 },
                childMatrix: { a: 2, b: 0, c: 0, d: 2, tx: 5, ty: 7 },
                contents: [["nested:Child"]],
            },
            { name: "Child", onStage: false, edgeOverrides: stroke },
        ],
    });
    assert.equal(error, undefined);
    const rows = String(result)
        .split("\n")
        .filter((line) => line.startsWith("S|"));
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].split("|")[6].split(";")[0].split(",").map(Number), [53, 45, 33, 65]);
    assert.match(rows[0], /\|#ff0000\|8\|round\|miter\|3/);
});

test("production export_lottie JSFL composes three-level playback with child exposure in parent frame coordinates", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 6,
        symbols: [
            {
                name: "Outer",
                contents: [[], ["nested:Middle"], ["nested:Middle"], ["nested:Middle"]],
                childStartFrame: 1,
            },
            {
                name: "Middle",
                onStage: false,
                itemType: "movie clip",
                contents: [["nested:Leaf"], ["nested:Leaf"], ["nested:Leaf"]],
            },
            { name: "Leaf", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    const rows = String(result)
        .split("\n")
        .filter((line) => line.startsWith("S|"));
    assert.deepEqual(
        rows.map((row) => [Number(row.split("|")[1]), Number(row.split("|")[6].split(";")[0].split(",")[0])]),
        [
            [1, 10],
            [2, 20],
            [3, 10],
            [5, 10],
        ],
    );
});

test("production export_lottie JSFL diagnoses unsupported symbols and unreadable matrices", async () => {
    const nested = await runExportLottieJsfl({ symbols: [{ name: "Outer", contents: [["button"]] }] });
    const unreadableMatrix = await runExportLottieJsfl({
        symbols: [{ name: "NoMatrix", matrix: null }],
    });
    assert.equal(nested.error, undefined);
    assert.match(String(nested.result), /D\|0\|Outer\|nested-symbol/);
    assert.equal(unreadableMatrix.error, undefined);
    assert.match(String(unreadableMatrix.result), /D\|0\|NoMatrix\|matrix/);
    assert.doesNotMatch(String(unreadableMatrix.result), /\nS\|/);
});

test("production export_lottie JSFL diagnoses color effects and masked/tweened layers at nested depth", async () => {
    for (const [attribute, expected] of [
        [{ childColorMode: "tint" }, "color-effect"],
        [{ innerLayerType: "mask" }, "mask"],
        [{ innerTween: true }, "tween"],
    ] as const) {
        const { result, error } = await runExportLottieJsfl({
            symbols: [
                { name: "Outer", contents: [["nested:Child"]], ...attribute },
                { name: "Child", onStage: false },
            ],
        });
        assert.equal(error, undefined);
        assert.match(String(result), new RegExp(`D\\|0\\|Outer\\|${expected}`));
        assert.doesNotMatch(String(result), /\nS\|/);
    }
});

test("production export_lottie JSFL diagnoses degenerate symbol matrices", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "Degenerate", matrix: { a: 0.000091552734375, b: 0, c: 0, d: 1, tx: 0, ty: 0 } }],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /D\|0\|Degenerate\|matrix/);
    assert.doesNotMatch(String(result), /\nS\|/);
});

test("production export_lottie JSFL scales symbol strokes only for similarity matrices", async () => {
    const strokeEdges = Array.from({ length: 4 }, () => ({
        stroke: { style: "solid", color: "#FF0000", thickness: 4, capType: "none", joinType: "bevel", miterLimit: 2 },
    }));
    const uniform = await runExportLottieJsfl({
        symbols: [{ name: "Uniform", matrix: { a: 0, b: 2, c: -2, d: 0, tx: 10, ty: 20 }, edgeOverrides: strokeEdges }],
    });
    const skewed = await runExportLottieJsfl({
        symbols: [{ name: "Skewed", matrix: { a: 1, b: 0, c: 0.5, d: 1, tx: 0, ty: 0 }, edgeOverrides: strokeEdges }],
    });
    assert.equal(uniform.error, undefined);
    assert.match(String(uniform.result), /\|#ff0000\|8\|none\|bevel\|2/);
    assert.match(String(skewed.result), /D\|0\|Skewed\|matrix/);
});

test("production export_lottie JSFL diagnoses color effects on the symbol instance itself", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "Tinted", colorMode: "tint" }],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /D\|0\|Tinted\|color-effect/);
    assert.doesNotMatch(String(result), /\nS\|/);
});

test("production export_lottie JSFL exports symbol curves and diagnoses strokes and text", async () => {
    const curve = await runExportLottieJsfl({
        symbols: [{ name: "Curve", edgeOverrides: [{ isLine: 0, control: [40, 10] }] }],
    });
    const stroke = await runExportLottieJsfl({
        symbols: [{ name: "Stroke", edgeOverrides: Array.from({ length: 4 }, () => ({ stroke: { style: "solid" } })) }],
    });
    const contents = await runExportLottieJsfl({
        symbols: [{ name: "Contents", contents: [["text"]] }],
    });
    assert.match(String(curve.result), /S\|0\|0\|Curve\|#123456\|1\|10,20,40,10/);
    assert.doesNotMatch(String(curve.result), /\|Curve\|curve/);
    assert.match(String(stroke.result), /D\|0\|Stroke\|non-solid-stroke/);
    assert.match(String(contents.result), /D\|0\|Contents\|text/);
});

test("production export_lottie JSFL diagnoses bitmap instances inside symbols as images", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "BitmapHolder", contents: [["bitmap"]] }],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /D\|0\|BitmapHolder\|image/);
});

test("production export_lottie JSFL keeps multiple symbol instances in parent layer order", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            { name: "Front", matrix: { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 0 } },
            { name: "Back", matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } },
        ],
    });
    assert.equal(error, undefined);
    const shapeRows = String(result)
        .split("\n")
        .filter((line) => line.startsWith("S|"));
    assert.match(shapeRows[0], /\|Front\|/);
    assert.match(shapeRows[1], /\|Back\|/);
    assert.equal(shapeRows[0].split("|")[6].split(";")[0], "40,20");
    assert.equal(shapeRows[1].split("|")[6].split(";")[0], "10,20");
});

test("production export_lottie JSFL reverses back-to-front elements within stage and symbol layers", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        sameLayerSymbolShape: true,
        symbols: [{ name: "FrontSymbol", contents: [["shape", "shape"]] }],
    });
    assert.equal(error, undefined);
    const rows = String(result)
        .split("\n")
        .filter((line) => line.startsWith("S|"));
    assert.deepEqual(
        rows.map((row) => row.split("|")[4]),
        ["#abcdef", "#123456", "#123456"],
        "Animate element 0 is the rear element in both symbol and stage layer contents",
    );
    assert.deepEqual(
        rows.map((row) => Number(row.split("|")[2])),
        [0, 1, 2],
    );
});

test("production export_lottie JSFL exports matching strokes and diagnoses unsupported stroke records", async () => {
    const stroke = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "round",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.equal(stroke.error, undefined);
    assert.match(String(stroke.result), /S\|0\|0\|Shapes\|#123456\|1\|.*\|#ff0000\|4\|round\|miter\|3/);

    const caseOnlyColorDifference = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, (_, index) => ({
            stroke: {
                style: "solid",
                color: index === 1 ? "#ff0000" : "#FF0000",
                thickness: 4,
                capType: "round",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(caseOnlyColorDifference.result), /\|#ff0000\|4\|round\|miter\|3/);
    assert.doesNotMatch(String(caseOnlyColorDifference.result), /D\|0\|Shapes\|mixed-stroke/);

    const mixed = await runExportLottieJsfl({
        edgeOverrides: [
            {
                stroke: {
                    style: "solid",
                    color: "#FF0000",
                    thickness: 4,
                    capType: "round",
                    joinType: "miter",
                    miterLimit: 3,
                },
            },
        ],
    });
    assert.match(String(mixed.result), /D\|0\|Shapes\|mixed-stroke/);

    const differing = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, (_, index) => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: index === 2 ? 5 : 4,
                capType: "round",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(differing.result), /D\|0\|Shapes\|mixed-stroke/);

    const capNone = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "none",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(capNone.result), /\|none\|miter\|3/);

    const invalidCap = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "unknown",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(invalidCap.result), /D\|0\|Shapes\|non-solid-stroke/);
    assert.doesNotMatch(String(invalidCap.result), /\nS\|/);

    const invalidJoin = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "none",
                joinType: "unknown",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(invalidJoin.result), /D\|0\|Shapes\|non-solid-stroke/);

    const invalidMiter = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "none",
                joinType: "miter",
                miterLimit: 0,
            },
        })),
    });
    assert.match(String(invalidMiter.result), /D\|0\|Shapes\|non-solid-stroke/);

    const invalidCapRoot = await mkdtemp(join(tmpdir(), "lottie-invalid-cap-"));
    const invalidCapPath = join(invalidCapRoot, "movie.fla");
    const exportedInvalidCap = await callExportLottie(
        invalidCapPath,
        { outputDir: join(invalidCapRoot, "out") },
        String(invalidCap.result),
    );
    try {
        assert.equal(exportedInvalidCap.result.isError, undefined);
    } finally {
        await rm(invalidCapRoot, { recursive: true, force: true });
        await rm(exportedInvalidCap.directory, { recursive: true, force: true });
    }

    const nonSolid = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({ stroke: { style: "dash" } })),
    });
    assert.match(String(nonSolid.result), /D\|0\|Shapes\|non-solid-stroke/);

    const mixedAndNonSolid = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, (_, index) => ({
            stroke: {
                style: index === 0 ? "dash" : "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "round",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(mixedAndNonSolid.result), /D\|0\|Shapes\|mixed-stroke/);

    const translucent = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF000080",
                thickness: 4,
                capType: "round",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(translucent.result), /S\|0\|0\|Shapes\|#123456\|1\|.*\|#ff000080\|4\|round\|miter\|3/);
    assert.doesNotMatch(String(translucent.result), /D\|0\|Shapes\|non-opaque-stroke/);

    const curve = await runExportLottieJsfl({ edgeOverrides: [{ isLine: 0, control: [40, 10] }] });
    assert.equal(curve.error, undefined);
    assert.match(String(curve.result), /S\|0\|0\|Shapes\|#123456\|1\|10,20,40,10/);
    assert.doesNotMatch(String(curve.result), /D\|0\|Shapes\|curve/);

    // Real Animate returns a Stroke object with style "noStroke" for stroke-less edges.
    const noStroke = await runExportLottieJsfl({
        edgeOverrides: [{ stroke: { style: "noStroke" } }, { stroke: { style: "noStroke" } }],
    });
    assert.equal(noStroke.error, undefined);
    assert.match(String(noStroke.result), /S\|0\|0\|Shapes\|#123456\|1\|/);
    assert.doesNotMatch(String(noStroke.result), /\|mixed-stroke/);
});

test("production export_lottie JSFL diagnoses one-edge curves and unreadable quadratic controls", async () => {
    const oneEdge = await runExportLottieJsfl({
        shapePoints: [[10, 20]],
        edgeOverrides: [{ isLine: 0, control: [15, 10] }],
    });
    const thrownControl = await runExportLottieJsfl({
        edgeOverrides: [{ isLine: 0, controlFailure: "throw" }],
    });
    const nonFiniteControl = await runExportLottieJsfl({
        edgeOverrides: [{ isLine: 0, controlFailure: "non-finite" }],
    });
    for (const result of [oneEdge, thrownControl, nonFiniteControl]) {
        assert.equal(result.error, undefined);
        assert.match(String(result.result), /D\|0\|Shapes\|curve/);
        assert.doesNotMatch(String(result.result), /\nS\|/);
    }
});

test("production export_lottie JSFL splits open edge graphs into chains", async () => {
    const stroke = {
        style: "solid",
        color: "#ff0000",
        thickness: 4,
        capType: "round",
        joinType: "miter",
        miterLimit: 3,
    };
    /**
     * Runs the extractor for open graph contours with the requested walk order.
     * @param paths Open contours represented as edge lists.
     * @param reverseOpenWalk Whether to reverse each contour's edge order.
     * @param edgeOverrides Per-edge stroke and geometry overrides.
     * @returns Raw JSFL extraction result.
     */
    const run = async (
        paths: {
            from: [number, number];
            to: [number, number];
            control?: [number, number];
            controlStart?: [number, number];
            controlEnd?: [number, number];
        }[][],
        reverseOpenWalk = false,
        edgeOverrides = Array.from({ length: 8 }, () => ({ stroke })),
    ) =>
        runExportLottieJsfl({
            noFill: true,
            openPaths: paths,
            reverseOpenWalk,
            edgeOverrides,
        });
    const chain = [
        { from: [0, 0] as [number, number], to: [10, 0] as [number, number] },
        { from: [10, 0] as [number, number], to: [20, 0] as [number, number] },
        { from: [20, 0] as [number, number], to: [30, 0] as [number, number] },
    ];
    for (const reverse of [false, true]) {
        const lineChain = await run([chain], reverse);
        assert.equal(lineChain.error, undefined);
        assert.equal((String(lineChain.result).match(/\nS\|0\|/g) ?? []).length, 1);
        assert.match(
            String(lineChain.result),
            /(?:0,0,0,0,0,0;10,0,10,0,10,0;20,0,20,0,20,0;30,0,30,0,30,0|30,0,30,0,30,0;20,0,20,0,20,0;10,0,10,0,10,0;0,0,0,0,0,0)/,
        );
        const curveChain = await run(
            [[chain[0], { from: chain[1].from, to: chain[1].to, control: [15, 5] }, chain[2]]],
            reverse,
        );
        assert.equal(curveChain.error, undefined);
        assert.match(String(curveChain.result), /15,5/);
        const branch = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [20, 0] },
                    { from: [10, 0], to: [10, 10] },
                ],
            ],
            reverse,
        );
        assert.equal(branch.error, undefined);
        assert.equal((String(branch.result).match(/\nS\|0\|/g) ?? []).length, 3);
        const disjoint = await run([[{ from: [0, 0], to: [10, 0] }], [{ from: [20, 0], to: [30, 0] }]], reverse);
        assert.equal(disjoint.error, undefined);
        assert.equal((String(disjoint.result).match(/\nS\|0\|/g) ?? []).length, 2);
        const cycle = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [10, 10] },
                    { from: [10, 10], to: [0, 0] },
                ],
            ],
            reverse,
        );
        assert.equal(cycle.error, undefined);
        assert.match(String(cycle.result), /D\|0\|Shapes\|open-contour/);
        assert.doesNotMatch(String(cycle.result), /\nS\|/);
        const tailedCycle = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [10, 10] },
                    { from: [10, 10], to: [0, 0] },
                    { from: [0, 0], to: [-10, 0] },
                ],
            ],
            reverse,
        );
        assert.match(String(tailedCycle.result), /D\|0\|Shapes\|open-contour/);
        assert.doesNotMatch(String(tailedCycle.result), /\nS\|/);
        const straightCurveLoop = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [0, 0], control: [5, 5] },
                ],
            ],
            reverse,
        );
        assert.match(String(straightCurveLoop.result), /D\|0\|Shapes\|open-contour/);
        assert.doesNotMatch(String(straightCurveLoop.result), /\nS\|/);
        const mixedStroke = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [20, 0] },
                ],
            ],
            reverse,
            [{ stroke }, { stroke: { ...stroke, color: "#0000ff" } }],
        );
        assert.match(String(mixedStroke.result), /D\|0\|Shapes\|mixed-stroke/);
        const mismatchedCurve = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [20, 0], control: [15, 5], controlStart: [11, 0] },
                ],
            ],
            reverse,
        );
        assert.match(String(mismatchedCurve.result), /D\|0\|Shapes\|curve/);
    }
});

test("production export_lottie JSFL diagnoses interior noFill and duplicate solids but exports translucent fill", async () => {
    const hole = await runExportLottieJsfl({ interiorNoFill: true });
    assert.equal(hole.error, undefined);
    assert.match(String(hole.result), /D\|0\|Shapes\|hole/);

    const multiple = await runExportLottieJsfl({ duplicateSolid: true });
    assert.equal(multiple.error, undefined);
    assert.match(String(multiple.result), /D\|0\|Shapes\|multiple-contours/);

    const translucent = await runExportLottieJsfl({ fillColor: "#12345680" });
    assert.equal(translucent.error, undefined);
    assert.match(String(translucent.result), /S\|0\|0\|Shapes\|#12345680\|1\|/);
    assert.doesNotMatch(String(translucent.result), /non-opaque-fill/);
});

test("production export_lottie JSFL exports stroked no-fill contours and open paths", async () => {
    const stroke = {
        style: "solid",
        color: "#FF0000",
        thickness: 4,
        capType: "square",
        joinType: "miter",
        miterLimit: 3,
    };
    const closedNoFill = await runExportLottieJsfl({
        noFill: true,
        edgeOverrides: Array.from({ length: 4 }, () => ({ stroke })),
    });
    assert.equal(closedNoFill.error, undefined);
    assert.match(String(closedNoFill.result), /S\|0\|0\|Shapes\|\|1\|.*\|#ff0000\|4\|square\|miter\|3/);

    const openLine = await runExportLottieJsfl({
        noFill: true,
        contourOpen: true,
        shapePoints: [
            [10, 20],
            [70, 80],
        ],
        edgeOverrides: [{ stroke }, { stroke }],
    });
    assert.equal(openLine.error, undefined);
    const openLinePayload = String(openLine.result);
    assert.match(
        openLinePayload,
        /S\|0\|0\|Shapes\|\|open\|10,20,10,20,10,20;70,80,70,80,70,80\|#ff0000\|4\|square\|miter\|3\|0/,
    );

    const emptyNoFill = await runExportLottieJsfl({ noFill: true });
    assert.equal(emptyNoFill.error, undefined);
    assert.doesNotMatch(String(emptyNoFill.result), /(?:^|\n)[SD]\|/);

    const openCurve = await runExportLottieJsfl({
        noFill: true,
        contourOpen: true,
        shapePoints: [
            [10, 20],
            [70, 80],
        ],
        edgeOverrides: [{ isLine: 0, control: [25, 30], stroke }, { stroke }],
    });
    assert.equal(openCurve.error, undefined);
    const openCurvePayload = String(openCurve.result);
    assert.match(openCurvePayload, /S\|0\|0\|Shapes\|\|open\|10,20,10,20,25,30;70,80,25,30,70,80/);

    const reverseCurveTraversal = await runExportLottieJsfl({
        noFill: true,
        contourOpen: true,
        shapePoints: [
            [70, 80],
            [10, 20],
        ],
        edgeOverrides: [
            {
                isLine: 0,
                control: [25, 30],
                controlStart: [10, 20],
                controlEnd: [70, 80],
                stroke,
            },
            { stroke },
        ],
    });
    assert.equal(reverseCurveTraversal.error, undefined);
    assert.match(String(reverseCurveTraversal.result), /S\|0\|0\|Shapes\|\|open\|.*25,30,.*\|0/);

    const root = await mkdtemp(join(tmpdir(), "lottie-open-line-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie(join(root, "movie.fla"), { outputDir }, openLinePayload);
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const layer = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8")).layers[0];
        const path = layer.shapes.find(({ ty }: { ty: string }) => ty === "sh");
        assert.equal(path.ks.k[0].s[0].c, false);
        const strokeItem = layer.shapes.find(({ ty }: { ty: string }) => ty === "st");
        assert.equal(strokeItem?.lc, 3);
        assert.ok(!layer.shapes.some(({ ty }: { ty: string }) => ty === "fl"));
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }

    const curveRoot = await mkdtemp(join(tmpdir(), "lottie-open-curve-"));
    const curveOutput = join(curveRoot, "out");
    const curveExport = await callExportLottie(
        join(curveRoot, "movie.fla"),
        { outputDir: curveOutput },
        openCurvePayload,
    );
    try {
        assert.equal(curveExport.result.isError, undefined, JSON.stringify(curveExport.result));
        const curveLayer = JSON.parse(await readFile(join(curveOutput, "movie.json"), "utf8")).layers[0];
        const path = curveLayer.shapes.find(({ ty }: { ty: string }) => ty === "sh").ks.k[0].s[0];
        assert.equal(path.c, false);
        assert.equal(path.v.length, 2);
        assert.deepEqual(path.o, [
            [10, 6.666666666666667],
            [0, 0],
        ]);
        assert.deepEqual(path.i, [
            [0, 0],
            [-30, -33.333333333333336],
        ]);
        assert.ok(curveLayer.shapes.some(({ ty }: { ty: string }) => ty === "st"));
        assert.ok(!curveLayer.shapes.some(({ ty }: { ty: string }) => ty === "fl"));
    } finally {
        await rm(curveRoot, { recursive: true, force: true });
        await rm(curveExport.directory, { recursive: true, force: true });
    }

    const reversedOpenCurve = await runExportLottieJsfl({
        noFill: true,
        contourOpen: true,
        shapePoints: [
            [10, 20],
            [70, 80],
        ],
        edgeOverrides: [{ stroke }, { isLine: 0, control: [25, 30], stroke }],
    });
    assert.equal(reversedOpenCurve.error, undefined);
    const reversedCurveExport = await callExportLottie(
        join(curveRoot, "movie.fla"),
        { outputDir: curveOutput },
        String(reversedOpenCurve.result),
    );
    try {
        assert.equal(reversedCurveExport.result.isError, undefined, JSON.stringify(reversedCurveExport.result));
        const curveLayer = JSON.parse(await readFile(join(curveOutput, "movie.json"), "utf8")).layers[0];
        const path = curveLayer.shapes.find(({ ty }: { ty: string }) => ty === "sh").ks.k[0].s[0];
        assert.deepEqual(path.o[0], [10, 6.666666666666667]);
        assert.deepEqual(path.i[1], [-30, -33.333333333333336]);
    } finally {
        await rm(reversedCurveExport.directory, { recursive: true, force: true });
    }

    const multiEdgeOpen = await runExportLottieJsfl({
        noFill: true,
        contourOpen: true,
        shapePoints: [
            [10, 20],
            [40, 50],
            [70, 80],
        ],
        edgeOverrides: [{ stroke }, { stroke }, { stroke }],
    });
    assert.equal(multiEdgeOpen.error, undefined);
    assert.match(String(multiEdgeOpen.result), /D\|0\|Shapes\|open-contour/);
    assert.doesNotMatch(String(multiEdgeOpen.result), /\nS\|/);
});

test("production export_lottie JSFL restores currentFrame after an extraction exception", async () => {
    const { error, timeline } = await runExportLottieJsfl({ throwAtFrame: 1 });
    assert.match(String(error), /fixture frame access failed/);
    assert.equal(timeline.currentFrame, 7);
});
