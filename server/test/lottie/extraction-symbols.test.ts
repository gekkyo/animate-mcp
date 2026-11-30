import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { shapeItems } from "./convert-helpers.js";
import { rotation } from "./group-helpers.js";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie, firstXs, stageLayerNames } from "./payload.js";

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

test("production export_lottie JSFL keeps a symbol definition's solid path and diagnoses its gradient fill", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [{ name: "Mixed", contents: [["shape"], ["shape"]], innerGradientFill: true }],
    });
    assert.equal(error, undefined);
    const rows = String(result).split("\n");
    assert.match(String(result), /^I\|0\|Mixed\|Mixed\|/m);
    assert.match(String(result), /^D\|0\|Inner\|non-solid-fill\|$/m);
    const definitionShape = rows.find((row) => row.startsWith("S|"));
    assert.ok(definitionShape, rows.join(";"));
    assert.match(definitionShape, /\|#123456\|1\|/);
    // stageLayerNames runs convert, so a slot or kind collision would throw here.
    assert.deepEqual(stageLayerNames(result), ["Mixed"]);

    // A flattened (ineligible) instance reads inner shapes through readSymbol; same rule applies.
    const flattened = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "Mixed",
                contents: [["shape"]],
                innerGradientFill: true,
                matrix: { a: 1, b: 0, c: 0.3, d: 1, tx: 0, ty: 0 },
            },
        ],
    });
    assert.equal(flattened.error, undefined);
    assert.match(String(flattened.result), /^D\|0\|Mixed\|non-solid-fill\|$/m);
    assert.match(String(flattened.result), /^S\|0\|0\|Mixed\|#123456\|1\|/m);
    assert.doesNotMatch(String(flattened.result), /^I\|/m);
    // readSymbol already reported it; the stage pass must not add a second wire row.
    assert.equal(
        String(flattened.result)
            .split("\n")
            .filter((row) => row === "D|0|Mixed|non-solid-fill|").length,
        1,
    );

    // A one-frame symbol is compact-eligible, but its definition still reports the dropped fill.
    const oneFrame = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [{ name: "Mixed", contents: [["shape"]], innerGradientFill: true }],
    });
    assert.equal(oneFrame.error, undefined);
    assert.match(String(oneFrame.result), /^D\|0\|Inner\|non-solid-fill\|$/m);
    assert.match(String(oneFrame.result), /^S\|0\|0\|Inner\|#123456\|1\|/m);

    const root = await mkdtemp(join(tmpdir(), "lottie-nested-gradient-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(result));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, [
            { frame: 1, layer: "Inner", kind: "non-solid-fill" },
            { frame: 2, layer: "Inner", kind: "non-solid-fill" },
        ]);
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.ok(shapeItems(animation.assets[0].layers[0]).some(({ ty }: { ty: string }) => ty === "fl"));
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("production export_lottie JSFL composes a flattened symbol's gradient matrix", async () => {
    // A raw shape sharing the layer keeps the instance off the wire, so the instance is flattened and readSymbol must
    // carry the instance matrix into the gradient placement as well as the contour.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        sameLayerSymbolShape: true,
        symbols: [
            {
                name: "FlatGradient",
                contents: [["shape"]],
                gradientContent: true,
                innerGradientMatrix: { a: 2, b: 0, c: 0, d: 3, tx: 10, ty: 20 },
                matrix: { a: 0, b: 1, c: -1, d: 0, tx: 60, ty: 40 },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^S\|0\|0\|Mixed\|gf,1,#FF0000FF;#0000FF,0;255,0;2;-3;0;40;50,extend\|/m);
    // convert reads the same rows: a malformed gradient or group transform would throw here.
    // The raw shape sharing the layer adds the second layer.
    assert.deepEqual(stageLayerNames(result), ["Rectangle", "Rectangle"]);

    const root = await mkdtemp(join(tmpdir(), "lottie-flat-gradient-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(result));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const transform = shapeItems(animation.layers[0]).find(({ ty }: { ty: string }) => ty === "tr");
        assert.deepEqual(transform.p.k, [40, 50]);
        assert.deepEqual(transform.s.k, [200, 300]);
        assert.equal(transform.r.k, 90);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }

    // A sheared parent cannot be a Lottie group transform; the flattened shape is omitted visibly.
    const sheared = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "ShearedGradient",
                contents: [["shape"]],
                gradientContent: true,
                matrix: { a: 1, b: 0, c: 0.3, d: 1, tx: 0, ty: 0 },
            },
        ],
    });
    assert.equal(sheared.error, undefined);
    assert.match(String(sheared.result), /^D\|0\|ShearedGradient\|matrix\|$/m);
    assert.doesNotMatch(String(sheared.result), /^S\|/m);
    const mirrored = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "MirroredGradient",
                contents: [["shape"]],
                gradientContent: true,
                matrix: { a: -1, b: 0, c: 0.3, d: 1, tx: 0, ty: 0 },
            },
        ],
    });
    assert.equal(mirrored.error, undefined);
    assert.match(String(mirrored.result), /^D\|0\|MirroredGradient\|matrix\|$/m);
    assert.deepEqual(stageLayerNames(mirrored.result), []);
});

test("production export_lottie JSFL carries reflected overflow through a flattened symbol", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        sameLayerSymbolShape: true,
        symbols: [
            {
                name: "FlatReflect",
                contents: [["shape"]],
                gradientContent: true,
                innerGradientOverflow: "Reflect",
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^S\|0\|0\|Mixed\|gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;0;0,reflect\|/m);
    assert.deepEqual(stageLayerNames(result), ["Rectangle", "Rectangle"]);
});

test("production export_lottie JSFL exports a gradient inside a symbol definition", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "Grad",
                contents: [["shape"]],
                gradientContent: true,
                innerGradientMatrix: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 20 },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^I\|0\|Grad\|Grad\|/m);
    assert.match(String(result), /^S\|0\|0\|Inner\|gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;10;20,extend\|/m);
    // convert reads the A section's gradient row through the same symbol scope path.
    assert.deepEqual(stageLayerNames(result), ["Grad"]);
});

test("production export_lottie JSFL keeps gradient definition local under a transformed instance", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 1,
        symbols: [
            {
                name: "Grad",
                contents: [["shape"]],
                gradientContent: true,
                innerGradientMatrix: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 20 },
                matrix: { a: 0, b: 2, c: -2, d: 0, tx: 60, ty: 40 },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^S\|0\|0\|Inner\|gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;10;20,extend\|/m);
    assert.deepEqual(stageLayerNames(result), ["Grad"]);
});

test("production export_lottie JSFL keeps a tweened gradient symbol as an instance", async () => {
    const matrices = [0, 10, 20, 30].map((tx) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty: 0 }));
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "Move", gradientContent: true, contents: [["shape"]] }],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 3, ease: 0, matrices },
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^I\|0\|Move\|Move\|/m);
    assert.match(String(result), /^G\|0\|3\|0\|0\|/m);
    assert.match(String(result), /^S\|0\|0\|Inner\|gf,1,/m);
    assert.doesNotMatch(String(result), /^E\|/m);
    assert.deepEqual(stageLayerNames(result), ["Move"]);
});

test("production export_lottie JSFL composes a Graphic inner shape matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "Shifted",
                matrix: { a: 1, b: 0, c: 0, d: 1, tx: 45, ty: 45 },
                shapeMatrix: { a: 1, b: 0, c: 0, d: 1, tx: -45, ty: -45 },
            },
        ],
    });
    assert.equal(error, undefined);
    const rows = String(result).split("\n");
    const symbolStart = rows.findIndex((row) => row.startsWith("A|"));
    assert.ok(symbolStart >= 0, "the shifted Graphic exports a symbol definition");
    const shape = rows.slice(symbolStart + 1).find((row) => row.startsWith("S|"));
    assert.ok(shape, "the symbol definition exports a shape row");
    // DOMShape matrix -45 must be composed into the symbol-local contour; the instance matrix (+45)
    // then lands it at the authored stage position 10,20.
    assert.equal(
        shape.split("|")[6].split(";")[0],
        "-35,-25",
        "shape matrix is composed into symbol-local coordinates",
    );
});

test("production export_lottie JSFL composes a flattened Graphic inner shape matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "Shifted",
                matrix: { a: 1, b: 0.3, c: 0, d: 1, tx: 45, ty: 45 },
                shapeMatrix: { a: 1, b: 0, c: 0, d: 1, tx: -45, ty: -45 },
            },
        ],
    });
    assert.equal(error, undefined);
    const shape = String(result)
        .split("\n")
        .find((row) => row.startsWith("S|"));
    assert.ok(shape, "the sheared Graphic flattens to a shape row");
    assert.equal(
        shape.split("|")[6].split(";")[0],
        "10,9.5",
        "shape matrix is composed before the shear instance matrix",
    );
});

test("production export_lottie JSFL omits a non-translation inner shape matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [{ name: "Scaled", shapeMatrix: { a: 2, b: 0, c: 0, d: 2, tx: 0, ty: 0 } }],
    });
    assert.equal(error, undefined);
    const rows = String(result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("A|")),
        "the symbol definition is present",
    );
    assert.ok(!rows.some((row) => row.startsWith("S|")), "the scaled inner shape is omitted");
    assert.ok(
        rows.some((row) => row.split("|")[3] === "matrix"),
        "the unsupported inner matrix is diagnosed",
    );
});

test("production export_lottie JSFL omits a gradient shape with a translated inner matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "GradientShifted",
                gradientContent: true,
                shapeMatrix: { a: 1, b: 0, c: 0, d: 1, tx: -10, ty: -10 },
            },
        ],
    });
    assert.equal(error, undefined);
    const rows = String(result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("S|")), "the gradient shape with a matrix is omitted");
    assert.ok(
        rows.some((row) => row.split("|")[3] === "matrix"),
        "the unsupported gradient matrix is diagnosed",
    );
});

test("production export_lottie JSFL keeps a hole diagnostic before applying an inner shape matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "HoleShifted",
                innerNoFill: true,
                shapeMatrix: { a: 1, b: 0, c: 0, d: 1, tx: -10, ty: -10 },
            },
        ],
    });
    assert.equal(error, undefined);
    const rows = String(result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("S|")), "the hole shape is omitted");
    assert.ok(
        rows.some((row) => row.split("|")[3] === "hole"),
        "the hole diagnostic is preserved",
    );
    assert.ok(!rows.some((row) => row.split("|")[3] === "matrix"), "the matrix path is not reached first");
});

test("production export_lottie JSFL keeps a multiple-contours diagnostic before applying an inner shape matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "MultiShifted",
                innerDuplicateSolid: true,
                shapeMatrix: { a: 1, b: 0, c: 0, d: 1, tx: -10, ty: -10 },
            },
        ],
    });
    assert.equal(error, undefined);
    const rows = String(result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("S|")), "the multiple-contour shape is omitted");
    assert.ok(
        rows.some((row) => row.split("|")[3] === "multiple-contours"),
        "the multiple-contours diagnostic is preserved",
    );
});

test("production export_lottie JSFL resolves a hoisted Library item once per pass", async () => {
    const reads: number[] = [];
    for (const frameCount of [4, 12]) {
        const libraryItemReads = { count: 0 };
        const matrices = Array.from({ length: frameCount }, (_, index) => rotation(0, 10 + index * 100, 0));
        const run = await runExportLottieJsfl({
            parentFrameCount: frameCount,
            symbols: [
                { name: "Host", contents: Array.from({ length: frameCount }, () => ["nested:Clip"]) },
                { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            ],
            tweenSpan: { start: 0, end: frameCount - 1, motionObject: true, matrices },
            libraryItemReads,
        });
        assert.equal(run.error, undefined, String(run.error));
        const rows = String(run.result).split("\n");
        assert.equal(
            rows.filter((row) => row.startsWith("I|") && row.split("|")[2] === "Clip").length,
            frameCount,
            rows.join(";"),
        );
        reads.push(libraryItemReads.count);
    }
    const [short, long] = reads;
    assert.ok(short > 0, "the counter observes Library reads");
    // Each hoisted frame used to scan the Library for the same item; the per-pass cache is constant.
    assert.equal(long, short, "a longer hoist run must not rescan the Library per frame");
});
