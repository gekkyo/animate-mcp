import assert from "node:assert/strict";
import { test } from "node:test";
import { runExportLottieJsfl } from "./harness.js";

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
