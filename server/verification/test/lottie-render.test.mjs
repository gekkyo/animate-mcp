import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PNG } from "pngjs";
import { HEIGHT, WIDTH } from "../smoke/lib/lottie/render/fixtures.mjs";
import {
    assertMaskPixelsPng,
    assertMaskReadback,
    assertShapeTweenMaskJson,
    assertShapeTweenMaskPng,
    assertShapeTweenMaskReadback,
    assertTweenMovementMatchesReadback,
    buildShapeTweenMaskFixtureCode,
    buildStaticMaskFixtureCode,
    MASK_RECT,
    MASK_TWEEN_END_POINTS,
    MASK_TWEEN_FRAMES,
    MASK_TWEEN_MASKED_RECT,
    MASK_TWEEN_PROBES,
    MASK_TWEEN_START_RECT,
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
