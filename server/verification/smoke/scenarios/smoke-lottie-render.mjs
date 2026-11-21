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
import { runTweenComparison, TWEEN_FIXTURES } from "../lib/lottie-tween-render.mjs";
import { closeDocumentByPath, compareLottieFrames, createSavedAs3Document, toolHandler } from "../lib/smoke-lib.mjs";

const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));
const PLAYER_VERSION = "5.13.0";
const PLAYER_SHA256 = "2eb762973aec914d981f426123040bfac9d26217239605e225ddc7cee17618ac";
const BUNDLED_PLAYER = fileURLToPath(new URL("../../assets/lottie.min.js", import.meta.url));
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
    return Array.from({ length: frameCount }, (_, index) => [
        { frame: startFrame + index, layer: "smoke_matrix_degenerate", kind: "matrix" },
        { frame: startFrame + index, layer: "smoke_inner_text", kind: "text" },
        { frame: startFrame + index, layer: "smoke_color_effect", kind: "color-effect" },
    ]).flat();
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
         * @param x Stage x of the symbol's bounding-box center (not matrix tx or a vertex).
         * @param y Stage y of the symbol's bounding-box center (not matrix ty or a vertex).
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
        doc.library.editItem("lottie_movie");
        var movieFrame = doc.getTimeline().layers[0].frames[2];
        if (movieFrame.startFrame !== 2) throw new Error("MovieClip script target is not a keyframe");
        movieFrame.actionScript = "// parser smoke\\nstop()";
        if (movieFrame.actionScript !== "// parser smoke\\nstop()") throw new Error("MovieClip script readback differs");
        doc.exitEditMode();
        makeGraphic("lottie_stroke", 1, "#000000", true);
        makeOval("lottie_curve");
        makeText("lottie_text");
        makeStackedGraphic("lottie_stacked");
        place("lottie_loop", "smoke_graphic_loop", 12, 160, "loop", 2, null, 30);
        place("lottie_once", "smoke_graphic_once", 130, 160, "play once", 2);
        place("lottie_once_short", "smoke_graphic_once_short", 12, 200, "play once", 2);
        place("lottie_single", "smoke_graphic_single", 250, 160, "single frame", 2);
        place("lottie_long", "smoke_graphic_long", 370, 160, "loop", 2);
        // Keep MovieClip off-canvas: Animate's editor PNG may hold frame 1 while Lottie plays it.
        place("lottie_movie", "smoke_movieclip", -500, 240);
        place("lottie_single", "smoke_matrix", 300, 300, "single frame", 0, null, 30);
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
        timeline.currentLayer = 0;
        timeline.insertFrames(${FRAME_COUNT - 1}, false, 0);
        timeline.currentFrame = 0;
        if (!doc.library.addItemToDocument({x: 0, y: 0}, "lottie_loop")) throw new Error("Could not add nested child");
        var nestedChild = timeline.layers[0].frames[0].elements[0];
        nestedChild.scaleX = 1.5; nestedChild.scaleY = 1.5;
        if (Math.abs(nestedChild.matrix.a) < 1.4 || Math.abs(nestedChild.matrix.d) < 1.4) {
            throw new Error("Nested child scale readback differs");
        }
        doc.exitEditMode();
        var nestedParent = place("lottie_nested_outer", "smoke_nested", -700, -500);
        nestedParent.rotation = 30;
        if (Math.abs(nestedParent.rotation - 30) > 0.1) throw new Error("Nested parent rotation readback differs");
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
 * @param frameCount Number of frames to capture from frame 0.
 * @param directory Evidence directory for the PNG files.
 * @returns Paths to all captured PNG files.
 */
async function captureAnimateFrames(runJsfl, pathURI, frameCount = FRAME_COUNT, directory = animatePngDir) {
    const framePaths = Array.from({ length: frameCount }, (_, frame) =>
        join(directory, `frame-${String(frame).padStart(2, "0")}.png`),
    );
    const uris = framePaths.map((path) => pathToFileURL(path).href);
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active document before Lottie PNG capture"); var timeline = doc.getTimeline(), oldFrame = timeline.currentFrame, uris = ${JSON.stringify(uris)}; try { for (var frame = 0; frame < uris.length; frame++) { timeline.currentFrame = frame; if (!doc.exportPNG(uris[frame], true, true) || !FLfile.exists(uris[frame])) throw new Error("Animate PNG export failed at frame " + frame); } return uris.join("\\n"); } finally { timeline.currentFrame = oldFrame; } })()`;
    const result = String(await runValue(runJsfl, code, "capture Animate reference PNGs"));
    assert.deepEqual(result.split("\n"), uris, "Animate returned unexpected reference PNG paths");
    return framePaths;
}

/** Draws stroke, fill-alpha and open-path fixtures on frame 13.
 * @param runJsfl Wrapped run_jsfl handler.
 * @param pathURI Exact disposable document URI.
 * @returns Fixture locations and Animate edge readbacks.
 */
async function addStrokeComparisonFixtures(runJsfl, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active document before stroked shapes");
        var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null;
        var joins = ["miter", "round", "bevel"], readbacks = [];
        function configureStroke(join, thickness, miterLimit) {
            stroke.style = "solid"; stroke.color = "#FF0000"; stroke.thickness = thickness;
            stroke.capType = "round"; stroke.joinType = join; stroke.miterLimit = miterLimit;
            doc.setCustomStroke(stroke);
        }
        function readJoin(layerIndex, name, left) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT}].elements, shape = elements && elements[0], contour = null;
            if (!shape) throw new Error("Missing join shape: " + name);
            var rawShape = shape.contours ? shape : shape.shape;
            for (var i = 0; i < rawShape.contours.length; i++) {
                if (rawShape.contours[i].interior && rawShape.contours[i].fill && rawShape.contours[i].fill.style === "solid") contour = rawShape.contours[i];
            }
            if (!contour) throw new Error("Missing solid join contour: " + name);
            var edge = contour.getHalfEdge(), first = edge.id, id = null, values = [], guard = 0;
            while (String(id) !== String(first) && guard++ < 128) {
                values.push(String(edge.getEdge().stroke.joinType));
                edge = edge.getNext(); id = edge && edge.id;
            }
            if (!edge || String(id) !== String(first)) throw new Error("Join contour did not close: " + name);
            readbacks.push("join\\t" + name + "\\t" + left + "\\t" + values.join(","));
        }
        function readAlpha(layerIndex) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing translucent stroke shape");
            var rawShape = shape.contours ? shape : shape.shape, colors = [];
            for (var i = 0; i < rawShape.contours.length; i++) {
                var contour = rawShape.contours[i];
                if (!contour.interior || !contour.fill || contour.fill.style !== "solid") continue;
                var edge = contour.getHalfEdge(), first = edge.id, id = null, guard = 0;
                while (String(id) !== String(first) && guard++ < 128) {
                    colors.push(String(edge.getEdge().stroke.color));
                    edge = edge.getNext(); id = edge && edge.id;
                }
                if (!edge || String(id) !== String(first)) throw new Error("Translucent stroke contour did not close");
            }
            if (!colors.length) throw new Error("Missing translucent stroke edges");
            readbacks.push("alpha\\t" + colors.join(","));
        }
        function readFillAlpha(layerIndex) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing translucent fill shape");
            var rawShape = shape.contours ? shape : shape.shape, colors = [];
            for (var i = 0; i < rawShape.contours.length; i++) {
                var contour = rawShape.contours[i];
                if (contour.interior && contour.fill && contour.fill.style === "solid") colors.push(String(contour.fill.color));
            }
            if (!colors.length) throw new Error("Missing translucent fill contour");
            for (var c = 0; c < rawShape.contours.length; c++) {
                var first = rawShape.contours[c].getHalfEdge(), edge = first, guard = 0;
                do {
                    var edgeStroke = edge.getEdge().stroke;
                    if (edgeStroke && edgeStroke.style !== "noStroke") throw new Error("Fill-only fixture still has a stroke: " + edgeStroke.style);
                    edge = edge.getNext();
                } while (edge && String(edge.id) !== String(first.id) && guard++ < 128);
            }
            readbacks.push("fill\\t" + colors.join(","));
        }
        function readPathStroke(layerIndex, tag, expectedCap, left, top) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing path fixture: " + tag);
            var rawShape = shape.contours ? shape : shape.shape, values = [], points = [];
            for (var i = 0; i < rawShape.contours.length; i++) {
                var contour = rawShape.contours[i], edge = contour.getHalfEdge(), firstId = edge && edge.id, guard = 0;
                while (edge && guard++ < 128) {
                    var edgeInfo = edge.getEdge(), strokeInfo = edgeInfo && edgeInfo.stroke;
                    if (strokeInfo && strokeInfo.style !== "noStroke") {
                        values.push(String(strokeInfo.capType) + ":" + String(strokeInfo.color));
                        var vertex = edge.getVertex();
                        points.push(String(vertex.x) + "," + String(vertex.y));
                    }
                    edge = edge.getNext();
                    if (edge && String(edge.id) === String(firstId)) break;
                }
            }
            if (!values.length) throw new Error("Missing path stroke edges: " + tag);
            var unique = {};
            for (var j = 0; j < values.length; j++) unique["$" + values[j]] = true;
            var keys = [];
            for (var key in unique) keys.push(key.substring(1));
            if (keys.length !== 1 || keys[0] !== expectedCap + ":#FF0000") throw new Error("Unexpected path stroke readback: " + tag + " " + keys.join(","));
            readbacks.push(tag + "\\t" + left + "\\t" + top + "\\t" + points.join(";") + "\\t" + keys[0]);
        }
        function readOpenCurve(layerIndex, left, top, controlX, controlY) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT + 3}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing open curve fixture");
            var rawShape = shape.contours ? shape : shape.shape;
            if (rawShape.contours.length !== 1) throw new Error("Open curve must have exactly one contour");
            var contour = rawShape.contours[0], edge = contour.getHalfEdge(), firstId = edge && edge.id, rows = [], guard = 0;
            if (contour.interior || contour.orientation === 1 || contour.orientation === -1) {
                throw new Error("Open curve did not read back as a non-interior open contour");
            }
            while (edge && guard++ < 8) {
                var edgeInfo = edge.getEdge(), vertex = edge.getVertex(), controls = [];
                if (!edgeInfo || edgeInfo.isLine !== 0) throw new Error("Open curve edge did not read back as curved");
                for (var controlIndex = 0; controlIndex < 3; controlIndex++) {
                    var point = edgeInfo.getControl(controlIndex);
                    controls.push(point && [Number(point.x), Number(point.y)]);
                }
                rows.push({vertex: [Number(vertex.x), Number(vertex.y)], controls: controls});
                edge = edge.getNext();
                if (edge && String(edge.id) === String(firstId)) break;
            }
            if (rows.length !== 2 || !edge || String(edge.id) !== String(firstId)) {
                throw new Error("Open curve should walk exactly two half-edges");
            }
            var expected = [[left, top], [controlX, controlY], [520, 180]];
            for (var rowIndex = 0; rowIndex < rows.length; rowIndex++) {
                for (var pointIndex = 0; pointIndex < 3; pointIndex++) {
                    if (rows[rowIndex].controls[pointIndex][0] !== expected[pointIndex][0] ||
                        rows[rowIndex].controls[pointIndex][1] !== expected[pointIndex][1]) {
                        throw new Error("Open curve control readback mismatch");
                    }
                }
            }
            readbacks.push("open-curve\\t" + left + "\\t" + top + "\\t" + controlX + "," + controlY);
        }
        /** Reads all half-edges and uniform stroke values for an open graph fixture.
         * @param layerIndex Timeline layer containing the fixture.
         * @param tag Readback tag.
         * @param expectedEdges Expected unique edge count.
         * @param expectedCurvedEdges Expected unique curved-edge count.
         * @returns Nothing.
         */
        function readOpenGraph(layerIndex, tag, expectedEdges, expectedCurvedEdges) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT + 5}].elements, shape = elements && elements[0];
            if (tag === "open-branch") elements = timeline.layers[layerIndex].frames[${FRAME_COUNT + 6}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing open graph fixture: " + tag);
            var rawShape = shape.contours ? shape : shape.shape;
            if (rawShape.contours.length !== 1) throw new Error("Open graph must have one contour: " + tag);
            var contour = rawShape.contours[0], edge = contour.getHalfEdge(), firstId = edge && edge.id, guard = 0;
            var halfEdges = 0, curvedEdges = 0, strokeValues = {}, geometries = {};
            if (!contour || contour.interior || contour.orientation === 1 || contour.orientation === -1) {
                throw new Error("Open graph must read back as a non-interior contour: " + tag);
            }
            while (edge && guard++ < 64) {
                var info = edge.getEdge(), points = [];
                if (!info) throw new Error("Open graph edge is unreadable: " + tag);
                for (var controlIndex = 0; controlIndex < 3; controlIndex++) {
                    var point = info.getControl(controlIndex);
                    points.push([Number(point.x), Number(point.y)]);
                }
                var start = points[0], end = points[2];
                var endpointA = start[0] + "," + start[1], endpointB = end[0] + "," + end[1];
                var geometry = endpointA < endpointB ? endpointA + "|" + endpointB : endpointB + "|" + endpointA;
                if (info.isLine === 0) {
                    curvedEdges++;
                    geometry += "|" + points[1][0] + "," + points[1][1];
                }
                geometries["$" + geometry] = true;
                var strokeInfo = info.stroke;
                if (!strokeInfo || strokeInfo.style !== "solid") throw new Error("Open graph stroke is not solid: " + tag);
                strokeValues["$" + strokeInfo.color + ":" + strokeInfo.thickness + ":" + strokeInfo.capType] = true;
                halfEdges++;
                edge = edge.getNext();
                if (edge && String(edge.id) === String(firstId)) break;
            }
            var geometryCount = 0, curvedCount = 0, geometryKey;
            for (geometryKey in geometries) if (geometries.hasOwnProperty(geometryKey)) {
                geometryCount++;
                if (geometryKey.indexOf("|") !== geometryKey.lastIndexOf("|")) curvedCount++;
            }
            var strokeCount = 0;
            for (var strokeKey in strokeValues) if (strokeValues.hasOwnProperty(strokeKey)) strokeCount++;
            if (!edge || String(edge.id) !== String(firstId) || halfEdges !== expectedEdges * 2 ||
                geometryCount !== expectedEdges || curvedCount !== expectedCurvedEdges || strokeCount !== 1 ||
                String(strokeKey).indexOf("#FF0000:8:round") < 0) {
                throw new Error("Open graph readback mismatch: " + tag + " edges=" + geometryCount +
                    " curved=" + curvedCount + " halfEdges=" + halfEdges);
            }
            readbacks.push(tag + "\\t" + geometryCount + "\\t" + curvedCount + "\\t" + halfEdges);
        }
        function readStrokeOnlyRectangle(layerIndex) {
            var elements = timeline.layers[layerIndex].frames[${FRAME_COUNT}].elements, shape = elements && elements[0];
            if (!shape) throw new Error("Missing no-fill rectangle");
            var rawShape = shape.contours ? shape : shape.shape, styles = [];
            for (var i = 0; i < rawShape.contours.length; i++) {
                var contour = rawShape.contours[i];
                if (contour.interior && contour.fill) styles.push(String(contour.fill.style));
            }
            if (styles.indexOf("solid") >= 0) throw new Error("Stroke-only rectangle unexpectedly has a solid fill");
            readbacks.push("closed-no-fill\\t" + styles.join(","));
        }
        try {
            fill.style = "solid"; fill.color = "#000000"; doc.setCustomFill(fill);
            configureStroke("miter", 4, 3);
            var bandLayer = timeline.addNewLayer("lottie_stroke_band", "normal", true);
            timeline.currentLayer = bandLayer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
            doc.addNewRectangle({left: 40, top: 40, right: 100, bottom: 100}, 0, false, false);
            for (var joinIndex = 0; joinIndex < joins.length; joinIndex++) {
                var join = joins[joinIndex], left = 35 + joinIndex * 165;
                var layer = timeline.addNewLayer("lottie_join_" + join, "normal", true);
                timeline.currentLayer = layer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
                configureStroke(join, 24, 4);
                doc.addNewRectangle({left: left, top: 160, right: left + 110, bottom: 260}, 0, false, false);
                readJoin(layer, join, left);
            }
            fill.color = "#FFFFFF"; doc.setCustomFill(fill);
            stroke.color = "#FF000080"; stroke.thickness = 4; stroke.joinType = "miter"; stroke.miterLimit = 3;
            doc.setCustomStroke(stroke);
            var alphaLayer = timeline.addNewLayer("lottie_stroke_alpha", "normal", true);
            timeline.currentLayer = alphaLayer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
            doc.addNewRectangle({left: 450, top: 20, right: 510, bottom: 80}, 0, false, false);
            readAlpha(alphaLayer);
            // setCustomStroke only affects the selection, so select the keyframe's shape before recoloring.
            timeline.insertKeyframe(${FRAME_COUNT + 1}); timeline.currentFrame = ${FRAME_COUNT + 1};
            doc.selection = timeline.layers[alphaLayer].frames[${FRAME_COUNT + 1}].elements;
            stroke.color = "#FF0000FF"; doc.setCustomStroke(stroke);
            timeline.insertKeyframe(${FRAME_COUNT + 2}); timeline.currentFrame = ${FRAME_COUNT + 2};
            doc.selection = timeline.layers[alphaLayer].frames[${FRAME_COUNT + 2}].elements;
            stroke.color = "#FF000040"; doc.setCustomStroke(stroke);
            doc.selectNone();
            var varyingColors = [];
            for (var alphaFrame = ${FRAME_COUNT}; alphaFrame < ${FRAME_COUNT + 3}; alphaFrame++) {
                timeline.currentFrame = alphaFrame;
                var alphaShape = timeline.layers[alphaLayer].frames[alphaFrame].elements[0], alphaRaw = alphaShape.contours ? alphaShape : alphaShape.shape;
                varyingColors.push(String(alphaRaw.contours[1].getHalfEdge().getEdge().stroke.color));
            }
            readbacks.push("varying\\t" + varyingColors.join(","));
            fill.style = "solid"; fill.color = "#0000FF80"; doc.setCustomFill(fill);
            stroke.style = "noStroke"; doc.setCustomStroke(stroke);
            var fillLayer = timeline.addNewLayer("lottie_fill_alpha", "normal", true);
            timeline.currentLayer = fillLayer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
            // 4th argument suppresses the stroke; the toolbar noStroke style alone does not.
            doc.addNewRectangle({left: 450, top: 100, right: 510, bottom: 160}, 0, false, true);
            readFillAlpha(fillLayer);
            doc.selectNone(); // with a selection, setCustom* recolors it instead of the toolbar
            fill.color = "#00FF00"; doc.setCustomFill(fill);
            // 6-digit color keeps the previous fixture's alpha in the toolbar stroke; state opaque explicitly.
            stroke = doc.getCustomStroke("toolbar"); stroke.style = "solid";
            stroke.color = "#FF0000FF"; stroke.thickness = 4; stroke.joinType = "miter"; stroke.miterLimit = 3;
            stroke.capType = "round"; doc.setCustomStroke(stroke);
            var noFillLayer = timeline.addNewLayer("lottie_closed_no_fill_stroke", "normal", true);
            timeline.currentLayer = noFillLayer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
            doc.addNewRectangle({left: 35, top: 280, right: 105, bottom: 340}, 0, true, false);
            readStrokeOnlyRectangle(noFillLayer);
            readPathStroke(noFillLayer, "closed-no-fill-stroke", "round", 35, 280);
            var caps = ["none", "round", "square"], capReadbacks = [];
            for (var capIndex = 0; capIndex < caps.length; capIndex++) {
                var cap = caps[capIndex], left = 145 + capIndex * 115;
                stroke.capType = cap; doc.setCustomStroke(stroke);
                var capLayer = timeline.addNewLayer("lottie_open_line_" + cap, "normal", true);
                timeline.currentLayer = capLayer; timeline.insertBlankKeyframe(${FRAME_COUNT}); timeline.currentFrame = ${FRAME_COUNT};
                // unverified: addNewLine exposes a traversable open raw-shape contour in Animate.
                doc.addNewLine({x: left, y: 310}, {x: left + 80, y: 350});
                readPathStroke(capLayer, "open-line-" + cap, cap, left, 310);
                capReadbacks.push({cap: cap, left: left, top: 310});
            }
            stroke.capType = "round"; doc.setCustomStroke(stroke);
            var curveLayer = timeline.addNewLayer("lottie_open_curve", "normal", true);
            timeline.currentLayer = curveLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 3}); timeline.currentFrame = ${FRAME_COUNT + 3};
            var curvePath = fl.drawingLayer.newPath();
            curvePath.addCurve(440, 180, 480, 245, 520, 180);
            curvePath.makeShape(true, false);
            doc.selection = timeline.layers[curveLayer].frames[${FRAME_COUNT + 3}].elements;
            doc.setCustomStroke(stroke);
            doc.selectNone();
            readOpenCurve(curveLayer, 440, 180, 480, 245);
            // Drawn end-to-start so the first half-edge starts at the opposite endpoint.
            var reverseLayer = timeline.addNewLayer("lottie_open_curve_reversed", "normal", true);
            timeline.currentLayer = reverseLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 4}); timeline.currentFrame = ${FRAME_COUNT + 4};
            var reversePath = fl.drawingLayer.newPath();
            reversePath.addCurve(520, 270, 480, 335, 440, 270);
            reversePath.makeShape(true, false);
            doc.selection = timeline.layers[reverseLayer].frames[${FRAME_COUNT + 4}].elements;
            doc.setCustomStroke(stroke);
            doc.selectNone();
            configureStroke("miter", 8, 3);
            stroke.color = "#FF0000"; stroke.capType = "round"; doc.setCustomStroke(stroke);
            for (var clearChainLayer = 0; clearChainLayer < timeline.layers.length; clearChainLayer++) {
                timeline.currentLayer = clearChainLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 5});
            }
            timeline.currentFrame = ${FRAME_COUNT + 5};
            var chainLayer = timeline.addNewLayer("lottie_open_chain_curve", "normal", true);
            timeline.currentLayer = chainLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 5}); timeline.currentFrame = ${FRAME_COUNT + 5};
            var chainPath = fl.drawingLayer.newPath();
            chainPath.addCurve(120, 180, 150, 210, 180, 180);
            chainPath.makeShape(true, false);
            doc.selection = timeline.layers[chainLayer].frames[${FRAME_COUNT + 5}].elements;
            doc.setCustomStroke(stroke); doc.selectNone();
            doc.addNewLine({x: 180, y: 180}, {x: 250, y: 180});
            doc.addNewLine({x: 250, y: 180}, {x: 320, y: 210});
            readOpenGraph(chainLayer, "open-chain", 3, 1);
            for (var clearBranchLayer = 0; clearBranchLayer < timeline.layers.length; clearBranchLayer++) {
                timeline.currentLayer = clearBranchLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 6});
            }
            timeline.currentFrame = ${FRAME_COUNT + 6};
            var branchLayer = timeline.addNewLayer("lottie_open_branch", "normal", true);
            timeline.currentLayer = branchLayer; timeline.insertBlankKeyframe(${FRAME_COUNT + 6}); timeline.currentFrame = ${FRAME_COUNT + 6};
            // Use three endpoint-to-junction segments; a line passing through the junction is split into two edges.
            doc.addNewLine({x: 410, y: 170}, {x: 380, y: 170});
            doc.addNewLine({x: 410, y: 170}, {x: 440, y: 170});
            doc.addNewLine({x: 410, y: 170}, {x: 410, y: 220});
            readOpenGraph(branchLayer, "open-branch", 3, 0);
        } catch (error) {
            operationError = String(error);
        } finally {
            try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); }
            catch (error) { restoreError = String(error); }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        return readbacks.join("\\n");
    })()`;
    const result = String(await runValue(runJsfl, code, "draw stroke join fixtures"));
    const rows = result.split("\n");
    const alphaRow = rows.find((line) => line.startsWith("alpha\t"));
    assert.ok(alphaRow, "Animate translucent stroke readback is missing");
    const alphaColors = alphaRow.split("\t")[1].split(",");
    assert.ok(alphaColors.length > 0);
    assert.deepEqual([...new Set(alphaColors.map((color) => color.toUpperCase()))], ["#FF000080"]);
    const varyingRow = rows.find((line) => line.startsWith("varying\t"));
    assert.deepEqual(
        varyingRow
            ?.split("\t")[1]
            .split(",")
            .map((color) => color.toUpperCase()),
        ["#FF000080", "#FF0000", "#FF000040"], // opaque reads back as 6 digits
    );
    const fillRow = rows.find((line) => line.startsWith("fill\t"));
    assert.ok(
        fillRow
            ?.split("\t")[1]
            .split(",")
            .some((color) => color.toUpperCase() === "#0000FF80"),
    );
    const joins = rows
        .filter((line) => line.startsWith("join\t"))
        .map((line) => {
            const [, join, leftText, edgeValuesText] = line.split("\t");
            const edgeValues = (edgeValuesText ?? "").split(",");
            assert.ok(join && leftText && edgeValues.length > 0, `Invalid Animate join readback row: ${line}`);
            assert.deepEqual([...new Set(edgeValues)], [join], `Animate join readback differs across ${join} edges`);
            return { join, left: Number(leftText), top: 160 };
        });
    assert.deepEqual(
        joins.map(({ join }) => join),
        ["miter", "round", "bevel"],
    );
    const closedNoFillRow = rows.find((line) => line.startsWith("closed-no-fill\t"));
    assert.ok(closedNoFillRow, "Animate stroke-only closed rectangle readback is missing");
    const capFixtures = rows
        .filter((line) => line.startsWith("open-line-"))
        .map((line) => {
            const [tag, left, top, points, stroke] = line.split("\t");
            const cap = tag.slice("open-line-".length);
            assert.ok(points?.split(";").length >= 2, `Open-line readback has too few points: ${line}`);
            assert.equal(stroke?.split(":")[0], cap, `Animate cap readback mismatch: ${line}`);
            return { cap, left: Number(left), top: Number(top) };
        });
    assert.deepEqual(
        capFixtures.map(({ cap }) => cap),
        ["none", "round", "square"],
    );
    const curveRow = rows.find((line) => line.startsWith("open-curve\t"));
    assert.ok(curveRow, "Animate open-curve readback is missing");
    const [, curveLeft, curveTop, curveControl] = curveRow.split("\t");
    const openChainRow = rows.find((line) => line.startsWith("open-chain\t"));
    const openBranchRow = rows.find((line) => line.startsWith("open-branch\t"));
    assert.deepEqual(openChainRow?.split("\t").slice(1), ["3", "1", "6"]);
    assert.deepEqual(openBranchRow?.split("\t").slice(1), ["3", "0", "6"]);
    return {
        joins,
        alpha: { left: 450, top: 20, color: alphaColors[0] },
        closedNoFill: { left: 35, top: 280 },
        openCaps: capFixtures,
        openCurve: { left: Number(curveLeft), top: Number(curveTop), control: curveControl },
        openChain: { left: 120, top: 140, right: 320, bottom: 220, frame: FRAME_COUNT + 5 },
        openBranch: { left: 380, top: 160, right: 440, bottom: 230, frame: FRAME_COUNT + 6 },
    };
}

/** Finds the exported shape layer whose first path starts at the fixture's left/top (both, since fixtures share columns).
 * @param animation Lottie JSON.
 * @param left Minimum x of the fixture's first path.
 * @param top Minimum y of the fixture's first path.
 * @returns The matching Lottie layer, or undefined.
 */
function findShapeLayer(animation, left, top) {
    return animation.layers.find((candidate) => {
        const vertices = candidate.shapes.find(({ ty }) => ty === "sh")?.ks?.k?.[0]?.s?.[0]?.v;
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

/** Loads an exported animation into the pinned lottie-web player in an offline headless Chrome page.
 * @param animation Lottie JSON document.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param use Callback receiving the loaded page and the player's reported version.
 * @returns The callback's result, after the browser is closed.
 */
async function withLottiePlayer(animation, playerBytes, browserPath, use) {
    let browser;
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
        return await use(page, playerVersion);
    } finally {
        await browser?.close();
    }
}

/** Renders one frame of the loaded animation.
 * @param page Page returned by withLottiePlayer.
 * @param frame Zero-based animation frame.
 * @returns Decoded PNG of the stage.
 */
async function renderLottieFrame(page, frame) {
    await page.evaluate((index) => globalThis.__lottie.goToAndStop(index, true), frame);
    return PNG.sync.read(await page.locator("#stage").screenshot({ omitBackground: false }));
}

/** Renders the exported animation offline and compares all frames.
 * @param animation Lottie JSON document.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param animateFrames Animate reference PNG paths.
 * @returns Per-frame comparison records and player metadata.
 */
async function renderAndCompare(animation, playerBytes, browserPath, animateFrames) {
    const frames = [];
    return withLottiePlayer(animation, playerBytes, browserPath, async (page, playerVersion) => {
        await writeFile(
            join(outputDir, "player.json"),
            `${JSON.stringify({ pinnedVersion: PLAYER_VERSION, reportedVersion: playerVersion, sha256: PLAYER_SHA256 }, null, 2)}\n`,
        );
        for (let frame = 0; frame < FRAME_COUNT; frame++) {
            const frameName = `frame-${String(frame).padStart(2, "0")}.png`;
            const renderedPath = join(renderedDir, frameName);
            const differencePath = join(differenceDir, frameName);
            const rendered = await renderLottieFrame(page, frame);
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
    });
}

await mkdir(join(REPOSITORY, "verification-runs"), { recursive: true });
await mkdir(outputDir);
await Promise.all([mkdir(animatePngDir), mkdir(lottieDir), mkdir(renderedDir), mkdir(differenceDir)]);
await writeFile(logPath, "");
await writeFile(callsPath, "");

let document;
const tweenDocuments = [];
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
    assert.equal(
        await runValue(
            runJsfl,
            "(function () { return typeof fl !== 'undefined' && !!fl.documents; })()",
            "Animate reachability preflight",
        ),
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
    // place() centers the symbol bounds, so the rect at local x=10 lands at -511 (real-run TSV evidence).
    const movieLayer = findShapeLayer(animation, -511, 227.5);
    assert.ok(movieLayer, "MovieClip fixture exports a shape layer");
    assert.deepEqual(
        movieLayer.shapes[0].ks.k.slice(0, 5).map((key) => key.s[0].v[0][0]),
        [-511, -508, -505, -505, -505],
        "MovieClip stops when its third keyframe is entered",
    );
    assert.ok(
        !exported.diagnostics.some((item) => item.layer === "smoke_movieclip" && item.kind === "frame-script"),
        "supported MovieClip stop script has no diagnostic",
    );
    const nestedLayer = animation.layers.find((layer) => {
        const first = layer.shapes[0].ks.k[0]?.s?.[0]?.v?.[0];
        return first && first[0] < -600 && first[1] < -400;
    });
    assert.ok(nestedLayer, "rotated parent Graphic exports its scaled child Graphic");
    const nestedXs = nestedLayer.shapes[0].ks.k.slice(0, 4).map((key) => key.s[0].v[0][0]);
    assert.equal(new Set(nestedXs.slice(0, 3)).size, 3, "nested child advances through three distinct frames");
    assert.equal(nestedXs[3], nestedXs[0], "nested child loops after three frames");
    assert.ok(
        !exported.diagnostics.some((item) => item.layer === "smoke_nested"),
        "supported nested Graphic has no diagnostic",
    );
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
    const strokeFixtures = await addStrokeComparisonFixtures(runJsfl, document.pathURI);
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
            withLottiePlayer,
            renderLottieFrame,
        });
    }
} catch (error) {
    failure = error;
    if (Array.isArray(error?.frames)) {
        renderResult = { frames: error.frames, playerVersion: error.playerVersion };
    }
    console.error(`Lottie render smoke failed: ${error?.stack ?? error}`);
} finally {
    for (const owned of [...tweenDocuments, document]) {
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
