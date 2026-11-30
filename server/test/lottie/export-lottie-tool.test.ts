import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bundle } from "../../src/runtime/jsfl-bundle.js";
import { shapeItems } from "./convert-helpers.js";
import { callExportLottie, extraction, extractionWithRows } from "./payload.js";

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

test("export_lottie writes a moving solid rectangle as hold-key Lottie beside the FLA", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lottie-document-"));
    const flaPath = join(directory, "movie.fla");
    const called = await callExportLottie(flaPath);
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const outputPath = join(directory, "lottie", "movie.json");
        const content = await readFile(outputPath, "utf8");
        const animation = JSON.parse(content);
        assert.equal(
            content,
            `${JSON.stringify(animation)}\n`,
            "the exported JSON is minified with one trailing newline",
        );
        assert.equal(animation.fr, 24);
        assert.equal(animation.w, 550);
        assert.equal(animation.h, 400);
        assert.equal(animation.op, 3);
        assert.deepEqual(
            shapeItems(animation.layers[0])[0]
                .ks.k.slice(0, 3)
                .map(({ t, h }: { t: number; h: number }) => ({ t, h })),
            [
                { t: 0, h: 1 },
                { t: 1, h: 1 },
                { t: 2, h: 1 },
            ],
        );
        assert.deepEqual(shapeItems(animation.layers[0])[0].ks.k[1].s[0].v[0], [20, 20]);
        assert.deepEqual(
            shapeItems(animation.layers[0]).find(({ ty }: { ty: string }) => ty === "fl").c.k[0].s,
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
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const path = shapeItems(animation.layers[0])[0].ks.k[0].s[0];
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
            const path = shapeItems(layer).find(({ ty }: { ty: string }) => ty === "sh").ks.k[0].s[0];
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
            const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
            const keys = shapeItems(animation.layers[0])[0].ks.k;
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
        const firstPath = shapeItems(animation.layers[0]).find(({ ty }: { ty: string }) => ty === "sh").ks.k;
        const secondPath = shapeItems(animation.layers[1]).find(({ ty }: { ty: string }) => ty === "sh").ks.k;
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
        const animation = JSON.parse(await readFile(join(root, "out", "movie.json"), "utf8"));
        const path = shapeItems(animation.layers[0])[0].ks.k[0].s[0];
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
        assert.deepEqual(
            shapeItems(intermittentLayer)
                .find(({ ty }: { ty: string }) => ty === "fl")
                .o.k.slice(0, 3),
            [
                { t: 0, s: [0], h: 1 },
                { t: 1, s: [100], h: 1 },
                { t: 2, s: [0], h: 1 },
            ],
        );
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
            shapeItems(animation.layers[0])[0]
                .ks.k.slice(0, 2)
                .map(({ t }: { t: number }) => t),
            [0, 1],
        );
        assert.deepEqual(shapeItems(animation.layers[0])[0].ks.k[0].s[0].v[0], [20, 20]);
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

test("export_lottie rejects a reversed explicit range before running or writing", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-invalid-range-"));
    const outputDir = join(root, "out");
    const reversed = await callExportLottie(join(root, "movie.fla"), {
        outputDir,
        startFrame: 3,
        endFrame: 2,
    });
    try {
        assert.equal(reversed.result.isError, true);
        assert.match((reversed.result.content as { text: string }[])[0].text, /startFrame.*endFrame|range/i);
        assert.equal(reversed.runnerCalls, 0);
        await assert.rejects(readdir(outputDir));
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(reversed.directory, { recursive: true, force: true });
    }
});

/**
 * Exports an explicit range and a whole timeline of one length.
 * @param count Frame count under test.
 * @returns Nothing; assertions throw.
 */
async function runCountCase(count: number) {
    const root = await mkdtemp(join(tmpdir(), "lottie-long-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie(
        join(root, "movie.fla"),
        { outputDir, startFrame: 1, endFrame: count },
        extraction(join(root, "movie.fla"), 0, count - 1, count),
    );
    const whole = await callExportLottie(
        join(root, "movie.fla"),
        { outputDir: join(root, "whole") },
        extraction(join(root, "movie.fla"), 0, count - 1, count),
    );
    try {
        assert.equal(called.result.isError, undefined);
        assert.equal((called.result.structuredContent as { frameCount: number }).frameCount, count);
        assert.equal(whole.result.isError, undefined);
        assert.equal((whole.result.structuredContent as { frameCount: number }).frameCount, count);
        assert.doesNotMatch(called.generatedJsfl, /limited to \d+ frames/);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
        await rm(whole.directory, { recursive: true, force: true });
    }
}

for (const count of [240, 241, 1000]) {
    test(`export_lottie exports a ${count}-frame explicit range and timeline without a length limit`, () =>
        runCountCase(count));
}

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
