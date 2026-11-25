import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie } from "./payload.js";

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
        assert.ok(animation.layers[0].shapes.some(({ ty }: { ty: string }) => ty === "fl"));
    } finally {
        await rm(root, { recursive: true, force: true });
    }

    const gradientOnly = await runExportLottieJsfl({ gradientFill: true });
    assert.equal(gradientOnly.error, undefined);
    assert.match(String(gradientOnly.result), /D\|0\|Shapes\|non-solid-fill/);
    assert.doesNotMatch(String(gradientOnly.result), /^S\|/m);

    const solidOnly = await runExportLottieJsfl({});
    assert.equal(solidOnly.error, undefined);
    assert.doesNotMatch(String(solidOnly.result), /non-solid-fill/);

    const holed = await runExportLottieJsfl({ interiorNoFill: true, interiorGradientFill: true });
    assert.equal(holed.error, undefined);
    assert.match(String(holed.result), /D\|0\|Shapes\|hole/);
    assert.doesNotMatch(String(holed.result), /non-solid-fill/);

    // Two supported solids skip the shape with an existing kind instead; the omission is reported.
    const duplicated = await runExportLottieJsfl({ duplicateSolid: true, interiorGradientFill: true });
    assert.equal(duplicated.error, undefined);
    assert.match(String(duplicated.result), /D\|0\|Shapes\|multiple-contours/);
    assert.doesNotMatch(String(duplicated.result), /non-solid-fill/);

    // A noFill interior contour beside a gradient drops both; the skip path must still report it.
    const noFillAndGradient = await runExportLottieJsfl({ interiorNoFill: true, gradientFill: true });
    assert.equal(noFillAndGradient.error, undefined);
    assert.match(String(noFillAndGradient.result), /D\|0\|Shapes\|non-solid-fill/);
    assert.doesNotMatch(String(noFillAndGradient.result), /Shapes\|hole/);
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
