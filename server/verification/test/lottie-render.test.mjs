import assert from "node:assert/strict";
import { test } from "node:test";
import { PNG } from "pngjs";
import { compareLottieFrames, toolHandler } from "../smoke/lib/smoke-lib.mjs";

/** Creates a filled grayscale rectangle on a transparent or white PNG.
 * @param x Left coordinate.
 * @param opaque Whether the background is opaque white.
 * @param color Foreground grayscale value.
 * @returns PNG fixture.
 */
function rectanglePng(x, opaque = false, color = 0) {
    const png = new PNG({ width: 16, height: 16 });
    for (let y = 0; y < png.height; y++) {
        for (let px = 0; px < png.width; px++) {
            const offset = (y * png.width + px) * 4;
            const inside = px >= x && px < x + 5 && y >= 4 && y < 9;
            const value = inside ? color : 255;
            png.data[offset] = value;
            png.data[offset + 1] = value;
            png.data[offset + 2] = value;
            png.data[offset + 3] = inside || opaque ? 255 : 0;
        }
    }
    return png;
}

test("Lottie frame comparison composites transparent references over white", () => {
    const result = compareLottieFrames(rectanglePng(4), rectanglePng(4, true));
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.metrics.expectedBounds, { left: 4, top: 4, right: 8, bottom: 8 });
    assert.equal(result.difference.width, 16);
});

test("Lottie frame comparison allows one-pixel contours and rejects larger shifts or wrong interiors", () => {
    assert.deepEqual(compareLottieFrames(rectanglePng(4), rectanglePng(5)).errors, []);
    assert.ok(compareLottieFrames(rectanglePng(4), rectanglePng(7)).errors.some((error) => error.includes("bounds")));
    assert.ok(
        compareLottieFrames(rectanglePng(4), rectanglePng(4, false, 20)).errors.some((error) =>
            error.includes("Interior RGB"),
        ),
    );
});

test("smoke export_lottie calls are dispatched through the execute_write entrance", async () => {
    const { registerExportLottie } = await import("../../dist/tools/lottie/export-lottie.js");
    const calls = [];
    const handler = toolHandler(registerExportLottie, undefined, async (entrance, args) => {
        calls.push({ entrance, args });
        return { structuredContent: {} };
    });
    await handler({ outputDir: "/tmp/out" });
    assert.deepEqual(calls, [
        { entrance: "execute_write", args: { name: "export_lottie", arguments: { outputDir: "/tmp/out" } } },
    ]);
});

/** Creates a white PNG with one solid colored rectangle.
 * @param x Left coordinate of a 10x10 rectangle.
 * @param color Three channel values for the rectangle.
 * @returns PNG fixture.
 */
function coloredRectPng(x, color) {
    const png = new PNG({ width: 40, height: 20 });
    for (let y = 0; y < png.height; y++) {
        for (let px = 0; px < png.width; px++) {
            const offset = (y * png.width + px) * 4;
            const inside = px >= x && px < x + 10 && y >= 5 && y < 15;
            png.data[offset] = inside ? color[0] : 255;
            png.data[offset + 1] = inside ? color[1] : 255;
            png.data[offset + 2] = inside ? color[2] : 255;
            png.data[offset + 3] = 255;
        }
    }
    return png;
}

test("MovieClip band measurement counts red, green and blue ink and follows a moved rectangle", async () => {
    const { measureBand } = await import("../smoke/lib/lottie/movieclip/assertions.mjs");
    for (const color of [
        [255, 0, 0],
        [0, 170, 0],
        [0, 0, 255],
    ]) {
        const measurement = measureBand(coloredRectPng(10, color), 5, 15);
        assert.ok(Math.abs(measurement.area - 100) < 1, `area for ${color.join(",")}: ${measurement.area}`);
        assert.ok(Math.abs(measurement.cx - 15) < 0.2, `centroid for ${color.join(",")}: ${measurement.cx}`);
    }
    assert.ok(
        measureBand(coloredRectPng(20, [255, 0, 0]), 5, 15).cx >
            measureBand(coloredRectPng(10, [255, 0, 0]), 5, 15).cx + 5,
    );
});
