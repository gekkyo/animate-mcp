// Static stage mask section of the real-Animate Lottie smoke scenario (not in CI).
// The fixture is built and read back before export; the published Canvas movie is the render reference.
// Follow docs/animate-quirks.md: every drawn layer, parent, contour and coordinate is asserted from
// Animate's readback rather than assumed from the authored rectangle.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import { createSavedHtmlCanvasDocument, whiteForeground } from "../../smoke-lib.mjs";
import { CONTOUR_HELPERS_JS } from "../movieclip/assertions-fixtures.mjs";
import { capturePublishedFrames } from "../movieclip/assertions-runs.mjs";
import { assertTweenDocumentUnchanged, readLottieDocumentState } from "../tween/assertions.mjs";
import { FRAME_RATE, HEIGHT, WIDTH } from "./fixtures.mjs";
import { requireToolSuccess, shapeItems } from "./harness.mjs";
import { renderAndCompare } from "./player.mjs";

export const MASK_DOCUMENT_NAME = "lottie-mask-smoke";
/** Larger raw shape clipped by the mask window. */
export const MASKED_RECT = { left: 60, top: 60, right: 240, bottom: 240 };
/** Static mask rectangle (and the only region the masked shape may show through). */
export const MASK_RECT = { left: 100, top: 100, right: 180, bottom: 180 };
/** Solid fill of the masked shape; the published and Lottie pixel probes expect it at the window centre. */
const MASKED_COLOR = "#0000FF";

/**
 * Builds the JSFL source for the static stage mask fixture.
 * @param pathURI Exact disposable document URI.
 * @param withTween Whether to add a tween layer above the pair, forcing the disposable copy path.
 * @returns JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildStaticMaskFixtureCode(pathURI, withTween = false) {
    const tweenCode = withTween
        ? `            // Hold the pair through the tween's second frame so the exported range still has both.
            timeline.currentLayer = findLayer("masked_layer");
            timeline.insertFrames(1, false, 0);
            timeline.currentLayer = findLayer("mask_layer");
            timeline.insertFrames(1, false, 0);
            timeline.addNewLayer("classic_tween_layer", "normal", true);
            var tweenIndex = findLayer("classic_tween_layer");
            timeline.currentLayer = tweenIndex;
            timeline.currentFrame = 0;
            // Toolbar fill applies to the current selection (docs/animate-quirks.md); clear it so the
            // Classic tween layer's paint cannot recolor the mask or masked shape.
            doc.selectNone();
            fill.color = "#FF0000";
            doc.setCustomFill(fill);
            doc.addNewRectangle({left: 30, top: 30, right: 60, bottom: 60}, 0, false, true);
            timeline.currentFrame = 1;
            timeline.insertKeyframe(1);
            var tweenElement = timeline.layers[tweenIndex].frames[1].elements[0];
            tweenElement.x = tweenElement.x + 20;
            timeline.currentLayer = tweenIndex;
            timeline.createMotionTween(0, 1);
`
        : "";
    const tweenReadback = withTween
        ? `            var tweenIndex = findLayer("classic_tween_layer");
            if (tweenIndex < 0) throw new Error("Classic tween layer missing");
            var tweenFrames = timeline.layers[tweenIndex].frames;
            if (tweenFrames[0].tweenType !== "motion") throw new Error("Classic tween fixture frame 0 is not tweenType motion");
            rows.push(["classic-tween", tweenIndex, String(tweenFrames[0].tweenType), String(tweenFrames.length)].join(TAB));
            for (var tweenFrameIndex = 0; tweenFrameIndex < 2; tweenFrameIndex++) {
                // createMotionTween turns the raw shape into Graphic instances: instances have no
                // contours, and element.x is interpolated only after the playhead moves (quirks).
                timeline.currentFrame = tweenFrameIndex;
                var tweenFrame = timeline.layers[tweenIndex].frames[tweenFrameIndex];
                var tweenInstance = tweenFrame && tweenFrame.elements ? tweenFrame.elements[0] : null;
                if (!tweenInstance || tweenInstance.instanceType !== "symbol" || !tweenInstance.libraryItem ||
                    !tweenInstance.libraryItem.timeline) {
                    throw new Error("Classic tween frame " + tweenFrameIndex + " is not a symbol instance");
                }
                var innerTimeline = tweenInstance.libraryItem.timeline;
                if (innerTimeline.frameCount !== 1) throw new Error("Classic tween target must be one frame");
                var innerElement = innerTimeline.layers[0].frames[0].elements[0];
                if (!innerElement) throw new Error("Classic tween target has no shape");
                var localBounds = shapeBounds("Classic tween inner frame", innerElement);
                // The inner DOMShape matrix places the raw contours in symbol-local space; compose it
                // with the instance matrix to compare stage coordinates with the export.
                var innerM = innerElement.matrix || { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
                var m = tweenInstance.matrix;
                var corners = [[localBounds.left, localBounds.top], [localBounds.right, localBounds.top],
                    [localBounds.right, localBounds.bottom], [localBounds.left, localBounds.bottom]];
                var stageLeft = null, stageTop = null, stageRight = null, stageBottom = null;
                for (var cornerIndex = 0; cornerIndex < corners.length; cornerIndex++) {
                    var localX = innerM.a * corners[cornerIndex][0] + innerM.c * corners[cornerIndex][1] + innerM.tx;
                    var localY = innerM.b * corners[cornerIndex][0] + innerM.d * corners[cornerIndex][1] + innerM.ty;
                    var sx = m.a * localX + m.c * localY + m.tx;
                    var sy = m.b * localX + m.d * localY + m.ty;
                    if (stageLeft === null || sx < stageLeft) stageLeft = sx;
                    if (stageRight === null || sx > stageRight) stageRight = sx;
                    if (stageTop === null || sy < stageTop) stageTop = sy;
                    if (stageBottom === null || sy > stageBottom) stageBottom = sy;
                }
                rows.push(["tween-frame", "classic_tween_layer", tweenFrameIndex, tweenInstance.x,
                    tweenInstance.y, m.a, m.b, m.c, m.d, m.tx, m.ty, stageLeft, stageTop, stageRight,
                    stageBottom].join(TAB));
            }
`
        : "";
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected static mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var timeline = doc.getTimeline(), operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
        /** Resolves one layer by name: inserting a layer above shifts earlier indices.
         * @param layerName Layer name.
         * @returns Zero-based layer index, or -1.
         */
        function findLayer(layerName) {
            var layers = doc.getTimeline().layers;
            for (var index = 0; index < layers.length; index++) {
                if (layers[index].name === layerName) return index;
            }
            return -1;
        }
        // A filled Animate rectangle reads as an outer no-fill contour plus one interior solid
        // contour; the exported solid shape is the latter (existing tween/render fixtures select
        // it the same way), so counts and fills must ignore the outer contour.
        /** Reads the single interior solid contour of one drawn shape.
         * @param element Drawn shape element.
         * @param label Failure label.
         * @returns The solid contour.
         */
        function solidContour(element, label) {
            var rawShape = element && (element.contours ? element : element.shape);
            if (!rawShape) throw new Error(label + " drew no shape");
            var found = null, solidCount = 0;
            for (var contourIndex = 0; contourIndex < rawShape.contours.length; contourIndex++) {
                var candidate = rawShape.contours[contourIndex];
                if (candidate.interior && candidate.fill && candidate.fill.style === "solid") {
                    found = candidate;
                    solidCount++;
                }
            }
            if (solidCount !== 1) throw new Error(label + " has " + solidCount + " solid contours");
            return found;
        }
        /** Counts the half-edges of one solid contour.
         * @param contour Interior solid contour.
         * @param label Failure label.
         * @returns Edge count.
         */
        function edgeCount(contour, label) {
            var edge = contour.getHalfEdge(), firstId = edge && edge.id, count = 0, guard = 0;
            while (edge && guard++ < 128) {
                count++;
                edge = edge.getNext();
                if (edge && String(edge.id) === String(firstId)) break;
            }
            if (!edge || String(edge.id) !== String(firstId)) throw new Error(label + " contour did not close");
            return count;
        }
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10);
        /** Reads the post-restore fixture rows; the caller runs it after the toolbar restore.
         * @returns Tab-delimited layer, parent, frame, bounds, edge and fill rows.
         */
        var readFixtureRows = function () {
            var rows = [], layerNames = ["mask_layer", "masked_layer"];
            for (var nameIndex = 0; nameIndex < layerNames.length; nameIndex++) {
                var layerName = layerNames[nameIndex];
                var index = findLayer(layerName);
                var layer = index < 0 ? null : timeline.layers[index];
                if (!layer) throw new Error("fixture layer missing: " + layerName);
                var parentName = "";
                try {
                    parentName = layer.parentLayer ? String(layer.parentLayer.name) : "";
                } catch (parentError) {
                    parentName = "unreadable";
                }
                var element = layer.frames[0] && layer.frames[0].elements ? layer.frames[0].elements[0] : null;
                if (!element) throw new Error("fixture layer has no element: " + layerName);
                var bounds = shapeBounds(layerName, element);
                var contour = solidContour(element, layerName);
                rows.push(["layer", index, layerName, String(layer.layerType), parentName,
                    layer.frames[0].elements.length, String(layer.frames.length)].join(TAB));
                rows.push(["bounds", layerName, bounds.left, bounds.top, bounds.right, bounds.bottom].join(TAB));
                rows.push(["edges", layerName, edgeCount(contour, layerName)].join(TAB));
                rows.push(["fill", layerName, String(contour.fill.style), String(contour.fill.color)].join(TAB));
                for (var frameIndex = 0; frameIndex < layer.frames.length; frameIndex++) {
                    var heldFrame = layer.frames[frameIndex];
                    var heldElement = heldFrame && heldFrame.elements ? heldFrame.elements[0] : null;
                    if (!heldElement) throw new Error(layerName + " frame " + frameIndex + " has no element");
                    var heldBounds = shapeBounds(layerName + " frame " + frameIndex, heldElement);
                    var heldContour = solidContour(heldElement, layerName + " frame " + frameIndex);
                    rows.push(["frame", layerName, frameIndex, String(heldFrame.tweenType || "none"),
                        heldFrame.elements.length, heldBounds.left, heldBounds.top, heldBounds.right, heldBounds.bottom,
                        edgeCount(heldContour, layerName + " frame " + frameIndex),
                        String(heldContour.fill.style), String(heldContour.fill.color)].join(TAB));
                }
            }
${tweenReadback}            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            // Layer 0 starts as the masked layer; the mask layer is inserted above it.
            timeline.currentFrame = 0;
            timeline.currentLayer = 0;
            timeline.layers[0].name = "masked_layer";
            // Toolbar fill acts on the current selection (docs/animate-quirks.md); clear it before
            // each setCustomFill so drawing cannot recolor an existing element.
            doc.selectNone();
            fill.style = "solid";
            fill.color = "${MASKED_COLOR}";
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            doc.addNewRectangle(${JSON.stringify(MASKED_RECT)}, 0, false, true);
            var maskedElement = timeline.layers[0].frames[0].elements[0];
            assertNoStroke("masked shape", maskedElement);
            if (!sameRect(shapeBounds("masked shape", maskedElement), ${JSON.stringify(MASKED_RECT)}, 0.01)) {
                throw new Error("masked shape bounds differ from the authored rectangle");
            }
            timeline.addNewLayer("mask_layer", "mask", true);
            // Animate does not mark the layer below a new mask as masked; set and read it back here.
            timeline.layers[findLayer("masked_layer")].layerType = "masked";
            var maskLayerIndex = findLayer("mask_layer");
            if (maskLayerIndex < 0) throw new Error("mask layer was not inserted");
            timeline.currentLayer = maskLayerIndex;
            timeline.currentFrame = 0;
            doc.selectNone();
            fill.color = "#00FF00";
            doc.setCustomFill(fill);
            doc.addNewRectangle(${JSON.stringify(MASK_RECT)}, 0, false, true);
            var maskElement = timeline.layers[maskLayerIndex].frames[0].elements[0];
            assertNoStroke("mask shape", maskElement);
            if (!sameRect(shapeBounds("mask shape", maskElement), ${JSON.stringify(MASK_RECT)}, 0.01)) {
                throw new Error("mask shape bounds differ from the authored rectangle");
            }
${tweenCode}        } catch (error) {
            operationError = String(error);
        } finally {
            try {
                // setCustomFill/setCustomStroke act on the current selection (docs/animate-quirks.md);
                // clear it first so the restore cannot recolor a fixture shape.
                doc.selectNone();
                fill.style = originalFillStyle;
                fill.color = originalFillColor;
                stroke.style = originalStrokeStyle;
                doc.setCustomFill(fill);
                doc.setCustomStroke(stroke);
            } catch (error) {
                restoreError = String(error);
            }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        // Read back after the restore so a recolor from the toolbar restore is not missed.
        var result = readFixtureRows();
        // Keep a non-empty selection and a known current layer for the export-state comparison.
        var maskedIndex = findLayer("masked_layer");
        timeline.currentLayer = maskedIndex;
        timeline.currentFrame = 0;
        var selected = timeline.layers[maskedIndex].frames[0].elements[0];
        doc.selection = [selected];
        if (!doc.selection || doc.selection.length !== 1) throw new Error("mask fixture selection readback differs");
        return result;
    })()`;
}

/**
 * Runs the static mask fixture builder in Animate.
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @param withTween Whether the fixture also holds a tween layer above the pair.
 * @returns Tab-delimited readback rows.
 */
async function createStaticMaskFixture(runValue, pathURI, withTween = false) {
    return String(
        await runValue(
            buildStaticMaskFixtureCode(pathURI, withTween),
            withTween ? "create static stage mask copy fixture" : "create static stage mask fixture",
        ),
    );
}

/**
 * Saves the exact mask document so Animate's dirty flag clears.
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when Animate confirms the save.
 */
async function saveMaskDocument(runValue, pathURI) {
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected static mask document"); if (fl.saveDocument(doc) !== true) throw new Error("fl.saveDocument returned false"); return doc.isModified(); })()`;
    assert.equal(await runValue(code, "save static mask fixture"), false, "saved mask fixture is no longer modified");
}

/**
 * Indexes tagged readback rows.
 * @param readback Raw tab-delimited readback.
 * @returns Rows grouped by tag.
 */
function readbackRows(readback) {
    const rows = String(readback)
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\t"));
    return (tag) => rows.filter((row) => row[0] === tag);
}

/**
 * Reads a rectangle from one bounds row.
 * @param row Tagged bounds row.
 * @returns Rectangle with numeric edges.
 */
function rowRect(row) {
    return { left: Number(row[2]), top: Number(row[3]), right: Number(row[4]), bottom: Number(row[5]) };
}

/**
 * Reads the stage bounds from one tween-frame row:
 * tag, layer, frame, x, y, matrix a/b/c/d/tx/ty, then stage left/top/right/bottom.
 * @param row Tagged tween-frame row.
 * @returns Rectangle with numeric edges.
 */
function tweenFrameRect(row) {
    return { left: Number(row[11]), top: Number(row[12]), right: Number(row[13]), bottom: Number(row[14]) };
}

/**
 * Compares the exported tween movement with the fixture readback in the same stage coordinates.
 * @param readback0 Fixture bounds at frame 0.
 * @param readback1 Fixture bounds at frame 1.
 * @param exported0 Exported path bounds at frame 0.
 * @param exported1 Exported path bounds at frame 1.
 * @param tolerance Allowed absolute difference in pixels.
 */
export function assertTweenMovementMatchesReadback(readback0, readback1, exported0, exported1, tolerance = 0.5) {
    const readbackDx = readback1.left - readback0.left;
    const readbackDy = readback1.top - readback0.top;
    const exportedDx = exported1.left - exported0.left;
    const exportedDy = exported1.top - exported0.top;
    assert.ok(Math.abs(readbackDx) + Math.abs(readbackDy) > tolerance, "the fixture tween really moves");
    assert.ok(
        Math.abs(exportedDx - readbackDx) <= tolerance,
        `exported tween x delta ${exportedDx} matches fixture readback ${readbackDx}`,
    );
    assert.ok(
        Math.abs(exportedDy - readbackDy) <= tolerance,
        `exported tween y delta ${exportedDy} matches fixture readback ${readbackDy}`,
    );
    assert.ok(
        Math.abs(exported1.right - exported1.left - (readback1.right - readback1.left)) <= tolerance,
        "exported tween width matches the fixture readback",
    );
    // Absolute bounds catch a constant offset that leaves both deltas intact.
    for (const [frame, actual, expected] of [
        [0, exported0, readback0],
        [1, exported1, readback1],
    ]) {
        for (const edge of ["left", "top", "right", "bottom"]) {
            assert.ok(
                Math.abs(actual[edge] - expected[edge]) <= tolerance,
                `exported tween frame ${frame} ${edge} ${actual[edge]} matches fixture readback ${expected[edge]}`,
            );
        }
    }
}

/**
 * Compares two rectangles with a tolerance.
 * @param actual Actual rectangle.
 * @param expected Expected rectangle.
 * @param tolerance Allowed absolute difference per edge.
 * @returns True when every edge matches.
 */
function sameRect(actual, expected, tolerance) {
    return ["left", "top", "right", "bottom"].every((edge) => Math.abs(actual[edge] - expected[edge]) <= tolerance);
}

/**
 * Reads the bounds of one Lottie path.
 * @param path Lottie path `{v,i,o}` value.
 * @returns Rectangle with numeric edges.
 */
function pathBounds(path) {
    const xs = path.v.map(([x]) => x);
    const ys = path.v.map(([, y]) => y);
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/**
 * Reads one pixel from the white-composited RGB buffer.
 * @param rgb White-composited RGB buffer.
 * @param width PNG width in pixels.
 * @param x Pixel column.
 * @param y Pixel row.
 * @returns RGB triplet.
 */
function compositedPixelAt(rgb, width, x, y) {
    const offset = (width * y + x) * 3;
    return [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
}

/**
 * Asserts one decoded frame clips the masked shape to the mask window after compositing its alpha
 * over white, matching compareLottieFrames. A point inside the masked shape but outside the window
 * must be white, so a blue leak fails; a transparent published-canvas background passes.
 * @param png Decoded PNG.
 * @param label Capture label used in failures.
 */
export function assertMaskPixelsPng(png, label) {
    const { rgb } = whiteForeground(png);
    const center = compositedPixelAt(
        rgb,
        png.width,
        (MASK_RECT.left + MASK_RECT.right) / 2,
        (MASK_RECT.top + MASK_RECT.bottom) / 2,
    );
    assert.deepEqual(center, [0, 0, 255], `${label} shows the masked fill through the mask window`);
    for (const [x, y] of [
        [MASKED_RECT.left + 10, MASKED_RECT.top + 10],
        [WIDTH - 10, HEIGHT - 10],
    ]) {
        assert.deepEqual(
            compositedPixelAt(rgb, png.width, x, y),
            [255, 255, 255],
            `${label} clips the masked shape at ${x},${y}`,
        );
    }
}

/**
 * Reads and asserts one captured frame.
 * @param imagePath Captured PNG path.
 * @param label Capture label used in failures.
 * @returns Resolves when every probe pixel matches.
 */
async function assertMaskPixels(imagePath, label) {
    assertMaskPixelsPng(PNG.sync.read(await readFile(imagePath)), label);
}

/**
 * Reactivates the main Lottie document after the disposable mask document, so a later section's
 * active-document tool (export_lottie) cannot act on the mask fixture.
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact main Lottie document URI.
 * @returns Resolves when Animate confirms the main document is active.
 */
async function restoreMainDocument(runValue, pathURI) {
    assert.ok(pathURI, "the main Lottie document path is available");
    await runValue(
        `(function () { var docs = fl.documents || []; for (var index = 0; index < docs.length; index++) { if (docs[index].pathURI === ${JSON.stringify(pathURI)}) { fl.setActiveWindow(docs[index]); return true; } } throw new Error("Main Lottie document not found for restore"); })()`,
        "reactivate main Lottie document",
    );
    // Animate applies setActiveWindow after the Run returns, so verify from a separate Run.
    const active = await runValue(
        `(function () { var doc = fl.getDocumentDOM(); return doc ? doc.pathURI : ""; })()`,
        "verify main Lottie document active",
    );
    assert.equal(active, pathURI, "the mask section restored the main Lottie document as active");
}

/**
 * Asserts the static mask fixture readback, including Animate's mask-parent relationship.
 * @param readback Tab-delimited fixture readback rows.
 * @param expectedFrames Frames each pair layer must hold.
 */
export function assertMaskReadback(readback, expectedFrames = 1) {
    const byTag = readbackRows(readback);
    const layers = byTag("layer");
    const maskLayer = layers.find((row) => row[2] === "mask_layer");
    const maskedLayer = layers.find((row) => row[2] === "masked_layer");
    assert.ok(maskLayer && maskedLayer, "both fixture layers are readable");
    assert.equal(
        Number(maskedLayer?.[1]),
        Number(maskLayer?.[1]) + 1,
        "the masked layer sits directly below the mask layer",
    );
    assert.equal(maskLayer?.[3], "mask", "Animate reads the mask layer type");
    assert.equal(maskedLayer?.[3], "masked", "Animate reads the masked layer type");
    assert.equal(maskLayer?.[4], "", "the mask layer has no parent");
    // Real Animate (run 2026-11-29T01-59-45-709Z-99868) reports the mask layer as the masked layer's parent.
    assert.equal(maskedLayer?.[4], "mask_layer", "Animate reports masked_layer.parentLayer.name as mask_layer");
    assert.equal(maskLayer?.[5], "1", "the mask layer holds one element");
    assert.equal(maskedLayer?.[5], "1", "the masked layer holds one element");
    assert.equal(maskLayer?.[6], String(expectedFrames), "the mask layer holds every exported frame");
    assert.equal(maskedLayer?.[6], String(expectedFrames), "the masked layer holds every exported frame");
    const maskBounds = rowRect(byTag("bounds").find((row) => row[1] === "mask_layer"));
    const maskedBounds = rowRect(byTag("bounds").find((row) => row[1] === "masked_layer"));
    assert.ok(sameRect(maskBounds, MASK_RECT, 0.01), `mask bounds read back as ${JSON.stringify(maskBounds)}`);
    assert.ok(sameRect(maskedBounds, MASKED_RECT, 0.01), `masked bounds read back as ${JSON.stringify(maskedBounds)}`);
    assert.equal(byTag("edges").find((row) => row[1] === "mask_layer")?.[2], "4", "the mask is one closed rectangle");
    assert.equal(
        byTag("edges").find((row) => row[1] === "masked_layer")?.[2],
        "4",
        "the masked shape is one closed rectangle",
    );
    assert.equal(byTag("fill").find((row) => row[1] === "mask_layer")?.[2], "solid", "the mask fill is solid");
    assert.equal(
        byTag("fill")
            .find((row) => row[1] === "mask_layer")?.[3]
            ?.toLowerCase(),
        "#00ff00",
        "the mask keeps its authored fill after the toolbar restore",
    );
    assert.equal(
        byTag("fill")
            .find((row) => row[1] === "masked_layer")?.[3]
            ?.toLowerCase(),
        MASKED_COLOR.toLowerCase(),
        "the masked shape keeps its authored fill after the toolbar restore",
    );
}

/**
 * Builds a second disposable Canvas document with the same mask pair plus a Classic tween
 * authored with `timeline.createMotionTween` above it. Animate reports that span's
 * `frame.tweenType` as "motion"; the exporter diagnoses it as `tween-baked/classic`. The tween
 * makes export_lottie take the disposable copy; this asserts the pair survives that copy.
 * @param ctx Shared scenario context.
 * @param maskDir Mask section evidence directory.
 * @returns Resolves when the copy-path case is recorded.
 */
async function runMaskCopyCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie } = ctx;
    const copyDir = join(maskDir, "copy");
    await mkdir(join(copyDir, "lottie"), { recursive: true });
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(copyDir, "lottie-mask-copy-smoke.fla")).href,
    );
    ctx.maskDocuments.push(document);
    const readback = await createStaticMaskFixture(runValue, document.pathURI, true);
    await writeFile(join(copyDir, "fixture-readback.tsv"), `${readback}\n`);
    assertMaskReadback(readback, 2);
    assert.equal(
        readbackRows(readback)("classic-tween")[0]?.[2],
        "motion",
        "the fixture's Classic tween (createMotionTween) reports frame.tweenType motion",
    );
    const tweenFrameRows = readbackRows(readback)("tween-frame");
    const tween0 = tweenFrameRows.find((row) => row[2] === "0");
    const tween1 = tweenFrameRows.find((row) => row[2] === "1");
    assert.ok(tween0 && tween1, "the Classic tween layer has readback for both frames");
    const readbackTween0 = tweenFrameRect(tween0);
    const readbackTween1 = tweenFrameRect(tween1);
    assert.ok(
        Math.abs(readbackTween1.left - readbackTween0.left) > 0.5 ||
            Math.abs(readbackTween1.top - readbackTween0.top) > 0.5,
        "the fixture Classic tween moves before export",
    );
    const frameRows = readbackRows(readback)("frame");
    for (const name of ["mask_layer", "masked_layer"]) {
        const frame0 = frameRows.find((row) => row[1] === name && row[2] === "0");
        const frame1 = frameRows.find((row) => row[1] === name && row[2] === "1");
        assert.ok(frame0 && frame1, `${name} has readback for both exported frames`);
        assert.equal(frame0[3], "none", `${name} frame 0 is static`);
        assert.equal(frame1[3], "none", `${name} frame 1 is static (no tweenType)`);
        assert.deepEqual(
            frame1.slice(4),
            frame0.slice(4),
            `${name} frame 1 matches frame 0 (elements/bounds/edges/fill)`,
        );
    }
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(copyDir, "lottie") }),
        "export_lottie static mask through the disposable copy",
    );
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the mask pair survives the copy without a mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "tween"),
        `the copy fixture's tween exports rather than being omitted: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animation = JSON.parse(await readFile(exported.path, "utf8"));
    const maskedLayers = animation.layers.filter((layer) => layer.hasMask === true);
    assert.equal(maskedLayers.length, 1, "the masked layer keeps hasMask through the copy");
    assert.equal(maskedLayers[0].masksProperties?.length, 1, "the masked layer keeps one mask through the copy");
    assert.ok(animation.layers.length >= 2, "the Classic tween layer exports alongside the masked layer");
    // The tween conversion/movement proves the copy path ran; the mask is still present on its layer.
    const movingLayer = animation.layers.find((layer) => {
        const contour = shapeItems(layer).find((item) => item.ty === "sh");
        if (!contour || contour.ks.a !== 1) {
            return false;
        }
        const keys = contour.ks.k;
        return keys.length > 1 && Math.abs(keys[keys.length - 1].s[0].v[0][0] - keys[0].s[0].v[0][0]) > 0.5;
    });
    assert.ok(movingLayer, "the Classic tween layer exports a moving contour through the copy");
    const movingContour = shapeItems(movingLayer).find((item) => item.ty === "sh");
    assert.ok(movingContour, "the moving Classic tween layer keeps its contour");
    const movingKeys = movingContour.ks.k;
    assertTweenMovementMatchesReadback(
        readbackTween0,
        readbackTween1,
        pathBounds(movingKeys[0].s[0]),
        pathBounds(movingKeys[movingKeys.length - 1].s[0]),
    );
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    await writeFile(
        join(copyDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath: exported.path,
                layers: animation.layers.length,
                maskedLayers: maskedLayers.length,
                tweenMovement: {
                    readback: [readbackTween0, readbackTween1],
                    exported: [pathBounds(movingKeys[0].s[0]), pathBounds(movingKeys[movingKeys.length - 1].s[0])],
                },
                parentReadback: {
                    originalParentName: readbackRows(readback)("layer").find((row) => row[2] === "masked_layer")?.[4],
                    objectIdentity: "not measured (readback exposes the parent name only)",
                    copyParent: "unmeasured (internal disposable copy is not readable after export)",
                },
            },
            null,
            2,
        )}\n`,
    );
}

/**
 * Builds one disposable Canvas document with a static stage mask pair, asserts its Animate
 * readback, exports it, checks the mask JSON structure, publishes it, and compares the published
 * clip with lottie-web while also checking that the export left the original document untouched.
 * @param ctx Shared scenario context.
 * @returns Resolves when the mask section is recorded.
 */
export async function runMaskSection(ctx) {
    const {
        runJsfl,
        runValue,
        runExportLottie,
        publishDocument,
        browserMetadata,
        outputDir,
        logPath,
        document: mainDocument,
    } = ctx;
    const maskDir = join(outputDir, "mask");
    await Promise.all([
        mkdir(join(maskDir, "lottie"), { recursive: true }),
        mkdir(join(maskDir, "lottie-png"), { recursive: true }),
        mkdir(join(maskDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(maskDir, `${MASK_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = await createStaticMaskFixture(runValue, document.pathURI);
    await writeFile(join(maskDir, "fixture-readback.tsv"), `${readback}\n`);
    assertMaskReadback(readback);

    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(maskDir, "lottie") }),
        "export_lottie static stage mask",
    );
    assert.equal(exported.frameCount, 1, "the static mask fixture exports one frame");
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported static mask reports no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assert.equal(animation.layers.length, 1, "the mask layer emits no drawable layer");
    const shapeLayer = animation.layers[0];
    assert.equal(shapeLayer.hasMask, true, "the masked layer carries hasMask");
    assert.equal(shapeLayer.masksProperties?.length, 1, "the masked layer carries one mask");
    const property = shapeLayer.masksProperties[0];
    assert.equal(property.inv, false, "the mask is not inverted");
    assert.equal(property.mode, "a", "the mask is an additive mask");
    assert.equal(property.pt.a, 0, "the static mask writes one path value");
    assert.equal(property.pt.k.c, true, "the mask contour is closed");
    assert.equal(property.o.k, 100, "the mask opacity is 100");
    assert.equal(property.x.k, 0, "the mask expansion is 0");
    assert.ok(sameRect(pathBounds(property.pt.k), MASK_RECT, 1), "the mask path matches the authored window");
    const content = shapeItems(shapeLayer).find(({ ty }) => ty === "sh");
    assert.ok(content, "the masked layer keeps its contour");
    const contentPath = content.ks.a === 0 ? content.ks.k : content.ks.k[0].s[0];
    assert.ok(sameRect(pathBounds(contentPath), MASKED_RECT, 1), "the masked contour matches its authored rectangle");

    // The export must leave the disposable source exactly as it was, including its selection state.
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);

    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(maskDir, `${MASK_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        maskDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: 1, frameRate: FRAME_RATE },
    );
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: maskDir,
            renderedDir: join(maskDir, "lottie-png"),
            differenceDir: join(maskDir, "difference-png"),
            logPath,
            frameCount: 1,
        },
    );
    await assertMaskPixels(capture.framePaths[0], "the published Canvas movie");
    await assertMaskPixels(join(maskDir, "lottie-png", "frame-00.png"), "the lottie-web render");
    await runMaskCopyCase(ctx, maskDir);
    // Later sections export through the active document; leave the main Lottie document active.
    await restoreMainDocument(runValue, mainDocument?.pathURI);
    await writeFile(
        join(maskDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                mask: {
                    inv: property.inv,
                    mode: property.mode,
                    bounds: pathBounds(property.pt.k),
                },
                maskedBounds: pathBounds(contentPath),
                frames: renderResult.frames,
            },
            null,
            2,
        )}\n`,
    );
    console.log(`Static stage mask read back, exported and compared from the published Canvas capture (${maskDir}).`);
}
