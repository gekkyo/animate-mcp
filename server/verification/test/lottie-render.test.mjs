import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PNG } from "pngjs";
import { HEIGHT, WIDTH } from "../smoke/lib/lottie/render/fixtures.mjs";
import {
    assertHoistedMovieClipMaskJson,
    assertHoistedMovieClipMaskReadback,
    assertInstanceMaskFramePng,
    assertInstanceMaskJson,
    assertInstanceMaskReadback,
    assertInstanceMultiContourMaskJson,
    assertInstanceMultiContourMaskReadback,
    assertMaskPixelsPng,
    assertMaskReadback,
    assertMovieClipMaskJson,
    assertMovieClipMaskReadback,
    assertMovingContentMaskJson,
    assertMovingContentMaskReadback,
    assertMultiContourMaskJson,
    assertMultiContourMaskReadback,
    assertMultipleMaskJson,
    assertMultipleMaskReadback,
    assertShapeTweenMaskJson,
    assertShapeTweenMaskPng,
    assertShapeTweenMaskReadback,
    assertStageMotionMaskJson,
    assertStageMotionMaskReadback,
    assertSymbolInstanceMaskJson,
    assertSymbolInstanceMaskReadback,
    assertSymbolInternalMaskJson,
    assertSymbolInternalMaskReadback,
    assertSymbolTweenMaskJson,
    assertSymbolTweenMaskReadback,
    assertTweenMovementMatchesReadback,
    buildHoistedMovieClipMaskFixtureCode,
    buildInstanceMaskFixtureCode,
    buildInstanceMultiContourMaskFixtureCode,
    buildMovieClipMaskFixtureCode,
    buildMovingMaskFixtureCode,
    buildMultiContourMaskFixtureCode,
    buildMultipleMaskFixtureCode,
    buildShapeTweenMaskFixtureCode,
    buildStageMotionMaskFixtureCode,
    buildStaticMaskFixtureCode,
    buildSymbolInstanceMaskFixtureCode,
    buildSymbolInternalMaskFixtureCode,
    buildSymbolTweenMaskFixtureCode,
    instanceMaskFixturePoses,
    MASK_INSTANCE_FRAMES,
    MASK_INSTANCE_MULTI_HOLE_RECT,
    MASK_INSTANCE_MULTI_MASKED_RECT,
    MASK_INSTANCE_MULTI_RECT_A,
    MASK_INSTANCE_MULTI_RECT_B,
    MASK_INSTANCE_MULTI_RING_RECT,
    MASK_INSTANCE_SYMBOL_RECT,
    MASK_INSTANCE_TURN_MASKED_RECT,
    MASK_MC_MASKED_RECT,
    MASK_MOVING_END_X,
    MASK_MOVING_FRAMES,
    MASK_MOVING_MASK_RECT,
    MASK_MOVING_START_X,
    MASK_MOVING_SYMBOL_RECT,
    MASK_MULTI_HOLE_RECT,
    MASK_MULTI_MASKED_RECT,
    MASK_MULTI_RECT_A,
    MASK_MULTI_RECT_B,
    MASK_MULTI_RING_RECT,
    MASK_MULTIPLE_FRAMES,
    MASK_MULTIPLE_STACK,
    MASK_RECT,
    MASK_SYMBOL_HOLE_RECT,
    MASK_SYMBOL_INSTANCE_MASKED_RECT,
    MASK_SYMBOL_MASKED_RECT,
    MASK_SYMBOL_RING_RECT,
    MASK_SYMBOL_TWEEN_CONTENT_RECT,
    MASK_SYMBOL_TWEEN_MASK_X,
    MASK_SYMBOL_TWEEN_MASKED_RECT,
    MASK_SYMBOL_TWEEN_SHAPE,
    MASK_TWEEN_END_POINTS,
    MASK_TWEEN_FRAMES,
    MASK_TWEEN_MASKED_RECT,
    MASK_TWEEN_PROBES,
    MASK_TWEEN_START_RECT,
    movieClipMaskPoses,
    movieClipMaskProbes,
    symbolInstanceMaskPoses,
    symbolTweenMaskPoses,
} from "../smoke/lib/lottie/render/sections-mask.mjs";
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

test("static mask fixture emits syntactically valid JSFL", async () => {
    for (const withTween of [false, true]) {
        const code = buildStaticMaskFixtureCode("file:///tmp/lottie-mask-smoke.fla", withTween);
        // The generated row reader must use character codes, not escapes the host template literal eats.
        assert.match(code, /String\.fromCharCode\(10\)/);
        if (withTween) {
            assert.match(code, /createMotionTween\(0, 1\)/, "the copy fixture authors its Classic tween");
            assert.match(code, /timeline\.currentFrame = tweenFrameIndex/, "each tween frame sets its playhead");
            assert.match(code, /instanceType !== "symbol"/, "the tween readback requires symbol instances");
            assert.match(code, /innerM\.a \* corners/, "shape matrix is composed before the instance matrix");
            assert.match(code, /m\.a \* localX/, "instance-matrix bounds become stage coordinates");
        }
        const directory = await mkdtemp(join(tmpdir(), "mask-jsfl-"));
        const scriptPath = join(directory, "fixture.js");
        await writeFile(scriptPath, code);
        try {
            const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
            assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
    }
});

test("static mask readback requires Animate's mask-parent relationship", () => {
    const readback = [
        "layer\t0\tmask_layer\tmask\t\t1\t1",
        "bounds\tmask_layer\t100\t100\t180\t180",
        "edges\tmask_layer\t4",
        "fill\tmask_layer\tsolid\t#00FF00",
        "layer\t1\tmasked_layer\tmasked\tmask_layer\t1\t1",
        "bounds\tmasked_layer\t60\t60\t240\t240",
        "edges\tmasked_layer\t4",
        "fill\tmasked_layer\tsolid\t#0000FF",
    ].join("\n");
    assert.doesNotThrow(() => assertMaskReadback(readback));
    const heldReadback = readback.replaceAll("\t1\t1", "\t1\t2");
    assert.doesNotThrow(() => assertMaskReadback(heldReadback, 2));
    assert.throws(() => assertMaskReadback(readback, 2), /mask layer holds every exported frame/);
    // A masked layer parented to nothing, or to another layer, is not this mask's target.
    assert.throws(
        () => assertMaskReadback(readback.replace("\tmasked\tmask_layer\t", "\tmasked\t\t")),
        /parentLayer\.name as mask_layer/,
    );
    assert.throws(
        () => assertMaskReadback(readback.replace("\tmasked\tmask_layer\t", "\tmasked\tother\t")),
        /parentLayer\.name as mask_layer/,
    );
});

/**
 * Writes one opaque RGB pixel into a decoded PNG.
 * @param png Target PNG.
 * @param x Pixel column.
 * @param y Pixel row.
 * @param rgb Channel values.
 */
function setOpaquePixel(png, x, y, rgb) {
    const offset = (png.width * y + x) * 4;
    png.data[offset] = rgb[0];
    png.data[offset + 1] = rgb[1];
    png.data[offset + 2] = rgb[2];
    png.data[offset + 3] = 255;
}

test("static mask pixel probe accepts a transparent canvas and rejects a blue leak", () => {
    // The published Canvas movie is transparent outside its content; the probe composites over white.
    const transparent = new PNG({ width: WIDTH, height: HEIGHT });
    setOpaquePixel(
        transparent,
        (MASK_RECT.left + MASK_RECT.right) / 2,
        (MASK_RECT.top + MASK_RECT.bottom) / 2,
        [0, 0, 255],
    );
    assert.doesNotThrow(() => assertMaskPixelsPng(transparent, "transparent published frame"));
    const leakInMasked = new PNG({ width: WIDTH, height: HEIGHT });
    setOpaquePixel(leakInMasked, 140, 140, [0, 0, 255]);
    setOpaquePixel(leakInMasked, 70, 70, [0, 0, 255]);
    assert.throws(() => assertMaskPixelsPng(leakInMasked, "masked leak"), /clips the masked shape at 70,70/);
    const leakOutside = new PNG({ width: WIDTH, height: HEIGHT });
    setOpaquePixel(leakOutside, 140, 140, [0, 0, 255]);
    setOpaquePixel(leakOutside, WIDTH - 10, HEIGHT - 10, [0, 0, 255]);
    assert.throws(() => assertMaskPixelsPng(leakOutside, "outside leak"), /clips the masked shape at 540,390/);
});

test("tween movement assertion compares export against fixture readback in stage coordinates", () => {
    const readback0 = { left: 30, top: 30, right: 60, bottom: 60 };
    const readback1 = { left: 50, top: 30, right: 80, bottom: 60 };
    const exported0 = { left: 30, top: 30, right: 60, bottom: 60 };
    assert.doesNotThrow(() => assertTweenMovementMatchesReadback(readback0, readback1, exported0, readback1));
    // The failed live run had a 40 px export against a 20 px expectation; a mismatch against the
    // actual readback must fail rather than be hidden.
    const exported40 = { left: 70, top: 30, right: 100, bottom: 60 };
    assert.throws(
        () => assertTweenMovementMatchesReadback(readback0, readback1, exported0, exported40),
        /exported tween x delta 40 matches fixture readback 20/,
    );
    // A constant offset keeps both deltas equal but shifts every absolute frame bound.
    const offset0 = { left: 75, top: 30, right: 105, bottom: 60 };
    const offset1 = { left: 95, top: 30, right: 125, bottom: 60 };
    assert.throws(
        () => assertTweenMovementMatchesReadback(readback0, readback1, offset0, offset1),
        /exported tween frame 0 left 75 matches fixture readback 30/,
    );
});

test("Shape-tween mask fixture emits syntactically valid JSFL", async () => {
    const code = buildShapeTweenMaskFixtureCode("file:///tmp/lottie-mask-shape-tween-smoke.fla");
    // The generated row reader must use character codes, not escapes the host template literal eats.
    assert.match(code, /String\.fromCharCode\(10\)/);
    assert.match(code, /frames\[0\]\.tweenType = "shape"/, "the fixture authors the Shape span");
    assert.match(code, /endPath\.makeShape\(false, true\)/, "the terminal keyframe is a filled end polygon");
    assert.match(code, /doc\.deleteSelection\(\)/, "the copied start rectangle is removed before the end shape");
    assert.match(code, /pushTweenRow\(0\)/);
    const directory = await mkdtemp(join(tmpdir(), "mask-shape-jsfl-"));
    const scriptPath = join(directory, "fixture.js");
    await writeFile(scriptPath, code);
    try {
        const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
        assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

/**
 * Builds the readback rows the live Shape-tween mask fixture returned (shape of
 * verification-runs/mask-shape-tween-probe-20261129T073420Z).
 * @returns Tab-delimited readback text.
 */
function shapeTweenMaskReadback() {
    return [
        "layer\t0\tmask_layer\tmask\t\t1\t12",
        "layer\t1\tmasked_layer\tmasked\tmask_layer\t1\t12",
        "mask-start\t100\t100\t260\t220\t4\tsolid\t#00FF00",
        "mask-end\t4\t2\t10\t150\t90\t420\t250",
        "tween\t0\t0\t11\tshape\t1\t1,0,0,1,0,0",
        "tween\t6\t0\t11\tshape\t1\t1,0,0,1,0,0",
        "tween\t11\t11\t1\tnone\t1\t1,0,0,1,0,0",
        "masked\t0\t60\t60\t470\t320\t4\tsolid\t#0000FF",
        "masked\t11\t60\t60\t470\t320\t4\tsolid\t#0000FF",
    ].join("\n");
}

test("Shape-tween mask readback requires the authored span, matrix and masked rectangle", () => {
    assert.doesNotThrow(() => assertShapeTweenMaskReadback(shapeTweenMaskReadback()));
    // A Classic tween, an unconverted terminal keyframe or a moved mask is not this fixture.
    assert.throws(
        () => assertShapeTweenMaskReadback(shapeTweenMaskReadback().replace("\t11\tshape\t1\t", "\t11\tmotion\t1\t")),
        /Shape tween/,
    );
    assert.throws(
        () => assertShapeTweenMaskReadback(shapeTweenMaskReadback().replace("\t11\t1\tnone\t", "\t10\t1\tnone\t")),
        /terminal keyframe starts on the last frame/,
    );
    // A translated mask would ride a non-identity matrix, so its raw contour is not stage-space.
    assert.throws(
        () =>
            assertShapeTweenMaskReadback(
                shapeTweenMaskReadback().replace("\t1\tnone\t1\t1,0,0,1,0,0", "\t1\tnone\t1\t1,0,0,1,20,0"),
            ),
        /identity matrix/,
    );
    assert.throws(
        () =>
            assertShapeTweenMaskReadback(
                shapeTweenMaskReadback().replace("\t100\t100\t260\t220\t", "\t100\t100\t160\t220\t"),
            ),
        /mask start bounds/,
    );
    assert.throws(
        () => assertShapeTweenMaskReadback(shapeTweenMaskReadback().replace("masked\t0\t60", "masked\t0\t70")),
        /masked bounds/,
    );
});

/**
 * Builds one padded straight path for the exported-mask assertion.
 * @param points Vertices.
 * @param count Padded vertex count.
 * @returns Lottie path value.
 */
function paddedPath(points, count) {
    const vertices = points.map((point) => [...point]);
    while (vertices.length < count) {
        vertices.push([...vertices.at(-1)]);
    }
    return { c: true, v: vertices, i: vertices.map(() => [0, 0]), o: vertices.map(() => [0, 0]) };
}

/**
 * Builds the exported animation shape the live Shape-tween mask writes.
 * @returns Lottie animation JSON.
 */
function animatedMaskAnimation() {
    const start = [
        [MASK_TWEEN_START_RECT.left, MASK_TWEEN_START_RECT.bottom],
        [MASK_TWEEN_START_RECT.right, MASK_TWEEN_START_RECT.bottom],
        [MASK_TWEEN_START_RECT.right, MASK_TWEEN_START_RECT.top],
        [MASK_TWEEN_START_RECT.left, MASK_TWEEN_START_RECT.top],
    ];
    const middle = MASK_TWEEN_END_POINTS.map(([x, y]) => [x - 30, y - 20]);
    const keys = Array.from({ length: MASK_TWEEN_FRAMES }, (_, frame) => {
        let points = middle;
        if (frame === 0) {
            points = start;
        } else if (frame === MASK_TWEEN_FRAMES - 1) {
            points = MASK_TWEEN_END_POINTS;
        }
        return { t: frame, s: [paddedPath(points, 6)], h: 1 };
    });
    keys.push({ t: MASK_TWEEN_FRAMES, s: [paddedPath(MASK_TWEEN_END_POINTS, 6)] });
    return {
        w: WIDTH,
        h: HEIGHT,
        layers: [
            {
                ty: 4,
                hasMask: true,
                masksProperties: [
                    {
                        inv: false,
                        mode: "a",
                        pt: { a: 1, k: keys },
                        o: { a: 0, k: 100 },
                        x: { a: 0, k: 0 },
                        nm: "Mask",
                    },
                ],
                shapes: [
                    {
                        ty: "sh",
                        ks: {
                            a: 0,
                            k: paddedPath(
                                [
                                    [MASK_TWEEN_MASKED_RECT.left, MASK_TWEEN_MASKED_RECT.top],
                                    [MASK_TWEEN_MASKED_RECT.right, MASK_TWEEN_MASKED_RECT.top],
                                    [MASK_TWEEN_MASKED_RECT.right, MASK_TWEEN_MASKED_RECT.bottom],
                                    [MASK_TWEEN_MASKED_RECT.left, MASK_TWEEN_MASKED_RECT.bottom],
                                ],
                                4,
                            ),
                        },
                    },
                ],
            },
        ],
    };
}

test("Shape-tween mask export assertion requires padded hold keys and authored hulls", () => {
    const animation = animatedMaskAnimation();
    const measured = assertShapeTweenMaskJson(animation);
    assert.deepEqual(measured.vertexCounts, Array(MASK_TWEEN_FRAMES + 1).fill(6));
    const property = animation.layers[0].masksProperties[0];
    // An unpadded shorter key renders truncated in lottie-web, so the assertion must reject it.
    property.pt.k[5].s = [paddedPath([[150, 170]], 5)];
    assert.throws(() => assertShapeTweenMaskJson(animation), /shares one vertex count/);
    // A key that interpolates instead of holding would drift off Animate's per-frame contour.
    const interpolating = animatedMaskAnimation();
    interpolating.layers[0].masksProperties[0].pt.k[3].h = 0;
    assert.throws(() => assertShapeTweenMaskJson(interpolating), /holds instead of interpolating/);
    const wrongHull = animatedMaskAnimation();
    wrongHull.layers[0].masksProperties[0].pt.k[MASK_TWEEN_FRAMES - 1].s = [
        paddedPath([[MASK_TWEEN_START_RECT.left, MASK_TWEEN_START_RECT.top]], 6),
    ];
    assert.throws(() => assertShapeTweenMaskJson(wrongHull), /terminal polygon/);
});

test("Shape-tween mask pixel probe reads the start and terminal windows", () => {
    /**
     * Builds a white stage showing blue only where the probe mask covers the masked rectangle.
     * @param covered Whether the start-only probe pixel is covered.
     * @returns Decoded PNG.
     */
    const framePng = (covered) => {
        const png = new PNG({ width: WIDTH, height: HEIGHT });
        png.data.fill(255);
        for (const [x, y] of [
            [MASK_TWEEN_PROBES.held.x, MASK_TWEEN_PROBES.held.y],
            [MASK_TWEEN_PROBES.startOnly.x, MASK_TWEEN_PROBES.startOnly.y],
        ]) {
            if (x === MASK_TWEEN_PROBES.startOnly.x && !covered) {
                continue;
            }
            setOpaquePixel(png, x, y, [0, 0, 255]);
        }
        return png;
    };
    assert.doesNotThrow(() => assertShapeTweenMaskPng(framePng(true), "start frame", 0));
    assert.doesNotThrow(() => assertShapeTweenMaskPng(framePng(false), "terminal frame", MASK_TWEEN_FRAMES - 1));
    // The terminal frame must clip the pixel the morphed window no longer covers.
    assert.throws(
        () => assertShapeTweenMaskPng(framePng(true), "terminal frame", MASK_TWEEN_FRAMES - 1),
        /clips the masked fill where the morphed window no longer covers it/,
    );
    // A middle frame's interpolated window is not probed by fixed pixels.
    assert.throws(() => assertShapeTweenMaskPng(framePng(true), "middle frame", 6), /first and last frame only/);
});

/**
 * Pose matrix the live fixture's eased span ends on: scale 0.7/0.6, rotation 25, skewX 12.
 * Element.skewX is the second axis angle, so c/d use rotation + skew; rotation reads NaN then.
 */
const INSTANCE_MASK_TURN_END = [
    0.7 * Math.cos((25 * Math.PI) / 180),
    0.7 * Math.sin((25 * Math.PI) / 180),
    -0.6 * Math.sin((37 * Math.PI) / 180),
    0.6 * Math.cos((37 * Math.PI) / 180),
    250,
    260,
].join(",");

/**
 * Builds the readback rows the live Classic-instance mask fixture returns (pose matrix and skew
 * values from the probe verification-runs/mask-instance-probe-20261129T090101Z-props). The exporter
 * reads one mask layer per scope, so the fixture holds one pair.
 * @returns Tab-delimited readback text.
 */
function instanceMaskReadback() {
    const turnEnd = INSTANCE_MASK_TURN_END;
    return [
        "layer\t0\tmask_turn\tmask\t\t1\t12",
        "layer\t1\tmasked_turn\tmasked\tmask_turn\t1\t12",
        `masked\tmasked_turn\t${MASK_INSTANCE_TURN_MASKED_RECT.left}\t${MASK_INSTANCE_TURN_MASKED_RECT.top}\t${MASK_INSTANCE_TURN_MASKED_RECT.right}\t${MASK_INSTANCE_TURN_MASKED_RECT.bottom}\t4\tsolid\t#0000FF`,
        "pose\tmask_turn\t0\t1,0,0,1,220,240\tmotion\t50\t1\t1\t0\t0\t0",
        `pose\tmask_turn\t11\t${turnEnd}\tnone\t50\t0.7\t0.6\tNaN\t12\t25`,
        `symbol\t${MASK_INSTANCE_SYMBOL_RECT.left}\t${MASK_INSTANCE_SYMBOL_RECT.top}\t${MASK_INSTANCE_SYMBOL_RECT.right}\t${MASK_INSTANCE_SYMBOL_RECT.bottom}\t4\tsolid\t#00FF00\t1\tgraphic`,
        `document\t#FFFFFF\t${WIDTH}\t${HEIGHT}`,
    ].join("\n");
}

test("Classic instance mask fixture emits syntactically valid JSFL", async () => {
    const code = buildInstanceMaskFixtureCode("file:///tmp/lottie-mask-instance-smoke.fla");
    // The generated row reader must use character codes, not escapes the host template literal eats.
    assert.match(code, /String\.fromCharCode\(10\)/);
    assert.match(code, /addNewItem\("graphic", SYMBOL_NAME\)/, "the fixture creates the mask symbol");
    assert.match(code, /addItemToDocument\(\{ x: x, y: y \}, SYMBOL_NAME\)/, "the instance is placed");
    assert.match(code, /timeline\.createMotionTween\(0, LAST\)/, "the mask layer authors a Classic span");
    assert.match(code, /frames\[0\]\.tweenEasing = 50/, "the eased span keeps its easing");
    assert.match(code, /turnEnd\.rotation = 25/, "the eased span ends rotated");
    assert.match(code, /turnEnd\.skewX = 12/, "the eased span ends skewed");
    // The exporter reads one mask layer per scope; two mask layers make it omit every pair.
    assert.equal(code.match(/addMaskPair\("/g)?.length, 1, "the fixture authors one mask pair");
    assert.match(code, /symbolItem\.timeline/, "the symbol shape is read without entering edit mode");
    // doc.selection adds to the inherited selection and addItemToDocument selects the new instance,
    // so the fixture must clear it first or the one-element readback guard trips (live run
    // verification-runs/lottie-render-2026-11-29T09-29-17-724Z-68477).
    assert.match(
        code,
        /doc\.selectNone\(\);\s*doc\.selection = \[timeline\.layers\[selectionIndex\]\.frames\[0\]\.elements\[0\]\]/,
        "the fixture clears the inherited selection before asking for one element",
    );
    const directory = await mkdtemp(join(tmpdir(), "mask-instance-jsfl-"));
    const scriptPath = join(directory, "fixture.js");
    await writeFile(scriptPath, code);
    try {
        const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
        assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("Classic instance mask readback requires the Classic span, eased pose and probe geometry", () => {
    assert.doesNotThrow(() => assertInstanceMaskReadback(instanceMaskReadback()));
    const poses = instanceMaskFixturePoses(instanceMaskReadback());
    assert.equal(poses.turn.start.length, 4);
    // A static mask layer, a terminal keyframe that starts the span, or a missing easing is not this fixture.
    assert.throws(
        () =>
            assertInstanceMaskReadback(
                instanceMaskReadback().replace("\t0\t1,0,0,1,220,240\tmotion", "\t0\t1,0,0,1,220,240\tnone"),
            ),
        /starts a Classic span/,
    );
    assert.throws(
        () => assertInstanceMaskReadback(instanceMaskReadback().replace("\tnone\t50\t0.7", "\tmotion\t50\t0.7")),
        /terminal keyframe is not tweened/,
    );
    assert.throws(
        () =>
            assertInstanceMaskReadback(
                instanceMaskReadback().replace("1,0,0,1,220,240\tmotion\t50", "1,0,0,1,220,240\tmotion\t0"),
            ),
        /keeps its authored easing/,
    );
    assert.throws(
        () => assertInstanceMaskReadback(instanceMaskReadback().replace("\t0.7\t0.6\tNaN", "\t1\t0.6\tNaN")),
        /ends at scaleX 0.7/,
    );
    assert.throws(
        () => assertInstanceMaskReadback(instanceMaskReadback().replace("\tNaN\t12\t25", "\tNaN\t0\t25")),
        /ends at skewX 12 degrees/,
    );
    // A mask symbol with two frames is rejected by the exporter, so the fixture must read one.
    assert.throws(
        () => assertInstanceMaskReadback(instanceMaskReadback().replace("graphic", "movie clip")),
        /Graphic item/,
    );
    // The pixel probes composite over white; a non-white stage background invalidates them.
    assert.throws(
        () => assertInstanceMaskReadback(instanceMaskReadback().replace("\t#FFFFFF\t", "\t#000000\t")),
        /pixel probes rely on white/,
    );
    // The probe geometry must discriminate: an eased window that never moves or shrinks cannot prove
    // clipping of its start corner.
    assert.throws(
        () =>
            instanceMaskFixturePoses(
                instanceMaskReadback().replace(
                    `\t11\t${INSTANCE_MASK_TURN_END}\tnone`,
                    "\t11\t1,0,0,1,220,240\tnone\t50\t1\t1\tNaN\t0\t0",
                ),
            ),
        /clips its start corner/,
    );
});

/**
 * Builds one ordered closed path from a stage quad.
 * @param quad Four stage points in corner order.
 * @returns Lottie path value.
 */
function quadPath(quad) {
    return paddedPath(quad, quad.length);
}

/**
 * Builds the exported animation the live Classic-instance masks write.
 * @param poses Measured mask quads.
 * @returns Lottie animation JSON.
 */
function instanceMaskAnimation(poses) {
    /**
     * Builds one rectangle path.
     * @param rect Rectangle bounds.
     * @returns Lottie path value.
     */
    const rectPath = (rect) =>
        quadPath([
            [rect.left, rect.top],
            [rect.right, rect.top],
            [rect.right, rect.bottom],
            [rect.left, rect.bottom],
        ]);
    /**
     * Builds one masked layer with its animated instance mask.
     * @param quads Start and end mask quads.
     * @param rect Masked contour rectangle.
     * @returns Lottie layer.
     */
    const layer = (quads, rect) => {
        const keys = Array.from({ length: MASK_INSTANCE_FRAMES }, (_, frame) => ({
            t: frame,
            s: [quadPath(frame === MASK_INSTANCE_FRAMES - 1 ? quads.end : quads.start)],
            h: 1,
        }));
        keys.push({ t: MASK_INSTANCE_FRAMES, s: [quadPath(quads.end)] });
        return {
            ty: 4,
            // The exporter names a shape layer after its element, not after the Animate layer.
            nm: "Rectangle",
            hasMask: true,
            masksProperties: [
                { inv: false, mode: "a", pt: { a: 1, k: keys }, o: { a: 0, k: 100 }, x: { a: 0, k: 0 }, nm: "Mask" },
            ],
            shapes: [{ ty: "sh", ks: { a: 0, k: rectPath(rect) } }],
        };
    };
    return {
        w: WIDTH,
        h: HEIGHT,
        layers: [layer(poses.turn, MASK_INSTANCE_TURN_MASKED_RECT)],
    };
}

test("Classic instance mask export assertion requires per-frame hold keys over the readback quad", () => {
    const poses = instanceMaskFixturePoses(instanceMaskReadback());
    const animation = instanceMaskAnimation(poses);
    assert.doesNotThrow(() => assertInstanceMaskJson(animation, poses));
    // A static mask would drop the animated path the moving instance needs.
    const staticMask = instanceMaskAnimation(poses);
    staticMask.layers[0].masksProperties[0].pt.a = 0;
    assert.throws(() => assertInstanceMaskJson(staticMask, poses), /writes an animated path/);
    // An interpolating key would drift off Animate's per-frame matrix.
    const interpolating = instanceMaskAnimation(poses);
    interpolating.layers[0].masksProperties[0].pt.k[3].h = 0;
    assert.throws(() => assertInstanceMaskJson(interpolating, poses), /per-frame mask keys hold/);
    // The terminal key must use the eased end pose, not the start pose.
    const wrongEnd = instanceMaskAnimation(poses);
    wrongEnd.layers[0].masksProperties[0].pt.k[MASK_INSTANCE_FRAMES - 1].s = [quadPath(poses.turn.start)];
    assert.throws(() => assertInstanceMaskJson(wrongEnd, poses), /last mask key uses the end pose/);
    // A missing masked layer is a failure, not a skip; the lookup never depends on the layer name,
    // so only a layer without hasMask or a missing layer fails.
    const renamed = instanceMaskAnimation(poses);
    renamed.layers[0].nm = "other";
    assert.doesNotThrow(() => assertInstanceMaskJson(renamed, poses));
    const missing = instanceMaskAnimation(poses);
    missing.layers.pop();
    assert.throws(() => assertInstanceMaskJson(missing, poses), /no drawable layer/);
    const unmarked = instanceMaskAnimation(poses);
    unmarked.layers[0].hasMask = false;
    assert.throws(() => assertInstanceMaskJson(unmarked, poses), /carries hasMask/);
});

test("Classic instance mask pixel probe requires the eased window to clip", () => {
    const poses = instanceMaskFixturePoses(instanceMaskReadback());
    /**
     * Builds a white stage with blue only where the probes are covered.
     * @param covered Which probes show the masked fill.
     * @returns Decoded PNG.
     */
    const probePng = (covered) => {
        const png = new PNG({ width: WIDTH, height: HEIGHT });
        png.data.fill(255);
        for (const point of covered) {
            setOpaquePixel(png, point[0], point[1], [0, 0, 255]);
        }
        return png;
    };
    const { probes } = poses;
    assert.doesNotThrow(() =>
        assertInstanceMaskFramePng(probePng([probes.inside, probes.startOnly]), "first frame", 0, probes),
    );
    assert.doesNotThrow(() => assertInstanceMaskFramePng(probePng([probes.inside]), "last frame", 11, probes));
    // A masked shape drawn outside the window is the unmasked leak this probe exists for.
    assert.throws(
        () => assertInstanceMaskFramePng(probePng([probes.inside, probes.outside]), "last frame", 11, probes),
        /clips the masked shape outside the window/,
    );
    // The shrinking window must clip its start corner on the last frame.
    assert.throws(
        () => assertInstanceMaskFramePng(probePng([probes.inside, probes.startOnly]), "last frame", 11, probes),
        /clips its start corner/,
    );
});

test("moving-content mask fixture emits syntactically valid JSFL", async () => {
    const code = buildMovingMaskFixtureCode("file:///tmp/lottie-mask-moving-content-smoke.fla");
    assert.match(code, /createMotionTween\(0, LAST\)/, "the fixture authors the content Classic span");
    assert.match(
        code,
        /timeline\.layers\[findLayer\("masked_layer"\)\]\.layerType = "masked"/,
        "the layer below stays masked",
    );
    assert.match(code, /addNewLayer\("mask_layer", "mask", true\)/, "the mask layer is inserted above the content");
    const directory = await mkdtemp(join(tmpdir(), "mask-moving-jsfl-"));
    const scriptPath = join(directory, "fixture.js");
    await writeFile(scriptPath, code);
    try {
        const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
        assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

/**
 * Builds the readback rows the live moving-content mask fixture returns.
 * @returns Tab-delimited readback text.
 */
function movingContentMaskReadback() {
    return [
        "layer\t0\tmask_layer\tmask\t\t1\t12",
        "layer\t1\tmasked_layer\tmasked\tmask_layer\t1\t12",
        `mask\t${MASK_MOVING_MASK_RECT.left}\t${MASK_MOVING_MASK_RECT.top}\t${MASK_MOVING_MASK_RECT.right}\t${MASK_MOVING_MASK_RECT.bottom}\t4\tsolid\t#00FF00`,
        `symbol\t${MASK_MOVING_SYMBOL_RECT.left}\t${MASK_MOVING_SYMBOL_RECT.top}\t${MASK_MOVING_SYMBOL_RECT.right}\t${MASK_MOVING_SYMBOL_RECT.bottom}\t4\tsolid\t#0000FF\t1\tgraphic`,
        `pose\tmasked_layer\t0\t1,0,0,1,${MASK_MOVING_START_X},0\tmotion\t0`,
        `pose\tmasked_layer\t${MASK_MOVING_FRAMES - 1}\t1,0,0,1,${MASK_MOVING_END_X},0\tnone\t0`,
        `document\t#FFFFFF\t${WIDTH}\t${HEIGHT}`,
    ].join("\n");
}

test("moving-content mask readback rejects a missing span or mask parent", () => {
    assert.doesNotThrow(() => assertMovingContentMaskReadback(movingContentMaskReadback()));
    // A content without a Classic span would export the start pose on every frame.
    assert.throws(
        () => assertMovingContentMaskReadback(movingContentMaskReadback().replace("\tmotion\t0", "\tnone\t0")),
        /starts a Classic span/,
    );
    // The masked layer must read back parented to its mask, or the pair is not associated.
    assert.throws(
        () =>
            assertMovingContentMaskReadback(movingContentMaskReadback().replace("masked\tmask_layer\t", "masked\t\t")),
        /parentLayer\.name as mask_layer/,
    );
});

test("moving-content mask JSON assertion requires a hold key on every exported frame", () => {
    /** Builds one axis-aligned quad.
     * @param left Left edge.
     * @param top Top edge.
     * @param width Quad width.
     * @param height Quad height.
     * @returns Four corner points.
     */
    const quad = (left, top, width, height) => [
        [left, top],
        [left + width, top],
        [left + width, top + height],
        [left, top + height],
    ];
    const start = quad(20, 140, 160, 120);
    const end = quad(200, 140, 160, 120);
    const windowQuad = quad(
        MASK_MOVING_MASK_RECT.left,
        MASK_MOVING_MASK_RECT.top,
        MASK_MOVING_MASK_RECT.right - MASK_MOVING_MASK_RECT.left,
        MASK_MOVING_MASK_RECT.bottom - MASK_MOVING_MASK_RECT.top,
    );
    /** Builds one path record.
     * @param points Quad points.
     * @returns Lottie path.
     */
    const path = (points) => ({ c: true, v: points });
    /** Builds the exported animation the live fixture produces.
     * @param frameKeys Frame indexes that carry a content key.
     * @returns Lottie animation.
     */
    const animation = (frameKeys) => ({
        layers: [
            {
                hasMask: true,
                masksProperties: [{ pt: { a: 0, k: path(windowQuad) } }],
                shapes: [
                    {
                        ty: "gr",
                        it: [
                            {
                                ty: "sh",
                                ks: {
                                    a: 1,
                                    k: [
                                        ...frameKeys.map((frame) => ({
                                            t: frame,
                                            h: 1,
                                            s: [path(frame === 0 ? start : end)],
                                        })),
                                        { t: MASK_MOVING_FRAMES, s: [path(end)] },
                                    ],
                                },
                            },
                        ],
                    },
                ],
            },
        ],
    });
    // The mask window corner list the exporter writes; only its bounds are asserted.
    const poses = { start, end };
    assert.doesNotThrow(() => assertMovingContentMaskJson(animation([...Array(MASK_MOVING_FRAMES).keys()]), poses));
    assert.throws(
        () => assertMovingContentMaskJson(animation([...Array(MASK_MOVING_FRAMES - 1).keys()]), poses),
        /content keys name every exported frame/,
    );
});

test("multiple mask fixture emits syntactically valid JSFL", async () => {
    const code = buildMultipleMaskFixtureCode("file:///tmp/lottie-mask-multiple-smoke.fla");
    assert.match(code, /addNewLayer\(entry\.name, entry\.type, true\)/, "the stack is inserted top-down");
    assert.match(code, /layerType = "masked"/, "the layer below each mask is marked masked");
    for (const entry of MASK_MULTIPLE_STACK) {
        assert.ok(code.includes(entry.maskedName), `${entry.maskedName} is authored`);
    }
    const directory = await mkdtemp(join(tmpdir(), "mask-multiple-jsfl-"));
    const scriptPath = join(directory, "fixture.js");
    await writeFile(scriptPath, code);
    try {
        const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
        assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

/**
 * Builds the readback rows the live multiple-pair mask fixture returns.
 * @returns {string} Tab-delimited readback text.
 */
function multipleMaskReadback() {
    const rows = [];
    const order = ["mask_a", "masked_a", "mask_b", "masked_b", "mask_c", "masked_c1", "masked_c2"];
    const parents = {
        mask_a: "",
        masked_a: "mask_a",
        mask_b: "",
        masked_b: "mask_b",
        mask_c: "",
        masked_c1: "mask_c",
        masked_c2: "mask_c",
    };
    for (const [index, name] of order.entries()) {
        const isMask = name.startsWith("mask_") && !name.startsWith("masked_");
        rows.push(`layer\t${index}\t${name}\t${isMask ? "mask" : "masked"}\t${parents[name]}\t${MASK_MULTIPLE_FRAMES}`);
        const entry = MASK_MULTIPLE_STACK.find(
            (candidate) => candidate.maskName === name || candidate.maskedName === name,
        );
        const rect = isMask ? entry.mask : entry.masked;
        const color = isMask ? "#00FF00" : entry.color;
        rows.push(`shape\t${name}\t${rect.left}\t${rect.top}\t${rect.right}\t${rect.bottom}\t4\tsolid\t${color}`);
    }
    rows.push(`document\t#FFFFFF\t${WIDTH}\t${HEIGHT}`);
    return rows.join("\n");
}

test("multiple mask readback rejects a wrong stack order or parent", () => {
    assert.doesNotThrow(() => assertMultipleMaskReadback(multipleMaskReadback()));
    // Renaming the top mask layer breaks the mask-over-masked stack the exporter depends on.
    const swapped = multipleMaskReadback().replace("layer\t0\tmask_a\tmask\t\t2", "layer\t0\tmask_b\tmask\t\t2");
    assert.throws(() => assertMultipleMaskReadback(swapped), /layers stack top to bottom/);
    // The second masked layer under one mask must report that mask as its parent.
    const wrongParent = multipleMaskReadback().replace(
        "layer\t6\tmasked_c2\tmasked\tmask_c\t2",
        "layer\t6\tmasked_c2\tmasked\t\t2",
    );
    assert.throws(() => assertMultipleMaskReadback(wrongParent), /masked_c2 reads back its parent/);
});

test("multiple mask JSON assertion checks every layer's own window", () => {
    /**
     * Builds one Lottie path from rectangle corners.
     * @param {{ left: number, top: number, right: number, bottom: number }} rect Rectangle.
     * @returns {{ c: boolean, v: [number, number][] }} Lottie path value.
     */
    const path = (rect) => ({
        c: true,
        v: [
            [rect.left, rect.top],
            [rect.right, rect.top],
            [rect.right, rect.bottom],
            [rect.left, rect.bottom],
        ],
    });
    /**
     * Builds one exported layer for a window over its masked rectangle.
     * @param {{ left: number, top: number, right: number, bottom: number }} mask Mask window.
     * @param {{ left: number, top: number, right: number, bottom: number }} content Masked rectangle.
     * @returns {object} Lottie layer.
     */
    const layer = (mask, content) => ({
        hasMask: true,
        masksProperties: [{ pt: { a: 0, k: path(mask) } }],
        shapes: [{ ty: "gr", it: [{ ty: "sh", ks: { a: 0, k: path(content) } }] }],
    });
    const animation = {
        layers: MASK_MULTIPLE_STACK.map((entry) => layer(entry.mask, entry.masked)),
    };
    assert.doesNotThrow(() => assertMultipleMaskJson(animation));
    // The second masked layer under mask_c must carry mask_c's window, not its own content bounds.
    const wrongWindow = {
        layers: animation.layers.map((entry, index) =>
            index === 3 ? layer(MASK_MULTIPLE_STACK[3].masked, MASK_MULTIPLE_STACK[3].masked) : entry,
        ),
    };
    assert.throws(() => assertMultipleMaskJson(wrongWindow), /layer 3 mask matches its window/);
});

test("multi-contour mask fixture emits syntactically valid JSFL", async () => {
    const code = buildMultiContourMaskFixtureCode("file:///tmp/lottie-mask-multi-contour-smoke.fla");
    assert.match(code, /drawingLayer\.newPath\(\)/, "the whole mask shape is one drawingLayer path");
    assert.match(code, /newContour\(\)/, "the fills and the hole are separate path contours");
    assert.match(code, /addHoleRectContour\(/, "the hole contour is wound against its parent");
    assert.match(code, /makeShape\(false, true\)/, "the path becomes one filled raw shape");
    assert.match(code, /interior/, "the fixture asserts the contour interior readback");
    assert.match(code, /contour\.fill\.style/, "the fixture reads each contour's fill style");
    assert.match(code, /"elements"/, "the fixture records the mask layer's element count");
    const directory = await mkdtemp(join(tmpdir(), "mask-multi-contour-jsfl-"));
    const scriptPath = join(directory, "fixture.js");
    await writeFile(scriptPath, code);
    try {
        const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
        assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

/**
 * Builds the readback rows the live multi-contour mask fixture returns.
 * @param {string} [holeStyle] Fill style of the interior hole record.
 * @param {string} [interior] Interior flag used on every contour row.
 * @returns {string} Tab-delimited readback text.
 */
function multiContourReadback(holeStyle = "noFill", interior = "true") {
    /** Builds one contour readback row.
     * @param {number} index Contour index.
     * @param {object} rect Contour bounds.
     * @param {string} style Fill style.
     * @returns {string} Tab-delimited contour row.
     */
    const contour = (index, rect, style) =>
        `contour\t0\t${index}\t${interior}\t${style}\t${rect.left}\t${rect.top}\t${rect.right}\t${rect.bottom}\t4`;
    return [
        "layer\t0\tmask_layer\tmask\t\t1\t2",
        "layer\t1\tmasked_layer\tmasked\tmask_layer\t1\t2",
        "elements\t1\troute=drawingLayer-path",
        "element\t0\tshape\t\tfalse\tcontours",
        contour(0, MASK_MULTI_RING_RECT, "solid"),
        contour(1, MASK_MULTI_RECT_A, "solid"),
        contour(2, MASK_MULTI_RECT_B, "solid"),
        contour(3, MASK_MULTI_HOLE_RECT, holeStyle),
        `masked\t${MASK_MULTI_MASKED_RECT.left}\t${MASK_MULTI_MASKED_RECT.top}\t${MASK_MULTI_MASKED_RECT.right}\t${MASK_MULTI_MASKED_RECT.bottom}\t4\tsolid\t#0000FF`,
        `document\t#FFFFFF\t${WIDTH}\t${HEIGHT}\thtmlcanvas`,
    ].join("\n");
}

test("multi-contour mask readback requires the interior no-fill hole", () => {
    assert.doesNotThrow(() => assertMultiContourMaskReadback(multiContourReadback()));
    assert.throws(() => assertMultiContourMaskReadback(multiContourReadback("solid")), /three filled contours/);
    assert.throws(() => assertMultiContourMaskReadback(multiContourReadback("noFill", "false")), /interior=true/);
});

test("multi-contour mask JSON assertion keeps adds before the subtract", () => {
    /** Builds one Lottie path from rectangle corners.
     * @param {object} rect Rectangle.
     * @returns {{ c: boolean, v: number[][] }} Lottie path.
     */
    const quad = (rect) => ({
        c: true,
        v: [
            [rect.left, rect.top],
            [rect.right, rect.top],
            [rect.right, rect.bottom],
            [rect.left, rect.bottom],
        ],
    });
    /** Builds one exported static mask property.
     * @param {object} rect Mask bounds.
     * @param {string} mode Mask mode.
     * @returns {object} Mask property.
     */
    const property = (rect, mode) => ({ mode, pt: { a: 0, k: quad(rect) } });
    const animation = {
        layers: [
            {
                hasMask: true,
                masksProperties: [
                    property(MASK_MULTI_RING_RECT, "a"),
                    property(MASK_MULTI_RECT_A, "a"),
                    property(MASK_MULTI_RECT_B, "a"),
                    property(MASK_MULTI_HOLE_RECT, "s"),
                ],
            },
        ],
    };
    assert.doesNotThrow(() => assertMultiContourMaskJson(animation, multiContourReadback()));
    const swapped = {
        layers: [
            {
                hasMask: true,
                masksProperties: [
                    property(MASK_MULTI_HOLE_RECT, "s"),
                    property(MASK_MULTI_RING_RECT, "a"),
                    property(MASK_MULTI_RECT_A, "a"),
                    property(MASK_MULTI_RECT_B, "a"),
                ],
            },
        ],
    };
    assert.throws(() => assertMultiContourMaskJson(swapped, multiContourReadback()), /before the subtractive hole/);
});

test("symbol-internal mask fixture emits syntactically valid JSFL", async () => {
    const code = buildSymbolInternalMaskFixtureCode("file:///tmp/lottie-mask-symbol-internal-smoke.fla");
    // The generated row reader must use character codes, not escapes the host template literal eats.
    assert.match(code, /String\.fromCharCode\(10\)/);
    assert.match(code, /library\.addNewItem\("graphic", SYMBOL\)/, "the fixture creates the Graphic symbol");
    assert.match(code, /library\.editItem\(SYMBOL\)/, "the fixture authors inside the definition timeline");
    assert.match(code, /addNewLayer\("mask_shape", "mask", true\)/, "the definition holds a mask layer");
    assert.match(code, /path\.makeShape\(false, true\)/, "the mask is one drawingLayer path (ring plus hole)");
    assert.equal(code.match(/addItemToDocument\(\{ x: 0, y: 0 \}, SYMBOL\)/g)?.length, 2, "the symbol is placed twice");
    const directory = await mkdtemp(join(tmpdir(), "mask-symbol-jsfl-"));
    const scriptPath = join(directory, "fixture.js");
    await writeFile(scriptPath, code);
    try {
        const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
        assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

/**
 * Builds the readback rows the live symbol-internal mask fixture returns.
 * @returns {string} Tab-delimited readback text.
 */
function symbolInternalMaskReadback() {
    return [
        "symbol-item\tsym_mask\tgraphic\t1",
        "symbol-layer\t0\tmask_shape\tmask\t\t1\t1",
        "symbol-layer\t1\tmasked_shape\tmasked\tmask_shape\t1\t1",
        "symbol-contour\t0\tsolid\t80\t70\t220\t210\t4",
        "symbol-contour\t1\tnoFill\t110\t100\t190\t180\t4",
        `symbol-masked\t${MASK_SYMBOL_MASKED_RECT.left}\t${MASK_SYMBOL_MASKED_RECT.top}\t${MASK_SYMBOL_MASKED_RECT.right}\t${MASK_SYMBOL_MASKED_RECT.bottom}`,
        "stage-instance\tinstA\tsym_mask\t1,0,0,1,0,0\t1\t80,70,220,210",
        "stage-instance\tinstB\tsym_mask\t1,0,0,1,300,0\t1\t80,70,220,210",
        "document\t#FFFFFF\t550\t400\thtmlcanvas",
    ].join("\n");
}

test("symbol-internal mask readback requires the definition pair and shared local contour", () => {
    assert.doesNotThrow(() => assertSymbolInternalMaskReadback(symbolInternalMaskReadback()));
    // The masked layer must report the symbol's mask layer as its parent.
    assert.throws(
        () =>
            assertSymbolInternalMaskReadback(
                symbolInternalMaskReadback().replace(
                    "symbol-layer\t1\tmasked_shape\tmasked\tmask_shape",
                    "symbol-layer\t1\tmasked_shape\tmasked\tother",
                ),
            ),
        /parent/,
    );
    // Both placements must read the same definition contour.
    assert.throws(
        () =>
            assertSymbolInternalMaskReadback(
                symbolInternalMaskReadback().replace(
                    "stage-instance\tinstB\tsym_mask\t1,0,0,1,300,0\t1\t80,70,220,210",
                    "stage-instance\tinstB\tsym_mask\t1,0,0,1,300,0\t1\t0,0,10,10",
                ),
            ),
        /shared|local mask contour/,
    );
});

test("symbol-internal mask JSON assertion keeps the ring additive and the hole subtractive", () => {
    /** Builds one Lottie path from rectangle corners.
     * @param {object} rect Rectangle.
     * @returns {{ c: boolean, v: number[][] }} Lottie path.
     */
    const quad = (rect) => ({
        c: true,
        v: [
            [rect.left, rect.top],
            [rect.right, rect.top],
            [rect.right, rect.bottom],
            [rect.left, rect.bottom],
        ],
    });
    /** Builds one exported static mask property.
     * @param {object} rect Mask bounds.
     * @param {string} mode Mask mode.
     * @returns {object} Lottie masksProperties entry.
     */
    const property = (rect, mode) => ({ mode, pt: { a: 0, k: quad(rect) } });
    const animation = {
        layers: [{ refId: "comp_sym_mask" }, { refId: "comp_sym_mask" }],
        assets: [
            {
                id: "comp_sym_mask",
                layers: [
                    {
                        hasMask: true,
                        masksProperties: [property(MASK_SYMBOL_RING_RECT, "a"), property(MASK_SYMBOL_HOLE_RECT, "s")],
                    },
                ],
            },
        ],
    };
    assert.doesNotThrow(() => assertSymbolInternalMaskJson(animation));
    const swapped = {
        layers: animation.layers,
        assets: [
            {
                id: "comp_sym_mask",
                layers: [
                    {
                        hasMask: true,
                        masksProperties: [property(MASK_SYMBOL_HOLE_RECT, "s"), property(MASK_SYMBOL_RING_RECT, "a")],
                    },
                ],
            },
        ],
    };
    assert.throws(() => assertSymbolInternalMaskJson(swapped), /ring is additive and the hole subtractive/);
    // A definition shared by two placements must stay one comp referenced twice.
    assert.throws(
        () => assertSymbolInternalMaskJson({ ...animation, layers: [{ refId: "comp_other" }, animation.layers[1]] }),
        /shared comp/,
    );
});

test("MovieClip mask fixture emits syntactically valid JSFL", async () => {
    const code = buildMovieClipMaskFixtureCode("file:///tmp/lottie-mask-movieclip-smoke.fla");
    assert.match(code, /String\.fromCharCode\(10\)/);
    assert.match(code, /library\.addNewItem\("movie clip", SYMBOL\)/, "the mask symbol is a MovieClip");
    assert.match(code, /addNewLayer\("mask_mc", "mask", true\)/);
    assert.match(code, /maskElement\.rotation = 20/, "the instance pose is written by property");
    assert.match(code, /library\.addItemToDocument\(\{ x: 0, y: 0 \}, SYMBOL\)/);
    const directory = await mkdtemp(join(tmpdir(), "mask-movieclip-jsfl-"));
    const scriptPath = join(directory, "fixture.js");
    await writeFile(scriptPath, code);
    try {
        const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
        assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

/**
 * Builds the readback rows the live one-frame MovieClip mask fixture returns.
 * @returns {string} Tab-delimited readback text.
 */
function movieClipMaskReadback() {
    return [
        "symbol\tmc_mask\tmovie clip\tmovie clip\t1\t1\t1,0,0,1,0,0\t0\t0\t80\t60",
        "layer\t0\tmask_mc\tmask\t\t1\t1",
        "layer\t1\tmasked_mc\tmasked\tmask_mc\t1\t1",
        "pose\t1.1276,0.4104,-0.2736,0.7518,220,180\t1.2\t0.8\t20\t220\t180",
        `masked\t${MASK_MC_MASKED_RECT.left}\t${MASK_MC_MASKED_RECT.top}\t${MASK_MC_MASKED_RECT.right}\t${MASK_MC_MASKED_RECT.bottom}\t4\tsolid\t#0000FF`,
        "document\t#FFFFFF\t550\t400\thtmlcanvas",
    ].join("\n");
}

test("MovieClip mask readback composes the instance pose into the published quad", () => {
    const poses = assertMovieClipMaskReadback(movieClipMaskReadback());
    const expected = { left: 203.58, top: 180, right: 310.21, bottom: 257.94 };
    assert.ok(
        ["left", "top", "right", "bottom"].every((edge) => Math.abs(poses.bounds[edge] - expected[edge]) <= 1),
        `the composed quad bounds read back as ${JSON.stringify(poses.bounds)}`,
    );
    const probes = movieClipMaskProbes(poses);
    assert.ok(
        probes.outside.x < poses.bounds.left || probes.outside.y < poses.bounds.top,
        "the outside probe clears the window bounding box",
    );
    // A moves the inner rectangle's corners: an uncomposed readback cannot pass.
    assert.throws(
        () =>
            assertMovieClipMaskReadback(
                movieClipMaskReadback().replace(
                    "symbol\tmc_mask\tmovie clip\tmovie clip\t1\t1\t1,0,0,1,0,0\t0\t0\t80\t60",
                    "symbol\tmc_mask\tmovie clip\tmovie clip\t1\t1\t1,0,0,1,0,0\t-40\t-30\t40\t30",
                ),
            ),
        /inner raw rectangle/,
    );
    assert.throws(
        () =>
            assertMovieClipMaskReadback(
                movieClipMaskReadback().replace(
                    "\t1\t1\t1,0,0,1,0,0\t0\t0\t80\t60",
                    "\t2\t1\t1,0,0,1,0,0\t0\t0\t80\t60",
                ),
            ),
        /one frame/,
    );
});

test("MovieClip mask JSON assertion accepts the composed quad and rejects another window", () => {
    const poses = movieClipMaskPoses(movieClipMaskReadback());
    const animation = {
        layers: [
            {
                hasMask: true,
                masksProperties: [{ mode: "a", pt: { a: 0, k: { c: true, v: poses.quad } } }],
            },
        ],
    };
    assert.doesNotThrow(() => assertMovieClipMaskJson(animation, poses.quad));
    const shifted = poses.quad.map(([x, y]) => [x + 5, y]);
    assert.throws(() => assertMovieClipMaskJson(animation, shifted), /matches a composed-quad corner/);
    const animated = {
        layers: [
            {
                hasMask: true,
                masksProperties: [{ mode: "a", pt: { a: 1, k: [] } }],
            },
        ],
    };
    assert.throws(() => assertMovieClipMaskJson(animated, poses.quad), /stays static/);
});

test("symbol-instance mask fixture emits syntactically valid JSFL", async () => {
    const code = buildSymbolInstanceMaskFixtureCode("file:///tmp/lottie-mask-symbol-instance-smoke.fla");
    assert.match(code, /String\.fromCharCode\(10\)/);
    assert.match(code, /openItem\("graphic", "g_mask_inner"\)/);
    assert.match(code, /openItem\("movie clip", "mc_mask_inner"\)/);
    assert.match(code, /authorOuter\("graphic", "sym_g", "g_mask_inner"\)/);
    assert.match(code, /authorOuter\("movie clip", "sym_mc", "mc_mask_inner"\)/);
    assert.match(code, /addNewItem\("graphic", SYMBOL\)|library\.addNewItem/);
    const directory = await mkdtemp(join(tmpdir(), "mask-symbol-instance-jsfl-"));
    const scriptPath = join(directory, "fixture.js");
    await writeFile(scriptPath, code);
    try {
        const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
        assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

/**
 * Builds the readback rows the live symbol-internal instance mask fixture returns.
 * @returns {string} Tab-delimited readback text.
 */
function symbolInstanceMaskReadback() {
    const pose = "1.12750244140625,0.410369873046875,-0.2735748291015625,0.7516937255859375,120,45";
    return [
        "stagePose\tG\t1,0,0,1,40,20",
        "stagePose\tMC\t1,0,0,1,40,220",
        "outer\tG\tsym_g\tgraphic\t1\t2",
        "outer\tMC\tsym_mc\tmovie clip\t1\t2",
        "outerLayer\tG\t0\tmask_shape\tmask\t\t1",
        "outerLayer\tG\t1\tmasked_shape\tmasked\tmask_shape\t1",
        "outerLayer\tMC\t0\tmask_shape\tmask\t\t1",
        "outerLayer\tMC\t1\tmasked_shape\tmasked\tmask_shape\t1",
        `maskInstance\tG\tg_mask_inner\tgraphic\tgraphic\t${pose}`,
        `maskInstance\tMC\tmc_mask_inner\tmovie clip\tmovie clip\t${pose}`,
        "inner\tG\t1\t1\tnormal\t1,0,0,1,0,0\t0,0,80,60,1,1,4",
        "inner\tMC\t1\t1\tnormal\t1,0,0,1,0,0\t0,0,80,60,1,1,4",
        `masked\tG\t${MASK_SYMBOL_INSTANCE_MASKED_RECT.left},${MASK_SYMBOL_INSTANCE_MASKED_RECT.top},${MASK_SYMBOL_INSTANCE_MASKED_RECT.right},${MASK_SYMBOL_INSTANCE_MASKED_RECT.bottom},1,1,4`,
        `masked\tMC\t${MASK_SYMBOL_INSTANCE_MASKED_RECT.left},${MASK_SYMBOL_INSTANCE_MASKED_RECT.top},${MASK_SYMBOL_INSTANCE_MASKED_RECT.right},${MASK_SYMBOL_INSTANCE_MASKED_RECT.bottom},1,1,4`,
        "document\t#FFFFFF\t550\t400\thtmlcanvas",
    ].join("\n");
}

test("symbol-instance mask readback composes both outer definitions", () => {
    const poses = assertSymbolInstanceMaskReadback(symbolInstanceMaskReadback());
    const expected = { left: 143.58, top: 65.05, right: 250.2, bottom: 142.98 };
    assert.ok(
        ["left", "top", "right", "bottom"].every((edge) => Math.abs(poses.G.bounds[edge] - expected[edge]) <= 1),
        `the outer Graphic window reads back as ${JSON.stringify(poses.G.bounds)}`,
    );
    assert.ok(
        Math.abs(poses.MC.bounds.top - poses.G.bounds.top - 200) <= 1,
        "the MovieClip band is 200 px below the Graphic band",
    );
    for (const tag of ["G", "MC"]) {
        const probes = movieClipMaskProbes(poses[tag]);
        assert.ok(probes.inside.x > 0 && probes.inside.y > 0, `${tag}: probes exist`);
    }
    assert.throws(
        () =>
            assertSymbolInstanceMaskReadback(
                symbolInstanceMaskReadback().replace(
                    "inner\tG\t1\t1\tnormal\t1,0,0,1,0,0\t0,0,80,60,1,1,4",
                    "inner\tG\t2\t1\tnormal\t1,0,0,1,0,0\t0,0,80,60,1,1,4",
                ),
            ),
        /one frame/,
    );
    assert.equal(symbolInstanceMaskPoses(symbolInstanceMaskReadback()).G.symbolQuad.length, 4);
});

test("symbol-instance mask JSON assertion checks both shared comps", () => {
    const poses = symbolInstanceMaskPoses(symbolInstanceMaskReadback());
    /** Builds one static additive mask property.
     * @param {number[][]} quad Mask vertices.
     * @returns {object} Lottie mask property.
     */
    const property = (quad) => ({ mode: "a", pt: { a: 0, k: { c: true, v: quad } } });
    /** Builds one shared comp with a masked layer.
     * @param {string} id Comp id.
     * @param {number[][]} quad Mask vertices.
     * @returns {object} Comp asset.
     */
    const comp = (id, quad) => ({ id, layers: [{ hasMask: true, masksProperties: [property(quad)] }] });
    const animation = {
        layers: [{ refId: "comp_sym_g" }, { refId: "comp_sym_mc" }],
        assets: [comp("comp_sym_g", poses.G.symbolQuad), comp("comp_sym_mc", poses.MC.symbolQuad)],
    };
    assert.doesNotThrow(() => assertSymbolInstanceMaskJson(animation, poses));
    const shifted = {
        ...animation,
        assets: [
            comp(
                "comp_sym_g",
                poses.G.symbolQuad.map(([x, y]) => [x + 5, y]),
            ),
            comp("comp_sym_mc", poses.MC.symbolQuad),
        ],
    };
    assert.throws(() => assertSymbolInstanceMaskJson(shifted, poses), /symbol-local composed quad/);
    assert.throws(
        () => assertSymbolInstanceMaskJson({ ...animation, layers: [{ refId: "comp_sym_g" }] }, poses),
        /one precomp layer/,
    );
});

test("multi-contour instance mask readback composes every contour with the instance pose", () => {
    const readback = [
        "stagePose\t1,0,0,1,20,20\t20\t20",
        "outer\tsym_multi\tgraphic\t1\t2",
        "outerLayer\t0\tmask_shape\tmask\t\t1",
        "outerLayer\t1\tmasked_shape\tmasked\tmask_shape\t1",
        "maskInstance\tg_mask_multi\tgraphic\t1,0,0,1,30,40",
        "inner\t1\t1\tnormal\t1,0,0,1,0,0",
        `contour\t0\tsolid\t${MASK_INSTANCE_MULTI_RING_RECT.left}\t${MASK_INSTANCE_MULTI_RING_RECT.top}\t${MASK_INSTANCE_MULTI_RING_RECT.right}\t${MASK_INSTANCE_MULTI_RING_RECT.bottom}\t4\t${MASK_INSTANCE_MULTI_RING_RECT.left},${MASK_INSTANCE_MULTI_RING_RECT.top};${MASK_INSTANCE_MULTI_RING_RECT.right},${MASK_INSTANCE_MULTI_RING_RECT.top};${MASK_INSTANCE_MULTI_RING_RECT.right},${MASK_INSTANCE_MULTI_RING_RECT.bottom};${MASK_INSTANCE_MULTI_RING_RECT.left},${MASK_INSTANCE_MULTI_RING_RECT.bottom}`,
        `contour\t1\tnoFill\t${MASK_INSTANCE_MULTI_HOLE_RECT.left}\t${MASK_INSTANCE_MULTI_HOLE_RECT.top}\t${MASK_INSTANCE_MULTI_HOLE_RECT.right}\t${MASK_INSTANCE_MULTI_HOLE_RECT.bottom}\t4\t${MASK_INSTANCE_MULTI_HOLE_RECT.left},${MASK_INSTANCE_MULTI_HOLE_RECT.top};${MASK_INSTANCE_MULTI_HOLE_RECT.left},${MASK_INSTANCE_MULTI_HOLE_RECT.bottom};${MASK_INSTANCE_MULTI_HOLE_RECT.right},${MASK_INSTANCE_MULTI_HOLE_RECT.bottom};${MASK_INSTANCE_MULTI_HOLE_RECT.right},${MASK_INSTANCE_MULTI_HOLE_RECT.top}`,
        `contour\t2\tsolid\t${MASK_INSTANCE_MULTI_RECT_A.left}\t${MASK_INSTANCE_MULTI_RECT_A.top}\t${MASK_INSTANCE_MULTI_RECT_A.right}\t${MASK_INSTANCE_MULTI_RECT_A.bottom}\t4\t${MASK_INSTANCE_MULTI_RECT_A.left},${MASK_INSTANCE_MULTI_RECT_A.top};${MASK_INSTANCE_MULTI_RECT_A.right},${MASK_INSTANCE_MULTI_RECT_A.top};${MASK_INSTANCE_MULTI_RECT_A.right},${MASK_INSTANCE_MULTI_RECT_A.bottom};${MASK_INSTANCE_MULTI_RECT_A.left},${MASK_INSTANCE_MULTI_RECT_A.bottom}`,
        `contour\t3\tsolid\t${MASK_INSTANCE_MULTI_RECT_B.left}\t${MASK_INSTANCE_MULTI_RECT_B.top}\t${MASK_INSTANCE_MULTI_RECT_B.right}\t${MASK_INSTANCE_MULTI_RECT_B.bottom}\t4\t${MASK_INSTANCE_MULTI_RECT_B.left},${MASK_INSTANCE_MULTI_RECT_B.top};${MASK_INSTANCE_MULTI_RECT_B.right},${MASK_INSTANCE_MULTI_RECT_B.top};${MASK_INSTANCE_MULTI_RECT_B.right},${MASK_INSTANCE_MULTI_RECT_B.bottom};${MASK_INSTANCE_MULTI_RECT_B.left},${MASK_INSTANCE_MULTI_RECT_B.bottom}`,
        `masked\t${MASK_INSTANCE_MULTI_MASKED_RECT.left},${MASK_INSTANCE_MULTI_MASKED_RECT.top},${MASK_INSTANCE_MULTI_MASKED_RECT.right},${MASK_INSTANCE_MULTI_MASKED_RECT.bottom},1,1,4`,
        "document\t#FFFFFF\t550\t400\thtmlcanvas",
    ].join("\n");
    const poses = assertInstanceMultiContourMaskReadback(readback);
    assert.deepEqual(poses.pose, { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 40 });
    assert.equal(poses.contours.length, 4);
    assert.deepEqual(
        poses.contours.map((contour) => contour.style),
        ["solid", "noFill", "solid", "solid"],
    );
    assert.ok(
        Math.abs(poses.contours[0].quad[0][0] - (MASK_INSTANCE_MULTI_RING_RECT.left + 30)) <= 1e-9 &&
            Math.abs(poses.contours[0].quad[0][1] - (MASK_INSTANCE_MULTI_RING_RECT.top + 40)) <= 1e-9,
        "the pose translates the ring's first vertex",
    );
    /** Builds one static mask property.
     * @param {string} mode Mask mode.
     * @param {number[][]} quad Mask vertices.
     * @returns {object} Lottie mask property.
     */
    const property = (mode, quad) => ({ mode, pt: { a: 0, k: { c: true, v: quad } } });
    const adds = poses.contours.filter((contour) => contour.style === "solid");
    const holes = poses.contours.filter((contour) => contour.style === "noFill");
    const animation = {
        layers: [{ refId: "comp_sym_multi" }],
        assets: [
            {
                id: "comp_sym_multi",
                layers: [
                    {
                        hasMask: true,
                        masksProperties: [...adds, ...holes].map((contour, index) =>
                            property(index < 3 ? "a" : "s", contour.quad),
                        ),
                    },
                ],
            },
        ],
    };
    assert.doesNotThrow(() => assertInstanceMultiContourMaskJson(animation, poses));
    const wrongMode = {
        ...animation,
        assets: [
            {
                id: "comp_sym_multi",
                layers: [
                    {
                        hasMask: true,
                        masksProperties: [...adds, ...holes].map((contour) => property("a", contour.quad)),
                    },
                ],
            },
        ],
    };
    assert.throws(() => assertInstanceMultiContourMaskJson(wrongMode, poses), /\["a","a","a","s"\]|deep/);
});

test("multi-contour instance mask fixture emits syntactically valid JSFL", async () => {
    const code = buildInstanceMultiContourMaskFixtureCode("file:///tmp/lottie-mask-instance-multi-smoke.fla");
    assert.match(code, /g_mask_multi/);
    assert.match(code, /sym_multi/);
    assert.match(code, /addHoleRectContour\(maskPath, HOLE\)/);
    const directory = await mkdtemp(join(tmpdir(), "mask-instance-multi-jsfl-"));
    const scriptPath = join(directory, "fixture.js");
    await writeFile(scriptPath, code);
    try {
        const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
        assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("stage Motion and hoisted MovieClip mask fixtures emit syntactically valid JSFL", async () => {
    const stageMotion = buildStageMotionMaskFixtureCode("file:///tmp/lottie-mask-stage-motion-smoke.fla");
    const hoisted = buildHoistedMovieClipMaskFixtureCode("file:///tmp/lottie-mask-hoist-mc-smoke.fla");
    assert.match(stageMotion, /createMotionObject\(0, LAST \+ 1\)/);
    assert.match(stageMotion, /authorMotion\(stage, maskIndex/);
    assert.match(hoisted, /openItem\("movie clip", "clip_masked"\)/);
    assert.match(hoisted, /g_hoist_host/);
    for (const [name, code] of [
        ["stage-motion", stageMotion],
        ["hoist-mc", hoisted],
    ]) {
        const directory = await mkdtemp(join(tmpdir(), `mask-${name}-jsfl-`));
        const scriptPath = join(directory, "fixture.js");
        await writeFile(scriptPath, code);
        try {
            const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
            assert.equal(checked.status, 0, `${name} generated JSFL is not parseable: ${checked.stderr}`);
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
    }
});

test("multi-contour instance readback distinguishes the inner symbol item type", () => {
    const base = [
        "outer\tsym_multi\tgraphic\t1\t2",
        "outerLayer\t0\tmask_shape\tmask\t\t1",
        "outerLayer\t1\tmasked_shape\tmasked\tmask_shape\t1",
        "maskInstance\tg_mask_multi\tgraphic\t1,0,0,1,30,40",
        "inner\t1\t1\tnormal\t1,0,0,1,0,0",
        `contour\t0\tsolid\t${MASK_INSTANCE_MULTI_RING_RECT.left}\t${MASK_INSTANCE_MULTI_RING_RECT.top}\t${MASK_INSTANCE_MULTI_RING_RECT.right}\t${MASK_INSTANCE_MULTI_RING_RECT.bottom}\t4\t${MASK_INSTANCE_MULTI_RING_RECT.left},${MASK_INSTANCE_MULTI_RING_RECT.top};${MASK_INSTANCE_MULTI_RING_RECT.right},${MASK_INSTANCE_MULTI_RING_RECT.top};${MASK_INSTANCE_MULTI_RING_RECT.right},${MASK_INSTANCE_MULTI_RING_RECT.bottom};${MASK_INSTANCE_MULTI_RING_RECT.left},${MASK_INSTANCE_MULTI_RING_RECT.bottom}`,
        `contour\t1\tnoFill\t${MASK_INSTANCE_MULTI_HOLE_RECT.left}\t${MASK_INSTANCE_MULTI_HOLE_RECT.top}\t${MASK_INSTANCE_MULTI_HOLE_RECT.right}\t${MASK_INSTANCE_MULTI_HOLE_RECT.bottom}\t4\t${MASK_INSTANCE_MULTI_HOLE_RECT.left},${MASK_INSTANCE_MULTI_HOLE_RECT.top};${MASK_INSTANCE_MULTI_HOLE_RECT.left},${MASK_INSTANCE_MULTI_HOLE_RECT.bottom};${MASK_INSTANCE_MULTI_HOLE_RECT.right},${MASK_INSTANCE_MULTI_HOLE_RECT.bottom};${MASK_INSTANCE_MULTI_HOLE_RECT.right},${MASK_INSTANCE_MULTI_HOLE_RECT.top}`,
        `contour\t2\tsolid\t${MASK_INSTANCE_MULTI_RECT_A.left}\t${MASK_INSTANCE_MULTI_RECT_A.top}\t${MASK_INSTANCE_MULTI_RECT_A.right}\t${MASK_INSTANCE_MULTI_RECT_A.bottom}\t4\t${MASK_INSTANCE_MULTI_RECT_A.left},${MASK_INSTANCE_MULTI_RECT_A.top};${MASK_INSTANCE_MULTI_RECT_A.right},${MASK_INSTANCE_MULTI_RECT_A.top};${MASK_INSTANCE_MULTI_RECT_A.right},${MASK_INSTANCE_MULTI_RECT_A.bottom};${MASK_INSTANCE_MULTI_RECT_A.left},${MASK_INSTANCE_MULTI_RECT_A.bottom}`,
        `contour\t3\tsolid\t${MASK_INSTANCE_MULTI_RECT_B.left}\t${MASK_INSTANCE_MULTI_RECT_B.top}\t${MASK_INSTANCE_MULTI_RECT_B.right}\t${MASK_INSTANCE_MULTI_RECT_B.bottom}\t4\t${MASK_INSTANCE_MULTI_RECT_B.left},${MASK_INSTANCE_MULTI_RECT_B.top};${MASK_INSTANCE_MULTI_RECT_B.right},${MASK_INSTANCE_MULTI_RECT_B.top};${MASK_INSTANCE_MULTI_RECT_B.right},${MASK_INSTANCE_MULTI_RECT_B.bottom};${MASK_INSTANCE_MULTI_RECT_B.left},${MASK_INSTANCE_MULTI_RECT_B.bottom}`,
        `masked\t${MASK_INSTANCE_MULTI_MASKED_RECT.left},${MASK_INSTANCE_MULTI_MASKED_RECT.top},${MASK_INSTANCE_MULTI_MASKED_RECT.right},${MASK_INSTANCE_MULTI_MASKED_RECT.bottom},1,1,4`,
        "document\t#FFFFFF\t550\t400\thtmlcanvas",
    ].join("\n");
    assert.throws(() => assertInstanceMultiContourMaskReadback(base, "movie clip"), /inner mask item type/);
    const clip = base.replace("maskInstance\tg_mask_multi\tgraphic", "maskInstance\tg_mask_multi\tmovie clip");
    assert.doesNotThrow(() => assertInstanceMultiContourMaskReadback(clip, "movie clip"));
});

test("symbol-tween readback accepts a MovieClip mask item and rejects a mismatched type", () => {
    const graphic = symbolTweenMaskReadback();
    assert.throws(() => assertSymbolTweenMaskReadback(graphic, "classic", "movie clip"), /mask item type/);
    const start = `${MASK_SYMBOL_TWEEN_MASK_X.start},${MASK_SYMBOL_TWEEN_MASK_X.y}`;
    const clip = graphic
        .replace(
            `maskInstance\tmask\t1,0,0,1,${start}\tg_mask_inner\tgraphic`,
            `maskInstance\tmask\t1,0,0,1,${start}\tmc_mask_inner\tmovie clip`,
        )
        .replace("inner\tg_mask_inner", "inner\tmc_mask_inner");
    assert.doesNotThrow(() => assertSymbolTweenMaskReadback(clip, "classic", "movie clip"));
});

test("stage Motion mask helpers accept the live sample and reject one-field mutations", () => {
    const readback = [
        "layer\tmask_shape\tmask\t\t1\t4",
        "layer\tmasked_shape\tmasked\tmask_shape\t1\t4",
        "symbol\tg_mask_inner\tgraphic\t1\t0,0,80,60,1,1,4",
        "masked\t20,20,520,220,1,1,4\tshape",
        "pose\t0\t40\t60\tmotion object\t0\t3",
        "pose\t1\t93.3\t60\tmotion object\t0\t3",
        "pose\t2\t146.65\t60\tmotion object\t0\t3",
        "pose\t3\t200\t60\tmotion object\t3\t1",
        "document\t#FFFFFF\t550\t400\thtmlcanvas\t4",
    ].join("\n");
    const poses = assertStageMotionMaskReadback(readback);
    const keys = [40, 93.3, 146.65, 200].map((left, index) => ({
        t: index,
        h: 1,
        s: [
            {
                v: [
                    [left, 60],
                    [left + 80, 60],
                    [left + 80, 120],
                    [left, 120],
                ],
            },
        ],
    }));
    keys.push({ t: 4, h: 1, s: [keys[3].s[0]] });
    const animation = { layers: [{ hasMask: true, masksProperties: [{ mode: "a", pt: { a: 1, k: keys } }] }] };
    assert.doesNotThrow(() => assertStageMotionMaskJson(animation, poses));
    assert.throws(
        () => assertStageMotionMaskReadback(readback.replace("pose\t3\t200\t60", "pose\t3\t190\t60")),
        /terminal pose x/,
    );
    const shifted = {
        ...animation,
        layers: [
            {
                hasMask: true,
                masksProperties: [
                    {
                        mode: "a",
                        pt: {
                            a: 1,
                            k: keys.map((key, index) =>
                                index === 0 ? { ...key, s: [{ v: key.s[0].v.map(([x, y]) => [x + 5, y]) }] } : key,
                            ),
                        },
                    },
                ],
            },
        ],
    };
    assert.throws(() => assertStageMotionMaskJson(shifted, poses), /follows the sampled pose/);
});

test("hoisted MovieClip mask helpers accept the live sample and reject one-field mutations", () => {
    const readback = [
        "stagePose\t1,0,0,1,20,20",
        "outer\tg_hoist_host\tgraphic\t1\t1",
        "outerLayer\tレイヤー_1\tnormal\t",
        "clip\t1,0,0,1,40,40\tclip_masked\tmovie clip",
        "clipTimeline\t2\t2",
        "clipLayer\tmask_shape\tmask\t",
        "clipLayer\tmasked_shape\tmasked\tmask_shape",
        "maskInstance\t1,0,0,1,10,10\tg_mask_plain\tgraphic\t0,0,80,60,1,1,4",
        "masked\t0,0,60,40,1,1,4",
        "document\t#FFFFFF\t550\t400\thtmlcanvas\t2",
    ].join("\n");
    assert.doesNotThrow(() => assertHoistedMovieClipMaskReadback(readback));
    const animation = {
        layers: [{ refId: "comp_clip_masked", ks: { p: { k: [60, 60, 0] } } }],
        assets: [
            {
                id: "comp_clip_masked",
                layers: [
                    {
                        hasMask: true,
                        masksProperties: [
                            {
                                mode: "a",
                                pt: {
                                    a: 0,
                                    k: {
                                        v: [
                                            [10, 70],
                                            [90, 70],
                                            [90, 10],
                                            [10, 10],
                                        ],
                                    },
                                },
                            },
                        ],
                    },
                ],
            },
            { id: "comp_g_hoist_host", layers: [] },
        ],
    };
    assert.doesNotThrow(() => assertHoistedMovieClipMaskJson(animation));
    assert.throws(
        () => assertHoistedMovieClipMaskReadback(readback.replace("1,0,0,1,10,10", "1,0,0,1,11,10")),
        /mask instance x/,
    );
    const wrongHost = {
        ...animation,
        assets: animation.assets.map((asset) =>
            asset.id === "comp_g_hoist_host" ? { id: asset.id, layers: [{ ty: 4 }] } : asset,
        ),
    };
    assert.throws(() => assertHoistedMovieClipMaskJson(wrongHost), /host comp is empty/);
});

test("symbol-tween mask fixture emits syntactically valid JSFL", async () => {
    const code = buildSymbolTweenMaskFixtureCode("file:///tmp/lottie-mask-symbol-tween-smoke.fla");
    assert.match(code, /String\.fromCharCode\(10\)/);
    assert.match(code, /openItem\("graphic", "g_mask_inner"\)/);
    assert.match(code, /openItem\("graphic", "g_content_inner"\)/);
    assert.match(code, /authorMaskMove\(\)/);
    assert.match(code, /authorContentMove\(\)/);
    assert.match(code, /createMotionTween\(0, LAST\)/);
    assert.doesNotMatch(code, /JSON\./);
    const directory = await mkdtemp(join(tmpdir(), "mask-symbol-tween-jsfl-"));
    const scriptPath = join(directory, "fixture.js");
    await writeFile(scriptPath, code);
    try {
        const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
        assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("motion-tween mask fixture emits syntactically valid JSFL", async () => {
    const code = buildSymbolTweenMaskFixtureCode("file:///tmp/lottie-mask-motion-tween-smoke.fla", "motion");
    assert.match(code, /var KIND = "motion"/);
    assert.match(code, /createMotionObject\(0, LAST \+ 1\)/);
    assert.match(code, /function authorMotion\(/);
    assert.match(code, /function putChannel\(/);
    assert.doesNotMatch(code, /JSON\./);
    const directory = await mkdtemp(join(tmpdir(), "mask-motion-tween-jsfl-"));
    const scriptPath = join(directory, "fixture.js");
    await writeFile(scriptPath, code);
    try {
        const checked = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
        assert.equal(checked.status, 0, `generated JSFL is not parseable: ${checked.stderr}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

/**
 * Builds the readback rows the live Classic-tweened symbol mask fixture returns.
 * @returns {string} Tab-delimited readback text.
 */
function symbolTweenMaskReadback() {
    const last = 3;
    return [
        "stagePose\tmask\t1,0,0,1,20,20",
        "stagePose\tcontent\t1,0,0,1,20,240",
        "outer\tmask\tsym_mask_tween\tgraphic\t4",
        "outer\tcontent\tsym_content_tween\tgraphic\t4",
        "layer\tmask\tmask_shape\tmask\t\t1",
        "layer\tmask\tmasked_shape\tmasked\tmask_shape\t1",
        "layer\tcontent\tmask_shape\tmask\t\t1",
        "layer\tcontent\tmasked_shape\tmasked\tmask_shape\t1",
        `span\tmask\t0\t${last}\tmotion\t0`,
        `span\tcontent\t0\t${last}\tmotion\t0`,
        `pose\tmask\t0\t1,0,0,1,${MASK_SYMBOL_TWEEN_MASK_X.start},${MASK_SYMBOL_TWEEN_MASK_X.y}\t${MASK_SYMBOL_TWEEN_MASK_X.start}\t${MASK_SYMBOL_TWEEN_MASK_X.y}\tmotion\t0`,
        `pose\tmask\t${last}\t1,0,0,1,${MASK_SYMBOL_TWEEN_MASK_X.end},${MASK_SYMBOL_TWEEN_MASK_X.y}\t${MASK_SYMBOL_TWEEN_MASK_X.end}\t${MASK_SYMBOL_TWEEN_MASK_X.y}\tnone\t${last}`,
        "pose\tcontent\t0\t1,0,0,1,0,0\t0\t0\tmotion\t0",
        `pose\tcontent\t${last}\t1,0,0,1,40,0\t40\t0\tnone\t${last}`,
        `maskInstance\tmask\t1,0,0,1,${MASK_SYMBOL_TWEEN_MASK_X.start},${MASK_SYMBOL_TWEEN_MASK_X.y}\tg_mask_inner\tgraphic`,
        "maskInstance\tcontent\t1,0,0,1,20,20\tg_mask_inner\tgraphic",
        `masked\tmask\tshape\t1,0,0,1,0,0\t${MASK_SYMBOL_TWEEN_MASKED_RECT.left},${MASK_SYMBOL_TWEEN_MASKED_RECT.top},${MASK_SYMBOL_TWEEN_MASKED_RECT.right},${MASK_SYMBOL_TWEEN_MASKED_RECT.bottom},1,1,4`,
        "masked\tcontent\tinstance\t1,0,0,1,0,0\t",
        `inner\tg_mask_inner\t1\t1,0,0,1,0,0\t${MASK_SYMBOL_TWEEN_SHAPE.left},${MASK_SYMBOL_TWEEN_SHAPE.top},${MASK_SYMBOL_TWEEN_SHAPE.right},${MASK_SYMBOL_TWEEN_SHAPE.bottom},1,1,4`,
        `inner\tg_content_inner\t1\t1,0,0,1,0,0\t${MASK_SYMBOL_TWEEN_CONTENT_RECT.left},${MASK_SYMBOL_TWEEN_CONTENT_RECT.top},${MASK_SYMBOL_TWEEN_CONTENT_RECT.right},${MASK_SYMBOL_TWEEN_CONTENT_RECT.bottom},1,1,4`,
        "document\t#FFFFFF\t550\t400\thtmlcanvas\t4",
    ].join("\n");
}

/** Reads the axis-aligned bounds of one quad.
 * @param {number[][]} quad Corner points.
 * @returns {{left:number,top:number,right:number,bottom:number}} Bounds.
 */
function symbolTweenBounds(quad) {
    const xs = quad.map(([x]) => x);
    const ys = quad.map(([, y]) => y);
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

test("symbol-tween mask readback derives both moving windows", () => {
    const poses = assertSymbolTweenMaskReadback(symbolTweenMaskReadback());
    // Stage (20,20) + mask instance (40,20) over the 80x60 contour.
    const start = symbolTweenBounds(poses.mask.startQuad);
    const end = symbolTweenBounds(poses.mask.endQuad);
    assert.ok(Math.abs(start.left - 60) <= 1 && Math.abs(start.right - 140) <= 1, JSON.stringify(start));
    assert.ok(Math.abs(end.left - 220) <= 1 && Math.abs(end.right - 300) <= 1, JSON.stringify(end));
    // Stage (20,240) + static mask instance (20,20) over the same contour.
    const staticMask = symbolTweenBounds(poses.content.staticWindow);
    assert.ok(Math.abs(staticMask.left - 40) <= 1 && Math.abs(staticMask.top - 260) <= 1, JSON.stringify(staticMask));
    const contentEnd = symbolTweenBounds(poses.content.endQuad);
    assert.ok(Math.abs(contentEnd.left - 60) <= 1 && Math.abs(contentEnd.right - 120) <= 1, JSON.stringify(contentEnd));
    assert.throws(
        () =>
            assertSymbolTweenMaskReadback(
                symbolTweenMaskReadback().replace("span\tmask\t0\t3\tmotion\t0", "span\tmask\t0\t3\tshape\t0"),
            ),
        /span kind/,
    );
    assert.throws(
        () =>
            assertSymbolTweenMaskReadback(
                symbolTweenMaskReadback().replace(
                    `pose\tmask\t3\t1,0,0,1,${MASK_SYMBOL_TWEEN_MASK_X.end},${MASK_SYMBOL_TWEEN_MASK_X.y}\t${MASK_SYMBOL_TWEEN_MASK_X.end}\t${MASK_SYMBOL_TWEEN_MASK_X.y}\tnone\t3`,
                    `pose\tmask\t3\t1,0,0,1,${MASK_SYMBOL_TWEEN_MASK_X.end},${MASK_SYMBOL_TWEEN_MASK_X.y}\t${MASK_SYMBOL_TWEEN_MASK_X.end}\t${MASK_SYMBOL_TWEEN_MASK_X.y}\tmotion\t0`,
                ),
            ),
        /terminal keyframe/,
    );
    assert.equal(symbolTweenMaskPoses(symbolTweenMaskReadback()).mask.startQuad.length, 4);
});

test("symbol-tween mask JSON assertion checks the animated and static comps", () => {
    const poses = symbolTweenMaskPoses(symbolTweenMaskReadback());
    /** Builds one animated mask property with one hold key per frame.
     * @param {number[][]} start Start window quad.
     * @param {number[][]} end End window quad.
     * @returns {object} Lottie mask property.
     */
    const animated = (start, end) => ({
        mode: "a",
        pt: {
            a: 1,
            k: [
                { t: 0, s: [{ c: true, v: start }], h: 1 },
                { t: 1, s: [{ c: true, v: start }], h: 1 },
                { t: 2, s: [{ c: true, v: end }], h: 1 },
                { t: 3, s: [{ c: true, v: end }], h: 1 },
                { t: 4, s: [{ c: true, v: end }] },
            ],
        },
    });
    /** Builds one static mask property.
     * @param {number[][]} quad Window quad.
     * @returns {object} Lottie mask property.
     */
    const staticMask = (quad) => ({ mode: "a", pt: { a: 0, k: { c: true, v: quad } } });
    const maskComp = {
        id: "comp_sym_mask_tween",
        layers: [{ hasMask: true, masksProperties: [animated(poses.mask.localStart, poses.mask.localEnd)] }],
    };
    const contentComp = {
        id: "comp_sym_content_tween",
        layers: [
            {
                hasMask: true,
                masksProperties: [staticMask(poses.content.localStatic)],
                shapes: [{ ty: "gr", it: [{ ty: "sh", ks: { a: 1, k: [] } }] }],
            },
        ],
    };
    const animation = { assets: [maskComp, contentComp] };
    assert.doesNotThrow(() => assertSymbolTweenMaskJson(animation, poses));
    const staticMaskComp = {
        ...maskComp,
        layers: [{ hasMask: true, masksProperties: [staticMask(poses.mask.localStart)] }],
    };
    assert.throws(() => assertSymbolTweenMaskJson({ assets: [staticMaskComp, contentComp] }, poses), /per-frame keys/);
    const shifted = {
        ...contentComp,
        layers: [{ ...contentComp.layers[0], masksProperties: [staticMask(poses.mask.startQuad)] }],
    };
    assert.throws(() => assertSymbolTweenMaskJson({ assets: [maskComp, shifted] }, poses), /static instance/);
});

/**
 * Builds the readback rows the live Motion-tweened symbol mask fixture returns.
 * @returns {string} Tab-delimited readback text.
 */
function symbolTweenMaskMotionReadback() {
    return symbolTweenMaskReadback()
        .replace("span\tmask\t0\t3\tmotion\t0", "span\tmask\t0\t3\tmotion object\t0")
        .replace("span\tcontent\t0\t3\tmotion\t0", "span\tcontent\t0\t3\tmotion object\t0")
        .replace(
            `pose\tmask\t3\t1,0,0,1,${MASK_SYMBOL_TWEEN_MASK_X.end},${MASK_SYMBOL_TWEEN_MASK_X.y}\t${MASK_SYMBOL_TWEEN_MASK_X.end}\t${MASK_SYMBOL_TWEEN_MASK_X.y}\tnone\t3`,
            `pose\tmask\t3\t1,0,0,1,${MASK_SYMBOL_TWEEN_MASK_X.end},${MASK_SYMBOL_TWEEN_MASK_X.y}\t${MASK_SYMBOL_TWEEN_MASK_X.end}\t${MASK_SYMBOL_TWEEN_MASK_X.y}\tmotion object\t3`,
        )
        .replace(
            "pose\tcontent\t3\t1,0,0,1,40,0\t40\t0\tnone\t3",
            "pose\tcontent\t3\t1,0,0,1,40,0\t40\t0\tmotion object\t3",
        );
}

test("motion-tween mask readback requires the Motion span type", () => {
    const poses = assertSymbolTweenMaskReadback(symbolTweenMaskMotionReadback(), "motion");
    assert.equal(poses.mask.startQuad.length, 4);
    // The same rows fail the Classic assertion because their span/terminal types differ.
    assert.throws(() => assertSymbolTweenMaskReadback(symbolTweenMaskMotionReadback()), /span kind/);
    assert.throws(() => assertSymbolTweenMaskReadback(symbolTweenMaskReadback(), "motion"), /span kind/);
});

test("motion-tween mask JSON assertion requires every mask key to advance", () => {
    const poses = symbolTweenMaskPoses(symbolTweenMaskMotionReadback());
    /** Shifts one quad horizontally.
     * @param {number[][]} quad Window.
     * @param {number} dx Offset.
     * @returns {number[][]} Shifted window.
     */
    const shift = (quad, dx) => quad.map(([x, y]) => [x + dx, y]);
    /** Builds the animated mask keys of one comp.
     * @param {number[][]} start Start window.
     * @param {number[][]} end End window.
     * @returns {object[]} Mask keys.
     */
    const keys = (start, end) => [
        { t: 0, s: [{ c: true, v: start }], h: 1 },
        { t: 1, s: [{ c: true, v: shift(start, 60) }], h: 1 },
        { t: 2, s: [{ c: true, v: shift(end, -60) }], h: 1 },
        { t: 3, s: [{ c: true, v: end }], h: 1 },
        { t: 4, s: [{ c: true, v: end }] },
    ];
    /** Builds one animated comp.
     * @param {object[]} maskKeys Mask keys.
     * @returns {object} Comp asset.
     */
    const comp = (maskKeys) => ({
        id: "comp_sym_mask_tween",
        layers: [{ hasMask: true, masksProperties: [{ mode: "a", pt: { a: 1, k: maskKeys } }] }],
    });
    const contentComp = {
        id: "comp_sym_content_tween",
        layers: [
            {
                hasMask: true,
                masksProperties: [{ mode: "a", pt: { a: 0, k: { c: true, v: poses.content.localStatic } } }],
                shapes: [{ ty: "gr", it: [{ ty: "sh", ks: { a: 1, k: [] } }] }],
            },
        ],
    };
    const moving = comp(keys(poses.mask.localStart, poses.mask.localEnd));
    assert.doesNotThrow(() => assertSymbolTweenMaskJson({ assets: [moving, contentComp] }, poses, "motion"));
    // A mask whose frame 1 still shows the start pose (a stale element matrix) fails the Motion check.
    const stale = comp([
        { t: 0, s: [{ c: true, v: poses.mask.localStart }], h: 1 },
        { t: 1, s: [{ c: true, v: poses.mask.localStart }], h: 1 },
        { t: 2, s: [{ c: true, v: poses.mask.localEnd }], h: 1 },
        { t: 3, s: [{ c: true, v: poses.mask.localEnd }], h: 1 },
        { t: 4, s: [{ c: true, v: poses.mask.localEnd }] },
    ]);
    assert.throws(
        () => assertSymbolTweenMaskJson({ assets: [stale, contentComp] }, poses, "motion"),
        /advances on frame 1/,
    );
});
