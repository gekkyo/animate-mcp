// @ts-check
// Shared mask-band helpers for the real-Animate Lottie smoke scenario.
// Follow docs/animate-quirks.md: every drawn layer, parent, contour and coordinate is asserted from
// Animate's readback rather than assumed from the authored rectangle.
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { whiteForeground } from "../../../smoke-lib.mjs";
import { CONTOUR_HELPERS_JS } from "../../movieclip/assertions-fixtures.mjs";
import { FRAME_RATE, HEIGHT, WIDTH } from "../fixtures.mjs";

/**
 * @typedef {{ left: number, top: number, right: number, bottom: number }} Rect
 * @typedef {{ x: number, y: number }} Point
 * @typedef {[number, number]} PointPair
 * @typedef {{ a: number, b: number, c: number, d: number, tx: number, ty: number }} Matrix
 * @typedef {PointPair[]} Quad
 * @typedef {{ v: PointPair[] }} Path
 * @typedef {{ t: number, s: Path[], h?: number }} PathKey
 * @typedef {{ ty: string, ks: { a: 0, k: Path } | { a: 1, k: PathKey[] } }} ShapeItem
 * @typedef {{ inv: boolean, mode: string, pt: { a: 0, k: Path } | { a: 1, k: PathKey[] }, o: { k: number }, x: { k: number } }} LottieMask
 * @typedef {{ hasMask?: boolean, masksProperties: LottieMask[] }} LottieLayer
 * @typedef {{ layers: LottieLayer[] }} LottieAnimation
 * @typedef {{ diagnostics: Array<{ kind: string }>, frameCount: number, path: string, ok?: boolean, [key: string]: unknown }} ExportResult
 * @typedef {{ frames: Array<{ frame: number, metrics: unknown, status: string }> }} RenderResult
 * @typedef {(code: string, description: string) => Promise<unknown>} RunValue
 * @typedef {{
 *   runJsfl: (args: { code: string }) => Promise<unknown>,
 *   runValue: RunValue,
 *   runExportLottie: (args: { outputDir: string }) => Promise<unknown>,
 *   publishDocument: (args: { document: string }) => Promise<unknown>,
 *   browserMetadata: { browserPath: string, playerBytes: Uint8Array },
 *   outputDir: string,
 *   logPath: string,
 *   document?: { name: string, pathURI: string },
 *   maskDocuments: Array<{ name: string, pathURI: string }>,
 * }} MaskContext
 * @typedef {{ inside: PointPair, startOnly: PointPair, outside: PointPair }} InstanceProbes
 * @typedef {{ turn: { start: Quad, end: Quad }, probes: InstanceProbes }} InstancePoses
 * @typedef {{ enters: Point, clipped: Point }} MovingProbes
 * @typedef {{ start: Quad, end: Quad, probes: MovingProbes }} MovingPoses
 */

/** Larger raw shape clipped by the mask window. */
export const MASKED_RECT = { left: 60, top: 60, right: 240, bottom: 240 };

/** Static mask rectangle (and the only region the masked shape may show through). */
export const MASK_RECT = { left: 100, top: 100, right: 180, bottom: 180 };

/** Solid fill of the masked shape; the published and Lottie pixel probes expect it at the window centre. */
export const MASKED_COLOR = "#0000FF";

// Shared by both generated mask fixtures below: layer lookup, the one interior solid contour and its
// half-edge count. The real-Animate runs cited at the probe constants read them back.
export const MASK_JSFL_HELPERS = `        // A filled Animate rectangle reads as an outer no-fill contour plus one interior solid
        // contour; the exported solid shape is the latter (existing tween/render fixtures select
        // it the same way), so counts and fills must ignore the outer contour.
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
        /** Opens one Library item's timeline.
         * @param itemType Library item type.
         * @param name Item name.
         * @returns The symbol timeline.
         */
        function openItem(itemType, name) {
            if (!doc.library.addNewItem(itemType, name)) throw new Error(name + " not created");
            doc.library.editItem(name);
            return doc.getTimeline();
        }
        /** Places one Library item on a timeline layer at frame 0.
         * @param timeline Target timeline.
         * @param layerIndex Zero-based layer.
         * @param itemName Library item.
         * @returns The placed element.
         */
        function placeItem(timeline, layerIndex, itemName) {
            timeline.currentLayer = layerIndex;
            timeline.currentFrame = 0;
            doc.selectNone();
            if (!doc.library.addItemToDocument({ x: 0, y: 0 }, itemName)) throw new Error(itemName + " not placed");
            return timeline.layers[layerIndex].frames[0].elements[0];
        }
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
        /** Finds one layer by name in any timeline; inserting a layer shifts indices.
         * @param timeline Timeline to search.
         * @param layerName Layer name.
         * @returns Zero-based index, or -1.
         */
        function timelineLayer(timeline, layerName) {
            for (var index = 0; index < timeline.layers.length; index++) {
                if (timeline.layers[index].name === layerName) return index;
            }
            return -1;
        }
        /** Draws one solid no-stroke rectangle on the current layer.
         * @param rect Authored rectangle.
         * @param color Solid fill.
         * @returns Nothing.
         */
        function drawRect(rect, color) {
            doc.selectNone();
            fill.style = "solid";
            fill.color = color;
            stroke.style = "noStroke";
            doc.setCustomFill(fill);
            doc.setCustomStroke(stroke);
            doc.addNewRectangle(rect, 0, false, true);
        }
        /** Reads one element matrix as comma-separated a,b,c,d,tx,ty.
         * @param element Animate element.
         * @returns Matrix text.
         */
        function matrixRow(element) {
            var matrix = element && element.matrix;
            if (!matrix) return "1,0,0,1,0,0";
            return [matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty].join(",");
        }
        /** Reads one element's solid interior contour hull and counts.
         * @param element Animate element.
         * @returns Hull text "left,top,right,bottom,contours,solids,vertices".
         */
        function solidHull(element) {
            var shape = element && (element.contours ? element : element.shape);
            if (!shape || !shape.contours) return "";
            var contourCount = 0, solidCount = 0, vertices = 0, bounds = null;
            for (var index = 0; index < shape.contours.length; index++) {
                var contour = shape.contours[index];
                if (!contour.interior) continue;
                contourCount++;
                if (contour.fill && String(contour.fill.style) === "solid") solidCount++;
                var edge = contour.getHalfEdge(), firstId = edge && edge.id, guard = 0;
                while (edge && guard++ < 128) {
                    var vertex = edge.getVertex();
                    vertices++;
                    if (!bounds) bounds = { left: vertex.x, top: vertex.y, right: vertex.x, bottom: vertex.y };
                    else {
                        if (vertex.x < bounds.left) bounds.left = vertex.x;
                        if (vertex.y < bounds.top) bounds.top = vertex.y;
                        if (vertex.x > bounds.right) bounds.right = vertex.x;
                        if (vertex.y > bounds.bottom) bounds.bottom = vertex.y;
                    }
                    edge = edge.getNext();
                    if (edge && String(edge.id) === String(firstId)) break;
                }
            }
            if (!bounds) return "";
            return [bounds.left, bounds.top, bounds.right, bounds.bottom, contourCount, solidCount, vertices].join(",");
        }`;

/**
 * Builds the JSFL source for the static stage mask fixture.
 * @param {string} pathURI Exact disposable document URI.
 * @param {boolean} [withTween] Whether to add a tween layer above the pair, forcing the disposable copy path.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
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
${MASK_JSFL_HELPERS}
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
 * @param {RunValue} runValue Runs fixture JSFL and returns its result.
 * @param {string} pathURI Exact disposable document URI.
 * @param {boolean} [withTween] Whether the fixture also holds a tween layer above the pair.
 * @returns {Promise<string>} Tab-delimited readback rows.
 */
export async function createStaticMaskFixture(runValue, pathURI, withTween = false) {
    return String(
        await runValue(
            buildStaticMaskFixtureCode(pathURI, withTween),
            withTween ? "create static stage mask copy fixture" : "create static stage mask fixture",
        ),
    );
}

/**
 * Reads a rectangle from consecutive numeric row fields.
 * @param {string[]} row Tagged readback row.
 * @param {number} offset Index of the left edge.
 * @returns {Rect} Rectangle with numeric edges.
 */
export function rowRectAt(row, offset) {
    return {
        left: Number(row[offset]),
        top: Number(row[offset + 1]),
        right: Number(row[offset + 2]),
        bottom: Number(row[offset + 3]),
    };
}

/**
 * Saves the exact mask document so Animate's dirty flag clears.
 * @param {RunValue} runValue Runs fixture JSFL and returns its result.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {Promise<void>} Resolves when Animate confirms the save.
 */
export async function saveMaskDocument(runValue, pathURI) {
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected mask document"); if (fl.saveDocument(doc) !== true) throw new Error("fl.saveDocument returned false"); return doc.isModified(); })()`;
    assert.equal(await runValue(code, "save static mask fixture"), false, "saved mask fixture is no longer modified");
}

/**
 * Indexes tagged readback rows.
 * @param {string} readback Raw tab-delimited readback.
 * @returns {(tag: string) => string[][]} Rows grouped by tag.
 */
export function readbackRows(readback) {
    const rows = String(readback)
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\t"));
    return (tag) => rows.filter((row) => row[0] === tag);
}

/**
 * Reads a rectangle from one bounds row.
 * @param {string[]} row Tagged bounds row.
 * @returns {Rect} Rectangle with numeric edges.
 */
export function rowRect(row) {
    return { left: Number(row[2]), top: Number(row[3]), right: Number(row[4]), bottom: Number(row[5]) };
}

/**
 * Compares two rectangles with a tolerance.
 * @param {Rect} actual Actual rectangle.
 * @param {Rect} expected Expected rectangle.
 * @param {number} tolerance Allowed absolute difference per edge.
 * @returns {boolean} True when every edge matches.
 */
export function sameRect(actual, expected, tolerance) {
    return /** @type {Array<keyof Rect>} */ (["left", "top", "right", "bottom"]).every(
        (edge) => Math.abs(actual[edge] - expected[edge]) <= tolerance,
    );
}

/**
 * Reads the bounds of one Lottie path.
 * @param {Path} path Lottie path `{v,i,o}` value.
 * @returns {Rect} Rectangle with numeric edges.
 */
export function pathBounds(path) {
    const xs = path.v.map(([x]) => x);
    const ys = path.v.map(([, y]) => y);
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/**
 * Reads one pixel from the white-composited RGB buffer.
 * @param {Uint8Array} rgb White-composited RGB buffer.
 * @param {number} width PNG width in pixels.
 * @param {number} x Pixel column.
 * @param {number} y Pixel row.
 * @returns {number[]} RGB triplet.
 */
export function compositedPixelAt(rgb, width, x, y) {
    const offset = (width * y + x) * 3;
    return [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
}

/**
 * Asserts the static mask fixture readback, including Animate's mask-parent relationship.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @param {number} [expectedFrames] Frames each pair layer must hold.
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
    const maskBounds = rowRect(/** @type {string[]} */ (byTag("bounds").find((row) => row[1] === "mask_layer")));
    const maskedBounds = rowRect(/** @type {string[]} */ (byTag("bounds").find((row) => row[1] === "masked_layer")));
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
 * Reads the matrix from one pose readback row.
 * @param {string[]} row Pose row: tag, mask layer, frame, matrix a/b/c/d/tx/ty, tween type, easing, scaleX, scaleY, rotation.
 * @param {number} [matrixIndex] Index of the comma-separated matrix field.
 * @returns {Matrix} Pose matrix.
 */
export function poseMatrix(row, matrixIndex = 3) {
    const values = row[matrixIndex].split(",").map(Number);
    return { a: values[0], b: values[1], c: values[2], d: values[3], tx: values[4], ty: values[5] };
}

/**
 * Places one rectangle's corners with an affine matrix.
 * @param {Rect} rect Symbol-local rectangle.
 * @param {Matrix} matrix Pose matrix.
 * @returns {Quad} Four stage points in corner order.
 */
export function stageQuad(rect, matrix) {
    return [
        [rect.left, rect.top],
        [rect.right, rect.top],
        [rect.right, rect.bottom],
        [rect.left, rect.bottom],
    ].map(
        ([x, y]) =>
            /** @type {PointPair} */ ([
                matrix.a * x + matrix.c * y + matrix.tx,
                matrix.b * x + matrix.d * y + matrix.ty,
            ]),
    );
}

/**
 * Reads the centre of a convex quad.
 * @param {Quad} quad Four points.
 * @returns {PointPair} Centre point.
 */
export function quadCenter(quad) {
    return /** @type {PointPair} */ ([
        (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) / 4,
        (quad[0][1] + quad[1][1] + quad[2][1] + quad[3][1]) / 4,
    ]);
}

/**
 * Reads the axis-aligned bounds of a quad.
 * @param {Quad} quad Four points.
 * @returns {Rect} Rectangle with numeric edges.
 */
export function quadRect(quad) {
    return {
        left: Math.min(...quad.map(([x]) => x)),
        top: Math.min(...quad.map(([, y]) => y)),
        right: Math.max(...quad.map(([x]) => x)),
        bottom: Math.max(...quad.map(([, y]) => y)),
    };
}

/**
 * Tells whether a point lies inside (or on) a convex quad.
 * @param {PointPair} point Tested point.
 * @param {Quad} quad Four points in either winding.
 * @returns {boolean} True when every edge keeps the point on the same side.
 */
export function pointInQuad(point, quad) {
    let sign = 0;
    for (let index = 0; index < quad.length; index++) {
        const from = quad[index];
        const to = quad[(index + 1) % quad.length];
        const cross = (to[0] - from[0]) * (point[1] - from[1]) - (to[1] - from[1]) * (point[0] - from[0]);
        if (Math.abs(cross) < 1e-9) {
            continue;
        }
        const crossSign = Math.sign(cross);
        if (sign === 0) {
            sign = crossSign;
        } else if (sign !== crossSign) {
            return false;
        }
    }
    return true;
}

/**
 * Tells whether one point lies inside a rectangle (edges inclusive).
 * @param {Rect} rect Rectangle to test.
 * @param {Point} point Tested point.
 * @returns {boolean} True inside the rectangle.
 */
export function insideRectRect(rect, point) {
    return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

/**
 * Pre-checks the MovieClip mask pixel probes against the readback before a live capture is spent.
 * The centre of the rotated quad shows the masked layer; a bounding-box corner outside the quad and
 * a point outside the bounding box stay white.
 * @param {{ quad: PointPair[], bounds: Rect, masked: Rect }} poses Composed window.
 * @returns {{ inside: Point, boxCorner: Point, outside: Point }} Probes.
 */
export function movieClipMaskProbes(poses) {
    const center = quadCenter(poses.quad);
    const inside = { x: Math.round(center[0]), y: Math.round(center[1]) };
    const bounds = quadRect(poses.quad);
    const corners = [
        { x: Math.round(bounds.left), y: Math.round(bounds.top) },
        { x: Math.round(bounds.right), y: Math.round(bounds.top) },
        { x: Math.round(bounds.right), y: Math.round(bounds.bottom) },
        { x: Math.round(bounds.left), y: Math.round(bounds.bottom) },
    ];
    const boxCorner = corners
        .map((corner) => ({
            corner,
            distance: Math.hypot(corner.x - inside.x, corner.y - inside.y),
        }))
        .sort((left, right) => right.distance - left.distance)[0].corner;
    assert.ok(!pointInQuad([boxCorner.x, boxCorner.y], poses.quad), "the bounding-box corner lies outside the quad");
    assert.ok(
        insideRectRect(poses.masked, boxCorner) && insideRectRect(poses.masked, inside),
        "both probes lie on the masked rectangle",
    );
    const outside = { x: poses.masked.left + 5, y: poses.masked.top + 5 };
    assert.ok(
        !insideRectRect(
            {
                left: bounds.left - 1,
                top: bounds.top - 1,
                right: bounds.right + 1,
                bottom: bounds.bottom + 1,
            },
            outside,
        ),
        "the outside probe clears the window",
    );
    return { inside: { x: inside.x, y: inside.y }, boxCorner, outside };
}

/**
 * Asserts one captured MovieClip-mask frame: the quad centre shows the blue masked layer, while a
 * bounding-box corner outside the rotated quad and the outside point stay white.
 * @param {import("pngjs").PNG} png Decoded PNG.
 * @param {string} label Capture label used in failures.
 * @param {{ inside: Point, boxCorner: Point, outside: Point }} probes Probes.
 * @returns {void}
 */
export function assertMovieClipMaskFramePng(png, label, probes) {
    const { rgb } = whiteForeground(png);
    assert.deepEqual(
        compositedPixelAt(rgb, png.width, probes.inside.x, probes.inside.y),
        [0, 0, 255],
        `${label} shows the masked layer through the MovieClip mask`,
    );
    assert.deepEqual(
        compositedPixelAt(rgb, png.width, probes.boxCorner.x, probes.boxCorner.y),
        [255, 255, 255],
        `${label} clips the bounding-box corner outside the rotated MovieClip mask`,
    );
    assert.deepEqual(
        compositedPixelAt(rgb, png.width, probes.outside.x, probes.outside.y),
        [255, 255, 255],
        `${label} clips outside the MovieClip mask window`,
    );
}

/**
 * Composes two affine matrices (outer after inner).
 * @param {Matrix} outer Outer matrix.
 * @param {Matrix} inner Inner matrix.
 * @returns {Matrix} Composed matrix.
 */
export function composeMatrix(outer, inner) {
    return {
        a: outer.a * inner.a + outer.c * inner.b,
        b: outer.b * inner.a + outer.d * inner.b,
        c: outer.a * inner.c + outer.c * inner.d,
        d: outer.b * inner.c + outer.d * inner.d,
        tx: outer.a * inner.tx + outer.c * inner.ty + outer.tx,
        ty: outer.b * inner.tx + outer.d * inner.ty + outer.ty,
    };
}

/**
 * Reactivates the main Lottie document after the disposable mask document, so a later section's
 * active-document tool (export_lottie) cannot act on the mask fixture.
 * @param {RunValue} runValue Runs fixture JSFL and returns its result.
 * @param {string | undefined} pathURI Exact main Lottie document URI.
 * @returns {Promise<void>} Resolves when Animate confirms the main document is active.
 */
export async function restoreMainDocument(runValue, pathURI) {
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
 * @param {string} readback Tab-delimited fixture readback rows.
 * @param {number} [expectedFrames] Frames each pair layer must hold.
 */
