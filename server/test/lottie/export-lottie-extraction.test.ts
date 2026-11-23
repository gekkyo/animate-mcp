import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie, extractionWithRows, firstXs, stageLayerNames } from "./payload.js";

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
    // A later range starts playback where the stage playhead would be, not at the instance firstFrame.
    const laterLoop = await runExportLottieJsfl({
        parentFrameCount: 6,
        startFrame: 3,
        endFrame: 5,
        symbols: [{ name: "LaterLoop", firstFrame: 1, loop: "loop", contents: contents.slice(0, 3) }],
    });
    const laterOnce = await runExportLottieJsfl({
        parentFrameCount: 6,
        startFrame: 3,
        endFrame: 5,
        symbols: [{ name: "LaterOnce", firstFrame: 1, loop: "play once", contents }],
    });
    const laterSingle = await runExportLottieJsfl({
        parentFrameCount: 6,
        startFrame: 3,
        endFrame: 5,
        symbols: [{ name: "LaterSingle", firstFrame: 1, loop: "single frame", contents: contents.slice(0, 3) }],
    });
    assert.equal(loop.error, undefined);
    assert.equal(playOnce.error, undefined);
    assert.equal(singleFrame.error, undefined);
    assert.equal(longerThanParent.error, undefined);
    assert.equal(afterExposureStart.error, undefined);
    assert.equal(reverse.error, undefined);
    assert.equal(laterLoop.error, undefined);
    assert.equal(laterOnce.error, undefined);
    assert.equal(laterSingle.error, undefined);
    // The exported animation starts at the range start: local frame (1 + 2) % 3 = 0 for the loop.
    assert.match(String(laterLoop.result), /^I\|0\|LaterLoop\|LaterLoop\|loop\|0\|/m);
    // Play once advances to 1 + 2 = 3, single frame ignores elapsed.
    assert.match(String(laterOnce.result), /^I\|0\|LaterOnce\|LaterOnce\|once\|3\|/m);
    assert.match(String(laterSingle.result), /^I\|0\|LaterSingle\|LaterSingle\|single\|1\|/m);
    // Playback and firstFrame travel on the instance row; the symbol keeps its whole local timeline.
    assert.match(String(loop.result), /^I\|0\|Loop\|Loop\|loop\|2\|/m);
    assert.match(String(loop.result), /^A\|Loop\|Loop\|3\|0\|0$/m);
    assert.match(String(playOnce.result), /^I\|0\|PlayOnce\|PlayOnce\|once\|2\|/m);
    assert.match(String(playOnce.result), /^A\|PlayOnce\|PlayOnce\|3\|0\|0$/m);
    assert.match(String(singleFrame.result), /^I\|0\|SingleFrame\|SingleFrame\|single\|2\|/m);
    assert.match(String(singleFrame.result), /^A\|SingleFrame\|SingleFrame\|3\|0\|0$/m);
    assert.match(String(longerThanParent.result), /^I\|0\|Longer\|Longer\|loop\|2\|/m);
    assert.match(String(longerThanParent.result), /^A\|Longer\|Longer\|8\|0\|0$/m);
    assert.deepEqual(firstXs(loop.result), [10, 20, 30], "the symbol definition carries every local frame");
    // A partially exposed instance is one row whose visible range clips the precomp layer.
    assert.match(String(afterExposureStart.result), /^I\|0\|Delayed\|Delayed\|loop\|0\|2\|5\|/m);
    assert.match(String(afterExposureStart.result), /^A\|Delayed\|Delayed\|3\|0\|0$/m);
    assert.equal(
        String(afterExposureStart.result)
            .split("\n")
            .filter((line) => line.startsWith("S|")).length,
        3,
        "only the symbol definition's local frames are extracted",
    );
    assert.deepEqual(loop.editedItems, ["Loop"], "a symbol Library item is entered only once during extraction");
    assert.match(String(reverse.result), /D\|0\|Reverse\|symbol/);
    assert.doesNotMatch(String(reverse.result), /\nS\|/);
});

test("production export_lottie JSFL writes visible ranges for partially exposed Graphics", async () => {
    const contents = [["shape"], ["shape"], ["shape"]];
    const early = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [{ name: "Early", stageEndFrame: 2, contents }],
    });
    const oneFrame = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [{ name: "Flash", stageStartFrame: 2, stageEndFrame: 2, contents }],
    });
    const emptyFirst = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "EmptyFirst", contents: [[], ["shape"], ["shape"]] }],
    });
    const shared = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            { name: "Shared", contents: [["shape"]] },
            { name: "Shared", contents: [["shape"]] },
        ],
    });
    for (const result of [early, oneFrame, emptyFirst, shared]) {
        assert.equal(result.error, undefined);
    }
    // ip/op are scope-local: the instance is visible on frames 0-2 of the exported range.
    assert.match(String(early.result), /^I\|0\|Early\|Early\|loop\|0\|0\|3\|/m);
    assert.match(String(oneFrame.result), /^I\|0\|Flash\|Flash\|loop\|0\|2\|3\|/m);
    assert.equal(
        String(oneFrame.result)
            .split("\n")
            .filter((line) => line.startsWith("S|")).length,
        3,
    );
    // A symbol whose local first frame is empty still becomes one instance row and definition.
    assert.match(String(emptyFirst.result), /^I\|0\|EmptyFirst\|EmptyFirst\|loop\|0\|0\|3\|/m);
    assert.match(String(emptyFirst.result), /^A\|EmptyFirst\|EmptyFirst\|3\|0\|0$/m);
    assert.equal(
        String(emptyFirst.result)
            .split("\n")
            .filter((line) => line.startsWith("S|")).length,
        2,
    );
    // One definition, two instance rows on different sibling slots.
    assert.deepEqual(
        String(shared.result)
            .split("\n")
            .filter((line) => line.startsWith("I|"))
            .map((line) => line.split("|").slice(0, 3).join("|")),
        ["I|0|Shared", "I|1|Shared"],
    );
    assert.equal(
        String(shared.result)
            .split("\n")
            .filter((line) => line.startsWith("A|")).length,
        1,
    );
});

test("production export_lottie JSFL starts a swapped layer item as its own run on the same slot", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            { name: "First", stageLayer: 0, stageStartFrame: 0, stageEndFrame: 2, contents: [["shape"]] },
            { name: "Second", stageLayer: 0, stageStartFrame: 3, stageEndFrame: 4, contents: [["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // The two runs never share a frame, so both keep the layer's stacking index (sibling indexes
    // are stacking positions); one row and one definition each.
    assert.deepEqual(
        String(result)
            .split("\n")
            .filter((line) => line.startsWith("I|"))
            .map((line) => line.split("|").slice(0, 3).join("|")),
        ["I|0|First", "I|0|Second"],
    );
    assert.match(String(result), /^I\|0\|First\|First\|loop\|0\|0\|3\|/m);
    assert.match(String(result), /^I\|0\|Second\|Second\|loop\|0\|3\|5\|/m);
    assert.equal(
        String(result)
            .split("\n")
            .filter((line) => line.startsWith("A|")).length,
        2,
    );
});

test("production export_lottie JSFL keeps a swapped slot off another layer's contour", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            { name: "First", stageLayer: 0, stageStartFrame: 0, stageEndFrame: 2, contents: [["shape"]] },
            { name: "Second", stageLayer: 0, stageStartFrame: 3, stageEndFrame: 4, contents: [["shape"]] },
            // A sheared matrix keeps this symbol flattened into a contour on layer 1's slot.
            {
                name: "Baked",
                stageLayer: 1,
                contents: [["shape"]],
                matrix: { a: 1, b: 0, c: 0.5, d: 1, tx: 0, ty: 0 },
            },
        ],
    });
    assert.equal(error, undefined);
    const stageRows = String(result)
        .split("\n")
        .slice(
            0,
            String(result)
                .split("\n")
                .findIndex((line) => line.startsWith("A|")),
        );
    const contourSlots = new Set(stageRows.filter((line) => line.startsWith("S|")).map((line) => line.split("|")[2]));
    const instanceRows = stageRows.filter((line) => line.startsWith("I|"));
    assert.equal(instanceRows.length, 2);
    for (const row of instanceRows) {
        assert.ok(!contourSlots.has(row.split("|")[1]), `instance row shares a contour slot: ${row}`);
    }
    const root = await mkdtemp(join(tmpdir(), "lottie-swap-slot-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(result));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        // Both swapped items keep their stacking index above layer 1's contour, which stays last.
        assert.deepEqual(
            animation.layers.map(({ nm }: { nm: string }) => nm),
            ["First", "Second", "Rectangle"],
        );
        assert.deepEqual(
            animation.layers.slice(0, 2).map(({ ip, op }: { ip: number; op: number }) => [ip, op]),
            [
                [0, 3],
                [3, 5],
            ],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("production export_lottie JSFL reserves a partially exposed layer's sibling slot", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            { name: "Late", stageStartFrame: 2, stageEndFrame: 4, contents: [["shape"]] },
            // A sheared matrix keeps this symbol flattened into a contour on every frame.
            { name: "Baked", contents: [["shape"]], matrix: { a: 1, b: 0, c: 0.5, d: 1, tx: 0, ty: 0 } },
        ],
    });
    assert.equal(error, undefined);
    // Frames 0-1 reserve the late layer's slot, so the baked contour keeps one sibling index
    // instead of moving onto the instance row's index.
    const stageRows = String(result)
        .split("\n")
        .slice(
            0,
            String(result)
                .split("\n")
                .findIndex((line) => line.startsWith("A|")),
        );
    assert.deepEqual(
        stageRows.filter((line) => line.startsWith("S|")).map((line) => line.split("|")[2]),
        ["1", "1", "1", "1", "1"],
    );
    assert.match(String(result), /^I\|0\|Late\|Late\|loop\|0\|2\|5\|/m);
});

test("production export_lottie JSFL bakes a layer that swaps its instance for a raw shape", async () => {
    /**
     * Exports the mixed layer and converts the rows.
     * @param shapeFrames Frames where the layer slot holds a raw shape.
     * @returns JSFL rows, conversion result and error.
     */
    const mixed = async (shapeFrames: number[]) => {
        const run = await runExportLottieJsfl({
            parentFrameCount: 5,
            symbols: [{ name: "Mixed", shapeFrames, contents: [["shape"]] }],
        });
        const root = await mkdtemp(join(tmpdir(), "lottie-mixed-layer-"));
        const outputDir = join(root, "out");
        try {
            const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(run.result));
            return { run, called, outputDir, root };
        } catch (error) {
            await rm(root, { recursive: true, force: true });
            throw error;
        }
    };
    for (const shapeFrames of [
        [3, 4],
        [0, 1],
    ]) {
        const { run, called, outputDir, root } = await mixed(shapeFrames);
        try {
            assert.equal(run.error, undefined);
            // A layer that also holds a raw shape keeps its contour slot, so the whole layer bakes
            // instead of writing an instance row on the shape's index.
            assert.doesNotMatch(String(run.result), /^I\|/m, `mixed layer ${shapeFrames} kept an instance row`);
            assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
            const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
            assert.ok(animation.layers.length > 0);
        } finally {
            await rm(root, { recursive: true, force: true });
            await rm(called.directory, { recursive: true, force: true });
        }
    }
});

test("production export_lottie JSFL restarts a Graphic run at each keyframe", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 8,
        symbols: [{ name: "Loop", contents: [["a"], ["b"], ["c"]], keyframes: [6] }],
    });
    assert.equal(error, undefined);
    // Animate restarts a Graphic from its firstFrame on a new keyframe, so the same pose at frame 6
    // is a second run whose playhead starts over instead of continuing the first run.
    assert.deepEqual(
        String(result)
            .split("\n")
            .filter((line) => line.startsWith("I|"))
            .map((line) => line.split("|").slice(0, 2).concat(line.split("|").slice(5, 8)).join("|")),
        ["I|0|0|0|6", "I|0|0|6|8"],
    );
});

test("production export_lottie JSFL keeps a moved MovieClip's playback advancing", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 8,
        symbols: [{ name: "Move", itemType: "movie clip", contents: [["a"], ["b"], ["c"]], keyframes: [4] }],
        // A keyframe that only moves the same instance must not restart its published playback.
        stageMatrices: {
            "4": { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 0 },
            "5": { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 0 },
            "6": { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 0 },
            "7": { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 0 },
        },
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^I\|0\|Move\|Move\|movieclip\|0\|0\|4\|.*\|100\|0,1,2,0$/m);
    // The moved run continues from the item's continuous exposure instead of restarting at 0.
    assert.match(String(result), /^I\|0\|Move\|Move\|movieclip\|1\|4\|8\|.*\|100\|1,2,0,1$/m);
});

test("production export_lottie JSFL advances a partial run's playback from its keyframe start", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 7,
        // The range starts three frames into the exposure's keyframe, so its Graphic playhead is
        // already at local frame 3 and the visible range is range-relative.
        startFrame: 4,
        symbols: [{ name: "Advanced", stageStartFrame: 0, stageEndFrame: 6, contents: [["a"], ["b"], ["c"], ["d"]] }],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^I\|0\|Advanced\|Advanced\|loop\|3\|0\|4\|/m);
});

test("production export_lottie JSFL keeps an ineligible partially exposed Graphic flattened", async () => {
    const sheared = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Sheared",
                stageStartFrame: 2,
                stageEndFrame: 4,
                contents: [["shape"], ["shape"], ["shape"]],
                matrix: { a: 1, b: 0, c: 0.5, d: 1, tx: 0, ty: 0 },
            },
        ],
    });
    assert.equal(sheared.error, undefined);
    assert.doesNotMatch(String(sheared.result), /^I\|/m);
    assert.deepEqual(firstXs(sheared.result), [20, 30, 40]);
});

test("production export_lottie JSFL loops a MovieClip as one instance row", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbolStartFrame: 1,
        symbols: [{ name: "Movie", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
    });
    assert.equal(error, undefined);
    // The clip is one row; its definition carries the inner timeline. Playback loops from the
    // exposure start, so the visible frames 2-5 show inner frames 0, 1, 2, 0.
    assert.match(String(result), /^I\|0\|Movie\|Movie\|movieclip\|0\|1\|5\|1\|0\|0\|1\|0\|0\|100\|0,1,2,0$/m);
    assert.match(String(result), /^A\|Movie\|Movie\|3\|0\|0$/m);
    // No stage contour: the only S rows belong to the MovieClip's own definition section.
    assert.ok(String(result).indexOf("A|Movie|Movie") < String(result).indexOf("S|"));
});

test("production export_lottie JSFL shares one MovieClip definition between instances", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "Movie",
                itemType: "movie clip",
                stageLayer: 0,
                matrix: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 10 },
                contents: [["shape"], ["shape"], ["shape"]],
            },
            {
                name: "Movie",
                itemType: "movie clip",
                stageLayer: 1,
                matrix: { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 10 },
                contents: [["shape"], ["shape"], ["shape"]],
            },
        ],
    });
    assert.equal(error, undefined);
    const rows = String(result)
        .split("\n")
        .filter((line) => line.startsWith("I|") || line.startsWith("A|"));
    // Both placements reference one definition and carry the same simulated playhead.
    assert.deepEqual(
        rows.map((row) => row.split("|").slice(0, 2).join("|")),
        ["I|0", "I|1", "A|Movie"],
    );
    assert.equal(
        String(result)
            .split("\n")
            .filter((line) => line.startsWith("A|")).length,
        1,
    );
    assert.match(String(result), /\|movieclip\|0\|0\|4\|1\|0\|0\|1\|10\|10\|100\|0,1,2,0$/m);
    assert.match(String(result), /\|movieclip\|0\|0\|4\|1\|0\|0\|1\|120\|10\|100\|0,1,2,0$/m);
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
    // The row carries the runtime playhead per visible frame: a stop() holds, a goto jumps.
    assert.match(String(stop.result), /\|movieclip\|0\|0\|5\|.*\|0,1,2,2,2$/m);
    assert.match(String(label.result), /\|movieclip\|2\|0\|4\|.*\|2,2,2,2$/m);
    assert.match(String(loopBack.result), /\|movieclip\|0\|0\|5\|.*\|0,1,0,1,0$/m);
});

test("production export_lottie JSFL keeps the last goto on one keyframe", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Last",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: "this.gotoAndStop(2); this.gotoAndStop(3);" },
            },
        ],
    });
    assert.equal(error, undefined);
    // AIR 51.3.1 probe (`air-probe5`): the runtime commits only the last goto's target and the
    // intermediate target's script never runs (`order=SAE`, `midRan=0`, `endRan=1`), so index 1 is
    // never visible.
    assert.match(String(result), /\|movieclip\|2\|0\|5\|.*\|2,2,2,2,2$/m);
});

test("production export_lottie JSFL reads a numeric goto as zero-based on Canvas documents", async () => {
    /**
     * Exports the one-clip fixture as the given document type.
     * @param documentType Animate document type, or undefined for AS3.
     * @returns The export run result.
     */
    const run = (documentType: string | undefined) =>
        runExportLottieJsfl({
            documentType,
            parentFrameCount: 3,
            symbols: [
                {
                    name: "Num",
                    itemType: "movie clip",
                    contents: [["shape"], ["shape"], ["shape"]],
                    scripts: { 0: "this.gotoAndStop(1);" },
                },
            ],
        });
    const as3 = await run(undefined);
    const canvas = await run("htmlcanvas");
    assert.equal(as3.error, undefined);
    assert.equal(canvas.error, undefined);
    // CreateJS resolves a number as the frame index itself; AS3 counts from 1.
    assert.match(String(as3.result), /\|movieclip\|0\|0\|3\|.*\|0,0,0$/m);
    assert.match(String(canvas.result), /\|movieclip\|1\|0\|3\|.*\|1,1,1$/m);
});

test("production export_lottie JSFL falls back on a Canvas numeric goto past the last frame", async () => {
    // unverified: what the published Canvas runtime does for an out-of-range goto; the export stays conservative.
    const { result, error } = await runExportLottieJsfl({
        documentType: "htmlcanvas",
        parentFrameCount: 3,
        symbols: [
            {
                name: "Past",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: "this.gotoAndStop(3);" },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /frame-script/);
});

test("production export_lottie JSFL lets a goto's play state stand over a later stop", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Stand",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: "this.gotoAndPlay(2); stop();" },
            },
        ],
    });
    assert.equal(error, undefined);
    // AIR 51.3.1 probe: a stop() after a goto in the same script does not override the goto's state, so
    // the clip keeps playing from index 1; each wrap through frame 0 re-applies the goto.
    assert.match(String(result), /\|movieclip\|1\|0\|5\|.*\|1,2,1,2,1$/m);
});

test("production export_lottie JSFL does not re-run a goto to the frame already playing", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Self",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: "this.gotoAndStop(1);" },
            },
        ],
    });
    assert.equal(error, undefined);
    // AIR 51.3.1 probe (`air-probe5`): a goto to the current frame from inside its own script is not a
    // re-entry (`entries=1` after several ticks), so the script runs once and the clip stays stopped
    // instead of falling back as a cycle.
    assert.match(String(result), /\|movieclip\|0\|0\|5\|.*\|0,0,0,0,0$/m);
    assert.doesNotMatch(String(result), /frame-script/);
});

test("production export_lottie JSFL runs the target keyframe's script after the source statements", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Target",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: "this.gotoAndPlay(3);", 2: "stop();" },
            },
        ],
    });
    assert.equal(error, undefined);
    // The target frame's stop() runs after the source script, so the clip holds at index 2.
    assert.match(String(result), /\|movieclip\|2\|0\|5\|.*\|2,2,2,2,2$/m);
});

test("production export_lottie JSFL falls back for a cycle that only playback would reach", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Cycle",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"], ["shape"]],
                // A per-keyframe first-goto map sees only 0 -> 2 and 3 -> 0; the loop runs through the
                // second goto (0 -> 3 -> 0) and appears only when the statements are applied.
                scripts: { 0: "gotoAndPlay(3); gotoAndPlay(4);", 3: "gotoAndPlay(1);" },
            },
        ],
    });
    assert.equal(error, undefined);
    // The cycle is detected before playback, so the whole symbol falls back to simple looping.
    assert.match(String(result), /D\|0\|Cycle\|frame-script/);
    assert.match(String(result), /\|movieclip\|0\|0\|5\|.*\|0,1,2,3,0$/m);
});

test("production export_lottie JSFL diagnoses unsupported MovieClip scripts and falls back to its loop", async () => {
    for (const script of ["if (ready) { stop(); }", "gotoAndPlay(current);", 'gotoAndStop("missing");']) {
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
        // The row still carries simple-loop playback for every visible frame.
        assert.match(String(result), /\|movieclip\|0\|0\|4\|.*\|100\|0,1,2,0$/m);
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
        assert.match(String(result), /\|movieclip\|0\|0\|5\|.*\|0,1,2,0,1$/m);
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
    assert.match(String(result), /\|movieclip\|0\|0\|5\|.*\|0,1,2,3,0$/m);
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
        assert.match(String(result), /\|movieclip\|0\|0\|4\|.*\|100\|0,1,2,0$/m);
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
    assert.match(String(result), /\|movieclip\|0\|0\|4\|.*\|0,1,1,1$/m);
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

test("production export_lottie JSFL hoists a MovieClip inside a Graphic but flattens one inside a MovieClip", async () => {
    /**
     * Runs the nested-clip fixture with the given parent symbol type.
     * @param itemType Outer symbol item type.
     * @returns JSFL run result.
     */
    const wrapper = async (itemType: string) =>
        runExportLottieJsfl({
            parentFrameCount: 4,
            symbols: [
                { name: "Outer", itemType, contents: [["nested:Child"], ["nested:Child"], ["nested:Child"]] },
                {
                    name: "Child",
                    itemType: "movie clip",
                    onStage: false,
                    contents: [["shape"], ["shape"]],
                    scripts: { 1: "stop();" },
                },
            ],
        });
    // A Graphic ancestor hoists the clip: its own stage row takes the composed matrix and the runtime
    // playhead (the two-frame clip stops on frame 1), and the Graphic's definition no longer carries it.
    const graphic = await wrapper("graphic");
    assert.equal(graphic.error, undefined);
    assert.match(String(graphic.result), /^I\|0\|Child\|Child\|movieclip\|0\|0\|4\|1\|0\|0\|1\|0\|0\|100\|0,1,1,1$/m);
    assert.match(String(graphic.result), /^I\|1\|Outer\|Outer\|loop\|0\|0\|4\|/m);
    assert.match(String(graphic.result), /^A\|Child\|Child\|2\|0\|0$/m);
    assert.deepEqual(firstXs(graphic.result), [10, 20]);
    assert.doesNotMatch(String(graphic.result), /nested-movieclip/);
    // A MovieClip ancestor keeps the flatten, and the new diagnostic says its inner frame will not match.
    const clip = await wrapper("movie clip");
    assert.equal(clip.error, undefined);
    assert.doesNotMatch(String(clip.result), /^I\|[^|]*\|Child\|/m);
    assert.doesNotMatch(String(clip.result), /^A\|Child\|/m);
    // Its two-frame timeline stops on frame 1: frames 0, 1 and the hold read as x = 10, 20, 20.
    assert.deepEqual(firstXs(clip.result), [10, 20, 20]);
    assert.match(String(clip.result), /^A\|Outer\|Outer\|3\|/m);
    assert.match(String(clip.result), /^D\|0\|Inner\|nested-movieclip\|/m);
    // A stage MovieClip still takes its own row with the runtime playhead.
    assert.match(String(clip.result), /^I\|0\|Outer\|Outer\|movieclip\|0\|0\|4\|.*\|100\|0,1,2,0$/m);
});

test("production export_lottie JSFL keeps a hoisted clip's playhead across the ancestor Graphic's loop", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 6,
        symbols: [
            { name: "Outer", contents: [["nested:Child"], ["nested:Child"]] },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // The two-frame Graphic loops at stage frames 2 and 4, but the published clip keeps playing, so one
    // row runs through the whole range instead of restarting at each wrap.
    assert.match(String(result), /^I\|0\|Child\|Child\|movieclip\|0\|0\|6\|1\|0\|0\|1\|0\|0\|100\|0,1,2,0,1,2$/m);
});

test("production export_lottie JSFL counts a hoisted clip from an appearance before the range", async () => {
    // Frames 0-1 hold the clip in a one-frame Graphic and the range starts at frame 2. ADR 0008 counts
    // the playhead from the appearance start, so the first exported frame shows inner 2, not a restart
    // at 0; the backward walk must see the frames before the range.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        startFrame: 3,
        endFrame: 5,
        symbols: [
            { name: "Outer", contents: [["nested:Child"]] },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    const row = String(result)
        .split("\n")
        .find((line) => line.startsWith("I|"));
    const fields = row?.split("|") ?? [];
    assert.equal(fields[5], "2", `first visible inner frame must count from the appearance: ${row}`);
    assert.equal(fields[fields.length - 1], "2,0,1", `playheads continue the appearance: ${row}`);
});

test("production export_lottie JSFL starts a hoisted clip at 0 when the ancestor item changes", async () => {
    // X and Y are two Graphics on the same stage layer and element index (frames 0-1 and 2-3), and
    // both hoist the same clip item. The range starts at Y: Y's appearance must start its playhead at
    // 0 instead of continuing the frames X's placement already showed.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        startFrame: 3,
        endFrame: 4,
        symbols: [
            {
                name: "X",
                stageLayer: 0,
                stageStartFrame: 0,
                stageEndFrame: 1,
                contents: [["nested:Clip"], ["nested:Clip"]],
            },
            {
                name: "Y",
                stageLayer: 0,
                stageStartFrame: 2,
                stageEndFrame: 3,
                contents: [["nested:Clip"], ["nested:Clip"]],
            },
            {
                name: "Clip",
                itemType: "movie clip",
                onStage: false,
                contents: [["shape"], ["shape"], ["shape"], ["shape"]],
            },
        ],
    });
    assert.equal(error, undefined);
    const row = String(result)
        .split("\n")
        .find((line) => line.startsWith("I|"));
    const fields = row?.split("|") ?? [];
    assert.equal(fields[5], "0", `Y's hoisted clip starts at inner 0: ${row}`);
    assert.equal(fields[fields.length - 1], "0,1", `Y's playheads restart: ${row}`);
});

test("production export_lottie JSFL splits a hoisted clip row where its ancestor moves on a keyframe", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 6,
        symbols: [
            {
                name: "Outer",
                contents: [["nested:Child"], ["nested:Child"]],
                keyframes: [3],
                keyframeMatrices: { 3: { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 0 } },
            },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // Two runs of the same item keep the layer's slot and never share a frame. The published clip keeps
    // playing through the move, so the second run continues its playhead instead of restarting it.
    assert.match(String(result), /^I\|0\|Child\|Child\|movieclip\|0\|0\|3\|1\|0\|0\|1\|0\|0\|100\|0,1,0$/m);
    assert.match(String(result), /^I\|1\|Child\|Child\|movieclip\|1\|3\|6\|1\|0\|0\|1\|40\|0\|100\|1,0,1$/m);
});

test("production export_lottie JSFL keeps a hoisted clip's playhead across an ancestor that moves every frame", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "Outer",
                contents: [["nested:Child"]],
                keyframes: [1, 2, 3],
                keyframeMatrices: {
                    1: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 0 },
                    2: { a: 1, b: 0, c: 0, d: 1, tx: 20, ty: 0 },
                    3: { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 0 },
                },
            },
            {
                name: "Child",
                itemType: "movie clip",
                onStage: false,
                contents: [["shape"], ["shape"], ["shape"], ["shape"]],
            },
        ],
    });
    assert.equal(error, undefined);
    // One row per ancestor pose, but the playhead keeps counting from the first visible frame.
    const rows = [
        ...String(result).matchAll(
            /^I\|(\d+)\|Child\|Child\|movieclip\|(\d+)\|(\d+)\|(\d+)\|1\|0\|0\|1\|(\d+)\|0\|100\|([\d,]+)$/gm,
        ),
    ].map((match) => [Number(match[1]), Number(match[3]), Number(match[5]), Number(match[4]), match[6]]);
    assert.deepEqual(rows, [
        [0, 0, 0, 1, "0"],
        [1, 1, 10, 2, "1"],
        [2, 2, 20, 3, "2"],
        [3, 3, 30, 4, "3"],
    ]);
});

test("production export_lottie JSFL falls back to flattening a hoisted clip whose composed matrix has shear", async () => {
    // A 45-degree child below a non-uniform scale produces a sheared composed matrix, which no Lottie
    // layer transform can express; the clip must flatten and say so instead of disappearing.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "Outer",
                matrix: { a: 2, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
                contents: [["nested:Child"], ["nested:Child"]],
                childMatrix: {
                    a: Math.cos(Math.PI / 4),
                    b: Math.sin(Math.PI / 4),
                    c: -Math.sin(Math.PI / 4),
                    d: Math.cos(Math.PI / 4),
                    tx: 0,
                    ty: 0,
                },
            },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    assert.doesNotMatch(String(result), /^I\|[^|]*\|Child\|/m);
    assert.match(String(result), /^D\|0\|Inner\|nested-movieclip\|/m);
    assert.ok(firstXs(result).length > 0, "the flattened clip still draws its contours");
});

test("production export_lottie JSFL falls back to flattening a clip whose ancestor is too long for a definition", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "Outer", contents: Array.from({ length: 241 }, () => ["nested:Child"]) },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    assert.doesNotMatch(String(result), /^I\|[^|]*\|Child\|/m);
    assert.match(String(result), /^D\|0\|Outer\|nested-movieclip\|/m);
    assert.ok(firstXs(result).length > 0, "the flattened clip still draws its contours");
});

test("production export_lottie JSFL keeps a hoisted clip's slot inside its ancestor layer", async () => {
    const child = { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] };
    // A raw-shape layer below the ancestor layer: the clip's slot must stay inside the ancestor band.
    const shapeBelow = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "Outer", contents: [["nested:Child"], ["nested:Child"]] },
            { name: "Other", contents: [["shape"], ["shape"]], shapeFrames: [0, 1] },
            child,
        ],
    });
    assert.equal(shapeBelow.error, undefined);
    assert.deepEqual(stageLayerNames(shapeBelow.result), ["Child", "Outer", "Rectangle"]);
    // A raw-shape layer above the ancestor layer keeps its place in front.
    const shapeAbove = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "Other", contents: [["shape"], ["shape"]], shapeFrames: [0, 1] },
            { name: "Outer", contents: [["nested:Child"], ["nested:Child"]] },
            child,
        ],
    });
    assert.equal(shapeAbove.error, undefined);
    assert.deepEqual(stageLayerNames(shapeAbove.result), ["Rectangle", "Child", "Outer"]);
    // Two Graphic ancestors on two layers each keep their own clip inside their band.
    const twoAncestors = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "OuterA", contents: [["nested:ChildA"], ["nested:ChildA"]] },
            { name: "OuterB", stageLayer: 1, contents: [["nested:ChildB"], ["nested:ChildB"]] },
            { name: "ChildA", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            { name: "ChildB", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(twoAncestors.error, undefined);
    assert.deepEqual(stageLayerNames(twoAncestors.result), ["ChildA", "OuterA", "ChildB", "OuterB"]);
});

test("production export_lottie JSFL keeps a clip that first appears later in front of an earlier one", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "Outer", contents: [["nested:Second"], ["nested:Second", "nested:First"]] },
            { name: "First", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            { name: "Second", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // First only appears on frame 1, where it is the front element (element 1), so its slot must stay in
    // front of Second even on frame 0, where Second sits behind First's placeholder.
    assert.match(String(result), /^I\|0\|First\|First\|movieclip\|0\|1\|2\|/m);
    assert.match(String(result), /^I\|1\|Second\|Second\|movieclip\|0\|0\|2\|/m);
    assert.deepEqual(stageLayerNames(result), ["First", "Second", "Outer"]);
});

test("production export_lottie JSFL falls back to flattening hoisted clips whose layer slot drifts", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            // Sheared, so it cannot take a row: its flattened shape count changes 1 -> 2 across frames,
            // which shifts the slots of the next layer's hoisted clips on every retry.
            {
                name: "Shift",
                matrix: { a: 1, b: 0, c: 0.5, d: 1, tx: 0, ty: 0 },
                contents: [["nested:Leaf"], ["nested:Leaf", "nested:Leaf"]],
            },
            {
                name: "Outer",
                stageLayer: 1,
                contents: [
                    ["nested:First", "nested:Second", "nested:Third"],
                    ["nested:First", "nested:Second", "nested:Third"],
                ],
            },
            { name: "Leaf", onStage: false, contents: [["shape"]] },
            { name: "First", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            { name: "Second", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            { name: "Third", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    // Three clips drift once each; the retry must converge on the flatten instead of throwing.
    assert.equal(error, undefined);
    assert.doesNotMatch(String(result), /^I\|[^|]*\|(First|Second|Third)\|/m);
    assert.match(String(result), /nested-movieclip/);
});

test("production export_lottie JSFL gives two placements of one clip their own slots", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "Outer",
                contents: [
                    ["nested:Child", "nested:Child"],
                    ["nested:Child", "nested:Child"],
                ],
            },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    const slots = [...String(result).matchAll(/^I\|(\d+)\|Child\|/gm)].map((match) => Number(match[1]));
    assert.deepEqual(slots.sort(), [0, 1]);
});

test("production export_lottie JSFL ends a hoisted clip row where its ancestor holds another element", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            { name: "Outer", contents: [["nested:Child"], ["nested:Child"], ["shape"], ["shape"]] },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^I\|0\|Child\|Child\|movieclip\|0\|0\|2\|1\|0\|0\|1\|0\|0\|100\|0,1$/m);
    // The ancestor's own raw shapes stay in its definition.
    assert.deepEqual(
        [...firstXs(result)].sort((left, right) => left - right),
        [10, 20, 30, 40],
    );
});

test("production export_lottie JSFL gives each hoisted clip of one layer its own sibling slot", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [
            {
                name: "Outer",
                contents: [
                    ["nested:First", "nested:Second"],
                    ["nested:First", "nested:Second"],
                    ["nested:First", "nested:Second"],
                ],
            },
            { name: "First", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            { name: "Second", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // Slots sit beyond the layer's own siblings (the Graphic is slot 0), and the front clip takes the
    // lower slot so its stacking stays stable.
    const slots = [...String(result).matchAll(/^I\|(\d+)\|(First|Second|Outer)\|/gm)].map(
        (match) => `${match[2]}:${match[1]}`,
    );
    assert.deepEqual(slots.sort(), ["First:1", "Outer:2", "Second:0"]);
});

test("production export_lottie JSFL composes every Graphic ancestor into a hoisted clip's matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "Outer",
                matrix: { a: 2, b: 0, c: 0, d: 2, tx: 10, ty: 20 },
                contents: [["nested:Middle"], ["nested:Middle"]],
            },
            {
                name: "Middle",
                onStage: false,
                contents: [["nested:Child"], ["nested:Child"]],
                childMatrix: { a: 1, b: 0, c: 0, d: 1, tx: 5, ty: 7 },
            },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // Outer scales by 2 at (10,20); Middle's offset (5,7) is therefore scaled too: (20,34).
    assert.match(String(result), /^I\|0\|Child\|Child\|movieclip\|0\|0\|2\|2\|0\|0\|2\|20\|34\|100\|0,1$/m);
});

test("production export_lottie JSFL keeps a clip flattened when its Graphic also sits below a MovieClip", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "Outer", contents: [["nested:Child"], ["nested:Child"]] },
            { name: "Holder", itemType: "movie clip", stageLayer: 1, contents: [["nested:Outer"], ["nested:Outer"]] },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // One shared Graphic definition also renders below a MovieClip, so it cannot drop the clip: the clip
    // stays flattened everywhere and says its inner frame will not follow.
    assert.doesNotMatch(String(result), /^I\|[^|]*\|Child\|/m);
    assert.match(String(result), /^D\|0\|Inner\|nested-movieclip\|/m);
});

test("production export_lottie JSFL diagnoses a MovieClip that stays flattened below a MovieClip", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "Outer",
                itemType: "movie clip",
                contents: [["nested:Middle"], ["nested:Middle"], ["nested:Middle"]],
            },
            { name: "Middle", itemType: "movie clip", onStage: false, contents: [["nested:Leaf"]] },
            { name: "Leaf", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    assert.doesNotMatch(String(result), /^I\|[^|]*\|Middle\|/m);
    assert.match(String(result), /^D\|0\|Inner\|nested-movieclip\|/m);
    assert.match(String(result), /^D\|2\|Inner\|nested-movieclip\|/m);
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
    // The published movie honors the instance's written behavior (probe, docs/animate-quirks.md), so
    // the symbol type decides playback; the row keeps the Graphic firstFrame for the remap.
    assert.match(String(result), /^I\|0\|MovieAsGraphic\|MovieAsGraphic\|single\|1\|/m);
    assert.match(String(result), /^I\|1\|ButtonAsGraphic\|ButtonAsGraphic\|single\|2\|/m);
    assert.match(String(result), /^A\|MovieAsGraphic\|MovieAsGraphic\|3\|0\|0$/m);
    assert.match(String(result), /^A\|ButtonAsGraphic\|ButtonAsGraphic\|3\|0\|0$/m);
    assert.match(String(result), /^D\|0\|Button\|nested-symbol/m);
    assert.doesNotMatch(String(result), /\|MovieAsGraphic\|(?:nested-symbol|symbol)/);
});

test("production export_lottie JSFL bakes the complete instance affine matrix into rectangle vertices", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "Affine",
                matrix: { a: 1.2976, b: 0.7438, c: -0.3, d: 693 / 1000, tx: 74.85, ty: 53.35 },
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
            [81.826, 74.648],
            [159.68200000000002, 119.27600000000001],
            [141.68200000000002, 160.856],
            [63.82599999999999, 116.22800000000001],
        ],
    );
});

test("production export_lottie JSFL transforms symbol quadratic controls with the instance matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "CurvedAffine",
                matrix: { a: 1.2976, b: 0.7438, c: -0.3, d: 693 / 1000, tx: 74.85, ty: 53.35 },
                edgeOverrides: [{ isLine: 0, control: [20, 30] }],
            },
        ],
    });
    assert.equal(error, undefined);
    const shapeRow = String(result)
        .split("\n")
        .find((line) => line.startsWith("S|"));
    const transformedPoint = shapeRow?.split("|")[6].split(";")[0].split(",").map(Number);
    assert.deepEqual(transformedPoint, [81.826, 74.648, 91.80199999999999, 0.7438 * 20 + (693 / 1000) * 30 + 53.35]);
});

test("production export_lottie JSFL keeps rotated parent and scaled child matrices on instance rows", async () => {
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
    const rows = String(result).split("\n");
    // Composition now happens in Lottie: each instance row keeps its own matrix, not composed vertices.
    assert.match(String(result), /^I\|0\|Parent\|Parent\|loop\|0\|0\|1\|0\|1\|-1\|0\|100\|20\|100$/m);
    assert.match(String(result), /^I\|0\|Child\|Child\|loop\|0\|0\|1\|2\|0\|0\|2\|5\|7\|100$/m);
    const childShape = rows.find((line) => line.startsWith("S|") && line.split("|")[3] === "Inner");
    assert.ok(childShape, rows.join(";"));
    assert.deepEqual(childShape.split("|")[6].split(";")[0].split(",").map(Number), [10, 20, 20, 30]);
    // The symbol-local stroke stays 4; the Child layer's scale 2 renders it at 8.
    assert.match(childShape, /\|#ff0000\|4\|round\|miter\|3/);
});

test("production export_lottie JSFL hoists a MovieClip inside a symbol definition below a Graphic", async () => {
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
    // Outer is one Graphic instance row. Its nested MovieClip is hoisted to the stage: it keeps its own
    // row and playhead, and its definition carries the nested Graphic Leaf as a precomp row. Outer loops
    // its four frames over six stage frames, so Middle is visible on 1-3 and again on 5.
    assert.match(String(result), /^I\|2\|Outer\|Outer\|loop\|0\|0\|6\|/m);
    assert.match(String(result), /^A\|Outer\|Outer\|4\|0\|0$/m);
    assert.match(String(result), /^I\|0\|Middle\|Middle\|movieclip\|0\|1\|4\|1\|0\|0\|1\|0\|0\|100\|0,1,2$/m);
    assert.match(String(result), /^I\|1\|Middle\|Middle\|movieclip\|0\|5\|6\|1\|0\|0\|1\|0\|0\|100\|0$/m);
    assert.match(String(result), /^A\|Middle\|Middle\|3\|0\|0$/m);
    assert.match(String(result), /^I\|0\|Leaf\|Leaf\|loop\|0\|0\|3\|/m);
    assert.match(String(result), /^A\|Leaf\|Leaf\|2\|0\|0$/m);
    // Only Leaf's definition still carries contours; Outer and Middle no longer flatten it.
    assert.deepEqual(firstXs(result), [10, 20]);
});

test("production export_lottie JSFL diagnoses unsupported symbols and unreadable matrices", async () => {
    const nested = await runExportLottieJsfl({ symbols: [{ name: "Outer", contents: [["button"]] }] });
    const unreadableMatrix = await runExportLottieJsfl({
        symbols: [{ name: "NoMatrix", matrix: null }],
    });
    assert.equal(nested.error, undefined);
    assert.match(String(nested.result), /D\|0\|Inner\|nested-symbol/);
    assert.equal(unreadableMatrix.error, undefined);
    assert.match(String(unreadableMatrix.result), /D\|0\|NoMatrix\|matrix/);
    assert.doesNotMatch(String(unreadableMatrix.result), /\nS\|/);
});

test("production export_lottie JSFL diagnoses color effects and masked/tweened layers in the symbol definition", async () => {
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
        // Symbol-local diagnostics carry the inner layer name and symbol-local frame.
        assert.match(String(result), new RegExp(`D\\|0\\|Inner\\|${expected}`));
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
    // The uniform instance is one nested row; its local stroke stays 4 and Lottie scales it with the layer.
    assert.match(String(uniform.result), /^I\|0\|Uniform\|Uniform\|loop\|0\|0\|2\|0\|2\|-2\|0\|10\|20\|100$/m);
    assert.match(String(uniform.result), /\|#ff0000\|4\|none\|bevel\|2/);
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
    assert.match(String(curve.result), /^I\|0\|Curve\|Curve\|loop\|/m);
    assert.match(String(curve.result), /^S\|0\|0\|Inner\|#123456\|1\|10,20,40,10/m);
    assert.doesNotMatch(String(curve.result), /\|Curve\|curve/);
    assert.match(String(stroke.result), /D\|0\|Inner\|non-solid-stroke/);
    assert.match(String(contents.result), /D\|0\|Inner\|text/);
});

test("production export_lottie JSFL diagnoses bitmap instances inside symbols as images", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "BitmapHolder", contents: [["bitmap"]] }],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /D\|0\|Inner\|image/);
});

test("production export_lottie JSFL keeps multiple symbol instances in parent layer order", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            { name: "Front", matrix: { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 0 } },
            { name: "Back", matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } },
        ],
    });
    assert.equal(error, undefined);
    const instanceRows = String(result)
        .split("\n")
        .filter((line) => line.startsWith("I|"));
    assert.deepEqual(
        instanceRows.map((row) => row.split("|").slice(0, 3).join("|")),
        ["I|0|Front", "I|1|Back"],
    );
    assert.deepEqual(
        instanceRows.map((row) => row.split("|").slice(12, 14).map(Number)),
        [
            [30, 0],
            [0, 0],
        ],
    );
});

test("production export_lottie JSFL reverses back-to-front elements within stage and symbol layers", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        sameLayerSymbolShape: true,
        symbols: [{ name: "FrontSymbol", contents: [["shape", "shape"]] }],
    });
    assert.equal(error, undefined);
    // A layer holding a raw shape plus an instance cannot be one instance row, so it stays flattened.
    assert.doesNotMatch(String(result), /^I\|/m);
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
