import assert from "node:assert/strict";
import { test } from "node:test";
import { PNG } from "pngjs";
import { assertMotionBoundsFixtureState, assertTweenDocumentUnchanged } from "../smoke/lib/lottie/tween/assertions.mjs";
import { compareLottieFrames, toolHandler } from "../smoke/lib/smoke-lib.mjs";

test("tween smoke requires the export to leave the original document unmodified", async () => {
    const clean = "file:///movie.fla\tfalse\t1\t0\ttrue\t0\t10\tL0|";
    await assertTweenDocumentUnchanged(async () => clean, "file:///movie.fla", clean);
    await assert.rejects(
        assertTweenDocumentUnchanged(
            async () => "file:///movie.fla\ttrue\t1\t0\ttrue\t0\t10\tL0|",
            "file:///movie.fla",
            clean,
        ),
        /isModified/,
    );
    await assert.rejects(
        assertTweenDocumentUnchanged(
            async () => "file:///movie.fla\tfalse\t2\t0\ttrue\t0\t10\tL0|",
            "file:///movie.fla",
            clean,
        ),
        /open document count/,
    );
    await assert.rejects(
        assertTweenDocumentUnchanged(
            async () => "file:///movie.fla\tfalse\t1\t5\ttrue\t0\t10\tL0|",
            "file:///movie.fla",
            clean,
        ),
        /current frame/,
    );
    await assert.rejects(
        assertTweenDocumentUnchanged(
            async () => "file:///movie.fla\tfalse\t1\t0\ttrue\t1\t10\tL0|",
            "file:///movie.fla",
            clean,
        ),
        /current layer/,
    );
    // A single toggled lock digit fails the invariant even when everything else matches.
    await assert.rejects(
        assertTweenDocumentUnchanged(
            async () => "file:///movie.fla\tfalse\t1\t0\ttrue\t0\t01\tL0|",
            "file:///movie.fla",
            clean,
        ),
        /layer locks/,
    );
    await assert.rejects(
        assertTweenDocumentUnchanged(
            async () => "file:///movie.fla\tfalse\t1\t0\ttrue\t0\t10\tL1|0:0:0:instance::",
            "file:///movie.fla",
            clean,
        ),
        /selection/,
    );
});

test("tween smoke identifies a stage selection by slot and readable properties", async () => {
    const hero = { elementType: "instance", name: "Hero", libraryItem: { name: "HeroItem" } };
    const timeline = {
        layers: [
            { locked: false, frames: [{ elements: [hero] }] },
            { locked: true, frames: [{ elements: [] }] },
        ],
        currentFrame: 0,
        currentLayer: 0,
    };
    const doc = {
        pathURI: "file:///movie.fla",
        isModified: () => false,
        getTimeline: () => timeline,
        selection: [hero],
    };
    const fl = { getDocumentDOM: () => doc, documents: [{}, {}] };
    let code;
    // A probe call captures the generated reader; its own result is not a valid state, so it fails.
    await assert.rejects(
        assertTweenDocumentUnchanged(
            async (source) => {
                code = source;
                return "x";
            },
            "file:///movie.fla",
            "x",
        ),
        /isModified/,
    );
    /**
     * Evaluates the generated state reader against the fake document.
     * @returns Tab-delimited document state.
     */
    const readState = () => String(new Function("fl", `return ${code}`)(fl));
    const selected = readState();
    // The slot plus the readable properties identify the element across the two Runs.
    assert.match(selected, /\t01\tL1\|0:0:0:instance:HeroItem:Hero$/);
    await assertTweenDocumentUnchanged(async () => readState(), "file:///movie.fla", selected);
    doc.selection = [];
    await assert.rejects(
        assertTweenDocumentUnchanged(async () => readState(), "file:///movie.fla", selected),
        /selection/,
    );
    // An element outside the stage timeline is reported, not silently accepted as identified.
    doc.selection = [{ elementType: "shape", name: "Outside" }];
    const outside = readState();
    assert.match(outside, /\tP1\|U:shape::Outside$/);
    await assert.rejects(
        assertTweenDocumentUnchanged(async () => readState(), "file:///movie.fla", outside),
        /could not locate/,
    );
    // An unreadable lock must fail the state read instead of reading as unlocked.
    doc.selection = [hero];
    timeline.layers[1].locked = undefined;
    await assert.rejects(
        assertTweenDocumentUnchanged(async () => readState(), "file:///movie.fla", selected),
        /did not report layer 1 locked/,
    );
    timeline.layers[1].locked = true;
});

test("tween smoke requires the bounds fixture to supply a selection and a locked layer", () => {
    const state = "file:///movie.fla\tfalse\t1\t0\ttrue\t0\t01\tL1|0:0:0:instance:HeroItem:Hero";
    assert.doesNotThrow(() => assertMotionBoundsFixtureState(state));
    assert.throws(() => assertMotionBoundsFixtureState("file:///movie.fla\tfalse\t1\t0\ttrue\t0\t01\tL0|"), /selected/);
    assert.throws(
        () =>
            assertMotionBoundsFixtureState(
                "file:///movie.fla\tfalse\t1\t0\ttrue\t0\t00\tL1|0:0:0:instance:HeroItem:Hero",
            ),
        /locked/,
    );
});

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
