import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { shapeItems } from "./convert-helpers.js";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie, stageLayerNames } from "./payload.js";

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

test("production export_lottie JSFL exports a supported static linear gradient", async () => {
    const gradient = await runExportLottieJsfl({ gradientFill: true });
    assert.equal(gradient.error, undefined);
    assert.match(
        String(gradient.result),
        /^S\|0\|0\|Shapes\|gf,1,#FF0000FF;#0000FF,0;255,0\.1220703125;0;0;0\.0610198974609375;120;70,extend\|1\|/m,
    );
    assert.doesNotMatch(String(gradient.result), /^D\|/m);

    const root = await mkdtemp(join(tmpdir(), "lottie-gradient-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(gradient.result));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, []);
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const paint = shapeItems(animation.layers[0]).find((item: { ty: string }) => item.ty === "gf");
        // #FF0000FF and #0000FF are both opaque, so no opacity stops are written.
        assert.deepEqual(paint.g, { p: 2, k: { a: 0, k: [0, 1, 0, 0, 1, 0, 0, 1] } });
        assert.deepEqual(paint.s, { a: 0, k: [-819.2, 0] });
        assert.deepEqual(paint.e, { a: 0, k: [819.2, 0] });
        assert.equal(paint.t, 1);
        const transform = shapeItems(animation.layers[0]).find((item: { ty: string }) => item.ty === "tr");
        assert.deepEqual(transform.p.k, [120, 70]);
        assert.deepEqual(transform.s.k, [12.20703125, 6.10198974609375]);
        assert.equal(transform.r.k, 0);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("production export_lottie exports a static reflected linear gradient", async () => {
    const gradient = await runExportLottieJsfl({
        gradientFill: true,
        shapePoints: [
            [11, 20],
            [69, 20],
            [69, 80],
            [11, 80],
        ],
        gradientFillOverrides: {
            overflow: "Reflect",
            matrix: { a: 0.01220703125, b: 0, c: 0, d: 1, tx: 40, ty: 0 },
        },
    });
    assert.equal(gradient.error, undefined);
    assert.deepEqual(stageLayerNames(gradient.result), ["Rectangle"]);

    const root = await mkdtemp(join(tmpdir(), "lottie-reflect-"));
    try {
        const outputDir = join(root, "out");
        const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(gradient.result));
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, []);
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const paint = shapeItems(animation.layers[0]).find((item: { ty: string }) => item.ty === "gf");
        assert.equal(paint.t, 1);
        assert.deepEqual(paint.s.k, [-2457.6000000000004, 0]);
        assert.deepEqual(paint.e.k, [2457.6000000000004, 0]);
        assert.deepEqual(paint.g, {
            p: 4,
            k: { a: 0, k: [0, 0, 0, 1, 1 / 3, 1, 0, 0, 2 / 3, 0, 0, 1, 1, 1, 0, 0] },
        });
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("production export_lottie exports a static reflected gradient with an intermediate opaque stop", async () => {
    const gradient = await runExportLottieJsfl({
        gradientFill: true,
        shapePoints: [
            [11, 20],
            [69, 20],
            [69, 80],
            [11, 80],
        ],
        gradientFillOverrides: {
            overflow: "Reflect",
            colorArray: ["#FF0000", "#00FF00", "#0000FF"],
            posArray: [0, 128, 255],
            matrix: { a: 0.01220703125, b: 0, c: 0, d: 1, tx: 40, ty: 0 },
        },
    });
    assert.equal(gradient.error, undefined);
    assert.deepEqual(stageLayerNames(gradient.result), ["Rectangle"]);

    const root = await mkdtemp(join(tmpdir(), "lottie-reflect-stops-"));
    try {
        const outputDir = join(root, "out");
        const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(gradient.result));
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, []);
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const groups = shapeItems(animation.layers[0]).filter((item: { ty: string }) => item.ty === "gr");
        assert.equal(groups.length, 3);
        const expected = [
            { start: -2457.6000000000004, end: -819.2, middle: 127 / 255, slice: [-2375.68, -819.2] },
            { start: -819.2, end: 819.2, middle: 128 / 255, slice: [-819.2, 819.2] },
            { start: 819.2, end: 2457.6000000000004, middle: 127 / 255, slice: [819.2, 2375.68] },
        ];
        for (const [index, group] of groups.entries()) {
            const [path, paint, transform] = group.it;
            assert.equal(paint.t, 1);
            assert.equal(paint.g.p, 3);
            assert.ok(Math.abs(paint.s.k[0] - expected[index].start) < 1e-9);
            assert.ok(Math.abs(paint.e.k[0] - expected[index].end) < 1e-9);
            const values: number[] = paint.g.k.k;
            assert.ok(Math.abs(values[4] - expected[index].middle) < 1e-12);
            assert.deepEqual(transform.p.k, [40, 0]);
            assert.deepEqual(transform.s.k, [1.220703125, 100]);
            const xs = path.ks.k.v.map(([x]: [number, number]) => x);
            assert.ok(Math.abs(Math.min(...xs) - expected[index].slice[0]) < 1e-9);
            assert.ok(Math.abs(Math.max(...xs) - expected[index].slice[1]) < 1e-9);
        }
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("production export_lottie slices a rotated three-stop reflected gradient", async () => {
    const angle = Math.PI / 6;
    const scale = 0.01220703125;
    const gradient = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: {
            overflow: "Reflect",
            colorArray: ["#FF0000", "#00FF00", "#0000FF"],
            posArray: [0, 128, 255],
            matrix: {
                a: scale * Math.cos(angle),
                b: scale * Math.sin(angle),
                c: -scale * Math.sin(angle),
                d: scale * Math.cos(angle),
                tx: 40,
                ty: 0,
            },
        },
    });
    assert.equal(gradient.error, undefined);
    assert.match(String(gradient.result), /^S\|0\|0\|Shapes\|gf,1,/m);
    assert.equal(stageLayerNames(gradient.result).length, 1);

    const root = await mkdtemp(join(tmpdir(), "lottie-reflect-rotated-"));
    try {
        const outputDir = join(root, "out");
        const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(gradient.result));
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, []);
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.ok(shapeItems(animation.layers[0]).some(({ ty }: { ty: string }) => ty === "gr"));
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("production export_lottie exports a static repeated linear gradient with hard edges", async () => {
    const gradient = await runExportLottieJsfl({
        gradientFill: true,
        shapePoints: [
            [11, 20],
            [69, 20],
            [69, 80],
            [11, 80],
        ],
        gradientFillOverrides: {
            overflow: "Repeat",
            matrix: { a: 0.01220703125, b: 0, c: 0, d: 1, tx: 40, ty: 0 },
        },
    });
    assert.equal(gradient.error, undefined);
    assert.deepEqual(stageLayerNames(gradient.result), ["Rectangle"]);

    const root = await mkdtemp(join(tmpdir(), "lottie-repeat-"));
    try {
        const outputDir = join(root, "out");
        const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(gradient.result));
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, []);
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const paint = shapeItems(animation.layers[0]).find((item: { ty: string }) => item.ty === "gf");
        assert.equal(paint.t, 1);
        assert.deepEqual(paint.s.k, [-2457.6000000000004, 0]);
        assert.deepEqual(paint.e.k, [2457.6000000000004, 0]);
        // Each shared boundary ends blue and restarts red at the same position.
        assert.equal(paint.g.p, 6);
        const stops = Array.from({ length: 6 }, (_, index) => paint.g.k.k.slice(index * 4, index * 4 + 4));
        assert.deepEqual(stops, [
            [0, 1, 0, 0],
            [1 / 3, 0, 0, 1],
            [1 / 3, 1, 0, 0],
            [2 / 3, 0, 0, 1],
            [2 / 3, 1, 0, 0],
            [1, 0, 0, 1],
        ]);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("production export_lottie JSFL normalizes numeric gradient colors", async () => {
    const { result, error } = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: { colorArray: [0xff0000, 0x0000ff] },
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^S\|0\|0\|Shapes\|gf,1,#FF0000;#0000FF,0;255,/m);
    assert.deepEqual(stageLayerNames(result), ["Rectangle"]);
});

test("production export_lottie JSFL diagnoses an interior contour with a missing fill object", async () => {
    const { result, error } = await runExportLottieJsfl({ missingContourFill: true });
    assert.equal(error, undefined);
    assert.match(String(result), /^D\|0\|Shapes\|non-solid-fill\|$/m);
    assert.deepEqual(stageLayerNames(result), []);
});

test("production export_lottie JSFL diagnoses gradient variants Lottie cannot express", async () => {
    const variants: { name: string; overrides: Record<string, unknown> }[] = [
        { name: "radial repeat", overrides: { style: "radialGradient", overflow: "Repeat" } },
        { name: "reflected radial", overrides: { style: "radialGradient", overflow: "Reflect" } },
        { name: "unknown overflow", overrides: { overflow: "Unknown" } },
        { name: "reflected alpha", overrides: { overflow: "Reflect", colorArray: ["#FF00007F", "#0000FF"] } },
        { name: "repeated end alpha", overrides: { overflow: "Repeat", colorArray: ["#FF0000", "#0000FF7F"] } },
        { name: "repeated partial start", overrides: { overflow: "Repeat", posArray: [5, 255] } },
        { name: "reflected partial stops", overrides: { overflow: "Reflect", posArray: [0, 200] } },
        {
            name: "reflected three-stop alpha",
            overrides: {
                overflow: "Reflect",
                colorArray: ["#FF0000", "#00FF007F", "#0000FF"],
                posArray: [0, 128, 255],
            },
        },
        {
            name: "reflected three-stop intermediate at the start",
            overrides: { overflow: "Reflect", colorArray: ["#FF0000", "#00FF00", "#0000FF"], posArray: [0, 0, 255] },
        },
        {
            name: "reflected three-stop intermediate at the end",
            overrides: {
                overflow: "Reflect",
                colorArray: ["#FF0000", "#00FF00", "#0000FF"],
                posArray: [0, 255, 255],
            },
        },
        {
            name: "reflected four stops",
            overrides: {
                overflow: "Reflect",
                colorArray: ["#FF0000", "#00FF00", "#0000FF", "#FFFFFF"],
                posArray: [0, 85, 170, 255],
            },
        },
        {
            name: "repeated three stops",
            overrides: { overflow: "Repeat", colorArray: ["#FF0000", "#00FF00", "#0000FF"], posArray: [0, 255, 255] },
        },
        { name: "radial focus", overrides: { style: "radialGradient", focalPoint: 50 } },
        { name: "linear RGB", overrides: { linearRGB: true } },
        { name: "sheared matrix", overrides: { matrix: { a: 1, b: 0, c: 0.3, d: 1, tx: 0, ty: 0 } } },
        { name: "mirrored matrix", overrides: { matrix: { a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } } },
        // The shear bound is 1e-3 relative, shared with properties.ts.
        { name: "shear just outside", overrides: { matrix: { a: 1, b: 0, c: 0.002, d: 1, tx: 0, ty: 0 } } },
        { name: "bitmap-like color", overrides: { colorArray: [0x80ff0000, 0x0000ff] } },
        { name: "invalid color text", overrides: { colorArray: ["invalid", "#0000FF"] } },
        { name: "missing matrix", overrides: { matrix: null } },
        { name: "non-finite matrix", overrides: { matrix: { a: 1, b: 0, c: 0, d: 1, tx: NaN, ty: 0 } } },
        {
            name: "overflowed determinant",
            overrides: { matrix: { a: 1e308, b: 1e308, c: 1e308, d: 1e308, tx: 0, ty: 0 } },
        },
        { name: "underflowed x scale", overrides: { matrix: { a: 1e-200, b: 0, c: 0, d: 1e200, tx: 0, ty: 0 } } },
        { name: "underflowed y scale", overrides: { matrix: { a: 1e200, b: 0, c: 0, d: 1e-200, tx: 0, ty: 0 } } },
        { name: "missing positions", overrides: { posArray: null } },
        { name: "missing colors", overrides: { colorArray: null } },
        { name: "empty stops", overrides: { colorArray: [], posArray: [] } },
        { name: "mismatched stops", overrides: { posArray: [0] } },
        { name: "negative stop", overrides: { posArray: [-1, 255] } },
        { name: "stop above 255", overrides: { posArray: [0, 256] } },
        { name: "decreasing stops", overrides: { posArray: [200, 100] } },
        { name: "one stop", overrides: { colorArray: ["#FF0000"], posArray: [0] } },
        { name: "sixteen stops", overrides: { colorArray: Array(16).fill("#FF0000"), posArray: Array(16).fill(0) } },
    ];
    for (const { name, overrides } of variants) {
        const { result, error } = await runExportLottieJsfl({ gradientFill: true, gradientFillOverrides: overrides });
        assert.equal(error, undefined, name);
        assert.match(String(result), /^D\|0\|Shapes\|non-solid-fill\|$/m, name);
        assert.doesNotMatch(String(result), /^S\|/m, name);
        assert.deepEqual(stageLayerNames(result), [], name);
    }

    const curvedReflect = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: { overflow: "Reflect" },
        edgeOverrides: Array.from({ length: 4 }, () => ({ isLine: 0, control: [40, 50] as [number, number] })),
    });
    assert.equal(curvedReflect.error, undefined);
    assert.match(String(curvedReflect.result), /^D\|0\|Shapes\|non-solid-fill\|$/m);
    assert.deepEqual(stageLayerNames(curvedReflect.result), []);

    const curvedRepeat = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: { overflow: "Repeat" },
        edgeOverrides: Array.from({ length: 4 }, () => ({ isLine: 0, control: [40, 50] as [number, number] })),
    });
    assert.equal(curvedRepeat.error, undefined);
    assert.match(String(curvedRepeat.result), /^D\|0\|Shapes\|non-solid-fill\|$/m);
    assert.deepEqual(stageLayerNames(curvedRepeat.result), []);

    const nearShear = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: { matrix: { a: 1, b: 0, c: 0.0005, d: 1, tx: 0, ty: 0 } },
    });
    assert.equal(nearShear.error, undefined);
    assert.match(String(nearShear.result), /^S\|0\|0\|Shapes\|gf,1,/m);
    assert.doesNotMatch(String(nearShear.result), /^D\|/m);
    assert.deepEqual(stageLayerNames(nearShear.result), ["Rectangle"]);

    const maxStops = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: { colorArray: Array(15).fill("#FF0000"), posArray: Array(15).fill(0) },
    });
    assert.equal(maxStops.error, undefined);
    assert.deepEqual(stageLayerNames(maxStops.result), ["Rectangle"]);
});

test("production export_lottie JSFL slices a rotated three-stop Reflect rectangle", async () => {
    const scale = 0.06103515625;
    const angle = Math.PI / 6;
    const matrix = {
        a: scale * Math.cos(angle),
        b: scale * Math.sin(angle),
        c: -scale * Math.sin(angle),
        d: scale * Math.cos(angle),
        tx: 120,
        ty: 70,
    };
    const rotatedMatrix = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: {
            overflow: "Reflect",
            colorArray: ["#FF0000", "#00FF00", "#0000FF"],
            posArray: [0, 128, 255],
            matrix,
        },
    });
    assert.equal(rotatedMatrix.error, undefined);
    assert.doesNotMatch(String(rotatedMatrix.result), /^D\|0\|Shapes\|non-solid-fill\|$/m);
    assert.equal(stageLayerNames(rotatedMatrix.result).length, 1);
});

test("production export_lottie JSFL diagnoses a non-finite clipped polygon", async () => {
    const { result, error } = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: {
            overflow: "Reflect",
            colorArray: ["#FF0000", "#00FF00", "#0000FF"],
            posArray: [0, 128, 255],
            matrix: { a: 1, b: 1e-144, c: -3e-306, d: 3e-162, tx: -1000, ty: 0 },
        },
        shapePoints: [
            [0, -3e146],
            [100, -3e146],
            [100, 3e146],
            [0, 3e146],
        ],
        parentFrameCount: 1,
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^S\|0\|0\|Shapes\|gf,1,/m);
    assert.deepEqual(stageLayerNames(result), []);
    assert.deepEqual(convert(String(result)).diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
});

test("production export_lottie JSFL diagnoses a non-finite gradient-local inverse", async () => {
    const matrix = { a: 1, b: 0, c: 0, d: 3e-162, tx: 0, ty: -1e147 };
    const shapePoints: [number, number][] = [
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
    ];
    for (const overflow of ["Extend", "Reflect", "Repeat"]) {
        const { result, error } = await runExportLottieJsfl({
            gradientFill: true,
            gradientFillOverrides: {
                overflow,
                colorArray: ["#FF0000", "#0000FF"],
                posArray: [0, 255],
                matrix,
            },
            shapePoints,
            parentFrameCount: 1,
        });
        assert.equal(error, undefined, overflow);
        assert.match(String(result), /^S\|0\|0\|Shapes\|gf,1,/m, overflow);
        assert.deepEqual(stageLayerNames(result), [], overflow);
        assert.deepEqual(
            convert(String(result)).diagnostics,
            [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }],
            overflow,
        );
    }
});

test("production export_lottie JSFL keeps a 1e-6 gradient scale that passes its relative check", async () => {
    const { result, error } = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: {
            overflow: "Reflect",
            colorArray: ["#FF0000", "#00FF00", "#0000FF"],
            posArray: [0, 128, 255],
            matrix: { a: 1e-6, b: 0, c: 0, d: 1e-6, tx: 0, ty: 0 },
        },
        shapePoints: [
            [-0.00005, 0],
            [0.00005, 0],
            [0.00005, 0.0001],
            [-0.00005, 0.0001],
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^S\|0\|0\|Shapes\|gf,1,/m);
    assert.equal(stageLayerNames(result).length, 1);
});

test("production export_lottie JSFL rejects a self-intersecting three-stop Reflect contour", async () => {
    const bowtie: [number, number][] = [
        [10, 10],
        [70, 70],
        [70, 10],
        [10, 70],
    ];
    const { result, error } = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: {
            overflow: "Reflect",
            colorArray: ["#FF0000", "#00FF00", "#0000FF"],
            posArray: [0, 128, 255],
        },
        shapePoints: bowtie,
    });
    assert.equal(error, undefined);
    assert.deepEqual(stageLayerNames(result), []);
    assert.deepEqual(convert(String(result)).diagnostics, [
        { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 2, layer: "Shapes", kind: "non-solid-fill" },
    ]);
});

test("production export_lottie JSFL slices a three-stop Reflect symbol definition", async () => {
    const scale = 0.06103515625;
    const angle = Math.PI / 6;
    const matrix = {
        a: scale * Math.cos(angle),
        b: scale * Math.sin(angle),
        c: -scale * Math.sin(angle),
        d: scale * Math.cos(angle),
        tx: 120,
        ty: 70,
    };
    const { result, error } = await runExportLottieJsfl({
        symbols: [
            {
                name: "Sym",
                contents: [["shape"]],
                gradientContent: true,
                innerGradientOverflow: "Reflect",
                innerGradientColorArray: ["#FF0000", "#00FF00", "#0000FF"],
                innerGradientPosArray: [0, 128, 255],
                innerGradientMatrix: matrix,
                matrix: { a: 2, b: 0, c: 0, d: 2, tx: 50, ty: 100 },
            },
        ],
    });
    assert.equal(error, undefined);
    const root = await mkdtemp(join(tmpdir(), "lottie-reflect-symbol-"));
    try {
        const outputDir = join(root, "out");
        const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(result));
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.equal(animation.assets.length, 1);
        const groups = animation.assets[0].layers[0].shapes.filter(({ ty }: { ty: string }) => ty === "gr");
        assert.ok(groups.length > 0);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("production export_lottie JSFL diagnoses multiple gradients and a gradient with solid stroke", async () => {
    const multiple = await runExportLottieJsfl({ gradientFill: true, interiorGradientFill: true });
    assert.equal(multiple.error, undefined);
    assert.match(String(multiple.result), /^D\|0\|Shapes\|multiple-contours\|$/m);
    assert.deepEqual(stageLayerNames(multiple.result), []);

    const stroke = {
        style: "solid",
        color: "#FF0000",
        thickness: 3,
        capType: "round",
        joinType: "miter",
        miterLimit: 3,
    };
    const stroked = await runExportLottieJsfl({
        gradientFill: true,
        edgeOverrides: Array.from({ length: 4 }, () => ({ stroke })),
    });
    assert.equal(stroked.error, undefined);
    assert.match(String(stroked.result), /^D\|0\|Shapes\|non-solid-fill\|$/m);
    assert.deepEqual(stageLayerNames(stroked.result), []);
});

test("production export_lottie JSFL omits a gradient mixed with an unsupported interior fill", async () => {
    const { result, error } = await runExportLottieJsfl({ gradientFill: true, interiorBitmapFill: true });
    assert.equal(error, undefined);
    assert.match(String(result), /^D\|0\|Shapes\|non-solid-fill\|$/m);
    assert.match(String(result), /^D\|1\|Shapes\|non-solid-fill\|$/m);
    assert.doesNotMatch(String(result), /^S\|/m);
    assert.deepEqual(stageLayerNames(result), []);
});

test("production export_lottie JSFL keeps a solid contour and diagnoses an ignored gradient fill", async () => {
    const mixed = await runExportLottieJsfl({ interiorGradientFill: true });
    assert.equal(mixed.error, undefined);
    assert.match(String(mixed.result), /S\|0\|0\|Shapes\|#123456\|1\|/);
    assert.match(String(mixed.result), /D\|0\|Shapes\|non-solid-fill/);

    const root = await mkdtemp(join(tmpdir(), "lottie-gradient-diag-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(mixed.result));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, [
            { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
            { frame: 2, layer: "Shapes", kind: "non-solid-fill" },
        ]);
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.ok(shapeItems(animation.layers[0]).some(({ ty }: { ty: string }) => ty === "fl"));
    } finally {
        await rm(root, { recursive: true, force: true });
    }

    const solidOnly = await runExportLottieJsfl({});
    assert.equal(solidOnly.error, undefined);
    assert.doesNotMatch(String(solidOnly.result), /non-solid-fill/);

    // A hole beside the gradient keeps the same topology diagnostic as a solid fill.
    const holed = await runExportLottieJsfl({ interiorNoFill: true, interiorGradientFill: true });
    assert.equal(holed.error, undefined);
    assert.match(String(holed.result), /D\|0\|Shapes\|hole/);
    assert.doesNotMatch(String(holed.result), /non-solid-fill/);

    // Two supported solids skip the shape with an existing kind instead; the omission is reported.
    const duplicated = await runExportLottieJsfl({ duplicateSolid: true, interiorGradientFill: true });
    assert.equal(duplicated.error, undefined);
    assert.match(String(duplicated.result), /D\|0\|Shapes\|multiple-contours/);
    assert.doesNotMatch(String(duplicated.result), /non-solid-fill/);

    // A noFill interior contour beside a lone gradient is a hole, not a dropped fill.
    const noFillAndGradient = await runExportLottieJsfl({ interiorNoFill: true, gradientFill: true });
    assert.equal(noFillAndGradient.error, undefined);
    assert.match(String(noFillAndGradient.result), /D\|0\|Shapes\|hole/);
    assert.doesNotMatch(String(noFillAndGradient.result), /non-solid-fill/);
    assert.doesNotMatch(String(noFillAndGradient.result), /^S\|/m);

    // The curved return path carries the same diagnostic as a straight rectangle.
    const curvedMixed = await runExportLottieJsfl({
        interiorGradientFill: true,
        edgeOverrides: Array.from({ length: 4 }, () => ({
            isLine: 0,
            control: [40, 50] as [number, number],
        })),
    });
    assert.equal(curvedMixed.error, undefined);
    assert.match(String(curvedMixed.result), /^S\|0\|0\|Shapes\|#123456\|1\|/m);
    assert.match(String(curvedMixed.result), /^D\|0\|Shapes\|non-solid-fill\|$/m);
});

test("production export_lottie JSFL keeps a solid contour and diagnoses an ignored bitmap fill", async () => {
    const mixed = await runExportLottieJsfl({ interiorBitmapFill: true });
    assert.equal(mixed.error, undefined);
    assert.match(String(mixed.result), /^S\|0\|0\|Shapes\|#123456\|1\|10,20;70,20;70,80;10,80\|\|\|\|\|\|0$/m);
    assert.match(String(mixed.result), /^D\|0\|Shapes\|non-solid-fill\|$/m);
    assert.doesNotMatch(String(mixed.result), /^D\|0\|Shapes\|(?:hole|multiple-contours)/m);
});

test("production export_lottie JSFL exports a supported stroke beside an ignored gradient fill", async () => {
    const stroke = {
        style: "solid",
        color: "#FF0000",
        thickness: 4,
        capType: "square",
        joinType: "miter",
        miterLimit: 3,
    };
    const { result, error } = await runExportLottieJsfl({
        interiorGradientFill: true,
        edgeOverrides: Array.from({ length: 4 }, () => ({ stroke })),
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^S\|0\|0\|Shapes\|#123456\|1\|[^|]+\|#ff0000\|4\|square\|miter\|3\|0$/m);
    assert.match(String(result), /^D\|0\|Shapes\|non-solid-fill\|$/m);
    assert.doesNotMatch(String(result), /^D\|0\|Shapes\|(?:hole|multiple-contours|non-solid-stroke)/m);
});

test("production export_lottie JSFL writes per-stop alpha and radial gradient geometry", async () => {
    const alpha = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: { colorArray: ["#FF00007F", "#0000FF00"] },
    });
    assert.equal(alpha.error, undefined);
    assert.match(String(alpha.result), /^S\|0\|0\|Shapes\|gf,1,#FF00007F;#0000FF00,0;255,/m);

    const root = await mkdtemp(join(tmpdir(), "lottie-gradient-alpha-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(alpha.result));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const paint = shapeItems(animation.layers[0]).find((item: { ty: string }) => item.ty === "gf");
        // Two color stops (4 values each) followed by two opacity stops (2 values each).
        assert.equal(paint.g.p, 2);
        assert.equal(paint.g.k.k.length, 12);
        assert.deepEqual(paint.g.k.k.slice(0, 8), [0, 1, 0, 0, 1, 0, 0, 1]);
        assert.deepEqual(paint.g.k.k.slice(8, 10), [0, 127 / 255]);
        assert.deepEqual(paint.g.k.k.slice(10, 12), [1, 0]);
    } finally {
        await rm(root, { recursive: true, force: true });
    }

    const radial = await runExportLottieJsfl({
        gradientFill: true,
        gradientFillOverrides: { style: "radialGradient" },
    });
    assert.equal(radial.error, undefined);
    assert.match(String(radial.result), /^S\|0\|0\|Shapes\|gf,2,/m);
    const radialRoot = await mkdtemp(join(tmpdir(), "lottie-gradient-radial-"));
    const radialDir = join(radialRoot, "out");
    const radialCalled = await callExportLottie("/tmp/movie.fla", { outputDir: radialDir }, String(radial.result));
    try {
        assert.equal(radialCalled.result.isError, undefined, JSON.stringify(radialCalled.result));
        const animation = JSON.parse(await readFile(join(radialDir, "movie.json"), "utf8"));
        const paint = shapeItems(animation.layers[0]).find((item: { ty: string }) => item.ty === "gf");
        assert.equal(paint.t, 2);
        assert.deepEqual(paint.s, { a: 0, k: [0, 0] });
        assert.deepEqual(paint.e, { a: 0, k: [819.2, 0] });
    } finally {
        await rm(radialRoot, { recursive: true, force: true });
    }
});

test("production export_lottie JSFL diagnoses a gradient stroke instead of its solid fallback", async () => {
    const gradientStroke = {
        style: "solid",
        color: "#000000",
        thickness: 6,
        capType: "none",
        joinType: "miter",
        miterLimit: 3,
        // Real Animate 2027 keeps `style` at "solid" and carries the gradient paint in shapeFill.
        shapeFill: {
            style: "linearGradient",
            colorArray: ["#FF0000", "#0000FF"],
            posArray: [0, 255],
            matrix: { a: 0.25, b: 0, c: 0, d: 0.25, tx: 120, ty: 350 },
            overflow: "Extend",
            linearRGB: false,
            focalPoint: 0,
        },
    };
    const gradient = await runExportLottieJsfl({
        noFill: true,
        edgeOverrides: Array.from({ length: 4 }, () => ({ stroke: gradientStroke })),
    });
    assert.equal(gradient.error, undefined);
    assert.match(String(gradient.result), /^D\|0\|Shapes\|non-solid-stroke\|$/m);
    assert.doesNotMatch(String(gradient.result), /^S\|/m);
    // convert reads the same rows: the omission stays visible and no stroke is guessed.
    assert.deepEqual(stageLayerNames(gradient.result), []);

    const root = await mkdtemp(join(tmpdir(), "lottie-gradient-stroke-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie("/tmp/movie.fla", { outputDir }, String(gradient.result));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, [
            { frame: 1, layer: "Shapes", kind: "non-solid-stroke" },
            { frame: 2, layer: "Shapes", kind: "non-solid-stroke" },
        ]);
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        assert.deepEqual(animation.layers, []);
    } finally {
        await rm(root, { recursive: true, force: true });
    }

    // A solid stroke's shapeFill reads "solid" and must keep exporting unchanged.
    const solid = await runExportLottieJsfl({
        noFill: true,
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: { ...gradientStroke, shapeFill: { style: "solid", color: "#000000" } },
        })),
    });
    assert.equal(solid.error, undefined);
    assert.match(String(solid.result), /^S\|0\|0\|Shapes\|\|1\|[^|]+\|#000000\|6\|none\|miter\|3\|0$/m);
});

test("production export_lottie JSFL keeps stage raw-shape coordinates when the element has a matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        stageShapeMatrix: { a: 1, b: 0, c: 0, d: 1, tx: 100, ty: 100 },
    });
    assert.equal(error, undefined);
    assert.match(String(result), /S\|0\|0\|Shapes\|#123456\|1\|10,20;70,20;70,80;10,80/);
});
