// Main, later-range and stroke sections of the real-Animate Lottie smoke scenario (not in CI).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import { createSavedAs3Document } from "../../smoke-lib.mjs";
import {
    addStrokeComparisonFixtures,
    addTransformedSymbolFixture,
    createMovingRectangleFixture,
    FRAME_COUNT,
    FRAME_RATE,
    HEIGHT,
    WIDTH,
} from "./fixtures.mjs";
import {
    captureAnimateFrames,
    compareOpenGraphRender,
    compareStrokeBand,
    expectedPersistentSymbolDiagnostics,
    findShapeLayer,
    inspectSymbolPlayback,
    requireToolSuccess,
    shapeItems,
} from "./harness.mjs";
import { renderAndCompare } from "./player.mjs";

/** Creates the main fixture document and compares its exported frames with Animate.
 * @param ctx Shared scenario context.
 * @returns Resolves when the main comparison is recorded.
 */
export async function runRenderSection(ctx) {
    const {
        runJsfl,
        runValue,
        runExportLottie,
        outputDir,
        animatePngDir,
        lottieDir,
        renderedDir,
        differenceDir,
        logPath,
    } = ctx;
    const document = await createSavedAs3Document(
        runJsfl,
        pathToFileURL(join(outputDir, "lottie-render-smoke.fla")).href,
        "",
    );
    ctx.document = document;
    await createMovingRectangleFixture(runValue, document.pathURI);
    const sameLayerOrder = await addTransformedSymbolFixture(runValue, document.pathURI);
    await writeFile(join(outputDir, "same-layer-elements.txt"), `${sameLayerOrder}\n`);
    console.log(`Animate same-layer element order: ${sameLayerOrder}`);
    assert.equal(sameLayerOrder, "shape\tinstance:lottie_loop", "Animate's element 0 is the rear element");
    const symbolReadback = await inspectSymbolPlayback(runJsfl, document.pathURI);
    await writeFile(join(outputDir, "symbol-playback-readback.tsv"), `${symbolReadback}\n`);
    const playbackRows = symbolReadback.split("\n").map((line) => line.split("\t"));
    for (let frame = 0; frame < FRAME_COUNT; frame++) {
        const readback = playbackRows.find((row) => row[0] === "smoke_color_effect" && Number(row[1]) === frame);
        assert.equal(readback?.[4], "advanced", `Animate colorMode at parent frame ${frame}`);
        assert.equal(readback?.[5], "0", `Animate alpha amount at parent frame ${frame}`);
        const matrixReadback = playbackRows.find(
            (row) => row[0] === "smoke_matrix_degenerate" && Number(row[1]) === frame,
        );
        assert.ok(matrixReadback, `Animate degenerate matrix exists at parent frame ${frame}`);
        const determinant =
            Number(matrixReadback[7]) * Number(matrixReadback[10]) -
            Number(matrixReadback[8]) * Number(matrixReadback[9]);
        assert.ok(Math.abs(determinant) <= 0.0001, `Animate reports a degenerate matrix at parent frame ${frame}`);
    }
    for (const name of [
        "smoke_graphic_loop",
        "smoke_graphic_once",
        "smoke_graphic_once_short",
        "smoke_graphic_single",
        "smoke_graphic_long",
    ]) {
        assert.deepEqual(
            playbackRows.filter((row) => row[0] === name).map((row) => Number(row[2])),
            Array(FRAME_COUNT).fill(2),
            `Animate ${name} firstFrame remains fixed across parent frames`,
        );
        assert.deepEqual(
            playbackRows.filter((row) => row[0] === name).map((row) => row[13]),
            Array(FRAME_COUNT).fill("-1"),
            `Animate ${name} leaves lastFrame at its default sentinel`,
        );
    }

    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir }),
        "export_lottie via execute_write",
    );
    assert.equal(exported.frameCount, FRAME_COUNT);
    assert.equal(exported.width, WIDTH);
    assert.equal(exported.height, HEIGHT);
    assert.equal(exported.frameRate, FRAME_RATE);
    const expectedSymbolDiagnostics = expectedPersistentSymbolDiagnostics(1, FRAME_COUNT);
    for (const diagnostic of expectedSymbolDiagnostics) {
        assert.ok(
            exported.diagnostics.some(
                (item) =>
                    item.frame === diagnostic.frame && item.layer === diagnostic.layer && item.kind === diagnostic.kind,
            ),
            `missing expected real-Animate symbol diagnostic: ${JSON.stringify(diagnostic)}`,
        );
    }
    await writeFile(join(outputDir, "symbol-diagnostics.json"), `${JSON.stringify(exported.diagnostics, null, 2)}\n`);
    const animationPath = resolve(exported.path);
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assert.equal(animation.op - animation.ip, FRAME_COUNT);
    assert.equal(animation.w, WIDTH);
    assert.equal(animation.h, HEIGHT);
    // The MovieClip fixture is one shared precomp layer; its remap holds the stop() frame.
    const movieLayer = animation.layers.find((layer) => layer.refId === "comp_lottie_movie");
    assert.ok(movieLayer, "MovieClip fixture exports one shared precomp layer");
    assert.equal(movieLayer.nm, "lottie_movie");
    const movieRemap = movieLayer.tm;
    assert.ok(movieRemap?.a === 1, "MovieClip playback is an animated time remap");
    /**
     * Reads one time-remap value as its symbol-local frame.
     * @param secondValue Stored seconds array.
     * @returns Frame number rounded to the nearest frame.
     */
    const remapFrame = (secondValue) => Math.round(secondValue[0] * FRAME_RATE);
    assert.deepEqual(
        movieRemap.k.map(({ t, s }) => [t, remapFrame(s)]),
        [
            [0, 0],
            [2, 2],
            [11, 2],
        ],
        "MovieClip loops 0,1,2 and its third keyframe stop() holds frame 2",
    );
    const movieAsset = animation.assets.find(({ id }) => id === "comp_lottie_movie");
    assert.equal(movieAsset?.layers.length, 1, "the MovieClip definition carries one inner layer");
    assert.equal(movieAsset.layers[0].op, 3, "the definition keeps its three inner frames");
    assert.ok(
        !exported.diagnostics.some((item) => item.layer === "smoke_movieclip" && item.kind === "frame-script"),
        "supported MovieClip stop script has no diagnostic",
    );
    const nestedInstance = animation.layers.find((layer) => layer.refId === "comp_lottie_nested_outer");
    if (nestedInstance) {
        // Centered symbol content would clip in a precomp viewport; this export may keep the
        // flattened shape instead, so only assert the precomp shape when it is present.
        assert.ok(
            Math.abs(nestedInstance.ks.r.k - 30) <= 0.001,
            `the outer instance keeps its 30-degree rotation, got ${nestedInstance.ks.r.k}`,
        );
        const nestedAsset = animation.assets.find(({ id }) => id === "comp_lottie_nested_outer");
        const nestedChild = nestedAsset?.layers.find((layer) => layer.refId === "comp_lottie_loop");
        assert.equal(nestedChild?.tm?.a, 1, "the nested child is a precomp layer with a playback remap");
    }
    assert.ok(
        !exported.diagnostics.some((item) => item.layer === "smoke_nested"),
        "supported nested Graphic has no diagnostic",
    );
    assert.ok(
        animation.layers.some((layer) =>
            shapeItems(layer)[0]?.ks?.k.some((key) => key.s[0].o.some(([x, y]) => x !== 0 || y !== 0)),
        ),
        "the stage Oval must export as a curved Lottie path",
    );
    await writeFile(join(outputDir, "animation.json"), `${JSON.stringify(animation, null, 2)}\n`);

    const animateFrames = await captureAnimateFrames(runJsfl, document.pathURI, FRAME_COUNT, animatePngDir);
    ctx.renderResult = await renderAndCompare(
        animation,
        ctx.browserMetadata.playerBytes,
        ctx.browserMetadata.browserPath,
        animateFrames,
        {
            outputDir,
            renderedDir,
            differenceDir,
            logPath,
            frameCount: FRAME_COUNT,
        },
    );
    // A flattened MovieClip exports as a shape layer; lottie-web ignored its static layer opacity without a group.
    const staticAlphaLayer = animation.layers.find(
        (layer) => layer.ty === 4 && layer.ks.o?.a === 0 && Math.abs(layer.ks.o.k - 50) <= 1,
    );
    assert.ok(staticAlphaLayer, "Static-alpha MovieClip exports as a shape layer with opacity near 50%");
    const animateAlpha = PNG.sync.read(await readFile(animateFrames[0]));
    const lottieAlpha = PNG.sync.read(await readFile(join(renderedDir, "frame-00.png")));
    let compared = 0;
    let difference = 0;
    for (let y = 300; y < 380; y++) {
        for (let x = 0; x < 100; x++) {
            const offset = (y * animateAlpha.width + x) * 4;
            // 50% alpha is 127 in an Animate PNG (verification-runs/flat-clip-alpha-as3-20261127T015557Z).
            // Only the 50% instance draws translucent pixels here; skip empty, opaque and edge pixels of others.
            const alpha = animateAlpha.data[offset + 3];
            if (alpha < 120 || alpha > 135) {
                continue;
            }
            /**
             * Composites one PNG channel over white.
             * @param {PNG} png Decoded PNG.
             * @param {number} channel RGB channel index.
             * @returns {number} Channel value over white.
             */
            const white = (png, channel) =>
                (png.data[offset + channel] * png.data[offset + 3]) / 255 + 255 * (1 - png.data[offset + 3] / 255);
            for (let channel = 0; channel < 3; channel++) {
                difference += Math.abs(white(animateAlpha, channel) - white(lottieAlpha, channel));
            }
            compared++;
        }
    }
    assert.ok(compared > 100, "Static-alpha MovieClip must draw in the Animate capture");
    assert.ok(difference / (compared * 3) <= 20, "Static-alpha region differs between Animate and lottie-web");
    console.log(`Lottie player ${ctx.renderResult.playerVersion}; SHA-256 ${ctx.browserMetadata.sha256}`);
    console.log(`Evidence: ${outputDir}`);
}

/** Compares a later frame range that starts mid-playback.
 * @param ctx Shared scenario context.
 * @returns Resolves when the later-range comparison is recorded.
 */
export async function runLaterRangeSection(ctx) {
    const { runJsfl, runExportLottie, document, outputDir, logPath } = ctx;
    // A later range starts mid-playback: both 15-frame Graphics hold firstFrame 2, so stage frame 10
    // is their inner frame 11. A range-relative remap that ignored the offset would render frame 2.
    const laterRangeStart = FRAME_COUNT - 2; // 1-based frame 10, zero-based 9
    const laterRangeDir = join(outputDir, "later-range");
    await Promise.all([
        mkdir(join(laterRangeDir, "animate-png"), { recursive: true }),
        mkdir(join(laterRangeDir, "lottie"), { recursive: true }),
        mkdir(join(laterRangeDir, "lottie-png"), { recursive: true }),
        mkdir(join(laterRangeDir, "difference-png"), { recursive: true }),
    ]);
    const laterExport = requireToolSuccess(
        await runExportLottie({
            outputDir: join(laterRangeDir, "lottie"),
            startFrame: laterRangeStart,
            endFrame: laterRangeStart + 2,
        }),
        "export_lottie later frame range via execute_write",
    );
    assert.deepEqual(laterExport.diagnostics, expectedPersistentSymbolDiagnostics(laterRangeStart, 3));
    const laterAnimation = JSON.parse(await readFile(laterExport.path, "utf8"));
    for (const [refId, innerFrame] of [
        ["comp_lottie_long", 11],
        ["comp_lottie_once", 11],
    ]) {
        const precomp = laterAnimation.layers.find((layer) => layer.refId === refId);
        assert.ok(precomp, `later range exports the ${refId} precomp`);
        const remap = precomp.tm?.k;
        const start = Array.isArray(remap) ? remap[0]?.s?.[0] : remap;
        assert.ok(
            Math.abs(start * FRAME_RATE - innerFrame) < 0.01,
            `${refId} must start at inner frame ${innerFrame}, got ${start * FRAME_RATE}`,
        );
    }
    const laterFrames = await captureAnimateFrames(
        runJsfl,
        document.pathURI,
        3,
        join(laterRangeDir, "animate-png"),
        laterRangeStart - 1,
    );
    const laterResult = await renderAndCompare(
        laterAnimation,
        ctx.browserMetadata.playerBytes,
        ctx.browserMetadata.browserPath,
        laterFrames,
        {
            outputDir: laterRangeDir,
            renderedDir: join(laterRangeDir, "lottie-png"),
            differenceDir: join(laterRangeDir, "difference-png"),
            logPath,
            frameCount: 3,
        },
    );
    await writeFile(
        join(laterRangeDir, "summary.json"),
        `${JSON.stringify({ startFrame: laterRangeStart, frames: laterResult.frames }, null, 2)}\n`,
    );
    console.log(`Later frame range from ${laterRangeStart} compared at the range start.`);
}

/** Adds stroke fixtures and compares stroke, corner and open-path renders.
 * @param ctx Shared scenario context.
 * @returns Resolves when the stroke comparisons are recorded.
 */
export async function runStrokeSection(ctx) {
    const { runJsfl, runValue, runExportLottie, document, outputDir, animatePngDir, lottieDir, renderedDir } = ctx;
    // Runs after the render comparison so its evidence is already kept; frame 13 is outside the compared range.
    const strokeFixtures = await addStrokeComparisonFixtures(runValue, document.pathURI);
    const strokeExport = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir, startFrame: FRAME_COUNT + 1, endFrame: FRAME_COUNT + 3 }),
        "export_lottie stroked rectangle via execute_write",
    );
    assert.deepEqual(strokeExport.diagnostics, expectedPersistentSymbolDiagnostics(FRAME_COUNT + 1, 3));
    const strokeAnimation = JSON.parse(await readFile(strokeExport.path, "utf8"));
    for (const { join, left, top } of strokeFixtures.joins) {
        assert.ok(
            findShapeLayer(strokeAnimation, left, top)?.shapes.some(({ ty }) => ty === "st"),
            `dedicated ${join} shape layer exports a stroke item`,
        );
    }
    const alphaLayer = findShapeLayer(strokeAnimation, strokeFixtures.alpha.left, strokeFixtures.alpha.top);
    assert.ok(
        alphaLayer?.shapes.some(({ ty }) => ty === "st"),
        "Dedicated translucent shape exports a stroke item",
    );
    const varyingOpacity = alphaLayer?.shapes
        .find(({ ty }) => ty === "st")
        ?.o?.k.filter(({ s }) => Array.isArray(s))
        .map(({ s }) => s[0]);
    assert.deepEqual(varyingOpacity?.slice(0, 3), [50, 100, 25]);
    const fillLayer = findShapeLayer(strokeAnimation, 450, 100);
    assert.equal(fillLayer?.shapes.find(({ ty }) => ty === "fl")?.o?.k?.[0]?.s?.[0], 50);
    const noFillLayer = findShapeLayer(
        strokeAnimation,
        strokeFixtures.closedNoFill.left,
        strokeFixtures.closedNoFill.top,
    );
    assert.equal(noFillLayer?.shapes.find(({ ty }) => ty === "sh")?.ks?.k?.[0]?.s?.[0]?.c, true);
    assert.ok(noFillLayer?.shapes.some(({ ty }) => ty === "st"));
    assert.ok(!noFillLayer?.shapes.some(({ ty }) => ty === "fl"));
    const capValues = { none: 1, round: 2, square: 3 };
    for (const { cap, left, top } of strokeFixtures.openCaps) {
        const layer = findShapeLayer(strokeAnimation, left, top);
        assert.equal(layer?.shapes.find(({ ty }) => ty === "sh")?.ks?.k?.[0]?.s?.[0]?.c, false);
        assert.equal(layer?.shapes.find(({ ty }) => ty === "st")?.lc, capValues[cap]);
        assert.ok(!layer?.shapes.some(({ ty }) => ty === "fl"));
    }
    // Slots are shared across exported frames, so the curve (different cap/join) exports alone.
    const curveExport = requireToolSuccess(
        await runExportLottie({
            outputDir: join(lottieDir, "open-curve"),
            startFrame: FRAME_COUNT + 4,
            endFrame: FRAME_COUNT + 4,
        }),
        "export_lottie open curve via execute_write",
    );
    assert.deepEqual(curveExport.diagnostics, expectedPersistentSymbolDiagnostics(FRAME_COUNT + 4, 1));
    const curveAnimation = JSON.parse(await readFile(curveExport.path, "utf8"));
    const reverseExport = requireToolSuccess(
        await runExportLottie({
            outputDir: join(lottieDir, "open-curve-reversed"),
            startFrame: FRAME_COUNT + 5,
            endFrame: FRAME_COUNT + 5,
        }),
        "export_lottie reversed open curve via execute_write",
    );
    assert.deepEqual(reverseExport.diagnostics, expectedPersistentSymbolDiagnostics(FRAME_COUNT + 5, 1));
    const reverseAnimation = JSON.parse(await readFile(reverseExport.path, "utf8"));
    for (const [animationData, left, top, control] of [
        [curveAnimation, 440, 180, [480, 245]],
        [reverseAnimation, 440, 270, [480, 335]],
    ]) {
        const path = findShapeLayer(animationData, left, top)?.shapes.find(({ ty }) => ty === "sh")?.ks?.k?.[0]?.s?.[0];
        assert.equal(path?.v?.length, 2);
        // A quadratic exports exactly as a cubic whose tangents are 2/3 of the way to the control point,
        // whichever endpoint the first half-edge starts at.
        const [v0, v1] = path.v;
        /**
         * Compares two numbers within a small tolerance.
         * @param {number} a First value.
         * @param {number} b Second value.
         * @returns {boolean} Whether they match.
         */
        const near = (a, b) => Math.abs(a - b) < 0.01;
        assert.ok(
            near(path.o[0][0], ((control[0] - v0[0]) * 2) / 3) && near(path.o[0][1], ((control[1] - v0[1]) * 2) / 3),
        );
        assert.ok(
            near(path.i[1][0], ((control[0] - v1[0]) * 2) / 3) && near(path.i[1][1], ((control[1] - v1[1]) * 2) / 3),
        );
    }
    const openCurveLayer = findShapeLayer(curveAnimation, strokeFixtures.openCurve.left, strokeFixtures.openCurve.top);
    const openCurvePath = openCurveLayer?.shapes.find(({ ty }) => ty === "sh")?.ks?.k?.[0]?.s?.[0];
    assert.equal(openCurvePath?.c, false);
    assert.equal(openCurvePath?.v?.length, 2);
    assert.ok(
        openCurvePath?.i?.some(([x, y]) => x !== 0 || y !== 0),
        "open curve exports an incoming tangent",
    );
    assert.ok(
        openCurvePath?.o?.some(([x, y]) => x !== 0 || y !== 0),
        "open curve exports an outgoing tangent",
    );
    assert.ok(openCurveLayer?.shapes.some(({ ty }) => ty === "st"));
    assert.ok(!openCurveLayer?.shapes.some(({ ty }) => ty === "fl"));
    const graphFixtures = [];
    for (const fixture of [strokeFixtures.openChain, strokeFixtures.openBranch]) {
        const tag = fixture === strokeFixtures.openChain ? "open-chain" : "open-branch";
        const graphExport = requireToolSuccess(
            await runExportLottie({
                outputDir: join(lottieDir, tag),
                startFrame: fixture.frame + 1,
                endFrame: fixture.frame + 1,
            }),
            `export_lottie ${tag} via execute_write`,
        );
        assert.deepEqual(graphExport.diagnostics, [], `${tag} exports without diagnostics`);
        const graphAnimation = JSON.parse(await readFile(graphExport.path, "utf8"));
        const graphPaths = graphAnimation.layers.map((layer) => ({
            layer,
            path: shapeItems(layer).find(({ ty }) => ty === "sh")?.ks?.k?.[0]?.s?.[0],
        }));
        assert.ok(
            graphPaths.every(({ path }) => path?.c === false),
            `${tag} paths remain open`,
        );
        assert.ok(graphPaths.every(({ layer }) => shapeItems(layer).some(({ ty }) => ty === "st")));
        assert.ok(graphPaths.every(({ layer }) => !shapeItems(layer).some(({ ty }) => ty === "fl")));
        if (tag === "open-chain") {
            assert.equal(graphPaths.length, 1, "curve-and-line chain exports as one continuous path");
            assert.equal(graphPaths[0].path.v.length, 4, "three-edge chain has four vertices");
            assert.ok(
                graphPaths[0].path.i.some(([x, y]) => x !== 0 || y !== 0) &&
                    graphPaths[0].path.o.some(([x, y]) => x !== 0 || y !== 0),
                "the quadratic segment exports incoming and outgoing tangents",
            );
        } else {
            assert.equal(graphPaths.length, 3, "T junction exports one open path for each branch chain");
            assert.ok(graphPaths.every(({ path }) => path.v.length === 2));
        }
        graphFixtures.push(
            await compareOpenGraphRender(
                runJsfl,
                document.pathURI,
                graphAnimation,
                ctx.browserMetadata.playerBytes,
                ctx.browserMetadata.browserPath,
                fixture,
                tag,
                { animatePngDir, renderedDir },
            ),
        );
    }
    await writeFile(
        join(outputDir, "open-graph-render-comparison.json"),
        `${JSON.stringify(graphFixtures, null, 2)}\n`,
    );
    const strokeBand = await compareStrokeBand(
        runJsfl,
        document.pathURI,
        strokeAnimation,
        ctx.browserMetadata.playerBytes,
        ctx.browserMetadata.browserPath,
        strokeFixtures,
        { animatePngDir, renderedDir },
    );
    await writeFile(join(outputDir, "stroke-band-comparison.json"), `${JSON.stringify(strokeBand, null, 2)}\n`);
    await writeFile(
        join(outputDir, "stroke-join-comparison.json"),
        `${JSON.stringify(strokeBand.joinCorners, null, 2)}\n`,
    );
}
