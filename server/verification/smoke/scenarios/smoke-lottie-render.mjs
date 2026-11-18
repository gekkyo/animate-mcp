// Real-Animate smoke test (not in CI): `npm run build && LOTTIE_WEB_PATH=/path/to/lottie.min.js LOTTIE_BROWSER_PATH=/path/to/chrome node server/verification/smoke/scenarios/smoke-lottie-render.mjs`.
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
import { registerExportLottie } from "../../../dist/tools/timeline/export-lottie.js";
import { closeDocumentByPath, compareLottieFrames, createSavedAs3Document, toolHandler } from "../lib/smoke-lib.mjs";

const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));
const PLAYER_VERSION = "5.13.0";
const PLAYER_SHA256 = "64a21a840108667f30910048380a448504ae4b83839f404869674de8adf054f7";
const FRAME_COUNT = 12;
const WIDTH = 550;
const HEIGHT = 400;
const FRAME_RATE = 24;
const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
const outputDir = join(REPOSITORY, "verification-runs", `lottie-render-${runId}`);
const animatePngDir = join(outputDir, "animate-png");
const lottieDir = join(outputDir, "lottie");
const renderedDir = join(outputDir, "lottie-png");
const differenceDir = join(outputDir, "difference-png");
const logPath = join(outputDir, "smoke.log");
const callsPath = join(outputDir, "mcp-calls.jsonl");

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
    const playerPath = process.env.LOTTIE_WEB_PATH;
    const browserPath = process.env.LOTTIE_BROWSER_PATH;
    if (!playerPath || !browserPath) {
        throw new Error(
            "BLOCKED: set LOTTIE_WEB_PATH and LOTTIE_BROWSER_PATH to approved local files; no files are downloaded.",
        );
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

/** Creates a white 12-frame AS3 fixture with two overlapping moving rectangles per frame.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when Animate confirms fixture creation.
 */
async function createMovingRectangleFixture(runJsfl, pathURI) {
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active Lottie smoke document"); doc.backgroundColor = "#FFFFFF"; doc.width = ${WIDTH}; doc.height = ${HEIGHT}; doc.frameRate = ${FRAME_RATE}; var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null; if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke"); var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"); fill.style = "solid"; fill.color = "#000000"; stroke.style = "noStroke"; try { doc.setCustomFill(fill); doc.setCustomStroke(stroke); timeline.layers[0].name = "lottie_smoke_back"; var backLayerObject = timeline.layers[0]; var frontLayer = timeline.addNewLayer("lottie_smoke_front", "normal", true), backLayer = -1; for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) if (timeline.layers[layerIndex] === backLayerObject) backLayer = layerIndex; if (backLayer < 0) throw new Error("Could not find Lottie smoke back layer"); for (var key = 1; key < ${FRAME_COUNT}; key++) { timeline.currentLayer = backLayer; timeline.insertKeyframe(key); timeline.currentLayer = frontLayer; timeline.insertKeyframe(key); } for (var frame = 0; frame < ${FRAME_COUNT}; frame++) { var left = 40 + frame * 8; timeline.currentFrame = frame; timeline.currentLayer = backLayer; fill.color = "#000000"; doc.setCustomFill(fill); doc.addNewRectangle({left: left, top: 40, right: left + 60, bottom: 100}, 0, false, true); timeline.currentLayer = frontLayer; fill.color = "#800000"; doc.setCustomFill(fill); doc.addNewRectangle({left: left + 30, top: 70, right: left + 90, bottom: 130}, 0, false, true); } timeline.currentFrame = 0; var ovalLayer = timeline.addNewLayer("lottie_smoke_oval", "normal", true); timeline.currentLayer = ovalLayer; fill.color = "#008000"; doc.setCustomFill(fill); doc.addNewOval({left: 240, top: 40, right: 320, bottom: 120}, false, true); } catch (error) { operationError = String(error); } finally { try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); } catch (error) { restoreError = String(error); } } if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError); if (operationError) throw new Error(operationError); fl.setActiveWindow(doc); return true; })()`;
    assert.equal(await runValue(runJsfl, code, "create moving rectangle fixture"), true);
}

/** Adds animated Graphic/MovieClip and unsupported-content instances to the fixture.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when the symbol has been added.
 */
async function addTransformedSymbolFixture(runJsfl, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active Lottie smoke document");
        var timeline = doc.getTimeline(), fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        /** Creates a symbol with filled rectangle frames.
         * @param name Library item name.
         * @param count Number of frames.
         * @param color Rectangle fill color.
         * @param stroked Whether to add a visible stroke.
         * @param itemType Library symbol type.
         * @returns Nothing.
         */
        function makeGraphic(name, count, color, stroked, itemType) {
            if (!doc.library.addNewItem(itemType || "graphic", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var inner = doc.getTimeline();
            for (var key = 1; key < count; key++) { inner.currentLayer = 0; inner.insertKeyframe(key); }
            for (var frame = 0; frame < count; frame++) {
                inner.currentFrame = frame;
                fill.style = "solid"; fill.color = color; doc.setCustomFill(fill);
                stroke.style = stroked ? "solid" : "noStroke";
                if (stroked) { stroke.color = "#FF0000"; stroke.thickness = 3; }
                doc.setCustomStroke(stroke);
                var left = stroked ? 0 : 10 + frame * 3;
                doc.addNewRectangle({left: left, top: 0, right: left + 22, bottom: 25}, 0, false, !stroked);
            }
            doc.exitEditMode();
        }
        /** Creates a symbol containing an oval for curve-diagnostic coverage.
         * @param name Library item name.
         * @returns Nothing.
         */
        function makeOval(name) {
            if (!doc.library.addNewItem("graphic", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            doc.addNewOval({left: 0, top: 0, right: 30, bottom: 30}, false, true);
            doc.exitEditMode();
        }
        /** Creates a symbol containing text for text-diagnostic coverage.
         * @param name Library item name.
         * @returns Nothing.
         */
        function makeText(name) {
            if (!doc.library.addNewItem("graphic", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var inner = doc.getTimeline();
            inner.layers[0].name = name + "_layer";
            doc.addNewText({left: 0, top: 0, right: 80, bottom: 20});
            inner.layers[0].frames[0].elements[0].setTextString("unsupported");
            doc.exitEditMode();
        }
        /** Creates a two-layer symbol with overlapping red and blue rectangles.
         * @param name Library item name.
         * @returns Nothing.
         */
        function makeStackedGraphic(name) {
            if (!doc.library.addNewItem("graphic", name)) throw new Error("Could not create " + name);
            doc.library.editItem(name);
            var inner = doc.getTimeline();
            inner.layers[0].name = "stack_bottom";
            inner.addNewLayer("stack_top", "normal", true);
            var bottomIndex = -1, topIndex = -1;
            for (var layerIndex = 0; layerIndex < inner.layers.length; layerIndex++) {
                if (inner.layers[layerIndex].name === "stack_bottom") bottomIndex = layerIndex;
                if (inner.layers[layerIndex].name === "stack_top") topIndex = layerIndex;
            }
            if (bottomIndex < 0 || topIndex < 0) throw new Error("Could not find stacked symbol layers");
            inner.currentFrame = 0;
            inner.currentLayer = bottomIndex;
            fill.style = "solid"; fill.color = "#FF0000"; doc.setCustomFill(fill);
            doc.addNewRectangle({left: 0, top: 0, right: 60, bottom: 60}, 0, false, true);
            inner.currentLayer = topIndex;
            fill.color = "#0000FF"; doc.setCustomFill(fill);
            doc.addNewRectangle({left: 25, top: 25, right: 85, bottom: 85}, 0, false, true);
            doc.exitEditMode();
        }
        /** Places a symbol instance and applies optional playback, color and transform settings.
         * @param name Library item name.
         * @param layerName Stage timeline layer name.
         * @param x Stage x position.
         * @param y Stage y position.
         * @param loop Optional symbol playback mode.
         * @param firstFrame Optional zero-based inner frame.
         * @param colorMode Optional instance color mode.
         * @param rotation Optional rotation; enables the fixture's nonuniform scale too.
         * @returns The placed Animate symbol instance.
         */
        function place(name, layerName, x, y, loop, firstFrame, colorMode, rotation) {
            timeline = doc.getTimeline();
            timeline.currentFrame = 0;
            var layer = timeline.addNewLayer(layerName, "normal", true);
            timeline.currentLayer = layer;
            if (!doc.library.addItemToDocument({x: x, y: y}, name)) throw new Error("Could not place " + name);
            var instance = timeline.layers[layer].frames[0].elements[0];
            if (loop) instance.loop = loop;
            if (firstFrame !== undefined) instance.firstFrame = firstFrame;
            if (colorMode) {
                instance.colorMode = colorMode; instance.colorAlphaPercent = 0;
            }
            if (rotation !== undefined) {
                instance.rotation = rotation; instance.scaleX = 1.5; instance.scaleY = 0.8;
            }
            timeline.currentFrame = 0;
            return instance;
        }
        fill.style = "solid"; stroke.style = "noStroke"; doc.setCustomStroke(stroke);
        makeGraphic("lottie_loop", 3, "#008000", false);
        makeGraphic("lottie_once", 15, "#0000FF", false);
        makeGraphic("lottie_once_short", 3, "#FF00FF", false);
        makeGraphic("lottie_single", 3, "#008080", false);
        makeGraphic("lottie_long", 15, "#800080", false);
        makeGraphic("lottie_movie", 3, "#FF8000", false, "movie clip");
        makeGraphic("lottie_stroke", 1, "#000000", true);
        makeOval("lottie_curve");
        makeText("lottie_text");
        makeStackedGraphic("lottie_stacked");
        place("lottie_loop", "smoke_graphic_loop", 12, 160, "loop", 2, null, 30);
        place("lottie_once", "smoke_graphic_once", 130, 160, "play once", 2);
        place("lottie_once_short", "smoke_graphic_once_short", 12, 200, "play once", 2);
        place("lottie_single", "smoke_graphic_single", 250, 160, "single frame", 2);
        place("lottie_long", "smoke_graphic_long", 370, 160, "loop", 2);
        place("lottie_movie", "smoke_movieclip", 12, 240);
        place("lottie_movie", "smoke_matrix", 300, 300, null, undefined, null, 30);
        place("lottie_loop", "smoke_color_effect", -500, -500, null, undefined, "alpha");
        place("lottie_stroke", "smoke_inner_stroke", -500, -500);
        place("lottie_curve", "smoke_inner_curve", -500, -500);
        place("lottie_text", "smoke_inner_text", -500, -500);
        place("lottie_stacked", "smoke_symbol_stacking", 400, 260);
        var degenerate = place("lottie_loop", "smoke_matrix_degenerate", -500, -500);
        degenerate.scaleX = 0;
        if (!doc.library.addNewItem("graphic", "lottie_nested_outer")) throw new Error("Could not create nested parent");
        doc.library.editItem("lottie_nested_outer");
        timeline = doc.getTimeline();
        if (!doc.library.addItemToDocument({x: 0, y: 0}, "lottie_loop")) throw new Error("Could not add nested child");
        doc.exitEditMode();
        place("lottie_nested_outer", "smoke_nested", -500, -500);
        timeline = doc.getTimeline();
        timeline.currentFrame = 0;
        var mixedLayer = timeline.addNewLayer("smoke_same_layer_stack", "normal", true);
        timeline.currentLayer = mixedLayer;
        fill.style = "solid"; fill.color = "#FF0000"; doc.setCustomFill(fill);
        doc.addNewRectangle({left: 420, top: 260, right: 500, bottom: 340}, 0, false, true);
        if (!doc.library.addItemToDocument({x: 420, y: 260}, "lottie_loop")) {
            throw new Error("Could not add same-layer overlapping symbol");
        }
        var mixedElements = timeline.layers[mixedLayer].frames[0].elements;
        if (!mixedElements || mixedElements.length !== 2) {
            throw new Error("Same-layer fixture did not retain exactly two elements");
        }
        var mixedOrder = [];
        for (var elementIndex = 0; elementIndex < mixedElements.length; elementIndex++) {
            var mixedElement = mixedElements[elementIndex];
            mixedOrder.push(mixedElement.elementType === "instance"
                ? "instance:" + mixedElement.libraryItem.name
                : String(mixedElement.elementType));
        }
        doc.setCustomFill(fill); doc.setCustomStroke(stroke);
        return mixedOrder.join("\\t");
    })()`;
    return String(await runValue(runJsfl, code, "add transformed Graphic fixture"));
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
 * @returns Paths to all twelve captured PNG files.
 */
async function captureAnimateFrames(runJsfl, pathURI) {
    const framePaths = Array.from({ length: FRAME_COUNT }, (_, frame) =>
        join(animatePngDir, `frame-${String(frame).padStart(2, "0")}.png`),
    );
    const uris = framePaths.map((path) => pathToFileURL(path).href);
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active document before Lottie PNG capture"); var timeline = doc.getTimeline(), oldFrame = timeline.currentFrame, uris = ${JSON.stringify(uris)}; try { for (var frame = 0; frame < uris.length; frame++) { timeline.currentFrame = frame; if (!doc.exportPNG(uris[frame], true, true) || !FLfile.exists(uris[frame])) throw new Error("Animate PNG export failed at frame " + frame); } return uris.join("\\n"); } finally { timeline.currentFrame = oldFrame; } })()`;
    const result = String(await runValue(runJsfl, code, "capture Animate reference PNGs"));
    assert.deepEqual(result.split("\n"), uris, "Animate returned unexpected reference PNG paths");
    return framePaths;
}

/** Draws one stroked rectangle on a new blank keyframe after the moving-rectangle frames.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when Animate confirms the stroked rectangle was drawn.
 */
async function addStrokedRectangle(runJsfl, pathURI) {
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active document before stroked rectangle"); var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null; if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke"); var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"); fill.style = "solid"; fill.color = "#000000"; stroke.style = "solid"; stroke.color = "#FF0000"; stroke.thickness = 4; stroke.capType = "round"; stroke.joinType = "miter"; stroke.miterLimit = 3; try { doc.setCustomFill(fill); doc.setCustomStroke(stroke); var strokeLayer = timeline.addNewLayer("lottie_stroke_band", "normal", true); timeline.currentLayer = strokeLayer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT}; doc.addNewRectangle({left: 40, top: 40, right: 100, bottom: 100}, 0, false, false); } catch (error) { operationError = String(error); } finally { try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); } catch (error) { restoreError = String(error); } } if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError); if (operationError) throw new Error(operationError); return true; })()`;
    assert.equal(await runValue(runJsfl, code, "draw stroked rectangle"), true);
}

/** Captures the dedicated stroke frame from Animate and lottie-web for band-pixel comparison.
 * @param runJsfl Wrapped run_jsfl tool handler.
 * @param pathURI Exact disposable document URI.
 * @param animation Lottie animation containing the stroke frame.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @returns Expected and rendered red stroke-band pixel counts.
 */
async function compareStrokeBand(runJsfl, pathURI, animation, playerBytes, browserPath) {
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
        /** Counts red pixels in the rectangle's expected stroke-band region.
         * @param png Decoded PNG image.
         * @returns Number of red band pixels.
         */
        const countRedBandPixels = (png) => {
            let count = 0;
            for (let y = 35; y <= 105; y++) {
                for (let x = 35; x <= 105; x++) {
                    const offset = (y * png.width + x) * 4;
                    if (png.data[offset] > 150 && png.data[offset + 1] < 80 && png.data[offset + 2] < 80) {
                        count++;
                    }
                }
            }
            return count;
        };
        const expected = countRedBandPixels(PNG.sync.read(await readFile(referencePath)));
        const actual = countRedBandPixels(renderedPng);
        assert.ok(expected > 0 && actual > 0, `Stroke band pixels missing: Animate=${expected}, Lottie=${actual}`);
        assert.ok(
            Math.abs(expected - actual) <= Math.max(12, expected * 0.15),
            `Stroke band pixels differ: Animate=${expected}, Lottie=${actual}`,
        );
        return {
            animateRedPixels: expected,
            lottieRedPixels: actual,
            animatePng: referencePath,
            lottiePng: renderedPath,
        };
    } finally {
        await browser?.close();
    }
}

/** Renders the exported animation offline and compares all frames.
 * @param animation Lottie JSON document.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param animateFrames Animate reference PNG paths.
 * @returns Per-frame comparison records and player metadata.
 */
async function renderAndCompare(animation, playerBytes, browserPath, animateFrames) {
    let browser;
    const frames = [];
    try {
        browser = await chromium.launch({ headless: true, executablePath: browserPath });
        const page = await browser.newPage({
            viewport: { width: animation.w, height: animation.h },
            deviceScaleFactor: 1,
            serviceWorkers: "block",
        });
        await page.route("**/*", (route) => route.abort("blockedbyclient"));
        await page.setContent(
            `<div id="stage" style="width:${animation.w}px;height:${animation.h}px;background:white"></div>`,
        );
        await page.addScriptTag({ content: playerBytes.toString("utf8") });
        await page.evaluate((data) => {
            globalThis.__lottieStatus = "loading";
            const instance = globalThis.lottie.loadAnimation({
                container: globalThis.document.getElementById("stage"),
                renderer: "svg",
                loop: false,
                autoplay: false,
                animationData: data,
            });
            globalThis.__lottie = instance;
            instance.setSubframe(false);
            instance.addEventListener(
                "DOMLoaded",
                () => {
                    globalThis.__lottieStatus = "loaded";
                },
                { once: true },
            );
            instance.addEventListener(
                "data_failed",
                () => {
                    globalThis.__lottieStatus = "failed:data_failed";
                },
                { once: true },
            );
            if (instance.isLoaded) {
                globalThis.__lottieStatus = "loaded";
            }
        }, animation);
        await page.waitForFunction(() => globalThis.__lottieStatus !== "loading", undefined, { timeout: 10000 });
        const loadStatus = await page.evaluate(() => globalThis.__lottieStatus);
        assert.equal(loadStatus, "loaded", `lottie-web load failed: ${loadStatus}`);
        // unverified: the pinned SHA-256 is the version guard; lottie.version is only recorded as the bundle reports it.
        const playerVersion = (await page.evaluate(() => globalThis.lottie.version)) ?? PLAYER_VERSION;
        await writeFile(
            join(outputDir, "player.json"),
            `${JSON.stringify({ pinnedVersion: PLAYER_VERSION, reportedVersion: playerVersion, sha256: PLAYER_SHA256 }, null, 2)}\n`,
        );

        for (let frame = 0; frame < FRAME_COUNT; frame++) {
            const frameName = `frame-${String(frame).padStart(2, "0")}.png`;
            const renderedPath = join(renderedDir, frameName);
            const differencePath = join(differenceDir, frameName);
            await page.evaluate((index) => globalThis.__lottie.goToAndStop(index, true), frame);
            const rendered = PNG.sync.read(await page.locator("#stage").screenshot({ omitBackground: false }));
            await writeFile(renderedPath, PNG.sync.write(rendered));
            const expected = PNG.sync.read(await readFile(animateFrames[frame]));
            const comparison = compareLottieFrames(expected, rendered);
            await writeFile(differencePath, PNG.sync.write(comparison.difference));
            const record = {
                frame,
                animatePng: animateFrames[frame],
                lottiePng: renderedPath,
                differencePng: differencePath,
                metrics: comparison.metrics,
                errors: comparison.errors,
                status: comparison.errors.length ? "fail" : "pass",
            };
            frames.push(record);
            await appendFile(logPath, `${JSON.stringify({ event: "frame-comparison", ...record })}\n`);
            if (comparison.errors.length) {
                const error = new Error(`Frame ${frame} comparison failed: ${comparison.errors.join("; ")}`);
                error.frames = frames;
                error.playerVersion = playerVersion;
                throw error;
            }
        }
        return { frames, playerVersion };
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
    await createMovingRectangleFixture(runJsfl, document.pathURI);
    const sameLayerOrder = await addTransformedSymbolFixture(runJsfl, document.pathURI);
    await writeFile(join(outputDir, "same-layer-elements.txt"), `${sameLayerOrder}\n`);
    console.log(`Animate same-layer element order: ${sameLayerOrder}`);
    assert.equal(sameLayerOrder, "shape\tinstance:lottie_loop", "Animate's element 0 is the rear element");
    const symbolReadback = await inspectSymbolPlayback(runJsfl, document.pathURI);
    await writeFile(join(outputDir, "symbol-playback-readback.tsv"), `${symbolReadback}\n`);
    const playbackRows = symbolReadback.split("\n").map((line) => line.split("\t"));
    for (let frame = 0; frame < FRAME_COUNT; frame++) {
        const readback = playbackRows.find((row) => row[0] === "smoke_color_effect" && Number(row[1]) === frame);
        assert.equal(readback?.[4], "alpha", `Animate colorMode at parent frame ${frame}`);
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
    const expectedSymbolDiagnostics = Array.from({ length: FRAME_COUNT }, (_, frameIndex) => [
        { frame: frameIndex + 1, layer: "smoke_color_effect", kind: "color-effect" },
        { frame: frameIndex + 1, layer: "smoke_matrix_degenerate", kind: "matrix" },
        { frame: frameIndex + 1, layer: "smoke_inner_text", kind: "text" },
        { frame: frameIndex + 1, layer: "smoke_inner_stroke", kind: "stroke" },
        { frame: frameIndex + 1, layer: "smoke_nested", kind: "nested-symbol" },
    ]).flat();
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
    assert.ok(
        animation.layers.some((layer) =>
            layer.shapes[0].ks.k.some((key) => key.s[0].o.some(([x, y]) => x !== 0 || y !== 0)),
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
    );
    console.log(`Lottie player ${renderResult.playerVersion}; SHA-256 ${browserMetadata.sha256}`);
    console.log(`Evidence: ${outputDir}`);

    // Runs after the render comparison so its evidence is already kept; frame 13 is outside the compared range.
    await addStrokedRectangle(runJsfl, document.pathURI);
    const strokeExport = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir, startFrame: FRAME_COUNT + 1, endFrame: FRAME_COUNT + 1 }),
        "export_lottie stroked rectangle via execute_write",
    );
    assert.deepEqual(strokeExport.diagnostics, []);
    const strokeAnimation = JSON.parse(await readFile(strokeExport.path, "utf8"));
    assert.ok(
        strokeAnimation.layers[0].shapes.some(({ ty }) => ty === "st"),
        "dedicated shape layer exports a stroke item",
    );
    const strokeBand = await compareStrokeBand(
        runJsfl,
        document.pathURI,
        strokeAnimation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
    );
    await writeFile(join(outputDir, "stroke-band-comparison.json"), `${JSON.stringify(strokeBand, null, 2)}\n`);
} catch (error) {
    failure = error;
    if (Array.isArray(error?.frames)) {
        renderResult = { frames: error.frames, playerVersion: error.playerVersion };
    }
    console.error(`Lottie render smoke failed: ${error?.stack ?? error}`);
} finally {
    if (document) {
        try {
            await closeDocumentByPath(runJsfl ?? toolHandler(registerRunJsfl), document.pathURI);
        } catch (error) {
            cleanupError = error;
            console.error(
                `Disposable document cleanup failed for exact path ${document.pathURI}: ${error?.stack ?? error}`,
            );
        }
    }
    const summary = {
        status: failure || cleanupError ? "fail" : "pass",
        outputDir,
        documentPathURI: document?.pathURI ?? null,
        player: browserMetadata
            ? { version: PLAYER_VERSION, sha256: browserMetadata.sha256, path: browserMetadata.playerPath }
            : null,
        browserPath: browserMetadata?.browserPath ?? process.env.LOTTIE_BROWSER_PATH ?? null,
        frameCount: renderResult?.frames.length ?? 0,
        frames: renderResult?.frames ?? [],
        error: failure ? String(failure?.stack ?? failure) : null,
        cleanupError: cleanupError ? String(cleanupError?.stack ?? cleanupError) : null,
    };
    await writeFile(join(outputDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
}

if (failure || cleanupError) {
    throw new AggregateError(
        [failure, cleanupError].filter(Boolean),
        `Lottie render smoke failed; evidence: ${outputDir}`,
    );
}
console.log(`Lottie render smoke passed; ${FRAME_COUNT} frames compared. Evidence: ${outputDir}`);
