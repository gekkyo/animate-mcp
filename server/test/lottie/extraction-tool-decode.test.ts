import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie, extractionWithRows } from "./payload.js";

test("export_lottie decodes nested A/I rows with a viewport offset through the tool", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-nested-roundtrip-"));
    const outputDir = join(root, "out");
    const path = join(root, "movie.fla");
    const rows = [
        "I|0|sym|Sym|loop|0|0|1|1|0|0|1|50|100|100",
        "A|sym|Sym|1|20|10",
        "S|0|0|Layer|16711680|1|-20,-10;10,-10;10,10;-20,10",
    ];
    const called = await callExportLottie(path, { outputDir }, extractionWithRows(path, rows, 0, 0, 1));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.equal(animation.assets.length, 1);
        assert.equal(animation.assets[0].id, "comp_sym");
        // The asset grows by the offset and its ungrouped shape layer wraps the shift in a group.
        assert.equal(animation.assets[0].w, 570);
        assert.equal(animation.assets[0].h, 410);
        const group = animation.assets[0].layers[0].shapes[0];
        assert.equal(group.ty, "gr");
        assert.deepEqual(group.it.find((item: { ty: string }) => item.ty === "tr").p.k, [20, 10]);
        // The root instance compensates the offset in its anchor.
        assert.equal(animation.layers[0].refId, "comp_sym");
        assert.deepEqual(animation.layers[0].ks.a.k, [20, 10, 0]);
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, []);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie decodes a C row through the tool", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-alpha-curve-"));
    const outputDir = join(root, "out");
    const path = join(root, "movie.fla");
    const rows = [
        "S|0|0|Layer|16711680|1|-20,-10;10,-10;10,10;-20,10",
        "S|1|0|Layer|16711680|1|-20,-10;10,-10;10,10;-20,10",
        "C|0|1|0|0,100,0.5,85,0,100;1,70,0,70,-0.5,85",
    ];
    const called = await callExportLottie(path, { outputDir }, extractionWithRows(path, rows, 0, 1, 2));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const layer = animation.layers.find(({ ty }: { ty: number }) => ty === 4);
        assert.deepEqual(layer.ks.o, {
            a: 1,
            k: [
                { t: 0, s: [100], e: [70], o: { x: 0.5, y: 0.5 }, i: { x: 0.5, y: 0.5 } },
                { t: 1, s: [70] },
            ],
        });
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie decodes Motion transform rows through the tool", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-motion-transform-"));
    const outputDir = join(root, "out");
    const path = join(root, "movie.fla");
    const rows = [
        "I|0|sym|Sym|loop|0|0|3|1|0|0|1|100|100|100",
        "T|0|0|40|50",
        "M|0|2|0|p|0,140,110,0,0.5,240,135,0,140,110;2,340,160,0,0,340,160,-0.5,340,160",
        "M|0|2|0|r|0,0,0,0,0.5,30,0,0,0,0;2,60,0,0,0,60,0,-0.5,60,0",
        "M|0|2|0|s|0,100,100,0,0.5,125,125,0,100,100;2,150,150,0,0,150,150,-0.5,150,150",
        "A|sym|Sym|3|0|0",
    ];
    const called = await callExportLottie(path, { outputDir }, extractionWithRows(path, rows, 0, 2, 3));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const layer = animation.layers.find(({ ty }: { ty: number }) => ty === 0);
        assert.deepEqual(layer.ks.a, { a: 0, k: [40, 50, 0] });
        assert.deepEqual(layer.ks.p.k, [
            {
                t: 0,
                s: [140, 110, 0],
                e: [340, 160, 0],
                o: { x: 0.25, y: 0.5 },
                i: { x: 0.75, y: 1 },
            },
            { t: 2, s: [340, 160, 0] },
        ]);
        assert.deepEqual(layer.ks.r.k[0], {
            t: 0,
            s: [0],
            e: [60],
            o: { x: 0.25, y: 0.5 },
            i: { x: 0.75, y: 1 },
        });
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie refuses a Motion transform curve whose range misses its instance row", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-motion-transform-end-"));
    const outputDir = join(root, "out");
    const path = join(root, "movie.fla");
    const rows = [
        "I|0|sym|Sym|loop|0|0|3|1|0|0|1|100|100|100",
        "T|0|0|40|50",
        // Every curve ends at frame 1 while the instance row is visible through frame 2; silently
        // dropping all three would leave a static layer, so the conversion must refuse it.
        "M|0|1|0|p|0,140,110,0,0.5,240,135,0,140,110;1,340,160,0,0,340,160,-0.5,340,160",
        "M|0|1|0|r|0,0,0,0,0.5,30,0,0,0,0;1,60,0,0,0,60,0,-0.5,60,0",
        "M|0|1|0|s|0,100,100,0,0.5,125,125,0,100,100;1,150,150,0,0,150,150,-0.5,150,150",
        "A|sym|Sym|3|0|0",
    ];
    const called = await callExportLottie(path, { outputDir }, extractionWithRows(path, rows, 0, 2, 3));
    try {
        assert.equal(called.result.isError, true);
        assert.match(JSON.stringify(called.result), /incomplete Lottie Motion transform curves/);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie decodes a multi-segment Motion transform curve", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-motion-multi-"));
    const outputDir = join(root, "out");
    const path = join(root, "movie.fla");
    const rows = [
        "I|0|sym|Sym|loop|0|0|3|1|0|0|1|100|100|100",
        "T|0|0|40|50",
        "M|0|2|0|p|0,140,110,0,0.333,190,122.5,0,140,110;1,240,135,0,0.333,290,147.5,-0.333,240,135;2,340,160,0,0,340,160,-0.333,290,147.5",
        "M|0|2|0|r|0,0,0,0,0.333,15,0,0,0,0;1,30,0,0,0.333,45,0,-0.333,30,0;2,60,0,0,0,60,0,-0.333,45,0",
        "M|0|2|0|s|0,100,100,0,0.333,112.5,112.5,0,100,100;1,125,125,0,0.333,137.5,137.5,-0.333,125,125;2,150,150,0,0,150,150,-0.333,137.5,137.5",
        "A|sym|Sym|3|0|0",
    ];
    const called = await callExportLottie(path, { outputDir }, extractionWithRows(path, rows, 0, 2, 3));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const layer = animation.layers.find(({ ty }: { ty: number }) => ty === 0);
        assert.deepEqual(
            layer.ks.p.k.map(({ t }: { t: number }) => t),
            [0, 1, 2],
        );
        assert.equal(layer.ks.r.k.length, 3);
        assert.equal(layer.ks.s.k.length, 3);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("later ranges start instance rows and the flattened fallback at the same symbol frame", async () => {
    /**
     * Reads the first x of the first shape row at a stage frame.
     * @param payload Raw JSFL result.
     * @param frame Zero-based stage frame.
     * @returns First vertex x, or undefined without a row.
     */
    const firstXAt = (payload: unknown, frame: number) =>
        Number(
            String(payload)
                .split("\n")
                .find((line) => line.startsWith(`S|${frame}|`))
                ?.split("|")[6]
                .split(";")[0]
                .split(",")[0],
        );
    const modes = [
        { name: "Loop", loop: "loop", firstFrame: 1, count: 3, expected: 0 },
        { name: "Once", loop: "play once", firstFrame: 1, count: 8, expected: 3 },
        { name: "Single", loop: "single frame", firstFrame: 1, count: 3, expected: 1 },
    ];
    for (const mode of modes) {
        const contents = Array.from({ length: mode.count }, () => ["shape" as const]);
        const options = {
            parentFrameCount: 6,
            startFrame: 3,
            endFrame: 5,
            symbols: [{ name: mode.name, firstFrame: mode.firstFrame, loop: mode.loop, contents }],
        };
        const instance = await runExportLottieJsfl(options);
        // A shear matrix makes the instance ineligible, so the same range uses the flattened fallback.
        const flattened = await runExportLottieJsfl({
            ...options,
            symbols: [
                {
                    name: mode.name,
                    firstFrame: mode.firstFrame,
                    loop: mode.loop,
                    contents,
                    matrix: { a: 1, b: 0, c: 0.5, d: 1, tx: 0, ty: 0 },
                },
            ],
        });
        assert.equal(instance.error, undefined);
        assert.equal(flattened.error, undefined);
        const wireFirstFrame = Number(String(instance.result).match(/^I\|0\|[^|]+\|[^|]+\|[^|]+\|(\d+)\|/m)?.[1]);
        assert.equal(wireFirstFrame, mode.expected, `${mode.loop}: instance row first frame`);
        // The flattened local x is 10 + 10 * frame; the shear adds 0.5 * 20.
        const flattenedFrame = (firstXAt(flattened.result, 2) - 20) / 10;
        assert.equal(flattenedFrame, mode.expected, `${mode.loop}: flattened frame at the range start`);
    }
});
