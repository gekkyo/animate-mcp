// Real-Animate smoke test (not in CI). Read docs/animate-quirks.md and SMOKE_TESTS.md first; run via `npm run smoke:live` (lint + VM tests + replay gate). Raw: `npm run build && LOTTIE_WEB_PATH=/path/to/lottie.min.js LOTTIE_BROWSER_PATH=/path/to/chrome node server/verification/smoke/scenarios/smoke-lottie-render.mjs`.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { PNG } from "pngjs";
import { isAnimateRunning } from "../../../dist/runtime/animate-launcher.js";
import { registerRunJsfl } from "../../../dist/tools/core/run-jsfl.js";
import { registerExportLottie } from "../../../dist/tools/lottie/export-lottie.js";
import { registerPublish } from "../../../dist/tools/output/publish.js";
import {
    movieClipSummary,
    runMovieClipComparison,
    runMovieClipEdgeComparison,
    runMovieClipSwitchComparison,
    runMovieClipTweenSizeComparison,
} from "../lib/lottie/movieclip/assertions.mjs";
import {
    addStrokeComparisonFixtures,
    addTransformedSymbolFixture,
    createMovingRectangleFixture,
    FRAME_COUNT,
    FRAME_RATE,
    HEIGHT,
    WIDTH,
} from "../lib/lottie/render/fixtures.mjs";
import { PLAYER_SHA256, PLAYER_VERSION, renderAndCompare } from "../lib/lottie/render/player.mjs";
import { runTweenComparison } from "../lib/lottie/tween/assertions.mjs";
import { TWEEN_FIXTURES } from "../lib/lottie/tween/fixtures.mjs";
import {
    closeDocumentByPath,
    createSavedAs3Document,
    createSavedHtmlCanvasDocument,
    toolHandler,
} from "../lib/smoke-lib.mjs";

const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));
const BUNDLED_PLAYER = fileURLToPath(new URL("../../assets/lottie.min.js", import.meta.url));
const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
// Optional fixture subset for a focused re-probe: LOTTIE_FIXTURES=group-holds,hold-size.
const fixtureFilter = (process.env.LOTTIE_FIXTURES ?? "").split(",").filter(Boolean);
for (const name of fixtureFilter) {
    assert.ok(name in TWEEN_FIXTURES, `unknown LOTTIE_FIXTURES entry: ${name}`);
}
const outputDir = join(REPOSITORY, "verification-runs", `lottie-render-${runId}`);
const animatePngDir = join(outputDir, "animate-png");
const lottieDir = join(outputDir, "lottie");
const renderedDir = join(outputDir, "lottie-png");
const differenceDir = join(outputDir, "difference-png");
const logPath = join(outputDir, "smoke.log");
const callsPath = join(outputDir, "mcp-calls.jsonl");
const tweenDir = join(outputDir, "tween");

/** Returns the text of the first tool response item.
 * @param result Tool response.
 * @returns Error text or an empty string.
 */
function toolMessage(result) {
    return result?.content?.find((item) => item?.type === "text")?.text ?? "";
}

/** Records a tool invocation and its result, including failures.
 * @param name Registered tool name.
 * @param args Tool arguments.
 * @param invoke Tool invocation.
 * @returns Tool result.
 */
async function loggedCall(name, args, invoke) {
    const record = {
        at: new Date().toISOString(),
        entrance: name === "export_lottie" ? "execute_write" : "run_jsfl",
        tool: name,
        args,
    };
    try {
        const result = await invoke();
        record.result = result;
        await appendFile(callsPath, `${JSON.stringify(record)}\n`);
        return result;
    } catch (error) {
        record.error = String(error?.stack ?? error);
        await appendFile(callsPath, `${JSON.stringify(record)}\n`);
        throw error;
    }
}

/** Calls a tool and throws when MCP reports an error.
 * @param result MCP tool result.
 * @param operation Description for assertion failures.
 * @returns Structured tool result.
 */
function requireToolSuccess(result, operation) {
    assert.equal(result?.isError, undefined, `${operation}: ${toolMessage(result)}`);
    assert.ok(result?.structuredContent, `${operation} returned no structured content`);
    return result.structuredContent;
}

/** Builds expected diagnostics from the persistent unsupported symbol fixtures.
 * @param startFrame First exported frame, 1-based.
 * @param frameCount Number of frames in the export range.
 * @returns Expected diagnostics in export order.
 */
function expectedPersistentSymbolDiagnostics(startFrame, frameCount) {
    return [
        ...Array.from({ length: frameCount }, (_, index) => [
            { frame: startFrame + index, layer: "smoke_matrix_degenerate", kind: "matrix" },
            { frame: startFrame + index, layer: "smoke_color_effect", kind: "color-effect" },
        ]).flat(),
        // The text Graphic is now one symbol definition, so its diagnostic is symbol-local and
        // carries the inner layer name.
        { frame: 1, layer: "lottie_text_layer", kind: "text" },
    ];
}

/** Runs JSFL through the smoke client's run_jsfl tool.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param code JSFL source.
 * @param operation Operation description.
 * @returns JSFL primitive result.
 */
async function runValue(runJsfl, code, operation) {
    const result = requireToolSuccess(await runJsfl({ code }), operation);
    return result.result;
}

/** Confirms local player/browser prerequisites without downloading anything.
 * @returns Player source bytes, checksum, and executable browser path.
 */
async function checkRenderPrerequisites() {
    const playerPath = process.env.LOTTIE_WEB_PATH || BUNDLED_PLAYER;
    const browserPath = process.env.LOTTIE_BROWSER_PATH;
    if (!browserPath) {
        throw new Error("BLOCKED: set LOTTIE_BROWSER_PATH to an approved local Chrome; no files are downloaded.");
    }
    const resolvedPlayerPath = resolve(playerPath);
    const resolvedBrowserPath = resolve(browserPath);
    const [playerInfo, browserInfo] = await Promise.all([
        stat(resolvedPlayerPath),
        stat(resolvedBrowserPath),
        access(resolvedPlayerPath, constants.R_OK),
        access(resolvedBrowserPath, constants.X_OK),
    ]).then((results) => results);
    assert.ok(playerInfo.isFile(), "LOTTIE_WEB_PATH must be a file");
    assert.ok(browserInfo.isFile(), "LOTTIE_BROWSER_PATH must be an executable file");
    const playerBytes = await readFile(resolvedPlayerPath);
    const sha256 = createHash("sha256").update(playerBytes).digest("hex");
    assert.equal(sha256, PLAYER_SHA256, `Unexpected lottie-web ${PLAYER_VERSION} SHA-256`);
    return { playerBytes, playerPath: resolvedPlayerPath, browserPath: resolvedBrowserPath, sha256 };
}

/** Shortest wait for the first Run; a modal dialog blocks JSFL indefinitely. */
const PING_TIMEOUT_MS = 10_000;

/** Fails fast when Animate does not answer the first Run, usually because a modal dialog blocks it.
 * @param runJsfl Wrapped run_jsfl handler.
 * @returns The reachability preflight result.
 */
async function pingAnimate(runJsfl) {
    const pending = runValue(
        runJsfl,
        "(function () { return typeof fl !== 'undefined' && !!fl.documents; })()",
        "Animate reachability preflight",
    );
    let timer;
    const unresponsive = new Promise((_, reject) => {
        timer = setTimeout(() => {
            const error = new Error(
                "Animate is not responding: check for a modal dialog (auto-recovery, library name conflict) and close it",
            );
            error.code = "ANIMATE_UNRESPONSIVE";
            reject(error);
        }, PING_TIMEOUT_MS);
        timer.unref();
    });
    try {
        return await Promise.race([pending, unresponsive]);
    } finally {
        clearTimeout(timer);
    }
}

/** Records instance playback and matrix values across parent keyframes.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param pathURI Exact disposable document URI.
 * @returns One tab-delimited record per symbol instance and parent frame.
 */
async function inspectSymbolPlayback(runJsfl, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM(), timeline = doc.getTimeline(), oldFrame = timeline.currentFrame, rows = [];
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected document during symbol playback inspection");
        try {
            for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
                var layer = timeline.layers[layerIndex];
                if (String(layer.name).indexOf("smoke_graphic_") !== 0 &&
                    layer.name !== "smoke_movieclip" && layer.name !== "smoke_color_effect" &&
                    layer.name !== "smoke_matrix_degenerate") continue;
                for (var frameIndex = 0; frameIndex < ${FRAME_COUNT}; frameIndex++) {
                    var frame = layer.frames[frameIndex], instance = frame && frame.elements && frame.elements[0];
                    if (!instance) continue;
                    timeline.currentFrame = frameIndex;
                    var matrix = instance.matrix;
                    rows.push([layer.name, frameIndex, instance.firstFrame, instance.loop, instance.colorMode,
                        instance.colorAlphaPercent, instance.rotation,
                        matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty, instance.lastFrame].join("\\t"));
                }
            }
            return rows.join("\\n");
        } finally { timeline.currentFrame = oldFrame; }
    })()`;
    return String(await runValue(runJsfl, code, "inspect Graphic frame progression"));
}

/** Captures each frame with Animate's PNG exporter into the evidence directory.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param pathURI Exact disposable document URI.
 * @param frameCount Number of frames to capture from firstFrame.
 * @param directory Evidence directory for the PNG files.
 * @param firstFrame Zero-based first timeline frame to capture.
 * @returns Paths to all captured PNG files.
 */
async function captureAnimateFrames(
    runJsfl,
    pathURI,
    frameCount = FRAME_COUNT,
    directory = animatePngDir,
    firstFrame = 0,
) {
    const framePaths = Array.from({ length: frameCount }, (_, frame) =>
        join(directory, `frame-${String(frame).padStart(2, "0")}.png`),
    );
    const uris = framePaths.map((path) => pathToFileURL(path).href);
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active document before Lottie PNG capture"); var timeline = doc.getTimeline(), oldFrame = timeline.currentFrame, uris = ${JSON.stringify(uris)}; try { for (var frame = 0; frame < uris.length; frame++) { timeline.currentFrame = ${firstFrame} + frame; if (!doc.exportPNG(uris[frame], true, true) || !FLfile.exists(uris[frame])) throw new Error("Animate PNG export failed at frame " + (${firstFrame} + frame)); } return uris.join("\\n"); } finally { timeline.currentFrame = oldFrame; } })()`;
    const result = String(await runValue(runJsfl, code, "capture Animate reference PNGs"));
    assert.deepEqual(result.split("\n"), uris, "Animate returned unexpected reference PNG paths");
    return framePaths;
}

/** Finds the exported shape layer whose first path starts at the fixture's left/top (both, since fixtures share columns).
 * @param animation Lottie JSON.
 * @param left Minimum x of the fixture's first path.
 * @param top Minimum y of the fixture's first path.
 * @returns The matching Lottie layer, or undefined.
 */
function findShapeLayer(animation, left, top) {
    return animation.layers.find((candidate) => {
        const vertices = candidate.shapes?.find(({ ty }) => ty === "sh")?.ks?.k?.[0]?.s?.[0]?.v;
        return (
            vertices &&
            Math.min(...vertices.map(([x]) => x)) === left &&
            Math.min(...vertices.map(([, y]) => y)) === top
        );
    });
}

/** Captures the dedicated stroke frame from Animate and lottie-web for band-pixel comparison.
 * @param runJsfl Wrapped run_jsfl tool handler.
 * @param pathURI Exact disposable document URI.
 * @param animation Lottie animation containing the stroke frame.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param fixtures Animate-readback stroke fixtures and their stage positions.
 * @returns Expected and rendered red stroke-band pixel counts.
 */
async function compareStrokeBand(runJsfl, pathURI, animation, playerBytes, browserPath, fixtures) {
    const referencePath = join(animatePngDir, "stroke-band.png");
    const referenceURI = pathToFileURL(referencePath).href;
    const capture = await runValue(
        runJsfl,
        `(function(){var doc=fl.getDocumentDOM();if(!doc||doc.pathURI!==${JSON.stringify(pathURI)})throw new Error("Unexpected document before stroke PNG capture");var t=doc.getTimeline(),old=t.currentFrame;try{t.currentFrame=${FRAME_COUNT};if(!doc.exportPNG(${JSON.stringify(referenceURI)},true,true)||!FLfile.exists(${JSON.stringify(referenceURI)}))throw new Error("Stroke reference PNG export failed");return true}finally{t.currentFrame=old}})()`,
        "capture Animate stroke-band PNG",
    );
    assert.equal(capture, true);
    let browser;
    try {
        browser = await chromium.launch({ headless: true, executablePath: browserPath });
        const page = await browser.newPage({
            viewport: { width: animation.w, height: animation.h },
            deviceScaleFactor: 1,
        });
        await page.setContent(
            `<div id="stage" style="width:${animation.w}px;height:${animation.h}px;background:white"></div>`,
        );
        await page.addScriptTag({ content: playerBytes.toString("utf8") });
        await page.evaluate((data) => {
            const instance = globalThis.lottie.loadAnimation({
                container: globalThis.document.getElementById("stage"),
                renderer: "svg",
                loop: false,
                autoplay: false,
                animationData: data,
            });
            globalThis.__strokeLottie = instance;
        }, animation);
        await page.waitForFunction(() => globalThis.__strokeLottie?.isLoaded, undefined, { timeout: 10000 });
        await page.evaluate(() => globalThis.__strokeLottie.goToAndStop(0, true));
        const renderedPath = join(renderedDir, "stroke-band.png");
        const renderedPng = PNG.sync.read(await page.locator("#stage").screenshot({ omitBackground: false }));
        await writeFile(renderedPath, PNG.sync.write(renderedPng));
        /** Counts red pixels in a bounded region.
         * @param png Decoded PNG image.
         * @param region Region bounds.
         * @returns Number of red band pixels.
         */
        const countRedPixels = (png, region) => {
            let count = 0;
            for (let y = region.top; y <= region.bottom; y++) {
                for (let x = region.left; x <= region.right; x++) {
                    const offset = (y * png.width + x) * 4;
                    if (png.data[offset] > 150 && png.data[offset + 1] < 80 && png.data[offset + 2] < 80) {
                        count++;
                    }
                }
            }
            return count;
        };
        const animatePng = PNG.sync.read(await readFile(referencePath));
        const bandRegion = { left: 35, top: 35, right: 105, bottom: 105 };
        const expectedBand = countRedPixels(animatePng, bandRegion);
        const actualBand = countRedPixels(renderedPng, bandRegion);
        assert.ok(
            expectedBand > 0 && actualBand > 0,
            `Stroke band pixels missing: Animate=${expectedBand}, Lottie=${actualBand}`,
        );
        assert.ok(
            Math.abs(expectedBand - actualBand) <= Math.max(12, expectedBand * 0.15),
            "Stroke band pixel counts differ",
        );

        const joinEnums = { miter: 1, round: 2, bevel: 3 };
        const cornerComparisons = fixtures.joins.map(({ join, left, top }) => {
            const expectedLj = joinEnums[join];
            assert.ok(expectedLj, `Unexpected Animate join readback: ${join}`);
            const layer = findShapeLayer(animation, left, top);
            assert.ok(layer, `No Lottie shape layer found at x=${left}, y=${top}`);
            const stroke = layer.shapes.find(({ ty }) => ty === "st");
            assert.equal(stroke?.lj, expectedLj, `${join} Animate readback must map to exported lj`);
            const cornerRegion = { left: left - 20, top: top - 20, right: left - 1, bottom: top - 1 };
            const animateRedPixels = countRedPixels(animatePng, cornerRegion);
            const lottieRedPixels = countRedPixels(renderedPng, cornerRegion);
            assert.ok(
                Math.abs(animateRedPixels - lottieRedPixels) <= Math.max(12, animateRedPixels * 0.15),
                `${join} corner pixels differ: Animate=${animateRedPixels}, Lottie=${lottieRedPixels}`,
            );
            return { join, lj: stroke.lj, animateRedPixels, lottieRedPixels, region: cornerRegion };
        });
        const miterPixels = cornerComparisons.find(({ join }) => join === "miter").animateRedPixels;
        for (const join of ["round", "bevel"]) {
            const otherPixels = cornerComparisons.find((item) => item.join === join).animateRedPixels;
            assert.ok(
                Math.abs(miterPixels - otherPixels) >= 15,
                `Fixture does not distinguish miter and ${join} corners: ${miterPixels} vs ${otherPixels}`,
            );
        }
        const alphaLayer = findShapeLayer(animation, fixtures.alpha.left, fixtures.alpha.top);
        const alphaStroke = alphaLayer?.shapes.find(({ ty }) => ty === "st");
        assert.ok(alphaStroke, "Dedicated translucent shape exports a stroke item");
        const opacity = alphaStroke.o?.k;
        const opacityValues = Array.isArray(opacity) ? opacity.map(({ s }) => s?.[0]) : [opacity];
        assert.ok(
            opacityValues.some((value) => Math.abs(value - 50) <= 1),
            `#FF000080 must export stroke opacity near 50%, got ${JSON.stringify(opacity)}`,
        );
        const alphaRegion = { left: 460, top: 17, right: 500, bottom: 25 };
        let comparedPixels = 0;
        let colorDifference = 0;
        for (let y = alphaRegion.top; y <= alphaRegion.bottom; y++) {
            for (let x = alphaRegion.left; x <= alphaRegion.right; x++) {
                const offset = (y * animatePng.width + x) * 4;
                /**
                 * Composites one channel over white, since Animate's PNG keeps transparency.
                 * @param {{data: Uint8Array}} png Decoded image.
                 * @param {number} channel RGB channel index.
                 * @returns {number} Channel value over white.
                 */
                const overWhite = (png, channel) => {
                    const alpha = png.data[offset + 3] / 255;
                    return png.data[offset + channel] * alpha + 255 * (1 - alpha);
                };
                if (overWhite(animatePng, 1) > 245) {
                    continue;
                }
                for (let channel = 0; channel < 3; channel++) {
                    colorDifference += Math.abs(overWhite(animatePng, channel) - overWhite(renderedPng, channel));
                }
                comparedPixels++;
            }
        }
        assert.ok(comparedPixels > 0, "Animate translucent stroke band has sample pixels");
        const meanColorDifference = colorDifference / (comparedPixels * 3);
        assert.ok(
            meanColorDifference <= 20,
            `Translucent stroke pixels differ: mean RGB error=${meanColorDifference.toFixed(2)}`,
        );
        return {
            animateRedPixels: expectedBand,
            lottieRedPixels: actualBand,
            animatePng: referencePath,
            lottiePng: renderedPath,
            joinCorners: cornerComparisons,
            translucentStroke: {
                color: fixtures.alpha.color,
                opacity: opacity,
                comparedPixels,
                meanColorDifference,
                region: alphaRegion,
            },
        };
    } finally {
        await browser?.close();
    }
}

/** Compares an isolated open-graph stroke against lottie-web by red-pixel coverage.
 * @param runJsfl Wrapped run_jsfl tool handler.
 * @param pathURI Exact disposable document URI.
 * @param animation Single-frame Lottie animation.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param fixture Open graph frame and comparison bounds.
 * @param tag Evidence filename and diagnostic label.
 * @returns Animate/Lottie red-pixel counts and image paths.
 */
async function compareOpenGraphRender(runJsfl, pathURI, animation, playerBytes, browserPath, fixture, tag) {
    const referencePath = join(animatePngDir, `${tag}-animate.png`);
    const referenceURI = pathToFileURL(referencePath).href;
    const capture = await runValue(
        runJsfl,
        `(function(){var doc=fl.getDocumentDOM();if(!doc||doc.pathURI!==${JSON.stringify(pathURI)})throw new Error("Unexpected document before open graph PNG capture");var timeline=doc.getTimeline(),oldFrame=timeline.currentFrame;try{timeline.currentFrame=${fixture.frame};if(!doc.exportPNG(${JSON.stringify(referenceURI)},true,true)||!FLfile.exists(${JSON.stringify(referenceURI)}))throw new Error("Open graph reference PNG export failed");return true}finally{timeline.currentFrame=oldFrame}})()`,
        `capture Animate ${tag} PNG`,
    );
    assert.equal(capture, true);
    let browser;
    try {
        browser = await chromium.launch({ headless: true, executablePath: browserPath });
        const page = await browser.newPage({
            viewport: { width: animation.w, height: animation.h },
            deviceScaleFactor: 1,
        });
        await page.setContent(
            `<div id="stage" style="width:${animation.w}px;height:${animation.h}px;background:white"></div>`,
        );
        await page.addScriptTag({ content: playerBytes.toString("utf8") });
        await page.evaluate((data) => {
            const instance = globalThis.lottie.loadAnimation({
                container: globalThis.document.getElementById("stage"),
                renderer: "svg",
                loop: false,
                autoplay: false,
                animationData: data,
            });
            globalThis.__openGraphLottie = instance;
        }, animation);
        await page.waitForFunction(() => globalThis.__openGraphLottie?.isLoaded, undefined, { timeout: 10000 });
        await page.evaluate(() => globalThis.__openGraphLottie.goToAndStop(0, true));
        const renderedPath = join(renderedDir, `${tag}-lottie.png`);
        const rendered = PNG.sync.read(await page.locator("#stage").screenshot({ omitBackground: false }));
        await writeFile(renderedPath, PNG.sync.write(rendered));
        const expected = PNG.sync.read(await readFile(referencePath));
        /** Counts red pixels inside the fixture's bounding box.
         * @param png Decoded image.
         * @returns Number of red pixels.
         */
        const countRedPixels = (png) => {
            let count = 0;
            for (let y = fixture.top; y <= fixture.bottom; y++) {
                for (let x = fixture.left; x <= fixture.right; x++) {
                    const offset = (y * png.width + x) * 4;
                    if (
                        png.data[offset] > 150 &&
                        png.data[offset + 1] < 100 &&
                        png.data[offset + 2] < 100 &&
                        png.data[offset + 3] > 0
                    ) {
                        count++;
                    }
                }
            }
            return count;
        };
        const animateRedPixels = countRedPixels(expected);
        const lottieRedPixels = countRedPixels(rendered);
        assert.ok(animateRedPixels > 0 && lottieRedPixels > 0, `${tag} red stroke missing in Animate or lottie-web`);
        assert.ok(
            Math.abs(animateRedPixels - lottieRedPixels) <= Math.max(20, animateRedPixels * 0.2),
            `${tag} stroke pixel counts differ: Animate=${animateRedPixels}, Lottie=${lottieRedPixels}`,
        );
        return { tag, animateRedPixels, lottieRedPixels, animatePng: referencePath, lottiePng: renderedPath };
    } finally {
        await browser?.close();
    }
}

await mkdir(join(REPOSITORY, "verification-runs"), { recursive: true });
await mkdir(outputDir);
await Promise.all([mkdir(animatePngDir), mkdir(lottieDir), mkdir(renderedDir), mkdir(differenceDir)]);
await writeFile(logPath, "");
await writeFile(callsPath, "");

let document;
const tweenDocuments = [];
const movieClipDocuments = [];
let browserMetadata;
let renderResult;
let failure;
let cleanupError;
let runJsfl;

try {
    browserMetadata = await checkRenderPrerequisites();
    assert.equal(await isAnimateRunning(), true, "Animate must already be running; refusing to launch it");

    const rawRunJsfl = toolHandler(registerRunJsfl);
    /**
     * Routes run_jsfl calls through the live MCP client and records their evidence.
     * @param args run_jsfl arguments.
     * @returns MCP run_jsfl response.
     */
    runJsfl = (args) => loggedCall("run_jsfl", args, () => rawRunJsfl(args));
    /**
     * Runs fixture JSFL through the live MCP client, with evidence logging.
     * @param code JSFL source.
     * @param operation Operation description.
     * @returns JSFL primitive result.
     */
    const runFixture = (code, operation) => runValue(runJsfl, code, operation);
    assert.equal(
        await pingAnimate(runJsfl),
        true,
        "Animate is running but run_jsfl is unreachable; refusing to create the smoke fixture",
    );
    const exportLottie = toolHandler(registerExportLottie);
    /**
     * Dispatches export_lottie through the live execute_write entrance and records the response.
     * @param args export_lottie arguments.
     * @returns MCP execute_write response.
     */
    const runExportLottie = (args) => loggedCall("export_lottie", args, () => exportLottie(args));
    document = await createSavedAs3Document(
        runJsfl,
        pathToFileURL(join(outputDir, "lottie-render-smoke.fla")).href,
        "",
    );
    await createMovingRectangleFixture(runFixture, document.pathURI);
    const sameLayerOrder = await addTransformedSymbolFixture(runFixture, document.pathURI);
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
            layer.shapes?.[0]?.ks.k.some((key) => key.s[0].o.some(([x, y]) => x !== 0 || y !== 0)),
        ),
        "the stage Oval must export as a curved Lottie path",
    );
    await writeFile(join(outputDir, "animation.json"), `${JSON.stringify(animation, null, 2)}\n`);

    const animateFrames = await captureAnimateFrames(runJsfl, document.pathURI);
    renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        animateFrames,
        {
            outputDir,
            renderedDir,
            differenceDir,
            logPath,
            frameCount: FRAME_COUNT,
        },
    );
    console.log(`Lottie player ${renderResult.playerVersion}; SHA-256 ${browserMetadata.sha256}`);
    console.log(`Evidence: ${outputDir}`);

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
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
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

    // Runs after the render comparison so its evidence is already kept; frame 13 is outside the compared range.
    const strokeFixtures = await addStrokeComparisonFixtures(runFixture, document.pathURI);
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
            path: layer.shapes.find(({ ty }) => ty === "sh")?.ks?.k?.[0]?.s?.[0],
        }));
        assert.ok(
            graphPaths.every(({ path }) => path?.c === false),
            `${tag} paths remain open`,
        );
        assert.ok(graphPaths.every(({ layer }) => layer.shapes.some(({ ty }) => ty === "st")));
        assert.ok(graphPaths.every(({ layer }) => !layer.shapes.some(({ ty }) => ty === "fl")));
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
                browserMetadata.playerBytes,
                browserMetadata.browserPath,
                fixture,
                tag,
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
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        strokeFixtures,
    );
    await writeFile(join(outputDir, "stroke-band-comparison.json"), `${JSON.stringify(strokeBand, null, 2)}\n`);
    await writeFile(
        join(outputDir, "stroke-join-comparison.json"),
        `${JSON.stringify(strokeBand.joinCorners, null, 2)}\n`,
    );

    // Classic tweens live in their own documents, split so a bulk stage read in one cannot leave the other stale.
    for (const [name, fixture] of Object.entries(TWEEN_FIXTURES)) {
        if (fixtureFilter.length > 0 && !fixtureFilter.includes(name)) {
            continue;
        }
        const fixtureDir = join(tweenDir, name);
        await Promise.all([
            mkdir(join(fixtureDir, "animate-png"), { recursive: true }),
            mkdir(join(fixtureDir, "lottie"), { recursive: true }),
        ]);
        const tweenDocument = await createSavedAs3Document(
            runJsfl,
            pathToFileURL(join(fixtureDir, "lottie-tween-smoke.fla")).href,
            "",
        );
        tweenDocuments.push(tweenDocument);
        await runTweenComparison({
            pathURI: tweenDocument.pathURI,
            tweenDir: fixtureDir,
            logPath,
            stage: { width: WIDTH, height: fixture.stageHeight, frameRate: FRAME_RATE },
            fixture,
            browserMetadata,
            runValue: (code, operation) => runValue(runJsfl, code, operation),
            runExportLottie,
            requireToolSuccess,
            toolMessage,
            captureAnimateFrames: (pathURI, count, directory) =>
                captureAnimateFrames(runJsfl, pathURI, count, directory),
        });
    }

    // A published Canvas movie is the only reference that shows MovieClip runtime playback;
    // Animate's authoring preview shows a MovieClip's first inner frame only.
    const movieClipDir = join(outputDir, "movieclip");
    await Promise.all([
        mkdir(join(movieClipDir, "lottie-png"), { recursive: true }),
        mkdir(join(movieClipDir, "difference-png"), { recursive: true }),
    ]);
    const movieClipDocument = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(movieClipDir, "lottie-movieclip-smoke.fla")).href,
    );
    movieClipDocuments.push(movieClipDocument);
    const movieClipResult = await runMovieClipComparison({
        document: movieClipDocument,
        outputDir: movieClipDir,
        browserMetadata,
        runValue: (code, operation) => runValue(runJsfl, code, operation),
        runExportLottie,
        requireToolSuccess,
        publishDocument: (args) => loggedCall("publish", args, () => toolHandler(registerPublish)(args)),
        renderAndCompare,
        logPath,
    });
    await writeFile(
        join(movieClipDir, "summary.json"),
        `${JSON.stringify(
            {
                publishedHtml: movieClipResult.htmlPath,
                animationPath: movieClipResult.animationPath,
                publishedFrames: movieClipResult.published,
                ...movieClipSummary(JSON.parse(await readFile(movieClipResult.animationPath, "utf8"))),
                frames: movieClipResult.frames,
                tweenBands: movieClipResult.tweenBands,
                subRange: movieClipResult.subRange,
                keyframeRange: movieClipResult.keyframeRange,
            },
            null,
            2,
        )}\n`,
    );
    console.log(`MovieClip runtime playback compared from the published Canvas capture (${movieClipDir}).`);

    // Size only (not gated): the MovieClip row against the same span baked by an unsupported rotation mode.
    const sizeDir = join(movieClipDir, "tween-size");
    await mkdir(sizeDir, { recursive: true });
    const sizeDocument = await createSavedAs3Document(
        runJsfl,
        pathToFileURL(join(sizeDir, "lottie-movieclip-tween-size.fla")).href,
        "",
    );
    movieClipDocuments.push(sizeDocument);
    const tweenSize = await runMovieClipTweenSizeComparison({
        document: sizeDocument,
        outputDir: sizeDir,
        runValue: (code, operation) => runValue(runJsfl, code, operation),
        runExportLottie,
        requireToolSuccess,
    });
    console.log(
        `MovieClip tween size: ${tweenSize.rowBytes} B row against ${tweenSize.bakedBytes} B baked (${Math.round(tweenSize.ratio * 100)}%).`,
    );

    // Every edges case is asserted to match the published capture, including the hoisted nested clips.
    const edgeDir = join(movieClipDir, "edges");
    await mkdir(join(edgeDir, "lottie-png"), { recursive: true });
    const edgeDocument = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(edgeDir, "lottie-movieclip-edges.fla")).href,
    );
    movieClipDocuments.push(edgeDocument);
    const edgeResult = await runMovieClipEdgeComparison({
        document: edgeDocument,
        outputDir: edgeDir,
        browserMetadata,
        runValue: (code, operation) => runValue(runJsfl, code, operation),
        runExportLottie,
        requireToolSuccess,
        publishDocument: (args) => loggedCall("publish", args, () => toolHandler(registerPublish)(args)),
        logPath,
    });
    await writeFile(
        join(edgeDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                publishedHtml: edgeResult.htmlPath,
                readback: edgeResult.readback,
                origin: edgeResult.origin,
                bands: edgeResult.bands,
                midAppearance: edgeResult.midAppearance,
                swapProbe: edgeResult.swapProbe,
            },
            null,
            2,
        )}\n`,
    );
    console.log(`MovieClip edges compared against the published capture (${edgeDir}).`);

    // A Graphic -> MovieClip behavior switch at a tween keyframe: one Canvas document whose export
    // starts at the switch frame, so a Graphic prefix outside the range can be counted or not.
    const switchDir = join(movieClipDir, "switch");
    await mkdir(join(switchDir, "lottie-png"), { recursive: true });
    const switchDocument = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(switchDir, "lottie-movieclip-switch.fla")).href,
    );
    movieClipDocuments.push(switchDocument);
    const switchResult = await runMovieClipSwitchComparison({
        document: switchDocument,
        outputDir: switchDir,
        browserMetadata,
        runValue: (code, operation) => runValue(runJsfl, code, operation),
        runExportLottie,
        requireToolSuccess,
        publishDocument: (args) => loggedCall("publish", args, () => toolHandler(registerPublish)(args)),
        renderAndCompare,
        logPath,
    });
    await writeFile(
        join(switchDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                publishedHtml: switchResult.htmlPath,
                readback: switchResult.readback,
                symbolTypeWrite: switchResult.symbolTypeWrite,
                publishedInnerAtSwitch: switchResult.publishedInnerAtSwitch,
                singleProbe: switchResult.singleProbe,
                bands: switchResult.bands,
            },
            null,
            2,
        )}\n`,
    );
    console.log(`MovieClip behavior switch compared against the published capture (${switchDir}).`);
} catch (error) {
    failure = error;
    if (Array.isArray(error?.frames)) {
        renderResult = { frames: error.frames, playerVersion: error.playerVersion };
    }
    console.error(`Lottie render smoke failed: ${error?.stack ?? error}`);
} finally {
    for (const owned of [...tweenDocuments, ...movieClipDocuments, document]) {
        if (owned) {
            try {
                await closeDocumentByPath(runJsfl ?? toolHandler(registerRunJsfl), owned.pathURI);
            } catch (error) {
                cleanupError ??= error;
                console.error(
                    `Disposable document cleanup failed for exact path ${owned.pathURI}: ${error?.stack ?? error}`,
                );
            }
        }
    }
    const summary = {
        status: failure || cleanupError ? "fail" : "pass",
        outputDir,
        documentPathURI: document?.pathURI ?? null,
        tweenDocumentPathURIs: tweenDocuments.map(({ pathURI }) => pathURI),
        movieClipDocumentPathURIs: movieClipDocuments.map(({ pathURI }) => pathURI),
        player: browserMetadata
            ? { version: PLAYER_VERSION, sha256: browserMetadata.sha256, path: browserMetadata.playerPath }
            : null,
        browserPath: browserMetadata?.browserPath ?? process.env.LOTTIE_BROWSER_PATH ?? null,
        // A filtered run is a dev-only partial probe, not full live evidence.
        tweenFixtureFilter: fixtureFilter.length > 0 ? fixtureFilter : null,
        frameCount: renderResult?.frames.length ?? 0,
        frames: renderResult?.frames ?? [],
        error: failure ? String(failure?.stack ?? failure) : null,
        cleanupError: cleanupError ? String(cleanupError?.stack ?? cleanupError) : null,
    };
    await writeFile(join(outputDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
}

if (failure || cleanupError) {
    if (failure?.code === "ANIMATE_UNRESPONSIVE") {
        // The unanswered Run keeps the MCP transport alive; the evidence is written, so stop now.
        console.error(`Lottie render smoke failed; evidence: ${outputDir}\n${failure.message}`);
        process.exit(1);
    }
    throw new AggregateError(
        [failure, cleanupError].filter(Boolean),
        `Lottie render smoke failed; evidence: ${outputDir}`,
    );
}
console.log(`Lottie render smoke passed; ${FRAME_COUNT} frames compared. Evidence: ${outputDir}`);
